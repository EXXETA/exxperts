// A PDF may leave parts to whoever reads it: the letters of the standard fonts,
// the character map that turns its numbers into words, the decoder of its
// scanned pictures. The room reads and sees such a page as a person would.
//
// Run: node scripts/run-smokes.mjs pdf-left-to-its-reader   (from the repo root)

import { fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { pdfScannedAsJpeg2000, pdfThatNamesItsMap, pdfWithoutItsLetters } from "./pdf-stand-ins.js";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-pdf-reader-"));
const worker = fileURLToPath(new URL("../src/shelf-parse-worker.mjs", import.meta.url));

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

type Answer = { text?: string; error?: string; raster?: { pages: Array<{ imageBase64: string }> } };

/** What the reader answers about `file`, asked as persistent-room-shelf-reading.ts asks it. */
function read(file: Buffer, request: object): Promise<Answer> {
	const absolutePath = path.join(folder, "page.pdf");
	fs.writeFileSync(absolutePath, file);
	return new Promise((resolve, reject) => {
		const child = fork(worker, [JSON.stringify({ absolutePath, maxPages: 5, maxChars: 1_000, ...request })], { execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"] });
		child.once("message", (answer) => resolve(answer as Answer));
		child.once("exit", (code) => reject(new Error(`the reader ended without an answer: ${code}`)));
	});
}

/** The page drawn 400 wide, as a function that says how dark each of its dots is, 0 to 255. */
async function drawn(file: Buffer): Promise<(x: number, y: number) => number> {
	const answer = await read(file, { kind: "pdf-raster", raster: { firstPage: 1, pageCount: 1, targetWidth: 400, maxPixels: 1_000_000 } });
	const page = answer.raster?.pages[0];
	assert(page, `the page is drawn: ${JSON.stringify(answer).slice(0, 300)}`);
	const picture = await loadImage(Buffer.from(page.imageBase64, "base64"));
	const canvas = createCanvas(400, 200), context = canvas.getContext("2d");
	context.drawImage(picture, 0, 0, 400, 200);
	const { data } = context.getImageData(0, 0, 400, 200);
	return (x, y) => 255 - data[(y * 400 + x) * 4]!;
}

try {
	const scan = await drawn(pdfScannedAsJpeg2000());
	assert(scan(100, 100) > 150 && scan(300, 100) < 60, `a page scanned as JPEG 2000 is drawn, not left white: ${scan(100, 100)} dark on the left, ${scan(300, 100)} on the right`);
	console.log("ok a page scanned as JPEG 2000 is drawn");

	const { text = "" } = await read(pdfThatNamesItsMap(), { kind: "pdf" });
	assert(text.includes("中文"), `a PDF that only names its character map is read: ${JSON.stringify(text)}`);
	console.log("ok a PDF that only names its character map is read");

	const letter = await drawn(pdfWithoutItsLetters());
	const inked = Array.from({ length: 200 }, (_, y) => Array.from({ length: 400 }, (_, x) => letter(x, y)).filter((dark) => dark > 128).length);
	const top = inked.findIndex((dots) => dots > 0), bottom = inked.length - 1 - [...inked].reverse().findIndex((dots) => dots > 0);
	assert(top >= 0, "a letter the file doesn't hold is drawn");
	const widest = Math.max(...inked.slice(top, top + 12)), middle = inked[Math.round((top + bottom) / 2)]!;
	assert(widest > middle * 1.5, `Times is drawn as Times, with serifs: its I is ${widest} wide at the top and ${middle} in the middle`);
	console.log("ok letters the file doesn't hold are drawn in its own font");
	console.log("pdf-left-to-its-reader smoke passed");
} finally {
	fs.rmSync(folder, { recursive: true, force: true });
}
