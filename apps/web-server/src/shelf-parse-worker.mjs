// Shelf reading-copy parser worker (files core slice).
//
// Runs OUTSIDE the server process on purpose: pdf is THE hostile format, so a
// malicious or pathological document must at worst cost this worker its life
// (the driver kills it on timeout), never the server. A CHILD PROCESS, not a
// worker thread: pdfjs loads a native addon (@napi-rs/canvas) even for text
// extraction, and a thread cannot fence native code — an access violation in
// the addon kills the whole process, which on Windows happens deterministically
// whenever the last thread that loaded the addon exits (nodejs/node#43122).
// Only a process boundary makes the blast fence real. Plain .mjs, not
// TypeScript, so `fork()` with a bare node works identically under tsx in dev
// and in the shipped payload — the server has no build step. No tools, no
// network, no state access: the worker receives one absolute path (a
// workbook: its bytes in the driver's first message) plus caps as its single
// JSON argv, extracts text, and posts the result over IPC.
import fs from "node:fs";

const post = (message) => {
	if (typeof process.send !== "function") {
		console.error("shelf parse worker was started without an IPC channel; the shelf reading driver must fork() it");
		process.exit(1);
	}
	// Exit through the send callback so the message is fully flushed first —
	// pdfjs can leave timers alive that would otherwise keep the process up.
	process.send(message, () => process.exit(0));
};

function decodeXmlEntities(value) {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
		.replace(/&amp;/g, "&");
}

async function parsePdf(buffer, maxPages) {
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const task = getDocument({
		data: new Uint8Array(buffer),
		// Embedded JavaScript in the PDF is never evaluated; fonts stay data.
		isEvalSupported: false,
		disableFontFace: true,
		useSystemFonts: false,
	});
	const doc = await task.promise;
	const totalPages = doc.numPages;
	const readPages = Math.min(totalPages, maxPages);
	const parts = [];
	for (let pageNumber = 1; pageNumber <= readPages; pageNumber += 1) {
		const page = await doc.getPage(pageNumber);
		const content = await page.getTextContent();
		let pageText = "";
		for (const item of content.items) {
			if (typeof item.str === "string") pageText += item.str;
			if (item.hasEOL) pageText += "\n";
		}
		parts.push(`[page ${pageNumber}]\n${pageText.trim()}`);
		page.cleanup();
	}
	await doc.destroy();
	let text = parts.join("\n\n");
	if (totalPages > readPages) {
		text += `\n\n[stopped at the ${readPages}-page cap; the document has ${totalPages} pages]`;
	}
	return { text, pages: totalPages };
}

// ── Vision paths (vision slice) ─────────────────────────────────────────────
// Image decode and PDF page rendering live in THIS worker on purpose: both run
// native decode paths (@napi-rs/canvas) over hostile bytes, so they get the
// same blast fence as text extraction — a crash or hang costs the worker, the
// driver's timeout reports an honest failure, and the event loop never blocks.

async function loadNapiCanvas() {
	try {
		return await import("@napi-rs/canvas");
	} catch {
		// Optional native dep (pdfjs-dist ships it as an optionalDependency): a
		// platform without the prebuilt binary loses vision, never the server.
		throw new Error("image rendering is unavailable on this system (@napi-rs/canvas could not be loaded)");
	}
}

// Native decoders allocate OUTSIDE the V8 heap, so the worker's JS memory cap
// cannot contain a decompression bomb (a tiny file declaring huge dimensions).
// The containment is this pre-check: dimensions read from the FORMAT HEADER,
// pure JS, before any native decode — over-budget or unparseable-but-large
// files refuse without decoding a single pixel.
const MAX_DECODE_PIXELS = 40_000_000;
const MAX_UNKNOWN_DIMENSION_BYTES = 2 * 1024 * 1024;

function sniffImageDimensions(buffer) {
	// PNG: IHDR width/height, big-endian u32 right after the 8-byte signature + chunk header.
	if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50) {
		return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
	}
	// JPEG: first SOF0/1/2 segment carries height u16 @+5, width u16 @+7.
	if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
		let at = 2;
		while (at + 9 < buffer.length) {
			if (buffer[at] !== 0xff) { at += 1; continue; }
			const marker = buffer[at + 1];
			if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
				return { width: buffer.readUInt16BE(at + 7), height: buffer.readUInt16BE(at + 5) };
			}
			if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd9)) { at += 2; continue; }
			at += 2 + buffer.readUInt16BE(at + 2);
		}
		return null;
	}
	// GIF: logical screen size, u16 little-endian at 6/8.
	if (buffer.length >= 10 && buffer[0] === 0x47 && buffer[1] === 0x49) {
		return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
	}
	// WEBP: VP8X extended header (24-bit minus-one), VP8L lossless (14-bit
	// minus-one), or VP8 lossy frame header (14-bit).
	if (buffer.length >= 30 && buffer.subarray(8, 12).toString("latin1") === "WEBP") {
		const chunk = buffer.subarray(12, 16).toString("latin1");
		if (chunk === "VP8X") {
			return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
		}
		if (chunk === "VP8L" && buffer[20] === 0x2f) {
			const bits = buffer.readUInt32LE(21);
			return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
		}
		if (chunk === "VP8 ") {
			return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
		}
		return null;
	}
	return null;
}

function assertDecodableImageBudget(buffer) {
	const dims = sniffImageDimensions(buffer);
	if (dims) {
		if (dims.width < 1 || dims.height < 1) throw new Error("the image header declares a degenerate size");
		if (dims.width * dims.height > MAX_DECODE_PIXELS) {
			throw new Error(`the image is too large to read visually (${dims.width}x${dims.height} exceeds the ${Math.round(MAX_DECODE_PIXELS / 1_000_000)} megapixel budget)`);
		}
		return;
	}
	if (buffer.length > MAX_UNKNOWN_DIMENSION_BYTES) {
		throw new Error("the image's dimensions could not be verified from its header, so it is not decoded");
	}
}

function encodeJpegBase64(canvasModule, canvas) {
	const jpeg = canvas.toBuffer("image/jpeg", 82);
	return { imageBase64: jpeg.toString("base64"), mimeType: "image/jpeg" };
}

/**
 * An image prepared for provider vision. Small originals pass through
 * unchanged (no recompression); anything over the pixel/byte caps is decoded
 * and downscaled onto a canvas, re-encoded as JPEG. Decode happens here even
 * for the pass-through probe: dimensions come from the decoder, not headers.
 */
async function prepareImage(buffer, { maxDimension, maxPassthroughBytes, mimeType }) {
	assertDecodableImageBudget(buffer);
	const canvasModule = await loadNapiCanvas();
	const image = await canvasModule.loadImage(buffer);
	const width = Number(image.width) || 0;
	const height = Number(image.height) || 0;
	if (width < 1 || height < 1) throw new Error("the image could not be decoded");
	// Pass through the ORIGINAL bytes only when they are plausible for the
	// picture: within the caps AND within a generous byte-per-pixel budget.
	// Bytes beyond that are not picture (trailing garbage after the image data
	// decodes fine and would otherwise ride into the room's context verbatim),
	// so such a file goes down the re-encode path, which keeps only pixels.
	const plausibleBytes = Math.max(64 * 1024, width * height);
	if (buffer.length <= Math.min(maxPassthroughBytes, plausibleBytes) && width <= maxDimension && height <= maxDimension) {
		return { imageBase64: buffer.toString("base64"), mimeType, width, height, downscaled: false };
	}
	const scale = Math.min(1, maxDimension / Math.max(width, height));
	const outWidth = Math.max(1, Math.round(width * scale));
	const outHeight = Math.max(1, Math.round(height * scale));
	const canvas = canvasModule.createCanvas(outWidth, outHeight);
	const context = canvas.getContext("2d");
	context.drawImage(image, 0, 0, outWidth, outHeight);
	const encoded = encodeJpegBase64(canvasModule, canvas);
	if (encoded.imageBase64.length > maxPassthroughBytes * 2) throw new Error("the image is too large to pass to vision even after downscaling");
	return { ...encoded, width: outWidth, height: outHeight, downscaled: true };
}

/**
 * PDF pages rendered to JPEG for provider vision (the scanned-document path).
 * Renders a bounded window [firstPage, firstPage+pageCount) at a bounded pixel
 * budget per page; embedded JavaScript is never evaluated.
 */
async function rasterizePdf(buffer, { firstPage, pageCount, targetWidth, maxPixels }) {
	await loadNapiCanvas(); // fail fast with the honest reason before pdfjs asks for it
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const task = getDocument({
		data: new Uint8Array(buffer),
		isEvalSupported: false,
		disableFontFace: true,
		useSystemFonts: false,
	});
	const doc = await task.promise;
	const totalPages = doc.numPages;
	const start = Math.min(Math.max(1, firstPage), totalPages);
	const end = Math.min(start + pageCount - 1, totalPages);
	const canvasModule = await loadNapiCanvas();
	const pages = [];
	for (let pageNumber = start; pageNumber <= end; pageNumber += 1) {
		const page = await doc.getPage(pageNumber);
		const base = page.getViewport({ scale: 1 });
		if (base.width < 1 || base.height < 1) throw new Error(`page ${pageNumber} has a degenerate size`);
		// Pixel budget first, target width second, never upscale beyond 4x: a
		// hostile /MediaBox cannot demand a gigapixel canvas.
		let scale = Math.min(targetWidth / base.width, 4);
		if (base.width * scale * (base.height * scale) > maxPixels) {
			scale = Math.sqrt(maxPixels / (base.width * base.height));
		}
		const width = Math.max(1, Math.floor(base.width * scale));
		const height = Math.max(1, Math.floor(base.height * scale));
		const viewport = page.getViewport({ scale });
		const canvas = canvasModule.createCanvas(width, height);
		const context = canvas.getContext("2d");
		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, width, height);
		await page.render({ canvasContext: context, viewport }).promise;
		const encoded = encodeJpegBase64(canvasModule, canvas);
		pages.push({ page: pageNumber, ...encoded });
		page.cleanup();
	}
	await doc.destroy();
	return { pages, totalPages };
}

// ── Office zips (docx, pptx, and the xlsx check) ───────────────────────────
// A zip declares its own sizes, and a hostile one lies: a few kilobytes can
// inflate to gigabytes. So nothing here trusts a declared size. The entry
// count is read from the zip's end record before any entry is listed, and
// every entry read is inflated as a stream and counted as it comes, against a
// cap per entry and one across the file. Over any cap the read stops and says
// "too large", the code the driver keeps the file as too large to read under.

class TooLarge extends Error {
	constructor(what) {
		super(`the file is too large to read (${what})`);
		this.code = "too_large";
	}
}

/** The entry count a zip's end record declares, or null when there is no end record to read. */
function declaredZipEntries(buffer) {
	const floor = Math.max(0, buffer.length - 22 - 0xffff);
	for (let at = buffer.length - 22; at >= floor; at -= 1) {
		if (buffer.readUInt32LE(at) === 0x06054b50) return buffer.readUInt16LE(at + 10);
	}
	return null;
}

async function openZip(buffer, caps) {
	const declared = declaredZipEntries(buffer);
	if (declared !== null && declared > caps.maxEntries) throw new TooLarge(`${declared} entries`);
	const { default: JSZip } = await import("jszip");
	const zip = await JSZip.loadAsync(buffer);
	// The end record can understate what the central directory holds.
	const listed = Object.keys(zip.files).length;
	if (listed > caps.maxEntries) throw new TooLarge(`${listed} entries`);
	return { zip, inflated: 0, caps };
}

/** One entry's bytes, inflated as a stream and counted against the caps; `keep` false only counts. */
function inflateCapped(opened, entry, keep = true) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		let done = false;
		const stream = entry.internalStream("uint8array");
		stream
			.on("data", (chunk) => {
				if (done) return;
				size += chunk.length;
				opened.inflated += chunk.length;
				if (size > opened.caps.maxEntryBytes || opened.inflated > opened.caps.maxTotalBytes) {
					done = true;
					stream.pause();
					reject(new TooLarge(size > opened.caps.maxEntryBytes ? `${entry.name} inflates past the cap` : "the entries inflate past the cap"));
					return;
				}
				if (keep) chunks.push(Buffer.from(chunk));
			})
			.on("error", (error) => { if (!done) { done = true; reject(error); } })
			.on("end", () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } })
			.resume();
	});
}

/** A zip entry's text, UTF-8 or UTF-16 by its byte order mark, or null when the zip has no entry of that name. */
async function zipText(opened, name) {
	const entry = opened.zip.file(name);
	if (!entry) return null;
	const bytes = await inflateCapped(opened, entry);
	const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
	return new TextDecoder(encoding).decode(bytes);
}

async function parseDocx(buffer, caps) {
	const opened = await openZip(buffer, caps);
	const documentXml = await zipText(opened, "word/document.xml");
	if (documentXml === null) throw new Error("not a readable .docx document (word/document.xml missing)");
	const parts = [...relationships(await zipText(opened, "word/_rels/document.xml.rels"), "word/").values()];
	const partsOf = async (kind) => {
		const texts = [];
		for (const { part, type } of parts) if (type.endsWith(`/${kind}`)) texts.push((await zipText(opened, part)) ?? "");
		return texts;
	};
	const asides = { comment: new Map(), footnote: new Map(), endnote: new Map(), given: { footnote: 0, endnote: 0 }, changed: false };
	// Comments first: a footnote may carry one.
	for (const kind of ["comment", "footnote", "endnote"]) {
		for (const xml of await partsOf(`${kind}s`)) wordText(xml, asides);
	}
	const top = new Set();
	for (const kind of ["header", "footer"]) {
		for (const xml of await partsOf(kind)) {
			const text = onOneLine(wordText(xml, asides));
			if (text) top.add(`[page ${kind}: ${text}]`);
		}
	}
	const text = wordText(documentXml, asides);
	if (asides.changed) top.add("[This document has tracked changes: text marked [removed: …] was taken out and [added: …] was put in.]");
	return { text: [...top, text].join("\n"), pages: null };
}

const onOneLine = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");

/** Elements that hold the text a reader sees; a field's code and a drawing's numbers are text too, but never shown. */
const WORD_TEXT_TAGS = new Set(["w:t", "w:delText", "m:t", "a:t"]);
const WORD_CHANGES = { "w:del": "removed", "w:moveFrom": "removed", "w:ins": "added", "w:moveTo": "added" };
const WORD_CELL_CHANGES = { "w:cellDel": "removed", "w:cellIns": "added" };
const WORD_CHARACTERS = { "w:tab": "\t", "w:ptab": "\t", "w:br": "\n", "w:cr": "\n", "w:noBreakHyphen": "-" };
/** What a document shows that has no text to read, and the word that names it. */
const NOT_READ = { "pic:pic": "picture", "v:imagedata": "picture", "p:pic": "picture", "c:chart": "chart", "dgm:relIds": "diagram" };

/**
 * One part of a Word file as plain text, a line to each paragraph: tracked
 * changes marked as what was removed and what was added, and the comments and
 * notes in `asides` where they stand. A part that holds comments or notes
 * puts each in `asides` by its id instead, for the parts read after it.
 */
function wordText(xml, asides) {
	// Word's own prefix is "w"; a file another program wrote may have another, or none.
	const prefixes = new Set(["w"]);
	for (const [, prefix = ""] of xml.slice(0, 8192).matchAll(/xmlns(?::([\w.-]+))?=["'][^"']*\/wordprocessingml\/(?:2006\/)?main["']/g)) prefixes.add(prefix);
	const wordName = (name) => {
		const colon = name.indexOf(":");
		return prefixes.has(name.slice(0, Math.max(colon, 0))) ? `w:${name.slice(colon + 1)}` : name;
	};
	const wordAttribute = (body, name) => {
		for (const prefix of prefixes) {
			const value = xmlAttribute(body, prefix ? `${prefix}:${name}` : name);
			if (value !== null) return value;
		}
		return null;
	};
	let out = [];
	let aside = null;
	let inText = false;
	let inTabStops = false;
	let fallbacks = 0;
	// The table rows and cells open now, each with the change its own properties mark it with: all its text is in it.
	const boxes = [];
	let inRowProperties = false;
	const open = { removed: 0, added: 0 };
	let marked = null;
	const mark = (change) => {
		if (change === marked) return;
		if (marked) out.push("]");
		if (change) {
			out.push(`[${change}: `);
			asides.changed = true;
		}
		marked = change;
	};
	const write = (text) => {
		// Text added and then removed again is removed. A mark never runs over a line's end.
		mark(text === "\n" ? null : open.removed > 0 ? "removed" : open.added > 0 ? "added" : null);
		out.push(text);
	};
	const written = () => {
		mark(null);
		return out.join("").split("\n").map((line) => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
	};
	for (const token of xmlTokens(xml)) {
		// The fallback repeats, for old programs, what stands beside it.
		if (token.name === "mc:Fallback" && !token.selfClosing) fallbacks += token.closing ? -1 : 1;
		if (fallbacks > 0) continue;
		if (token.text !== undefined) {
			if (inText) write(token.raw ? token.text : decodeXmlEntities(token.text));
			continue;
		}
		const { closing, selfClosing, body } = token;
		const name = wordName(token.name);
		const kind = name.startsWith("w:") ? name.slice(2) : "";
		if (WORD_TEXT_TAGS.has(name)) inText = !closing && !selfClosing;
		else if (name === "w:tabs") inTabStops = !closing && !selfClosing;
		else if (name === "w:trPr") inRowProperties = !closing && !selfClosing;
		else if (name === "w:tr" || name === "w:tc") {
			if (!closing) boxes.push(null);
			else if (boxes.at(-1)) open[boxes.pop()] -= 1;
			else boxes.pop();
		} else if ((inRowProperties ? WORD_CHANGES : WORD_CELL_CHANGES)[name]) {
			if (!closing && boxes.at(-1) === null) open[(boxes[boxes.length - 1] = (inRowProperties ? WORD_CHANGES : WORD_CELL_CHANGES)[name])] += 1;
		} else if (WORD_CHANGES[name] && !selfClosing) open[WORD_CHANGES[name]] += closing ? -1 : 1;
		else if (name === "w:p" && closing) write("\n");
		else if (kind === "comment" || kind === "footnote" || kind === "endnote") {
			if (closing && aside) asides[kind].set(aside.id, { ...aside, text: onOneLine(written()) });
			aside = closing ? null : { id: wordAttribute(body, "id"), from: wordAttribute(body, "author") };
			out = [];
		} else if (closing) continue;
		else if (WORD_CHARACTERS[name] && !inTabStops) write(WORD_CHARACTERS[name]);
		else if (NOT_READ[name]) write(`[${NOT_READ[name]}, not read]`);
		else if (kind === "commentReference" || kind === "footnoteReference" || kind === "endnoteReference") {
			const where = kind.slice(0, -"Reference".length);
			const id = wordAttribute(body, "id");
			const found = asides[where].get(id);
			// Each is given once, where it stands, so a file that points at one again and again stays its size.
			asides[where].delete(id);
			if (!found) write(`[${where}, not read]`);
			else if (where === "comment") write(`[comment from ${found.from || "someone unnamed"}: ${found.text}]`);
			else write(`[${where} ${(asides.given[where] += 1)}: ${found.text}]`);
		}
	}
	return written();
}

/** Every entry of a zip inflated and counted, nothing kept: a workbook before the spreadsheet engine reads it. */
async function checkZip(buffer, caps) {
	const opened = await openZip(buffer, caps);
	for (const entry of Object.values(opened.zip.files)) {
		if (!entry.dir) await inflateCapped(opened, entry, false);
	}
}

/** The content type of each Office kind's main part: the package says what it is, whatever its name says. */
const OFFICE_MAIN_TYPES = {
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
};

const PRESENTATION_SLIDE_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";

/** The content type [Content_Types].xml gives each part, by its override or else its extension's default. */
function contentTypes(types) {
	const overrides = new Map();
	const defaults = new Map();
	for (const token of namespacedTags(types ?? "")) {
		if (!inNamespace(token, CONTENT_TYPES_NS)) continue;
		if (token.local === "Override") overrides.set((xmlAttribute(token.body, "PartName") ?? "").replace(/^\//, "").toLowerCase(), xmlAttribute(token.body, "ContentType"));
		if (token.local === "Default") defaults.set((xmlAttribute(token.body, "Extension") ?? "").toLowerCase(), xmlAttribute(token.body, "ContentType"));
	}
	return (part) => overrides.get(part.toLowerCase()) ?? defaults.get(part.slice(part.lastIndexOf(".") + 1).toLowerCase()) ?? null;
}

/**
 * An Office file for the side panel: its package's main part is the kind its name says, a deck holds at most
 * `maxSlides` slides, and every entry inflates under the zip caps. Nothing is kept.
 */
async function checkOfficeZip(buffer, caps, office, maxSlides) {
	const opened = await openZip(buffer, caps);
	const read = new Set();
	const text = async (name) => {
		read.add(name);
		const xml = await zipText(opened, name);
		return xml === null ? null : wellFormed(xml);
	};
	const main = [...relationships(await text("_rels/.rels"), "").values()].find((each) => each.type.endsWith("/officeDocument"))?.part;
	const typeOf = contentTypes(await text("[Content_Types].xml"));
	if (!main || !opened.zip.file(main) || !OFFICE_MAIN_TYPES[office] || typeOf(main) !== OFFICE_MAIN_TYPES[office]) throw new Error(`not a ${office} file`);
	if (office === "pptx") {
		// Counted from what a slide can't be drawn without, not from how the slide list is written: the deck's slide
		// relationships, the slide parts in the zip by content type or by name, and the slide entries that point at a
		// relationship, so a list that names one slide many times counts each time. The largest of the three counts.
		let slideRelationships = 0;
		for (const token of namespacedTags((await text(relationshipsPartOf(main))) ?? "")) {
			if (token.local === "Relationship" && (xmlAttribute(token.body, "Type") ?? "").endsWith("/slide")) slideRelationships += 1;
		}
		const slideParts = Object.values(opened.zip.files).filter((entry) => !entry.dir && (typeOf(entry.name) === PRESENTATION_SLIDE_TYPE || /(^|\/)slides\/[^/]+\.xml$/i.test(entry.name))).length;
		let slideEntries = 0;
		for (const token of namespacedTags((await text(main)) ?? "")) {
			if (token.local === "sldId" && [...xmlAttributes(token.body)].some(([name]) => name.endsWith(":id"))) slideEntries += 1;
		}
		const slides = Math.max(slideRelationships, slideParts, slideEntries);
		if (slides > maxSlides) throw new TooLarge(`${slides} slides`);
	}
	for (const entry of Object.values(opened.zip.files)) {
		if (!entry.dir && !read.has(entry.name)) await inflateCapped(opened, entry, false);
	}
}

// ── Workbooks ──────────────────────────────────────────────────────────────
// The spreadsheet engine holds a whole workbook in memory at once, and a small
// workbook within the zip caps can still swell past a gigabyte in it, so it
// runs only here, under this process's heap cap. The preview below is a copy
// of the runtime's (runtime/packages/coding-agent/src/core/tools/spreadsheet-preview.ts):
// change the two together; workbook-worker-smoke.ts holds them to the same text.

const DEFAULT_SPREADSHEET_MAX_ROWS = 30;
const MAX_SPREADSHEET_ROWS = 100;
const DEFAULT_SPREADSHEET_MAX_COLUMNS = 12;
const MAX_SPREADSHEET_COLUMNS = 30;
const MAX_SPREADSHEET_CELL_CHARS = 500;
const MAX_SPREADSHEET_OUTPUT_CHARS = 50 * 1024;

/** The engine read the workbook, but the preview asked of it can't be given: its code and line go back as the answer. */
class PreviewRefused extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

function previewLimit(value, fallback, max) {
	if (value === undefined || value === null || Number.isNaN(value)) return fallback;
	if (!Number.isFinite(value) || value < 1) return fallback;
	return Math.min(Math.floor(value), max);
}

function previewStartRow(value) {
	if (value === undefined || value === null || Number.isNaN(value)) return 1;
	if (!Number.isFinite(value) || value < 1) return 1;
	return Math.floor(value);
}

function sheetRange(XLSX, sheet) {
	const ref = String(sheet?.["!ref"] ?? "").trim();
	if (!ref) return null;
	try {
		return XLSX.utils.decode_range(ref);
	} catch {
		return null;
	}
}

function rangeDimensions(range) {
	if (!range) return { rows: 0, columns: 0 };
	return { rows: Math.max(0, range.e.r - range.s.r + 1), columns: Math.max(0, range.e.c - range.s.c + 1) };
}

const sheetDisplayName = (value) => value.replace(/\r?\n/g, " ").slice(0, 80) || "(unnamed sheet)";

function previewSheetName(workbook, requested) {
	const sheetNames = workbook.SheetNames ?? [];
	if (sheetNames.length === 0) throw new PreviewRefused("empty_workbook", "Workbook does not contain readable sheets.");
	if (requested === undefined || requested === null || String(requested).trim() === "") return sheetNames[0];
	if (typeof requested === "number") {
		const index = Math.floor(requested);
		if (!Number.isFinite(index) || index < 1 || index > sheetNames.length) throw new PreviewRefused("sheet_not_found", "Requested sheet was not found in the workbook.");
		return sheetNames[index - 1];
	}
	const requestedName = String(requested).trim();
	const exact = sheetNames.find((name) => name === requestedName);
	if (exact) return exact;
	const lower = requestedName.toLowerCase();
	const caseInsensitive = sheetNames.find((name) => name.toLowerCase() === lower);
	if (caseInsensitive) return caseInsensitive;
	throw new PreviewRefused("sheet_not_found", "Requested sheet was not found in the workbook.");
}

function cellText(cell) {
	if (!cell) return { text: "", truncated: false };
	const formula = typeof cell.f === "string" && cell.f.length > 0;
	let value = "";
	if (typeof cell.w === "string") value = cell.w;
	else if (cell.v instanceof Date) value = cell.v.toISOString().slice(0, 10);
	else if (cell.v !== undefined && cell.v !== null) value = String(cell.v);
	else if (formula) value = "[formula; no cached value]";
	value = value.replace(/\r?\n/g, " ").trim();
	const truncated = value.length > MAX_SPREADSHEET_CELL_CHARS;
	if (truncated) value = `${value.slice(0, MAX_SPREADSHEET_CELL_CHARS)}…`;
	return { text: value, truncated };
}

const tableCell = (value) => value.replace(/\|/g, "\\|");

function boundedOutput(lines) {
	const text = lines.join("\n");
	if (text.length <= MAX_SPREADSHEET_OUTPUT_CHARS) return { text, truncated: false };
	return { text: `${text.slice(0, MAX_SPREADSHEET_OUTPUT_CHARS)}\n\n[Output truncated at ${MAX_SPREADSHEET_OUTPUT_CHARS / 1024}KB. Use a smaller sheet/row/column preview.]`, truncated: true };
}

function sheetHasFormula(sheet) {
	if (!sheet) return false;
	return Object.entries(sheet).some(([address, cell]) => !address.startsWith("!") && typeof cell?.f === "string" && cell.f.length > 0);
}

/** A sheet of a workbook as a markdown table, with the details the read tool returns beside it. */
function renderPreview(XLSX, workbook, workbookDisplayName, options) {
	const sheetName = previewSheetName(workbook, options.sheet);
	const sheet = workbook.Sheets[sheetName];
	const range = sheetRange(XLSX, sheet);
	const dimensions = rangeDimensions(range);
	const maxRows = previewLimit(options.maxRows, DEFAULT_SPREADSHEET_MAX_ROWS, MAX_SPREADSHEET_ROWS);
	const maxColumns = previewLimit(options.maxColumns, DEFAULT_SPREADSHEET_MAX_COLUMNS, MAX_SPREADSHEET_COLUMNS);
	const startRow = previewStartRow(options.startRow);
	const previewRows = Math.max(0, Math.min(maxRows, dimensions.rows - (startRow - 1)));
	const previewColumns = Math.min(dimensions.columns, maxColumns);
	const formulaDetected = sheetHasFormula(sheet);
	let cellTruncated = false;

	const lines = [`# Spreadsheet preview: ${workbookDisplayName}`, "", `Sheets (${workbook.SheetNames.length}):`];
	for (const [index, name] of workbook.SheetNames.entries()) {
		const each = rangeDimensions(sheetRange(XLSX, workbook.Sheets[name]));
		lines.push(`- ${index + 1}. ${sheetDisplayName(name)} (${each.rows} rows × ${each.columns} columns)`);
	}
	lines.push("");
	lines.push(`Selected sheet: ${sheetDisplayName(sheetName)}`);
	lines.push(`Preview: ${previewRows} of ${dimensions.rows} rows, ${previewColumns} of ${dimensions.columns} columns.`);
	if (dimensions.rows > maxRows || dimensions.columns > maxColumns) lines.push(`Truncated preview: row cap ${maxRows}, column cap ${maxColumns}.`);
	if (formulaDetected) lines.push("Warning: formula cells were detected. Formulas were not evaluated; cached/display values are shown where available.");
	lines.push("");

	if (!range || dimensions.rows === 0 || previewColumns === 0) {
		lines.push("(selected sheet is empty)");
	} else if (startRow > dimensions.rows) {
		lines.push(`[Row offset ${startRow} is beyond the sheet's ${dimensions.rows} rows.]`);
	} else {
		const firstRow = range.s.r + (startRow - 1);
		const rows = [];
		for (let row = firstRow; row < firstRow + previewRows; row += 1) {
			const values = [];
			for (let column = range.s.c; column < range.s.c + previewColumns; column += 1) {
				const cell = cellText(sheet?.[XLSX.utils.encode_cell({ r: row, c: column })]);
				if (cell.truncated) cellTruncated = true;
				values.push(tableCell(cell.text));
			}
			rows.push(values);
		}
		if (startRow === 1) {
			const header = rows[0] ?? [];
			lines.push(`| ${header.join(" | ")} |`);
			lines.push(`| ${header.map(() => "---").join(" | ")} |`);
			for (const row of rows.slice(1)) lines.push(`| ${row.join(" | ")} |`);
		} else {
			const letters = [];
			for (let column = range.s.c; column < range.s.c + previewColumns; column += 1) letters.push(XLSX.utils.encode_col(column));
			lines.push(`| ${letters.join(" | ")} |`);
			lines.push(`| ${letters.map(() => "---").join(" | ")} |`);
			for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
		}
	}
	if (cellTruncated) lines.push("\n[Some cell values were truncated to 500 characters.]");
	const lastPreviewRow = startRow + previewRows - 1;
	if (previewRows > 0 && lastPreviewRow < dimensions.rows) lines.push(`\n[Showing rows ${startRow}-${lastPreviewRow} of ${dimensions.rows}. Use offset=${lastPreviewRow + 1} to continue.]`);
	const bounded = boundedOutput(lines);
	return {
		text: bounded.text,
		details: {
			workbook: workbookDisplayName,
			sheet: sheetName,
			sheetCount: workbook.SheetNames.length,
			rows: dimensions.rows,
			columns: dimensions.columns,
			previewRows,
			previewColumns,
			formulaDetected,
			truncated: bounded.truncated || cellTruncated || dimensions.rows > maxRows || dimensions.columns > maxColumns,
		},
	};
}

/**
 * A workbook's preview, or why the preview asked of it can't be given. A zip
 * is checked under the caps first; any other bytes go to the engine as they
 * are, as a CSV named .xlsx always has, held by this process's limits alone.
 */
async function previewWorkbook(XLSX, buffer, { name, preview, zip }) {
	if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06))) await checkZip(buffer, zip);
	const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, cellFormula: true, cellHTML: false, cellNF: false, cellStyles: false });
	try {
		return { preview: renderPreview(XLSX, workbook, name, preview ?? {}) };
	} catch (error) {
		if (error instanceof PreviewRefused) return { previewRefused: { code: error.code, message: error.message } };
		throw error;
	}
}

/** The bytes the driver sends as its first message, in base64. */
function sentBytes() {
	return new Promise((resolve, reject) => {
		process.once("message", (message) => {
			if (typeof message?.bytes === "string") resolve(Buffer.from(message.bytes, "base64"));
			else reject(new Error("the driver sent no bytes"));
		});
	});
}

/**
 * XML as a flat run of tags and text, in one pass: no tree is built, so deep
 * nesting costs nothing, and each character is looked at a bounded number of
 * times whatever the markup. Returns whether the part ran to its end with every
 * construct closed, and whether it held a declaration such as a document type.
 */
function* xmlTokens(xml) {
	let at = 0;
	let declared = false;
	while (at < xml.length) {
		const open = xml.indexOf("<", at);
		if (open === -1) {
			yield { text: xml.slice(at) };
			return { whole: true, declared };
		}
		if (open > at) yield { text: xml.slice(at, open) };
		// CDATA is text as written, entities and all; a comment and an instruction may hold a ">".
		const ending = xml.startsWith("<![CDATA[", open) ? "]]>" : xml.startsWith("<!--", open) ? "-->" : xml.startsWith("<?", open) ? "?>" : null;
		if (ending) {
			const from = open + (ending === "]]>" ? 9 : ending === "-->" ? 4 : 2);
			const end = xml.indexOf(ending, from);
			if (end === -1) return { whole: false, declared };
			if (ending === "]]>") yield { text: xml.slice(from, end), raw: true };
			at = end + ending.length;
			continue;
		}
		// A ">" inside a quoted value ends no tag.
		let close = open + 1;
		for (let quote = null; close < xml.length; close += 1) {
			const char = xml[close];
			if (quote !== null) {
				if (char === quote) quote = null;
			} else if (char === '"' || char === "'") quote = char;
			else if (char === ">") break;
		}
		// A tag that never closes ends the part: what follows it is not markup.
		if (close === xml.length) return { whole: false, declared };
		at = close + 1;
		const inside = xml.slice(open + 1, close);
		if (inside.startsWith("!")) {
			declared = true;
			continue;
		}
		const closing = inside.startsWith("/");
		const body = closing ? inside.slice(1) : inside;
		const selfClosing = body.endsWith("/");
		const nameEnd = body.search(/[\s/]|$/);
		yield { name: body.slice(0, nameEnd), closing, selfClosing, body };
	}
	return { whole: true, declared };
}

// The plain XML Office writes: names of ASCII letters, digits, "_", "-" and "." with at most one prefix, XML's own
// four spaces between them, and quoted values with no "<". A tag of this shape reads the same to this lexer and to
// any XML reader; one of another shape, legal or not, is refused rather than read.
const XML_SPACE = "[ \\t\\r\\n]";
const XML_NAME = "[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?";
const PLAIN_OPENING_TAG = new RegExp(`^${XML_NAME}(?:${XML_SPACE}+${XML_NAME}${XML_SPACE}*=${XML_SPACE}*(?:"[^"<]*"|'[^'<]*'))*${XML_SPACE}*/?$`);
const PLAIN_CLOSING_TAG = new RegExp(`^${XML_NAME}${XML_SPACE}*$`);

/**
 * A part the view's check reads, refused unless it is well-formed XML in the
 * plain shape above, with no declaration: what the check counts is then what
 * an XML reader in the page reads, and no declared entity can write markup the
 * check never sees.
 */
function wellFormed(xml) {
	const open = [];
	const tokens = xmlTokens(xml);
	for (let next = tokens.next(); ; next = tokens.next()) {
		if (next.done) {
			if (!next.value.whole || next.value.declared || open.length > 0) throw new Error("not well-formed XML");
			return xml;
		}
		const token = next.value;
		if (token.name === undefined) continue;
		if (!(token.closing ? PLAIN_CLOSING_TAG : PLAIN_OPENING_TAG).test(token.body)) throw new Error("not plain XML");
		if (token.selfClosing) continue;
		if (!token.closing) open.push(token.name);
		else if (open.pop() !== token.name) throw new Error("not well-formed XML");
	}
}

/** A tag's attributes as [name, value], read left to right in one pass; a broken one ends the list. */
function* xmlAttributes(body) {
	let at = body.search(/[\s/]|$/);
	while (at < body.length) {
		const equals = body.indexOf("=", at);
		if (equals === -1) return;
		const name = body.slice(at, equals).trim();
		let start = equals + 1;
		while (start < body.length && /\s/.test(body[start])) start += 1;
		const quote = body[start];
		if (quote !== '"' && quote !== "'") return;
		const end = body.indexOf(quote, start + 1);
		if (end === -1) return;
		yield [name, decodeXmlEntities(body.slice(start + 1, end))];
		at = end + 1;
	}
}

/** One attribute of a tag. */
function xmlAttribute(body, attribute) {
	for (const [name, value] of xmlAttributes(body)) if (name === attribute) return value;
	return null;
}

/**
 * The package namespaces whose elements the view's check reads, by their namespace, whatever prefix a file gives them;
 * an element with no namespace at all is read as before.
 */
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const PACKAGE_RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const inNamespace = (token, ...namespaces) => token.namespace === null || namespaces.includes(token.namespace);

/** Each opening tag with its namespace (null when none is in scope) and local name, from the `xmlns` declarations in scope. */
function* namespacedTags(xml) {
	const scopes = [new Map()];
	for (const token of xmlTokens(xml)) {
		if (token.name === undefined) continue;
		if (token.closing) {
			if (scopes.length > 1) scopes.pop();
			continue;
		}
		const scope = new Map(scopes[scopes.length - 1]);
		for (const [name, value] of xmlAttributes(token.body)) {
			if (name === "xmlns") scope.set("", value);
			else if (name.startsWith("xmlns:")) scope.set(name.slice(6), value);
		}
		const colon = token.name.indexOf(":");
		const prefix = colon === -1 ? "" : token.name.slice(0, colon);
		yield { ...token, local: token.name.slice(colon + 1), namespace: scope.get(prefix) ?? null };
		if (!token.selfClosing) scopes.push(scope);
	}
}

/** A part's relationships: id to the target part's name in the zip, read against the part's own folder. */
function relationships(xml, folder) {
	const targets = new Map();
	for (const token of namespacedTags(xml ?? "")) {
		if (token.local !== "Relationship" || !inNamespace(token, PACKAGE_RELATIONSHIPS_NS)) continue;
		const id = xmlAttribute(token.body, "Id");
		const target = xmlAttribute(token.body, "Target");
		if (!id || !target || xmlAttribute(token.body, "TargetMode") === "External") continue;
		const joined = target.startsWith("/") ? target.slice(1) : `${folder}${target}`;
		const parts = [];
		for (const part of joined.split("/")) {
			if (part === "..") parts.pop();
			else if (part && part !== ".") parts.push(part);
		}
		targets.set(id, { part: parts.join("/"), type: xmlAttribute(token.body, "Type") ?? "" });
	}
	return targets;
}

const folderOf = (part) => part.slice(0, part.lastIndexOf("/") + 1);
const relationshipsPartOf = (part) => `${folderOf(part)}_rels/${part.slice(part.lastIndexOf("/") + 1)}.rels`;

/** A slide's (or a notes page's) text shapes in reading order, each a run of paragraphs, and how much it shows that is not read. */
function slideShapes(xml) {
	const shapes = [];
	const notRead = { picture: 0, chart: 0, diagram: 0 };
	let shape = null;
	let paragraph = null;
	let inText = false;
	for (const token of xmlTokens(xml)) {
		if (token.text !== undefined) {
			if (inText && paragraph !== null) paragraph.push(token.raw ? token.text : decodeXmlEntities(token.text));
			continue;
		}
		const { name, closing, selfClosing } = token;
		if (NOT_READ[name] && !closing) notRead[NOT_READ[name]] += 1;
		else if ((name === "p:sp" || name === "p:graphicFrame") && !selfClosing) {
			if (!closing) shape = { placeholder: null, paragraphs: [] };
			else if (shape) {
				shapes.push(shape);
				shape = null;
			}
		} else if (name === "p:ph" && !closing && shape) shape.placeholder = xmlAttribute(token.body, "type") ?? "body";
		else if (name === "a:p" && !selfClosing) {
			if (!closing) paragraph = [];
			else if (paragraph !== null) {
				shape?.paragraphs.push(paragraph.join("").trim());
				paragraph = null;
			}
		} else if (name === "a:t") inText = !closing && !selfClosing;
		else if (name === "a:br" && paragraph !== null) paragraph.push("\n");
		else if (name === "a:tab" && paragraph !== null) paragraph.push("\t");
	}
	return { shapes, notRead };
}

const shapeText = (shape) => shape.paragraphs.filter(Boolean).join("\n");

/**
 * A deck as slide text, in the deck's own order: each slide's title, its
 * other text, then its speaker notes. Pictures, charts and diagrams are
 * counted, not read, and the text says so where they are.
 */
async function parsePptx(buffer, caps, maxSlides) {
	const opened = await openZip(buffer, caps);
	const presentation = await zipText(opened, "ppt/presentation.xml");
	if (presentation === null) throw new Error("not a readable .pptx presentation (ppt/presentation.xml missing)");
	const deckParts = relationships(await zipText(opened, "ppt/_rels/presentation.xml.rels"), "ppt/");
	const order = [];
	for (const token of xmlTokens(presentation)) {
		if (token.name === "p:sldId" && !token.closing) {
			const target = deckParts.get(xmlAttribute(token.body, "r:id") ?? "");
			if (target) order.push(target.part);
		}
	}
	if (order.length > maxSlides) throw new TooLarge(`${order.length} slides`);
	const parts = [];
	let pictures = 0;
	for (const [index, part] of order.entries()) {
		const xml = await zipText(opened, part);
		if (xml === null) continue;
		const slide = slideShapes(xml);
		const title = slide.shapes.find((shape) => shape.placeholder === "title" || shape.placeholder === "ctrTitle");
		const body = slide.shapes.filter((shape) => shape !== title).map(shapeText).filter(Boolean);
		const lines = [`[slide ${index + 1}]${title && shapeText(title) ? ` ${shapeText(title).replace(/\n/g, " ")}` : ""}`, ...body];
		for (const [what, count] of Object.entries(slide.notRead)) {
			if (count > 0) lines.push(`[${count === 1 ? `1 ${what} on this slide is` : `${count} ${what}s on this slide are`} not read]`);
		}
		pictures += slide.notRead.picture;
		const notesPart = [...relationships(await zipText(opened, relationshipsPartOf(part)), folderOf(part)).values()].find((target) => target.type.endsWith("/notesSlide"));
		const notesXml = notesPart ? await zipText(opened, notesPart.part) : null;
		const notes = notesXml === null ? "" : slideShapes(notesXml).shapes.filter((shape) => shape.placeholder === "body").map(shapeText).filter(Boolean).join("\n");
		if (notes) lines.push(`Speaker notes: ${notes}`);
		parts.push(lines.join("\n"));
	}
	let text = parts.join("\n\n");
	if (pictures > 0) text += `\n\n[Pictures in slides are not read yet: this deck has ${pictures}.]`;
	return { text, pages: null, slides: order.length };
}

(async () => {
	// Set once the bytes are handed to a document's reader, its module loaded:
	// what it throws then is the file's own fault, kept as "damaged" (a locked
	// PDF aside, which is not).
	let readingDocument = false;
	try {
		const request = JSON.parse(process.argv[2] ?? "");
		const { absolutePath, kind, maxPages, maxChars } = request;
		// A workbook's bytes, and an Office file's bytes to check, come from the driver: the very bytes the server
		// hashed or will send, never a second read of a path.
		const buffer = kind === "workbook" || kind === "zip-check" ? await sentBytes() : fs.readFileSync(absolutePath);
		if (kind === "zip-check") {
			// The package's own kind and slide count, then every entry of those bytes inflated under the zip caps, nothing kept.
			await import("jszip");
			readingDocument = true;
			await checkOfficeZip(buffer, request.zip, request.office, request.maxSlides);
			post({ ok: true, checked: true });
			return;
		}
		if (kind === "image") {
			const image = await prepareImage(buffer, request.image);
			post({ ok: true, image });
			return;
		}
		if (kind === "pdf-raster") {
			const raster = await rasterizePdf(buffer, request.raster);
			post({ ok: true, raster });
			return;
		}
		if (kind === "workbook") {
			await import("jszip");
			const XLSX = await import("xlsx");
			readingDocument = true;
			post({ ok: true, ...(await previewWorkbook(XLSX, buffer, request)) });
			return;
		}
		let parsed;
		if (kind === "pdf") await import("pdfjs-dist/legacy/build/pdf.mjs");
		else if (kind === "docx" || kind === "pptx") await import("jszip");
		readingDocument = kind === "pdf" || kind === "docx" || kind === "pptx";
		if (kind === "pdf") parsed = await parsePdf(buffer, maxPages);
		else if (kind === "docx") parsed = await parseDocx(buffer, request.zip);
		else if (kind === "pptx") parsed = await parsePptx(buffer, request.zip, request.maxSlides);
		else throw new Error(`unsupported parse kind: ${String(kind)}`);
		let { text } = parsed;
		let truncated = false;
		if (text.length > maxChars) {
			text = `${text.slice(0, maxChars)}\n\n[extraction truncated at the ${Math.round(maxChars / 1000)}k-character cap]`;
			truncated = true;
		}
		post({ ok: true, text, pages: parsed.pages, truncated, ...(parsed.slides !== undefined ? { slides: parsed.slides } : {}) });
	} catch (error) {
		const code = error instanceof TooLarge ? error.code : readingDocument && error?.name !== "PasswordException" ? "damaged" : undefined;
		post({ ok: false, ...(code ? { code } : {}), error: error instanceof Error ? error.message : String(error) });
	}
})();
