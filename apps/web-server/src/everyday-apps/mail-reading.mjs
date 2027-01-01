// The tools that only look: what needs an answer, searching, reading.
import { describe, findMessage, HEAD_QUERY, OwnAddresses, readBeginnings, readStructure, readText, sameAddress } from "./mail-message.mjs";
import { invitationIn } from "./mail-invitations.mjs";
import { AUTOMATIC_SUBJECT, NO_REPLY } from "./mail-rules.mjs";
import { PlainError } from "./mail-settings.mjs";
import { addedWords, baseSubject, count, DAY, isForward, oneLine, sayDay, saySize, sayPeople, sayPerson, sayWhen, snippet, whatItWants, wrapForeign } from "./mail-text.mjs";

/** More headers than this in one go would make a person wait; the newest are what counts. */
const MOST_HEADERS = 5000;
const PAGE = 20_000;

/** Whether a program sent this, not a person: an answer to it would reach nobody or everybody. */
function isBulk(message) {
	const { headers } = message;
	const automatic = headers.get("auto-submitted");
	return headers.has("list-id")
		|| headers.has("list-unsubscribe")
		|| /\b(bulk|list|junk|auto_reply)\b/i.test(headers.get("precedence") ?? "")
		|| (automatic !== undefined && !/^no\b/i.test(automatic))
		|| headers.has("x-autoreply") || headers.has("x-autorespond")
		|| NO_REPLY.test(message.from?.address ?? "")
		|| AUTOMATIC_SUBJECT.test(message.subject);
}

/** A program's own notice, which even in a conversation with the person needs no answer. */
const isAutomatic = (message) => NO_REPLY.test(message.from?.address ?? "") || AUTOMATIC_SUBJECT.test(message.subject) || /^auto-(replied|generated)/i.test(message.headers.get("auto-submitted") ?? "") || message.headers.has("x-autoreply") || message.headers.has("x-autorespond");

const reachNote = (session) => `Mail older than ${count(session.settings.reachDays, "day")} is outside what the mail app may read, so it isn't in this list.`;

/** Puts messages that answer each other together, through the ids they name and never through their subjects. */
function threadsOf(messages) {
	const parent = new Map();
	const root = (key) => {
		let top = key;
		while (parent.get(top) !== undefined && parent.get(top) !== top) top = parent.get(top);
		// Shortens the way for the next time: long threads would be walked again for every message.
		for (let at = key; at !== top;) {
			const next = parent.get(at);
			parent.set(at, top);
			at = next;
		}
		return top;
	};
	const keyOf = (message) => message.messageId || message.id;
	for (const message of messages) {
		const own = root(keyOf(message));
		parent.set(own, own);
		for (const id of message.parents) parent.set(root(id), own);
	}
	const threads = new Map();
	for (const message of messages) {
		const key = root(keyOf(message));
		if (!threads.has(key)) threads.set(key, []);
		threads.get(key).push(message);
	}
	return [...threads.values()];
}

/** Heads of the newest messages in the open folder that fit the search. */
async function recentHeads(session, mailbox, query, most = MOST_HEADERS) {
	const found = await session.search(query);
	if (!found) return { messages: [], cut: false };
	const uids = found.sort((a, b) => b - a).slice(0, most);
	return { messages: (await session.fetch(uids, HEAD_QUERY)).map((one) => describe(one, mailbox)), cut: found.length > most };
}

const anyFrom = (own) => {
	const from = own.searches().map((address) => ({ from: address }));
	return from.length > 1 ? { or: from } : from[0];
};

/** The conversations that wait for the person's answer, by who wrote last and to whom; no AI is asked. */
export async function waitingMail(session, { days, limit }) {
	const { settings } = session;
	const now = Date.now();
	const shortened = settings.reachDays > 0 && settings.reachDays < days;
	const looked = shortened ? settings.reachDays : days;
	const from = now - looked * DAY;
	// The server compares whole days in its own time zone, so it is asked for one more and the exact moment is kept here.
	const since = new Date(from - DAY);
	const own = new OwnAddresses(settings);
	const folders = await session.folders();

	// What the person sent comes first: it also shows which other addresses are theirs.
	const sentFolders = folders.filter((folder) => folder.specialUse === "\\Sent");
	const mine = [];
	let cut = false;
	for (const folder of sentFolders) {
		const mailbox = await session.open(folder.path);
		const { messages, cut: more } = await recentHeads(session, mailbox, { since: new Date(from - 14 * DAY) });
		cut ||= more;
		for (const message of messages) {
			own.add(message.from?.address);
			mine.push(message);
		}
	}

	const inbox = await session.folderFor("inbox") ?? { path: "INBOX" };
	const mailbox = await session.open(inbox.path);
	const { messages: received, cut: more } = await recentHeads(session, mailbox, { since });
	cut ||= more;
	const others = [];
	const automatic = [];
	for (const message of received) {
		if (message.when.getTime() < from || message.flags.has("\\Draft")) continue;
		if (own.has(message.from?.address)) {
			// A form on the person's own website writes from their own address and names the visitor in Reply-To.
			const visitor = message.replyTo.find((person) => !own.has(person.address));
			if (!visitor) {
				mine.push(message);
				continue;
			}
			message.from = visitor;
		}
		(isBulk(message) ? automatic : others).push(message);
	}
	// A list's copy doesn't make a colleague's own mail bulk, and someone who answers the person's own mail through a list is still answering them.
	const direct = new Set(others.map((message) => message.messageId).filter(Boolean));
	let mineIds = new Set(mine.map((message) => message.messageId).filter(Boolean));
	let leftOut = 0;
	for (const message of automatic) {
		if (direct.has(message.messageId)) continue;
		if (!isAutomatic(message) && own.hasAny(message.to) && message.parents.some((id) => mineIds.has(id))) others.push(message);
		else leftOut += 1;
	}

	const drafts = [];
	const open = () => {
		const waiting = [];
		let notAddressed = 0;
		for (const thread of threadsOf([...others, ...mine])) {
			const theirs = thread.filter((message) => message.theirs);
			if (!theirs.length) continue;
			const newest = theirs.reduce((a, b) => (b.when > a.when ? b : a));
			// The person's mail program marks what it answered, also when it kept the answer somewhere else.
			if (newest.flags.has("\\Answered")) continue;
			const sent = thread.filter((message) => !message.theirs);
			let forwarded;
			const answered = sent.some((message) => {
				const later = message.when >= newest.when || (newest.messageId && message.parents.includes(newest.messageId));
				if (!later || isAutomatic(message)) return false;
				const people = [...message.to, ...message.cc, ...message.bcc];
				const toSender = [newest.from, ...newest.replyTo].some((person) => person && people.some((one) => sameAddress(one.address) === sameAddress(person.address)));
				if (toSender) return true;
				if (isForward(message.subject)) {
					forwarded = message;
					return false;
				}
				// A note to oneself in the thread answers nobody.
				return people.some((person) => !own.has(person.address));
			});
			if (answered) continue;
			const wrote = sent.length > 0;
			const toMe = own.hasAny(newest.to);
			const copied = !toMe && own.hasAny(newest.cc);
			// Someone who wrote in this conversation is meant, whatever address the others use for them.
			if (!toMe && !copied && !wrote) {
				notAddressed += 1;
				continue;
			}
			waiting.push({ message: newest, copied, wrote, forwarded, more: theirs.length - 1 });
		}
		return { waiting, notAddressed };
	};
	for (const message of others) message.theirs = true;
	let { waiting, notAddressed } = open();

	// Answers can lie outside Sent: filed away by the person, or kept elsewhere by another program. Only worth a look while something waits.
	let unlooked = 0;
	if (waiting.length && !session.isGmail) {
		const skip = new Set(["\\Junk", "\\Trash", "\\Drafts", "\\Sent", "\\Inbox"]);
		const everything = folders.find((folder) => folder.specialUse === "\\All");
		const elsewhere = everything ? [everything] : folders.filter((folder) => !skip.has(folder.specialUse) && folder.path !== inbox.path);
		const until = Math.min(Date.now() + 8000, Date.now() + session.left / 3);
		for (const [index, folder] of elsewhere.entries()) {
			if (index >= 40 || Date.now() > until) {
				unlooked = elsewhere.length - index;
				break;
			}
			const other = await session.open(folder.path).catch((error) => {
				if (error instanceof PlainError) return undefined;
				throw error;
			});
			if (!other?.exists) continue;
			const { messages } = await recentHeads(session, other, { since, draft: false, ...anyFrom(own) }, 500);
			mine.push(...messages.filter((message) => own.has(message.from?.address)));
		}
		mineIds = new Set(mine.map((message) => message.messageId));
		({ waiting, notAddressed } = open());
	}
	if (waiting.length) {
		const folder = await session.folderFor("drafts");
		if (folder) {
			const { messages } = await recentHeads(session, await session.open(folder.path), { since }, 200);
			drafts.push(...messages);
		}
	}

	// Reading the text is what costs time, so it is done for those that can make it into the list.
	waiting.sort((a, b) => Number(a.copied) - Number(b.copied) || b.message.when - a.message.when);
	const read = waiting.slice(0, Math.max(limit * 2, 40));
	if (read.length) {
		await session.open(inbox.path);
		const structures = new Map((await session.fetch(read.map((item) => item.message.uid), { bodyStructure: true })).map((one) => [one.uid, one.bodyStructure]));
		for (const item of read) item.message.structure = structures.get(item.message.uid);
		const beginnings = await readBeginnings(session, read.map((item) => item.message));
		for (const item of read) {
			const text = beginnings.get(item.message.uid) ?? "";
			const { files } = readStructure(item.message.structure);
			item.files = files.filter((file) => file.type !== "text/calendar");
			// Accepting or declining an invitation is an answer already.
			item.replyToInvitation = files.some((file) => file.type === "text/calendar" && file.method === "REPLY");
			item.invitation = files.some((file) => file.type === "text/calendar" && file.method === "REQUEST");
			item.snippet = snippet(text);
			Object.assign(item, whatItWants(`${baseSubject(item.message.subject)}\n\n${text}`));
			const crowd = item.message.to.length + item.message.cc.length > 10;
			const marked = item.message.flags.has("\\Flagged");
			// What was written to many, or already passed on, waits for this person least.
			item.group = item.copied || (crowd && !item.asks) || (item.forwarded && !marked) ? 2 : item.asks || item.deadline || item.invitation || marked ? 0 : 1;
		}
	}
	const items = read.filter((item) => !item.replyToInvitation);
	leftOut += read.length - items.length;
	const total = waiting.length - (read.length - items.length);
	// Three groups, each newest first: a finer order would look arbitrary to a person.
	items.sort((a, b) => a.group - b.group || b.message.when - a.message.when);
	return { shown: items.slice(0, limit), total, drafts, now, looked, shortened, cut, leftOut, notAddressed, unlooked, noSent: !sentFolders.length };
}

export async function needsAnswer(session, { days = 14, limit = 20 }) {
	const { settings } = session;
	const { shown, total, drafts, now, looked, shortened, cut, leftOut, notAddressed, unlooked, noSent } = await waitingMail(session, { days, limit });
	const lines = [];
	const span = `the last ${count(looked, "day")}`;
	if (!total) lines.push(`Nothing in the inbox from ${span} is waiting for an answer.`);
	else lines.push(`${cut ? "At least " : ""}${count(total, "conversation")} from ${span} ${total === 1 ? "waits" : "wait"} for an answer${total > shown.length ? `. The ${shown.length} that matter most are listed` : ""}. Those that ask something or name a deadline come first, those with the person only in copy last.`);
	if (shown.length) {
		lines.push(wrapForeign(shown.map((item, index) => {
			const { message } = item;
			const to = item.copied ? `${settings.address} is only in copy` : `to ${settings.address}`;
			const besides = message.to.length + message.cc.length - 1;
			const answer = drafts.find((draft) => draft.parents.includes(message.messageId));
			return [
				`${index + 1}. "${message.subject}" from ${sayPerson(message.from)}`,
				`   id: ${message.id}`,
				`   ${sayWhen(message.when, now)}; ${to}${besides > 0 ? ` with ${count(besides, "other person", "other people")}` : ""}${message.unread ? "; not opened yet" : ""}${item.more > 0 ? `; ${count(item.more, "earlier message")} from others in this conversation` : ""}`,
				item.asks && `   Seems to ask: "${item.asks}"`,
				item.deadline && !item.together && `   Names a time or deadline: "${item.deadline}"`,
				item.together && "   The same sentence names a time or deadline.",
				item.invitation && "   It is an invitation to an event.",
				item.snippet && item.snippet !== item.asks && `   Begins: "${item.snippet}"`,
				item.files.length > 0 && `   Attached: ${item.files.slice(0, 5).map((file) => oneLine(file.name, 80)).join(", ")}`,
				item.forwarded && `   It was forwarded to ${sayPeople(item.forwarded.to, 3)} on ${sayDay(item.forwarded.when)}, but its sender got no answer.`,
				answer && "   A draft of an answer is waiting in Drafts.",
			].filter(Boolean).join("\n");
		}).join("\n\n"), shown.length === 1 ? shown[0].message.id : undefined));
	}
	const notes = [];
	if (leftOut) notes.push(`Left out: ${count(leftOut, "newsletter, mailing-list or automatic message", "newsletters, mailing-list and automatic messages")}.`);
	if (notAddressed) notes.push(`Also left out: ${count(notAddressed, "conversation")} that didn't name ${settings.address} in To or Cc (a hidden copy, or a group address).`);
	if (cut) notes.push(`Only the newest ${count(MOST_HEADERS, "message")} of that time were looked at. Fewer days give a complete answer.`);
	if (unlooked) notes.push(`${count(unlooked, "folder")} couldn't be checked in time for answers the person may have filed there.`);
	if (noSent) notes.push("This account shows no Sent folder, so an answer may have been missed.");
	if (shortened) notes.push(`The mail app may only read ${count(settings.reachDays, "day")} back, so older mail wasn't looked at.`);
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

/** A day given as 2026-03-01 is that day here, not at Greenwich. */
export function readDay(value, name) {
	const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
	const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
	if (Number.isNaN(date.getTime()) || (day && date.getDate() !== Number(day[3]))) throw new PlainError(`"${oneLine(value, 40)}" in ${name} isn't a date. Write it like 2026-03-01.`);
	return date;
}

/** Every word has to be there, in any order; words in quotes stay together. */
const searchWords = (text) => [...text.matchAll(/"([^"]+)"|(\S+)/g)].map((match) => (match[1] ?? match[2]).replace(/["\u0000-\u001f]/g, "").trim()).filter(Boolean).slice(0, 8);

/**
 * One query that needs all of these. The search object has room for one of each key, so the
 * rest nests as the only choice of an `or`; a query that is an `or` itself moves behind two nots.
 */
export const all = (queries) => queries.reduceRight((rest, query) => (rest ? { ...(query.or ? { not: { not: query } } : query), or: [rest] } : query), undefined);

/** For a server that can't search for letters outside English: the longest stretch it can, checked again afterwards. */
const plainStretch = (word) => word.split(/[^\x20-\x7e]+/).reduce((a, b) => (b.length > a.length ? b : a), "").trim();

export async function searchMail(session, args) {
	const { settings } = session;
	const limit = args.limit ?? 20;
	const since = args.since ? readDay(args.since, "since") : undefined;
	const before = args.before ? readDay(args.before, "before") : undefined;
	if (since && before && since >= before) throw new PlainError("Nothing can be from after `since` and before `before`: the first has to be the earlier day.");
	const from = Math.max(session.reach, since?.getTime() ?? 0);
	const reachCut = session.reach > 0 && (!since || since.getTime() < session.reach);

	const base = {};
	if (from) base.since = new Date(from - DAY);
	if (before) base.before = new Date(before.getTime() + DAY);
	if (args.unread !== undefined) base.seen = !args.unread;
	// Gmail keeps drafts among all mail; elsewhere their folder isn't searched.
	if (!args.folder) base.draft = false;
	const terms = [];
	for (const key of ["from", "to", "subject"]) {
		for (const word of searchWords(args[key] ?? "")) terms.push(key === "to" ? { or: [{ to: word }, { cc: word }, { bcc: word }] } : { [key]: word });
	}
	const textWords = searchWords(args.text ?? "");
	// Gmail looks words up in its own index, which also finds other forms of them.
	const inText = session.isGmail && textWords.length ? [{ gmraw: textWords.map((word) => (/\s/.test(word) ? `"${word}"` : word)).join(" ") }] : textWords.map((word) => ({ text: word }));
	const build = (list) => ({ ...base, ...(list.length ? { or: [all(list)] } : {}) });
	const query = build([...terms, ...inText]);

	const folders = await session.folders();
	const everything = await session.folderFor("all");
	let places;
	if (args.folder) places = [await session.folderNamed(args.folder)];
	else if (everything) places = [everything];
	else {
		const order = ["\\Inbox", "\\Sent", "\\Archive"];
		const rank = (folder) => (order.indexOf(folder.specialUse) + 1 || 9);
		places = folders.filter((folder) => !["\\Junk", "\\Trash", "\\Drafts"].includes(folder.specialUse)).sort((a, b) => rank(a) - rank(b));
	}

	const hits = [];
	let total = 0;
	let loose = false;
	let unlooked = [];
	const until = Date.now() + session.left - 15_000;
	for (const [index, folder] of places.entries()) {
		if (index && Date.now() > until) {
			unlooked = places.slice(index);
			break;
		}
		let mailbox;
		try {
			mailbox = await session.open(folder.path);
		} catch (error) {
			// One folder that can't be opened mustn't hide what the others hold.
			if (error instanceof PlainError && places.length > 1) {
				unlooked.push(folder);
				continue;
			}
			throw error;
		}
		if (!mailbox.exists) continue;
		let found = await session.search(query);
		if (!found) {
			const narrowed = (value) => JSON.parse(JSON.stringify(value), (key, one) => (typeof one === "string" && /[^\x20-\x7e]/.test(one) ? plainStretch(one) || undefined : one));
			const simple = narrowed([...terms, ...textWords.map((word) => ({ text: word }))]).filter((term) => (term.or ? term.or.every((one) => Object.keys(one).length) : Object.keys(term).length));
			found = await session.search(build(simple));
			if (!found) throw new PlainError("The mail server refused this search. Simpler words may work.");
			loose = true;
		}
		total += found.length;
		// Numbers rise with arrival, but moving mail gives it new ones, so the day is asked for as well.
		const uids = found.sort((a, b) => b - a).slice(0, 2000);
		const dates = found.length > limit * 2 ? await session.fetch(uids, { internalDate: true }) : uids.map((uid) => ({ uid, internalDate: 0 }));
		const newest = dates.sort((a, b) => new Date(b.internalDate) - new Date(a.internalDate)).slice(0, limit * 2).map((one) => one.uid);
		for (const one of await session.fetch(newest, HEAD_QUERY)) hits.push(describe(one, mailbox));
	}

	const has = (people, word) => people.some((person) => `${person.name ?? ""} ${person.address ?? ""}`.toLowerCase().includes(word.toLowerCase()));
	const seen = new Set();
	const kept = hits.sort((a, b) => b.when - a.when).filter((message) => {
		if (from && message.when.getTime() < from) return false;
		if (before && message.when >= before) return false;
		if (loose) {
			if (!searchWords(args.from ?? "").every((word) => has(message.from ? [message.from] : [], word))) return false;
			if (!searchWords(args.to ?? "").every((word) => has([...message.to, ...message.cc, ...message.bcc], word))) return false;
			if (!searchWords(args.subject ?? "").every((word) => message.subject.toLowerCase().includes(word.toLowerCase()))) return false;
		}
		// The same mail in two folders is one mail to a person.
		if (message.messageId && seen.has(message.messageId)) return false;
		seen.add(message.messageId);
		return true;
	});
	// Days outside the asked ones were only fetched because servers count days in their own time zone.
	const dropped = hits.length - kept.length;
	const shown = kept.slice(0, limit);
	const where = args.folder ? `in ${places[0].path}` : "";
	const lines = [];
	if (!shown.length) lines.push(`No mail fits that${where ? ` ${where}` : ""}.`);
	else {
		const about = Math.max(shown.length, total - dropped);
		lines.push(about > shown.length ? `About ${about.toLocaleString("en-US")} messages fit${where ? ` ${where}` : ""}. These are the newest ${shown.length}. Narrow the search to see others.` : `${count(shown.length, "message")} ${shown.length === 1 ? "fits" : "fit"}${where ? ` ${where}` : ""}, newest first.`);
		lines.push(wrapForeign(shown.map((message, index) => [
			`${index + 1}. "${message.subject}" from ${sayPerson(message.from)}`,
			`   id: ${message.id}`,
			`   ${sayWhen(message.when)}; to ${sayPeople(message.to, 3) || "nobody named"}; in ${oneLine(message.folder, 100)}${message.unread ? "; not opened yet" : ""}${message.flags.has("\\Draft") ? "; a draft" : ""}${message.labels.length ? `; labels: ${sayLabels(message)}` : ""}`,
		].join("\n")).join("\n"), shown.length === 1 ? shown[0].id : undefined));
	}
	const notes = [];
	if (loose) notes.push("This mail server can't search for letters such as ü or é, so the search was wider than asked. Check that a result is what was meant.");
	if (!args.folder && !everything) notes.push("Trash, spam and drafts weren't searched. Name one in `folder` to look there.");
	if (unlooked.length) notes.push(`Not searched, because it took too long or couldn't be opened: ${unlooked.slice(0, 10).map((folder) => folder.path).join(", ")}.`);
	if (reachCut) notes.push(reachNote(session));
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

const sayLabels = ({ labels }) => labels.slice(0, 12).map((label) => oneLine(label, 100)).join(", ");

const people = (message) => [
	`From: ${sayPerson(message.from)}`,
	message.replyTo.length && message.replyTo.some((person) => sameAddress(person.address) !== sameAddress(message.from?.address)) ? `Answers go to: ${sayPeople(message.replyTo)}` : "",
	`To: ${sayPeople(message.to, 15) || "(nobody named)"}`,
	message.cc.length ? `Cc: ${sayPeople(message.cc, 15)}` : "",
	message.bcc.length ? `Bcc: ${sayPeople(message.bcc, 15)}` : "",
];

export async function readMail(session, { id, from_character: start = 0 }) {
	const message = await findMessage(session, id, { query: { bodyStructure: true } });
	const { text, files, pictures } = await readText(session, message);
	const invitation = start ? undefined : await invitationIn(session, message);
	if (start && start >= text.length) throw new PlainError(`This mail's text ends at character ${text.length}.`);
	let end = Math.min(text.length, start + PAGE);
	// A page never ends in the middle of one character.
	if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end -= 1;
	const part = [
		`Subject: ${message.subject}`,
		...people(message),
		`Date: ${sayWhen(message.when)}`,
		// In a shared mailbox somebody else named it.
		`Folder: ${oneLine(message.folder, 100)}`,
		message.labels.length ? `Labels: ${sayLabels(message)}` : "",
		files.length ? `Attached: ${files.slice(0, 30).map((file) => `${oneLine(file.name, 120)} (${saySize(file.size)})`).join(", ")}${files.length > 30 ? ` and ${files.length - 30} more` : ""}` : "",
		pictures.length ? `It shows ${count(pictures.length, "picture")} in the text: ${pictures.slice(0, 10).map((file) => oneLine(file.name, 80)).join(", ")}.` : "",
	].filter(Boolean).join("\n") + `${invitation ? `\n\n${invitation.text}` : ""}\n\n${start ? `[continued from character ${start}]\n` : ""}${text.slice(start, end) || "(This mail has no text.)"}`;
	const lines = [`id: ${message.id}${message.unread ? ", not opened yet (reading it here doesn't change that)" : ""}${message.flags.has("\\Answered") ? ", answered" : ""}`, wrapForeign(part, message.id)];
	if (invitation?.method === "REQUEST" && session.settings.may === "write") lines.push("When the person says what to answer, answer_invitation_by_mail does it with this id. An invitation that is in a calendar connected here is better answered there.");
	if (files.some((file) => file.part) || pictures.length) lines.push("What is attached isn't read yet: save_attachments with this id opens it.");
	if (end < text.length) lines.push(`Cut here: ${text.length - end} of ${text.length} characters are left. To read on, call read_mail with this id and from_character ${end}.`);
	return lines.join("\n\n");
}

export async function readConversation(session, { id }) {
	const message = await findMessage(session, id, { query: { bodyStructure: true } });
	const own = new OwnAddresses(session.settings);
	const found = new Map([[message.messageId || message.id, message]]);
	const known = new Set([message.messageId, ...message.parents].filter(Boolean));
	const everything = await session.folderFor("all");
	const places = [];
	const start = await session.folders();
	for (const folder of everything ? [everything] : [
		start.find((one) => one.path === message.folder), await session.folderFor("inbox"), await session.folderFor("sent"), await session.folderFor("archive"),
		...start.filter((one) => !["\\Junk", "\\Trash", "\\Drafts"].includes(one.specialUse)),
	]) if (folder && !places.includes(folder)) places.push(folder);
	const until = Date.now() + Math.min(25_000, session.left - 20_000);
	const base = session.reach ? { since: new Date(session.reach - DAY) } : {};
	let missed = 0;
	const look = async (ids, folder) => {
		const mailbox = await session.open(folder.path);
		if (!mailbox.exists) return;
		const list = [...ids];
		const uids = new Set();
		for (let at = 0; at < list.length; at += 8) {
			const some = list.slice(at, at + 8);
			// The first id of a conversation is named by nearly all of its messages, so few need looking up in References.
			const or = some.flatMap((one) => [{ header: { "Message-ID": one } }, { header: { "In-Reply-To": one } }, ...(at === 0 ? [{ header: { References: one } }] : [])]);
			for (const uid of await session.search({ ...base, draft: false, or }) ?? []) uids.add(uid);
		}
		for (const one of await session.fetch([...uids].slice(-200), { ...HEAD_QUERY, bodyStructure: true })) {
			const other = describe(one, mailbox);
			if (session.reach && other.when.getTime() < session.reach) continue;
			const key = other.messageId || other.id;
			if (!found.has(key)) found.set(key, other);
			for (const parent of [other.messageId, ...other.parents]) if (parent) known.add(parent);
		}
	};
	if (message.messageId) {
		// The start of the thread first, then this message: they find most others.
		const ids = [...new Set([message.parents[0], message.messageId, ...message.parents.slice(-14)].filter(Boolean))];
		for (const [index, folder] of places.entries()) {
			if (index > 2 && Date.now() > until) {
				missed = places.length - index;
				break;
			}
			try {
				await look(ids, folder);
			} catch (error) {
				if (!(error instanceof PlainError)) throw error;
				missed += 1;
			}
		}
		// Answers to an answer sometimes name only that one, so what came to light is looked up once more.
		const fresh = [...known].filter((one) => !ids.includes(one)).slice(0, 24);
		if (fresh.length) {
			for (const folder of places.slice(0, 4)) {
				if (Date.now() > until) break;
				await look(fresh, folder);
			}
		}
	}
	const messages = [...found.values()].sort((a, b) => a.when - b.when);
	// Newest first while there is room, because the end of a conversation is what it has come to.
	let room = PAGE;
	const shown = [];
	for (const one of [...messages].reverse().slice(0, 40)) {
		if (room < 300 && shown.length) break;
		await session.open(one.folder);
		const { text, files } = await readText(session, one);
		const words = addedWords(one.subject, text);
		const most = Math.min(Math.max(1500, Math.floor(room / 2)), room);
		const body = words.length > most ? `${words.slice(0, most)}\n[Cut here. read_mail with its id gives the whole mail.]` : words || "(no text)";
		room -= body.length;
		const by = own.has(one.from?.address) ? `${sayPerson(one.from)} (the person you work for)` : sayPerson(one.from);
		shown.unshift([`== ${sayWhen(one.when)}, from ${by} to ${sayPeople([...one.to, ...one.cc], 6) || "nobody named"}`, `id: ${one.id}`, `Subject: ${one.subject}`, files.length ? `Attached: ${files.slice(0, 8).map((file) => oneLine(file.name, 80)).join(", ")}` : "", body].filter(Boolean).join("\n"));
	}
	const lines = [`${count(messages.length, "message")} in this conversation, oldest first. Text that only repeats an earlier mail is left out.${messages.length > shown.length ? ` The ${count(messages.length - shown.length, "oldest one", "oldest ones")} didn't fit.` : ""}`, wrapForeign(shown.join("\n\n"))];
	const notes = [];
	if (missed) notes.push(`${count(missed, "folder")} couldn't be searched in time, so a message may be missing.`);
	if (session.reach) notes.push(`Mail older than ${count(session.settings.reachDays, "day")} is outside what the mail app may read, so an earlier part may be missing.`);
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

const USE_WORDS = { "\\Inbox": "incoming mail", "\\Sent": "sent mail", "\\Drafts": "drafts", "\\Trash": "trash", "\\Junk": "spam", "\\Archive": "archive", "\\All": "all mail", "\\Flagged": "starred mail" };

export async function listFolders(session) {
	const folders = await session.folders();
	const lines = [];
	const until = Date.now() + Math.min(20_000, session.left - 10_000);
	for (const folder of folders.slice(0, 200)) {
		const status = Date.now() < until ? await session.client.status(folder.path, { messages: true, unseen: true }).catch((error) => {
			if (!session.client.usable) throw error;
			return undefined;
		}) : undefined;
		const use = USE_WORDS[folder.specialUse];
		lines.push(`- ${oneLine(folder.path, 200)}${use ? ` (${use})` : ""}${status ? `: ${count(status.messages ?? 0, "message")}, ${status.unseen ?? 0} not opened` : ""}`);
	}
	if (folders.length > 200) lines.push(`and ${folders.length - 200} more`);
	return `${count(folders.length, "folder")}:\n${lines.join("\n")}${session.reach ? `\n\nThe counts include mail older than ${count(session.settings.reachDays, "day")}, which the mail app may not read.` : ""}`;
}
