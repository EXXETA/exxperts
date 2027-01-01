// Delete conversation on the desktop, beside the hard-line rows that hold what it deletes and keeps
// (memory-learning-, memory-switch- and memory-apply-hard-line-smoke.ts):
//   - D1 it also takes the room's earlier conversations the update never brought into the chat, a scheduled run's
//     conversation too; another room keeps its own, and the update brings nothing back;
//   - D2 a delete an older version left half done, its intent naming the notes it took out, replays to the end and
//     leaves every note; while it waits to finish no learn runs, and once it has the room learns again;
//   - D3 a learn asked just before the delete, still in the queue, learns nothing afterwards;
//   - D4 what the room is told about itself names Delete conversation: in a new conversation, and through the
//     correction a conversation begun before gets;
//   - D5 a shared server, in a child process of its own: Forget's preview, the room's rules and the delete's reach
//     are as they were;
//   - D6 to D10 the delete's edges: a record that is not a conversation or that its reader throws on, a folder that can't be listed, the empty
//     conversation an earlier delete made, a scheduled run that starts while the delete waits for the room;
//   - D11 the same delete sent again after its first answer was lost takes nothing written since;
//   - D12 a delete a kill stopped half way is finished by the next click.
//
// Run: npx --no tsx apps/web-server/scripts/delete-conversation-smoke.ts

import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import { learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";

const sharedChild = process.env.DELETE_SMOKE_SHARED === "1";
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "delete-conversation-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const roomLock = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "room-lock.cjs")) as {
	tryAcquire: (agentId: string, owner: { surface: string; pid?: number; lockId?: string }) => { ok: boolean };
	release: (agentId: string, owner: { surface: string; pid?: number; lockId?: string }) => void;
};
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const threadCwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(threadCwd, { recursive: true });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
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

const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 32_000 }] });

const pa = await import("../src/persistent-agents.js");
const { runMemoryUpdate } = await import("../src/memory-update-pass.js");
const { closedSegmentFiles } = await import("../src/room-segments.js");
const { settleRoom } = await import("../src/room-settle.js");
const { commitIntentPath, withRoomSaveLock } = await import("../src/memory-commit.js");
const { noteWordingsLocked } = await import("../src/forget-note.js");
const { storedEraseScopeLocked } = await import("../src/room-word-places.js");
const { kernelRulesNowInForceSection, persistentAgentPlatformKernel, withMemoryRules } = await import("../src/persistent-agent-constitution.js");
const { buildPersistentAgentBootContext } = await import("../src/persistent-agent-boot.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { persistentRoomLiveSessions } = await import("../src/room-live-sessions.js");
await import("../src/room-thread-routes.js");
await import("../src/room-settings-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
const kit = await learnRooms({ root, cwd: threadCwd, chat: CHAT, model });
const { learn, makeRoom, openThread, said, answered, notesOf, noteTexts, learnSaves, learnNow } = kit;

async function send(method: "GET" | "POST", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}

/** The files under the room's folder that hold the words. */
function filesHolding(dir: string, words: string): string[] {
	const found: string[] = [];
	for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const file = path.join(entry.parentPath, entry.name);
		// portability-ok: the relative path only names the file in a failure message; nothing compares it.
		if (fs.readFileSync(file, "utf-8").includes(words)) found.push(path.relative(dir, file));
	}
	return found;
}

/**
 * A room as an older release left it: its open chat, and earlier conversations Remember closed that no chat holds,
 * one of them a scheduled run's. One chat is off: the update has not taken them in.
 */
function roomWithEarlier(label: string) {
	const room = makeRoom(label);
	for (const name of ["one-chat.json", "memory-update.json"]) fs.rmSync(path.join(room.dir, "runtime", name), { force: true });
	said(room, `The open chat of ${label} says OPEN-WORDS-${label}.`);
	answered(room, "Noted.");
	const earlier = [`${room.threadId}_saved_1`, `${room.threadId}_saved_2`, `sched_${label.replace(/\W/g, "")}_run_0001`];
	for (const [n, id] of earlier.entries()) {
		const saved = openThread(room.agentId, id, false);
		const words = `An earlier chat ${n + 1} of ${label} says EARLIER-WORDS-${n + 1}-${label}.`;
		saved.session.appendMessage({ role: "user", content: words, timestamp: Date.now() + n } as any);
		const file = path.join(room.dir, "runtime", "threads", `${id}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), items: [{ kind: "user", id: `u_${n}`, text: words }], state: "closed", closedReason: "checkpoint", closedAt: Date.now() }, null, 2));
	}
	pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: room.threadId, model: { ...CHAT, label: CHAT.model } as any });
	return { room, earlier, words: [`OPEN-WORDS-${label}`, ...earlier.map((_, n) => `EARLIER-WORDS-${n + 1}-${label}`)] };
}

/** The question as the page asks it, then the delete with the key of what it counted. */
async function deleteAsThePageDoes(agentId: string, conversationId: string): Promise<{ status: number; body: any }> {
	const url = `/api/persistent-agents/${agentId}/memento`;
	const preview = await send("POST", url, { conversationId, preview: true });
	assert(preview.status === 200, `the question is answered, got ${preview.status} ${JSON.stringify(preview.body)}`);
	return send("POST", url, { conversationId, clears: preview.body.questionKey });
}

/** The memory screen lines a conversation begun before Delete conversation froze into its start text. */
const OLD_LEARNING_LINE = "Memory on screen: the room learns from the chat by itself and shows each learn in the chat with Undo; the Memory switch under the message box (on a phone, in the model's panel) turns that off; Add a note keeps a note of the user's; Forget removes the conversation. Use these on-screen names, never internal ones.";
const OLD_OFF_LINE = "Memory on screen: the Memory switch under the message box (on a phone, in the model's panel) is off, so the room keeps nothing from the chat until the user turns it on; Add a note keeps a note of the user's; Forget removes the conversation. Use these on-screen names, never internal ones.";
const TODAY_LINE = "Memory on screen: Remember keeps a conversation, Memorize turns remembered conversations into notes, Review tidies the notes, Forget starts fresh without saving. Use these on-screen names, never internal ones.";
const NEW_PART = "Delete conversation in the room's menu deletes every message of the chat and leaves the notes, which the user removes in the Memory tab.";
/** The line as it reads now, in place of the old one. */
const startText = (rules: "learning" | "memory-off") => withMemoryRules(persistentAgentPlatformKernel(), rules, "");
const lineOf = (text: string) => /Memory on screen: [^\n]*?Use these on-screen names, never internal ones\./.exec(text)![0];
/** The line a conversation begun before froze: the older one, or today's with Forget in it. */
/** What opens the Memory tab, and what did before, when a button named as the tab stood at the top of the room. */
const OPENS_NOW = 'beside the chat; when it is closed, the icon Memory at the top right of the room opens it; on a phone, Memory is among the tabs at the top of the room';
const OPENED_BY_ONE_ICON = 'beside the chat; when it is closed, the icon "Show the side panel" at the top right of the room opens it; on a phone, Memory is among the tabs at the top of the room';
const OPENED_BY_ITS_NAME = "beside the chat; when it is closed, Memory at the top of the room opens it";
/** The same line as it read while the switch stood under the message box, the list of changes was called History and Files and Memory opened the tab. */
const placesBefore = (line: string) => line.replace("the Learning switch in the + menu of the message box", "the Learning switch under the message box (on a phone, in the model's panel)").replace(", All changes and", ", History and").replace(OPENS_NOW, "Files and Memory, at the top of the room");
/** And while the switch stood at the tab's foot. */
const atFoot = (line: string) => line.replace("the Learning switch in the + menu of the message box", "the Learning switch at the foot of the room's Memory tab");
/** And while it stood in the tab's menu. */
const inTab = (line: string) => line.replace("the Learning switch in the + menu of the message box", "the Learning switch in the ⋯ menu at the top of the room's Memory tab");
const linesBefore = (rules: "learning" | "memory-off") => [rules === "learning" ? OLD_LEARNING_LINE : OLD_OFF_LINE, placesBefore(lineOf(startText(rules))), placesBefore(lineOf(startText(rules))).replace(NEW_PART, "Forget removes the conversation."), atFoot(lineOf(startText(rules))).replace(OPENS_NOW, OPENED_BY_ONE_ICON), atFoot(lineOf(startText(rules))).replace(OPENS_NOW, OPENED_BY_ITS_NAME), inTab(lineOf(startText(rules))).replace(OPENS_NOW, OPENED_BY_ONE_ICON), inTab(lineOf(startText(rules)))];
/** A frozen start text with an old line in place of today's. */
const frozenWith = (rules: "learning" | "memory-off", line: string) => startText(rules).replace(lineOf(startText(rules)), line);

if (sharedChild) {
	// --- D5, in the child: the shared switch is once per process ---------------------------------------------------
	const { room, earlier } = roomWithEarlier("shared");
	registerServerHooks({});
	const preview = await send("POST", `/api/persistent-agents/${room.agentId}/memento`, { conversationId: room.threadId, preview: true });
	const rules = { learning: kernelRulesNowInForceSection(frozenWith("learning", OLD_LEARNING_LINE)), kernel: withMemoryRules(persistentAgentPlatformKernel(), "today", "") };
	const forget = await send("POST", `/api/persistent-agents/${room.agentId}/memento`, { conversationId: room.threadId, clears: preview.body?.clears?.key ?? null });
	const others = earlier.map((id) => JSON.parse(fs.readFileSync(path.join(room.dir, "runtime", "threads", `${id}.json`), "utf-8")));
	const answers = `ANSWERS ${JSON.stringify({ preview, rules, forget: forget.status, others: others.map((record) => ({ state: record.state, closedReason: record.closedReason, items: record.items.length })), words: filesHolding(room.dir, "EARLIER-WORDS-1-shared").length })}\n`;
	// The line carries the room's whole rules, more than a pipe may take at once, and process.exit drops what is still
	// waiting to go: on a Mac the parent then read half a line. So it ends only once the whole line is through, and
	// still with process.exit, since the rows below must not run here.
	await new Promise((resolve) => process.stdout.write(answers, resolve));
	model.close();
	process.exit(0);
}

try {
	await row("D1 Delete conversation takes the room's earlier conversations the update never took into the chat, a scheduled run's too, and the question says every message goes; another room keeps its own, and the update brings nothing back", async () => {
		const { room, words } = roomWithEarlier("never taken");
		const other = roomWithEarlier("other room");
		assert(words.every((each) => filesHolding(room.dir, each).length > 0), "before the delete every chat's words are on disk");
		const answer = await deleteAsThePageDoes(room.agentId, room.threadId);
		assert(answer.status === 200, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = words.flatMap((each) => filesHolding(room.dir, each).map((file) => `${each}: ${file}`));
		assert(left.length === 0, `no file of the room holds any chat's words, got ${JSON.stringify(left)}`);
		assert(other.words.every((each) => filesHolding(other.room.dir, each).length > 0), "the other room keeps every chat's words");
		const next = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		assert(next !== room.threadId, "the room is on a new conversation");
		assert(await runMemoryUpdate(room.agentId) === "done", "the update runs");
		assert(closedSegmentFiles(room.dir, next).length === 0, "and puts nothing above the new conversation");
	});

	await row("D6 an earlier conversation whose record reads as JSON but not as a conversation, still open: the delete goes, its words go with the record, and nothing is left to settle", async () => {
		const { room, words } = roomWithEarlier("odd record");
		// Open, and naming another conversation than its file: the kind of record the conversation reader refuses.
		const odd = `${room.threadId}_saved_odd`;
		const oddWords = "ODD-RECORD-WORDS";
		fs.writeFileSync(path.join(room.dir, "runtime", "threads", `${odd}.json`), JSON.stringify({ threadId: "someone-else", state: "active", items: [{ kind: "user", id: "u_odd", text: oddWords }] }, null, 2));
		const answer = await deleteAsThePageDoes(room.agentId, room.threadId);
		assert(answer.status === 200, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = [...words, oddWords].flatMap((each) => filesHolding(room.dir, each).map((file) => `${each}: ${file}`));
		assert(left.length === 0, `no file of the room holds any chat's words, got ${JSON.stringify(left)}`);
		assert(!fs.existsSync(commitIntentPath(room.dir, "forget")), "nothing is left to settle");
		settleRoom(room.agentId);
		assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId !== room.threadId, "the room is on a new conversation");
	});

	await row("D10 an earlier conversation whose record the conversation reader throws on, still open: the delete goes, its words go with the record, and nothing is left to settle", async () => {
		const { room, words } = roomWithEarlier("throwing record");
		// Its runtime names a session file kind but not the file: the reader throws on it rather than answer nothing.
		const odd = `${room.threadId}_saved_throws`;
		const oddWords = "THROWING-RECORD-WORDS";
		fs.writeFileSync(path.join(room.dir, "runtime", "threads", `${odd}.json`), JSON.stringify({ threadId: odd, state: "active", model: CHAT, runtime: { kind: "pi-session-jsonl" }, items: [{ kind: "user", id: "u_throws", text: oddWords }] }, null, 2));
		let threw = false;
		try { pa.getPersistentAgentThread(room.agentId, odd); } catch { threw = true; }
		assert(threw, "the conversation reader throws on the record");
		const answer = await deleteAsThePageDoes(room.agentId, room.threadId);
		assert(answer.status === 200, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = [...words, oddWords].flatMap((each) => filesHolding(room.dir, each).map((file) => `${each}: ${file}`));
		assert(left.length === 0, `no file of the room holds any chat's words, got ${JSON.stringify(left)}`);
		assert(!fs.existsSync(commitIntentPath(room.dir, "forget")), "nothing is left to settle");
		settleRoom(room.agentId);
		assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId !== room.threadId, "the room is on a new conversation");
	});

	await row("D7 a conversations folder that can't be listed refuses the delete before anything goes: every chat's words stay and the room keeps its conversation; once it can be listed, the delete takes them all", async () => {
		if (process.platform === "win32" || process.getuid?.() === 0) return console.log("  skip D7: a folder that can't be listed needs a user without root on a POSIX system");
		const { room, words } = roomWithEarlier("unlisted");
		const threads = path.join(room.dir, "runtime", "threads");
		// Named files open as before; only the listing fails.
		fs.chmodSync(threads, 0o300); // portability-ok: skipped on Windows and for root, above
		let refused: { status: number; body: any };
		try {
			refused = await send("POST", `/api/persistent-agents/${room.agentId}/memento`, { conversationId: room.threadId, preview: true });
			if (refused.status === 200) refused = await send("POST", `/api/persistent-agents/${room.agentId}/memento`, { conversationId: room.threadId, clears: refused.body.questionKey });
		} finally {
			fs.chmodSync(threads, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert(refused.status >= 400 && refused.body?.error === "This conversation couldn't be deleted.", `the delete is refused in plain words, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(words.every((each) => filesHolding(room.dir, each).length > 0), "every chat's words stay");
		assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === room.threadId, "the room keeps its conversation");
		const answer = await deleteAsThePageDoes(room.agentId, room.threadId);
		assert(answer.status === 200, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = words.flatMap((each) => filesHolding(room.dir, each).map((file) => `${each}: ${file}`));
		assert(left.length === 0, `no file of the room holds any chat's words, got ${JSON.stringify(left)}`);
	});

	await row("D8 a room whose open conversation is the empty one an earlier delete made, with an earlier conversation the update never took in: Delete conversation from the empty one takes the earlier one's words too", async () => {
		const room = makeRoom("after a forget");
		said(room, "The first chat says FIRST-WORDS-8801.");
		answered(room, "Noted.");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const fresh = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
		assert(fresh !== room.threadId, "the first delete opened an empty conversation");
		// As an older release left it: a conversation Remember closed that no chat holds, beside the empty one.
		for (const name of ["one-chat.json", "memory-update.json"]) fs.rmSync(path.join(room.dir, "runtime", name), { force: true });
		const earlier = `${room.threadId}_saved_8`;
		const words = "An earlier chat says EARLIER-WORDS-8802.";
		const saved = openThread(room.agentId, earlier, false);
		saved.session.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
		const file = path.join(room.dir, "runtime", "threads", `${earlier}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), items: [{ kind: "user", id: "u_8", text: words }], state: "closed", closedReason: "checkpoint", closedAt: Date.now() }, null, 2));
		pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: fresh, model: { ...CHAT, label: CHAT.model } as any });
		assert(filesHolding(room.dir, "EARLIER-WORDS-8802").length > 0, "before the delete the earlier chat's words are on disk");
		const answer = await deleteAsThePageDoes(room.agentId, fresh);
		assert(answer.status === 200, `the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = filesHolding(room.dir, "EARLIER-WORDS-8802");
		assert(left.length === 0, `no file of the room holds the earlier chat's words, got ${JSON.stringify(left)}`);
	});

	await row("D9 a scheduled run that takes the room after the route's check, while the delete waits for the room's save lock: the delete is refused and the run's new conversation stays whole; once the run is done, the delete takes it", async () => {
		const room = makeRoom("run in the gap");
		said(room, "The open chat says GAP-OPEN-9901.");
		answered(room, "Noted.");
		// The route's check passed: the question is answered with no run holding the room.
		const preview = await send("POST", `/api/persistent-agents/${room.agentId}/memento`, { conversationId: room.threadId, preview: true });
		assert(preview.status === 200, `the question is answered, got ${preview.status}`);
		// Then a scheduled run takes the room and writes its new conversation, before the delete gets the save lock.
		const runner = { surface: "scheduler", pid: process.pid, lockId: "delete-smoke-run" };
		assert(roomLock.tryAcquire(room.agentId, runner).ok, "the run takes the room");
		const run = `sched_gap_run_0001`;
		const opened = openThread(room.agentId, run, false);
		opened.session.appendMessage({ role: "user", content: "The run writes GAP-RUN-9902.", timestamp: Date.now() } as any);
		pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: room.threadId, model: { ...CHAT, label: CHAT.model } as any });
		let refused: unknown;
		try {
			await withRoomSaveLock(room.agentId, () => pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd, requested: room.threadId }));
		} catch (error) {
			refused = error;
		} finally {
			roomLock.release(room.agentId, runner);
		}
		assert((refused as { statusCode?: number } | undefined)?.statusCode === 409, `the delete is refused while the run holds the room, got ${String(refused)}`);
		assert(filesHolding(room.dir, "GAP-RUN-9902").length > 0 && filesHolding(room.dir, "GAP-OPEN-9901").length > 0, "the run's conversation and the open chat stay whole");
		assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === room.threadId && !fs.existsSync(commitIntentPath(room.dir, "forget")), "the room keeps its conversation and nothing waits to settle");
		const answer = await deleteAsThePageDoes(room.agentId, room.threadId);
		assert(answer.status === 200, `once the run is done the delete goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
		const left = [...filesHolding(room.dir, "GAP-RUN-9902"), ...filesHolding(room.dir, "GAP-OPEN-9901")];
		assert(left.length === 0, `and takes both, got ${JSON.stringify(left)}`);
	});

	await row("D11 the same delete sent again after its answer was lost takes nothing written since: refused where the room's new conversation holds saved messages or the room moved on to another, answered as the first was where the new one's messages are not saved yet, its running answer left alone; another conversation made since stays too", async () => {
		const words = "She writes SINCE-WORDS-1101.";
		const resend = async (label: string, since: (room: ReturnType<typeof makeRoom>, fresh: string) => void) => {
			const room = makeRoom(label);
			said(room, "The first chat says FIRST-WORDS-1100.");
			answered(room, "Noted.");
			const url = `/api/persistent-agents/${room.agentId}/memento`;
			const preview = await send("POST", url, { conversationId: room.threadId, preview: true });
			const request = { conversationId: room.threadId, clears: preview.body.questionKey };
			const first = await send("POST", url, request);
			assert(first.status === 200, `${label}: the first delete goes, got ${first.status}`);
			const fresh = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
			const session = pa.openPersistentAgentPiSessionManager(room.agentId, pa.getPersistentAgentThread(room.agentId, fresh)!.runtime as any, threadCwd) as any;
			said({ session }, words);
			answered({ session }, "Noted.");
			since(room, fresh);
			assert(filesHolding(room.dir, words).length > 0, `${label}: the words written since are on disk`);
			const open = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
			const files = filesHolding(room.dir, words).length;
			// A page on the open conversation, with an answer running: what the second request does to it is all it records.
			const done: string[] = [];
			persistentRoomLiveSessions.set(room.agentId, { connectionId: "c_live", conversationId: open, quiesceForBoundary: async () => { done.push("stopped"); }, notify: (text: string) => { done.push(`told: ${text}`); }, closeSocket: () => { done.push("closed"); } } as any);
			let second: { status: number; body: any };
			try {
				second = await send("POST", url, request);
			} finally {
				persistentRoomLiveSessions.delete(room.agentId);
			}
			assert(filesHolding(room.dir, words).length === files, `${label}: every word written since stays, got ${filesHolding(room.dir, words).length} of ${files} files`);
			assert(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === open && done.length === 0, `${label}: the room stays on its conversation and its running answer is left alone, got ${JSON.stringify(done)}`);
			return { status: second.status, asFirst: second.body?.mementoId === first.body?.mementoId && second.body?.postMemento?.activeThreadId === fresh };
		};
		/** Her message in the conversation's record, as the page's save or a Remember leaves it. */
		const recorded = (room: ReturnType<typeof makeRoom>, id: string, more: object = {}) => {
			const file = path.join(room.dir, "runtime", "threads", `${id}.json`);
			fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), items: [{ kind: "user", id: "u_since", text: words }], ...more }, null, 2));
		};
		const saved = await resend("resent, saved", (room, fresh) => recorded(room, fresh));
		assert(saved.status === 409, `saved messages refuse the second request, got ${JSON.stringify(saved)}`);
		const unsaved = await resend("resent, not saved yet", () => {});
		assert(unsaved.status === 200 && unsaved.asFirst, `messages the page has not saved yet: answered as the first was, got ${JSON.stringify(unsaved)}`);
		const closed = await resend("resent, closed since", (room, fresh) => {
			recorded(room, fresh, { state: "closed", closedReason: "checkpoint", closedAt: Date.now() });
			openThread(room.agentId, `${room.threadId}_next`);
		});
		assert(closed.status === 409, `a room that moved on to another conversation refuses it, got ${JSON.stringify(closed)}`);
		const beside = await resend("resent, another since", (room, fresh) => {
			const other = `${room.threadId}_since`;
			openThread(room.agentId, other, false).session.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
			recorded(room, other);
			pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: fresh, model: { ...CHAT, label: CHAT.model } as any });
		});
		assert(beside.status === 200 && beside.asFirst, `another conversation made since: answered as the first was, got ${JSON.stringify(beside)}`);
	});

	await row("D12 a delete a kill stopped after it closed the conversation and before it made the new one is finished by the next click, its record of what it was doing left or lost: the words go and the room is on a new conversation", async () => {
		for (const record of ["left", "lost"]) {
			const room = makeRoom(`half way ${record}`);
			said(room, "The chat says HALF-WORDS-1201.");
			answered(room, "Noted.");
			const url = `/api/persistent-agents/${room.agentId}/memento`;
			const { renameSync } = fs;
			fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
				if (String(to).startsWith(room.dir) && path.basename(String(to)).startsWith("postmem_")) throw new Error("killed");
				return renameSync(from, to);
			}) as typeof fs.renameSync;
			try { pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd }); } catch { /* killed */ } finally {
				fs.renameSync = renameSync;
			}
			const closed = JSON.parse(fs.readFileSync(path.join(room.dir, "runtime", "threads", `${room.threadId}.json`), "utf-8"));
			assert(closed.state === "closed" && closed.closedReason === "memento" && pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId === room.threadId && fs.existsSync(commitIntentPath(room.dir, "forget")), `${record}: the conversation is closed and the room still points at it`);
			if (record === "lost") fs.rmSync(commitIntentPath(room.dir, "forget"));
			const answer = await send("POST", url, { conversationId: room.threadId, clears: null });
			assert(answer.status === 200, `${record}: the next click goes, got ${answer.status} ${JSON.stringify(answer.body)}`);
			const open = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
			assert(open !== room.threadId && pa.getPersistentAgentThread(room.agentId, open)?.state !== "closed" && answer.body?.postMemento?.activeThreadId === open, `${record}: the room is on a new conversation`);
			assert(filesHolding(room.dir, "HALF-WORDS-1201").length === 0 && !fs.existsSync(commitIntentPath(room.dir, "forget")), `${record}: the words are in no file and nothing waits, got ${JSON.stringify(filesHolding(room.dir, "HALF-WORDS-1201"))}`);
		}
	});

	await row("D2 a delete an older version left half done, whose intent names the notes it took out, replays to the end and leaves every note, archived note and History row; no learn runs while it waits, and one does after", async () => {
		const room = makeRoom("older intent");
		said(room, "FACT the ferry word is FERRY-7712.");
		answered(room, "Noted.");
		await learnNow(room);
		const note = notesOf(room.agentId).find((entry) => entry.text.includes("FERRY-7712"))!;
		assert(note, "the room learned a note");
		const history = async () => JSON.stringify((await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`)).body);
		const notesBefore = JSON.stringify(notesOf(room.agentId));
		const historyBefore = await history();
		// The kill: the delete's own record never lands, so its intent stays.
		const intentFile = commitIntentPath(room.dir, "forget");
		let next: Parameters<typeof said>[0] & Parameters<typeof learnNow>[0];
		const { renameSync } = fs;
		fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
			if (String(to).startsWith(room.dir) && path.basename(String(to)).startsWith("mm_")) throw new Error("killed");
			return renameSync(from, to);
		}) as typeof fs.renameSync;
		try {
			let killed = false;
			try { pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd }); } catch { killed = true; }
			assert(killed && fs.existsSync(intentFile), "the intent is left");
			// The record still can't land, so the learn's own settle can't finish the delete either.
			const open = pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId!;
			assert(open !== room.threadId, "the room is on its new conversation");
			next = { agentId: room.agentId, threadId: open, session: pa.openPersistentAgentPiSessionManager(room.agentId, pa.getPersistentAgentThread(room.agentId, open)!.runtime as any, threadCwd) as any };
			said(next, "FACT the pier word is PIER-7713.");
			answered(next, "Noted.");
			assert((await learnNow(next)).length === 0, "no learn is paid for while a delete waits to finish");
			assert(fs.existsSync(intentFile) && learn.learnNowState(room.agentId, open) === "cant-run", "and the assistant is told learning can't run now");
		} finally {
			fs.renameSync = renameSync;
		}
		// As the older version wrote it: the notes it took out of memory, with every wording they had.
		const scope = await withRoomSaveLock(room.agentId, () => storedEraseScopeLocked(room.agentId, noteWordingsLocked(room.agentId, [note.id])));
		fs.writeFileSync(intentFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(intentFile, "utf-8")), learned: [scope] }, null, 2));
		settleRoom(room.agentId);
		assert(!fs.existsSync(intentFile), "the replay ends and clears the intent");
		assert(filesHolding(room.dir, "FACT the ferry word").length === 0, `the chat's words are in no file, got ${JSON.stringify(filesHolding(room.dir, "FACT the ferry word"))}`);
		assert(JSON.stringify(notesOf(room.agentId)) === notesBefore && noteTexts(room.agentId).includes("FERRY-7712"), "every note stays as it was");
		assert(await history() === historyBefore, "History lists the same rows");
		assert(learn.learnNowState(room.agentId, next.threadId) === "ready" && (await learnNow(next)).length === 1 && noteTexts(room.agentId).includes("PIER-7713"), "once the delete is done the room learns again");
	});

	await row("D3 a learn asked just before Delete conversation, still waiting its turn, learns nothing afterwards and pays for nothing", async () => {
		const room = makeRoom("queued learn");
		said(room, "FACT the queued word is QUEUED-4410.");
		answered(room, "Noted.");
		const calls = model.learnCalls.length;
		learn.requestLearn(room.agentId, room.threadId, "now");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		await learn.learnsSettledForTests();
		assert(model.learnCalls.length === calls && learnSaves(room) === 0 && !noteTexts(room.agentId).includes("QUEUED-4410"), `nothing is learned or paid for, got ${model.learnCalls.length - calls} calls`);
		assert(filesHolding(room.dir, "QUEUED-4410").length === 0, `the words are in no file, got ${JSON.stringify(filesHolding(room.dir, "QUEUED-4410"))}`);
	});

	await row("D4 the room is told Delete conversation, never Forget: a new conversation's start text, and the correction a conversation begun before gets, with Memory on or off; one on today's lines gets none; a new conversation's start text names neither", async () => {
		for (const rules of ["learning", "memory-off"] as const) {
			const now = startText(rules);
			assert(now.includes(NEW_PART) && !now.includes("Forget removes the conversation"), `${rules}: the start text names Delete conversation`);
			assert(kernelRulesNowInForceSection(now) === "", `${rules}: a conversation on today's lines gets no correction, got ${kernelRulesNowInForceSection(now)}`);
			for (const line of linesBefore(rules)) {
				const old = frozenWith(rules, line);
				assert(old.includes(line) && !old.includes(lineOf(now)), `${rules}: the frozen start text holds the old line`);
				const told = kernelRulesNowInForceSection(old);
				assert(told.includes("## Rules now in force") && told.includes(`Your Memory on screen line now reads:\n\n${lineOf(now)}`), `${rules}: a conversation begun before is told the line as it reads now, got ${JSON.stringify(told)}`);
			}
		}
		const room = makeRoom("start text");
		const boot = buildPersistentAgentBootContext({ agentId: room.agentId, conversationId: room.threadId, sessionId: null, model: CHAT as any }).systemPrompt;
		// How to delete a conversation is looked up in the guide, so the start text can't hold an old name for it.
		assert(!boot.includes("Memory on screen:") && !/\bForget\b/.test(boot) && kernelRulesNowInForceSection(boot) === "", "a room's new conversation reads no line on the memory screen, no Forget, and gets no correction");
	});

	await row("D13 a conversation begun before the switch was called Learning, with its Memory switch line, Forget or Delete conversation in it, Learning on or off: it is told the line as it reads now, with the Learning switch", async () => {
		for (const rules of ["learning", "memory-off"] as const) {
			const now = lineOf(startText(rules));
			assert(now.includes("the Learning switch in the + menu of the message box"), `${rules}: today's line names the Learning switch, got ${now}`);
			for (const line of [now, now.replace(NEW_PART, "Forget removes the conversation.")]) {
				const before = placesBefore(line).replace("the Learning switch", "the Memory switch");
				const told = kernelRulesNowInForceSection(frozenWith(rules, before));
				assert(told.includes(`Your Memory on screen line now reads:\n\n${now}`), `${rules}: a conversation that froze "${before}" is told the line as it reads now, got ${JSON.stringify(told)}`);
			}
		}
	});

	await row("D5 a shared server: Forget's preview, the room's rules and the delete's reach are as before: no count of summaries, today's line with no correction, and the room's other conversations stay", async () => {
		const here = fileURLToPath(import.meta.url);
		const child = spawn(process.execPath, [...process.execArgv, here], { env: { ...process.env, DELETE_SMOKE_SHARED: "1" } });
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => (out += chunk));
		child.stderr.on("data", (chunk) => (err += chunk));
		const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
		const line = out.split("\n").find((each) => each.startsWith("ANSWERS "));
		assert(code === 0 && line, `the shared child answered, got ${code}: ${out.slice(-400)} ${err.slice(-1200)}`);
		const got = JSON.parse(line.slice("ANSWERS ".length));
		assert(got.preview.status === 200 && JSON.stringify(Object.keys(got.preview.body)) === JSON.stringify(["clears"]) && got.preview.body.clears.notes === 0 && got.preview.body.clears.proposals === 0, `the preview is Forget's count alone, got ${JSON.stringify(got.preview)}`);
		assert(got.rules.learning === "" || !got.rules.learning.includes("Memory on screen"), `no memory screen correction there, got ${JSON.stringify(got.rules.learning)}`);
		assert(got.rules.kernel.includes(TODAY_LINE) && !got.rules.kernel.includes("Delete conversation"), "the kernel keeps today's line");
		assert(got.forget === 200, `Forget goes, got ${got.forget}`);
		assert(got.others.every((record: { state: string; closedReason: string; items: number }) => record.state === "closed" && record.closedReason === "checkpoint" && record.items === 1) && got.words > 0, `the room's other conversations stay as they were, got ${JSON.stringify(got.others)} with ${got.words} files`);
	});
} finally {
	model.close();
}

if (failures.length) {
	console.error(`delete-conversation-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("delete-conversation-smoke: ok");
process.exit(0);
