// "Too small for this room" holds for every smaller window once it holds for
// one. The model panel's read (`freshFits`) over a ladder of windows, at a
// memory of about 20,000 and about 80,000 tokens, on the desktop where notes
// are cut to fit: once a window reads too small, every smaller window does too,
// and the largest windows fit. Against a real spawned server, through the route
// the page reads.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { memoryFileOf } from "./size-limit-setup.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const failures: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) {
		failures.push(message);
		console.log(`  FAIL  ${message}`);
	} else console.log(`  ok  ${message}`);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-too-small-ladder-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
const threadCwd = path.join(tempRoot, "cwd");
for (const dir of [agentsRoot, agentDir, threadCwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const PROVIDER = "fake-ladder";
// Every 2,048 tokens from 8K to 200K: one model each, all with the same output cap.
const WINDOWS = Array.from({ length: (200_704 - 8_192) / 2_048 + 1 }, (_, i) => 8_192 + i * 2_048);
const idOf = (window: number) => `ladder-${window}`;

async function api(pathname: string): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			[PROVIDER]: {
				name: "Fake Ladder",
				baseUrl: "http://127.0.0.1:9/v1",
				api: "openai-completions",
				models: WINDOWS.map((window) => ({ id: idOf(window), name: idOf(window), contextWindow: window, maxTokens: 4_096 })),
			},
		},
	}), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [PROVIDER]: { type: "api_key", key: "synthetic-ladder" } }), { mode: 0o600 });
	const biggest = { provider: PROVIDER, model: idOf(WINDOWS.at(-1)!) };
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-ladder", providerId: PROVIDER, label: "Fake Ladder", roomModels: WINDOWS.map(idOf), learnModel: biggest.model, reviewMemoryModel: biggest.model },
	] }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-ladder" }), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const { writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
	const rooms: Array<{ memory: number; agentId: string; conversationId: string }> = [];
	for (const memory of [20_000, 80_000]) {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: `Ladder Room ${memory}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const instance = agents.createPersistentAgentInstance(agentId);
		fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), memoryFileOf(agentId, memory), "utf-8");
		writePersistentRoomMaintenanceSettings(agentId, { memoryBudgetTokens: memory });
		roomModels.writeRoomModels(agentId, { conversation: biggest, memory: biggest });
		const conversationId = `c_ladder_${memory}`;
		agents.writePersistentAgentThread(agentId, conversationId, { state: "active", origin: "home", model: biggest, items: [] }, {
			createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: conversationId, model, cwd: threadCwd }),
		});
		rooms.push({ memory, agentId, conversationId });
	}

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	for (const { memory, agentId, conversationId } of rooms) {
		const read = await api(`/api/persistent-agents/${agentId}/threads/${conversationId}/model-options`);
		check(read.status === 200 && Array.isArray(read.body?.models), `memory ${memory}: the panel's read answers (${read.status})`);
		const fresh = new Map<number, boolean>((read.body?.models ?? []).map((row: any) => [Number(String(row.model).slice("ladder-".length)), row.freshFits === true]));
		check(WINDOWS.every((window) => fresh.has(window)), `memory ${memory}: every window on the ladder is read`);
		const fitting = WINDOWS.filter((window) => fresh.get(window));
		const tooSmall = WINDOWS.filter((window) => !fresh.get(window));
		check(fresh.get(WINDOWS.at(-1)!) === true, `memory ${memory}: the largest window fits`);
		check(fresh.get(WINDOWS[0]!) === false, `memory ${memory}: the smallest window is too small`);
		const smallestFitting = Math.min(...fitting);
		const fitsBelowTooSmall = fitting.filter((window) => tooSmall.some((small) => small > window));
		check(fitsBelowTooSmall.length === 0, `memory ${memory}: no window fits below a window that is too small (too small up to ${Math.max(...tooSmall)}, fitting from ${smallestFitting}${fitsBelowTooSmall.length ? `; fitting below that: ${fitsBelowTooSmall.join(", ")}` : ""})`);
	}
} catch (error) {
	console.error(serverOutput.join("").slice(-8000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`too-small-ladder-smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("too-small-ladder-smoke: passed");
