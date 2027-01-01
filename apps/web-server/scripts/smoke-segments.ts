// A home a later release wrote, for the segment smokes: one conversation as
// closed segments and the live conversation after them, in exactly the shape
// room-segments.ts names. Each closed segment has its own session file and
// start text; every session file after the first opens with its summary as a
// compaction entry and carries the segment before's kept tail (its last turn);
// a marks file sits beside every session file that has a marked entry. App code
// writes none of this; only the smokes do.
//
// Call it after the smoke has pointed HOME and EXXETA_PERSISTENT_AGENTS_ROOT at
// its own home: the room modules load on the first call.
import fs from "node:fs";
import path from "node:path";

export interface SegmentTurn {
	user: string;
	answer: string;
	/** The person's message was sent with Learning off, or forgotten: its entry is named in the marks. */
	mark?: "learningOff" | "forgotten";
	/** When it was said, as an ISO time; now without it. */
	saidAt?: string;
}

export interface WrittenSegments {
	/** Each closed segment's screen items, oldest first. */
	closed: { id: string; text: string }[][];
	/** The live conversation's screen items. */
	live: { id: string; text: string }[];
	/** Each closed segment's file, oldest first. */
	segmentFiles: string[];
	/** Each closed segment's session file and start text, then the live conversation's. */
	sessionFiles: string[];
	bootPrompts: string[];
}

const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };

const answerMessage = (text: string) => ({
	role: "assistant",
	content: [{ type: "text", text }],
	api: "openai-completions",
	provider: MODEL.provider,
	model: MODEL.model,
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	stopReason: "stop",
	timestamp: Date.now(),
});

/**
 * Writes `segments` as closed segments of `threadId` and `live` as its live
 * conversation, the room's open one. `plant` goes into every closed segment's
 * start text and marks file, so a smoke can look for it there.
 */
export async function writeSegmentedConversation(input: {
	agentId: string;
	threadId: string;
	cwd: string;
	segments: SegmentTurn[][];
	live: SegmentTurn[];
	plant?: string;
	closedAt?: string;
}): Promise<WrittenSegments> {
	const agents = await import("../src/persistent-agents.js");
	const { agentId, threadId, cwd } = input;
	const roomDir = agents.createPersistentAgentInstance(agentId).rootDir;
	const written: WrittenSegments = { closed: [], live: [], segmentFiles: [], sessionFiles: [], bootPrompts: [] };
	let carried: SegmentTurn | null = null;
	const parts = [...input.segments, input.live];
	for (const [index, turns] of parts.entries()) {
		const isLive = index === input.segments.length;
		const seq = index + 1;
		const fileId = isLive ? threadId : `${threadId}-s${String(seq).padStart(6, "0")}`;
		// A closed segment's session file and start text are named after the conversation, as the contract asks.
		const closedName = `${threadId}.${String(seq).padStart(6, "0")}`;
		const fileTurns: SegmentTurn[] = carried ? [carried, ...turns] : [...turns];
		// The screen holds a closed segment's stretch; its last turn is the kept tail, shown with the next segment.
		const shown = isLive ? fileTurns : fileTurns.slice(0, -1);
		const items = shown.flatMap((turn, at) => [
			{ kind: "user", id: `${fileId}-u${at}`, text: turn.user },
			{ kind: "assistant", id: `${fileId}-a${at}`, text: turn.answer },
		]);
		const created = isLive
			? agents.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items }, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd }) }).thread.runtime
			: agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: fileId, model: MODEL, cwd });
		if (created.kind !== "pi-session-jsonl") throw new Error(`${fileId} has no session file`);
		const runtime = isLive ? created : {
			...created,
			sessionFileRelPath: `runtime/pi-sessions/${closedName}.jsonl`,
			bootPromptSnapshotRelPath: `runtime/pi-sessions/${closedName}.boot-prompt.txt`,
		};
		if (!isLive) {
			fs.renameSync(path.join(roomDir, created.sessionFileRelPath), path.join(roomDir, runtime.sessionFileRelPath));
			fs.renameSync(path.join(roomDir, created.bootPromptSnapshotRelPath), path.join(roomDir, runtime.bootPromptSnapshotRelPath));
		}
		const session = agents.openPersistentAgentPiSessionManager(agentId, runtime, cwd);
		if (index > 0) session.appendCompaction(`What the conversation covered before part ${seq}.`, "seeded", 0);
		const marks: { learningOff: string[]; forgotten: string[] } = { learningOff: [], forgotten: [] };
		let stretchEndsAt = "";
		for (const [at, turn] of fileTurns.entries()) {
			const saidAt = turn.saidAt ? { timestamp: Date.parse(turn.saidAt) } : {};
			const user = session.appendMessage({ role: "user", content: turn.user, timestamp: Date.now(), ...saidAt } as any);
			const answer = session.appendMessage({ ...answerMessage(turn.answer), ...saidAt } as any);
			if (turn.mark) marks[turn.mark].push(user);
			if (isLive || at < fileTurns.length - 1) stretchEndsAt = answer;
		}
		const sessionFile = path.join(roomDir, runtime.sessionFileRelPath);
		const bootPrompt = path.join(roomDir, runtime.bootPromptSnapshotRelPath);
		if (marks.learningOff.length || marks.forgotten.length || (input.plant && !isLive)) {
			fs.writeFileSync(`${sessionFile}.marks.json`, `${JSON.stringify({ schemaVersion: 1, ...marks, ...(input.plant && !isLive ? { plant: input.plant } : {}) })}\n`);
		}
		written.sessionFiles.push(sessionFile);
		written.bootPrompts.push(bootPrompt);
		if (isLive) {
			written.live = items;
			agents.writePersistentAgentRuntimeState(agentId, { state: "active", activeThreadId: threadId, model: MODEL });
			break;
		}
		// A start text a later release rebuilt at the close: the plant stands for what it carried.
		if (input.plant) fs.appendFileSync(bootPrompt, `\n${input.plant}\n`);
		const dir = path.join(roomDir, "runtime", "segments", threadId);
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `${String(seq).padStart(6, "0")}.json`);
		fs.writeFileSync(file, `${JSON.stringify({
			schemaVersion: 1,
			conversationId: threadId,
			seq,
			closedAt: input.closedAt ?? new Date().toISOString(),
			items,
			session: { sessionFileRelPath: runtime.sessionFileRelPath, sessionId: runtime.sessionId, bootPromptSnapshotRelPath: runtime.bootPromptSnapshotRelPath, stretchEndsAt },
		})}\n`);
		written.closed.push(items);
		written.segmentFiles.push(file);
		carried = fileTurns.at(-1)!;
	}
	return written;
}
