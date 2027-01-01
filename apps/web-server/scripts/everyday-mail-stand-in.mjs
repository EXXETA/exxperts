// A mail service on this computer for trying and testing the mail connector: an
// IMAP server and an SMTP server that keep everything in memory, one account.
//
//   node everyday-mail-stand-in.mjs     runs with a believable day and prints how to connect
//
//   const service = await startMailStandIn({ address, password, messages, sent });
//   service.imapPort, service.smtpPort, service.delivered (raw mails SMTP took),
//   service.mailbox("INBOX") ([{ uid, flags, raw, date }]), service.close()
//
// `messages` go to INBOX (or to their own `folder`) and `sent` to Sent. Each is
// a raw mail as text, or { from, to, cc, subject, text, html, date, messageId,
// inReplyTo, references, headers, flags, folder, raw }.
//
// `folders` replaces the folders: [{ name, use }] with use like "\\Sent". `without`
// takes abilities away, as servers differ: any of "MOVE", "UIDPLUS",
// "SPECIAL-USE", "AUTH=PLAIN", "UTF8-SEARCH". `gmail: true` behaves like Gmail
// where that matters: its folder names, and what SMTP takes lands in Sent by itself.
// `faults` can be changed while it runs: { imapLogin, smtpLogin, recipient, data } make
// the server refuse with these words, { silent: true } makes it stop answering.
import net from "node:net";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PLAIN_FOLDERS = [{ name: "INBOX" }, { name: "Sent", use: "\\Sent" }, { name: "Drafts", use: "\\Drafts" }, { name: "Trash", use: "\\Trash" }, { name: "Junk", use: "\\Junk" }, { name: "Archive", use: "\\Archive" }];
const GMAIL_FOLDERS = [{ name: "INBOX" }, { name: "[Gmail]", container: true }, { name: "[Gmail]/Alle Nachrichten", use: "\\All" }, { name: "[Gmail]/Gesendet", use: "\\Sent" }, { name: "[Gmail]/Entwürfe", use: "\\Drafts" }, { name: "[Gmail]/Papierkorb", use: "\\Trash" }, { name: "[Gmail]/Spam", use: "\\Junk" }];

// --- Mails

const encodeWord = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`);
const encodePeople = (people) => [].concat(people ?? []).map((one) => one.replace(/^(.*?)\s*<(.*)>$/, (_, name, address) => `${/^[\w .-]*$/.test(name) ? name : /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/(["\\])/g, "\\$1")}"` : encodeWord(name)} <${address}>`)).join(", ");
const mailDate = (date) => date.toUTCString().replace("GMT", "+0000");
const base64Lines = (text) => Buffer.from(text).toString("base64").replace(/.{76}/g, "$&\r\n");

/** Writes a mail from its parts. `files`: { name, type, content, inline? }. */
export function writeMail(mail) {
	if (mail.files?.length) {
		const { files, ...rest } = mail;
		const [, head, type, body] = /^([\s\S]*?\r\n)(Content-Type: [\s\S]*?)\r\n\r\n([\s\S]*)$/.exec(writeMail(rest));
		const boundary = `m-${randomUUID()}`;
		const parts = files.map((file, index) => {
			const name = /^[\x20-\x7e]*$/.test(file.name) ? `filename="${file.name}"` : `filename*=UTF-8''${encodeURIComponent(file.name)}`;
			return `Content-Type: ${file.type}\r\nContent-Transfer-Encoding: base64\r\n${file.inline ? `Content-ID: <picture-${index}@example.org>\r\n` : ""}Content-Disposition: ${file.inline ? "inline" : "attachment"}; ${name}\r\n\r\n${base64Lines(file.content)}\r\n`;
		});
		return `${head}Content-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${[`${type}\r\n\r\n${body}\r\n`, ...parts].map((part) => `--${boundary}\r\n${part}`).join("")}--${boundary}--\r\n`;
	}
	const date = new Date(mail.date ?? Date.now());
	const head = [
		`Date: ${mailDate(date)}`,
		`From: ${encodePeople(mail.from)}`,
		...(mail.to ? [`To: ${encodePeople(mail.to)}`] : []),
		...(mail.cc ? [`Cc: ${encodePeople(mail.cc)}`] : []),
		`Subject: ${encodeWord(mail.subject ?? "")}`,
		`Message-ID: ${mail.messageId ?? `<${randomUUID()}@example.org>`}`,
		...(mail.inReplyTo ? [`In-Reply-To: ${mail.inReplyTo}`] : []),
		...(mail.references ? [`References: ${[].concat(mail.references).join("\r\n ")}`] : []),
		...Object.entries(mail.headers ?? {}).map(([name, value]) => `${name}: ${value}`),
		"MIME-Version: 1.0",
	];
	const part = (type, text) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(text)}\r\n`;
	if (mail.html === undefined) return `${head.join("\r\n")}\r\n${part("text/plain", mail.text ?? "")}`;
	if (mail.text === undefined) return `${head.join("\r\n")}\r\n${part("text/html", mail.html)}`;
	const boundary = `b-${randomUUID()}`;
	return `${head.join("\r\n")}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n--${boundary}\r\n${part("text/plain", mail.text)}--${boundary}\r\n${part("text/html", mail.html)}--${boundary}--\r\n`;
}

/** Splits headers and body of a mail or of a part of one; `raw` is text with one character per byte. */
function split(raw) {
	const gap = /\r?\n\r?\n/.exec(raw);
	const none = /^\r?\n/.exec(raw);
	if (none) return { head: "", body: raw.slice(none[0].length) };
	return gap ? { head: raw.slice(0, gap.index + gap[0].length / 2), body: raw.slice(gap.index + gap[0].length) } : { head: raw, body: "" };
}
const headerLines = (head) => head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).filter(Boolean).map((line) => ({ name: line.slice(0, line.indexOf(":")).trim().toLowerCase(), value: line.slice(line.indexOf(":") + 1).trim() }));
const header = (lines, name) => lines.find((line) => line.name === name)?.value;

function decodeWords(text) {
	return text.replace(/\?=\s+=\?/g, "?==?").replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, kind, value) => new TextDecoder(charset).decode(kind.toLowerCase() === "b" ? Buffer.from(value, "base64") : Buffer.from(value.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (__, hex) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1")));
}

function readParameters(value) {
	const [first, ...rest] = value.match(/(?:"(?:\\.|[^"\\])*"|[^;"])+/g) ?? [""];
	const parameters = [];
	for (const one of rest) {
		const equals = one.indexOf("=");
		if (equals > 0) parameters.push([one.slice(0, equals).trim(), one.slice(equals + 1).trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1")]);
	}
	return { value: first.trim(), parameters };
}

/** A mail as a tree of parts, each with its raw head and body. */
function parsePart(raw) {
	const { head, body } = split(raw);
	const lines = headerLines(head);
	const type = readParameters(header(lines, "content-type") ?? "text/plain; charset=us-ascii");
	const node = { head, body, lines, type: type.value.toLowerCase(), parameters: type.parameters, encoding: (header(lines, "content-transfer-encoding") ?? "7bit").toLowerCase(), disposition: header(lines, "content-disposition") };
	if (node.type.startsWith("multipart/")) {
		const boundary = type.parameters.find(([name]) => name.toLowerCase() === "boundary")?.[1] ?? "";
		const pieces = `\r\n${body}`.split(new RegExp(`\\r?\\n--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(--)?[ \\t]*(?=\\r?\\n|$)`));
		node.parts = [];
		for (let index = 2; index < pieces.length; index += 2) {
			if (pieces[index - 1]) break;
			node.parts.push(parsePart(pieces[index].replace(/^\r?\n/, "")));
		}
	} else if (node.type === "message/rfc822") node.message = parsePart(body);
	return node;
}

function decodeBody(node) {
	if (node.parts) return node.parts.map(decodeBody).join("\n");
	if (node.message) return `${node.message.head}\n${decodeBody(node.message)}`;
	if (!node.type.startsWith("text/")) return "";
	const bytes = node.encoding === "base64" ? Buffer.from(node.body, "base64") : node.encoding === "quoted-printable" ? Buffer.from(node.body.replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1") : Buffer.from(node.body, "latin1");
	const charset = node.parameters.find(([name]) => name.toLowerCase() === "charset")?.[1];
	try {
		return new TextDecoder(charset || "utf-8").decode(bytes);
	} catch {
		return bytes.toString("latin1");
	}
}

/** The part a FETCH names: "1.2", "HEADER", "TEXT", "2.MIME" or nothing for the whole mail. */
function section(message, name, fields) {
	const steps = name ? name.split(".") : [];
	let node = message.tree;
	let whole = true;
	while (steps.length && /^\d+$/.test(steps[0])) {
		const step = Number(steps.shift());
		if (!whole && node.message) node = node.message;
		if (node.parts) node = node.parts[step - 1];
		else if (step !== 1) node = undefined;
		whole = false;
		if (!node) return undefined;
	}
	const what = steps.join(".").toUpperCase();
	const inner = !whole && node.message && what !== "MIME" ? node.message : node;
	if (!what) return whole ? message.raw : node.body;
	if (what === "TEXT") return inner.body;
	if (what === "HEADER" || what === "MIME") return `${inner.head}\r\n`;
	if (what.startsWith("HEADER.FIELDS")) {
		const wanted = new Set(fields.map((one) => one.toLowerCase()));
		const kept = inner.head.replace(/\r?\n([ \t]+)/g, "\u0001$1").split(/\r?\n/).filter((line) => line && wanted.has(line.slice(0, line.indexOf(":")).trim().toLowerCase()) !== what.endsWith(".NOT"));
		return `${kept.map((line) => `${line.replaceAll("\u0001", "\r\n")}\r\n`).join("")}\r\n`;
	}
	return undefined;
}

// --- IMAP

const literal = (text) => `{${Buffer.byteLength(text, "latin1")}}\r\n${text}`;
const string = (text) => (text === undefined || text === null || text === "" ? "NIL" : /^[\x20-\x7e]*$/.test(text) ? `"${text.replace(/(["\\])/g, "\\$1")}"` : literal(text));
const pairs = (list) => (list.length ? `(${list.map(([name, value]) => `${string(name)} ${string(value)}`).join(" ")})` : "NIL");

function splitPeople(value) {
	return (value.match(/(?:"(?:\\.|[^"\\])*"|<[^>]*>|[^,"<])+/g) ?? []).map((one) => one.trim()).filter(Boolean).map((one) => {
		const named = /^(.*?)\s*<([^>]*)>$/s.exec(one);
		const [local, domain] = (named ? named[2] : one).split(/@(?=[^@]*$)/);
		return { name: named?.[1].replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1"), local, domain };
	});
}

const peopleList = (value) => {
	const list = value ? splitPeople(value) : [];
	return list.length ? `(${list.map((one) => `(${string(one.name)} NIL ${string(one.local)} ${string(one.domain)})`).join("")})` : "NIL";
};

function envelope(lines) {
	const get = (name) => header(lines, name);
	const from = peopleList(get("from"));
	const or = (name) => (get(name) ? peopleList(get(name)) : from);
	return `(${string(get("date"))} ${string(get("subject"))} ${from} ${or("sender")} ${or("reply-to")} ${peopleList(get("to"))} ${peopleList(get("cc"))} ${peopleList(get("bcc"))} ${string(get("in-reply-to"))} ${string(get("message-id"))})`;
}

function bodyStructure(node) {
	const disposition = node.disposition ? readParameters(node.disposition) : undefined;
	const placed = disposition ? `(${string(disposition.value)} ${pairs(disposition.parameters)})` : "NIL";
	if (node.parts) return `(${node.parts.map(bodyStructure).join("")} ${string(node.type.slice(10))} ${pairs(node.parameters)} ${placed} NIL NIL)`;
	const [type, subtype = "plain"] = node.type.split("/");
	const lines = node.body.split("\n").length - 1;
	const extra = node.message ? ` ${envelope(node.message.lines)} ${bodyStructure(node.message)} ${lines}` : type === "text" ? ` ${lines}` : "";
	return `(${string(type)} ${string(subtype)} ${pairs(node.parameters)} ${string(header(node.lines, "content-id"))} NIL ${string(node.encoding)} ${node.body.length}${extra} NIL ${placed} NIL NIL)`;
}

/** Folder names travel in the old 7-bit form of UTF-16. */
const encodeFolder = (name) => name.replace(/&/g, "&-").replace(/[^\x20-\x7e]+/g, (run) => `&${Buffer.from(run, "utf16le").swap16().toString("base64").replace(/=+$/, "").replace(/\//g, ",")}-`);
const decodeFolder = (name) => name.replace(/&([^-]*)-/g, (_, run) => (run ? Buffer.from(run.replace(/,/g, "/"), "base64").swap16().toString("utf16le") : "&"));

const imapDate = (date) => `${String(date.getUTCDate()).padStart(2, " ")}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()} ${date.toISOString().slice(11, 19)} +0000`;
const readImapDate = (text) => {
	const [, day, month, year, rest] = /^\s*(\d{1,2})-(\w{3})-(\d{4})(.*)$/.exec(text);
	return rest.trim() ? new Date(`${day} ${month} ${year}${rest}`) : new Date(Date.UTC(Number(year), MONTHS.findIndex((one) => one.toLowerCase() === month.toLowerCase()), Number(day)));
};

/** Splits a command into words, strings and lists. Literals arrive as { literal }. */
function tokenize(pieces) {
	const root = [];
	const stack = [root];
	for (const piece of pieces) {
		if (typeof piece !== "string") {
			stack.at(-1).push(piece.literal);
			continue;
		}
		for (const [token, quoted] of piece.matchAll(/"((?:\\.|[^"\\])*)"|\(|\)|(?:\[[^\]]*\]|[^\s()"[\]])+/g)) {
			if (token === "(") {
				const list = [];
				stack.at(-1).push(list);
				stack.push(list);
			} else if (token === ")") stack.pop();
			else stack.at(-1).push(quoted === undefined ? token : quoted.replace(/\\(.)/g, "$1"));
		}
	}
	return root;
}

function inSet(set, number, highest) {
	return String(set).split(",").some((range) => {
		const [a, b = a] = range.split(":").map((end) => (end === "*" ? highest : Number(end)));
		return number >= Math.min(a, b) && number <= Math.max(a, b);
	});
}

function imapSession(socket, account) {
	let user = false;
	let folder;
	let readOnly = false;
	let pieces = [];
	let wanted = 0;
	let buffered = Buffer.alloc(0);
	let continuing;
	const write = (text) => {
		if (!socket.destroyed && !account.faults.silent) socket.write(Buffer.from(text, "latin1"));
	};
	const utf8 = (text) => Buffer.from(text, "latin1").toString("utf8");
	const abilities = () => ["IMAP4rev1", "ID", "NAMESPACE", "UNSELECT", "IDLE", "LITERAL+", "CHILDREN", ...["MOVE", "UIDPLUS", "SPECIAL-USE", "AUTH=PLAIN"].filter((one) => !account.without.has(one)), ...(account.gmail ? ["X-GM-EXT-1"] : [])].join(" ");

	const flagsOf = (message) => `(${[...message.flags].join(" ")})`;
	const search = (terms) => {
		const highest = folder.messages.at(-1)?.uid ?? 0;
		const list = [...terms];
		const has = (value, word) => (value ?? "").toLowerCase().includes(utf8(word).toLowerCase());
		const inHeader = (message, name, word) => message.tree.lines.some((line) => line.name === name && has(decodeWords(utf8(line.value)), word));
		const next = () => {
			const term = list.shift();
			if (Array.isArray(term)) {
				const inner = search(term);
				return inner;
			}
			const word = String(term).toUpperCase();
			const flag = { SEEN: "\\Seen", ANSWERED: "\\Answered", DELETED: "\\Deleted", DRAFT: "\\Draft", FLAGGED: "\\Flagged" };
			if (flag[word]) return (message) => message.flags.has(flag[word]);
			if (flag[word.slice(2)] && word.startsWith("UN")) return (message) => !message.flags.has(flag[word.slice(2)]);
			if (word === "ALL") return () => true;
			if (word === "NOT") {
				const inner = next();
				return (message) => !inner(message);
			}
			if (word === "OR") {
				const one = next();
				const other = next();
				return (message) => one(message) || other(message);
			}
			if (["FROM", "TO", "CC", "BCC", "SUBJECT"].includes(word)) {
				const value = list.shift();
				return (message) => inHeader(message, word.toLowerCase(), value);
			}
			if (word === "HEADER") {
				const name = list.shift().toLowerCase();
				const value = list.shift();
				return (message) => inHeader(message, name, value);
			}
			if (word === "X-GM-RAW") {
				const words = [...list.shift().matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
				return (message) => words.every((one) => message.tree.lines.some((line) => has(decodeWords(utf8(line.value)), one)) || has(decodeBody(message.tree), one));
			}
			if (word === "TEXT" || word === "BODY") {
				const value = list.shift();
				return (message) => (word !== "BODY" && message.tree.lines.some((line) => has(decodeWords(utf8(line.value)), value))) || has(decodeBody(message.tree), value);
			}
			if (["SINCE", "BEFORE", "ON"].includes(word)) {
				const date = readImapDate(list.shift()).getTime();
				const dayOf = (message) => Math.floor(message.date.getTime() / 86_400_000) * 86_400_000;
				return (message) => (word === "SINCE" ? dayOf(message) >= date : word === "BEFORE" ? dayOf(message) < date : dayOf(message) === date);
			}
			if (word === "UID") {
				const set = list.shift();
				return (message) => inSet(set, message.uid, highest);
			}
			if (/^[\d:,*]+$/.test(word)) return (message) => inSet(word, folder.messages.indexOf(message) + 1, folder.messages.length);
			throw new Error(`Unknown search key ${word}`);
		};
		const tests = [];
		while (list.length) tests.push(next());
		return (message) => tests.every((test) => test(message));
	};

	// At Gmail the folders a mail lies in are its labels. The one that is open isn't named, as at the real one.
	const sameIn = (one, message) => one.messages.find((other) => other.raw === message.raw);
	const labelsOf = (message) => [...account.folders.values()].filter((one) => one !== folder && (!one.use || one.use === "\\Sent" || one.use === "\\Drafts") && sameIn(one, message)).map((one) => (one.name === "INBOX" ? "\\Inbox" : one.use ?? `"${encodeFolder(one.name)}"`));

	const fetchOne = (message, items) => {
		const out = [`UID ${message.uid}`];
		for (const item of items) {
			const word = String(item).toUpperCase();
			if (word === "UID") continue;
			if (word === "FLAGS") out.push(`FLAGS ${flagsOf(message)}`);
			else if (word === "INTERNALDATE") out.push(`INTERNALDATE "${imapDate(message.date)}"`);
			else if (word === "RFC822.SIZE") out.push(`RFC822.SIZE ${message.raw.length}`);
			else if (word === "ENVELOPE") out.push(`ENVELOPE ${envelope(message.tree.lines)}`);
			else if (word === "BODYSTRUCTURE") out.push(`BODYSTRUCTURE ${bodyStructure(message.tree)}`);
			else if (word === "X-GM-MSGID" || word === "X-GM-THRID") out.push(`${word} ${1000 + message.number}`);
			else if (word === "X-GM-LABELS") out.push(`X-GM-LABELS (${labelsOf(message).join(" ")})`);
			else if (word.startsWith("BODY")) {
				const [, peek, name, start, length] = /^BODY(\.PEEK)?\[([^\]]*)\](?:<(\d+)\.(\d+)>)?$/i.exec(item);
				const fields = /\(([^)]*)\)/.exec(name)?.[1].split(/\s+/).map((one) => one.replace(/"/g, "")) ?? [];
				let text = section(message, name.replace(/\s*\(.*$/, ""), fields);
				if (text !== undefined && start !== undefined) text = text.slice(Number(start), Number(start) + Number(length));
				if (!peek && !readOnly) message.flags.add("\\Seen");
				out.push(`BODY[${name}]${start === undefined ? "" : `<${start}>`} ${text === undefined ? "NIL" : literal(text)}`);
			}
		}
		write(`* ${folder.messages.indexOf(message) + 1} FETCH (${out.join(" ")})\r\n`);
	};
	const remove = (gone) => {
		for (const message of gone) {
			write(`* ${folder.messages.indexOf(message) + 1} EXPUNGE\r\n`);
			folder.messages.splice(folder.messages.indexOf(message), 1);
		}
	};
	const copyTo = (list, target) => {
		const made = list.map((message) => (account.gmail && sameIn(target, message)) || account.add(target, { ...message, flags: new Set(message.flags) }));
		return account.without.has("UIDPLUS") || !made.length ? "" : `[COPYUID ${target.validity} ${list.map((one) => one.uid).join(",")} ${made.map((one) => one.uid).join(",")}] `;
	};

	const login = (tag, name, password) => {
		if (account.faults.imapLogin) return write(`${tag} NO ${account.faults.imapLogin}\r\n`);
		if (name !== account.user || password !== account.password) return write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`);
		user = true;
		return write(`${tag} OK [CAPABILITY ${abilities()}] Signed in\r\n`);
	};

	const run = (tag, name, args) => {
		const ok = (text = "Done") => write(`${tag} OK ${text}\r\n`);
		const no = (text) => write(`${tag} NO ${text}\r\n`);
		account.log.push([name, ...args.map((arg) => (name === "LOGIN" ? "…" : arg))].flat(3).join(" "));
		if (name === "CAPABILITY") {
			write(`* CAPABILITY ${abilities()}\r\n`);
			return ok();
		}
		if (name === "ID") {
			write('* ID ("name" "Mail stand-in")\r\n');
			return ok();
		}
		if (name === "NOOP" || name === "CHECK") return ok();
		if (name === "LOGOUT") {
			write("* BYE Goodbye\r\n");
			ok();
			return socket.end();
		}
		if (name === "LOGIN") return login(tag, utf8(args[0]), utf8(args[1]));
		if (name === "AUTHENTICATE") {
			continuing = (line) => {
				const [, user_ = "", password = ""] = Buffer.from(line, "base64").toString("utf8").split("\u0000");
				login(tag, user_, password);
			};
			if (args[1]) {
				const then = continuing;
				continuing = undefined;
				return then(args[1]);
			}
			return write("+ \r\n");
		}
		if (!user) return no("Sign in first");
		if (name === "NAMESPACE") {
			write('* NAMESPACE (("" "/")) NIL NIL\r\n');
			return ok();
		}
		if (name === "LIST" || name === "LSUB") {
			const pattern = decodeFolder(String(args.at(name === "LIST" && args.length > 2 ? 1 : -1) ?? ""));
			if (pattern === "") write(`* ${name} (\\Noselect) "/" ""\r\n`);
			else {
				for (const one of account.folders.values()) {
					if (!/[*%]/.test(pattern) && one.name !== pattern) continue;
					const marks = [one.container && "\\Noselect", !account.without.has("SPECIAL-USE") && one.use, "\\HasNoChildren"].filter(Boolean);
					write(`* ${name} (${marks.join(" ")}) "/" "${encodeFolder(one.name)}"\r\n`);
				}
			}
			return ok();
		}
		const named = (value) => {
			const plain = decodeFolder(String(value));
			return account.folders.get(plain.toUpperCase() === "INBOX" ? "INBOX" : plain);
		};
		if (name === "CREATE") {
			account.addFolder({ name: decodeFolder(args[0]) });
			return ok();
		}
		if (name === "SUBSCRIBE") return ok();
		if (name === "STATUS") {
			const one = named(args[0]);
			if (!one || one.container) return no("[NONEXISTENT] No such folder");
			const values = { MESSAGES: one.messages.length, UNSEEN: one.messages.filter((message) => !message.flags.has("\\Seen")).length, UIDNEXT: one.next, UIDVALIDITY: one.validity, RECENT: 0 };
			write(`* STATUS "${encodeFolder(one.name)}" (${args[1].map((item) => `${item} ${values[item.toUpperCase()] ?? 0}`).join(" ")})\r\n`);
			return ok();
		}
		if (name === "SELECT" || name === "EXAMINE") {
			const one = named(args[0]);
			if (!one || one.container) return no("[NONEXISTENT] No such folder");
			folder = one;
			readOnly = name === "EXAMINE";
			write(`* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* OK [PERMANENTFLAGS (${readOnly ? "" : "\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*"})] Flags\r\n* ${one.messages.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY ${one.validity}] Valid\r\n* OK [UIDNEXT ${one.next}] Next\r\n`);
			return ok(`[${readOnly ? "READ-ONLY" : "READ-WRITE"}] Opened`);
		}
		if (name === "APPEND") {
			const one = named(args[0]);
			if (!one) return no("[TRYCREATE] No such folder");
			const flags = Array.isArray(args[1]) ? args[1] : [];
			const date = args.length > 3 || (args.length === 3 && !Array.isArray(args[1])) ? readImapDate(args.at(-2)) : new Date();
			const made = account.add(one, { raw: args.at(-1), date, flags: new Set(flags) });
			return ok(account.without.has("UIDPLUS") ? "Saved" : `[APPENDUID ${one.validity} ${made.uid}] Saved`);
		}
		if (!folder) return no("Open a folder first");
		if (name === "CLOSE" || name === "UNSELECT") {
			if (name === "CLOSE" && !readOnly) folder.messages = folder.messages.filter((message) => !message.flags.has("\\Deleted"));
			folder = undefined;
			return ok();
		}
		const highest = folder.messages.at(-1)?.uid ?? 0;
		const byUid = name.startsWith("UID ");
		const pick = (set) => folder.messages.filter((message, index) => (byUid ? inSet(set, message.uid, highest) : inSet(set, index + 1, folder.messages.length)));
		const command = name.replace(/^UID /, "");
		if (command === "SEARCH") {
			let terms = args;
			if (String(terms[0]).toUpperCase() === "CHARSET") {
				if (account.without.has("UTF8-SEARCH")) return no("[BADCHARSET (US-ASCII)] Unknown character set");
				terms = terms.slice(2);
			}
			if (account.faults.searchByDay && terms.some((one) => String(one).toUpperCase() === "SINCE")) return no("SEARCH by day isn't possible here");
			const fits = search(terms);
			const found = folder.messages.filter(fits).map((message) => (byUid ? message.uid : folder.messages.indexOf(message) + 1));
			write(`* SEARCH${found.length ? ` ${found.join(" ")}` : ""}\r\n`);
			return ok();
		}
		if (command === "FETCH") {
			const items = Array.isArray(args[1]) ? args[1] : [args[1]];
			// The names of header fields are a list inside the brackets, which the splitter keeps in one piece.
			for (const message of pick(args[0])) fetchOne(message, items);
			return ok();
		}
		if (readOnly) return no("[READ-ONLY] This folder is open for reading only");
		if (command === "STORE") {
			const [set, how, flags] = args;
			for (const message of pick(set)) {
				const list = [].concat(flags);
				if (/X-GM-LABELS/i.test(how)) {
					for (const label of list) {
						const place = named(label);
						if (!place || place === folder) continue;
						if (how.startsWith("-")) place.messages = place.messages.filter((other) => other.raw !== message.raw);
						else if (!sameIn(place, message)) account.add(place, { ...message, flags: new Set(message.flags) });
					}
					write(`* ${folder.messages.indexOf(message) + 1} FETCH (UID ${message.uid} X-GM-LABELS (${labelsOf(message).join(" ")}))\r\n`);
					continue;
				}
				if (how.startsWith("-")) for (const flag of list) message.flags.delete(flag);
				else {
					if (!how.startsWith("+")) message.flags.clear();
					for (const flag of list) message.flags.add(flag);
				}
				if (!/SILENT/i.test(how)) write(`* ${folder.messages.indexOf(message) + 1} FETCH (UID ${message.uid} FLAGS ${flagsOf(message)})\r\n`);
			}
			return ok();
		}
		if (command === "COPY" || (command === "MOVE" && !account.without.has("MOVE"))) {
			const target = named(args[1]);
			if (!target) return no("[TRYCREATE] No such folder");
			const list = pick(args[0]);
			const code = copyTo(list, target);
			if (command === "COPY") return ok(`${code}Copied`);
			if (code) write(`* OK ${code}Moved\r\n`);
			remove(list);
			return ok();
		}
		if (command === "EXPUNGE" && !(byUid && account.without.has("UIDPLUS"))) {
			remove(folder.messages.filter((message) => message.flags.has("\\Deleted") && (!byUid || pick(args[0]).includes(message))));
			return ok();
		}
		if (command === "IDLE") {
			continuing = () => ok();
			return write("+ waiting\r\n");
		}
		return write(`${tag} BAD Unknown command\r\n`);
	};

	const finish = () => {
		const [tag, first = "", ...rest] = tokenize(pieces);
		pieces = [];
		let name = String(first).toUpperCase();
		if (name === "UID") name = `UID ${String(rest.shift()).toUpperCase()}`;
		try {
			run(tag, name, rest);
		} catch (error) {
			write(`${tag} BAD ${error.message}\r\n`);
		}
	};
	socket.on("data", (chunk) => {
		buffered = Buffer.concat([buffered, chunk]);
		for (;;) {
			if (wanted) {
				if (buffered.length < wanted) return;
				pieces.push({ literal: buffered.subarray(0, wanted).toString("latin1") });
				buffered = buffered.subarray(wanted);
				wanted = 0;
			}
			const end = buffered.indexOf("\r\n");
			if (end < 0) return;
			const line = buffered.subarray(0, end).toString("latin1");
			buffered = buffered.subarray(end + 2);
			if (continuing) {
				const then = continuing;
				continuing = undefined;
				then(line);
				continue;
			}
			const size = /\{(\d+)(\+?)\}$/.exec(line);
			if (size) {
				pieces.push(line.slice(0, size.index));
				wanted = Number(size[1]);
				if (!size[2]) write("+ go on\r\n");
				if (!wanted) pieces.push({ literal: "" });
				continue;
			}
			pieces.push(line);
			finish();
		}
	});
	write(`* OK [CAPABILITY ${abilities()}] Mail stand-in ready\r\n`);
}

// --- SMTP

function smtpSession(socket, account) {
	let signedIn = false;
	let recipients = [];
	let data;
	let step;
	let buffered = "";
	const write = (text) => {
		if (!socket.destroyed && !account.faults.silent) socket.write(`${text}\r\n`);
	};
	const login = (user, password) => {
		if (account.faults.smtpLogin) return write(account.faults.smtpLogin);
		if (user !== account.user || password !== account.password) return write("535 5.7.8 Username and Password not accepted");
		signedIn = true;
		return write("235 2.7.0 Signed in");
	};
	const deliver = () => {
		const raw = data.join("\r\n").replace(/^\.\./gm, ".");
		data = undefined;
		if (account.faults.data === "drop") return socket.destroy();
		if (account.faults.data) return write(account.faults.data);
		account.delivered.push(raw);
		account.envelopes.push(recipients);
		const bytes = Buffer.from(raw, "utf8").toString("latin1");
		if (account.gmail) account.add(account.folderFor("\\Sent"), { raw: bytes, date: new Date(), flags: new Set(["\\Seen"]) });
		if (recipients.some((one) => one.toLowerCase() === account.address.toLowerCase())) account.add(account.folders.get("INBOX"), { raw: bytes, date: new Date(), flags: new Set() });
		recipients = [];
		return write("250 2.0.0 Accepted");
	};
	socket.on("data", (chunk) => {
		buffered += chunk.toString("utf8");
		for (let end = buffered.indexOf("\r\n"); end >= 0; end = buffered.indexOf("\r\n")) {
			const line = buffered.slice(0, end);
			buffered = buffered.slice(end + 2);
			if (data) {
				if (line === ".") deliver();
				else data.push(line);
				continue;
			}
			if (step) {
				const then = step;
				step = undefined;
				then(Buffer.from(line, "base64").toString("utf8"));
				continue;
			}
			const [command, ...rest] = line.split(" ");
			const word = command.toUpperCase();
			if (word === "EHLO") write("250-stand-in\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8");
			else if (word === "HELO" || word === "NOOP" || word === "RSET") write("250 OK");
			else if (word === "QUIT") {
				write("221 Goodbye");
				socket.end();
			} else if (word === "AUTH" && rest[0]?.toUpperCase() === "PLAIN") {
				const plain = (text) => login(...text.split("\u0000").slice(1));
				if (rest[1]) plain(Buffer.from(rest[1], "base64").toString("utf8"));
				else {
					step = plain;
					write("334 ");
				}
			} else if (word === "AUTH") {
				step = (user) => {
					step = (password) => login(user, password);
					write("334 UGFzc3dvcmQ6");
				};
				write("334 VXNlcm5hbWU6");
			} else if (!signedIn) write("530 5.7.0 Sign in first");
			else if (word === "MAIL") {
				recipients = [];
				write("250 OK");
			} else if (word === "RCPT") {
				const address = /<([^>]*)>/.exec(line)?.[1] ?? "";
				if (account.faults.recipient && address.startsWith(account.faults.recipient)) write("550 5.1.1 No such person here");
				else {
					recipients.push(address);
					write("250 OK");
				}
			} else if (word === "DATA") {
				data = [];
				write("354 Go on");
			} else write("502 Unknown command");
		}
	});
	write("220 Mail stand-in ready");
}

// --- The service

export async function startMailStandIn({ address, password, user = address, messages = [], sent = [], folders, without = [], gmail = false, faults = {}, uidValidity = 1_700_000_001 }) {
	const sockets = new Set();
	let number = 0;
	const account = {
		address, user, password, gmail, faults, without: new Set(without), folders: new Map(), delivered: [], envelopes: [], log: [],
		addFolder(one) {
			account.folders.set(one.name, { ...one, messages: [], next: 1, validity: uidValidity + account.folders.size });
		},
		folderFor: (use) => [...account.folders.values()].find((one) => one.use === use),
		add(folder, { raw, date, flags }) {
			number += 1;
			const message = { raw, date, flags, tree: parsePart(raw), uid: folder.next, number };
			folder.next += 1;
			folder.messages.push(message);
			// Gmail's folder of everything shows each mail once more under its own number.
			const everything = gmail && folder.use !== "\\Trash" && folder.use !== "\\Junk" ? account.folderFor("\\All") : undefined;
			if (everything && everything !== folder && !everything.messages.some((one) => one.raw === raw)) account.add(everything, { raw, date, flags });
			return message;
		},
	};
	for (const one of folders ?? (gmail ? GMAIL_FOLDERS : PLAIN_FOLDERS)) account.addFolder(one);
	const put = (one, name) => {
		const mail = typeof one === "string" ? { raw: one } : one;
		const text = mail.raw ?? writeMail(mail);
		const written = headerLines(split(text).head).find((line) => line.name === "date")?.value;
		account.add(account.folders.get(mail.folder ?? name), { raw: Buffer.from(text, "utf8").toString("latin1"), date: new Date(mail.date ?? written ?? Date.now()), flags: new Set(mail.flags ?? (name === "INBOX" ? [] : ["\\Seen"])) });
	};
	for (const one of messages) put(one, "INBOX");
	const sentName = [...account.folders.values()].find((one) => one.use === "\\Sent")?.name ?? "Sent";
	for (const one of sent) put(one, sentName);

	const listen = (session) => new Promise((resolve, reject) => {
		const server = net.createServer((socket) => {
			sockets.add(socket);
			socket.on("close", () => sockets.delete(socket));
			socket.on("error", () => {});
			// Answers are written in small pieces; without this each one waits for the other side.
			socket.setNoDelay(true);
			session(socket, account);
		});
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => resolve(server));
	});
	const imap = await listen(imapSession);
	const smtp = await listen(smtpSession);
	return {
		imapPort: imap.address().port,
		smtpPort: smtp.address().port,
		delivered: account.delivered,
		/** Who each delivered mail went to, hidden copies included. */
		envelopes: account.envelopes,
		/** The IMAP commands that arrived, without the sign-in's words. */
		log: account.log,
		faults,
		mailbox: (name) => (account.folders.get(name)?.messages ?? []).map((message) => ({ uid: message.uid, flags: [...message.flags], raw: Buffer.from(message.raw, "latin1").toString("utf8"), date: message.date })),
		addMessage: (mail, name = "INBOX") => put(mail, name),
		/** Cuts every open connection, as a router or a sleeping laptop does. */
		dropConnections: () => {
			for (const socket of sockets) socket.destroy();
		},
		close: async () => {
			for (const socket of sockets) socket.destroy();
			await Promise.all([imap, smtp].map((server) => new Promise((resolve) => { server.close(resolve); })));
		},
	};
}

/** A believable day for trying the app by hand: some mails wait for an answer, most don't. */
/** A one-page PDF with these lines. */
export function samplePdf(lines) {
	const words = lines.map((line, index) => `BT /F1 ${index ? 12 : 20} Tf 60 ${760 - index * 28} Td (${line.replace(/[\\()]/g, "\\$&")}) Tj ET`).join("\n");
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>", `<< /Length ${words.length} >>\nstream\n${words}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
	let text = "%PDF-1.4\n";
	const places = objects.map((object, index) => {
		const at = text.length;
		text += `${index + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const table = text.length;
	return Buffer.from(`${text}xref\n0 6\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`, "latin1");
}

export function sampleDay(address = "anna.becker@example.com", now = Date.now()) {
	const ago = (hours) => new Date(now - hours * 3_600_000);
	const me = `Anna Becker <${address}>`;
	const messages = [
		{ from: "Tom Reiter <tom.reiter@example.org>", to: me, subject: "Offer for the garden house", date: ago(3), messageId: "<offer-2@example.org>", references: ["<offer-1@example.org>"], inReplyTo: "<offer-1@example.org>", text: "Hi Anna,\n\nthe carpenter can start on the 14th. Could you tell me by Friday whether we take the oak or the larch?\n\nBest,\nTom", files: [{ name: "Offer garden house.pdf", type: "application/pdf", content: samplePdf(["Offer for the garden house", "Oak: 4,800 euros", "Larch: 3,950 euros", "Both with foundation and roof, without paint.", "The offer holds until 31 January."]) }] },
		{ from: "Miriam Okafor <miriam@example.org>", to: me, cc: "Jonas Lind <jonas@example.org>", subject: "Dinner on Saturday? 🍝", date: ago(7), text: "Hey you two,\n\nare you still free on Saturday evening? I'd book the table at the harbour for half past seven.\n\nMiriam" },
		{ from: "Kita Sonnenschein <leitung@kita.example.org>", to: me, subject: "Einverständnis für den Ausflug", date: ago(26), html: "<p>Liebe Frau Becker,</p><p>am Donnerstag fahren wir in den <b>Tierpark</b>. Bitte geben Sie uns <u>bis Mittwoch</u> Bescheid, ob Ihr Kind mitfährt.</p><p>Herzliche Grüße<br>Das Team der Kita</p>" },
		{ from: "Jonas Lind <jonas@example.org>", to: me, subject: "Photos from the lake", date: ago(50), flags: ["\\Seen"], messageId: "<lake-1@example.org>", text: "Here is the link with all the photos: https://photos.example.org/lake\n\nWhich ones shall I print?" },
		{ from: "Paper & Pen <news@shop.example.org>", to: me, subject: "20% off everything until Sunday", date: ago(5), headers: { "List-Unsubscribe": "<https://shop.example.org/stop>", "Precedence": "bulk" }, html: "<h1>Sale!</h1><p>Only until Sunday.</p>" },
		{ from: "City Library <no-reply@library.example.org>", to: me, subject: "Two books are due soon", date: ago(20), text: "Two of your books are due on Monday." },
	];
	const sent = [
		{ from: me, to: "Tom Reiter <tom.reiter@example.org>", subject: "Offer for the garden house", date: ago(30), messageId: "<offer-1@example.org>", text: "Hi Tom, did the carpenter answer yet?\n\nAnna" },
		{ from: me, to: "Jonas Lind <jonas@example.org>", subject: "Re: Photos from the lake", date: ago(48), inReplyTo: "<lake-1@example.org>", references: ["<lake-1@example.org>"], text: "The one with the boat, please!\n\nAnna" },
	];
	return { address, messages, sent };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const day = sampleDay();
	const password = "sample-password";
	const service = await startMailStandIn({ ...day, password });
	console.log(`A mail service with a sample day is running on this computer.

  Address and user name   ${day.address}
  Password                ${password}
  Incoming mail (IMAP)    127.0.0.1, port ${service.imapPort}, no encryption
  Outgoing mail (SMTP)    127.0.0.1, port ${service.smtpPort}, no encryption

Mail you send is kept here and goes nowhere. Stop it with Ctrl+C.`);
}
