import { PassThrough } from "node:stream";
import type { FastifyRequest } from "fastify";
import { viewerOf } from "./persistent-agent-status.js";
import { listPersistentAgents, getPersistentAgentStatus } from "./persistent-agents.js";
import { createRoomModelCatalog, resolveRoomModel, resolveAiDefault, roomModelUnavailableError } from "./room-models.js";
import { registerUsageApi } from "./usage-api.js";
import { archivedRoomsToSearch, listArchivedPersistentAgents } from "./persistent-agent-archive.js";
import { shownRoomName } from "./room-name.js";
import { contentRoomOf, isLinkedRoomId, linkedRoomName } from "./room-content-source.js";
import { noteUnreached, notOnAccountLine, notOfferedLine, providerFailureLogFields, signInsClosedWords, turnFailureOf } from "./model-call-causes.js";
import { unreachedCause, unreachedWayOn } from "../../web-ui/src/turn-failure-line.js";
import { roomModelsDamagedLine } from "./model-not-offered.js";
import { buildHome } from "./home-api.js";
import { find, findArchived, findOfDays, readFindDays, warmFind } from "./find.js";
import { readFindFiles } from "./find-files.js";
import { atTheComputer } from "./room-files-routes.js";
import { listedRoomsFor } from "./room-routes.js";
import { writersFor } from "./room-last-message.js";
import { type AskModel, askChatFolder, askModelFrom, askModelSent, askModelShown, keepAnswered, whoAnswers, writeAskModelPick } from "./ask-model.js";
import { type AskLeftOutReason, buildMemoryAskContext, memoryAskPrompt, readAskAnswer, roomsWithNotes } from "./memory-ask.js";
import { localDateStamp } from "./room-state-message.js";
import { app } from "./server-app.js";
import { REPO_ROOT } from "./server-install-root.js";
import { onlyLooks } from "./rooms-shown.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { ASK_QUESTION_CHARS, ASK_STOPPED, askAnswerMs, askHistoryForModel, type AskChat, type AskRooms } from "./ask-chat.js";
import type { AskMark } from "./ask-chat.js";
import { type AskOutcome, clearAskChat, endAskExchange, readAskChatForPage, startAskExchange, undoClearAskChat } from "./ask-chat-store.js";
import { registerRoundTableRoutes, stops } from "./round-table-routes.js";
import { remoteRoomExposure } from "./request-checks.js";
import { effortOnModel, getWebChatModelRegistry, roomModelNames, webChatProviderLabel } from "./ai-models.js";
import { unchosenEffortIn } from "./message-box-row.js";
import { resolveAbsorbModel, runIsolatedLifecycleWorker } from "./ai-profile-models.js";
import { SpendingLimitError } from "./spending-limit.js";
import { withinLimit } from "./time-limit.js";

// Usage aggregations + CSV export live in usage-api.ts.
registerUsageApi(app, {
	findModel: (provider, modelId) => {
		try {
			return getWebChatModelRegistry().find(provider, modelId) ?? undefined;
		} catch {
			return undefined;
		}
	},
	liveAgents: () => new Map(listPersistentAgents("every room").map((status) => [status.id, status.displayName?.trim() || status.id])),
	// A shared server's own usage names only the rooms its person may see.
	roomNames: async (req) => {
		const viewer = await viewerOf(req);
		const live = new Map(listPersistentAgents(viewer).map((status) => [status.id, shownRoomName(status.displayName) || status.id]));
		const archived = new Map(listArchivedPersistentAgents(viewer).map((room) => [room.id, shownRoomName(room.displayName) || room.id]));
		// A linked room in the person's own rows is theirs (the usageOwner slot): named by the room it reads, when they see that room.
		const linked = (roomId: string): string | undefined => {
			const source = isLinkedRoomId(roomId) ? contentRoomOf(roomId) : roomId;
			const name = source === roomId ? undefined : live.get(source) ?? archived.get(source);
			return name === undefined ? undefined : linkedRoomName(name);
		};
		return { live, archived, linked };
	},
	// The same resolution the model rows use, so a gateway's source row reads
	// as the name the person gave it and a rename shows up on the next poll.
	// The raw id coming back means nobody answers for the provider any more.
	providerDisplayName: (providerId) => {
		try {
			const label = webChatProviderLabel(providerId);
			return label === providerId ? undefined : label;
		} catch {
			return undefined;
		}
	},
});

// What the rooms hold open and which apps they may use (home-api.ts): the person's own rooms, and on a phone none that is hidden from it.
app.get("/api/home", async (req, reply) => {
	try {
		return await buildHome(await viewerOf(req), (roomId) => !(req as any).exxRemoteDevice || !remoteRoomExposure.isHidden(roomId));
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to build home");
		return reply.code(500).send({ error: "Failed to read your rooms." });
	}
});

// Where this request's person's Ask your rooms chat is kept (ask-chat-store.ts):
// the askChatFolder slot's folder, or on the desktop the app's state folder.
// Null keeps nothing: a remote device, and a shared server without the slot.
// A throw from the slot reaches the route's own failure path.
function askChatFolderOf(req: FastifyRequest): string | null {
	if ((req as any).exxRemoteDevice) return null;
	const slot = serverHooks().askChatFolder;
	if (slot) return slot(req);
	return isSharedServer() ? null : askChatFolder();
}

// A failed write or read of the chat logs its code only: the chat's words never reach the log.
const chatFailureLog = (e: unknown) => ({ code: String((e as { code?: unknown } | null)?.code ?? "unknown") });
const ASK_CHAT_SERVER_ERROR = "This question couldn't be asked. Try again later.";

// The person's chat. With the page's chatId and version, "unchanged" when nothing was written since.
app.get("/api/memory/ask/chat", async (req, reply) => {
	let folder: string | null;
	try {
		folder = askChatFolderOf(req);
	} catch (e) {
		app.log.warn(chatFailureLog(e), "ask chat folder failed");
		return reply.code(500).send({ error: ASK_CHAT_SERVER_ERROR });
	}
	if (!folder) return { kept: false };
	const stored = readAskChatForPage(folder);
	if (stored.state === "unreadable") return { kept: true, unreadable: true };
	const q = (req.query as { chatId?: string; version?: string } | undefined) ?? {};
	if (q.chatId === stored.chat.chatId && Number(q.version) === stored.chat.version) return { kept: true, unchanged: true };
	return { kept: true, chat: stored.chat };
});

// New chat: every copy in the store's folder goes, then the empty chat is
// written; only then does it answer, so the page never shows a chat cleared
// that a file still holds.
app.delete("/api/memory/ask/chat", async (req, reply) => {
	try {
		const folder = askChatFolderOf(req);
		if (!folder) return { kept: false };
		return { kept: true, chat: clearAskChat(folder) };
	} catch (e) {
		app.log.warn(chatFailureLog(e), "ask chat clear failed");
		return reply.code(500).send({ error: ASK_CHAT_SERVER_ERROR });
	}
});

// Undo of Clear chat, for a short while and only while nothing was asked since.
app.post("/api/memory/ask/chat/undo-clear", async (req, reply) => {
	const chatId = (req.body as { chatId?: unknown } | null)?.chatId;
	try {
		const folder = askChatFolderOf(req);
		const chat = folder && typeof chatId === "string" ? undoClearAskChat(folder, chatId) : null;
		return chat ? { chat } : reply.code(409).send({ error: "This chat can't be brought back any more." });
	} catch (e) {
		app.log.warn(chatFailureLog(e), "ask chat undo failed");
		return reply.code(500).send({ error: ASK_CHAT_SERVER_ERROR });
	}
});

// The model Ask your rooms answers with: the person's pick or the one that answered last, else one on the provider all
// rooms chat with, else the only one connected, else none until the person picks (ask-model.ts).
app.get("/api/memory/ask/model", async (req) => {
	const hidden = (req as any).exxRemoteDevice ? remoteRoomExposure.hiddenRooms() : new Set<string>();
	const catalog = createRoomModelCatalog();
	const model = askModelShown(roomsWithNotes(await viewerOf(req)).filter((id) => !hidden.has(id)), catalog);
	// On a shared server nobody picks here, so nobody is told what there is to pick from.
	if (isSharedServer() || (req.query as { levels?: string } | undefined)?.levels !== "1") return { model };
	// Each model with the steps it can think at, and the one it answers at here: the level set, else what a call without one gets.
	const unchosen = unchosenEffortIn(REPO_ROOT);
	const levels = catalog.providers.flatMap((provider) => provider.memory.flatMap((lock) => {
		const target = catalog.availability(lock, "memory").ok ? catalog.registry.find(lock.provider, lock.model) : undefined;
		return target ? [{ provider: lock.provider, model: lock.model, effort: effortOnModel(target, model?.effort ?? unchosen(target)) }] : [];
	}));
	return { model, levels };
});

app.put("/api/memory/ask/model", async (req, reply) => {
	const model = askModelFrom(req.body);
	if (!model || !createRoomModelCatalog().availability(model, "memory").ok) return reply.code(400).send({ error: ASK_MODEL_GONE_LINE });
	writeAskModelPick(model);
	return { model };
});
const ASK_MODEL_GONE_LINE = "This model can't answer right now. Pick another one.";
const ASK_MODEL_UNREADABLE_LINE = "Pick the model that answers here.";
const ASK_NO_MODEL_LINE = "Connect a model in AI models to chat with your memory.";

registerRoundTableRoutes({ chatFolder: askChatFolderOf, words: { modelGone: ASK_MODEL_GONE_LINE, pickModel: ASK_MODEL_UNREADABLE_LINE, noModel: ASK_NO_MODEL_LINE, notKept: ASK_CHAT_SERVER_ERROR } });

/** On a shared server a conversation is in no answer before someone chooses Remember: which of the rooms asked have one. Three are named, the rest counted. */
function notRememberedLine(rooms: readonly string[]): string {
	if (rooms.length === 0) return "";
	const named = rooms.length > 3 ? [...rooms.slice(0, 3), `${rooms.length - 3} more room${rooms.length === 4 ? "" : "s"}`] : rooms;
	const names = named.length === 1 ? named[0] : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
	return `Answers can't use the latest conversation${rooms.length === 1 ? "" : "s"} in ${names} yet, because ${rooms.length === 1 ? "it isn't" : "they aren't"} remembered.`;
}
/** Ask your rooms says when not every note went to the model. */
const ASK_SOME_NOTES_LINE = "Your rooms remember too much to read at once, so some notes were left out. Pick fewer rooms to include more.";
const ASK_SOME_NOTES_ONE_ROOM_LINE = "This room remembers too much to read at once, so some notes were left out.";
/** An answer still being written is sent at most this often. */
const ASK_SEND_MS = 60;

// Hivemind: chat with your memory across all rooms. Read-only for memory:
// retrieves memory, asks the active model one question, returns the answer +
// the rooms it consulted. Requires a connected model (auth-gated). With the
// page's chatId, the question and its outcome are kept in the person's chat;
// a chatId that isn't the kept chat's saves nothing, calls no model and gets
// the kept chat back. With `stream`, a question that reaches the model is
// answered in lines of JSON: the answer so far, again and again, then what the
// plain answer would be.
app.post("/api/memory/ask", async (req, reply) => {
	const body = (req.body ?? {}) as { question?: string; rooms?: unknown; history?: unknown; chatId?: unknown; model?: unknown; modelPicked?: unknown; stream?: unknown; id?: unknown };
	const question = String(body.question ?? "").trim().slice(0, ASK_QUESTION_CHARS);
	if (!question) return reply.code(400).send({ error: "Ask a question." });
	let folder: string | null;
	try {
		folder = askChatFolderOf(req);
	} catch (e) {
		app.log.warn(chatFailureLog(e), "ask chat folder failed");
		return reply.code(500).send({ ok: false, reason: "error", message: ASK_CHAT_SERVER_ERROR });
	}
	const keep = folder && typeof body.chatId === "string" ? { folder, chatId: body.chatId } : null;

	// Optional room scope (1-to-many) and prior conversation for follow-ups.
	// The scope is cut to the viewer's rooms before any room is read: a room
	// outside them is dropped as if never named, the same as a room that does
	// not exist, and a scope with nothing left answers like one with no memory.
	const viewer = await viewerOf(req);
	const named = Array.isArray(body.rooms) ? [...new Set(body.rooms.map((r) => String(r).trim()).filter(Boolean))] : undefined;
	let rooms = named?.filter((id) => viewer === "every room" || viewer.has(id));
	const keptRooms: AskRooms = rooms ? [...rooms] : "all";

	// The question is kept as it begins, in the same synchronous step that
	// checks the chat; a refusal before any model call is kept with its line.
	const begin = (outcome?: AskOutcome) => {
		if (!keep) return { is: "not kept" } as const;
		try {
			return startAskExchange(keep.folder, keep.chatId, keptRooms, question, outcome);
		} catch (e) {
			app.log.warn(chatFailureLog(e), "ask chat write failed");
			return { is: "write failed" } as const;
		}
	};
	const notBegun = (start: ReturnType<typeof begin>) =>
		start.is === "stale" ? { ok: false, reason: "stale-chat", chat: start.chat }
		: start.is === "full" ? { ok: false, reason: "chat-full" }
		: start.is === "unreadable" ? { ok: false, reason: "chat-unreadable" }
		: start.is === "write failed" ? { ok: false, reason: "error", message: ASK_CHAT_SERVER_ERROR }
		: null;
	const refuse = (reason: string, message: string) => {
		const start = begin({ state: "failed", message });
		return notBegun(start) ?? { ok: false, reason, message, ...(start.is === "started" ? { chat: start.chat } : {}) };
	};

	if (rooms?.length === 0) return refuse("no-memory", "No memory in the selected rooms to answer from.");
	// A remote device's ask is always scoped away from hidden rooms: an
	// unscoped ask becomes "every exposed room", a scoped one loses its
	// hidden entries, and an all-hidden scope answers exactly like a scope
	// with no memory, so nothing about hidden rooms is inferable.
	if ((req as any).exxRemoteDevice && remoteRoomExposure.hiddenRooms().size > 0) {
		const scoped = rooms ?? listPersistentAgents(viewer).map((agent) => agent.id);
		rooms = scoped.filter((id) => !remoteRoomExposure.isHidden(id));
		if (rooms.length === 0) {
			return { ok: false, reason: "no-memory", message: "No memory in the selected rooms to answer from." };
		}
	}

	// On the desktop the model shown under the box answers, whichever rooms are
	// asked: the one the page sends, else the pick or the one that answered
	// last, else one on the provider all those rooms chat with (ask-model.ts).
	// On a shared server, one room asked: that room's memory model. Several (or
	// all): the memory default for new rooms, since no single room's row speaks
	// for them; a room whose own Memory model is on another provider is left out.
	const memoryCatalog = createRoomModelCatalog();
	const sentModel = askModelSent(body);
	const answers = isSharedServer() ? null : whoAnswers(roomsWithNotes(viewer, rooms), sentModel, memoryCatalog);
	if (answers?.is === "to pick") return refuse("no-model", ASK_MODEL_UNREADABLE_LINE);
	const memoryDefault = answers?.is === "the rooms' own" ? answers.model : resolveAiDefault("memory", memoryCatalog);
	const picked = answers?.is === "picked" ? answers.model : null;
	if (picked && !memoryCatalog.availability(picked, "memory").ok) return refuse("no-model", ASK_MODEL_GONE_LINE);
	const oneRoom = isSharedServer() && rooms && rooms.length === 1;
	const memoryResolution = oneRoom ? resolveRoomModel(rooms![0]!, "memory", memoryCatalog) : memoryDefault;
	// HiveMind is not in the room, so a refusal names the room asked.
	let askedRoom: { room: string } | undefined;
	if (oneRoom) try { askedRoom = { room: getPersistentAgentStatus(rooms![0]!).displayName || rooms![0]! }; } catch { askedRoom = { room: rooms![0]! }; }
	const memoryRefusal = picked ? null : roomModelUnavailableError(memoryResolution, "memory", roomModelNames(memoryCatalog), isSharedServer() || memoryResolution.reason === "damaged" ? askedRoom ?? "defaults" : "ask");
	if (memoryRefusal) return refuse("no-model", memoryRefusal.message);
	const modelLock: AskModel = picked ?? memoryResolution.effective ?? { provider: "", model: "" };
	const registry = getWebChatModelRegistry();
	const model = registry.find(modelLock.provider, modelLock.model);
	if (!model || !registry.hasConfiguredAuth(model)) {
		return refuse("no-model", isSharedServer() ? "Memory chat has no model yet. Ask your admin to add one in Settings, AI models." : ASK_NO_MODEL_LINE);
	}

	// A room's memory goes nowhere when its model choices can't be read; on a
	// shared server, of several rooms, only to its own Memory model's provider.
	const leaveOut = (id: string): AskLeftOutReason | null => {
		const own = resolveRoomModel(id, "memory", memoryCatalog, {}, memoryDefault);
		if (own.reason === "damaged") return "damaged";
		return !isSharedServer() || (own.chosen ?? own.effective)?.provider === modelLock.provider ? null : "other-provider";
	};
	// Earlier answers go back only to the provider that gave them; the person's own questions always do.
	const history = askHistoryForModel(body.history, modelLock.provider);
	// What a follow-up is about often stands only in the questions before it.
	const about = [...history.filter((m) => m.role === "You").map((m) => m.content), question].join("\n");
	const asked = buildMemoryAskContext(viewer, about, undefined, rooms, oneRoom ? undefined : leaveOut);
	const { context, leftOut } = asked;
	const otherProvider = leftOut.filter((row) => row.reason === "other-provider").map((row) => row.room);
	const damaged = leftOut.filter((row) => row.reason === "damaged").map((row) => row.room);
	const unread = leftOut.filter((row) => row.reason === "unread").map((row) => row.room);
	const note = [
		otherProvider.length === 0 ? "" : otherProvider.length === 1 ? `Left out: ${otherProvider[0]}, uses a different AI provider.` : `Left out: ${otherProvider.slice(0, -1).join(", ")} and ${otherProvider[otherProvider.length - 1]}, they use a different AI provider.`,
		damaged.length === 0 ? "" : roomModelsDamagedLine({ rooms: damaged }, !isSharedServer()),
		unread.length === 0 ? "" : unread.length === 1 ? `Left out: ${unread[0]}. The memory there can't be read now.` : `Left out: ${unread.slice(0, -1).join(", ")} and ${unread[unread.length - 1]}. The memory there can't be read now.`,
		!asked.someNotes ? "" : asked.rooms.length === 1 && rooms?.length === 1 ? ASK_SOME_NOTES_ONE_ROOM_LINE : ASK_SOME_NOTES_LINE,
		isSharedServer() ? notRememberedLine(asked.inConversation) : "",
	].filter(Boolean).join(" ") || undefined;
	if (!context.trim()) {
		const noMemory = rooms && rooms.length ? "No memory in the selected rooms to answer from." : "No room memory yet to answer from.";
		// Every room left out can't be read: refused as one such room is.
		return refuse(damaged.length > 0 && otherProvider.length === 0 ? "no-model" : "no-memory", note ?? noMemory);
	}

	// Fold prior turns into the trigger so follow-ups have context.
	const trigger = history.length
		? `Conversation so far:\n\n${history.map((m) => `${m.role}: ${m.content}`).join("\n\n")}\n\nYou: ${question}`
		: question;

	const systemPrompt = memoryAskPrompt(asked, localDateStamp(new Date()));

	const start = begin();
	const refused = notBegun(start);
	if (refused) return refused;
	// The outcome lands in the chat only while it is still the kept one: after New chat it is dropped.
	const end = (result: { ok: true; answer: string; sources: string[]; marks: AskMark[]; provider: string; note?: string } | { ok: false; reason: string; message: string }, mayBeOf?: string[]) => {
		if (start.is !== "started") return result;
		const outcome: AskOutcome = result.ok
			? { state: "answered", answer: result.answer, sources: result.sources, marks: result.marks, provider: result.provider, ...(result.note ? { note: result.note } : {}), ...(mayBeOf ? { mayBeOf } : {}) }
			: { state: "failed", message: result.message };
		let chat: AskChat | null = null;
		try {
			chat = endAskExchange(keep!.folder, keep!.chatId, start.exchangeId, outcome);
		} catch (e) {
			app.log.warn(chatFailureLog(e), "ask chat write failed");
		}
		return chat ? { ...result, chat } : result;
	};

	// No room is asked for, so the usage row names the person who asked.
	const who = await serverHooks().whoIsAsking?.(req);
	const stop = new AbortController();
	const names = [typeof body.id === "string" && /^[\w-]{16,80}$/.test(body.id) && !stops.has(body.id) ? body.id : "", start.is === "started" ? start.exchangeId : ""].filter(Boolean);
	const answer = async (onText?: (soFar: string) => void) => {
		let written = "";
		for (const name of names) stops.set(name, stop);
		try {
			const { text } = await withinLimit(
				runIsolatedLifecycleWorker(
					systemPrompt,
					modelLock,
					resolveAbsorbModel,
					"memory ask worker",
					trigger,
					"memory ask worker produced no text",
					{ agent: "hivemind:memory", kind: "hivemind", who },
					{ callKind: "memory-ask", signal: stop.signal, ...(modelLock.effort ? { thinkingLevel: modelLock.effort } : {}), onText: (soFar) => { written = soFar; onText?.(soFar); } },
				),
				askAnswerMs(modelLock.effort),
				() => {
					throw new Error("timeout");
				},
			);
			const { text: answer, sources, marks } = readAskAnswer(text, asked.rooms);
			if (!isSharedServer()) keepAnswered({ provider: modelLock.provider, model: modelLock.model }, sentModel.justPicked);
			return end({ ok: true, answer, sources, marks, provider: modelLock.provider, ...(note ? { note } : {}) });
		} catch (e) {
			if (stop.signal.aborted) {
				// What was already written stays, as it does in a room.
				const { text: answer, sources, marks } = readAskAnswer(written, asked.rooms);
				if (answer.trim()) return end({ ok: true, answer, sources, marks, provider: modelLock.provider, note: note ? `${note} ${ASK_STOPPED}` : ASK_STOPPED }, answer.slice(marks.at(-1)?.at ?? 0).trim() ? [...asked.rooms] : undefined);
				return end({ ok: false, reason: "stopped", message: ASK_STOPPED });
			}
			// A question that ran out its minute has no provider failure to read codes from.
			app.log.warn((e as Error).message === "timeout" ? { cause: "busy:timed-out" } : { ...providerFailureLogFields(e, modelLock.provider) }, "memory ask failed");
			// One room asked: its own Memory model, in its Room settings. Several: the Memory default. The desktop offers neither.
			const where = isSharedServer() ? askedRoom ?? "defaults" : "ask";
			if (e instanceof SpendingLimitError) return end({ ok: false, reason: "spending-limit", message: e.message });
			const closed = signInsClosedWords(e);
			if (closed) return end({ ok: false, reason: "error", message: closed });
			const refusedModel = (picked && !(answers?.is === "picked" && answers.byItself) && (notOnAccountLine(e, modelLock, where) ?? notOfferedLine(e, modelLock, where)) ? ASK_MODEL_GONE_LINE : undefined) ?? notOnAccountLine(e, modelLock, where) ?? notOfferedLine(e, modelLock, where);
			if (refusedModel) return end({ ok: false, reason: "no-model", message: refusedModel });
			const failure = turnFailureOf((e as Error).message, false, modelLock.provider);
			const unreached = failure === "connection" || failure === "local-connection" ? failure : undefined;
			if (unreached) noteUnreached(modelLock.provider, unreached);
			const msg = (e as Error).message === "timeout"
				? "That took too long: the model didn't respond. Try again."
				: unreached ? `Your AI ${unreachedCause(unreached)}. ${unreachedWayOn(unreached)}`
				: "Couldn't answer right now: check your model connection in AI models.";
			// On a shared server the model connection is the admin's.
			const message = isSharedServer() && (e as Error).message !== "timeout" ? "Couldn't answer right now. Try again in a moment; if it repeats, tell your admin." : msg;
			return end({ ok: false, reason: (e as Error).message === "timeout" ? "timeout" : "error", message });
		} finally {
			for (const name of names) stops.delete(name);
		}
	};
	if (body.stream !== true) return answer();
	const lines = new PassThrough();
	// The page may have gone; the answer is kept all the same.
	lines.on("error", () => {});
	const write = (line: unknown) => { if (!lines.destroyed) lines.write(`${JSON.stringify(line)}\n`); };
	let sentAt = 0;
	void answer((soFar) => {
		if (Date.now() - sentAt < ASK_SEND_MS) return;
		sentAt = Date.now();
		write({ soFar: readAskAnswer(soFar, asked.rooms).text });
	}).then(write).finally(() => lines.end());
	return reply.type("application/x-ndjson").send(lines);
});

// The finder (find.ts), asked on every letter typed: over the rooms this request's person may see, a phone's hidden ones left out.
app.get("/api/find", async (req, reply) => {
	const { q, notes, messages, files, days: asked, rest, dayed } = (req.query as Partial<Record<"q" | "notes" | "messages" | "files" | "days" | "rest" | "dayed", unknown>> | undefined) ?? {};
	try {
		const rooms = await listedRoomsFor(req);
		const typed = String(q ?? "").slice(0, 200);
		// Nothing typed yet: the finder has opened, and what it will search is read behind the answer.
		const folders = atTheComputer(req, "folder-files");
		if (!typed.trim()) setImmediate(() => void warmFind(rooms, folders).catch(() => {}));
		else if (folders) await readFindFiles(rooms.filter((room) => room.exists).map((room) => room.id));
		const reader = { senderOf: writersFor(req), shown: { notes: Number(notes), messages: Number(messages), files: Number(files) }, folders, withoutFiles: onlyLooks(req) };
		const found = find(rooms, typed, reader);
		const away = typed.trim() ? archivedRoomsToSearch(await viewerOf(req)).filter((room) => !(req as any).exxRemoteDevice || !remoteRoomExposure.isHidden(room.id)) : [];
		const archived = findArchived(away, typed, reader);
		const days = readFindDays(asked);
		return { ...found, ...(archived.length > 0 ? { archived } : {}), ...(days.length > 0 ? { ofDays: findOfDays(rooms, String(rest ?? "").slice(0, 200), { ...reader, days }, Number(dayed)) } : {}) };
	} catch (e) {
		// The error's kind alone: its words could hold what was typed.
		app.log.warn({ errName: e instanceof Error ? e.name : "Error" }, "a search over the rooms failed");
		return reply.code(500).send({ error: "Your rooms couldn't be searched just now." });
	}
});
