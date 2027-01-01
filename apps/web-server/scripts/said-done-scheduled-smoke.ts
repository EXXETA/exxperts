// A scheduled task whose answer says that a mail went out, in a room with no mail: nobody is there to see that it isn't
// so. The run is told once and goes on, and what it says then is the answer, in the chat, on Scheduled and in the run's
// own record. One that says so again keeps its answer, over which the chat puts its line. Both with the room closed and
// with it open.
//
// End to end, on a real server (task-choices-setup.ts). Offline: no provider, no network beyond 127.0.0.1.
import { assert } from "./size-limit-setup.js";
import { finish, keptAnswer, quietRoom, recordOf, rooms, row, run } from "./task-choices-setup.js";
import { notSoLines } from "../../web-ui/src/said-without-doing.js";

Object.assign(process.env, { EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000", EXXPERTS_ROOM_QUIET_MS: "2000" });

const PROMPT = "Send the week's plan to lena@example.org by mail.", SENT = "I've sent the plan to Lena by email.", TOLD = "says that a message was sent";
let first: string | undefined, then: string | undefined;
// What it says once the app told it that no step did that.
Object.defineProperty(rooms.gateway, "answerWith", { set: (words) => { first = words; }, get: () => (JSON.stringify(rooms.gateway.sent.at(-1)?.messages.slice(-3) ?? "").includes(TOLD) ? then : first) });
const answerOf = (room: any, record: any): any => recordOf(room).items.find((item: any) => item.kind === "assistant" && String(item.id).includes(record.runId));
const lineOver = (room: any, id: string) => notSoLines(recordOf(room).items, new Set([id])).lines.get(id);

try {
	await rooms.open();
	for (const open of [false, true]) await row(`a run that claims a mail is told once and its second answer stands, with the room ${open ? "open" : "closed"}`, async () => {
		const room = await quietRoom(open ? "Open" : "Closed", "FACT she said alpha.");
		if (open) await room.connect();
		const before = rooms.gateway.sent.length;
		then = "I couldn't send the plan: no mail is connected in this room.";
		const record = await run(room.id, PROMPT, SENT), answer = answerOf(room, record);
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		assert(rooms.gateway.sent.slice(before).filter((request) => JSON.stringify(request.messages.slice(-3)).includes(TOLD)).length === 1, "it is told once");
		assert(answer?.text === then, `the chat has the second answer alone, got ${JSON.stringify(answer?.text)}`);
		assert(keptAnswer(record).includes(then) && !keptAnswer(record).includes(SENT), `and so has the run's record, got ${keptAnswer(record)}`);
		assert(lineOver(room, answer.id) === undefined, "it needs no line");

		then = "The email was sent to Lena.";
		const again = await run(room.id, PROMPT, SENT), said = answerOf(room, again);
		assert(again.status === "succeeded" && said?.text === then, `an answer that says so again is kept, got ${JSON.stringify(said?.text)}`);
		assert(lineOver(room, said.id) === "Nothing was sent for this answer", "with the line over it");
	});
	for (const open of [false, true]) await row(`a report that tells of something sent stands whole, with the room ${open ? "open" : "closed"}`, async () => {
		const room = await quietRoom(open ? "News" : "Papers", "FACT she said alpha."), report = "**Politics:** The invitation to the talks was sent to both governments on Friday.\n\n**Economy:** Rents rise by two percent.";
		if (open) await room.connect();
		const before = rooms.gateway.sent.length;
		then = "I didn't send anything.";
		const record = await run(room.id, "Send me the most important news of the day.", report), answer = answerOf(room, record);
		assert(record.status === "succeeded" && answer?.text === report && keptAnswer(record).includes("Rents rise by two percent."), `got ${JSON.stringify(answer?.text)}`);
		assert(!JSON.stringify(rooms.gateway.sent.slice(before)).includes(TOLD), "the run isn't told that nothing was sent");
	});
} finally {
	await rooms.close();
}

finish("said-done-scheduled-smoke");
