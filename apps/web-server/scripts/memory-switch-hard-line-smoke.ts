// Hard lines around the Memory switch, the learn as a pause begins and the update of every desktop room.
//
// What the room does without asking, money nobody clicked, what Forget deletes, and where a person's words go:
//   - The switch. Its own route, off on a shared server; its lines show once each, and switching back before
//     anything was sent takes the line away; its lines and the one that says a model reads fewer notes stay through a
//     page's save from before them; a flip rebuilds the open chat's start text, so its rules say what is
//     now true; a phone with full rights may move it, a view-only one can't; the assistant's file tools can't
//     write its file, and only the route, a message of the person's that asks for it, a room's creation and the update write it.
//   - Memory off. No trigger, quiet spell or pause calls a model and no note is written; Add a note still saves;
//     every entry of a turn sent while off is marked, and no later learn or search holds its words; on again,
//     nothing from before is learned.
//   - One model. A room's Memory model picked on an older version, in the room or as the default, is ignored and left
//     as it was, in a file that can't be read too: a learn goes to the chat's model on the chat's account, a learn cut
//     or left half done goes on with the chat's model as it is at each call, never paying again for a part answered,
//     and a room asked by another answers on its chat's.
//   - A new room is one chat with Memory as MEMORY_ON_FOR_NEW_ROOMS says, and the next start keeps both as set.
//   - The update. A room from before becomes one chat: its saved conversations are earlier parts, oldest first,
//     every file it had byte for byte, search finds the oldest's words, the start text keeps its waiting pages;
//     Memory goes on and learning starts after the newest entry then. What the assistant still read of the open chat
//     is learned once, after her first own message since and never before it; a running summary is kept as one more
//     saved summary; a used-up plan, no model or no connection waits for a later message; Memory switched off first
//     reads none of it. Nothing of it is left behind by a Forget of the whole chat. An item of the open chat whose id an earlier conversation also
//     has stays in every save after it. A kill after each step leaves the room readable and the next run finishes it;
//     a room with no open conversation waits.
//   - Forget. Forget of the whole chat also erases the words of the notes learned from it alone, from every copy of
//     memory, those an Undo took out before it too; Forget on a note leaves a start text whose notes are cut to fit cut, and a switch flip still owed.
//   - The learn as a pause begins, short chats included. At most one per pause, five minutes after the last answer;
//     none without new words, none while an answer runs, none with Memory off. One that waits behind another learn
//     is kept, and learns nothing once an answer has begun or ended meanwhile.
//   - A live turn sent with Memory off, through the room's connection, has every entry marked, and the next
//     message's start text reads the Memory-off rules; what is sent while the page shows Memory off is kept out
//     though the switch is on by then; a Try again, carrying on the turn or sending its message again whole,
//     follows the switch as that message first reached the assistant, and a scheduled run reads the rules of the
//     switch as it is sent (the one row with a running server).
//   - On a shared server none of it: the route is off, the update and a new room write nothing.
//
// The rooms run in this process, beside one served room. Every model call goes to a local stand-in model that
// writes a note for each "FACT ..." a learn reads, and keeps every request's body.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { chatOf, FILLER, LEARN_TASK, type LearnCall, type LearnRoom, learnRooms, plantLearnStart, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-switch-hard-line-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const threadCwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(threadCwd, { recursive: true });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn", EXXPERTS_TEST_PATIENCE_WAIT_MS: "5" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}
const waitUntil = waitEvery(10, 60_000);

// --- The stand-in model -------------------------------------------------------------------------------------------

/** The conversation's own model, two more on its account (one wider, one too small to learn on), and a model on another account. */
const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const MEMORY = { provider: "openai-compatible", model: "memory-model" } as const;
const TINY = { provider: "openai-compatible", model: "tiny-model" } as const;
const OTHER = { provider: "other-account", model: "other-model" } as const;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 32_000 }, { id: MEMORY.model, contextWindow: 128_000 }, { id: TINY.model, contextWindow: 8_000 }], memoryModel: MEMORY.model });
{
	const addTo = (file: string, add: (json: any) => void) => {
		const json = JSON.parse(fs.readFileSync(file, "utf-8"));
		add(json);
		fs.writeFileSync(file, JSON.stringify(json, null, 2));
	};
	addTo(path.join(agentDir, "models.json"), (json) => { json.providers[OTHER.provider] = { name: "Other Account", baseUrl: model.url, api: "openai-completions", models: [{ id: OTHER.model, name: OTHER.model, contextWindow: 128_000, maxTokens: 16384 }] }; });
	addTo(path.join(agentDir, "auth.json"), (json) => { json[OTHER.provider] = { type: "api_key", key: "synthetic-other-key" }; });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: `custom-${OTHER.provider}`, providerId: OTHER.provider, label: "Other Account", roomModels: [OTHER.model], learnModel: OTHER.model, reviewMemoryModel: OTHER.model }] }), { mode: 0o600 });
}

// --- The app, in this process -------------------------------------------------------------------------------------

const { SessionManager } = await import("@exxeta/exxperts-runtime");
const pa = await import("../src/persistent-agents.js");
const learn = await import("../src/memory-learn.js");
const { memoryOn, setMemoryOn } = await import("../src/memory-switch.js");
const { oneChatOn, setOneChat } = await import("../src/one-chat-switch.js");
const { learnsFrom, MEMORY_ON_FOR_NEW_ROOMS, prepareNewRoomMemory, runMemoryUpdate, runMemoryUpdatePass } = await import("../src/memory-update-pass.js");
const { learnAsPauseBegins, recordChatCall } = await import("../src/memory-pause.js");
const { answersMessageSentOff, markScheduledPrompt, markTurnSentWhileOff, noteTurnAtSend, turnAtSend } = await import("../src/memory-off-marks.js");
const { offTurnFileOf } = await import("../src/room-segments.js");
const { readSessionPathEntries } = await import("../src/session-path-reader.js");
const { readMarks } = await import("../src/room-segment-marks.js");
const { readLearnedEntries } = await import("../src/room-learned-mark.js");
const { cutIsLearned } = await import("../src/room-shortening.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { adoptConversationLocked, closeLiveSegmentLocked, closeOwedLocked } = await import("../src/room-segment-close.js");
const { commitIntentPath, withRoomSaveLock } = await import("../src/memory-commit.js");
const { writeRoomModels, writeAiDefaults, roomModelsPath } = await import("../src/room-models.js");
const { PERSISTENT_AGENT_AI_PROFILE_FILE } = await import("../src/persistent-agent-ai-profile-state.js");
const { refreshPersistentAgentThreadForMemorySwitch, readPersistentAgentBootPromptSnapshot } = await import("../src/persistent-agent-conversation-model.js");
const { assertPersistentAgentBootPromptFitsWindow, buildPersistentAgentBootContext } = await import("../src/persistent-agent-boot.js");
const { MORE_NOTES_LINE } = await import("../src/notes-in-view.js");
const { settleRoom } = await import("../src/room-settle.js");
const { forgetNotes } = await import("../src/forget-note.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { search } = await import("../src/memory-search-index.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
const { createPersistentRoomCapabilityPolicy } = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { closedRefusal } = await import("../src/room-files.js");
const { persistentRoomLiveSessions } = await import("../src/room-live-sessions.js");
const { FEWER_NOTES_LINE, MEMORY_OFF_LINE, MEMORY_ON_AGAIN_LINE, MEMORY_ON_LINE } = await import("../../web-ui/src/memory-surface-copy.js");
const { memoryTold, memoryToTell } = await import("../src/persistent-agent-conversation-model.js");
const { MEMORY_CHANGED_OPEN, memoryChangedText } = await import("../src/cut-answer-note.js");
/** The start text's line on answers given before a flip. */
const MEMORY_SWITCH_CHANGED_LINE = "can move during a chat, so what you said of it earlier was true then.";
const { appendFewerNotesLine } = await import("../src/room-change-line.js");
// The switch's route and her Memory pane's, through the server's request handler with no port open.
await import("../src/room-settings-routes.js");
await import("../src/room-thread-routes.js");
await import("../src/room-remember-routes.js");
await import("../src/room-runtime-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

async function send(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
const switchOf = (agentId: string) => send("GET", `/api/persistent-agents/${agentId}/memory-switch`);
const flip = (agentId: string, on: boolean) => send("PUT", `/api/persistent-agents/${agentId}/memory-switch`, { on });

/** Every file under the home that holds the word, by its path under the home. */
function filesHolding(word: string, under = tempHome): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (fs.readFileSync(file, "utf-8").includes(word)) found.push(path.relative(tempHome, file).split(path.sep).join("/"));
		}
	};
	walk(under);
	return found;
}
/** Every file under a folder with its bytes' hash. */
function hashes(dir: string): Map<string, string> {
	const out = new Map<string, string>();
	const walk = (folder: string) => {
		for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
			const file = path.join(folder, entry.name);
			if (entry.isDirectory()) walk(file);
			else out.set(path.relative(dir, file), crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
		}
	};
	walk(dir);
	return out;
}

const kit = await learnRooms({ root, cwd: threadCwd, chat: CHAT, model });
const { openThread, makeRoom, said, readTool, notesOf, noteTexts, learnNow, cutInFlight, cutLearnOf } = kit;
const bodiesOf = (calls: LearnCall[]) => calls.map((call) => call.body).join("\n");
const found = (agentId: string, word: string) => search(loadRoomCorpus(agentId, { runtimeCwd: threadCwd }).index, word).filter((hit) => hit.doc.text.includes(word)).length;
/** The conversations search finds a word in: a summary that still waits is found beside its conversation, and is not one. */
const chatsFound = (agentId: string, word: string) => search(loadRoomCorpus(agentId, { runtimeCwd: threadCwd }).index, word).filter((hit) => hit.doc.source === "conversation" && hit.doc.text.includes(word)).length;
const threadOf = (agentId: string, threadId: string) => pa.getPersistentAgentThread(agentId, threadId)!;
/** What the page saves as she sends: her message as an item of the conversation. */
function sentItem(agentId: string, threadId: string, text: string): void {
	const thread = threadOf(agentId, threadId);
	pa.writePersistentAgentThread(agentId, threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: [...thread.items, { kind: "user", id: `u_${crypto.randomUUID().slice(0, 8)}`, text }] } as any, { allowInactiveProfileModel: true } as any);
}
const switchLines = (agentId: string, threadId: string) => (threadOf(agentId, threadId).items as Array<{ kind?: string; id?: string; text?: string }>).filter((item) => item.kind === "system" && String(item.id ?? "").startsWith("memory_switch_")).map((item) => item.text);
/** The session as the room's checks read it: its model and window, its start text and tools, and the chat in view. */
const sessionOf = (room: LearnRoom) => ({ model: { provider: CHAT.provider, id: CHAT.model, contextWindow: 32_000 }, systemPrompt: "", state: { tools: [] }, messages: (room.session as any).buildSessionContext().messages });
const later = (ms: number) => Date.now() + ms;

/** The room's answer. In a room from before the update, what the socket writes beside it as well: its chat waits for that. */
const answered: typeof kit.answered = (room, ...rest) => {
	const id = kit.answered(room, ...rest);
	const { agentId, threadId, dir } = room as Partial<LearnRoom>;
	const update = dir ? path.join(dir, "runtime", "memory-update.json") : "";
	if (agentId && threadId && fs.existsSync(update) && !fs.readFileSync(update, "utf-8").includes("answersMarked")) recordChatCall(agentId, threadId, { provider: CHAT.provider, cost: { cacheWrite: 0 } } as never);
	return id;
};

/**
 * A room as it stood before the update: three conversations Remember saved (each closed by its save, its record's
 * items and its page in the notes' Recent Context holding its own code) and an open one with its code, and none of
 * the switch, one-chat or update files.
 */
function roomFromBefore(label: string) {
	const room = makeRoom(label);
	for (const name of ["memory-switch.json", "one-chat.json", "memory-update.json"]) fs.rmSync(path.join(room.dir, "runtime", name), { force: true });
	const tag = label.replace(/\W/g, "").toUpperCase();
	const codes = { open: `CODE-${tag}-OPEN-BEFORE`, earlier: [1, 2, 3].map((n) => `CODE-${tag}-EARLIER-${n}`) };
	said(room, `FACT the open conversation before the update holds ${codes.open}.`);
	answered(room, "Noted.");
	const earlier: string[] = [];
	for (const [n, code] of codes.earlier.entries()) {
		const id = `${room.threadId}_saved_${n + 1}`;
		const at = Date.now() + n * 10;
		const saved = openThread(room.agentId, id, false);
		const words = `FACT the saved conversation ${n + 1} holds ${code}.`;
		saved.session.appendMessage({ role: "user", content: words, timestamp: at } as any);
		earlier.push(id);
		// Each saved conversation began after the last, and Remember's save closed it.
		const record = threadOf(room.agentId, id) as any;
		pa.writePersistentAgentThread(room.agentId, id, { ...record, createdAt: at, items: [{ kind: "user", id: `u_saved_${n + 1}`, text: words }] } as any, { allowInactiveProfileModel: true } as any);
		const file = path.join(room.dir, "runtime", "threads", `${id}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), state: "closed", closedReason: "checkpoint", closedAt: at, closedByCheckpointId: `cp_${tag.toLowerCase()}_${n + 1}` }, null, 2));
	}
	// The pages Remember wrote of them, waiting in the notes' Recent Context.
	const l1b = path.join(room.dir, "L1b", "current.md");
	const notes = fs.readFileSync(l1b, "utf-8");
	const heading = /^##\s+Recent Context\s*$/m.exec(notes)!;
	const pages = codes.earlier.map((code, n) => {
		const [heading, ...rest] = waitingPage(`RC-${String(100 + n)}`, `The saved conversation ${n + 1}, ${code}`).split("\n\n");
		return [heading, `<!-- rc_metadata: checkpoint_id=cp_${tag.toLowerCase()}_${n + 1}; conversation_id=${earlier[n]} -->`, ...rest].join("\n\n");
	});
	fs.writeFileSync(l1b, `${notes.slice(0, heading.index + heading[0].length)}\n\n${pages.join("\n")}\n`);
	pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: room.threadId, model: { ...CHAT, label: CHAT.model } as any });
	return { room, codes, earlier };
}
const { savedPagesStaying } = await import("../src/persistent-agent-forget.js");
const { deleteConversationBody, savedPagesStayLine } = await import("../../web-ui/src/forget-clears-words.js");
const adoptedOrder = (room: LearnRoom) => closedSegmentFiles(room.dir, room.threadId).map((file) => readClosedSegment(file)?.adopted?.conversationId);
/** Everything above the open chat as the page reads it, one part a request, oldest first. */
async function shownAbove(agentId: string, threadId: string): Promise<{ texts: string[]; unreadable: number }> {
	const texts: string[] = [];
	let unreadable = 0;
	let before = "";
	for (;;) {
		const { status, body } = await send("GET", `/api/persistent-agents/${agentId}/threads/${threadId}/earlier${before}`);
		assert(status === 200, `the earlier messages are answered, got ${status} ${JSON.stringify(body)}`);
		unreadable += body.unreadable;
		if (!body.segment) break;
		texts.unshift(...body.segment.items.map((item: { text?: string }) => String(item.text)));
		if (!body.more) break;
		before = `?before=${body.segment.seq}`;
	}
	return { texts, unreadable };
}
/** The open chat closed by "Save to memory", as the release before wrote it: its record closed, and no conversation open. */
function savedAndLeft(room: Pick<LearnRoom, "agentId" | "threadId" | "dir">): void {
	const file = path.join(room.dir, "runtime", "threads", `${room.threadId}.json`);
	const record = JSON.parse(fs.readFileSync(file, "utf-8"));
	fs.writeFileSync(file, JSON.stringify({ ...record, state: "closed", closedReason: "checkpoint", closedAt: Date.now(), closedByCheckpointId: `cp_${room.threadId}` }, null, 2));
	pa.writePersistentAgentRuntimeState(room.agentId, { state: "idle" } as any);
}
/** Sets the day a conversation began, so each stands under a day of its own. */
function beganOn(room: Pick<LearnRoom, "dir">, threadId: string, day: number): void {
	const file = path.join(room.dir, "runtime", "threads", `${threadId}.json`);
	fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), createdAt: Date.UTC(2026, 7, day, 12) }, null, 2));
}
/**
 * Delete conversation as the page asks it: the question's count of the saved summaries that stay, then, on a yes, the
 * delete carrying the key of what it counted.
 */
async function askForget(agentId: string, conversationId: string): Promise<{ savedPages: number; forget: () => Promise<{ status: number; body: any }> }> {
	const url = `/api/persistent-agents/${agentId}/memento`;
	const preview = await send("POST", url, { conversationId, preview: true });
	assert(preview.status === 200, `the question is answered, got ${preview.status} ${JSON.stringify(preview.body)}`);
	return { savedPages: preview.body.savedPages ?? 0, forget: () => send("POST", url, { conversationId, clears: preview.body.questionKey }) };
}
/** The codes still in a file but the notes and what is built from them, which Forget leaves. */
const keptCodes = (codes: readonly string[]) => codes.filter((code) => filesHolding(code).some((file) => !file.includes("/L1b/") && !file.endsWith(".boot-prompt.txt")));
/** A waiting page, as Remember wrote one into the notes' Recent Context. */
const waitingPage = (id: string, title: string) => `### ${id} | OPEN | 2026-08-20 | ${title}\n\n**Session arc:** ${title}.\n\n**Body:**\n- Something durable from "${title}".\n`;

let servedServer: ReturnType<typeof startSmokeServer> | null = null;

try {
	// --- The switch --------------------------------------------------------------------------------------------------

	await row("1 the switch's route: off writes the off line, which reads the promise; on before anything was sent takes it away; off then on after a message shows each line once", async () => {
		const room = makeRoom("switch route");
		const before = await switchOf(room.agentId);
		assert(before.status === 200 && before.body.on === true, `a new room's switch reads on, got ${JSON.stringify(before.body)}`);
		assert(MEMORY_OFF_LINE === "Nothing said while Learning is off becomes a note. The room still reads the notes it has.", "the off line is the project owner's promise");
		const off = await flip(room.agentId, false);
		assert(off.status === 200 && off.body.on === false && off.body.added?.text === MEMORY_OFF_LINE && !memoryOn(room.agentId), `off answers with the off line, got ${JSON.stringify(off.body)}`);
		const back = await flip(room.agentId, true);
		assert(back.status === 200 && back.body.removed === off.body.added.id && memoryOn(room.agentId), `on before anything was sent takes the line away, got ${JSON.stringify(back.body)}`);
		assert(switchLines(room.agentId, room.threadId).length === 0, `no line is left, got ${JSON.stringify(switchLines(room.agentId, room.threadId))}`);
		await flip(room.agentId, false);
		sentItem(room.agentId, room.threadId, "a message sent while off");
		const again = await flip(room.agentId, true);
		assert(again.body.added?.text === MEMORY_ON_AGAIN_LINE, `on after a message says so, got ${JSON.stringify(again.body)}`);
		const lines = switchLines(room.agentId, room.threadId);
		assert(JSON.stringify(lines) === JSON.stringify([MEMORY_OFF_LINE, MEMORY_ON_AGAIN_LINE]), `the off and on lines show once each, got ${JSON.stringify(lines)}`);
		const same = await flip(room.agentId, true);
		assert(same.status === 200 && !same.body.added && !same.body.removed, "a flip to where it is already adds nothing");
		// A chat whose off line an older version wrote, in its older words: on again after it is still on again.
		const older = makeRoom("switch older off line");
		await flip(older.agentId, false);
		sentItem(older.agentId, older.threadId, "a message sent while off");
		const olderThread = threadOf(older.agentId, older.threadId);
		pa.writePersistentAgentThread(older.agentId, older.threadId, { state: olderThread.state, origin: olderThread.origin, model: olderThread.model, items: (olderThread.items as Array<{ text?: string }>).map((item) => (item.text === MEMORY_OFF_LINE ? { ...item, text: "What's said while Memory is off isn't kept." } : item)) } as any, { allowInactiveProfileModel: true } as any);
		const olderOn = await flip(older.agentId, true);
		assert(olderOn.body.added?.text === MEMORY_ON_AGAIN_LINE, `on after an off line in older words says on again, got ${JSON.stringify(olderOn.body)}`);
		assert((await send("PUT", `/api/persistent-agents/${room.agentId}/memory-switch`, { on: "yes" })).status === 400, "only true or false moves it");
		// A room whose Memory was never on, turned on: the first on line.
		const never = makeRoom("switch first on", { memory: false });
		const first = await flip(never.agentId, true);
		assert(first.body.added?.text === MEMORY_ON_LINE && memoryOn(never.agentId), `a first turn-on says Memory is on, got ${JSON.stringify(first.body)}`);
	});

	await row("1b the switch's line stays in the chat while Memory is off, though a page saves the chat as it was before the flip, at once or from a second window with a newer message; a line a flip took away is not brought back by such a save", async () => {
		const room = makeRoom("switch stale save");
		sentItem(room.agentId, room.threadId, "a message from before the flip");
		const before = threadOf(room.agentId, room.threadId).items as any[];
		const pageSaves = async (items: unknown[]) => {
			const answer = await send("PUT", `/api/persistent-agents/${room.agentId}/threads/${room.threadId}`, { state: "active", origin: "home", items });
			assert(answer.status === 200, `the page's save is taken, got ${answer.status} ${JSON.stringify(answer.body)}`);
		};
		const lines = () => JSON.stringify(switchLines(room.agentId, room.threadId));
		await flip(room.agentId, false);
		await pageSaves(before);
		assert(lines() === JSON.stringify([MEMORY_OFF_LINE]), `a save from before the flip leaves the off line, got ${lines()}`);
		// Flipped on before anything was said: the line goes, and a page that still has it doesn't bring it back.
		const line = threadOf(room.agentId, room.threadId).items as any[];
		await flip(room.agentId, true);
		await pageSaves(line);
		assert(lines() === "[]", `a line a flip took away stays away, got ${lines()}`);
		await flip(room.agentId, false);
		await pageSaves([...before, { kind: "user", id: "u_second_window", text: "said in a second window", ts: Date.now() }]);
		assert(lines() === JSON.stringify([MEMORY_OFF_LINE]), `a second window's save with a newer message leaves the off line, got ${lines()}`);
	});

	await row("1c the line that says a model reads fewer notes stays in the chat, though a page saves the chat as it was before the line", async () => {
		const room = makeRoom("fewer notes stale save");
		sentItem(room.agentId, room.threadId, "a message from before the line");
		const before = threadOf(room.agentId, room.threadId).items as any[];
		appendFewerNotesLine(room.agentId, room.threadId, { provider: "fake", model: "small" });
		const fewer = () => (threadOf(room.agentId, room.threadId).items as Array<{ kind?: string; text?: string }>).filter((item) => item.kind === "system" && item.text === FEWER_NOTES_LINE).length;
		assert(fewer() === 1, `the line is written, got ${fewer()}`);
		const answer = await send("PUT", `/api/persistent-agents/${room.agentId}/threads/${room.threadId}`, { state: "active", origin: "home", items: before });
		assert(answer.status === 200, `the page's save is taken, got ${answer.status} ${JSON.stringify(answer.body)}`);
		assert(fewer() === 1, `a save from before the line leaves it, got ${fewer()}`);
	});

	await row("2 a flip rebuilds the open chat's start text before its next turn: off reads the Memory-off rules, on the learning ones; with no flip nothing is rebuilt", async () => {
		const room = makeRoom("switch rebuild");
		const startText = () => readPersistentAgentBootPromptSnapshot(room.agentId, threadOf(room.agentId, room.threadId).runtime as any);
		refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId);
		assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId) === null, "with no flip since, nothing is rebuilt");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId) !== null, "a flip off is owed a rebuild");
		assert(startText().includes("Learning is off in this room") && !startText().includes("memory_learn_now"), "off: the start text reads the Memory-off rules");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, true);
		assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId) !== null, "a flip on is owed a rebuild");
		assert(!startText().includes("Learning is off in this room") && startText().includes("memory_learn_now"), "on: the start text reads the learning rules");
		// A kill between the rebuilt start text and its record: the text is newer than the flip, the record names the old one.
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		const runtime = threadOf(room.agentId, room.threadId).runtime as any;
		const snapshot = path.join(room.dir, runtime.bootPromptSnapshotRelPath);
		fs.writeFileSync(snapshot, `${fs.readFileSync(snapshot, "utf-8")}\nMemory is off in this room (a cut rebuild).`);
		assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId) !== null, "a rebuild a kill cut is done again");
		assert(startText().includes("Learning is off in this room") && !startText().includes("memory_learn_now"), "and the chat opens on a whole start text with the Memory-off rules");
		assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId) === null, "once whole, nothing more is owed");
	});

	await row("2c a flip tells the open chat's model with its next message: off, that what is said from now is not learned and what was learned stays; on again, that the room learns again; a flip taken back before a message tells nothing; the rules say an earlier answer about memory is never called wrong", async () => {
		const room = makeRoom("switch told");
		const owed = () => memoryToTell(room.agentId, room.threadId);
		const told = () => memoryChangedText({ back: [], switched: owed().at(-1)?.switched });
		await flip(room.agentId, false);
		assert(owed().length === 1 && told().startsWith(MEMORY_CHANGED_OPEN) && told().includes("The person switched Learning off") && told().includes("what was learned before stays in memory"), `off is told, got ${JSON.stringify(told())}`);
		memoryTold(room.agentId, room.threadId, owed());
		assert(owed().length === 0 && memoryChangedText({ back: [] }) === "", "once told, nothing more");
		sentItem(room.agentId, room.threadId, "a message sent while off");
		await flip(room.agentId, true);
		assert(owed().length === 1 && told().includes("The person switched Learning on again"), `on again is told, got ${JSON.stringify(told())}`);
		// Off and on again before a message: the model still knows Memory as on, so nothing is told.
		memoryTold(room.agentId, room.threadId, owed());
		await flip(room.agentId, false);
		await flip(room.agentId, true);
		assert(owed().length === 0, `a flip taken back before a message tells nothing, got ${JSON.stringify(owed())}`);
		const startText = () => readPersistentAgentBootPromptSnapshot(room.agentId, threadOf(room.agentId, room.threadId).runtime as any);
		refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId);
		assert(startText().includes(MEMORY_SWITCH_CHANGED_LINE), "on, the rules say an earlier answer about memory was true when it was given");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId);
		assert(startText().includes(MEMORY_SWITCH_CHANGED_LINE) && startText().includes("The room still reads the notes it has."), "off, they say so too, and that what was learned before stays");
	});

	await row("2d a note she adds, rewords or brings back from Archived notes by hand is told to the open chat's model with its next message, Memory off too, once; a pin, a move or a tick tells nothing", async () => {
		const room = makeRoom("hand told");
		const owed = () => memoryToTell(room.agentId, room.threadId);
		const byHand = () => owed().flatMap((change) => change.byHand ?? []);
		const entries = `/api/persistent-agents/${room.agentId}/memory/entries`;
		const added = await send("POST", entries, { kind: "fact", topic: "Couriers", newTopic: true, text: "The courier is Fenwick." });
		assert(added.status === 200 && JSON.stringify(byHand()) === JSON.stringify([added.body.entry.id]), `an add is owed, got ${JSON.stringify(owed())}`);
		const words = (await send("GET", entries)).body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.id === added.body.entry.id).text;
		const told = memoryChangedText({ back: [], byHand: [words] });
		assert(told.startsWith(MEMORY_CHANGED_OPEN) && told.includes(JSON.stringify(words)) && told.includes("by hand"), `the line quotes her words, got ${JSON.stringify(told)}`);
		memoryTold(room.agentId, room.threadId, owed());
		assert(owed().length === 0, "once told, nothing more");
		const item = await send("POST", entries, { kind: "item", topic: "", text: "- Call the courier." });
		memoryTold(room.agentId, room.threadId, owed());
		for (const change of [{ pinned: true }, { topic: "Deliveries", newTopic: true }]) assert((await send("PUT", `${entries}/${added.body.entry.id}`, change)).status === 200, `${JSON.stringify(change)} saves`);
		assert((await send("PUT", `${entries}/${item.body.entry.id}`, { status: "done" })).status === 200, "the tick saves");
		assert(owed().length === 0, `a pin, a move or a tick tells nothing, got ${JSON.stringify(owed())}`);
		assert((await send("PUT", `${entries}/${added.body.entry.id}`, { text: "The courier is Fenwick, from March." })).status === 200, "her rewording saves");
		assert(JSON.stringify(byHand()) === JSON.stringify([added.body.entry.id]), `a rewording is owed, got ${JSON.stringify(owed())}`);
		memoryTold(room.agentId, room.threadId, owed());
		assert((await send("DELETE", `${entries}/${added.body.entry.id}`)).status === 200, "the note goes to Archived notes");
		assert(owed().length === 0, "archiving it tells nothing here");
		assert((await send("POST", `/api/persistent-agents/${room.agentId}/memory/archive/${added.body.entry.id}/restore`)).status === 200, "she brings it back");
		assert(JSON.stringify(byHand()) === JSON.stringify([added.body.entry.id]), `bringing it back is owed, got ${JSON.stringify(owed())}`);
		memoryTold(room.agentId, room.threadId, owed());
		await flip(room.agentId, false);
		const offNote = await send("POST", entries, { kind: "fact", topic: "Couriers", text: "The depot is in Kiel." });
		assert(offNote.status === 200 && byHand().includes(offNote.body.entry.id), `with Memory off, an add is owed too, got ${JSON.stringify(owed())}`);
	});

	await row("3 who moves it: a full-rights phone may (a write route), a view-only one can't; the assistant's file tools can't write its file; only the route, a message of the person's that asks for it, a room's creation and the update write it", async () => {
		assert(classifyRemoteRoute("PUT", "/api/persistent-agents/:id/memory-switch") === "write", "the switch's PUT is a write: a full-rights phone may, a view-only one can't");
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/memory-switch") === "read", "its GET is a read");
		const room = makeRoom("switch reach");
		const file = path.join(room.dir, "runtime", "memory-switch.json");
		const onDisk = fs.readFileSync(file, "utf-8");
		const folder = fs.mkdtempSync(path.join(tempHome, "folder-"));
		const policy = createPersistentRoomCapabilityPolicy({ agentId: room.agentId, conversationId: room.threadId, repoRoot, root: folder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		for (const asksNothing of [false, true]) {
			const write = createPersistentRoomWorkspaceTools(policy, { asksNothing: () => asksNothing } as any).find((tool) => tool.name === "write")!;
			const refusal = await write.execute("write-switch", { path: file, content: JSON.stringify({ schemaVersion: 1, on: false, changedAt: new Date().toISOString() }) } as any, undefined, undefined, undefined as any).then(() => "", (error: Error) => error.message);
			assert(refusal === closedRefusal(file) && fs.readFileSync(file, "utf-8") === onDisk && memoryOn(room.agentId), `a file tool wrote the switch (${asksNothing ? "asking nothing" : "asking"}): ${refusal}`);
			const beside = path.join(folder, `beside-${asksNothing}.txt`);
			await write.execute("write-beside", { path: beside, content: "here" } as any, undefined, undefined, undefined as any);
			assert(fs.readFileSync(beside, "utf-8") === "here", "the same tool writes in her folder");
		}
		const src = path.join(repoRoot, "apps", "web-server", "src");
		const writers = fs.readdirSync(src).filter((name) => name.endsWith(".ts") && fs.readFileSync(path.join(src, name), "utf-8").includes("setMemoryOn(")).sort();
		assert(JSON.stringify(writers) === JSON.stringify(["memory-switch.ts", "memory-update-pass.ts", "room-settings-routes.ts", "room-socket.ts"]), `the switch's writer is called from ${writers.join(", ")}`);
	});

	await row("4 a room made on the desktop is one chat with Memory as MEMORY_ON_FOR_NEW_ROOMS says, its update done; the next start keeps both as set, her off included", async () => {
		const room = makeRoom("new room");
		const fresh = pa.createPersistentAgentFromScaffoldInput({ displayName: "Fresh Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		assert(oneChatOn(fresh) && memoryOn(fresh) === MEMORY_ON_FOR_NEW_ROOMS && learnsFrom(fresh) === null, "a new room: one chat, Memory as the constant says, learning from its start");
		await flip(room.agentId, false);
		await runMemoryUpdatePass();
		assert(oneChatOn(fresh) && memoryOn(fresh) === MEMORY_ON_FOR_NEW_ROOMS, "after the next start's pass, the new room is as set");
		assert(!memoryOn(room.agentId) && oneChatOn(room.agentId), "and a room she turned off stays off");
	});

	// --- Memory off --------------------------------------------------------------------------------------------------

	await row("5 Memory off: a long chat with a typed \"remember this\", every trigger, a quiet spell and a pause call no model and write no note; Add a note still saves hers", async () => {
		const room = makeRoom("memory off");
		await flip(room.agentId, false);
		for (let n = 1; n <= 6; n += 1) {
			said(room, `FACT off-room fact ${n}: the courier is Fenwick. Please remember this.`, 300);
			answered(room, "Noted.");
		}
		const since = model.learnCalls.length;
		for (const trigger of ["mark", "now", "quiet", "pause", "edit", "resume"] as const) learn.requestLearn(room.agentId, room.threadId, trigger);
		learn.learnIfQuiet(room.agentId, room.threadId, later(4 * 60 * 60 * 1000));
		recordChatCall(room.agentId, room.threadId, { provider: CHAT.provider, cost: { cacheWrite: 0 } });
		assert(learnAsPauseBegins(room.agentId, room.threadId, later(10 * 60_000)) === "none", "the pause asks nothing with Memory off");
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === since && !noteTexts(room.agentId).includes("Fenwick"), `with Memory off no model is called and no note written, got ${model.learnCalls.length - since} calls`);
		const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Couriers", text: "Her own note: the courier is Fenwick." });
		assert(added.status === 200 && noteTexts(room.agentId).includes("Her own note: the courier is Fenwick."), `Add a note saves hers with Memory off, got ${added.status} ${JSON.stringify(added.body)}`);
	});

	await row("6 a turn sent while off: every entry it added is marked, and no later learn or search holds its words; on again, only what is said after is learned", async () => {
		const room = makeRoom("turn while off");
		said(room, "FACT before the switch the depot is Bremen.");
		answered(room, "Noted.");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		const branch = () => (room.session as any).getBranch() as Array<{ id: string; timestamp?: string }>;
		const sent = turnAtSend(room.agentId, branch().at(-1)!.id);
		assert(sent.memoryOff, "the turn notes Memory was off as it was sent");
		const ids = [said(room, "CODE-OFF-7731 the vault code, said while off.")];
		readTool(room, "the calendar says CODE-OFF-7731 again");
		ids.push(answered(room, "I see CODE-OFF-7731."));
		await markTurnSentWhileOff(room.agentId, room.sessionFile, sent, branch());
		await markTurnSentWhileOff(room.agentId, room.sessionFile, sent, branch());
		const marks = readMarks(room.sessionFile).learningOff;
		const afterLeaf = branch().slice(branch().findIndex((entry) => entry.id === sent.leafBefore) + 1);
		assert(afterLeaf.length === 4 && afterLeaf.every((entry) => marks.has(entry.id)) && marks.size === 4, `every entry of the turn is marked once: her message, the step, its output and the answer, got ${marks.size}`);
		// A Try again carries on this turn: with her message on the path, and with only its steps left, as a close inside
		// the turn leaves the open part, it is read as sent while off.
		assert(answersMessageSentOff(room.sessionFile, branch() as any), "a Try again on the turn sent while off is read as off");
		assert(answersMessageSentOff(room.sessionFile, afterLeaf.slice(1) as any), "a Try again whose message a close inside the turn moved away is still read as off");
		const on = turnAtSend(room.agentId, branch().at(-1)!.id);
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, true);
		assert(on.memoryOff, "the switch is read as the turn is sent");
		said(room, "FACT after the switch the depot is Bergen.");
		const calls = await learnNow(room);
		assert(calls.length >= 1 && bodiesOf(calls).includes("Bergen"), `on again, what is said after is learned, got ${calls.length} calls`);
		assert(!bodiesOf(calls).includes("CODE-OFF-7731") && !bodiesOf(calls).includes("Bremen"), "neither the turn sent while off nor what came before the switch reaches the learn");
		assert(!noteTexts(room.agentId).includes("CODE-OFF-7731") && found(room.agentId, "CODE-OFF-7731") === 0, "no note holds the code and the room's search can't find it");
		assert(found(room.agentId, "Bergen") > 0, "while it finds what was said after");
		const unmarked = turnAtSend(room.agentId, branch().at(-1)!.id);
		assert(!unmarked.memoryOff, "with Memory on a turn is not marked");
		assert(!answersMessageSentOff(room.sessionFile, branch() as any), "a Try again on a message sent with Memory on is not read as off");
	});

	await row("6b a turn sent while off whose end never came (a kill before its marks): the reader every search and close reads leaves its words out, and the next turn writes its marks before anything is said; what is said after is read and learned", async () => {
		const room = makeRoom("killed off turn");
		said(room, "FACT before the switch the depot is Lyon.");
		answered(room, "Noted.");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		const branch = () => (room.session as any).getBranch() as Array<{ id: string; timestamp?: string }>;
		const readIds = () => new Set(readSessionPathEntries({ getBranch: () => (room.session as any).getBranch(), getSessionFile: () => room.sessionFile }).map((entry) => entry.entryId));
		const sent = turnAtSend(room.agentId, branch().at(-1)!.id);
		await noteTurnAtSend(room.agentId, room.sessionFile, sent, branch());
		const ids = [said(room, "CODE-KILL-4410 the safe code, said while off."), answered(room, "I see CODE-KILL-4410.")];
		// The process dies here: markTurnSentWhileOff never runs. After the restart Memory is turned on again.
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, true);
		assert(readMarks(room.sessionFile).learningOff.size === 0 && fs.existsSync(offTurnFileOf(room.sessionFile)), "the kill left no marks, only the turn's note from before it was sent");
		assert(ids.every((id) => !readIds().has(id)), "the reader leaves the killed turn's entries out");
		const next = turnAtSend(room.agentId, branch().at(-1)!.id);
		await noteTurnAtSend(room.agentId, room.sessionFile, next, branch());
		const marks = readMarks(room.sessionFile).learningOff;
		assert(ids.every((id) => marks.has(id)) && marks.size === 2 && !fs.existsSync(offTurnFileOf(room.sessionFile)), `the next turn marks the killed turn's entries and only those, got ${marks.size}`);
		const riga = said(room, "FACT after the restart the depot moved to Riga.");
		answered(room, "Noted, Riga.");
		assert(readIds().has(riga) && ids.every((id) => !readIds().has(id)), "the reader reads what is said after, and still not the killed turn");
		const after = await learnNow(room);
		assert(bodiesOf(after).includes("Riga") && !bodiesOf(after).includes("CODE-KILL-4410"), "what is said after the killed turn is learned, its words never");
		// A save holding the room's lock (an approval waiting for the room to go quiet): a turn with Memory on and nothing to
		// settle goes without waiting for it; one sent with Memory off waits, since its note must land before it is sent.
		let release!: () => void;
		const held = withRoomSaveLock(room.agentId, () => new Promise<void>((resolve) => { release = resolve; }));
		const order: string[] = [];
		const onTurn = noteTurnAtSend(room.agentId, room.sessionFile, turnAtSend(room.agentId, branch().at(-1)!.id), branch()).then(() => order.push("on turn noted"));
		await flip(room.agentId, false);
		const offTurn = noteTurnAtSend(room.agentId, room.sessionFile, turnAtSend(room.agentId, branch().at(-1)!.id), branch()).then(() => order.push("off turn noted"));
		// Bounded, so a turn that does wait fails the row instead of hanging it.
		await Promise.race([onTurn, new Promise((resolve) => setTimeout(resolve, 2_000))]);
		order.push("save let go");
		release();
		await Promise.all([held, offTurn]);
		assert(order.join(",") === "on turn noted,save let go,off turn noted", `a Memory-on turn never waits on a save; an off turn does, got ${order.join(",")}`);
		fs.rmSync(offTurnFileOf(room.sessionFile), { force: true });
		await flip(room.agentId, true);
	});

	await row("6c a turn sent while off whose end never came, then a scheduled run stopped before its prompt while Memory is still off: the reader every recall, search and close reads still leaves the killed turn's words out", async () => {
		const room = makeRoom("killed then stopped");
		const nantes = said(room, "FACT before the switch the depot is Nantes.");
		answered(room, "Noted.");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await flip(room.agentId, false);
		const branch = () => (room.session as any).getBranch() as Array<{ id: string; timestamp?: string }>;
		const readIds = () => new Set(readSessionPathEntries({ getBranch: () => (room.session as any).getBranch(), getSessionFile: () => room.sessionFile }).map((entry) => entry.entryId));
		await noteTurnAtSend(room.agentId, room.sessionFile, turnAtSend(room.agentId, branch().at(-1)!.id), branch());
		const ids = [said(room, "CODE-STOPPED-7730 the alarm code, said while off."), answered(room, "I see CODE-STOPPED-7730.")];
		// The process dies here. After the restart a scheduled run starts with Memory still off and is stopped before its
		// prompt is sent: it never notes its turn, and as it ends it marks what it added, which is nothing.
		const run = turnAtSend(room.agentId, branch().at(-1)!.id);
		assert(run.memoryOff, "the run is sent with Memory off");
		await markTurnSentWhileOff(room.agentId, room.sessionFile, run, branch());
		const marks = readMarks(room.sessionFile).learningOff;
		assert(ids.every((id) => marks.has(id)) && !fs.existsSync(offTurnFileOf(room.sessionFile)), `the killed turn's entries are marked before its note goes, got ${marks.size} marks`);
		assert(ids.every((id) => !readIds().has(id)) && readIds().has(nantes), "the reader every recall, search and close reads leaves the killed turn's entries out, and reads what came before");
		await flip(room.agentId, true);
	});

	// --- One model ---------------------------------------------------------------------------------------------------

	/** Picks a Memory model for the room as an older version wrote it: the row alone, or marked as picked. */
	const pickedBefore = (agentId: string, marked: boolean) => {
		writeRoomModels(agentId, { memory: { ...OTHER } });
		const file = roomModelsPath(agentId);
		const picks = JSON.parse(fs.readFileSync(file, "utf-8"));
		if (marked) fs.writeFileSync(file, `${JSON.stringify({ ...picks, memoryHers: true }, null, 2)}\n`);
		return file;
	};
	/** Some calls, every one on the chat's account and on its model, CHAT unless the chat moved to another. */
	const onChatAccount = (calls: Array<{ model: string; key: string }>, chat: { model: string } = CHAT) => calls.length > 0 && calls.every((call) => call.model === chat.model && call.key === "synthetic-learning-key");
	/** The open chat moves to another model, as a pick in its model panel does. */
	const chatOn = (room: LearnRoom, lock: { provider: string; model: string }) => {
		const threadFile = path.join(room.dir, "runtime", "threads", `${room.threadId}.json`);
		fs.writeFileSync(threadFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(threadFile, "utf-8")), model: { ...lock } }, null, 2));
	};

	await row("7 a Memory model picked on an older version, on another account: the next learn goes to the chat's model on the chat's account and to no other, and the pick stays as it was", async () => {
		const marks = [false, true];
		for (const marked of marks) {
			const room = makeRoom(`picked before ${marked ? "marked" : "plain"}`);
			const file = pickedBefore(room.agentId, marked);
			const before = fs.readFileSync(file, "utf-8");
			said(room, "FACT the chat's model learns this.");
			const otherBefore = model.otherCalls.length;
			const calls = await learnNow(room);
			assert(onChatAccount(calls) && model.otherCalls.length === otherBefore, `the learn goes to the chat's model on its account, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))}`);
			assert(fs.readFileSync(file, "utf-8") === before, "the pick is left as it was, so an older version finds it");
			writeRoomModels(room.agentId, { conversation: { ...MEMORY } });
			assert(JSON.stringify(JSON.parse(fs.readFileSync(file, "utf-8")).memory) === JSON.stringify(JSON.parse(before).memory), "and a new pick for the room leaves it there too");
		}
		// The default, picked on an older version in Settings, AI setup.
		writeAiDefaults({ memory: { ...OTHER } });
		const defaults = JSON.parse(fs.readFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, "utf-8"));
		fs.writeFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, `${JSON.stringify({ ...defaults, memoryDefaultHers: true }, null, 2)}\n`);
		const follows = makeRoom("picked default");
		said(follows, "FACT the chat's model learns this too.");
		const byDefault = await learnNow(follows);
		assert(onChatAccount(byDefault), `with a picked default, the chat's model on its account, got ${JSON.stringify(byDefault.map((call) => [call.model, call.key]))}`);
	});

	await row("7a a learn an older version left half done on a Memory model picked then goes on with the chat's model, on its account, and a model that is gone never stops it", async () => {
		for (const left of [OTHER, { provider: OTHER.provider, model: "gone-model" }]) {
			const room = makeRoom(`half done on ${left.model}`);
			const fact = `the half done harbour is ${left.model === OTHER.model ? "Bergen" : "Molde"}`;
			said(room, `FACT ${fact}.`);
			await kit.cutInFlight(room, fact);
			const journal = JSON.parse(fs.readFileSync(kit.journalOf(room), "utf-8"));
			fs.writeFileSync(kit.journalOf(room), JSON.stringify({ ...journal, learn: { ...journal.learn, model: { ...left } } }));
			const calls = await learnNow(room, "resume");
			assert(onChatAccount(calls) && noteTexts(room.agentId).includes(fact), `left on ${left.model}: the chat's model finishes it, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))}`);
		}
	});

	await row("7c a Memory model picked on an older version, in a room's file or the app's that can't be read, or a picked default that is no model: the learn goes to the chat's model on its account and to no other, and Memory isn't paused", async () => {
		const learnsOnChat = async (room: LearnRoom, why: string) => {
			const calls = await learnNow(room);
			const shown = (await switchOf(room.agentId)).body;
			assert(onChatAccount(calls) && shown.paused === undefined, `${why}: the chat's model learns on its account and nothing is paused, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))} ${JSON.stringify(shown)}`);
		};
		const room = makeRoom("damaged picks");
		const file = pickedBefore(room.agentId, true);
		said(room, "FACT the damaged room's harbour is Vardo.");
		const whole = fs.readFileSync(file, "utf-8");
		fs.writeFileSync(file, whole.slice(0, -5));
		try {
			await learnsOnChat(room, "the room's file can't be read");
		} finally {
			fs.writeFileSync(file, whole);
		}
		const defaults = fs.readFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, "utf-8");
		try {
			// A default picked in Settings, AI setup, on an older version, in a file that can't be read.
			writeAiDefaults({ memory: { ...OTHER } });
			const picked = fs.readFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, "utf-8");
			const stored = JSON.parse(picked);
			const follows = makeRoom("damaged defaults");
			said(follows, "FACT the damaged default's harbour is Bodo.");
			fs.writeFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, `${JSON.stringify({ ...stored, memoryDefaultHers: true }, null, 2)}`.slice(0, -5));
			await learnsOnChat(follows, "the app's file can't be read");
			// The file reads, but the default marked picked is no model any more.
			const broken = makeRoom("broken marked default");
			said(broken, "FACT the broken default's harbour is Mehamn.");
			fs.writeFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, JSON.stringify({ ...stored, memoryDefaultHers: true, defaults: { ...stored.defaults, memory: { provider: OTHER.provider } } }, null, 2));
			await learnsOnChat(broken, "the picked default is no model");
		} finally {
			// The later rows read the app's file as it was.
			fs.writeFileSync(PERSISTENT_AGENT_AI_PROFILE_FILE, defaults);
		}
	});

	/** A learn cut with its first part finished and the rest one part too large for the chat's model, its paid tries as given. */
	const cutTooLarge = async (name: string, tries: object = {}) => {
		const room = makeRoom(name);
		for (const place of ["Tromso", "Hamar", "Voss"]) said(room, `FACT the large harbour is ${place}.`, 450);
		await kit.cutInFlight(room, "Hamar");
		const journal = JSON.parse(fs.readFileSync(kit.journalOf(room), "utf-8"));
		const [first, ...left] = journal.learn.parts as Array<{ entryIds: string[]; state: string }>;
		assert(first.state === "done" && left.length === 2 && left.every((part) => part.state === "waiting"), `one part finished and two left, got ${JSON.stringify([first, ...left].map((part) => part.state))}`);
		const large = { ...left[0], entryIds: left.flatMap((part) => part.entryIds), ...tries };
		fs.writeFileSync(kit.journalOf(room), JSON.stringify({ ...journal, learn: { ...journal.learn, model: { ...OTHER }, parts: [first, large] } }));
		return room;
	};

	await row("7a2 a half done learn whose next part is too large for the chat's model goes on at the start in parts that fit, and a finished part is never paid again", async () => {
		const room = await cutTooLarge("half done too large");
		const calls = await learnNow(room, "resume");
		const notes = noteTexts(room.agentId);
		// Its last messages may stand short above the part left, so "he" has a name there (learn-just-before.ts): not to be learned again.
		const toLearn = calls.map((call) => call.prompt.replace(/## Just before\n[\s\S]*?(?=\n## )/, "")).join("\n");
		assert(onChatAccount(calls) && calls.length === 2 && toLearn.includes("FACT the large harbour is Hamar") && !toLearn.includes("FACT the large harbour is Tromso"), `the part left goes in two calls and the finished one in none, got ${calls.length} calls`);
		assert(["Tromso", "Hamar", "Voss"].every((place) => notes.includes(place)), `every fact is noted, got ${notes}`);
	});

	await row("7a3 a part whose half tries have begun is never cut again: a half not yet tried buys its one call, whatever the other did, and one whose halves were both tried buys none", async () => {
		const room = await cutTooLarge("first half failed", { tries: 2, halfTries: [1, 0], halfOps: [null, null] });
		const calls = await learnNow(room, "resume");
		assert(calls.length === 1 && bodiesOf(calls).includes("FACT the large harbour is Voss") && !bodiesOf(calls).includes("FACT the large harbour is Hamar") && noteTexts(room.agentId).includes("Tromso"), `one call, for the half not yet tried, and what was finished is saved, got ${calls.length} calls and ${noteTexts(room.agentId)}`);
		const spent = await cutTooLarge("tries ran out", { tries: 2, halfTries: [1, 1], halfOps: [null, null] });
		const none = await learnNow(spent, "resume");
		assert(none.length === 0 && noteTexts(spent.agentId).includes("Tromso"), `no call more, and what was finished is saved, got ${none.length} calls and ${noteTexts(spent.agentId)}`);
	});

	await row("7b at the chat's own mark, below a picked Memory model's, the chat's model learns", async () => {
		const room = makeRoom("wider memory model");
		pickedBefore(room.agentId, true);
		const { numbersOfSession } = await import("../src/room-session-settings.js");
		const { chatInView } = await import("../src/room-shortening-numbers.js");
		const mark = numbersOfSession(sessionOf(room) as any)!.mark;
		said(room, "FACT the wider room's harbour is Narvik.");
		assert((await learnNow(room, "mark")).length === 0, "below the chat's mark, no learn at the mark");
		for (let n = 1; chatInView(sessionOf(room).messages) < mark; n += 1) {
			assert(n < 60, "the chat never reached the mark");
			said(room, `FACT wider message ${n} names Bodo.`, 300);
			answered(room, "Noted.");
		}
		const calls = await learnNow(room, "mark");
		assert(onChatAccount(calls) && bodiesOf(calls).includes("Narvik"), `at the chat's mark its own model learns, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))}`);
	});

	await row("7h a room asked by another answers on its own chat's model and account, never a Memory model picked before; with no open chat, on the room's own pick", async () => {
		const asked = makeRoom("asked room");
		pickedBefore(asked.agentId, true);
		said(asked, "FACT the asked room's harbour is Tromso.");
		await learnNow(asked);
		const ask = async () => {
			const before = model.otherCalls.length;
			const answer = await send("POST", `/api/persistent-agents/${asked.agentId}/consult`, { question: "Which harbour?" });
			return { answer, calls: model.otherCalls.slice(before) };
		};
		const open = await ask();
		assert(open.answer.status === 200 && onChatAccount(open.calls), `asked, its chat's model answers, got ${open.answer.status} ${JSON.stringify(open.calls)} ${JSON.stringify(open.answer.body).slice(0, 300)}`);
		writeRoomModels(asked.agentId, { conversation: { ...MEMORY } });
		const still = await ask();
		assert(onChatAccount(still.calls), `a pick for the next chat leaves the open one's model answering, got ${JSON.stringify(still.calls)}`);
		pa.writePersistentAgentRuntimeState(asked.agentId, { state: "idle", activeThreadId: null } as any);
		const idle = await ask();
		assert(idle.answer.status === 200 && idle.calls.length === 1 && idle.calls[0].model === MEMORY.model, `with no open chat, the room's own pick answers, got ${JSON.stringify(idle.calls)}`);
	});

	await row("7i when the chat's model can't make notes the switch says so and nothing is learned: signed out, gone, or too small", async () => {
		const room = makeRoom("chat model stops");
		said(room, "FACT the paused room's harbour is Alta.");
		assert((await switchOf(room.agentId)).body.paused === undefined, "the chat's model can run, so nothing is paused");
		const auth = path.join(agentDir, "auth.json");
		const keys = fs.readFileSync(auth, "utf-8");
		const only = (held: string) => JSON.stringify({ [held]: JSON.parse(keys)[held] });
		const onModel = (id: string) => chatOn(room, { ...CHAT, model: id });
		const paused = async (why: string, fix: string) => {
			const shown = (await switchOf(room.agentId)).body.paused;
			const calls = await learnNow(room);
			assert(shown === fix && calls.length === 0, `${why}: the switch says ${fix} and nothing is learned, got ${shown} and ${calls.map((call) => call.model)}`);
		};
		try {
			fs.writeFileSync(auth, only(OTHER.provider));
			await paused("signed out", "sign-in");
			fs.writeFileSync(auth, keys);
			onModel("gone-model");
			await paused("gone", "choose-model");
			onModel(TINY.model);
			await paused("too small", "choose-model");
		} finally {
			fs.writeFileSync(auth, keys);
			onModel(CHAT.model);
		}
		assert((await learnNow(room)).length === 1, "able to run again, the chat's model learns it");
	});

	await row("7d a learn cut on the chat's model, then a Memory model is picked as an older version did and the chat moves to another model: the learn goes on with the chat's new model, never the old one or the pick", async () => {
		const room = makeRoom("cut then moved");
		said(room, "FACT the cut room's harbour is Tromso.");
		await cutInFlight(room, "Tromso");
		assert(cutLearnOf(room)?.model?.model === CHAT.model, "the cut learn waits on the chat's model");
		pickedBefore(room.agentId, true);
		chatOn(room, MEMORY);
		assert((await switchOf(room.agentId)).body.paused === undefined, "the chat's new model can make notes, so nothing is paused");
		const otherBefore = model.otherCalls.length;
		for (const trigger of ["resume", "now"] as const) {
			const calls = await learnNow(room, trigger);
			assert(calls.every((call) => call.model === MEMORY.model && call.key === "synthetic-learning-key"), `on "${trigger}" every learn call goes to the chat's new model on its account, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))}`);
		}
		assert(model.otherCalls.length === otherBefore && noteTexts(room.agentId).includes("Tromso") && !cutLearnOf(room), "the chat's new model learned what the cut learn held, nothing else was asked, and nothing waits");
	});

	await row("7e a learn an older version left cut on a Memory model that only the Memory list offers goes on with the chat's model at the next start", async () => {
		const profile = path.join(appDir, "openai-compatible-ai-profile.json");
		const whole = fs.readFileSync(profile, "utf-8");
		// The Memory model is the gateway's maintenance model alone, not one a chat can run on.
		fs.writeFileSync(profile, JSON.stringify({ ...JSON.parse(whole), roomModels: [{ modelId: CHAT.model }] }, null, 2));
		try {
			const room = makeRoom("memory list only");
			writeRoomModels(room.agentId, { memory: { ...MEMORY } });
			said(room, "FACT the memory-list room's harbour is Alta.");
			await cutInFlight(room, "Alta");
			const journal = JSON.parse(fs.readFileSync(kit.journalOf(room), "utf-8"));
			fs.writeFileSync(kit.journalOf(room), JSON.stringify({ ...journal, learn: { ...journal.learn, model: { ...MEMORY } } }));
			const calls = await learnNow(room, "resume");
			assert(onChatAccount(calls), `the start goes on with the chat's model on its account, got ${JSON.stringify(calls.map((call) => [call.model, call.key]))}`);
			assert(noteTexts(room.agentId).includes("Alta") && !cutLearnOf(room), "it saved what it learned, and nothing waits");
		} finally {
			fs.writeFileSync(profile, whole);
		}
	});

	await row("7f the chat moves to another model while a learn's first part is out: no later part goes to the old model, the part it answered isn't sent again, and a Memory model picked before is never asked", async () => {
		const room = makeRoom("picked mid-learn");
		said(room, "FACT part one names Hammerfest.", 450);
		answered(room, "Hammerfest noted.");
		said(room, "FACT part two names Kirkenes.", 450);
		const since = model.learnCalls.length;
		model.holdIf = (call) => call.prompt.includes("Hammerfest");
		learn.requestLearn(room.agentId, room.threadId, "now");
		for (const until = Date.now() + 60_000; model.held.length === 0; await new Promise((resolve) => setTimeout(resolve, 10))) {
			if (Date.now() > until) throw new Error("the learn's first part never went out");
		}
		const first = model.learnCalls.slice(since);
		assert(first.length === 1 && first[0].model === CHAT.model && !first[0].prompt.includes("Kirkenes"), `the learn's first part alone goes out, on the chat's model, got ${first.map((call) => call.model)}`);
		pickedBefore(room.agentId, true);
		chatOn(room, MEMORY);
		model.letHeldGo();
		await learn.learnsSettledForTests();
		const after = model.learnCalls.slice(since + 1);
		assert(onChatAccount(after, MEMORY), `every call after the move goes to the chat's new model on its account, got ${JSON.stringify(after.map((call) => [call.model, call.key]))}`);
		const chatRead = after.map(chatOf).join("\n");
		assert(!chatRead.includes("Hammerfest") && chatRead.includes("Kirkenes"), "the new model reads only the chat still waiting, never the part answered (its note is among the notes the learn is shown)");
		assert(noteTexts(room.agentId).includes("Hammerfest") && noteTexts(room.agentId).includes("Kirkenes") && !cutLearnOf(room), "the learn saved both parts, and nothing waits");
	});

	await row("7g a learn cut with its second part waiting, then the model changes: the part answered is never sent again, and a waiting part the new model's window can't hold is cut to fit", async () => {
		const room = makeRoom("cut after a part");
		said(room, "FACT part one names Vadso.", 450);
		answered(room, "Vadso noted.");
		said(room, "FACT part two names Honningsvag.", 450);
		await cutInFlight(room, "Honningsvag");
		const cut = cutLearnOf(room);
		assert(cut?.model?.model === CHAT.model && cut.parts.length === 2 && cut.parts[0].state === "done" && cut.parts[1].state === "waiting", `the cut learn waits on its second part, on the chat's model, got ${JSON.stringify(cut?.parts?.map((part: { state: string }) => part.state))}`);
		chatOn(room, MEMORY);
		const calls = await learnNow(room, "resume");
		assert(calls.length === 1 && onChatAccount(calls, MEMORY) && !chatOf(calls[0]).includes("Vadso") && chatOf(calls[0]).includes("Honningsvag"), `only the waiting part's chat goes, to the chat's new model, got ${calls.map((call) => `${call.model}:${chatOf(call).includes("Vadso")}`)}`);
		assert(noteTexts(room.agentId).includes("Vadso") && noteTexts(room.agentId).includes("Honningsvag") && !cutLearnOf(room), "both parts saved, and nothing waits");

		// From a wider model back to the first: a waiting part too big for its window is read in pieces.
		const wide = makeRoom("cut on the wider model");
		chatOn(wide, MEMORY);
		said(wide, `FACT the wide message names Batsfjord. ${FILLER.repeat(680)}FACT the wide message names Berlevag.`);
		await cutInFlight(wide, "Berlevag");
		const whole = cutLearnOf(wide)?.parts;
		assert(whole?.length === 1 && !whole[0].piece, `the wider model reads the message whole, in one part, got ${JSON.stringify(whole?.map((part: { piece?: unknown }) => part.piece ?? "whole"))}`);
		chatOn(wide, CHAT);
		const back = await learnNow(wide, "resume");
		assert(back.length >= 2 && onChatAccount(back), `the chat's model reads the waiting part in pieces, got ${back.map((call) => call.model)}`);
		assert(noteTexts(wide.agentId).includes("Batsfjord") && noteTexts(wide.agentId).includes("Berlevag") && !cutLearnOf(wide), "both saved, and nothing waits");
	});

	// --- The update and forward only ---------------------------------------------------------------------------------

	await row("8 the update: one chat, the saved conversations its earlier parts oldest first, every file byte for byte, search finds the oldest's words, the waiting pages stay in the start text, Memory on", async () => {
		const { room, codes, earlier } = roomFromBefore("update");
		const l1b = path.join(room.dir, "L1b", "current.md");
		const pages = [waitingPage("RC-0001", "The spring order"), waitingPage("RC-0002", "The supplier review")];
		const notes = fs.readFileSync(l1b, "utf-8");
		const heading = /^##\s+Recent Context\s*$/m.exec(notes)!;
		fs.writeFileSync(l1b, `${notes.slice(0, heading.index + heading[0].length)}\n\n${pages.join("\n")}${notes.slice(heading.index + heading[0].length)}`);
		const beforeFiles = hashes(room.dir);
		assert(!memoryOn(room.agentId) && !oneChatOn(room.agentId), "before the update: Memory reads off and the room is not one chat");
		assert(await runMemoryUpdate(room.agentId) === "done", "the update runs");
		assert(oneChatOn(room.agentId) && memoryOn(room.agentId), "after it: one chat, Memory on");
		assert(JSON.stringify(adoptedOrder(room)) === JSON.stringify(earlier), `the saved conversations are earlier parts, oldest first, got ${JSON.stringify(adoptedOrder(room))}`);
		const afterFiles = hashes(room.dir);
		const changed = [...beforeFiles].filter(([file, hash]) => afterFiles.get(file) !== hash).map(([file]) => file);
		assert(changed.length === 0, `every file the room had is byte for byte as before, changed: ${changed.join(", ")}`);
		assert(chatsFound(room.agentId, codes.earlier[0]!) > 0, "search finds a word from the oldest conversation");
		const start = buildPersistentAgentBootContext({ agentId: room.agentId, conversationId: room.threadId, sessionId: null, model: CHAT as any }).systemPrompt;
		assert(pages.every((page) => start.includes(page.trim())), "the start text still holds each waiting page, byte for byte");
		const from = learnsFrom(room.agentId);
		assert(from?.conversationId === room.threadId && from.entryId === (room.session as any).getBranch().at(-1).id, `learning starts after the open conversation's newest entry, got ${JSON.stringify(from)}`);
		assert(await runMemoryUpdate(room.agentId) === "done" && adoptedOrder(room).length === 3, "run again, it changes nothing");
	});

	await row("8b an item of the open chat whose id an earlier conversation also has stays: in every save from the page after the update, and through a close", async () => {
		const { room, earlier } = roomFromBefore("shared ids");
		// A tool step is named after the provider's call id, which a provider may give again in another chat.
		const step = (words: string) => ({ kind: "tool", id: "tool-call_0", name: "calendar", args: { query: words }, status: "ok" });
		const record = path.join(room.dir, "runtime", "threads", `${earlier[0]}.json`);
		const saved = JSON.parse(fs.readFileSync(record, "utf-8"));
		fs.writeFileSync(record, JSON.stringify({ ...saved, items: [...saved.items, step("the earlier chat's step")] }, null, 2));
		for (const n of [1, 2, 3]) { said(room, `Open message ${n}.`); answered(room, `Open answer ${n}.`); }
		const open = threadOf(room.agentId, room.threadId);
		const items = [{ kind: "user", id: "u_saved_1", text: "Open message 1." }, step("the open chat's step"), { kind: "assistant", id: "a_open_1", text: "Open answer 1.", streaming: false }, { kind: "user", id: "u_open_2", text: "Open message 2." }, { kind: "assistant", id: "a_open_2", text: "Open answer 2.", streaming: false }];
		pa.writePersistentAgentThread(room.agentId, room.threadId, { state: open.state, origin: open.origin, model: open.model, items } as any, { allowInactiveProfileModel: true } as any);
		const idsOf = (list: readonly unknown[]) => list.map((item) => (item as { id: string }).id);
		const liveIds = () => idsOf(threadOf(room.agentId, room.threadId).items);
		const pageSaves = async () => {
			const answer = await send("PUT", `/api/persistent-agents/${room.agentId}/threads/${room.threadId}`, { state: "active", origin: "home", items });
			assert(answer.status === 200, `the page's save is taken, got ${answer.status} ${JSON.stringify(answer.body)}`);
		};
		const ids = idsOf(items);
		assert(await runMemoryUpdate(room.agentId) === "done" && adoptedOrder(room)[0] === earlier[0], "the update runs, and the saved conversation is an earlier part");
		await pageSaves();
		assert(JSON.stringify(liveIds()) === JSON.stringify(ids), `the open chat keeps every item, got ${liveIds()}`);
		assert(idsOf(readClosedSegment(closedSegmentFiles(room.dir, room.threadId)[0]!)!.items).includes("tool-call_0"), "and the earlier part keeps its own");

		// The room shortened its chat, keeping her newest message: what came before it can close.
		const newest = said(room, "Open message 4.");
		answered(room, "Open answer 4.");
		(room.session as any).appendCompaction("The open chat so far.", newest, 1_000);
		assert(await withRoomSaveLock(room.agentId, () => closeLiveSegmentLocked(room.agentId, room.threadId, { reason: "shortening" })), "a part of the open chat closes");
		const own = closedSegmentFiles(room.dir, room.threadId).map((file) => readClosedSegment(file)!).filter((segment) => !segment.adopted).flatMap((segment) => idsOf(segment.items));
		assert(own.length > 0 && JSON.stringify([...own, ...liveIds()]) === JSON.stringify(ids), `the close loses no item: ${own} closed, ${liveIds()} live`);
		// A page held open across the close still sends them all: what the chat's own part holds doesn't come back.
		const live = liveIds();
		await pageSaves();
		assert(JSON.stringify(liveIds()) === JSON.stringify(live), `what the open chat's own part holds stays there, got ${liveIds()}`);
	});

	await row("8c a room last left after \"Save to memory\" opens with its old chats in view before anything is said, each under its day, and keeps them after the first message", async () => {
		const { room, codes, earlier } = roomFromBefore("left after save");
		sentItem(room.agentId, room.threadId, `the open chat holds ${codes.open}`);
		savedAndLeft(room);
		for (const [n, id] of [...earlier, room.threadId].entries()) beganOn(room, id, 10 + n);
		assert(await runMemoryUpdate(room.agentId) === "waiting", "the start's pass finds no open conversation");
		// The page opens the room: it makes a conversation and asks at once what came before.
		const fresh = `${room.threadId}_fresh`;
		openThread(room.agentId, fresh);
		beganOn(room, fresh, 14);
		const opened = await shownAbove(room.agentId, fresh);
		const order = [...codes.earlier, codes.open].map((code) => opened.texts.findIndex((text) => text.includes(code)));
		assert(order.every((at, n) => at >= 0 && (n === 0 || at > order[n - 1]!)), `every old chat is there, oldest first, got ${JSON.stringify(opened.texts)}`);
		// Each conversation's day stands right above its first words, and the open one's below the last of them.
		const days = [/^Monday,? 10 August 2026$/, /^Tuesday,? 11 August 2026$/, /^Wednesday,? 12 August 2026$/, /^Thursday,? 13 August 2026$/];
		for (const [n, day] of days.entries()) assert(day.test(opened.texts[order[n]! - 1]!), `its day stands above conversation ${n + 1}, got "${opened.texts[order[n]! - 1]}"`);
		assert(/^Friday,? 14 August 2026$/.test(opened.texts.at(-1)!), `the open chat's day stands below the last earlier one, got "${opened.texts.at(-1)}"`);
		sentItem(room.agentId, fresh, "The first message after the update.");
		assert(JSON.stringify((await shownAbove(room.agentId, fresh)).texts) === JSON.stringify(opened.texts), "after the first message they are all still there");
	});

	await row("8d the update, the release before with a new conversation, then the update again: every chat is there, the new one too, in order, none twice", async () => {
		const { room, codes } = roomFromBefore("there and back");
		sentItem(room.agentId, room.threadId, `the open chat holds ${codes.open}`);
		await runMemoryUpdate(room.agentId);
		// The release before knows no parts: it saves the open chat and opens another, then that one too.
		savedAndLeft(room);
		const between = { ...room, threadId: `${room.threadId}_between` };
		said(openThread(room.agentId, between.threadId), "said in the release before: CODE-BETWEEN");
		beganOn(room, room.threadId, 13);
		beganOn(room, between.threadId, 14);
		sentItem(room.agentId, between.threadId, "said in the release before: CODE-BETWEEN");
		savedAndLeft(between);
		const now = `${room.threadId}_now`;
		said(openThread(room.agentId, now), "FACT the chat the release before left open holds CODE-LEFT-OPEN.");
		const { texts } = await shownAbove(room.agentId, now);
		const order = [...codes.earlier, codes.open, "CODE-BETWEEN"].map((code) => texts.flatMap((text, at) => (text.includes(code) ? [at] : [])));
		assert(order.every((at, n) => at.length === 1 && (n === 0 || at[0]! > order[n - 1]![0]!)), `each chat once, in order, got ${JSON.stringify(texts)}`);
		assert([...codes.earlier, codes.open].every((code) => chatsFound(room.agentId, code) === 1), `search finds each once, got ${[...codes.earlier, codes.open].map((code) => chatsFound(room.agentId, code))}`);
		// The chat open now is learned from where its assistant's view began, at her first message in it; no closed one is.
		const open = { agentId: room.agentId, threadId: now, session: pa.openPersistentAgentPiSessionManager(room.agentId, threadOf(room.agentId, now).runtime as any, threadCwd) as any };
		said(open, "FACT the first message since holds CODE-SINCE.");
		answered(open, "Noted.");
		const reads = [...await learnNow(open, "mark"), ...await learnNow(open, "now")].map(chatOf).join("\n");
		assert(reads.split("CODE-LEFT-OPEN").length === 2 && reads.split("CODE-SINCE").length === 2 && [...codes.earlier, codes.open, "CODE-BETWEEN"].every((code) => !reads.includes(code)), `what the open chat held at this update is read once, and what she says now; the closed chats never, got ${reads.slice(0, 600)}`);
	});

	await row("8f the release before forgot the updated chat whole, and opened another: the update gives the new one the earlier chats, before any sweep of the forgotten one", async () => {
		const { room, codes, earlier } = roomFromBefore("forgot updated");
		await runMemoryUpdate(room.agentId);
		const file = path.join(room.dir, "runtime", "threads", `${room.threadId}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), state: "closed", closedReason: "memento", items: [] }, null, 2));
		const next = `${room.threadId}_next`;
		openThread(room.agentId, next);
		assert(await runMemoryUpdate(room.agentId) === "done", "the update is done for the new chat");
		assert(JSON.stringify(adoptedOrder({ ...room, threadId: next })) === JSON.stringify(earlier), `the new chat has all three, in order, got ${JSON.stringify(adoptedOrder({ ...room, threadId: next }))}`);
		const { texts } = await shownAbove(room.agentId, next);
		assert(codes.earlier.every((code) => texts.some((text) => text.includes(code))) && !texts.some((text) => text.includes(codes.open)), "they show above it, the forgotten chat not");
		assert(codes.earlier.every((code) => chatsFound(room.agentId, code) === 1), "and search finds each once");
	});

	await row("8h the release before threw away the empty chat the update had filled: the next one has every earlier chat", async () => {
		const { room, codes } = roomFromBefore("thrown away");
		sentItem(room.agentId, room.threadId, `the open chat holds ${codes.open}`);
		savedAndLeft(room);
		const empty = `${room.threadId}_empty`;
		openThread(room.agentId, empty);
		assert((await shownAbove(room.agentId, empty)).texts.length > 0, "the empty chat had them");
		fs.rmSync(path.join(room.dir, "runtime", "threads", `${empty}.json`));
		pa.writePersistentAgentRuntimeState(room.agentId, { state: "idle" } as any);
		const next = `${room.threadId}_next`;
		openThread(room.agentId, next);
		const { texts } = await shownAbove(room.agentId, next);
		const all = [...codes.earlier, codes.open];
		assert(all.every((code) => texts.filter((text) => text.includes(code)).length === 1), `each is above the next chat, once, got ${JSON.stringify(texts)}`);
		assert(all.every((code) => chatsFound(room.agentId, code) === 1), `and search finds each once, got ${all.map((code) => chatsFound(room.agentId, code))}`);
	});

	await row("8g back from the release before, a scheduled run ends before the update is done: it closes no part of the open chat yet, so every earlier chat still comes above it", async () => {
		const { room, codes } = roomFromBefore("run before update");
		sentItem(room.agentId, room.threadId, `the open chat holds ${codes.open}`);
		await runMemoryUpdate(room.agentId);
		savedAndLeft(room);
		const now = `${room.threadId}_now`;
		const open = openThread(room.agentId, now);
		said(open, "said in the release before");
		answered(open, "Yes.");
		const kept = said(open, "and its newest message");
		answered(open, "Yes.");
		(open.session as any).appendCompaction("The release before shortened it.", kept, 1_000);
		const closeOwed = () => withRoomSaveLock(room.agentId, () => closeOwedLocked(room.agentId, now, { storage: true }));
		assert(await closeOwed() === null, "the run's end closes nothing yet");
		const { texts } = await shownAbove(room.agentId, now);
		assert([...codes.earlier, codes.open].every((code) => texts.some((text) => text.includes(code))), `every earlier chat is above it, got ${JSON.stringify(texts)}`);
		assert(await closeOwed(), "then the close it owes goes");
	});

	await row("8i the same in a room made on this release, whose record names no chat", async () => {
		const { room, codes } = roomFromBefore("made here");
		prepareNewRoomMemory(room.agentId, new Date(Date.now() - 60_000));
		const kept = said(room, "its newest message");
		answered(room, "Yes.");
		(room.session as any).appendCompaction("The release before shortened it.", kept, 1_000);
		const closeOwed = () => withRoomSaveLock(room.agentId, () => closeOwedLocked(room.agentId, room.threadId, { storage: true }));
		assert(await closeOwed() === null, "the run's end closes nothing yet");
		const { texts } = await shownAbove(room.agentId, room.threadId);
		assert(codes.earlier.every((code) => texts.some((text) => text.includes(code))), `every earlier chat is above it, got ${JSON.stringify(texts)}`);
		assert(await closeOwed(), "then the close it owes goes");
	});

	await row("8e a conversation whose file is too large or damaged stays where it is, the others are adopted, and the room opens", async () => {
		const { room, codes, earlier } = roomFromBefore("too large");
		const fileOf = (id: string) => path.join(room.dir, (threadOf(room.agentId, id).runtime as { sessionFileRelPath: string }).sessionFileRelPath);
		const large = fileOf(earlier[0]!);
		const damaged = fileOf(earlier[1]!);
		const size = 600 * 1024 * 1024;
		fs.truncateSync(large, size);
		fs.writeFileSync(damaged, "not a conversation\n");
		try {
			assert(await runMemoryUpdate(room.agentId) === "done", "the update is done");
			assert(JSON.stringify(adoptedOrder(room)) === JSON.stringify([earlier[2]]), `only the readable one is adopted, got ${JSON.stringify(adoptedOrder(room))}`);
			assert(fs.statSync(large).size === size && fs.readFileSync(damaged, "utf-8") === "not a conversation\n" && threadOf(room.agentId, earlier[0]!) && threadOf(room.agentId, earlier[1]!), "the other two stay where they are");
			const { texts } = await shownAbove(room.agentId, room.threadId);
			assert(texts.some((text) => text.includes(codes.earlier[2]!)), "the room opens with the readable one above");
		} finally {
			// Every later look through the home reads whole files.
			fs.rmSync(large, { force: true });
		}
	});

	await row("9 the chat from before is learned after her first own message, once, and never earlier: not at the update, a start, an opening or a scheduled run; an adopted part never is", async () => {
		const { room, codes } = roomFromBefore("forward");
		await runMemoryUpdate(room.agentId);
		const before = (room.session as any).getBranch().map((entry: { id: string }) => entry.id) as string[];
		const firstCalls = model.learnCalls.length;
		assert((await learnNow(room, "mark")).length === 0 && learn.unlearnedTokens(room.agentId, room.threadId) === 0, "nothing said since the update: no learn, nothing counted");
		await shownAbove(room.agentId, room.threadId);
		await runMemoryUpdatePass();
		markScheduledPrompt(room.session as any);
		said(room, "Scheduled: what is on today?");
		answered(room, "The scheduled answer says the harbour opens at nine.");
		for (const trigger of ["mark", "now", "pause"] as const) await learnNow(room, trigger);
		const old = [codes.open, ...codes.earlier];
		assert(old.every((code) => !bodiesOf(model.learnCalls.slice(firstCalls)).includes(code)), "a scheduled run reads nothing from before");

		said(room, "FACT after the update the harbour is Tromso.");
		answered(room, "Noted.");
		const first = await learnNow(room, "mark");
		assert(bodiesOf(first).includes(codes.open) && !first.some((call) => chatOf(call).includes("Tromso")), "after her first own message the learn at the turn's end reads the chat from before, below the mark, and nothing else");
		assert(noteTexts(room.agentId).includes(codes.open), "and the room makes a note from it");
		const learned = readLearnedEntries(room.sessionFile);
		const words = (room.session as any).getBranch().filter((entry: { id: string; type: string }) => before.includes(entry.id) && entry.type === "message");
		assert(words.every((entry: { id: string }) => learned.has(entry.id)) && cutIsLearned(room.sessionFile, words), "it is marked learned");
		assert(before.every((id) => !readMarks(room.sessionFile).learningOff.has(id)), "nor is it marked kept out: recall still finds it");
		const paid = model.learnCalls.length;
		said(room, "FACT after the update the ferry is Fjordvarpa.", 200);
		answered(room, "Noted.");
		learn.learnIfQuiet(room.agentId, room.threadId, later(4 * 60 * 60 * 1000));
		await learn.learnsSettledForTests();
		await learnNow(room, "now");
		const after = bodiesOf(model.learnCalls.slice(paid).map((call) => ({ ...call, body: chatOf(call) })));
		assert(after.includes("Tromso") && after.includes("Fjordvarpa") && !after.includes(codes.open), "the chat from before is read once: later learns read only what is new");
		const chats = model.learnCalls.slice(firstCalls).map(chatOf).join("\n");
		assert(codes.earlier.every((code) => !chats.includes(code)), "no learn reads an adopted part");
	});

	await row("9b a used-up plan at her first message: the chat from before waits, and a later message's learn reads it", async () => {
		const { room, codes } = roomFromBefore("spent plan");
		await runMemoryUpdate(room.agentId);
		said(room, "FACT the first message after the update names Bodo.");
		answered(room, "Noted.");
		model.refuseWith = 402;
		try {
			await learnNow(room, "mark");
		} finally {
			model.refuseWith = null;
		}
		assert(!noteTexts(room.agentId).includes(codes.open), "with the plan used up nothing is noted");
		said(room, "A later message.");
		answered(room, "Yes.");
		await learnNow(room, "mark");
		assert(noteTexts(room.agentId).includes(codes.open), "the later message's learn makes the notes");
	});

	// Her settings as they stand while the learn's model is gone, and when the model's address answers nobody.
	const settingsNow = { agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 32_000 }, { id: MEMORY.model, contextWindow: 128_000 }], memoryModel: MEMORY.model };
	for (const [name, label, away] of [
		["9f no model at her first message", "no model", () => writeLearnModelSettings({ ...settingsNow, models: [{ id: "another-model", contextWindow: 32_000 }], memoryModel: "another-model" })],
		["9g no connection at her first message", "no connection", async () => writeLearnModelSettings({ ...settingsNow, url: `http://127.0.0.1:${await freePort()}/v1` })],
	] as const) {
		await row(`${name}: nothing is asked of a model or noted, the chat from before waits, and a later message's learn reads it`, async () => {
			const { room, codes } = roomFromBefore(label);
			await runMemoryUpdate(room.agentId);
			said(room, "FACT the first message after the update names Narvik.");
			answered(room, "Noted.");
			const asked = model.learnCalls.length;
			await away();
			try {
				await learnNow(room, "mark");
			} finally {
				writeLearnModelSettings(settingsNow);
			}
			assert(model.learnCalls.length === asked && !noteTexts(room.agentId).includes(codes.open), `${label}: nothing reaches the model and nothing is noted`);
			said(room, "A later message.");
			answered(room, "Yes.");
			const reads = bodiesOf(await learnNow(room, "mark"));
			assert(reads.includes(codes.open) && noteTexts(room.agentId).includes(codes.open), `${label}: the later message's learn reads the chat from before and makes the notes`);
			said(room, "One more message.");
			answered(room, "Yes.");
			assert(!(await learnNow(room, "now")).map(chatOf).join("\n").includes(codes.open), `${label}: it is read once`);
		});
	}

	await row("9c Memory off before her first message: nothing from before is ever read; on again, the room learns only from then on", async () => {
		const { room, codes } = roomFromBefore("off first");
		await runMemoryUpdate(room.agentId);
		const since = model.learnCalls.length;
		await flip(room.agentId, false);
		said(room, "A message sent while Memory is off.");
		answered(room, "Yes.");
		await learnNow(room, "now");
		assert(model.learnCalls.length === since, "Memory off: no learn");
		await flip(room.agentId, true);
		await new Promise((resolve) => setTimeout(resolve, 5));
		said(room, "FACT after switching it on the town is Alta.");
		answered(room, "Noted.");
		const reads = bodiesOf(await learnNow(room, "now"));
		assert(reads.includes("Alta") && !reads.includes(codes.open) && !noteTexts(room.agentId).includes(codes.open), "on again: only what is said since is learned");
	});

	await row("9d a chat the release before had shortened: its summary becomes one more saved summary after her first message, once, and only what the assistant still read is learned", async () => {
		const { room, codes } = roomFromBefore("shortened");
		const kept = said(room, "FACT the part still in view holds CODE-STILL-READ.");
		answered(room, "Noted.");
		(room.session as any).appendCompaction("## Goal\nThe summary names CODE-SUMMARY.", kept, 1_000);
		await runMemoryUpdate(room.agentId);
		const notes = () => fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
		await learnNow(room, "now");
		assert(!notes().includes("CODE-SUMMARY"), "before her first message no summary is saved");
		const waiting = savedPagesStaying(room.agentId, room.threadId);
		said(room, "The first message after the update.");
		answered(room, "Yes.");
		const reads = bodiesOf((await learnNow(room, "mark")).map((call) => ({ ...call, body: chatOf(call) })));
		assert(reads.includes("CODE-STILL-READ") && !reads.includes(codes.open), "the learn reads the part the assistant still read, not what the summary stands for");
		assert(notes().split("CODE-SUMMARY").length === 2 && savedPagesStaying(room.agentId, room.threadId) === waiting + 1, "the summary is one more saved summary of this chat");
		assert(!/^## Goal/m.test(notes()) && buildPersistentAgentBootContext({ agentId: room.agentId, conversationId: room.threadId, sessionId: null, model: CHAT as any }).systemPrompt.includes("CODE-SUMMARY"), "its headings never become sections of the notes, and the start text holds it");
		said(room, "The second message.");
		answered(room, "Yes.");
		await learnNow(room, "now");
		assert(notes().split("CODE-SUMMARY").length === 2, "it is saved once");
	});

	await row("9e the chat shortened before the chat from before is learned, by a used-up plan or in her first turn itself: the learn still reads all the assistant read at the update, with that day's summary, once", async () => {
		for (const how of ["plan used up", "first turn"]) {
			const { room, codes } = roomFromBefore(`cut ${how}`);
			const inView = said(room, "FACT the part still in view holds CODE-IN-VIEW.");
			answered(room, "Noted.");
			(room.session as any).appendCompaction("The summary of then names CODE-OF-THEN.", inView, 1_000);
			const tail = said(room, "FACT the last words before the update hold CODE-TAIL.");
			answered(room, "Noted.");
			await runMemoryUpdate(room.agentId);
			await new Promise((resolve) => setTimeout(resolve, 5));
			const first = said(room, "The first message after the update.");
			answered(room, "Yes.");
			if (how === "plan used up") {
				model.refuseWith = 402;
				try {
					await learnNow(room, "mark");
				} finally {
					model.refuseWith = null;
				}
			}
			// The summary keeps her newest message, or the last words from before too.
			(room.session as any).appendCompaction("The chat so far, in short.", how === "plan used up" ? first : tail, 1_000);
			assert(await withRoomSaveLock(room.agentId, () => closeOwedLocked(room.agentId, room.threadId, { storage: true })), `${how}: the shortening sets the part aside`);
			const now = { agentId: room.agentId, threadId: room.threadId, session: pa.openPersistentAgentPiSessionManager(room.agentId, threadOf(room.agentId, room.threadId).runtime as any, threadCwd) as any };
			said(now, "The next message.");
			answered(now, "Yes.");
			const reads = (await learnNow(now, "mark")).map(chatOf).join("\n");
			assert(reads.includes("CODE-IN-VIEW") && reads.split("CODE-TAIL").length === 2 && !reads.includes(codes.open), `${how}: the learn reads what the assistant still read at the update, each part once, got ${reads.slice(0, 400)}`);
			const notes = () => fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
			assert(notes().includes("CODE-OF-THEN") && !notes().includes("The chat so far"), `${how}: the summary saved is the one from before the update`);
			said(now, "One more message.");
			answered(now, "Yes.");
			const later = (await learnNow(now, "now")).map(chatOf).join("\n");
			assert(!/CODE-(IN-VIEW|TAIL)/.test(later) && notes().split("CODE-OF-THEN").length === 2, `${how}: neither is read or saved again`);
		}
	});

	await row("10 Delete conversation after the update leaves no file under the home holding the open conversation's words, or a code from it or an adopted one but the notes and what is built from them; the note learned from it stays", async () => {
		const { room, codes, earlier } = roomFromBefore("forget");
		await runMemoryUpdate(room.agentId);
		said(room, "FACT after the update the gate is Nordre.");
		await learnNow(room);
		const old = [codes.open, ...codes.earlier];
		// The whole sentence, with this room's own code: the note learned from it holds the code, never the sentence.
		const sentence = `FACT the open conversation before the update holds ${codes.open}`;
		assert(old.every((code) => filesHolding(code).length > 0) && filesHolding(sentence).length > 0, "before Forget each code and the open conversation's words are on disk");
		// The question counts the summaries Remember saved of the earlier parts, and says they stay.
		const savedPages = savedPagesStaying(room.agentId, room.threadId);
		assert(savedPages === codes.earlier.length, `the question counts ${codes.earlier.length} summaries saved from the chat, got ${savedPages}`);
		const body = deleteConversationBody(savedPages);
		assert(body.startsWith("Every message in this room is deleted for good, and with it the record of mails and events the room sent. Notes in Memory and the room's files stay.") && body.includes(savedPagesStayLine(savedPages)), `the question says every message goes and the summaries stay, got "${body}"`);
		assert(deleteConversationBody(0) === "Every message in this room is deleted for good, and with it the record of mails and events the room sent. Notes in Memory and the room's files stay.", "with no summary it names none");
		// One earlier part's record can't be read, cut short with its words still in it: they go all the same, by its name.
		const damaged = path.join(room.dir, "runtime", "threads", `${earlier[0]}.json`);
		const whole = fs.readFileSync(damaged, "utf-8");
		assert(whole.includes(codes.earlier[0]!), "the damaged record holds its part's code");
		fs.writeFileSync(damaged, whole.slice(0, whole.trimEnd().lastIndexOf("}")));
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const notesNow = fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
		assert(codes.earlier.every((code) => notesNow.includes(code)), "after the delete the summaries Remember saved are in memory, as the question said");
		// The pages Remember saved of the earlier parts stay in the notes, their earlier versions and the start texts
		// built from them: clearing a chat deletes no notes.
		const ofThePages = (file: string) => file.includes("/L1b/") || file.endsWith(".boot-prompt.txt");
		const left = old.flatMap((code) => filesHolding(code).filter((file) => !ofThePages(file)));
		assert(left.length === 0, `no file but the notes and what is built from them holds a planted code, got ${JSON.stringify(left)}`);
		// The note the room learned from the open conversation stays; the conversation's own words are nowhere.
		assert(noteTexts(room.agentId).includes(codes.open), "the note learned from the open conversation stays");
		const words = filesHolding(sentence);
		assert(!words.length, `the open conversation's words are nowhere, got ${JSON.stringify(words)}`);
	});

	await row("10g Delete conversation after the release before ran in between: no file holds a code from any part of it, those an earlier part had adopted too, and the note learned from it stays; another room keeps its own", async () => {
		const { room, codes } = roomFromBefore("forget chain");
		const other = roomFromBefore("forget other");
		for (const each of [room, other.room]) await runMemoryUpdate(each.agentId);
		sentItem(room.agentId, room.threadId, `the open chat holds ${codes.open}`);
		// What the room learned in the first chat, before the release before closed it.
		said(room, "FACT the cabin word is CODE-CHAIN-LEARNED.");
		answered(room, "Noted.");
		await learnNow(room);
		assert(noteTexts(room.agentId).includes("CODE-CHAIN-LEARNED"), "the first chat's word is a note");
		savedAndLeft(room);
		const now = `${room.threadId}_now`;
		openThread(room.agentId, now);
		assert(await runMemoryUpdate(room.agentId) === "done", "the update runs again for the new chat");
		const old = [codes.open, ...codes.earlier];
		// The chat's own words, each sentence whole with this room's code, so the other room's never count.
		const sentences = [`FACT the open conversation before the update holds ${codes.open}`, `the open chat holds ${codes.open}`, "FACT the cabin word is CODE-CHAIN-LEARNED"];
		const theirs = () => [other.codes.open, ...other.codes.earlier].map((code) => filesHolding(code).length);
		const before = theirs();
		assert([...old, ...sentences].every((code) => filesHolding(code).length > 0) && before.every((count) => count > 0), "before Forget each code is on disk, in both rooms");
		pa.writePersistentAgentMementoBoundary(room.agentId, now, new Date(), { runtimeCwd: threadCwd });
		// The pages Remember saved stay in the notes and what is built from them, as row 10 says.
		const left = old.flatMap((code) => filesHolding(code).filter((file) => !file.includes("/L1b/") && !file.endsWith(".boot-prompt.txt")));
		assert(left.length === 0, `no file but the notes and what is built from them holds a code, got ${JSON.stringify(left)}`);
		assert(JSON.stringify(theirs()) === JSON.stringify(before), "the other room's codes are all where they were");
		const words = sentences.flatMap((sentence) => filesHolding(sentence));
		assert(words.length === 0, `no file holds the chat's own words, got ${JSON.stringify(words)}`);
		assert(noteTexts(room.agentId).includes("CODE-CHAIN-LEARNED"), "the note the room learned from the first chat stays");
	});

	await row("10h Delete conversation while its first learn waits behind it: the summary the release before wrote of it is saved nowhere", async () => {
		const { room } = roomFromBefore("forget first");
		const kept = said(room, "The part still in view.");
		answered(room, "Yes.");
		(room.session as any).appendCompaction("The summary names CODE-SUMMARY-GONE.", kept, 1_000);
		await runMemoryUpdate(room.agentId);
		said(room, "The first message after the update.");
		answered(room, "Yes.");
		let release!: () => void;
		const held = withRoomSaveLock(room.agentId, () => new Promise<void>((resolve) => { release = resolve; }));
		const forget = withRoomSaveLock(room.agentId, () => { pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd }); });
		// The last thing the learn looks at before it waits for the lock: whether this summary is saved already.
		const existsSync = fs.existsSync;
		const asked = new Promise<void>((resolve) => {
			fs.existsSync = (file) => {
				if (String(file).includes(`cp_update_${room.threadId}`)) setImmediate(resolve);
				return existsSync(file);
			};
		});
		try {
			learn.requestLearn(room.agentId, room.threadId, "mark");
			await asked;
		} finally {
			fs.existsSync = existsSync;
		}
		release();
		await Promise.all([held, forget]);
		await learn.learnsSettledForTests();
		assert(filesHolding("CODE-SUMMARY-GONE").length === 0, `no file holds the forgotten summary, got ${JSON.stringify(filesHolding("CODE-SUMMARY-GONE"))}`);
		assert(!fs.existsSync(path.join(room.dir, "runtime", "learn", `${room.threadId}.json`)), "and no learn of it is left");
	});

	await row("10i Delete conversation while the update is still taking in the earlier chats: those it doesn't show yet go too, and the update brings nothing above the next chat", async () => {
		const { room, codes, earlier } = roomFromBefore("forget midway");
		await withRoomSaveLock(room.agentId, () => adoptConversationLocked(room.agentId, room.threadId, earlier[0]!));
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const all = [codes.open, ...codes.earlier];
		assert(keptCodes(all).length === 0, `no file but the notes and what is built from them holds a code of any chat, kept ${JSON.stringify(keptCodes(all))}`);
		const next = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		assert(next !== room.threadId, "the room is on a new conversation");
		assert(await runMemoryUpdate(room.agentId) === "done", "the update finishes");
		const { texts } = await shownAbove(room.agentId, next);
		assert(!codes.earlier.some((code) => texts.some((text) => text.includes(code))), `nothing of the earlier chats is above the next one, got ${JSON.stringify(texts)}`);
		assert(keptCodes(all).length === 0, "and nothing came back");
	});

	await row("10j the same Delete conversation sent again after the first took the earlier chats too: answered as the first was, the room stays on the chat it opened, and the update brings nothing back", async () => {
		const { room, codes } = roomFromBefore("forget again");
		// The page sends the same request again, the key of the question it asked with it.
		const { forget } = await askForget(room.agentId, room.threadId);
		const first = await forget();
		assert(first.status === 200, `the delete goes, got ${first.status} ${JSON.stringify(first.body)}`);
		const next = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		const all = [codes.open, ...codes.earlier];
		assert(keptCodes(all).length === 0, `the chat and the earlier chats are gone, kept ${JSON.stringify(keptCodes(all))}`);
		const again = await forget();
		assert(again.status === 200 && again.body?.conversationId === room.threadId && again.body?.mementoId === first.body?.mementoId && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === next, `the same delete answers as the first did, got ${again.status} ${JSON.stringify(again.body)?.slice(0, 200)}`);
		assert(await runMemoryUpdate(room.agentId) === "done", "the update finishes");
		assert(closedSegmentFiles(room.dir, next).length === 0 && keptCodes(all).length === 0, "nothing is put above the chat it opened");
	});

	await row("10k a Delete conversation asked while the update was still taking in the earlier chats, and confirmed once it had put them above: it goes, with them all", async () => {
		const { room, codes, earlier } = roomFromBefore("forget asked midway");
		await withRoomSaveLock(room.agentId, () => adoptConversationLocked(room.agentId, room.threadId, earlier[0]!));
		const asked = await askForget(room.agentId, room.threadId);
		assert(asked.savedPages === codes.earlier.length, `the question counts the summaries saved from every chat of the room, got ${asked.savedPages}`);
		assert(await runMemoryUpdate(room.agentId) === "done", "the update finishes before the yes");
		const answer = await asked.forget();
		assert(answer.status === 200 && keptCodes([codes.open, ...codes.earlier]).length === 0, `that yes takes the chat and all three, got ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)}, kept ${JSON.stringify(keptCodes([codes.open, ...codes.earlier]))}`);
	});

	await row("10m a Delete conversation asked before the update put more earlier chats above, confirmed after: it goes, and the room's connection is stopped and told once in the desktop's words", async () => {
		const { room, codes, earlier } = roomFromBefore("forget refused live");
		await withRoomSaveLock(room.agentId, () => adoptConversationLocked(room.agentId, room.threadId, earlier[0]!));
		const asked = await askForget(room.agentId, room.threadId);
		await runMemoryUpdate(room.agentId);
		// The page's open connection, with an answer running: what the delete does to it is all it records.
		const done: string[] = [];
		persistentRoomLiveSessions.set(room.agentId, { connectionId: "c_live", conversationId: room.threadId, quiesceForBoundary: async () => { done.push("stopped"); }, notify: (text: string) => { done.push(`told: ${text}`); }, closeSocket: () => { done.push("closed"); } } as any);
		let answer: { status: number; body: any };
		try {
			answer = await asked.forget();
		} finally {
			persistentRoomLiveSessions.delete(room.agentId);
		}
		assert(answer.status === 200 && keptCodes([codes.open, ...codes.earlier]).length === 0, `the delete goes and takes them all, got ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)}`);
		assert(JSON.stringify(done) === JSON.stringify(["stopped", "told: This conversation is deleted. The room starts a new one when you open it.", "closed"]), `the answer is stopped and the page told once, got ${JSON.stringify(done)}`);
	});

	await row("10n a Delete conversation asked while her first answer since the update runs, confirmed once its learn saved the summary the release before had shortened the chat to: refused, and asked again it says that summary stays", async () => {
		const { room } = roomFromBefore("forget summary midway");
		const kept = said(room, "The part still in view.");
		answered(room, "Yes.");
		(room.session as any).appendCompaction("The summary names CODE-SUMMARY-MIDWAY.", kept, 1_000);
		await runMemoryUpdate(room.agentId);
		said(room, "The first message after the update.");
		answered(room, "Yes.");
		const asked = await askForget(room.agentId, room.threadId);
		// The answer ends while the question is open: its learn saves that summary, which a Forget leaves in memory.
		await learnNow(room, "mark");
		assert(fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8").includes("CODE-SUMMARY-MIDWAY"), "the learn saved the summary from before");
		const answer = await asked.forget();
		assert(answer.status === 409 && answer.body?.code === "forget_question_changed" && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === room.threadId, `the Forget is refused so the question is asked again, got ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)}`);
		const again = await askForget(room.agentId, room.threadId);
		assert(again.savedPages === asked.savedPages + 1, `asked again, it counts the summary that stays, got ${asked.savedPages} then ${again.savedPages}`);
		const gone = await again.forget();
		assert(gone.status === 200 && fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8").includes("CODE-SUMMARY-MIDWAY"), `that yes forgets the chat and the summary stays, as it said, got ${gone.status}`);
	});

	await row("10o a Delete conversation whose answer was lost, asked and confirmed again for the chat it took, with a summary from before that stays: answered as the first was, the room on the chat it opened; a delete of that chat with the first question's count is refused", async () => {
		const { room } = roomFromBefore("forget answer lost");
		const kept = said(room, "The part still in view.");
		answered(room, "Yes.");
		(room.session as any).appendCompaction("The summary names CODE-SUMMARY-LOST.", kept, 1_000);
		await runMemoryUpdate(room.agentId);
		said(room, "The first message after the update.");
		answered(room, "Yes.");
		await learnNow(room, "mark");
		const asked = await askForget(room.agentId, room.threadId);
		assert(asked.savedPages > 0, `the question counts the summary that stays, got ${asked.savedPages}`);
		const first = await asked.forget();
		assert(first.status === 200, `the Forget goes, got ${first.status} ${JSON.stringify(first.body)?.slice(0, 200)}`);
		const next = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		// Its answer never reached the page, which still shows the chat it took: the person asks again and says yes.
		const again = await askForget(room.agentId, room.threadId);
		const answer = await again.forget();
		assert(answer.status === 200 && answer.body?.conversationId === room.threadId && answer.body?.mementoId === first.body?.mementoId && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === next, `the same Forget answers as the first did and the room stays on the chat it opened, got ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)}`);
		const url = `/api/persistent-agents/${room.agentId}/memento`;
		const tookKey = (await send("POST", url, { conversationId: room.threadId, preview: true })).body.questionKey;
		const stale = await send("POST", url, { conversationId: next, clears: tookKey });
		assert(stale.status === 409 && stale.body?.code === "forget_question_changed" && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === next, `a Forget of the chat it opened, sent with the count of the chat it took, is refused, got ${stale.status} ${JSON.stringify(stale.body)?.slice(0, 200)}`);
	});

	await row("10l in a room already one chat, a Delete conversation asked before a span of the update and confirmed after it: it takes the chats that span put above, and all the others", async () => {
		const { room, codes } = roomFromBefore("forget between spans");
		await runMemoryUpdate(room.agentId);
		savedAndLeft(room);
		const now = `${room.threadId}_now`;
		openThread(room.agentId, now);
		const all = [codes.open, ...codes.earlier];
		const asked = await askForget(room.agentId, now);
		// A span of the update while the question is open: the chat left by "Save to memory" goes above the new one, with
		// the earlier chats it holds itself.
		await withRoomSaveLock(room.agentId, () => adoptConversationLocked(room.agentId, now, room.threadId));
		const answer = await asked.forget();
		assert(answer.status === 200 && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId !== now, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)}`);
		assert(keptCodes(all).length === 0, `that yes takes all four, kept ${JSON.stringify(keptCodes(all))}`);
	});

	await row("10c Delete conversation of a chat the room learned from: the notes stay, hers and those learned from it alone, and the chat's words go; a second delete made meanwhile, or one a kill stopped before it closed anything, leaves them too", async () => {
		for (const how of ["whole", "then a second delete", "then a second delete a kill stopped"]) {
			const room = makeRoom(`forget learned ${how}`);
			const code = `CODE-LEARNED-${how.length}`;
			const second = `CODE-SECOND-${how.length}`;
			said(room, `FACT the vault word is ${code}.`);
			said(room, "FACT the spare key is under the Solveig stone.");
			await learnNow(room);
			const hers = notesOf(room.agentId).find((entry) => entry.text.includes("Solveig"))!;
			const edit = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hers.id}`, { text: "- The spare key, as she put it." });
			assert(edit.status === 200, `her edit saves, got ${edit.status}`);
			const notesBefore = JSON.stringify(notesOf(room.agentId));
			pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
			const open = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId;
			assert(open && open !== room.threadId, `the room is on its new conversation, got ${open}`);
			const killed = how.endsWith("a kill stopped");
			if (how.includes("second delete")) {
				const fresh = { agentId: room.agentId, threadId: open!, session: pa.openPersistentAgentPiSessionManager(room.agentId, threadOf(room.agentId, open!).runtime as any, threadCwd) as any };
				said(fresh, `FACT the harbour word is ${second}.`);
				answered(fresh, "Noted.");
				// What a kill right after the second intent leaves: the room as it was before, with that intent.
				const before = `${room.dir}-before`;
				if (killed) fs.cpSync(room.dir, before, { recursive: true });
				const { renameSync } = fs;
				let intent: Buffer | null = null;
				if (killed) fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
					renameSync(from, to);
					if (String(to) === commitIntentPath(room.dir, "forget")) {
						intent = fs.readFileSync(to);
						throw new Error("killed");
					}
				}) as typeof fs.renameSync;
				try {
					pa.writePersistentAgentMementoBoundary(room.agentId, open!, new Date(), { runtimeCwd: threadCwd });
				} catch (error) {
					if (!killed) throw error;
				} finally {
					fs.renameSync = renameSync;
				}
				if (!killed) assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId !== open, "the second delete opens a new conversation too");
				if (killed) {
					assert(intent, "the kill came right after the second intent");
					fs.rmSync(room.dir, { recursive: true });
					fs.renameSync(before, room.dir);
					fs.mkdirSync(path.dirname(commitIntentPath(room.dir, "forget")), { recursive: true });
					fs.writeFileSync(commitIntentPath(room.dir, "forget"), intent);
					settleRoom(room.agentId);
				}
			}
			if (killed) assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === open && filesHolding(`FACT the harbour word is ${second}`).length > 0, "the conversation the killed delete never closed stays, words and all");
			else assert(filesHolding(`FACT the harbour word is ${second}`).length === 0, `${how}: the second chat's words are in no file`);
			assert(filesHolding(`FACT the vault word is ${code}`).length === 0, `${how}: no file holds the chat's words, got ${JSON.stringify(filesHolding(`FACT the vault word is ${code}`))}`);
			assert(JSON.stringify(notesOf(room.agentId)) === notesBefore, `${how}: every note stays as it was, the one learned from the chat alone and the one she made hers, got ${noteTexts(room.agentId)}`);
			const next = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
			const now = { agentId: room.agentId, threadId: next, session: pa.openPersistentAgentPiSessionManager(room.agentId, threadOf(room.agentId, next).runtime as any, threadCwd) as any };
			said(now, "FACT the new pier is Bergen.");
			answered(now, "Noted.");
			// A second small call may ask whether one of the two "word" notes replaces the other: one reads the chat.
			assert((await learnNow(now)).filter((call) => call.prompt.includes(LEARN_TASK)).length === 1 && noteTexts(room.agentId).includes("Bergen"), `${how}: the room learns again`);
		}
	});

	await row("10e Delete conversation after an Undo of what it learned: the chat's words go, and memory's own copies of the undone note and her deleted note stay as they were", async () => {
		const room = makeRoom("forget undone");
		const code = "CODE-UNDONE-5518";
		said(room, "FACT the cellar word is Solveig.");
		await learnNow(room);
		const hers = notesOf(room.agentId).find((entry) => entry.text.includes("Solveig"))!;
		const edit = await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hers.id}`, { text: "- The cellar word, as she put it." });
		assert(edit.status === 200, `her edit saves, got ${edit.status}`);
		const gone = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${hers.id}`);
		assert(gone.status === 200, `her delete saves, got ${gone.status}`);
		said(room, `FACT the attic word is ${code}.`);
		await learnNow(room);
		const save = readChangeSaves(pa.createPersistentAgentInstance(room.agentId)).filter((candidate) => candidate.kind === "chat-learn").at(-1)!;
		undoMemorySave(room.agentId, save.saveId);
		assert(!noteTexts(room.agentId).includes(code) && filesHolding(code).some((file) => file.includes("/L1b/archive/")), "undone, the words are in no note, and an old copy of memory holds them");
		const memoryCopies = filesHolding(code).filter((file) => file.includes("/L1b/"));
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		assert(filesHolding(`FACT the attic word is ${code}`).length === 0, `no file holds the chat's words, got ${JSON.stringify(filesHolding(`FACT the attic word is ${code}`))}`);
		assert(JSON.stringify(filesHolding(code).filter((file) => file.includes("/L1b/"))) === JSON.stringify(memoryCopies), "memory's own copies are as they were");
		assert(filesHolding("The cellar word, as she put it.").length > 0, "the note she made hers stays in the archive");
	});

	await row("10f Delete conversation after she deleted a learned note, and then deleted it from the archive for good: the chat's words go, and the chat's pause clock with them", async () => {
		const room = makeRoom("forget deleted");
		const code = "CODE-DELETED-5519";
		said(room, `FACT the barn word is ${code}.`);
		await learnNow(room);
		const note = notesOf(room.agentId).find((entry) => entry.text.includes(code))!;
		for (const part of ["entries", "archive"]) {
			const gone = await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/${part}/${note.id}`);
			assert(gone.status === 200, `her delete from ${part} saves, got ${gone.status}`);
		}
		recordChatCall(room.agentId, room.threadId, { provider: CHAT.provider, cost: { cacheWrite: 0 } });
		const clock = path.join(room.dir, "runtime", "chat-calls", `${room.threadId}.json`);
		assert(fs.existsSync(clock), "the conversation has a pause clock");
		assert(filesHolding(`FACT the barn word is ${code}`).length > 0, "before the delete the chat's words are on disk");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		assert(filesHolding(`FACT the barn word is ${code}`).length === 0, `no file holds the chat's words, got ${JSON.stringify(filesHolding(`FACT the barn word is ${code}`))}`);
		assert(!fs.existsSync(clock), "its pause clock is gone with it");
	});

	await row("10d Forget on a note in a room whose notes are cut to fit its model: the open chat's start text stays cut and the chat goes on; a Memory switch flipped just before still rebuilds its rules", async () => {
		for (const grown of [false, true]) {
			const room = makeRoom(grown ? "forget grown" : "forget fitted");
			const l1b = path.join(room.dir, "L1b", "current.md");
			const note = (n: number) => `<!-- e: id=m-${4000 + n} kind=fact saved=2026-01-01 -->\n- Fitted note ${n}: ${"the supplier confirmed the delivery terms again ".repeat(60)}\n`;
			const add = (text: string) => fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Active Items/m, `${text}\n## Active Items`));
			const many = Array.from({ length: 40 }, (_, n) => note(n)).join("\n");
			add(`### Fitted\n\n<!-- e: id=m-3999 kind=fact saved=2026-01-01 pinned=true -->\n- The gate word is CODE-FITTED-6244.\n\n${grown ? "" : many}`);
			said(room, "A message, so the chat keeps the start text it has.");
			const window = { contextWindow: 32_000, maxOutputTokens: 4_096 };
			const startText = () => readPersistentAgentBootPromptSnapshot(room.agentId, threadOf(room.agentId, room.threadId).runtime as any);
			const fits = () => assertPersistentAgentBootPromptFitsWindow({ agentId: room.agentId, conversationId: room.threadId, model: CHAT as any, systemPrompt: startText(), window });
			await new Promise((resolve) => setTimeout(resolve, 5));
			await flip(room.agentId, false);
			refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId, { window });
			assert(startText().includes(MORE_NOTES_LINE) !== grown && startText().includes("CODE-FITTED-6244"), "before Forget the start text holds the note, and the others are cut to fit where they were there");
			if (grown) add(`### Since\n\n${many}`);
			await new Promise((resolve) => setTimeout(resolve, 5));
			await flip(room.agentId, true);
			await new Promise((resolve) => setTimeout(resolve, 5));
			const gone = await forgetNotes(room.agentId, { noteIds: ["m-3999"] });
			assert(gone.erased.length === 1 && !startText().includes("CODE-FITTED-6244"), `the note leaves the start text, got ${JSON.stringify(gone)}`);
			assert(startText().includes(MORE_NOTES_LINE), "and the notes that don't fit stay out of it");
			fits();
			assert(refreshPersistentAgentThreadForMemorySwitch(room.agentId, room.threadId, { window }) !== null && !startText().includes("Learning is off in this room"), "the switch flipped before the Forget is still owed its rebuild: the rules say Memory is on");
		}
	});

	await row("11 a kill after each step of the update leaves the room readable, and the next run finishes it: after one adoption, after the start is written, with her switch set; a room with no open conversation waits", async () => {
		const one = roomFromBefore("kill adopt");
		await withRoomSaveLock(one.room.agentId, () => adoptConversationLocked(one.room.agentId, one.room.threadId, one.earlier[0]!));
		assert(threadOf(one.room.agentId, one.room.threadId) && adoptedOrder(one.room).length === 1 && !memoryOn(one.room.agentId), "killed after one adoption: the room reads, one part shows, nothing learns");
		await runMemoryUpdate(one.room.agentId);
		assert(JSON.stringify(adoptedOrder(one.room)) === JSON.stringify(one.earlier) && memoryOn(one.room.agentId), "the next run adopts the rest once, in order, and turns Memory on");

		const two = roomFromBefore("kill start");
		const firstEntry = (two.room.session as any).getBranch()[0].id as string;
		setOneChat(two.room.agentId, true);
		fs.writeFileSync(path.join(two.room.dir, "runtime", "memory-update.json"), `${JSON.stringify({ schemaVersion: 1, learnsFrom: { conversationId: two.room.threadId, entryId: firstEntry } })}\n`);
		said(two.room, "FACT said between the kill and the next run.");
		assert(!memoryOn(two.room.agentId), "killed after the start was written: nothing learns yet");
		await runMemoryUpdate(two.room.agentId);
		assert(learnsFrom(two.room.agentId)?.entryId === firstEntry && memoryOn(two.room.agentId), "the next run keeps the start it wrote, never a later one, and turns Memory on");

		const three = roomFromBefore("kill hers");
		setMemoryOn(three.room.agentId, false);
		await runMemoryUpdate(three.room.agentId);
		assert(!memoryOn(three.room.agentId) && oneChatOn(three.room.agentId), "a switch she set stays as she set it");

		const four = roomFromBefore("waiting");
		pa.writePersistentAgentRuntimeState(four.room.agentId, { state: "idle" } as any);
		assert(await runMemoryUpdate(four.room.agentId) === "waiting" && !oneChatOn(four.room.agentId) && !fs.existsSync(path.join(four.room.dir, "runtime", "memory-update.json")), "no open conversation: it waits, and writes nothing");
		pa.writePersistentAgentRuntimeState(four.room.agentId, { state: "active", activeThreadId: four.room.threadId, model: { ...CHAT, label: CHAT.model } as any });
		assert(await runMemoryUpdate(four.room.agentId) === "done" && adoptedOrder(four.room).length === 3, "at its next open it finishes");
	});

	await row("11b a kill inside a Delete conversation of a chat with earlier chats, after the fresh chat opened, then the start's update before anything else settled the room: the delete finishes and the fresh chat holds none of them", async () => {
		const { room, codes } = roomFromBefore("kill forget");
		await runMemoryUpdate(room.agentId);
		// The kill: the Forget's own record never lands.
		const { renameSync } = fs;
		fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
			if (String(to).startsWith(room.dir) && path.basename(String(to)).startsWith("mm_")) throw new Error("killed");
			return renameSync(from, to);
		}) as typeof fs.renameSync;
		let killed = false;
		try {
			pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		} catch {
			killed = true;
		} finally {
			fs.renameSync = renameSync;
		}
		const fresh = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		assert(killed && fresh !== room.threadId && fs.existsSync(commitIntentPath(room.dir, "forget")), "killed with the fresh chat open and the Forget unfinished");
		await runMemoryUpdate(room.agentId);
		settleRoom(room.agentId);
		const records = closedSegmentFiles(room.dir, fresh).length;
		assert(records === 0, `the fresh chat holds no earlier chat, got ${records} records`);
		const all = [codes.open, ...codes.earlier];
		assert(keptCodes(all).length === 0, `the delete took the chat and the earlier chats, kept ${JSON.stringify(keptCodes(all))}`);
	});

	// --- The learn as a pause begins ---------------------------------------------------------------------------------

	/** Bulk that makes a message more than a little (LITTLE_LEARN_TOKENS): its pause learns after five minutes. */
	const MUCH = 25;
	await row("12 the learn as a pause begins, in a short chat too: at most one per pause, five minutes after the last answer on every provider; none before, none without new words, none while an answer runs, none with Memory off", async () => {
		const room = makeRoom("pause learn");
		const { beginPersistentAgentTurn, finishPersistentAgentTurn } = await import("../src/persistent-agent-turns.js");
		const answerEnds = (model: Parameters<typeof recordChatCall>[2] = { provider: CHAT.provider, cost: { cacheWrite: 0 } }) => recordChatCall(room.agentId, room.threadId, model);
		/** What the pause asks so many minutes after now, and the learn calls it made. */
		const pauseAt = async (minutes: number) => {
			const since = model.learnCalls.length;
			const asked = learnAsPauseBegins(room.agentId, room.threadId, later(minutes * 60_000));
			await learn.learnsSettledForTests();
			return { asked, calls: model.learnCalls.slice(since) };
		};
		const none = async (minutes: number, why: string, asked: "none" | "later" = "none") => {
			const got = await pauseAt(minutes);
			assert(got.asked === asked && got.calls.length === 0, `${why}, got ${got.asked} and ${got.calls.length} calls`);
		};
		const one = async (minutes: number, words: string, why: string) => {
			const got = await pauseAt(minutes);
			assert(got.asked === "asked" && got.calls.length === 1 && bodiesOf(got.calls).includes(words), `${why}, got ${got.asked} and ${got.calls.length} calls`);
		};
		said(room, "FACT the pause learn reads Lillehammer.");
		answered(room, "Noted.");
		answerEnds();
		await none(4, "four minutes after the answer: not yet", "later");
		const turn = beginPersistentAgentTurn(room.agentId, room.threadId);
		await none(6, "while an answer runs: none");
		finishPersistentAgentTurn(room.agentId, room.threadId, { turnId: turn.turnId, terminalReason: "completed" } as any);
		await one(6, "Lillehammer", "a short chat learns once the pause has begun");
		said(room, "FACT said in the same pause, Hamar.");
		answered(room, "Noted.");
		await none(7, "the same pause asks no second learn");
		answerEnds();
		await none(6, "little new since the last learn: more may come soon", "later");
		await none(29, "nor yet after 29 minutes", "later");
		await one(31, "Hamar", "half an hour after the answer it learns the little that is new");
		answerEnds();
		await none(6, "a pause with nothing new said: none");
		// A cache that lives 30 minutes holds back the room's cut, never its notes.
		said(room, "FACT on a long cache, Gjovik.", MUCH);
		answered(room, "Noted.");
		answerEnds({ provider: "openai", cost: { cacheWrite: 1 }, baseUrl: "https://api.openai.com/v1" });
		await one(6, "Gjovik", "five minutes after the answer on every provider");
		said(room, "FACT said before Memory went off, Voss.");
		answered(room, "Noted.");
		answerEnds();
		kit.setMemoryOn(room.agentId, false);
		await none(6, "with Memory off: none");
		kit.setMemoryOn(room.agentId, true, new Date(Date.now() - 60_000));
		// A newest turn with no answer is never learned at a pause: a message with nothing after it, then its failed attempt;
		// once it is answered, the same pause asks.
		said(room, "FACT a message whose answer never came names Tromso.");
		answerEnds();
		await none(6, "a newest message with no answer: none");
		answered(room, "The model could not answer.", "error");
		await none(6, "a newest attempt that failed: none");
		said(room, "FACT asked again, Tromso.", MUCH);
		answered(room, "Noted.");
		await one(6, "asked again, Tromso", "once answered, the same pause asks");
	});

	await row("12b a pause that comes while another room's learn holds the slot learns once that learn ends, also behind the chat's own learn asked at the mark; and if an answer has begun or ended meanwhile, it learns nothing until the next pause", async () => {
		const { beginPersistentAgentTurn, finishPersistentAgentTurn } = await import("../src/persistent-agent-turns.js");
		const busy = makeRoom("pause busy");
		const answerEnded = (room: typeof busy, minutesAgo: number) => recordChatCall(room.agentId, room.threadId, { provider: CHAT.provider, cost: { cacheWrite: 0 } }, new Date(Date.now() - minutesAgo * 60_000));
		const callsOn = (words: string, since: number) => model.learnCalls.slice(since).filter((call) => call.prompt.includes(words)).length;
		/** Another room's learn takes the slot and keeps it until `letHeldGo`. */
		const holdTheSlot = async (words: string) => {
			said(busy, `FACT the busy room holds ${words}.`);
			answered(busy, "Noted.");
			model.holdIf = (call) => call.prompt.includes(words);
			learn.requestLearn(busy.agentId, busy.threadId, "now");
			await waitUntil(() => model.held.length === 1, "the other room's learn holds the slot");
		};

		// Behind the chat's own learn at the mark, which waits for the slot and then finds the chat below the mark.
		const queued = makeRoom("pause queued");
		await holdTheSlot("Narvik");
		said(queued, "FACT the queued room reads Bodo.");
		answered(queued, "Noted.");
		answerEnded(queued, 6);
		learn.requestLearn(queued.agentId, queued.threadId, "mark");
		assert(learnAsPauseBegins(queued.agentId, queued.threadId) === "asked", "the pause asks");
		let since = model.learnCalls.length;
		await kit.letHeldGo();
		assert(callsOn("Bodo", since) === 1 && noteTexts(queued.agentId).includes("Bodo"), `the pause learns once the slot is free, got ${callsOn("Bodo", since)} calls`);

		// An answer begun while the pause waited: nothing is learned, and the pause after that answer learns.
		const moved = makeRoom("pause moved");
		await holdTheSlot("Mo i Rana");
		said(moved, "FACT the moved room reads Fauske.");
		answered(moved, "Noted.");
		answerEnded(moved, 6);
		assert(learnAsPauseBegins(moved.agentId, moved.threadId) === "asked", "the pause asks");
		said(moved, "FACT a message still being answered names Mosjoen.");
		const turn = beginPersistentAgentTurn(moved.agentId, moved.threadId);
		since = model.learnCalls.length;
		await kit.letHeldGo();
		assert(callsOn("Fauske", since) === 0 && !noteTexts(moved.agentId).includes("Fauske"), `while its answer runs the waiting pause learns nothing, got ${callsOn("Fauske", since)} calls`);
		answered(moved, "Noted.");
		finishPersistentAgentTurn(moved.agentId, moved.threadId, { turnId: turn.turnId, terminalReason: "completed" } as any);
		answerEnded(moved, 0);
		since = model.learnCalls.length;
		assert(learnAsPauseBegins(moved.agentId, moved.threadId) === "later", "the next pause comes five minutes after that answer");
		answerEnded(moved, 6);
		assert(learnAsPauseBegins(moved.agentId, moved.threadId) === "asked", "then it asks");
		await learn.learnsSettledForTests();
		assert(callsOn("Mosjoen", since) === 1 && noteTexts(moved.agentId).includes("Mosjoen"), `the next pause learns it all, got ${callsOn("Mosjoen", since)} calls`);

		// An answer that ended while the pause waited: its own pause is five minutes after it.
		await holdTheSlot("Tana");
		said(moved, "FACT the room then reads Alta.", MUCH);
		answered(moved, "Noted.");
		answerEnded(moved, 6);
		assert(learnAsPauseBegins(moved.agentId, moved.threadId) === "asked", "the pause asks");
		said(moved, "FACT answered while the pause waited, Kautokeino.");
		answered(moved, "Noted.");
		answerEnded(moved, 0);
		since = model.learnCalls.length;
		await kit.letHeldGo();
		assert(callsOn("Alta", since) === 0, `a newer answer leaves the waiting pause nothing to learn, got ${callsOn("Alta", since)} calls`);
	});

	// --- A live turn ---------------------------------------------------------------------------------------------------

	await row("13 a live turn sent while off, through the room's connection: every entry it added is marked; the next message's start text reads the Memory-off rules; a turn sent with Memory on is not marked; a message sent while the page shows Memory off is kept out though the switch is on by then, also one sent into an answer begun with it on; a message written with Memory on, held by Stop and sent again once it is off is kept out; Try again on a message sent while off keeps its answer out, the switch on by then, and one on a message sent with Memory on is read, the switch off by then; a scheduled run with Memory off is kept out", async () => {
		const home = path.join(tempHome, "served-home");
		const servedAgentDir = path.join(home, ".exxperts", "agent");
		const servedAppDir = path.join(home, ".exxperts", "app");
		const servedRoot = path.join(servedAppDir, "personalized-agents");
		writeLearnModelSettings({ agentDir: servedAgentDir, appDir: servedAppDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
		const port = await freePort();
		const baseUrl = `http://127.0.0.1:${port}`;
		servedServer = startSmokeServer({ env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: servedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: servedRoot, EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" } });
		const output: string[] = [];
		servedServer.stdout.on("data", (chunk) => output.push(String(chunk)));
		servedServer.stderr.on("data", (chunk) => output.push(String(chunk)));
		try {
			await waitForServer(servedServer, baseUrl, 30_000);
			const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
				const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
				const text = await response.text();
				return { status: response.status, body: text ? JSON.parse(text) : null };
			};
			const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Served Switch", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
			assert(created.status === 201, `the room is created, got ${created.status}`);
			const agentId = String(created.body.agent.id);
			const conversationId = "served_switch";
			assert((await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
			plantLearnStart(path.join(servedRoot, agentId), null);
			const WebSocketImpl: any = (await import("ws")).default;
			const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
			const frames: Array<Record<string, any>> = [];
			socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
			await new Promise<void>((resolve, reject) => { socket.addEventListener("open", () => resolve()); socket.addEventListener("error", () => reject(new Error("the room's live connection failed"))); });
			await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room's ready frame");
			const say = async (text: string, shown: { memoryOff?: true } = {}) => {
				const from = frames.length;
				socket.send(JSON.stringify({ type: "prompt", text, ...shown }));
				await waitUntil(() => frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
				await waitForTurnSettled(requestJson, agentId, `"${text}" settles`);
			};
			// The conversation's record names its session file, which moves when a part closes.
			const sessionFile = () => path.join(servedRoot, agentId, JSON.parse(fs.readFileSync(path.join(servedRoot, agentId, "runtime", "threads", `${conversationId}.json`), "utf-8")).runtime.sessionFileRelPath);
			const entries = () => fs.readFileSync(sessionFile(), "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.type !== "session");
			await say("FACT with Memory on the courier is Zelvik.");
			const onEntries = entries().map((entry) => entry.id);
			const flipped = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(flipped.status === 200 && flipped.body.on === false, `the switch moves off, got ${flipped.status}`);
			const from = model.roomRequests.length;
			await say("CODE-LIVE-OFF-4410 said while Memory is off.");
			const offEntries = entries().filter((entry) => !onEntries.includes(entry.id));
			assert(offEntries.length >= 2 && offEntries.every((entry) => readMarks(sessionFile()).learningOff.has(entry.id)), `every entry of the turn sent while off is marked, got ${offEntries.filter((entry) => readMarks(sessionFile()).learningOff.has(entry.id)).length} of ${offEntries.length}`);
			assert(onEntries.every((id) => !readMarks(sessionFile()).learningOff.has(id)), "the turn sent with Memory on is not marked");
			assert(model.roomRequests.slice(from).some((request) => request.body.includes("Learning is off in this room")), "the message after the flip went with the Memory-off rules");
			// The page shows Memory off while the server's switch is on already (turned on elsewhere, or while the message waited):
			// what the person saw decides.
			const turnedOn = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(turnedOn.status === 200 && turnedOn.body.on === true, `the switch moves on, got ${turnedOn.status}`);
			const read = () => {
				const manager = SessionManager.open(sessionFile(), path.dirname(sessionFile()));
				return JSON.stringify(readSessionPathEntries(manager).map((entry) => entry.message));
			};
			await say("CODE-SHOWN-OFF-7731 sent while the page shows Memory off.", { memoryOff: true });
			assert(!read().includes("CODE-SHOWN-OFF-7731"), "what is sent while the page shows Memory off is kept out, the switch on");
			await say("CODE-SHOWN-ON-7732 sent while the page shows Memory on.");
			assert(read().includes("CODE-SHOWN-ON-7732") && !read().includes("CODE-SHOWN-OFF-7731"), "the next message, sent while the page shows it on, is read");
			// The same sent into an answer begun with Memory on: what that answer adds from there on is kept out.
			model.holdRooms = true;
			const asked = model.roomRequests.length;
			const steerFrom = frames.length;
			socket.send(JSON.stringify({ type: "prompt", id: "steered_turn", text: "CODE-BEGUN-ON-7733 begins an answer." }));
			await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
			socket.send(JSON.stringify({ type: "steer", id: "steer_off", text: "CODE-STEERED-OFF-7734 sent into it while the page shows Memory off.", shown: 0, memoryOff: true }));
			await waitUntil(() => frames.slice(steerFrom).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
			model.letRoomsGo();
			await waitUntil(() => model.roomRequests.slice(asked).some((request) => request.body.includes("CODE-STEERED-OFF-7734")), "the answer takes it");
			await waitForTurnSettled(requestJson, agentId, "the answer it was sent into settles");
			assert(read().includes("CODE-BEGUN-ON-7733") && !read().includes("CODE-STEERED-OFF-7734"), "a message sent into an answer while the page shows off is kept out, and what came before it is read");
			await say("CODE-SHOWN-ON-7735 sent after it, the page showing Memory on.");
			assert(read().includes("CODE-SHOWN-ON-7735") && !read().includes("CODE-STEERED-OFF-7734"), "the next message is read, and the one before stays out");
			// Written with Memory on, held by a Stop before the answer took it, then sent again once Memory is off: the switch
			// as it stands at the send decides, so it is kept out.
			model.holdRooms = true;
			const holdAsked = model.roomRequests.length;
			const holdFrom = frames.length;
			socket.send(JSON.stringify({ type: "prompt", id: "held_turn", text: "CODE-BEGUN-ON-7737 begins an answer." }));
			await waitUntil(() => model.roomRequests.length > holdAsked, "the model is asked");
			const heldText = "CODE-HELD-ON-7738 written while Memory is on, held by Stop.";
			socket.send(JSON.stringify({ type: "steer", id: "steer_held", text: heldText, shown: 0 }));
			await waitUntil(() => frames.slice(holdFrom).some((frame) => frame.type === "steer_waiting"), "the message waits for the answer");
			socket.send(JSON.stringify({ type: "abort", shown: 0 }));
			model.letRoomsGo();
			const heldOf = () => frames.slice(holdFrom).flatMap((frame) => frame.type === "held_changed" ? frame.held ?? [] : frame.type === "steer_returned" && frame.held ? frame.messages ?? [] : []).find((message: { text?: string }) => message.text === heldText) as { id: string } | undefined;
			await waitUntil(() => heldOf() !== undefined, "Stop holds the message the answer did not take");
			await waitForTurnSettled(requestJson, agentId, "the stopped answer settles");
			const heldOff = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(heldOff.status === 200 && heldOff.body.on === false, `the switch moves off, got ${heldOff.status}`);
			const resentFrom = frames.length;
			socket.send(JSON.stringify({ type: "prompt", id: heldOf()!.id, sendOn: true, text: heldText }));
			await waitUntil(() => frames.slice(resentFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the held message sent again is answered");
			await waitForTurnSettled(requestJson, agentId, "the held message sent again settles");
			const resent = entries().filter((entry) => JSON.stringify(entry).includes("CODE-HELD-ON-7738"));
			assert(resent.length > 0 && resent.every((entry) => readMarks(sessionFile()).learningOff.has(entry.id)) && !read().includes("CODE-HELD-ON-7738"), `a held message written with Memory on and sent again once it is off is kept out, got ${resent.filter((entry) => readMarks(sessionFile()).learningOff.has(entry.id)).length} of ${resent.length} marked`);
			const heldOn = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(heldOn.status === 200 && heldOn.body.on === true, `the switch moves on, got ${heldOn.status}`);
			// Sent while off, it fails after a step; Memory goes on, and Try again carries on that turn: its answer, which says
			// the message again, stays out with it.
			const retryOff = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(retryOff.status === 200 && retryOff.body.on === false, `the switch moves off, got ${retryOff.status}`);
			model.holdRooms = true;
			model.roomLegs.push([{ name: "memory_recall", arguments: { query: "courier" } }]);
			const failAsked = model.roomRequests.length;
			const failFrom = frames.length;
			socket.send(JSON.stringify({ type: "prompt", id: "failing_turn", text: "CODE-RETRY-OFF-7739 sent while Memory is off." }));
			await waitUntil(() => model.roomRequests.length > failAsked, "the model is asked");
			// The step's answer comes back; the call after it is refused.
			model.refuseRooms = 1;
			model.letRoomsGo();
			await waitUntil(() => frames.slice(failFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the failed answer ends");
			await waitForTurnSettled(requestJson, agentId, "the failed answer settles");
			assert(model.refuseRooms === 0 && model.roomRequests.length >= failAsked + 2, `the call after the step was refused, got ${model.roomRequests.length - failAsked} calls`);
			const retryOn = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(retryOn.status === 200 && retryOn.body.on === true, `the switch moves on, got ${retryOn.status}`);
			model.roomAnswer = "You said CODE-RETRY-OFF-7739.";
			const retryFrom = frames.length;
			socket.send(JSON.stringify({ type: "continue", id: "retry_turn" }));
			await waitUntil(() => frames.slice(retryFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "Try again is answered");
			await waitForTurnSettled(requestJson, agentId, "Try again settles");
			model.roomAnswer = "Done.";
			const retried = entries().filter((entry) => JSON.stringify(entry).includes("CODE-RETRY-OFF-7739"));
			const retriedMarked = retried.filter((entry) => readMarks(sessionFile()).learningOff.has(entry.id)).length;
			assert(retried.some((entry) => entry.message?.role === "assistant") && retriedMarked === retried.length && !read().includes("CODE-RETRY-OFF-7739"), `Try again on a message sent while off keeps its answer out, the switch on by then, got ${retriedMarked} of ${retried.length} marked`);
			// Beside it, sent with Memory on and Memory turned off before Try again: the message decided, so the answer is read,
			// even with the off flag a page that showed the switch off would send.
			model.holdRooms = true;
			model.roomLegs.push([{ name: "memory_recall", arguments: { query: "courier" } }]);
			const onAsked = model.roomRequests.length;
			const onFrom = frames.length;
			socket.send(JSON.stringify({ type: "prompt", id: "failing_on_turn", text: "A message sent while Memory is on." }));
			await waitUntil(() => model.roomRequests.length > onAsked, "the model is asked");
			model.refuseRooms = 1;
			model.letRoomsGo();
			await waitUntil(() => frames.slice(onFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the failed answer ends");
			await waitForTurnSettled(requestJson, agentId, "the failed answer settles");
			const offBeforeRetry = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(offBeforeRetry.status === 200 && offBeforeRetry.body.on === false, `the switch moves off, got ${offBeforeRetry.status}`);
			model.roomAnswer = "CODE-RETRY-ON-7740 the answer.";
			const onRetryFrom = frames.length;
			socket.send(JSON.stringify({ type: "continue", id: "retry_on_turn", memoryOff: true }));
			await waitUntil(() => frames.slice(onRetryFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "Try again is answered");
			await waitForTurnSettled(requestJson, agentId, "Try again settles");
			model.roomAnswer = "Done.";
			assert(read().includes("CODE-RETRY-ON-7740"), "Try again on a message sent with Memory on is read, the switch off by then");
			const retryOnAgain = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(retryOnAgain.status === 200 && retryOnAgain.body.on === true, `the switch moves on, got ${retryOnAgain.status}`);
			// Try again that sends the message again whole (under a stop by an away limit) follows the same rule: sent while
			// off, it stays out with Memory on by then; beside it, sent with Memory on, it is read with Memory off by then.
			const failThenSendAgain = async (code: string, sentOn: boolean) => {
				const before = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: sentOn }) });
				assert(before.status === 200 && before.body.on === sentOn, `the switch moves ${sentOn ? "on" : "off"}, got ${before.status}`);
				const text = `${code} said, then sent again.`;
				model.holdRooms = true;
				model.roomLegs.push([{ name: "memory_recall", arguments: { query: "courier" } }]);
				const asked = model.roomRequests.length;
				const from = frames.length;
				socket.send(JSON.stringify({ type: "prompt", id: `failing_${code}`, text, ...(sentOn ? {} : { memoryOff: true }) }));
				await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
				model.refuseRooms = 1;
				model.letRoomsGo();
				await waitUntil(() => frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the failed answer ends");
				await waitForTurnSettled(requestJson, agentId, "the failed answer settles");
				const flipped = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: !sentOn }) });
				assert(flipped.status === 200 && flipped.body.on === !sentOn, `the switch moves ${sentOn ? "off" : "on"}, got ${flipped.status}`);
				const againFrom = frames.length;
				socket.send(JSON.stringify({ type: "prompt", id: `again_${code}`, text, again: `failing_${code}` }));
				await waitUntil(() => frames.slice(againFrom).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the message sent again is answered");
				await waitForTurnSettled(requestJson, agentId, "the message sent again settles");
				return entries().filter((entry) => JSON.stringify(entry).includes(code));
			};
			const sentAgainOff = await failThenSendAgain("CODE-AGAIN-OFF-7741", false);
			const sentAgainOffMarked = sentAgainOff.filter((entry) => readMarks(sessionFile()).learningOff.has(entry.id)).length;
			assert(sentAgainOff.length >= 2 && sentAgainOffMarked === sentAgainOff.length && !read().includes("CODE-AGAIN-OFF-7741"), `a message sent while off and sent again whole by Try again stays out, Memory on by then, got ${sentAgainOffMarked} of ${sentAgainOff.length} marked`);
			await failThenSendAgain("CODE-AGAIN-ON-7742", true);
			assert(read().includes("CODE-AGAIN-ON-7742"), "a message sent with Memory on and sent again whole by Try again is read, Memory off by then");
			const againOn = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(againOn.status === 200 && againOn.body.on === true, `the switch moves on, got ${againOn.status}`);
			// A scheduled run with Memory off, its page gone, so it runs in a session of its own: nothing it added is read.
			const off = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(off.status === 200, `the switch moves off, got ${off.status}`);
			socket.close();
			const runFrom = model.roomRequests.length;
			const planned = await requestJson(`/api/persistent-agents/${agentId}/schedules`, { method: "POST", body: JSON.stringify({ name: "Off look", type: "once", schedule: "+1s", prompt: "CODE-RUN-OFF-7736 look at the plan.", enabled: true }) });
			assert(planned.status === 200 || planned.status === 201, `the schedule is made, got ${planned.status}`);
			await waitUntil(() => model.roomRequests.slice(runFrom).some((request) => request.body.includes("CODE-RUN-OFF-7736")), "the run asks the model", 60_000);
			await waitForTurnSettled(requestJson, agentId, "the run settles", 60_000);
			const added = () => fs.readFileSync(sessionFile(), "utf-8").split("\n").filter((line) => line.includes("CODE-RUN-OFF-7736"));
			await waitUntil(() => added().length > 0, "the run is in the conversation");
			const run = entries().slice(entries().findIndex((entry) => JSON.stringify(entry).includes("CODE-RUN-OFF-7736")));
			await waitUntil(() => run.every((entry) => readMarks(sessionFile()).learningOff.has(entry.id)), "every entry of the run is marked");
			assert(run.length >= 2 && !read().includes("CODE-RUN-OFF-7736"), "nothing the run added is read");
			// The switch moved since the chat's last message, and no message came between: each run still reads the rules the
			// switch says as it is sent, off and then on again.
			const runAsked = (code: string) => model.roomRequests.filter((request) => request.body.includes(code));
			assert(runAsked("CODE-RUN-OFF-7736").every((request) => request.body.includes("Learning is off in this room")), "the run sent with Memory off reads the Memory-off rules");
			const onAgain = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
			assert(onAgain.status === 200 && onAgain.body.on === true, `the switch moves on, got ${onAgain.status}`);
			const onPlanned = await requestJson(`/api/persistent-agents/${agentId}/schedules`, { method: "POST", body: JSON.stringify({ name: "On look", type: "once", schedule: "+1s", prompt: "CODE-RUN-ON-7741 look at the plan.", enabled: true }) });
			assert(onPlanned.status === 200 || onPlanned.status === 201, `the schedule is made, got ${onPlanned.status}`);
			await waitUntil(() => runAsked("CODE-RUN-ON-7741").length > 0, "the run with Memory on asks the model", 60_000);
			await waitForTurnSettled(requestJson, agentId, "the run with Memory on settles", 60_000);
			assert(runAsked("CODE-RUN-ON-7741").every((request) => !request.body.includes("Learning is off in this room")), "the run sent with Memory on again doesn't read the Memory-off rules");
		} catch (error) {
			console.error(output.join("").slice(-4000));
			throw error;
		}
	});

	await row("13b Try again sent whole follows the message it sends again, never the newest on the chat: (a) sent while off, it stays out after a Memory-on exchange from another window lands; (b) the same with the Try again pressed before that exchange and reaching the room after it and a restart; (c) a message the room can't find stays out; (d) sent with Memory on, it is read after an off exchange lands", async () => {
		if (servedServer) await stopSmokeServer(servedServer).catch(() => {});
		servedServer = null;
		const home = path.join(tempHome, "served-again-home");
		const servedAgentDir = path.join(home, ".exxperts", "agent");
		const servedAppDir = path.join(home, ".exxperts", "app");
		const servedRoot = path.join(servedAppDir, "personalized-agents");
		writeLearnModelSettings({ agentDir: servedAgentDir, appDir: servedAppDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
		const output: string[] = [];
		let baseUrl = "";
		let port = 0;
		const start = async () => {
			port = await freePort();
			baseUrl = `http://127.0.0.1:${port}`;
			servedServer = startSmokeServer({ env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: servedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: servedRoot } });
			servedServer.stdout.on("data", (chunk) => output.push(String(chunk)));
			servedServer.stderr.on("data", (chunk) => output.push(String(chunk)));
			await waitForServer(servedServer, baseUrl, 30_000);
		};
		try {
			await start();
			const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
				const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
				const text = await response.text();
				return { status: response.status, body: text ? JSON.parse(text) : null };
			};
			const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Again Switch", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
			assert(created.status === 201, `the room is created, got ${created.status}`);
			const agentId = String(created.body.agent.id);
			const conversationId = "served_again";
			assert((await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
			plantLearnStart(path.join(servedRoot, agentId), null);
			const WebSocketImpl: any = (await import("ws")).default;
			// A window on the room: its own connection and the frames it was sent.
			const open = async () => {
				const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
				const frames: Array<Record<string, any>> = [];
				socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
				await new Promise<void>((resolve, reject) => { socket.addEventListener("open", () => resolve()); socket.addEventListener("error", () => reject(new Error("the room's live connection failed"))); });
				await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room's ready frame");
				return { socket, frames };
			};
			type Window = Awaited<ReturnType<typeof open>>;
			const sendAndSettle = async (window: Window, frame: Record<string, unknown>, what: string) => {
				const from = window.frames.length;
				window.socket.send(JSON.stringify(frame));
				await waitUntil(() => window.frames.slice(from).some((sent) => sent.type === "event" && sent.event?.type === "agent_end"), `${what} ends`);
				await waitForTurnSettled(requestJson, agentId, `${what} settles`);
			};
			const flip = async (on: boolean) => {
				const flipped = await requestJson(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on }) });
				assert(flipped.status === 200 && flipped.body.on === on, `the switch moves ${on ? "on" : "off"}, got ${flipped.status}`);
			};
			// Her message fails after a step, as an away limit's stop leaves it: the page's Try again sends it again whole.
			const fail = async (window: Window, id: string, text: string) => {
				model.holdRooms = true;
				model.roomLegs.push([{ name: "memory_recall", arguments: { query: "courier" } }]);
				const asked = model.roomRequests.length;
				const from = window.frames.length;
				window.socket.send(JSON.stringify({ type: "prompt", id, text }));
				await waitUntil(() => model.roomRequests.length > asked, "the model is asked");
				model.refuseRooms = 1;
				model.letRoomsGo();
				await waitUntil(() => window.frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the failed answer ends");
				await waitForTurnSettled(requestJson, agentId, "the failed answer settles");
			};
			const sessionFile = () => path.join(servedRoot, agentId, JSON.parse(fs.readFileSync(path.join(servedRoot, agentId, "runtime", "threads", `${conversationId}.json`), "utf-8")).runtime.sessionFileRelPath);
			const entries = () => fs.readFileSync(sessionFile(), "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.type !== "session") as Array<{ id: string }>;
			const read = () => JSON.stringify(readSessionPathEntries(SessionManager.open(sessionFile(), path.dirname(sessionFile()))).map((entry) => entry.message));
			const markedOf = (list: Array<{ id: string }>) => list.filter((entry) => readMarks(sessionFile()).learningOff.has(entry.id)).length;
			const holding = (code: string) => entries().filter((entry) => JSON.stringify(entry).includes(code));
			// Each case is judged on its own, so a run names every one that fails.
			const wrong: string[] = [];
			const check = (ok: boolean, what: string) => { if (!ok) wrong.push(what); };
			let one = await open();
			let two = await open();
			// (a)
			await flip(false);
			const aText = "CODE-AGAIN-A-8811 said while Memory is off.";
			await fail(one, "failing_a", aText);
			await flip(true);
			await sendAndSettle(two, { type: "prompt", id: "between_a", text: "An exchange from another window with Memory on." }, "the other window's exchange");
			model.roomAnswer = "You said CODE-AGAIN-A-8811.";
			await sendAndSettle(one, { type: "prompt", id: "again_a", text: aText, again: "failing_a" }, "the message sent again");
			model.roomAnswer = "Done.";
			const a = holding("CODE-AGAIN-A-8811");
			check(a.length >= 3 && markedOf(a) === a.length && !read().includes("CODE-AGAIN-A-8811"), `(a) sent while off and sent again whole after a Memory-on exchange landed, nothing of it is read, got ${markedOf(a)} of ${a.length} marked`);
			// (b) Try again is pressed before the other window's exchange; its message reaches the room only after that exchange and a restart.
			await flip(false);
			const bText = "CODE-AGAIN-B-8812 said while Memory is off.";
			await fail(one, "failing_b", bText);
			await flip(true);
			const held = { type: "prompt", id: "again_b", text: bText, again: "failing_b" };
			for (const window of [one, two]) window.socket.close();
			await stopSmokeServer(servedServer);
			await start();
			one = await open();
			two = await open();
			await sendAndSettle(two, { type: "prompt", id: "between_b", text: "Another exchange from another window with Memory on." }, "the other window's exchange");
			model.roomAnswer = "You said CODE-AGAIN-B-8812.";
			await sendAndSettle(one, held, "the held message sent again");
			model.roomAnswer = "Done.";
			const b = holding("CODE-AGAIN-B-8812");
			check(b.length >= 3 && markedOf(b) === b.length && !read().includes("CODE-AGAIN-B-8812"), `(b) the same, held in flight across a restart, nothing of it is read, got ${markedOf(b)} of ${b.length} marked`);
			// (c) Sent with Memory on, then sent again naming a message the room has no word of: what the send adds stays out.
			await fail(one, "failing_c", "A message sent with Memory on.");
			const beforeC = new Set(entries().map((entry) => entry.id));
			model.roomAnswer = "CODE-AGAIN-C-8813 the answer.";
			await sendAndSettle(one, { type: "prompt", id: "again_c", text: "A message sent with Memory on.", again: "failing_unknown" }, "the message sent again");
			model.roomAnswer = "Done.";
			const c = entries().filter((entry) => !beforeC.has(entry.id));
			check(c.length >= 2 && markedOf(c) === c.length && !read().includes("CODE-AGAIN-C-8813"), `(c) a message the room can't find stays out, got ${markedOf(c)} of ${c.length} marked`);
			// (d) Sent with Memory on; Memory goes off and an exchange lands from another window; Try again's answer is read.
			await fail(one, "failing_d", "CODE-AGAIN-D-8814 said while Memory is on.");
			await flip(false);
			await sendAndSettle(two, { type: "prompt", id: "between_d", text: "CODE-BETWEEN-D-8815 an exchange from another window with Memory off." }, "the other window's exchange");
			model.roomAnswer = "CODE-AGAIN-D-8816 the answer.";
			await sendAndSettle(one, { type: "prompt", id: "again_d", text: "CODE-AGAIN-D-8814 said while Memory is on.", again: "failing_d" }, "the message sent again");
			model.roomAnswer = "Done.";
			check(read().includes("CODE-AGAIN-D-8816") && !read().includes("CODE-BETWEEN-D-8815"), "(d) sent with Memory on and sent again whole after an off exchange landed, its answer is read, and the off exchange stays out");
			await flip(true);
			for (const window of [one, two]) window.socket.close();
			assert(wrong.length === 0, wrong.join("; "));
		} catch (error) {
			console.error(output.join("").slice(-4000));
			throw error;
		}
	});

	// --- A shared server, last: it can't be undone in this process -------------------------------------------------------

	await row("14 on a shared server: the switch's route is off, the update and a new room write nothing, and Memory reads off", async () => {
		const { room } = roomFromBefore("shared");
		const beforeFiles = hashes(room.dir);
		const { registerServerHooks } = await import("../src/server-hooks.js");
		registerServerHooks({});
		assert((await switchOf(room.agentId)).status === 404 && (await flip(room.agentId, true)).status === 404, "the switch's route is off");
		assert(await runMemoryUpdate(room.agentId) === "shared-server", "the update does not run");
		prepareNewRoomMemory(room.agentId);
		await runMemoryUpdatePass();
		const afterFiles = hashes(room.dir);
		assert(afterFiles.size === beforeFiles.size && [...beforeFiles].every(([file, hash]) => afterFiles.get(file) === hash), "no file of the room changed or was added");
		assert(!memoryOn(room.agentId) && !turnAtSend(room.agentId, null).memoryOff, "Memory reads off, and no turn is marked");
	});
} finally {
	if (servedServer) await stopSmokeServer(servedServer).catch(() => {});
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.log(`memory-switch-hard-line-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("memory-switch-hard-line-smoke passed");
process.exit(0);
