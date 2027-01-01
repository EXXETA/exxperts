// What the list of rooms is told of a chat's end and of tasks nobody created, without a page (a due reminder: reminders-smoke):
//
// - the question an answer ends with, also with a sentence or two behind it, in more than one language; not one it
//   answers itself, quotes, only offers, or lists among things to check;
// - every task that waits for Create, the newest first, for two days: not one created, deleted since, filled in again,
//   set at once or whose time has passed;
// - which lines are about somebody's body or mind.
import assert from "node:assert/strict";
import path from "node:path";
import { agentsRoot, room, startReports } from "./scheduled-reports-setup.js";

const end = await startReports(() => ({ words: "It is time." }));
const { closingQuestionOf } = await import("../src/message-first-line.js");
const { lastMessageFor, lastMessageOf } = await import("../src/room-last-message.js");
const { offerFate } = await import("../src/room-offer-created.js");
const { addPersistentRoomScheduleJob, removePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { isPersonal } = await import("../../web-ui/src/personal-words.js");
const row = (text: string) => console.log(`✓ ${text}`);
const HOUR = 3_600_000, DAY = 24 * HOUR;

try {
	// ── The question at the end ──
	for (const [text, asked] of [
		["Two days.\n\nHow many of you are going, and is anyone bad on hills? Alfama is steep.", "How many of you are going, and is anyone bad on hills?"],
		["Which of the two do you prefer?\n\nThen I'll book it.", "Which of the two do you prefer?"],
		["Which dates suit you? Would you like me to look for trains?", "Which dates suit you?"],
		["Wie viele seid ihr, und kommt deine Mutter mit? Dann suche ich passende Tische.", "Wie viele seid ihr, und kommt deine Mutter mit?"],
		["Who comes?", "Who comes?"],
		["What does that mean? The rent goes up.", ""],
		["What does this mean for you? Your rent goes up.", ""],
		["Would you like me to look for trains? It takes a minute.", ""],
		["Do you have any questions? Just ask.", ""],
		["He asked: \"Are you coming?\" I said no.", ""],
		["- Do you have a visa?\n- Pack.", ""],
		["When do you leave? I need it for the train. Then we see. And then the rest.", ""],
	] as const) assert.equal(closingQuestionOf(text), asked, text);
	row("a question counts with a sentence or two behind it, and only where the person is asked");

	// ── Tasks that wait ──
	const now = Date.now(), chat = room("Client reports"), dir = path.join(agentsRoot, chat);
	const offer = (id: string, name: string, more: object = {}, details?: object) => ({ kind: "tool", id, callId: id, name: "suggest_task", status: "done", args: { name, instructions: `Remind the user: ${name}.`, repeat: "once", date: new Date(now + DAY).toISOString().slice(0, 10), time: "11:00", ...more }, ...(details ? { details } : {}) });
	const said = (text: string, ts = now) => ({ kind: "assistant", id: `a${text}${ts}`, text, ts }), asks = (text: string, ts = now) => ({ kind: "user", id: `u${text}${ts}`, text, ts });
	const told = (items: unknown[], at = now) => lastMessageFor(chat, lastMessageOf(chat, dir, { threadId: "t1", items, updatedAt: now })!, () => ({ is: "you" }), offerFate, at);
	const items = [
		asks("old", now - 3 * DAY), offer("c0", "Too old"), said("Done.", now - 3 * DAY),
		asks("priya"), offer("c1", "Call Priya", { time: "10:00" }), said("Done."),
		asks("yesterday's"), offer("c2", "Gone by", { date: new Date(now - DAY).toISOString().slice(0, 10) }), said("Done."),
		asks("at once"), offer("c3", "Water the plants", {}, { set: { id: "x" } }), said("Done."),
		asks("no, at 12"), offer("c4", "Call Priya", { time: "12:00" }), said("Done."),
		asks("dentist"), offer("c5", "Dentist"), said("Done, I'll remind you. Which dentist do you mean?"),
	];
	assert.deepEqual(told(items).wants, { is: "create", name: "Dentist", others: ["Call Priya"], here: true, asks: "Which dentist do you mean?" });
	assert.deepEqual(told([...items, asks("thanks")]).wants, { is: "create", name: "Dentist", others: ["Call Priya"] }, "a thank you creates nothing");
	const made = addPersistentRoomScheduleJob(chat, { name: "Call Priya", type: "once", schedule: new Date(now + DAY).toISOString(), prompt: "Remind the user: Call Priya.", requestId: "offer-c4", sender: "local" });
	assert.deepEqual(told([...items, asks("thanks")]).wants, { is: "create", name: "Dentist" });
	removePersistentRoomScheduleJob(chat, { jobId: made.id });
	assert.deepEqual(told([...items, asks("thanks")]).wants, { is: "create", name: "Dentist" }, "created and deleted since, it waits for nobody");
	assert.equal(told([...items, asks("thanks")], now + 3 * DAY).wants, undefined, "after two days it is let go");
	row("every task that waits for Create is told until it is created, deleted, late or two days old");

	// ── Personal lines ──
	for (const text of ["I found a lump in my left breast. What now?", "Ich habe einen Knoten in der Brust", "Am I pregnant?", "Meine Mutter hat Demenz", "Tengo un bulto en el pecho", "J'ai un cancer du sein", "Has breast cancer since May", "You asked about your blood pressure"]) assert.ok(isPersonal(text), text);
	for (const text of ["Summarise cancer research for my class", "How many of you are going?", "Grill two chicken breasts", "Tell me about the depression of 1929", "Book the dentist", "I want to diagnose my printer", "My server is bleeding memory"]) assert.ok(!isPersonal(text), text);
	row("a line about somebody's body or mind is known by its words, and work about it stays readable");
	console.log("what waits smoke passed");
} finally {
	end();
}
process.exit(0);
