// Messages as the tools talk about them: ids, people, dates, and the readable text.
import PostalMime from "postal-mime";
import { htmlToText, readHtml, saidOf } from "./mail-html.mjs";
import { PlainError } from "./mail-settings.mjs";
import { cleanText, DAY, idOfMark, isForward, oneLine, ownWords } from "./mail-text.mjs";

/** The headers that tell threads apart and mark mail no person wrote. */
const HEADERS = ["message-id", "in-reply-to", "references", "list-id", "list-unsubscribe", "precedence", "auto-submitted", "x-autoreply", "x-autorespond", "importance"];
/** `labels` is only asked for where the server has them, at Gmail. */
export const HEAD_QUERY = { flags: true, labels: true, internalDate: true, envelope: true, headers: HEADERS };

/** An id names the folder, that folder's numbering and the number in it, so it can never point at another message. */
export const makeId = (folder, validity, uid) => `${encodeURIComponent(folder)}:${validity}:${uid}`;

export function readId(id) {
	const match = /^([^\s:]+):(\d+):(\d+)$/.exec(idOfMark(id) ?? String(id).trim());
	try {
		if (match) return { folder: decodeURIComponent(match[1]), validity: match[2], uid: Number(match[3]) };
	} catch {
		// Falls through to the sentence below.
	}
	throw new PlainError(`"${oneLine(id, 80)}" isn't an id of a message. Use an id as search_mail or needs_answer gave it: what stands behind "id:", such as INBOX:1700000001:1. For a new mail, leave it out.`);
}

function parseHeaders(buffer) {
	const found = new Map();
	for (const line of (buffer?.toString("utf8") ?? "").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
		const colon = line.indexOf(":");
		if (colon < 1) continue;
		const name = line.slice(0, colon).trim().toLowerCase();
		const value = line.slice(colon + 1).trim();
		found.set(name, found.has(name) ? `${found.get(name)} ${value}` : value);
	}
	return found;
}

/** The message ids in a header. Some programs write other words around them. */
export const idsIn = (value) => [...String(value ?? "").matchAll(/<([^<>\s]+)>/g)].map((match) => `<${match[1]}>`);

/**
 * An address in the form that is the same for all its spellings: "anna+shop@" is
 * anna's, and at Gmail so are dots anywhere and the old googlemail.com.
 */
export function sameAddress(address) {
	const [, local = "", domain = ""] = /^(.*)@([^@]*)$/.exec(String(address ?? "").trim().toLowerCase()) ?? [];
	if (!domain) return "";
	const google = domain === "gmail.com" || domain === "googlemail.com";
	const plain = local.replace(/(?!^)\+.*$/, "");
	return google ? `${plain.replace(/\./g, "")}@gmail.com` : `${plain}@${domain}`;
}

/** The addresses that are the person's own. */
export class OwnAddresses {
	#known = new Set();
	#spellings = new Set();
	constructor(settings) {
		for (const one of [settings.address, settings.user]) this.add(one);
	}
	add(address) {
		const same = sameAddress(address);
		if (!same) return;
		this.#known.add(same);
		this.#spellings.add(String(address).trim().toLowerCase());
	}
	has(address) {
		return this.#known.has(sameAddress(address));
	}
	hasAny(people) {
		return (people ?? []).some((person) => this.has(person.address));
	}
	/** Words that find mail from the person in a From header; the few most likely, as each one costs the server time. */
	searches() {
		return [...this.#spellings].slice(0, 6);
	}
}

const asDate = (value) => {
	const date = value instanceof Date ? value : new Date(value ?? Number.NaN);
	return Number.isNaN(date.getTime()) ? undefined : date;
};

/**
 * When a message was written or received. The day it reached the mailbox is the
 * one no sender can set; but a mailbox moved from another provider often has
 * the moving day there, so a much older day written in the mail wins.
 */
function whenOf(fetched) {
	const received = asDate(fetched.internalDate);
	const written = asDate(fetched.envelope?.date);
	if (!received) return written ?? new Date(0);
	// Dates from before mail was common come from devices with an unset clock.
	if (written && received - written > 2 * DAY && written.getUTCFullYear() >= 1990) return written;
	return received;
}

/** Puts what the server sent about a message into the form every tool uses. */
export function describe(fetched, mailbox) {
	const headers = parseHeaders(fetched.headers);
	const envelope = fetched.envelope ?? {};
	const people = (list) => (list ?? []).filter((person) => person.address || person.name);
	const messageId = idsIn(headers.get("message-id") ?? envelope.messageId)[0] ?? "";
	const parents = [...new Set([...idsIn(headers.get("references")), ...idsIn(headers.get("in-reply-to") ?? envelope.inReplyTo)])].filter((id) => id !== messageId);
	return {
		id: makeId(mailbox.path, mailbox.uidValidity, fetched.uid),
		uid: fetched.uid,
		folder: mailbox.path,
		headers,
		messageId,
		parents,
		subject: oneLine(envelope.subject, 250) || "(no subject)",
		from: people(envelope.from)[0] ?? people(envelope.sender)[0],
		replyTo: people(envelope.replyTo),
		to: people(envelope.to),
		cc: people(envelope.cc),
		bcc: people(envelope.bcc),
		when: whenOf(fetched),
		flags: fetched.flags ?? new Set(),
		// Those with a backslash are Gmail's own, such as \Important.
		labels: [...(fetched.labels ?? [])].filter((label) => !label.startsWith("\\")),
		unread: !fetched.flags?.has("\\Seen"),
		structure: fetched.bodyStructure,
	};
}

/** Finds one message by its id, or says plainly why it isn't there. */
export async function findMessage(session, id, { change = false, query = {} } = {}) {
	const where = readId(id);
	const folder = (await session.folders()).find((one) => one.path === where.folder);
	const gone = () => new PlainError(`The message ${oneLine(id, 120)} isn't there any more. It may have been moved or deleted: search for it again.`);
	if (!folder) throw gone();
	const mailbox = await session.open(folder.path, { change });
	if (String(mailbox.uidValidity) !== where.validity) throw new PlainError("The mail server has renumbered this folder, so the id no longer fits. Search for the message again.");
	const [fetched] = await session.fetch([where.uid], { ...HEAD_QUERY, ...query });
	if (!fetched || fetched.flags?.has("\\Deleted")) throw gone();
	const message = describe(fetched, mailbox);
	if (session.reach && message.when.getTime() < session.reach) throw new PlainError(`That message is older than ${session.settings.reachDays} days, which is as far back as the mail app may read. This can be changed on the Connectors page.`);
	return message;
}

const filenameOf = (node) => cleanText(node.dispositionParameters?.filename ?? node.parameters?.name ?? "").replace(/\s+/g, " ");
const sizeOf = (node) => (node.encoding === "base64" ? Math.round((node.size ?? 0) * 0.73) : node.size);

/** Sorts the parts of a message into what is read, what is attached and the pictures shown in the text. A mail that is attached has no `part`: its text is read with the rest. */
export function readStructure(root) {
	const texts = [];
	const files = [];
	const inline = [];
	const isText = (node) => (node.type === "text/plain" || node.type === "text/html") && node.disposition !== "attachment" && !(node.disposition === "inline" && filenameOf(node) && node.type === "text/plain" && /\.\w{2,5}$/.test(filenameOf(node)) && node !== root);
	const partOf = (node) => ({ part: node.part || "1", type: node.type, parameters: node.parameters ?? {}, encoding: node.encoding ?? "7bit", size: node.size ?? 0 });
	const fileOf = (node, unnamed) => ({ name: filenameOf(node) || unnamed, type: node.type || "unknown", size: sizeOf(node), part: node.part || "1", encoding: node.encoding ?? "7bit", charset: node.parameters?.charset });
	const walk = (node, depth) => {
		if (depth > 30) return;
		if (node.type === "multipart/alternative") {
			const versions = { plain: [], html: [] };
			const collect = (child) => {
				if (isText(child)) versions[child.type === "text/html" ? "html" : "plain"].push(partOf(child));
				else if (child.type?.startsWith("multipart/")) for (const one of child.childNodes ?? []) collect(one);
				else walk(child, depth + 1);
			};
			for (const child of node.childNodes ?? []) collect(child);
			if (versions.plain.length || versions.html.length) texts.push(versions);
			return;
		}
		if (node.type === "message/rfc822" && node.childNodes?.length && depth < 6) {
			files.push({ name: filenameOf(node) || `the mail "${oneLine(node.envelope?.subject, 120) || "without a subject"}"`, type: node.type, size: node.size });
			texts.push({ mail: oneLine(node.envelope?.subject, 200) || "(no subject)", from: node.envelope?.from?.[0] });
			for (const child of node.childNodes) walk(child, depth + 1);
			return;
		}
		if (node.childNodes?.length) {
			for (const child of node.childNodes) walk(child, depth + 1);
			return;
		}
		if (isText(node)) {
			texts.push(node.type === "text/html" ? { plain: [], html: [partOf(node)] } : { plain: [partOf(node)], html: [] });
			return;
		}
		if (node.type?.startsWith("multipart/")) return;
		if (node.type?.startsWith("image/") && node.id && node.disposition !== "attachment") {
			inline.push(fileOf(node, `picture ${inline.length + 1}.${node.type.slice(6).replace(/\W.*$/, "").replace("jpeg", "jpg") || "png"}`));
			return;
		}
		files.push({ ...fileOf(node, "(no name)"), method: node.parameters?.method?.toUpperCase() });
	};
	if (root) walk(root, 0);
	return { texts, files, inline };
}

/** Decodes one text part: its transfer encoding, its character set and its flowed lines. */
export async function decodePart(part, bytes) {
	if (!bytes?.length) return "";
	const parse = async (charset) => {
		const parameters = [charset && `charset="${charset}"`, /^flowed$/i.test(part.parameters.format ?? "") && "format=flowed", /^yes$/i.test(part.parameters.delsp ?? "") && "delsp=yes"].filter(Boolean).join("; ");
		const head = `MIME-Version: 1.0\r\nContent-Type: ${part.type}${parameters ? `; ${parameters}` : ""}\r\nContent-Transfer-Encoding: ${String(part.encoding).replace(/[^\w-]/g, "")}\r\n\r\n`;
		const mail = await PostalMime.parse(Buffer.concat([Buffer.from(head), bytes]));
		return (part.type === "text/html" ? mail.html : mail.text) ?? "";
	};
	const named = String(part.parameters.charset ?? "").replace(/[^\w.:-]/g, "").toLowerCase();
	if (named && named !== "us-ascii" && named !== "ascii") return parse(named);
	// Mail that names no character set is mostly UTF-8 today and was Windows-1252 before.
	const text = await parse("utf-8");
	return text.includes("\ufffd") ? parse("windows-1252") : text;
}

const letters = (text) => text.replace(/\(?\b(https?:\/\/|www\.|mailto:)[^\s)>]*[)>]?/gi, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Whether the plain version says something the visible HTML version doesn't. A
 * person's mail program shows the HTML, so such words were never seen by them.
 */
function saysMore(plain, visible) {
	const shown = letters(visible);
	return plain.split("\n").some((line) => {
		const words = line.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
		return words.length >= 4 && !shown.includes(letters(line));
	});
}

/** Text parts longer than this are cut: no person wrote them by hand. */
const PART_BYTES = 1_500_000;

/** The readable text of a message as one string. */
export async function readText(session, message) {
	const { texts, files, inline } = readStructure(message.structure);
	const parts = texts.flatMap((one) => (one.mail === undefined ? [...one.plain, ...one.html] : []));
	const bytes = new Map();
	let cut = false;
	if (parts.length) {
		const wanted = parts.slice(0, 60);
		const [fetched] = await session.fetch([message.uid], { bodyParts: wanted.map((part) => ({ key: part.part, start: 0, maxLength: PART_BYTES })) });
		for (const part of wanted) bytes.set(part.part, fetched?.bodyParts?.get(part.part));
		cut = parts.length > wanted.length || wanted.some((part) => part.size > PART_BYTES);
	}
	const decode = async (list) => (await Promise.all(list.map((part) => decodePart(part, bytes.get(part.part))))).join("\n");
	const out = [];
	let fromHtml = false;
	let leftOut = false;
	for (const one of texts) {
		if (one.mail !== undefined) {
			out.push(`[Attached mail: "${one.mail}"${one.from?.address ? ` from ${oneLine(one.from.address, 200)}` : ""}]`);
			continue;
		}
		const plain = cleanText(await decode(one.plain));
		if (!one.html.length) {
			out.push(plain);
			continue;
		}
		const seen = readHtml(await decode(one.html));
		const visible = cleanText(seen.text);
		const usePlain = plain && !saysMore(plain, visible) && letters(plain).length >= letters(visible).length * 0.5;
		if (!usePlain) fromHtml = true;
		out.push(usePlain ? plain : visible);
		leftOut ||= seen.leftOut;
		cut ||= seen.cut;
	}
	const words = out.filter(Boolean).join("\n\n");
	return { text: [words, ...saidOf({ leftOut, cut })].filter(Boolean).join("\n\n"), words, files, pictures: inline, fromHtml };
}

/** What each of these messages adds, from its beginning, by uid: one small fetch for each kind of part. */
export async function readBeginnings(session, messages) {
	const byPart = new Map();
	for (const message of messages) {
		const first = readStructure(message.structure).texts.find((one) => one.mail === undefined);
		const part = first?.plain.find((one) => one.size > 2) ?? first?.html[0];
		if (!part) continue;
		const bytes = part.type === "text/html" ? 60_000 : 12_000;
		const key = `${part.part} ${bytes}`;
		if (!byPart.has(key)) byPart.set(key, { bytes, items: [] });
		byPart.get(key).items.push({ message, part });
	}
	const found = new Map();
	for (const { bytes, items } of byPart.values()) {
		const key = items[0].part.part;
		const fetched = new Map((await session.fetch(items.map((item) => item.message.uid), { bodyParts: [{ key, start: 0, maxLength: bytes }] })).map((one) => [one.uid, one.bodyParts?.get(key)]));
		for (const { message, part } of items) {
			const text = await decodePart(part, fetched.get(message.uid)), forward = isForward(message.subject);
			const words = cleanText(part.type === "text/html" ? htmlToText(text, { quotes: forward, links: false }) : text);
			found.set(message.uid, (forward ? words : ownWords(words)).replace(/\ufffd+$/, ""));
		}
	}
	return found;
}
