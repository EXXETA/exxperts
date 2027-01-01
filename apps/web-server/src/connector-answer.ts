/**
 * What a connector's answer becomes in a room. The protocol lets a tool send more than text: pictures, sound, files whole,
 * links to files it holds, and data beside or instead of its words. The adapter hands on the text alone and puts the rest
 * into the chat as unreadable characters, or drops it. Here a file, a sound and a picture go to the room's Files, as what
 * comes with a mail does (everyday-apps/mail-files.ts), the picture is shown in the chat, data is written out where the
 * words don't have it, and a text too long for a chat becomes a file the room reads in parts.
 *
 * A picture's own bytes say what it is, not the connector: an AI refuses the whole request, and with it every later message
 * of the chat, over one picture whose type isn't as said or isn't one it takes.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { alreadyThere } from "./everyday-apps/mail-files.js";
import { moveForeignFileOntoShelf, sanitizeShelfFilename } from "./persistent-room-shelf.js";
import { pictureSize } from "./pictures/picture-size.js";

const MOST_FILES = 10;
const MOST_BYTES = 50 * 1024 * 1024;
/** About 20,000 tokens. Past it an answer would crowd the chat out, or not fit a small AI at all. */
const LONGEST_TEXT = 80_000;
const START_OF_LONG_TEXT = 8_000;
/** An icon beside a name isn't something to keep. */
const SMALLEST_PICTURE = 64;
/** The room looks at a page this way, often many times in one answer: for its own eyes, not for the person's Files. */
const LOOKS_AT_A_SCREEN = /screen_?-?shot|snapshot/i;

type Part = Record<string, unknown>;
export type AnswerPart = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface FileThatCame { path: string; created: true; roomFile: string; picture?: { width: number; height: number } }
export interface ConnectorAnswer { content: AnswerPart[]; files: FileThatCame[] }

const isRecord = (value: unknown): value is Part => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value : "");
const text = (value: string): AnswerPart => ({ type: "text", text: value });

const EXTENSIONS: Readonly<Record<string, string>> = {
	"application/pdf": "pdf", "application/zip": "zip", "application/json": "json", "application/xml": "xml", "text/xml": "xml", "text/csv": "csv", "text/html": "html", "text/markdown": "md", "text/calendar": "ics", "text/plain": "txt",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
	"application/msword": "doc", "application/vnd.ms-excel": "xls", "application/vnd.ms-powerpoint": "ppt", "application/rtf": "rtf", "application/epub+zip": "epub",
	"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp", "image/tiff": "tiff", "image/heic": "heic", "image/avif": "avif",
	"audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/ogg": "ogg", "audio/flac": "flac", "audio/aac": "aac", "audio/mp4": "m4a", "audio/webm": "webm", "video/mp4": "mp4", "video/webm": "webm",
};
const plainType = (mimeType: unknown): string => words(mimeType).split(";")[0]!.trim().toLowerCase();

/** The type a picture's first bytes give, of those every AI takes. */
function pictureType(bytes: Buffer): string | null {
	if (bytes.length < 16) return null;
	if (bytes.readUInt32BE(0) === 0x89504e47) return "image/png";
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (/^GIF8[79]a/.test(bytes.toString("latin1", 0, 6))) return "image/gif";
	return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
}

/** Whether it is there to its end: one that broke off is refused by an AI as much as one that never was a picture. */
function isWhole(bytes: Buffer, type: string): boolean {
	if (type === "image/png") return bytes.lastIndexOf("IEND") !== -1;
	if (type === "image/jpeg") return bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) !== -1;
	return type !== "image/webp" || bytes.readUInt32LE(4) + 8 <= bytes.length;
}

/** What was sent as base64, also by a connector that writes it as an address of its own ("data:image/png;base64,…"). */
function bytesOf(data: unknown): Buffer | null {
	const sent = words(data).replace(/^data:[^,]{0,200},/, "");
	const bytes = Buffer.from(sent, "base64");
	return bytes.length > 0 ? bytes : null;
}

/** The last part of a document's address, where that reads as a file's name. */
function nameInAddress(address: string): string {
	const last = address.split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? "";
	try {
		return decodeURIComponent(last);
	} catch {
		return last;
	}
}

const megabytes = (bytes: number): string => `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;

/**
 * True when `text` says what `data` holds already, as most connectors write it: then it isn't said twice. A summary that
 * leaves most of the data out ("Found 3 tasks") doesn't.
 */
function saysIt(said: string, data: unknown): boolean {
	const values: string[] = [];
	const gather = (value: unknown): void => {
		if (values.length >= 500) return;
		if (Array.isArray(value)) value.forEach(gather);
		else if (isRecord(value)) Object.values(value).forEach(gather);
		else if (value !== null && value !== undefined && value !== "" && typeof value !== "boolean") values.push(String(value));
	};
	gather(data);
	if (values.length === 0) return said.trim() !== "";
	// A text inside JSON has its quotes and line ends written out.
	const there = values.filter((value) => said.includes(value) || said.includes(JSON.stringify(value).slice(1, -1))).length;
	return there / values.length >= 0.9;
}

/** Files on their way into the room's Files, for one answer. */
class Saving {
	readonly files: FileThatCame[] = [];
	private bytes = 0;
	constructor(private readonly roomId: string) {}

	/** The name it has there, or why it isn't there, for the room. */
	save(bytes: Buffer, wanted: string, picture?: FileThatCame["picture"]): { name: string } | { why: string } {
		if (this.files.length >= MOST_FILES) return { why: `not saved: ${MOST_FILES} files of one answer are kept` };
		if (this.bytes + bytes.length > MOST_BYTES) return { why: `not saved: with ${megabytes(bytes.length)} it is too large` };
		const waiting = path.join(os.tmpdir(), `exxperts-connector-file-${randomUUID()}`);
		try {
			const name = sanitizeShelfFilename(wanted.replace(/[<>:"|?*]/g, "_"));
			fs.writeFileSync(waiting, bytes, { flag: "wx", mode: 0o600 });
			const saved = alreadyThere(this.roomId, name, bytes) ?? moveForeignFileOntoShelf(this.roomId, waiting, name, "app");
			this.bytes += bytes.length;
			if (!this.files.some((file) => file.roomFile === saved)) this.files.push({ path: saved, created: true, roomFile: saved, ...(picture ? { picture } : {}) });
			return { name: saved };
		} catch (error) {
			console.warn(`[connectors] a file a connector sent couldn't be saved: ${error instanceof Error ? error.name : "Error"}`);
			return { why: "it couldn't be saved" };
		} finally {
			fs.rmSync(waiting, { force: true });
		}
	}
}

/**
 * `raw`: the connector's answer as it came, a tool's (`content`) or a document's (`contents`). `connector`: as the person
 * knows it, for a file that came without a name. Null for an answer that isn't one.
 */
export function readConnectorAnswer(roomId: string, raw: unknown, { connector, tool = "" }: { connector: string; tool?: string }): ConnectorAnswer | null {
	if (!isRecord(raw)) return null;
	const parts = (Array.isArray(raw.content) ? raw.content : Array.isArray(raw.contents) ? raw.contents.map((resource) => ({ type: "document", resource })) : []).filter(isRecord);
	const saving = new Saving(roomId);
	const content: AnswerPart[] = [];
	const named = (name: string, type: string, otherwise: string): string => {
		const extension = EXTENSIONS[type];
		const base = name.trim() || `${connector} ${otherwise}`;
		return extension && !/\.[a-z0-9]{1,8}$/i.test(base) ? `${base}.${extension}` : base;
	};
	const keep = (bytes: Buffer, name: string, what: string): void => {
		const saved = saving.save(bytes, name);
		content.push(text("name" in saved ? `[${what}: "${saved.name}"]` : `[${what}: "${name}", ${saved.why}]`));
	};
	/** Any whole file. A picture every AI takes is shown to it and to the person, any other file only kept. */
	const take = (data: unknown, mimeType: unknown, name: string, what: "File" | "Picture" | "Sound"): void => {
		const bytes = bytesOf(data);
		if (!bytes) return void content.push(text(`[${what}${name ? `: "${name}"` : ""}, empty]`));
		const type = pictureType(bytes);
		const size = pictureSize(bytes);
		// One that begins as a picture and doesn't go on as one would spoil every later message to the AI: it is only a file.
		if (!type || !size || !isWhole(bytes, type)) return keep(bytes, named(name, plainType(mimeType), what.toLowerCase()), what);
		content.push({ type: "image", data: bytes.toString("base64"), mimeType: type });
		if (LOOKS_AT_A_SCREEN.test(tool) || (size.width < SMALLEST_PICTURE && size.height < SMALLEST_PICTURE)) return;
		const wanted = named(name, type, "picture"), saved = saving.save(bytes, wanted, size);
		if (!("name" in saved)) content.push(text(`[Picture: "${wanted}", ${saved.why}]`));
	};
	const say = (said: string, name: string, type = ""): void => {
		if (said.length <= LONGEST_TEXT) return void content.push(text(said));
		const saved = saving.save(Buffer.from(said), named(name, type || (/^\s*[[{]/.test(said) ? "application/json" : "text/plain"), "answer"));
		content.push(text(`${said.slice(0, START_OF_LONG_TEXT)}\n\n[This is the start. The whole answer has ${said.length.toLocaleString("en-US")} characters${"name" in saved ? ` and is in "${saved.name}": read there what you need` : `, ${saved.why}: ask for less at once`}.]`));
	};

	for (const part of parts) {
		const resource = isRecord(part.resource) ? part.resource : {};
		const address = words(resource.uri) || words(part.uri);
		const name = words(part.name) || words(resource.name) || nameInAddress(address);
		if (part.type === "text") say(words(part.text), "");
		else if (part.type === "image") take(part.data, part.mimeType, name, "Picture");
		else if (part.type === "audio") take(part.data, part.mimeType, name, "Sound");
		else if (part.type === "resource_link") content.push(text([`[Link: ${words(part.title) || name || "without a name"}]`, address, words(part.description)].filter(Boolean).join("\n")));
		else if (part.type !== "resource" && part.type !== "document") say(JSON.stringify(part), "");
		else if (typeof resource.blob === "string") take(resource.blob, resource.mimeType, name, "File");
		else if (typeof resource.text === "string") say(part.type === "document" ? resource.text : `[Document: ${address || name}]\n${resource.text}`, name, plainType(resource.mimeType));
		else content.push(text(`[Document: ${address || name}, empty]`));
	}

	if (raw.structuredContent !== undefined && raw.structuredContent !== null) {
		const said = parts.map((part) => (part.type === "text" ? words(part.text) : isRecord(part.resource) ? words(part.resource.text) : "")).join("\n");
		if (!saysIt(said, raw.structuredContent)) say(JSON.stringify(raw.structuredContent), "", "application/json");
	}
	return { content: content.some((part) => part.type === "image" || part.text !== "") ? content : [], files: saving.files };
}

/** What the room reads once pictures came. Files have the line mail has (savedLine). */
export const picturesLine = (names: readonly string[]): string => `The person sees ${names.length === 1 ? "this picture" : "these pictures"} in the chat, and in this room's Files: ${names.map((name) => `"${name}"`).join(", ")}.`;
