import { PassThrough } from "node:stream";
import type { FastifyRequest } from "fastify";
import { viewerOf } from "./persistent-agent-status.js";
import { listPersistentAgents, readPersistentAgentReviewTargetEstimatedTokens, getPersistentAgentStatus, validatePersistentAgentId, isPersistentAgentArchived } from "./persistent-agents.js";
import { readPersistentRoomMaintenanceSettings, overMemoryBudget, MEMORY_BUDGET_DEFAULT_TOKENS } from "./persistent-room-maintenance-settings.js";
import { settleMemoryBudget } from "./memory-entries-store.js";
import { createRoomModelCatalog, resolveRoomModel, resolveAiDefault, roomModelUnavailableError } from "./room-models.js";
import { registerUsageApi } from "./usage-api.js";
import { listArchivedPersistentAgents } from "./persistent-agent-archive.js";
import { shownRoomName } from "./room-name.js";
import { contentRoomOf, isLinkedRoomId, linkedRoomName } from "./room-content-source.js";
import { buildMemoryOverview, buildMemoryDigest, searchMemory, buildRoomMemory, readMemoryArea, readConversationTranscript, listMemoryConversations, MEMORY_EVENT_DIFF_KINDS, readMemoryEventDiff, readMemoryNotesView, readMemorySnapshotAt } from "./memory-api.js";
import { notOnAccountLine, notOfferedLine, providerFailureLogFields } from "./model-call-causes.js";
import { roomModelsDamagedLine } from "./model-not-offered.js";
import { buildHome } from "./home-api.js";
import { askModelFrom, readAskModelPick, writeAskModelPick } from "./ask-model.js";
import { type AskLeftOutReason, buildMemoryAskContext, memoryAskPrompt, readAskAnswer } from "./memory-ask.js";
import { localDateStamp } from "./room-state-message.js";
import { app } from "./server-app.js";
import { isSharedServer, roomSharingOf, serverHooks } from "./server-hooks.js";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { ASK_QUESTION_CHARS, askHistoryForModel, type AskChat, type AskRooms } from "./ask-chat.js";
import { type AskOutcome, clearAskChat, endAskExchange, readAskChatForPage, startAskExchange } from "./ask-chat-store.js";
import { settledRoomStatus } from "./room-status.js";
import { remoteRoomExposure } from "./request-checks.js";
import { getWebChatModelRegistry, roomModelNames, webChatProviderLabel } from "./ai-models.js";
import { resolveAbsorbModel, runIsolatedLifecycleWorker } from "./ai-profile-models.js";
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

// --- room memory telemetry (read-only) ------------------------------------
//
// Surfaces the memory each room builds through the checkpoint architecture:
// current L1b size, growth over checkpoints, topic map, and absorb backlog.
// Read-only — never mutates memory. See memory-api.ts.

// For remote devices, memory aggregations must not leak hidden rooms: the
// room rows are filtered and every total is recomputed from the filtered
// set, so neither names nor counts betray a hidden room's existence.
function filterMemoryOverviewForRemote(overview: ReturnType<typeof buildMemoryOverview>): ReturnType<typeof buildMemoryOverview> {
	if (remoteRoomExposure.hiddenRooms().size === 0) return overview;
	const rooms = overview.rooms.filter((room) => !remoteRoomExposure.isHidden(room.id));
	return {
		...overview,
		rooms,
		totals: {
			rooms: rooms.length,
			l1bTokens: rooms.reduce((sum, r) => sum + r.l1bTokens, 0),
			notes: rooms.reduce((sum, r) => sum + r.notes, 0),
			noteTopics: rooms.reduce((sum, r) => sum + r.noteTopics, 0),
			checkpoints: rooms.reduce((sum, r) => sum + r.checkpoints, 0),
			recentContextBacklog: rooms.reduce((sum, r) => sum + r.recentContextBacklog, 0),
			roomsNeedingAbsorb: rooms.filter((r) => r.needsAbsorb).length,
			composition: {
				deep: rooms.reduce((sum, r) => sum + r.composition.deep, 0),
				active: rooms.reduce((sum, r) => sum + r.composition.active, 0),
				recent: rooms.reduce((sum, r) => sum + r.composition.recent, 0),
				chronos: rooms.reduce((sum, r) => sum + r.composition.chronos, 0),
			},
		},
	};
}

// Each row carries the asker's sharing of the room, as the room list's rows do,
// so Ask your rooms says who may Remember there from the same read.
app.get("/api/memory/overview", async (req, reply) => {
	try {
		const built = buildMemoryOverview(await viewerOf(req));
		const overview = (req as any).exxRemoteDevice ? filterMemoryOverviewForRemote(built) : built;
		return { ...overview, rooms: overview.rooms.map((room) => ({ ...room, ...roomSharingOf(req, room.id) })) };
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to build memory overview");
		return reply.code(500).send({ error: "Failed to read memory." });
	}
});

// Memory page: per-room breakdown (budget share + weekly deep delta). Read-only
// aggregation over the same sources as /api/memory/overview, joined with the
// room's memory budget from its maintenance settings. All token figures are
// measured (chars/4, the estimate used everywhere else); the weekly deep
// delta is computed strictly from recorded Learn/Review/checkpoint events,
// never extrapolated.
app.get("/api/memory/room-memory", async (req, reply) => {
	try {
		const viewer = await viewerOf(req);
		const overview = (req as any).exxRemoteDevice ? filterMemoryOverviewForRemote(buildMemoryOverview(viewer)) : buildMemoryOverview(viewer);
		const weekStart = overview.generatedAt - 7 * 24 * 3600 * 1000;
		return {
			generatedAt: overview.generatedAt,
			rooms: overview.rooms.map((room) => {
				settleMemoryBudget(room.id);
				const settings = readPersistentRoomMaintenanceSettings(room.id);
				// series is oldest → newest; every point carries the measured
				// Deep Memory size after that event (`consolidated`).
				const inWindow = room.series.filter((p) => p.ts >= weekStart);
				const before = room.series.filter((p) => p.ts < weekStart);
				const weekly =
					room.series.length === 0
						? { recorded: false, events: 0, deepDelta: 0, wholeHistory: false }
						: inWindow.length === 0
							? { recorded: true, events: 0, deepDelta: 0, wholeHistory: false }
							: {
									recorded: true,
									events: inWindow.length,
									deepDelta:
										inWindow[inWindow.length - 1].consolidated -
										(before.length ? before[before.length - 1].consolidated : 0),
									wholeHistory: before.length === 0,
								};
				return {
					id: room.id,
					totalTokens: room.l1bTokens,
					deepTokens: room.composition.deep,
					recentTokens: room.composition.recent,
					otherTokens: room.composition.active + room.composition.chronos,
					budgetTokens: settings.memoryBudgetTokens,
					// The budget binds on the review target (Deep Memory + Active
					// Items), not the whole file — the bar renders these two
					// server-computed fields and never re-derives the comparison.
					// The numerator comes from the same function the status block
					// uses, NOT from `composition` (whose legacy-topology fallback
					// counts the whole file): two extraction paths would let two
					// surfaces disagree over/under for the same room.
					...((): { reviewTargetTokens: number; overBudget: boolean } => {
						const reviewTargetTokens = readPersistentAgentReviewTargetEstimatedTokens(room.id) ?? 0;
						return { reviewTargetTokens, overBudget: overMemoryBudget(reviewTargetTokens, settings.memoryBudgetTokens) };
					})(),
					// updatedAt stamps on ANY settings write (e.g. the fast-path toggle),
					// so only an actual non-default budget counts as customized.
					budgetCustomized: settings.memoryBudgetTokens !== MEMORY_BUDGET_DEFAULT_TOKENS,
					weekly,
				};
			}),
		};
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to build room-memory breakdown");
		return reply.code(500).send({ error: "Failed to read memory." });
	}
});

app.get("/api/memory/digest", async (req, reply) => {
	const q = (req.query as { since?: string } | undefined) ?? {};
	const parsed = Number(q.since);
	// Default to the last 7 days when no valid `since` is given.
	const since = Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now() - 7 * 24 * 3600 * 1000;
	try {
		const digest = buildMemoryDigest(await viewerOf(req), since);
		if (!(req as any).exxRemoteDevice || remoteRoomExposure.hiddenRooms().size === 0) return digest;
		const rooms = digest.rooms.filter((room) => !remoteRoomExposure.isHidden(room.id));
		const top = [...rooms].sort((a, b) => b.addedChars - a.addedChars)[0];
		return {
			...digest,
			rooms,
			totals: {
				newCheckpoints: rooms.reduce((sum, r) => sum + r.newCheckpoints, 0),
				newReviews: rooms.reduce((sum, r) => sum + r.newReviews, 0),
				roomsChanged: rooms.length,
				addedChars: rooms.reduce((sum, r) => sum + r.addedChars, 0),
				topRoom: top ? top.displayName : null,
			},
		};
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to build memory digest");
		return reply.code(500).send({ error: "Failed to read memory." });
	}
});

// What Home shows of every room at once (home-api.ts): the person's own rooms, and on a phone none that is hidden from it.
app.get("/api/home", async (req, reply) => {
	try {
		return buildHome(await viewerOf(req), (roomId) => !(req as any).exxRemoteDevice || !remoteRoomExposure.isHidden(roomId));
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
	return isSharedServer() ? null : productAppStatePath("ask-your-rooms");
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

// The model Ask your rooms answers with: the person's pick, else the Memory model (ask-model.ts).
app.get("/api/memory/ask/model", async () => {
	const pick = readAskModelPick();
	return { model: pick.is === "picked" ? pick.model : pick.is === "none" ? resolveAiDefault("memory").effective : null };
});

app.put("/api/memory/ask/model", async (req, reply) => {
	const model = askModelFrom(req.body);
	if (!model || !createRoomModelCatalog().availability(model, "memory").ok) return reply.code(400).send({ error: ASK_MODEL_GONE_LINE });
	writeAskModelPick(model);
	return { model };
});
const ASK_MODEL_GONE_LINE = "This model can't answer right now. Pick another one.";
const ASK_MODEL_UNREADABLE_LINE = "Pick the model that answers here.";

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

// The questions being answered now, so Stop reaches the model. Each is found by
// who asks it (on a shared server the person, from a paired device that device)
// and the random id its page made for it. Only a running answer is held here,
// and it goes when that answer ends.
const runningAsks = new Map<string, AbortController>();
/** Who asks: no room is asked for, so the usage row names them; and Stop finds their question by them. */
async function askerOf(req: FastifyRequest) {
	const who = await serverHooks().whoIsAsking?.(req);
	const device = (req as { exxRemoteDevice?: { id: string } }).exxRemoteDevice?.id ?? null;
	return { who, stopKey: (askId: string) => JSON.stringify([device, who?.space ?? null, who?.person ?? null, askId]) };
}
const askIdFrom = (raw: unknown): string | null => (typeof raw === "string" && /^[A-Za-z0-9-]{16,64}$/.test(raw) ? raw : null);

// Hivemind: chat with your memory across all rooms. Read-only for memory:
// retrieves memory, asks the active model one question, returns the answer +
// the rooms it consulted. Requires a connected model (auth-gated). With the
// page's chatId, the question and its outcome are kept in the person's chat;
// a chatId that isn't the kept chat's saves nothing, calls no model and gets
// the kept chat back. With `stream`, a question that reaches the model is
// answered in lines of JSON: the answer so far, again and again, then what the
// plain answer would be.
app.post("/api/memory/ask", async (req, reply) => {
	const body = (req.body ?? {}) as { question?: string; rooms?: unknown; history?: unknown; chatId?: unknown; model?: unknown; stream?: unknown; askId?: unknown };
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
	const asker = await askerOf(req);
	// What Stop aborts: the model call takes it.
	const stop = new AbortController();
	const askId = askIdFrom(body.askId);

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
	// asked: the one the page sends, else the pick, else the Memory default.
	// On a shared server, one room asked: that room's memory model. Several (or
	// all): the memory default for new rooms, since no single room's row speaks
	// for them; a room whose own Memory model is on another provider is left out.
	const memoryCatalog = createRoomModelCatalog();
	const memoryDefault = resolveAiDefault("memory", memoryCatalog);
	const kept = isSharedServer() || askModelFrom(body.model) ? null : readAskModelPick();
	if (kept?.is === "unreadable") return refuse("no-model", ASK_MODEL_UNREADABLE_LINE);
	const picked = isSharedServer() ? null : askModelFrom(body.model) ?? (kept?.is === "picked" ? kept.model : null);
	if (picked && !memoryCatalog.availability(picked, "memory").ok) return refuse("no-model", ASK_MODEL_GONE_LINE);
	const oneRoom = isSharedServer() && rooms && rooms.length === 1;
	const memoryResolution = oneRoom ? resolveRoomModel(rooms![0]!, "memory", memoryCatalog) : memoryDefault;
	// HiveMind is not in the room, so a refusal names the room asked.
	let askedRoom: { room: string } | undefined;
	if (oneRoom) try { askedRoom = { room: getPersistentAgentStatus(rooms![0]!).displayName || rooms![0]! }; } catch { askedRoom = { room: rooms![0]! }; }
	const memoryRefusal = picked ? null : roomModelUnavailableError(memoryResolution, "memory", roomModelNames(memoryCatalog), isSharedServer() || memoryResolution.reason === "damaged" ? askedRoom ?? "defaults" : "ask");
	if (memoryRefusal) return refuse("no-model", memoryRefusal.message);
	const modelLock = picked ?? memoryResolution.effective ?? { provider: "", model: "" };
	const registry = getWebChatModelRegistry();
	const model = registry.find(modelLock.provider, modelLock.model);
	if (!model || !registry.hasConfiguredAuth(model)) {
		return refuse("no-model", isSharedServer() ? "Memory chat has no model yet. Ask your admin to add one in Settings, AI models." : "Connect a model in AI models to chat with your memory.");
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
	const note = [
		otherProvider.length === 0 ? "" : otherProvider.length === 1 ? `Left out: ${otherProvider[0]}, uses a different AI provider.` : `Left out: ${otherProvider.slice(0, -1).join(", ")} and ${otherProvider[otherProvider.length - 1]}, they use a different AI provider.`,
		damaged.length === 0 ? "" : roomModelsDamagedLine({ rooms: damaged }, !isSharedServer()),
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
	type Stopped = { ok: false; reason: "stopped"; answer: string; sources: string[]; provider: string };
	const end = (result: { ok: true; answer: string; sources: string[]; provider: string; note?: string } | { ok: false; reason: string; message: string } | Stopped) => {
		if (start.is !== "started") return result;
		const outcome: AskOutcome = result.ok
			? { state: "answered", answer: result.answer, sources: result.sources, provider: result.provider, ...(result.note ? { note: result.note } : {}) }
			: "message" in result ? { state: "failed", message: result.message }
			: { state: "stopped", answer: result.answer, sources: result.sources, provider: result.provider };
		let chat: AskChat | null = null;
		try {
			chat = endAskExchange(keep!.folder, keep!.chatId, start.exchangeId, outcome);
		} catch (e) {
			app.log.warn(chatFailureLog(e), "ask chat write failed");
		}
		return chat ? { ...result, chat } : result;
	};

	// Stopped: the answer as far as it came is kept, maybe nothing.
	let soFar = "";
	const stopped = () => {
		const { text, sources } = readAskAnswer(soFar, asked.rooms);
		return end({ ok: false, reason: "stopped", answer: text, sources, provider: modelLock.provider });
	};
	const answer = async (onText?: (soFar: string) => void) => {
		// Stop reaches the question while its answer is being made, also once the page has gone. It is in place before
		// the answer's first byte, which is when the page first sends Stop here.
		const key = askId ? asker.stopKey(askId) : null;
		if (key) runningAsks.set(key, stop);
		try {
			const { text } = await withinLimit(
				runIsolatedLifecycleWorker(
					systemPrompt,
					modelLock,
					resolveAbsorbModel,
					"memory ask worker",
					trigger,
					"memory ask worker produced no text",
					{ agent: "hivemind:memory", kind: "hivemind", who: asker.who },
					{ callKind: "memory-ask", signal: stop.signal, onText: (text) => { soFar = text; onText?.(text); } },
				),
				60_000,
				() => {
					throw new Error("timeout");
				},
			);
			const { text: answer, sources } = readAskAnswer(text, asked.rooms);
			return end({ ok: true, answer, sources, provider: modelLock.provider, ...(note ? { note } : {}) });
		} catch (e) {
			if (stop.signal.aborted) return stopped();
			// A question that ran out its minute has no provider failure to read codes from.
			app.log.warn((e as Error).message === "timeout" ? { cause: "busy:timed-out" } : { ...providerFailureLogFields(e, modelLock.provider) }, "memory ask failed");
			// One room asked: its own Memory model, in its Room settings. Several: the Memory default. The desktop offers neither.
			const where = isSharedServer() ? askedRoom ?? "defaults" : "ask";
			const refusedModel = (picked && (notOnAccountLine(e, modelLock, where) ?? notOfferedLine(e, modelLock, where)) ? ASK_MODEL_GONE_LINE : undefined) ?? notOnAccountLine(e, modelLock, where) ?? notOfferedLine(e, modelLock, where);
			if (refusedModel) return end({ ok: false, reason: "no-model", message: refusedModel });
			const msg = (e as Error).message === "timeout"
				? "That took too long: the model didn't respond. Try again."
				: "Couldn't answer right now: check your model connection in AI models.";
			// On a shared server the model connection is the admin's.
			const message = isSharedServer() && (e as Error).message !== "timeout" ? "Couldn't answer right now. Try again in a moment; if it repeats, tell your admin." : msg;
			return end({ ok: false, reason: (e as Error).message === "timeout" ? "timeout" : "error", message });
		} finally {
			if (key && runningAsks.get(key) === stop) runningAsks.delete(key);
		}
	};
	if (body.stream !== true) return answer();
	const lines = new PassThrough();
	// The page may have gone; the answer is kept all the same.
	lines.on("error", () => {});
	const write = (line: unknown) => { if (!lines.destroyed) lines.write(`${JSON.stringify(line)}\n`); };
	// An empty line at once, before any words: from it the page knows the question is here, so its Stop can come.
	lines.write("\n");
	let sentAt = 0;
	void answer((soFar) => {
		if (Date.now() - sentAt < ASK_SEND_MS) return;
		sentAt = Date.now();
		// The provider comes with the words, so an answer stopped before its end can still go back to it.
		write({ soFar: readAskAnswer(soFar, asked.rooms).text, provider: modelLock.provider });
	}).then(write).finally(() => lines.end());
	return reply.type("application/x-ndjson").send(lines);
});

// Stop: the question this page asked with this id stops where its answer is. Whether one was running comes back.
app.post("/api/memory/ask/stop", async (req, reply) => {
	const askId = askIdFrom((req.body as { askId?: unknown } | undefined)?.askId);
	if (!askId) return reply.code(400).send({ error: "Name the question to stop." });
	const running = runningAsks.get((await askerOf(req)).stopKey(askId));
	running?.abort();
	return { stopped: !!running };
});

app.get("/api/memory/search", async (req) => {
	const q = (req.query as { q?: string; room?: string } | undefined) ?? {};
	const query = String(q.q ?? "").slice(0, 200);
	const room = q.room ? String(q.room) : undefined;
	let hits = query.trim() ? searchMemory(await viewerOf(req), query, room) : [];
	// A hidden room searches like a nonexistent one (zero hits either way),
	// and cross-room hits from hidden rooms are dropped.
	if ((req as any).exxRemoteDevice && remoteRoomExposure.hiddenRooms().size > 0) {
		hits = hits.filter((hit) => !remoteRoomExposure.isHidden(hit.roomId));
	}
	return { query, hits };
});

app.get("/api/memory/rooms/:id", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	try {
		return buildRoomMemory(status);
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to build room memory");
		return reply.code(500).send({ error: "Failed to read this room's memory." });
	}
});

// Read one memory area's actual content (read-only) — powers the
// click-to-read memory map in the Memory view.
app.get("/api/memory/rooms/:id/area", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	const name = String((req.query as { name?: string } | undefined)?.name ?? "").slice(0, 120);
	if (!name.trim()) return reply.code(400).send({ error: "Which area?" });
	const area = readMemoryArea(id, name);
	if (!area) return reply.code(404).send({ error: "No such memory area." });
	return area;
});

// Read the conversation a memory came from (read-only) — powers the
// provenance receipt's "open the conversation" in the Memory view. The chain
// is what the records prove: checkpoint id → event record → closed thread.
app.get("/api/memory/rooms/:id/conversation", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	const checkpoint = String((req.query as { checkpoint?: string } | undefined)?.checkpoint ?? "").slice(0, 120);
	if (!checkpoint.trim()) return reply.code(400).send({ error: "Which checkpoint?" });
	try {
		const transcript = readConversationTranscript(id, checkpoint);
		if (!transcript) return reply.code(404).send({ error: "Room not found." });
		return transcript;
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to read conversation transcript");
		return reply.code(500).send({ error: "Failed to read this conversation." });
	}
});

// Every conversation the room has kept (read-only) — powers the memorized
// conversations list in the Memory view: one row per checkpoint record,
// newest first, saying whether it still waits and whether it can be opened.
app.get("/api/memory/rooms/:id/conversations", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	try {
		return { conversations: listMemoryConversations(id) };
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to list memory conversations");
		return reply.code(500).send({ error: "Failed to read this room's memory." });
	}
});

// What a history row actually changed (read-only) — powers "What changed" on
// the memory history: a Memorize, a Review, a hand edit, the migration or an
// undo. Before = the record's own archived snapshot; after = the next recorded
// state in the archive chain (or today's document).
app.get("/api/memory/rooms/:id/event-diff", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	const q = (req.query as { kind?: string; event?: string } | undefined) ?? {};
	const kind = MEMORY_EVENT_DIFF_KINDS.find((known) => known === String(q.kind ?? ""));
	if (!kind) return reply.code(400).send({ error: "Which kind of event?" });
	const event = String(q.event ?? "").slice(0, 120);
	if (!event.trim()) return reply.code(400).send({ error: "Which event?" });
	try {
		const diff = readMemoryEventDiff(id, kind, event);
		if (!diff) return reply.code(404).send({ error: "No stored snapshots for this event." });
		return diff;
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to read memory event diff");
		return reply.code(500).send({ error: "Failed to read this event's snapshots." });
	}
});

// The room's memory as it was at a past moment (read-only) — powers time
// travel in the Memory view, from the recorded archive chain only. With
// `view=notes` it is the memory as the room reads it instead: notes and open
// items only, in the words a person reads — today's file, or with `at` the
// recorded state at that moment.
app.get("/api/memory/rooms/:id/snapshot", async (req, reply) => {
	const raw = String((req.params as { id: string }).id ?? "");
	let id: string;
	try {
		id = validatePersistentAgentId(raw);
	} catch {
		return reply.code(400).send({ error: "Invalid room id." });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: "Room not found." });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: "Room is archived." });
	const query = (req.query as { at?: string; view?: string } | undefined) ?? {};
	if (query.view === "notes") {
		const notesAt = query.at === undefined ? undefined : Number(query.at);
		if (notesAt !== undefined && (!Number.isFinite(notesAt) || notesAt <= 0)) return reply.code(400).send({ error: "Which moment?" });
		try {
			const notes = readMemoryNotesView(id, notesAt);
			if (!notes) return reply.code(404).send({ error: notesAt === undefined ? "No stored memory for this room." : "No stored memory for that moment." });
			return notes;
		} catch (e) {
			app.log.warn({ err: (e as Error).message }, "failed to read memory notes view");
			return reply.code(500).send({ error: "Failed to read this room's memory." });
		}
	}
	const at = Number(query.at);
	if (!Number.isFinite(at) || at <= 0) return reply.code(400).send({ error: "Which moment?" });
	try {
		const snapshot = readMemorySnapshotAt(id, at);
		if (!snapshot) return reply.code(404).send({ error: "No stored memory for that moment." });
		return snapshot;
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "failed to read memory snapshot");
		return reply.code(500).send({ error: "Failed to read the memory snapshot." });
	}
});
