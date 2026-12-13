// The numbers a one-chat room shortens by (room-shortening-numbers.ts roomNumbers), on the start text a room really
// boots with: rooms with about 10,000, 20,000 and 80,000 tokens of memory, on every window from 64K to 1M in 4K steps,
// counted 1:1 and with Claude's factor, the notes cut as the boot builder cuts them for each window. Everywhere the cut
// point (the net) leaves the margin under the runtime's own limit, the kept tail is less than the cut point and, outside
// the smallest band, less than the mark, so a learn at the mark reads something; and the chat's share is taken from what the window leaves after the start text: a room with 80,000 of memory on a 200K
// model is cut at 76,892 of chat, where the share taken before the start text cut it at 16,000.
//
// In-process, offline: no server, no model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-numbers-ladder-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const failures: string[] = [];
function row(name: string, run: () => void): void {
	try {
		run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

try {
	const { memoryFileOf } = await import("./size-limit-setup.js");
	const agents = await import("../src/persistent-agents.js");
	const { writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
	const { buildPersistentAgentBootContext } = await import("../src/persistent-agent-boot.js");
	const { roomToolListTokens } = await import("../src/persistent-room-tool-policy.js");
	const { resolvePersistentRoomEffectiveWorkspacePolicy } = await import("../src/persistent-room-workspace-policy.js");
	const { roomNumbers, SMALLEST_MARGIN, startTextTokens } = await import("../src/room-shortening-numbers.js");

	row("an 80,000-memory room on a 200K model, start text 103,885: cut at 76,892 of chat, keeping 12,815", () => {
		const numbers = roomNumbers({ provider: "p", model: "gpt-x", contextWindow: 200_000 }, 103_885);
		assert(numbers.net === 76_892 && numbers.keptTail === 12_815 && !numbers.smallest, `got net ${numbers.net}, kept ${numbers.keptTail}, smallest ${numbers.smallest}`);
	});

	const windows: number[] = [];
	for (let window = 64_000; window <= 1_000_000; window += 4_000) windows.push(window);
	for (const memory of [10_000, 20_000, 80_000]) {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: `Numbers ${memory}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const instance = agents.createPersistentAgentInstance(agentId);
		fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), memoryFileOf(agentId, memory), "utf-8");
		writePersistentRoomMaintenanceSettings(agentId, { memoryBudgetTokens: memory });
		const conversationId = `c_numbers_${memory}`;
		const tools = roomToolListTokens(agentId, resolvePersistentRoomEffectiveWorkspacePolicy(agentId, conversationId));
		for (const model of ["gpt-ladder", "claude-ladder"]) {
			row(`memory ${memory}, ${model}: on every window from 64K to 1M the cut point leaves the margin under the runtime's limit, and keeps less than it cuts at`, () => {
				let tightest = { slack: Number.POSITIVE_INFINITY, at: 0 };
				for (const contextWindow of windows) {
					const boot = buildPersistentAgentBootContext({ agentId, conversationId, sessionId: null, model: { provider: "p", model } }, { window: { contextWindow, maxOutputTokens: 16_384 } });
					const numbers = roomNumbers({ provider: "p", model, contextWindow }, startTextTokens(boot.systemPrompt, tools));
					assert(numbers.net <= numbers.chatRoom - SMALLEST_MARGIN, `${contextWindow}: start text ${numbers.startText} and cut point ${numbers.net} pass the runtime's limit ${numbers.runtimeLimit} less ${SMALLEST_MARGIN}`);
					assert(numbers.keptTail < numbers.net, `${contextWindow}: kept ${numbers.keptTail}, cut at ${numbers.net}`);
					assert(numbers.smallest || numbers.mark > numbers.keptTail, `${contextWindow}: outside the smallest band the mark ${numbers.mark} passes the kept tail ${numbers.keptTail}`);
					const slack = numbers.chatRoom - numbers.net;
					if (slack < tightest.slack) tightest = { slack, at: contextWindow };
				}
				console.log(`      tightest: ${tightest.slack} under the runtime's limit, at ${tightest.at}`);
			});
		}
	}
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`shortening-numbers-ladder-smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("shortening-numbers-ladder-smoke: passed");
