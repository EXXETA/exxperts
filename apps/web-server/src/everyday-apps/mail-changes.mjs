// The tools that send, save and tidy. The person approved the words of the
// call, so each one first makes sure that those words are what will happen.
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { Cancelled } from "./mail-connection.mjs";
import { filesOfDraft, findDraft, putDraftAway } from "./mail-drafts.mjs";
import { filesToSend, ONE_FILE } from "./mail-files.mjs";
import { describe, findMessage, HEAD_QUERY, makeId, OwnAddresses, readText, sameAddress } from "./mail-message.mjs";
import { explainFailure, failureSentence, NOT_REACHED, PlainError } from "./mail-settings.mjs";
import { writtenSince, WroteMeanwhile } from "./mail-since.mjs";
import { readMessage, wordsFit } from "./mail-rules.mjs";
import { DISGUISE } from "./recipient.mjs";
import { isRehearsal, tellBeforeAsking } from "./rehearsal.mjs";
import { addedWords, baseSubject, count, oneLine, sayDay, sayPeople, sayPerson, sayWhen, wrapForeign } from "./mail-text.mjs";

/** The mail this one answers. Its subject has to be the approved one: an id alone tells the person nothing. */
async function findAnswered(session, id, subject) {
	const original = await findMessage(session, id, isRehearsal(session.signal) ? { query: { bodyStructure: true } } : {});
	if (baseSubject(original.subject).toLowerCase() !== baseSubject(subject).toLowerCase() && !(original.subject === "(no subject)" && /^(re:?|\(no subject\)|)$/i.test(subject.trim()))) {
		throw new PlainError(`The subject "${oneLine(subject, 120)}" doesn't fit the mail that answers_id points to. Keep that mail's subject, or leave answers_id out to start a new conversation. It is this one:\n${wrapForeign(`"${oneLine(original.subject, 120)}" from ${sayPerson(original.from)}`)}`);
	}
	return original;
}

/** Told for so many people at most: more of them are a list the person knows. */
const TOLD_OF = 3;

/** An address alone doesn't say which Jonas it is: the name the person last wrote to there, and when, or that they never did. */
async function writtenBefore(session, people) {
	const sent = await session.folderFor("sent");
	const mailbox = sent && (await session.open(sent.path));
	if (!mailbox?.exists) return "";
	const told = [];
	for (const { address } of people) {
		const found = await session.search({ to: address });
		if (!found) return "";
		const heads = found.length ? await session.fetch(found.sort((a, b) => b - a).slice(0, 5), HEAD_QUERY) : [];
		// A server's search finds parts of an address too.
		const mails = heads.map((one) => describe(one, mailbox)).flatMap((mail) => mail.to.filter((one) => sameAddress(one.address) === sameAddress(address)).map((one) => ({ name: one.name, when: mail.when }))).sort((a, b) => b.when - a.when);
		const name = mails.find((mail) => mail.name)?.name;
		if (mails.length) told.push(`${name ? `${oneLine(name, 80)}, ` : ""}${people.length > 1 && !name ? `${address}, ` : ""}last on ${sayDay(mails[0].when)}`);
		else if (!found.length) told.push(`never to ${address}`);
	}
	return told.join("; ");
}

/** For the question: an answer can't be judged without the mail it answers, nor a changed draft without its old words. What can't be read holds nothing up. */
async function tellWhatWas(session, message, original, draft) {
	if (!isRehearsal(session.signal)) return;
	const told = {};
	const wordsOf = async (mail) => {
		await session.open(mail.folder);
		const { words } = await readText(session, mail);
		return addedWords(mail.subject, words);
	};
	try {
		if (original) {
			const gets = new Set([session.settings.address, ...message.to, ...message.cc, ...message.bcc].map((one) => sameAddress(one.address ?? one)));
			const missed = [...original.to, ...original.cc].filter((one) => one.address && !gets.has(sameAddress(one.address)));
			told.answers = `${sayPerson(original.from)}, ${sayWhen(original.when)}`;
			if (missed.length) told.leftOut = sayPeople(missed);
			const wrote = [original.from, ...original.replyTo];
			if (original.from?.address && !new OwnAddresses(session.settings).has(original.from.address) && !wrote.some((one) => one?.address && gets.has(sameAddress(one.address)))) told.otherOne = sayPerson(original.from);
			told.wrote = await wordsOf(original);
		} else if (message.to.length <= TOLD_OF) told.before = await writtenBefore(session, message.to);
		if (draft) told.draftWas = await wordsOf(draft);
	} catch (error) {
		if (session.signal.aborted) throw error;
	}
	tellBeforeAsking(session.signal, told);
}

/** The draft a call goes on with, and the files that go along. A draft's own files stay in it, but never go out unseen: the question can only open those of the room. */
async function withDraft(session, args, { sends = false } = {}) {
	const added = await filesToSend(args);
	if (!args.draft) return { files: added };
	const draft = await findDraft(session, args.draft);
	if (sends && draft.files.length && !args.files) throw new PlainError("Nothing was sent. This draft has files, and the person looks at them before they go: open them with save_attachments and give them in `files`. If they shall not go along, give an empty list there.");
	if (sends) return { draft, files: added };
	const taken = added.reduce((sum, file) => sum + file.content.length, 0);
	// Before the question it is enough that they are there.
	return { draft, files: [...(isRehearsal(session.signal) ? [] : await filesOfDraft(session, draft, ONE_FILE - taken)), ...added] };
}

/** `calendar`: what the guest's or the organizer's calendar reads in the mail (RFC 6047). */
async function compose(settings, message, original, files, calendar, draft) {
	const domain = settings.address.split("@")[1].replace(/[^\w.-]/g, "") || "localhost";
	const messageId = `<${randomUUID()}@${domain}>`;
	const threadIds = original?.messageId ? [...original.parents, original.messageId] : draft?.answers ? draft.parents : [];
	// A long thread keeps its first id and its latest ones: some servers refuse very long headers.
	const answers = original?.messageId ?? draft?.answers;
	const references = threadIds.length > 20 ? [threadIds[0], ...threadIds.slice(-19)] : threadIds;
	const options = {
		from: { name: settings.name, address: settings.address },
		to: message.to,
		cc: message.cc,
		bcc: message.bcc,
		subject: message.subject,
		text: message.text.endsWith("\n") ? message.text : `${message.text}\n`,
		messageId,
		date: new Date(),
		...(answers ? { inReplyTo: answers, references: references.join(" ") } : {}),
		attachments: files,
		...(calendar ? { icalEvent: calendar } : {}),
		// The text is words, never the name of a file or an address to load.
		disableFileAccess: true,
		disableUrlAccess: true,
	};
	const build = (keepBcc, some = {}) => {
		const node = new MailComposer({ ...options, ...some }).compile();
		node.keepBcc = keepBcc;
		return node.build();
	};
	// The copy names only those it went to: who was refused is no one an answer is waited for from.
	const without = (refused) => Object.fromEntries(["to", "cc", "bcc"].map((field) => [field, (message[field] ?? []).filter(({ address }) => !refused.includes(address))]));
	return { messageId, forServer: await build(false), forFolder: (refused = []) => build(true, without(refused)) };
}

async function markAnswered(session, original) {
	if (!original) return;
	await session.open(original.folder, { change: true });
	await session.client.messageFlagsAdd(`${original.uid}`, ["\\Answered"], { uid: true });
}

/** Whether the provider puts what goes through its server into Sent by itself. A second copy would be confusing. */
const keepsSent = (session) => session.isGmail || /(^|\.)(office365|outlook|gmail|googlemail)\.com$/.test(session.settings.smtp.host);

/** `onServerWords` gets what the server answers to each command, which is the only way to know how far a mail got. */
export function smtpTransport(settings, { ms = 25_000, onServerWords } = {}) {
	const { smtp } = settings;
	const quiet = () => {};
	const listen = (entry, words) => {
		if (entry?.tnx === "server") onServerWords(String(words));
	};
	return nodemailer.createTransport({
		host: smtp.host,
		port: smtp.port,
		secure: smtp.security === "tls",
		requireTLS: smtp.security === "starttls",
		ignoreTLS: smtp.security === "none",
		auth: { user: settings.user, pass: settings.password },
		// A server that offers no login would otherwise pass the check and refuse every mail later.
		forceAuth: true,
		// The computer's own name is nobody's business.
		name: "[127.0.0.1]",
		connectionTimeout: Math.min(15_000, ms),
		greetingTimeout: Math.min(15_000, ms),
		socketTimeout: ms,
		dnsTimeout: Math.min(10_000, ms),
		disableFileAccess: true,
		disableUrlAccess: true,
		...(onServerWords ? { transactionLog: true, logger: { trace: quiet, debug: listen, info: quiet, warn: quiet, error: quiet, fatal: quiet } } : {}),
	});
}

const withFiles = (files) => (files.length ? ` with ${files.map((file) => file.filename).join(", ")}` : "");
const names = (list) => list.map((person) => (person.name ? `${person.name} <${person.address}>` : person.address)).join(", ");

/** `meta`: the app's own note on a mail that waited for a yes (mail-since.mjs). */
export async function sendMail(session, args, meta) {
	const { settings } = session;
	const message = readMessage(args);
	const { files, draft } = await withDraft(session, args, { sends: true });
	const written = await writtenSince(session, message.to.map((person) => person.address), meta);
	if (written) throw new WroteMeanwhile(written);
	const original = args.answers_id ? await findAnswered(session, args.answers_id, message.subject) : undefined;
	await tellWhatWas(session, message, original);
	const { said, refused } = await handOver(session, message, original, files, await compose(settings, message, original, files, undefined, draft));
	const text = draft ? `${said} ${await putDraftAway(session, draft)}` : said;
	return refused.length ? { text, meta: { [NOT_REACHED]: refused } } : text;
}

/** An invitation, or the answer to one: a mail whose words and recipients the person saw, with what their calendars read. `answers`: the mail it answers. `follows`: the person's own, which it only joins. */
export async function sendCalendarMail(session, args, calendar, { answers, follows } = {}) {
	const message = readMessage(args);
	return (await handOver(session, message, answers, [], await compose(session.settings, message, answers ?? follows, [], calendar))).said;
}

/** Sends a finished mail, then keeps the copy and marks what it answers. `refused`: who the server didn't take it for. */
async function handOver(session, message, original, files, mail) {
	const { settings } = session;
	const everyone = [...message.to, ...message.cc, ...message.bcc].map((person) => person.address);
	let handedOver = false;
	const transport = smtpTransport(settings, { onServerWords: (words) => { handedOver ||= words.startsWith("354"); } });
	let sent;
	session.beginChange();
	try {
		sent = await transport.sendMail({ raw: mail.forServer, envelope: { from: settings.address, to: [...new Set(everyone)] }, signal: session.signal });
	} catch (error) {
		session.changing = false;
		// Once the text is on its way, a broken connection doesn't tell whether the server took it.
		if (handedOver && !(error?.responseCode >= 400)) throw new PlainError("The connection broke while the mail was being handed over, so it may or may not have been sent. Look in Sent, or ask the recipient, before sending it again.");
		if (error?.code === "EABORT" || session.signal?.aborted) throw new Cancelled("This was stopped before the mail was sent.");
		if (error?.code === "EENVELOPE" || error?.code === "EMESSAGE") throw new PlainError(`Nothing was sent. The mail server refused it: ${explainFailure(error, settings).detail}`);
		throw new PlainError(`Nothing was sent. ${failureSentence(error, settings, "outgoing mail")}`);
	} finally {
		transport.close();
	}

	// From here on the mail is out. Whatever goes wrong now is said, but never as a failure: that would invite sending it twice.
	const lines = [];
	const refused = (sent.rejected ?? []).map((one) => (typeof one === "string" ? one : one.address));
	const reached = everyone.filter((address) => !refused.includes(address));
	lines.push(`Sent "${message.subject}" to ${reached.join(", ")}${withFiles(files)}.`);
	if (refused.length) lines.push(`The mail server refused ${refused.join(", ")}, so it did NOT go there.`);
	try {
		if (!keepsSent(session)) {
			const folder = await session.folderOrNew("sent", "Sent");
			const mailbox = await session.open(folder.path);
			const there = mailbox.exists ? await session.search({ header: { "Message-ID": mail.messageId } }) : [];
			if (!there?.length) await session.client.append(folder.path, await mail.forFolder(refused), ["\\Seen"], new Date());
			lines.push(`A copy is in ${folder.path}.`);
		}
	} catch {
		lines.push("The copy for the Sent folder couldn't be saved.");
	}
	try {
		// Refused for just the person who wrote, the mail they sent still waits.
		const writers = original ? [original.from, ...original.replyTo].flatMap((one) => (one?.address ? [sameAddress(one.address)] : [])) : [];
		const gotIt = (one) => reached.some((address) => sameAddress(address) === one);
		if (!refused.some((address) => writers.includes(sameAddress(address))) || writers.some(gotIt)) await markAnswered(session, original);
	} catch {
		// Only the little arrow in the mail program is missing then.
	}
	return { said: lines.join(" "), refused };
}

export async function saveDraft(session, args) {
	const message = readMessage(args, { draft: true });
	const { files, draft } = await withDraft(session, args);
	const original = args.answers_id ? await findAnswered(session, args.answers_id, message.subject) : undefined;
	const mail = await compose(session.settings, message, original, files, undefined, draft);
	await tellWhatWas(session, message, original, draft);
	session.beginChange();
	const folder = await session.folderOrNew("drafts", "Drafts");
	const saved = await session.client.append(folder.path, await mail.forFolder(), ["\\Draft", "\\Seen"], new Date());
	if (!saved) throw new PlainError("The mail server didn't take the draft.");
	const everyone = [...message.to, ...message.cc, ...message.bcc];
	return `Saved as a draft in ${folder.path}: "${message.subject || "(no subject)"}"${everyone.length ? ` to ${names(everyone)}` : ""}${withFiles(files)}. Nothing was sent.${draft ? ` ${await putDraftAway(session, draft)}` : ""}${saved.uid && saved.uidValidity ? `\nid: ${makeId(folder.path, saved.uidValidity, saved.uid)}` : ""}`;
}

const IN_FOLDER = ["move_to_folder", "add_label", "remove_label"];

/** The folder or label a change names: one that is there, or null for a new one, which is made once the person said yes. */
async function namedPlace(session, { action, folder: wanted, new_folder: isNew }) {
	const label = action !== "move_to_folder", word = label ? "label" : "folder";
	if (label && !session.isGmail) throw new PlainError("Only Gmail has labels. This account sorts mail into folders: use move_to_folder.");
	if (isNew) {
		const name = wanted.trim();
		if (action === "remove_label") throw new PlainError("A new label is on no mail, so it can't be taken off.");
		if (name.length > 100 || oneLine(name, 200) !== name || DISGUISE.test(name) || /^[/.\\#]|[/.\\]$|[*%]/.test(name)) throw new PlainError(`A ${word} can't be called "${oneLine(name, 100)}". Use a short plain name.`);
		if ((await session.folders()).some((one) => one.path.toLowerCase() === name.toLowerCase())) throw new PlainError(`There is a ${word} "${name}" already. Leave new_folder out to use it.`);
		return null;
	}
	const found = await session.folderNamed(wanted);
	// Gmail's inbox, trash and spam are folders of the same list, and putting a mail there does more than label it.
	if (label && (found.specialUse || /^inbox$/i.test(found.path))) throw new PlainError(`"${found.path}" is one of Gmail's own places and no label.`);
	return found;
}

/** The mail as Gmail's list of all mail has it: in the label's own list its server doesn't name that label, so it can't be taken off there. */
async function amongAllMail(session, message) {
	const everything = await session.folderFor("all");
	const mailbox = everything && message.messageId ? await session.open(everything.path) : undefined;
	const [uid] = (mailbox?.exists && await session.search({ header: { "Message-ID": message.messageId } })) || [];
	if (!uid) throw new PlainError(`Nothing was changed. "${oneLine(message.subject, 100)}" can't be found in Gmail's list of all mail, which other programs may be kept out of in Gmail's settings.`);
	return { ...message, uid, folder: everything.path };
}

export async function organiseMail(session, { action, folder: wanted, new_folder: isNew, messages }) {
	if (IN_FOLDER.includes(action) && !wanted?.trim()) throw new PlainError(`Which ${action === "move_to_folder" ? "folder" : "label"}? Give its name in \`folder\`.`);
	if (!IN_FOLDER.includes(action) && (wanted || isNew)) throw new PlainError("`folder` only goes with the actions move_to_folder, add_label and remove_label.");
	const { client } = session;
	const labels = action.endsWith("_label");
	let target = IN_FOLDER.includes(action) ? await namedPlace(session, { action, folder: wanted, new_folder: isNew }) : undefined;
	const already = [];
	// Everything is checked before anything is touched, so a wrong id can't leave the work half done.
	const byFolder = new Map();
	const wrong = [];
	const seen = new Set();
	for (const one of messages) {
		const message = await findMessage(session, one.id);
		if (seen.has(message.id)) continue;
		seen.add(message.id);
		if (!wordsFit(message, one)) {
			wrong.push(`${oneLine(one.id, 120)} was given as "${oneLine(one.subject, 100)}" from ${oneLine(one.from, 100)}, but it is "${oneLine(message.subject, 100)}" from ${sayPerson(message.from)}.`);
			continue;
		}
		if (labels && target && (message.folder === target.path || message.labels.includes(target.path)) === (action === "add_label")) {
			already.push(message);
			continue;
		}
		const at = action === "remove_label" && message.folder === target.path ? await amongAllMail(session, message) : message;
		if (!byFolder.has(at.folder)) byFolder.set(at.folder, []);
		byFolder.get(at.folder).push(at);
	}
	if (wrong.length) throw new PlainError(`Nothing was changed, because the ids don't fit the messages named:\n${wrapForeign(wrong.join("\n"))}`);

	const moving = !action.startsWith("mark_") && !labels;
	session.beginChange();
	if (action === "archive") target = await session.folderFor("archive") ?? await session.folderFor("all") ?? await session.folderOrNew("archive", "Archive");
	else if (action === "move_to_trash") target = await session.folderOrNew("trash", "Trash");
	else if (isNew) target = await session.newFolder(wanted.trim());

	const done = [];
	const failed = [];
	const everything = await session.folderFor("all");
	const inbox = await session.folderFor("inbox");
	if (everything && inbox && (action === "archive" || action === "move_to_folder") && byFolder.has(everything.path)) {
		// The folder of all mail shows a second face of what is in the inbox. Taking a mail out of the inbox has to start there.
		const mailbox = await session.open(inbox.path);
		const list = byFolder.get(everything.path);
		byFolder.set(everything.path, []);
		for (const message of list) {
			const [uid] = (message.messageId && mailbox.exists && await session.search({ header: { "Message-ID": message.messageId } })) || [];
			const path = uid ? inbox.path : everything.path;
			if (!byFolder.has(path)) byFolder.set(path, []);
			if (!byFolder.get(path).some((one) => one.uid === (uid ?? message.uid))) byFolder.get(path).push(uid ? { ...message, uid, folder: path } : message);
		}
		if (!byFolder.get(everything.path).length) byFolder.delete(everything.path);
	}
	const moved = [];
	let leftMarked = false;
	for (const [path, list] of byFolder) {
		if (moving && path === target.path) {
			already.push(...list);
			continue;
		}
		await session.open(path, { change: true });
		const range = list.map((message) => message.uid).sort((a, b) => a - b).join(",");
		if (labels) {
			// At Gmail a copy in a label's folder is the same mail with that label.
			const result = await (action === "add_label" ? client.messageCopy(range, target.path, { uid: true }) : client.messageFlagsRemove(range, [target.path], { uid: true, useLabels: true }));
			(result ? done : failed).push(...list);
			continue;
		}
		if (!moving) {
			const result = await (action === "mark_read" ? client.messageFlagsAdd(range, ["\\Seen"], { uid: true }) : client.messageFlagsRemove(range, ["\\Seen"], { uid: true }));
			(result ? done : failed).push(...list);
			continue;
		}
		const { result, leftMarked: marked } = await session.moveMessages(list.map((message) => message.uid), target.path);
		leftMarked ||= marked;
		(result ? done : failed).push(...list);
		for (const message of result ? list : []) {
			const uid = result.uidMap?.get(message.uid);
			if (uid && result.uidValidity) moved.push(`"${oneLine(message.subject, 80)}" is now ${makeId(target.path, result.uidValidity, uid)}`);
		}
	}
	const what = { archive: `moved to ${target?.path}`, mark_read: "marked as read", mark_unread: "marked as not read", move_to_trash: `moved to ${target?.path} and can be taken out of there again`, move_to_folder: `moved to ${target?.path}`, add_label: `labelled ${target?.path}`, remove_label: `no longer labelled ${target?.path}` }[action];
	const lines = [];
	if (done.length) lines.push(`${count(done.length, "message")} ${what}.`);
	if (isNew) lines.push(`The ${labels ? "label" : "folder"} ${target.path} is new.`);
	if (already.length) lines.push(`${count(already.length, "message")} ${labels ? `${action === "add_label" ? "had" : "didn't have"} the label ${target.path}${action === "add_label" ? " already" : ""}` : `${already.length === 1 ? "was" : "were"} already in ${target.path}`}.`);
	if (leftMarked) lines.push("This mail server can't move mail, so the old copies stay marked as deleted until the person's mail program clears them.");
	if (failed.length) {
		const text = `The mail server refused ${count(failed.length, "message")}: ${failed.map((message) => `"${oneLine(message.subject, 80)}"`).join(", ")}.`;
		if (!done.length) throw new PlainError(`${text} Nothing was changed there.`);
		lines.push(text);
	}
	if (moved.length) lines.push(`Their ids changed:\n${wrapForeign(moved.join("\n"))}`);
	return lines.join("\n");
}
