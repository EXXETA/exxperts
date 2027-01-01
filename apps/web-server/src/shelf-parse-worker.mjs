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
import { fileURLToPath } from "node:url";

import { calculated, NO_RESULT } from "./sheet-calculator.mjs";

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

/**
 * What pdfjs reads beside its code: the letters of the standard fonts, which a PDF may leave out, the character maps
 * most Chinese, Japanese and Korean PDFs only name, and the decoder of a scanner's JPEG 2000 pictures.
 */
async function pdfTools() {
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const folder = (name) => `${fileURLToPath(new URL(`../../${name}`, import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs")))}/`;
	return { getDocument, beside: { standardFontDataUrl: folder("standard_fonts"), cMapUrl: folder("cmaps"), cMapPacked: true, wasmUrl: folder("wasm"), iccUrl: folder("iccs") } };
}

/** So many empty fields of a page are named; a tax form has hundreds. */
const EMPTY_FIELDS_NAMED = 30;
const HIDDEN_FROM_THE_READER = 0x02 | 0x20;

/** What a field is called: the words a person sees over it, or else the last part of its name in the file. `shared`: another field is called the same, so the whole name says whose it is. */
function fieldLabel({ alternativeText, fieldName }, shared = false) {
	const over = onOneLine(alternativeText || ""), whole = onOneLine(String(fieldName ?? ""));
	if (shared && whole && whole !== over) return over ? `${over} (${whole})` : whole;
	return over || whole.split(".").at(-1).replace(/\[\d+\]$/, "") || "a field without a name";
}

/** What stands in a field: its words, "" for an empty one, null for what is no answer, as a button or the place of a signature. */
function fieldAnswer(field) {
	const { fieldType, fieldValue, textContent, password, checkBox, radioButton, buttonValue, exportValue, options = [] } = field;
	if (fieldType === "Tx") {
		// A long text may stand in the file where pdf.js doesn't look for it: then what is drawn in the field says it.
		const words = (typeof fieldValue === "string" && fieldValue) || onOneLine((textContent ?? []).join("\n"));
		return password && words ? "filled in, but a password, so not read" : onOneLine(words);
	}
	if (fieldType === "Ch") return onOneLine([fieldValue ?? []].flat().filter((each) => typeof each === "string").map((each) => options.find(({ exportValue: value }) => value === each)?.displayValue ?? each).join(", "));
	if (checkBox) return fieldValue && fieldValue !== "Off" && fieldValue === exportValue ? (/^(?:yes|on|true|\d+)$/i.test(exportValue) ? "ticked" : `ticked (${onOneLine(exportValue)})`) : "";
	if (radioButton) return fieldValue && fieldValue !== "Off" && fieldValue === buttonValue ? onOneLine(String(buttonValue)) : "";
	return null;
}

/** So far from its circle, in points, may the word of a choice stand, and so far from the first circle what is asked. */
const CHOICE_REACH = 40;
const QUESTION_REACH = 150;

/** The words printed on a page, a piece to each stretch without a wide gap, with its two ends and the height of its line. Words that stand on their side are left out. */
function printedWords(items) {
	const level = items.filter(({ str, transform }) => str?.trim() && transform[1] === 0 && transform[2] === 0 && transform[0] > 0);
	level.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
	const pieces = [];
	for (const { str, width, transform: [size, , , , x, y] } of level) {
		const last = pieces.at(-1);
		if (last?.y === y && x - last.to < size / 2) Object.assign(last, { str: last.str + (x - last.to > size / 8 ? " " : "") + str, to: x + width });
		else pieces.push({ str, from: x, to: x + width, y });
	}
	return pieces.map((piece) => ({ ...piece, str: piece.str.replace(/\s+/g, " ").trim() }));
}

/**
 * What the circles of a question say, for a file that only numbers them: [what is asked, or null, and the word of each
 * circle]; null where the page leaves in doubt which word belongs to which circle, as a wrong one is worse than none.
 */
function wordsAtCircles(circles, fields, words) {
	const onLine = (rect, { y }) => y >= rect[1] - 3 && y <= rect[3];
	const near = (rect, right) => {
		const gap = ({ from, to }) => (right ? from - rect[2] : rect[0] - to);
		const [first] = words.filter((each) => onLine(rect, each) && gap(each) > -2).sort((a, b) => gap(a) - gap(b));
		const between = first && fields.some(({ rect: other }) => other && onLine(other, first) && (right ? other[0] >= rect[2] && other[0] < first.from : other[2] <= rect[0] && other[2] > first.to));
		return first && !between ? { ...first, gap: Math.max(0, gap(first)) } : null;
	};
	const sides = [true, false].map((right) => {
		const found = circles.map(({ rect }) => near(rect, right));
		return found.every((each) => each && each.gap <= CHOICE_REACH) && new Set(found.map(({ str }) => str)).size === found.length ? { right, found, far: found.reduce((sum, { gap }) => sum + gap, 0) } : null;
	});
	const [right, left] = sides;
	const side = right && left ? (right.far * 2 <= left.far ? right : left.far * 2 <= right.far ? left : null) : (right ?? left);
	if (!side) return null;
	const asked = side.right && circles.every(({ rect }) => onLine(rect, side.found[0])) ? near(circles[0].rect, false) : null;
	// What stands nearer to another field before it belongs to that one.
	const taken = asked && fields.some(({ rect }) => rect && onLine(rect, asked) && rect[2] <= asked.from + 2 && asked.from - rect[2] < asked.gap);
	return { asked: asked && asked.gap <= QUESTION_REACH && !taken ? asked.str : null, each: side.found.map(({ str }) => str) };
}

/** A page that itself says "[page 9]" on a line would pass for the next page's start. */
const withoutPageMarks = (text) => text.replace(/^\[(page \d+)\]$/gm, "($1)");

/** What a person put onto a page, from the top down: what is filled into its form and the words typed on it. It stands beside the page's own text, and no reader of that text sees it. */
async function putOnPage(page, items) {
	const seen = (await page.getAnnotations()).filter((each) => !((each.annotationFlags ?? 0) & HIDDEN_FROM_THE_READER));
	const row = ({ rect }) => -Math.round((rect?.[3] ?? 0) / 8);
	seen.sort((a, b) => row(a) - row(b) || (a.rect?.[0] ?? 0) - (b.rect?.[0] ?? 0));
	// A comment or a mark is no text of the page: NOT_READ_NOTICE says that those aren't read.
	const typed = seen.filter((each) => each.subtype === "FreeText").map((each) => withoutPageMarks(onOneLine(each.contentsObj?.str || (each.textContent ?? []).join("\n")))).filter(Boolean);
	const fields = seen.filter((each) => each.subtype === "Widget");
	// A choice of several has a field for each, and one field may stand in several places.
	const answers = new Map();
	let printed = null;
	for (const field of fields) {
		const answer = fieldAnswer(field), key = field.fieldName || field.id;
		if (answer === null) continue;
		const known = answers.get(key) ?? { field, asked: null, said: new Set() };
		// "1" may be the second circle, beside "no": which of them it is, and the words there, say what was chosen.
		if (answer && field.radioButton && /^\d+$/.test(answer)) {
			const circles = fields.filter((each) => each.radioButton && each.fieldName === field.fieldName && each.rect), at = circles.indexOf(field);
			const turned = page.rotate % 360 !== 0;
			const words = turned ? null : wordsAtCircles(circles, fields, (printed ??= printedWords(items)));
			known.asked = words?.asked ?? null;
			known.said.add(turned ? `the choice the file calls ${answer}` : words ? `"${words.each[at]}", choice ${at + 1} of ${circles.length}` : `choice ${at + 1} of ${circles.length}, from the top left`);
		} else if (answer) known.said.add(answer);
		answers.set(key, known);
	}
	return { answers, typed };
}

/** What is filled into the fields of a page, a line to each. `called`: the fields of the whole file by what they are called. */
function formAnswers(answers, called) {
	if (answers.size === 0) return "";
	const all = [...answers.values()].map(({ field, asked, said }) => ({ label: `${fieldLabel(field, called.get(fieldLabel(field)).size > 1)}${asked ? ` (beside "${asked}")` : ""}`, said }));
	const empty = all.filter(({ said }) => said.size === 0).map(({ label }) => label);
	return [
		"[filled into the form on this page]",
		...all.filter(({ said }) => said.size > 0).map(({ label, said }) => `${label}: ${[...said].join(", ")}`),
		...(empty.length > 0 ? [`(empty or not ticked: ${empty.slice(0, EMPTY_FIELDS_NAMED).join(", ")}${empty.length > EMPTY_FIELDS_NAMED ? ` and ${empty.length - EMPTY_FIELDS_NAMED} more` : ""})`] : []),
	].join("\n");
}

/** What is put on each page as lines of text, "" for a page with nothing: null stands for one whose could not be read. */
function linesPutOn(pages) {
	const called = new Map();
	for (const { answers } of pages.filter(Boolean)) {
		for (const [key, { field }] of answers) called.set(fieldLabel(field), (called.get(fieldLabel(field)) ?? new Set()).add(key));
	}
	return pages.map((put) => (put === null
		? "[what is filled in or typed onto this page could not be read]"
		: [formAnswers(put.answers, called), put.typed.length > 0 ? ["[typed onto this page]", ...put.typed].join("\n") : ""].filter(Boolean).join("\n\n")));
}

/** "1.", "b)" or a dot, as a line of a list begins. */
const LIST_MARK = /^\s*(?:\d{1,3}[.)]|[a-z][.)]|[-–•*◦▪])\s*$/i;

async function parsePdf(buffer, maxPages, password) {
	const { getDocument, beside } = await pdfTools();
	const task = getDocument({
		data: new Uint8Array(buffer),
		...beside,
		password,
		// Embedded JavaScript in the PDF is never evaluated; fonts stay data.
		isEvalSupported: false,
		disableFontFace: true,
		useSystemFonts: false,
	});
	const doc = await task.promise;
	const totalPages = doc.numPages;
	const readPages = Math.min(totalPages, maxPages);
	const parts = [];
	const pages = [];
	for (let pageNumber = 1; pageNumber <= readPages; pageNumber += 1) {
		const page = await doc.getPage(pageNumber);
		const content = await page.getTextContent();
		const left = content.items.reduce((least, { str, transform }) => (str?.trim() ? Math.min(least, transform[4]) : least), Infinity);
		const lines = [[]];
		let gap = false;
		for (const item of content.items) {
			if (item.str === " " && item.width > 15 && !item.hasEOL) gap = true;
			else if (typeof item.str === "string" && item.str) {
				lines.at(-1).push({ text: item.str, gap, column: item.transform[1] === 0 ? Math.round((item.transform[4] - left) / 5) : 0 });
				gap = false;
			}
			if (item.hasEOL) {
				lines.push([]);
				gap = false;
			}
		}
		// In a table a wide gap stays wide, so that a figure stands below the head of its column: in a bank statement that alone
		// tells what was paid from what came in. The number before a list's line, and a gap no line beside it has, are none.
		const wide = lines.map((line) => line.some((piece, at) => piece.gap && !(at === 1 && LIST_MARK.test(line[0].text))));
		const written = lines.flatMap((line, at) => (line.some(({ text }) => text.trim()) ? [at] : []));
		const inTable = new Set(written.filter((at, place) => wide[at] && (wide[written[place - 1]] || wide[written[place + 1]])));
		const pageText = lines.map((line, at) => line.reduce((text, piece) => text + (piece.gap ? " ".repeat(inTable.has(at) ? Math.min(150, Math.max(3, piece.column - text.length)) : 1) : "") + piece.text, "")).join("\n");
		parts.push(`[page ${pageNumber}]\n${withoutPageMarks(pageText.trim())}`);
		// What can't be read of it costs nothing of the page's own text.
		pages.push(await putOnPage(page, content.items).catch(() => null));
		page.cleanup();
	}
	await doc.destroy();
	// A scan with fields or typed words over it stays a scan: its pages are looked at, and what is put on them is drawn there.
	const scanned = parts.every((part) => /^\[page \d+\]\n$/.test(part));
	const put = scanned ? [] : linesPutOn(pages);
	let text = parts.map((part, at) => (put[at] ? `${part}\n\n${put[at]}` : part)).join("\n\n");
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

/** A picture that leaves the computer to be changed: only its pixels go. A photo stays a JPEG; anything else keeps its see-through parts. */
async function drawAnew(buffer, { maxDimension, photo }) {
	assertDecodableImageBudget(buffer);
	const canvasModule = await loadNapiCanvas();
	const image = await canvasModule.loadImage(buffer);
	const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
	const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
	const canvas = canvasModule.createCanvas(width, height);
	canvas.getContext("2d").drawImage(image, 0, 0, width, height);
	const drawn = photo ? canvas.toBuffer("image/jpeg", 92) : canvas.toBuffer("image/png");
	return { imageBase64: drawn.toString("base64"), mimeType: photo ? "image/jpeg" : "image/png", width, height };
}

/**
 * PDF pages rendered to JPEG for provider vision (the scanned-document path).
 * Renders a bounded window [firstPage, firstPage+pageCount) at a bounded pixel
 * budget per page; embedded JavaScript is never evaluated.
 */
async function rasterizePdf(buffer, { firstPage, pageCount, targetWidth, maxPixels }, password) {
	await loadNapiCanvas(); // fail fast with the honest reason before pdfjs asks for it
	const { getDocument, beside } = await pdfTools();
	const task = getDocument({
		data: new Uint8Array(buffer),
		...beside,
		password,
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
			.on("end", () => {
				if (done) return;
				done = true;
				resolve(Buffer.concat(chunks));
			})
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
	// Word itself now and then names the text word/document2.xml: the package says which part it is.
	const named = [...relationships(await zipText(opened, "_rels/.rels"), "").values()].find(({ type }) => type.endsWith("/officeDocument"))?.part;
	const main = named && opened.zip.file(named) ? named : "word/document.xml";
	const documentXml = await zipText(opened, main);
	if (documentXml === null) throw new Error(`not a readable .docx document (${main} missing)`);
	const parts = [...relationships(await zipText(opened, relationshipsPartOf(main)), main.slice(0, main.lastIndexOf("/") + 1)).values()];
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
	const headings = [];
	const text = wordText(documentXml, asides, { styles: headingStyles((await partsOf("styles")).join("")), found: headings });
	if (asides.changed) top.add("[This document has tracked changes: text marked [removed: …] was taken out and [added: …] was put in.]");
	return { text: [...top, text].join("\n"), pages: null, headings };
}

/** The ids of the paragraph styles a Word file's headings have: Word's own names stay English in a file of any language, and a style of one's own says its level. */
function headingStyles(xml) {
	const styles = new Set();
	let id = null;
	for (const { name = "", closing, body } of xmlTokens(xml)) {
		const kind = name.slice(name.indexOf(":") + 1);
		const prefix = name.slice(0, name.indexOf(":") + 1);
		if (kind === "style") id = closing ? null : xmlAttribute(body, `${prefix}styleId`);
		else if (id !== null && !closing && ((kind === "name" && /^(?:heading \d|title)$/i.test(xmlAttribute(body, `${prefix}val`) ?? "")) || (kind === "outlineLvl" && Number(xmlAttribute(body, `${prefix}val`)) < 9))) styles.add(id);
	}
	return styles;
}

const onOneLine = (text) => text.split(/[\r\n\u2028\u2029]/).map((line) => line.trim()).filter(Boolean).join(" ");

/** Elements that hold the text a reader sees; a field's code and a drawing's numbers are text too, but never shown. */
const WORD_TEXT_TAGS = new Set(["w:t", "w:delText", "m:t", "a:t"]);
const WORD_CHANGES = { "w:del": "removed", "w:moveFrom": "removed", "w:ins": "added", "w:moveTo": "added" };
const WORD_CELL_CHANGES = { "w:cellDel": "removed", "w:cellIns": "added" };
const WORD_CHARACTERS = { "w:tab": "\t", "w:ptab": "\t", "w:br": "\n", "w:cr": "\n", "w:noBreakHyphen": "-" };
/** Raised figures as their own signs: "10" with a raised 6 is no 106. */
const RAISED = Object.fromEntries([..."0123456789+-−–"].map((sign, at) => [sign, [..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻"][at]]));
/** What a document shows that has no text to read, and the word that names it. */
const NOT_READ = { "pic:pic": "picture", "v:imagedata": "picture", "p:pic": "picture", "c:chart": "chart", "dgm:relIds": "diagram" };

/**
 * One part of a Word file as plain text, a line to each paragraph: tracked
 * changes marked as what was removed and what was added, and the comments and
 * notes in `asides` where they stand. A part that holds comments or notes
 * puts each in `asides` by its id instead, for the parts read after it. The
 * words of the paragraphs with one of `headings.styles` go into `headings.found`.
 */
function wordText(xml, asides, headings = null) {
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
	let raised = false;
	let struck = false;
	// How a run looked before a tracked change.
	let inOldLook = false;
	let fallbacks = 0;
	let paragraphFrom = 0;
	let cellFrom = 0;
	let isHeading = false;
	// The table rows and cells open now, each with the change its own properties mark it with: all its text is in it.
	const boxes = [];
	/** How many columns each open cell takes. */
	const wide = [];
	let inRowProperties = false;
	const open = { removed: 0, added: 0 };
	let marked = null;
	const mark = (change) => {
		if (change === marked) return;
		if (marked) out.push("]");
		if (change) {
			out.push(`[${change}: `);
			if (change !== "struck out") asides.changed = true;
		}
		marked = change;
	};
	const write = (text) => {
		// Text added and then removed again is removed. A mark never runs over a line's end.
		mark(text === "\n" ? null : open.removed > 0 ? "removed" : open.added > 0 ? "added" : struck ? "struck out" : null);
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
			const words = token.raw ? token.text : decodeXmlEntities(token.text);
			if (inText) write(raised && /^[\d+−–-]+$/.test(words) ? words.replace(/./g, (sign) => RAISED[sign]) : words);
			continue;
		}
		const { closing, selfClosing, body } = token;
		const name = wordName(token.name);
		const kind = name.startsWith("w:") ? name.slice(2) : "";
		if (WORD_TEXT_TAGS.has(name)) inText = !closing && !selfClosing;
		else if (name === "w:tabs") inTabStops = !closing && !selfClosing;
		else if (name === "w:r") [raised, struck] = [false, false];
		else if (kind === "rPrChange") inOldLook = !closing && !selfClosing;
		else if (kind === "vertAlign") raised ||= !inOldLook && wordAttribute(body, "val") === "superscript";
		else if (kind === "strike" || kind === "dstrike") struck ||= !inOldLook && !/^(?:0|false|off)$/.test(wordAttribute(body, "val") ?? "");
		else if (name === "w:trPr") inRowProperties = !closing && !selfClosing;
		else if (name === "w:tr" || name === "w:tc") {
			if (!closing) {
				boxes.push(null);
				if (name === "w:tc") wide.push(1);
				cellFrom = out.length;
				continue;
			}
			if (boxes.at(-1)) open[boxes.pop()] -= 1;
			else boxes.pop();
			mark(null);
			// A row is one line with a tab behind each cell, an empty one too: else nobody knows which column a figure stands in.
			if (name === "w:tr") out.push("\n");
			else {
				if (out.length > cellFrom && out.at(-1) === "\n") out.pop();
				out.push("\t".repeat(wide.pop() ?? 1));
			}
		} else if (kind === "gridSpan" && wide.length > 0) wide[wide.length - 1] = Math.min(60, Math.max(1, Number(wordAttribute(body, "val")) || 1));
		else if ((inRowProperties ? WORD_CHANGES : WORD_CELL_CHANGES)[name]) {
			if (!closing && boxes.at(-1) === null) open[(boxes[boxes.length - 1] = (inRowProperties ? WORD_CHANGES : WORD_CELL_CHANGES)[name])] += 1;
		} else if (WORD_CHANGES[name] && !selfClosing) open[WORD_CHANGES[name]] += closing ? -1 : 1;
		else if (name === "w:p" && !selfClosing) {
			if (closing) {
				const said = isHeading ? onOneLine(out.slice(paragraphFrom).join("")) : "";
				if (said) headings.found.push(said);
				write("\n");
			}
			paragraphFrom = out.length;
			isHeading = false;
		} else if (headings && kind === "pStyle") isHeading = headings.styles.has(wordAttribute(body, "val"));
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

/**
 * The same zip with its entries unpacked under the caps, for the workbook engine. The engine's own unpacking knows no
 * end but the one written in the entry: an empty one, or one that goes on past its listed length, grew by gigabytes.
 * Pictures stay out, as no cell needs them.
 */
async function unpackedZip(buffer, caps) {
	const opened = await openZip(buffer, caps);
	const { default: JSZip } = await import("jszip");
	const unpacked = new JSZip();
	for (const entry of Object.values(opened.zip.files)) {
		if (!entry.dir && !/^(?:xl\/media|docProps\/thumbnail)/i.test(entry.name)) unpacked.file(entry.name, await inflateCapped(opened, entry));
	}
	return unpacked.generateAsync({ type: "nodebuffer", compression: "STORE" });
}

/** The content types of each Office kind's main part: the package says what it is, whatever its name says. A PowerPoint template is a deck like any other. */
const OFFICE_MAIN_TYPES = {
	docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"],
	xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"],
	pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml", "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml"],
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
	if (!main || !opened.zip.file(main) || !OFFICE_MAIN_TYPES[office]?.includes(typeOf(main))) throw new Error(`not a ${office} file`);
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

/**
 * A sheet says its own size, and a program that fills in a template may leave the one from before: rows and columns past
 * it would be left out of all that is read, without a word. Every cell that holds something counts.
 */
function sizeByItsCells(XLSX, sheet) {
	const range = sheetRange(XLSX, sheet);
	if (!range) return;
	let grown = false;
	for (const [address, cell] of Object.entries(sheet)) {
		if (address.startsWith("!") || (cell?.v === undefined && !cell?.f)) continue;
		const { r, c } = XLSX.utils.decode_cell(address);
		if (r >= range.s.r && r <= range.e.r && c >= range.s.c && c <= range.e.c) continue;
		range.s = { r: Math.min(range.s.r, r), c: Math.min(range.s.c, c) };
		range.e = { r: Math.max(range.e.r, r), c: Math.max(range.e.c, c) };
		grown = true;
	}
	if (grown) sheet["!ref"] = XLSX.utils.encode_range(range);
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** What a format holds as it stands (quoted, after a backslash, a width, a bracket), or a dot that no parts of a second follow. */
const FORMAT_PIECES = /"[^"]*"|[\\_*].|\[[^\]]*\]|\.(?!0)/gsu;

/**
 * The engine shows no date or time whose format has a dot as it is typed, dd.mm.yyyy or hh.mm: such a cell is shown here,
 * the dot written as the engine knows it. One the engine still can't show gets its whole value, day and time.
 */
function showDatesWithDots(XLSX, sheet, date1904) {
	for (const [address, cell] of Object.entries(sheet)) {
		if (address.startsWith("!") || cell?.w !== undefined) continue;
		const { v, z = "" } = cell;
		// Days as Excel counts them, with a 29 February 1900 that never was: the engine leaves that day a number.
		const since = v instanceof Date ? (v.getTime() - Date.UTC(1899, 11, 30)) / DAY_MS : typeof v === "number" && XLSX.SSF.is_date(z) ? v : Number.NaN;
		if (Number.isNaN(since)) continue;
		const days = v instanceof Date && since < 61 ? since - 1 : since;
		// Hours counted on past 24, as [h].mm has them, begin with the file's own first day, which may be in 1904.
		const own = date1904 ? days - 1462 : days;
		const counted = /\[[hms]+\]/i.test(z);
		try {
			cell.w = XLSX.SSF.format(z.replace(FORMAT_PIECES, (piece) => (piece === "." ? "\\." : piece)), counted ? own : days);
		} catch {
			const [day, time] = new Date(Math.round((Date.UTC(1899, 11, 30) + since * DAY_MS) / 1000) * 1000).toISOString().slice(0, 19).split("T");
			const clock = time.replace(/:00$/, "");
			cell.w = counted ? XLSX.SSF.format("[h]:mm:ss", own) : own < 1 ? clock : clock === "00:00" ? day : `${day} ${clock}`;
		}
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

function cellText(cell, most = MAX_SPREADSHEET_CELL_CHARS) {
	if (!cell) return { text: "", truncated: false };
	const formula = typeof cell.f === "string" && cell.f.length > 0;
	let value = "";
	// A narrow cell shows an article's number as 4.00638E+12: the room gets its digits.
	if (typeof cell.w === "string") value = cell.t === "n" && Number.isSafeInteger(cell.v) && Math.abs(cell.v) < 1e15 && /^-?\d(?:\.\d+)?E\+\d+$/.test(cell.w) ? String(cell.v) : cell.w;
	// A look the engine can't write out, such as dd.mm.yyyy hh:mm with bare points: the time of day belongs to it.
	else if (cell.v instanceof Date) value = new Date(Math.round(cell.v.getTime() / 1000) * 1000).toISOString().slice(0, 16).replace("T", " ").replace(" 00:00", "");
	else if (cell.v !== undefined && cell.v !== null) value = String(cell.v);
	else if (formula) value = "[formula; no cached value]";
	value = value.replace(/\r?\n/g, " ").trim();
	const truncated = value.length > most;
	if (truncated) value = `${value.slice(0, most)}…`;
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
function renderPreview(XLSX, workbook, workbookDisplayName, options, formulaLine) {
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
	if (formulaLine) lines.push(formulaLine);
	else if (formulaDetected) lines.push("Warning: formula cells were detected. Formulas were not evaluated; cached/display values are shown where available.");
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

const formulaLine = (why) => (why === null
	? "The file's formulas are calculated: their cells show what they give."
	: `Warning: the formulas in this file have no results, and they can't be calculated here (${why}). Their cells show ${NO_RESULT}. Work out any number you give for them with a command.`);

/** A workbook the calculator fails on is read as it stands. */
async function calculatedFormulas(buffer) {
	try {
		return await calculated(buffer);
	} catch {
		return null;
	}
}

const RESULT_SHEETS = 3;
const RESULT_ROWS = 40;
const RESULT_CHARS = 4_000;

/** What the sheets with formulas show, short enough to stand under a command's output: each cell by its row and column, as a formula names it. */
function sheetResults(XLSX, workbook) {
	const names = workbook.SheetNames.filter((name) => sheetHasFormula(workbook.Sheets[name]));
	const lines = [];
	let whole = names.length <= RESULT_SHEETS;
	for (const name of names.slice(0, RESULT_SHEETS)) {
		const sheet = workbook.Sheets[name];
		const range = sheetRange(XLSX, sheet);
		if (!range) continue;
		const lastRow = Math.min(range.e.r, range.s.r + RESULT_ROWS - 1);
		const lastColumn = Math.min(range.e.c, range.s.c + DEFAULT_SPREADSHEET_MAX_COLUMNS - 1);
		if (lastRow < range.e.r || lastColumn < range.e.c) whole = false;
		const columns = Array.from({ length: lastColumn - range.s.c + 1 }, (_, at) => range.s.c + at);
		lines.push(`Sheet ${sheetDisplayName(name)}`, `| | ${columns.map((column) => XLSX.utils.encode_col(column)).join(" | ")} |`, `| --- | ${columns.map(() => "---").join(" | ")} |`);
		for (let row = range.s.r; row <= lastRow; row += 1) {
			const cells = columns.map((column) => tableCell(cellText(sheet[XLSX.utils.encode_cell({ r: row, c: column })]).text));
			if (cells.some(Boolean)) lines.push(`| ${row + 1} | ${cells.join(" | ")} |`);
		}
	}
	const kept = [];
	let length = 0;
	for (const line of lines) {
		length += line.length + 1;
		if (length > RESULT_CHARS) break;
		kept.push(line);
	}
	return { text: kept.join("\n"), whole: whole && kept.length === lines.length };
}

// The sheets a search looks through show at most this many columns: past it stand helper cells no one asks about.
const WORDS_MAX_COLUMNS = 100;

/** Every sheet's rows as lines of text for a search, each with the row as the read tool's offset counts it. `maxChars` ends it between two rows. */
function workbookWords(XLSX, workbook, maxChars) {
	const lines = [];
	let length = 0;
	for (const name of workbook.SheetNames) {
		const sheet = workbook.Sheets[name];
		const range = sheetRange(XLSX, sheet);
		if (!range) continue;
		lines.push(`[sheet ${sheetDisplayName(name)}]`);
		const lastColumn = Math.min(range.e.c, range.s.c + WORDS_MAX_COLUMNS - 1);
		// The cells there are, not every place there could be one: a single cell in a sheet's last corner makes that a million rows.
		const rows = new Map();
		for (const address of Object.keys(sheet)) {
			if (address.startsWith("!")) continue;
			const { r, c } = XLSX.utils.decode_cell(address);
			if (r < range.s.r || r > range.e.r || c < range.s.c || c > lastColumn) continue;
			if (!rows.has(r)) rows.set(r, []);
			rows.get(r).push({ c, address });
		}
		for (const [row, there] of [...rows].sort(([a], [b]) => a - b)) {
			const cells = [];
			for (const { address } of there.sort((a, b) => a.c - b.c)) {
				const { text } = cellText(sheet[address]);
				if (text) cells.push(tableCell(text));
			}
			if (cells.length === 0) continue;
			const line = `row ${row - range.s.r + 1}: ${cells.join(" | ")}`;
			length += line.length + 1;
			if (length > maxChars) return { text: lines.join("\n"), truncated: true };
			lines.push(line);
		}
	}
	return { text: lines.join("\n"), truncated: false };
}

/** Every sheet's rows as they stand, a tab between the cells, so that each keeps its column. A row with nothing in it is left out. `maxChars` ends it between two rows. */
function wholeTable(XLSX, workbook, maxChars) {
	const lines = [];
	let length = 0;
	const add = (line) => {
		length += line.length + 1;
		if (length <= maxChars) lines.push(line);
		return length <= maxChars;
	};
	const several = workbook.SheetNames.length > 1;
	for (const [index, name] of workbook.SheetNames.entries()) {
		if (several && !add(`[sheet ${sheetDisplayName(name)}${workbook.Workbook?.Sheets?.[index]?.Hidden ? ", hidden in the file" : ""}]`)) return { text: lines.join("\n"), truncated: true };
		const rows = new Map();
		let first = Infinity;
		// By the cells there are: a sheet may say that it has a million rows.
		for (const [address, cell] of Object.entries(workbook.Sheets[name] ?? {})) {
			if (address.startsWith("!")) continue;
			const { text } = cellText(cell, Infinity);
			if (!text) continue;
			const { r, c } = XLSX.utils.decode_cell(address);
			first = Math.min(first, c);
			if (!rows.has(r)) rows.set(r, []);
			rows.get(r).push({ c, text: text.replaceAll("\t", " ") });
		}
		for (const [, cells] of [...rows].sort(([a], [b]) => a - b)) {
			let line = "";
			let at = first;
			for (const { c, text } of cells.sort((a, b) => a.c - b.c)) {
				line += "\t".repeat(c - at) + text;
				at = c;
			}
			if (!add(line)) return { text: lines.join("\n"), truncated: true };
		}
	}
	return { text: lines.join("\n"), truncated: false };
}

/** Past this a workbook is too long to hold its words apart from its cells. */
const MAX_ROWS_CHARS = 1_000_000;

/** Every row of the sheets that have a tab, as a preview shows its cells, each with its address; null where that is too much. */
function shownRows(XLSX, workbook) {
	const all = [];
	let chars = 0;
	for (const [index, sheet] of workbook.SheetNames.entries()) {
		// A sheet the file keeps hidden has no tab to open.
		if (workbook.Workbook?.Sheets?.[index]?.Hidden) continue;
		const rows = new Map();
		for (const [address, cell] of Object.entries(workbook.Sheets[sheet] ?? {})) {
			if (address.startsWith("!")) continue;
			const { text } = cellText(cell);
			if (!text) continue;
			chars += text.length + address.length;
			if (chars > MAX_ROWS_CHARS) return null;
			const { r, c } = XLSX.utils.decode_cell(address);
			if (!rows.has(r)) rows.set(r, []);
			rows.get(r).push({ c, address, text });
		}
		const inOrder = [...rows].sort(([a], [b]) => a - b).map(([, cells]) => cells.sort((a, b) => a.c - b.c).map(({ address, text }) => [address, text]));
		all.push({ sheet, rows: inOrder });
	}
	return all;
}

/**
 * A workbook's preview, or why the preview asked of it can't be given. A zip
 * is checked under the caps first; any other bytes go to the engine as they
 * are, as a CSV named .xlsx always has, held by this process's limits alone.
 */
async function previewWorkbook(XLSX, buffer, { name, preview, zip, results, words, rows, table }) {
	const zipped = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06));
	if (zipped) await checkZip(buffer, zip);
	// Formulas a program wrote without their results: the workbook is read with them calculated, or with a mark in their cells.
	const formulas = zipped ? await calculatedFormulas(buffer) : null;
	const bytes = formulas?.bytes ?? buffer;
	const workbook = XLSX.read(zipped ? await unpackedZip(bytes, zip) : bytes, { type: "buffer", cellDates: true, cellFormula: true, cellHTML: false, cellNF: true, cellStyles: false });
	for (const name of workbook.SheetNames) {
		const sheet = workbook.Sheets[name] ?? {};
		sizeByItsCells(XLSX, sheet);
		showDatesWithDots(XLSX, sheet, workbook.Workbook?.WBProps?.date1904 === true);
	}
	try {
		if (words) return { words: workbookWords(XLSX, workbook, words) };
		if (rows) return { rows: shownRows(XLSX, workbook) };
		if (table) return { words: wholeTable(XLSX, workbook, table) };
		if (results) return formulas ? { results: { ...sheetResults(XLSX, workbook), why: formulas.why, ...(formulas.keep ? { bytes: formulas.bytes.toString("base64") } : {}) } } : { results: null };
		return { preview: renderPreview(XLSX, workbook, name, preview ?? {}, formulas && formulaLine(formulas.why)) };
	} catch (error) {
		if (error instanceof PreviewRefused) return { previewRefused: { code: error.code, message: error.message } };
		throw error;
	}
}

/** The bytes the driver sends as its first message, in base64. */
function sentBytes() {
	return new Promise((resolve, reject) => {
		process.once("message", (message) => {
			if (typeof message?.bytes !== "string") reject(new Error("the driver sent no bytes"));
			else resolve(Buffer.from(message.bytes, "base64"));
		});
	});
}

/** A locked PDF's password, the driver's first message: it never stands among the arguments, which any program can list. */
function sentPassword() {
	return new Promise((resolve, reject) => {
		process.once("message", (message) => {
			if (typeof message?.password === "string") resolve(message.password);
			else reject(new Error("the driver sent no password"));
		});
	});
}

/** What pdf.js says of a PDF that asks for a password: none was given, or the one given doesn't open it. */
const lockedCode = (error) => (error?.name !== "PasswordException" ? undefined : error.code === 2 ? "wrong_password" : "locked");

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
	let cells = null;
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
				(cells?.at(-1) ?? shape?.paragraphs)?.push(paragraph.join("").trim());
				paragraph = null;
			}
		} else if (name === "a:tr" && !selfClosing) {
			// A row is one line with a tab between its cells, an empty one too.
			if (closing) shape?.paragraphs.push((cells ?? []).map((cell) => cell.filter(Boolean).join(" ")).join("\t").trimEnd());
			cells = closing ? null : [];
		} else if (name === "a:tc" && !closing) cells?.push([]);
		else if (name === "a:t") inText = !closing && !selfClosing;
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
		// The slide's number is a field, which many files keep as "<#>": the mark in front says it.
		const body = slide.shapes.filter((shape) => shape !== title && shape.placeholder !== "sldNum").map(shapeText).filter(Boolean);
		const lines = [`[slide ${index + 1}]${title && shapeText(title) ? ` ${shapeText(title).replace(/\n/g, " ")}` : ""}`, ...body];
		for (const [what, count] of Object.entries(slide.notRead)) {
			if (count > 0) lines.push(`[${count === 1 ? `1 ${what} on this slide is` : `${count} ${what}s on this slide are`} not read]`);
		}
		pictures += slide.notRead.picture;
		const notesPart = [...relationships(await zipText(opened, relationshipsPartOf(part)), folderOf(part)).values()].find((target) => target.type.endsWith("/notesSlide"));
		const notesXml = notesPart ? await zipText(opened, notesPart.part) : null;
		const notes = notesXml === null ? "" : slideShapes(notesXml).shapes.filter((shape) => shape.placeholder === "body").map(shapeText).filter(Boolean).join("\n");
		if (notes) lines.push(`Speaker notes: ${notes}`);
		// Nor does a line of the slide's own words pass for the next slide's start.
		parts.push([lines[0], ...lines.slice(1).map((line) => line.replace(/^\[(slide \d+)\]/gm, "($1)"))].join("\n"));
	}
	let text = parts.join("\n\n");
	if (pictures > 0) text += `\n\n[Pictures in slides are not read yet: this deck has ${pictures}.]`;
	return { text, pages: null, slides: order.length };
}

(async () => {
	// Set once the bytes are handed to a document's reader, its module loaded:
	// what it throws then is the file's own fault, kept as "damaged" (a locked
	// PDF aside, which only waits for its password).
	let readingDocument = false;
	try {
		const request = JSON.parse(process.argv[2] ?? "");
		const { absolutePath, kind, maxPages, maxChars } = request;
		// A workbook's bytes, a picture's that is sent away and an Office file's bytes to check, come from the driver: the very bytes the server
		// hashed or will send, never a second read of a path.
		const buffer = kind === "workbook" || kind === "zip-check" || kind === "picture-to-send" ? await sentBytes() : fs.readFileSync(absolutePath);
		const password = request.locked ? await sentPassword() : undefined;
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
		if (kind === "picture-to-send") {
			post({ ok: true, image: await drawAnew(buffer, request.picture) });
			return;
		}
		if (kind === "pdf-raster") {
			const raster = await rasterizePdf(buffer, request.raster, password);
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
		if (kind === "pdf") parsed = await parsePdf(buffer, maxPages, password);
		else if (kind === "docx") parsed = await parseDocx(buffer, request.zip);
		else if (kind === "pptx") parsed = await parsePptx(buffer, request.zip, request.maxSlides);
		else throw new Error(`unsupported parse kind: ${String(kind)}`);
		let { text } = parsed;
		let truncated = false;
		if (text.length > maxChars) {
			text = `${text.slice(0, maxChars)}\n\n[extraction truncated at the ${Math.round(maxChars / 1000)}k-character cap]`;
			truncated = true;
		}
		post({ ok: true, text, pages: parsed.pages, truncated, ...(parsed.slides !== undefined ? { slides: parsed.slides } : {}), ...(parsed.headings?.length ? { headings: parsed.headings.slice(0, 5000) } : {}) });
	} catch (error) {
		const code = error instanceof TooLarge ? error.code : lockedCode(error) ?? (readingDocument ? "damaged" : undefined);
		post({ ok: false, ...(code ? { code } : {}), error: error instanceof Error ? error.message : String(error) });
	}
})();
