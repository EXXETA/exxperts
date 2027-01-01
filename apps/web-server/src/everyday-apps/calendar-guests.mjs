// Who is invited to an event: read from its file, checked against what the person agreed to, and
// written so that the calendar service sends the invitations (RFC 6638: a service that says
// "calendar-auto-schedule" mails everybody by itself once the event with its guests is saved).
import { CalendarTrouble } from "./calendar-dav.mjs";
import { readProp } from "./calendar-events.mjs";
import { Refusal } from "./calendar-time.mjs";
import { readRecipient } from "./recipient.mjs";

export const MOST_GUESTS = 50;
const LOOK_AFTER_MS = 8000;

export const isOwn = (source, person) => source.ownAddresses.has(person.address) || source.ownAddresses.has(person.raw);
const others = (source, events) => [...new Map(events.flatMap((event) => event?.guests ?? []).filter((guest) => !isOwn(source, guest)).map((guest) => [guest.address, guest])).values()];

// ── Read ────────────────────────────────────────────────────────────────────

const short = (text, most) => text.replace(/[\s"<>;]+/g, " ").trim().slice(0, most);
/** "Sam Okafor <sam@example.org>", or the address alone. */
export const sayGuest = ({ name, address }) => (name && short(name, 80) && short(name, 80).toLowerCase() !== address ? `${short(name, 80)} <${short(address, 200)}>` : short(address, 200));

const notDelivered = (status) => /^[35]\./.test(status ?? "");
const delivered = (status) => /^(1\.[12]|2\.)/.test(status ?? "");

/** What a guest has said so far. */
function answerOf({ answer, status }) {
	const said = { ACCEPTED: "coming", DECLINED: "not coming", TENTATIVE: "maybe", DELEGATED: "sends somebody else" }[answer];
	return said ?? (notDelivered(status) ? "the invitation didn't reach them" : "no answer yet");
}

/** What the person has said to an invitation from somebody else: "NEEDS-ACTION" when nothing yet. Undefined for any other event. */
export function ownAnswer(source, { organizer, guests }) {
	if (!organizer || isOwn(source, organizer)) return undefined;
	const own = guests.find((guest) => isOwn(source, guest));
	return own && (own.answer || "NEEDS-ACTION");
}

/** Who invites and who is invited, for the list of events. `most`: how many are named; none are where many events are listed. */
export function guestLines(source, event, most) {
	const guests = others(source, [event]);
	const { organizer } = event;
	if (!guests.length && (!organizer || isOwn(source, organizer))) return [];
	const lines = organizer ? [`  invited by: ${isOwn(source, organizer) ? "the person" : sayGuest(organizer)}`] : [];
	if (!guests.length) return lines;
	if (most < 1) return [...lines, `  guests: ${guests.length}, list only this event's time to see who`];
	const named = guests.slice(0, most).map((guest) => `${sayGuest(guest)}: ${answerOf(guest)}`).join("; ");
	return [...lines, `  guests: ${named}${guests.length > most ? `; and ${guests.length - most} more, list only this event's time to see them` : ""}`];
}

/** The words a search may find an event by. */
export const guestWords = (event) => [event.organizer, ...event.guests].map((person) => (person ? `${person.name} ${person.address}` : "")).join("\n");

// ── Check ───────────────────────────────────────────────────────────────────

/** The people named in a call, each once. */
function readGuests(source, list, label) {
	const read = new Map();
	for (const given of list) {
		const refuse = (why) => new Refusal(`"${given.replace(/\s+/g, " ").slice(0, 120)}" in "${label}" can't be invited: ${why}`);
		const { name, address } = readRecipient(given, refuse);
		// These signs mean something else in the kind of address a calendar file holds.
		if (/[%?#]/.test(address)) throw refuse("its address has a sign in it that calendars can't take.");
		const key = address.toLowerCase();
		if (source.ownAddresses.has(key)) throw new Refusal(`"${address}" is the person's own address. They are part of the event anyway, so leave it out of "${label}".`);
		if (read.has(key)) throw new Refusal(`"${address}" stands twice in "${label}".`);
		read.set(key, { name, address: key, written: address });
	}
	return read;
}

async function mustInvite(source, calendar, signal) {
	if (!(await source.sendsInvitations(calendar, signal))) throw new Refusal(`The service behind the calendar "${calendar.name}" doesn't send invitations, so the guests would hear nothing. Nothing was done. The event can be added without guests, and the person can write to them.`);
	if (!source.organizer()) throw new Refusal("The calendar account doesn't say which mail address is the person's, so it can't invite anybody. Nothing was done.");
}

/** For a new event: who is invited, and by which address. Undefined for nobody. */
export async function guestsOfNew(source, calendar, given, signal) {
	if (!given?.length) return undefined;
	const add = [...readGuests(source, given, "guests").values()];
	await mustInvite(source, calendar, signal);
	return { add, remove: new Set(), organizer: source.organizer(), told: add };
}

/**
 * For a change to an event: everybody who gets a message about it. The person agreed to the names in the question, so those
 * have to be exactly the guests there are. Undefined when nobody does.
 */
export async function guestsOfChange(source, calendar, { event, series }, one, { guests_now: now, add_guests: more = [], remove_guests: less = [] }, signal) {
	const events = one ? [event] : [series.master, ...series.overrides].filter(Boolean);
	const there = new Map(others(source, events).map((guest) => [guest.address, guest]));
	if (!there.size && !more.length) {
		if (now?.length || less.length) throw new Refusal("This event has no guests, so nothing was done. List it again to see how it is now.");
		return undefined;
	}
	const { organizer } = event;
	if (organizer ? !isOwn(source, organizer) : there.size) throw new Refusal("Somebody else invited the person to this event, so only they can change it for everybody. Nothing was done. The person can answer the invitation with answer_invitation, or write to whoever invited them.");
	if (!organizer && one && series.repeats) throw new Refusal("People can't be invited to only one date of a series that has no guests so far. Invite them to every date, or add an event of its own for that day. Nothing was done.");
	const said = new Set((now ?? []).map((given) => (/<([^<>]*)>\s*$/.exec(given)?.[1] ?? given).trim().toLowerCase()));
	// Names go through the same strict reading, so none can show another address than its own.
	for (const given of now ?? []) if (given.includes("@")) readRecipient(given, (why) => new Refusal(`"${given.replace(/\s+/g, " ").slice(0, 120)}" in "guests_now" can't be right: ${why}`));
	if (said.size !== there.size || [...said].some((address) => !there.has(address))) throw new Refusal(`This event has ${there.size === 1 ? "1 guest" : `${there.size} guests`}, who would get a message about this. "guests_now" has to name exactly them, so that the person sees who is told. List this event's time to see who they are. Nothing was done.`);
	if (there.size > MOST_GUESTS) throw new Refusal(`This event has more than ${MOST_GUESTS} guests. The person should change it in their calendar app.`);
	const add = readGuests(source, more, "add_guests");
	for (const address of add.keys()) if (there.has(address)) throw new Refusal(`"${address}" is invited already. Leave it out of "add_guests".`);
	const remove = new Set(less.map((given) => (/<([^<>]*)>\s*$/.exec(given)?.[1] ?? given).trim().toLowerCase()));
	for (const address of remove) if (!there.has(address)) throw new Refusal(`"${address.slice(0, 120)}" isn't a guest of this event, so it can't be in "remove_guests".`);
	if (there.size + add.size > MOST_GUESTS) throw new Refusal(`That would be more than ${MOST_GUESTS} guests.`);
	await mustInvite(source, calendar, signal);
	return { add: [...add.values()], remove, organizer: organizer ? undefined : source.organizer(), told: [...there.values(), ...add.values()] };
}

/** The answers a person can give, as calendar files hold them. */
export const ANSWERS = { yes: "ACCEPTED", maybe: "TENTATIVE", no: "DECLINED" };

/** Whether this invitation can be answered from here, by the person who was shown who hears of it. */
export async function checkInvitation(source, calendar, { event, series }, one, invitedBy, signal) {
	const { organizer } = event;
	if (!organizer || isOwn(source, organizer)) throw new Refusal("Nobody else invited the person to this event, so there is nothing to answer. Nothing was done.");
	const { address } = readRecipient(invitedBy, (why) => new Refusal(`"${invitedBy.replace(/\s+/g, " ").slice(0, 120)}" in "invited_by" can't be right: ${why}`));
	if (address.toLowerCase() !== organizer.address) throw new Refusal('"invited_by" isn\'t who invited the person. List this event\'s time and give them as "invited by" names them there. Nothing was done.');
	const answered = one ? [event] : [series.master, ...series.overrides].filter(Boolean);
	// Each date goes to whoever its own lines name, and the question named one.
	if (answered.some((each) => each.organizer?.address !== organizer.address)) throw new Refusal("The dates of this series were not all sent by the same person, so they can't be answered together. Answer one date at a time. Nothing was done.");
	if (ownAnswer(source, event) === undefined) throw new Refusal("The invitation went to an address of the person's that this calendar account doesn't know, so it can't be answered from here. They can answer it where it arrived.");
	// Marked so, the service leaves the answer to the calendar app that put the event there, and nobody would hear it.
	const silent = answered.flatMap((each) => each.part.props).some((p) => p.name === "ORGANIZER" && /^(CLIENT|NONE)$/i.test(readProp(p).params["SCHEDULE-AGENT"] ?? ""));
	if (silent || !(await source.sendsInvitations(calendar, signal))) throw new Refusal(`The service behind the calendar "${calendar.name}" doesn't pass on an answer to this invitation, so whoever invited would hear nothing. Nothing was done. The person can answer the mail it came with, or write to them.`);
}

/** Whether an event's guests are who they should be after a change. */
export function guestsFit(source, event, guests, before) {
	const want = new Set([...before.filter(({ address }) => !guests.remove.has(address)), ...guests.add].map(({ address }) => address));
	const have = new Set(others(source, [event]).map(({ address }) => address));
	return want.size === have.size && [...want].every((address) => have.has(address));
}
export const guestsBefore = (source, event) => others(source, [event]);

// ── Write ───────────────────────────────────────────────────────────────────

/** A name between quotes, where a quote or a line break would end it. */
const nameParam = (name) => (name ? `;CN="${name.replaceAll('"', "'").replace(/[\u0000-\u001f\u007f]/g, " ")}"` : "");

/** The lines of a file that name these people. The person who invites is coming, unless they say otherwise. */
export function guestProps({ add, organizer }) {
	const line = (name, text) => ({ name, line: text });
	return [
		...(organizer ? [line("ORGANIZER", `ORGANIZER:mailto:${organizer}`), line("ATTENDEE", `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:${organizer}`)] : []),
		...add.map(({ name, written }) => line("ATTENDEE", `ATTENDEE${nameParam(name)};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${written}`)),
	];
}

/** An ATTENDEE line with another answer; everything else on it stays as it came. A quoted name may hold any sign. */
export function withAnswer(line, answer) {
	const pieces = [];
	let from = 0;
	let quoted = false;
	let at = 0;
	for (; at < line.length; at += 1) {
		if (line[at] === '"') quoted = !quoted;
		if (quoted || (line[at] !== ";" && line[at] !== ":")) continue;
		pieces.push(line.slice(from, at));
		from = at + 1;
		if (line[at] === ":") break;
	}
	const [name, ...params] = pieces;
	return `${[name, ...params.filter((param) => !/^PARTSTAT=/i.test(param)), `PARTSTAT=${answer}`].join(";")}${line.slice(at)}`;
}

// ── Afterwards ──────────────────────────────────────────────────────────────

/** What the service says of the person's answer: it notes it beside whoever invited. `find` gives the answered event from what is there now. */
export async function howAnswerWent(source, calendar, href, find, address, signal) {
	let status;
	try {
		const entry = await source.entry(calendar, href.href, AbortSignal.any([signal, AbortSignal.timeout(LOOK_AFTER_MS)]));
		status = entry && find(entry.read)?.organizer?.status;
	} catch (error) {
		// It is saved, and that is what counts: how the message fared only stays unknown.
		if (!(error instanceof CalendarTrouble) && !(error instanceof Refusal)) throw error;
	}
	if (notDelivered(status)) return `It could NOT be delivered to ${address}. Tell the person, so that they can reach them another way.`;
	return delivered(status) ? `The calendar service told ${address}.` : `The calendar service tells ${address} by itself. It hasn't said yet whether it arrived.`;
}

/** What the service says of each message, read back from the event: it notes it beside every guest, some only a little later. */
export async function howItWent(source, calendar, href, told, what, signal) {
	let people = [];
	try {
		const entry = await source.entry(calendar, href.href, AbortSignal.any([signal, AbortSignal.timeout(LOOK_AFTER_MS)]));
		people = others(source, (entry?.read.series ?? []).flatMap((series) => [series.master, ...series.overrides]));
	} catch (error) {
		// It is saved, and that is what counts: how the messages fared only stays unknown.
		if (!(error instanceof CalendarTrouble) && !(error instanceof Refusal)) throw error;
	}
	const statusOf = new Map(people.map(({ address, status }) => [address, status]));
	const names = (list) => list.map(({ address }) => address).join(", ");
	const failed = told.filter(({ address }) => notDelivered(statusOf.get(address)));
	const sent = told.filter(({ address }) => delivered(statusOf.get(address)));
	const open = told.filter((guest) => !failed.includes(guest) && !sent.includes(guest));
	return [
		...(sent.length ? [`The calendar service sent ${what} to ${names(sent)}.`] : []),
		...(open.length ? [`The calendar service sends ${what} to ${names(open)} by itself. It hasn't said yet whether it arrived.`] : []),
		...(failed.length ? [`It could NOT be delivered to ${names(failed)}. Tell the person, so that they can reach them another way.`] : []),
	];
}
