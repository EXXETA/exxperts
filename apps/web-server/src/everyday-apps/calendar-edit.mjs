// Writes calendar files: a new event, a changed one, a date taken out of a
// series. Only the lines that change are touched; every other line, known to
// this program or not, goes back as it came.
import { DAY, Refusal, offsetWords, readStamp, stamp, startOfDay } from "./calendar-time.mjs";
import { endFor, firstProp, instantOf, readPerson, readProp, wallLength } from "./calendar-events.mjs";
import { guestProps, isOwn, withAnswer } from "./calendar-guests.mjs";

const NEW_LINE = "\r\n";
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** A text as calendar files hold it. Control characters go: a bare line break would start a line of its own. */
export const escapeText = (text) => text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[\\;,]/g, "\\$&").replaceAll("\n", "\\n");

/** Lines may be 75 bytes long, and a letter of several bytes must not be cut in two. */
function fold(line) {
	if (Buffer.byteLength(line) <= 75) return line;
	const rows = [];
	let row = "";
	let bytes = 0;
	for (const letter of line) {
		const size = Buffer.byteLength(letter);
		if (bytes + size > 74) {
			rows.push(row);
			row = "";
			bytes = 0;
		}
		row += letter;
		bytes += size;
	}
	rows.push(row);
	return rows.join(`${NEW_LINE} `);
}

export function writeParts(part) {
	const inner = [...part.props.map((prop) => fold(prop.line)), ...part.subs.map(writeParts)].join(NEW_LINE);
	return part.name ? [`BEGIN:${part.name}`, ...(inner ? [inner] : []), `END:${part.name}`].join(NEW_LINE) : `${inner}${NEW_LINE}`;
}

const prop = (name, line) => ({ name, line });

/** Puts a line in place of the first of its name, and takes the others of that name out. No line: all go. */
function setLine(part, name, line) {
	const at = part.props.findIndex((p) => p.name === name);
	const rest = part.props.filter((p, i) => p.name !== name || i === at);
	if (line === undefined) part.props = rest.filter((p) => p.name !== name);
	else if (at < 0) part.props = [...rest, prop(name, line)];
	else part.props = rest.map((p) => (p.name === name ? prop(name, line) : p));
}

const copyPart = (part) => ({ name: part.name, props: part.props.map(({ name, line }) => prop(name, line)), subs: part.subs.map(copyPart) });

/** A date or time written in the way `like` was: a whole day, UTC, a zone's own clock, or no zone at all. */
function momentLine(name, wall, like) {
	if (like.dateOnly) return `${name};VALUE=DATE:${stamp(wall, true)}`;
	if (like.utc) return `${name}:${stamp(wall)}Z`;
	if (like.tzid === undefined) return `${name}:${stamp(wall)}`;
	return `${name};TZID=${/[:;,]/.test(like.tzid) ? `"${like.tzid}"` : like.tzid}:${stamp(wall)}`;
}

/** The same for an instant. A zone's clock cannot name the second 02:30 of an autumn night, so that one is written in UTC. */
function instantLine(name, instant, like, local) {
	if (like.lostZone) throw new Refusal("This event is written in a time zone this app doesn't know, so its time can't be changed safely here. Change it in your calendar app.");
	const zone = like.zone ?? local;
	const wall = zone.wall(instant);
	return zone.instant(wall) === instant || like.tzid === undefined ? momentLine(name, wall, like) : `${name}:${stamp(instant)}Z`;
}

// ── A zone's description, for new events ────────────────────────────────────

/** The VTIMEZONE of a zone as it is around this instant: the standard wants one beside every TZID. */
function zonePart(zone, instant) {
	const year = new Date(instant).getUTCFullYear();
	const changes = [];
	for (let at = Date.UTC(year - 1, 0, 1); at < Date.UTC(year + 4, 0, 1); at += DAY) {
		const before = zone.offsetAt(at);
		const after = zone.offsetAt(at + DAY);
		if (before === after) continue;
		let [low, high] = [at, at + DAY];
		while (high - low > 1000) {
			const middle = Math.floor((low + high) / 2000) * 1000;
			if (zone.offsetAt(middle) === before) low = middle;
			else high = middle;
		}
		changes.push({ wall: high + before, from: before, to: after });
	}
	const digits = (offset) => offsetWords(offset).replace(":", "");
	const rule = (kind, { wall, from, to }, repeat) => ({ name: kind, subs: [], props: [prop("DTSTART", `DTSTART:${stamp(wall)}`), prop("TZOFFSETFROM", `TZOFFSETFROM:${digits(from)}`), prop("TZOFFSETTO", `TZOFFSETTO:${digits(to)}`), ...(repeat ? [prop("RRULE", `RRULE:${repeat}`)] : [])] });
	const kindOf = ({ from, to }) => (to > from ? "DAYLIGHT" : "STANDARD");
	const subs = [];
	if (!changes.length) {
		const offset = zone.offsetAt(instant);
		subs.push(rule("STANDARD", { wall: Date.UTC(1970, 0, 1), from: offset, to: offset }));
	} else {
		for (const kind of ["DAYLIGHT", "STANDARD"]) {
			const own = changes.filter((change) => kindOf(change) === kind);
			const repeat = yearlyRule(own);
			if (repeat) subs.push(rule(kind, own[0], repeat));
			else subs.push(...own.map((change) => rule(kind, change)));
		}
	}
	return { name: "VTIMEZONE", props: [prop("TZID", `TZID:${zone.name}`)], subs };
}

/** "the last Sunday of March", when the changes of all five years agree on it. */
function yearlyRule(changes) {
	if (changes.length !== 5) return undefined;
	const facts = changes.map(({ wall, from, to }) => {
		const d = new Date(wall);
		const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
		return { month: d.getUTCMonth() + 1, day: WEEKDAYS[d.getUTCDay()], nth: Math.ceil(d.getUTCDate() / 7), last: d.getUTCDate() + 7 > days, rest: `${wall % DAY} ${from} ${to}` };
	});
	const [first] = facts;
	if (facts.some((f) => f.month !== first.month || f.day !== first.day || f.rest !== first.rest)) return undefined;
	const nth = facts.every((f) => f.last) ? -1 : facts.every((f) => f.nth === first.nth) ? first.nth : undefined;
	return nth && `FREQ=YEARLY;BYMONTH=${first.month};BYDAY=${nth}${first.day}`;
}

// ── New ─────────────────────────────────────────────────────────────────────

/** How a new event repeats (repeats.mjs), as its file's line holds it: with times, the last day ends in UTC, as the standard wants beside a zone. */
export function repeatRule({ rule, until, times }, allDay, zone) {
	if (times) return `${rule};COUNT=${times}`;
	if (until === undefined) return rule;
	return `${rule};UNTIL=${allDay ? stamp(until, true) : `${stamp(zone.instant(until + DAY - 1000))}Z`}`;
}

/** The file of a new event. start and end are instants, or wall days (the end not included) with allDay. */
export function newEventText({ uid, title, start, end, allDay, place, notes, guests, repeat, zone, now }) {
	const like = allDay ? { dateOnly: true } : zone.name === "UTC" ? { utc: true, zone } : { tzid: zone.name, zone };
	const line = (name, at) => (allDay ? momentLine(name, at, like) : instantLine(name, at, like, zone));
	const event = { name: "VEVENT", subs: [], props: [
		prop("UID", `UID:${uid}`),
		prop("DTSTAMP", `DTSTAMP:${stamp(now)}Z`),
		prop("CREATED", `CREATED:${stamp(now)}Z`),
		prop("DTSTART", line("DTSTART", start)),
		prop("DTEND", line("DTEND", end)),
		...(repeat ? [prop("RRULE", `RRULE:${repeatRule(repeat, allDay, zone)}`)] : []),
		prop("SUMMARY", `SUMMARY:${escapeText(title)}`),
		...(place ? [prop("LOCATION", `LOCATION:${escapeText(place)}`)] : []),
		...(notes ? [prop("DESCRIPTION", `DESCRIPTION:${escapeText(notes)}`)] : []),
		...(guests ? [prop("SEQUENCE", "SEQUENCE:0"), ...guestProps(guests)] : []),
	] };
	const calendar = { name: "VCALENDAR", props: [prop("VERSION", "VERSION:2.0"), prop("PRODID", "PRODID:-//Exxperts//Calendar//EN"), prop("CALSCALE", "CALSCALE:GREGORIAN")], subs: [...(like.tzid ? [zonePart(zone, start)] : []), event] };
	return writeParts({ name: "", props: [], subs: [calendar] });
}

// ── Change and remove ───────────────────────────────────────────────────────

const calendarOf = (series, part) => series.root.subs.find((sub) => sub.name === "VCALENDAR" && sub.subs.includes(part));

function touch(part, now) {
	setLine(part, "DTSTAMP", `DTSTAMP:${stamp(now)}Z`);
	setLine(part, "LAST-MODIFIED", `LAST-MODIFIED:${stamp(now)}Z`);
	setLine(part, "SEQUENCE", `SEQUENCE:${(Number(firstProp(part, "SEQUENCE")?.value) || 0) + 1}`);
}

function setWords(part, { title, place, notes }) {
	if (title !== undefined) setLine(part, "SUMMARY", `SUMMARY:${escapeText(title)}`);
	if (place !== undefined) {
		setLine(part, "LOCATION", place ? `LOCATION:${escapeText(place)}` : undefined);
		// The map pin belongs to the old place; left in, calendar apps would send people there.
		for (const name of ["GEO", "X-APPLE-STRUCTURED-LOCATION", "X-MICROSOFT-LOCATIONS"]) setLine(part, name, undefined);
	}
	if (notes !== undefined) {
		setLine(part, "DESCRIPTION", notes ? `DESCRIPTION:${escapeText(notes)}` : undefined);
		// Outlook shows this formatted copy of the notes in place of them.
		setLine(part, "X-ALT-DESC", undefined);
	}
}

/** Takes guests out and puts new ones in; the others keep their line with what they answered. */
function setGuests(part, guests) {
	if (!guests) return;
	part.props = part.props.filter((p) => p.name !== "ATTENDEE" || !guests.remove.has(readPerson(readProp(p)).address));
	part.props.push(...guestProps(guests));
}

/** A reminder set for a fixed moment moves along; the usual kind ("15 minutes before") does by itself. */
function shiftReminders(part, by) {
	for (const alarm of part.subs.filter((sub) => sub.name === "VALARM")) {
		const trigger = firstProp(alarm, "TRIGGER");
		const at = trigger && readStamp(trigger.value);
		if (at && !at.dateOnly) setLine(alarm, "TRIGGER", `TRIGGER;VALUE=DATE-TIME:${stamp(at.wall + by)}Z`);
	}
}

/** Where an occurrence goes: its new start and end, as instants, or as wall days for a whole-day event. */
function newTimes(occurrence, start, end) {
	const [oldStart, oldEnd] = occurrence.allDay ? [occurrence.startDay, occurrence.endDay] : [occurrence.start, occurrence.end];
	const from = start ?? oldStart;
	const to = end ?? from + (oldEnd - oldStart);
	if (to < from || (end !== undefined && to === from)) throw new Refusal("The event would end before it starts. Give both \"starts\" and \"ends\".");
	return { oldStart, oldEnd, from, to };
}

function setTimes(part, event, occurrence, start, end, local) {
	if (start === undefined && end === undefined) return;
	const { oldStart, from, to } = newTimes(occurrence, start, end);
	const line = (name, at, like) => (occurrence.allDay ? momentLine(name, at, like) : instantLine(name, at, like, local));
	const endLine = line("DTEND", to, event.end ?? event.start);
	setLine(part, "DTSTART", line("DTSTART", from, event.start));
	setLine(part, "DURATION", undefined);
	setLine(part, "DTEND", endLine);
	shiftReminders(part, from - oldStart);
}

/** The part of the file that holds this date alone: a date of a series gets one of its own, as an exception to it. */
function partOfOne({ series, event, override, startWall, originalWall, end }, local) {
	if (!series.repeats || override) return event.part;
	const { master } = series;
	const part = copyPart(event.part);
	for (const name of ["RRULE", "RDATE", "EXDATE", "EXRULE", "RECURRENCE-ID"]) setLine(part, name, undefined);
	const length = event.end ? event.end.wall - event.start.wall : 0;
	setLine(part, "DTSTART", momentLine("DTSTART", startWall, event.start));
	if (event.end) setLine(part, "DTEND", sameForm(event.start, event.end) ? momentLine("DTEND", startWall + length, event.end) : instantLine("DTEND", end, event.end, local));
	part.props.push(prop("RECURRENCE-ID", momentLine("RECURRENCE-ID", originalWall, master.start)));
	shiftReminders(part, startWall - event.start.wall);
	calendarOf(series, master.part).subs.push(part);
	return part;
}

/**
 * Writes the person's answer to an invitation, for one date or the whole series. Returns the new file. A guest may change
 * nothing but this and the times of change (RFC 6638, 3.2.2.1): a new SEQUENCE is the inviter's to give.
 */
export function answerInvitation(source, occurrence, answer, one, local, now) {
	const { series } = occurrence;
	const parts = one ? [partOfOne(occurrence, local)] : [series.master, ...series.overrides].filter(Boolean).map((event) => event.part);
	for (const part of parts) {
		part.props = part.props.map((p) => (p.name === "ATTENDEE" && isOwn(source, readPerson(readProp(p))) ? prop("ATTENDEE", withAnswer(p.line, answer)) : p));
		setLine(part, "DTSTAMP", `DTSTAMP:${stamp(now)}Z`);
		setLine(part, "LAST-MODIFIED", `LAST-MODIFIED:${stamp(now)}Z`);
	}
	return finish(series);
}

/** Changes a single event, or one date of a series as an exception to it. Returns the new file. */
export function changeOne(occurrence, { start, end, guests, ...words }, local, now) {
	const { series, event } = occurrence;
	const part = partOfOne(occurrence, local);
	setTimes(part, event, occurrence, start, end, local);
	setWords(part, words);
	setGuests(part, guests);
	touch(part, now);
	return finish(series);
}

const sameForm = (a, b) => a.utc === b.utc && a.tzid === b.tzid && a.dateOnly === b.dateOnly;

/**
 * Changes every date of a series. A new time is given for the date that was
 * asked about, and all the others move by as much. Returns the new file and
 * how many dates that had been moved on their own were left where they are.
 */
export function changeAll(occurrence, { start, end, guests, ...words }, local, now) {
	const { series, override } = occurrence;
	const { master, overrides } = series;
	let kept = 0;
	if (start !== undefined || end !== undefined) {
		if (override && instantOf(override.start, local) !== instantOf(override.original, local)) throw new Refusal("This date of the series was moved on its own before, so it can't say where the others should go. Use the id of another date of the series.");
		if (series.badRule || master.start.lostZone || master.end?.lostZone) throw new Refusal("This series is written in a way this app can't move safely. Change it in your calendar app.");
		if (series.rules.some((rule) => rule.byhour || rule.byminute || rule.bysecond) || series.notRules.length || series.dates.some((date) => date.periodEnd) || overrides.some((event) => event.andLater)) throw new Refusal("This series repeats in a special way that this app can't move as a whole. Change only this one, or change it in your calendar app.");
		const { from, to } = newTimes(occurrence, start, end);
		const zone = master.start.zone ?? local;
		const endLike = master.end ?? master.start;
		const endZone = endLike.zone ?? local;
		const wholeDays = occurrence.allDay;
		// As the clock on the wall says it: this date or the first may fall on a night the clocks change, which the others don't.
		const oldStartWall = wholeDays || sameForm(occurrence.event.start, master.start) ? occurrence.startWall : zone.wall(occurrence.start);
		const by = start === undefined ? 0 : (wholeDays ? from : zone.wall(from)) - oldStartWall;
		const oneClock = sameForm(endLike, master.start), lasted = wallLength(occurrence.event, local);
		const oldEndWall = oneClock && lasted !== undefined ? oldStartWall + lasted : endZone.wall(occurrence.end);
		const newLength = wholeDays ? to - from : Math.max(zone.wall(to) - zone.wall(from), 0) || to - from;
		const endBy = end === undefined ? by : (wholeDays ? to : endZone.wall(to)) - oldEndWall;
		const days = Math.round((startOfDay(oldStartWall + by) - startOfDay(oldStartWall)) / DAY);
		const shifted = (moment) => {
			const wall = moment.dateOnly && !master.start.dateOnly ? moment.wall + days * DAY : (moment.zone && !moment.dateOnly && !sameForm(moment, master.start) ? zone.wall(moment.zone.instant(moment.wall)) : moment.wall) + by;
			return moment.dateOnly && !master.start.dateOnly ? { wall, like: { dateOnly: true } } : { wall, like: master.start };
		};
		const { part } = master;
		let nth = 0;
		part.props = part.props.map((p) => (p.name === "RRULE" ? prop("RRULE", moveRule(readProp(p).value, series.rules[nth++], by, days, zone, master)) : p));
		for (const [name, moments] of [["EXDATE", series.skipped], ["RDATE", series.dates]]) {
			setLine(part, name, undefined);
			for (const moment of moments) {
				const { wall, like } = shifted(moment);
				part.props.push(prop(name, momentLine(name, wall, like)));
			}
		}
		// The date asked about may have been made longer or shorter on its own: the others keep their own length, or change it
		// by as much. One that had none gets the new one, where that is another.
		const length = wallLength(master, local);
		const shorter = () => new Refusal("Other dates of this series are shorter than this one, so they would end before they start. Use the id of one of those, or change only this one.");
		const starts = master.start.wall + by;
		const lasts = length === undefined ? endZone.instant(master.end.wall) > zone.instant(master.start.wall) : length > 0;
		const ends = lasts ? (length === undefined ? master.end.wall : master.start.wall + length) + endBy
			: oneClock ? starts + (endBy === by ? 0 : newLength) : endZone.wall(zone.instant(starts + (endBy === by ? 0 : newLength)));
		if (end !== undefined && lasts && (length === undefined ? endZone.instant(ends) <= zone.instant(starts) : ends <= starts)) throw shorter();
		setLine(part, "DTSTART", momentLine("DTSTART", starts, master.start));
		setLine(part, "DURATION", undefined);
		setLine(part, "DTEND", momentLine("DTEND", ends, endLike));
		shiftReminders(part, by);
		/** A date that was changed on its own but stands where the series has it: it moves by as much as the others. */
		const moveOwn = (event) => {
			const length = wallLength(event, local), start = event.start.wall;
			if (event.allDay) {
				if (length + endBy - by <= 0) throw shorter();
				setTimes(event.part, event, { allDay: true, startDay: start, endDay: start + length }, start + by, start + length + endBy, local);
				return;
			}
			const was = { allDay: false, start: instantOf(event.start, local), end: endFor(event, start, local).instant };
			const wall = sameForm(event.start, master.start) ? start : zone.wall(was.start);
			const startsAt = wall + by, lasted = was.end > was.start;
			const endsAt = lasted ? wall + (length ?? zone.wall(was.end) - zone.wall(was.start)) + endBy : startsAt + (endBy === by ? 0 : newLength);
			const newStart = zone.instant(startsAt);
			// A length that is written as one stays the same time, whatever the clocks do.
			let newEnd = event.duration ? endFor(event, (event.start.zone ?? local).wall(newStart), local).instant + (endsAt - startsAt - length) : zone.instant(endsAt);
			// In the hour the clocks skip or repeat the two may fall together: it lasts all the same.
			if (lasted && newEnd <= newStart) {
				if (end !== undefined && endsAt <= startsAt) throw shorter();
				newEnd = newStart + (endsAt > startsAt ? endsAt - startsAt : was.end - was.start);
			}
			setTimes(event.part, event, was, newStart, newEnd === newStart ? undefined : newEnd, local);
		};
		for (const event of overrides) {
			const unmoved = instantOf(event.start, local) === instantOf(event.original, local);
			setLine(event.part, "RECURRENCE-ID", (({ wall, like }) => momentLine("RECURRENCE-ID", wall, like))(shifted(event.original)));
			if (!unmoved || event.start.lostZone) {
				kept += 1;
				continue;
			}
			if (event === override) setTimes(event.part, event, occurrence, from, end === undefined ? undefined : to, local);
			else moveOwn(event);
			touch(event.part, now);
		}
	}
	// A date given another title on its own keeps it; those that still had the series' words get the new ones.
	for (const event of overrides) {
		const own = {};
		for (const [name, was, is] of [["title", master.title, event.title], ["place", master.place, event.place], ["notes", master.notes, event.notes]]) if (words[name] !== undefined && was === is) own[name] = words[name];
		if (!Object.keys(own).length) continue;
		setWords(event.part, own);
		touch(event.part, now);
	}
	for (const event of overrides) setGuests(event.part, guests);
	setWords(master.part, words);
	setGuests(master.part, guests);
	touch(master.part, now);
	return { text: finish(series), kept };
}

/** A rule for a series that moved by `by` on the wall: its last day moves along, and so do the weekdays it names. */
function moveRule(text, rule, by, days, zone, master) {
	const parts = text.split(";").map((part) => part.split("="));
	if (days !== 0) {
		const plainWeekdays = rule.byday && rule.byday.every(({ nth }) => !nth) && !rule.bysetpos && rule.freq === "WEEKLY" && (rule.interval === 1 || rule.byday.length === 1);
		const everyDay = rule.freq === "DAILY";
		const named = rule.bymonth || rule.bymonthday || rule.byyearday || rule.byweekno || (rule.byday && !plainWeekdays);
		// Counted from the start, "every week for ten weeks" is still that, one day on; "the first Monday" is not.
		if (named || (rule.byday && everyDay) || (["MONTHLY", "YEARLY"].includes(rule.freq) && (new Date(master.start.wall).getUTCDate() > 28 || new Date(master.start.wall + by).getUTCDate() > 28 || new Date(master.start.wall).getUTCMonth() !== new Date(master.start.wall + by).getUTCMonth()))) throw new Refusal("This series repeats on days fixed by a rule, so this app can't move all of it to another day. Change only this one, or change the series in your calendar app.");
	}
	for (const part of parts) {
		const name = part[0].toUpperCase();
		if (name === "UNTIL") {
			const { wall, dateOnly, utc } = rule.until;
			if (dateOnly) part[1] = stamp(wall + days * DAY, true);
			else if (utc && !master.start.dateOnly) part[1] = `${stamp(zone.instant(zone.wall(wall) + by))}Z`;
			else part[1] = `${stamp(wall + by)}${utc ? "Z" : ""}`;
		}
		if (name === "BYDAY" && days !== 0) part[1] = rule.byday.map(({ day }) => WEEKDAYS[(((day + days) % 7) + 7) % 7]).join(",");
	}
	return `RRULE:${parts.map((part) => part.join("=")).join(";")}`;
}

/** Takes one date out of a series. Returns the new file; undefined when nothing would be left of it. */
export function removeOne(occurrence, now, hasOthers) {
	const { series, override } = occurrence;
	const { master, overrides } = series;
	if (!hasOthers) return undefined;
	const calendar = calendarOf(series, (master ?? overrides[0]).part);
	if (override) calendar.subs = calendar.subs.filter((sub) => sub !== override.part);
	if (master) {
		master.part.props.push(prop("EXDATE", momentLine("EXDATE", occurrence.originalWall, master.start)));
		touch(master.part, now);
	}
	return finish(series);
}

/** The file to send back. A METHOD marks a file as a mail invitation, and calendar servers refuse it. */
function finish(series) {
	for (const calendar of series.root.subs) setLine(calendar, "METHOD", undefined);
	return writeParts(series.root);
}
