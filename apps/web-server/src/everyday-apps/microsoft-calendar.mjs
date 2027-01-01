// A person's Outlook calendar through Microsoft Graph. It gives its dates in the form the lists, the search and the free
// times of every calendar read (calendar-looks.mjs), so an event reads the same wherever it is kept; only what changes
// something is written here. Outlook itself mails the guests.
import { createHash, randomUUID } from "node:crypto";
import { ANSWERS, checkInvitation, guestsFit, guestsOfChange, guestsOfNew, ownAnswer } from "./calendar-guests.mjs";
import { calendarFor, checkCalendar, checkShown, freeTime, listCalendars, listEvents, newEvent, NO_SUCH_EVENT, oneLine, openInvitations, prepareEvent, readTimes, sayMany, searchEvents, tellClashes, titleOf, wantsOne, wholeTime } from "./calendar-looks.mjs";
import { DAY, localZone, namedZone, Refusal, startOfDay, windowsNameOf } from "./calendar-time.mjs";
import { CALENDAR_TOOLS } from "./calendar-tools.mjs";
import { htmlToText } from "./mail-html.mjs";
import { cleanText, oneLine as line } from "./mail-text.mjs";
import { MicrosoftTrouble } from "./microsoft-calls.mjs";

const HEADERS = { prefer: 'IdType="ImmutableId", outlook.timezone="UTC"' };
const FIELDS = "id,subject,bodyPreview,start,end,isAllDay,isCancelled,isOrganizer,organizer,attendees,location,showAs,responseStatus,type,seriesMasterId,isOnlineMeeting,onlineMeeting,originalStartTimeZone,recurrence";
/** Whole notes are read for a stretch this long; for a longer one only how they begin, which Microsoft hands over fast. */
const WITH_NOTES = 62 * DAY;
/** How many series are asked how they repeat, for one answer. */
const MOST_SERIES = 12;
const at = (id) => encodeURIComponent(id);

const ANSWERED = { accepted: "ACCEPTED", declined: "DECLINED", tentativelyAccepted: "TENTATIVE" };
const person = (one, answer = "") => ({ name: line(one?.emailAddress?.name ?? "", 120), address: line(one?.emailAddress?.address ?? "", 320).toLowerCase(), raw: line(one?.emailAddress?.address ?? "", 320), answer });
const momentOf = (when) => Date.parse(`${String(when?.dateTime).slice(0, 19)}Z`);
/** The day a whole-day event names: Microsoft may have moved its midnight into another zone. */
const dayOf = (when) => startOfDay(momentOf(when) + DAY / 2);

const NTH = { first: "first", second: "second", third: "third", fourth: "fourth", last: "last" };
const upper = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

/** How a series repeats, from Microsoft's own description of it. */
function repeatsIn({ pattern, range } = {}) {
	const unit = { daily: "day", weekly: "week", absoluteMonthly: "month", relativeMonthly: "month", absoluteYearly: "year", relativeYearly: "year" }[pattern?.type];
	if (!unit) return "repeats";
	const days = Array.isArray(pattern.daysOfWeek) ? pattern.daysOfWeek.map((day) => upper(String(day))) : [];
	const on = pattern.type === "weekly" && days.length ? ` on ${listed(days)}` : pattern.type.startsWith("relative") && days.length ? ` on the ${NTH[pattern.index] ?? "first"} ${listed(days)}` : pattern.type === "absoluteMonthly" ? ` on day ${Number(pattern.dayOfMonth)}` : "";
	const end = range?.type === "endDate" && /^\d{4}-\d\d-\d\d$/.test(range.endDate) ? `, until ${range.endDate}` : range?.type === "numbered" ? `, ${Number(range.numberOfOccurrences)} times` : "";
	return `repeats every ${pattern.interval > 1 ? `${Number(pattern.interval)} ${unit}s` : unit}${on}${end}`;
}

/** The same the other way round, from what the arguments say (repeats.mjs). */
function repeatFor(args, repeat, start, zone) {
	const first = new Date(start);
	const day = first.getUTCDate();
	// The question says that such months are left out; Outlook would take their last day instead.
	if (day > 28 && !args.repeat_on && ["monthly", "yearly"].includes(args.repeats) && (args.repeats === "monthly" || first.getUTCMonth() === 1)) throw new Refusal("Outlook can't leave out the months that don't have this day. Ask the person for a day up to the 28th, or for a weekday of the month, such as the last Friday.");
	const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
	const own = weekdays[first.getUTCDay()];
	const date = (wall) => new Date(wall).toISOString().slice(0, 10);
	const pattern = {
		daily: { type: "daily" },
		weekly: { type: "weekly", daysOfWeek: args.repeat_on ? [...new Set(args.repeat_on)] : [own], firstDayOfWeek: "monday" },
		monthly: args.repeat_on ? { type: "relativeMonthly", daysOfWeek: [own], index: args.repeat_week } : { type: "absoluteMonthly", dayOfMonth: day },
		yearly: { type: "absoluteYearly", dayOfMonth: day, month: first.getUTCMonth() + 1 },
	}[args.repeats];
	const ends = repeat.until ? { type: "endDate", endDate: date(repeat.until) } : repeat.times ? { type: "numbered", numberOfOccurrences: repeat.times } : { type: "noEnd" };
	return { pattern: { interval: args.repeat_every ?? 1, ...pattern }, range: { ...ends, startDate: date(start), recurrenceTimeZone: zone } };
}

/** What other people's calendars and one's own two of the same name are told apart by. `addresses`: the ones the person signs in with. The default calendar is always their own, and may name them by yet another address. */
function named(list, addresses) {
	const seen = new Map(), own = new Set([...addresses, list.find((raw) => raw.isDefaultCalendar === true)?.owner?.address?.toLowerCase()]);
	return list.map((raw) => {
		const theirs = raw.owner?.address && !own.has(raw.owner.address.toLowerCase()) ? ` (${line(raw.owner.name || raw.owner.address, 60)})` : "";
		const name = `${line(raw.name ?? "", 100) || "Calendar"}${theirs}`;
		const times = (seen.get(name.toLowerCase()) ?? 0) + 1;
		seen.set(name.toLowerCase(), times);
		return { raw, mine: !theirs, name: times > 1 ? `${name} ${times}` : name };
	});
}

export class OutlookCalendar {
	/** `settings`: { address, user, kind, may }. */
	constructor(account, settings) {
		this.account = account;
		this.settings = settings;
		this.ownAddresses = new Set([settings.address, settings.user].filter(Boolean).map((one) => one.toLowerCase()));
		this.page = { to: settings.kind === "work" ? "outlook-work" : "outlook" };
		this.known = null;
	}

	organizer = () => this.settings.address;

	async sendsInvitations(calendar) {
		if (!calendar.mine) throw new Refusal(`The calendar "${calendar.name}" belongs to somebody else, and an invitation from it would go out in their name. Nothing was done. Take one of the person's own calendars.`);
		return true;
	}

	calendars(signal) {
		this.known ??= this.account.list("/me/calendars", { $select: "id,name,canEdit,isDefaultCalendar,owner", $top: 50 }, { signal, headers: HEADERS }).then(({ items }) => named(items, this.ownAddresses).map(({ raw, name, mine }) => ({
			graph: raw.id, name, mine,
			tag: createHash("sha256").update(raw.id).digest("base64url").slice(0, 8),
			canChange: this.settings.may === "write" && raw.canEdit === true,
		}))).catch((error) => { this.known = null; throw error; });
		return this.known;
	}

	/** One of Microsoft's events in the shape the lists read. */
	#occurrence(raw, calendar, local, series) {
		const allDay = raw.isAllDay === true;
		const [startDay, endDay] = allDay ? [dayOf(raw.start), Math.max(dayOf(raw.end), dayOf(raw.start) + DAY)] : [];
		const own = raw.isOrganizer === true;
		const said = raw.responseStatus?.response;
		const guests = (raw.attendees ?? []).map((one) => person(one, ANSWERED[one.status?.response] ?? "")).filter((one) => one.address && (own || !this.ownAddresses.has(one.address)));
		const organizer = own ? { ...person(null), address: this.settings.address.toLowerCase(), raw: this.settings.address } : raw.organizer?.emailAddress?.address ? person(raw.organizer) : undefined;
		// Whether the person was invited stands beside the event, whichever of their addresses it went to.
		if (!own && (ANSWERED[said] || said === "notResponded")) guests.push({ ...person(null), address: this.settings.address.toLowerCase(), raw: this.settings.address, answer: ANSWERED[said] ?? "" });
		let notes;
		const event = {
			title: line(raw.subject ?? "", 300),
			place: cleanText(raw.location?.displayName ?? "").trim(),
			get notes() {
				notes ??= cleanText(raw.body ? (String(raw.body.contentType).toLowerCase() === "text" ? raw.body.content : htmlToText(raw.body.content ?? "")) : raw.bodyPreview ?? "").trim();
				return notes;
			},
			link: raw.onlineMeeting?.joinUrl ?? "",
			start: {},
			cancelled: raw.isCancelled === true,
			tentative: raw.showAs === "tentative",
			free: raw.showAs === "free",
			organizer,
			guests,
			part: { props: [] },
		};
		const single = raw.type === "singleInstance" || !raw.type;
		const mine = series ?? { uid: raw.seriesMasterId ?? raw.id, repeats: !single, rules: [], overrides: [], words: single ? "" : "repeats" };
		mine.master ??= event;
		return {
			raw, calendar, event, allDay, startDay, endDay, series: mine,
			start: allDay ? local.instant(startDay) : momentOf(raw.start),
			end: allDay ? local.instant(endDay) : momentOf(raw.end),
			id: `${calendar.tag}/${at(raw.id)}`,
		};
	}

	/** Every date that touches [from, to), oldest first (occurrencesIn in calendar-looks.mjs). */
	async occurrences(from, to, signal, only) {
		const local = localZone();
		const calendars = only ? [only] : await this.calendars(signal);
		// Whole days belong to the person's own midnight, so a little more is asked for than wanted.
		const iso = (moment) => new Date(moment).toISOString();
		const query = { startDateTime: iso(from - DAY), endDateTime: iso(to + DAY), $select: to - from > WITH_NOTES ? FIELDS : `${FIELDS},body`, $orderby: "start/dateTime", $top: 100 };
		const found = [], failed = [];
		let cut = false;
		const series = new Map();
		await Promise.all(calendars.map(async (calendar) => {
			let answer;
			try {
				answer = await this.account.list(`/me/calendars/${at(calendar.graph)}/calendarView`, query, { signal, headers: HEADERS, most: 2000, pages: 20 });
			} catch (error) {
				if (calendars.length === 1 || !(error instanceof MicrosoftTrouble) || error.why !== "other") throw error;
				failed.push(calendar.name);
				return;
			}
			cut ||= answer.more;
			for (const raw of answer.items) {
				const known = raw.seriesMasterId ? series.get(raw.seriesMasterId) : undefined;
				const o = this.#occurrence(raw, calendar, local, known?.series);
				if (raw.seriesMasterId && !known) series.set(raw.seriesMasterId, o);
				if (o.start < to && (o.end > from || (o.end === o.start && o.start >= from))) found.push(o);
			}
		}));
		const repeating = [...new Set(found.filter((o) => o.series.repeats).map((o) => o.series))].slice(0, MOST_SERIES);
		await Promise.all(repeating.map(async (one) => {
			const first = series.get(one.uid);
			const master = await this.#raw(first.calendar, one.uid, "id,recurrence", signal).catch(() => null);
			if (master?.recurrence) one.words = repeatsIn(master.recurrence);
		}));
		found.sort((a, b) => a.start - b.start || a.end - b.end || (a.event.title < b.event.title ? -1 : 1));
		return { found, failed, unreadable: 0, cut, local };
	}

	#path = (calendar, id) => `/me/calendars/${at(calendar.graph)}/events/${at(id)}`;
	#raw = (calendar, id, fields, signal) => this.account.get(this.#path(calendar, id), { $select: fields }, { signal, headers: HEADERS });

	/** The event an id names, as it is now, once its words match what the person was shown. */
	async eventToChange(args, nowAt, signal, local) {
		const [, tag, given] = /^([\w-]+)\/([^\s/]+)$/.exec(args.id.trim()) ?? [];
		const all = await this.calendars(signal);
		const calendar = all.find((one) => one.tag === tag);
		if (!calendar) throw new Refusal(NO_SUCH_EVENT);
		if (!calendar.canChange) throw new Refusal(`The calendar "${calendar.name}" can only be read.`);
		checkCalendar(calendar, all, args);
		let raw;
		try {
			raw = await this.#raw(calendar, decodeURIComponent(given), `${FIELDS},body`, signal);
		} catch (error) {
			if (error instanceof URIError || (error instanceof MicrosoftTrouble && (error.status === 404 || error.status === 400))) throw new Refusal(NO_SUCH_EVENT);
			throw error;
		}
		// The whole series has the time of its first date, which no list shows.
		if (raw.type === "seriesMaster") throw new Refusal(NO_SUCH_EVENT);
		const occurrence = this.#occurrence(raw, calendar, local);
		checkShown(occurrence, args, nowAt, local);
		return { calendar, occurrence };
	}

	/** The series an occurrence belongs to: who is invited to it and when it began. */
	async seriesOf(occurrence, signal, local) {
		const raw = await this.#raw(occurrence.calendar, occurrence.raw.seriesMasterId, `${FIELDS},body`, signal);
		const master = this.#occurrence(raw, occurrence.calendar, local);
		occurrence.series.master = master.event;
		return master;
	}

	async write(method, calendar, id, body, signal, deed = "") {
		const raw = await this.account.change(method, id === null ? `/me/calendars/${at(calendar.graph)}/events` : `${this.#path(calendar, id)}${deed}`, body, { signal, headers: HEADERS });
		return raw.id && raw.start ? this.#occurrence(raw, calendar, localZone()) : null;
	}
}

// ── Changes ─────────────────────────────────────────────────────────────────

const stampOf = (wall) => new Date(wall).toISOString().slice(0, 19);
const guestFor = ({ name, address, written }) => ({ emailAddress: { address: written ?? address, ...(name ? { name } : {}) }, type: "required" });
const tells = (people, what) => (people.length ? [`Outlook sends ${what} to ${sayMany(people)} by itself.`] : []);

async function addEvent(source, args, signal) {
	const local = localZone();
	const zone = windowsNameOf(local);
	const { teams_meeting: meeting, ...event } = args;
	const calendar = await calendarFor(source, args, signal);
	if (event.guests?.length && newEvent(source, event, null, "look", local).over) throw new Refusal("This event is over already, so nobody can be invited to it. Check the day.");
	const guests = await guestsOfNew(source, calendar, event.guests, signal);
	const uid = randomUUID();
	const { occurrence, allDay, repeat, words } = newEvent(source, event, guests, uid, local);
	const [start, end] = allDay ? [occurrence.startDay, occurrence.endDay] : [local.wall(occurrence.start), local.wall(occurrence.end)];
	// A zone Outlook has no name for: a single event keeps its moment, a series would drift with the clocks.
	const named = zone !== "UTC" || local.name === "UTC" || allDay;
	if (!named && repeat) throw new Refusal("Outlook doesn't know this computer's time zone, so a repeating event could move by an hour. Nothing was added. The person can add it in Outlook.");
	const when = (wall, moment) => (named ? { dateTime: stampOf(wall), timeZone: zone } : { dateTime: stampOf(moment), timeZone: "UTC" });
	const body = {
		subject: occurrence.event.title,
		start: when(start, occurrence.start),
		end: when(end, occurrence.end),
		isAllDay: allDay,
		...(event.place?.trim() ? { location: { displayName: event.place.trim() } } : {}),
		...(event.notes?.trim() ? { body: { contentType: "text", content: event.notes.trim() } } : {}),
		...(guests ? { attendees: guests.add.map(guestFor) } : {}),
		...(repeat ? { recurrence: repeatFor(event, repeat, start, zone) } : {}),
		...(meeting ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}),
		// The same event sent twice by a broken line stays one.
		transactionId: uid,
	};
	await tellClashes(occurrence, source, signal, local);
	const made = await source.write("POST", calendar, null, body, signal);
	return [
		`${guests ? `Invited ${sayMany(guests.told)} to` : "Added"}: ${occurrence.event.title}, ${words}. It is in the calendar "${calendar.name}".`,
		...(guests ? [...tells(guests.told, "the invitation"), "What they answer shows up beside their names when the event is listed."] : []),
		...(meeting ? [made?.event.link ? `It has a Teams meeting: ${made.event.link.slice(0, 500)}` : "Outlook didn't give it a Teams link yet. List the event again in a moment, or say that it has none."] : []),
		...(made ? [`id: ${repeat ? "list the events to get the id of one date" : made.id}`] : []),
	].join("\n");
}

const same = (next, before) => next === undefined || next === (before ?? "");

async function changeEvent(source, args, signal) {
	const local = localZone();
	if (["new_title", "starts", "ends", "place", "notes"].every((name) => args[name] === undefined) && !args.add_guests?.length && !args.remove_guests?.length) throw new Refusal("Say what to change: a new title, start, end, place, notes, or who is invited.");
	const { calendar, occurrence } = await source.eventToChange(args, "starts_now", signal, local);
	const { series, event: was, raw } = occurrence;
	const one = wantsOne(args, occurrence, "change");
	const master = one ? null : await source.seriesOf(occurrence, signal, local);
	const guests = await guestsOfChange(source, calendar, occurrence, one, args, signal);
	const before = `${titleOf(was)}, ${wholeTime(occurrence, local)}`;
	const times = readTimes(args, occurrence.allDay, local);
	const [oldStart, oldEnd] = occurrence.allDay ? [occurrence.startDay, occurrence.endDay] : [occurrence.start, occurrence.end];
	const start = times.start ?? oldStart;
	const end = times.end ?? start + oldEnd - oldStart;
	if (end <= start) throw new Refusal('"ends" has to be after "starts".');
	const change = { title: args.new_title === undefined ? undefined : oneLine(args.new_title, "new_title"), place: args.place?.trim(), notes: args.notes?.trim() };
	const moved = start !== oldStart || end !== oldEnd;
	if (!moved && same(change.title, was.title) && same(change.place, was.place) && same(change.notes, was.notes) && !args.add_guests?.length && !args.remove_guests?.length) throw new Refusal(`Nothing about this event would change: it is ${before} already. Look again at what the person asked for.`);
	// Its link stands among the notes, and new ones would take it away.
	if (change.notes !== undefined && raw.isOnlineMeeting) throw new Refusal("This event has an online meeting, whose link stands in its notes, so they can't be written anew here. Nothing was done. The person can change them in Outlook.");
	const target = master?.raw ?? raw;
	const body = {
		...(change.title === undefined ? {} : { subject: change.title }),
		...(change.place === undefined ? {} : { location: { displayName: change.place } }),
		...(change.notes === undefined ? {} : { body: { contentType: "text", content: change.notes } }),
	};
	if (guests && (guests.remove.size || guests.add.length)) body.attendees = [...(target.attendees ?? []).filter((each) => !guests.remove.has(String(each.emailAddress?.address).toLowerCase())).map(({ emailAddress, type }) => ({ emailAddress, type })), ...guests.add.map(guestFor)];
	if (moved) Object.assign(body, master ? seriesTimes(master, occurrence, [oldStart, oldEnd], [start, times.end === undefined ? undefined : end], occurrence.allDay) : timesFor(start, end, occurrence.allDay, local));
	const after = { ...occurrence, event: { ...was, title: change.title ?? was.title }, ...(occurrence.allDay ? { startDay: start, endDay: end } : { start, end }) };
	if (moved) await tellClashes(after, source, signal, local);
	const made = await source.write("PATCH", calendar, target.id, body, signal);
	if (made && one && (made.event.title !== after.event.title || (occurrence.allDay ? made.startDay !== start || made.endDay !== end : made.start !== start || made.end !== end) || (guests && !guestsFit(source, made.event, guests, was.guests.filter(({ address }) => !source.ownAddresses.has(address)))))) {
		return `Outlook changed the event, but it isn't what was asked for. It is now: ${titleOf(made.event)}, ${wholeTime(made, local)} (${local.name}). Tell the person, so that they can look at it in Outlook.`;
	}
	return [
		`Changed in the calendar "${calendar.name}"${series.repeats ? (one ? ", only this date of the series" : ", every date of the series") : ""}.`,
		`Before: ${before}.`,
		`Now: ${titleOf(after.event)}, ${wholeTime(after, local)} (${local.name}).`,
		...(master && moved ? ["Dates of the series that had been moved on their own may have the series' time again."] : []),
		...(guests ? tells(guests.told.filter(({ address }) => !guests.remove.has(address)), "the news") : []),
		...(guests?.remove.size ? [`It tells ${[...guests.remove].join(", ")} that they are no longer invited.`] : []),
		`id: ${occurrence.id}`,
	].join("\n");
}

function timesFor(start, end, allDay, local) {
	const zone = windowsNameOf(local);
	if (allDay) return { start: { dateTime: stampOf(start), timeZone: zone }, end: { dateTime: stampOf(end), timeZone: zone } };
	return { start: { dateTime: stampOf(start), timeZone: "UTC" }, end: { dateTime: stampOf(end), timeZone: "UTC" } };
}

/**
 * The first date of a series at its new time: its start and its end move by as much as those of the date asked about, on
 * the clock of the series. That date may have been made longer on its own, and the others keep their length.
 * Another day would need another rule, which nobody was shown.
 */
function seriesTimes(master, asked, [oldStart, oldEnd], [newStart, newEnd], allDay) {
	const timeZone = master.raw.originalStartTimeZone;
	const zone = namedZone(timeZone ?? "");
	if (!allDay && !zone) throw new Refusal("Outlook keeps this series in a time zone this app doesn't know, so its time can't be changed safely here. Nothing was done. The person can change it in Outlook.");
	const wall = (at) => (allDay ? at : zone.wall(at));
	const startWall = allDay ? master.startDay : wall(master.start);
	let length = allDay ? master.endDay - master.startDay : wall(master.end) - startWall;
	if (!allDay && asked.raw.type === "occurrence") {
		// On a night the clocks change, the first date may look longer or shorter than the series is: the date asked about shows it too.
		const steady = [master, asked].filter(({ start, end }) => wall(end) - wall(start) === end - start).map(({ start, end }) => end - start);
		if (steady.length) length = Math.max(...steady);
	}
	const shift = wall(newStart) - wall(oldStart);
	const start = startWall + shift, end = startWall + length + (newEnd === undefined ? shift : wall(newEnd) - wall(oldEnd));
	if (startOfDay(start) !== startOfDay(startWall)) throw new Refusal("Moving a whole series to another day can't be done here, only to another time of the same day. Nothing was done. The person can move it in Outlook, or move this date alone with only_this_one.");
	if (end <= start) throw new Refusal("Other dates of this series are shorter than this one, so they would end before they start. Nothing was done. Use the id of one of those, or change only this one.");
	return { start: { dateTime: stampOf(start), timeZone }, end: { dateTime: stampOf(end), timeZone } };
}

async function removeEvent(source, args, signal) {
	const local = localZone();
	const { calendar, occurrence } = await source.eventToChange(args, "starts", signal, local);
	const one = wantsOne(args, occurrence, "remove");
	const master = one ? null : await source.seriesOf(occurrence, signal, local);
	const guests = await guestsOfChange(source, calendar, occurrence, one, { guests_now: args.guests_now }, signal);
	const said = `${titleOf(occurrence.event)}, ${wholeTime(occurrence, local)} (${local.name})`;
	await source.write("DELETE", calendar, (master?.raw ?? occurrence.raw).id, undefined, signal);
	return `Removed from the calendar "${calendar.name}": ${said}${occurrence.series.repeats ? (one ? ", only this date of the series" : ", with every date of the series") : ""}.${guests ? ` Outlook tells ${sayMany(guests.told)} that it is off.` : ""}`;
}

const DEEDS = { yes: "/accept", maybe: "/tentativelyAccept", no: "/decline" };

async function answerInvited(source, args, signal) {
	const local = localZone();
	const answer = Object.hasOwn(ANSWERS, args.answer) ? ANSWERS[args.answer] : undefined;
	if (!answer) throw new Refusal('"answer" has to be yes, maybe or no.');
	const { calendar, occurrence } = await source.eventToChange(args, "starts", signal, local);
	const { event, series } = occurrence;
	const one = wantsOne(args, occurrence, "answer for");
	if (event.cancelled) throw new Refusal("This event was called off, so there is nothing to answer.");
	if (one && occurrence.end <= Date.now()) throw new Refusal("This event is over already, so there is nothing to answer.");
	const master = one ? null : await source.seriesOf(occurrence, signal, local);
	await checkInvitation(source, calendar, occurrence, one, args.invited_by, signal);
	const what = `${titleOf(event)}, ${wholeTime(occurrence, local)} (${local.name})${series.repeats ? (one ? ", only this date of the series" : ", every date of the series") : ""}`;
	if (ownAnswer(source, one ? event : series.master) === answer) return `The person had given this answer already, so nothing was sent: ${what}.`;
	if (args.answer !== "no") await tellClashes(occurrence, source, signal, local);
	await source.write("POST", calendar, (master?.raw ?? occurrence.raw).id, { sendResponse: true }, signal, DEEDS[args.answer]);
	return [
		`${{ yes: "Said yes to", maybe: "Said maybe to", no: "Declined" }[args.answer]} ${what}.`,
		`Outlook tells ${event.organizer.address} by itself.`,
		...(args.answer === "no" ? ["Outlook takes a declined event out of the calendar."] : [`id: ${occurrence.id}`]),
	].join("\n");
}

const RUNS = { list_events: listEvents, search_events: searchEvents, free_time: freeTime, open_invitations: openInvitations, list_calendars: listCalendars, answer_invitation: answerInvited, add_event: addEvent, prepare_event: prepareEvent, change_event: changeEvent, remove_event: removeEvent };
const TEAMS = { type: "boolean", description: "True to give the event a Teams meeting with its link. Only when the person wants one." };
/** `work`: only at a company or school, where Outlook can make a Teams meeting. */
export const outlookCalendarTools = (kind) => CALENDAR_TOOLS.map((tool) => ({
	...tool,
	...(tool.name === "add_event" && kind === "work" ? { inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, teams_meeting: TEAMS } } } : {}),
	run: RUNS[tool.name],
}));
