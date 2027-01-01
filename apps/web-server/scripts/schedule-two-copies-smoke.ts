// Two copies of the app on one data folder (an older one left running beside a new one, on another port) both look for
// what is due. Each due time of a task gets one run, whichever copy comes first, and the run is claimed once.
//
// Two real processes scan the same rooms at the same moments, over many due times. Throwaway HOME, no AI.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOMS = 4;
const DUE_TIMES = 25;
const FIRST = Date.parse("2026-01-01T00:00:30.000Z");

if (process.argv[2] === "copy") {
	const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
	const { claimBackgroundRunLease, listBackgroundRuns } = await import("../src/background-runs.js");
	const [rooms, together] = process.argv.slice(3) as [string, string];
	process.stdout.write("ready\n");
	while (!fs.existsSync(together)) await new Promise((resolve) => setTimeout(resolve, 5));
	const from = Number(fs.readFileSync(together, "utf8"));
	const mine = { made: [] as string[], claimed: [] as string[], problems: [] as string[] };
	for (let n = 0; n < DUE_TIMES; n++) {
		// Both begin each look in the same millisecond.
		while (Date.now() < from + n * 100) { /* no timer is exact enough */ }
		for (const roomId of rooms.split(",")) {
			for (const item of scanPersistentRoomScheduleDueRuns({ roomId, now: new Date(FIRST + n * 60_000) }).items) {
				if (item.action === "error") mine.problems.push(String(item.reason));
				if (item.action !== "created") continue;
				mine.made.push(item.runId!);
			}
		}
	}
	// Both then reach for every run there is. One held by the other copy this moment is tried again, as the app's next look does.
	for (const { runId } of listBackgroundRuns({ limit: 1_000 })) {
		for (let tries = 0; tries < 20; tries++) {
			try {
				if (claimBackgroundRunLease({ runId, workerId: `copy-${process.pid}` })) mine.claimed.push(runId);
				break;
			} catch { await new Promise((resolve) => setTimeout(resolve, 5)); }
		}
	}
	process.stdout.write(`${JSON.stringify(mine)}\n`);
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-two-copies-"));
const appDir = path.join(home, ".exxperts", "app");
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }));
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(home, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(appDir, "personalized-agents");

try {
	const { listBackgroundRuns } = await import("../src/background-runs.js");
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const rooms = Array.from({ length: ROOMS }, (_, n) => {
		const roomId = String(createPersistentAgentFromScaffoldInput({ displayName: `Two Copies ${n}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
		addPersistentRoomScheduleJob(roomId, { name: "every minute", type: "interval", schedule: "1m", prompt: "Synthetic.", now: new Date(FIRST - 90_000) });
		return roomId;
	});
	const together = path.join(home, "together");
	const copies = [1, 2].map(() => {
		const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "copy", rooms.join(","), together], { env: process.env, stdio: ["ignore", "pipe", "inherit"] });
		let said = "";
		let ready!: () => void;
		const up = new Promise<void>((resolve) => { ready = resolve; });
		child.stdout.on("data", (part) => { said += String(part); if (said.includes("ready\n")) ready(); });
		const ended = new Promise<{ made: string[]; claimed: string[]; problems: string[] }>((resolve, reject) => child.once("close", (code) => (code === 0 ? resolve(JSON.parse(said.split("\n")[1]!)) : reject(new Error(`a copy ended with ${code}`)))));
		return { up, ended };
	});
	await Promise.all(copies.map(({ up }) => up));
	fs.writeFileSync(`${together}.tmp`, String(Date.now() + 200));
	fs.renameSync(`${together}.tmp`, together);
	const [one, other] = await Promise.all(copies.map(({ ended }) => ended));

	const runs = listBackgroundRuns({ limit: 1_000 });
	const times = new Map<string, number>();
	for (const run of runs) times.set(`${run.source.schedulerJobId} ${run.source.dueAt}`, (times.get(`${run.source.schedulerJobId} ${run.source.dueAt}`) ?? 0) + 1);
	const twice = [...times.values()].filter((count) => count > 1).length;
	assert(twice === 0, `${twice} of ${times.size} due times got two runs`);
	assert(times.size === ROOMS * DUE_TIMES, `every due time gets its run, got ${times.size} of ${ROOMS * DUE_TIMES}`);
	assert(one!.problems.length + other!.problems.length === 0, `the copy that comes second takes it for done, got ${[...one!.problems, ...other!.problems][0]}`);
	const claimed = [...one!.claimed, ...other!.claimed];
	assert(claimed.length === times.size && new Set(claimed).size === claimed.length, `each run is claimed by one of them, got ${claimed.length} claims of ${times.size}`);
	assert(one!.made.length > 0 && other!.made.length > 0, `both copies had their turn, or this proves nothing: ${one!.made.length} and ${other!.made.length}`);
	console.log(`schedule two copies smoke: ok (${one!.made.length} and ${other!.made.length} of ${times.size} due times)`);
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
