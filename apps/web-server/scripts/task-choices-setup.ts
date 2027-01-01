// What the task-choices hard-line smokes share (task-choices-hard-line-smoke.ts, task-choices-memory-hard-line-smoke.ts,
// quiet-run-ends-hard-line-smoke.ts): a real server with runs in their own session and a counting stand-in model that
// answers learns, and their helpers.
// Offline: no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { longAnswer } from "./smoke-long-answer.js";
import { assert, SizeLimitRooms, type SizeLimitRoom, waitUntil, useScratchHome } from "./size-limit-setup.js";

export const rooms = new SizeLimitRooms({ contextWindow: 128_000, settings: {} });
useScratchHome(rooms.home);
rooms.gateway.answerLearns = true;

export const failures: string[] = [];
// ROWS=7,8 runs only those rows.
const only = process.env.ROWS?.split(",");
export async function row(name: string, run: () => Promise<void>): Promise<void> {
	if (only && !only.includes(name.split(" ")[0]!)) return;
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}

export const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
export const sessionFileOf = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
export const entriesOf = (room: SizeLimitRoom): SessionEntry[] => parseSessionEntries(fs.readFileSync(sessionFileOf(room), "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
export const entryWith = (room: SizeLimitRoom, role: string, text: string) => entriesOf(room).find((entry) => entry.type === "message" && (entry.message as { role?: string }).role === role && JSON.stringify((entry.message as { content?: unknown }).content).includes(text));
export const waits = async (roomId: string): Promise<boolean> => Boolean((await rooms.json(`/api/persistent-agents/${roomId}/status`)).body.unseenLandedAnswer);
export const tasksFile = (roomId: string): string => path.join(rooms.home, ".exxperts", "app", "persistent-room-schedules", roomId, "schedules.json");

/** A room with one message of hers, its page gone, so a run goes in its own session. */
export async function quietRoom(name: string, says: string, before?: (roomId: string) => void): Promise<SizeLimitRoom> {
	const room = await rooms.room(name, before);
	await room.say(says);
	room.close();
	// No page saved the answer, so the server writes it into the chat and marks it as waiting: that mark goes, as a read one does.
	await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant"), "the answer is in the chat");
	await waitUntil(() => waits(room.id), "the answer waits");
	fs.rmSync(path.join(rooms.roomDir(room.id), "runtime", "unseen-landed-answer.json"));
	assert(!(await waits(room.id)), "no answer waits before the run");
	return room;
}

/** A room whose chat already holds a long answer: a full context is shortened only where that takes off a tenth of it. */
export async function longChatRoom(name: string, says: string): Promise<SizeLimitRoom> {
	const { setOneChat } = await import("../src/one-chat-switch.js");
	rooms.gateway.answerWith = longAnswer(90_000);
	try {
		return await quietRoom(name, says, (id) => setOneChat(id, true));
	} finally {
		rooms.gateway.answerWith = undefined;
	}
}

/** A task due in a second, run to its end: what the run was answered with, and its record. `ends`: the statuses that end it. */
export async function run(roomId: string, prompt: string, answer: string | undefined, choices: object = {}, ends = ["succeeded", "failed"]): Promise<any> {
	const made = await rooms.json(`/api/persistent-agents/${roomId}/schedules`, "POST", { name: "Weekly look", type: "once", schedule: "+1s", prompt, enabled: true, ...choices });
	assert(made.status === 201, `the task is made: ${made.status} ${JSON.stringify(made.body)}`);
	rooms.gateway.answerWith = answer;
	let record: any;
	try {
		await waitUntil(async () => {
			const history = await rooms.json(`/api/persistent-agents/${roomId}/background-runs?scheduleId=${made.body.job.id}`);
			record = history.body.runs[0];
			return ends.includes(record?.status);
		}, "the run ends", 120_000);
	} finally {
		rooms.gateway.answerWith = undefined;
	}
	return record;
}

/** What the run's own output file keeps. */
export const keptAnswer = (record: any): string => fs.readFileSync(path.join(rooms.home, ".exxperts", "app", "background-runs", "runs", record.runId, "output.md"), "utf-8");

export const NOTHING = "NOTHING_NEW\nI looked at the price and it is the same.";

/** Prints the failed rows and ends the smoke. */
export function finish(name: string): void {
	if (failures.length) {
		console.error(`${name}: ${failures.length} failed: ${failures.join("; ")}`);
		process.exit(1);
	}
	console.log(`${name}: ok`);
}
