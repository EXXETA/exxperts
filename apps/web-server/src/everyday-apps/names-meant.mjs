// What a call meant whose arguments have names our tools don't know. A small AI wrote "start" and "duration_minutes" for
// "starts" and "ends", was told which names there are, and gave up or looked for them on the web. It is given the whole
// call as it should be, to make again. Nothing is done from this: the call comes back from the AI, and is asked about as any.

/** Other names for an argument, written without capitals and lines, and what they stand for: the first of these that the tool has. */
const MEANT = {
	start: ["starts", "from"], starttime: ["starts", "from"], startdate: ["starts", "from"], startdatetime: ["starts", "from"], begin: ["starts", "from"], begins: ["starts", "from"], timemin: ["from"],
	end: ["ends", "to"], endtime: ["ends", "to"], enddate: ["ends", "to"], enddatetime: ["ends", "to"], timemax: ["to"],
	summary: ["title"], name: ["title"], eventtitle: ["title"], subject: ["title"], title: ["subject"],
	location: ["place"], where: ["place"], description: ["notes"], details: ["notes"], note: ["notes"],
	attendees: ["guests"], participants: ["guests"], invitees: ["guests"],
	body: ["text"], message: ["text"], content: ["text"], query: ["text"], q: ["text"], words: ["text"],
	recipient: ["to"], recipients: ["to"], toaddress: ["to"], attachments: ["files"], calendarname: ["calendar"], calendarid: ["calendar"],
};
/** A mail's "from" and "to" are people, never times. */
const TIMES = new Set(["start", "starttime", "startdate", "startdatetime", "begin", "begins", "timemin", "end", "endtime", "enddate", "enddatetime", "timemax"]);
const LENGTH = ["durationminutes", "duration", "minutes", "durationmin", "length"];
/** A call longer than this is not written out once more. */
const LONGEST = 6000;

/** The end of what begins then and takes so many minutes, written like the start. */
function endAfter(starts, minutes) {
	const at = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?$/.exec(typeof starts === "string" ? starts : "");
	const long = typeof minutes === "string" && /^\d{1,4}(?: ?min(?:ute)?s?)?$/.test(minutes) ? parseInt(minutes, 10) : minutes;
	if (!at || !Number.isInteger(long) || long < 1 || long > 1440 || !Number.isFinite(Date.parse(`${at[1]}Z`))) return undefined;
	return new Date(Date.parse(`${at[1]}Z`) + long * 60_000).toISOString().slice(0, 16) + (at[2] ?? "");
}

/** "Ana <ana@example.org>, tom@example.org" is two, and "Keller, Mia <mia@example.org>" is one. */
function severalIn(value) {
	const parts = value.split(/[,;]/).map((part) => part.trim()).filter(Boolean);
	return parts.every((part) => part.includes("@")) ? parts : [value.trim()];
}

/** The arguments under the names the tool has, or null where one of them could be anything. `properties`: the tool's, by name. */
export function namesMeant(properties, args) {
	const has = (name) => Object.hasOwn(properties, name), right = {}, minutes = [];
	for (const [name, value] of Object.entries(args)) if (has(name)) right[name] = value;
	for (const [name, value] of Object.entries(args)) {
		if (has(name)) continue;
		const plain = name.toLowerCase().replace(/[_\s-]/g, "");
		if (LENGTH.includes(plain) && has("starts") && has("ends")) { minutes.push(value); continue; }
		const wanted = Object.hasOwn(MEANT, plain) ? MEANT[plain].find((one) => has(one) && !(TIMES.has(plain) && has("subject"))) : undefined;
		if (wanted === undefined || Object.hasOwn(right, wanted)) return null;
		right[wanted] = value;
	}
	if (minutes.length > 0) {
		const ends = minutes.length === 1 && right.ends === undefined ? endAfter(right.starts, minutes[0]) : undefined;
		if (ends === undefined) return null;
		right.ends = ends;
	}
	for (const [name, value] of Object.entries(right)) if (properties[name].type === "array" && typeof value === "string" && value.trim()) right[name] = severalIn(value);
	return right;
}

/** What to add to a refusal: the call to make now, or nothing where that isn't plain. `fits`: whether the tool would take it. */
export function callAgain(properties, args, fits) {
	const meant = args && typeof args === "object" && !Array.isArray(args) ? namesMeant(properties, args) : null;
	const call = meant && fits(meant) && JSON.stringify(meant);
	return call && call.length <= LONGEST ? ` Call the same tool again now with exactly this as "args": ${call}` : "";
}
