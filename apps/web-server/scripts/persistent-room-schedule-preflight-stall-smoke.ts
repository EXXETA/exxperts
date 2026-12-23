// The minute schedule check must not hold the event loop for the whole room
// list: pages, answers and sockets wait while it runs. This smoke builds many
// rooms on a scratch home and, during one scan at two room counts, holds each
// stretch between two turns of the event loop to two things: it reads the
// files of at most one room, and it uses less than 25 ms of the event loop's
// processor time. Neither counts time the machine did not run this process, as
// a clock does: on a busy machine a clock can report a stall the scan never
// made. On Windows the processor time is shown and not judged: that clock moves
// in steps of about 16 ms, so a stretch of 1 ms can read as one step or as
// two, and no limit tells it from a long one. What it does not hold: that the
// handling of each room, beyond reading its files, falls in that room's own
// stretch, and a stretch that waits on a slow disk without using the processor.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const SMALL_ROOM_COUNT = 250;
const LARGE_ROOM_COUNT = 1_000;
const MAX_ROOMS_PER_TURN = 1;
// A stretch of the scan used at most 1.4 ms of the event loop's processor
// time on this code, and 4.0 ms held to a Mac's slow cores at background
// priority. Six times that, and half the 50 ms the clock allowed before.
const MAX_STRETCH_CPU_MS = 25;
const JUDGES_CPU = process.platform !== "win32";
// The event loop's own processor time where Node has it (24 does; the
// package allows 20.6 on, which does not), else the whole process's, which
// also counts the compiler's, the collector's and any worker's threads: it
// never reads low, but on such a Node it can turn red with no long stretch.
const threadCpuUsage = (process as { threadCpuUsage?: (previous?: NodeJS.CpuUsage) => NodeJS.CpuUsage }).threadCpuUsage?.bind(process);
const cpuUsage = (previous?: NodeJS.CpuUsage): NodeJS.CpuUsage => (threadCpuUsage ? threadCpuUsage(previous) : process.cpuUsage(previous));
// The calls the scan reads a room with; the smoke counts each for the room it
// names, its folder or its folder of schedules. A read elsewhere, such as a
// run's own file under background-runs/runs/<id>/run.json, is counted for no room.
const READS = ["existsSync", "readFileSync", "statSync", "lstatSync", "readdirSync", "openSync", "accessSync"] as const;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-schedule-preflight-stall-"));
const tempHome = path.join(tmp, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// An inherited data profile would put the schedule stores and runs outside the scratch home.
process.env.EXXPERTS_STATE_HOME = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = tempAgentsRoot;

try {
	const { runPersistentRoomSchedulePreflightScanOnce, startPersistentRoomSchedulePreflightLoop } = await import("../src/persistent-room-schedule-preflight-loop.js");
	const { addPersistentRoomScheduleJob, persistentRoomScheduleRootPath, persistentRoomScheduleStorePath } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const { archivePersistentAgent } = await import("../src/persistent-agent-archive.js");

	const baseNow = new Date("2026-01-01T00:00:00.000Z");
	const scanNow = new Date("2026-01-01T01:00:00.000Z");

	// Creating a room checks its name against every other room, so thousands
	// of creations would be slow. One real room is copied instead, with its id
	// rewritten in the files that carry it.
	const template = String(createPersistentAgentFromScaffoldInput({ displayName: "Stall Template", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	addPersistentRoomScheduleJob(template, { name: "future", type: "once", schedule: "+2h", prompt: "Synthetic future prompt.", now: new Date("2099-01-01T00:00:00.000Z") });
	const templateRoot = path.join(tempAgentsRoot, template);
	const templateFiles = fs.readdirSync(templateRoot, { recursive: true, encoding: "utf-8" })
		.filter((file) => fs.statSync(path.join(templateRoot, file)).isFile());
	const templateTexts = new Map(templateFiles.map((file) => [file, fs.readFileSync(path.join(templateRoot, file), "utf-8")]));
	const templateStore = fs.readFileSync(persistentRoomScheduleStorePath(template), "utf-8");
	const roomIds = [template];
	function copyRooms(total: number): void {
		while (roomIds.length < total) {
			const roomId = `stall-room-${String(roomIds.length).padStart(5, "0")}`;
			for (const [file, text] of templateTexts) {
				const target = path.join(tempAgentsRoot, roomId, file);
				fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
				fs.writeFileSync(target, text.replaceAll(template, roomId), { mode: 0o600 });
			}
			const storeFile = persistentRoomScheduleStorePath(roomId);
			fs.mkdirSync(path.dirname(storeFile), { recursive: true, mode: 0o700 });
			fs.writeFileSync(storeFile, templateStore.replaceAll(template, roomId), { mode: 0o600 });
			roomIds.push(roomId);
		}
	}

	// One room with a due task and one archived room with a due task: a scan
	// among many rooms still finds the first and leaves the second alone.
	const dueRoom = String(createPersistentAgentFromScaffoldInput({ displayName: "Stall Due Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	addPersistentRoomScheduleJob(dueRoom, { name: "due", type: "once", schedule: "+30m", prompt: "Synthetic due prompt.", now: baseNow });
	const archivedRoom = String(createPersistentAgentFromScaffoldInput({ displayName: "Stall Archived Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	addPersistentRoomScheduleJob(archivedRoom, { name: "archived due", type: "once", schedule: "+30m", prompt: "Synthetic archived prompt.", now: baseNow });
	archivePersistentAgent(archivedRoom, { confirmation: `DELETE ${archivedRoom}` });

	// The room a path belongs to: its folder, or its folder of schedules.
	const roomRoots = [path.resolve(tempAgentsRoot), path.resolve(persistentRoomScheduleRootPath())];
	function roomOf(target: unknown, rooms: ReadonlySet<string>): string | null {
		if (typeof target !== "string" && !(target instanceof URL)) return null;
		const resolved = path.resolve(target instanceof URL ? target.pathname : target);
		for (const root of roomRoots) {
			if (!resolved.startsWith(root + path.sep)) continue;
			const first = path.relative(root, resolved).split(path.sep)[0];
			return rooms.has(first) ? first : null;
		}
		return null;
	}

	type Scan = { roomsRead: number; mostRoomsPerTurn: number; mostCpuMs: number; durationMs: number; result: Awaited<ReturnType<typeof runPersistentRoomSchedulePreflightScanOnce>> };
	async function measureScan(label: string): Promise<Scan> {
		// The first scan of a room may write once (a last-used estimate, a
		// settled save); the minute check measured on a server is the steady one.
		await runPersistentRoomSchedulePreflightScanOnce({ now: () => scanNow });
		const rooms = new Set([...roomIds, dueRoom, archivedRoom]);
		// The scan's reads of each room are counted for the stretch they fall in:
		// the reads themselves, not a call the scan makes beside them. Named
		// imports of node:fs see the counting calls too once synced.
		const roomsRead = new Set<string>();
		let roomsThisTurn = new Set<string>();
		const real = new Map<string, unknown>();
		const fsCalls = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
		// Reads made from inside a folder listing are the listing's, not a
		// room's: where entry types are unknown, Node's readdirSync looks at
		// each entry itself. The listing stays in the processor-time measure.
		let listing = 0;
		// A callback queued with setImmediate runs once in every turn of the
		// event loop, after the turn's input and output: where a page's request
		// would be served. Each tick closes a stretch: the rooms read in it and
		// the processor time spent in it, which a machine that does not run this
		// process for a while leaves as it is.
		let mostRoomsPerTurn = 0;
		let mostCpuMs = 0;
		let cpuAt: NodeJS.CpuUsage | undefined;
		const closeStretch = (): void => {
			const used = cpuUsage(cpuAt);
			mostCpuMs = Math.max(mostCpuMs, (used.user + used.system) / 1000);
			mostRoomsPerTurn = Math.max(mostRoomsPerTurn, roomsThisTurn.size);
			roomsThisTurn = new Set();
			cpuAt = cpuUsage();
		};
		let ticking = true;
		const tick = (): void => {
			closeStretch();
			if (ticking) setImmediate(tick);
		};
		const started = performance.now();
		try {
			// Installed in here, so a failure while installing or sampling still puts everything back.
			for (const name of READS) {
				const original = fsCalls[name];
				real.set(name, original);
				fsCalls[name] = function (this: unknown, ...args: unknown[]) {
					const room = listing === 0 ? roomOf(args[0], rooms) : null;
					if (room) {
						roomsThisTurn.add(room);
						roomsRead.add(room);
					}
					if (name !== "readdirSync") return original.apply(this, args);
					listing += 1;
					try {
						return original.apply(this, args);
					} finally {
						listing -= 1;
					}
				};
			}
			syncBuiltinESMExports();
			// The first stretch starts here, so the scan's listing of the room folders before its first yield is in it.
			cpuAt = cpuUsage();
			setImmediate(tick);
			const result = await runPersistentRoomSchedulePreflightScanOnce({ now: () => scanNow });
			const durationMs = performance.now() - started;
			// The stretch after the last tick counts too, so a scan that never yields shows all its rooms in one stretch.
			closeStretch();
			console.log(`${label}: ${result.roomCount} rooms, scan ${durationMs.toFixed(0)} ms (shown, not judged), at most ${mostRoomsPerTurn} room(s) read and ${mostCpuMs.toFixed(1)} ms of processor time between two turns of the event loop`);
			return { roomsRead: roomsRead.size, mostRoomsPerTurn, mostCpuMs, durationMs, result };
		} finally {
			// Also when the scan fails: a ticker left going would keep the smoke from ever ending.
			ticking = false;
			for (const [name, original] of real) fsCalls[name] = original as (...args: unknown[]) => unknown;
			syncBuiltinESMExports();
		}
	}

	copyRooms(SMALL_ROOM_COUNT);
	const small = await measureScan("small");
	copyRooms(LARGE_ROOM_COUNT);
	const large = await measureScan("large");

	for (const [label, scan, rooms] of [["small", small, SMALL_ROOM_COUNT], ["large", large, LARGE_ROOM_COUNT]] as const) {
		assert(scan.result.roomCount === rooms + 1 && scan.result.scannedRoomCount === rooms + 1 && scan.result.skippedRoomCount === 0, `${label}: every live room is scanned and the archived room is left out, got ${scan.result.roomCount}/${scan.result.scannedRoomCount}/${scan.result.skippedRoomCount}`);
		assert(!scan.result.rooms.some((room) => room.roomId === archivedRoom), `${label}: the archived room is not scanned`);
		assert(scan.result.totals.notDue === rooms && scan.result.totals.duplicates === 1 && scan.result.totals.created === 0, `${label}: every copied room's future task is read and the due run was made once, got ${JSON.stringify(scan.result.totals)}`);
		// The count sees the reads of every room folder, the archived one's too: else a stretch could hide rooms from it.
		assert(scan.roomsRead === rooms + 2, `${label}: the scan's reads were counted for every room folder, got ${scan.roomsRead} of ${rooms + 2}`);
		assert(scan.mostRoomsPerTurn <= MAX_ROOMS_PER_TURN, `${label}: the scan read the files of ${scan.mostRoomsPerTurn} rooms in one stretch of the event loop; a stretch may read those of at most ${MAX_ROOMS_PER_TURN}`);
		assert(!JUDGES_CPU || scan.mostCpuMs < MAX_STRETCH_CPU_MS, `${label}: one stretch of the scan used ${scan.mostCpuMs.toFixed(1)} ms of processor time without yielding (limit ${MAX_STRETCH_CPU_MS} ms)`);
	}

	// A server stop stops the loop while a scan may be between rooms: the scan
	// ends there instead of making runs for the rooms it has not reached.
	const loop = startPersistentRoomSchedulePreflightLoop({ enabled: true, runOnStart: false, now: () => scanNow });
	const inFlight = loop.runOnce();
	loop.stop();
	const cut = await inFlight;
	assert(cut.rooms.length < LARGE_ROOM_COUNT && !loop.isRunning(), `a stopped loop's scan in flight ends early, got ${cut.rooms.length} of ${LARGE_ROOM_COUNT + 1} rooms`);
	const disabled = startPersistentRoomSchedulePreflightLoop({ enabled: false, now: () => scanNow });
	const manual = await disabled.runOnce();
	assert(manual.rooms.length === LARGE_ROOM_COUNT + 1, `a disabled loop's manual run scans every room, got ${manual.rooms.length} of ${LARGE_ROOM_COUNT + 1}`);

	console.log("persistent-room schedule preflight stall smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp root preserved for inspection: ${tmp}`);
	process.exitCode = 1;
} finally {
	if (process.exitCode == null || process.exitCode === 0) fs.rmSync(tmp, { recursive: true, force: true });
}
