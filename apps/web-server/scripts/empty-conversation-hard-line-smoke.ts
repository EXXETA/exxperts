// Hard line, deletion: clearing a conversation away as empty never deletes a turn of the person's or the model's.
// The two ways a leave clears one away, through the server's own routes:
//
//   - E1 the retirement of a conversation a Forget prepared: one whose session file holds a finished exchange its
//     screen items do not show yet (an answer that waits for a page's save) is refused and kept, files and all;
//     one that truly holds nothing is still cleared away.
//   - E2 the delete of a fresh conversation whose first message was stepped back (failed-prompt-step-back.ts), while
//     the person's held copy of that message is there: refused with the code the page keeps a conversation on, and kept.
//   - E3 once that copy is gone (sent on or removed), the same conversation is still refused and kept: its session file
//     still holds the message's words, off its path. One whose session file holds a turn on its path is refused; one
//     with no words at all is still cleared away.
//   - E4 a step back whose hand-back did not finish (the hold failed or was cut): the message's words are only in the
//     step back the session file still offers, so the delete is refused and the conversation kept.
//   - E5 a fresh conversation that shows only an earlier conversation's history (adopted, read in place) and keeps a
//     held message: refused and kept with the held message; with nothing held it is cleared away, and the earlier
//     conversation stays either way.
//   - S1 on a shared server, one person's delete or retirement of a conversation whose session file holds another
//     person's exchange its screen does not show: refused and kept; one with no words at all is cleared away.
//   - S2 on a shared server, another person's held message keeps the conversation from a delete, as in E2.
//
// The rooms are written in this process, then served by a real server on this home: first as the desktop, then as a
// shared server (team-room-shared-server.ts). No model is called.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };
const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
/** An answer as the runtime writes it; `failed` makes it a failed try with these words. */
const answerMessage = (text: string, failed?: string) => ({ role: "assistant", content: failed ? [] : [{ type: "text", text }], api: "openai-completions", provider: MODEL.provider, model: MODEL.model, usage, stopReason: failed ? "error" : "stop", ...(failed ? { errorMessage: failed } : {}), timestamp: Date.now() });

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-empty-conversation-hard-line-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const agentsRoot = path.join(appDir, "personalized-agents");
const cwd = path.join(tempRoot, "cwd");
for (const dir of [agentsRoot, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: MODEL.label }], maintenanceModel: MODEL.model }, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const agents = await import("../src/persistent-agents.js");
const { settleReturnedPrompt, stepBackFromFailedPrompt } = await import("../src/failed-prompt-step-back.js");
const { adoptConversationLocked } = await import("../src/room-segment-close.js");
const { dropHeldMessages, holdMoved, readHeldMessages } = await import("../src/held-messages-store.js");
const { KEEPS_MESSAGES_CODE } = await import("../src/held-message-limits.js");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}

type Manager = ReturnType<typeof agents.openPersistentAgentPiSessionManager>;

function makeRoom(displayName: string): string {
	return agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
}
function writeConversation(agentId: string, threadId: string, items: unknown[] = []) {
	return agents.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items }, {
		createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd }),
	}).thread;
}
/** The conversation's session, through the runtime's own writer. */
function sessionOf(agentId: string, threadId: string): Manager {
	const thread = agents.getPersistentAgentThread(agentId, threadId);
	assert(thread?.runtime.kind === "pi-session-jsonl", `${threadId} has a session file`);
	return agents.openPersistentAgentPiSessionManager(agentId, thread.runtime, cwd);
}
const sessionFile = (agentId: string, threadId: string) => agents.createPersistentAgentInstance(agentId).runtimePiSessionPath(threadId);
const userMessage = (text: string) => ({ role: "user", content: [{ type: "text", text }], timestamp: Date.now() }) as any;
/** A conversation a Forget prepared: the room's open conversation, nothing on its screen. */
function forgotten(agentId: string): string {
	writeConversation(agentId, "c_before", [{ kind: "user", id: "u_before", text: "Something said before the Forget." }]);
	const memento = agents.writePersistentAgentMementoBoundary(agentId, "c_before", new Date(), { runtimeCwd: cwd });
	const threadId = memento.postMemento.activeThreadId;
	assert(agents.getPersistentAgentThread(agentId, threadId)?.items.length === 0, "the prepared conversation shows nothing");
	return threadId;
}
/** As the runtime's navigateTree does for a person's message: the conversation goes on from that message's parent. */
const stepping = (manager: Manager) => ({
	sessionManager: manager as any,
	navigateTree: async (id: string) => {
		const entry = manager.getEntry(id);
		if (entry?.parentId) manager.branch(entry.parentId);
		else manager.resetLeaf();
		return { cancelled: false };
	},
});
/** A fresh conversation whose first message failed and was stepped back: off the conversation's path, nothing on screen, its words still offered. */
async function steppedBack(agentId: string, threadId: string, words: string): Promise<{ manager: Manager; stepBack: string }> {
	writeConversation(agentId, threadId);
	const manager = sessionOf(agentId, threadId);
	manager.appendMessage(userMessage(words));
	manager.appendMessage(answerMessage("", "the gateway refused the request") as any);
	const returned = await stepBackFromFailedPrompt(stepping(manager), { shown: words });
	assert(returned?.id, "the room stepped back from the message");
	assert(manager.getBranch().every((entry) => entry.type !== "message"), "the message is off the conversation's path");
	return { manager, stepBack: returned.id };
}
/** As the room's giveBack: the message held for the person first, then the step back settled. Returns the held copy's id. */
async function handedBack(agentId: string, threadId: string, words: string): Promise<string> {
	const { manager, stepBack } = await steppedBack(agentId, threadId, words);
	const held = `h_${stepBack}`;
	assert(holdMoved(agentId, threadId, [{ id: held, text: words, notSent: true, memoryOff: false }]).length === 0, "the message is held for the person");
	await settleReturnedPrompt(stepping(manager), false);
	return held;
}

/** A fresh conversation that shows only `earlier`'s history: `earlier` holds an exchange, and the new one reads it in place. */
function adoptingEarlier(agentId: string, earlier: string, threadId: string): void {
	writeConversation(agentId, earlier, [{ kind: "user", id: `u_${earlier}`, text: "What did we plan for spring?" }, { kind: "assistant", id: `a_${earlier}`, text: "A trip to Lisbon." }]);
	const before = sessionOf(agentId, earlier);
	before.appendMessage(userMessage("What did we plan for spring?"));
	before.appendMessage(answerMessage("A trip to Lisbon.") as any);
	writeConversation(agentId, threadId);
	assert(adoptConversationLocked(agentId, threadId, earlier), `${threadId} reads ${earlier} in place`);
}
/** A fresh conversation whose session file holds an exchange its screen items do not show: as the room writes one while its answer waits for a page's save. */
function exchangeUnsaved(agentId: string, threadId: string, question: string, answer: string): void {
	const manager = sessionOf(agentId, threadId);
	manager.appendMessage(userMessage(question));
	manager.appendMessage(answerMessage(answer) as any);
}

const KEEPS_ANSWER = "Keeps Answer";
const TRULY_EMPTY = "Truly Empty";
const HELD_STILL = "Held Still";
const HELD_GONE = "Held Gone";
const LIVE_TURN = "Live Turn";
const OFFER_OPEN = "Offer Open";
const FRESH_EMPTY = "Fresh Empty";
const ADOPTED_HELD = "Adopted Held";
const ADOPTED_ONLY = "Adopted Only";
const SHARED_EXCHANGE = "Shared Exchange";
const SHARED_PREPARED = "Shared Prepared";
const SHARED_EMPTY = "Shared Empty";
const SHARED_HELD = "Shared Held";
const BEN = { person: "smoke-person-b", space: "smoke-space" };
const rooms: Record<string, { agentId: string; threadId: string }> = {};

let server: ReturnType<typeof startSmokeServer> | undefined;
try {
	// E1: a finished exchange in the prepared conversation's session file, as the room writes it while the answer waits for a page's save.
	{
		const agentId = makeRoom(KEEPS_ANSWER);
		const threadId = forgotten(agentId);
		exchangeUnsaved(agentId, threadId, "What did we decide about the launch?", "We moved it to Thursday.");
		rooms[KEEPS_ANSWER] = { agentId, threadId };
	}
	{
		const agentId = makeRoom(TRULY_EMPTY);
		rooms[TRULY_EMPTY] = { agentId, threadId: forgotten(agentId) };
	}
	// E2: the first message stepped back; held for the person in one room, its held copy gone (sent on or removed) in the other.
	{
		const agentId = makeRoom(HELD_STILL);
		await handedBack(agentId, "c_held_still", "Please draft the memo.");
		rooms[HELD_STILL] = { agentId, threadId: "c_held_still" };
	}
	{
		const agentId = makeRoom(HELD_GONE);
		const held = await handedBack(agentId, "c_held_gone", "Please draft the memo.");
		dropHeldMessages(agentId, "c_held_gone", [held]);
		assert(readHeldMessages(agentId, "c_held_gone").length === 0, "the person removed the held message");
		rooms[HELD_GONE] = { agentId, threadId: "c_held_gone" };
	}
	{
		const agentId = makeRoom(OFFER_OPEN);
		await steppedBack(agentId, "c_offer_open", "Please draft the memo.");
		rooms[OFFER_OPEN] = { agentId, threadId: "c_offer_open" };
	}
	{
		const agentId = makeRoom(LIVE_TURN);
		writeConversation(agentId, "c_live_turn");
		exchangeUnsaved(agentId, "c_live_turn", "Summarise the report.", "Here is the summary.");
		rooms[LIVE_TURN] = { agentId, threadId: "c_live_turn" };
	}
	{
		const agentId = makeRoom(FRESH_EMPTY);
		writeConversation(agentId, "c_fresh_empty");
		rooms[FRESH_EMPTY] = { agentId, threadId: "c_fresh_empty" };
	}
	// E5: a fresh conversation showing only an earlier one's history; a held message in one room, nothing held in the other.
	{
		const agentId = makeRoom(ADOPTED_HELD);
		adoptingEarlier(agentId, "c_spring", "c_adopted_held");
		assert(holdMoved(agentId, "c_adopted_held", [{ id: "h_adopted", text: "Book the flights, please.", notSent: true, memoryOff: false }]).length === 0, "a message is held in the fresh conversation");
		rooms[ADOPTED_HELD] = { agentId, threadId: "c_adopted_held" };
	}
	{
		const agentId = makeRoom(ADOPTED_ONLY);
		adoptingEarlier(agentId, "c_spring", "c_adopted_only");
		rooms[ADOPTED_ONLY] = { agentId, threadId: "c_adopted_only" };
	}
	// S1 and S2, served later as a shared server: the words in each are Ben's, never Lena's, who leaves.
	{
		const agentId = makeRoom(SHARED_EXCHANGE);
		writeConversation(agentId, "c_shared_exchange");
		exchangeUnsaved(agentId, "c_shared_exchange", "Ben asks: which vendor did we pick?", "You picked the second vendor.");
		rooms[SHARED_EXCHANGE] = { agentId, threadId: "c_shared_exchange" };
	}
	{
		const agentId = makeRoom(SHARED_PREPARED);
		const threadId = forgotten(agentId);
		exchangeUnsaved(agentId, threadId, "Ben asks: when is the audit?", "The audit is in March.");
		rooms[SHARED_PREPARED] = { agentId, threadId };
	}
	{
		const agentId = makeRoom(SHARED_EMPTY);
		writeConversation(agentId, "c_shared_empty");
		rooms[SHARED_EMPTY] = { agentId, threadId: "c_shared_empty" };
	}
	{
		const agentId = makeRoom(SHARED_HELD);
		writeConversation(agentId, "c_shared_held");
		assert(holdMoved(agentId, "c_shared_held", [{ id: "h_ben", text: "Ben's note for the room.", author: BEN, notSent: true, memoryOff: false }]).length === 0, "Ben's message is held");
		rooms[SHARED_HELD] = { agentId, threadId: "c_shared_held" };
	}

	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	/** Serves this home, as the desktop or as a shared server whose people the smoke names. */
	const serve = async (shared: boolean) => {
		await stopSmokeServer(server);
		server = startSmokeServer({ env: smokeHomeEnv(tempHome, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: "warn" }) as NodeJS.ProcessEnv }, shared ? { imports: [pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "team-room-shared-server.ts")).href] } : {});
		await waitForServer(server, baseUrl, 60_000);
	};
	await serve(false);

	// On the shared server, the request is Lena's (team-room-shared-server.ts): the words in its rooms are Ben's.
	const LENA = { cookie: "smoke_person=smoke-person-a" };
	const retire = (room: string, headers: Record<string, string> = {}) => authedFetch(`${baseUrl}/api/persistent-agents/${rooms[room]!.agentId}/runtime/discard-empty-prepared-boundary`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ threadId: rooms[room]!.threadId }) });
	const discard = (room: string, headers: Record<string, string> = {}) => authedFetch(`${baseUrl}/api/persistent-agents/${rooms[room]!.agentId}/threads/${rooms[room]!.threadId}`, { method: "DELETE", headers });
	const wordsKept = (room: string, label: string, ...words: string[]) => {
		const text = fs.readFileSync(sessionFile(rooms[room]!.agentId, rooms[room]!.threadId), "utf-8");
		assert(words.every((each) => text.includes(each)), `${label}: the words are in its session file`);
	};
	const kept = (room: string, label: string) => {
		const { agentId, threadId } = rooms[room]!;
		assert(agents.getPersistentAgentThread(agentId, threadId), `${label}: the conversation is kept`);
		assert(fs.existsSync(sessionFile(agentId, threadId)), `${label}: its session file is kept`);
		assert(agents.getPersistentAgentRuntimeState(agentId).activeThreadId === threadId, `${label}: it is still the room's open conversation`);
	};
	const clearedAway = (room: string, label: string) => {
		const { agentId, threadId } = rooms[room]!;
		assert(agents.getPersistentAgentThread(agentId, threadId) === null, `${label}: the conversation is gone`);
		assert(!fs.existsSync(sessionFile(agentId, threadId)), `${label}: its session file is gone`);
		assert(agents.getPersistentAgentRuntimeState(agentId).state === "idle", `${label}: the room is idle`);
	};
	const refusedToKeep = async (answer: Response, label: string) => {
		const body = await answer.json().catch(() => ({})) as { code?: unknown };
		assert(answer.status === 409, `${label}: refused, got ${answer.status} ${JSON.stringify(body)}`);
		assert(body.code === KEEPS_MESSAGES_CODE, `${label}: with the code the page keeps a conversation on, got ${JSON.stringify(body)}`);
	};

	await row("E1 a leave retires a conversation a Forget prepared whose session file holds a finished exchange its screen does not show yet: refused, and the exchange is kept; a truly empty one is cleared away", async () => {
		await refusedToKeep(await retire(KEEPS_ANSWER), "with an exchange");
		kept(KEEPS_ANSWER, "with an exchange");
		const words = fs.readFileSync(sessionFile(rooms[KEEPS_ANSWER]!.agentId, rooms[KEEPS_ANSWER]!.threadId), "utf-8");
		assert(words.includes("What did we decide about the launch?") && words.includes("We moved it to Thursday."), "with an exchange: both its message and its answer are in the session file");
		const empty = await retire(TRULY_EMPTY);
		assert(empty.status === 200, `truly empty: cleared away, got ${empty.status} ${await empty.text()}`);
		clearedAway(TRULY_EMPTY, "truly empty");
	});

	await row("E2 a leave deletes a fresh conversation whose first message was stepped back while the person's held copy of it is there: refused with the code the page keeps a conversation on, and kept with the held copy", async () => {
		await refusedToKeep(await discard(HELD_STILL), "held copy there");
		kept(HELD_STILL, "held copy there");
		assert(readHeldMessages(rooms[HELD_STILL]!.agentId, rooms[HELD_STILL]!.threadId).some((message) => message.text === "Please draft the memo."), "held copy there: the person's held message is kept");
	});

	await row("E3 the same once the held copy is gone (sent on or removed): refused and kept, its session file still holding the message's words off its path; one with a turn on its path is refused; one with no words at all is cleared away", async () => {
		await refusedToKeep(await discard(HELD_GONE), "held copy gone");
		kept(HELD_GONE, "held copy gone");
		wordsKept(HELD_GONE, "held copy gone", "Please draft the memo.");
		await refusedToKeep(await discard(LIVE_TURN), "a live turn");
		kept(LIVE_TURN, "a live turn");
		const empty = await discard(FRESH_EMPTY);
		assert(empty.status === 200, `no words at all: cleared away, got ${empty.status} ${await empty.text()}`);
		clearedAway(FRESH_EMPTY, "no words at all");
	});

	await row("E4 a leave deletes a fresh conversation whose first message was stepped back but never held (its hand-back did not finish): refused, and the words the step back still offers are kept", async () => {
		await refusedToKeep(await discard(OFFER_OPEN), "offer still open");
		kept(OFFER_OPEN, "offer still open");
		wordsKept(OFFER_OPEN, "offer still open", "Please draft the memo.");
	});

	await row("E5 a leave deletes a fresh conversation that shows only an earlier conversation's history and keeps a held message: refused, and kept with the held message; with nothing held it is cleared away, and the earlier conversation stays", async () => {
		await refusedToKeep(await discard(ADOPTED_HELD), "a held message");
		kept(ADOPTED_HELD, "a held message");
		assert(readHeldMessages(rooms[ADOPTED_HELD]!.agentId, rooms[ADOPTED_HELD]!.threadId).some((message) => message.text === "Book the flights, please."), "a held message: it is kept");
		const only = await discard(ADOPTED_ONLY);
		assert(only.status === 200, `nothing held: cleared away, got ${only.status} ${await only.text()}`);
		clearedAway(ADOPTED_ONLY, "nothing held");
		for (const room of [ADOPTED_HELD, ADOPTED_ONLY]) {
			const { agentId } = rooms[room]!;
			assert(agents.getPersistentAgentThread(agentId, "c_spring") && fs.readFileSync(sessionFile(agentId, "c_spring"), "utf-8").includes("A trip to Lisbon."), `${room}: the earlier conversation stays, words and all`);
		}
	});

	await serve(true);

	await row("S1 on a shared server, Lena's delete of a conversation whose session file holds Ben's exchange, and her retirement of a conversation a Forget prepared holding his, are refused and both kept; one with no words at all is cleared away", async () => {
		await refusedToKeep(await discard(SHARED_EXCHANGE, LENA), "his exchange, deleted");
		kept(SHARED_EXCHANGE, "his exchange, deleted");
		wordsKept(SHARED_EXCHANGE, "his exchange, deleted", "Ben asks: which vendor did we pick?", "You picked the second vendor.");
		await refusedToKeep(await retire(SHARED_PREPARED, LENA), "his exchange, retired");
		kept(SHARED_PREPARED, "his exchange, retired");
		wordsKept(SHARED_PREPARED, "his exchange, retired", "Ben asks: when is the audit?", "The audit is in March.");
		const empty = await discard(SHARED_EMPTY, LENA);
		assert(empty.status === 200, `no words at all: cleared away, got ${empty.status} ${await empty.text()}`);
		clearedAway(SHARED_EMPTY, "no words at all");
	});

	await row("S2 on a shared server, Lena's delete of a conversation where Ben's message is held: refused with the code the page keeps a conversation on, and kept with his held message", async () => {
		await refusedToKeep(await discard(SHARED_HELD, LENA), "his held message");
		kept(SHARED_HELD, "his held message");
		assert(readHeldMessages(rooms[SHARED_HELD]!.agentId, rooms[SHARED_HELD]!.threadId).some((message) => message.text === "Ben's note for the room."), "his held message: it is kept");
	});
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.log(`empty-conversation-hard-line-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("empty-conversation-hard-line-smoke passed");
