// Reads calendar files (iCalendar) and works out when their events happen.
//
// Reading is done here line by line rather than with ical.js, for three
// reasons that matter on real calendars: one bad line must cost one event and
// not the whole file; a changed event must keep every line this program does
// not know, letter for letter; and ical.js can loop for ever on a rule that
// never happens (30 February) and gives wrong dates for some others.
import { DAY, HOUR, MINUTE, UTC, guessedZone, ianaZone, isMidnight, makeZone, namedZone, readStamp, stamp, startOfDay } from "./calendar-time.mjs";

// ── Lines ───────────────────────────────────────────────────────────────────

/** Reads a calendar file into nested parts: { name, props: [{ name, line }], subs: [part] }. Never throws. */
export function readParts(text) {
	const root = { name: "", props: [], subs: [] };
	const open = [root];
	let last;
	const take = (line) => {
		const end = line.search(/[:;]/);
		const name = (end < 0 ? line : line.slice(0, end)).trim().toUpperCase();
		if (name === "BEGIN" && line[end] === ":") {
			const part = { name: line.slice(end + 1).trim().toUpperCase(), props: [], subs: [] };
			// No event stands inside another: the one before never ended, and must not take the rest with it.
			const unended = part.name === "VEVENT" ? open.findLastIndex((one) => one.name === "VEVENT") : -1;
			if (unended > 0) open.length = unended;
			open[open.length - 1].subs.push(part);
			open.push(part);
		} else if (name === "END" && line[end] === ":") {
			const closing = line.slice(end + 1).trim().toUpperCase();
			const at = open.findLastIndex((part) => part.name === closing);
			if (at > 0) open.length = at;
		} else if (end > 0) open[open.length - 1].props.push({ name, line });
	};
	for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
		if (last !== undefined && (line[0] === " " || line[0] === "\t")) last += line.slice(1);
		// A line without a name in front is a text whose line breaks were written bare.
		else if (last !== undefined && line && !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)?[:;]/.test(line)) last += `\\n${line}`;
		else {
			if (last) take(last);
			last = line;
		}
	}
	if (last) take(last);
	// What is still open at the end was broken off there.
	root.brokenOff = open.length > 1;
	return root;
}

/** A property's { params, value }, read when first needed. */
export function readProp(prop) {
	if (prop.value !== undefined) return prop;
	const { line } = prop;
	const params = {};
	let at = prop.name.length;
	while (line[at] === ";") {
		const equals = line.indexOf("=", at);
		const colon = line.indexOf(":", at);
		if (equals < 0 || (colon >= 0 && colon < equals)) {
			at = colon < 0 ? line.length : colon;
			break;
		}
		const name = line.slice(at + 1, equals).toUpperCase();
		at = equals + 1;
		let value = "";
		let quoted = false;
		for (; at < line.length; at += 1) {
			const c = line[at];
			if (c === '"') quoted = !quoted;
			else if (!quoted && (c === ";" || c === ":")) break;
			else value += c;
		}
		params[name] = value;
	}
	prop.params = params;
	prop.value = line.slice(at + 1);
	return prop;
}

export const allProps = (part, name) => part.props.filter((prop) => prop.name === name).map(readProp);
export function firstProp(part, name) {
	const found = part.props.find((prop) => prop.name === name);
	return found && readProp(found);
}

export const unescapeText = (text) => text.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
const textOf = (part, name) => {
	const prop = firstProp(part, name);
	return prop ? unescapeText(prop.value).trim() : "";
};

// ── Zones described in the file ─────────────────────────────────────────────

const signedOffset = (text) => {
	const m = /^([+-])(\d\d)(\d\d)(\d\d)?$/.exec(text.trim());
	return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * MINUTE + Number(m[4] ?? 0) * 1000) : undefined;
};

/** A zone from a VTIMEZONE part's own rules, for zones that only that file knows. */
function describedZone(tzid, part) {
	const rules = [];
	for (const sub of part.subs) {
		const from = signedOffset(firstProp(sub, "TZOFFSETFROM")?.value ?? "");
		const to = signedOffset(firstProp(sub, "TZOFFSETTO")?.value ?? "");
		const start = readStamp(firstProp(sub, "DTSTART")?.value ?? "");
		if (to === undefined || !start) continue;
		rules.push({ from: from ?? to, to, start: start.wall, repeats: allProps(sub, "RRULE").map((p) => readRule(p.value)).filter(Boolean), dates: allProps(sub, "RDATE").flatMap((p) => p.value.split(",")).map(readStamp).filter(Boolean) });
	}
	if (!rules.length) return undefined;
	let changes = [];
	let knownTo = -Infinity;
	const lookUpTo = (instant) => {
		knownTo = Date.UTC(new Date(instant).getUTCFullYear() + 2, 0, 1);
		changes = [];
		const taken = { steps: 0 };
		for (const { from, to, start, repeats, dates } of rules) {
			const walls = new Set([start, ...dates.map((d) => d.wall)]);
			for (const rule of repeats) for (const wall of ruleWalls(rule, start, { to: knownTo, taken, until: rule.until && (rule.until.utc ? rule.until.wall + from : rule.until.wall) })) walls.add(wall);
			for (const wall of walls) changes.push([wall - from, to, from]);
		}
		changes.sort((a, b) => a[0] - b[0]);
	};
	return makeZone(tzid, (instant) => {
		if (instant >= knownTo - DAY) lookUpTo(instant);
		let low = 0;
		let high = changes.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (changes[middle][0] <= instant) low = middle + 1;
			else high = middle;
		}
		return low ? changes[low - 1][1] : changes[0][2];
	});
}

function zonesOf(calendarPart) {
	const parts = new Map(calendarPart.subs.filter((sub) => sub.name === "VTIMEZONE").map((sub) => [firstProp(sub, "TZID")?.value.trim() ?? "", sub]));
	const known = new Map();
	return (tzid) => {
		const name = tzid.trim();
		if (known.has(name)) return known.get(name);
		const part = parts.get(name);
		const location = part && firstProp(part, "X-LIC-LOCATION")?.value.trim();
		// The computer's own data comes before the file's: files carry old rules for zones that have since changed.
		const zone = namedZone(name) ?? (location && ianaZone(location)) ?? (part && describedZone(name, part)) ?? guessedZone(name);
		known.set(name, zone);
		return zone;
	};
}

// ── Repeats ─────────────────────────────────────────────────────────────────

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const FREQUENCIES = ["YEARLY", "MONTHLY", "WEEKLY", "DAILY", "HOURLY", "MINUTELY", "SECONDLY"];

/** Each day of a year, counted from both its ends: no list in a rule can hold more that differ. */
const MOST_IN_A_LIST = 732;

/** An RRULE's text as numbers; undefined when it makes no sense. */
export function readRule(text) {
	const raw = {};
	for (const pair of text.split(";")) {
		const [name, value] = pair.split("=");
		if (value) raw[name.trim().toUpperCase()] = value.trim().toUpperCase();
	}
	if (!FREQUENCIES.includes(raw.FREQ)) return undefined;
	const rule = { freq: raw.FREQ, interval: Math.max(1, Number(raw.INTERVAL ?? 1) || 1), wkst: Math.max(0, WEEKDAYS.indexOf(raw.WKST ?? "MO")), raw };
	const count = Number(raw.COUNT);
	if (raw.COUNT !== undefined) {
		if (!Number.isInteger(count) || count < 1) return undefined;
		rule.count = count;
	}
	if (raw.UNTIL) {
		rule.until = readStamp(raw.UNTIL);
		if (!rule.until) return undefined;
	}
	for (const name of ["BYMONTH", "BYMONTHDAY", "BYYEARDAY", "BYWEEKNO", "BYHOUR", "BYMINUTE", "BYSECOND", "BYSETPOS"]) {
		if (!raw[name]) continue;
		const numbers = [...new Set(raw[name].split(",").map(Number))];
		if (numbers.length > MOST_IN_A_LIST || numbers.some((n) => !Number.isInteger(n))) return undefined;
		rule[name.toLowerCase()] = numbers;
	}
	if (raw.BYDAY) {
		rule.byday = [];
		for (const item of raw.BYDAY.split(",")) {
			const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item.trim());
			if (!m) return undefined;
			rule.byday.push({ nth: Number(m[1] ?? 0), day: WEEKDAYS.indexOf(m[2]) });
		}
	}
	return rule;
}

const weekday = (wall) => new Date(wall).getUTCDay();
const weekStart = (day, wkst) => day - ((weekday(day) - wkst + 7) % 7) * DAY;
const daysInMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const fits = (list, n, size) => list.some((want) => want === n || (want < 0 && want + size + 1 === n));

/** Which week of the year a day is in, and how many weeks that year has. */
function weekOf(day, wkst) {
	const firstWeek = (year) => weekStart(Date.UTC(year, 0, 4), wkst);
	let year = new Date(day).getUTCFullYear();
	if (day < firstWeek(year)) year -= 1;
	else if (day >= firstWeek(year + 1)) year += 1;
	const start = firstWeek(year);
	return { week: Math.floor((day - start) / (7 * DAY)) + 1, weeks: Math.round((firstWeek(year + 1) - start) / (7 * DAY)) };
}

function dayFits(rule, day) {
	const d = new Date(day);
	const year = d.getUTCFullYear();
	const month = d.getUTCMonth();
	const date = d.getUTCDate();
	if (rule.bymonth && !rule.bymonth.includes(month + 1)) return false;
	if (rule.bymonthday && !fits(rule.bymonthday, date, daysInMonth(year, month))) return false;
	const yearStart = Date.UTC(year, 0, 1);
	const yearDays = (Date.UTC(year + 1, 0, 1) - yearStart) / DAY;
	const yearDay = (day - yearStart) / DAY + 1;
	if (rule.byyearday && !fits(rule.byyearday, yearDay, yearDays)) return false;
	if (rule.byweekno) {
		const { week, weeks } = weekOf(day, rule.wkst);
		if (!fits(rule.byweekno, week, weeks)) return false;
	}
	if (!rule.byday) return true;
	const inMonth = rule.freq === "MONTHLY" || (rule.freq === "YEARLY" && rule.bymonth);
	const counts = inMonth || (rule.freq === "YEARLY" && !rule.byweekno);
	const [place, size] = inMonth ? [date, daysInMonth(year, month)] : [yearDay, yearDays];
	return rule.byday.some(({ nth, day: want }) => {
		if (d.getUTCDay() !== want) return false;
		if (!nth || !counts) return true;
		return nth > 0 ? Math.ceil(place / 7) === nth : Math.ceil((size - place + 1) / 7) === -nth;
	});
}

/** More times a day than any calendar holds: a rule that lists them all is not one to work through. */
const MOST_TIMES_A_DAY = 200;

/** How many steps the rules of one event may take in all before they are given up: enough for decades, and never for ever. */
const MOST_STEPS = 100_000;

/**
 * The wall times a rule gives, oldest first, from `start` up to `to` (both
 * included). With `from`, a rule that is not counting skips straight there, so
 * a daily event from 1990 costs no more than one from last week. `spent` is
 * told when the rule was given up early. `taken`: the steps so far, for rules
 * that share them, as a file can give one event thousands of rules.
 */
export function* ruleWalls(given, start, { from = start, to, until, spent, taken = { steps: 0 } }) {
	const rule = { ...given };
	const first = new Date(start);
	if (!rule.byday && !rule.bymonthday && !rule.byyearday && !rule.byweekno) {
		if (rule.freq === "YEARLY") rule.bymonth ??= [first.getUTCMonth() + 1];
		if (rule.freq === "YEARLY" || rule.freq === "MONTHLY") rule.bymonthday = [first.getUTCDate()];
		if (rule.freq === "WEEKLY") rule.byday = [{ nth: 0, day: first.getUTCDay() }];
	}
	const last = until === undefined ? to : Math.min(to, until);
	const level = FREQUENCIES.indexOf(rule.freq);
	const startDay = startOfDay(start);
	const hours = rule.byhour ?? [first.getUTCHours()];
	const minutes = rule.byminute ?? [first.getUTCMinutes()];
	const seconds = rule.bysecond ?? [first.getUTCSeconds()];
	const timesOf = (hourList, minuteList, secondList) => {
		const times = [];
		for (const h of hourList) for (const m of minuteList) for (const s of secondList) if (h < 24 && m < 60 && s < 60) times.push(h * HOUR + m * MINUTE + s * 1000);
		return [...new Set(times)].sort((a, b) => a - b);
	};
	if ((level <= 3 ? hours.length : 1) * (level <= 4 ? minutes.length : 1) * (level <= 5 ? seconds.length : 1) > MOST_TIMES_A_DAY) {
		spent?.();
		return;
	}
	const dayTimes = level <= 3 ? timesOf(hours, minutes, seconds) : [];
	const unit = { WEEKLY: 7 * DAY, DAILY: DAY, HOURLY: HOUR, MINUTELY: MINUTE, SECONDLY: 1000 }[rule.freq];
	const base = rule.freq === "WEEKLY" ? weekStart(startDay, rule.wkst) : unit ? Math.floor(start / unit) * unit : 0;

	/** Period number k: where it starts and the days or times in it. */
	const periodOf = (k) => {
		if (rule.freq === "YEARLY") {
			const year = first.getUTCFullYear() + k * rule.interval;
			const at = Date.UTC(year, 0, 1);
			return { at, days: (Date.UTC(year + 1, 0, 1) - at) / DAY };
		}
		if (rule.freq === "MONTHLY") {
			const at = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k * rule.interval, 1);
			return { at, days: daysInMonth(new Date(at).getUTCFullYear(), new Date(at).getUTCMonth()) };
		}
		return { at: base + k * rule.interval * unit, days: rule.freq === "WEEKLY" ? 7 : 1 };
	};

	let k = 0;
	if (rule.count === undefined && from > start) {
		const target = new Date(from);
		const years = target.getUTCFullYear() - first.getUTCFullYear();
		const periods = rule.freq === "YEARLY" ? years : rule.freq === "MONTHLY" ? years * 12 + target.getUTCMonth() - first.getUTCMonth() : (from - base) / unit;
		k = Math.max(0, Math.floor(periods / rule.interval) - 1);
	}
	let made = 0;
	for (; ; taken.steps += 1, k += 1) {
		if (taken.steps > MOST_STEPS) {
			spent?.();
			return;
		}
		const { at, days } = periodOf(k);
		if (!(at <= last) || !Number.isFinite(at)) return;
		let found = [];
		if (level <= 3) {
			taken.steps += Math.floor(days / 31);
			for (let day = at; day < at + days * DAY; day += DAY) if (dayFits(rule, day)) for (const time of dayTimes) found.push(day + time);
		} else {
			const day = startOfDay(at);
			if (!dayFits(rule, day)) {
				// Nothing on this day: on to the next one, not through its every minute.
				k = Math.max(k, Math.ceil((day + DAY - base) / (rule.interval * unit)) - 1);
				continue;
			}
			const d = new Date(at);
			if (rule.byhour && !rule.byhour.includes(d.getUTCHours())) continue;
			if (level >= 5 && rule.byminute && !rule.byminute.includes(d.getUTCMinutes())) continue;
			if (level === 6 && rule.bysecond && !rule.bysecond.includes(d.getUTCSeconds())) continue;
			found = timesOf([d.getUTCHours()], level === 4 ? minutes : [d.getUTCMinutes()], level < 6 ? seconds : [d.getUTCSeconds()]).map((time) => day + time);
		}
		if (rule.bysetpos) found = found.filter((_, index) => fits(rule.bysetpos, index + 1, found.length));
		for (const wall of found) {
			if (wall < start) continue;
			if (wall > last) return;
			yield wall;
			made += 1;
			if (rule.count !== undefined && made >= rule.count) return;
		}
	}
}

const DAY_WORDS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "every week on Monday and Thursday", for a person to recognise the series. */
export function repeatWords(rule) {
	const unit = { YEARLY: "year", MONTHLY: "month", WEEKLY: "week", DAILY: "day", HOURLY: "hour", MINUTELY: "minute", SECONDLY: "second" }[rule.freq];
	let words = rule.interval === 1 ? `every ${unit}` : `every ${rule.interval} ${unit}s`;
	if (rule.byday && !rule.bysetpos) {
		const nth = (n) => (n === 0 ? "" : n === -1 ? "last " : n < 0 ? `${-n}. last ` : `${n}. `);
		const days = rule.byday.map(({ nth: n, day }) => `${nth(n)}${DAY_WORDS[day]}`);
		words += ` on ${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days.at(-1)}` : days[0]}`;
	}
	return words;
}

// ── Events ──────────────────────────────────────────────────────────────────

/** A date or time in the file: its wall time, and how it was written, so that it can be written the same way again. */
function readMoments(prop, zoneOf) {
	const { params, value } = readProp(prop);
	const moments = [];
	for (const piece of value.split(",")) {
		const [text, periodEnd] = piece.split("/");
		const read = readStamp(text);
		if (!read) continue;
		const tzid = !read.dateOnly && !read.utc ? params.TZID : undefined;
		const zone = read.utc ? UTC : tzid ? zoneOf(tzid) : undefined;
		moments.push({ wall: read.wall, dateOnly: read.dateOnly, utc: read.utc, tzid, zone, lostZone: Boolean(tzid && !zone), periodEnd });
	}
	return moments;
}

function readDuration(text) {
	const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(text.trim());
	if (!m || m[1] === "-") return undefined;
	const [weeks, days, h, min, s] = m.slice(2).map((n) => Number(n ?? 0));
	return { days: weeks * 7 + days, time: h * HOUR + min * MINUTE + s * 1000 };
}

/** Somebody invited, or who invites. iCloud names people by an address of its own and puts the mail address beside it. */
export function readPerson({ params, value }) {
	const raw = value.trim().replace(/^mailto:/i, "").toLowerCase();
	return { raw, address: (/^mailto:/i.test(value.trim()) ? raw : params.EMAIL?.trim().toLowerCase()) || raw, name: (params.CN ?? "").replace(/\^(['^n])/g, (_, c) => ({ "'": '"', "^": "^", n: " " })[c]).trim(), answer: params.PARTSTAT?.toUpperCase(), status: params["SCHEDULE-STATUS"]?.split(",").at(-1)?.trim() };
}

function readEvent(part, zoneOf) {
	const startProp = firstProp(part, "DTSTART");
	const start = startProp && readMoments(startProp, zoneOf)[0];
	if (!start) return undefined;
	const endProp = firstProp(part, "DTEND");
	let end = endProp && readMoments(endProp, zoneOf)[0];
	const duration = !end && firstProp(part, "DURATION") ? readDuration(firstProp(part, "DURATION").value) : undefined;
	// A length that cannot be right (the end before the start) is read as none.
	if (end && (end.dateOnly !== start.dateOnly || (sameClock(start, end) && end.wall < start.wall))) end = undefined;
	const busy = firstProp(part, "X-MICROSOFT-CDO-BUSYSTATUS")?.value.trim().toUpperCase();
	const allDay = start.dateOnly || (firstProp(part, "X-MICROSOFT-CDO-ALLDAYEVENT")?.value.trim().toUpperCase() === "TRUE" && isMidnight(start.wall) && Boolean(end) && isMidnight(end.wall) && end.wall > start.wall);
	const recurrence = firstProp(part, "RECURRENCE-ID");
	return {
		part,
		uid: firstProp(part, "UID")?.value.trim() ?? "",
		sequence: Number(firstProp(part, "SEQUENCE")?.value) || 0,
		title: textOf(part, "SUMMARY").replace(/\s+/g, " "),
		place: textOf(part, "LOCATION"),
		notes: textOf(part, "DESCRIPTION"),
		link: textOf(part, "URL"),
		cancelled: firstProp(part, "STATUS")?.value.trim().toUpperCase() === "CANCELLED",
		tentative: firstProp(part, "STATUS")?.value.trim().toUpperCase() === "TENTATIVE",
		free: firstProp(part, "TRANSP")?.value.trim().toUpperCase() === "TRANSPARENT" || busy === "FREE",
		organizer: firstProp(part, "ORGANIZER") && readPerson(firstProp(part, "ORGANIZER")),
		guests: allProps(part, "ATTENDEE").map(readPerson),
		start,
		end,
		duration,
		allDay,
		original: recurrence && readMoments(recurrence, zoneOf)[0],
		andLater: recurrence?.params.RANGE?.toUpperCase() === "THISANDFUTURE",
		zoneOf,
	};
}

const sameClock = (a, b) => a.utc === b.utc && a.tzid === b.tzid;

/** Everything read from one calendar file or one CalDAV entry: its series (one per UID), and how many entries made no sense. */
export function readCalendar(text) {
	const root = readParts(text);
	const series = [];
	let unreadable = 0;
	let name = "";
	for (const calendar of root.subs.filter((sub) => sub.name === "VCALENDAR")) {
		name ||= textOf(calendar, "X-WR-CALNAME") || textOf(calendar, "NAME");
		const zoneOf = zonesOf(calendar);
		const byUid = new Map();
		for (const part of calendar.subs) {
			if (part.name !== "VEVENT") continue;
			const event = readEvent(part, zoneOf);
			if (!event) {
				unreadable += 1;
				continue;
			}
			const uid = event.uid || `no-uid-${byUid.size}`;
			if (!byUid.has(uid)) byUid.set(uid, []);
			byUid.get(uid).push(event);
		}
		for (const [uid, events] of byUid) {
			const overrides = events.filter((event) => event.original);
			let masters = events.filter((event) => !event.original);
			// Two copies of the same event: the later version counts. Two different events that share an id both stay.
			masters = masters.filter((event, at) => !masters.some((other, j) => other !== event && other.start.wall === event.start.wall && (other.sequence > event.sequence || (other.sequence === event.sequence && j > at))));
			if (!masters.length) series.push(makeSeries(uid, undefined, overrides, root));
			else masters.forEach((master, at) => series.push(makeSeries(uid, master, at === 0 ? overrides : [], root)));
		}
	}
	return { root, name, series, unreadable, isCalendar: root.subs.some((sub) => sub.name === "VCALENDAR"), brokenOff: root.brokenOff };
}

function makeSeries(uid, master, overrides, root) {
	const made = { uid, master, overrides, root, repeats: false, badRule: false, rules: [], notRules: [], dates: [], skipped: [] };
	if (!master) return made;
	const { part, zoneOf } = master;
	for (const prop of allProps(part, "RRULE")) {
		const rule = readRule(prop.value);
		if (rule) made.rules.push(rule);
		else made.badRule = true;
	}
	made.notRules = allProps(part, "EXRULE").map((prop) => readRule(prop.value)).filter(Boolean);
	made.dates = allProps(part, "RDATE").flatMap((prop) => readMoments(prop, zoneOf));
	made.skipped = allProps(part, "EXDATE").flatMap((prop) => readMoments(prop, zoneOf));
	made.repeats = made.rules.length > 0 || made.dates.length > 0 || made.badRule;
	return made;
}

/** The instant of a moment; floating times and whole days are in the person's own zone. */
export const instantOf = (moment, local) => (moment.dateOnly ? local : (moment.zone ?? local)).instant(moment.wall);

/** What identifies one date of a series: the day for whole-day series, else the instant. */
const dateKey = (moment, master, local) => (master.start.dateOnly ? startOfDay(moment.wall) : instantOf(moment, local));

/** An UNTIL as a wall time of the series' own zone. */
function untilWall(rule, master, local) {
	if (!rule.until) return undefined;
	const { wall, dateOnly, utc } = rule.until;
	if (master.start.dateOnly) return startOfDay(wall);
	if (dateOnly) return wall + DAY - 1;
	return utc ? (master.start.zone ?? local).wall(wall) : wall;
}

/** How long an event is on the clock on the wall, as it is written; undefined where its start and its end go by two clocks. */
export function wallLength(event, local) {
	const { start, end, duration } = event;
	if (event.allDay) return endFor(event, start.wall, local).wall - start.wall;
	if (end) return sameClock(start, end) ? end.wall - start.wall : undefined;
	return duration ? duration.days * DAY + duration.time : 0;
}

/** When an event ends if it starts at this wall time. */
export function endFor(event, startWall, local) {
	const zone = event.start.zone ?? local;
	const { start, end, duration } = event;
	if (event.allDay) {
		const days = end ? Math.round((end.wall - start.wall) / DAY) : duration ? duration.days + Math.ceil(duration.time / DAY) : 1;
		return { wall: startWall + Math.max(1, days) * DAY };
	}
	const at = zone.instant(startWall);
	if (duration) return { instant: zone.instant(startWall + duration.days * DAY) + duration.time };
	if (!end) return { instant: at };
	// A night shift from 22:00 to 06:00 ends at 06:00 on the night the clocks
	// change too, so the length is kept on the wall; two zones (a flight) keep the real length.
	if (sameClock(start, end)) {
		const length = end.wall - start.wall, ends = zone.instant(startWall + length);
		// One that would begin in the hour the clocks skip begins after it, and still lasts.
		return { instant: ends > at ? ends : at + length };
	}
	return { instant: Math.max(at, at + instantOf(end, local) - instantOf(start, local)) };
}

function occurrenceOf(series, event, startWall, local, more) {
	const end = endFor(event, startWall, local);
	if (event.allDay) {
		const day = startOfDay(startWall);
		return { series, event, allDay: true, startDay: day, endDay: end.wall, start: local.instant(day), end: local.instant(end.wall), startWall, ...more };
	}
	return { series, event, allDay: false, start: (event.start.zone ?? local).instant(startWall), end: end.instant, startWall, ...more };
}

const stampOf = (moment, local) => (moment.dateOnly ? stamp(moment.wall, true) : moment.zone ? `${stamp(moment.zone.instant(moment.wall))}Z` : stamp(moment.wall));

const overlaps = (o, from, to) => (o.end > o.start ? o.end > from && o.start < to : o.start >= from && o.start < to);

/**
 * The dates of a series that touch [from, to), oldest first, at most `limit`:
 * { occurrences, cut }. `cut` says that there were more, or that the rule was
 * too long to follow.
 */
export function occurrencesOf(series, from, to, local, limit = 2000) {
	const { master, overrides } = series;
	const occurrences = [];
	let cut = false;
	if (!master) {
		// One date of somebody else's series, all that this calendar was given.
		for (const event of overrides) {
			const o = occurrenceOf(series, event, event.start.wall, local, { stamp: stampOf(event.original, local), override: event, originalWall: event.original.wall });
			if (overlaps(o, from, to)) occurrences.push(o);
		}
		return { occurrences, cut };
	}
	if (!series.repeats && !overrides.length) {
		const o = occurrenceOf(series, master, master.start.wall, local);
		return { occurrences: overlaps(o, from, to) ? [o] : [], cut };
	}
	const skippedDays = new Set(series.skipped.filter((m) => m.dateOnly).map((m) => m.wall));
	const skipped = new Set(series.skipped.filter((m) => master.start.dateOnly || !m.dateOnly).map((m) => dateKey(m, master, local)));
	const single = overrides.filter((event) => !event.andLater);
	const later = overrides.filter((event) => event.andLater).sort((a, b) => dateKey(a.original, master, local) - dateKey(b.original, master, local));
	const changedDays = new Map(single.filter((event) => event.original.dateOnly && !master.start.dateOnly).map((event) => [event.original.wall, event]));
	const changed = new Map(single.map((event) => [dateKey(event.original, master, local), event]));
	const zone = master.start.dateOnly ? local : (master.start.zone ?? local);
	const first = occurrenceOf(series, master, master.start.wall, local);
	const longest = Math.max(first.end - first.start, 0);
	// Two days wider than asked: whole days and other zones can lie that far off on the wall.
	const span = { from: from - longest - 2 * DAY, to: to + 2 * DAY };
	for (const event of later) {
		const shift = Math.abs(event.start.wall - event.original.wall);
		span.from -= shift;
		span.to += shift;
	}
	const spent = () => {
		cut = true;
	};
	const taken = { steps: 0 };
	const notThese = new Set();
	for (const rule of series.notRules) for (const wall of ruleWalls(rule, master.start.wall, { ...span, until: untilWall(rule, master, local), spent, taken })) notThese.add(wall);

	const seen = new Set();
	const add = (wall, moment = { ...master.start, wall }) => {
		const key = dateKey(moment, master, local);
		if (seen.has(key)) return true;
		seen.add(key);
		if (skipped.has(key) || skippedDays.has(startOfDay(wall)) || notThese.has(wall)) return true;
		const override = changed.get(key) ?? changedDays.get(startOfDay(wall));
		const mark = stampOf(moment, local);
		const id = { stamp: mark, originalWall: wall };
		let o;
		if (override) o = occurrenceOf(series, override, override.start.wall, local, { ...id, override });
		else {
			const newer = later.findLast((event) => dateKey(event.original, master, local) <= key);
			if (newer) o = occurrenceOf(series, newer, wall + newer.start.wall - newer.original.wall, local, id);
			else o = occurrenceOf(series, master, wall, local, id);
		}
		if (!overlaps(o, from, to)) return true;
		occurrences.push(o);
		return occurrences.length < limit;
	};

	add(master.start.wall);
	for (const rule of series.rules) {
		for (const wall of ruleWalls(rule, master.start.wall, { ...span, until: untilWall(rule, master, local), spent, taken })) {
			if (!add(wall)) {
				cut = true;
				break;
			}
		}
	}
	for (const moment of series.dates) {
		const wall = moment.zone && !master.start.dateOnly ? zone.wall(moment.zone.instant(moment.wall)) : master.start.dateOnly ? startOfDay(moment.wall) : moment.wall;
		if (!add(wall)) {
			cut = true;
			break;
		}
	}
	// A date moved into the asked days from far outside them is not met above. It
	// has to be a date of the series still: a leftover of one taken out does not count.
	for (const event of single) {
		const key = event.original.dateOnly && !master.start.dateOnly ? undefined : dateKey(event.original, master, local);
		if (key === undefined || seen.has(key) || skipped.has(key) || skippedDays.has(startOfDay(event.original.wall))) continue;
		const originalWall = master.start.dateOnly ? startOfDay(event.original.wall) : event.original.dateOnly ? event.original.wall : zone.wall(instantOf(event.original, local));
		const o = occurrenceOf(series, event, event.start.wall, local, { stamp: stampOf({ ...master.start, wall: originalWall }, local), override: event, originalWall });
		if (overlaps(o, from, to)) occurrences.push(o);
	}
	occurrences.sort((a, b) => a.start - b.start);
	return { occurrences, cut };
}
