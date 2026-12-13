// The setup the segment smokes share: a scratch home with a room model, rooms
// whose one-chat switch is on, and conversations whose turns the runtime writes
// to real session files, with their items saved as the page saves them.
//
// The home's environment is set when `openSegmentHome` runs, before the room
// modules load: a smoke calls it before importing any of them. Given a home a
// smoke server runs on (size-limit-setup.ts), it works on that one, so the
// server and the smoke read the same rooms.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useScratchHome } from "./size-limit-setup.js";

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

/** Rows that run in order and report each; `failures` names the ones that failed. */
export function rowRunner() {
	const failures: string[] = [];
	const row = async (name: string, run: () => Promise<void> | void): Promise<void> => {
		try {
			await run();
			console.log(`  ok  ${name}`);
		} catch (error) {
			console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
			failures.push(name);
		}
	};
	return { row, failures };
}

export const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };

const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

/** An answer as the runtime writes it; `failed` makes it a failed try with these words. */
export const answerMessage = (text: string, failed?: string) => ({
	role: "assistant",
	content: failed ? [] : [{ type: "text", text }],
	api: "openai-completions",
	provider: MODEL.provider,
	model: MODEL.model,
	usage,
	stopReason: failed ? "error" : "stop",
	...(failed ? { errorMessage: failed } : {}),
	timestamp: Date.now(),
});

export async function openSegmentHome(name: string, serverHome?: string) {
	const tempRoot = serverHome ?? fs.mkdtempSync(path.join(os.tmpdir(), `exxperts-${name}-`));
	const home = serverHome ?? path.join(tempRoot, "home");
	const agentDir = path.join(home, ".exxperts", "agent");
	const appRoot = path.join(home, ".exxperts", "app");
	const agentsRoot = path.join(appRoot, "personalized-agents");
	const cwd = path.join(tempRoot, "cwd");
	for (const dir of [agentsRoot, agentDir, appRoot, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (!serverHome) fs.writeFileSync(path.join(appRoot, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }, null, 2), { mode: 0o600 });
	if (!serverHome) fs.writeFileSync(path.join(appRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
	useScratchHome(home);
	process.env.LOG_LEVEL ??= "warn";

	const agents = await import("../src/persistent-agents.js");
	const { setOneChat } = await import("../src/one-chat-switch.js");
	const { withRoomSaveLock } = await import("../src/memory-commit.js");
	const { closeLiveSegmentLocked } = await import("../src/room-segment-close.js");

	let rooms = 0;
	const newRoom = (on = true) => {
		rooms += 1;
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: `Segment Room ${rooms}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		// A room made on the desktop starts as one chat; asked off, it is switched off.
		setOneChat(agentId, on);
		return agentId;
	};

	/** A conversation the room has open, with its session file: turns appended through the runtime, items saved as the page saves them. */
	const openConversation = (agentId: string) => {
		const threadId = `c_${crypto.randomUUID()}`;
		const created = agents.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items: [] }, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd }) }).thread;
		const roomDir = agents.createPersistentAgentInstance(agentId).rootDir;
		const items: { kind: string; id: string; text: string }[] = [];
		let count = 0;
		let started = false;
		const runtimeOf = () => {
			const thread = agents.getPersistentAgentThread(agentId, threadId)!;
			if (thread.runtime.kind !== "pi-session-jsonl") throw new Error("no session file");
			return thread.runtime;
		};
		const session = () => agents.openPersistentAgentPiSessionManager(agentId, runtimeOf(), cwd);
		const sessionFile = () => path.join(roomDir, runtimeOf().sessionFileRelPath);
		const save = () => agents.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items });
		/** A new session opens with its model and thinking level, as the runtime writes them (sdk.ts). */
		const opening = (manager: ReturnType<typeof session>) => {
			if (started) return;
			manager.appendModelChange(MODEL.provider, MODEL.model);
			manager.appendThinkingLevelChange("medium");
			started = true;
		};
		return {
			agentId,
			threadId,
			roomDir,
			created,
			items,
			session,
			sessionFile,
			/** Appends turns to the session file and saves their items; returns each turn's user and answer entry ids. */
			say(n: number, manager = session()): { user: string; answer: string }[] {
				opening(manager);
				const ids: { user: string; answer: string }[] = [];
				for (let at = 0; at < n; at += 1) {
					count += 1;
					const text = `turn ${String(count).padStart(3, "0")}`;
					const user = manager.appendMessage({ role: "user", content: `${text} asks`, timestamp: Date.now() } as any);
					const answer = manager.appendMessage(answerMessage(`${text} answers`) as any);
					ids.push({ user, answer });
					items.push({ kind: "user", id: `${threadId}-u${count}`, text: `${text} asks` }, { kind: "assistant", id: `${threadId}-a${count}`, text: `${text} answers` });
				}
				save();
				return ids;
			},
			/** One turn whose question is these words, with an answer that doesn't repeat them; its user and answer entry ids. */
			sayWords(words: string, manager = session()): { user: string; answer: string } {
				opening(manager);
				count += 1;
				const user = manager.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
				const answer = manager.appendMessage(answerMessage(`turn ${count} noted`) as any);
				items.push({ kind: "user", id: `${threadId}-u${count}`, text: words }, { kind: "assistant", id: `${threadId}-a${count}`, text: `turn ${count} noted` });
				save();
				return { user, answer };
			},
		};
	};

	const close = (agentId: string, threadId: string, reason: "shortening" | "items" | "size" = "shortening") => withRoomSaveLock(agentId, () => closeLiveSegmentLocked(agentId, threadId, { reason }));

	/** Every file under a folder, by its path relative to it with forward slashes on every system, with its text. */
	const filesUnder = (dir: string): Map<string, string> => {
		const out = new Map<string, string>();
		const walk = (at: string) => {
			for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
				const file = path.join(at, entry.name);
				if (entry.isDirectory()) walk(file);
				else out.set(path.relative(dir, file).split(path.sep).join("/"), fs.readFileSync(file, "utf-8"));
			}
		};
		walk(dir);
		return out;
	};

	return { tempRoot, home, cwd, agents, newRoom, openConversation, close, filesUnder, end: () => (serverHome ? undefined : fs.rmSync(tempRoot, { recursive: true, force: true })) };
}
