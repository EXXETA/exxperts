// The files that came with a mail, and the ones that go with one. The app says where a file is put or
// read from (mail-files.ts); what the person saw in the question is what is sent, byte for byte, or
// nothing is.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { findMessage, readStructure } from "./mail-message.mjs";
import { FILES_SAVED, PlainError } from "./mail-settings.mjs";
import { count, oneLine, saySize, sayPerson, wrapForeign } from "./mail-text.mjs";
import { DISGUISE } from "./recipient.mjs";

/** As much as a room can read of one file, and what fits through most mail servers. */
export const ONE_FILE = 25 * 1024 * 1024;
const ALL_FILES = 50 * 1024 * 1024;
const MOST_FILES = 20;
const PIECE = 1024 * 1024;

const plainName = (name) => oneLine(name, 300).normalize("NFC").toLowerCase();

/** The bytes of a part as they were before they were packed into the mail. */
export function unpack(bytes, encoding) {
	const how = String(encoding).toLowerCase().trim();
	if (how === "base64") return Buffer.from(bytes.toString("latin1"), "base64");
	if (how === "quoted-printable") return Buffer.from(bytes.toString("latin1").replace(/=[ \t]*(?:\r?\n|$)/g, "").replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1");
	return bytes;
}

export async function fetchPart(session, uid, part) {
	const pieces = [];
	let start = 0;
	// Packed, a file is about a third larger.
	while (start <= ONE_FILE * 1.4) {
		const [fetched] = await session.fetch([uid], { bodyParts: [{ key: part, start, maxLength: PIECE }] });
		const piece = fetched?.bodyParts?.get(part);
		if (!piece?.length) return pieces.length ? Buffer.concat(pieces) : null;
		pieces.push(piece);
		start += piece.length;
		// Shorter is the end; longer is a server that sends the whole part whatever it is asked for.
		if (piece.length !== PIECE) return Buffer.concat(pieces);
	}
	return null;
}

/** `into`: the empty folder the app made for this call; the app moves what is in it to the room. */
export async function saveAttachments(session, { id, names, into }) {
	if (!into) throw new PlainError("Attachments can't be opened from here.");
	const message = await findMessage(session, id, { query: { bodyStructure: true } });
	const { files, inline } = readStructure(message.structure);
	const there = files.filter((file) => file.part);
	const wanted = names?.map(plainName);
	const list = wanted ? [...there, ...inline].filter((file) => wanted.includes(plainName(file.name))) : there.length ? there : inline;
	const missing = wanted ? names.filter((name) => !list.some((file) => plainName(file.name) === plainName(name))) : [];
	const say = (all) => wrapForeign(all.map((file) => `- ${oneLine(file.name, 200)} (${saySize(file.size)})`).join("\n"));
	if (missing.length) throw new PlainError(`This mail has no attachment ${missing.slice(0, 5).map((name) => `"${oneLine(name, 120)}"`).join(", ")}. ${there.length + inline.length ? `It has:\n${say([...there, ...inline].slice(0, 50))}` : "It has none."}`);
	if (!list.length) throw new PlainError(files.length ? "The only thing attached to this mail is another mail, and read_mail shows that one's text." : "Nothing is attached to this mail.");
	if (list.length > MOST_FILES) throw new PlainError(`This mail has ${list.length} attachments, and at most ${MOST_FILES} can be opened at once. Name the ones you need in \`names\`:\n${say(list.slice(0, 50))}`);

	const saved = [];
	const left = [];
	let taken = 0;
	for (const file of list) {
		if (file.size > ONE_FILE || taken + (file.size ?? 0) > ALL_FILES) {
			left.push({ ...file, why: "too large" });
			continue;
		}
		const packed = await fetchPart(session, message.uid, file.part);
		const bytes = packed && unpack(packed, file.encoding);
		if (!bytes || bytes.length > ONE_FILE || taken + bytes.length > ALL_FILES) {
			left.push({ ...file, why: bytes ? "too large" : "not given by the mail server" });
			continue;
		}
		taken += bytes.length;
		const place = String(saved.length);
		// Written over when a connection that broke made this call start again.
		const handle = await open(path.join(into, place), "w", 0o600);
		try {
			await handle.writeFile(bytes);
		} finally {
			await handle.close();
		}
		saved.push({ file: place, name: oneLine(file.name, 300), size: bytes.length });
	}
	const others = names ? [] : there.length ? inline : [];
	const about = wrapForeign([
		`From the mail "${message.subject}" by ${sayPerson(message.from)}:`,
		...saved.map((file) => `- ${file.name} (${saySize(file.size)})`),
		...left.map((file) => `- ${oneLine(file.name, 200)} (${saySize(file.size)}): not opened, ${file.why}`),
	].join("\n"));
	if (!saved.length) throw new PlainError(`Nothing could be opened.\n${about}`);
	return { text: `${about}${others.length ? `\n${count(others.length, "picture")} in the text ${others.length === 1 ? "was" : "were"} left out: ${others.length === 1 ? "it is" : "they are"} often only a logo. To open one, name it: ${wrapForeign(others.slice(0, 20).map((file) => oneLine(file.name, 120)).join(", "))}` : ""}`, meta: { [FILES_SAVED]: saved } };
}

/** The files the person saw in the question, as nodemailer takes them: read once, and only if they are still those. */
export async function filesToSend({ files = [], attached = [] }) {
	if (files.length !== attached.length) throw new PlainError("Nothing was sent. Files can't be sent from here.");
	const ready = [];
	let taken = 0;
	for (const { name, path: place, size, sha256 } of attached) {
		if (DISGUISE.test(name) || /[\r\n/\\]/.test(name)) throw new PlainError("Nothing was sent. A file's name has hidden characters in it.");
		taken += size;
		if (size > ONE_FILE || taken > ONE_FILE) throw new PlainError("Nothing was sent. The files are more than 25 MB together, which mail servers don't take.");
		const bytes = await readAsSeen(place, size);
		if (!bytes || createHash("sha256").update(bytes).digest("hex") !== sha256) throw new PlainError(`Nothing was sent. "${oneLine(name, 200)}" was changed or moved since the person was asked about it, so they have to see it again.`);
		ready.push({ filename: name, content: bytes });
	}
	return ready;
}

async function readAsSeen(place, size) {
	let handle;
	try {
		handle = await open(place, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
		const now = await handle.stat();
		// A second name for the file could stand outside the room (sent-file.ts); one put in its place since the question is caught here.
		return now.isFile() && now.nlink <= 1 && now.size === size ? await handle.readFile() : null;
	} catch {
		return null;
	} finally {
		await handle?.close();
	}
}
