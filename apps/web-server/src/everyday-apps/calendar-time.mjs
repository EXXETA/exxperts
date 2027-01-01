// Dates, times and time zones for the calendar program.
//
// Two kinds of number run through the calendar files, both in milliseconds:
//  - an instant: a real moment, as Date.now() gives it;
//  - a wall time: what a clock on the wall shows, kept as if it were UTC. Rules
//    such as "every Monday at 9" are about the wall, so repeats are worked out
//    in wall time and only then turned into instants. That is what keeps a
//    meeting at 9 when the clocks change.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A plain sentence meant for the person or the model, as opposed to a fault in the program. */
export class Refusal extends Error {}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n) => String(n).padStart(2, "0");

export const startOfDay = (wall) => Math.floor(wall / DAY) * DAY;
export const isMidnight = (wall) => startOfDay(wall) === wall;

/** "Tue 22 Dec 2026", or "Tuesday 22 December 2026" when long. */
export function dayWords(wall, long = false) {
	const d = new Date(wall);
	const day = DAY_NAMES[d.getUTCDay()];
	const month = MONTH_NAMES[d.getUTCMonth()];
	return `${long ? day : day.slice(0, 3)} ${d.getUTCDate()} ${long ? month : month.slice(0, 3)} ${d.getUTCFullYear()}`;
}
export const clockWords = (wall) => `${two(new Date(wall).getUTCHours())}:${two(new Date(wall).getUTCMinutes())}`;

/** 20261222, or 20261222T090000, as calendar files write them. */
export function stamp(wall, dateOnly = false) {
	const text = new Date(wall).toISOString();
	const day = text.slice(0, 10).replaceAll("-", "");
	return dateOnly ? day : `${day}T${text.slice(11, 19).replaceAll(":", "")}`;
}

/** Reads what stamp() writes, with or without a Z; undefined for anything else. */
export function readStamp(text) {
	const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/i.exec(text.trim());
	if (!m) return undefined;
	const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4] ?? 0, m[5] ?? 0].map(Number);
	// A leap second is written as 60; a clock has no such minute.
	const second = Math.min(Number(m[6] ?? 0), 59);
	const wall = wallOf(year, month, day, hour, minute, second);
	if (wall === undefined) return undefined;
	return { wall, dateOnly: m[4] === undefined, utc: Boolean(m[7]) };
}

/** The wall time of these numbers, or undefined when there is no such day or time (30 February). */
export function wallOf(year, month, day, hour = 0, minute = 0, second = 0) {
	// Some programs write midnight at the end of a day as 24:00.
	if (hour === 24 && minute === 0 && second === 0) {
		const wall = wallOf(year, month, day);
		return wall === undefined ? undefined : wall + DAY;
	}
	if (hour > 23 || minute > 59 || second > 59 || year < 1) return undefined;
	const d = new Date(0);
	d.setUTCFullYear(year, month - 1, day);
	d.setUTCHours(hour, minute, second, 0);
	return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.getTime() : undefined;
}

// ── Zones ───────────────────────────────────────────────────────────────────

/**
 * A time zone made from offsetAt(instant) -> milliseconds ahead of UTC.
 * toInstant says how a wall time went: "once"; "twice", when the clocks went
 * back over it (the first of the two is taken, `second` is the other); "never",
 * when they went forward over it (read with the offset from before the change,
 * as the calendar standard says, so 02:30 becomes 03:30).
 */
export function makeZone(name, offsetAt) {
	const toInstant = (wall) => {
		const before = offsetAt(wall - DAY);
		const after = offsetAt(wall + DAY);
		if (before === after) return { instant: wall - before, how: "once" };
		const first = wall - Math.max(before, after);
		const second = wall - Math.min(before, after);
		const firstFits = first + offsetAt(first) === wall;
		const secondFits = second + offsetAt(second) === wall;
		if (firstFits && secondFits) return { instant: first, how: "twice", second };
		if (firstFits) return { instant: first, how: "once" };
		if (secondFits) return { instant: second, how: "once" };
		return { instant: wall - before, how: "never" };
	};
	return { name, offsetAt, toInstant, instant: (wall) => toInstant(wall).instant, wall: (instant) => instant + offsetAt(instant) };
}

export const UTC = makeZone("UTC", () => 0);

const ianaZones = new Map();

/** The zone the computer knows under this name, or undefined. */
export function ianaZone(name) {
	const key = name.toLowerCase();
	if (ianaZones.has(key)) return ianaZones.get(key);
	let zone;
	try {
		const format = new Intl.DateTimeFormat("en-US", { timeZone: name, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
		const ask = (instant) => {
			const parts = {};
			for (const { type, value } of format.formatToParts(instant)) parts[type] = Number(value);
			return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(instant / 1000) * 1000;
		};
		// Asking Intl costs microseconds each time, too much for 20 000 events: each
		// year's changes are looked up once and kept.
		const years = new Map();
		const changesOf = (year) => {
			let changes = years.get(year);
			if (changes) return changes;
			let at = Date.UTC(year, 0, 1);
			const end = Date.UTC(year + 1, 0, 1);
			let offset = ask(at);
			changes = [[at, offset]];
			while (at < end) {
				const next = Math.min(at + 6 * DAY, end);
				const nextOffset = ask(next);
				if (nextOffset !== offset) {
					let low = at;
					let high = next;
					while (high - low > 1000) {
						const middle = Math.floor((low + high) / 2000) * 1000;
						if (ask(middle) === offset) low = middle;
						else high = middle;
					}
					changes.push([high, ask(high)]);
				}
				offset = nextOffset;
				at = next;
			}
			years.set(year, changes);
			return changes;
		};
		zone = makeZone(format.resolvedOptions().timeZone, (instant) => {
			const year = Math.min(Math.max(new Date(instant).getUTCFullYear() || 1970, 1900), 2200);
			const changes = changesOf(year);
			let offset = changes[0][1];
			for (const [from, value] of changes) if (instant >= from) offset = value;
			return offset;
		});
		// The name as given ("Europe/Berlin"), not an alias the computer may prefer.
		zone.name = name;
	} catch {
		zone = undefined;
	}
	ianaZones.set(key, zone);
	return zone;
}

/** The person's own zone, from the computer. Only for the apps' own programs: it moves the whole process to the zone of now. */
export function localZone() {
	// Node reads the computer's zone once, and a laptop travels: this makes it look again. A zone somebody set stays.
	if (process.env.TZ === undefined) delete process.env.TZ;
	const name = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return (name && ianaZone(name)) || UTC;
}

const fixedZone = (minutes) => makeZone(`UTC${minutes < 0 ? "-" : "+"}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`, () => minutes * MINUTE);

// Outlook and Exchange write Windows' own names for time zones, often with no
// description of the zone beside them. Which place each stands for is from the
// Unicode project's table (one place per name).
const WINDOWS_ZONES = `Dateline Standard Time=Etc/GMT+12|UTC-11=Etc/GMT+11|Aleutian Standard Time=America/Adak|Hawaiian Standard Time=Pacific/Honolulu|Marquesas Standard Time=Pacific/Marquesas|Alaskan Standard Time=America/Anchorage|UTC-09=Etc/GMT+9|Pacific Standard Time (Mexico)=America/Tijuana|UTC-08=Etc/GMT+8|Pacific Standard Time=America/Los_Angeles|US Mountain Standard Time=America/Phoenix|Mountain Standard Time (Mexico)=America/Mazatlan|Mountain Standard Time=America/Denver|Yukon Standard Time=America/Whitehorse|Central America Standard Time=America/Guatemala|Central Standard Time=America/Chicago|Easter Island Standard Time=Pacific/Easter|Central Standard Time (Mexico)=America/Mexico_City|Canada Central Standard Time=America/Regina|SA Pacific Standard Time=America/Bogota|Eastern Standard Time (Mexico)=America/Cancun|Eastern Standard Time=America/New_York|Haiti Standard Time=America/Port-au-Prince|Cuba Standard Time=America/Havana|US Eastern Standard Time=America/Indiana/Indianapolis|Turks And Caicos Standard Time=America/Grand_Turk|Paraguay Standard Time=America/Asuncion|Atlantic Standard Time=America/Halifax|Venezuela Standard Time=America/Caracas|Central Brazilian Standard Time=America/Cuiaba|SA Western Standard Time=America/La_Paz|Pacific SA Standard Time=America/Santiago|Newfoundland Standard Time=America/St_Johns|Tocantins Standard Time=America/Araguaina|E. South America Standard Time=America/Sao_Paulo|SA Eastern Standard Time=America/Cayenne|Argentina Standard Time=America/Argentina/Buenos_Aires|Greenland Standard Time=America/Godthab|Montevideo Standard Time=America/Montevideo|Magallanes Standard Time=America/Punta_Arenas|Saint Pierre Standard Time=America/Miquelon|Bahia Standard Time=America/Bahia|UTC-02=Etc/GMT+2|Mid-Atlantic Standard Time=Etc/GMT+2|Azores Standard Time=Atlantic/Azores|Cape Verde Standard Time=Atlantic/Cape_Verde|UTC=Etc/UTC|Coordinated Universal Time=Etc/UTC|GMT Standard Time=Europe/London|Greenwich Standard Time=Atlantic/Reykjavik|Sao Tome Standard Time=Africa/Sao_Tome|Morocco Standard Time=Africa/Casablanca|W. Europe Standard Time=Europe/Berlin|Central Europe Standard Time=Europe/Budapest|Romance Standard Time=Europe/Paris|Central European Standard Time=Europe/Warsaw|W. Central Africa Standard Time=Africa/Lagos|Jordan Standard Time=Asia/Amman|GTB Standard Time=Europe/Bucharest|Middle East Standard Time=Asia/Beirut|Egypt Standard Time=Africa/Cairo|E. Europe Standard Time=Europe/Chisinau|Syria Standard Time=Asia/Damascus|West Bank Standard Time=Asia/Hebron|South Africa Standard Time=Africa/Johannesburg|FLE Standard Time=Europe/Kiev|Israel Standard Time=Asia/Jerusalem|South Sudan Standard Time=Africa/Juba|Kaliningrad Standard Time=Europe/Kaliningrad|Sudan Standard Time=Africa/Khartoum|Libya Standard Time=Africa/Tripoli|Namibia Standard Time=Africa/Windhoek|Arabic Standard Time=Asia/Baghdad|Turkey Standard Time=Europe/Istanbul|Arab Standard Time=Asia/Riyadh|Belarus Standard Time=Europe/Minsk|Russian Standard Time=Europe/Moscow|E. Africa Standard Time=Africa/Nairobi|Iran Standard Time=Asia/Tehran|Arabian Standard Time=Asia/Dubai|Astrakhan Standard Time=Europe/Astrakhan|Azerbaijan Standard Time=Asia/Baku|Russia Time Zone 3=Europe/Samara|Mauritius Standard Time=Indian/Mauritius|Saratov Standard Time=Europe/Saratov|Georgian Standard Time=Asia/Tbilisi|Volgograd Standard Time=Europe/Volgograd|Caucasus Standard Time=Asia/Yerevan|Afghanistan Standard Time=Asia/Kabul|West Asia Standard Time=Asia/Tashkent|Ekaterinburg Standard Time=Asia/Yekaterinburg|Pakistan Standard Time=Asia/Karachi|Qyzylorda Standard Time=Asia/Qyzylorda|India Standard Time=Asia/Calcutta|Sri Lanka Standard Time=Asia/Colombo|Nepal Standard Time=Asia/Katmandu|Central Asia Standard Time=Asia/Bishkek|Bangladesh Standard Time=Asia/Dhaka|Omsk Standard Time=Asia/Omsk|Myanmar Standard Time=Asia/Rangoon|SE Asia Standard Time=Asia/Bangkok|Altai Standard Time=Asia/Barnaul|W. Mongolia Standard Time=Asia/Hovd|North Asia Standard Time=Asia/Krasnoyarsk|N. Central Asia Standard Time=Asia/Novosibirsk|Tomsk Standard Time=Asia/Tomsk|China Standard Time=Asia/Shanghai|North Asia East Standard Time=Asia/Irkutsk|Singapore Standard Time=Asia/Singapore|W. Australia Standard Time=Australia/Perth|Taipei Standard Time=Asia/Taipei|Ulaanbaatar Standard Time=Asia/Ulaanbaatar|Aus Central W. Standard Time=Australia/Eucla|Transbaikal Standard Time=Asia/Chita|Tokyo Standard Time=Asia/Tokyo|North Korea Standard Time=Asia/Pyongyang|Korea Standard Time=Asia/Seoul|Yakutsk Standard Time=Asia/Yakutsk|Cen. Australia Standard Time=Australia/Adelaide|AUS Central Standard Time=Australia/Darwin|E. Australia Standard Time=Australia/Brisbane|AUS Eastern Standard Time=Australia/Sydney|West Pacific Standard Time=Pacific/Port_Moresby|Tasmania Standard Time=Australia/Hobart|Vladivostok Standard Time=Asia/Vladivostok|Lord Howe Standard Time=Australia/Lord_Howe|Bougainville Standard Time=Pacific/Bougainville|Russia Time Zone 10=Asia/Srednekolymsk|Magadan Standard Time=Asia/Magadan|Norfolk Standard Time=Pacific/Norfolk|Sakhalin Standard Time=Asia/Sakhalin|Central Pacific Standard Time=Pacific/Guadalcanal|Russia Time Zone 11=Asia/Kamchatka|New Zealand Standard Time=Pacific/Auckland|UTC+12=Etc/GMT-12|Fiji Standard Time=Pacific/Fiji|Chatham Islands Standard Time=Pacific/Chatham|UTC+13=Etc/GMT-13|Tonga Standard Time=Pacific/Tongatapu|Samoa Standard Time=Pacific/Apia|Line Islands Standard Time=Pacific/Kiritimati`;
const windowsZones = new Map(WINDOWS_ZONES.split("|").map((pair) => {
	const [windows, iana] = pair.split("=");
	return [windows.toLowerCase(), iana];
}));

/** Windows' name for a zone, by which Microsoft's services know it: the zone's own, or that of a place whose clocks go the same way this year and the next. UTC where there is none. */
export function windowsNameOf(zone, now = Date.now()) {
	const names = WINDOWS_ZONES.split("|").map((pair) => pair.split("="));
	const own = names.find(([, iana]) => iana === zone.name);
	if (own) return own[0];
	const looks = Array.from({ length: 104 }, (_, week) => now + week * 7 * DAY);
	const alike = names.find(([, iana]) => { const other = ianaZone(iana); return other && looks.every((at) => other.offsetAt(at) === zone.offsetAt(at)); });
	return alike?.[0] ?? "UTC";
}

let cities;
/** A zone for Outlook's display names, "(UTC+01:00) Amsterdam, Berlin, Bern": the first of its cities that names a zone. */
function zoneByCity(name) {
	const listed = /^\((?:UTC|GMT)([+-]\d\d:?\d\d)?\)\s*(.+)$/i.exec(name);
	if (!listed) return undefined;
	cities ??= new Map(Intl.supportedValuesOf("timeZone").map((zone) => [zone.split("/").pop().replaceAll("_", " ").toLowerCase(), zone]));
	for (const city of listed[2].split(",")) {
		const zone = cities.get(city.trim().toLowerCase());
		if (zone) return ianaZone(zone);
	}
	return listed[1] ? offsetZone(listed[1]) : UTC;
}

function offsetZone(name) {
	const m = /^(?:UTC|GMT)?\s*([+-])(\d{1,2}):?(\d\d)?$/i.exec(name);
	return m ? fixedZone((m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))) : undefined;
}

/** The zone behind a TZID that is a well-known name (IANA or Windows); undefined for any other. */
export function namedZone(tzid) {
	const name = tzid.trim();
	const windows = windowsZones.get(name.toLowerCase());
	if (windows) return ianaZone(windows);
	if (/^(z|utc|gmt)$/i.test(name)) return UTC;
	// "/mozilla.org/20050126_1/Europe/Berlin": the known name is the end of it, and none has more than three parts.
	const parts = name.split("/").filter(Boolean);
	for (let from = Math.max(0, parts.length - 3); from < parts.length - 1; from += 1) {
		const zone = ianaZone(parts.slice(from).join("/"));
		if (zone) return zone;
	}
	return undefined;
}

/** A best reading of a TZID that neither has a well-known name nor is described in the file. */
export const guessedZone = (tzid) => offsetZone(tzid.trim()) ?? zoneByCity(tzid.trim()) ?? ianaZone(tzid.trim());

// ── What a person or a model writes ─────────────────────────────────────────

const WHEN = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?$/i;

/**
 * Reads "2026-12-24" or "2026-12-24T15:00" (an offset or Z may follow) in the
 * person's zone: { dateOnly, wall, instant }. With `exact`, for a time that is
 * about to be written, one that the clock change skips or repeats is refused
 * instead of guessed.
 */
export function readWhen(text, label, zone, { exact = false } = {}) {
	const m = WHEN.exec(String(text).trim());
	const wall = m && wallOf(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
	if (!m || wall === undefined) throw new Refusal(`"${label}" has to be a day such as 2026-12-24 or a day and time such as 2026-12-24T15:00.`);
	if (m[4] === undefined) return { dateOnly: true, wall, instant: zone.instant(wall) };
	if (m[7]) {
		const offset = /^z$/i.test(m[7]) ? 0 : offsetZone(m[7]).offsetAt(0);
		const instant = wall - offset;
		return { dateOnly: false, wall: zone.wall(instant), instant };
	}
	const { instant, how, second } = zone.toInstant(wall);
	if (exact && how === "twice") {
		const say = (at) => `${m[1]}-${two(m[2])}-${two(m[3])}T${two(m[4])}:${m[5]}${offsetWords(zone.offsetAt(at))}`;
		throw new Refusal(`${clockWords(wall)} on ${dayWords(wall, true)} happens twice, because the clocks go back. Say which one in "${label}": ${say(instant)} is the first, ${say(second)} the second.`);
	}
	if (exact && how === "never") throw new Refusal(`${clockWords(wall)} on ${dayWords(wall, true)} does not exist, because the clocks go forward over it. Give another time in "${label}".`);
	return { dateOnly: false, wall, instant };
}

export function offsetWords(offset) {
	const minutes = Math.round(Math.abs(offset) / MINUTE);
	return `${offset < 0 ? "-" : "+"}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** Reads "09:00" as milliseconds into the day; "24:00" is the day's end. */
export function readClock(text, label) {
	const m = /^(\d{1,2}):(\d\d)$/.exec(String(text).trim());
	const value = m ? Number(m[1]) * HOUR + Number(m[2]) * MINUTE : -1;
	if (!m || Number(m[2]) > 59 || value > DAY) throw new Refusal(`"${label}" has to be a time of day such as 09:00.`);
	return value;
}
