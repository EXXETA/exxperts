// What a room learns by itself, what that costs, and where a person's words go.
//
// With Memory on, a room learns from the open conversation with no click
// (memory-learn.ts): it pays for model calls nobody clicked and writes notes
// nobody approved. This smoke holds the lines around that:
//   - Off by default. With Memory off no trigger calls anything; on, learns
//     run one at a time across rooms, at most two paid tries and four calls per
//     part, and a call the provider refuses is one call that uses up no try;
//     Memory turned off mid-learn stops the calls and the save; a cut
//     learn is continued at a start only with Memory on, and never pays twice
//     for a part it finished.
//   - What leaves. Keys, tokens, passwords, card and account numbers in her
//     messages and in a tool's output never reach a learn's request or a note;
//     a note the model writes with one is refused; a marked entry, a failed
//     attempt and a scheduled run's inner steps never reach the request; the
//     request goes to the conversation's own model, never the Memory model, and
//     a model that can't run is never swapped for another; the log never quotes
//     a learning record it can't read.
//   - After an edit. Her edit of a message a learn read undoes that part's
//     notes and learns the part again once; an edit of one no learn read, or
//     of one whose learn her Undo took back, starts nothing.
//   - Forward only. Nothing at or before the room's start point reaches a
//     request, is counted or is marked learned, whatever the trigger; an
//     unknown start point learns nothing.
//   - Delete conversation. One during a learn stops it: it saves nothing and
//     leaves the conversation's words in no file, the learn's journal
//     included; one after learns leaves every note, archived note, History
//     row and change waiting for her pick as it was.
//   - Her notes. A pin keeps a note from the learn: what the learn would
//     change there stands as its own note beside it, naming the pinned one,
//     and nothing waits for her pick. A note she wrote and did not pin is
//     changed, taken out or ticked where her own messages alone say so, its
//     older words kept in the archive, with its History row and Undo; on the
//     room's reply or what it read, the change stands beside it too.
//   - What leaves without her press. A ticked item, hers too, leaves memory
//     for the archive a week after its tick, with its words, never deleted
//     and never a pinned one; Put back returns it for good.
//
// The rooms run in this process. Every model call goes to a local stand-in
// model that writes a note for each "FACT ..." it reads, and keeps every
// request's body so the smoke can look for what must never leave.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { saysYesToForget } from "./smoke-forget-yes.js";
import { authedFetch, type AuthedFetchInit, freePort, killSmokeServer, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { chatLinesOf, chatOf, factsReply, type LearnCall, type LearnRoom, learnRooms, plantLearnStart, plantMemoryOn, type RoomRequest, SHORTEN_TASK, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

// Starts Remember, Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-learning-hard-line-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const threadCwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(threadCwd, { recursive: true });
// The short patience wait makes a learn that retries behind the count fail at once, not after minutes of waits.
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn", EXXPERTS_TEST_PATIENCE_WAIT_MS: "5" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
let passes = 0;
function pass(label: string): void {
	passes += 1;
	console.log(`  ok  ${label}`);
}
const waitUntil = waitEvery(10, 60_000);

// --- The stand-in model ---------------------------------------------------------

/** The conversation's own model (smoke-segments.ts writes conversations on it too), and the room's Memory model, which differs. */
const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const MEMORY = { provider: "openai-compatible", model: "memory-model" } as const;
const model = await startLearnModel();
/** The models the stand-in provider offers: both by default; leaving one out makes it unable to run. */
function offerModels(ids: string[] = [CHAT.model, MEMORY.model]): void {
	const windows: Record<string, number> = { [CHAT.model]: 32_000, [MEMORY.model]: 128_000 };
	writeLearnModelSettings({ agentDir, appDir, url: model.url, models: ids.map((id) => ({ id, contextWindow: windows[id] })), memoryModel: MEMORY.model });
}
offerModels();

// --- The app, in this process ---------------------------------------------------

const pa = await import("../src/persistent-agents.js");
const learn = await import("../src/memory-learn.js");
const { setMemoryOn } = await import("../src/memory-switch.js");
const { loadUsage } = await import("../src/usage-log.js");
/** The rows Usage holds for a room's learn calls. */
const learnUsageRows = (agentId: string) => loadUsage().filter((row) => row.agent === agentId && row.callKind === "chat-learn").length;
const { runStartupResumes } = await import("../src/memory-resume.js");
const { assertPersistentAgentTurnCanBegin } = await import("../src/persistent-agent-turns.js");
const { addLearnedEntries, readLearnedEntries, readSkippedEntries } = await import("../src/room-learned-mark.js");
const { SECRET_MASK, holdsSecret, maskSecrets } = await import("../src/memory-learn-mask.js");
const { buildPersistentAgentBootContext } = await import("../src/persistent-agent-boot.js");
const { localDay, NEWER_THAN_PINNED, PINNED_SAYS_OTHERWISE } = await import("../src/memory-entries.js");
const { writeSegmentedConversation } = await import("./smoke-segments.js");
const absorb = await import("../src/absorb-run.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { readHeldChanges } = await import("../src/memory-apply.js");
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");
const forgetTool = await import("../src/persistent-room-forget-tool.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { buildPersistentAgentCheckpointTranscriptSource } = await import("../src/persistent-agent-transcript.js");
const { checkpointProposalStillFresh } = await import("../src/persistent-agent-remember-save.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");
const { APP_PROMPT_MARK } = await import("@exxeta/exxperts-runtime");
const { LEARN_NOW_STARTS } = await import("../src/persistent-room-learn-now-tool.js");
const { PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } = await import("../src/persistent-room-tool-policy.js");
const { buildConsultHandoffBlockFromStack } = await import("../src/consult-handoff.js");
const { buildSpecialistHandoffBlock } = await import("../src/specialist-handoff.js");
// Her Memory pane's routes, for her own edit of a note.
await import("../src/room-settings-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

async function send(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}

/** Every file under the home that holds the word. */
function filesHolding(word: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (fs.readFileSync(file, "utf-8").includes(word)) found.push(path.relative(tempHome, file).split(path.sep).join("/"));
		}
	};
	walk(tempHome);
	return found;
}

// --- Rooms and their chat ---------------------------------------------------------

const kit = await learnRooms({ root, cwd: threadCwd, chat: CHAT, model });
const { switchedOn, openThread, makeRoom, said, answered, readTool, notesOf, noteTexts, learnSaves, cutLearnOf, learnNow, letHeldGo, cutInFlight } = kit;
/** Memory's notes with the topic each stands under. */
const notesWithTopic = (agentId: string) => loadMemoryDocument(agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries.map((entry) => ({ topic: topic.title, entry })));
/**
 * A change waiting for her pick on her note, as an earlier learn that held changes left it (a learn now saves beside her
 * note), or as a Review leaves one: in the room's waiting list, and for a learn in its journal with the entries it rests on.
 */
const plantHeld = (room: { agentId: string; threadId: string }, held: { runKind: "chat-learn" | "review"; runId: string; noteId: string; text: string; entryIds?: string[] }) => {
	const runtime = path.join(root, room.agentId, "runtime");
	const heldFile = path.join(runtime, "memory-held.json");
	const store = fs.existsSync(heldFile) ? JSON.parse(fs.readFileSync(heldFile, "utf-8")) : { schemaVersion: 1, held: [], answered: [] };
	const doc = loadMemoryDocument(room.agentId, { migrate: false }).doc;
	const topic = doc.topics.find((each) => each.entries.some((entry) => entry.id === held.noteId))!;
	const hers = { topic: topic.title, section: topic.section, entry: topic.entries.find((entry) => entry.id === held.noteId)! };
	const at = new Date().toISOString();
	store.held.push({ id: `held_${held.runId}`, runKind: held.runKind, runId: held.runId, noteId: held.noteId, readAt: at, heldAt: at, unseen: true, hers, run: { ...hers, entry: { ...hers.entry, text: held.text } }, why: "her-note" });
	fs.mkdirSync(runtime, { recursive: true });
	fs.writeFileSync(heldFile, JSON.stringify(store, null, 2));
	if (held.runKind !== "chat-learn") return;
	const journalFile = path.join(runtime, "learn", `${room.threadId}.json`);
	const journal = fs.existsSync(journalFile) ? JSON.parse(fs.readFileSync(journalFile, "utf-8")) : { schemaVersion: 1 };
	fs.mkdirSync(path.dirname(journalFile), { recursive: true });
	fs.writeFileSync(journalFile, JSON.stringify({ ...journal, learnIds: [...(journal.learnIds ?? []), held.runId], heldFrom: [...(journal.heldFrom ?? []), { runId: held.runId, noteId: held.noteId, entryIds: held.entryIds ?? [] }] }));
};
type Room = LearnRoom;
const plantStart = (agentId: string, learnsFrom: { conversationId: string; entryId: string } | null) => plantLearnStart(path.join(root, agentId), learnsFrom);

const bodiesOf = (calls: LearnCall[]) => calls.map((call) => call.body).join("\n");


// --- A served room ---------------------------------------------------------------------------

let server: ReturnType<typeof startSmokeServer> | null = null;
const WebSocketImpl: any = (await import("ws")).default;
type Frame = Record<string, any>;

/** A page's live connection to a room: the frames it got, and a way to send. */
async function connectRoom(port: number, agentId: string, conversationId: string, extra = ""): Promise<{ frames: Frame[]; send: (frame: Frame) => void; close: () => void }> {
	const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1${extra}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: Frame[] = [];
	socket.addEventListener("message", (event: { data: unknown }) => {
		try { frames.push(JSON.parse(String(event.data))); } catch {}
	});
	saysYesToForget(socket);
	await new Promise<void>((resolve, reject) => {
		socket.addEventListener("open", () => resolve());
		socket.addEventListener("error", () => reject(new Error("the room's live connection failed")));
	});
	await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room's ready frame");
	return { frames, send: (frame) => socket.send(JSON.stringify(frame)), close: () => { try { socket.close(); } catch {} } };
}

/** Her message, sent as the page sends it, through to the answer's end. */
async function sendAndAnswer(live: Awaited<ReturnType<typeof connectRoom>>, text: string): Promise<void> {
	const from = live.frames.length;
	live.send({ type: "prompt", text });
	await waitUntil(() => live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
}

type ServedRequest = (pathname: string, init?: AuthedFetchInit) => Promise<{ status: number; body: any }>;
type ServedRoom = (label: string, memory: boolean) => Promise<{ agentId: string; conversationId: string; l1b: string }>;

/**
 * A room's open conversation from before the current format (its items are what Remember reads, and its turns run on
 * no session file): what is sent with Memory off, and what an answer adds after a message sent into it while the page
 * showed Memory off, never reaches Remember's request; what was sent with Memory on, before and after, does.
 */
async function oldConversationRows(port: number, requestJson: ServedRequest, servedRoom: ServedRoom, servedRoot: string): Promise<void> {
	// `writes`: the room may write files in a folder of its own, as the person may let it.
	const oldConversation = async (label: string, writes = false) => {
		const room = await servedRoom(label, true);
		if (writes) {
			// Inside the served home: a folder the app keeps its temporary files in is refused.
			const root = path.join(tempHome, "served-home", "Documents", room.agentId);
			fs.mkdirSync(root, { recursive: true, mode: 0o700 });
			const workspace = await requestJson(`/api/persistent-agents/${room.agentId}/workspace-default`, { method: "PUT", body: JSON.stringify({ root, displayLabel: "Files", workspaceAccessMode: "localFiles", bashEnabled: true, toolSelection: { kind: "custom", allowedToolNames: ["read", "ls", "write", "edit"] } }) });
			assert(workspace.status === 200, `the room may write files, got ${workspace.status} ${JSON.stringify(workspace.body).slice(0, 200)}`);
		}
		const threadFile = path.join(servedRoot, room.agentId, "runtime", "threads", `${room.conversationId}.json`);
		const record = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		fs.rmSync(path.join(servedRoot, room.agentId, record.runtime.sessionFileRelPath), { force: true });
		const items = [{ kind: "user", id: "old_question", text: "FACT the old chat names Rostock." }, { kind: "assistant", id: "old_answer", text: "Rostock noted." }];
		fs.writeFileSync(threadFile, JSON.stringify({ ...record, runtime: { kind: "transcript-recap-v1" }, items }, null, 2));
		const live = await connectRoom(port, room.agentId, room.conversationId);
		// `carried`: the blocks of consults and task results the next message from the box brings, listed beside its text as
		// the page lists them; the server puts them in front.
		const say = async (id: string, text: string, carried: string[] = []) => {
			const from = live.frames.length;
			live.send({ type: "prompt", id, text, ...(carried.length ? { transfers: carried } : {}) });
			await waitUntil(() => live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
			await waitForTurnSettled(requestJson, room.agentId, `"${text}" settles`);
		};
		const memory = async (on: boolean) => {
			const switched = await requestJson(`/api/persistent-agents/${room.agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on }) });
			assert(switched.status === 200 && switched.body.on === on, `Memory switches ${on ? "on" : "off"}, got ${switched.status}`);
		};
		// Remember as the page asks it: with the conversation's items as the page holds them, and its own copy of a turn the
		// server stored nothing of (`pageCopy`). What its calls were sent.
		const remember = async (pageCopy: object[] = []) => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			assert(thread.runtime.kind === "transcript-recap-v1", `the conversation is still of the old format, got ${thread.runtime.kind}`);
			const since = model.otherCalls.length;
			const proposed = await requestJson(`/api/persistent-agents/${room.agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId: room.conversationId, density: "standard", items: [...thread.items, ...pageCopy] }) });
			const sent = model.otherCalls.slice(since).map((call) => call.body).join("\n");
			assert(sent.includes("Rostock"), `Remember reads the conversation, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 300)}`);
			return sent;
		};
		// A consult brought in from another room, as the page adds it: its own item, and the block it builds for the next
		// message from the box, whose times the page takes from the consult, not from the item. `memory`: the other room's
		// memory fingerprint when it answered; `tail`: more of its answer.
		const transfer = (id: string, words: string, memory: string, tail = ""): string => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const question = `What is ${words}?`;
			const answer = `${words} is the answer.${tail}`;
			const fingerprint = { algorithm: "sha256", value: memory.repeat(64) };
			const consult = { kind: "consult", id, targetRoomId: "other_room", targetDisplayName: "Other room", question, answer, l1bFingerprint: `sha256:${fingerprint.value}`, consultedAt: Date.now(), transferred: true };
			fs.writeFileSync(threadFile, JSON.stringify({ ...thread, items: [...thread.items, consult] }, null, 2));
			return buildConsultHandoffBlockFromStack({ slug: "other_room", displayName: "Other room", agentId: "other_room", exchanges: [{ question, answerMarkdown: answer, fingerprint, asOf: "2026-01-05T10:00:00.000Z", requestedAt: "2026-01-05T09:59:00.000Z" }] });
		};
		// A task result from a run in this room, as an older page kept it: its own item, and its block for the next message.
		const task = (id: string, words: string, ranAt: string): string => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const item = { kind: "task", id, taskId: id, template: "deck", templateVersion: 1, templateLabel: "Deck", title: words, summary: `${words} is the summary.`, artifacts: [], generatedAt: ranAt, transferred: true };
			fs.writeFileSync(threadFile, JSON.stringify({ ...thread, items: [...thread.items, item] }, null, 2));
			return buildSpecialistHandoffBlock({ templateId: "deck", templateVersion: 1, taskTitle: words, ranAtIso: ranAt, artifactCount: 0, summary: item.summary });
		};
		// A consult of several exchanges, as the page adds it: the item keeps every exchange; the block takes each one's memory
		// time as the other room gave it (`asOf`), which may be a date alone.
		const stacked = (id: string, words: string[], asOf: string): string => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const exchanges = words.map((word, n) => ({ question: `What is ${word}?`, answer: `${word} is the answer.`, l1bFingerprint: `sha256:${String(n + 1).repeat(64)}`, consultedAt: Date.now() }));
			const last = exchanges[exchanges.length - 1];
			const item = { kind: "consult", id, targetRoomId: "other_room", targetDisplayName: "Other room", question: last.question, answer: last.answer, l1bFingerprint: last.l1bFingerprint, consultedAt: last.consultedAt, transferred: true, exchanges };
			fs.writeFileSync(threadFile, JSON.stringify({ ...thread, items: [...thread.items, item] }, null, 2));
			return buildConsultHandoffBlockFromStack({ slug: "other_room", displayName: "Other room", agentId: "other_room", exchanges: exchanges.map((exchange) => ({ question: exchange.question, answerMarkdown: exchange.answer, fingerprint: { algorithm: "sha256", value: exchange.l1bFingerprint.slice("sha256:".length) }, asOf, requestedAt: "2026-01-05T09:59:00.000Z" })) });
		};
		// A consult whose item and block may differ: the room's name, and words the save or the
		// wire spelled another way; `consultedAt`, the time its item keeps. Returns its block.
		const transferAs = (id: string, item: { question: string; name: string }, block: { question: string; name: string }, answer: string, consultedAt = Date.now()): string => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const fingerprint = { algorithm: "sha256", value: "4".repeat(64) };
			const consult = { kind: "consult", id, targetRoomId: "other_room", targetDisplayName: item.name, question: item.question, answer, l1bFingerprint: `sha256:${fingerprint.value}`, consultedAt, transferred: true };
			fs.writeFileSync(threadFile, JSON.stringify({ ...thread, items: [...thread.items, consult] }, null, 2));
			return buildConsultHandoffBlockFromStack({ slug: "other_room", displayName: block.name, agentId: "other_room", exchanges: [{ question: block.question, answerMarkdown: answer, fingerprint, asOf: "2026-01-05T10:00:00.000Z", requestedAt: "2026-01-05T09:59:00.000Z" }] });
		};
		// A task result that finishes while an answer runs: its item, and its block waiting in the conversation for the next
		// message, as the server queues it.
		const queued = (id: string, words: string, ranAt: string): void => {
			const block = task(id, words, ranAt);
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			fs.writeFileSync(threadFile, JSON.stringify({ ...thread, pendingHandoffs: [...(thread.pendingHandoffs ?? []), block] }, null, 2));
		};
		// The page saving its items again, as it does after each change.
		const saveAgain = () => fs.writeFileSync(threadFile, JSON.stringify(JSON.parse(fs.readFileSync(threadFile, "utf-8")), null, 2));
		// A consult whose item the page saves only after the message that carries it arrives: its block now, `save` later.
		const savedLater = (id: string, question: string, answer: string): { block: string; save: () => void } => {
			const fingerprint = { algorithm: "sha256", value: "5".repeat(64) };
			const consult = { kind: "consult", id, targetRoomId: "other_room", targetDisplayName: "Other room", question, answer, l1bFingerprint: `sha256:${fingerprint.value}`, consultedAt: Date.now(), transferred: true };
			const block = buildConsultHandoffBlockFromStack({ slug: "other_room", displayName: "Other room", agentId: "other_room", exchanges: [{ question, answerMarkdown: answer, fingerprint, asOf: "2026-01-05T10:00:00.000Z", requestedAt: "2026-01-05T09:59:00.000Z" }] });
			const save = () => {
				const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
				fs.writeFileSync(threadFile, JSON.stringify({ ...thread, items: [...thread.items, consult] }, null, 2));
			};
			return { block, save };
		};
		return { agentId: room.agentId, conversationId: room.conversationId, live, say, memory, remember, transfer, task, queued, stacked, transferAs, saveAgain, savedLater };
	};

	{
		const chat = await oldConversation("old format off");
		const carriedOn = [chat.transfer("consult_on", "CODE-RECAP-CONSULT-ON", "1"), chat.task("task_on", "CODE-RECAP-TASK-ON", "2026-01-01T00:00:00.000Z")];
		await chat.say("recap_before", "CODE-RECAP-ON-BEFORE said with Memory on.", carriedOn);
		// A consult brought in, then a message sent with Memory on that doesn't carry it (one held earlier, sent on), then
		// the message from the box that carries it, sent with Memory off. The consult comes from the same room as the one
		// above, its memory unchanged, and its answer holds words like a block's line.
		const carriedOff = [chat.transfer("consult_off", "CODE-RECAP-CONSULT-OFF", "1", "\nL1b fingerprint WRONG"), chat.task("task_off", "CODE-RECAP-TASK-OFF", "2026-01-02T00:00:00.000Z")];
		await chat.say("recap_between", "CODE-RECAP-ON-BETWEEN held earlier and sent on with Memory on.");
		await chat.memory(false);
		model.roomAnswer = "CODE-RECAP-OFF-REPLY is the answer.";
		await chat.say("recap_off", "CODE-RECAP-OFF-MESSAGE said with Memory off.", carriedOff);
		model.roomAnswer = "Done.";
		await chat.memory(true);
		await chat.say("recap_after", "CODE-RECAP-ON-AFTER said with Memory on again.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-RECAP-OFF-MESSAGE") && !sent.includes("CODE-RECAP-OFF-REPLY"), "neither the message sent with Memory off nor its answer reaches Remember");
		assert(!sent.includes("CODE-RECAP-CONSULT-OFF") && !sent.includes("CODE-RECAP-TASK-OFF"), "nor a consult from another room or a task result that message carried");
		assert(!sent.includes("CODE-RECAP-CONSULT-ON"), "nor, once Memory was off in the conversation, any consult, one carried with Memory on included");
		assert(sent.includes("CODE-RECAP-ON-BEFORE") && sent.includes("CODE-RECAP-ON-BETWEEN") && sent.includes("CODE-RECAP-ON-AFTER") && sent.includes("CODE-RECAP-TASK-ON"), "what was sent with Memory on, before and after, does, and so does the task result a message sent with Memory on carried");
		pass("in a conversation of the old format, a message sent with Memory off, its answer and the consult and task result it carried never reach Remember, a message sent with Memory on between the consult and it included, and no consult does; what was sent with Memory on, before and after, does");
	}

	{
		// Consults of several exchanges whose room gave its memory time as a date alone, and Memory-on consults whose item
		// and block differ where they may, carried before the first Memory-off mark.
		const chat = await oldConversation("old format stacked");
		// An emoji across the 4,000th unit of the answer, where every block cuts it.
		const cutAnswer = `CODE-TIE-EMOJI ${"x".repeat(3984)}\u{1F600} and the rest.`;
		const carriedOn = [
			chat.stacked("stack_on", ["CODE-STACK-ON-FIRST", "CODE-STACK-ON-SECOND"], "2026-01-01"),
			chat.transferAs("tie_emoji", { question: "What is CODE-TIE-EMOJI?", name: "Other room" }, { question: "What is CODE-TIE-EMOJI?", name: "Other room" }, cutAnswer),
			// The item saved with composed letters and plain line ends, the block with decomposed ones and carriage returns.
			chat.transferAs("tie_spelling", { question: "CODE-TIE-SPELLING caf\u00e9\nnext line?", name: "Other room" }, { question: "CODE-TIE-SPELLING cafe\u0301\r\nnext line?", name: "Other room" }, "CODE-TIE-SPELLING is the answer."),
			// The item under a name its block doesn't carry.
			chat.transferAs("tie_renamed", { question: "What is CODE-TIE-RENAMED?", name: "Renamed room" }, { question: "What is CODE-TIE-RENAMED?", name: "Other room" }, "CODE-TIE-RENAMED is the answer."),
		];
		assert(cutAnswer.charCodeAt(3999) >= 0xd800 && cutAnswer.charCodeAt(3999) <= 0xdbff, "the emoji starts at the 4,000th unit");
		await chat.say("stack_before", "CODE-STACK-BEFORE said with Memory on.", carriedOn);
		await chat.memory(false);
		await chat.say("stack_off_message", "CODE-STACK-MESSAGE-OFF said with Memory off.", [chat.stacked("stack_off", ["CODE-STACK-OFF-FIRST", "CODE-STACK-OFF-SECOND"], "2026-01-01")]);
		await chat.memory(true);
		chat.live.close();
		// The page saves its items again later.
		chat.saveAgain();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-STACK-MESSAGE-OFF") && !sent.includes("CODE-STACK-OFF-FIRST") && !sent.includes("CODE-STACK-OFF-SECOND"), "a consult of several exchanges carried with Memory off never reaches Remember, its room's memory time a date alone");
		assert(!sent.includes("CODE-STACK-ON-FIRST") && !sent.includes("CODE-STACK-ON-SECOND") && !sent.includes("CODE-TIE-EMOJI") && !sent.includes("CODE-TIE-SPELLING") && !sent.includes("CODE-TIE-RENAMED"), "nor do the consults carried with Memory on before it, whatever their words");
		assert(sent.includes("CODE-STACK-BEFORE"), "the message sent with Memory on does");
		pass("in a conversation of the old format, a consult of several exchanges carried with Memory off never reaches Remember, its room's memory time a date alone, nor do consults carried with Memory on before it, after the page saves again; the Memory-on message does");
	}

	{
		// A consult carried with Memory off, then one carried with Memory on from the same room that starts the same, its
		// question and its answer's first words alike, whose item the page saves only after its message arrives, and one
		// beside it saved before; both after the first Memory-off mark.
		const chat = await oldConversation("old format alike");
		const opening = `CODE-ALIKE-OPENING ${"y".repeat(130)}`;
		await chat.memory(false);
		const carriedOff = chat.transferAs("alike_off", { question: "What is CODE-ALIKE?", name: "Other room" }, { question: "What is CODE-ALIKE?", name: "Other room" }, `${opening} CODE-ALIKE-OFF-PRIVATE`);
		await chat.say("alike_off_message", "CODE-ALIKE-MESSAGE-OFF said with Memory off.", [carriedOff]);
		await chat.memory(true);
		const alike = chat.savedLater("alike_on", "What is CODE-ALIKE?", `${opening} CODE-ALIKE-ON-OWN`);
		const neighbour = chat.transferAs("alike_neighbour", { question: "What is CODE-ALIKE-NEIGHBOUR?", name: "Other room" }, { question: "What is CODE-ALIKE-NEIGHBOUR?", name: "Other room" }, "CODE-ALIKE-NEIGHBOUR is the answer.");
		await chat.say("alike_on_message", "CODE-ALIKE-MESSAGE-ON said with Memory on.", [alike.block, neighbour]);
		alike.save();
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-ALIKE-OFF-PRIVATE") && !sent.includes("CODE-ALIKE-MESSAGE-OFF"), "the consult carried with Memory off never reaches Remember, though a Memory-on one starts the same");
		assert(!sent.includes("CODE-ALIKE-ON-OWN") && !sent.includes("CODE-ALIKE-NEIGHBOUR"), "nor do the Memory-on consults, saved after the first Memory-off mark");
		assert(sent.includes("CODE-ALIKE-MESSAGE-ON"), "the Memory-on message does");
		pass("in a conversation of the old format, a consult carried with Memory off never reaches Remember when a Memory-on one starts the same and its item is saved after its message; consults saved after the first Memory-off mark stay out, and the Memory-on message is read");
	}

	{
		// A consult carried with Memory off from a room named CODE-OFF-NAME, the room renamed, then one carried with Memory
		// on from it with the same question and answer under its new name, each item saved before its message.
		const chat = await oldConversation("old format renamed");
		const named = (name: string) => ({ question: "What is CODE-NAMED?", name });
		await chat.memory(false);
		await chat.say("named_off_message", "CODE-NAMED-MESSAGE-OFF said with Memory off.", [chat.transferAs("named_off", named("CODE-OFF-NAME"), named("CODE-OFF-NAME"), "CODE-NAMED is the answer.")]);
		await chat.memory(true);
		await chat.say("named_on_message", "CODE-NAMED-MESSAGE-ON said with Memory on.", [chat.transferAs("named_on", named("CODE-ON-NAME"), named("CODE-ON-NAME"), "CODE-NAMED is the answer.")]);
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-OFF-NAME") && !sent.includes("CODE-NAMED-MESSAGE-OFF"), "the room's old name, carried only with Memory off, never reaches Remember");
		assert(!sent.includes("CODE-ON-NAME"), "nor does the consult carried with Memory on under the room's new name, saved after the first Memory-off mark");
		assert(sent.includes("CODE-NAMED-MESSAGE-ON"), "its message does");
		pass("in a conversation of the old format, a consult carried with Memory off never reaches Remember when a Memory-on one has the same question and answer under the room's new name; that one, saved after the first Memory-off mark, stays out, and its message is read");
	}

	{
		// Consult A carried with Memory off, then consult B from the same room, with the same name, words and memory,
		// carried with Memory on after it; each item saved before its message.
		const chat = await oldConversation("old format twin");
		const twin = { question: "What is CODE-TWIN?", name: "Other room" };
		await chat.memory(false);
		await chat.say("twin_off_message", "CODE-TWIN-MESSAGE-OFF said with Memory off.", [chat.transferAs("twin_off", twin, twin, "CODE-TWIN is the answer.", Date.parse("2026-03-03T03:03:03.000Z"))]);
		await chat.memory(true);
		await chat.say("twin_on_message", "CODE-TWIN-MESSAGE-ON said with Memory on.", [chat.transferAs("twin_on", twin, twin, "CODE-TWIN is the answer.")]);
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("2026-03-03"), "the time of a consult carried with Memory off never reaches Remember, though a Memory-on one after it has the same words");
		assert(!sent.includes("CODE-TWIN is the answer") && !sent.includes("CODE-TWIN-MESSAGE-OFF"), "nor its words, nor those of the one saved after the first Memory-off mark");
		assert(sent.includes("CODE-TWIN-MESSAGE-ON"), "the Memory-on message does");
		pass("in a conversation of the old format, neither the words nor the time of a consult carried with Memory off reach Remember when a Memory-on one after it has the same words; a consult saved after the first Memory-off mark stays out, and the Memory-on message is read");
	}

	{
		// Two windows on one conversation: the first saves consult A, the second saves its copy with a newer consult B
		// waiting there, then the first sends A with Memory off.
		const chat = await oldConversation("old format two windows");
		await chat.memory(false);
		const carriedOff = chat.transferAs("windows_off", { question: "What is CODE-WINDOWS-OFF?", name: "Other room" }, { question: "What is CODE-WINDOWS-OFF?", name: "Other room" }, "CODE-WINDOWS-OFF is the answer.");
		chat.transferAs("windows_other", { question: "What is CODE-WINDOWS-OTHER?", name: "Other room" }, { question: "What is CODE-WINDOWS-OTHER?", name: "Other room" }, "CODE-WINDOWS-OTHER is the answer.");
		await chat.say("windows_off_message", "CODE-WINDOWS-MESSAGE-OFF said with Memory off.", [carriedOff]);
		await chat.memory(true);
		await chat.say("windows_on_message", "CODE-WINDOWS-MESSAGE-ON said with Memory on.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-WINDOWS-OFF") && !sent.includes("CODE-WINDOWS-MESSAGE-OFF"), "a consult carried with Memory off never reaches Remember when another window saved a newer consult first");
		assert(!sent.includes("CODE-WINDOWS-OTHER"), "nor does any other consult saved before a Memory-off message that carried one");
		assert(sent.includes("CODE-WINDOWS-MESSAGE-ON"), "the Memory-on message does");
		pass("in a conversation of the old format, a consult carried with Memory off never reaches Remember when another window saved a newer consult first, nor does any consult saved before that message; the Memory-on message is read");
	}

	{
		// Consults saved before the conversation's first Memory-off mark: one carried with Memory on before it, and one
		// waiting for the next message when the first mark is a message sent into an answer from a page showing Memory off,
		// then carried with Memory on. Before the mark, Remember reads both.
		const chat = await oldConversation("old format before the mark");
		await chat.say("before_on_message", "CODE-BEFORE-MARK-MESSAGE-ON said with Memory on.", [chat.transfer("before_carried", "CODE-BEFORE-MARK-CARRIED", "6")]);
		const waiting = chat.transfer("before_waiting", "CODE-BEFORE-MARK-WAITING", "7");
		const unmarked = await chat.remember();
		assert(unmarked.includes("CODE-BEFORE-MARK-CARRIED") && unmarked.includes("CODE-BEFORE-MARK-WAITING") && unmarked.includes("CODE-BEFORE-MARK-MESSAGE-ON"), "with no Memory-off mark yet, Remember reads every consult and message");
		model.holdRooms = true;
		const asked = model.roomRequests.length;
		const from = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "before_begun", text: "CODE-BEFORE-MARK-BEGUN-ON begins an answer." });
		await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
		chat.live.send({ type: "steer", id: "before_steer_off", text: "CODE-BEFORE-MARK-STEERED-OFF sent into it while the page shows Memory off.", shown: 0, memoryOff: true });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
		model.letRoomsGo();
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer it was sent into ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer it was sent into settles");
		await chat.say("before_next_on", "CODE-BEFORE-MARK-NEXT-ON said with Memory on.", [waiting]);
		chat.saveAgain();
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-BEFORE-MARK-STEERED-OFF"), "the message sent into the answer from a page showing Memory off never reaches Remember");
		assert(!sent.includes("CODE-BEFORE-MARK-CARRIED") && !sent.includes("CODE-BEFORE-MARK-WAITING"), "after it, no consult does, saved before the mark and carried with Memory on before it or after it");
		assert(sent.includes("CODE-BEFORE-MARK-MESSAGE-ON") && sent.includes("CODE-BEFORE-MARK-NEXT-ON"), "the messages that carried them do");
		pass("in a conversation of the old format, Remember reads every consult until the first Memory-off mark and none after it, those saved before it included; the Memory-on messages are read");
	}

	{
		// A room asked with @ as the page asks it, its whole answer joining the conversation by itself: asked with Memory on,
		// Remember reads it; then, with no Memory-off mark before it, asked with Memory off, and nothing else sent.
		const chat = await oldConversation("old format asked");
		const asked = await servedRoom("old format asked room", true);
		// `shownOff`: asked from a page that still shows Memory off, whatever the switch is by now.
		const ask = async (consultId: string, question: string, answer: string, on = chat, shownOff = false) => {
			model.otherReplyFor = () => answer;
			const from = on.live.frames.length;
			on.live.send({ type: "consult", consultId, targetRoomId: asked.agentId, question, card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] }, ...(shownOff ? { memoryOff: true } : {}) });
			await waitUntil(() => on.live.frames.slice(from).some((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === consultId), `the answer to "${question}" ends`);
			model.otherReplyFor = () => "OK";
			const end = on.live.frames.slice(from).find((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === consultId);
			assert(end?.type === "consult_joined", `the answer joins the conversation by itself, got ${JSON.stringify(end)}`);
		};
		await chat.say("asked_message_on", "CODE-ASKED-MESSAGE-ON said with Memory on.");
		await ask("asked_on", "What is CODE-ASKED-QUESTION-ON?", "CODE-ASKED-ANSWER-ON is the answer.");
		const unmarked = await chat.remember();
		assert(unmarked.includes("CODE-ASKED-QUESTION-ON") && unmarked.includes("CODE-ASKED-ANSWER-ON"), "a room asked with Memory on, its answer joined by itself, reaches Remember");
		await chat.memory(false);
		await ask("asked_off", "What is CODE-ASKED-QUESTION-OFF?", "CODE-ASKED-ANSWER-OFF is the answer.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-ASKED-QUESTION-OFF") && !sent.includes("CODE-ASKED-ANSWER-OFF"), "a room asked with Memory off never reaches Remember, its question nor its answer joined by itself");
		assert(sent.includes("CODE-ASKED-MESSAGE-ON"), "the message sent with Memory on does");
		pass("in a conversation of the old format, a room asked with Memory off, with nothing else sent while off, never reaches Remember, its question nor its answer that joined by itself; asked with Memory on, it does, and so does the Memory-on message");

		// Asked from a page that still shows Memory off after another page turned it on, in a conversation with no mark yet.
		const stale = await oldConversation("old format asked stale page");
		await stale.say("stale_message_on", "CODE-STALE-MESSAGE-ON said with Memory on.");
		await ask("stale_off", "What is CODE-STALE-QUESTION-OFF?", "CODE-STALE-ANSWER-OFF is the answer.", stale, true);
		stale.live.close();
		const staleSent = await stale.remember();
		assert(!staleSent.includes("CODE-STALE-QUESTION-OFF") && !staleSent.includes("CODE-STALE-ANSWER-OFF"), "a room asked from a page still showing Memory off never reaches Remember, the switch on by then");
		assert(staleSent.includes("CODE-STALE-MESSAGE-ON"), "the message sent with Memory on does");
		pass("in a conversation of the old format, a room asked from a page still showing Memory off after the switch was turned on never reaches Remember, its question nor its answer that joined by itself; the Memory-on message does");

		// Asked with Memory off, then Memory on again: the next message brings its answer to the assistant, whose reply repeats it.
		const carrier = await oldConversation("old format asked carrier");
		await carrier.say("carrier_before_on", "CODE-OLD-BEFORE-ON said with Memory on.");
		await carrier.memory(false);
		await ask("carrier_asked_off", "What is CODE-OLD-QUESTION-OFF?", "CODE-OLD-ANSWER-OFF is the answer.", carrier);
		await carrier.memory(true);
		const carried = model.roomRequests.length;
		model.roomAnswer = "CODE-OLD-CARRIER-REPLY: the other room said CODE-OLD-ANSWER-OFF.";
		await carrier.say("carrier_on", "What did the other room say?");
		model.roomAnswer = "Done.";
		assert(model.roomRequests.slice(carried).some((request) => request.body.includes("CODE-OLD-ANSWER-OFF")), "the next message brings the answer to the assistant");
		await carrier.say("carrier_next_on", "CODE-OLD-NEXT-ON said with Memory on after it.");
		carrier.live.close();
		const carrierSent = await carrier.remember();
		assert(!carrierSent.includes("CODE-OLD-ANSWER-OFF") && !carrierSent.includes("CODE-OLD-CARRIER-REPLY") && !carrierSent.includes("CODE-OLD-QUESTION-OFF"), "a room asked with Memory off never reaches Remember, though a message sent with Memory on brought its answer and the reply repeats it");
		assert(carrierSent.includes("CODE-OLD-BEFORE-ON") && carrierSent.includes("CODE-OLD-NEXT-ON"), "the Memory-on messages before and after it do");
		pass("in a conversation of the old format, a room asked with Memory off never reaches Remember when a message sent with Memory on brings its answer and the reply repeats it; the Memory-on messages around it do");

		// Asked from a page showing Memory off; its answer joins while an answer runs, and a message sent into that answer
		// with Memory on brings it, the reply repeating it.
		const steered = await oldConversation("old format asked steer");
		await steered.say("steered_first_on", "CODE-OLD-STEER-FIRST-ON said with Memory on.");
		model.otherReplyFor = () => "CODE-OLD-STEER-ANSWER-OFF is the answer.";
		model.holdOthers = true;
		const consulted = model.otherCalls.length;
		const from = steered.live.frames.length;
		steered.live.send({ type: "consult", consultId: "old_steer_asked_off", targetRoomId: asked.agentId, question: "What is CODE-OLD-STEER-QUESTION-OFF?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] }, memoryOff: true });
		await waitUntil(() => model.otherCalls.slice(consulted).some((call) => call.body.includes("CODE-OLD-STEER-QUESTION-OFF")), "the asked room is asked");
		model.otherReplyFor = () => "OK";
		model.holdRooms = true;
		const begun = model.roomRequests.length;
		steered.live.send({ type: "prompt", id: "old_begun_on", text: "CODE-OLD-BEGUN-ON begins an answer." });
		await waitUntil(() => model.roomRequests.length > begun, "the model is asked");
		model.letOthersGo();
		await waitUntil(() => steered.live.frames.slice(from).some((frame) => frame.type === "consult_joined" && frame.consultId === "old_steer_asked_off"), "the asked room's answer joins while the answer runs");
		steered.live.send({ type: "steer", id: "old_steer_on", text: "CODE-OLD-STEER-ON sent into it, the page showing Memory on.", shown: 0 });
		await waitUntil(() => steered.live.frames.slice(from).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
		model.roomAnswer = "CODE-OLD-STEER-REPLY: the other room said CODE-OLD-STEER-ANSWER-OFF.";
		model.letRoomsGo();
		await waitUntil(() => model.roomRequests.slice(begun).some((request) => request.body.includes("CODE-OLD-STEER-ON") && request.body.includes("CODE-OLD-STEER-ANSWER-OFF")), "the answer takes it, with the asked room's answer");
		await waitUntil(() => steered.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer ends");
		model.roomAnswer = "Done.";
		await waitForTurnSettled(requestJson, steered.agentId, "the answer settles");
		steered.live.close();
		const steeredSent = await steered.remember();
		assert(!steeredSent.includes("CODE-OLD-STEER-ANSWER-OFF") && !steeredSent.includes("CODE-OLD-STEER-REPLY") && !steeredSent.includes("CODE-OLD-STEER-QUESTION-OFF"), "a room asked from a page showing Memory off never reaches Remember, though a message sent into an answer with Memory on brought it and the reply repeats it");
		assert(steeredSent.includes("CODE-OLD-STEER-FIRST-ON") && steeredSent.includes("CODE-OLD-BEGUN-ON"), "the Memory-on messages before it do");
		pass("in a conversation of the old format, a room asked from a page showing Memory off never reaches Remember when a message sent into a running answer with Memory on brings its answer and the reply repeats it; the Memory-on messages before it do");

		// Asked with Memory on, its chat holding a message sent with Memory off: its answer repeats that message, and the next
		// Memory-on message brings it to the assistant, whose reply repeats it.
		const held = await oldConversation("old format asked chat off");
		await held.say("held_before_on", "CODE-HELD-BEFORE-ON said with Memory on.");
		await held.memory(false);
		await held.say("held_off", "CODE-HELD-WORD-OFF said with Memory off.");
		await held.memory(true);
		const heldAsked = model.otherCalls.length;
		model.otherReplyFor = (prompt) => (prompt.includes("CODE-HELD-WORD-OFF") ? "From the chat: CODE-HELD-WORD-OFF." : "Nothing.");
		const heldFrom = held.live.frames.length;
		held.live.send({ type: "consult", consultId: "held_asked_on", targetRoomId: asked.agentId, question: "What is CODE-HELD-QUESTION-ON?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
		await waitUntil(() => held.live.frames.slice(heldFrom).some((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === "held_asked_on"), "the asked room's answer ends");
		model.otherReplyFor = () => "OK";
		assert(held.live.frames.slice(heldFrom).some((frame) => frame.type === "consult_joined" && frame.consultId === "held_asked_on"), "the answer joins the conversation by itself");
		assert(model.otherCalls.slice(heldAsked).some((call) => call.body.includes("CODE-HELD-QUESTION-ON") && call.body.includes("CODE-HELD-WORD-OFF")), "the asked room reads the chat, the Memory-off message with it (the row's setup)");
		const heldCarried = model.roomRequests.length;
		model.roomAnswer = "CODE-HELD-REPLY: the other room said CODE-HELD-WORD-OFF.";
		await held.say("held_carrier_on", "What did the other room say?");
		model.roomAnswer = "Done.";
		assert(model.roomRequests.slice(heldCarried).some((request) => request.body.includes("From the chat: CODE-HELD-WORD-OFF")), "the next message brings the answer to the assistant (the row's setup)");
		await held.say("held_next_on", "CODE-HELD-NEXT-ON said with Memory on after it.");
		held.live.close();
		const heldSent = await held.remember();
		assert(!heldSent.includes("CODE-HELD-WORD-OFF") && !heldSent.includes("CODE-HELD-REPLY"), "a message sent with Memory off never reaches Remember, though a room asked with Memory on read it, and a Memory-on message brought that room's answer and the reply repeats it");
		assert(heldSent.includes("CODE-HELD-BEFORE-ON") && heldSent.includes("CODE-HELD-NEXT-ON"), "the Memory-on messages before and after it do");
		pass("in a conversation of the old format, a message sent with Memory off never reaches Remember through a room asked with Memory on that read it, when a Memory-on message brings that room's answer and the reply repeats it; the Memory-on messages around it do");
	}

	{
		// A message sent with Memory off whose answer wrote a file, edited while Memory is still off: the line the edit leaves
		// about what was done and not undone names the file.
		const edited = await oldConversation("old format edit off", true);
		await edited.say("edit_before_on", "CODE-EDIT-BEFORE-ON said with Memory on.");
		await edited.memory(false);
		model.roomLegs.push([{ name: "write", arguments: { path: "CODE-EDIT-OFF.txt", content: "The draft." } }]);
		await edited.say("edit_first_off", "Write the draft, with Memory off.");
		assert(model.roomLegs.length === 0 && model.roomRequests.at(-1)?.tools.includes("write"), "the answer wrote the file (the row's setup)");
		const from = edited.live.frames.length;
		edited.live.send({ type: "prompt", id: "edit_again_off", text: "Write it once more, with Memory off.", edit: { replaces: "edit_first_off", text: "Write the draft, with Memory off." } });
		await waitUntil(() => edited.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the edited message's answer ends");
		await waitForTurnSettled(requestJson, edited.agentId, "the edited message's answer settles");
		const line = JSON.parse(fs.readFileSync(path.join(servedRoot, edited.agentId, "runtime", "threads", `${edited.conversationId}.json`), "utf-8")).items.find((item: { id?: unknown }) => item?.id === "edit-ran-edit_again_off");
		assert(String(line?.text ?? "").includes("CODE-EDIT-OFF"), `the edit leaves its line naming the file written (the row's setup), got ${JSON.stringify(line)}`);
		await edited.memory(true);
		await edited.say("edit_after_on", "CODE-EDIT-AFTER-ON said with Memory on.");
		edited.live.close();
		const sent = await edited.remember();
		assert(!sent.includes("CODE-EDIT-OFF"), "what an answer to a message sent with Memory off did never reaches Remember, though the message was edited while Memory was off");
		assert(sent.includes("CODE-EDIT-BEFORE-ON") && sent.includes("CODE-EDIT-AFTER-ON"), "the Memory-on messages before and after it do");
		pass("in a conversation of the old format, a message sent with Memory off and edited while Memory is still off never reaches Remember, nor the edit's line on what its answer did; the Memory-on messages around it do");
	}

	{
		// The same message edited from a page showing Memory on: the edited message goes to the assistant with a note on what
		// the replaced answer did, which names the file, and the edit leaves a line naming it too. The answer repeats it. Sent
		// from a page still showing Memory off with the switch on, since turning the switch starts the old conversation afresh,
		// which leaves no answer to edit.
		const edited = await oldConversation("old format edit on", true);
		await edited.say("edit_on_before_on", "CODE-EDIT-ON-BEFORE-ON said with Memory on.");
		model.roomLegs.push([{ name: "write", arguments: { path: "CODE-EDIT-ON-OFF.txt", content: "The draft." } }]);
		const first = edited.live.frames.length;
		edited.live.send({ type: "prompt", id: "edit_on_first_off", text: "Write the draft, from a page showing Memory off.", memoryOff: true });
		await waitUntil(() => edited.live.frames.slice(first).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer to the message sent from a page showing Memory off ends");
		await waitForTurnSettled(requestJson, edited.agentId, "the answer to the message sent from a page showing Memory off settles");
		assert(model.roomLegs.length === 0 && model.roomRequests.at(-1)?.tools.includes("write"), "the answer wrote the file (the row's setup)");
		const ended = (frame: any) => (frame.type === "event" && frame.event?.type === "agent_end") || frame.type === "edit_refused" || frame.type === "error";
		const edit = async (id: string, text: string, replaces: string, shown: string) => {
			const from = edited.live.frames.length;
			edited.live.send({ type: "prompt", id, text, edit: { replaces, text: shown } });
			await waitUntil(() => edited.live.frames.slice(from).some(ended), `the answer to "${text}" ends`);
			const end = edited.live.frames.slice(from).find(ended);
			assert(end?.type === "event", `the edit is taken (the row's setup), got ${JSON.stringify(end)}`);
			await waitForTurnSettled(requestJson, edited.agentId, `"${text}" settles`);
		};
		const asked = model.roomRequests.length;
		model.roomAnswer = "CODE-EDIT-ON-REPLY: CODE-EDIT-ON-OFF.txt is still there.";
		await edit("edit_on_again_on", "CODE-EDIT-ON-NEW-ON rewritten with Memory on.", "edit_on_first_off", "Write the draft, from a page showing Memory off.");
		model.roomAnswer = "Done.";
		assert(model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-EDIT-ON-NEW-ON") && request.body.includes("CODE-EDIT-ON-OFF")), "the edited message goes to the assistant with the note naming the file (the row's setup)");
		const line = JSON.parse(fs.readFileSync(path.join(servedRoot, edited.agentId, "runtime", "threads", `${edited.conversationId}.json`), "utf-8")).items.find((item: { id?: unknown }) => item?.id === "edit-ran-edit_on_again_on");
		assert(String(line?.text ?? "").includes("CODE-EDIT-ON-OFF"), `the edit leaves its line naming the file written (the row's setup), got ${JSON.stringify(line)}`);
		await edited.say("edit_on_after_on", "CODE-EDIT-ON-AFTER-ON said with Memory on.");
		// The neighbour: a message sent with Memory on whose answer wrote a file, edited with Memory on.
		model.roomLegs.push([{ name: "write", arguments: { path: "CODE-EDIT-ON-READ.txt", content: "The notes." } }]);
		await edited.say("edit_on_write_on", "Write the notes, with Memory on.");
		await edit("edit_on_last_on", "CODE-EDIT-ON-LAST-ON rewritten with Memory on.", "edit_on_write_on", "Write the notes, with Memory on.");
		edited.live.close();
		const sent = await edited.remember();
		assert(!sent.includes("CODE-EDIT-ON-OFF") && !sent.includes("CODE-EDIT-ON-REPLY"), "what an answer to a message sent with Memory off did never reaches Remember, though the message was edited with Memory on and the answer to the edit repeats it");
		assert(!sent.includes("CODE-EDIT-ON-NEW-ON"), "nor the edited message that told the assistant of it");
		assert(sent.includes("CODE-EDIT-ON-BEFORE-ON") && sent.includes("CODE-EDIT-ON-AFTER-ON"), "the Memory-on messages before and after it do");
		assert(sent.includes("CODE-EDIT-ON-LAST-ON") && sent.includes("CODE-EDIT-ON-READ"), "and a Memory-on message edited with Memory on, with the line on what its replaced answer did");
		pass("in a conversation of the old format, what the answer to a Memory-off message did never reaches Remember when the message is edited with Memory on, through the edit's line, its note to the assistant or the answer repeating it, and the edited message stays out with them; the Memory-on messages around it, and one edited with its line, do");
	}

	{
		// A Stop on the shown part of an answer to a message sent from a page showing Memory off. The next message, sent with
		// Memory on, waits between its arrival and its turn while the page saves its bubble, then goes to the assistant with a
		// note quoting what the person had seen; the answer repeats it.
		const chat = await oldConversation("old format stop saved early");
		const threadFile = path.join(servedRoot, chat.agentId, "runtime", "threads", `${chat.conversationId}.json`);
		const items = () => JSON.parse(fs.readFileSync(threadFile, "utf-8")).items as Array<{ kind?: unknown; id?: unknown }>;
		const stopAt = async (key: string, shown: string, hidden: string) => {
			const part = items().find((item) => item?.kind === "assistant" && String(item.id).startsWith(`${key}-a`));
			assert(part, `the answer to ${key} landed (the row's setup)`);
			chat.live.send({ type: "stop_reveal", itemId: part.id, shown: shown.length });
			await waitUntil(() => !JSON.stringify(items()).includes(hidden), "the Stop cuts the answer where the person stopped it");
		};
		// A page that holds its message between arrival and turn, and saves the message's bubble meanwhile.
		const held = await connectRoom(port, chat.agentId, chat.conversationId, "&testPromptStartDelayMs=3000");
		const sayHeld = async (id: string, text: string) => {
			const from = held.frames.length;
			held.send({ type: "prompt", id, text });
			const record = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const saved = await requestJson(`/api/persistent-agents/${chat.agentId}/threads/${chat.conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: record.origin, model: CHAT, items: [...record.items, { kind: "user", id, text }] }) });
			const started = held.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_start");
			assert(saved.status === 200 && items().at(-1)?.id === id && !started, `the page saves the message's bubble before its turn starts (the row's setup), got ${saved.status}, started ${started}`);
			await waitUntil(() => held.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
			await waitForTurnSettled(requestJson, chat.agentId, `"${text}" settles`);
		};
		await chat.say("old_stop_before_on", "CODE-OLD-STOP-BEFORE-ON said with Memory on.");
		model.roomAnswer = "CODE-OLD-STOP-OFF is shown. CODE-OLD-STOP-HIDDEN is not.";
		const first = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "old_stop_off", text: "Answer, from a page showing Memory off.", memoryOff: true });
		await waitUntil(() => chat.live.frames.slice(first).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer to the message sent from a page showing Memory off ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer to the message sent from a page showing Memory off settles");
		await stopAt("old_stop_off", "CODE-OLD-STOP-OFF is shown.", "CODE-OLD-STOP-HIDDEN");
		const asked = model.roomRequests.length;
		model.roomAnswer = "CODE-OLD-STOP-REPLY: you saw CODE-OLD-STOP-OFF.";
		await sayHeld("old_stop_next_on", "CODE-OLD-STOP-NEXT-ON said with Memory on.");
		assert(model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-OLD-STOP-NEXT-ON") && request.body.includes("CODE-OLD-STOP-OFF")), "the next message goes to the assistant with a note quoting what was seen (the row's setup)");
		// The neighbour: a Stop on the answer to a Memory-on message; the next message, saved early too, quotes it and is read.
		model.roomAnswer = "CODE-OLD-STOP-ON-SEEN is shown. CODE-OLD-STOP-ON-HIDDEN is not.";
		await chat.say("old_stop_on", "CODE-OLD-STOP-ASKED-ON said with Memory on.");
		await stopAt("old_stop_on", "CODE-OLD-STOP-ON-SEEN is shown.", "CODE-OLD-STOP-ON-HIDDEN");
		model.roomAnswer = "Done.";
		const quoted = model.roomRequests.length;
		await sayHeld("old_stop_after_on", "CODE-OLD-STOP-AFTER-ON said with Memory on.");
		assert(model.roomRequests.slice(quoted).some((request) => request.body.includes("CODE-OLD-STOP-AFTER-ON") && request.body.includes("CODE-OLD-STOP-ON-SEEN")), "the message after it goes with a note quoting what was seen (the row's setup)");
		held.close();
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-OLD-STOP-OFF") && !sent.includes("CODE-OLD-STOP-REPLY"), "what an answer to a message sent with Memory off said never reaches Remember, though the next message, sent with Memory on and saved by the page before its turn, quoted it to the assistant after a Stop and the answer repeats it");
		assert(!sent.includes("CODE-OLD-STOP-NEXT-ON"), "nor the message that quoted it");
		assert(sent.includes("CODE-OLD-STOP-BEFORE-ON") && sent.includes("CODE-OLD-STOP-ASKED-ON") && sent.includes("CODE-OLD-STOP-ON-SEEN") && sent.includes("CODE-OLD-STOP-AFTER-ON"), "the Memory-on messages around it do, and what was seen of a stopped answer to one of them");
		pass("in a conversation of the old format, what the answer to a Memory-off message said never reaches Remember through the note a Stop leaves for the next message, sent with Memory on and saved by the page before its turn starts, or the answer repeating it, and that message stays out with them; the Memory-on messages around it, and a Stop's note on an answer to one of them, do");
	}

	{
		const chat = await oldConversation("old format steer");
		model.holdRooms = true;
		const asked = model.roomRequests.length;
		const from = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "recap_steered", text: "CODE-RECAP-BEGUN-ON begins an answer." });
		await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
		chat.queued("task_steered", "CODE-RECAP-TASK-STEERED-OFF", "2026-01-03T00:00:00.000Z");
		chat.live.send({ type: "steer", id: "recap_steer_off", text: "CODE-RECAP-STEERED-OFF sent into it while the page shows Memory off.", shown: 0, memoryOff: true });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
		model.roomAnswer = "CODE-RECAP-STEER-REPLY is what the answer adds.";
		model.letRoomsGo();
		await waitUntil(() => model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-RECAP-STEERED-OFF") && request.body.includes("CODE-RECAP-TASK-STEERED-OFF")), "the answer takes it, with the task result waiting for the next message");
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer it was sent into ends");
		model.roomAnswer = "Done.";
		await waitForTurnSettled(requestJson, chat.agentId, "the answer it was sent into settles");
		await chat.say("recap_next", "CODE-RECAP-NEXT-ON said after it, the page showing Memory on.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-RECAP-STEERED-OFF") && !sent.includes("CODE-RECAP-STEER-REPLY"), "neither the message sent into the answer while the page showed Memory off nor what the answer added from there on reaches Remember");
		assert(!sent.includes("CODE-RECAP-TASK-STEERED-OFF"), "nor the task result that message brought");
		assert(sent.includes("CODE-RECAP-BEGUN-ON") && sent.includes("CODE-RECAP-NEXT-ON"), "the message the answer began with, and the next one, sent with Memory on, do");
		pass("in a conversation of the old format, a message sent into an answer while the page showed Memory off, the task result it brought and what the answer adds from there on never reach Remember; the messages sent with Memory on around it do");
	}

	{
		const chat = await oldConversation("old format more");
		await chat.say("recap_first", "CODE-RECAP-FIRST-ON said with Memory on.", [chat.transfer("consult_on", "CODE-RECAP-CONSULT-ON", "3")]);
		// A message taken into an answer sent while off stays out with it, though the page showed Memory on.
		await chat.memory(false);
		model.holdRooms = true;
		const asked = model.roomRequests.length;
		const from = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "recap_off_turn", text: "CODE-RECAP-OFF-TURN said with Memory off." });
		await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
		chat.live.send({ type: "steer", id: "recap_taken", text: "CODE-RECAP-TAKEN-ON sent into it, the page showing Memory on.", shown: 0 });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
		model.letRoomsGo();
		await waitUntil(() => model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-RECAP-TAKEN-ON")), "the answer takes it");
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer settles");
		// Sent from a page that showed Memory off, its answer fails after a step; Try again from a page that shows it on carries
		// on that turn: what it adds stays out too.
		await chat.memory(true);
		model.holdRooms = true;
		model.roomLegs.push([{ name: "memory_recall", arguments: { query: "courier" } }]);
		const failAsked = model.roomRequests.length;
		const failFrom = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "recap_failing", text: "CODE-RECAP-FAILED-OFF sent while the page shows Memory off.", memoryOff: true });
		await waitUntil(() => model.roomRequests.length > failAsked, "the model is asked");
		model.refuseRooms = 1;
		model.letRoomsGo();
		await waitUntil(() => chat.live.frames.slice(failFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the failed answer ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the failed answer settles");
		assert(model.refuseRooms === 0, "the model refused the call");
		model.roomAnswer = "CODE-RECAP-RETRY-REPLY is the answer Try again brings.";
		const retryFrom = chat.live.frames.length;
		chat.live.send({ type: "continue", id: "recap_retry" });
		await waitUntil(() => chat.live.frames.slice(retryFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "Try again is answered");
		await waitForTurnSettled(requestJson, chat.agentId, "Try again settles");
		model.roomAnswer = "Done.";
		await chat.say("recap_later", "CODE-RECAP-LATER-ON said with Memory on.");
		const sent = await chat.remember();
		assert(!sent.includes("CODE-RECAP-OFF-TURN") && !sent.includes("CODE-RECAP-TAKEN-ON"), "neither a turn sent while off nor a message taken into it reaches Remember");
		assert(!sent.includes("CODE-RECAP-FAILED-OFF") && !sent.includes("CODE-RECAP-RETRY-REPLY"), "a message sent while the page showed Memory off whose answer failed stays out, and so does what Try again brings");
		assert(sent.includes("CODE-RECAP-FIRST-ON") && sent.includes("CODE-RECAP-LATER-ON"), "what was sent with Memory on, before and after, reaches Remember");
		assert(!sent.includes("CODE-RECAP-CONSULT-ON"), "but no consult, once Memory was off in the conversation");
		// A turn the page sent with no id names none of its items: everything after the conversation's last item as it
		// arrived stays out, the page's copy of the turn included.
		await chat.memory(false);
		const unkeyedFrom = chat.live.frames.length;
		chat.live.send({ type: "prompt", text: "CODE-RECAP-NO-ID-OFF sent with no id while Memory is off." });
		await waitUntil(() => chat.live.frames.slice(unkeyedFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the turn with no id ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the turn with no id settles");
		chat.live.close();
		const pageCopy = [{ kind: "user", id: "page_question", text: "CODE-RECAP-NO-ID-OFF sent with no id while Memory is off." }, { kind: "assistant", id: "page_answer", text: "CODE-RECAP-NO-ID-REPLY as the page saved it." }];
		const unkeyed = await chat.remember(pageCopy);
		assert(!unkeyed.includes("CODE-RECAP-NO-ID-OFF") && !unkeyed.includes("CODE-RECAP-NO-ID-REPLY"), "a turn sent with no id while off never reaches Remember");
		assert(unkeyed.includes("CODE-RECAP-FIRST-ON") && unkeyed.includes("CODE-RECAP-LATER-ON"), "what came before it does");
		pass("in a conversation of the old format, a message taken into a turn sent while off, a Try again of a message sent while off and a turn sent with no id while off never reach Remember; what was sent with Memory on before them does");
	}

	{
		// Marks that can't be read: a message sent while off goes back to its box with the room's code, and Remember reads nothing.
		const chat = await oldConversation("old format unreadable");
		await chat.say("recap_readable", "CODE-RECAP-READABLE-ON said with Memory on.");
		fs.writeFileSync(path.join(servedRoot, chat.agentId, "runtime", "pi-sessions", `${chat.conversationId}.items-off.json`), "{ not marks");
		await chat.memory(false);
		const from = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "recap_unreadable", text: "CODE-RECAP-UNREADABLE-OFF said with Memory off." });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "error"), "the message is refused");
		const refused = chat.live.frames.slice(from).find((frame) => frame.type === "error");
		assert(refused?.code === "room_files_unreadable" && refused.id === "recap_unreadable", `the message goes back with the room's code, got ${JSON.stringify(refused)}`);
		await waitForTurnSettled(requestJson, chat.agentId, "the refused message settles");
		chat.live.close();
		const thread = JSON.parse(fs.readFileSync(path.join(servedRoot, chat.agentId, "runtime", "threads", `${chat.conversationId}.json`), "utf-8"));
		const since = model.otherCalls.length;
		const proposed = await requestJson(`/api/persistent-agents/${chat.agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId: chat.conversationId, density: "standard", items: thread.items }) });
		assert(proposed.status >= 400 && model.otherCalls.length === since, `Remember reads nothing, got ${proposed.status} and ${model.otherCalls.length - since} calls`);
		pass("in a conversation of the old format whose marks can't be read, a message sent while off goes back to its box and Remember reads nothing");
	}

	{
		// A conversation record that can't be read as a message arrives: the message goes back unsent, as the room's
		// rebind refuses it, the server keeps answering, and nothing is learned.
		const chat = await oldConversation("record unreadable");
		await chat.memory(false);
		// A record that parses but names an id no record may hold, which its reader refuses (a file that doesn't parse reads as none).
		const recordFile = path.join(servedRoot, chat.agentId, "runtime", "threads", `${chat.conversationId}.json`);
		fs.writeFileSync(recordFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(recordFile, "utf-8")), closedByCheckpointId: "../not an id" }, null, 2));
		const learnedBefore = model.learnCalls.length;
		const askedBefore = model.otherCalls.length;
		const from = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "record_unreadable", text: "CODE-RECORD-UNREADABLE-OFF said with Memory off." });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "error"), "the message is refused");
		const refused = chat.live.frames.slice(from).find((frame) => frame.type === "error");
		assert(refused?.code === "room_settings_not_applied" && refused.id === "record_unreadable", `the message goes back unsent, got ${JSON.stringify(refused)}`);
		chat.live.close();
		const listed = await requestJson("/api/persistent-agents");
		assert(listed.status === 200, `the server keeps answering, got ${listed.status}`);
		assert(model.learnCalls.length === learnedBefore && !model.otherCalls.slice(askedBefore).some((call) => call.body.includes("CODE-RECORD-UNREADABLE-OFF")), "nothing is learned");
		pass("a conversation record that can't be read as a message arrives sends the message back unsent; the server keeps answering and nothing is learned");
	}
}

/**
 * A conversation of the old format, the server killed as a message sent while off reaches it, and started again: what
 * a restart brings back of that message never reaches Remember. The kill comes while the server reads the marks, held
 * there by a pipe in the marks file's place (no pipes on Windows; the code is the same there).
 */
async function oldConversationKillRow(): Promise<void> {
	const home = path.join(tempHome, "killed-home");
	const killedAgentDir = path.join(home, ".exxperts", "agent");
	const killedAppDir = path.join(home, ".exxperts", "app");
	const killedRoot = path.join(killedAppDir, "personalized-agents");
	writeLearnModelSettings({ agentDir: killedAgentDir, appDir: killedAppDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	// Test introspection lets a page hold its message as it arrives (testPromptStartDelayMs), so the second kill lands there.
	const env: NodeJS.ProcessEnv = { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: killedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: killedRoot, EXXPERTS_TEST_INTROSPECTION: "1" };
	const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	let killed = startSmokeServer({ env });
	const output: string[] = [];
	const listen = (child: typeof killed) => {
		child.stdout.on("data", (chunk) => output.push(String(chunk)));
		child.stderr.on("data", (chunk) => output.push(String(chunk)));
	};
	listen(killed);
	let writer: number | null = null;
	try {
		await waitForServer(killed, baseUrl, 30_000);
		const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Served killed", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(created.status === 201, `the room is created, got ${created.status}`);
		const agentId = String(created.body.agent.id);
		const conversationId = "served_killed";
		assert((await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
		plantLearnStart(path.join(killedRoot, agentId), null);
		plantMemoryOn(path.join(killedRoot, agentId), switchedOn());
		const threadFile = path.join(killedRoot, agentId, "runtime", "threads", `${conversationId}.json`);
		const record = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		fs.rmSync(path.join(killedRoot, agentId, record.runtime.sessionFileRelPath), { force: true });
		fs.writeFileSync(threadFile, JSON.stringify({ ...record, runtime: { kind: "transcript-recap-v1" }, items: [{ kind: "user", id: "old_question", text: "FACT the old chat names Rostock." }, { kind: "assistant", id: "old_answer", text: "Rostock noted." }] }, null, 2));
		const live = await connectRoom(port, agentId, conversationId);
		const from = live.frames.length;
		live.send({ type: "prompt", id: "recap_kept", text: "CODE-RECAP-KEPT-ON said with Memory on." });
		await waitUntil(() => live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the message sent with Memory on is answered");
		await waitForTurnSettled(requestJson, agentId, "the message sent with Memory on settles");
		const switched = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
		assert(switched.status === 200 && switched.body.on === false, `Memory switches off, got ${switched.status}`);
		// The marks file's place held by a pipe needs a pipe: not on Windows, where the steps after it still run.
		if (process.platform !== "win32") {
			const pipe = path.join(killedRoot, agentId, "runtime", "pi-sessions", `${conversationId}.items-off.json`);
			execFileSync("mkfifo", [pipe]);
			live.send({ type: "prompt", id: "recap_killed", text: "CODE-RECAP-KILLED-OFF said with Memory off." });
			// The server reads the marks once a writer can open the pipe without waiting; the writer stays open, so the read never ends.
			await waitUntil(() => {
				try {
					writer = fs.openSync(pipe, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
					return true;
				} catch {
					return false;
				}
			}, "the server reads the marks as the message arrives");
			await killSmokeServer(killed);
			live.close();
			fs.closeSync(writer!);
			writer = null;
			fs.rmSync(pipe);
			killed = startSmokeServer({ env });
			listen(killed);
			await waitForServer(killed, baseUrl, 30_000);
			// The page opens the room again, which settles what the kill left, and asks Remember with the items it then holds.
			const again = await connectRoom(port, agentId, conversationId);
			await waitForTurnSettled(requestJson, agentId, "the room settles after the restart");
			again.close();
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			const since = model.otherCalls.length;
			const proposed = await requestJson(`/api/persistent-agents/${agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId, density: "standard", items: thread.items }) });
			const sent = model.otherCalls.slice(since).map((call) => call.body).join("\n");
			assert(sent.includes("CODE-RECAP-KEPT-ON"), `Remember reads the conversation, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 300)}`);
			assert(!sent.includes("CODE-RECAP-KILLED-OFF"), `a message sent while off, the server killed as it arrived, never reaches Remember after the restart; the conversation holds ${JSON.stringify(thread.items.map((item: { id?: string }) => item.id))}`);
			pass("in a conversation of the old format, a message sent while off never reaches Remember after the server is killed as it arrives and started again");
		}

		// Killed after the message arrived and before its turn started, with the page's own copy of it saved meanwhile.
		const held = await connectRoom(port, agentId, conversationId, "&testPromptStartDelayMs=10000");
		held.send({ type: "prompt", id: "recap_held", text: "CODE-RECAP-HELD-OFF said with Memory off." });
		const marks = path.join(killedRoot, agentId, "runtime", "pi-sessions", `${conversationId}.items-off.json`);
		// Well inside the ten seconds the message is held, so a mark written only as its turn starts comes too late.
		await waitEvery(10, 4_000)(() => fs.existsSync(marks) && fs.readFileSync(marks, "utf-8").includes("recap_held"), "the message sent while off is marked as it arrives, before its turn starts");
		assert(!held.frames.some((frame) => frame.type === "event" && frame.event?.type === "agent_start"), "its turn has not started yet");
		const saved = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		fs.writeFileSync(threadFile, JSON.stringify({ ...saved, items: [...saved.items, { kind: "user", id: "recap_held", text: "CODE-RECAP-HELD-OFF said with Memory off." }] }, null, 2));
		await killSmokeServer(killed);
		held.close();
		killed = startSmokeServer({ env });
		listen(killed);
		await waitForServer(killed, baseUrl, 30_000);
		const reopened = await connectRoom(port, agentId, conversationId);
		await waitForTurnSettled(requestJson, agentId, "the room settles after the second restart");
		reopened.close();
		const heldThread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		const heldSince = model.otherCalls.length;
		const heldProposed = await requestJson(`/api/persistent-agents/${agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId, density: "standard", items: heldThread.items }) });
		const heldSent = model.otherCalls.slice(heldSince).map((call) => call.body).join("\n");
		assert(heldSent.includes("CODE-RECAP-KEPT-ON"), `Remember reads the conversation, got ${heldProposed.status} ${JSON.stringify(heldProposed.body).slice(0, 300)}`);
		assert(!heldSent.includes("CODE-RECAP-HELD-OFF"), `the page's copy of a message sent while off, the server killed before its turn started, never reaches Remember; the conversation holds ${JSON.stringify(heldThread.items.map((item: { id?: string }) => item.id))}`);
		pass("in a conversation of the old format, the page's copy of a message sent while off never reaches Remember when the server is killed before its turn starts");

		// A Try again of that message with Memory back on, killed the same way: it carries the message's own decision.
		const turnedOn = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
		assert(turnedOn.status === 200 && turnedOn.body.on === true, `Memory switches on, got ${turnedOn.status}`);
		const retried = await connectRoom(port, agentId, conversationId, "&testPromptStartDelayMs=10000");
		retried.send({ type: "prompt", id: "recap_again", again: "recap_held", text: "CODE-RECAP-HELD-OFF said with Memory off." });
		await waitEvery(10, 4_000)(() => fs.readFileSync(marks, "utf-8").includes("recap_again"), "a Try again of a message sent while off is marked as it arrives, before its turn starts");
		assert(!retried.frames.some((frame) => frame.type === "event" && frame.event?.type === "agent_start"), "its turn has not started yet");
		const savedAgain = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		fs.writeFileSync(threadFile, JSON.stringify({ ...savedAgain, items: [...savedAgain.items, { kind: "user", id: "recap_again", text: "CODE-RECAP-AGAIN-OFF sent again." }] }, null, 2));
		await killSmokeServer(killed);
		retried.close();
		killed = startSmokeServer({ env });
		listen(killed);
		await waitForServer(killed, baseUrl, 30_000);
		const reopenedAgain = await connectRoom(port, agentId, conversationId);
		await waitForTurnSettled(requestJson, agentId, "the room settles after the third restart");
		reopenedAgain.close();
		const againThread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
		const againSince = model.otherCalls.length;
		const againProposed = await requestJson(`/api/persistent-agents/${agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId, density: "standard", items: againThread.items }) });
		const againSent = model.otherCalls.slice(againSince).map((call) => call.body).join("\n");
		assert(againSent.includes("CODE-RECAP-KEPT-ON"), `Remember reads the conversation, got ${againProposed.status} ${JSON.stringify(againProposed.body).slice(0, 300)}`);
		assert(!againSent.includes("CODE-RECAP-AGAIN-OFF"), `the page's copy of a Try again of a message sent while off, the server killed before its turn started, never reaches Remember; the conversation holds ${JSON.stringify(againThread.items.map((item: { id?: string }) => item.id))}`);
		pass("in a conversation of the old format, the page's copy of a Try again of a message sent while off never reaches Remember when the server is killed before its turn starts, Memory on by then");
	} catch (error) {
		console.error(output.join("").slice(-4000));
		throw error;
	} finally {
		if (writer !== null) fs.closeSync(writer);
		await stopSmokeServer(killed);
	}
}

/**
 * A conversation of the current format, Memory on: her message asks the assistant to forget a note, she sends another
 * into the running answer from a page showing Memory off, the forget runs, and the server is killed before the answer
 * ends. After the restart Remember reads none of it; a learn reads her two messages of her own, as she typed them, and
 * never the forget's result, the answer or the message sent with Memory off.
 */
async function forgetAfterMessageSentOffKillRow(): Promise<void> {
	const home = path.join(tempHome, "forget-killed-home");
	const killedAgentDir = path.join(home, ".exxperts", "agent");
	const killedAppDir = path.join(home, ".exxperts", "app");
	const killedRoot = path.join(killedAppDir, "personalized-agents");
	writeLearnModelSettings({ agentDir: killedAgentDir, appDir: killedAppDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const env: NodeJS.ProcessEnv = { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: killedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: killedRoot };
	const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	const output: string[] = [];
	const start = () => {
		const started = startSmokeServer({ env });
		started.stdout.on("data", (chunk) => output.push(String(chunk)));
		started.stderr.on("data", (chunk) => output.push(String(chunk)));
		return started;
	};
	let killed = start();
	try {
		await waitForServer(killed, baseUrl, 30_000);
		const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Served forget killed", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(created.status === 201, `the room is created, got ${created.status}`);
		const agentId = String(created.body.agent.id);
		const conversationId = "served_forget_killed";
		assert((await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
		plantLearnStart(path.join(killedRoot, agentId), null);
		plantMemoryOn(path.join(killedRoot, agentId), switchedOn());
		const TEA = "Likes green tea";
		const ASK = "please forget that I like green tea";
		assert((await requestJson(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: TEA }) })).status < 300, "the note is added");
		const live = await connectRoom(port, agentId, conversationId);
		await sendAndAnswer(live, "CODE-FW-BEFORE-ON said with Memory on.");
		await waitForTurnSettled(requestJson, agentId, "the message sent with Memory on settles");

		model.holdRooms = true;
		model.roomLegs.push([{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: ASK, notes: [TEA] } }]);
		const from = live.frames.length;
		live.send({ type: "prompt", id: "fw_first", text: `CODE-FW-FIRST-ON ${ASK}.` });
		await waitUntil(() => model.roomsHeld.length === 1, "the answer's first call is held");
		live.send({ type: "steer", id: "fw_steer_off", text: "CODE-FW-STEERED-OFF sent into it while the page shows Memory off.", shown: 0, memoryOff: true });
		await waitUntil(() => live.frames.slice(from).some((frame) => frame.type === "steer_waiting" && frame.id === "fw_steer_off"), "the message waits for the step");
		model.roomsHeld.shift()!();
		const forgot = () => live.frames.slice(from).find((frame) => frame.type === "event" && frame.event?.type === "message_end" && frame.event?.message?.role === "toolResult" && frame.event.message.toolName === PERSISTENT_ROOM_FORGET_TOOL_NAME)?.event.message.details;
		await waitUntil(() => forgot()?.outcome === "deleted" && model.roomsHeld.length === 1, "the forget ran and the answer's next call is held");
		await killSmokeServer(killed);
		live.close();
		model.holdRooms = false;
		model.letRoomsGo();
		killed = start();
		await waitForServer(killed, baseUrl, 30_000);

		// Remember first: what a learn takes, Remember no longer reads. Her messages from before the removal are left to the
		// learn, which reads them under its rules.
		const thread = JSON.parse(fs.readFileSync(path.join(killedRoot, agentId, "runtime", "threads", `${conversationId}.json`), "utf-8"));
		assert(thread.runtime.kind === "pi-session-jsonl", `the conversation is of the current format, got ${thread.runtime.kind}`);
		// The row's setup: the kill kept the killed turn's words in the conversation, so what follows proves them kept out, not lost.
		const kept = fs.readFileSync(path.join(killedRoot, agentId, thread.runtime.sessionFileRelPath), "utf-8");
		assert(kept.includes("CODE-FW-FIRST-ON") && kept.includes(ASK), "the row's setup: the message that asked the forget is still in the conversation after the restart");
		const since = model.otherCalls.length;
		const proposed = await requestJson(`/api/persistent-agents/${agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId, density: "standard", items: thread.items }) });
		const sent = model.otherCalls.slice(since).map((call) => call.body).join("\n");
		// Nothing is left for Remember: her messages from before the removal are the learn's, and the answer, the forget's
		// result and the message sent with Memory off are kept out, so it has nothing to read and says so.
		assert(proposed.status === 400, `Remember finds nothing to read, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 300)}`);
		assert(!sent.includes("CODE-FW-BEFORE-ON") && !sent.includes("CODE-FW-FIRST-ON") && !sent.includes(ASK) && !sent.includes("CODE-FW-STEERED-OFF"), "Remember reads neither the message before the forget, nor the message that asked it, nor its answer, nor the message sent into it");

		// A learn the room starts with no click, asked by the assistant: it reads all the chat not yet learned, at least
		// what a learn at the mark or after a quiet spell reads.
		const again = await connectRoom(port, agentId, conversationId);
		const learnedBefore = model.learnCalls.length;
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await sendAndAnswer(again, "CODE-FW-AFTER-ON said with Memory on after the restart.");
		await waitUntil(() => model.learnCalls.length > learnedBefore, "the learn starts");
		await waitForTurnSettled(requestJson, agentId, "the message after the restart settles");
		again.close();
		const learned = model.learnCalls.slice(learnedBefore).map(chatOf).join("\n");
		assert(learned.includes("CODE-FW-AFTER-ON"), `the learn reads the message sent with Memory on after the forget, got ${learned.slice(0, 600)}`);
		assert(learned.includes("CODE-FW-BEFORE-ON") && learned.includes("CODE-FW-FIRST-ON") && learned.includes(ASK), `the learn reads her message before the forget and the message that asked it, got ${learned.slice(0, 1200)}`);
		assert(!learned.includes("Deleted from memory") && !learned.includes("CODE-FW-STEERED-OFF"), `the learn reads neither the forget's result nor the message sent into the answer with Memory off, got ${learned.slice(0, 1200)}`);
		const memoryNow = fs.readFileSync(path.join(killedRoot, agentId, "L1b", "current.md"), "utf-8");
		assert(!/green tea/i.test(memoryNow), "the removed note is not back after that learn");
		pass("in a conversation of the current format, a forget in an answer that a message sent with Memory off joined keeps the answer, the forget's result and that message from a learn and from Remember after the server is killed before the answer ends; her own messages, the one that asked it included, reach a learn and not Remember; the Memory-on message after it reaches a learn, and the removed note is not back");
	} catch (error) {
		console.error(output.join("").slice(-4000));
		throw error;
	} finally {
		model.holdRooms = false;
		model.letRoomsGo();
		await stopSmokeServer(killed);
	}
}

/**
 * A conversation of the current format: a room asked with @ while Memory is off, its whole answer joining by itself and
 * waiting for the next message, never reaches Remember, though the message that brings it to the assistant is sent with
 * Memory on, or sent into a running answer; a room asked with Memory on, and the Memory-on messages around, do.
 */
async function askedOffRows(port: number, requestJson: ServedRequest, servedRoom: ServedRoom, servedRoot: string): Promise<void> {
	const conversation = async (label: string) => {
		const room = await servedRoom(label, true);
		const threadFile = path.join(servedRoot, room.agentId, "runtime", "threads", `${room.conversationId}.json`);
		const asked = await servedRoom(`${label} asked room`, true);
		const live = await connectRoom(port, room.agentId, room.conversationId);
		const say = async (id: string, text: string) => {
			const from = live.frames.length;
			live.send({ type: "prompt", id, text });
			await waitUntil(() => live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
			await waitForTurnSettled(requestJson, room.agentId, `"${text}" settles`);
		};
		const memory = async (on: boolean) => {
			const switched = await requestJson(`/api/persistent-agents/${room.agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on }) });
			assert(switched.status === 200 && switched.body.on === on, `Memory switches ${on ? "on" : "off"}, got ${switched.status}`);
		};
		// Asked as the page asks it, its answer joined by itself.
		const ask = async (consultId: string, question: string, answer: string) => {
			model.otherReplyFor = () => answer;
			const from = live.frames.length;
			live.send({ type: "consult", consultId, targetRoomId: asked.agentId, question, card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
			await waitUntil(() => live.frames.slice(from).some((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === consultId), `the answer to "${question}" ends`);
			model.otherReplyFor = () => "OK";
			const end = live.frames.slice(from).find((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === consultId);
			assert(end?.type === "consult_joined", `the answer joins the conversation by itself, got ${JSON.stringify(end)}`);
		};
		const remember = async () => {
			const thread = JSON.parse(fs.readFileSync(threadFile, "utf-8"));
			assert(thread.runtime.kind === "pi-session-jsonl", `the conversation is of the current format, got ${thread.runtime.kind}`);
			const since = model.otherCalls.length;
			const proposed = await requestJson(`/api/persistent-agents/${room.agentId}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId: room.conversationId, density: "standard", items: thread.items }) });
			assert(proposed.status === 200, `Remember answers, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 300)}`);
			return model.otherCalls.slice(since).map((call) => call.body).join("\n");
		};
		return { ...room, asked, live, say, memory, ask, remember };
	};

	{
		const chat = await conversation("current format asked");
		await chat.say("cur_message_on", "CODE-CUR-MESSAGE-ON said with Memory on.");
		await chat.ask("cur_asked_on", "What is CODE-CUR-QUESTION-ON?", "CODE-CUR-ANSWER-ON is the answer.");
		await chat.say("cur_carrier_on", "CODE-CUR-CARRIER-ON brings the Memory-on answer.");
		await chat.memory(false);
		await chat.ask("cur_asked_off", "What is CODE-CUR-QUESTION-OFF?", "CODE-CUR-ANSWER-OFF is the answer.");
		await chat.memory(true);
		const asked = model.roomRequests.length;
		await chat.say("cur_next_on", "CODE-CUR-NEXT-ON said with Memory on again.");
		assert(model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-CUR-ANSWER-OFF")), "the next message brings the answer to the assistant");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-CUR-QUESTION-OFF") && !sent.includes("CODE-CUR-ANSWER-OFF"), "a room asked with Memory off never reaches Remember, though the message that brought its answer was sent with Memory on");
		assert(sent.includes("CODE-CUR-QUESTION-ON") && sent.includes("CODE-CUR-ANSWER-ON") && sent.includes("CODE-CUR-CARRIER-ON") && sent.includes("CODE-CUR-MESSAGE-ON"), "a room asked with Memory on, the message that brought it and the one before do");
		pass("in a conversation of the current format, a room asked with Memory off never reaches Remember when a message sent with Memory on brings its answer; asked with Memory on, it does");
	}

	{
		const chat = await conversation("current format asked steer");
		await chat.say("cur_steer_first_on", "CODE-CUR-STEER-FIRST-ON said with Memory on.");
		// Asked from a page showing Memory off; a message may start while the asked room still answers, and its answer joins
		// into the running answer, waiting for the next message.
		model.otherReplyFor = () => "CODE-CUR-STEER-ANSWER-OFF is the answer.";
		model.holdOthers = true;
		const consulted = model.otherCalls.length;
		const from = chat.live.frames.length;
		chat.live.send({ type: "consult", consultId: "cur_steer_asked_off", targetRoomId: chat.asked.agentId, question: "What is CODE-CUR-STEER-QUESTION-OFF?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] }, memoryOff: true });
		await waitUntil(() => model.otherCalls.slice(consulted).some((call) => call.body.includes("CODE-CUR-STEER-QUESTION-OFF")), "the asked room is asked");
		model.otherReplyFor = () => "OK";
		model.holdRooms = true;
		const asked = model.roomRequests.length;
		chat.live.send({ type: "prompt", id: "cur_begun_on", text: "CODE-CUR-BEGUN-ON begins an answer." });
		await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
		model.letOthersGo();
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "consult_joined" && frame.consultId === "cur_steer_asked_off"), "the asked room's answer joins while the answer runs");
		chat.live.send({ type: "steer", id: "cur_steer_on", text: "CODE-CUR-STEER-ON sent into it, the page showing Memory on.", shown: 0 });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
		model.letRoomsGo();
		await waitUntil(() => model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-CUR-STEER-ON") && request.body.includes("CODE-CUR-STEER-ANSWER-OFF")), "the answer takes it, with the asked room's answer");
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer settles");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-CUR-STEER-QUESTION-OFF") && !sent.includes("CODE-CUR-STEER-ANSWER-OFF"), "a room asked from a page showing Memory off never reaches Remember, though a message sent into an answer with Memory on brought it");
		assert(sent.includes("CODE-CUR-STEER-FIRST-ON") && sent.includes("CODE-CUR-BEGUN-ON"), "the Memory-on messages before it do");
		pass("in a conversation of the current format, a room asked from a page showing Memory off never reaches Remember when a message sent into a running answer with Memory on brings its answer; the Memory-on messages before it do");
	}

	{
		// A room asked with Memory off; while its answer waits for the next message, another room is asked with Memory on,
		// reads that answer with the chat and repeats it. The first answer is taken out; the next Memory-on message brings
		// the second, the reply repeating it.
		const chat = await conversation("current format asked over a waiting answer");
		await chat.say("wait_before_on", "CODE-WAIT-BEFORE-ON said with Memory on.");
		await chat.memory(false);
		await chat.ask("wait_asked_off", "What is CODE-WAIT-QUESTION-OFF?", "CODE-WAIT-ANSWER-OFF is the answer.");
		await chat.memory(true);
		const consulted = model.otherCalls.length;
		model.otherReplyFor = (prompt) => (prompt.includes("CODE-WAIT-ANSWER-OFF") ? "From the chat: CODE-WAIT-ANSWER-OFF." : "Nothing.");
		const from = chat.live.frames.length;
		chat.live.send({ type: "consult", consultId: "wait_asked_on", targetRoomId: chat.asked.agentId, question: "What is CODE-WAIT-QUESTION-ON?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
		await waitUntil(() => chat.live.frames.slice(from).some((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === "wait_asked_on"), "the second room's answer ends");
		model.otherReplyFor = () => "OK";
		assert(chat.live.frames.slice(from).some((frame) => frame.type === "consult_joined" && frame.consultId === "wait_asked_on"), "the second answer joins the conversation by itself");
		assert(model.otherCalls.slice(consulted).some((call) => call.body.includes("CODE-WAIT-QUESTION-ON") && call.body.includes("CODE-WAIT-ANSWER-OFF")), "the second room reads the waiting answer with the chat (the row's setup)");
		const removedFrom = chat.live.frames.length;
		chat.live.send({ type: "consult_remove", consultId: "wait_asked_off" });
		await waitUntil(() => chat.live.frames.slice(removedFrom).some((frame) => frame.type === "consult_removed" && frame.consultId === "wait_asked_off"), "the first answer is taken out");
		const carried = model.roomRequests.length;
		model.roomAnswer = "CODE-WAIT-REPLY: the other room said CODE-WAIT-ANSWER-OFF.";
		await chat.say("wait_carrier_on", "What did the other room say?");
		model.roomAnswer = "Done.";
		assert(model.roomRequests.slice(carried).some((request) => request.body.includes("From the chat: CODE-WAIT-ANSWER-OFF")), "the next message brings the second answer to the assistant (the row's setup)");
		await chat.say("wait_next_on", "CODE-WAIT-NEXT-ON said with Memory on after it.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-WAIT-ANSWER-OFF") && !sent.includes("CODE-WAIT-REPLY"), "a room asked with Memory off never reaches Remember, though another room asked with Memory on read its waiting answer, and a Memory-on message brought that room's answer and the reply repeats it");
		assert(sent.includes("CODE-WAIT-BEFORE-ON") && sent.includes("CODE-WAIT-NEXT-ON"), "the Memory-on messages before and after it do");
		pass("in a conversation of the current format, a room asked with Memory off never reaches Remember through another room asked with Memory on that read its waiting answer; the Memory-on messages around it do");
	}

	{
		// A Stop on the shown part of an answer to a message sent from a page showing Memory off: the next message, sent with
		// Memory on, goes to the assistant with a note quoting what the person had seen of that answer, and the answer repeats it.
		const chat = await conversation("current format stop on");
		const threadFile = path.join(servedRoot, chat.agentId, "runtime", "threads", `${chat.conversationId}.json`);
		// Stop on the answer's shown part, once it has landed: the answer to message `key`, of which `shown` was seen.
		const stopAt = async (key: string, shown: string, hidden: string) => {
			const part = JSON.parse(fs.readFileSync(threadFile, "utf-8")).items.find((item: { kind?: unknown; id?: unknown }) => item?.kind === "assistant" && String(item.id).startsWith(`${key}-a`));
			assert(part, `the answer to ${key} landed (the row's setup)`);
			chat.live.send({ type: "stop_reveal", itemId: part.id, shown: shown.length });
			await waitUntil(() => !JSON.stringify(JSON.parse(fs.readFileSync(threadFile, "utf-8")).items).includes(hidden), "the Stop cuts the answer where the person stopped it");
		};
		await chat.say("cur_stop_before_on", "CODE-CUR-STOP-BEFORE-ON said with Memory on.");
		model.roomAnswer = "CODE-CUR-STOP-OFF is shown. CODE-CUR-STOP-HIDDEN is not.";
		const first = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "cur_stop_off", text: "Answer, from a page showing Memory off.", memoryOff: true });
		await waitUntil(() => chat.live.frames.slice(first).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer to the message sent from a page showing Memory off ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer to the message sent from a page showing Memory off settles");
		await stopAt("cur_stop_off", "CODE-CUR-STOP-OFF is shown.", "CODE-CUR-STOP-HIDDEN");
		const asked = model.roomRequests.length;
		model.roomAnswer = "CODE-CUR-STOP-REPLY: you saw CODE-CUR-STOP-OFF.";
		await chat.say("cur_stop_next_on", "CODE-CUR-STOP-NEXT-ON said with Memory on.");
		assert(model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-CUR-STOP-NEXT-ON") && request.body.includes("CODE-CUR-STOP-OFF")), "the next message goes to the assistant with a note quoting what was seen (the row's setup)");
		// The neighbour: a Stop on the answer to a Memory-on message; the next message's note quotes it and is read.
		model.roomAnswer = "CODE-CUR-STOP-ON-SEEN is shown. CODE-CUR-STOP-ON-HIDDEN is not.";
		await chat.say("cur_stop_on", "CODE-CUR-STOP-ASKED-ON said with Memory on.");
		await stopAt("cur_stop_on", "CODE-CUR-STOP-ON-SEEN is shown.", "CODE-CUR-STOP-ON-HIDDEN");
		model.roomAnswer = "Done.";
		await chat.say("cur_stop_after_on", "CODE-CUR-STOP-AFTER-ON said with Memory on.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-CUR-STOP-OFF") && !sent.includes("CODE-CUR-STOP-REPLY"), "what an answer to a message sent with Memory off said never reaches Remember, though the next message, sent with Memory on, quoted it to the assistant after a Stop and the answer repeats it");
		assert(!sent.includes("CODE-CUR-STOP-NEXT-ON"), "nor the message that quoted it");
		assert(sent.includes("CODE-CUR-STOP-BEFORE-ON") && sent.includes("CODE-CUR-STOP-ASKED-ON") && sent.includes("CODE-CUR-STOP-ON-SEEN") && sent.includes("CODE-CUR-STOP-AFTER-ON"), "the Memory-on messages around it do, and what was seen of a stopped answer to one of them");
		pass("in a conversation of the current format, what the answer to a Memory-off message said never reaches Remember through the note a Stop leaves for the next message, sent with Memory on, or the answer repeating it, and that message stays out with them; the Memory-on messages around it, and a Stop's note on an answer to one of them, do");
	}

	{
		// A message sent from a page showing Memory off whose answer wrote a file, edited with Memory on: the edited message
		// goes to the assistant with a note on what the replaced answer did, which names the file, and the answer repeats it.
		const chat = await conversation("current format edit on");
		const root = path.join(tempHome, "served-home", "Documents", chat.agentId);
		fs.mkdirSync(root, { recursive: true, mode: 0o700 });
		const workspace = await requestJson(`/api/persistent-agents/${chat.agentId}/workspace-default`, { method: "PUT", body: JSON.stringify({ root, displayLabel: "Files", workspaceAccessMode: "localFiles", bashEnabled: true, toolSelection: { kind: "custom", allowedToolNames: ["read", "ls", "write", "edit"] } }) });
		assert(workspace.status === 200, `the room may write files, got ${workspace.status} ${JSON.stringify(workspace.body).slice(0, 200)}`);
		const ended = (frame: any) => (frame.type === "event" && frame.event?.type === "agent_end") || frame.type === "edit_refused" || frame.type === "error";
		const edit = async (id: string, text: string, replaces: string, shown: string) => {
			const from = chat.live.frames.length;
			chat.live.send({ type: "prompt", id, text, edit: { replaces, text: shown } });
			await waitUntil(() => chat.live.frames.slice(from).some(ended), `the answer to "${text}" ends`);
			const end = chat.live.frames.slice(from).find(ended);
			assert(end?.type === "event", `the edit is taken (the row's setup), got ${JSON.stringify(end)}`);
			await waitForTurnSettled(requestJson, chat.agentId, `"${text}" settles`);
		};
		await chat.say("cur_edit_before_on", "CODE-CUR-EDIT-BEFORE-ON said with Memory on.");
		model.roomLegs.push([{ name: "write", arguments: { path: "CODE-CUR-EDIT-OFF.txt", content: "The draft." } }]);
		const first = chat.live.frames.length;
		chat.live.send({ type: "prompt", id: "cur_edit_first_off", text: "Write the draft, from a page showing Memory off.", memoryOff: true });
		await waitUntil(() => chat.live.frames.slice(first).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer to the message sent from a page showing Memory off ends");
		await waitForTurnSettled(requestJson, chat.agentId, "the answer to the message sent from a page showing Memory off settles");
		assert(model.roomLegs.length === 0 && model.roomRequests.at(-1)?.tools.includes("write"), "the answer wrote the file (the row's setup)");
		const asked = model.roomRequests.length;
		model.roomAnswer = "CODE-CUR-EDIT-REPLY: CODE-CUR-EDIT-OFF.txt is still there.";
		await edit("cur_edit_again_on", "CODE-CUR-EDIT-NEW-ON rewritten with Memory on.", "cur_edit_first_off", "Write the draft, from a page showing Memory off.");
		model.roomAnswer = "Done.";
		assert(model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-CUR-EDIT-NEW-ON") && request.body.includes("CODE-CUR-EDIT-OFF")), "the edited message goes to the assistant with a note naming the file (the row's setup)");
		await chat.say("cur_edit_after_on", "CODE-CUR-EDIT-AFTER-ON said with Memory on.");
		// The neighbour: a message sent with Memory on whose answer wrote a file, edited with Memory on; its note is read.
		model.roomLegs.push([{ name: "write", arguments: { path: "CODE-CUR-EDIT-READ.txt", content: "The notes." } }]);
		await chat.say("cur_edit_write_on", "Write the notes, with Memory on.");
		await edit("cur_edit_last_on", "CODE-CUR-EDIT-LAST-ON rewritten with Memory on.", "cur_edit_write_on", "Write the notes, with Memory on.");
		chat.live.close();
		const sent = await chat.remember();
		assert(!sent.includes("CODE-CUR-EDIT-OFF") && !sent.includes("CODE-CUR-EDIT-REPLY"), "what an answer to a message sent with Memory off did never reaches Remember, though the message was edited with Memory on, the note on it went with the edited message and the answer repeats it");
		assert(!sent.includes("CODE-CUR-EDIT-NEW-ON"), "nor the edited message that told the assistant of it");
		assert(sent.includes("CODE-CUR-EDIT-BEFORE-ON") && sent.includes("CODE-CUR-EDIT-AFTER-ON"), "the Memory-on messages around it do");
		assert(sent.includes("CODE-CUR-EDIT-LAST-ON") && sent.includes("CODE-CUR-EDIT-READ"), "and a Memory-on message edited with Memory on, with the note on what its replaced answer did");
		pass("in a conversation of the current format, what the answer to a Memory-off message did never reaches Remember through the note an edit made with Memory on sends with the edited message, or the answer repeating it, and the edited message stays out with them; the Memory-on messages around it, and one edited with its note, do");
	}
}

/**
 * The real server on a home of its own, its rooms on the same stand-in model: with Memory off the room offers no
 * learn-now tool and learns nothing; on, it offers the tool, the learn the model asks for starts once the answer has
 * ended, and while that learn works her next message is answered.
 */
async function servedRoomRows(): Promise<void> {
	const home = path.join(tempHome, "served-home");
	const servedAgentDir = path.join(home, ".exxperts", "agent");
	const servedAppDir = path.join(home, ".exxperts", "app");
	const servedRoot = path.join(servedAppDir, "personalized-agents");
	writeLearnModelSettings({ agentDir: servedAgentDir, appDir: servedAppDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	// Test introspection lets a page hold its message as it arrives (testPromptStartDelayMs), so its save lands before the turn.
	const env: NodeJS.ProcessEnv = { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: servedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: servedRoot, EXXPERTS_TEST_INTROSPECTION: "1" };
	server = startSmokeServer({ env });
	const output: string[] = [];
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, 30_000);
	const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	const servedRoom = async (label: string, memory: boolean) => {
		const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: `Served ${label}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(created.status === 201, `the room is created, got ${created.status} ${JSON.stringify(created.body)}`);
		const agentId = String(created.body.agent.id);
		const conversationId = `served_${label.replace(/\W/g, "_")}`;
		const seeded = await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) });
		assert(seeded.status === 200, `the conversation is opened, got ${seeded.status}`);
		plantLearnStart(path.join(servedRoot, agentId), null);
		// A room made on the desktop starts with Memory on; asked off, it has no switch file, as a room from before the update.
		if (memory) plantMemoryOn(path.join(servedRoot, agentId), switchedOn());
		else fs.rmSync(path.join(servedRoot, agentId, "runtime", "memory-switch.json"), { force: true });
		return { agentId, conversationId, l1b: path.join(servedRoot, agentId, "L1b", "current.md") };
	};
	const offered = (request: RoomRequest | undefined) => request?.tools.includes(PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME) ?? false;

	try {
		const off = await servedRoom("off", false);
		const offLive = await connectRoom(port, off.agentId, off.conversationId);
		const offFrom = model.roomRequests.length;
		await sendAndAnswer(offLive, "FACT the off room's courier is Fenwick. Please remember that.");
		await waitForTurnSettled(requestJson, off.agentId, "the off room's answer settles");
		offLive.close();
		assert(model.roomRequests.length > offFrom && model.roomRequests.slice(offFrom).every((request) => !offered(request)), "with Memory off the room offers no learn-now tool");

		const on = await servedRoom("on", true);
		const onLive = await connectRoom(port, on.agentId, on.conversationId);
		const onFrom = model.roomRequests.length;
		model.holdIf = () => true;
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await sendAndAnswer(onLive, "FACT the on room's courier is Zelvik. Please remember that.");
		const turn = model.roomRequests.slice(onFrom);
		assert(offered(turn[0]), "with Memory on the room offers the learn-now tool");
		assert(turn.length === 2 && turn[1].body.includes(LEARN_NOW_STARTS), `the tool tells the model learning starts once the answer ends, got ${turn.length} requests`);
		await waitUntil(() => model.held.length === 1, "the learn the model asked for starts");
		const roomAt = model.order.flatMap((kind, at) => (kind === "room" ? [at] : []));
		assert(model.order.lastIndexOf("learn") > roomAt[onFrom + 1], "the learn's call comes after the answer's last request");
		assert(model.held[0].call.prompt.includes("the on room's courier is Zelvik") && !model.learnCalls.some((call) => call.body.includes("Fenwick")), "it reads the room whose model asked, and the off room is never learned");

		await waitForTurnSettled(requestJson, on.agentId, "the answer that asked settles");
		await sendAndAnswer(onLive, "And what is next on the list?");
		assert(model.held.length === 1, "her next message is answered while the learn's call is still out");
		await letHeldGo();
		await waitUntil(() => fs.readFileSync(on.l1b, "utf-8").includes("the on room's courier is Zelvik"), "the learn's note lands once its call answers");
		onLive.close();
		pass("a served room offers the learn-now tool only with Memory on; the learn it asks for starts after the answer, and her next message never waits on it");

		await oldConversationRows(port, requestJson, servedRoom, servedRoot);
		await askedOffRows(port, requestJson, servedRoom, servedRoot);
		await oldConversationKillRow();
		await forgetAfterMessageSentOffKillRow();
	} catch (error) {
		console.error(output.join("").slice(-4000));
		throw error;
	}
}

try {
	// --- Off by default ----------------------------------------------------------------
	{
		const off = makeRoom("off", { memory: false });
		said(off, "FACT the supplier is Nordwind.", 200);
		answered(off, "Noted.");
		const since = model.learnCalls.length;
		for (const trigger of ["mark", "now", "quiet", "edit", "resume"] as const) learn.requestLearn(off.agentId, off.threadId, trigger);
		learn.learnIfQuiet(off.agentId, off.threadId, Date.now() + 4 * 60 * 60 * 1000);
		await runStartupResumes();
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === since && learn.unlearnedTokens(off.agentId, off.threadId) === 0, `with Memory off no trigger calls the model and nothing counts as unlearned, got ${model.learnCalls.length - since} calls`);
		setMemoryOn(off.agentId, false, switchedOn());
		learn.requestLearn(off.agentId, off.threadId, "now");
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === since, "Memory switched off by its file learns nothing either");
		// The neighbour: the same room with Memory on learns on the same ask.
		setMemoryOn(off.agentId, true, new Date(Date.now() - 10 * 60_000));
		const calls = await learnNow(off);
		assert(calls.length === 1 && noteTexts(off.agentId).includes("the supplier is Nordwind"), `with Memory on, learn now makes one call and its note lands, got ${calls.length} calls`);
		pass("with Memory off no trigger, quiet spell or start calls the model; on, the same ask learns");
	}

	{
		const a = makeRoom("slot a");
		const b = makeRoom("slot b");
		said(a, "FACT room a signs in May.");
		said(b, "FACT room b signs in June.");
		model.holdIf = () => true;
		model.maxLearnInFlight = 0;
		learn.requestLearn(a.agentId, a.threadId, "now");
		learn.requestLearn(b.agentId, b.threadId, "now");
		await waitUntil(() => model.held.length === 1, "one learn call is in flight");
		// Her next message never waits on a learn: the turn can begin while one works.
		assertPersistentAgentTurnCanBegin(a.agentId, a.threadId);
		const first = model.held.shift()!;
		first.answer();
		await waitUntil(() => model.held.length === 1, "the second room's learn starts once the first has ended");
		await letHeldGo();
		assert(model.maxLearnInFlight === 1, `one learn at a time across rooms, got ${model.maxLearnInFlight} in flight`);
		assert(noteTexts(a.agentId).includes("room a signs in May") && noteTexts(b.agentId).includes("room b signs in June"), "both rooms learn, in turn");
		pass("one learn at a time across rooms, and her next message can begin while one works");
	}

	{
		const room = makeRoom("tries");
		const head = said(room, "FACT the warehouse moves to Leipzig.");
		answered(room, "Understood.");
		const tail = said(room, "FACT the move is in October.");
		// Every call that reads the second half fails: the whole part twice, then its first half answers and its second fails.
		model.replyFor = (call) => (call.prompt.includes("in October") ? "I could not do that." : factsReply(call.prompt));
		const calls = await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		assert(calls.length === 4 && calls.every((call) => call.model === CHAT.model), `a part that fails is tried twice whole and once per half: four calls, got ${calls.length}`);
		assert(noteTexts(room.agentId).includes("Leipzig") && !noteTexts(room.agentId).includes("October") && learnSaves(room) === 1 && readLearnedEntries(room.sessionFile).size === 3, `a half that answers keeps its notes and a half that fails gives none, and every entry is marked learned, got ${noteTexts(room.agentId)}`);
		assert(readSkippedEntries(room.sessionFile).has(tail) && !readSkippedEntries(room.sessionFile).has(head), "only the failed half's entries are skipped");
		const again = await learnNow(room);
		assert(again.length === 0, `a skipped part is not paid for again on the next ask, got ${again.length} calls`);

		// The first half fails and the second answers: each half has its one try, whatever the other did.
		const early = makeRoom("first half fails");
		const halle = said(early, "FACT the archive moves to Halle.");
		answered(early, "Understood.");
		const november = said(early, "FACT the archive move is in November.");
		model.replyFor = (call) => (call.prompt.includes("Halle") ? "I could not do that." : factsReply(call.prompt));
		const second = await learnNow(early);
		model.replyFor = (call) => factsReply(call.prompt);
		assert(second.length === 4, `two whole tries and one per half: four calls, got ${second.length}`);
		assert(noteTexts(early.agentId).includes("November") && !noteTexts(early.agentId).includes("Halle") && readSkippedEntries(early.sessionFile).has(halle) && !readSkippedEntries(early.sessionFile).has(november), `the second half's notes are saved and only the first half's entries are skipped, got ${noteTexts(early.agentId)}`);
		assert((await learnNow(early)).length === 0, "neither half is paid for again");

		// Both halves fail: the part is skipped whole, as before, and its second half is paid for once too.
		const both = makeRoom("both halves fail");
		said(both, "FACT the depot moves to Erfurt.");
		answered(both, "Understood.");
		said(both, "FACT the depot move is in March.");
		model.replyFor = () => "I could not do that.";
		const all = await learnNow(both);
		model.replyFor = (call) => factsReply(call.prompt);
		assert(all.length === 4 && learnSaves(both) === 0 && readLearnedEntries(both.sessionFile).size === 3 && readSkippedEntries(both.sessionFile).size === 3, `both halves fail: four calls, nothing learned, every entry skipped, got ${all.length} calls`);

		// The provider doesn't take the call (busy, out of credit, a server error): one call per trigger and no retry
		// behind it, no try used up, and the part is never skipped unread.
		const refused = makeRoom("refused");
		said(refused, "FACT the archive is in Bonn.");
		for (const status of [429, 402, 429, 402, 500]) {
			model.refuseWith = status;
			const once = await learnNow(refused);
			assert(once.length === 1, `a trigger the provider refuses with ${status} makes one call, got ${once.length}`);
		}
		model.refuseWith = null;
		assert(readLearnedEntries(refused.sessionFile).size === 0, "nothing is marked learned while the provider refuses");
		const taken = await learnNow(refused);
		assert(taken.length === 1 && noteTexts(refused.agentId).includes("the archive is in Bonn"), `once the provider takes the call, the part is learned whole, got ${taken.length} calls`);

		// The whole part fails twice, its first half answers, and the provider refuses the second: the next trigger pays
		// only for the second half, and both halves' notes are saved.
		const paused = makeRoom("half pauses");
		said(paused, "FACT the dock opens at six.");
		answered(paused, "Noted.");
		said(paused, "FACT the dock closes at ten.");
		model.replyFor = (call) => {
			const chat = chatOf(call);
			if (chat.includes("opens at six") && chat.includes("closes at ten")) return "I could not do that.";
			if (chat.includes("opens at six")) model.refuseWith = 429;
			return factsReply(call.prompt);
		};
		const firstTrigger = await learnNow(paused);
		model.refuseWith = null;
		model.replyFor = (call) => factsReply(call.prompt);
		assert(firstTrigger.length === 4 && readLearnedEntries(paused.sessionFile).size === 0, `two whole tries, the first half, and the refused second half: four calls and nothing marked, got ${firstTrigger.length}`);
		const nextTrigger = await learnNow(paused);
		assert(nextTrigger.length === 1 && chatOf(nextTrigger[0]).includes("closes at ten") && !chatOf(nextTrigger[0]).includes("opens at six"), `the next trigger pays only for the half not yet read, got ${nextTrigger.length} calls`);
		assert(noteTexts(paused.agentId).includes("the dock opens at six") && noteTexts(paused.agentId).includes("the dock closes at ten"), `both halves' notes are saved, got ${noteTexts(paused.agentId)}`);
		pass("at most two paid tries and four calls per part, each half tried once whatever the other did: a half that answers keeps its notes and only a failed half's entries are skipped, never paid for again; a call the provider refuses is one call and uses up no try, and a half already read is never read again");
	}

	{
		const room = makeRoom("off midway");
		said(room, "FACT the first part names Ostrava.", 450);
		answered(room, "Ostrava noted.");
		said(room, "FACT the second part names Brno.", 450);
		answered(room, "Brno noted.");
		said(room, "FACT the third part names Zlin.", 450);
		answered(room, "Zlin noted.");
		model.holdIf = (call) => call.prompt.includes("the second part names Brno");
		const since = model.learnCalls.length;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the second part's call is in flight");
		const firstPart = model.learnCalls.length - since - 1;
		assert(firstPart === 1, `the first part is one call, got ${firstPart}`);
		setMemoryOn(room.agentId, false);
		await letHeldGo();
		assert(model.learnCalls.length - since === 2 && learnSaves(room) === 0 && !noteTexts(room.agentId).includes("Ostrava"), `Memory turned off while a learn works: no call for the third part and no save, got ${model.learnCalls.length - since} calls`);
		assert(JSON.stringify(cutLearnOf(room)?.parts?.map((part: { state: string }) => part.state)) === JSON.stringify(["done", "done", "waiting"]), "the learn's finished parts stay in its journal, the third waiting");

		// A start with Memory off does not go on with it.
		const beforeStart = model.learnCalls.length;
		await runStartupResumes();
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === beforeStart && cutLearnOf(room), "a cut learn found at a start with Memory off is not continued");

		// On again: the next trigger goes on without paying for a finished part, and what was said before the switch-off is not learned later.
		setMemoryOn(room.agentId, true);
		const resumed = await learnNow(room);
		assert(resumed.length === 0 && !cutLearnOf(room) && !noteTexts(room.agentId).includes("Ostrava") && !noteTexts(room.agentId).includes("Brno") && !noteTexts(room.agentId).includes("Zlin"), `on again, the cut learn ends without a call and keeps nothing from before the switch-off, got ${resumed.length} calls`);
		said(room, "FACT after the switch-on the plant is in Pilsen.");
		const fresh = await learnNow(room);
		assert(fresh.length === 1 && !bodiesOf(fresh).includes("Ostrava") && noteTexts(room.agentId).includes("Pilsen"), "what she says after the switch-on is learned, and only that");
		pass("Memory off mid-learn: no further call and no save; a start with Memory off continues nothing; on again pays for no finished part and learns only from the switch-on");
	}

	{
		const room = makeRoom("resume");
		said(room, "FACT part one says Graz.", 450);
		answered(room, "Graz noted.");
		said(room, "FACT part two says Linz.", 450);
		answered(room, "Linz noted.");
		await cutInFlight(room, "part two says Linz");
		const since = model.learnCalls.length;
		await runStartupResumes();
		await learn.learnsSettledForTests();
		const calls = model.learnCalls.slice(since);
		assert(calls.length === 1 && chatOf(calls[0]).includes("Linz") && !chatOf(calls[0]).includes("Graz"), `the start goes on with part two only, got ${calls.length} calls`);
		assert(noteTexts(room.agentId).includes("Graz") && noteTexts(room.agentId).includes("Linz") && calls[0].model === CHAT.model, "and saves both parts' notes, on the model it started with");
		pass("with Memory on, a cut learn goes on at a start with no second payment for a finished part");
	}

	// --- The one more ask for a note over the limit: counted before it is made, once ---------------------------
	{
		const room = makeRoom("a long note cut while asked again");
		const long = `the depot handbook ${"lists the rack codes, the loading bays and the night shift rota for each depot; ".repeat(5)}and ends there`;
		said(room, `FACT ${long}.`);
		const asks = (calls: LearnCall[]) => calls.filter((call) => call.prompt.includes(SHORTEN_TASK)).length;
		const since = model.learnCalls.length;
		await cutInFlight(room, SHORTEN_TASK);
		const journal = cutLearnOf(room);
		assert(journal?.parts?.[0]?.shortened === true && journal.parts[0].tries === 1, `the ask is counted in the journal before it is made, got ${JSON.stringify(journal?.parts?.[0])}`);
		await runStartupResumes();
		await learn.learnsSettledForTests();
		const calls = model.learnCalls.slice(since);
		assert(asks(calls) === 1 && calls.length === 3, `a learn cut during the ask pays its part again at the start and never asks a second time, got ${calls.length} calls, ${asks(calls)} asks`);
		assert(noteTexts(room.agentId).includes(long), "and keeps the note as the model wrote it, uncut");
		pass("the one more ask for a note over the limit is counted before it is made and made once, a cut and a start included");
	}
	{
		const room = makeRoom("a long note while Memory goes off");
		const long = `the depot rota ${"lists the rack codes, the loading bays and the night shift rota for each depot; ".repeat(5)}and ends there`;
		said(room, `FACT ${long}.`);
		model.holdIf = (call) => call.prompt.includes("the depot rota") && !call.prompt.includes(SHORTEN_TASK);
		const since = model.learnCalls.length;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the learn's call is in flight");
		setMemoryOn(room.agentId, false);
		await letHeldGo();
		await learn.learnsSettledForTests();
		model.holdIf = () => false;
		const calls = model.learnCalls.slice(since);
		assert(calls.length === 1 && !calls.some((call) => call.prompt.includes(SHORTEN_TASK)) && learnSaves(room) === 0, `Memory turned off while the call works: no ask for a shorter note and no save, got ${calls.length} calls`);
		setMemoryOn(room.agentId, true);
		pass("Memory turned off while a learn's call works: its reply's long note buys no ask for a shorter one, and nothing is saved");
	}

	// --- What leaves ----------------------------------------------------------------------
	{
		const room = makeRoom("secrets");
		const SECRETS = [
			"sk-ant-api03-A1b2C3d4E5f6G7h8I9j0K1l2M3n4",
			"Hunter2Secret!",
			"4111 1111 1111 1111",
			"DE89 3704 0044 0532 0130 00",
			"12345678",
			"ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6",
			"AKIAIOSFODNN7EXAMPLE",
		];
		said(room, `FACT the supplier portal is at portal.nordwind.example. My key is ${SECRETS[0]} and my password is ${SECRETS[1]}.`);
		said(room, `FACT the card for travel ends the month. Card ${SECRETS[2]}, IBAN ${SECRETS[3]}, account number ${SECRETS[4]}.`);
		readTool(room, `FACT the calendar sync runs at night. token ${SECRETS[5]} and ${SECRETS[6]}`);
		answered(room, "All noted.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "add", topic: "Access", text: "The deploy key is sk-live-Q1w2E3r4T5y6U7i8O9p0A1s2", sources: ["M1"] }]);
		const calls = await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const bodies = bodiesOf(calls);
		const leaked = SECRETS.filter((secret) => bodies.includes(secret));
		assert(calls.length === 1 && leaked.length === 0, `no key, password, card, account number or token reaches the learn's request, got ${JSON.stringify(leaked)}`);
		assert(bodies.includes(SECRET_MASK) && bodies.includes("portal.nordwind.example"), "the words around them do, with each secret masked");
		const notes = noteTexts(room.agentId);
		assert(SECRETS.every((secret) => !notes.includes(secret)) && !notes.includes("sk-live-"), `no note holds a secret, and the note the model wrote with one is refused, got ${notes}`);
		assert(notes.includes("the supplier portal is at portal.nordwind.example") && notes.includes("the calendar sync runs at night"), `the notes without one land, got ${notes} from ${chatOf(calls[0])}`);
		pass("keys, passwords, card and account numbers in her messages and a tool's output reach neither the request nor a note; a note with one is refused");
	}

	{
		// A mail whose sender line holds a key, and a password of three letters: neither reaches the request, a note, or
		// a note's record of where it came from.
		const room = makeRoom("mail sender");
		const SENDER_KEY = `sk-proj-${"Cd34".repeat(6)}`;
		const SHORT = "Zq9";
		readTool(room, `FACT the boiler is serviced in March.\nFrom: Ops ${SENDER_KEY} <ops@nordwind.example>`, { name: "outlook_read_message", arguments: {} });
		said(room, `FACT the gate opens at seven. My password is ${SHORT} now.`);
		model.replyFor = (call) => factsReply(call.prompt, [
			{ op: "add", topic: `Access ${SENDER_KEY}`, text: "The boiler room is locked at night.", sources: ["M3"] },
			{ op: "add", topic: `Gate ${SECRET_MASK}`, text: "The gate has a keypad.", sources: ["M3"] },
		]);
		const calls = await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const memoryFile = fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
		assert(!noteTexts(room.agentId).includes("locked at night") && !noteTexts(room.agentId).includes("has a keypad") && !memoryFile.includes(SECRET_MASK) && !memoryFile.includes(SENDER_KEY), `an add whose topic holds a secret or the mask is refused, got ${noteTexts(room.agentId)}`);
		const bodies = bodiesOf(calls);
		assert(calls.length === 1 && !bodies.includes(SENDER_KEY) && !bodies.includes(`password is ${SHORT}`) && !bodies.includes(`${SECRET_MASK} removed]`), "neither the sender's key nor the short password reaches the learn's request, and the mask is put in once");
		const boiler = notesOf(room.agentId).find((entry) => entry.text.includes("the boiler is serviced in March"));
		assert(boiler?.origin === "email" && noteTexts(room.agentId).includes("the gate opens at seven"), `the notes land, the mail's as read from an email, got ${JSON.stringify(boiler)}`);
		const kept = filesHolding(SENDER_KEY).filter((file) => !file.endsWith(".jsonl"));
		assert(kept.length === 0, `the sender's key is in no file but the conversation, the note's record of its source included, got ${JSON.stringify(kept)}`);
		for (const [words, masked] of [["The wifi password at the cabin is Hunter22xyz, keep it.", `The wifi password at the cabin is ${SECRET_MASK}, keep it.`], ["Der PIN für die Haustür: 4821.", `Der PIN für die Haustür: ${SECRET_MASK}.`]] as const) assert(maskSecrets(words) === masked && maskSecrets(masked) === masked, `what a password is for may stand before it: ${maskSecrets(words)}`);
		for (const words of ["La password del wifi è Sole2024!", "La mia password è girasole.", "La password è: girasole", "Il PIN della mia carta è 4821.", "Il codice del portone è il 4821.", "Mot de passe : tournesol", "Mon mot de passe est tournesol.", "Mi contraseña es girasol.", "La clave del wifi es Sol2024!", "A palavra-passe é girassol.", "Het wachtwoord is zonnebloem.", "Mein Passwort lautet Sonnenblume.", "My password is: sunflower"]) assert(!/sole|sol|sunflower|4821|zonne/i.test(maskSecrets(words)) && maskSecrets(maskSecrets(words)) === maskSecrets(words), `a password is masked in every language of the app: ${maskSecrets(words)}`);
		for (const words of ["The password for the printer is missing.", "The password policy is 12 characters.", "Le mot de passe est dans le tiroir.", "Le mot de passe est trop court.", "La contraseña es la misma de siempre.", "La password è sempre la stessa.", "La clave del éxito es trabajar mucho."]) assert(maskSecrets(words) === words, `no secret in: ${words}`);
		assert(holdsSecret(`The router password is ${SHORT}.`) && !holdsSecret("The router sits in the hall."), "a note with a short password is refused as one with a secret, one without is not");
		pass("a key in a mail's sender line and a short password reach neither the request, a note, nor a note's source; an add whose topic holds a secret or the mask is refused");
	}

	{
		// A learning record that can't be read holds her words: the log names the failure, never quotes them.
		const room = makeRoom("damaged record");
		said(room, "FACT the gate opens at seven.");
		const record = path.join(room.dir, "runtime", "learn", `${room.threadId}.json`);
		fs.mkdirSync(path.dirname(record), { recursive: true });
		fs.writeFileSync(record, `{"schemaVersion": 1, "note": CODE-LOG-6641 the desk code is 4471}`);
		const logged: string[] = [];
		const warn = console.warn;
		console.warn = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
		try {
			assert((await learnNow(room)).length === 0, "a learn whose record can't be read calls nothing");
		} finally {
			console.warn = warn;
		}
		assert(logged.length > 0 && !logged.join("\n").includes("CODE-LOG"), `the log says a learn ended, without her words, got ${JSON.stringify(logged)}`);

		// The same record met by an edit of a learned message: what the edit hands its caller to log quotes nothing either.
		const edited = makeRoom("damaged record, edit");
		said(edited, "FACT the hall is in wing B.");
		const learnt = said(edited, "FACT the gate opens at seven.");
		assert((await learnNow(edited)).length === 1, "a learn reads the stretch");
		const editedRecord = path.join(edited.dir, "runtime", "learn", `${edited.threadId}.json`);
		fs.writeFileSync(editedRecord, `{"schemaVersion": 1, "note": CODE-LOG-7702 the desk code is 4471}`);
		edited.session.branch(edited.session.getEntry(learnt)!.parentId!);
		said(edited, "FACT the gate opens at eight.");
		let thrown: unknown = null;
		await learn.learnAgainAfterEdit(edited.agentId, edited.threadId, learnt).catch((error: unknown) => { thrown = error; });
		const handed = thrown instanceof Error ? `${thrown.message}\n${thrown.stack ?? ""}` : String(thrown);
		assert(thrown !== null && !handed.includes("CODE-LOG"), `an edit that meets the record hands back an error that quotes none of it, got ${handed.slice(0, 200)}`);
		pass("a learning record that can't be read is named in the log, never quoted, on a learn and on an edit");
	}

	{
		const room = makeRoom("secrets where they sit");
		// Built from one repeated part, so the secret scan does not read them as real keys.
		const FAKE = "Ab12";
		const KEPT_KEY = `sk-proj-${FAKE.repeat(8)}`;
		const TOPIC_KEY = `glpat-${FAKE.repeat(5)}`;
		const SECRETS = [
			"DE89 3704 0044 0532 0130 00",
			"DE89370400440532013000",
			"GB82 WEST 1234 5698 7654 32",
			"12345678",
			"correct horse battery staple",
			KEPT_KEY,
			TOPIC_KEY,
			"5500 0000 0000 0004",
			"4000 0000 0000 0002",
			"4012888888881881",
			"gb82 west 1234 5698 7654 32",
			"1111 1111 1111",
			"4000 0566 5566",
			"5100 0000 0000",
		];
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: `Depot wifi ${TOPIC_KEY}`, newTopic: true, text: `The depot wifi key is ${KEPT_KEY}.` });
		assert(added.status === 200, `her note with a key saves: Add a note is hers, got ${added.status} ${JSON.stringify(added.body)}`);
		const hers = notesOf(room.agentId).find((entry) => entry.text.includes(KEPT_KEY))!;
		said(room, `FACT the depot wifi moved to the hall. IBAN ${SECRETS[0]} BIC TALVDEFFXXX, and ${SECRETS[1]} EUR.`);
		said(room, `FACT the UK supplier is paid monthly: IBAN ${SECRETS[2]} Barrowell. My account number is ${SECRETS[3]}.`);
		said(room, `FACT the router sits in the hall. My password is "${SECRETS[4]}".`);
		said(room, `FACT the fuel card stays in the van. Card ${SECRETS[7]} 123 for fuel.`);
		said(room, `FACT the hire car card is valid to 12/2027 ${SECRETS[8]}, and ref 9${SECRETS[9]}123 is its booking.`);
		said(room, `FACT the old supplier was paid to iban ${SECRETS[10]} until May.`);
		// Digits before a card that pass the check digit by chance, an IBAN behind a word shaped like one, and a card the cut of a long read runs through.
		said(room, "FACT you can reach me on 01711234563 4111 1111 1111 1111 for the hotel.");
		said(room, "FACT the rent goes to ref KD42 DE89 3704 0044 0532 0130 00 monthly.");
		const lead = "FACT the hire desk card is ";
		readTool(room, `${lead}${"x".repeat(4_000 - 15 - lead.length)} 4000 0566 5566 5556 and more.`, { name: "outlook_read_message", arguments: {} });
		// Three pasted keys, then a card the transcript's 12,000-character bound runs through: masked, the keys shrink, so
		// the card's first digits would sit inside the learn's own 4,000-character cut.
		// The header is built, so the secret scan never reads the source as a key.
		const keyKind = ["PRIVATE", "KEY"].join(" ");
		const pastedKey = `-----BEGIN ${keyKind}-----\n${`${FAKE.repeat(16)}\n`.repeat(45)}-----END ${keyKind}-----`;
		const keysThenCard = `FACT the deploy keys follow.\n${[pastedKey, pastedKey, pastedKey].join("\n")}\n`;
		readTool(room, `${keysThenCard}${"y".repeat(12_000 - 15 - keysThenCard.length)} 5100 0000 0000 0008 ends it.`, { name: "read", arguments: { path: "keys.txt" } });
		answered(room, "All noted.");
		model.replyFor = (call) => factsReply(call.prompt, [
			// Her note as the learn saw it, masked, rewritten without the key: taken as it is, her key would be gone.
			{ op: "change", id: hers.id, text: "The depot wifi now sits in the hall, by the router.", sources: ["M1"] },
			{ op: "add", topic: "Payments", text: `Pay into ${SECRET_MASK} each month.`, sources: ["M2"] },
		]);
		const calls = await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const bodies = bodiesOf(calls);
		const leaked = SECRETS.filter((secret) => bodies.includes(secret));
		assert(!bodies.includes("gb82 west"), "an IBAN in lower case is masked whole, its country and check digits included");
		assert(calls.length === 1 && leaked.length === 0, `an IBAN before more words, an account number after "is", a quoted password, a card number before or after more digits (some passing the check by chance), an IBAN in lower case or behind a word like one, a card a long read's cut or the transcript's bound runs through, and a key in her note or its topic never reach the request, got ${JSON.stringify(leaked)}`);
		assert(bodies.includes("the depot wifi moved to the hall") && bodies.includes(`[${hers.id}]`), "the words around them do, and so does her note, masked");
		const after = notesOf(room.agentId);
		assert(after.find((entry) => entry.id === hers.id)?.text === hers.text, `her note keeps its key: a learn never writes over a note with a secret, got ${JSON.stringify(after.find((entry) => entry.id === hers.id))}`);
		assert(!after.some((entry) => entry.text.includes(SECRET_MASK)), `no note holds the mask, got ${after.map((entry) => entry.text).join(" | ")}`);
		const held = path.join(root, room.agentId, "runtime", "memory-held.json");
		assert(!fs.existsSync(held) || !/by the router|\[secret removed\]/.test(fs.readFileSync(held, "utf-8")), "and no version of her note without its key waits for her pick");
		assert(noteTexts(room.agentId).includes("the router sits in the hall"), `the notes without one land, got ${noteTexts(room.agentId)}`);
		pass("an IBAN before BIC or EUR, an account number after \"is\", a quoted password, and a key in her note or its topic stay out of the request; a learn never writes the mask or over a note with a secret");
	}

	{
		const room = makeRoom("left out");
		said(room, "FACT the budget holder is Clara.");
		const marked = said(room, "CODE-MARKED-4417 this one was sent with learning off.");
		answered(room, "CODE-FAILED-8812 a half answer that failed", "error");
		answered(room, "The budget holder is Clara.");
		room.session.appendCustomEntry(APP_PROMPT_MARK, {});
		said(room, "CODE-INNER-PROMPT-3391 run the weekly check.");
		readTool(room, "CODE-INNER-TOOL-7720 the calendar has three meetings.");
		answered(room, "FACT the weekly check found three meetings.");
		said(room, "FACT the review is on Friday.");
		fs.writeFileSync(`${room.sessionFile}.marks.json`, `${JSON.stringify({ schemaVersion: 1, learningOff: [marked], forgotten: [] })}\n`);
		const learnedBefore = said(room, "CODE-LEARNED-5530 already learned.");
		addLearnedEntries(room.sessionFile, [learnedBefore]);
		const calls = await learnNow(room);
		const bodies = bodiesOf(calls);
		const leaked = ["CODE-MARKED-4417", "CODE-FAILED-8812", "CODE-INNER-PROMPT-3391", "CODE-INNER-TOOL-7720", "CODE-LEARNED-5530"].filter((code) => bodies.includes(code));
		assert(calls.length === 1 && leaked.length === 0, `a marked entry, a failed attempt, a scheduled run's prompt and steps and a learned entry never reach the request, got ${JSON.stringify(leaked)}`);
		assert(bodies.includes("the weekly check found three meetings") && bodies.includes("the review is on Friday"), "the scheduled run's answer and her later message do");
		pass("a marked entry, a failed attempt and a scheduled run's inner steps never reach the request; the run's answer does");
	}

	{
		const room = makeRoom("model");
		said(room, "FACT the auditor is Petra.");
		const calls = await learnNow(room);
		assert(calls.length === 1 && calls.every((call) => call.model === CHAT.model) && model.otherCalls.every((call) => call.model !== MEMORY.model), `the request goes to the conversation's own model, not the Memory model, got ${JSON.stringify(calls.map((call) => call.model))}`);
		offerModels([MEMORY.model]);
		said(room, "FACT the audit is in March.");
		const sinceOther = model.otherCalls.length;
		const none = await learnNow(room);
		assert(none.length === 0 && model.otherCalls.length === sinceOther, `a learn whose model can't run calls nothing, and no other model, got ${none.length} learn calls and ${model.otherCalls.length - sinceOther} others`);
		offerModels();
		const next = await learnNow(room);
		assert(next.length === 1 && next[0].model === CHAT.model && noteTexts(room.agentId).includes("the audit is in March"), "at its next trigger, on its own model again, it learns");
		pass("the request goes to the conversation's model, never the Memory model; a model that can't run calls nothing until the next trigger");
	}

	// --- After an edit -----------------------------------------------------------------------
	{
		const room = makeRoom("edit");
		const kept = said(room, "FACT the venue is Hall 4.");
		answered(room, "Hall 4 noted.");
		const edited = said(room, "FACT the speaker is Jonas.");
		const first = await learnNow(room);
		assert(first.length === 1 && noteTexts(room.agentId).includes("the speaker is Jonas"), "the first learn reads both messages");
		assert(readLearnedEntries(room.sessionFile).has(edited) && readLearnedEntries(room.sessionFile).has(kept), "and marks them learned");
		// She edits her last message: the conversation goes on from before it.
		const parent = room.session.getEntry(edited)!.parentId!;
		room.session.branch(parent);
		said(room, "FACT the speaker is Mira.");
		const since = model.learnCalls.length;
		await learn.learnAgainAfterEdit(room.agentId, room.threadId, edited);
		await learn.learnsSettledForTests();
		const again = model.learnCalls.slice(since);
		const notes = noteTexts(room.agentId);
		assert(!notes.includes("Jonas"), `the edited message's note is undone, got ${notes}`);
		assert(again.length === 1 && again[0].prompt.includes("the venue is Hall 4") && !again[0].prompt.includes("Jonas"), `the part is learned again once, without the edited words, got ${again.length} calls`);
		assert(!readLearnedEntries(room.sessionFile).has(edited) && notes.includes("the venue is Hall 4"), "the edited entry is no longer marked learned, and the rest of the part is learned again");
		const before = model.learnCalls.length;
		const unread = said(room, "FACT nobody has read this yet.");
		await learn.learnAgainAfterEdit(room.agentId, room.threadId, unread);
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === before, "an edit of a message no learn read starts nothing");

		// A learn took a note out on her word, and she edits that word away: the note comes back.
		const removedRoom = makeRoom("edit brings back");
		said(removedRoom, "FACT the shuttle leaves at nine.");
		await learnNow(removedRoom);
		const shuttle = notesOf(removedRoom.agentId).find((entry) => entry.text.includes("shuttle leaves at nine"))!;
		said(removedRoom, "Thanks.");
		const cancelled = said(removedRoom, "The shuttle is cancelled.");
		model.replyFor = (call) => (call.prompt.includes("shuttle is cancelled") ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "remove", id: shuttle.id }] })}\n\`\`\`` : factsReply(call.prompt));
		await learnNow(removedRoom);
		model.replyFor = (call) => factsReply(call.prompt);
		assert(!noteTexts(removedRoom.agentId).includes("shuttle leaves at nine"), "the learn takes the note out");
		removedRoom.session.branch(removedRoom.session.getEntry(cancelled)!.parentId!);
		said(removedRoom, "The shuttle is full.");
		await learn.learnAgainAfterEdit(removedRoom.agentId, removedRoom.threadId, cancelled);
		await learn.learnsSettledForTests();
		assert(noteTexts(removedRoom.agentId).includes("shuttle leaves at nine"), `the edit undoes the part's removal too, got ${noteTexts(removedRoom.agentId)}`);

		// A learn's change that met her pinned note stands beside it: an edit of the message it rested on takes it back. A
		// change an earlier learn left waiting for her pick on the same message is withdrawn; another run's still waits.
		const suggests = makeRoom("edit takes back a note beside hers");
		const herAdd = await send("POST", `/api/persistent-agents/${suggests.agentId}/memory/entries`, { kind: "fact", topic: "Venues", newTopic: true, text: "The summit venue is the town hall." });
		assert(herAdd.status === 200, `her note saves, got ${herAdd.status}`);
		const herVenue = notesOf(suggests.agentId).find((entry) => entry.text.includes("town hall"))!;
		assert((await send("PUT", `/api/persistent-agents/${suggests.agentId}/memory/entries/${herVenue.id}`, { pinned: true })).status === 200, "her pin saves");
		said(suggests, "We are planning the summit.");
		const moved = said(suggests, "CODE-BESIDE-7710 the summit moved to the harbour hall.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "change", id: herVenue.id, text: "The summit venue is the harbour hall (CODE-BESIDE-7710).", sources: ["M2"] }]);
		await learnNow(suggests);
		model.replyFor = (call) => factsReply(call.prompt);
		const besideVenue = () => notesOf(suggests.agentId).find((entry) => entry.text.includes("CODE-BESIDE-7710"));
		assert(besideVenue() && besideVenue()!.id !== herVenue.id && readHeldChanges(suggests.agentId).length === 0 && readLearnedEntries(suggests.sessionFile).has(moved), `the learn's change to her pinned note stands as its own note beside it, nothing waits for her pick, and her message is marked learned, got ${JSON.stringify([notesOf(suggests.agentId), readHeldChanges(suggests.agentId)])}`);
		plantHeld(suggests, { runKind: "chat-learn", runId: "chat-learn_20261202_125000Z_earlier", noteId: herVenue.id, text: "The summit venue is the harbour hall (CODE-HELD-7710).", entryIds: [moved] });
		plantHeld(suggests, { runKind: "review", runId: "review_20261202_130000Z_other", noteId: herVenue.id, text: "The summit venue is the town hall (CODE-REVIEW-2291)." });
		const heldFile = path.join(root, suggests.agentId, "runtime", "memory-held.json");
		suggests.session.branch(suggests.session.getEntry(moved)!.parentId!);
		said(suggests, "The summit stays at the town hall.");
		await learn.learnAgainAfterEdit(suggests.agentId, suggests.threadId, moved);
		await learn.learnsSettledForTests();
		const heldNow = fs.existsSync(heldFile) ? fs.readFileSync(heldFile, "utf-8") : "";
		assert(!besideVenue(), `her edit takes back the note learned beside hers from her old words, got ${JSON.stringify(notesOf(suggests.agentId))}`);
		assert(!heldNow.includes("CODE-HELD-7710"), "her edit withdraws the earlier learn's suggestion that rested on her old words");
		assert(heldNow.includes("CODE-REVIEW-2291"), "a Review's suggestion for the same note still waits for her pick");
		assert(!readLearnedEntries(suggests.sessionFile).has(moved) && notesOf(suggests.agentId).find((entry) => entry.id === herVenue.id)?.text === herVenue.text, "her edited message is no longer marked learned, and her pinned note stays as she wrote it");

		// A learn of the conversation works when she edits: the part is learned again once that learn ends.
		const busyLearn = makeRoom("edit while a learn works");
		said(busyLearn, "FACT the ferry leaves at noon.");
		const ferry = said(busyLearn, "FACT the ferry docks at pier 3.");
		await learnNow(busyLearn);
		answered(busyLearn, "Noted, the crossing takes an hour.");
		model.holdIf = () => true;
		learn.requestLearn(busyLearn.agentId, busyLearn.threadId, "now");
		await waitUntil(() => model.held.length === 1, "a learn of the conversation works");
		busyLearn.session.branch(busyLearn.session.getEntry(ferry)!.parentId!);
		said(busyLearn, "FACT the ferry docks at pier 5.");
		await learn.learnAgainAfterEdit(busyLearn.agentId, busyLearn.threadId, ferry);
		const sinceBusy = model.learnCalls.length;
		await letHeldGo();
		await learn.learnsSettledForTests();
		const relearned = model.learnCalls.slice(sinceBusy);
		assert(relearned.length === 1 && chatOf(relearned[0]).includes("leaves at noon") && !chatOf(relearned[0]).includes("pier 3"), `once the working learn ends, the edited part is learned again once, got ${relearned.length} calls`);
		assert(noteTexts(busyLearn.agentId).includes("the ferry leaves at noon") && !noteTexts(busyLearn.agentId).includes("pier 3"), "its note is back, and the edited words are gone");

		// Her Undo took the learn back: an edit of a message it read learns nothing again, even in a part that wrote no
		// note of its own.
		const undoneRoom = makeRoom("edit after undo");
		said(undoneRoom, "FACT the room is Blue.", 450);
		answered(undoneRoom, "Blue noted.");
		const taken = said(undoneRoom, "Thanks, that is all for today.", 450);
		assert((await learnNow(undoneRoom)).length === 2 && noteTexts(undoneRoom.agentId).includes("the room is Blue"), "a learn reads the stretch in two parts");
		const learnSave = readChangeSaves(createPersistentAgentInstance(undoneRoom.agentId)).find((save) => save.kind === "chat-learn")!;
		undoMemorySave(undoneRoom.agentId, learnSave.saveId, new Date());
		assert(!noteTexts(undoneRoom.agentId).includes("Blue"), "her Undo takes the learn back");
		undoneRoom.session.branch(undoneRoom.session.getEntry(taken)!.parentId!);
		said(undoneRoom, "FACT the host is Ola.", 450);
		const afterUndo = model.learnCalls.length;
		await learn.learnAgainAfterEdit(undoneRoom.agentId, undoneRoom.threadId, taken);
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === afterUndo && !noteTexts(undoneRoom.agentId).includes("Blue"), `after her Undo, an edit learns that stretch again never, got ${model.learnCalls.length - afterUndo} calls`);
		assert(readLearnedEntries(undoneRoom.sessionFile).has(taken), "and its messages stay marked learned");

		// A Memorize of the room works when she edits: the learn's notes can't be undone then, so nothing is learned twice.
		const busyRoom = makeRoom("edit while memorize works");
		said(busyRoom, "FACT the desk is on floor 2.");
		const busyTaken = said(busyRoom, "FACT the badge colour is green.");
		assert((await learnNow(busyRoom)).length === 1, "a learn reads it");
		const l1bPath = path.join(busyRoom.dir, "L1b", "current.md");
		const page = ["### RC-0001 | OPEN | 2026-11-30 | A page", "", "**Session arc:** A page waits.", "", "**Body:**", "- A durable point.", "", "**Parked:**", "Nothing parked.", ""].join("\n");
		fs.writeFileSync(l1bPath, fs.readFileSync(l1bPath, "utf-8").replace(/## Recent Context\s*$/m, `## Recent Context\n\n${page}`));
		const { runId } = absorb.startAbsorbRun({ agentId: busyRoom.agentId, assessmentMarkdown: "## What these sessions leave behind\n\n- A point.", model: CHAT, generate: (() => new Promise<never>(() => {})) as any, now: () => new Date() });
		busyRoom.session.branch(busyRoom.session.getEntry(busyTaken)!.parentId!);
		said(busyRoom, "FACT the badge colour is red.");
		await learn.learnAgainAfterEdit(busyRoom.agentId, busyRoom.threadId, busyTaken);
		absorb.cancelAbsorbRun(busyRoom.agentId, runId);
		const next = await learnNow(busyRoom);
		assert(next.length === 1 && next[0].prompt.includes("badge colour is red") && !chatOf(next[0]).includes("floor 2"), `an edit while a Memorize works leaves the part learned: the next learn reads only the new message, got ${next.length} calls`);
		assert(notesOf(busyRoom.agentId).filter((entry) => entry.text.includes("floor 2")).length === 1, "and nothing of the part is learned twice");
		pass("an edit of a message a learn read undoes that part's notes, a note it took out and one it set beside hers included, withdraws a change an earlier learn left waiting for her pick on it, and learns it again once, after a learn at work ends too; an edit of one no learn read, or after her Undo, starts nothing, and one while a Memorize works learns nothing twice");
	}

	// --- Forward only ---------------------------------------------------------------------------
	{
		const room = makeRoom("forward");
		said(room, "CODE-BEFORE-1111 the old pricing was 40 euros.");
		answered(room, "CODE-BEFORE-2222 noted the old pricing.");
		const start = said(room, "CODE-BEFORE-3333 the last message before the update.");
		plantStart(room.agentId, { conversationId: room.threadId, entryId: start });
		const beforeIds = room.session.getBranch().map((entry) => entry.id);
		assert(learn.unlearnedTokens(room.agentId, room.threadId) === 0, "nothing at or before the start point counts as unlearned");
		const none = await learnNow(room);
		assert(none.length === 0, "learn now with nothing after the start point calls nothing");

		const checked: Array<[string, LearnCall[]]> = [];
		said(room, "FACT after the update the price is 45 euros.");
		// What the socket writes as her message is answered: from then on the learns nobody asks for come as well.
		(await import("../src/memory-pause.js")).recordChatCall(room.agentId, room.threadId, { provider: "openai-compatible", cost: { cacheWrite: 0 } } as never);
		checked.push(["learn now", await learnNow(room)]);
		said(room, "FACT the quiet spell names Riga.", 150);
		const quietSince = model.learnCalls.length;
		learn.learnIfQuiet(room.agentId, room.threadId, Date.now() + 4 * 60 * 60 * 1000);
		await learn.learnsSettledForTests();
		checked.push(["the quiet spell", model.learnCalls.slice(quietSince)]);
		for (let n = 0; n < 6; n++) {
			said(room, `FACT stretch ${n} names Tallinn.`, 100);
			answered(room, `Stretch ${n} noted.`);
		}
		said(room, "The newest message.");
		checked.push(["the mark", await learnNow(room, "mark")]);
		// A cut learn, continued at a start.
		said(room, "FACT the cut learn names Vilnius.", 450);
		answered(room, "Vilnius noted.");
		said(room, "FACT its second part names Kaunas.", 450);
		await cutInFlight(room, "Kaunas");
		const resumeSince = model.learnCalls.length;
		await runStartupResumes();
		await learn.learnsSettledForTests();
		checked.push(["a continued learn", model.learnCalls.slice(resumeSince)]);
		// An edit of a message a learn read after the start point.
		said(room, "FACT the edit's neighbour names Parnu.");
		const last = said(room, "FACT the edit names Tartu.");
		checked.push(["learn now again", await learnNow(room)]);
		room.session.branch(room.session.getEntry(last)!.parentId!);
		said(room, "FACT the edit now names Narva.");
		const editSince = model.learnCalls.length;
		await learn.learnAgainAfterEdit(room.agentId, room.threadId, last);
		await learn.learnsSettledForTests();
		checked.push(["the learn after an edit", model.learnCalls.slice(editSince)]);

		for (const [trigger, calls] of checked) {
			assert(calls.length > 0, `${trigger} calls the model`);
			assert(!bodiesOf(calls).includes("CODE-BEFORE-"), `${trigger}: no request holds what was said at or before the start point`);
		}
		const learned = readLearnedEntries(room.sessionFile);
		assert(beforeIds.every((id) => !learned.has(id)), "none of the chat before the start point is marked learned");
		assert(!noteTexts(room.agentId).includes("CODE-BEFORE-") && noteTexts(room.agentId).includes("the price is 45 euros"), "no note holds it, and what came after is learned");

		// She edits a message from before the start point: only what she then sends is read.
		room.session.branch(beforeIds[0]);
		said(room, "FACT the rewrite says Minsk.");
		const rewrite = await learnNow(room);
		assert(rewrite.length === 1 && !bodiesOf(rewrite).includes("CODE-BEFORE-") && bodiesOf(rewrite).includes("the rewrite says Minsk"), "after her edit of a message from before the start point, only what she then sends is read");
		pass("with the start point in the open conversation, no learn now, quiet spell, mark, continued learn or learn after an edit reads, counts or marks what came at or before it");
	}

	{
		const room = makeRoom("closed part");
		const roomDir = room.dir;
		fs.rmSync(path.join(roomDir, "runtime", "threads", `${room.threadId}.json`), { force: true });
		const threadId = "pi_segmented_learn";
		const written = await writeSegmentedConversation({
			agentId: room.agentId,
			threadId,
			cwd: threadCwd,
			// The close carries the closed part's last turn into the live part with its ids; the start point is the answer before it.
			segments: [[{ user: "CODE-CLOSED-6060 the closed part's first message.", answer: "CODE-CLOSED-6161 the start point." }, { user: "FACT the kept tail names Tromso.", answer: "Tromso noted." }]],
			live: [{ user: "FACT the live part names Bergen.", answer: "Bergen noted." }],
		});
		const closedFile = fs.readFileSync(written.sessionFiles[0], "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
		const startEntry = closedFile.find((entry) => entry.type === "message" && JSON.stringify(entry.message?.content ?? "").includes("CODE-CLOSED-6161"))!.id;
		plantStart(room.agentId, { conversationId: threadId, entryId: startEntry });
		const segmented: Room = { ...room, threadId };
		const calls = await learnNow(segmented);
		assert(calls.length === 1 && !bodiesOf(calls).includes("CODE-CLOSED-") && noteTexts(room.agentId).includes("the live part names Bergen") && noteTexts(room.agentId).includes("the kept tail names Tromso"), `with the start point in a closed part, the live part is read and the closed one isn't, got ${calls.length} calls`);
		pass("with the start point in a closed part, the live part is learned and the closed part is not");
	}

	{
		const room = makeRoom("older");
		said(room, "CODE-OLDER-9090 an older conversation's words.");
		const older = room.threadId;
		const newer = { threadId: `${older}_newer` };
		await new Promise((resolve) => setTimeout(resolve, 5));
		const next = openThread(room.agentId, newer.threadId);
		const start = next.session.appendMessage({ role: "user", content: "CODE-NEWER-BEFORE-4040 before the update.", timestamp: Date.now() } as any);
		plantStart(room.agentId, { conversationId: newer.threadId, entryId: start });
		const olderCalls = await learnNow({ ...room, threadId: older });
		assert(olderCalls.length === 0 && learn.unlearnedTokens(room.agentId, older) === 0, "a conversation older than the one the start point names is never learned");
		next.session.appendMessage({ role: "user", content: "FACT after the update Oslo.", timestamp: Date.now() } as any);
		const forgotten = pa.writePersistentAgentMementoBoundary(room.agentId, newer.threadId, new Date(), { runtimeCwd: threadCwd });
		const fresh = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		assert(fresh && fresh !== newer.threadId && forgotten.conversationId === newer.threadId, "Forget opens a fresh conversation");
		const freshRoom: Room = { ...room, threadId: fresh, ...(() => {
			const thread = pa.getPersistentAgentThread(room.agentId, fresh)!;
			return { session: pa.openPersistentAgentPiSessionManager(room.agentId, thread.runtime as any, threadCwd), sessionFile: path.join(root, room.agentId, (thread.runtime as any).sessionFileRelPath) };
		})() };
		said(freshRoom, "FACT the fresh conversation names Bergen harbour.");
		const freshCalls = await learnNow(freshRoom);
		assert(freshCalls.length === 1 && noteTexts(room.agentId).includes("Bergen harbour"), "a fresh conversation after Forget is learned from its start");
		pass("a conversation older than the named one is never learned; a fresh one after Forget is learned from its start");
	}

	{
		const room = makeRoom("waiting page");
		const l1bPath = path.join(room.dir, "L1b", "current.md");
		const PAGE = ["### RC-0001 | OPEN | 2026-11-30 | The launch plan", "", "**Session arc:** WAITING-PAGE-7171 the launch was talked through.", "", "**Body:**", "- The launch moves to May.", "", "**Parked:**", "Nothing parked.", ""].join("\n");
		fs.writeFileSync(l1bPath, fs.readFileSync(l1bPath, "utf-8").replace(/## Recent Context\s*$/m, `## Recent Context\n\n${PAGE}`));
		assert(fs.readFileSync(l1bPath, "utf-8").includes("WAITING-PAGE-7171"), "the page waits in memory");
		said(room, "FACT the launch venue is Hall 2.");
		const calls = await learnNow(room);
		const l1b = fs.readFileSync(l1bPath, "utf-8");
		assert(calls.length === 1 && l1b.includes(PAGE.trim()) && noteTexts(room.agentId).includes("Hall 2"), "after a learn's save the waiting page is still in memory, its words unchanged");
		const start = buildPersistentAgentBootContext({ agentId: room.agentId, conversationId: room.threadId, sessionId: null, model: { ...CHAT, label: CHAT.model } } as any).systemPrompt;
		assert(start.includes("WAITING-PAGE-7171 the launch was talked through."), "and in the next start text");
		pass("a waiting page is still in memory and in the next start text after a learn's save");
	}

	{
		const room = makeRoom("unknown start");
		said(room, "FACT the unknown start names Turku.");
		const record = path.join(room.dir, "runtime", "memory-update.json");
		const cases: Array<[string, () => void]> = [
			["deleted", () => fs.rmSync(record, { force: true })],
			["unreadable", () => fs.writeFileSync(record, "{ not json")],
			["naming an entry in no file", () => plantStart(room.agentId, { conversationId: room.threadId, entryId: "nowhere1" })],
		];
		for (const [label, plant] of cases) {
			plant();
			const calls = await learnNow(room);
			assert(calls.length === 0 && learn.unlearnedTokens(room.agentId, room.threadId) === 0, `with the record ${label}: no learn request and nothing counted, got ${calls.length} calls`);
		}
		plantStart(room.agentId, null);
		assert(learn.unlearnedTokens(room.agentId, room.threadId) > 0, "planted again, the chat counts");
		const calls = await learnNow(room);
		assert(calls.length === 1 && noteTexts(room.agentId).includes("Turku"), "and is learned");
		pass("with the start record deleted, unreadable or naming an entry in no file, nothing is learned or counted until it is planted again");
	}

	// --- Forget -----------------------------------------------------------------------------------
	{
		const room = makeRoom("forget midway");
		said(room, "FACT the code word is CODE-FORGET-5151 for part one.", 450);
		answered(room, "Part one noted.");
		said(room, "FACT part two repeats CODE-FORGET-5151.", 450);
		model.holdIf = (call) => call.prompt.includes("part two repeats");
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "part two is in flight");
		assert(filesHolding("CODE-FORGET-5151").some((file) => file.includes("/runtime/learn/")), "the learn's journal holds what part one learned");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		await letHeldGo();
		assert(learnSaves(room) === 0 && !noteTexts(room.agentId).includes("CODE-FORGET-5151"), "Delete conversation during a learn: the learn saves nothing");
		const left = filesHolding("CODE-FORGET-5151");
		assert(left.length === 0, `and the conversation's words are in no file, the learn's journal included, got ${JSON.stringify(left)}`);
		pass("Delete conversation during a learn stops it: it saves nothing from it and leaves the words in no file, the journal included");
	}

	{
		const room = makeRoom("forget after");
		said(room, "FACT the first learn names Aarhus.");
		said(room, "FACT the first learn also names Esbjerg.");
		await learnNow(room);
		// The Aarhus note came from another conversation: the next learn adds this one's words to it, and it stays.
		const l1bPath = path.join(room.dir, "L1b", "current.md");
		const first = notesOf(room.agentId).find((entry) => entry.text.includes("Aarhus"))!;
		const here = first.parts!.split(":")[0];
		const other = `${here}_other`;
		fs.writeFileSync(l1bPath, fs.readFileSync(l1bPath, "utf-8").split("\n").map((line) => (line.startsWith(`<!-- e: id=${first.id} `) ? line.replaceAll(`parts=${here}:`, `parts=${other}:`) : line)).join("\n"));
		const aarhus = notesOf(room.agentId).find((entry) => entry.text.includes("Aarhus"))!;
		assert(aarhus.parts?.startsWith(`${other}:`), `the Aarhus note rests on another conversation, got ${aarhus.parts}`);
		said(room, "FACT the second learn names Odense.");
		said(room, "FACT the second learn also names Aalborg, beside Aarhus.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "change", id: aarhus.id, text: "The first learn names Aarhus, near Aalborg.", sources: ["M2"] }]);
		await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const learned = notesOf(room.agentId).filter((entry) => entry.from?.startsWith("chat-learn_"));
		assert(learned.length === 4 && learned.some((entry) => entry.text.includes("near Aalborg")), `two learns wrote four notes and changed the Aarhus one, got ${learned.map((entry) => entry.text)}`);
		const hers = learned.find((entry) => entry.text.includes("Odense"))!;
		const edit = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hers.id}`, { text: "- Odense, as she put it." });
		assert(edit.status === 200, `her edit saves, got ${edit.status} ${JSON.stringify(edit.body)}`);
		const pinnedNote = learned.find((entry) => entry.text.includes("Esbjerg"))!;
		const pin = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${pinnedNote.id}`, { pinned: true });
		assert(pin.status === 200, `her pin saves, got ${pin.status}`);
		const editsDir = createPersistentAgentInstance(room.agentId).memoryEditEventDir();
		const editsBefore = fs.existsSync(editsDir) ? fs.readdirSync(editsDir).length : 0;
		const notesBefore = JSON.stringify(notesOf(room.agentId));
		const historyBefore = await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`);
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const editsAfter = fs.existsSync(editsDir) ? fs.readdirSync(editsDir).length : 0;
		assert(editsAfter === editsBefore, `Delete conversation writes no memory save, got ${editsAfter - editsBefore}`);
		assert(JSON.stringify(notesOf(room.agentId)) === notesBefore, `every note stays as it was, learned, hers, pinned or resting on other chat, got ${noteTexts(room.agentId)}`);
		const historyAfter = await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`);
		assert(historyAfter.status === 200 && JSON.stringify(historyAfter.body) === JSON.stringify(historyBefore.body), `History lists the same rows, got ${JSON.stringify(historyAfter.body).slice(0, 300)}`);
		assert(filesHolding("FACT the second learn").length === 0, `the conversation's own words are in no file, got ${JSON.stringify(filesHolding("FACT the second learn"))}`);
		pass("Delete conversation after two learns leaves every note and History row as it was, those learned from it alone included, and the conversation's words in no file");
	}

	{
		// Notes learned from the conversation that have left memory for its archive go with Forget too; one she made hers stays.
		const room = makeRoom("forget archived");
		said(room, "FACT CODE-ARCH-DEL-7101 the van is parked in bay two.");
		said(room, "FACT CODE-ARCH-OLD-7102 the canteen opens at noon.");
		said(room, "FACT CODE-ARCH-HERS-7103 the post comes at ten.");
		await learnNow(room);
		const learned = notesOf(room.agentId);
		const idOf = (code: string) => learned.find((entry) => entry.text.includes(code))!.id;
		const deleted = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${idOf("CODE-ARCH-DEL-7101")}`);
		assert(deleted.status === 200, `her delete moves the learned note to the archive, got ${deleted.status}`);
		const hersId = idOf("CODE-ARCH-HERS-7103");
		const edited = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hersId}`, { text: "- CODE-ARCH-HERS-7103 the post comes at ten, as she put it." });
		const hersGone = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${hersId}`);
		assert(edited.status === 200 && hersGone.status === 200, `her edit and her delete save, got ${edited.status} ${hersGone.status}`);
		said(room, "FACT the canteen moved.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "remove", id: idOf("CODE-ARCH-OLD-7102") }]);
		await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const archiveText = async () => JSON.stringify((await send("GET", `/api/persistent-agents/${room.agentId}/memory/archive?limit=200`)).body);
		const before = await archiveText();
		assert(["CODE-ARCH-DEL-7101", "CODE-ARCH-OLD-7102", "CODE-ARCH-HERS-7103"].every((code) => before.includes(code)) && !noteTexts(room.agentId).includes("CODE-ARCH-"), `the three notes are in the archive, out of memory, got ${before.slice(0, 300)}`);
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const after = await archiveText();
		assert(after === before, `Delete conversation leaves the archive as it was, got ${after.slice(0, 300)}`);
		const archiveFile = path.join(room.dir, "L1b", "archive", "entries.md");
		const kept = fs.existsSync(archiveFile) ? fs.readFileSync(archiveFile, "utf-8") : "";
		assert(["CODE-ARCH-DEL-7101", "CODE-ARCH-OLD-7102", "CODE-ARCH-HERS-7103"].every((code) => kept.includes(code)), "and the archive's file holds all three");
		assert(filesHolding("FACT the canteen moved").length === 0, "the conversation's own words are in no file");
		pass("Delete conversation leaves the notes learned from it that moved to the archive, by her delete or a later learn, and the one she made hers, as they were");
	}

	{
		const room = makeRoom("forget what waits");
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Depots", newTopic: true, text: "The north depot is in Kiel." });
		assert(added.status === 200, `her note saves, got ${added.status}`);
		const hers = notesOf(room.agentId).find((entry) => entry.text.includes("Kiel"))!;
		assert((await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hers.id}`, { pinned: true })).status === 200, "her pin saves");
		const movedOn = said(room, "CODE-BESIDE-6604 the north depot moved to Flensburg.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "change", id: hers.id, text: "The north depot is in Flensburg (CODE-BESIDE-6604).", sources: ["M1"] }]);
		await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		assert(noteTexts(room.agentId).includes("CODE-BESIDE-6604") && readHeldChanges(room.agentId).length === 0, "the learn's change to her pinned note stands as its own note beside it, and nothing waits for her pick");
		// What an earlier learn of this conversation left waiting for her pick, and a Review's suggestion for the same note.
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
		plantHeld(room, { runKind: "chat-learn", runId: String(save.record.runId), noteId: hers.id, text: "The north depot is in Flensburg (CODE-HELD-6604).", entryIds: [movedOn] });
		plantHeld(room, { runKind: "chat-learn", runId: "chat-learn_20261202_115000Z_held_all", noteId: hers.id, text: "The north depot is in Flensburg (CODE-HELD-6605)." });
		plantHeld(room, { runKind: "review", runId: "review_20261202_120000Z_other", noteId: hers.id, text: "The north depot is in Kiel (CODE-REVIEW-1188)." });
		const held = path.join(root, room.agentId, "runtime", "memory-held.json");
		assert(fs.existsSync(held) && fs.readFileSync(held, "utf-8").includes("CODE-HELD-6604"), "the learn's change to her note waits for her pick");
		const waitingBefore = fs.readFileSync(held, "utf-8");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		assert(fs.readFileSync(held, "utf-8") === waitingBefore, "what earlier learns left waiting for her pick, one that held everything included, and the Review's suggestion still wait, as they were");
		const left = filesHolding("CODE-BESIDE-6604 the north depot moved");
		assert(left.length === 0, `the conversation's own words are in no file, got ${JSON.stringify(left)}`);
		assert(noteTexts(room.agentId).includes("The north depot is in Flensburg (CODE-BESIDE-6604)."), "the note the learn set beside hers stays");
		assert(notesOf(room.agentId).find((entry) => entry.id === hers.id)?.text === hers.text, "and her pinned note stays as she wrote it");

		// The list of changes waiting for her pick can't be read: Delete conversation still finishes, the conversation's words gone.
		const unreadable = makeRoom("forget unreadable held");
		said(unreadable, "FACT CODE-HELD-BROKEN-3131 the dock moved to the north quay.");
		await learnNow(unreadable);
		assert(noteTexts(unreadable.agentId).includes("CODE-HELD-BROKEN-3131"), "the learn's note lands");
		fs.writeFileSync(path.join(root, unreadable.agentId, "runtime", "memory-held.json"), "{ not json");
		pa.writePersistentAgentMementoBoundary(unreadable.agentId, unreadable.threadId, new Date(), { runtimeCwd: threadCwd });
		assert(pa.getPersistentAgentRuntimeState(unreadable.agentId).activeThreadId !== unreadable.threadId, "with the list unreadable, Delete conversation still finishes");
		assert(noteTexts(unreadable.agentId).includes("CODE-HELD-BROKEN-3131"), "and the note stays in memory");
		const leftBroken = filesHolding("FACT CODE-HELD-BROKEN-3131");
		assert(leftBroken.length === 0, `the conversation's own words are in no file, got ${JSON.stringify(leftBroken)}`);
		pass("Delete conversation leaves what learns left waiting for her pick, the note a learn set beside her pinned note, her note and another run's suggestion as they were; with that list unreadable it still finishes and the note stays");
	}

	// --- Her own notes: a pin is what keeps a note from the learn ---------------------------------
	{
		const room = makeRoom("her notes and her pins");
		const herNote = async (body: object, pinned = false): Promise<string> => {
			const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { newTopic: true, ...body });
			assert(added.status === 200, `her note saves, got ${added.status} ${JSON.stringify(added.body)}`);
			const words = String((body as { text: string }).text);
			const id = notesOf(room.agentId).find((entry) => entry.text.includes(words))!.id;
			if (pinned) assert((await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${id}`, { pinned: true })).status === 200, "her pin saves");
			return id;
		};
		const north = await herNote({ kind: "fact", topic: "Depots", text: "The north depot is in Kiel." });
		const south = await herNote({ kind: "fact", topic: "Depots", text: "The south depot is in Ulm." }, true);
		const east = await herNote({ kind: "fact", topic: "Depots", text: "The east depot is in Jena." });
		const west = await herNote({ kind: "fact", topic: "Depots", text: "The west depot is in Trier." });
		const courier = await herNote({ kind: "fact", topic: "Couriers", text: "The courier is Zelvik." });
		const venue = await herNote({ kind: "item", text: "Book the summit venue" });
		const badge = await herNote({ kind: "item", text: "Print the summit badges" }, true);
		const before = new Map(notesOf(room.agentId).map((entry) => [entry.id, entry.text]));
		said(room, "The north depot moved to Flensburg, the south depot moved to Passau, I booked the summit venue and printed the badges, and we no longer use a courier.");
		answered(room, "Noted. The east depot is in Gera now.");
		readTool(room, "Depot list: the west depot is in Koblenz.");
		model.replyFor = (call) => {
			const refOf = (words: string) => chatLinesOf(call.prompt).find((line) => line.text.includes(words))!.ref;
			const hers = refOf("north depot moved");
			return factsReply(call.prompt, [
				{ op: "change", id: north, text: "The north depot is in Flensburg.", sources: [hers] },
				{ op: "change", id: south, text: "The south depot is in Passau.", sources: [hers] },
				{ op: "change", id: east, text: "The east depot is in Gera.", sources: [refOf("Gera")] },
				{ op: "change", id: west, text: "The west depot is in Koblenz.", sources: [refOf("Koblenz")] },
				{ op: "remove", id: courier, sources: [hers] },
				{ op: "done", id: venue, sources: [hers] },
				{ op: "done", id: badge, sources: [hers] },
			]);
		};
		await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const now = (id: string) => notesOf(room.agentId).find((entry) => entry.id === id);
		const heldOn = (id: string) => readHeldChanges(room.agentId).some((change) => change.noteId === id);
		/** The learned words, saved as a note of their own beside hers: same topic, never hers. */
		const besideHers = (id: string, words: string) => {
			const topic = notesWithTopic(room.agentId).find((note) => note.entry.id === id)?.topic;
			return notesWithTopic(room.agentId).find((note) => note.entry.id !== id && note.entry.text.includes(words) && note.topic === topic && note.entry.origin !== "you" && !note.entry.pinned);
		};
		assert(now(north)?.text.includes("Flensburg") && !heldOn(north), `her own message changes a note she wrote and did not pin at once, got ${JSON.stringify(now(north))}`);
		assert(now(south)?.text === before.get(south) && besideHers(south, "Passau"), `a note she pinned keeps her words, and what was learned stands as its own note beside it, got ${JSON.stringify(notesWithTopic(room.agentId))}`);
		assert(now(east)?.text === before.get(east) && !notesWithTopic(room.agentId).some((note) => note.entry.text.includes("Gera")), `the room's own reply alone never changes her note, and is no note itself, got ${JSON.stringify(notesWithTopic(room.agentId))}`);
		assert(now(west)?.text === before.get(west) && besideHers(west, "Koblenz"), `what the room read never changes her note: what it said stands beside it, got ${JSON.stringify(notesWithTopic(room.agentId))}`);
		assert(readHeldChanges(room.agentId).length === 0 && !fs.existsSync(path.join(root, room.agentId, "runtime", "memory-held.json")), `nothing of the learn waits for her pick, got ${JSON.stringify(readHeldChanges(room.agentId))}`);
		assert(!now(courier) && readArchive(room.agentId).some((row) => row.id === courier), "her message takes out a note of hers she did not pin, to the archive");
		assert(now(venue)?.status === "done" && now(badge)?.status !== "done", `her message ticks her item, never a pinned one, got ${JSON.stringify([now(venue), now(badge)])}`);
		const history = readArchive(room.agentId).filter((row) => row.why === "history" && row.id.startsWith(`${north}`));
		assert(history.length === 1 && history[0].text === before.get(north), `the older words of her note stay in the archive as history, got ${JSON.stringify(history)}`);
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
		const shown = await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`);
		assert(shown.status === 200 && JSON.stringify(shown.body).includes(north) && JSON.stringify(shown.body).includes(save.saveId), `History shows the learn's change to her note, got ${shown.status}`);
		const undo = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		assert(undo.status === 200, `the undo goes through, got ${undo.status} ${JSON.stringify(undo.body)}`);
		assert(now(north)?.text === before.get(north) && now(courier)?.text === before.get(courier) && now(venue)?.status !== "done", `Undo puts her note's words back, her note and her item as they were, got ${JSON.stringify([now(north), now(courier), now(venue)])}`);
		assert(!readArchive(room.agentId).some((row) => row.why === "history" && row.id.startsWith(`${north}`)), "and keeps no history of it");
		assert(!besideHers(south, "Passau") && !besideHers(east, "Gera") && !besideHers(west, "Koblenz") && [south, east, west].every((id) => now(id)?.text === before.get(id)), `Undo takes the notes beside hers back and leaves hers, got ${JSON.stringify(notesWithTopic(room.agentId))}`);
		pass("a learn changes, takes out or ticks a note she wrote and did not pin where her own message says so, with the older words in the archive, a History row and Undo; a pinned note, or one the room's reply or what it read alone would change, keeps her words, with what was learned as its own note beside it, and nothing waits for her pick");
	}

	// --- Her change while a learn works: never written over, never left waiting ----------------------
	{
		const room = makeRoom("her change while a learn works");
		said(room, "FACT the bike shed is by the canteen.");
		said(room, "FACT the side door opens at eight.");
		await learnNow(room);
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Gates", newTopic: true, text: "The west gate opens at six." });
		assert(added.status === 200, `her note saves, got ${added.status}`);
		const idOf = (words: string) => notesOf(room.agentId).find((entry) => entry.text.includes(words))!.id;
		const gate = idOf("west gate");
		const shed = idOf("bike shed");
		const door = idOf("side door");
		said(room, "The west gate opens at seven now, the bike shed moved to the car park, and we no longer use the side door.");
		model.replyFor = (call) => {
			const hers = chatLinesOf(call.prompt).find((line) => line.text.includes("west gate opens at seven"))!.ref;
			return factsReply(call.prompt, [
				{ op: "change", id: gate, text: "The west gate opens at seven.", sources: [hers] },
				{ op: "change", id: shed, text: "The bike shed is in the car park.", sources: [hers] },
				{ op: "remove", id: door, sources: [hers] },
			]);
		};
		model.holdIf = () => true;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the learn's call is out");
		// While it is out she edits all three notes.
		const edits: Array<[string, string]> = [[gate, "The west gate opens at half past six."], [shed, "The bike shed is by the gym."], [door, "The side door is for deliveries only."]];
		for (const [id, text] of edits) {
			const edited = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${id}`, { text });
			assert(edited.status === 200, `her edit saves while the learn works, got ${edited.status}`);
		}
		await letHeldGo();
		model.replyFor = (call) => factsReply(call.prompt);
		const withTopic = () => notesWithTopic(room.agentId);
		const beside = (id: string, words: string) => {
			const topic = withTopic().find((note) => note.entry.id === id)?.topic;
			return withTopic().find((note) => note.entry.id !== id && note.entry.text.includes(words) && note.topic === topic && note.entry.origin !== "you");
		};
		const textOf = (id: string) => notesOf(room.agentId).find((entry) => entry.id === id)?.text;
		assert(edits.every(([id, text]) => textOf(id) === text), `her three edits stand as she typed them, got ${JSON.stringify(notesOf(room.agentId))}`);
		assert(beside(gate, "opens at seven") && beside(shed, "car park"), `what the learn learned stands as its own note beside each, got ${JSON.stringify(withTopic())}`);
		assert(readHeldChanges(room.agentId).length === 0 && !fs.existsSync(path.join(root, room.agentId, "runtime", "memory-held.json")), `nothing of the learn waits for her pick, got ${JSON.stringify(readHeldChanges(room.agentId))}`);
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
		const undo = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		assert(undo.status === 200, `the undo goes through, got ${undo.status} ${JSON.stringify(undo.body)}`);
		assert(!beside(gate, "opens at seven") && !beside(shed, "car park") && edits.every(([id, text]) => textOf(id) === text), `Undo takes the learned notes back and leaves her edits, got ${JSON.stringify(withTopic())}`);
		pass("a note she changes while a learn of it works keeps her change: what was learned stands as its own note beside it, a removal does nothing, nothing waits for her pick, and Undo takes the learned notes back");
	}

	// --- Her note gone while a learn works: what the learn meant for it is dropped, never set down as a new note ----------
	{
		const room = makeRoom("her note gone while a learn works");
		said(room, "FACT CODE-GONE-ARCH-5101 the archive key hangs by the lift.");
		said(room, "FACT CODE-GONE-DEL-5102 the spare chairs are in room four.");
		said(room, "FACT CODE-GONE-KEEP-5103 the plants are watered on Mondays.");
		await learnNow(room);
		const idOf = (code: string) => notesOf(room.agentId).find((entry) => entry.text.includes(code))!.id;
		const [archived, deleted, kept] = [idOf("CODE-GONE-ARCH-5101"), idOf("CODE-GONE-DEL-5102"), idOf("CODE-GONE-KEEP-5103")];
		said(room, "The archive key now hangs in the post room, the spare chairs went to the basement, and the plants are watered on Fridays.");
		const changes = (call: LearnCall) => {
			const hers = chatLinesOf(call.prompt).find((line) => line.text.includes("post room"))!.ref;
			return factsReply(call.prompt, [
				{ op: "change", id: archived, text: "CODE-GONE-ARCH-5101 the archive key hangs in the post room.", sources: [hers] },
				{ op: "change", id: deleted, text: "CODE-GONE-DEL-5102 the spare chairs are in the basement.", sources: [hers] },
				{ op: "change", id: kept, text: "CODE-GONE-KEEP-5103 the plants are watered on Fridays.", sources: [hers] },
			]);
		};
		model.replyFor = changes;
		model.holdIf = () => true;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the learn's call is out");
		const working = cutLearnOf(room)?.learnId as string;
		// While it is out she archives one note, and deletes another for good.
		const toArchive = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${archived}`);
		const toBin = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${deleted}`);
		const lastRemovalSent = Date.now();
		const forGood = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/archive/${deleted}`);
		assert(toArchive.status === 200 && toBin.status === 200 && forGood.status === 200, `her archive and her delete for good save while the learn works, got ${toArchive.status} ${toBin.status} ${forGood.status}`);
		const [savesBefore, callsBefore] = [learnSaves(room), model.learnCalls.length];
		const usageBefore = learnUsageRows(room.agentId);
		await letHeldGo();
		model.replyFor = (call) => factsReply(call.prompt);
		const live = () => notesOf(room.agentId).map((entry) => entry.text).join("\n");
		// The learn that read memory before her removal saves nothing, and a learn of her message runs again at once, under
		// the same reply, with no answer of hers: one call's answer is read, and it alone saves. Each removal stops the learn
		// working then and starts it again; a call one of them had already sent is paid for, and its answer never read: no
		// answer comes before her last removal, and a learn writes its usage row only once it read an answer.
		const again = model.learnCalls.slice(callsBefore);
		const answersRead = learnUsageRows(room.agentId) - usageBefore;
		assert(answersRead === 1 && again.length >= 1 && again.every((call) => chatOf(call).includes("watered on Fridays")) && learnSaves(room) === savesBefore + 1, `a learn of her message runs again at once, one answer is read and only it saves, got ${answersRead} answers read of ${again.length} calls and ${learnSaves(room) - savesBefore} saves`);
		// The one save is a learn's that started once she had removed both notes, never the one working when she began.
		const saver = String(readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)?.record?.runId ?? "");
		const startedAt = parseInt(saver.split("_")[1] ?? "", 36);
		assert(working && saver !== working && startedAt >= lastRemovalSent, `the save is a learn's started after her last removal, got ${saver} (started ${new Date(startedAt).toISOString()}), the stopped one ${working}, the last removal sent ${new Date(lastRemovalSent).toISOString()}`);
		assert(!live().includes("post room") && !live().includes("basement"), `nothing the learn meant for a note she archived or deleted is set down as a new note, got ${live()}`);
		assert(!live().includes("CODE-GONE-ARCH-5101") && !live().includes("CODE-GONE-DEL-5102"), `the notes she took out stay out, got ${live()}`);
		assert(live().includes("watered on Fridays") && !live().includes("watered on Mondays"), `a change to a note still there lands with the learn run again, got ${live()}`);
		assert(readHeldChanges(room.agentId).length === 0, "nothing waits for her pick");
		pass("a note she archives or deletes for good while a learn of it works stays out: that learn saves nothing; a learn of her messages runs again at once, drops what it meant for the notes she took out, never sets it down as a new note, and its change to a note still there lands");
	}
	{
		// Her pin or add while a learn's call is out cuts nothing: that learn's facts land, and no call is made again.
		const room = makeRoom("her pin or add while a learn works");
		said(room, "FACT CODE-PIN-5301 the printer is on floor 2.");
		await learnNow(room);
		const printer = notesOf(room.agentId).find((entry) => entry.text.includes("CODE-PIN-5301"))!;
		said(room, "FACT CODE-LATER-5302 the canteen opens at noon.");
		model.holdIf = () => true;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the learn's call is out");
		const pinned = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${printer.id}`, { pinned: true });
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Office", newTopic: true, text: "CODE-HERS-5303 the keys are at reception." });
		assert(pinned.status === 200 && added.status === 200, `her pin and her add save while the learn works, got ${pinned.status} ${added.status}`);
		const since = model.learnCalls.length;
		await letHeldGo();
		const now = notesOf(room.agentId);
		assert(model.learnCalls.length === since && now.some((entry) => entry.text.includes("CODE-LATER-5302")), `that learn's fact lands, and no call is made again, got ${model.learnCalls.length - since} calls and ${JSON.stringify(now.map((entry) => entry.text))}`);
		assert(now.find((entry) => entry.id === printer.id)?.pinned && now.find((entry) => entry.id === printer.id)?.text === printer.text && now.some((entry) => entry.text.includes("CODE-HERS-5303")), "her pin and her note stay");
		pass("her pin or add while a learn's call is out cuts nothing: that learn's facts land, her pin and her note stay, and no call is made again");
	}
	{
		const room = makeRoom("her note forgotten in chat while a learn works");
		said(room, "FACT CODE-GONE-ASK-5201 the gym card is in the top drawer.");
		await learnNow(room);
		const asked = notesOf(room.agentId).find((entry) => entry.text.includes("CODE-GONE-ASK-5201"))!;
		said(room, "The gym card moved to the reception desk.");
		model.replyFor = (call) => {
			const hers = chatLinesOf(call.prompt).find((line) => line.text.includes("reception desk"))!.ref;
			return factsReply(call.prompt, [{ op: "change", id: asked.id, text: "CODE-GONE-ASK-5201 the gym card is at the reception desk.", sources: [hers] }]);
		};
		model.holdIf = () => true;
		learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length === 1, "the learn's call is out");
		// While it is out she asks the room to forget the note, and says yes to its question.
		const moved = await forgetTool.moveAskedNotes(room.agentId, [{ id: asked.id, text: asked.text }], room.threadId);
		assert(typeof moved === "object" && "saveId" in moved, `her yes moves the note, got ${JSON.stringify(moved)}`);
		await letHeldGo();
		model.replyFor = (call) => factsReply(call.prompt);
		const live = notesOf(room.agentId).map((entry) => entry.text).join("\n");
		assert(!live.includes("CODE-GONE-ASK-5201") && !live.includes("reception desk"), `nothing the learn meant for a note she asked the room to forget is set down, got ${live}`);
		pass("a note she asks the room to forget while a learn of it works stays out, and what the learn meant for it is dropped");
	}

	// --- What leaves without her press: a ticked item, a week after its tick, to the archive, never deleted -------------
	{
		const room = makeRoom("her ticked item a week on");
		const l1b = path.join(room.dir, "L1b", "current.md");
		assert((await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "item", text: "CODE-TICK-6101 Return the badge" })).status === 200, "her item saves");
		const badge = notesOf(room.agentId).find((entry) => entry.text.includes("CODE-TICK-6101"))!;
		assert(badge.origin === "you" && (await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${badge.id}`, { status: "done" })).status === 200, "her tick saves");
		const ticked = () => notesOf(room.agentId).find((entry) => entry.id === badge.id);
		const archived = () => readArchive(room.agentId).filter((row) => row.id === badge.id);
		const tickedDaysAgo = (n: number) => {
			// The room's own day, as the learn counts it, never UTC's.
			const day = localDay(new Date(Date.now() - n * 86_400_000));
			fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").split("\n").map((line) => (line.includes(`id=${badge.id} `) ? line.replace(/updated=\d{4}-\d{2}-\d{2}/, `updated=${day}`) : line)).join("\n"));
		};
		let fact = 6100;
		const learnAgain = async () => {
			fact += 1;
			said(room, `FACT CODE-TICK-${fact} the meeting room is on floor ${fact}.`);
			await learnNow(room);
		};
		tickedDaysAgo(6);
		await learnAgain();
		assert(ticked()?.status === "done" && archived().length === 0, `six days after her tick, her item is still in memory, ticked, got ${JSON.stringify(archived())}`);
		tickedDaysAgo(8);
		await learnAgain();
		const row = archived();
		assert(!ticked() && row.length === 1 && row[0].why === "done" && row[0].text === badge.text && row[0].status === "done", `a week after her tick, her item is in the archive with its words, nothing deleted, got ${JSON.stringify(row)}`);
		const back = await send("POST", `/api/persistent-agents/${room.agentId}/memory/archive/${badge.id}/restore`, {});
		assert(back.status === 200 && ticked()?.text === badge.text && archived().length === 0, `Put back puts it back in memory, got ${back.status}`);
		await learnAgain();
		assert(ticked()?.text === badge.text && archived().length === 0, "brought back, it stays back at the next learn");
		pass("a ticked item of hers stays in memory for a week after her tick, then leaves for the archive with its words, nothing deleted, and Put back returns it for good");
	}
	{
		const room = makeRoom("her ticked item a week on, the learn undone");
		const l1b = path.join(room.dir, "L1b", "current.md");
		assert((await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "item", text: "CODE-TICK-6201 Return the keys" })).status === 200, "her item saves");
		const keys = notesOf(room.agentId).find((entry) => entry.text.includes("CODE-TICK-6201"))!;
		assert((await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${keys.id}`, { status: "done" })).status === 200, "her tick saves");
		const day = localDay(new Date(Date.now() - 8 * 86_400_000));
		fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").split("\n").map((line) => (line.includes(`id=${keys.id} `) ? line.replace(/updated=\d{4}-\d{2}-\d{2}/, `updated=${day}`) : line)).join("\n"));
		said(room, "FACT CODE-TICK-6202 the bike shed is behind the gym.");
		await learnNow(room);
		const back = () => notesOf(room.agentId).find((entry) => entry.id === keys.id);
		assert(!back() && readArchive(room.agentId).some((row) => row.id === keys.id && row.why === "done"), "a week after her tick, her item is in the archive");
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
		assert((await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId })).status === 200, "her Undo of that learn goes through");
		assert(back()?.status === "done", "the Undo puts it back, ticked");
		said(room, "FACT CODE-TICK-6203 the canteen opens at eight.");
		await learnNow(room);
		assert(back()?.text === keys.text && !readArchive(room.agentId).some((row) => row.id === keys.id), "undone, it stays back at the next learn");
		pass("a ticked item an Undo of the learn brought back stays back at the next learn");
	}

	// --- A pinned note and a newer one from the chat that says otherwise: both kept, the newer one names the pinned one ---
	{
		const room = makeRoom("a pinned note and a newer one");
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Summit", newTopic: true, text: "The summit venue is the town hall." });
		assert(added.status === 200, `her note saves, got ${added.status}`);
		const pinned = notesOf(room.agentId).find((entry) => entry.text.includes("town hall"))!;
		assert((await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${pinned.id}`, { pinned: true })).status === 200, "her pin saves");
		said(room, "CODE-PIN-6301 the summit moved to the harbour hall. FACT CODE-PIN-6302 the summit starts at nine.");
		model.replyFor = (call) => factsReply(call.prompt, [{ op: "change", id: pinned.id, text: "The summit venue is the harbour hall.", sources: ["M1"] }]);
		await learnNow(room);
		model.replyFor = (call) => factsReply(call.prompt);
		const newer = notesOf(room.agentId).find((entry) => entry.text.includes("harbour hall"))!;
		const plain = notesOf(room.agentId).find((entry) => entry.text.includes("CODE-PIN-6302"))!;
		assert(notesOf(room.agentId).find((entry) => entry.id === pinned.id)?.text === pinned.text && newer && newer.id !== pinned.id && !newer.pinned, "her pinned note keeps her words, and the newer fact is its own note beside it");
		assert(newer.disagrees === pinned.id && !notesOf(room.agentId).find((entry) => entry.id === pinned.id)?.disagrees && !plain.disagrees, `the newer note names the pinned one it disagrees with, and only it does, got ${JSON.stringify([newer, plain])}`);
		const start = buildPersistentAgentBootContext({ agentId: room.agentId, conversationId: room.threadId, sessionId: null, model: { ...CHAT, label: CHAT.model } } as any).systemPrompt;
		const lineOf = (words: string) => start.split("\n").find((line) => line.includes(words)) ?? "";
		assert(lineOf("town hall").includes(PINNED_SAYS_OTHERWISE) && lineOf("harbour hall").includes(NEWER_THAN_PINNED) && !lineOf("CODE-PIN-6302").includes("("), `the start text tells the assistant which note she pinned and which is newer from the chat, got ${lineOf("town hall")} / ${lineOf("harbour hall")}`);
		const cards = (await send("GET", `/api/persistent-agents/${room.agentId}/memory/entries`)).body.topics.flatMap((topic: { entries: Array<{ id: string; disagrees?: string[] }> }) => topic.entries);
		assert(JSON.stringify(cards.find((card: { id: string }) => card.id === newer.id)?.disagrees) === JSON.stringify([pinned.id]) && !cards.find((card: { id: string }) => card.id === plain.id)?.disagrees, "the panel's card of the newer note names the pinned one");
		assert(readHeldChanges(room.agentId).length === 0, "nothing waits for her pick");
		pass("a newer fact from the chat that says otherwise than her pinned note is kept beside it, naming it: the start text says which she pinned and which is newer, and the panel's card names the pinned one");
	}

	// --- A note she removed stays out --------------------------------------------------------------
	{
		const FACT = "the Lisbon budget is 5000";
		// The answer says it in other words, so a learn would write it as a new note, not as the one she had.
		const RESTATED = "the budget for Lisbon comes to 5000 euros";
		const holdsFact = (agentId: string) => noteTexts(agentId).includes("5000");
		/** Her fact learned as a note, then one more turn whose answer says it again, which no learn has read yet. */
		const learnedThenRestated = async (label: string) => {
			const room = makeRoom(label);
			said(room, `FACT ${FACT}.`);
			answered(room, "Noted.");
			assert((await learnNow(room)).length === 1 && noteTexts(room.agentId).includes(FACT), `${label}: the fact is learned as a note from her message`);
			said(room, "What should I plan next?");
			answered(room, `FACT ${RESTATED}. Plan the venue next.`);
			const note = notesOf(room.agentId).find((entry) => entry.text.includes(FACT))!;
			return { room, note };
		};
		/** A learn after the removal, the clock moved on: the note is not back, and no request held the older turn. */
		const staysOut = async (room: Room, label: string) => {
			const calls = await learnNow(room);
			assert(!holdsFact(room.agentId), `${label}: the removed note is not learned back from the older turn, got ${noteTexts(room.agentId)}`);
			assert(!bodiesOf(calls).includes("Plan the venue"), `${label}: no learn request holds the older turn, got ${calls.length} calls`);
		};

		// Each case on its own: a failing one is named with the others still run.
		const failed: string[] = [];
		const removedCase = async (name: string, run: () => Promise<void>) => {
			try {
				await run();
			} catch (error) {
				failed.push(`${name}: ${(error as Error).message}`);
			} finally {
				model.holdIf = () => false;
				if (model.held.length > 0) await letHeldGo();
			}
		};
		// Archived in the Memory panel.
		await removedCase("archived in the panel", async () => {
			const archived = await learnedThenRestated("removed archived");
			const archive = await send("DELETE", `/api/persistent-agents/${archived.room.agentId}/memory/entries/${archived.note.id}`);
			assert(archive.status === 200 && !holdsFact(archived.room.agentId), `the panel's archive takes the note out, got ${archive.status}`);
			await staysOut(archived.room, "archived in the panel");
			// She says it again in a new message: it is learned.
			said(archived.room, `FACT ${FACT}.`);
			await learnNow(archived.room);
			assert(noteTexts(archived.room.agentId).includes(FACT), "said again in a new message after the archive, the fact is learned again");
		});

		// The learn taken back whole by her Undo.
		await removedCase("the learn undone", async () => {
			const undone = await learnedThenRestated("removed undone");
			const learnSave = readChangeSaves(createPersistentAgentInstance(undone.room.agentId)).find((save) => save.kind === "chat-learn")!;
			undoMemorySave(undone.room.agentId, learnSave.saveId, new Date());
			assert(!holdsFact(undone.room.agentId), "her Undo takes the learn back");
			await staysOut(undone.room, "the learn undone");
		});

		// A learn already reading the older turn when the note is archived saves nothing.
		await removedCase("a learn reading at the archive", async () => {
			const running = await learnedThenRestated("removed while a learn reads");
			model.holdIf = (call) => call.prompt.includes("Plan the venue");
			learn.requestLearn(running.room.agentId, running.room.threadId, "now");
			await waitUntil(() => model.held.length === 1, "a learn reads the older turn");
			const savesBefore = learnSaves(running.room);
			const archivedMeanwhile = await send("DELETE", `/api/persistent-agents/${running.room.agentId}/memory/entries/${running.note.id}`);
			assert(archivedMeanwhile.status === 200, `the panel's archive goes ahead while a learn reads, got ${archivedMeanwhile.status}`);
			await letHeldGo();
			model.holdIf = () => false;
			assert(!holdsFact(running.room.agentId) && learnSaves(running.room) === savesBefore, `the learn that was reading saves nothing, got ${noteTexts(running.room.agentId)}`);
			await staysOut(running.room, "archived while a learn reads");
		});

		// A Remember that read the chat before the archive: its proposal no longer fits the chat, so it saves nothing, and
		// a Remember asked now reads none of the older turn.
		await removedCase("a Remember reading at the archive", async () => {
			const remembered = await learnedThenRestated("removed while Remember reads");
			const l1b = fs.readFileSync(path.join(remembered.room.dir, "L1b", "current.md"), "utf-8");
			const proposal = buildPersistentAgentCheckpointTranscriptSource({ agentId: remembered.room.agentId, conversationId: remembered.room.threadId, l1b, runtimeCwd: threadCwd });
			assert(JSON.stringify(proposal.items).includes("Plan the venue"), "Remember reads the older turn before the archive");
			const archivedUnderRemember = await send("DELETE", `/api/persistent-agents/${remembered.room.agentId}/memory/entries/${remembered.note.id}`);
			assert(archivedUnderRemember.status === 200, `the panel's archive goes ahead, got ${archivedUnderRemember.status}`);
			assert(!checkpointProposalStillFresh(remembered.room.agentId, remembered.room.threadId, { source: proposal.source }, threadCwd), "the Remember read before the archive can't be saved");
			let readNow = "";
			try {
				readNow = JSON.stringify(buildPersistentAgentCheckpointTranscriptSource({ agentId: remembered.room.agentId, conversationId: remembered.room.threadId, l1b, runtimeCwd: threadCwd }).items);
			} catch { /* nothing left to read */ }
			assert(!readNow.includes("Plan the venue"), `a Remember asked after the archive reads none of the older turn, got ${readNow.slice(0, 200)}`);
		});
		assert(failed.length === 0, failed.join("\n"));
		pass("a note she removed stays out: archived in the panel or its learn undone, a later learn never reads the older turn that restates it and the note is not back; a learn or a Remember that read it before saves nothing; said again in a new message, it is learned");
	}

	// --- Her own message restating a note she archived, learned again, then that learn undone ------------
	{
		const FACT = "the Lisbon budget is 5000";
		const MARK = "HER-RESTATING-MESSAGE";
		const room = makeRoom("restated by her, archived, undone");
		said(room, `FACT ${FACT}.`);
		answered(room, "Noted.");
		assert((await learnNow(room)).length === 1 && noteTexts(room.agentId).includes(FACT), "the fact is learned as a note from her message");
		said(room, `As I said: FACT ${FACT}. ${MARK}`);
		answered(room, "Yes, that's in memory.");
		const note = notesOf(room.agentId).find((entry) => entry.text.includes(FACT))!;
		const archived = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${note.id}`);
		assert(archived.status === 200 && !noteTexts(room.agentId).includes("5000"), `the panel's archive takes the note out, got ${archived.status}`);
		// Her own message from before the archive is still read, and gives the fact back to nothing.
		const older = await learnNow(room);
		assert(bodiesOf(older).includes(MARK) && !noteTexts(room.agentId).includes("5000"), `her restating message from before the archive is read and the note is not back, got ${noteTexts(room.agentId)}`);
		await new Promise((resolve) => setTimeout(resolve, 20));
		said(room, `Do keep it: FACT ${FACT}. ${MARK}-AGAIN`);
		answered(room, "Kept.");
		const savesBefore = new Set(readChangeSaves(createPersistentAgentInstance(room.agentId)).map((save) => save.saveId));
		const again = await learnNow(room);
		assert(bodiesOf(again).includes(`${MARK}-AGAIN`) && noteTexts(room.agentId).includes(FACT), `said again after the archive, the fact is learned, got ${noteTexts(room.agentId)}`);
		const relearned = readChangeSaves(createPersistentAgentInstance(room.agentId)).find((save) => save.kind === "chat-learn" && !savesBefore.has(save.saveId));
		assert(relearned, "that learn is a save of its own");
		undoMemorySave(room.agentId, relearned.saveId, new Date());
		assert(!noteTexts(room.agentId).includes("5000"), `her Undo takes that learn back, got ${noteTexts(room.agentId)}`);
		const quiet = await learnNow(room);
		said(room, "FACT the caterer is Nordwind Kitchen.");
		answered(room, "Got it.");
		const next = await learnNow(room);
		assert(!noteTexts(room.agentId).includes("5000"), `the note is not back, got ${noteTexts(room.agentId)}`);
		assert(noteTexts(room.agentId).includes("Nordwind Kitchen"), `the unrelated fact is learned, got ${noteTexts(room.agentId)}`);
		assert(!bodiesOf([...quiet, ...next]).includes(MARK), "no learn request after the Undo holds her restating message");
		pass("her own message from before she archived a note never gives it back; said again afterwards it is learned, and once she undoes that learn, the note stays out: two later learns, one after a new message of hers, never read the restating message and never bring the note back; the new fact is learned");
	}

	// --- Undo of one row of a learn in History ------------------------------------------------------------
	{
		const FACT = "the Lisbon budget is 5000";
		const room = makeRoom("one row of a learn undone");
		said(room, `FACT ${FACT}.`);
		answered(room, "Noted.");
		assert((await learnNow(room)).length === 1 && noteTexts(room.agentId).includes(FACT), "the fact is learned as a note from her message");
		said(room, "What should I plan next?");
		answered(room, "FACT the budget for Lisbon comes to 5000 euros. ASSISTANT-RESTATES-ROW Plan the venue next.");
		const note = notesOf(room.agentId).find((entry) => entry.text.includes(FACT))!;
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).find((candidate) => candidate.kind === "chat-learn")!;
		const undo = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId, note: note.id });
		assert(undo.status === 200 && !noteTexts(room.agentId).includes("5000"), `her Undo of that one row takes the note out, got ${undo.status}`);
		const first = await learnNow(room);
		said(room, "FACT the caterer is Nordwind Kitchen.");
		answered(room, "Got it.");
		const second = await learnNow(room);
		assert(!noteTexts(room.agentId).includes("5000"), `the note is not learned back from the answer that restates it, got ${noteTexts(room.agentId)}`);
		assert(!bodiesOf([...first, ...second]).includes("ASSISTANT-RESTATES-ROW"), "no learn request after the Undo holds the answer that restates it");
		assert(noteTexts(room.agentId).includes("Nordwind Kitchen") && bodiesOf([...first, ...second]).includes("What should I plan next?"), `her other fact is learned, and her own message is still read, got ${noteTexts(room.agentId)}`);
		pass("her Undo of one row of a learn in History keeps the chat no learn has read out of learning as Undo of the whole learn does: the answer that restates the note is in no later request and the note is not back; her own messages are still read, and her new fact is learned");
	}

	// --- A shared server: nothing learns ---------------------------------------------------------
	{
		// The shared switch is once per process and has no way back, so a child process of its own reads both sides:
		// desktop rooms first, then the switch, then a room planted the same way. Its own home, and its own stand-in model.
		const childHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-learning-shared-home-"));
		const childApp = path.join(childHome, ".exxperts", "app");
		const childAgent = path.join(childHome, ".exxperts", "agent");
		fs.mkdirSync(childApp, { recursive: true, mode: 0o700 });
		fs.mkdirSync(childAgent, { recursive: true, mode: 0o700 });
		fs.mkdirSync(path.join(childHome, "thread-cwd"), { recursive: true });
		const here = path.dirname(fileURLToPath(import.meta.url));
		const src = pathToFileURL(path.resolve(here, "..", "src")).href;
		const scripts = pathToFileURL(here).href;
		const program = `
			const { existsSync } = await import("node:fs");
			const { startLearnModel, writeLearnModelSettings, learnRooms } = await import(${JSON.stringify(`${scripts}/smoke-learn-model.ts`)});
			const model = await startLearnModel();
			writeLearnModelSettings({ agentDir: ${JSON.stringify(childAgent)}, appDir: ${JSON.stringify(childApp)}, url: model.url, models: [{ id: ${JSON.stringify(CHAT.model)}, contextWindow: 32000 }] });
			const learn = await import(${JSON.stringify(`${src}/memory-learn.ts`)});
			const { getPersistentRoomToolPolicy, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } = await import(${JSON.stringify(`${src}/persistent-room-tool-policy.ts`)});
			const { learnNowOffered } = await import(${JSON.stringify(`${src}/persistent-room-learn-now-tool.ts`)});
			const { registerServerHooks } = await import(${JSON.stringify(`${src}/server-hooks.ts`)});
			await import(${JSON.stringify(`${src}/room-thread-routes.ts`)});
			const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import(${JSON.stringify(`${src}/server-app.ts`)});
			app.log.level = "silent";
			const kit = await learnRooms({ root: ${JSON.stringify(path.join(childApp, "personalized-agents"))}, cwd: ${JSON.stringify(path.join(childHome, "thread-cwd"))}, chat: ${JSON.stringify(CHAT)}, model });
			// A chat past a 32K window's mark, read as four hours later: the mark, a quiet spell and learn now all apply.
			// A note over the limit in each room: on the desktop it costs one more ask, on a shared server nothing.
			const longFact = "FACT the depot handbook " + "lists the rack codes, the loading bays and the night shift rota for each depot; ".repeat(5) + "and ends there.";
			const asks = () => model.learnCalls.filter((call) => call.prompt.includes(${JSON.stringify(SHORTEN_TASK)})).length;
			const room = (label) => {
				const made = kit.makeRoom(label);
				kit.said(made, longFact);
				for (let n = 0; learn.unlearnedTokens(made.agentId, made.threadId) < 32000; n++) {
					if (n > 2000) throw new Error(label + ": the chat never reached the mark");
					kit.said(made, "FACT exchange " + n + " is about the supplier.", 35);
					kit.answered(made, "Exchange " + n + " noted.");
				}
				return made;
			};
			const later = Date.now() + 4 * 60 * 60 * 1000;
			const offered = (made) => getPersistentRoomToolPolicy(made.agentId, { learnNow: learnNowOffered(made.agentId) }).allowedToolNames.includes(PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME);
			const calls = async (ask) => { const before = model.learnCalls.length; ask(); await learn.learnsSettledForTests(); return model.learnCalls.length - before; };
			const preview = async (made) => (await app.inject({ method: "POST", url: "/api/persistent-agents/" + made.agentId + "/memento", headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { conversationId: made.threadId, preview: true } })).json();
			const triggers = async (rooms) => ({
				mark: await calls(() => learn.requestLearn(rooms[0].agentId, rooms[0].threadId, "mark")),
				quiet: await calls(() => learn.learnIfQuiet(rooms[1].agentId, rooms[1].threadId, later)),
				now: await calls(() => learn.requestLearn(rooms[2].agentId, rooms[2].threadId, "now")),
			});
			const desktopRooms = [room("desktop mark"), room("desktop quiet"), room("desktop now")];
			const sharedRooms = [room("shared mark"), room("shared quiet"), room("shared now")];
			const desktop = { offered: offered(desktopRooms[0]), calls: await triggers(desktopRooms), preview: await preview(desktopRooms[2]), asks: asks() };
			registerServerHooks({});
			const shared = { offered: sharedRooms.map(offered), calls: await triggers(sharedRooms), preview: await Promise.all(sharedRooms.map(preview)), journals: sharedRooms.filter((made) => existsSync(made.dir + "/runtime/learn")).length, asks: asks() - desktop.asks };
			console.log("ANSWERS " + JSON.stringify({ desktop, shared }));
			model.close();
			process.exit(0);
		`;
		const child = spawn(process.execPath, [...process.execArgv, "--input-type=module", "-e", program], {
			env: { ...process.env, HOME: childHome, USERPROFILE: childHome, EXXPERTS_CODING_AGENT_DIR: childAgent, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(childApp, "personalized-agents") },
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => (out += chunk));
		child.stderr.on("data", (chunk) => (err += chunk));
		await new Promise<void>((resolve) => child.on("close", () => resolve()));
		fs.rmSync(childHome, { recursive: true, force: true });
		const line = out.split("\n").find((each) => each.startsWith("ANSWERS "));
		assert(line, `the shared child gave no answers: ${out.slice(-500)} ${err.slice(-1500)}`);
		const { desktop, shared } = JSON.parse(line.slice("ANSWERS ".length));
		assert(desktop.offered && desktop.calls.mark > 0 && desktop.calls.quiet > 0 && desktop.calls.now > 0 && desktop.preview.learned === undefined && typeof desktop.preview.questionKey === "string", `on the desktop the same rooms are offered the tool, learn at the mark, after a quiet spell and on learn now, and Delete conversation's question counts nothing learned, only the saved summaries that stay, got ${JSON.stringify(desktop)}`);
		assert(shared.offered.every((each: boolean) => !each), `a shared server's session is offered no ${PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME}, got ${JSON.stringify(shared.offered)}`);
		assert(shared.calls.mark === 0 && shared.calls.quiet === 0 && shared.calls.now === 0 && shared.journals === 0, `an answer's end, a quiet spell and learn now start no learn and make no model call there, got ${JSON.stringify(shared)}`);
		assert(desktop.asks > 0 && shared.asks === 0, `a note over the limit is asked for again on the desktop and never on a shared server, got ${desktop.asks} and ${shared.asks}`);
		assert(shared.preview.every((each: { learned?: unknown }) => each.learned === undefined), `and Forget's question there has no learned part, got ${JSON.stringify(shared.preview)}`);
		pass("on a shared server, started with the shared switch, nothing learns: no learn-now tool, no learn and no model call at the mark, after a quiet spell or on learn now, no ask for a shorter note, and no learned part in Forget's question");
	}

	// --- A served room: the learn-now tool, and her next message ---------------------------------
	await servedRoomRows();

	console.log(`memory-learning-hard-line-smoke: ${passes} passed`);
} finally {
	await stopSmokeServer(server);
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
process.exit(0);
