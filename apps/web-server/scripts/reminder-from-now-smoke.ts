// "Remind me in 3 minutes to call the caterer" is a plain reminder with every AI, set at the minute the app counts, and the
// room is told what became of the cards it filled in.
//
// RN1 a moment counted from now is read, in five languages, and left alone where it says when the thing itself is
// RN2 the reminder is set at once in the person's words, whatever the AI made of it
// RN3 what the AI made a task of comes as a reminder on its card, where the person asked to be reminded of something to do
// RN4 the room hears which are set, came, were ticked off, were taken away and still wait for Create
// RN5 in the night the clocks go back, "in 90 minutes" is 90 minutes, set and moved
//     and "in 2 minutes" comes two minutes after the message, named by the minute anyone counts to, however long the AI thought
// RN6 written on a phone in another time zone, "tomorrow at 9" is that phone's: its page makes it, by its own clock
// RN7 a monthly day that has no such name in the reader's zone stays as it is, and names its zone
// RN8 a reminder keeps its own words, and the day or the hour of the thing itself is never taken for the reminder's
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-from-now-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: path.join(home, "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, "rooms") });
fs.mkdirSync(path.join(home, "rooms"), { recursive: true });
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { createTaskOfferTool } = await import("../src/room-jobs/task-offer-tool.js");
const { asReminder, momentWritten, otherThanWritten, setAtOnce } = await import("../src/room-jobs/task-from-words.js");
const { asksForATime } = await import("../src/asks-for-a-time.js");
const { taskCardsSection } = await import("../src/room-jobs/task-cards.js");
const { tickReminder } = await import("../src/due-reminders.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Party", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const now = new Date(2026, 11, 25, 23, 40, 10);
for (const [words, wanted] of [
	["Remind me in 3 minutes to call the caterer", "2026-12-25 23:43"],
	["in half an hour remind me to turn the bread", "2026-12-26 00:10"],
	["Remind me to turn the bread in an hour.", "2026-12-26 00:40"],
	["Erinnere mich in zehn Minuten daran, das Brot zu wenden", "2026-12-25 23:50"],
	["Rappelle-moi dans 20 minutes d'appeler Ann", "2026-12-26 00:00"],
	["Recuérdame en dos horas llamar a Ann", "2026-12-26 01:40"],
	["Ricordami tra 15 minuti di chiamare Ann", "2026-12-25 23:55"],
	["Tell me to feed the goldfish in two minutes", "2026-12-25 23:42"],
	["Set a timer for 12 minutes for the pasta.", "2026-12-25 23:52"],
	["Can you start a 10 minute timer?", "2026-12-25 23:50"],
	["Stelle bitte einen Timer auf eine Stunde", "2026-12-26 00:40"],
	["Mets un minuteur de 12 minutes pour les pâtes", "2026-12-25 23:52"],
	["Pon un temporizador de 12 minutos para la pasta", "2026-12-25 23:52"],
	["Imposta un timer di 12 minuti", "2026-12-25 23:52"],
	["Rappelle-moi dans une heure d'appeler Ann", "2026-12-26 00:40"],
	["Rappelle-moi dans 2 heures d'appeler Ann", "2026-12-26 01:40"],
	["Rappelle-moi dans une heure et demie d'appeler Ann", "2026-12-26 01:10"],
	["Set a timer for 5 minutes for the call and 10 for the tea", null],
	["How do I set a timer for 12 minutes in Python?", null],
	["Remind me about the call in 20 minutes", null],
	["Remind me in 1 hour 20 minutes to turn the bread", "2026-12-26 01:00"],
	["Remind me in two and a half hours to call Ann", "2026-12-26 02:10"],
	["Erinnere mich in 1 Stunde 20 Minuten daran, das Brot zu wenden", "2026-12-26 01:00"],
	["Erinnere mich in anderthalb Stunden an das Brot", "2026-12-26 01:10"],
	["Remind me in an hour and again in 20 minutes to call Ann", null],
	["Remind me in an hour and a half or two to call Ann", null],
	["Remind me in an hour and a half to call Ann", "2026-12-26 01:10"],
	["Remind me in 1 hour 30 minutes to call Ann", "2026-12-26 01:10"],
	["Remind me in one hour and thirty minutes to call Ann", "2026-12-26 01:10"],
	["Erinnere mich in einer Stunde und dreißig Minuten daran, Ann anzurufen", "2026-12-26 01:10"],
	["Erinnere mich daran, morgen um 9 Uhr 10 kg Mehl zu kaufen", null],
	["Erinnere mich daran, morgen um 9 Uhr 10 rote Rosen zu kaufen", null],
	["Erinnere mich morgen daran, um 9 Uhr 20 chf an Lea zu überweisen", "2026-12-26 09:00"],
	["Erinnere mich morgen um 9 Uhr 30 daran, Mehl zu kaufen", "2026-12-26 09:30"],
	["Erinnere mich morgen um 9 Uhr 30 ans Gehen", "2026-12-26 09:30"],
	// Two times, plain or not: none of them is taken as the only one.
	["Erinnere mich morgen um 9 Uhr 30 nochmal an den Zahnarzt um 14 Uhr", null],
	["Erinnere mich morgen um 9 Uhr 10 Eier zu holen und an den Zahnarzt um 14 Uhr", null],
	["Rappelle-moi demain à 9 heures 30 encore le dentiste à 14:00", null],
	["Remind me in 1 hour, 30 minutes to call Ann", "2026-12-26 01:10"],
	["Remind me in 1:30 hours to call Ann", null],
	["Erinnere mich in 1 Stunde 30 ans Gehen", null],
	["Erinnere mich in 1:30 Stunden ans Gehen", null],
	["Rappelle-moi dans 1 heure trente de partir", null],
	["Recuérdame en 1:30 horas llamar a Ann", null],
	["Ricordami tra 1 ora 30 di chiamare Ann", null],
	["Remind me in 10 minutes to take 2 pies out", "2026-12-25 23:50"],
	["Remind me in 1 hour, 2 eggs", "2026-12-26 00:40"],
	["Remind me in 10 minutes and again in 20 minutes to call Ann", null],
	["Remind me in 0 minutes to call Ann", null],
	["Remind me to buy flowers in 3 colours", null],
] as const) {
	const { date, time } = momentWritten(words, now);
	assert.equal(date && time ? `${date} ${time}` : null, wanted, `RN1 ${words}`);
	assert.equal(setAtOnce(words, now) !== null, wanted !== null && !words.includes("eggs"), `RN1 set at once: ${words}`);
}
// More time than the app reads, whatever the number: the AI's right moment stays on the card.
for (const words of ["Remind me to take the bread out in one hour and forty minutes", "Remind me in an hour and forty-five minutes to call Ann", "Remind me in one hour, forty minutes to call Ann", "Remind me in an hour thirty-five minutes to call Ann", "Remind me in an hour and a quarter to call Ann", "Remind me in an hour or two to call Ann", "Remind me in an hour & a half to call Ann", "Remind me in 1 hour + 40 minutes to call Ann", "Remind me in 5 minutes and 30 seconds to call Ann", "Erinnere mich in einer Stunde und vierzig Minuten daran, Ann anzurufen", "Rappelle-moi dans une heure et quarante minutes de partir", "Recuérdame en una hora y cuarenta minutos llamar a Ana", "Ricordami tra un ora e quaranta minuti di chiamare Ann"]) {
	assert.equal(setAtOnce(words, now), null, `RN1 not set at once: ${words}`);
	assert.equal(otherThanWritten({ repeat: "once", date: "2026-12-26", time: "01:20" }, words, now), null, `RN1 the room counted right: ${words}`);
}
for (const words of ["Remind me in an hour to call Ann and Bob", "Remind me in an hour to walk 20 minutes", "Remind me to call Ann in an hour, please"]) assert.equal(setAtOnce(words, now)?.time, "00:40", `RN1 one hour and no more: ${words}`);
for (const words of ["Remind me in 1 hour 30 minutes to go", "Remind me in 1:30 hours to go", "Erinnere mich in 1:30 Stunden ans Gehen", "Ricordami tra 1:30 ore di uscire"]) assert.equal(otherThanWritten({ repeat: "once", date: "2026-12-26", time: "01:10" }, words, now), null, `RN1 the room counted right: ${words}`);
// "Schedule a reminder for me to …" is "Remind me to …"; one for somebody else, a question about it or a "not" isn't.
for (const words of ["can you schedule a reminder for me to sing a song today at 18:38?", "Schedule a reminder to sing a song today at 18:38", "Set a reminder for me to sing a song today at 18:38, please"]) {
	const morning = new Date(2026, 11, 27, 9), set = setAtOnce(words, morning);
	assert.deepEqual([set?.date, set?.time, set?.instructions], ["2026-12-27", "18:38", "Remind me to sing a song."], `RN1 set at once: ${words}`);
	assert.equal(asReminder("Sing a song.", words, morning), "Remind me to sing a song.", `RN1 a reminder on its card too: ${words}`);
}
for (const words of ["Schedule a reminder for Ann to sing today at 18:38", "Should I schedule a reminder for me to sing today at 18:38?", "Did you schedule a reminder for me to sing today at 18:38?", "Don't schedule a reminder for me to sing today at 18:38", "Schedule a reminder for me to sing today at 18:38 and send me the weather", "Schedule a reminder to Ann to call me today at 18:38", "Create a reminder to Bob to pay the rent today at 18:38", "Set a reminder to my sister to call me today at 18:38"]) assert.equal(setAtOnce(words, new Date(2026, 11, 27, 9)), null, `RN1 not set at once: ${words}`);
assert.equal(setAtOnce("Set a timer for 12 minutes for the pasta.", now)?.name, "The timer for the pasta is up");
assert.ok(asksForATime("Set a timer for 12 minutes for the pasta.") && !asksForATime("How do I set a timer for 12 minutes in Python?"), "RN1 a timer is asked for, so one that nobody set is noticed");
console.log("✓ RN1 a moment counted from now is read, and left alone where it isn't plain");

// The hour of the thing is not the reminder's: these came at five, and their words had lost their end.
for (const words of [
	"Remind me tomorrow to move the meeting to 5pm", "Remind me to leave for the 5pm train tomorrow", "Remind me tomorrow to pick up the kids, they finish at 5pm", "Remind me tomorrow to tell Ann the party starts at 5pm",
	"Remind me to tell Ann we leave tomorrow at 5pm", "Remind me to book a table for tomorrow at 5pm", "Remind me about the call tomorrow at 5pm", "Remind me tomorrow that the shop closes at 5pm",
	"Erinnere mich morgen daran, das Treffen auf 17 Uhr zu verschieben", "Erinnere mich morgen daran, dass der Zug um 17 Uhr fährt", "Erinnere mich an den Termin morgen um 17 Uhr",
	"Remind me tomorrow to leave an hour before the train at 5pm", "Remind me tomorrow to check in twelve hours before my flight at 5pm",
	"Rappelle-moi demain de déplacer la réunion à 17h", "Recuérdame mañana que la fiesta empieza a las 17:00", "Ricordami domani che il treno parte alle 17:00",
]) {
	assert.equal(setAtOnce(words, now), null, `RN1 not set at once: ${words}`);
	assert.equal(otherThanWritten({ repeat: "once", date: "2026-12-26", time: "09:00" }, words, now), null, `RN1 the room's own hour stays on the card: ${words}`);
}
for (const [words, work] of [
	["Remind me tomorrow at 5pm to move the meeting to Room 2", "Remind me to move the meeting to Room 2."], ["Remind me to call Ann tomorrow at 5pm", "Remind me to call Ann."], ["Remind me to call Ann at 5pm tomorrow, please", "Remind me to call Ann."],
	["Remind me tomorrow to call Ann at 5pm", "Remind me to call Ann."], ["Remind me to leave tomorrow at 5pm", "Remind me to leave."], ["Tomorrow at 5pm remind me to call Ann", "Remind me to call Ann."],
	["Set a reminder for tomorrow at 5pm to call Ann", "Remind me to call Ann."], ["Erinnere mich daran, den Müll morgen um 17 Uhr rauszubringen", "Erinnere mich daran, den Müll rauszubringen."], ["Kannst du mich morgen um 17 Uhr an den Zahnarzt erinnern?", "Erinnere mich an den Zahnarzt."],
	["Rappelle-moi de partir demain à 17h", "Rappelle-moi de partir."], ["Ricordami di chiamare Ann domani alle 17:00", "Ricordami di chiamare Ann."],
] as const) assert.deepEqual([setAtOnce(words, now)?.time, setAtOnce(words, now)?.instructions], ["17:00", work], `RN1 set at once: ${words}`);
for (const [words, day, work] of [
	["Remind me at noon tomorrow to call the plumber.", "26", "Remind me to call the plumber."], ["Remind me to call Ann tomorrow at noon", "26", "Remind me to call Ann."], ["Remind me on Monday at midday to call Ann", "28", "Remind me to call Ann."],
	["Erinnere mich morgen Mittag daran, Ann anzurufen", "26", "Erinnere mich daran, Ann anzurufen."], ["Rappelle-moi demain à midi d'appeler Ann", "26", "Rappelle-moi d'appeler Ann."], ["Recuérdame mañana al mediodía llamar a Ann", "26", "Recuérdame llamar a Ann."], ["Ricordami domani a mezzogiorno di chiamare Ann", "26", "Ricordami di chiamare Ann."],
] as const) { const set = setAtOnce(words, now); assert.deepEqual([set?.date, set?.time, set?.instructions], [`2026-12-${day}`, "12:00", work], `RN1 set at once: ${words}`); }
for (const words of [
	"Remind me at noon to call Ann", "Remind me tomorrow after noon to call Ann", "Remind me tomorrow before noon to call Ann", "Remind me tomorrow an hour before noon to call Ann", "Remind me tomorrow at noon or 1 to call Ann", "Remind me tomorrow at half past noon to call Ann", "Remind me every day at noon to call Ann", "Remind me tomorrow to be there at noon", "Remind me tomorrow to move the meeting to noon", "Remind me tomorrow that the shop closes at noon",
	"Erinnere mich morgen vor Mittag an Ann", "Erinnere mich morgen Mittag um 13 Uhr an Ann", "Rappelle-moi demain à midi et demi d'appeler Ann", "Rappelle-moi demain après-midi d'appeler Ann", "Ricordami domani a mezzogiorno e mezzo di chiamare Ann",
]) assert.equal(setAtOnce(words, now), null, `RN1 not set at once: ${words}`);
console.log("✓ RN1 an hour that is the thing's is not taken for the reminder's");

const user = (id: string, text: string) => ({ id, type: "message", message: { role: "user", content: [{ type: "text", text }] } });
const call = async (id: string, args: object, branch: object[]) => {
	const { details, content } = await tool.execute(id, args, undefined, undefined, { sessionManager: { getBranch: () => branch } } as never) as any;
	branch.push({ id: `a-${id}`, type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "suggest_task", arguments: args }] } }, { id: `r-${id}`, type: "message", message: { role: "toolResult", toolName: "suggest_task", toolCallId: id, content, details } });
	return { details, words: content[0].text as string };
};
const tool = createTaskOfferTool({ roomId }), chat: object[] = [];
const jobs = () => schedules.readPersistentRoomScheduleStore(roomId).jobs;

chat.push(user("m1", "Remind me in 3 minutes to call the caterer"));
// As a small AI sent it: a task for itself, and an hour of its own.
const caterer = await call("one", { name: "Call caterer", instructions: "Call the caterer.", repeat: "once", date: "2099-01-01", time: "09:00" }, chat);
assert.equal(jobs().length, 1, "RN2 one reminder");
assert.equal(jobs()[0]!.prompt, "Remind me to call the caterer.");
const off = Date.parse(jobs()[0]!.schedule) - Date.now();
assert.ok(off > 2 * 60_000 && off < 4 * 60_000, `RN2 it comes in three minutes, not ${off}`);
assert.ok(caterer.details.set && caterer.words.includes(caterer.details.set.time) && !caterer.words.includes("09:00"), "RN2 the room is told the time it is set for");
assert.match(caterer.words, /set for (?:today|tomorrow) at \d\d:\d\d,/, "RN2 in words a small AI can pass on, no date like a computer's");
// "Better on Thursday" says no "remind me" again, and the AI left it out: the moved card would have set it to work on the plants.
for (const [first, then, instructions] of [
	["Remind me to water the tomatoes.", "Water the tomatoes", "Remind me to water the tomatoes."],
	["Water the tomatoes.", "Water the tomatoes at 18:30", "Remind me to water the tomatoes."],
	["Remind me to water the tomatoes.", "Water the tomatoes and the basil", "Remind me: Water the tomatoes and the basil"],
	["Remind me to water the tomatoes.", "Remind me to water the basil too.", "Remind me to water the basil too."],
] as const) {
	const garden = [user("g1", "Remind me every Wednesday at 6 in the evening to water the tomatoes")];
	await call("g1", { name: "Water the tomatoes", instructions: first, repeat: "week", days: ["Wed"], time: "18:00" }, garden);
	garden.push(user("g2", "Better on Thursday, and at half past six."));
	const { details } = await call("g2", { name: "Water the tomatoes", instructions: then, repeat: "week", days: ["Thu"], time: "18:30" }, garden);
	assert.deepEqual([details.filled.instructions ?? then, details.filled.days, details.replaces], [instructions, ["Thu"], "g1"], `RN2 moved, it still reminds: ${then}`);
}
const work = [user("w1", "Every Wednesday at 9, send me the weather for the week")];
await call("w1", { name: "Weather", instructions: "Look up the weather for the week and tell me", repeat: "week", days: ["Wed"], time: "09:00" }, work);
work.push(user("w2", "Better on Thursday"));
assert.equal((await call("w2", { name: "Weather", instructions: "Look up the weather for the week", repeat: "week", days: ["Thu"], time: "09:00" }, work)).details.filled.instructions, undefined, "RN2 work the room does stays work");

const again = [...chat, user("m1b", "Remind me in 30 minutes to call the caterer")];
await call("again", { name: "Call caterer", instructions: "Remind me to call the caterer.", repeat: "once", date: "2099-01-01", time: "09:00" }, again);
assert.equal(jobs().length, 2, "RN2 the same words again make a second one");
schedules.removePersistentRoomScheduleJob(roomId, { jobId: jobs()[1]!.id });
console.log("✓ RN2 set at once, in the person's words, at the minute they count to");

const plain = new Date(2026, 11, 25, 9, 0);
assert.equal(asReminder("Call the caterer.", "Remind me this evening to call the caterer", plain), "Remind me: Call the caterer.");
assert.equal(asReminder("Water the ferns.", "Remind me every Wednesday at 18:00 to water the ferns", plain), "Remind me to water the ferns.");
for (const [instructions, words] of [
	["Remind me to call Ann.", "Remind me tomorrow at 9 to call Ann"],
	["Look at the calendar and list what is on.", "Remind me every morning at 8 what is on my calendar"],
	["Look up the weather and send it.", "Remind me tomorrow at 9 to pack and send me the weather"],
	["Say whether it rains.", "Every morning at 8, tell me the weather"],
	["Look at the order on shop.invalid.", "Remind me tomorrow at 9 to look at shop.invalid"],
]) assert.equal(asReminder(instructions!, words!, plain), null, `RN3 stays as it is: ${words}`);
console.log("✓ RN3 what to do themselves is a reminder, and work for the room stays a task");

assert.equal(taskCardsSection(roomId, [user("m0", "Hello")]), "", "RN4 nothing where nothing was offered");
chat.push(user("m2", "Remind me every Friday at 18:00 to send my hours"));
await call("two", { name: "Send my hours", instructions: "Remind me to send my hours.", repeat: "week", days: ["Fri"], time: "18:00" }, chat);
const told = () => taskCardsSection(roomId, chat);
assert.match(told(), /“Call the caterer”: set for \d{4}-\d\d-\d\d \d\d:\d\d\n- “Send my hours”: not set: its card still waits for Create/);
const hours = schedules.addPersistentRoomScheduleJob(roomId, { name: "Send my hours", type: "cron", schedule: "0 0 18 * * 5", prompt: "Remind me to send my hours.", enabled: true, requestId: "offer-two", sender: "local" } as never);
assert.match(told(), /“Send my hours”: set, it repeats/, "RN4 their Create is known");
schedules.removePersistentRoomScheduleJob(roomId, { jobId: hours.id });
assert.match(told(), /“Send my hours”: they took it away again/);
const dueAt = new Date(Date.now() - 60_000).toISOString(), one = jobs()[0]!;
schedules.updatePersistentRoomScheduleJob(roomId, { jobId: one.id }, { schedule: dueAt, type: "once", now: new Date(Date.now() - 3_600_000) } as never);
assert.match(told(), /“Call the caterer”: came \d{4}-\d\d-\d\d \d\d:\d\d, not ticked off yet/);
assert.ok(tickReminder(roomId, one.id, dueAt, true));
assert.match(told(), /“Call the caterer”: came .*, and they ticked it off/);
console.log("✓ RN4 the room hears what became of each card");

assert.equal(otherThanWritten({ repeat: "once", date: "2026-12-26", time: "21:00" }, "Erinnere mich morgen um 21 Uhr 20 seiten zu lesen", now), null, "nine o'clock and twenty pages stay");
const { clockThere, noteWritersZone } = await import("../src/room-jobs/writers-clock.js");
const { timingHere, whenWords } = await import("../../web-ui/src/components/scheduled-tasks.js");
/** Runs with this computer's clock in a zone, at a moment. */
const at = async (zone: string, moment: string, run: () => unknown) => {
	const before = process.env.TZ;
	process.env.TZ = zone;
	mock.timers.enable({ apis: ["Date"], now: Date.parse(moment) });
	try { await run(); } finally {
		mock.timers.reset();
		if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
	}
};
const newest = () => jobs().at(-1)!;

// 01:45 in summer time; the clocks go back at 03:00, so 02:15 comes twice.
await at("Europe/Zurich", "2027-10-30T23:45:00Z", async () => {
	const night = [user("n1", "Remind me in 90 minutes to turn the bread")];
	const { details } = await call("n1", { name: "Bread", instructions: "Remind me to turn the bread.", repeat: "once", date: "2027-10-31", time: "03:15" }, night);
	assert.deepEqual([newest().schedule, details.set.time], ["2027-10-31T01:15:00.000Z", "02:15"], "RN5 set");
	night.push(user("n2", "Move it, remind me in two hours"));
	const moved = await call("n2", { name: "Bread", instructions: "Remind me to turn the bread.", repeat: "once", date: "2027-10-31", time: "02:45" }, night);
	assert.deepEqual([newest().schedule, moved.details.change.args.time], ["2027-10-31T01:45:00.000Z", "02:45"], "RN5 moved");
});
// Written at 13:01:40, and the AI called half a minute later: 13:03:40, which is 13:03 and not 13:04.
await at("Europe/Zurich", "2027-03-04T12:02:10Z", async () => {
	const said = (id: string, text: string, before: number) => [{ id, type: "message", message: { role: "user", content: [{ type: "text", text }], timestamp: Date.now() - before } }];
	const args = { name: "Tea", instructions: "Remind me to pour the tea.", repeat: "once", date: "2027-03-04", time: "13:03" };
	const tea = await call("t1", args, said("t1", "Remind me in 2 minutes to pour the tea", 30_000));
	assert.deepEqual([newest().schedule, tea.details.set.time], ["2027-03-04T12:03:40.000Z", "13:03"], "RN5 to the second");
	await call("t2", args, said("t2", "Remind me in 1 minute to pour the milk", 90_000));
	assert.equal(newest().schedule, "2027-03-04T12:03:10.000Z", "RN5 thought about for longer than that, it is still set");
});
console.log("✓ RN5 a moment counted from now is that moment, to the second, also in the night the clocks go back");

// 20:00 on Friday in Zurich, 04:00 on Saturday in Tokyo.
await at("Europe/Zurich", "2027-01-08T19:00:00Z", async () => {
	noteWritersZone(roomId, "Asia/Tokyo");
	const count = jobs().length, said = { name: "Call Ann", instructions: "Remind me to call Ann.", repeat: "once", date: "2027-01-09", time: "09:00" };
	const abroad = await call("z1", said, [user("z1", "Remind me tomorrow at 9:00 to call Ann")]);
	assert.deepEqual([jobs().length, abroad.details.set, { ...said, ...abroad.details.filled, ...abroad.details.wrote }.date], [count, undefined, "2027-01-10"], "RN6 their page makes it, for their tomorrow");
	const soon = await call("z2", { ...said, time: "" }, [user("z2", "Remind me in 20 minutes to call Ann")]);
	assert.deepEqual([newest().schedule, soon.details.set.date, soon.details.set.time], ["2027-01-08T19:20:00.000Z", "2027-01-09", "04:20"], "RN6 counted from now, it is the same moment everywhere");
	for (const zone of ["Europe/Zurich", undefined, "Nowhere/Town"]) {
		noteWritersZone(roomId, "Asia/Tokyo");
		noteWritersZone(roomId, zone);
		assert.equal(clockThere(roomId, new Date()).getTime(), Date.now(), `RN6 this computer's clock: ${zone}`);
	}
	await call("z3", said, [user("z3", "Remind me tomorrow at 9:00 to call Ann")]);
	assert.equal(newest().schedule, "2027-01-09T08:00:00.000Z", "RN6 written here, it is set at once");
});
console.log("✓ RN6 what is written on a phone abroad goes by the phone's clock");

await at("America/Los_Angeles", "2027-01-08T19:00:00Z", () => {
	const job = (on: string, time = "0 8") => ({ type: "cron" as const, schedule: `0 ${time} ${on}`, timeZone: "Europe/Zurich" });
	const words = (on: string, time?: string) => whenWords(timingHere(job(on, time), undefined));
	assert.deepEqual(timingHere(job("1-7 * 0"), undefined), job("1-7 * 0"), "RN7 the Saturday before the first Sunday is no first Saturday");
	assert.match(words("1-7 * 0"), /first Sunday.*8:00.*, time in Zurich$/);
	assert.match(words("31 * *"), /last day.*, time in Zurich$/);
	assert.match(words("1 * *"), /last day.*(?:23:00|11:00\sPM)$/, "RN7 the night before the 1st is the month's last day");
	assert.match(words("15 * *"), /14.*(?:23:00|11:00\sPM)$/);
	assert.match(words("1-7 * 0", "0 18"), /first Sunday.*9:00(?:\sAM)?$/, "RN7 on the same day it is shown by the reader's clock");
});
console.log("✓ RN7 a monthly day that falls on another here stays in its own zone and says so");

const thursday = new Date(2026, 11, 31, 8, 0);
for (const [words, wanted] of [
	["Remind me to turn the oven on at noon tomorrow", "2027-01-01 12:00 Remind me to turn the oven on."],
	["Remind me to turn the oven on at 9:00 tomorrow", "2027-01-01 09:00 Remind me to turn the oven on."],
	["Remind me to turn the heating on Friday at 9:00", "2027-01-01 09:00 Remind me to turn the heating on."],
	["Remind me to turn the heating on on Friday at 9:00", "2027-01-01 09:00 Remind me to turn the heating on."],
	["Remind me to log on tomorrow at 9:00", "2027-01-01 09:00 Remind me to log on."],
	["Remind me to put the bins out on Friday at 19:00", "2027-01-01 19:00 Remind me to put the bins out."],
	["Remind me on Friday, 1 January at 9:00 to call Ann", "2027-01-01 09:00 Remind me to call Ann."],
	["Remind me tomorrow, Friday, at 9:00 to call Ann", "2027-01-01 09:00 Remind me to call Ann."],
	["Remind me on Saturday the 2nd of January at 9:00 to call Ann", "2027-01-02 09:00 Remind me to call Ann."],
	["Remind me tomorrow at noon to tell Ben the deadline is Friday", null],
	["Remind me tomorrow at 9:00 to tell Ben the deadline is Friday", null],
	["Remind me at 9:00 to tell Ben the deadline is Friday", null],
	["Erinnere mich morgen um 9 Uhr daran, dass Freitag Feiertag ist", null],
	["Remind me to check in 24 hours ahead of my flight at noon on Friday", null],
	["Remind me to check in 24 hours ahead of my flight at 9:00 on Friday", null],
	["Remind me tomorrow at noon to call the dentist and get me their phone number", null],
] as const) {
	const set = setAtOnce(words, thursday);
	assert.equal(set && `${set.date} ${set.time} ${set.instructions}`, wanted, `RN8 ${words}`);
}
console.log("✓ RN8 a reminder keeps its own words, and waits where the day or hour may be the thing's");

{
	// Rooms ran a command to look up the time. Left out, the app counts it, and where it can't, the answer tells the hour.
	const before = jobs().length, left = { name: "Window", instructions: "Close the window.", repeat: "once" };
	await call("left-1", left, [user("w1", "Remind me in two minutes to close the window")]);
	assert.equal(jobs().length, before + 1);
	const inMs = Date.parse(jobs().at(-1)!.schedule) - Date.now();
	assert.ok(inMs > 110_000 && inMs <= 120_000, `RN9 in two minutes: ${inMs}`);
	await assert.rejects(tool.execute("left-2", left as never, undefined, undefined, { sessionManager: { getBranch: () => [user("w2", "Remind me in an hour and a quarter to close the window")] } } as never), /The time is missing\. It is \d\d:\d\d now, on \w+day, \d{4}-\d\d-\d\d\. Work the time out yourself, never with a command/);
	assert.equal(jobs().length, before + 1);
	await call("left-3", left, [user("w3", "Remind me in 1 hour 20 minutes to close the window")]);
	const ahead = Date.parse(jobs().at(-1)!.schedule) - Date.now();
	assert.ok(jobs().length === before + 2 && ahead > 79 * 60_000 && ahead <= 80 * 60_000, `RN9 in 80 minutes: ${ahead}`);
}
// No time of day is in it: a quarter past two stood on the card.
for (const words of ["Rappelle-moi dans deux heures et quart d'appeler Ann"]) assert.deepEqual([momentWritten(words, now).time, momentWritten(words, now).likely], [null, null], `RN9 ${words}`);
console.log("✓ RN9 \"in two minutes\" needs no clock from the AI, and what the app can't count is answered with the hour");

// A day that stands beside neither the hour nor the asking is the thing's, and the reminder came after it.
for (const words of [
	"Remind me at 5 pm to prepare the slides for tomorrow", "Remind me at 5 pm to pack the bag for Friday", "Remind me at 5 pm to pack the bag for this Friday", "Remind me to pack the bag for this Friday at 5 pm", "Remind me at 5 pm to book a table for 5 January", "Remind me at 5 pm to print the papers for the 5th",
	"Remind me at 5 pm to cancel the appointment tomorrow", "Remind me at 5 pm to confirm the meeting on Friday", "Remind me at 5 pm to send the report due Friday", "Remind me to send the report due Friday at 5 pm", "Remind me at 5 pm that tomorrow is a holiday", "Remind me at 5 pm to check in for the flight on 2 January",
	"Erinnere mich um 17 Uhr daran, die Folien für morgen vorzubereiten", "Erinnere mich um 17 Uhr daran, die Tasche für Freitag zu packen", "Erinnere mich um 17 Uhr daran, den Termin am Freitag abzusagen", "Erinnere mich um 17 Uhr an den Termin morgen",
	"Rappelle-moi à 17h de préparer le sac pour demain", "Rappelle-moi à 17h d'annuler le rendez-vous de demain", "Recuérdame a las 17:00 preparar la bolsa para mañana", "Recuérdame a las 17:00 preparar la reunión del viernes", "Ricordami alle 17:00 di preparare la borsa per domani", "Ricordami alle 17:00 di preparare la riunione di venerdì",
]) assert.equal(setAtOnce(words, new Date(2026, 11, 28, 11)), null, `RN10 waits for Create: ${words}`);
for (const words of [
	"Set a reminder for tomorrow at 9 to call the plumber", "Remind me tomorrow at 9 to buy milk for Ann", "Remind me for tomorrow at 9 to call Ann", "Create a reminder for Friday at 10 to send the invoice", "Remind me on Friday at 10 to pay for the trip",
	"Remind me to buy bread for Ann tomorrow at 9", "Rappelle-moi demain à 9h d'acheter du pain pour Zoé", "Recuérdame mañana a las 9:00 comprar pan para Ana", "Erinnere mich morgen um 9 Uhr daran, Brot für Ann zu kaufen", "Remind me in 20 minutes to look for the keys",
	"Tomorrow, remind me at 9 to call Ann", "On Friday at 10 remind me to send the invoice", "Remind me tomorrow morning at 9 to call Ann", "Remind me at 9:00 on 5 January to pay the rent", "Please remind me on Friday, 1 January at 10 to call Ann", "Rappelle-moi demain matin à 9h d'appeler Zoé", "Kannst du mich morgen um 9 Uhr an den Zahnarzt erinnern",
]) assert.ok(setAtOnce(words, new Date(2026, 11, 28, 11)), `RN10 set at once: ${words}`);
console.log("✓ RN10 a day that says what the thing is for is not the reminder's");

// "Half to twelve" is said with a twelve, and came at half past eleven in the morning.
const monday = new Date(2026, 11, 28, 11);
for (const [words, wanted] of [
	["Erinnere mich morgen Abend um halb zwölf daran, den Ofen auszuschalten", "23:30"], ["Erinnere mich morgen Abend um Viertel vor zwölf daran, den Ofen auszuschalten", "23:45"], ["Remind me tomorrow evening at a quarter to twelve to lock the door", "23:45"], ["Remind me tomorrow at a quarter to twelve in the evening to lock the door", "23:45"],
	["Ricordami domani sera alle dodici meno un quarto di chiudere la porta", "23:45"], ["Remind me tomorrow morning at half past eleven to cook", "11:30"], ["Remind me tomorrow afternoon at a quarter past twelve to cook", "12:15"], ["Erinnere mich morgen Nachmittag um halb eins daran, zu kochen", "12:30"], ["Erinnere mich morgen Abend um halb acht daran, zu kochen", "19:30"],
	["Erinnere mich morgen Abend um zwölf daran, zu schlafen", undefined], ["Remind me tomorrow evening at 12:30 to lock the door", undefined],
	["Remind me at a quarter to twelve tomorrow afternoon to leave", "11:45"], ["Recuérdame mañana a las doce menos cuarto de la tarde cerrar la puerta", "11:45"],
	["Erinnere mich morgen um 5 Uhr nachts daran, zu gehen", undefined], ["Remind me tomorrow at 5:30 at night to leave", undefined], ["Remind me tomorrow at 6:15 at night to leave", undefined], ["Remind me tomorrow at 8:30 at night to leave", "20:30"], ["Remind me tonight at 6:30 to leave", "18:30"], ["Erinnere mich morgen um 6 Uhr nachts daran, zu gehen", undefined], ["Erinnere mich morgen um 3 Uhr nachts daran, zu gehen", "03:00"], ["Erinnere mich morgen um 11 Uhr nachts daran, zu gehen", "23:00"],
	["Remind me tomorrow at 12 in the evening to leave", undefined], ["Rappelle-moi demain à 12h du soir de partir", undefined], ["Ricordami domani alle 12 di sera di uscire", undefined], ["Remind me tomorrow at 12 in the afternoon to leave", "12:00"], ["Remind me tomorrow at 5 in the evening to leave", "17:00"],
] as const) assert.equal(setAtOnce(words, monday)?.time, wanted, `RN11 ${words}`);
console.log("✓ RN11 half past eleven in the evening is 23:30, however it is said");

for (const words of [
	"Remind me tomorrow at 9 to say thank you", "Remind me tomorrow at 9 to say thanks.", "Rappelle-moi d'annuler le rendez-vous de demain à 17h", "Recuérdame cancelar la cita de mañana a las 17:00", "Ricordami di annullare l'appuntamento di domani alle 17:00",
]) assert.equal(setAtOnce(words, monday), null, `RN12 waits for Create: ${words}`);
assert.equal(setAtOnce("Remind me at 5 pm to send the team a reminder for tomorrow", monday), null, "RN12 the day is the other reminder's");
assert.equal(setAtOnce("Remind me tomorrow at 17:00 to send the team a reminder", monday)?.time, "17:00");
assert.equal(setAtOnce("Remind me tomorrow at 9 to call Ann, thank you", monday)?.instructions, "Remind me to call Ann.");
assert.equal(asReminder("Say thank you", "Remind me tomorrow at 9 to say thank you", monday), "Remind me: Say thank you", "RN12 its card says all of it");
console.log("✓ RN12 a reminder whose words were cut off is not set");

{
	// The second was sent while the first was being answered. Both calls read the last one alone, and only the cat was set.
	const day = "2099-06-01", ann = { name: "Call Ann", instructions: "Remind me to call Ann.", repeat: "once", date: day, time: "18:00" }, cat = { ...ann, name: "Feed the cat", instructions: "Remind me to feed the cat." };
	const annSays = user("two-1", "Remind me on 1 June 2099 at 18:00 to call Ann"), catSays = user("two-2", "Remind me on 1 June 2099 at 18:00 to feed the cat");
	const looks = { id: "two-l", type: "message", message: { role: "assistant", content: [{ type: "text", text: "Let me look." }, { type: "toolCall", id: "two-x", name: "read", arguments: {} }] } }, answered = { id: "two-a", type: "message", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } };
	for (const between of [[], [looks]]) {
		const before = jobs().length, branch: object[] = [annSays, ...between, catSays];
		for (const [id, args] of [["two-c1", ann], ["two-c2", cat]] as const) {
			const { details, words } = await call(id, args, branch);
			assert.deepEqual([details.set, { ...args, ...details.filled }.instructions], [undefined, args.instructions], "RN13 each card keeps its own words");
			assert.match(words, /Nothing is set yet/);
		}
		assert.equal(jobs().length, before, "RN13 none is set");
	}
	for (const [index, words] of ["Ping me tomorrow at 18:00 to call Ann", "Don't let me forget to call Ann tomorrow at 18:00", "Wake me tomorrow at 7", "Sag mir morgen um 18 Uhr, dass ich Ann anrufen soll", "Alarm tomorrow at 18:00, call Ann", "Ping me in ten minutes to call Ann", "Ping me at 6 to call Ann"].entries()) {
		assert.equal((await call(`two-w${index}`, cat, [user("two-5", words), looks, catSays])).details.set, undefined, `RN13 ${words}`);
	}
	assert.ok((await call("two-c4", { ...cat, time: "19:00" }, [user("two-3", "Read the long report and tell me what it says about rent"), looks, user("two-4", "Remind me on 1 June 2099 at 19:00 to feed the cat")])).details.set, "RN13 beside other work, it is set at once");
	assert.ok((await call("two-c3", cat, [annSays, answered, catSays])).details.set, "RN13 after an answer, it is set at once");
}
console.log("✓ RN13 two reminders asked for one right after the other are two cards");

{
	// "In an hour" came filled in as every hour, on a card that only said it was ready.
	const hourly = { name: "Call Ann", instructions: "Remind me to call Ann.", repeat: "custom", every: "1 hour" };
	const told = async (id: string, branch: any[]) => {
		const said = await call(id, hourly, branch).catch((error: Error) => error.message);
		assert.match(String(said), /^This would come again and again/, `RN14 asked back: ${JSON.stringify(branch[0])}`);
		branch.push({ id: `r-${id}`, type: "message", message: { role: "toolResult", toolName: "suggest_task", toolCallId: id, isError: true, content: [{ type: "text", text: said }] } });
		return branch;
	};
	for (const [index, [words, minutes]] of ([["Remind me in an hour to call Ann", 60], ["Remind me in 20 minutes to call Ann", 20], ["Erinnere mich in einer Stunde daran, Ann anzurufen", 60], ["Erinnere mich in 20 Minuten daran, Ann anzurufen", 20]] as const).entries()) {
		const { name, instructions } = hourly, { details } = await call(`once-${index}`, { name, instructions, repeat: "once" }, await told(`every-${index}`, [user(`e${index}`, words)]));
		const job = newest(), ahead = (Date.parse(job.schedule) - Date.now()) / 60_000;
		assert.ok(details.set && job.type === "once" && ahead > minutes - 1 && ahead <= minutes, `RN14 once: ${words}, ${job.type} ${job.schedule}`);
	}
	const before = jobs().length;
	for (const [index, words] of ["Remind me every hour to call Ann", "Remind me hourly to call Ann", "Erinnere mich stündlich daran, Ann anzurufen", "Remind me in an hour and then every hour to call Ann"].entries()) assert.deepEqual((await call(`each-${index}`, hourly, [user(`f${index}`, words)])).details, {}, `RN14 as it was: ${words}`);
	// It really repeats, in words nobody can list: called again, it is taken.
	for (const [index, words] of ["Remind me in an hour to call Ann, and keep reminding me until I say stop", "Erinnere mich in 20 Minuten Abständen daran, Ann anzurufen"].entries()) assert.deepEqual((await call(`doubt-again-${index}`, hourly, await told(`doubt-${index}`, [user(`g${index}`, words)]))).details, {}, `RN14 called again, it is a card: ${words}`);
	// Whatever form the repeat has, and however the time is said: the reason comes before what is wrong with the form.
	for (const [index, [words, every]] of ([["Remind me in 1 hour 20 minutes to call Ann", "1 hour 20 minutes"], ["Remind me in 1 hour 20 minutes to call Ann", "80 minutes"], ["Remind me in an hour and a half to call Ann", "1.5 hours"], ["Remind me in 1h to call Ann", "1 hour"], ["Remind me in 1:20 hours to call Ann", "80 minutes"], ["Erinnere mich in 1 Std. 20 Min. daran, Ann anzurufen", "80 minutes"], ["Erinnere mich in anderthalb Stunden daran, Ann anzurufen", "90 minutes"], ["Remind me in a couple of hours to call Ann", "2 hours"], ["Rappelle-moi dans 1 h 20 d'appeler Ann", "80 minutes"]] as const).entries()) {
		await assert.rejects(call(`form-${index}`, { ...hourly, every }, [user(`i${index}`, words)]), /^Error: This would come again and again/, `RN14 ${words}, ${every}`);
	}
	// While it corrects itself, the next wish comes: the second call for Ann was taken for the cat, and Ann was lost.
	const branch = [...await told("ann-1", [user("h1", "Remind me in an hour to call Ann")]), user("h2", "Remind me on 1 June 2099 at 18:00 to feed the cat")];
	for (const args of [{ name: "Call Ann", instructions: "Remind me to call Ann.", repeat: "once", date: "2099-06-01", time: "18:00" }, { name: "Feed the cat", instructions: "Remind me to feed the cat.", repeat: "once", date: "2099-06-01", time: "18:00" }]) {
		const { details } = await call(`after-${args.name}`, args, branch);
		assert.deepEqual([details.set, { ...args, ...details.filled }.instructions], [undefined, args.instructions], `RN14 each keeps its own words and waits: ${args.name}`);
	}
	assert.equal(jobs().length, before, "RN14 nothing that repeats is set");
}
console.log("✓ RN14 \"in an hour\" is once and never every hour");

for (const [n, [words, wanted]] of ([["Every day at 09:00 remind me to call Sam on his work number", "Remind me to call Sam on his work number."], ["Have a word with me every day at 9 about Sam", "Remind me to call Sam"]] as const).entries()) {
	const args = { name: "Call Sam", instructions: "Remind Alex to call Sam", repeat: "day", time: "09:00" };
	assert.equal(({ ...args, ...(await call(`name-${n}`, args, [user(`i${n}`, words)])).details.filled }).instructions, wanted, `RN15 ${words}`);
}
console.log("✓ RN15 where the AI wrote the person's name, their own words still say all of it");

// What the card or the reminder holds, with an AI that is right. "SET" where it needs no press. Monday, 28 December 2026, 9:05.
{
	const { filledFrom, movedTo } = await import("../src/room-jobs/task-from-words.js");
	const at = new Date(2026, 11, 28, 9, 5);
	const comes = (words: string, date: string | undefined, time: string): string => {
		const given = { repeat: "once", ...(date ? { date } : {}), time }, call = { ...given, ...filledFrom(given, words, at) }, set = setAtOnce(words, at);
		if (!call.date) return "asks for the day";
		if (set?.date === call.date && set?.time === call.time) return `SET ${call.date} ${call.time}`;
		const wrote = otherThanWritten(call, words, at) as { date?: string; time: string } | null;
		return `${wrote?.date ?? call.date} ${wrote?.time ?? call.time}`;
	};
	for (const [words, right] of [
		// German "am" is no a.m., and a dot before the minutes keeps the half of the day.
		["Erinnere mich um 5 am Freitag daran, Ann anzurufen", "2027-01-01 17:00"], ["Erinnere mich um 12:30 am Freitag daran, Ann anzurufen", "SET 2027-01-01 12:30"], ["Erinnere mich um 12 am 4. Januar daran, Ann anzurufen", "SET 2027-01-04 12:00"], ["Remind me at 5 am on Friday to call Ann", "SET 2027-01-01 05:00"], ["Remind me tomorrow at 9 am to buy Brot und Käse", "SET 2026-12-29 09:00"],
		["Remind me on Friday at 8.30pm to call Ann", "SET 2027-01-01 20:30"], ["Remind me on Friday at 12.30am to call Ann", "SET 2027-01-01 00:30"], ["Remind me tomorrow at five to six to call Ann", "2026-12-29 17:55"], ["Erinnere mich morgen um 9 Uhr 5 daran, Ann anzurufen", "2026-12-29 09:05"],
		// More is said of the day than its name.
		["Remind me on Thursday the 7th at 9:00 to call Ann", "2027-01-07 09:00"], ["Erinnere mich am Donnerstag, den 7. um 9 Uhr daran, Ann anzurufen", "2027-01-07 09:00"], ["Remind me on Friday next week at 9:00 to call Ann", "2027-01-08 09:00"], ["Erinnere mich daran, Ann nächste Woche am Freitag um 9 Uhr anzurufen", "2027-01-08 09:00"], ["Erinnere mich in KW 2 am Dienstag um 9 Uhr daran, Ann anzurufen", "2027-01-12 09:00"], ["Erinnere mich daran, Ann im März am Dienstag um 9 Uhr anzurufen", "2027-03-02 09:00"],
		// A feast's weekday isn't the next one of its name.
		["Remind me to call Mum on Easter Sunday at 10 am", "2027-03-28 10:00"], ["Remind me to buy the lamp on Black Friday at 9:00", "2027-11-26 09:00"], ["Erinnere mich am Karfreitag um 10 Uhr an den Müll", "2027-03-26 10:00"], ["Erinnere mich am Ostermontag um 10 an den Müll", "2027-03-29 10:00"], ["Erinnere mich am Pfingstmontag um 10 Uhr an den Müll", "2027-05-17 10:00"], ["Erinnere mich am Freitag vor Weihnachten um 10 Uhr an den Müll", "2027-12-24 10:00"], ["Rappelle-moi le vendredi saint à 10h d'appeler Anne", "2027-03-26 10:00"], ["Recuérdame el Viernes Santo a las 10:00 llamar a Ana", "2027-03-26 10:00"], ["Ricordami il venerdì santo alle 10:00 di chiamare Anna", "2027-03-26 10:00"],
		["Remind me on Friday at 9:00 to buy Easter eggs", "SET 2027-01-01 09:00"], ["Recuérdame el jueves 7 llamar a Ana", "2027-01-07 09:00"],
		// A German name makes no German "am", and "Sonnabend" is no evening.
		["Remind me to call Müller und Söhne on Friday 12:30 am", "SET 2027-01-01 00:30"], ["Remind me tomorrow 12:15 am to send Uhr und Brille", "SET 2026-12-29 00:15"], ["Erinnere mich am Sonnabend um 12 Uhr an den Müll", "SET 2027-01-02 12:00"], ["Erinnere mich am Samstagabend um 12 Uhr an den Müll", "2027-01-03 00:00"],
		// The day is the thing's.
		["Remind me to book the hotel in March tomorrow at 9:00", "SET 2026-12-29 09:00"], ["Remind me at 5pm to send the Friday report", "2026-12-28 17:00"], ["Remind me in 10 minutes to send the Friday report", "2026-12-28 09:15"], ["Erinnere mich in einer Stunde an den Termin morgen", "2026-12-28 10:05"],
		// After midnight.
		["Remind me tonight at 1 to call Ann", "2026-12-29 01:00"], ["Erinnere mich heute Abend um 12 daran, Ann anzurufen", "2026-12-29 00:00"], ["Remind me tomorrow at midnight to call Ann", "2026-12-30 00:00"], ["Remind me tomorrow night at 12:30 to call Ann", "2026-12-30 00:30"], ["Erinnere mich morgen um 3 Uhr nachts daran, zu gehen", "SET 2026-12-29 03:00"],
	] as const) {
		const [date, time] = right.replace("SET ", "").split(" ") as [string, string];
		assert.equal(comes(words, date, time), right, `RN16 ${words}`);
		const without = comes(words, undefined, time);
		assert.ok(without === right || without === "asks for the day", `RN16 no day filled in, ${words}: ${without}`);
	}
	assert.equal(comes("Remind me to call Ann after the holidays on Tuesday at 9:00", "2027-01-05", "09:00"), "2027-01-05 09:00", "RN16 a later week, in words nobody can list");
	assert.equal(comes("Remind me to confirm the meeting on Friday", "2026-12-31", "09:00"), "2026-12-31 09:00", "RN16 the day before it");
	// Plain words still put a wrong day right.
	for (const words of ["Remind me tomorrow at 9:00 to send the January report", "Remind me to call Ann tomorrow at 9", "Erinnere mich daran, morgen um 9 Uhr Ann anzurufen", "Remind me tomorrow to call Ann", "Remind me at 9:00 on Tuesday the 29th to call Ann", "Remind me at 9 a.m. tomorrow to call Ann", "Remind me to call Ann at 9 a.m. on Tuesday"]) for (const wrong of ["2026-12-28", "2026-12-30", "2027-01-05"]) assert.equal(comes(words, wrong, "09:00"), "2026-12-29 09:00", `RN16 ${wrong} for ${words}`);
	for (const words of ["Remind me at noon tomorrow to call Ben", "Remind me to call Ben tomorrow at noon", "Tomorrow at noon remind me to call Ben and tell me his number", "Remind me at noon on Tuesday to call Ben", "Erinnere mich daran, Ben morgen Mittag anzurufen"]) for (const wrong of ["2026-12-28", "2026-12-30"]) assert.equal(comes(words, wrong, "12:00"), "2026-12-29 12:00", `RN16 ${wrong} for ${words}`);
	assert.equal(comes("Remind me at noon to send the Friday report", "2026-12-28", "12:00"), "2026-12-28 12:00", "RN16 the report's day");
	assert.equal(comes("Remind me at 3 p.m. Tomorrow is Ann's birthday", "2026-12-28", "15:00"), "2026-12-28 15:00", "RN16 a sentence of its own");
	const was = { repeat: "once", date: "2026-12-29", time: "09:00" };
	for (const [words, date] of [["Move it to Thursday the 7th", "2027-01-07"], ["Verschieb es auf Donnerstag, den 7.", "2027-01-07"], ["Move it to Friday next week", "2027-01-08"]] as const) assert.deepEqual([movedTo(was, { date }, words, at)?.date, movedTo(was, {}, words, at)], [date, null], `RN16 ${words}`);
	assert.equal(movedTo(was, { date: "2027-03-26" }, "Move it to Good Friday", at)?.date, "2027-03-26", "RN16 moved to a feast");
	for (const [words, time] of [["Move it to tonight at 8", "20:00"], ["Verschieb es auf heute Abend um 8", "20:00"], ["Make it today at 8", "20:00"], ["Make it today at 10", "10:00"]] as const) assert.deepEqual(movedTo({ ...was, date: "2027-01-01" }, { date: "2026-12-28", time }, words, at), { time, repeat: "once", date: "2026-12-28" }, `RN16 ${words}`);
	// Words that leave the half of the day open keep the AI's, however far that is from the old time.
	for (const [old, words, date, time] of [
		["18:00", "Move it to tomorrow morning at 6", "2026-12-29", "06:00"], ["18:00", "Move it to Monday morning at 7", "2027-01-04", "07:00"], ["18:00", "Verschieb es auf Montagmorgen um 8", "2027-01-04", "08:00"], ["18:00", "Verschieb es auf Montagmorgen um 6", "2027-01-04", "06:00"], ["18:00", "Verschieb es auf morgen früh um 7", "2026-12-29", "07:00"], ["18:00", "Verschieb es auf heute Nacht um 2", "2026-12-29", "02:00"], ["18:00", "Lieber um 10 am 13. Januar", "2027-01-13", "10:00"],
		["08:00", "Can you move it to a quarter to eight?", "2027-01-01", "19:45"], ["09:00", "Verschieb es auf halb neun", "2027-01-01", "20:30"],
	] as const) assert.deepEqual(movedTo({ repeat: "once", date: "2027-01-01", time: old }, { date, time }, words, at), { time, repeat: "once", date }, `RN16 ${words}`);
	assert.equal(movedTo({ repeat: "once", date: "2027-01-01", time: "18:00" }, { date: "2027-01-01", time: "06:30" }, "Make it half past six", at)?.time, "18:30", "RN16 a bare morning from the AI isn't what they wrote");
	assert.equal(movedTo({ repeat: "once", date: "2027-01-01", time: "18:00" }, { date: "2027-01-01" }, "Make it half past six", at)?.time, "18:30", "RN16 no time from the AI: the half of the day it had");
	// Moved: the AI's half of the day stays where the words fit both, and the day in a joined word is one.
	for (const [stands, words, given, wanted] of [
		["2027-01-01 18:00", "Move it to tomorrow morning at 6", { date: "2026-12-29", time: "06:00" }, "2026-12-29 06:00"], ["2027-01-01 18:00", "Verschieb es auf Montagmorgen um 8", { date: "2027-01-04", time: "08:00" }, "2027-01-04 08:00"], ["2027-01-01 18:00", "Verschieb es auf heute Nacht um 2", { date: "2026-12-29", time: "02:00" }, "2026-12-29 02:00"],
		["2027-01-01 08:00", "Can you move it to a quarter to eight?", { time: "19:45" }, "2027-01-01 19:45"], ["2027-01-01 17:00", "Lieber Dienstagabend um 9:45", { time: "21:45" }, "2026-12-29 21:45"], ["2027-01-01 18:00", "Lieber um 10 am 13. Januar", { date: "2027-01-13", time: "10:00" }, "2027-01-13 10:00"],
		["2027-01-01 09:00", "Move it to tonight at 8", { date: "2026-12-28", time: "08:00" }, "2026-12-28 20:00"], ["2027-01-01 18:00", "Better at half past six", {}, "2027-01-01 18:30"], ["2027-01-01 18:00", "Make it half past six", { time: "06:30" }, "2027-01-01 18:30"], ["2027-01-01 09:00", "Verschieb es auf halb neun", { time: "20:30" }, "2027-01-01 20:30"], ["2026-12-29 09:00", "Move it to Friday 18/2", { date: "2028-02-18" }, "2028-02-18 09:00"],
	] as const) {
		const [date, time] = stands.split(" ") as [string, string], move = { date, time, ...movedTo({ repeat: "once", date, time }, given, words, at) };
		assert.equal(`${move.date} ${move.time}`, wanted, `RN16 ${words}`);
	}
	const { moveNow } = await import("../src/room-jobs/reminder-moved.js");
	for (const [time, words, moved] of [["19:00", "Move it to half past seven", false], ["08:00", "Move it to a quarter to eight", true], ["17:00", "Lieber Dienstagabend um 9:45", false]] as const) {
		const job = schedules.addPersistentRoomScheduleJob(roomId, { name: "Water the roses", type: "once", schedule: new Date(`2027-01-01T${time}`).toISOString(), prompt: "Remind me to water the roses.", enabled: true, now: at } as never), to = movedTo({ repeat: "once", date: "2027-01-01", time }, { time: { "19:00": "07:30", "08:00": "07:45", "17:00": "21:45" }[time] }, words, at)!;
		assert.equal(moveNow(roomId, job.id, to, words, at, true) !== null, moved, `RN16 at once: ${words}`);
		schedules.removePersistentRoomScheduleJob(roomId, { jobId: job.id });
	}
}
console.log("✓ RN16 where words can be read two ways, the AI's right day and hour stay, and nothing is set at once");

fs.rmSync(home, { recursive: true, force: true });
console.log("reminder from now smoke passed");
process.exit(0);
