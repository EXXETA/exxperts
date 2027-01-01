// A whole series is moved, or made longer, by one of its dates that falls on a night the clocks change, or whose first
// date did, or that was changed on its own. All other dates keep to the clock on the wall: the same hours as before, and
// none of them empty.
import assert from "node:assert/strict";

const { occurrencesOf, readCalendar } = await import("../src/everyday-apps/calendar-events.mjs" as string);
const { changeAll } = await import("../src/everyday-apps/calendar-edit.mjs" as string);
const { DAY, HOUR, ianaZone } = await import("../src/everyday-apps/calendar-time.mjs" as string);

const zurich = ianaZone("Europe/Zurich");
const clock = (instant: number) => new Date(zurich.wall(instant)).toISOString().slice(0, 16);
type Occurrence = { start: number; end: number };
const datesOf = (text: string): Occurrence[] => occurrencesOf(readCalendar(text).series[0], Date.UTC(2027, 0), Date.UTC(2028, 0), zurich).occurrences;
const series = (lines: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:shift\r\nSUMMARY:Shift\r\n${lines.join("\r\n")}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const at = (name: string, stamp: string) => `${name};TZID=Europe/Zurich:${stamp}`;

/** Changes all by the date that starts at `day`, and gives each date's hours after it. */
function after(text: string, day: string, change: { start?: string; end?: string }): string[] {
	const date = datesOf(text).find((one) => clock(one.start) === day);
	assert.ok(date, `no date at ${day}`);
	const instant = (wall?: string) => (wall === undefined ? undefined : zurich.instant(Date.parse(`${wall}:00Z`)));
	const { text: changed } = changeAll(date, { start: instant(change.start), end: instant(change.end) }, zurich, Date.UTC(2026, 11, 26));
	return datesOf(changed).map(({ start, end }) => `${clock(start)} to ${clock(end)}`);
}

// 28 March 2027, 2:00: the clocks go forward. The date chosen ends just then.
const late = series([at("DTSTART", "20270321T010000"), at("DTEND", "20270321T020000"), "RRULE:FREQ=WEEKLY;COUNT=3"]);
assert.deepEqual(after(late, "2027-03-28T01:00", { start: "2027-03-28T00:00" }), ["2027-03-21T00:00 to 2027-03-21T01:00", "2027-03-28T00:00 to 2027-03-28T01:00", "2027-04-04T00:00 to 2027-04-04T01:00"]);
assert.deepEqual(after(late, "2027-03-28T01:00", { start: "2027-03-28T00:00", end: "2027-03-28T01:00" })[2], "2027-04-04T00:00 to 2027-04-04T01:00");
console.log("✓ moved by the date the clocks change on, no date of a series loses its hour");

// The first date is on that night, another one is chosen, and the length is written as a length.
const long = series([at("DTSTART", "20270327T220000"), "DURATION:PT8H", "RRULE:FREQ=WEEKLY;COUNT=3"]);
assert.deepEqual(after(long, "2027-04-10T22:00", { end: "2027-04-11T05:00" })[2], "2027-04-10T22:00 to 2027-04-11T05:00");
const into = series([at("DTSTART", "20270327T220000"), at("DTEND", "20270328T023000"), "RRULE:FREQ=WEEKLY;COUNT=3"]);
assert.deepEqual(after(into, "2027-04-10T22:00", { end: "2027-04-11T01:00" })[2], "2027-04-10T22:00 to 2027-04-11T01:00");
console.log("✓ a new end is the one asked for, also when the first date was on that night");

// One date was made longer on its own. Moved by it, the others keep their own length, however each was written.
const day = (name: string, stamp: string) => `${name};VALUE=DATE:${stamp}`;
for (const [length, longer] of [[day("DTEND", "20270105"), day("DTEND", "20270114")], ["DURATION:P1D", "DURATION:P3D"], ["X-NO-END:1", "DURATION:P3D"]]) {
	const trip = `${series([day("DTSTART", "20270104"), length!, "RRULE:FREQ=WEEKLY;COUNT=3"]).replace("END:VCALENDAR\r\n", "")}BEGIN:VEVENT\r\nUID:shift\r\nSUMMARY:Shift\r\n${day("RECURRENCE-ID", "20270111")}\r\n${day("DTSTART", "20270111")}\r\n${longer}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
	const second = occurrencesOf(readCalendar(trip).series[0], Date.UTC(2027, 0), Date.UTC(2028, 0), zurich).occurrences[1];
	for (const end of [undefined, second.endDay + DAY]) {
		const { text } = changeAll(second, { start: second.startDay + DAY, end }, zurich, Date.UTC(2026, 11, 26));
		assert.deepEqual(datesOf(text).map(({ start, end }) => `${clock(start).slice(5, 10)} to ${clock(end).slice(5, 10)}`), ["01-05 to 01-06", "01-12 to 01-15", "01-19 to 01-20"], `${length}, ${longer}`);
	}
	assert.throws(() => changeAll(second, { end: second.endDay - DAY }, zurich, Date.UTC(2026, 11, 26)), /they would end before they start/);
}
console.log("✓ moved by a date that is longer than the others, each keeps its own length, and none ends before it starts");

// One date changed on its own beside a series of times: what it says goes with it, and no date is left empty.
const withOne = (lines: string[], original: string, own: string[]) => `${series(lines).replace("END:VCALENDAR\r\n", "")}BEGIN:VEVENT\r\nUID:shift\r\nSUMMARY:Shift\r\n${at("RECURRENCE-ID", original)}\r\n${own.join("\r\n")}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const early = withOne([at("DTSTART", "20270321T013000"), at("DTEND", "20270321T023000"), "RRULE:FREQ=WEEKLY;COUNT=3"], "20270404T013000", [at("DTSTART", "20270404T013000"), at("DTEND", "20270404T033000")]);
assert.deepEqual(after(early, "2027-04-04T01:30", { start: "2027-04-04T02:30" }), ["2027-03-21T02:30 to 2027-03-21T03:30", "2027-03-28T03:30 to 2027-03-28T04:30", "2027-04-04T02:30 to 2027-04-04T04:30"], "in the hour the clocks skip it still lasts an hour");
const call = withOne([at("DTSTART", "20270104T090000"), "RRULE:FREQ=WEEKLY;COUNT=3"], "20270111T090000", [at("DTSTART", "20270111T090000"), at("DTEND", "20270111T110000")]);
assert.deepEqual(after(call, "2027-01-11T09:00", { end: "2027-01-11T10:00" }), ["2027-01-04T09:00 to 2027-01-04T10:00", "2027-01-11T09:00 to 2027-01-11T10:00", "2027-01-18T09:00 to 2027-01-18T10:00"], "a series without an end gets the new one");
assert.deepEqual(after(call, "2027-01-18T09:00", { start: "2027-01-18T08:00" }), ["2027-01-04T08:00 to 2027-01-04T08:00", "2027-01-11T08:00 to 2027-01-11T10:00", "2027-01-18T08:00 to 2027-01-18T08:00"]);
const noEnd = withOne([at("DTSTART", "20270104T090000"), at("DTEND", "20270104T100000"), "RRULE:FREQ=WEEKLY;COUNT=2"], "20270111T090000", [at("DTSTART", "20270111T090000")]);
assert.deepEqual(after(noEnd, "2027-01-04T09:00", { start: "2027-01-04T10:00" }), ["2027-01-04T10:00 to 2027-01-04T11:00", "2027-01-11T10:00 to 2027-01-11T10:00"], "a date without an end holds nothing up");
const inUtc = withOne([at("DTSTART", "20270104T090000"), at("DTEND", "20270104T100000"), "RRULE:FREQ=WEEKLY;COUNT=2"], "20270111T090000", ["DTSTART:20270111T080000Z", "DURATION:PT1H"]);
assert.deepEqual(after(inUtc, "2027-01-04T09:00", { start: "2027-01-04T10:00" }), ["2027-01-04T10:00 to 2027-01-04T11:00", "2027-01-11T10:00 to 2027-01-11T11:00"], "a date written in another clock keeps its length");
// Only the end is asked for, by the date that begins in the hour the clocks skip: no start moves.
const skipped = series([at("DTSTART", "20270321T023000"), at("DTEND", "20270321T043000"), "RRULE:FREQ=WEEKLY;COUNT=3"]);
assert.deepEqual(after(skipped, "2027-03-28T03:30", { end: "2027-03-28T05:00" })[2], "2027-04-04T02:30 to 2027-04-04T05:00");
// A length written as one, moved by the night that makes it look an hour longer on the clock.
assert.deepEqual(after(long, "2027-03-27T22:00", { start: "2027-03-27T21:00" })[2], "2027-04-10T21:00 to 2027-04-11T05:00");
console.log("✓ a date changed on its own keeps what it says, a series without an end can get one, and only what was asked for moves");

// Any week of the year, any hour, moved by any date of it.
let looked = 0;
for (let week = 0; week < 52; week += 1) for (const hour of [0, 1, 2, 3, 22]) {
	const start = Date.UTC(2027, 0, 3) + week * 7 * DAY + hour * HOUR, stamp = (wall: number) => new Date(wall).toISOString().slice(0, 19).replace(/[-:]/g, "");
	const text = series([at("DTSTART", stamp(start)), at("DTEND", stamp(start + 2 * HOUR)), "RRULE:FREQ=WEEKLY;COUNT=4"]);
	for (const date of datesOf(text)) {
		const { text: changed } = changeAll(date, { start: date.start + DAY }, zurich, Date.UTC(2026, 11, 26));
		assert.match(changed.replace(/\r\n /g, ""), new RegExp(`DTEND;TZID=Europe/Zurich:${stamp(readCalendar(changed).series[0].master.start.wall + 2 * HOUR)}`), `${stamp(start)} by ${clock(date.start)}`);
		looked += 1;
	}
}
console.log(`✓ ${looked} moves of a series keep its length on the clock`);
console.log("everyday series clock change smoke passed");
