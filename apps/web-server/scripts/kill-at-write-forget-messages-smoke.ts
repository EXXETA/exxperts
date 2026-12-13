// Every write step of a delete of a message, killed, restarted and checked (kill-at-write-harness.ts says how): her
// message in the chat's closed part, with the summary covering it carried into the open file; the chat's other words,
// an earlier conversation read in place and a note learned from it stay.
import os from "node:os";
import { AGENT, DELETED_WORDS, MODEL, ONE_CHAT, runKillMatrix, THREAD, webServerDir } from "./kill-at-write-harness.js";

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: the other kill smokes ran past 300 seconds there");
	process.exit(0);
}

/** Makes the prepared room one chat with a closed part, an earlier conversation read in place and a note. */
async function makeOneChat(): Promise<string[]> {
	const agents = await import("../src/persistent-agents.js");
	const memory = await import("../src/memory-entries-store.js");
	const entries = await import("../src/memory-entries.js");
	const { withRoomSaveLock } = await import("../src/memory-commit.js");
	const { setOneChat } = await import("../src/one-chat-switch.js");
	const { adoptConversationLocked, closeLiveSegmentLocked } = await import("../src/room-segment-close.js");
	setOneChat(AGENT, true);
	const turns = [DELETED_WORDS.closed, "go on", DELETED_WORDS.live].map((words, at) => ({ id: `u_one_${at}`, user: `Please ${words}.`, answer: `I ${words}.` }));
	const items = turns.flatMap(({ id, user, answer }) => [{ kind: "user", id, text: user }, { kind: "assistant", id: `${id}-a1`, text: answer }]);
	const chat = agents.writePersistentAgentThread(AGENT, ONE_CHAT, { state: "active", origin: "home", model: MODEL, items }, { createRuntime: ({ model }: { model: any }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: AGENT, threadId: ONE_CHAT, model, cwd: webServerDir }) });
	const session = agents.openPersistentAgentPiSessionManager(AGENT, chat.thread.runtime as any, webServerDir);
	let newest = "";
	for (const { user, answer } of turns) {
		newest = session.appendMessage({ role: "user", content: user, timestamp: Date.now() } as any);
		session.appendMessage({ role: "assistant", content: [{ type: "text", text: answer }], api: "openai-completions", provider: MODEL.provider, model: MODEL.model, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() } as any);
	}
	// What an older summary set aside is what a close closes.
	session.appendCompaction(`Earlier: ${DELETED_WORDS.closed}.`, newest, 0);
	// An earlier conversation becomes a part before the chat closes one of its own.
	const adopted = await withRoomSaveLock(AGENT, () => adoptConversationLocked(AGENT, ONE_CHAT, THREAD));
	const closed = await withRoomSaveLock(AGENT, () => closeLiveSegmentLocked(AGENT, ONE_CHAT, { reason: "items" }));

	const runtime = agents.getPersistentAgentThread(AGENT, THREAD)!.runtime;
	const messages = agents.openPersistentAgentPiSessionManager(AGENT, runtime as any, webServerDir).getEntries().filter((entry) => entry.type === "message");
	const { doc } = memory.loadMemoryDocument(AGENT);
	const id = entries.formatEntryId(doc.nextEntryNumber);
	const next = entries.applyUserEdit(doc, { op: "add", topic: "Kill topic", kind: "fact", text: `The room ${DELETED_WORDS.note}.`, saved: "2026-01-01" }).doc;
	const note = next.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === id)!;
	Object.assign(note, { origin: undefined, from: "chat-learn_kill", parts: `${THREAD}:${messages[0]!.id}..${messages.at(-1)!.id}` });
	memory.writeMemoryDocument(AGENT, next, { why: "user_edit", snapshotLabel: "edit", operation: "add", entryId: id });
	return [...(adopted ? [] : ["the earlier conversation did not become a part of the chat"]), ...(closed ? [] : ["the chat closed no part"])];
}

await runKillMatrix(["forget-messages"], makeOneChat);
