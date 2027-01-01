// Inviting people by mail (RFC 6047), for a calendar that can only be read: the invitation, a change to it and its calling
// off each go out as a mail the guests' calendars read. Nothing is kept here: the copy in Sent is what the person invited
// to, and the guests' mails are what they answered. The person's yes is for the words in the question, so a change is sent
// only when what the call says of the event is what the last copy says.
import { randomUUID } from "node:crypto";
import { escapeText, writeParts } from "./calendar-edit.mjs";
import { instantOf } from "./calendar-events.mjs";
import { DAY, ianaZone, localZone, readWhen, Refusal, stamp, startOfDay, UTC } from "./calendar-time.mjs";
import { MAILED_DAY, mailedInvitation } from "./invitation-words.mjs";
import { sendCalendarMail } from "./mail-changes.mjs";
import { addressIn, byKey, lookThrough, mailOf, newestOf, occurrenceIn, prop, quoted, readInvitation, refuse, timeWords } from "./mail-invitations.mjs";
import { findMessage, OwnAddresses, sameAddress } from "./mail-message.mjs";
import { count, oneLine, sayPerson, wrapForeign } from "./mail-text.mjs";
import { DISGUISE } from "./recipient.mjs";

/** How our own invitations are told from those of other programs, which keep an event of their own beside the mail. */
const MADE_HERE = "-//Exxperts//Mail//EN";

// ── What the call says ──────────────────────────────────────────────────────

/** The zone the question was asked in: a computer that moved since must not move the event. */
const zoneAsked = (name) => {
	const zone = name === "UTC" ? UTC : name && ianaZone(name);
	if (!zone) throw refuse("The app couldn't tell which time zone this is in.");
	return zone;
};

function dayOrTime(given, label, zone) {
	const wrong = `"${label}" has to be a day such as 2026-12-24, or a day and time such as 2026-12-24T15:00.`;
	if (!MAILED_DAY.test(given)) throw refuse(wrong);
	let read;
	try {
		read = readWhen(given, label, zone);
	} catch (error) {
		throw error instanceof Refusal ? refuse(wrong) : error;
	}
	if (!read.dateOnly && zone.toInstant(read.wall).how !== "once") throw refuse(`The clocks change on that day, and the time in "${label}" is skipped or comes twice. Choose another one.`);
	return read;
}

/** Words that go out as they stand on the card, or not at all. */
function asWritten(text, label, { empty = false } = {}) {
	if (DISGUISE.test(text) || !text.isWellFormed()) throw refuse(`"${label}" has hidden characters in it.`);
	if (text !== oneLine(text, 1000)) throw refuse(`"${label}" has to be one line, without spaces around it or several in a row.`);
	if (!text && !empty) throw refuse(`"${label}" can't be empty.`);
	return text;
}

/** The event as the call has it. */
function eventAsked({ title, starts, ends, place = "" }, zone) {
	const [start, last] = [dayOrTime(starts, "starts", zone), dayOrTime(ends, "ends", zone)];
	if (start.dateOnly !== last.dateOnly) throw refuse('"starts" and "ends" have to be both days or both times.');
	const allDay = start.dateOnly;
	if (allDay ? last.wall < start.wall : last.instant <= start.instant) throw refuse('"ends" has to be after "starts".');
	const event = { title: asWritten(title, "title"), place: asWritten(place, "place", { empty: true }), allDay, start: allDay ? start.wall : start.instant, end: allDay ? last.wall + DAY : last.instant };
	if ((allDay ? zone.instant(event.end) : event.end) <= Date.now()) throw refuse("That time is over already, so nobody can be invited to it. Check the day.");
	return event;
}

/** Who is invited, by address. */
function guestsAsked(given, label, own, taken = new Map()) {
	for (const one of given) {
		const address = addressIn(one, label);
		// These would end the line they stand in, or be read as more than an address.
		if (/[%?#\s";:,]/.test(address)) throw refuse(`"${oneLine(one, 120)}" in "${label}" has a sign in it that calendars can't take.`);
		if (own.has(address)) throw refuse(`"${address}" is the person's own address. They invite, so leave it out of "${label}".`);
		if ([...taken.keys()].some((other) => sameAddress(other) === sameAddress(address))) throw refuse(`"${address}" is there twice.`);
		taken.set(address.toLowerCase(), { address, name: oneLine(/^(.*?)\s*<[^<>]*>\s*$/.exec(one)?.[1] ?? "", 200) });
	}
	return taken;
}

// ── The calendar's part ─────────────────────────────────────────────────────

function calendarFile(method, { uid, sequence, title, place, allDay, start, end }, guests, { address, name }) {
	const at = (property, moment) => prop(allDay ? `${property};VALUE=DATE:${stamp(moment, true)}` : `${property}:${stamp(moment)}Z`);
	const called = (person) => (quoted(person.name ?? "") ? `;CN="${quoted(person.name)}"` : "");
	const off = method === "CANCEL";
	const part = { name: "VEVENT", subs: [], props: [
		prop(`UID:${uid}`),
		prop(`DTSTAMP:${stamp(Date.now())}Z`),
		prop(`SEQUENCE:${sequence}`),
		at("DTSTART", start),
		...(end === undefined ? [] : [at("DTEND", end)]),
		prop(`SUMMARY:${escapeText(title)}`),
		...(place ? [prop(`LOCATION:${escapeText(place)}`)] : []),
		prop(`STATUS:${off ? "CANCELLED" : "CONFIRMED"}`),
		prop(`ORGANIZER${called({ name })}:mailto:${address}`),
		...guests.map((guest) => prop(`ATTENDEE${called(guest)}${off ? "" : ";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE"}:mailto:${guest.address}`)),
	] };
	const calendar = { name: "VCALENDAR", props: [prop("VERSION:2.0"), prop(`PRODID:${MADE_HERE}`), prop("CALSCALE:GREGORIAN"), prop(`METHOD:${method}`)], subs: [part] };
	const content = writeParts({ name: "", props: [], subs: [calendar] });
	// Read back as a guest's calendar would: what the person agreed to has to be exactly what it says.
	const read = readInvitation(content);
	const same = read && read.method === method && !read.series.repeats && read.event.title === title && read.event.place === place && read.event.allDay === allDay
		&& (allDay ? read.event.start.wall : instantOf(read.event.start, UTC)) === start && (end === undefined || (allDay ? read.event.end.wall : instantOf(read.event.end, UTC)) === end)
		&& read.event.guests.map(mailOf).sort().join() === guests.map((guest) => guest.address.toLowerCase()).sort().join();
	if (!same) throw refuse("This invitation can't be written safely.");
	return { method, filename: off ? "cancel.ics" : "invite.ics", content };
}

/** The same date, in words, for what the room is told. */
const whenWords = ({ allDay, start, end }, zone) => timeWords(allDay ? { allDay, startDay: start, endDay: end } : { start, end }, zone);

// ── Invite ──────────────────────────────────────────────────────────────────

const OWN_CALENDAR = "This put nothing into the person's own calendar. The copy in Sent has the event as a file, which they can open to add it.";
const WHO_COMES = "sent_invitations says who answered.";

export async function inviteByMail(session, args) {
	const zone = zoneAsked(args.zone);
	const event = eventAsked(args, zone);
	const guests = [...guestsAsked(args.guests, "guests", new OwnAddresses(session.settings)).values()];
	const file = calendarFile("REQUEST", { ...event, uid: randomUUID(), sequence: 0 }, guests, session.settings);
	const outcome = await sendCalendarMail(session, { to: args.guests, ...mailedInvitation(args) }, file);
	return [`Invited ${count(guests.length, "person", "people")} to "${event.title}", ${whenWords(event, zone)}. ${outcome}`, `${OWN_CALENDAR} ${WHO_COMES}`].join("\n");
}

// ── Who comes ───────────────────────────────────────────────────────────────

const madeHere = ({ invitation }, own) => invitation.maker === MADE_HERE && invitation.event.organizer && own.has(mailOf(invitation.event.organizer));

const SAID = { ACCEPTED: "coming", TENTATIVE: "may come", DECLINED: "not coming", DELEGATED: "sends somebody else" };

/** What each guest answered last. A mail can name anybody as the one who answers, so only one from their own address counts as theirs. */
function answersOf(request, replies) {
	const { event } = request.invitation;
	const mine = replies.filter(({ invitation }) => invitation.event.uid === event.uid);
	return event.guests.map((guest) => {
		const theirs = mine.flatMap((item) => item.invitation.event.guests.filter((one) => sameAddress(mailOf(one)) === sameAddress(mailOf(guest))).map((one) => ({ ...item, said: SAID[one.answer] }))).filter((item) => item.said)
			.sort((a, b) => a.invitation.written.localeCompare(b.invitation.written) || a.message.when - b.message.when);
		const own = theirs.filter((item) => sameAddress(item.message.from?.address) === sameAddress(mailOf(guest))).at(-1);
		const other = theirs.at(-1);
		const name = sayPerson({ name: guest.name, address: mailOf(guest) });
		if (own) return `${name}: ${own.said}${own.invitation.event.sequence < event.sequence ? ", said before the last change" : ""}`;
		return other ? `${name}: no answer from this address. A mail from ${sayPerson(other.message.from)} says "${other.said}" in their name` : `${name}: no answer yet`;
	});
}

export async function sentInvitations(session, { days = 90 }) {
	const { settings } = session;
	const local = localZone();
	const now = Date.now();
	const looked = settings.reachDays > 0 ? Math.min(settings.reachDays, days) : days;
	const since = now - looked * DAY;
	const own = new OwnAddresses(settings);
	const sent = await session.folderFor("sent");
	const { found, cut } = sent ? await lookThrough(session, sent.path, since) : { found: [], cut: false };
	const left = { off: 0, over: 0 };
	const open = [];
	for (const items of byKey(found.filter((item) => madeHere(item, own))).values()) {
		const { request, off } = newestOf(items);
		if (!request) continue;
		const o = occurrenceIn(request.invitation, instantOf(request.invitation.event.start, local) - DAY, local);
		if (off) left.off += 1;
		else if (!o || o.end < now) left.over += 1;
		else open.push({ request, o });
	}
	open.sort((a, b) => a.o.start - b.o.start);
	const replies = [];
	let repliesCut = false;
	if (open.length) {
		// What was answered may have been put away since.
		const everything = await session.folderFor("all");
		const folders = everything ? [everything] : [await session.folderFor("inbox") ?? { path: "INBOX" }, await session.folderFor("archive")].filter(Boolean);
		for (const folder of folders) {
			const look = await lookThrough(session, folder.path, since);
			replies.push(...look.found.filter(({ invitation }) => invitation.method === "REPLY"));
			repliesCut ||= look.cut;
		}
	}
	const lines = [open.length ? `${count(open.length, "event")} still to come that the person invited to by mail in the last ${count(looked, "day")}, the soonest first:` : `The person invited nobody by mail in the last ${count(looked, "day")} to an event that is still to come.`];
	if (open.length) lines.push(wrapForeign(open.map(({ request, o }, index) => [
		`${index + 1}. id: ${request.message.id}`,
		`   Event: ${request.invitation.title}`,
		`   When: ${timeWords(o, local)}`,
		...(request.invitation.event.place ? [`   Place: ${oneLine(request.invitation.event.place, 500)}`] : []),
		...answersOf(request, replies).map((line) => `   - ${line}`),
	].join("\n")).join("\n\n")));
	const notes = [
		open.length && "An answer somebody gave another way, on the phone or in a mail of their own words, isn't in here.",
		left.off && `${count(left.off, "event")} ${left.off === 1 ? "was" : "were"} called off.`,
		left.over && `${count(left.over, "event")} ${left.over === 1 ? "is" : "are"} over.`,
		(cut || repliesCut) && "There are too many mails to look through all of them, so older ones weren't looked at.",
		looked < days && `The mail app may only read ${count(settings.reachDays, "day")} back.`,
	].filter(Boolean);
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

// ── Change and call off ─────────────────────────────────────────────────────

/** The last invitation to this event as it went out, if what the call says of it is so. */
async function invitationSent(session, { id, title, starts, guests: given }, own, zone, names) {
	const asked = await findMessage(session, id);
	const sent = await session.folderFor("sent");
	// Only the copy in Sent counts: anybody can send the person a mail that looks like an invitation of their own.
	const ours = sent && asked.messageId ? (await lookThrough(session, sent.path, asked.when.getTime() - DAY)).found.filter((item) => ["REQUEST", "CANCEL"].includes(item.invitation.method) && madeHere(item, own)) : [];
	const found = ours.find((item) => item.message.messageId === asked.messageId);
	if (!found) throw refuse("This isn't an invitation a room sent by mail. One made in a calendar or in another program has to be changed there. sent_invitations lists the ones that can be changed here.");
	const { message, invitation } = found;
	const { event } = invitation;
	const { request, off } = newestOf(ours.filter((item) => item.invitation.key === invitation.key));
	if (off || !request) throw refuse("This event was called off already.");
	if (request.message.messageId !== message.messageId) throw refuse(`The person changed this event since. Go by the newer invitation, from sent_invitations: id ${request.message.id}.`);
	const guests = event.guests.map((guest) => ({ address: mailOf(guest), name: guest.name }));
	const wrong = (what) => refuse(`${what} Take it from sent_invitations. The invitation says:\n${wrapForeign(`Event: ${invitation.title}\nWhen: ${whenWords(startEnd(event), zone)}\nGuests: ${guests.map(sayPerson).join("; ")}`)}\n`);
	if (title !== event.title) throw wrong(`"${names.title}" isn't the event's title.`);
	const at = dayOrTime(starts, names.starts, zone);
	const { start, end, allDay } = startEnd(event);
	if (at.dateOnly !== allDay || (allDay ? at.wall : at.instant) !== start) throw wrong(`"${names.starts}" isn't when the event starts.`);
	if ((allDay ? zone.instant(end) : end) <= Date.now()) throw refuse("This event is over already.");
	const said = guestsAsked(given, "guests_now", own);
	if (said.size !== guests.length || guests.some((guest) => !said.has(guest.address))) throw wrong('"guests_now" has to name everybody who was invited, and nobody else.');
	return { message, event, guests, start, end, allDay };
}

/** As calendarFile() writes them: instants, or days with the last one not in. */
const startEnd = (event) => (event.allDay ? { allDay: true, start: startOfDay(event.start.wall), end: event.end.wall } : { allDay: false, start: instantOf(event.start, UTC), end: instantOf(event.end, UTC) });

export async function changeInvitationByMail(session, args) {
	const own = new OwnAddresses(session.settings);
	const zone = zoneAsked(args.zone);
	const event = eventAsked(args, zone);
	const now = await invitationSent(session, { id: args.id, title: args.title_now, starts: args.starts_now, guests: args.guests_now }, own, zone, { title: "title_now", starts: "starts_now" });
	if (now.event.place && args.place === undefined) throw refuse(`The event has a place: "${oneLine(now.event.place, 300)}". Give "place" as it will be, or empty to take it out.`);
	const guests = guestsAsked(args.add_guests ?? [], "add_guests", own, new Map(now.guests.map((guest) => [guest.address, guest])));
	if (event.title === now.event.title && event.place === now.event.place && event.start === now.start && event.end === now.end && guests.size === now.guests.length) throw refuse("Nothing about the event would change. To write to the guests, use send_mail.");
	const file = calendarFile("REQUEST", { ...event, uid: now.event.uid, sequence: now.event.sequence + 1 }, [...guests.values()], session.settings);
	const outcome = await sendCalendarMail(session, { to: [...args.guests_now, ...(args.add_guests ?? [])], ...mailedInvitation(args) }, file, { follows: now.message });
	return [`Told ${count(guests.size, "person", "people")} that "${event.title}" is now ${whenWords(event, zone)}. ${outcome}`, `The person's own calendar doesn't know of the change. ${WHO_COMES}`].join("\n");
}

export async function callOffByMail(session, args) {
	const own = new OwnAddresses(session.settings);
	const zone = zoneAsked(args.zone);
	const now = await invitationSent(session, { id: args.id, title: args.title, starts: args.starts, guests: args.guests_now }, own, zone, { title: "title", starts: "starts" });
	const file = calendarFile("CANCEL", { uid: now.event.uid, sequence: now.event.sequence + 1, title: now.event.title, place: "", allDay: now.allDay, start: now.start, end: now.end }, now.guests, session.settings);
	const outcome = await sendCalendarMail(session, { to: args.guests_now, ...mailedInvitation(args) }, file, { follows: now.message });
	return [`Called off "${now.event.title}", ${whenWords(now, zone)}. ${outcome}`, "If the event is in the person's own calendar too, it is still there."].join("\n");
}
