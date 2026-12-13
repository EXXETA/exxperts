// A scheduled run is the app's, never her words: no learn reads its prompt or its steps, only its last answer, and
// what she says after it is learned as hers (memory-off-marks.ts SCHEDULED_PROMPT_MARK, read by memory-learn.ts).
// An edit after a scheduled run is refused as it was before the mark: the run's prompt is not hers to edit.
//
// End to end, on a real server, a room over its socket and a counting stand-in model; the run goes in its own
// session with no page open, the only way a run goes on the desktop. On a shared server a run in an open room goes
// through its live session (room-socket.ts), where no room learns.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, waitUntil, useScratchHome } from "./size-limit-setup.js";
import { chatLinesOf, promptTextOf } from "./smoke-learn-model.js";

const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}

const rooms = new SizeLimitRooms({ contextWindow: 128_000, settings: {} });
useScratchHome(rooms.home);
// Every learn is answered with a note for each "FACT ..." it reads.
rooms.gateway.answerLearns = true;
const { requestLearn } = await import("../src/memory-learn.js");
const { readLearnedEntries } = await import("../src/room-learned-mark.js");

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (room: SizeLimitRoom): SessionEntry[] => parseSessionEntries(fs.readFileSync(liveFile(room), "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const textOf = (entry: SessionEntry) => entry.type === "message" ? JSON.stringify((entry.message as { content?: unknown }).content ?? "") : "";
const roleOf = (entry: SessionEntry) => entry.type === "message" ? (entry.message as { role?: string }).role : undefined;

/** A once-schedule due in a second, run to its end with no page open, in its own session. */
async function scheduledRun(room: SizeLimitRoom, prompt: string): Promise<void> {
	const requests = rooms.gateway.requests.length;
	const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: "Weekly look", type: "once", schedule: "+1s", prompt, enabled: true });
	assert(job.status === 200 || job.status === 201, `the schedule is made: ${job.status}`);
	await waitUntil(() => rooms.gateway.sent.slice(requests).some((request) => request.messages.some((message) => message.text.includes(prompt))), "the run asks the model", 120_000);
	await room.settled("the run ends", 120_000);
}

// The run's prompt reads a file, so the run has a step inside it; the stand-in's answer echoes only the prompt's tail.
const RUN_PROMPT = "FACT the run's prompt is beta. Then read pic-01..01 and say in a few plain words what the picture shows";

try {
	await rooms.open();
	const room = await rooms.room("Scheduled Learn");
	await room.say("FACT she said alpha. Please keep that in mind for later.");
	room.close();
	await room.settled("the page leaves");
	await scheduledRun(room, RUN_PROMPT);
	await room.connect();
	await room.say("FACT she said gamma after the run. Thanks for looking.");

	await row("1 a learn after a scheduled run reads her messages before and after it and the run's answer, never the run's prompt or its steps", async () => {
		const path = entriesOf(room);
		const prompt = path.find((entry) => roleOf(entry) === "user" && textOf(entry).includes("the run's prompt is beta"));
		assert(prompt, "the run's prompt is on the conversation's path");
		const at = path.indexOf(prompt!);
		const nextUser = path.findIndex((entry, index) => index > at && roleOf(entry) === "user");
		const run = path.slice(at, nextUser).filter((entry) => entry.type === "message");
		const steps = run.filter((entry) => roleOf(entry) === "toolResult" || (roleOf(entry) === "assistant" && textOf(entry).includes("toolCall")));
		assert(steps.length >= 2, `the run has a step inside it, got ${JSON.stringify(run.map(roleOf))}`);
		const answer = run.filter((entry) => roleOf(entry) === "assistant").at(-1)!;
		const hers = path.filter((entry) => roleOf(entry) === "user" && entry !== prompt);
		assert(hers.length === 2, `her two messages are on the path, got ${hers.length}`);

		const calls = rooms.gateway.learnCalls.length;
		requestLearn(room.id, room.conversationId, "now");
		await waitUntil(() => readLearnedEntries(liveFile(room)).has(hers[1]!.id), "the learn reads her message after the run", 60_000);
		const learned = readLearnedEntries(liveFile(room));
		assert(hers.every((entry) => learned.has(entry.id)) && learned.has(answer.id), "her messages and the run's answer are learned");
		assert(!learned.has(prompt!.id) && steps.every((entry) => !learned.has(entry.id)), "the run's prompt and its steps are not learned");
		const read = rooms.gateway.learnCalls.slice(calls).flatMap((call) => chatLinesOf(promptTextOf(call.body)));
		assert(read.some((line) => line.text.includes("she said gamma")) && read.some((line) => line.text.includes("she said alpha")), "the learn's call holds her words");
		assert(!read.some((line) => line.text.includes("the run's prompt is beta") || line.text.includes("Path not found")), `the learn's call holds neither the run's prompt nor its step, got ${JSON.stringify(read.map((line) => line.text.slice(0, 60)))}`);
	});

	await row("2 an edit right after a scheduled run is refused as before: the run's prompt is not hers to edit", async () => {
		const other = await rooms.room("Scheduled Edit");
		await other.say("a message of hers before the run");
		other.close();
		await other.settled("the page leaves");
		await scheduledRun(other, "Look at the week and say in a few plain words what stands out");
		await other.connect();
		const items = recordOf(other).items as Array<{ id: string; kind: string }>;
		const runPrompt = [...items].reverse().find((item) => item.kind === "user")!;
		const from = other.framesFrom(0).length;
		other.send({ type: "prompt", id: "edit-1", text: "an edit of the newest message", edit: { replaces: runPrompt.id, text: "an edit of the newest message" } });
		await waitUntil(() => other.framesFrom(from).some((frame) => frame.type === "edit_refused"), "the edit is answered");
		const refused = other.framesFrom(from).find((frame) => frame.type === "edit_refused")!;
		assert(refused.reason === "not-typed" && refused.replaces === runPrompt.id, `the edit is refused as not typed, got ${JSON.stringify(refused)}`);
	});
} finally {
	await rooms.close();
}

if (failures.length) {
	console.error(`memory-scheduled-learn-smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("memory-scheduled-learn-smoke: ok");
