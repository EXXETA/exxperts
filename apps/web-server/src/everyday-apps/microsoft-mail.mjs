// A person's Outlook mail through Microsoft Graph, with the tools our own mail program has (mail-program.mjs): the same
// names and arguments, so the question before a mail is the same one, and its words can be changed there as well.
import { z } from "zod";
import { FILES_SAVED, PlainError, WRITTEN_SINCE } from "./mail-settings.mjs";
import { filesToSend, ONE_FILE } from "./mail-files.mjs";
import { readHtml, saidOf } from "./mail-html.mjs";
import { sameAddress } from "./mail-message.mjs";
import { AUTOMATIC_SUBJECT, NO_REPLY, plain, readMessage, wordsFit } from "./mail-rules.mjs";
import { MAIL_TOOLS } from "./mail-tools.mjs";
import { addedWords, baseSubject, cleanText, count, DAY, isForward, oneLine, sayDay, sayPeople, sayPerson, saySize, sayWhen, snippet, whatItWants, wrapForeign } from "./mail-text.mjs";
import { MicrosoftTrouble } from "./microsoft-calls.mjs";
import { putFiles } from "./microsoft-saved.mjs";
import { DISGUISE } from "./recipient.mjs";
import { isRehearsal, tellBeforeAsking } from "./rehearsal.mjs";

const PAGE = 20_000;
/** As much as Microsoft takes in one request, with some room for what the packing adds. */
const IN_ONE_GO = 2_800_000;
const MOST_FILES = 20;
/** Told for so many people at most: more of them are a list the person knows. */
const TOLD_OF = 3;
const LOOK_MS = 8000;

/** Ids that stay the same when a mail is moved. */
export const LASTING_IDS = { prefer: 'IdType="ImmutableId"' };
const HEAD = "id,subject,from,toRecipients,ccRecipients,replyTo,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,conversationId,parentFolderId,flag";
const at = (id) => encodeURIComponent(id);

const person = (one) => ({ name: oneLine(one?.emailAddress?.name ?? "", 120), address: oneLine(one?.emailAddress?.address ?? "", 200) });
const people = (list) => (Array.isArray(list) ? list : []).map(person).filter((one) => one.address || one.name);

function describe(raw) {
	const when = new Date(raw.receivedDateTime ?? raw.sentDateTime ?? 0);
	return {
		id: String(raw.id),
		subject: oneLine(raw.subject ?? "", 250) || "(no subject)",
		from: raw.from ? person(raw.from) : undefined,
		to: people(raw.toRecipients),
		cc: people(raw.ccRecipients),
		bcc: people(raw.bccRecipients),
		replyTo: people(raw.replyTo),
		when: Number.isNaN(when.getTime()) ? new Date(0) : when,
		unread: raw.isRead === false,
		draft: raw.isDraft === true,
		attached: raw.hasAttachments === true,
		conversation: raw.conversationId,
		folder: raw.parentFolderId,
		flagged: raw.flag?.flagStatus === "flagged",
		invitation: String(raw["@odata.type"] ?? "").endsWith("eventMessageRequest") || raw.meetingMessageType === "meetingRequest",
		answer: /^meeting(Accepted|TentativelyAccepted|Declined)$/i.test(raw.meetingMessageType ?? ""),
	};
}

/** What a mail says, without what is hidden in its HTML; `told` also says where words are missing. */
function textOf(body, { told = false, ...how } = {}) {
	const content = String(body?.content ?? "");
	if (String(body?.contentType).toLowerCase() === "text") return cleanText(content);
	const seen = readHtml(content, how);
	return [cleanText(seen.text), ...(told ? saidOf(seen) : [])].filter(Boolean).join("\n\n");
}

/** One mailbox and what it is asked by several tools. */
export class Mailbox {
	constructor(account, address) {
		this.account = account;
		this.address = address;
		this.places = new Map();
		this.names = null;
	}

	isOwn = (address) => sameAddress(address) === sameAddress(this.address);

	/** The number of one of Outlook's own folders; undefined where the account has none such. */
	place(known, signal) {
		if (!this.places.has(known)) {
			const asked = this.account.get(`/me/mailFolders/${known}`, { $select: "id,displayName" }, { signal, headers: LASTING_IDS }).then(({ id }) => id, (error) => {
				if (error instanceof MicrosoftTrouble && error.status === 404) return undefined;
				this.places.delete(known);
				throw error;
			});
			this.places.set(known, asked);
		}
		return this.places.get(known);
	}

	/** Every folder with its path, as "Projects/Garden". */
	async folders(signal) {
		const fields = { $top: 100, $select: "id,displayName,parentFolderId,childFolderCount,totalItemCount,unreadItemCount" };
		const all = [];
		const read = async (path, before, depth) => {
			const { items } = await this.account.list(path, fields, { signal, headers: LASTING_IDS, most: 300 });
			for (const folder of items) {
				const one = { id: folder.id, path: `${before}${oneLine(folder.displayName ?? "", 120)}`, total: folder.totalItemCount ?? 0, unread: folder.unreadItemCount ?? 0 };
				all.push(one);
				if (folder.childFolderCount > 0 && depth < 4 && all.length < 300) await read(`/me/mailFolders/${at(folder.id)}/childFolders`, `${one.path}/`, depth + 1);
			}
		};
		await read("/me/mailFolders", "", 0);
		this.names = new Map(all.map(({ id, path }) => [id, path]));
		return all;
	}

	async nameOf(id, signal) {
		if (!this.names?.has(id)) await this.folders(signal);
		return this.names.get(id) ?? "another folder";
	}

	/** A folder by what a room calls it: one of Outlook's own, whatever its language, or its path or name in the list. */
	async folderNamed(name, signal) {
		const asked = name.trim().toLowerCase();
		const known = KNOWN_FOLDERS[asked];
		const own = known && await this.place(known, signal);
		if (own) return { id: own, path: await this.nameOf(own, signal) };
		const all = await this.folders(signal);
		const fits = all.filter((folder) => folder.path.toLowerCase() === asked);
		const found = fits.length ? fits : all.filter((folder) => folder.path.split("/").at(-1).toLowerCase() === asked);
		if (found.length === 1) return found[0];
		if (found.length > 1) throw new PlainError(`There is more than one folder "${oneLine(name, 80)}": ${found.slice(0, 5).map((folder) => folder.path).join(", ")}. Name one by its whole path.`);
		throw new PlainError(`There is no folder "${oneLine(name, 80)}". list_folders names them all.`);
	}

	async message(id, { more = "", signal } = {}) {
		try {
			return await this.account.get(`/me/messages/${at(id)}`, { $select: `${HEAD}${more}` }, { signal, headers: LASTING_IDS });
		} catch (error) {
			if (error instanceof MicrosoftTrouble && (error.status === 404 || error.status === 400)) throw new PlainError("There is no mail with that id any more. Search again and use an id from there.");
			throw error;
		}
	}

	/** What is attached, without the bytes. */
	async attachments(id, signal) {
		const { items } = await this.account.list(`/me/messages/${at(id)}/attachments`, { $select: "id,name,contentType,size,isInline" }, { signal, headers: LASTING_IDS, most: 100 });
		return items.map((one) => ({ id: one.id, name: oneLine(one.name ?? "", 300) || "file", size: one.size ?? 0, inline: one.isInline === true, kind: String(one["@odata.type"] ?? "").replace("#microsoft.graph.", "") }));
	}
}
const KNOWN_FOLDERS = { inbox: "inbox", sent: "sentitems", drafts: "drafts", archive: "archive", trash: "deleteditems", spam: "junkemail" };

// ── Looking ─────────────────────────────────────────────────────────────────

/** A day given as 2026-03-01 is that day here, not at Greenwich. */
function readDay(value, name) {
	const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
	const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
	if (Number.isNaN(date.getTime()) || (day && date.getDate() !== Number(day[3]))) throw new PlainError(`"${oneLine(value, 40)}" in ${name} isn't a date. Write it like 2026-03-01.`);
	return date;
}

/** Every word has to be there; words in quotes stay together. What Outlook's search reads as an order of its own is left out. */
const searchWords = (text) => [...String(text ?? "").matchAll(/"([^"]+)"|(\S+)/g)].map((match) => (match[1] ?? match[2]).replace(/[\u0000-\u001f"\\():<>=*]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 8);
const inQuotes = (word) => `\\"${word}\\"`;

async function searchMail(box, args, signal) {
	const limit = args.limit ?? 20;
	const since = args.since ? readDay(args.since, "since") : undefined;
	const before = args.before ? readDay(args.before, "before") : undefined;
	if (since && before && since >= before) throw new PlainError("Nothing can be from after `since` and before `before`: the first has to be the earlier day.");
	const folder = args.folder ? await box.folderNamed(args.folder, signal) : undefined;
	const words = [
		...searchWords(args.text).map(inQuotes),
		...["from", "subject"].flatMap((key) => searchWords(args[key]).map((word) => `${key}:${inQuotes(word)}`)),
		...searchWords(args.to).map((word) => `(to:${inQuotes(word)} OR cc:${inQuotes(word)} OR bcc:${inQuotes(word)})`),
	];
	const query = { $select: HEAD, $top: Math.min(100, Math.max(25, limit * 2)) };
	if (words.length) {
		// The days are compared here as well: Outlook's search counts them at Greenwich.
		const iso = (date, more) => new Date(date.getTime() + more).toISOString().slice(0, 10);
		query.$search = `"${[...words, ...(since ? [`received>=${iso(since, -DAY)}`] : []), ...(before ? [`received<=${iso(before, DAY)}`] : [])].join(" AND ")}"`;
	} else {
		const from = since ?? new Date(0);
		query.$filter = [`receivedDateTime ge ${from.toISOString()}`, ...(before ? [`receivedDateTime lt ${before.toISOString()}`] : []), ...(args.unread === undefined ? [] : [`isRead eq ${!args.unread}`])].join(" and ");
		query.$orderby = "receivedDateTime desc";
	}
	const left = folder ? [] : (await Promise.all([box.place("deleteditems", signal), box.place("junkemail", signal)])).filter(Boolean);
	const fits = (raw) => {
		const message = describe(raw);
		if (!folder && (message.draft || left.includes(message.folder))) return false;
		if (since && message.when < since) return false;
		if (before && message.when >= before) return false;
		return args.unread === undefined || message.unread === args.unread;
	};
	const kept = [];
	const { more } = await box.account.list(folder ? `/me/mailFolders/${at(folder.id)}/messages` : "/me/messages", query, {
		signal, headers: LASTING_IDS, most: 1000, pages: 6,
		until: (raw) => { if (fits(raw)) kept.push(describe(raw)); return kept.length > limit && !words.length; },
	});
	kept.sort((a, b) => b.when - a.when);
	const shown = kept.slice(0, limit);
	const where = folder ? ` in ${folder.path}` : "";
	const lines = [];
	if (!shown.length) lines.push(`No mail fits that${where}.`);
	else {
		await Promise.all([...new Set(shown.map((message) => message.folder))].slice(0, 1).map((id) => box.nameOf(id, signal)));
		const rows = [];
		for (const [index, message] of shown.entries()) rows.push([
			`${index + 1}. "${message.subject}" from ${sayPerson(message.from)}`,
			`   id: ${message.id}`,
			`   ${sayWhen(message.when)}; to ${sayPeople(message.to, 3) || "nobody named"}; in ${await box.nameOf(message.folder, signal)}${message.unread ? "; not opened yet" : ""}${message.draft ? "; a draft" : ""}${message.attached ? "; with files" : ""}`,
		].join("\n"));
		lines.push(kept.length > shown.length || more ? `These are the newest ${shown.length} that fit${where}. Narrow the search to see others.` : `${count(shown.length, "message")} ${shown.length === 1 ? "fits" : "fit"}${where}, newest first.`, wrapForeign(rows.join("\n")));
	}
	if (!folder) lines.push("Trash, spam and drafts weren't searched. Name one in `folder` to look there.");
	return lines.join("\n\n");
}

const heads = (message) => [
	`From: ${sayPerson(message.from)}`,
	message.replyTo.some((one) => sameAddress(one.address) !== sameAddress(message.from?.address)) ? `Answers go to: ${sayPeople(message.replyTo)}` : "",
	`To: ${sayPeople(message.to, 15) || "(nobody named)"}`,
	message.cc.length ? `Cc: ${sayPeople(message.cc, 15)}` : "",
	message.bcc.length ? `Bcc: ${sayPeople(message.bcc, 15)}` : "",
];

async function readMail(box, { id, from_character: start = 0 }, signal) {
	const raw = await box.message(id, { more: ",bccRecipients,body", signal });
	const message = describe(raw);
	const text = textOf(raw.body, { told: true });
	const all = message.attached ? await box.attachments(message.id, signal) : [];
	const [files, pictures] = [all.filter((file) => !file.inline), all.filter((file) => file.inline)];
	if (start && start >= text.length) throw new PlainError(`This mail's text ends at character ${text.length}.`);
	let end = Math.min(text.length, start + PAGE);
	// A page never ends in the middle of one character.
	if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end -= 1;
	const part = `${[
		`Subject: ${message.subject}`,
		...heads(message),
		`Date: ${sayWhen(message.when)}`,
		`Folder: ${await box.nameOf(message.folder, signal)}`,
		files.length ? `Attached: ${files.slice(0, 30).map((file) => `${oneLine(file.name, 120)} (${saySize(file.size)})`).join(", ")}${files.length > 30 ? ` and ${files.length - 30} more` : ""}` : "",
		pictures.length ? `It shows ${count(pictures.length, "picture")} in the text: ${pictures.slice(0, 10).map((file) => oneLine(file.name, 80)).join(", ")}.` : "",
	].filter(Boolean).join("\n")}\n\n${start ? `[continued from character ${start}]\n` : ""}${text.slice(start, end) || "(This mail has no text.)"}`;
	const lines = [`id: ${message.id}${message.unread ? ", not opened yet (reading it here doesn't change that)" : ""}`, wrapForeign(part)];
	if (message.invitation) lines.push("This is an invitation to an event. It stands in the person's calendar too: open_invitations lists it there, and answer_invitation answers it when the person says what.");
	if (files.length || pictures.length) lines.push("What is attached isn't read yet: save_attachments with this id opens it.");
	if (end < text.length) lines.push(`Cut here: ${text.length - end} of ${text.length} characters are left. To read on, call read_mail with this id and from_character ${end}.`);
	return lines.join("\n\n");
}

async function readConversation(box, { id }, signal) {
	const first = await box.message(id, { signal });
	const { items, more } = await box.account.list("/me/messages", { $filter: `conversationId eq '${String(first.conversationId).replaceAll("'", "''")}'`, $select: `${HEAD},uniqueBody`, $top: 25 }, { signal, headers: LASTING_IDS, most: 60 });
	const left = [await box.place("deleteditems", signal), await box.place("junkemail", signal)];
	const messages = items.filter((raw) => raw.id === first.id || (!raw.isDraft && !left.includes(raw.parentFolderId))).map((raw) => ({ raw, message: describe(raw) })).sort((a, b) => a.message.when - b.message.when);
	// Newest first while there is room, because the end of a conversation is what it has come to.
	let room = PAGE;
	const shown = [];
	for (const { raw, message } of [...messages].reverse()) {
		if (room < 300 && shown.length) break;
		const text = textOf(raw.uniqueBody, { quotes: isForward(message.subject) });
		const words = addedWords(message.subject, text);
		const most = Math.min(Math.max(1500, Math.floor(room / 2)), room);
		const body = words.length > most ? `${words.slice(0, most)}\n[Cut here. read_mail with its id gives the whole mail.]` : words || "(no text)";
		room -= body.length;
		const by = box.isOwn(message.from?.address) ? `${sayPerson(message.from)} (the person you work for)` : sayPerson(message.from);
		shown.unshift([`== ${sayWhen(message.when)}, from ${by} to ${sayPeople([...message.to, ...message.cc], 6) || "nobody named"}`, `id: ${message.id}`, `Subject: ${message.subject}`, message.attached ? "It has files: read_mail names them." : "", body].filter(Boolean).join("\n"));
	}
	return [
		`${more ? "At least " : ""}${count(messages.length, "message")} in this conversation, oldest first. Text that only repeats an earlier mail is left out.${messages.length > shown.length ? ` The ${count(messages.length - shown.length, "oldest one", "oldest ones")} didn't fit.` : ""}`,
		wrapForeign(shown.join("\n\n")),
	].join("\n\n");
}

/** The conversations that wait for the person's answer, by who wrote last and to whom; no AI is asked. */
export async function waitingMail(box, { days, limit }, signal) {
	const now = Date.now();
	const read = (known, from) => box.account.list(`/me/mailFolders/${known}/messages`, { $filter: `receivedDateTime ge ${new Date(from).toISOString()}`, $orderby: "receivedDateTime desc", $select: HEAD, $top: 100 }, { signal, headers: LASTING_IDS, most: 1000 });
	const [inbox, sent, drafts] = await Promise.all([read("inbox", now - days * DAY), read("sentitems", now - days * DAY), read("drafts", now - days * DAY)]);
	const mine = new Map();
	for (const message of sent.items.map(describe)) {
		// A note to oneself answers nobody.
		if (![...message.to, ...message.cc].some((one) => !box.isOwn(one.address)) || AUTOMATIC_SUBJECT.test(message.subject)) continue;
		if (!(mine.get(message.conversation) >= message.when)) mine.set(message.conversation, message.when);
	}
	const written = new Set(drafts.items.map((raw) => raw.conversationId));
	const threads = new Map();
	let automatic = 0, unnamed = 0;
	for (const message of inbox.items.map(describe)) {
		if (box.isOwn(message.from?.address) || message.draft) continue;
		if (NO_REPLY.test(message.from?.address ?? "") || AUTOMATIC_SUBJECT.test(message.subject) || message.answer) automatic += 1;
		else if (!threads.has(message.conversation)) threads.set(message.conversation, { message, earlier: 0 });
		else threads.get(message.conversation).earlier += 1;
	}
	const waiting = [...threads.values()].filter(({ message }) => {
		if (mine.get(message.conversation) >= message.when) return false;
		const named = [...message.to, ...message.cc].some((one) => box.isOwn(one.address));
		if (!named && !mine.has(message.conversation)) unnamed += 1;
		return named || mine.has(message.conversation);
	});
	// Its text and what marks a mailing list cost a request each, so they are read for those that can make it into the list.
	const read40 = waiting.slice(0, Math.max(limit * 2, 40));
	const items = (await Promise.all(read40.map(async (item) => {
		const raw = await box.message(item.message.id, { more: ",uniqueBody,internetMessageHeaders", signal }).catch((error) => { if (error instanceof PlainError) return null; throw error; });
		if (!raw) return null;
		const headers = new Map((raw.internetMessageHeaders ?? []).map(({ name, value }) => [String(name).toLowerCase(), String(value)]));
		if (!mine.has(item.message.conversation) && (headers.has("list-id") || headers.has("list-unsubscribe") || /\b(bulk|list|junk|auto_reply)\b/i.test(headers.get("precedence") ?? "") || /^auto-/i.test(headers.get("auto-submitted") ?? ""))) {
			automatic += 1;
			return null;
		}
		const text = textOf(raw.uniqueBody, { quotes: isForward(raw.subject) });
		const message = describe({ ...raw, "@odata.type": raw["@odata.type"] });
		const copied = !message.to.some((one) => box.isOwn(one.address));
		const wants = whatItWants(`${baseSubject(message.subject)}\n\n${text}`);
		const crowd = message.to.length + message.cc.length > 10;
		return { ...item, ...wants, message, copied, begins: snippet(text), group: copied || (crowd && !wants.asks) ? 2 : wants.asks || wants.deadline || message.invitation || message.flagged ? 0 : 1 };
	}))).filter(Boolean);
	// Three groups, each newest first: a finer order would look arbitrary to a person.
	items.sort((a, b) => a.group - b.group || b.message.when - a.message.when);
	return { shown: items.slice(0, limit), total: items.length + waiting.length - read40.length, now, written, automatic, unnamed, inbox, sent };
}

async function needsAnswer(box, { days = 14, limit = 20 }, signal) {
	const { shown, total, now, written, automatic, unnamed, inbox, sent } = await waitingMail(box, { days, limit }, signal);
	const span = `the last ${count(days, "day")}`;
	const lines = [total ? `${inbox.more ? "At least " : ""}${count(total, "conversation")} from ${span} ${total === 1 ? "waits" : "wait"} for an answer${total > shown.length ? `. The ${shown.length} that matter most are listed` : ""}. Those that ask something or name a deadline come first, those with the person only in copy last.` : `Nothing in the inbox from ${span} is waiting for an answer.`];
	if (shown.length) lines.push(wrapForeign(shown.map((item, index) => {
		const { message } = item;
		const besides = message.to.length + message.cc.length - 1;
		return [
			`${index + 1}. "${message.subject}" from ${sayPerson(message.from)}`,
			`   id: ${message.id}`,
			`   ${sayWhen(message.when, now)}; ${item.copied ? `${box.address} is only in copy` : `to ${box.address}`}${besides > 0 ? ` with ${count(besides, "other person", "other people")}` : ""}${message.unread ? "; not opened yet" : ""}${item.earlier ? `; ${count(item.earlier, "earlier message")} from others in this conversation` : ""}`,
			item.asks && `   Seems to ask: "${item.asks}"`,
			item.deadline && !item.together && `   Names a time or deadline: "${item.deadline}"`,
			item.together && "   The same sentence names a time or deadline.",
			message.invitation && "   It is an invitation to an event.",
			item.begins && item.begins !== item.asks && `   Begins: "${item.begins}"`,
			message.attached && "   It has files.",
			written.has(message.conversation) && "   A draft of an answer is waiting in Drafts.",
		].filter(Boolean).join("\n");
	}).join("\n\n")));
	const notes = [];
	if (automatic) notes.push(`Left out: ${count(automatic, "newsletter, mailing-list or automatic message", "newsletters, mailing-list and automatic messages")}.`);
	if (unnamed) notes.push(`Also left out: ${count(unnamed, "conversation")} that didn't name ${box.address} in To or Cc (a hidden copy, or a group address).`);
	if (inbox.more || sent.more) notes.push("Only the newest messages of that time were looked at. Fewer days give a complete answer.");
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}

async function findPerson(box, { name }, signal) {
	const words = searchWords(name);
	const small = (text) => String(text ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	const asked = small(name).split(/[^\p{L}\p{N}@.]+/u).filter(Boolean);
	if (!words.length || !asked.length) throw new PlainError("Give a name, or a part of one.");
	const look = (known, field) => box.account.list(`/me/mailFolders/${known}/messages`, { $search: `"${words.map((word) => `${field}:${inQuotes(word)}`).join(" AND ")}"`, $select: HEAD, $top: 50 }, { signal, headers: LASTING_IDS, most: 150 }).then(({ items }) => items.map(describe));
	const [out, came] = await Promise.all([look("sentitems", "to"), look("inbox", "from")]);
	const found = new Map();
	const note = (one, message, way) => {
		const key = sameAddress(one?.address);
		if (!key || box.isOwn(one.address) || !asked.every((word) => small(`${one.name} ${one.address}`).includes(word))) return;
		const has = found.get(key) ?? { address: one.address, name: "", to: 0, from: 0, last: {} };
		found.set(key, has);
		has[way] += 1;
		// What the person wrote counts before what others call themselves.
		if ((way === "to" || !has.to) && one.name.length > has.name.length) has.name = one.name;
		if (!(has.last[way] > message.when)) has.last[way] = message.when;
	};
	for (const message of out) for (const one of [...message.to, ...message.cc]) note(one, message, "to");
	for (const message of came) note(message.from, message, "from");
	const known = [...found.values()].filter((one) => one.to).sort((a, b) => b.last.to - a.last.to);
	const strangers = [...found.values()].filter((one) => !one.to).sort((a, b) => b.last.from - a.last.from);
	const times = (number) => (number === 1 ? "once" : number === 2 ? "twice" : `${number} times`);
	const listed = (all, history) => wrapForeign(all.slice(0, 10).map((one, index) => `${index + 1}. ${sayPerson(one)}\n   ${history(one)}`).join("\n"));
	const quoted = `"${oneLine(name, 80)}"`;
	const lines = [];
	if (known.length) lines.push(`${count(known.length, "person", "people")} the person wrote to ${known.length === 1 ? "fits" : "fit"} ${quoted}.`, listed(known, (one) => `the person wrote to it ${times(one.to)}, last on ${sayDay(one.last.to)}`));
	else lines.push(strangers.length ? `Nobody the person wrote to fits ${quoted}.` : `Nobody fits ${quoted} in the mails. Ask the person for the address, and don't guess one.`);
	if (strangers.length) lines.push(`Under this name, but the person never wrote to them. Anybody can put any name on a mail, so before you use one of these, show the person the address and ask whether it is right.`, listed(strangers, (one) => `wrote to the person, last on ${sayDay(one.last.from)}`));
	if (known.length > 1) lines.push("More than one address fits. If the person's words don't say which, ask them.");
	return lines.join("\n\n");
}

async function listFolders(box, _args, signal) {
	const uses = new Map(await Promise.all(Object.entries({ inbox: "incoming mail", sentitems: "sent mail", drafts: "drafts", archive: "archive", deleteditems: "trash", junkemail: "spam" }).map(async ([known, use]) => [await box.place(known, signal), use])));
	const all = await box.folders(signal);
	return `${count(all.length, "folder")}.\n${wrapForeign(all.map((folder) => `- ${folder.path}${uses.has(folder.id) ? ` (${uses.get(folder.id)})` : ""}: ${count(folder.total, "message")}, ${folder.unread} not opened`).join("\n"))}`;
}

async function saveAttachments(box, { id, names, into }, signal) {
	if (!into) throw new PlainError("Attachments can't be opened from here.");
	const message = describe(await box.message(id, { signal }));
	const all = await box.attachments(message.id, signal);
	const files = all.filter((file) => !file.inline), pictures = all.filter((file) => file.inline);
	const wanted = names?.map(plain);
	const list = wanted ? all.filter((file) => wanted.includes(plain(file.name))) : files.length ? files : pictures;
	const missing = wanted ? names.filter((name) => !list.some((file) => plain(file.name) === plain(name))) : [];
	const say = (some) => wrapForeign(some.map((file) => `- ${oneLine(file.name, 200)} (${saySize(file.size)})`).join("\n"));
	if (missing.length) throw new PlainError(`This mail has no attachment ${missing.slice(0, 5).map((name) => `"${oneLine(name, 120)}"`).join(", ")}. ${all.length ? `It has:\n${say(all.slice(0, 50))}` : "It has none."}`);
	if (!list.length) throw new PlainError("Nothing is attached to this mail.");
	if (list.length > MOST_FILES) throw new PlainError(`This mail has ${list.length} attachments, and at most ${MOST_FILES} can be opened at once. Name the ones you need in \`names\`:\n${say(list.slice(0, 50))}`);
	const { saved, left } = await putFiles(into, list.map((file) => ({
		...file,
		...(file.kind === "referenceAttachment" ? { cannot: "it is only a link to a file in OneDrive or SharePoint" } : {}),
		name: file.kind === "itemAttachment" && !/\.eml$/i.test(file.name) ? `${file.name}.eml` : file.name,
		read: () => box.account.bytes(`/me/messages/${at(message.id)}/attachments/${at(file.id)}/$value`, { signal, headers: LASTING_IDS, most: ONE_FILE }),
	})));
	const about = wrapForeign([
		`From the mail "${message.subject}" by ${sayPerson(message.from)}:`,
		...saved.map((file) => `- ${file.name} (${saySize(file.size)})`),
		...left.map((file) => `- ${oneLine(file.name, 200)} (${saySize(file.size)}): not opened, ${file.why}`),
	].join("\n"));
	if (!saved.length) throw new PlainError(`Nothing could be opened.\n${about}`);
	const others = names || !files.length ? [] : pictures;
	return { text: `${about}${others.length ? `\n${count(others.length, "picture")} in the text ${others.length === 1 ? "was" : "were"} left out: often only a logo. To open one, name it: ${wrapForeign(others.slice(0, 20).map((file) => oneLine(file.name, 120)).join(", "))}` : ""}`, meta: { [FILES_SAVED]: saved } };
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** The mail this one answers. Its subject has to be the approved one: an id alone tells the person nothing. */
async function findAnswered(box, id, subject, signal) {
	const raw = await box.message(id, { more: ",uniqueBody", signal });
	const original = { ...describe(raw), text: textOf(raw.uniqueBody, { quotes: isForward(raw.subject) }) };
	if (baseSubject(original.subject).toLowerCase() !== baseSubject(subject).toLowerCase() && !(original.subject === "(no subject)" && /^(re:?|\(no subject\)|)$/i.test(subject.trim()))) {
		throw new PlainError(`The subject "${oneLine(subject, 120)}" doesn't fit the mail that answers_id points to. Keep that mail's subject, or leave answers_id out to start a new conversation. It is this one:\n${wrapForeign(`"${oneLine(original.subject, 120)}" from ${sayPerson(original.from)}`)}`);
	}
	return original;
}

/** The draft a call means. Only one in Drafts counts: on the card it is called a draft, and any other mail would go to the trash under that name. */
async function findDraft(box, { id, subject, files = [] }, signal) {
	const raw = await box.message(id, { more: ",body", signal });
	const draft = { ...describe(raw), text: textOf(raw.body) };
	if (!draft.draft) throw new PlainError("That mail isn't in Drafts. Only a draft can be changed or sent this way; look with search_mail in the folder drafts.");
	const all = await box.attachments(draft.id, signal);
	const there = all.filter((file) => !file.inline);
	if (plain(draft.subject) !== plain(subject || "(no subject)") || there.length !== files.length || !there.every((file) => files.some((name) => plain(name) === plain(file.name)))) {
		throw new PlainError(`Nothing was changed: \`draft\` has to name the draft's subject and every file in it. It is this one:\n${wrapForeign(`"${draft.subject}" to ${sayPeople(draft.to, 5) || "nobody yet"}${there.length ? `\nfiles: ${there.map((file) => oneLine(file.name, 300)).join(" | ")}` : "\nno files"}`)}`);
	}
	if (all.some((file) => file.inline || file.kind !== "fileAttachment")) throw new PlainError("This draft has pictures in its text, another mail or a link to a file in it, which would be lost here. The person can finish it in Outlook.");
	return { ...draft, files: there };
}

/** An address alone doesn't say which Jonas it is: the name the person last wrote to there, and when, or that they never did. */
async function writtenBefore(box, to, signal) {
	const told = [];
	for (const { address } of to) {
		const { items } = await box.account.list("/me/mailFolders/sentitems/messages", { $search: `"to:${inQuotes(searchWords(address).join(" "))}"`, $select: HEAD, $top: 10 }, { signal, headers: LASTING_IDS, most: 10, pages: 1 });
		const mails = items.map(describe).flatMap((mail) => mail.to.filter((one) => sameAddress(one.address) === sameAddress(address)).map((one) => ({ name: one.name, when: mail.when }))).sort((a, b) => b.when - a.when);
		const name = mails.find((mail) => mail.name && !mail.name.includes("@"))?.name;
		if (mails.length) told.push(`${name ? `${oneLine(name, 80)}, ` : to.length > 1 ? `${address}, ` : ""}last on ${sayDay(mails[0].when)}`);
		else if (!items.length) told.push(`never to ${address}`);
	}
	return told.join("; ");
}

/** For the question: an answer can't be judged without the mail it answers, nor a changed draft without its old words. What can't be read holds nothing up. */
async function tellWhatWas(box, message, original, draft, signal) {
	if (!isRehearsal(signal)) return;
	const told = {};
	try {
		if (original) {
			const gets = new Set([box.address, ...[...message.to, ...message.cc, ...message.bcc].map((one) => one.address)].map(sameAddress));
			const missed = [...original.to, ...original.cc].filter((one) => one.address && !gets.has(sameAddress(one.address)));
			told.answers = `${sayPerson(original.from)}, ${sayWhen(original.when)}`;
			if (missed.length) told.leftOut = sayPeople(missed);
			if (original.from?.address && !box.isOwn(original.from.address) && ![original.from, ...original.replyTo].some((one) => one?.address && gets.has(sameAddress(one.address)))) told.otherOne = sayPerson(original.from);
			told.wrote = addedWords(original.subject, original.text);
		} else if (message.to.length > 0 && message.to.length <= TOLD_OF) told.before = await writtenBefore(box, message.to, signal);
		if (draft) told.draftWas = addedWords(draft.subject, draft.text);
	} catch (error) {
		if (signal?.aborted) throw error;
	}
	tellBeforeAsking(signal, told);
}

const recipients = (list) => list.map(({ name, address }) => ({ emailAddress: { address, ...(name ? { name } : {}) } }));
const letterOf = (message) => ({ subject: message.subject, body: { contentType: "text", content: message.text }, toRecipients: recipients(message.to), ccRecipients: recipients(message.cc), bccRecipients: recipients(message.bcc) });
const packed = (file) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: file.filename, contentBytes: file.content.toString("base64") });
const sizeOf = (files) => files.reduce((sum, file) => sum + file.content.length, 0);

async function attach(box, id, files, signal) {
	for (const file of files) {
		if (file.content.length <= IN_ONE_GO) await box.account.change("POST", `/me/messages/${at(id)}/attachments`, packed(file), { signal, headers: LASTING_IDS });
		else {
			const { uploadUrl } = await box.account.change("POST", `/me/messages/${at(id)}/attachments/createUploadSession`, { AttachmentItem: { attachmentType: "file", name: file.filename, size: file.content.length } }, { signal, headers: LASTING_IDS });
			await box.account.upload(uploadUrl, file.content, { signal });
		}
	}
}

/** A mail in Drafts with exactly these words, people and files, and nothing else. Taken away again where that doesn't work out. */
async function writeDraft(box, message, original, files, signal, from) {
	const made = original ? await box.account.change("POST", `/me/messages/${at(original.id)}/createReply`, {}, { signal, headers: LASTING_IDS })
		: from ? await box.account.change("POST", `/me/messages/${at(from.id)}/copy`, { destinationId: "drafts" }, { signal, headers: LASTING_IDS })
			: await box.account.change("POST", "/me/messages", letterOf(message), { signal, headers: LASTING_IDS });
	if (!made.id) throw new PlainError("Microsoft didn't say which draft it made. Nothing was sent; look in Drafts.");
	try {
		if (original || from) await box.account.change("PATCH", `/me/messages/${at(made.id)}`, letterOf(message), { signal, headers: LASTING_IDS });
		// Outlook takes pictures and the like of the answered mail along, which nobody was shown.
		if (original) for (const file of await box.attachments(made.id, signal)) await box.account.change("DELETE", `/me/messages/${at(made.id)}/attachments/${at(file.id)}`, undefined, { signal, headers: LASTING_IDS });
		await attach(box, made.id, files, signal);
		return made.id;
	} catch (error) {
		await box.account.change("DELETE", `/me/messages/${at(made.id)}`, undefined, { headers: LASTING_IDS, ms: 10_000 }).catch(() => undefined);
		throw error instanceof MicrosoftTrouble ? new MicrosoftTrouble(error.why, `Nothing was sent or saved. ${error.detail.startsWith("The connection") ? "Microsoft can't be reached right now." : error.detail}`) : error;
	}
}

const withFiles = (files) => (files.length ? ` with ${files.map((file) => file.filename).join(", ")}` : "");
const names = (list) => list.map((one) => (one.name ? `${one.name} <${one.address}>` : one.address)).join(", ");

/** Puts the old draft into the trash, once the new one is there or the mail is out. Never a failure by then: it says what is left to do. */
async function putDraftAway(box, draft) {
	return box.account.change("POST", `/me/messages/${at(draft.id)}/move`, { destinationId: "deleteditems" }, { headers: LASTING_IDS }).then(() => "The old draft is in the trash.", () => "The old draft couldn't be moved to the trash, so it is still in Drafts.");
}

/** What went to these people since the question was asked, beside what the person was told of already (mail-since.mjs says the same of a mail server). */
async function writtenSince(box, to, meta, signal) {
	const asked = meta?.[WRITTEN_SINCE];
	if (!asked || !Number.isFinite(asked.since)) return null;
	const known = Array.isArray(asked.known) ? asked.known.filter((one) => Number.isFinite(one?.at) && typeof one.subject === "string") : [];
	const asks = new Map(to.map(({ address }) => [sameAddress(address), address.toLowerCase()]));
	try {
		const { items } = await box.account.list("/me/mailFolders/sentitems/messages", { $filter: `receivedDateTime gt ${new Date(asked.since).toISOString()}`, $orderby: "receivedDateTime desc", $select: `${HEAD},uniqueBody`, $top: 20 }, { signal: AbortSignal.any([signal, AbortSignal.timeout(LOOK_MS)]), headers: LASTING_IDS, most: 20, pages: 1 });
		const written = items.flatMap((raw) => {
			const message = describe(raw);
			if (known.some((one) => Math.abs(one.at - message.when.getTime()) < 10 * 60_000 && oneLine(one.subject, 250) === message.subject)) return [];
			const reached = [...message.to, ...message.cc].flatMap((one) => asks.get(sameAddress(one.address)) ?? []);
			return reached.length ? [{ at: message.when.getTime(), to: [...new Set(reached)], subject: message.subject, text: snippet(textOf(raw.uniqueBody, { quotes: false })) }] : [];
		});
		return written.length ? written.slice(0, 3) : null;
	} catch {
		// The person has said yes, and a look that fails is no reason to refuse them.
		return null;
	}
}

async function sendMail(box, args, signal, meta) {
	const message = readMessage(args);
	const files = await filesToSend(args);
	const draft = args.draft && await findDraft(box, args.draft, signal);
	if (draft?.files.length && !args.files) throw new PlainError("Nothing was sent. This draft has files, and the person looks at them before they go: open them with save_attachments and give them in `files`. If they shall not go along, give an empty list there.");
	const written = await writtenSince(box, message.to, meta, signal);
	if (written) throw Object.assign(new PlainError("Nothing was sent. The same person was written to since this was asked about."), { meta: { [WRITTEN_SINCE]: written } });
	const original = args.answers_id ? await findAnswered(box, args.answers_id, message.subject, signal) : undefined;
	await tellWhatWas(box, message, original, undefined, signal);
	if (!original && sizeOf(files) <= IN_ONE_GO) {
		await box.account.change("POST", "/me/sendMail", { message: { ...letterOf(message), ...(files.length ? { attachments: files.map(packed) } : {}) }, saveToSentItems: true }, { signal });
	} else {
		const id = await writeDraft(box, message, original, files, signal);
		try {
			await box.account.change("POST", `/me/messages/${at(id)}/send`, undefined, { signal, headers: LASTING_IDS });
		} catch (error) {
			if (!(error instanceof MicrosoftTrouble) || /may or may not/.test(error.detail)) throw error;
			await box.account.change("DELETE", `/me/messages/${at(id)}`, undefined, { headers: LASTING_IDS, ms: 10_000 }).catch(() => undefined);
			throw new MicrosoftTrouble(error.why, `Nothing was sent. ${error.detail}`);
		}
	}
	const everyone = [...message.to, ...message.cc, ...message.bcc].map((one) => one.address);
	return `Sent "${message.subject}" to ${everyone.join(", ")}${withFiles(files)}. A copy is in Sent.${draft ? ` ${await putDraftAway(box, draft)}` : ""}`;
}

async function saveDraft(box, args, signal) {
	const message = readMessage(args, { draft: true });
	const files = await filesToSend(args);
	const draft = args.draft && await findDraft(box, args.draft, signal);
	const original = args.answers_id ? await findAnswered(box, args.answers_id, message.subject, signal) : undefined;
	if (original && draft?.files.length) throw new PlainError("Nothing was changed. This draft has files, which stay in it only without answers_id: it is in its conversation already, so leave answers_id out.");
	await tellWhatWas(box, message, original, draft, signal);
	const id = await writeDraft(box, message, original, files, signal, original ? undefined : draft);
	const everyone = [...message.to, ...message.cc, ...message.bcc];
	return `Saved as a draft: "${message.subject || "(no subject)"}"${everyone.length ? ` to ${names(everyone)}` : ""}${withFiles(files)}. Nothing was sent.${draft ? ` ${await putDraftAway(box, draft)}` : ""}\nid: ${id}`;
}

async function organiseMail(box, { action, folder: wanted, new_folder: isNew, messages }, signal) {
	const moves = action === "move_to_folder";
	if (moves && !wanted?.trim()) throw new PlainError("Which folder? Give its name in `folder`.");
	if (!moves && (wanted || isNew)) throw new PlainError("`folder` only goes with the action move_to_folder.");
	const name = wanted?.trim();
	if (isNew) {
		if (name.length > 100 || oneLine(name, 200) !== name || DISGUISE.test(name) || /[/\\]/.test(name)) throw new PlainError(`A folder can't be called "${oneLine(name, 100)}". Use a short plain name.`);
		if ((await box.folders(signal)).some((one) => one.path.toLowerCase() === name.toLowerCase())) throw new PlainError(`There is a folder "${name}" already. Leave new_folder out to use it.`);
	}
	const known = action === "archive" ? "archive" : action === "move_to_trash" ? "deleteditems" : null;
	const target = moves && !isNew ? await box.folderNamed(name, signal) : known ? { id: await box.place(known, signal), path: known === "archive" ? "the archive" : "the trash" } : null;
	if (known && !target.id) throw new PlainError(`This account has no ${known === "archive" ? "archive" : "trash"} folder. Name another one with move_to_folder.`);
	// Everything is checked before anything is touched, so a wrong id can't leave the work half done.
	const list = [], already = [], wrong = [];
	for (const one of messages) {
		const message = describe(await box.message(one.id, { signal }));
		if (list.concat(already).some((other) => other.id === message.id)) continue;
		if (!wordsFit(message, one)) wrong.push(`${oneLine(one.id, 120)} was given as "${oneLine(one.subject, 100)}" from ${oneLine(one.from, 100)}, but it is "${oneLine(message.subject, 100)}" from ${sayPerson(message.from)}.`);
		else (target && message.folder === target.id ? already : list).push(message);
	}
	if (wrong.length) throw new PlainError(`Nothing was changed, because the ids don't fit the messages named:\n${wrapForeign(wrong.join("\n"))}`);
	const place = isNew ? { id: (await box.account.change("POST", "/me/mailFolders", { displayName: name }, { signal, headers: LASTING_IDS })).id, path: name } : target;
	if (isNew) box.names = null;
	const failed = [];
	for (const message of list) {
		try {
			if (place) await box.account.change("POST", `/me/messages/${at(message.id)}/move`, { destinationId: place.id }, { signal, headers: LASTING_IDS });
			else await box.account.change("PATCH", `/me/messages/${at(message.id)}`, { isRead: action === "mark_read" }, { signal, headers: LASTING_IDS });
		} catch (error) {
			if (!(error instanceof MicrosoftTrouble)) throw error;
			failed.push({ message, detail: error.detail });
		}
	}
	const done = list.length - failed.length;
	const lines = [];
	if (done) lines.push(`${count(done, "message")} ${place ? `moved to ${place.path}${known === "deleteditems" ? " and can be taken out of there again" : ""}` : action === "mark_read" ? "marked as read" : "marked as not read"}.`);
	if (isNew) lines.push(`The folder ${name} is new.`);
	if (already.length) lines.push(`${count(already.length, "message")} ${already.length === 1 ? "was" : "were"} already in ${place.path}.`);
	if (failed.length) {
		const text = `This didn't work for ${failed.map(({ message }) => `"${oneLine(message.subject, 80)}"`).join(", ")}: ${failed[0].detail}`;
		if (!done) throw new PlainError(text);
		lines.push(text);
	}
	return lines.join("\n") || "Nothing had to be changed.";
}

/** What our own mail program offers, but for invitations: those stand in the Outlook calendar itself. */
const RUNS = { needs_answer: needsAnswer, search_mail: searchMail, read_mail: readMail, save_attachments: saveAttachments, read_conversation: readConversation, find_person: findPerson, list_folders: listFolders, send_mail: sendMail, save_draft: saveDraft, organise_mail: organiseMail };
/** What reads differently here: no labels, and no address book. */
const OTHERWISE = {
	find_person: { description: "Finds who a name belongs to among the people the person had mail with. Use it before you write to or invite somebody the person only named, and never guess an address." },
	organise_mail: {
		description: "Archives mails, marks them as read or not read, and moves them to the trash or another folder. Nothing is deleted for good. Each message needs its id together with its sender and subject as the other tools showed them: the person decides by those, and nothing happens when they don't fit the id.",
		schema: (schema) => schema.extend({ action: z.enum(["archive", "mark_read", "mark_unread", "move_to_trash", "move_to_folder"]), folder: z.string().min(1).max(500).optional().describe("With move_to_folder: the folder. One that list_folders shows, unless new_folder is true.") }),
	},
};
export const OUTLOOK_TOOLS = MAIL_TOOLS.filter(({ name }) => Object.hasOwn(RUNS, name)).map((tool) => {
	const { schema, ...words } = OTHERWISE[tool.name] ?? {};
	return { ...tool, ...words, ...(schema ? { schema: schema(tool.schema) } : {}), run: RUNS[tool.name] };
});
