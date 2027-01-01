// Invitations that came by mail: found, read out of the file in the mail, and answered by mail (RFC 6047). The person's yes
// is for the words in the question, so nothing is sent unless each of them is what the invitation itself says.
import { allProps, firstProp, instantOf, occurrencesOf, readCalendar, readPerson, repeatWords } from "./calendar-events.mjs";
import { escapeText, writeParts } from "./calendar-edit.mjs";
import { clockWords, DAY, dayWords, localZone, MINUTE, readWhen, Refusal, stamp, startOfDay } from "./calendar-time.mjs";
import { answerMail } from "./invitation-words.mjs";
import { sendCalendarMail } from "./mail-changes.mjs";
import { unpack } from "./mail-files.mjs";
import { describe, findMessage, HEAD_QUERY, OwnAddresses, readStructure, sameAddress } from "./mail-message.mjs";
import { PlainError } from "./mail-settings.mjs";
import { count, oneLine, sayPerson, sayWhen, wrapForeign } from "./mail-text.mjs";
import { DISGUISE, readRecipient } from "./recipient.mjs";

/** More than any invitation has; a larger file is a whole calendar. */
const FILE_BYTES = 400_000;
/** Mails looked through for one, newest first, and how many of those that have one are read. */
const MOST_MAILS = 2000;
const MOST_FILES = 80;
const YEARS_AHEAD = 5 * 366 * DAY;

const PARTSTAT = { yes: "ACCEPTED", maybe: "TENTATIVE", no: "DECLINED" };

// ── Read ────────────────────────────────────────────────────────────────────

const holdsCalendar = (file) => file.part && (file.type === "text/calendar" || file.type === "application/ics" || /\.ics$/i.test(file.name));
/** The part a calendar program reads comes first: the same file often hangs on the mail once more. */
const calendarFile = (message) => {
	const files = readStructure(message.structure).files.filter(holdsCalendar);
	return files.find((file) => file.type === "text/calendar") ?? files[0];
};

function decode(bytes, { encoding, charset }) {
	const plain = unpack(bytes, encoding);
	const utf8 = new TextDecoder("utf-8").decode(plain);
	if (!utf8.includes("\ufffd")) return utf8;
	try {
		return new TextDecoder(charset || "windows-1252").decode(plain);
	} catch {
		return utf8;
	}
}

/** What the file in a mail says of one event; undefined for a file with none, or with several. */
export function readInvitation(text) {
	const { root, series: all } = readCalendar(text);
	const [calendar, more] = root.subs.filter((sub) => sub.name === "VCALENDAR");
	if (!calendar || more || all.length > 1) return undefined;
	if (!all.length) return answerWithoutTime(calendar);
	const [series] = all;
	const event = series.master ?? series.overrides[0];
	if (!event?.uid || (!series.master && series.overrides.length > 1)) return undefined;
	const local = localZone();
	return {
		method: firstProp(calendar, "METHOD")?.value.trim().toUpperCase() ?? "",
		series,
		event,
		// One date of a series is an invitation of its own.
		key: `${event.uid}\n${series.master ? "" : instantOf(event.original, local)}`,
		title: oneLine(event.title, 200) || "(no title)",
		maker: firstProp(calendar, "PRODID")?.value.trim() ?? "",
		written: firstProp(event.part, "DTSTAMP")?.value.trim() ?? "",
	};
}

/** An answer needs no time in it, only whose event it is for. */
function answerWithoutTime(calendar) {
	const parts = calendar.subs.filter((sub) => sub.name === "VEVENT");
	const uid = parts.length === 1 && firstProp(parts[0], "UID")?.value.trim();
	if (!uid || firstProp(calendar, "METHOD")?.value.trim().toUpperCase() !== "REPLY" || firstProp(parts[0], "RECURRENCE-ID")) return undefined;
	return { method: "REPLY", key: `${uid}\n`, event: { uid, sequence: Number(firstProp(parts[0], "SEQUENCE")?.value) || 0, guests: allProps(parts[0], "ATTENDEE").map(readPerson) }, written: firstProp(parts[0], "DTSTAMP")?.value.trim() ?? "" };
}

/** The invitation in each of these messages of the open folder, by uid. */
async function readInvitations(session, messages) {
	const byPart = new Map();
	for (const message of messages) {
		const file = calendarFile(message);
		if (!file || file.size > FILE_BYTES) continue;
		if (!byPart.has(file.part)) byPart.set(file.part, []);
		byPart.get(file.part).push({ uid: message.uid, file });
	}
	const found = new Map();
	for (const [part, items] of byPart) {
		const fetched = new Map((await session.fetch(items.map((item) => item.uid), { bodyParts: [{ key: part, start: 0, maxLength: Math.ceil(FILE_BYTES * 1.4) }] })).map((one) => [one.uid, one.bodyParts?.get(part)]));
		for (const { uid, file } of items) {
			const bytes = fetched.get(uid);
			const invitation = bytes?.length ? readInvitation(decode(bytes, file)) : undefined;
			if (invitation) found.set(uid, invitation);
		}
	}
	return found;
}

/** The mails of a folder that hold a calendar's message, newest first. */
export async function lookThrough(session, path, since) {
	const mailbox = await session.open(path);
	const uids = ((mailbox.exists && await session.search({ since: new Date(since - DAY) })) || []).sort((a, b) => b - a);
	const bodies = await session.fetch(uids.slice(0, MOST_MAILS), { bodyStructure: true });
	const holding = bodies.filter((one) => calendarFile({ structure: one.bodyStructure })).sort((a, b) => b.uid - a.uid);
	const read = holding.slice(0, MOST_FILES);
	if (!read.length) return { found: [], cut: uids.length > MOST_MAILS };
	const structures = new Map(read.map((one) => [one.uid, one.bodyStructure]));
	const messages = (await session.fetch(read.map((one) => one.uid), HEAD_QUERY)).map((one) => ({ ...describe(one, mailbox), structure: structures.get(one.uid) })).filter((message) => !message.flags.has("\\Deleted") && message.when.getTime() >= since);
	const invitations = await readInvitations(session, messages);
	return { found: messages.flatMap((message) => (invitations.has(message.uid) ? [{ message, invitation: invitations.get(message.uid) }] : [])), cut: uids.length > MOST_MAILS || holding.length > read.length };
}

/** Which of two messages about one event came later: its own numbering first, as mails can arrive out of turn. */
const later = (a, b) => a.invitation.event.sequence - b.invitation.event.sequence || a.invitation.written.localeCompare(b.invitation.written) || a.message.when - b.message.when;

/** A cancellation counts only from whoever sent the invitation: anybody can write one for somebody else's event. */
const sameSender = (a, b) => sameAddress(a.message.from?.address) === sameAddress(b.message.from?.address);

/** What stands for an event now: the newest invitation to it, and whether it was called off since. */
export function newestOf(items) {
	const request = items.filter(({ invitation }) => invitation.method === "REQUEST").reduce((a, b) => (!a || later(b, a) > 0 ? b : a), undefined);
	const off = request && items.find((item) => item.invitation.method === "CANCEL" && sameSender(item, request) && item.invitation.event.sequence >= request.invitation.event.sequence);
	return { request, off };
}

// ── Say ─────────────────────────────────────────────────────────────────────

const startOf = ({ event }, local) => (event.allDay ? { day: startOfDay(event.start.wall) } : { instant: instantOf(event.start, local) });

/** The start as the answer has to give it. */
function startGiven(invitation, local) {
	const { day, instant } = startOf(invitation, local);
	const wall = day ?? local.wall(instant);
	const text = new Date(wall).toISOString();
	return day === undefined ? text.slice(0, 16) : text.slice(0, 10);
}

/** The first or only date, whole. */
export function occurrenceIn({ series, event }, from, local) {
	return occurrencesOf(series, from, from + YEARS_AHEAD, local, 1).occurrences[0] ?? (series.repeats ? undefined : occurrencesOf(series, instantOf(event.start, local) - DAY, instantOf(event.start, local) + YEARS_AHEAD, local, 1).occurrences[0]);
}
const isOver = (invitation, now, local) => {
	const next = occurrenceIn(invitation, now, local);
	return !next || next.end < now || (next.end === next.start && next.start < now);
};

export function timeWords(o, local) {
	if (o.allDay) return `${dayWords(o.startDay)}${o.endDay - DAY > o.startDay ? ` to ${dayWords(o.endDay - DAY)}` : ""}, all day`;
	const [start, end] = [local.wall(o.start), local.wall(o.end)];
	const until = o.end === o.start ? "" : ` to ${startOfDay(end) === startOfDay(start) ? "" : `${dayWords(end)} `}${clockWords(end)}`;
	return `${dayWords(start)}, ${clockWords(start)}${until} (${local.name})`;
}

const repeatsWords = ({ series }) => (series.badRule || !series.rules.length ? "on chosen dates" : series.rules.map(repeatWords).join(" and "));

/** Where a person of the file is written to. */
export const mailOf = (person) => (person.raw.includes("@") ? person.raw : person.address);
const ownGuest = ({ event }, own) => {
	const guest = event.guests.find((one) => own.has(mailOf(one)) || own.has(one.address));
	return guest && mailOf(guest);
};
/** Who the answer goes to: the address the invitation gives for it, which some services make for each event. */
const organizerOf = ({ event }) => (event.organizer ? { name: oneLine(event.organizer.name, 80).replace(/[<>",;]+/g, " ").trim(), address: mailOf(event.organizer) } : undefined);
const fromOrganizer = (message, organizer) => sameAddress(message.from?.address) === sameAddress(organizer.address);

/** The lines about an invitation, for the room. They stand among other people's words. */
function invitationLines({ message, invitation }, local, indent = "") {
	const { event, series } = invitation;
	const organizer = organizerOf(invitation);
	const o = occurrenceIn(invitation, instantOf(event.start, local) - DAY, local);
	const others = event.guests.length - 1;
	return [
		`Event: ${invitation.title}`,
		`When: ${o ? timeWords(o, local) : startGiven(invitation, local)}${event.start.lostZone ? ", in a time zone this app doesn't know, so the hour may be another" : ""}`,
		`starts: ${startGiven(invitation, local)}`,
		series.repeats ? `Repeats: ${repeatsWords(invitation)}` : !series.master && "It is one date of a series.",
		event.place && `Place: ${oneLine(event.place, 300)}`,
		organizer && `invited by: ${sayPerson(organizer)}`,
		organizer && !fromOrganizer(message, organizer) && `The mail came from somebody else: ${sayPerson(message.from)}`,
		others > 0 && `Invited as well: ${count(others, "other person", "other people")}`,
	].filter(Boolean).map((line) => `${indent}${line}`).join("\n");
}

/** What read_mail adds about the invitation in a mail; undefined where there is none. */
export async function invitationIn(session, message) {
	if (!calendarFile(message)) return undefined;
	const invitation = (await readInvitations(session, [message])).get(message.uid);
	if (!invitation || !["REQUEST", "CANCEL"].includes(invitation.method)) return undefined;
	const lines = invitationLines({ message, invitation }, localZone());
	return { method: invitation.method, text: `${invitation.method === "CANCEL" ? "This mail calls off an event:" : "The invitation in this mail:"}\n${lines}` };
}

// ── Find ────────────────────────────────────────────────────────────────────

export const byKey = (items) => {
	const groups = new Map();
	for (const item of items) {
		if (!groups.has(item.invitation.key)) groups.set(item.invitation.key, []);
		groups.get(item.invitation.key).push(item);
	}
	return groups;
};

export async function invitationsInMail(session, { days = 60 }) {
	const { settings } = session;
	const now = Date.now();
	const local = localZone();
	const looked = settings.reachDays > 0 ? Math.min(settings.reachDays, days) : days;
	const since = now - looked * DAY;
	const own = new OwnAddresses(settings);
	const inbox = await session.folderFor("inbox") ?? { path: "INBOX" };
	const { found, cut } = await lookThrough(session, inbox.path, since);
	const open = [];
	const left = { answered: 0, off: 0, over: 0, notFor: 0 };
	for (const items of byKey(found).values()) {
		const { request, off } = newestOf(items);
		if (!request) continue;
		const organizer = organizerOf(request.invitation);
		if (!organizer || own.has(organizer.address)) continue;
		if (off || request.invitation.event.cancelled) left.off += 1;
		else if (isOver(request.invitation, now, local)) left.over += 1;
		else if (!ownGuest(request.invitation, own)) left.notFor += 1;
		else open.push(request);
	}
	if (open.length) {
		const sent = await session.folderFor("sent");
		const answers = sent ? byKey((await lookThrough(session, sent.path, since)).found.filter(({ invitation }) => invitation.method === "REPLY")) : new Map();
		for (const item of [...open]) {
			const answered = answers.get(item.invitation.key)?.some(({ invitation }) => invitation.event.sequence >= item.invitation.event.sequence);
			if (!answered && !item.message.flags.has("\\Answered")) continue;
			open.splice(open.indexOf(item), 1);
			left.answered += 1;
		}
	}
	const startAt = ({ invitation }) => occurrenceIn(invitation, now, local)?.start ?? 0;
	open.sort((a, b) => startAt(a) - startAt(b));
	const span = `the last ${count(looked, "day")}`;
	const lines = [open.length ? `${count(open.length, "invitation")} in the inbox from ${span} ${open.length === 1 ? "has" : "have"} no answer by mail yet, the soonest first:` : `No invitation in the inbox from ${span} waits for an answer.`];
	if (open.length) lines.push(wrapForeign(open.map((item, index) => `${index + 1}. id: ${item.message.id}\n${invitationLines(item, local, "   ")}\n   Came ${sayWhen(item.message.when, now)}`).join("\n\n")));
	const notes = [
		left.answered && `${count(left.answered, "invitation")} ${left.answered === 1 ? "was" : "were"} answered by mail already.`,
		left.off && `${count(left.off, "event")} ${left.off === 1 ? "was" : "were"} called off since.`,
		left.over && `${count(left.over, "invitation")} ${left.over === 1 ? "is" : "are"} for events that are over.`,
		left.notFor && `${count(left.notFor, "invitation")} ${left.notFor === 1 ? "names" : "name"} another address than ${settings.address} and can't be answered from here.`,
		open.length && "An answer given in a calendar app or on a website can't be seen from the mails.",
		cut && "There are too many mails to look through all of them, so older ones weren't looked at.",
		looked < days && `The mail app may only read ${count(settings.reachDays, "day")} back.`,
	].filter(Boolean);
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

// ── Answer ──────────────────────────────────────────────────────────────────

export const quoted = (name) => name.replaceAll('"', "'").replace(/[\u0000-\u001f\u007f]/g, " ").trim();

export const prop = (line) => ({ name: line.slice(0, line.search(/[:;]/)), line });

/** The answer for a calendar program: whose event, which date, who answers and how, and nothing else that came with it. */
function answerFile({ event, title }, guest, name, answer, local, now) {
	const at = (property, moment, wholeDay = moment.dateOnly) => prop(wholeDay ? `${property};VALUE=DATE:${stamp(startOfDay(moment.wall), true)}` : `${property}:${stamp(instantOf(moment, local))}Z`);
	const cn = quoted(name);
	const part = { name: "VEVENT", subs: [], props: [
		prop(`UID:${event.uid}`),
		prop(`DTSTAMP:${stamp(now)}Z`),
		prop(`SEQUENCE:${event.sequence}`),
		...(event.original ? [at("RECURRENCE-ID", event.original)] : []),
		at("DTSTART", event.start),
		...(event.end ? [at("DTEND", event.end)] : []),
		prop(`SUMMARY:${escapeText(title)}`),
		prop(`ORGANIZER:mailto:${mailOf(event.organizer)}`),
		prop(`ATTENDEE${cn ? `;CN="${cn}"` : ""};PARTSTAT=${PARTSTAT[answer]}:mailto:${guest}`),
	] };
	const calendar = { name: "VCALENDAR", props: [prop("VERSION:2.0"), prop("PRODID:-//Exxperts//Mail//EN"), prop("CALSCALE:GREGORIAN"), prop("METHOD:REPLY")], subs: [part] };
	return writeParts({ name: "", props: [], subs: [calendar] });
}

const NOTHING = "Nothing was sent.";
export const refuse = (why) => new PlainError(`${why} ${NOTHING}`);
export const addressIn = (given, what) => readRecipient(given, (why) => refuse(`"${oneLine(given, 120)}" in "${what}" can't be right: ${why}`)).address;

/** The invitation as it is in the mail, if the person's words in the call are its own and it can still be answered. */
async function invitationToAnswer(session, { id, title, starts, invited_by: invitedBy, mail_from: mailFrom, every_date: everyDate }, own, local) {
	const message = await findMessage(session, id, { query: { bodyStructure: true } });
	const invitation = calendarFile(message) && (await readInvitations(session, [message])).get(message.uid);
	if (!invitation || invitation.method === "REPLY" || !invitation.event.organizer) throw refuse("There is no invitation in this mail that can be answered. The person can write to its sender instead.");
	const { event, series } = invitation;
	if (invitation.method === "CANCEL" || event.cancelled) throw refuse("This event was called off, so there is nothing to answer.");
	if (invitation.method !== "REQUEST") throw refuse("The event in this mail was sent for information only and asks for no answer.");
	const organizer = organizerOf(invitation);
	if (own.has(organizer.address)) throw refuse("The person sent this invitation themselves, so there is nothing to answer.");
	const guest = ownGuest(invitation, own);
	if (!guest) throw refuse(`The invitation doesn't name ${session.settings.address}, so whoever invited couldn't tell who is answering. The person can write to them instead.`);
	// These could end the line they stand in, or be read as more than an address.
	if (/[%?#\s"]/.test(organizer.address + guest) || /[\u0000-\u001f\u007f]/.test(event.uid) || event.uid.length > 1000) throw refuse("This invitation is written in a way that can't be answered safely. The person can answer it where they read their mail.");
	if (event.start.lostZone) throw refuse("The invitation's time is in a time zone this app doesn't know, so the person can't be shown when it is. They can answer it where they read their mail.");

	const wrong = (what) => refuse(`${what} Take it from read_mail with this id. The invitation says:\n${wrapForeign(invitationLines({ message, invitation }, local))}\n`);
	if (title !== invitation.title) throw wrong('"title" isn\'t the event\'s title.');
	if (addressIn(invitedBy, "invited_by").toLowerCase() !== organizer.address) throw wrong('"invited_by" isn\'t who gets the answer.');
	let given;
	try {
		given = readWhen(starts, "starts", local);
	} catch (error) {
		if (error instanceof Refusal) throw refuse(error.message);
		throw error;
	}
	const { day, instant } = startOf(invitation, local);
	if (day === undefined ? given.dateOnly || Math.floor(given.instant / MINUTE) !== Math.floor(instant / MINUTE) : !given.dateOnly || given.wall !== day) throw wrong('"starts" isn\'t when the event starts.');
	if (fromOrganizer(message, organizer)) {
		if (mailFrom !== undefined && sameAddress(addressIn(mailFrom, "mail_from")) !== sameAddress(organizer.address)) throw wrong('"mail_from" isn\'t who sent the mail.');
	} else if (mailFrom === undefined) throw refuse(`The mail came from ${sayPerson(message.from)}, but the answer goes to ${sayPerson(organizer)}. Give the sender in "mail_from", so that the person sees both before they decide.`);
	else if (addressIn(mailFrom, "mail_from").toLowerCase() !== message.from?.address?.toLowerCase()) throw wrong('"mail_from" isn\'t who sent the mail.');
	if (series.repeats && everyDate !== true) throw refuse('This event repeats, and an answer by mail is for every date of it. Ask the person whether they mean that, then set "every_date" to true. For a single date they can write to whoever invited.');
	if (!series.repeats && everyDate) throw refuse('This is a single event. Leave out "every_date".');
	if (isOver(invitation, Date.now(), local)) throw refuse("This event is over already, so there is nothing to answer.");

	// An answer to an old invitation would be for a time or place that no longer stands.
	const inbox = await session.folderFor("inbox") ?? { path: "INBOX" };
	const since = message.when.getTime() - DAY;
	const others = (await lookThrough(session, inbox.path, since)).found.filter((item) => item.invitation.key === invitation.key && item.message.id !== message.id);
	const { request, off } = newestOf([...others, { message, invitation }]);
	if (off) throw refuse("This event was called off by a later mail, so there is nothing to answer.");
	if (request.invitation.event.sequence > event.sequence) throw refuse(`A newer invitation to this event came ${sayWhen(request.message.when)}. Read that one and answer it: id ${request.message.id}.`);
	return { message, invitation, organizer, guest };
}

export async function answerInvitationByMail(session, args) {
	const { settings } = session;
	const local = localZone();
	const own = new OwnAddresses(settings);
	const words = answerMail(args.answer, args.title, args.message);
	if (!words) throw refuse('"answer" has to be yes, maybe or no.');
	if (DISGUISE.test(args.title)) throw refuse("The title has hidden characters in it.");
	const { message, invitation, organizer, guest } = await invitationToAnswer(session, args, own, local);
	const calendar = answerFile(invitation, guest, settings.name ?? "", args.answer, local, Date.now());
	const outcome = await sendCalendarMail(session, { to: [args.invited_by], ...words }, { method: "REPLY", filename: "answer.ics", content: calendar }, { answers: message });
	const said = { yes: "Said yes to", maybe: "Said maybe to", no: "Declined" }[args.answer];
	const o = occurrenceIn(invitation, instantOf(invitation.event.start, local) - DAY, local);
	return [
		`${said} "${invitation.title}"${o ? `, ${timeWords(o, local)}` : ""}${invitation.series.repeats ? ", every date of the series" : ""}. ${outcome}`,
		`It went to ${organizer.address} as a mail their calendar reads.`,
		args.answer === "no" ? "" : "This put nothing into the person's own calendar, and a calendar that shows the invitation may still call it unanswered. If they want it there and it isn't, offer to add it.",
	].filter(Boolean).join("\n");
}
