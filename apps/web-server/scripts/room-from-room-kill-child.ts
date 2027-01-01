// One child run of the kill rows of a new room from this room: a Create or an
// Undo, which may be killed at a write, or the next start after it. It runs on
// the home its environment names. room-from-room-kill-cuts.ts packs this file
// into one and starts it a few hundred times, so it finds nothing by its own place.
import fs from "node:fs";
import path from "node:path";

import { KILL_SOURCE, killTicked, type KillFacts } from "./room-from-room-kill-words.js";

// "create" makes a room from the kill source and "undo" undoes it; "check" is the next start, which scans for due
// tasks, sends the same request again and says what each room holds.
const CHILD = process.env.ROOM_FROM_ROOM_CHILD as "create" | "undo" | "check";
const home = process.env.ROOM_FROM_ROOM_HOME!;
const agentsRoot = process.env.EXXETA_PERSISTENT_AGENTS_ROOT!;

// These modules read the home as they load.
await import("../src/server-load-order.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { remoteRoomExposure } = await import("../src/request-checks.js");
await import("../src/room-routes.js");
await import("../src/room-schedule-routes.js");
await import("../src/room-runtime-routes.js");
await import("../src/room-thread-routes.js");
await import("../src/room-settings-routes.js");
await import("../src/memory-routes.js");
app.log.level = "silent";
const memoryEntries = await import("../src/memory-entries.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const runs = await import("../src/background-runs.js");
const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");

const KILL_TARGET = "Kill Target";
const KILL_DUE = new Date(Date.UTC(2026, 10, 9, 10, 5));
/** The kill rows' Create, as the page sends it: everything ticked, its own id, nothing moved. */
const KILL_CREATE = { name: KILL_TARGET, folder: { kind: "later" }, bring: { files: true, notes: true, instructions: true, skills: true, connectors: true, quote: true, items: killTicked(), tasks: killTicked() }, requestId: "kill-create-request" };
/** What the old room holds that a Create or an Undo must leave as it was, read from its files: its notes, its tasks with their next times, and its lines. */
function killFacts(roomId: string): KillFacts {
	const dir = path.join(agentsRoot, roomId);
	let notes = "";
	try {
		notes = JSON.stringify(memoryEntries.parseMemoryDocument(fs.readFileSync(path.join(dir, "L1b", "current.md"), "utf-8")).topics.map((topic) => [topic.section, topic.title, topic.entries.map((entry) => [entry.id, entry.text, entry.status ?? null])]));
	} catch { /* no memory */ }
	let tasks = "";
	try {
		tasks = JSON.stringify(JSON.parse(fs.readFileSync(schedules.persistentRoomScheduleStorePath(roomId), "utf-8")).jobs.map((job: any) => [job.id, job.name, job.enabled, job.nextRunAt]));
	} catch { /* no store */ }
	const lines: string[] = [];
	for (const file of [...(fs.existsSync(path.join(dir, "runtime", "threads")) ? fs.readdirSync(path.join(dir, "runtime", "threads")).filter((name) => name.endsWith(".json")).map((name) => path.join(dir, "runtime", "threads", name)) : []), path.join(dir, "runtime", "held-room-lines.json")]) {
		try {
			const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
			for (const item of [...(raw.items ?? []), ...(raw.lines ?? [])]) lines.push(String(item?.id));
		} catch { /* none there */ }
	}
	return { notes, tasks, lines: lines.sort() };
}

/** Where the kill rows' rooms stand, read from the files: the new room is `kill-target` once there. */
function killState(): Record<string, unknown> {
	const target = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const there = target !== null && fs.existsSync(path.join(agentsRoot, target, "agent.json"));
	const text = (roomId: string) => {
		try {
			return fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8");
		} catch {
			return "";
		}
	};
	const jobs = (roomId: string): any[] => {
		try {
			return JSON.parse(fs.readFileSync(schedules.persistentRoomScheduleStorePath(roomId), "utf-8")).jobs ?? [];
		} catch {
			return [];
		}
	};
	const newId = target ?? "kill-target";
	const lines = killFacts(KILL_SOURCE).lines;
	return {
		there,
		target,
		itemNew: there && text(newId).includes("KILLITEM"),
		jobsNew: there ? jobs(newId).length : 0,
		line: there ? lines.includes(`started_here_${newId}`) : null,
		// Once no room is there, no line names one: a line of a room undone is gone.
		strayLine: !there && lines.some((id) => id.startsWith("started_here_")),
		// Nor does any task wait for the next room of its id.
		strayTasks: !there && jobs("kill-target").length > 0,
		facts: killFacts(KILL_SOURCE),
	};
}

// The rows judge a Mac's new room, and so do the child runs, which answer before any row: on Windows a Create would
// otherwise wait for the box's check at start, which no child runs.
setRoomBoxForTests({ platform: "darwin", windows: null });

const asPage = (method: "POST", url: string, payload: object) => app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload });

if (CHILD === "create") {
	// What the old room holds before: every Create and every Undo leaves exactly this. Written outside the counted folder.
	fs.writeFileSync(path.join(home, "before.json"), JSON.stringify(killFacts(KILL_SOURCE)));
	fs.writeFileSync(process.env.KILL_ARM!, "armed\n");
	const answer = await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room`, KILL_CREATE);
	console.log(`CREATED ${answer.statusCode} ${JSON.parse(answer.body || "{}").code ?? ""}`);
	// Right after the answer, as she finds the rooms.
	console.log(`STATE ${JSON.stringify(killState())}`);
	process.exit(0);
}
if (CHILD === "undo") {
	// Undo of the Create a template holds, the new room unused: the old room asks, as the page does.
	fs.writeFileSync(process.env.KILL_ARM!, "armed\n");
	const answer = await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room/undo`, { room: "kill-target" });
	console.log(`UNDONE ${answer.statusCode} ${JSON.parse(answer.body || "{}").code ?? ""}`);
	// Right after the answer, as she finds the rooms.
	console.log(`STATE ${JSON.stringify(killState())}`);
	process.exit(0);
}
if (CHILD === "check") {
	// The next start: a due scan of each room first, as the scan loop may run before anything reads the rooms.
	const target = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const scans = [KILL_SOURCE, ...(target ? [target] : [])].map((roomId) => scanPersistentRoomScheduleDueRuns({ roomId, now: KILL_DUE }).summary.created);
	// Then the same request sent again, as the page sends it after an answer that never came.
	const again = process.env.KILL_AGAIN === "undo"
		? await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room/undo`, { room: target ?? "kill-target" })
		: await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room`, KILL_CREATE);
	const after = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const runsIn = (roomId: string) => runs.listBackgroundRuns({ scope: { kind: "persistent-room", roomId }, kind: "scheduled-prompt", limit: 500 }).length;
	console.log(`CHECK ${JSON.stringify({
		scans,
		again: answerOf(again),
		runsOld: runsIn(KILL_SOURCE),
		runsNew: after ? runsIn(after) : 0,
		hidden: after ? remoteRoomExposure.isHidden(after) : null,
		sourceHidden: remoteRoomExposure.isHidden(KILL_SOURCE),
		state: killState(),
	})}`);
	process.exit(0);
}

function answerOf(answer: { statusCode: number; body: string }): string {
	let code = "";
	try {
		code = JSON.parse(answer.body || "{}").code ?? (JSON.parse(answer.body || "{}").alreadyUndone ? "alreadyUndone" : "");
	} catch { /* no body */ }
	return `${answer.statusCode} ${code}`;
}
