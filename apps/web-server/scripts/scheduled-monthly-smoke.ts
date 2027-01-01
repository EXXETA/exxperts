// A task for one day of each month: the 15th, the last day, the first Sunday. A person asked a room for "every first
// Sunday of the month" and got a task for every Sunday, since there was no such choice. Held here: which days it comes on,
// by the server and by the page's calendar alike, over two years and in a zone that isn't the server's; that a missed one
// still comes within a week; and that the person's own words fill it in.
//
// Run: node scripts/run-smokes.mjs scheduled-monthly
import assert from "node:assert/strict";

process.env.TZ = "Europe/Zurich";
const { computePersistentRoomScheduleDueOccurrence: due, nextPersistentRoomScheduleRunAt: next, parsePersistentRoomSchedule: parse } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { monthDayWords, readMonthDay } = await import("../../../pi-package/extensions/schedule-prompt/month-day.js");
const { filledFrom, monthlyWritten, movedTo, otherThanWritten, reminderFromWords, setAtOnce } = await import("../src/room-jobs/task-from-words.js");
const { readTaskOffer } = await import("../src/room-jobs/task-offer.js");
const { readTaskChange } = await import("../src/scheduled-task-change.js");
const page = await import("../../web-ui/src/components/scheduled-tasks.js");
const { saidTask } = await import("../src/room-jobs/said-task.js");
type Job = Parameters<typeof due>[0];

const task = (on: string, more: object = {}): Job => {
	const offer = readTaskOffer({ name: "Call", instructions: "Remind me to call.", repeat: "month", on, time: "10:00" });
	if ("problem" in offer) throw new Error(offer.problem);
	const timing = page.timingOf(page.newWhen(offer.when));
	if ("problem" in timing) throw new Error(timing.problem);
	return { id: "monthly", name: "Call", enabled: true, ...timing, prompt: "Remind me to call.", createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z", lastRunAt: null, lastStatus: null, lastError: null, nextRunAt: null, ...more } as Job;
};
const dayOf = (iso: string, timeZone = "Europe/Zurich"): string => new Date(iso).toLocaleDateString("en-CA", { timeZone });
/** The days it comes on, each looked for from the one before. */
function days(job: Job, count: number, timeZone?: string): string[] {
	const found: string[] = [];
	let from = new Date("2027-01-01T00:00:00Z");
	while (found.length < count) { const at = next(job, from); assert(at, "there is always a next one"); found.push(dayOf(at, timeZone)); from = new Date(at); }
	return found;
}

/* WHICH DAYS */
assert.deepEqual(days(task("first Sunday"), 6), ["2027-01-03", "2027-02-07", "2027-03-07", "2027-04-04", "2027-05-02", "2027-06-06"]);
assert.deepEqual(days(task("last Friday"), 6), ["2027-01-29", "2027-02-26", "2027-03-26", "2027-04-30", "2027-05-28", "2027-06-25"]);
assert.deepEqual(days(task("last day"), 4), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
assert.deepEqual(days(task("30"), 3), ["2027-01-30", "2027-02-28", "2027-03-30"], "a month without the date has it on its last day");
for (const on of ["1", "15th", "29", "last day", "first Sunday", "second Monday", "3rd Tue", "fourth Saturday", "last Friday"]) {
	const read = readMonthDay(on)!;
	assert.deepEqual(readMonthDay(monthDayWords(read)), read, `${on} reads back`);
	const all = days(task(on), 24);
	assert.equal(new Set(all.map((day) => day.slice(0, 7))).size, 24, `${on}: once in each of 24 months, got ${all}`);
	for (const day of all) {
		const morning = new Date(`${day}T07:00:00Z`), noon = new Date(`${day}T12:00:00Z`);
		const before = due(task(on), { now: morning }), now = due(task(on), { now: noon });
		assert(!before.due || dayOf(before.dueAt) !== day, "not before its hour");
		assert(now.due && dayOf(now.dueAt) === day && now.strategy === "simple_monthly_cron", `${on}: due on ${day}`);
	}
}
for (const wrong of ["", "32", "0", "fifth Sunday", "Sunday", "first Blursday", "every day"]) assert.equal(readMonthDay(wrong), null, wrong);

/* THE HOUR THAT COMES TWICE: 02:30 on 31 October 2027, first in summer time, then in winter time */
const once = (schedule: string) => ({ type: "once" as const, schedule });
const [summer, winter] = [once("2027-10-31T00:30:00.000Z"), once("2027-10-31T01:30:00.000Z")];
assert(page.sameTiming(summer, winter), "the clock shows both alike, so nothing is offered to change");
assert(!page.sameTiming(winter, once("2027-10-31T02:30:00.000Z")) && !page.sameTiming(winter, once("2027-10-30T00:30:00.000Z")) && !page.sameTiming(winter, { type: "cron", schedule: winter.schedule }), "another hour, another day and another kind are another time");

/* IN ANOTHER ZONE */
const tokyo = task("first Sunday", { timeZone: "Asia/Tokyo" });
assert.deepEqual(days(tokyo, 3, "Asia/Tokyo"), ["2027-01-03", "2027-02-07", "2027-03-07"]);

/* THE PAGE'S CALENDAR SAYS THE SAME */
const RealDate = Date;
const fixed = new RealDate("2027-01-01T08:00:00Z").getTime();
globalThis.Date = class extends RealDate { constructor(...args: unknown[]) { super(...((args.length === 0 ? [fixed] : args) as [number])); } static now(): number { return fixed; } } as DateConstructor;
try {
	for (const [on, zone] of [["first Sunday", undefined], ["last day", undefined], ["15", "Asia/Tokyo"], ["last Friday", "America/New_York"]] as const) {
		const job = task(on, zone ? { timeZone: zone } : {}), shown = page.runsUntil({ job, room: { timeZone: "Europe/Zurich" }, run: null } as never, fixed + 80 * 86_400_000).map((at) => dayOf(new RealDate(at).toISOString(), zone));
		assert.deepEqual(shown, days(job, shown.length, zone), `${on} in the calendar`);
		assert(shown.length >= 2);
	}
	const last = { job: task("last day"), room: { timeZone: "Europe/Zurich" }, run: null } as never;
	assert.equal(dayOf(new RealDate(page.nextAt(last)).toISOString()), "2027-01-31", "a task a month off has its place in the list");
} finally { globalThis.Date = RealDate; }
const plain = (job: Job): string => page.whenWords(job).replace(/\s/g, " ");
assert.equal(plain(task("first Sunday")), "On the first Sunday of each month at 10:00 AM");
assert.equal(plain(task("last day")), "On the last day of each month at 10:00 AM");
for (const on of ["15", "last Friday"]) assert.deepEqual(page.timingOf(page.whenOf(task(on))), { type: "cron", schedule: task(on).schedule }, "opened and saved, it stays as it is");

/* LATE */
const first = task("1");
const at = (iso: string) => due(first, { now: new Date(iso) });
assert(at("2027-02-04T12:00:00Z").due, "three days off, and the one on the 1st still comes");
assert.equal(at("2027-02-09T12:00:00Z").due, false, "after a week it waits for the next month");
assert.equal(due(task("1", { createdAt: "2027-02-02T00:00:00.000Z" }), { now: new Date("2027-02-03T12:00:00Z") }).due, false, "never one from before it was made");
assert.equal(parse("0 0 10 1-7 * 0", "cron").schedule, "0 0 10 1-7 * 0", "the form the store holds is a cron pattern an older version reads too");

/* THE PERSON'S WORDS */
const now = new Date("2026-12-25T10:00");
for (const [said, on] of [
	["Remind me every first Sunday of the month at 10 am to call my grandmother", "first Sunday"], ["On the 15th of each month at 9:00 remind me to pay the rent", "15th"],
	["Every month on the last day at 18:00, remind me to send my hours", "last day"], ["Every last Friday of the month at 16:30 remind me to back up", "last Friday"],
	["Erinnere mich jeden ersten Sonntag im Monat um 10 Uhr daran, Oma anzurufen", "first Sunday"],
] as const) {
	const reminder = reminderFromWords(said, now);
	assert(reminder?.repeat === "month" && reminder.on === on, `${said}: ${JSON.stringify(reminder)}`);
	assert(!("problem" in readTaskOffer(reminder)), "the card can be drawn from it");
	assert.equal(setAtOnce(said, now), null, "what comes back always takes the person's press");
}
for (const said of ["chaque premier lundi du mois à 9h", "el primer lunes de cada mes a las 9:00", "il primo lunedì di ogni mese alle 9:00"]) assert.deepEqual(monthlyWritten(said)?.on, { nth: 1, weekday: 1 }, said);
for (const said of ["every second Sunday at 9 remind me to water the plants", "Remind me on the first Sunday of the month at 10 am to call", "every month at 9:00", "every month on the 9 am train", "about the report of the 15th of each month"]) assert.equal(monthlyWritten(said), null, said);
const words = "Remind me every first Sunday of the month at 10:00 to call my grandmother";
assert.deepEqual(filledFrom({ repeat: "month", time: "10:00" }, words, now), { on: "first Sunday" });
assert.deepEqual(otherThanWritten({ repeat: "week", days: [0], time: "10:00" }, words, now), { repeat: "month", on: { nth: 1, weekday: 0 }, time: "10:00" }, "every Sunday is not what they wrote");
assert.equal(otherThanWritten({ repeat: "month", on: { nth: 1, weekday: 0 }, time: "10:00" }, words, now), null);
const was = { repeat: "month", on: { nth: 1, weekday: 0 }, time: "10:00" };
assert.deepEqual(movedTo(was, {}, "Better on Saturday", now), { repeat: "month", on: "first Saturday", time: "10:00" });
assert.deepEqual(movedTo(was, {}, "better at 11:00", now), { time: "11:00" });
assert.deepEqual(readTaskChange({ on: "last day" }), { stop: false, when: { repeat: "month", on: { day: 31 } } });
assert.deepEqual(saidTask("Every first Monday of the month at 9 am, tell me what is on in Lisbon")?.when, { repeat: "month", time: "09:00", on: { nth: 1, weekday: 1 } });

console.log("scheduled-monthly: a task for one day of each month comes on that day, in the calendar and in fact");
