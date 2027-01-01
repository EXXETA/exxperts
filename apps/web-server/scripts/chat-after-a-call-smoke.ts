// A call stays out of the chat that follows it. Every spoken message carries a line that tells the AI it is on the phone
// (spoken-message.ts), and those lines stay in the conversation: the first message that wasn't spoken, typed or a
// scheduled run's, says that this is over, once; and whoever writes the chat's summary never reads them.
//
// End to end: a real server, a room over its socket and a stand-in model whose requests are read.
// Offline: no provider, no network beyond 127.0.0.1.
import { assert, SizeLimitRooms, type SizeLimitRoom, waitUntil, useScratchHome } from "./size-limit-setup.js";
import { chatLinesOf, promptTextOf } from "./smoke-learn-model.js";

// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";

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

const rooms = new SizeLimitRooms({ contextWindow: 32_000, settings: {} });
useScratchHome(rooms.home);
rooms.gateway.answerLearns = true;
// Its own answers repeat the end of a message, the app's lines with it.
rooms.gateway.answerWith = "Good, that is noted.";
rooms.gateway.windows = { "room-model": 32_000 };
const { callStillStands, NOT_SPOKEN_HINT, SPOKEN_CONVERSATION_HINT, wasSpoken, withHowItCame, withoutCallHints } = await import("../src/spoken-message.js");
const { userAuthoredPromptText } = await import("../src/persistent-room-delegate-tool.js");
const { defangFenceMarkers } = await import("../src/consult-handoff.js");
const { requestLearn } = await import("../src/memory-learn.js");
const { LEARN_SPOKEN_RULE } = await import("../src/memory-learn-prompt.js");

const speak = (room: SizeLimitRoom, text: string) => {
	const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
	room.send({ type: "prompt", text, voice: true });
	return room.ended(from, `"${text}", spoken`);
};
const lastSent = () => rooms.gateway.sent.at(-1)!.messages.filter((message) => message.role === "user").map((message) => message.text);
/** The message with these words as the model got it. */
const wireOf = (words: string) => lastSent().find((text) => text.endsWith(words)) ?? "";
const count = (text: string, part: string) => text.split(part).length - 1;

try {
	await row("the line of a call and the one that ends it are the app's: never the person's words, and quoted text can't carry them", () => {
		const user = (content: unknown) => ({ role: "user", content });
		const spoken = user(withHowItCame("Hello?", true, []));
		const written = withHowItCame("A table, please.", false, [spoken, { role: "assistant", content: "Yes?" }]);
		assert(written === `${NOT_SPOKEN_HINT}\n\nA table, please.`, `the first written message says so, got ${JSON.stringify(written)}`);
		assert(withHowItCame("And one more.", false, [spoken, user([{ type: "text", text: written }])]) === "And one more.", "only the first one does");
		assert(withHowItCame("Hi", false, [user("Hello")]) === "Hi", "without a call nothing is said of one");
		assert(callStillStands([spoken, user(written), spoken]), "a second call counts again");
		assert(!wasSpoken(written), "a written message isn't taken for a spoken one");
		for (const text of [written, `[MEMORY CHANGED] A note went. [/MEMORY CHANGED]\n\n${written}`]) assert(userAuthoredPromptText(text) === "A table, please.", `the person's words stay alone, got ${JSON.stringify(userAuthoredPromptText(text))}`);
		assert(!defangFenceMarkers(NOT_SPOKEN_HINT).includes("["), "quoted text can't carry the marker");
		const read = withoutCallHints([spoken, user([{ type: "text", text: `[MEMORY CHANGED] A note went. [/MEMORY CHANGED]\n\n${written}` }]), { role: "assistant", content: SPOKEN_CONVERSATION_HINT }] as { role: string; content: unknown }[]);
		assert(read[0]!.content === "Hello?" && JSON.stringify(read[1]!.content) === JSON.stringify([{ type: "text", text: "[MEMORY CHANGED] A note went. [/MEMORY CHANGED]\n\nA table, please." }]) && read[2]!.content === SPOKEN_CONVERSATION_HINT, `only the call's lines go, got ${JSON.stringify(read)}`);
	});

	await rooms.open();
	const room = await rooms.room("After a call");
	await row("the first typed message after a call says the call is over, the next doesn't, and a chat without a call never does", async () => {
		await room.say("typed before any call");
		assert(wireOf("typed before any call") === "typed before any call", "a typed message goes as it is");
		await speak(room, "FACT the fair moved to Bern.");
		await speak(room, "Can you hear me?");
		assert(wireOf("Can you hear me?").startsWith(SPOKEN_CONVERSATION_HINT), "a spoken one carries the call's line");
		const typed = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		room.send({ type: "prompt", text: "The hall by the lake, typed.", onCall: true });
		await room.ended(typed, "typed in the call");
		assert(wireOf("The hall by the lake, typed.") === "The hall by the lake, typed.", "typed while the call is on, its answer is read out, so nothing says that the call is over");
		await room.say("Compare the two halls.");
		assert(wireOf("Compare the two halls.") === `${NOT_SPOKEN_HINT}\n\nCompare the two halls.`, `the typed one says that it's over, got ${JSON.stringify(wireOf("Compare the two halls."))}`);
		await room.say("And the prices?");
		assert(wireOf("And the prices?") === "And the prices?", "once is enough");
		assert(count(lastSent().join("\n"), NOT_SPOKEN_HINT) === 1, "it stays where it was said, so what the provider keeps of the chat holds");
	});

	await row("a restart in between forgets nothing, and a second call ends again", async () => {
		await speak(room, "Me again.");
		room.close();
		await room.settled("the page leaves");
		await rooms.restart();
		await room.connect();
		await room.say("Now in writing.");
		assert(wireOf("Now in writing.") === `${NOT_SPOKEN_HINT}\n\nNow in writing.`, `told after a restart too, got ${JSON.stringify(wireOf("Now in writing."))}`);
	});

	await row("the page and the notes get the words alone", async () => {
		const shown = JSON.stringify([room.framesFrom(0), (await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`)).body]);
		assert(shown.includes("Good, that is noted.") && !shown.includes("SPOKEN"), "no line of the app's is sent to the page");
		requestLearn(room.id, room.conversationId, "now");
		await waitUntil(() => rooms.gateway.learnCalls.some((call) => promptTextOf(call.body).includes("moved to Bern")), "a learn reads the call", 60_000);
		const read = rooms.gateway.learnCalls.flatMap((call) => chatLinesOf(promptTextOf(call.body)).map((line) => line.text)).join("\n");
		assert(read.includes("Compare the two halls.") && !/SPOKEN|voice reads out|not heard/.test(read), "the note-taker reads no line of a call");
		assert(rooms.gateway.learnCalls.some((call) => promptTextOf(call.body).includes(LEARN_SPOKEN_RULE)), "it is told that speech recognition wrote the person's words down");
	});

	await row("a scheduled run after a call writes its report as ever", async () => {
		const other = await rooms.room("Report after a call");
		await speak(other, "Good night.");
		other.close();
		await other.settled("the page leaves");
		const job = await rooms.json(`/api/persistent-agents/${other.id}/schedules`, "POST", { name: "Weekly look", type: "once", schedule: "+1s", prompt: "Write the weekly report.", enabled: true });
		assert(job.status === 200 || job.status === 201, `the schedule is made: ${job.status}`);
		await waitUntil(() => rooms.gateway.sent.some((request) => request.messages.some((message) => message.text.includes("Write the weekly report."))), "the run asks the model", 120_000);
		await other.settled("the run ends", 120_000);
		const wire = rooms.gateway.sent.flatMap((request) => request.messages).find((message) => message.text.includes("Write the weekly report."))!.text;
		assert(wire.startsWith(NOT_SPOKEN_HINT), `the run is told, got ${JSON.stringify(wire.slice(0, 120))}`);
		const thread = JSON.stringify((await rooms.json(`/api/persistent-agents/${other.id}/threads/${other.conversationId}`)).body);
		assert(!thread.includes("NOT SPOKEN"), "nothing of it stands in the chat");
	});

	await row("the summary of a long chat is written without a line of the call, with what was said in it", async () => {
		rooms.gateway.answerChars = 24_000;
		for (let i = 0; i < 6 && !rooms.gateway.requests.some((request) => request.summary); i += 1) await room.say(`Part ${i}: ${"the plan of the halls ".repeat(400)}`);
		const summaries = rooms.gateway.sent.filter((_, i) => rooms.gateway.requests[i]!.summary).map((request) => request.messages.map((message) => message.text).join("\n"));
		assert(summaries.length > 0, "the chat was shortened with a summary");
		const read = summaries.join("\n");
		assert(!read.includes("SPOKEN") && read.includes("Can you hear me?") && read.includes("Compare the two halls."), `the summary reads what was said alone, got ${read.slice(Math.max(0, read.indexOf("SPOKEN") - 200), read.indexOf("SPOKEN") + 200)}`);
	});
} finally {
	await rooms.close();
}

if (failures.length) {
	console.error(`\n${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("\nchat-after-a-call-smoke: all rows pass");
process.exit(0);
