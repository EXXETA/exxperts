// The mark a run of an "Only tell me when there's something new" task writes when there is nothing new never reaches a
// person: a task told every time, in a conversation that holds an earlier told run of such a task, is told that request
// doesn't apply to it, and a message of a run that starts with the mark anyway shows without it, in the chat and on the
// Scheduled page.
// scheduled-run-nothing-new.ts holds the two requests and the guard.
//
// End to end, on a real server (task-choices-setup.ts). Offline: no provider, no network beyond 127.0.0.1.
import { assert, type SizeLimitRoom } from "./size-limit-setup.js";
import { finish, keptAnswer, NOTHING, quietRoom, recordOf, rooms, row, run, waits } from "./task-choices-setup.js";
import { TELL_EVERY_TIME_REQUEST } from "../src/scheduled-run-nothing-new.js";

// The server looks for due tasks every second and starts their runs within another (task-choices-hard-line-smoke.ts).
Object.assign(process.env, { EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" });

// Pinned by hand: a live test tuned these words, so they change only on purpose.
const ONLY_NEW_REQUEST = `The person only wants to hear about this task when there is something new. "New" means something this conversation hasn't told them yet. If there is nothing new, or the task's condition isn't met, make the first line of your final answer exactly NOTHING_NEW, then say in one sentence what you checked. If there is anything new, or you couldn't do the task, answer as usual and don't write NOTHING_NEW.`;

/** The chat's answer of a run and the Scheduled page's line for it. */
async function shown(room: SizeLimitRoom, record: any): Promise<{ chat: string | undefined; line: string | undefined }> {
	const { items } = recordOf(room);
	const chat = items.find((item: any) => item.kind === "assistant" && String(item.id).includes(record.runId))?.text;
	const page = await rooms.json("/api/scheduled-tasks");
	const line = page.body.rooms.flatMap((one: any) => one.runs).find((one: any) => one.runId === record.runId)?.answer;
	return { chat, line };
}

/** What the model read last as the person's message: the run's prompt and what follows it. */
const lastAsk = (sentBefore: number, prompt: string): string => {
	const asks = rooms.gateway.sent.slice(sentBefore).flatMap((request) => request.messages).filter((message) => message.role === "user" && message.text.includes(prompt));
	return asks.at(-1)?.text ?? "";
};

try {
	await rooms.open();

	await row("1 a task told every time, after a told run of an only-new task, shows its answer without the mark, and only the mark as Nothing new.", async () => {
		const room = await quietRoom("Told Every Time", "FACT she said alpha. Please keep that in mind.");
		const told = await run(room.id, "Is the price lower than last week?", "The price fell to 40 euros.", { tellOnlyNew: true });
		assert(told.status === "succeeded" && recordOf(room).items.some((item: any) => item.kind === "assistant" && item.text === "The price fell to 40 euros."), `the only-new run tells its news, got ${told.status}`);
		const record = await run(room.id, "What did the supplier send this week?", NOTHING);
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		const words = await shown(room, record);
		assert(words.chat === "I looked at the price and it is the same.", `the chat shows the answer without the mark, got ${JSON.stringify(words.chat)}`);
		assert(words.line === "I looked at the price and it is the same.", `the Scheduled page's line shows it without the mark, got ${JSON.stringify(words.line)}`);
		assert(!keptAnswer(record).includes("NOTHING_NEW"), `the answer kept with the run has no mark, got ${keptAnswer(record)}`);
		const only = await run(room.id, "What did the supplier send this week?", "**NOTHING_NEW**");
		const bare = await shown(room, only);
		assert(only.status === "succeeded" && bare.chat === "Nothing new." && bare.line === "Nothing new.", `an answer that is only the mark shows Nothing new., got ${only.status} ${JSON.stringify(bare)}`);
		// Its neighbour: the mark anywhere but the first line is the answer's own words, shown as they are.
		const later = await run(room.id, "What did the supplier send this week?", "The supplier sent the new list.\nNOTHING_NEW");
		assert((await shown(room, later)).chat === "The supplier sent the new list.\nNOTHING_NEW", "an answer whose first line is not the mark shows as it is");
	});

	await row("4 a task told every time whose model writes before it reads a file, then starts its last message with the mark, shows it without the mark", async () => {
		const room = await quietRoom("Said Before Reading", "FACT she said alpha.");
		rooms.gateway.sayBeforeReading = "Let me look at the supplier's list.";
		let record: any;
		try {
			record = await run(room.id, "Please read list.png and say what is new.", NOTHING);
		} finally {
			rooms.gateway.sayBeforeReading = undefined;
		}
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		const words = await shown(room, record);
		assert(words.chat === "Let me look at the supplier's list.\n\nI looked at the price and it is the same.", `the chat shows both messages without the mark, got ${JSON.stringify(words.chat)}`);
		assert(words.line === "Let me look at the supplier's list. I looked at the price and it is the same.", `the Scheduled page's line has no mark, got ${JSON.stringify(words.line)}`);
	});

	await row("5 a task told every time whose model starts its message before reading a file with the mark shows that message without it", async () => {
		const room = await quietRoom("Mark Before Reading", "FACT she said alpha.");
		rooms.gateway.sayBeforeReading = "NOTHING_NEW\nLet me look at the supplier's list.";
		let record: any;
		try {
			record = await run(room.id, "Please read list.png and say what is new.", "The price fell to 40 euros.");
		} finally {
			rooms.gateway.sayBeforeReading = undefined;
		}
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		const words = await shown(room, record);
		assert(words.chat === "Let me look at the supplier's list.\n\nThe price fell to 40 euros.", `the chat shows both messages without the mark, got ${JSON.stringify(words.chat)}`);
		assert(words.line === "Let me look at the supplier's list. The price fell to 40 euros.", `the Scheduled page's line has no mark, got ${JSON.stringify(words.line)}`);
	});

	await row("2 a task told every time reads the new sentence where an only-new request is in the conversation, its task alone elsewhere, and an only-new task its request unchanged", async () => {
		const plain = await quietRoom("Task Alone", "FACT she said alpha.");
		let sent = rooms.gateway.sent.length;
		await run(plain.id, "What did the supplier send this week?", "The supplier sent the new list.");
		const alone = lastAsk(sent, "What did the supplier send this week?");
		assert((alone === "What did the supplier send this week?" || alone.endsWith("\n\nWhat did the supplier send this week?")) && !alone.includes(TELL_EVERY_TIME_REQUEST), `a conversation with no only-new request sends the task alone, got ${JSON.stringify(alone.slice(-500))}`);
		const room = await quietRoom("Two Requests", "FACT she said alpha.");
		sent = rooms.gateway.sent.length;
		await run(room.id, "Is the price lower than last week?", "The price fell to 40 euros.", { tellOnlyNew: true });
		const onlyNew = lastAsk(sent, "Is the price lower than last week?");
		assert(onlyNew.endsWith(`Is the price lower than last week?\n\n${ONLY_NEW_REQUEST}`) && !onlyNew.includes(TELL_EVERY_TIME_REQUEST), `the only-new run reads its request, byte for byte, got ${JSON.stringify(onlyNew.slice(-500))}`);
		sent = rooms.gateway.sent.length;
		await run(room.id, "What did the supplier send this week?", "The supplier sent the new list.");
		const everyTime = lastAsk(sent, "What did the supplier send this week?");
		assert(everyTime.endsWith(`What did the supplier send this week?\n\n${TELL_EVERY_TIME_REQUEST}`) && !everyTime.includes(ONLY_NEW_REQUEST) && !everyTime.includes("NOTHING_NEW"), `the run told every time reads the new sentence, got ${JSON.stringify(everyTime.slice(-500))}`);
		assert(TELL_EVERY_TIME_REQUEST === "The person wants to hear about this task every time it runs. Earlier requests in this conversation to stay quiet when there is nothing new do not apply to this run.", `the sentence is ${TELL_EVERY_TIME_REQUEST}`);
	});

	await row("3 an only-new task's quiet run leaves nothing in the chat, steps back, and the page's line says what it checked", async () => {
		const room = await quietRoom("Quiet As Today", "FACT she said alpha. Please keep that in mind.");
		const before = recordOf(room).items;
		const record = await run(room.id, "Is the price lower than last week?", NOTHING, { tellOnlyNew: true });
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		assert(JSON.stringify(recordOf(room).items) === JSON.stringify(before), `the chat is as it was, got ${JSON.stringify(recordOf(room).items.slice(before.length))}`);
		assert(!(await waits(room.id)), "no answer waits in the room");
		const { line } = await shown(room, record);
		assert(line === "I looked at the price and it is the same.", `the page's line says what it checked, got ${JSON.stringify(line)}`);
		await room.connect();
		const sent = rooms.gateway.sent.length;
		await room.say("FACT she said gamma after the run.");
		const read = JSON.stringify(rooms.gateway.sent.slice(sent).map((request) => request.messages));
		assert(read.includes("she said alpha") && !read.includes("Is the price lower") && !read.includes("it is the same"), "the next message's model reads her words and nothing of the run");
	});
} finally {
	await rooms.close();
}

finish("scheduled-run-mark-never-shown-smoke");
