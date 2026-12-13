// A conversation held and remembered the way the product does it, for the smokes that read what a room can search:
// a Pi-backed thread with real turns in its session file, then a checkpoint built from that file and the approved
// Recent Context entry written by the real write. Load it with `await import` once the smoke's HOME and rooms root are
// set: the room modules read them when they load.

import fs from "node:fs";
import path from "node:path";

const {
	buildPersistentAgentCheckpointTranscriptSource,
	createPersistentAgentPiSessionJsonlThreadRuntime,
	openPersistentAgentPiSessionManager,
	parseCheckpointApprovalRequest,
	writeApprovedCheckpoint,
	writePersistentAgentThread,
} = await import("../src/persistent-agents.js");
const { markMessageAuthor } = await import("../src/edit-last-message.js");

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

export interface Turn {
	speaker: "user" | "assistant";
	text: string;
	/** Who sent a user message, marked as a shared server marks it; a desktop message names nobody. */
	from?: { person: string; space: string };
}

export interface RememberKit {
	/** One conversation as a room holds it before anyone presses Remember: never indexed. */
	converse(agentId: string, conversationId: string, turns: readonly Turn[]): void;
	/**
	 * One conversation remembered: its Recent Context entry says `summary`, its transcript keeps the words. The Recent
	 * Context id the write minted and the checkpoint id, read back off the event record the corpus reads.
	 */
	remember(agentId: string, conversationId: string, title: string, summary: string, turns: readonly Turn[], now: Date): { rcId: string; checkpointId: string; items: ReadonlyArray<{ kind: string; text?: string }> };
}

export function rememberKit(input: { root: string; threadCwd: string; model: { provider: string; model: string; label?: string } }): RememberKit {
	const { root, threadCwd, model: MODEL } = input;
	const converse: RememberKit["converse"] = (agentId, conversationId, turns) => {
		const write = writePersistentAgentThread(agentId, conversationId, {
			state: "active",
			origin: "home",
			model: MODEL,
			items: [{ kind: "user", id: "display-user", text: "The display cache, which is not the transcript." }],
		}, {
			createRuntime: ({ model }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: conversationId, model, cwd: threadCwd }),
		});
		check(write.thread.runtime.kind === "pi-session-jsonl", `${conversationId} should be backed by a session file`);
		const session = openPersistentAgentPiSessionManager(agentId, write.thread.runtime, threadCwd);
		for (const turn of turns) {
			if (turn.speaker === "user") {
				const message = { role: "user", content: turn.text, timestamp: Date.now() };
				session.appendMessage(message as any);
				if (turn.from) check(markMessageAuthor({ sessionManager: session } as any, message, turn.from), "the message is marked with who sent it");
				continue;
			}
			session.appendMessage({
				role: "assistant",
				content: [{ type: "text", text: turn.text }],
				api: "responses" as any,
				provider: MODEL.provider as any,
				model: MODEL.model,
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: Date.now(),
			} as any);
		}
	};
	const remember: RememberKit["remember"] = (agentId, conversationId, title, summary, turns, now) => {
		converse(agentId, conversationId, turns);
		const l1bPath = path.join(root, agentId, "L1b", "current.md");
		const { items, source } = buildPersistentAgentCheckpointTranscriptSource({ agentId, conversationId, l1b: fs.readFileSync(l1bPath, "utf-8"), runtimeCwd: threadCwd });
		const approvedRecentContext = [
			`### RC-DRAFT | CLOSED | ${now.toISOString().slice(0, 10)} | ${title}`,
			"",
			`**Session arc:** ${summary}`,
			"",
			"**Body:**",
			`- ${summary}`,
			"",
			"**Parked:**",
			"None",
			"",
		].join("\n");
		const parsed = parseCheckpointApprovalRequest({
			conversationId,
			model: MODEL,
			density: "compact",
			proposal: { agentId, conversationId, sessionId: null, writesMemory: false, source },
			approvedRecentContext,
		}, agentId);
		const written = writeApprovedCheckpoint(parsed.request, parsed.warnings, now, { runtimeCwd: threadCwd });
		const record = JSON.parse(fs.readFileSync(path.join(root, agentId, "events", "checkpoint", `${written.checkpointId}.json`), "utf-8"));
		check(typeof record.recentContextId === "string" && record.recentContextId.length > 0, `the checkpoint event for ${conversationId} should name the Recent Context entry it wrote`);
		check(typeof record.runtimeBoundary?.oldSessionFileRelPath === "string", `the checkpoint event for ${conversationId} should name the session file of the conversation it closed`);
		return { rcId: record.recentContextId, checkpointId: written.checkpointId, items };
	};
	return { converse, remember };
}
