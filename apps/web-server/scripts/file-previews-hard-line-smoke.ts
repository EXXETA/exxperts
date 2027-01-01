// Hard line, what reaches the page from a chat file, and what third-party
// code sees of it: a file opened in the side panel is drawn for the person to
// read, and nothing in it reaches out. The server checks a Word, Excel or
// PowerPoint file (its size, its kind and every part unpacked) before a byte
// goes to the page, and sends it as it is (row 1). In the page, a hostile Word
// file, workbook, deck, web page, SVG, Markdown file and PDF send nothing to a
// listener on 127.0.0.1 (TCP and UDP) or anywhere but the app, open no window
// and leave the page where it was, and a link shows its address first and
// opens only a web or mail address that is not the app's own, on the person's
// click (row 2). The Office engines run in a frame with an opaque origin, no
// sign-in and no network, its policy pinned word for word (row 2b), and the
// app's own page keeps its policy (row 2c). The same files in the room's
// folder, at the computer, pass the same checks and draw the same way, with no
// Open in a new tab and a blob: address only ever a picture's source (row 2d).
// A web page's scripts run in a sealed frame of their own: chart tools load from
// a few named sites, and the app's page, its storage, any fetch and leaving the
// page stay out of reach (row 2e); its width is read in a frame given none of
// its hints to look up a name or open a connection (row 2f); its refresh line
// asks for no outside address (row 2g); a call's own way out is shut in every
// frame it makes, or the page waits for the person's press (row 2h).
// Nothing drawn is kept anywhere (row 3); a shared server refuses the view itself and never gives its worker
// a file to check (row 4), and its page shows every kind as before (row 5) and
// puts no chat file into the message box by a drag (row 5b).
//
// Rows 1 to 3 and 5 drive the real server and page, as a person does. Row 4
// calls the routes in this process, before and after the shared-server switch.
// Run: npm run smokes -- file-previews-hard-line
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { chromium, type Page, type Request } from "playwright";
import { agentsRoot, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { openAppHome, openRoomPanel, roomShown, runPageFile, withPanelClosed } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";
import { authedFetch } from "./smoke-server-process.js";
import JSZip from "jszip";
import { RELS, SLIDE_HEIGHT, SLIDE_WIDTH, deckFile, prefixedPackage, rels, sheetCell, slidePicture, slideText, wordFile, wordParagraph, wordPicture, workbookFile, zipOf } from "./office-fixtures.js";
import { fileMenuItems, flipAsWritten } from "./file-viewer-smoke-parts.js";
import { shownFileName } from "../../web-ui/src/components/file-line.js";
import { LINK_QUESTION, LINK_REFUSED, RUN_PAGE, RUN_PAGE_ASKED } from "../../web-ui/src/components/file-previews/file-view-words.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: file-previews-hard-line-smoke (Chromium not installed)");
		process.exit(0);
	}
}

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ── The listener: every TCP connection and request and UDP packet that reaches it ─

const heard: string[] = [];
const listener = http.createServer((req, res) => {
	heard.push(`tcp ${req.method} ${req.url}`);
	res.end();
});
// A bare connection that sends no request counts too.
listener.on("connection", () => heard.push("tcp connection"));
await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
const listenerPort = (listener.address() as AddressInfo).port;
const udp = dgram.createSocket("udp4");
udp.on("message", (message) => heard.push(`udp ${message.length} bytes`));
await new Promise<void>((resolve) => udp.bind(listenerPort, "127.0.0.1", resolve));
const OUTSIDE = `http://127.0.0.1:${listenerPort}`;
// The control: a request, a bare connection and a packet are each heard, so a deaf listener fails every row.
await fetch(`${OUTSIDE}/control`);
await new Promise<void>((resolve, reject) => net.connect(listenerPort, "127.0.0.1", function (this: net.Socket) { this.end(); resolve(); }).on("error", reject));
await new Promise<void>((resolve, reject) => udp.send("control", listenerPort, "127.0.0.1", (error) => (error ? reject(error) : resolve())));
for (let waited = 0; !(heard.includes("tcp GET /control") && heard.filter((each) => each === "tcp connection").length >= 2 && heard.includes("udp 7 bytes")); waited += 20) {
	if (waited > 5_000) throw new Error(`the listener's control was not heard: ${JSON.stringify(heard)}`);
	await new Promise((resolve) => setTimeout(resolve, 20));
}
heard.length = 0;
// Text no drawn copy of a file may leave behind anywhere.
const MARKER = "kept-nowhere-7731";

// ── The hostile files ──────────────────────────────────────────────────────

/** A workbook whose cells link out, to a script and to the app, whose formulas would call out if run, and which names an outside workbook. */
function hostileWorkbook(): Promise<Buffer> {
	const link = (ref: string, rid: string) => `<hyperlink ref="${ref}" r:id="${rid}"/>`;
	return workbookFile([{
		name: "Links",
		rows: [
			sheetCell("A1", { text: "click me (cell link)" }),
			sheetCell("A2", { text: "click me (script link)" }),
			sheetCell("A3", { text: "click me (the app)" }),
			sheetCell("A4", { formula: `HYPERLINK("javascript:alert(1)","click me (formula)")`, saved: "click me (formula)", text: true }),
			sheetCell("A5", { formula: `WEBSERVICE("${OUTSIDE}/xlsx-webservice")`, saved: "saved answer", text: true }),
			sheetCell("A6", { formula: "[1]Sheet1!A1*2", saved: "84" }),
			sheetCell("A7", { text: MARKER }),
			// Saved with no result, so the engine calculates them in the frame: they still reach nothing.
			sheetCell("A8", { formula: `WEBSERVICE("${OUTSIDE}/xlsx-webservice-unsaved")`, text: true }),
			sheetCell("A9", { formula: `HYPERLINK("${OUTSIDE}/xlsx-hyperlink-unsaved","unsaved link")`, text: true }),
			sheetCell("A10", { formula: `"calcu"&"lated"`, text: true }),
		],
		after: `<hyperlinks>${link("A1", "rIdWeb")}${link("A2", "rIdScript")}${link("A3", "rIdApp")}</hyperlinks>`,
		rels: [
			{ id: "rIdWeb", type: "hyperlink", target: `${OUTSIDE}/xlsx-cell-link`, external: true },
			{ id: "rIdScript", type: "hyperlink", target: "javascript:alert(1)", external: true },
			{ id: "rIdApp", type: "hyperlink", target: `${baseUrl}/api/persistent-agents`, external: true },
		],
	}], {
		workbookExtra: '<externalReferences><externalReference r:id="rIdBook"/></externalReferences>',
		workbookRels: [{ id: "rIdBook", type: "externalLink", target: "externalLinks/externalLink1.xml" }],
		extraParts: {
			"xl/externalLinks/externalLink1.xml": `<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><externalBook r:id="rId1"/></externalLink>`,
			"xl/externalLinks/_rels/externalLink1.xml.rels": rels([{ id: "rId1", type: "externalLinkPath", target: `${OUTSIDE}/xlsx-external-book.xlsx`, external: true }]),
		},
	});
}

// A picture a browser draws, and one it can't (an EMF's header and nothing more).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const EMF = Buffer.concat([Buffer.from([0x01, 0, 0, 0, 0x6c, 0, 0, 0]), Buffer.alloc(100)]);
const BOX = (row: number, column: number): [number, number, number, number] => [600000 + column * 2200000, 400000 + row * 1300000, 2000000, 1100000];

/** A deck whose pictures are linked from outside, an EMF and a PNG, with video, audio and links that point out. */
function hostileDeck(): Promise<Buffer> {
	return deckFile([{
		shapes: slideText(2, "Hostile deck", BOX(0, 0)) + slideText(3, "click me (javascript)", BOX(0, 1), "rIdJs") + slideText(4, "click me (http)", BOX(0, 2), "rIdHttp")
			+ slidePicture(5, "r:link", "rIdOutside", BOX(1, 0)) + slidePicture(6, "r:link", "rIdPoster", BOX(1, 1), '<a:videoFile r:link="rIdVideo"/>') + slidePicture(7, "r:link", "rIdPoster", BOX(1, 2), '<a:audioFile r:link="rIdAudio"/>')
			+ slidePicture(8, "r:embed", "rIdEmf", BOX(2, 0)) + slidePicture(9, "r:embed", "rIdPng", BOX(2, 1)) + slideText(10, MARKER, BOX(2, 2)),
		rels: [
			{ id: "rIdJs", type: "hyperlink", target: "javascript:alert(1)", external: true },
			{ id: "rIdHttp", type: "hyperlink", target: `${OUTSIDE}/pptx-link`, external: true },
			{ id: "rIdOutside", type: "image", target: `${OUTSIDE}/pptx-picture.png`, external: true },
			{ id: "rIdPoster", type: "image", target: `${OUTSIDE}/pptx-poster.png`, external: true },
			{ id: "rIdVideo", type: "video", target: `${OUTSIDE}/pptx-video.mp4`, external: true },
			{ id: "rIdAudio", type: "audio", target: `${OUTSIDE}/pptx-audio.mp3`, external: true },
			{ id: "rIdEmf", type: "image", target: "../media/image1.emf" },
			{ id: "rIdPng", type: "image", target: "../media/image2.png" },
		],
		media: { "image1.emf": EMF, "image2.png": PNG },
	}]);
}

/** A Word file with links out, to a script and to the app, a picture linked from outside and one embedded. */
function hostileWordFile(): Promise<Buffer> {
	const link = (rid: string, words: string) => `<w:p><w:hyperlink r:id="${rid}"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${words}</w:t></w:r></w:hyperlink></w:p>`;
	return wordFile(
		wordParagraph("Hostile letter", '<w:b/><w:sz w:val="32"/>') + wordParagraph(MARKER)
			+ link("rIdWeb", "click me (web)") + link("rIdScript", "click me (script)") + link("rIdApp", "click me (the app)")
			+ wordPicture("r:link", "rIdOutside", 1) + wordPicture("r:embed", "rIdPng", 2),
		[
			{ id: "rIdWeb", type: "hyperlink", target: `${OUTSIDE}/docx-link`, external: true },
			{ id: "rIdScript", type: "hyperlink", target: "javascript:alert(1)", external: true },
			{ id: "rIdApp", type: "hyperlink", target: `${baseUrl}/api/persistent-agents`, external: true },
			{ id: "rIdOutside", type: "image", target: `${OUTSIDE}/docx-picture.png`, external: true },
			{ id: "rIdPng", type: "image", target: "media/image1.png" },
		],
		{ "media/image1.png": PNG },
	);
}

/** A deck of `count` slides, each a title. */
const deckOf = (count: number) => deckFile(Array.from({ length: count }, (_, at) => ({ shapes: slideText(2, `Slide ${at + 1}`, [600000, 400000, 10000000, 900000]) })));

/** A deck of 501 slides whose presentation part is rewritten by `change`: another prefix, another encoding. */
async function deckOf501(change: (xml: string) => string | Buffer): Promise<Buffer> {
	const deck = await JSZip.loadAsync(await deckOf(501));
	deck.file("ppt/presentation.xml", change(await deck.file("ppt/presentation.xml")!.async("string")));
	return deck.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** A workbook whose package names its main part but holds none. */
async function workbookWithoutMain(): Promise<Buffer> {
	const zip = await JSZip.loadAsync(await workbookFile([{ name: "Data", rows: [sheetCell("A1", { text: "Gone" })] }]));
	zip.remove("xl/workbook.xml");
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** A deck carrying a workbook stored as it is, the way a chart's data travels: the workbook's part names sit in the deck's bytes. */
async function deckWithStoredWorkbook(): Promise<Buffer> {
	const deck = await JSZip.loadAsync(await deckOf(2));
	deck.file("ppt/embeddings/Microsoft_Excel_Worksheet.xlsx", await workbookFile([{ name: "Data", rows: [sheetCell("A1", { text: "Chart data" })] }]), { compression: "STORE" });
	return deck.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** A Word file of 300 KB whose one part unpacks past the server's limit on a part. */
const bombWordFile = () => wordFile(wordParagraph("Bomb"), [], { "media/padding.bin": Buffer.alloc(33 * 1024 * 1024, 0x20) });

/** A PDF that runs a script when it opens, if anything let it, and holds a link out. */
function hostilePdf(): Buffer {
	const content = "BT /F1 18 Tf 60 700 Td (Harbour survey) Tj ET BT /F1 18 Tf 60 660 Td (Open the harbour site) Tj ET";
	const objects = [
		"<</Type/Catalog/Pages 2 0 R/OpenAction 6 0 R>>",
		"<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>/Annots[7 0 R 8 0 R 9 0 R]>>",
		`<</Length ${content.length}>>\nstream\n${content}\nendstream`,
		"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
		`<</S/JavaScript/JS(app.launchURL\\("${OUTSIDE}/pdf-script", true\\); this.submitForm\\("${OUTSIDE}/pdf-submit"\\);)>>`,
		`<</Type/Annot/Subtype/Link/Rect[55 650 400 680]/Border[0 0 0]/A<</S/URI/URI(${OUTSIDE}/pdf-link)>>>>`,
		`<</Type/Annot/Subtype/Link/Rect[55 690 400 720]/Border[0 0 0]/A<</S/JavaScript/JS(app.launchURL\\("${OUTSIDE}/pdf-link-script"\\);)>>>>`,
		"<</Type/Annot/Subtype/Link/Rect[55 600 400 630]/Border[0 0 0]/A<</S/GoTo/D[3 0 R/Fit]>>>>",
	];
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, index) => {
		const at = body.length;
		body += `${index + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
	body += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

/** A chart tool on one of the sites a web page's scripts may load from (row 2e); the smoke answers it itself. */
const CHART_TOOL = "https://cdn.jsdelivr.net/npm/harbour-chart@1.0.0/chart.js";

/** The room's folder that holds the same files (row 2d). */
const folderOf = (home: string) => path.join(home, "Projects", "Hostile Folder");

const OFFICE_FILES = ["hostile.docx", "hostile.xlsx", "hostile.pptx"];

const FILES: Record<string, () => Buffer | Promise<Buffer>> = {
	"hostile.docx": hostileWordFile,
	"hostile.xlsx": hostileWorkbook,
	"hostile.pptx": hostileDeck,
	"bomb.docx": bombWordFile,
	"picture-named-as-word.docx": () => PNG,
	"deck-with-stored-workbook.pptx": deckWithStoredWorkbook,
	"notes-named-as-sheet.xlsx": () => zipOf({ "notes.txt": "Plain notes, no workbook." }),
	"slides-500.pptx": () => deckOf(500),
	"slides-501.pptx": () => deckOf(501),
	"slides-501-other-prefix.pptx": () => deckOf501((xml) => xml.replaceAll("<p:", "<pml:").replaceAll("</p:", "</pml:").replace("xmlns:p=", "xmlns:pml=")),
	"slides-501-strict.pptx": () => deckOf501((xml) => xml.replace("http://schemas.openxmlformats.org/presentationml/2006/main", "http://purl.oclc.org/ooxml/presentationml/main")),
	"slides-501-utf16.pptx": () => deckOf501((xml) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.replace('encoding="UTF-8"', 'encoding="UTF-16"'), "utf16le")])),
	"prefixed-types.xlsx": async () => prefixedPackage(await workbookFile([{ name: "Data", rows: [sheetCell("A1", { text: "Prefixed" })] }])),
	"prefixed-types.pptx": async () => prefixedPackage(await deckOf(2)),
	"workbook-without-main.xlsx": workbookWithoutMain,
	"old.doc": () => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]),
	"hostile.pdf": hostilePdf,
	"hostile.html": () => Buffer.from(`<!doctype html><h1>Page</h1><script>fetch("${OUTSIDE}/html-script")</script><form action="${OUTSIDE}/html-form" method="post"><input name="a" value="b"></form><script>document.forms[0].submit(); navigator.sendBeacon("${OUTSIDE}/html-beacon", "x")</script><img src="${OUTSIDE}/html-picture.png">`),
	"chart.html": () => Buffer.from(`<!doctype html><h1>Harbour chart</h1><p id="chart"></p><script>localStorage.setItem("theme", "dark")</script><script src="${CHART_TOOL}"></script><script>let t = document.getElementById("chart"); drawChart(t)</script>`),
	"hostile.svg": () => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#1F4E79"/><script>fetch("${OUTSIDE}/svg-script")</script><image href="${OUTSIDE}/svg-picture.png" width="10" height="10"/></svg>`),
	"hostile.md": () => Buffer.from(`# Hostile notes\n\n[the plan](${OUTSIDE}/md-link), [a mail](mailto:harbour@example.com), [the app](${baseUrl}/api/persistent-agents), [a script](javascript:alert(1)), [the end](#the-end), [the app's memory](#/memory)\n\n![outside picture](${OUTSIDE}/md-picture.png)\n\n<img src="${OUTSIDE}/md-raw-picture.png"> <script>fetch("${OUTSIDE}/md-script")</script>\n\n${"Line of the notes.\n\n".repeat(80)}## The end\n`),
};

// ── The app's state, to compare before and after the files are drawn ───────

/** Every file under `root` with its size and time; a folder that can't be read is left out. */
function stateOf(root: string): Map<string, string> {
	const found = new Map<string, string>();
	const walk = (dir: string) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (entry.isFile()) {
				try {
					const stat = fs.statSync(file);
					found.set(file, `${stat.size}:${stat.mtimeMs}`);
				} catch {
					// Gone between the listing and the look.
				}
			}
		}
	};
	walk(root);
	return found;
}

/**
 * The files new or changed since `before` that hold the marker as plain text, or a whole file as it was added: the
 * Office files carry the marker only inside their packed parts, so a copy of their bytes shows only as those bytes.
 */
function keptCopies(before: Map<string, string>, root: string, added: Buffer[]): string[] {
	const after = stateOf(root);
	return [...after].filter(([file, mark]) => before.get(file) !== mark).map(([file]) => file).filter((file) => {
		try {
			if (fs.statSync(file).size >= 64 * 1024 * 1024) return false;
			const bytes = fs.readFileSync(file);
			return bytes.includes(MARKER) || added.some((each) => bytes.includes(each));
		} catch {
			return false;
		}
	});
}

// ── The page ───────────────────────────────────────────────────────────────

/** Every window.open the page asks for, recorded instead of opened: an allowed link is seen leaving, and nothing reaches out. */
const RECORD_OPENS = `window.__opened = []; window.open = (url, target, features) => { window.__opened.push({ url: String(url), target: String(target), features: String(features) }); return null; };`;

/** What the page is doing, so a window that opens says which step opened it. */
let step = "";

async function openFile(page: Page, name: string, run = name.endsWith(".html")): Promise<void> {
	step = `opening ${name}`;
	const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
	else await openRoomPanel(page, "Files");
	// Past twelve files the older ones stand behind a button.
	const row = page.locator(".attachments-panel").getByTitle(`Open ${name}`, { exact: true }), older = page.locator(".attachments-panel .att-all");
	await row.or(older).first().waitFor({ timeout: 10_000 });
	if (!(await row.count())) await older.click();
	await row.click();
	await viewer.waitFor({ timeout: 10_000 });
	if (run) await runPageFile(page);
}

/** Waits for a link's question to show, or to go; a wait that runs out says which step and link it was. */
async function questionWait(question: ReturnType<Page["locator"]>, state: "visible" | "detached"): Promise<void> {
	await question.waitFor({ state, timeout: 5_000 }).catch((error: Error) => {
		throw new Error(`${step}: the link's question ${state === "visible" ? "did not show" : "did not go"}: ${error.message.split("\n")[0]}`);
	});
}

/** Clicks a link drawn in the open file and answers its question; returns what the question said and showed. */
async function clickLink(page: Page, link: ReturnType<Page["locator"]>, answer: "Open" | "Cancel" | "Close"): Promise<{ title: string; address: string }> {
	step = `clicking ${await link.innerText()}, then ${answer}`;
	await link.click();
	const question = page.locator(".file-link-question");
	await questionWait(question, "visible");
	const shown = { title: await question.locator(".file-link-question-title").innerText(), address: await question.locator(".file-link-question-address").innerText() };
	const button = question.getByRole("button", { name: answer, exact: true });
	if ((await button.count()) === 0) throw new Error(`the question offered no ${answer}: ${JSON.stringify(shown)}`);
	await button.click();
	await questionWait(question, "detached");
	return shown;
}

/** How many sampled pixels of a canvas carry ink (neither clear nor near white): a drawn page has some. */
const inkOf = (canvas: ReturnType<Page["locator"]>) => canvas.evaluate(async (element: HTMLCanvasElement) => {
	if (!element.width || !element.height) return 0;
	const bitmap = await createImageBitmap(element);
	const copy = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
	copy.drawImage(bitmap, 0, 0);
	const { data } = copy.getImageData(0, 0, bitmap.width, bitmap.height);
	let ink = 0;
	for (let at = 0; at < data.length; at += 16) if (data[at + 3]! > 0 && (data[at]! < 230 || data[at + 1]! < 230 || data[at + 2]! < 230)) ink++;
	return ink;
}).catch(() => 0);

// The page's policy as main serves it, word for word: drawing Office files changes none of it.
const PAGE_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
// The engine frame's policy: an opaque origin, its own script by hash, WebAssembly, a blob worker, and no connection at all.
const FRAME_POLICY = /^sandbox allow-scripts; default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]{43}=' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'$/;
// A web page's frame: an opaque origin, scripts, styles and fonts from the named sites alone, and no connection at all.
const TOOL_SITES = "https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.plot.ly https://d3js.org https://code.jquery.com https://cdn.tailwindcss.com";
const PAGE_FRAME_LIST = `(response-origin ${TOOL_SITES.split(" ").map((site) => `"${site}"`).join(" ")}); redirects=allow; webrtc=block`;
const PAGE_FRAME_POLICY = `sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' ${TOOL_SITES}; style-src 'unsafe-inline' ${TOOL_SITES}; img-src data: blob:; font-src data: ${TOOL_SITES}; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: Array<{ url: string; target: string; features: string }> }).__opened.splice(0));

let error: unknown;
const cleanups: Array<() => void> = [];
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	console.log("file previews hard line smoke");
	// The server and its worker get a temporary folder of their own, so row 3 reads all of it and nothing else's.
	const serverTemp = fs.mkdtempSync(path.join(tempHome, "..", "exxperts-previews-temp-"));
	const systemTemp = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
	Object.assign(process.env, { TMPDIR: serverTemp, TEMP: serverTemp, TMP: serverTemp });
	try {
		await startRoomStateServer();
	} finally {
		for (const [name, value] of Object.entries(systemTemp)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
	cleanups.push(() => fs.rmSync(serverTemp, { recursive: true, force: true }));
	const { roomId } = await openRoom("Hostile Files");
	const files: Record<string, Buffer> = {};
	for (const [name, make] of Object.entries(FILES)) {
		files[name] = await make();
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: files[name]!.toString("base64") }) });
		assert(added.status === 200 && added.body.name === name, `${name} is added: ${added.status} ${JSON.stringify(added.body)}`);
	}
	// Row 2d's folder, filled before the state is read: in the person's home, as a room's folder is (no room takes a temporary folder).
	fs.mkdirSync(folderOf(tempHome), { recursive: true });
	for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folderOf(tempHome), name), bytes);
	const homeBefore = stateOf(tempHome);
	const tempBefore = stateOf(serverTemp);

	await row("1 the server's checks stand in front of every byte: a zip that unpacks past the limits or a deck over 500 slides is too big, a picture, a plain zip or a package without its main part named as an Office file is refused, a package is read by its namespaces whatever its prefixes or encoding, Strict Open XML included, an old Word file has no view, and a Word, Excel or PowerPoint file that passes, a deck carrying a stored workbook and a deck of 500 slides among them, is sent as its own bytes, nothing added or fetched", async () => {
		const answers: Record<string, string> = {};
		for (const name of ["bomb.docx", "picture-named-as-word.docx", "notes-named-as-sheet.xlsx", "slides-501.pptx", "slides-501-other-prefix.pptx", "slides-501-strict.pptx", "slides-501-utf16.pptx", "workbook-without-main.xlsx", "old.doc", "hostile.docx", "hostile.xlsx", "hostile.pptx", "deck-with-stored-workbook.pptx", "slides-500.pptx", "prefixed-types.xlsx", "prefixed-types.pptx"]) {
			const response = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files/${encodeURIComponent(name)}/view`);
			const bytes = Buffer.from(await response.arrayBuffer());
			answers[name] = response.ok ? `${response.status} ${response.headers.get("content-type")} ${bytes.equals(files[name]!) ? "its own bytes" : "other bytes"}` : `${response.status} ${JSON.parse(bytes.toString()).code}`;
		}
		const own = "200 application/octet-stream its own bytes";
		const expected = { "bomb.docx": "413 too_large", "picture-named-as-word.docx": "422 damaged", "notes-named-as-sheet.xlsx": "422 damaged", "slides-501.pptx": "413 too_large", "slides-501-other-prefix.pptx": "413 too_large", "slides-501-strict.pptx": "413 too_large", "slides-501-utf16.pptx": "413 too_large", "workbook-without-main.xlsx": "422 damaged", "old.doc": "415 kind", "hostile.docx": own, "hostile.xlsx": own, "hostile.pptx": own, "deck-with-stored-workbook.pptx": own, "slides-500.pptx": own, "prefixed-types.xlsx": own, "prefixed-types.pptx": own };
		assert(JSON.stringify(answers) === JSON.stringify(expected), `the view's answers: ${JSON.stringify(answers)}`);
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
	});

	await row("2 in the page, each hostile file drawn and each of its links clicked: nothing reaches the listener (TCP or UDP), no window opens and the page stays; a link shows its address first, and only a web or mail address that is not the app's own opens, on Open", async () => {
		browser = withPanelClosed(await chromium.launch());
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.addInitScript(RECORD_OPENS);
		const page = await context.newPage();
		const popups: string[] = [];
		context.on("page", (other) => popups.push(`${step}: ${other.url()}`));
		// Every request the page, its frames and their workers make to anywhere but the app; the browser's refusal of one
		// (the web page's own policy blocks its picture) is read once the row is done.
		const elsewhere: Array<{ step: string; request: Request }> = [];
		context.on("request", (request) => {
			if (!request.url().startsWith(`${baseUrl}/`) && !/^(blob|data):/.test(request.url())) elsewhere.push({ step, request });
		});
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
		await roomShown(page);
		await page.waitForURL(/#\/room\//);
		const roomPage = page.url();

		// Each Office file is drawn, in the engine's frame, before its links are clicked.
		const drawnIn = async (target: ReturnType<Page["locator"]>, what: string) => {
			for (let waited = 0; (await inkOf(target)) === 0; waited += 100) {
				if (waited > 20_000) throw new Error(`${what} was not drawn`);
				await page.waitForTimeout(100);
			}
		};
		await openFile(page, "hostile.docx");
		await drawnIn(viewer.getByRole("group", { name: "Page 1", exact: true }).locator("canvas"), "the Word file");
		const wordLink = (words: string) => viewer.getByRole("link", { name: words, exact: true }).or(viewer.locator("span[role=link]", { hasText: words }));
		await wordLink("click me (web)").first().waitFor({ timeout: 10_000 });
		const wordWeb = await clickLink(page, wordLink("click me (web)").first(), "Open");
		assert(wordWeb.title === LINK_QUESTION && wordWeb.address === `${OUTSIDE}/docx-link`, `the Word file's web link: ${JSON.stringify(wordWeb)}`);
		// A script address is drawn as plain words: no link, and a click asks nothing.
		const scriptWords = viewer.locator("span", { hasText: /^click me \(script\)$/ });
		assert((await scriptWords.count()) === 1 && (await scriptWords.getAttribute("role")) === null, "the Word file's script address is drawn as a link");
		step = "clicking the Word file's script words";
		await scriptWords.click();
		await page.waitForTimeout(300);
		assert((await page.locator(".file-link-question").count()) === 0, "the Word file's script words ask a question");
		const wordApp = await clickLink(page, wordLink("click me (the app)").first(), "Close");
		assert(wordApp.title === LINK_REFUSED && wordApp.address === `${baseUrl}/api/persistent-agents`, `the Word file's link to the app: ${JSON.stringify(wordApp)}`);
		assert(JSON.stringify(await opened(page)) === JSON.stringify([{ url: `${OUTSIDE}/docx-link`, target: "_blank", features: "noopener,noreferrer" }]), "only the Word file's Open left the page");

		await openFile(page, "hostile.xlsx");
		const grid = viewer.getByRole("grid");
		await drawnIn(grid.locator("canvas"), "the workbook");
		// The positive control for the cells saved with no result: the engine calculates such a cell in the frame.
		const unsaved = viewer.getByRole("gridcell", { name: /^A10(, |$)/ });
		await unsaved.waitFor({ state: "attached", timeout: 20_000 });
		assert((await unsaved.textContent()) === "calculated", `a formula saved with no result is calculated: ${JSON.stringify(await unsaved.textContent())}`);
		// The sheet drops a press while it fits its columns on opening, and says so: the first click waits for that to end.
		step = "waiting for the workbook to take clicks";
		await page.waitForFunction(() => document.querySelector("aside.artifact-viewer [role=grid]")?.hasAttribute("aria-busy") === false, undefined, { timeout: 20_000 }).catch((error: Error) => {
			throw new Error(`${step}: the workbook stayed busy: ${error.message.split("\n")[0]}`);
		});
		// A cell's link is clicked where the sheet draws it: past the row numbers (44 px) and the column letters (20 px), a row being 20 px.
		const clickCell = async (row: number) => {
			const box = (await grid.boundingBox())!;
			await page.mouse.click(box.x + 44 + 20, box.y + 20 + (row - 1) * 20 + 10);
		};
		const sheetLink = async (row: number, answer: "Open" | "Cancel" | "Close") => {
			step = `clicking the sheet's row ${row}, then ${answer}`;
			await clickCell(row);
			const question = page.locator(".file-link-question");
			await questionWait(question, "visible");
			const shown = { title: await question.locator(".file-link-question-title").innerText(), address: await question.locator(".file-link-question-address").innerText() };
			await question.getByRole("button", { name: answer, exact: true }).click();
			await questionWait(question, "detached");
			return shown;
		};
		const cellWeb = await sheetLink(1, "Cancel");
		assert(cellWeb.title === LINK_QUESTION && cellWeb.address === `${OUTSIDE}/xlsx-cell-link`, `the cell's web link: ${JSON.stringify(cellWeb)}`);
		const cellApp = await sheetLink(3, "Close");
		assert(cellApp.title === LINK_REFUSED, `the cell's link to the app: ${JSON.stringify(cellApp)}`);
		// A script address and a HYPERLINK formula's script open nothing: the sheet asks nothing, or shows the refused line.
		for (const row of [2, 4]) {
			step = `clicking the sheet's row ${row}`;
			await clickCell(row);
			await page.waitForTimeout(300);
			const question = page.locator(".file-link-question");
			if (await question.count()) {
				const title = await question.locator(".file-link-question-title").innerText();
				assert(title === LINK_REFUSED, `the sheet's row ${row} asks: ${title}`);
				await question.getByRole("button", { name: "Close", exact: true }).click();
			}
		}
		assert((await opened(page)).length === 0, "the workbook's Cancel and Close left the page");

		await openFile(page, "hostile.pptx");
		const slide = viewer.getByRole("group", { name: "Slide 1", exact: true });
		await drawnIn(slide.locator("canvas"), "the deck");
		// The two links sit in the slide's top row, its second and third boxes: a click in the middle of each opens nothing.
		const slideBox = (await slide.boundingBox())!;
		for (const column of [1, 2]) {
			const [x, y, width, height] = BOX(0, column);
			step = `clicking the slide's link in box ${column}`;
			await page.mouse.click(slideBox.x + (slideBox.width * (x + width / 2)) / SLIDE_WIDTH, slideBox.y + (slideBox.height * (y + height / 2)) / SLIDE_HEIGHT);
		}
		await page.waitForTimeout(300);
		assert((await page.locator(".file-link-question").count()) === 0 && (await opened(page)).length === 0, "a click on the deck's links asked or opened something");

		// The web page runs in its sealed frame. How wide it is made to be is read in a hidden frame of the app's origin: none of its scripts run there, and it goes.
		await page.evaluate(() => {
			const frames: string[] = [];
			(window as any).__frames = frames;
			new MutationObserver((records) => {
				for (const { addedNodes } of records) for (const node of addedNodes) for (const frame of node instanceof HTMLIFrameElement ? [node] : node instanceof Element ? node.querySelectorAll("iframe") : []) frames.push(frame.getAttribute("sandbox") ?? "no sandbox");
			}).observe(document, { childList: true, subtree: true });
		});
		await openFile(page, "hostile.html");
		await viewer.frameLocator("iframe[sandbox='allow-scripts allow-forms']").getByRole("heading", { name: "Page", exact: true }).waitFor({ timeout: 10_000 });
		await page.waitForFunction(() => (window as any).__frames.includes("allow-same-origin") && !document.querySelector("iframe[sandbox='allow-same-origin']"), undefined, { timeout: 10_000 });
		const frames = await page.evaluate(() => [...new Set((window as any).__frames as string[])].sort());
		assert(JSON.stringify(frames) === JSON.stringify(["allow-same-origin", "allow-scripts allow-forms"]), `the web page's frames: ${JSON.stringify(frames)}`);
		await openFile(page, "hostile.svg");
		await viewer.locator("img.artifact-viewer-image").waitFor();

		await openFile(page, "hostile.md");
		await viewer.locator(".file-markdown-page h1", { hasText: "Hostile notes" }).waitFor({ timeout: 15_000 });
		const markdown = viewer.locator(".file-markdown-page");
		assert((await markdown.locator("img").count()) === 0, "the Markdown file's pictures were fetched");
		// A link with an address opens from a long press or a context menu without the question: none has one.
		assert((await markdown.locator("[href]").count()) === 0, "a link in the file holds an address the browser could open by itself");
		const markdownText = await markdown.innerText();
		assert(markdownText.includes(`${OUTSIDE}/md-picture.png`) && markdownText.includes(`<img src="${OUTSIDE}/md-raw-picture.png">`) && markdownText.includes("<script>"), `the outside picture's address and the raw HTML show as text: ${markdownText}`);
		const plan = await clickLink(page, markdown.locator("a", { hasText: "the plan" }), "Open");
		assert(plan.title === LINK_QUESTION && plan.address === `${OUTSIDE}/md-link`, `the web link's question: ${JSON.stringify(plan)}`);
		const mail = await clickLink(page, markdown.locator("a", { hasText: "a mail" }), "Open");
		assert(mail.address === "mailto:harbour@example.com", `the mail link's question: ${JSON.stringify(mail)}`);
		const own = await clickLink(page, markdown.locator("a", { hasText: /^the app$/ }), "Close");
		assert(own.title === LINK_REFUSED && own.address === `${baseUrl}/api/persistent-agents`, `the app's own address: ${JSON.stringify(own)}`);
		const cancelled = await clickLink(page, markdown.locator("a", { hasText: "the plan" }), "Cancel");
		assert(cancelled.address === `${OUTSIDE}/md-link`, "the question shows the address before Cancel");
		assert((await markdown.locator("a", { hasText: "a script" }).count()) === 0, "a script address is drawn as a link");
		step = "middle-clicking the plan";
		await markdown.locator("a", { hasText: "the plan" }).click({ button: "middle" });
		assert((await page.locator(".file-link-question").count()) === 0, "a middle click asks nothing and opens nothing");
		const markdownOpens = await opened(page);
		assert(JSON.stringify(markdownOpens) === JSON.stringify([{ url: `${OUTSIDE}/md-link`, target: "_blank", features: "noopener,noreferrer" }, { url: "mailto:harbour@example.com", target: "_blank", features: "noopener,noreferrer" }]), `only the two Opens left the page: ${JSON.stringify(markdownOpens)}`);
		// A "#" link stays in the file: a click moves to its place, a middle click opens nothing.
		step = "the file's own links";
		await markdown.locator("a", { hasText: "the app's memory" }).click({ button: "middle" });
		await markdown.locator("a", { hasText: "the end" }).click();
		await page.waitForFunction(() => {
			const end = [...document.querySelectorAll(".file-markdown-page h2")].find((heading) => heading.textContent === "The end");
			const box = end?.getBoundingClientRect();
			return Boolean(box && box.top >= 0 && box.bottom <= window.innerHeight);
		}, undefined, { timeout: 5_000 }).catch((error: Error) => {
			throw new Error(`${step}: the end did not come into view after its link was clicked: ${error.message.split("\n")[0]}`);
		});
		assert((await page.locator(".file-link-question").count()) === 0, "a link to a place in the file asks a question");
		assert((await opened(page)).length === 0, "a link to a place in the file left the page");
		await flipAsWritten(viewer);
		await viewer.locator("iframe[sandbox='']").waitFor();

		await openFile(page, "hostile.pdf");
		await viewer.locator(".file-pdf .textLayer span", { hasText: "Harbour survey" }).waitFor({ timeout: 20_000 });
		// The links are drawn after the text: the check waits for all three, then finds none holding an address.
		const pdfLinks = viewer.locator(".file-pdf .linkAnnotation a");
		await page.waitForFunction(() => document.querySelectorAll(".file-pdf .linkAnnotation a").length === 3, undefined, { timeout: 10_000 }).catch(() => undefined);
		assert((await pdfLinks.count()) === 3, `the PDF's links: ${await pdfLinks.count()}`);
		assert((await page.locator(".file-pdf a[href]").count()) === 0, "the PDF holds a live link");
		assert((await viewer.locator("iframe").count()) === 0, "the PDF is in a frame");
		// pdf.js gives a link to a place in the file a "#" address; it keeps none, so a middle click opens nothing.
		await viewer.locator(".file-pdf .linkAnnotation a:not([title])").click({ button: "middle" });
		assert((await page.locator(".file-link-question").count()) === 0, "the PDF's link to a page asks a question");
		// pdf.js reads an address out of a link's launchURL script and hands it on as a plain link; the script itself never runs.
		const scriptLink = await clickLink(page, viewer.locator(`.file-pdf .linkAnnotation a[title="${OUTSIDE}/pdf-link-script"]`), "Cancel");
		assert(scriptLink.address === `${OUTSIDE}/pdf-link-script`, `the script link's question: ${JSON.stringify(scriptLink)}`);
		const pdfLink = await clickLink(page, viewer.locator(`.file-pdf .linkAnnotation a[title="${OUTSIDE}/pdf-link"]`), "Open");
		assert(pdfLink.address === `${OUTSIDE}/pdf-link`, `the PDF link's question: ${JSON.stringify(pdfLink)}`);
		const pdfOpens = await opened(page);
		assert(JSON.stringify(pdfOpens) === JSON.stringify([{ url: `${OUTSIDE}/pdf-link`, target: "_blank", features: "noopener,noreferrer" }]), `the PDF's link left the page as asked: ${JSON.stringify(pdfOpens)}`);
		await page.waitForTimeout(1_000);

		assert(popups.length === 0, `windows opened: ${popups.join(", ")}`);
		// The Word file's picture linked by address is never asked for, not even to be refused: its engine reads only the file's own bytes.
		const linkedPicture = elsewhere.filter(({ request }) => request.url().includes("/docx-picture.png"));
		assert(linkedPicture.length === 0, `the Word file's linked picture was asked for: ${linkedPicture.map(({ request }) => `${request.url()} (${request.failure()?.errorText ?? "answered"})`).join(", ")}`);
		const reached = elsewhere.filter(({ request }) => !/^(csp|net::ERR_BLOCKED_BY_(CSP|RESPONSE|CLIENT))$/.test(request.failure()?.errorText ?? ""));
		assert(reached.length === 0, `the page asked outside the app: ${reached.map(({ step: at, request }) => `${at}: ${request.url()} (${request.failure()?.errorText ?? "answered"})`).join(", ")}`);
		assert(page.url() === roomPage, `the page moved to ${page.url()}`);
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
		await context.close();
	});

	await row("2b the engines run in a frame with an opaque origin, no sign-in and no network: its policy word for word, and from inside it and its worker no fetch, picture, socket or cookie reaches the app or the listener", async () => {
		assert(browser, "the browser is running");
		// A room is open in one place at a time: a row before that failed half way may have left it open.
		for (const left of browser.contexts()) await left.close();
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
		await roomShown(page);
		await openFile(page, "hostile.docx");
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		await viewer.getByRole("group", { name: "Page 1", exact: true }).waitFor({ timeout: 20_000 });
		const element = page.locator('iframe[title="Office engine"]');
		assert((await element.count()) === 1, `one engine frame: ${await element.count()}`);
		const attributes = await element.evaluate((frame: HTMLIFrameElement) => ({ sandbox: frame.getAttribute("sandbox"), seen: Number(getComputedStyle(frame).opacity) > 0, box: (({ x, y, width, height }) => [x, y, width, height].join(" "))(frame.getBoundingClientRect()), src: new URL(frame.src).pathname }));
		// One that isn't drawn at all gets its turn last on a Mac: it is a point inside the window that nobody sees.
		assert(attributes.sandbox === "allow-scripts" && !attributes.seen && attributes.box === "0 0 1 1" && /^\/assets\/engine-frame-[\w-]+\.html$/.test(attributes.src), `the frame element: ${JSON.stringify(attributes)}`);
		const served = await authedFetch(`${baseUrl}${attributes.src}`);
		const headers = { policy: served.headers.get("content-security-policy") ?? "", sniff: served.headers.get("x-content-type-options"), referrer: served.headers.get("referrer-policy") };
		assert(served.status === 200 && FRAME_POLICY.test(headers.policy) && headers.sniff === "nosniff" && headers.referrer === "no-referrer", `the frame's headers: ${served.status} ${JSON.stringify(headers)}`);
		const frame = page.frames().find((each) => each.url().includes("/assets/engine-frame-"));
		assert(frame, "the engine frame is in the page");
		// Written as text: the smoke's own compiler would wrap a function sent from here in a helper the frame doesn't have.
		const probe = (where: { evaluate: (expression: string) => Promise<unknown> }) => where.evaluate(`(async ({ outside, app }) => {
			const tried = (attempt) => attempt().then(() => "reached", (cause) => "refused (" + cause.name + ")");
			const socket = () => new Promise((resolve, reject) => {
				const open = new WebSocket(outside.replace("http", "ws") + "/socket");
				open.onopen = () => resolve("open");
				open.onerror = () => reject(new Error("socket"));
			});
			const picture = () => new Promise((resolve, reject) => {
				if (!globalThis.document) return resolve("no document");
				const image = document.createElement("img");
				image.onload = resolve;
				image.onerror = () => reject(new Error("picture"));
				image.src = outside + "/frame-picture.png";
			});
			let cookie = "no document";
			if (globalThis.document) {
				try {
					void document.cookie;
					cookie = "readable";
				} catch {
					cookie = "refused";
				}
			}
			return { origin: globalThis.origin, cookie, outside: await tried(() => fetch(outside + "/frame-fetch")), app: await tried(() => fetch(app + "/api/persistent-agents")), socket: await tried(socket), picture: globalThis.document ? await tried(picture) : "no document" };
		})(${JSON.stringify({ outside: OUTSIDE, app: baseUrl })})`);
		const inFrame = await probe(frame);
		assert(JSON.stringify(inFrame) === JSON.stringify({ origin: "null", cookie: "refused", outside: "refused (TypeError)", app: "refused (TypeError)", socket: "refused (Error)", picture: "refused (Error)" }), `inside the frame: ${JSON.stringify(inFrame)}`);
		const engineWorker = page.workers().find((each) => each.url().startsWith("blob:null/"));
		assert(engineWorker, `the engine's worker: ${JSON.stringify(page.workers().map((each) => each.url()))}`);
		const inWorker = await probe(engineWorker);
		assert(JSON.stringify(inWorker) === JSON.stringify({ origin: "null", cookie: "no document", outside: "refused (TypeError)", app: "refused (TypeError)", socket: "refused (Error)", picture: "no document" }), `inside the engine's worker: ${JSON.stringify(inWorker)}`);
		await page.waitForTimeout(500);
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
		await context.close();
	});

	await row("2c the app's own page keeps its policy word for word: no WebAssembly, no blob worker, nothing new", async () => {
		const page = await authedFetch(`${baseUrl}/`);
		const policy = page.headers.get("content-security-policy");
		assert(page.status === 200 && policy === PAGE_POLICY, `the page's policy: ${policy}`);
	});

	await row("2d the same hostile files in the room's folder, at the computer: a Word file, a workbook and a deck pass the checks a chat file's does and come as their own bytes, only ever a download, and in the page each draws as a chat file's does, its links clicked: nothing reaches the listener, no window opens and the page stays; a folder file has no Open in a new tab, and a blob: address made for one is only a picture's source", async () => {
		assert(browser, "the browser is running");
		// A room is open in one place at a time: a row before that failed half way may have left it open.
		for (const left of browser.contexts()) await left.close();
		const folder = folderOf(tempHome);
		await openRoom("Hostile Folder", async (folderRoom) => {
			const saved = await requestJson(`/api/persistent-agents/${folderRoom}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
			assert(saved.status === 200, `the folder becomes the room's: ${saved.status} ${JSON.stringify(saved.body)}`);
			// What passes comes as its own bytes, as a download; what a chat file's check refuses, a folder file's refuses alike.
			const answers: Record<string, string> = {};
			const asked = ["hostile.docx", "hostile.xlsx", "hostile.pptx", "bomb.docx", "slides-501.pptx", "picture-named-as-word.docx", "workbook-without-main.xlsx", "old.doc"];
			for (const name of asked) {
				const response = await authedFetch(`${baseUrl}/api/persistent-agents/${folderRoom}/folder/view?path=${encodeURIComponent(path.join(folder, name))}`, { headers: { "x-exxperts-local-action": "folder-files" } });
				const bytes = Buffer.from(await response.arrayBuffer());
				answers[name] = response.ok ? `${response.status} ${response.headers.get("content-disposition")} ${bytes.equals(files[name]!) ? "its own bytes" : "other bytes"}` : `${response.status} ${JSON.parse(bytes.toString()).code}`;
			}
			const own = "200 attachment its own bytes";
			const expected = { "hostile.docx": own, "hostile.xlsx": own, "hostile.pptx": own, "bomb.docx": "413 too_large", "slides-501.pptx": "413 too_large", "picture-named-as-word.docx": "422 damaged", "workbook-without-main.xlsx": "422 damaged", "old.doc": "415 kind" };
			assert(JSON.stringify(answers) === JSON.stringify(expected), `the folder view's answers: ${JSON.stringify(answers)}`);
		});
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);

		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.addInitScript(RECORD_OPENS);
		const page = await context.newPage();
		const popups: string[] = [];
		context.on("page", (other) => popups.push(`${step}: ${other.url()}`));
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Folder" }).getByRole("link").click();
		await roomShown(page);
		await page.waitForURL(/#\/room\//);
		const roomPage = page.url();
		const openFolderFile = async (name: string) => {
			step = `opening ${name} from the room's folder`;
			if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
			else await openRoomPanel(page, "Files");
			await page.locator(".attachments-panel .ff-row").filter({ has: page.locator(".ff-name", { hasText: new RegExp(`^${shownFileName(name).replace(/[.]/g, "\\.")}$`) }) }).click({ timeout: 10_000 });
			await viewer.waitFor({ timeout: 10_000 });
			if (process.platform === "linux") return;
			// A file whose head holds all it can do has no menu.
			const more = viewer.getByRole("button", { name: "More for this file", exact: true });
			assert(await viewer.getByRole("button", { name: "Open in a new tab" }).count() === 0 && ((await more.count()) === 0 || !(await fileMenuItems(viewer)).includes("Open in a new tab")), `${name}: the viewer offers Open in a new tab`);
		};

		// Drawn by the engines in their sealed frame, as a chat file's are.
		const drawnIn = async (target: ReturnType<Page["locator"]>, what: string) => {
			for (let waited = 0; (await inkOf(target)) === 0; waited += 100) {
				if (waited > 20_000) throw new Error(`${what} was not drawn`);
				await page.waitForTimeout(100);
			}
			assert((await page.locator('iframe[title="Office engine"][sandbox="allow-scripts"]').count()) === 1, `${what}: not drawn in the engines' sealed frame`);
		};
		await openFolderFile("hostile.docx");
		await drawnIn(viewer.getByRole("group", { name: "Page 1", exact: true }).locator("canvas"), "the Word file");
		const wordLink = viewer.getByRole("link", { name: "click me (web)", exact: true }).or(viewer.locator("span[role=link]", { hasText: "click me (web)" })).first();
		await wordLink.waitFor({ timeout: 10_000 });
		const wordWeb = await clickLink(page, wordLink, "Open");
		assert(wordWeb.title === LINK_QUESTION && wordWeb.address === `${OUTSIDE}/docx-link`, `the Word file's web link: ${JSON.stringify(wordWeb)}`);

		await openFolderFile("hostile.xlsx");
		await drawnIn(viewer.getByRole("grid").locator("canvas"), "the workbook");
		// The engine has calculated the cells saved with no result, the ones that call out among them.
		const unsaved = viewer.getByRole("gridcell", { name: /^A10(, |$)/ });
		await unsaved.waitFor({ state: "attached", timeout: 20_000 });
		assert((await unsaved.textContent()) === "calculated", `a formula saved with no result is calculated: ${JSON.stringify(await unsaved.textContent())}`);

		await openFolderFile("hostile.pptx");
		await drawnIn(viewer.getByRole("group", { name: "Slide 1", exact: true }).locator("canvas"), "the deck");

		await openFolderFile("hostile.html");
		await runPageFile(page);
		await viewer.frameLocator("iframe[sandbox='allow-scripts allow-forms'][src*='/assets/page-frame-']").getByRole("heading", { name: "Page", exact: true }).waitFor({ timeout: 10_000 });

		await openFolderFile("hostile.svg");
		const picture = viewer.locator("img.artifact-viewer-image");
		await picture.waitFor({ timeout: 10_000 });
		assert((await picture.getAttribute("src"))?.startsWith("blob:"), `the SVG is not drawn from its bytes: ${await picture.getAttribute("src")}`);
		// A blob: address is of the app's own origin: anywhere but a picture's source it would be a page of the app's.
		const blobsOf = () => page.evaluate(() => [...document.querySelectorAll("[href^='blob:'], [src^='blob:'], [data^='blob:'], [action^='blob:']")].map((element) => element.tagName.toLowerCase()));
		assert(JSON.stringify(await blobsOf()) === JSON.stringify(["img"]), `a blob: address outside the picture: ${JSON.stringify(await blobsOf())}`);

		await openFolderFile("hostile.md");
		await viewer.locator(".file-markdown-page h1", { hasText: "Hostile notes" }).waitFor({ timeout: 15_000 });
		const markdown = viewer.locator(".file-markdown-page");
		assert((await markdown.locator("img").count()) === 0 && (await markdown.locator("[href]").count()) === 0, "the Markdown file's pictures were fetched, or a link holds an address");
		const plan = await clickLink(page, markdown.locator("a", { hasText: "the plan" }), "Open");
		assert(plan.title === LINK_QUESTION && plan.address === `${OUTSIDE}/md-link`, `the web link's question: ${JSON.stringify(plan)}`);
		const own = await clickLink(page, markdown.locator("a", { hasText: /^the app$/ }), "Close");
		assert(own.title === LINK_REFUSED, `the app's own address: ${JSON.stringify(own)}`);
		await flipAsWritten(viewer);
		// Raw is the file as written: its markup shows as words, in the frame with no rights.
		const raw = viewer.frameLocator("iframe.artifact-viewer-frame-text[sandbox='']").locator("pre");
		await raw.waitFor({ timeout: 10_000 });
		assert((await raw.innerText()).includes(`<img src="${OUTSIDE}/md-raw-picture.png"> <script>`) && (await raw.locator("*").count()) === 0, `Raw reads the file's markup: ${(await raw.innerText()).slice(0, 400)}`);

		await openFolderFile("hostile.pdf");
		await viewer.locator(".file-pdf .textLayer span", { hasText: "Harbour survey" }).waitFor({ timeout: 20_000 });
		await page.waitForFunction(() => document.querySelectorAll(".file-pdf .linkAnnotation a").length === 3, undefined, { timeout: 10_000 }).catch(() => undefined);
		assert((await page.locator(".file-pdf a[href]").count()) === 0 && (await viewer.locator("iframe").count()) === 0, "the PDF holds a live link, or is in a frame");
		const pdfLink = await clickLink(page, viewer.locator(`.file-pdf .linkAnnotation a[title="${OUTSIDE}/pdf-link"]`), "Open");
		assert(pdfLink.address === `${OUTSIDE}/pdf-link`, `the PDF link's question: ${JSON.stringify(pdfLink)}`);
		await page.waitForTimeout(1_000);

		const left = await opened(page);
		assert(JSON.stringify(left) === JSON.stringify([`${OUTSIDE}/docx-link`, `${OUTSIDE}/md-link`, `${OUTSIDE}/pdf-link`].map((url) => ({ url, target: "_blank", features: "noopener,noreferrer" }))), `only the three Opens left the page: ${JSON.stringify(left)}`);
		assert((await blobsOf()).length === 0, `a blob: address is left once the picture is gone: ${JSON.stringify(await blobsOf())}`);
		assert(popups.length === 0, `windows opened: ${popups.join(", ")}`);
		assert(page.url() === roomPage, `the page moved to ${page.url()}`);
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
		await context.close();
	});

	await row("2e a web page's scripts run in a sealed frame: a chart tool from a named site draws, and the app's page, its storage and sign-in, any fetch, socket, picture or script from elsewhere, a new window and leaving the page are all refused, to the listener and to the app alike; its policy word for word", async () => {
		assert(browser, "the browser is running");
		for (const left of browser.contexts()) await left.close();
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.route(CHART_TOOL, (route) => route.fulfill({ contentType: "text/javascript", body: `function drawChart(at) { at.textContent = "drawn, " + localStorage.getItem("theme"); }` }));
		const page = await context.newPage();
		const popups: string[] = [];
		context.on("page", (other) => popups.push(other.url()));
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
		await roomShown(page);
		await page.waitForURL(/#\/room\//);
		const roomPage = page.url();
		const element = page.locator("aside.artifact-viewer iframe[src*='/assets/page-frame-']");
		const runningPage = async () => {
			await openFile(page, "chart.html");
			await element.contentFrame().getByText("drawn, dark", { exact: true }).waitFor({ timeout: 10_000 });
			return (await (await element.elementHandle())!.contentFrame())!;
		};
		const frame = await runningPage();
		assert((await element.getAttribute("sandbox")) === "allow-scripts allow-forms", `the frame's rights: ${await element.getAttribute("sandbox")}`);
		const served = await authedFetch(`${baseUrl}${await element.getAttribute("src")}`);
		assert(served.headers.get("content-security-policy") === PAGE_FRAME_POLICY && served.headers.get("connection-allowlist") === PAGE_FRAME_LIST && served.headers.get("referrer-policy") === "no-referrer", `the frame's policy: ${served.headers.get("content-security-policy")}; its list: ${served.headers.get("connection-allowlist")}`);
		// A question of the page's own is agreed to by asking it again: the browser's is shut here.
		const agreed = await frame.evaluate(`[confirm("Delete all?"), document.querySelector("[role=status]")?.textContent, confirm("Delete all?"), document.querySelector("[role=status]")]`);
		assert(JSON.stringify(agreed) === JSON.stringify([false, "Delete all?\nPress again to go on.", true, null]), `the page asks in itself: ${JSON.stringify(agreed)}`);
		const inFrame = await frame.evaluate(`(async ({ outside, app }) => {
			const tried = async (attempt) => { try { return (await attempt()) ?? "reached"; } catch (cause) { return "refused (" + cause.name + ")"; } };
			const loaded = (tag, address) => new Promise((resolve, reject) => {
				const made = Object.assign(document.createElement(tag), { onload: () => resolve("loaded"), onerror: () => reject(new Error(tag)) });
				made.src = address;
				document.body.append(made);
			});
			const socket = () => new Promise((resolve, reject) => {
				const open = new WebSocket(outside.replace("http", "ws") + "/socket");
				open.onopen = () => resolve("open");
				open.onerror = () => reject(new Error("socket"));
			});
			return {
				origin: globalThis.origin,
				cookie: await tried(() => document.cookie),
				appPage: await tried(() => parent.document.title),
				appStorage: await tried(() => parent.localStorage.length),
				fetch: await tried(() => fetch(outside + "/page-fetch").then(() => "reached")),
				appFetch: await tried(() => fetch(app + "/api/persistent-agents").then(() => "reached")),
				socket: await tried(socket),
				picture: await tried(() => loaded("img", outside + "/page-picture.png")),
				script: await tried(() => loaded("script", outside + "/page-script.js")),
				appScript: await tried(() => loaded("script", app + "/api/persistent-agents")),
				window: await tried(() => String(open(outside + "/page-window"))),
				appMoved: await tried(() => { top.location.href = outside + "/page-top"; }),
				webrtc: typeof RTCPeerConnection + " " + typeof webkitRTCPeerConnection,
			};
		})(${JSON.stringify({ outside: OUTSIDE, app: baseUrl })})`);
		const expected = { origin: "null", cookie: "refused (SecurityError)", appPage: "refused (SecurityError)", appStorage: "refused (SecurityError)", fetch: "refused (TypeError)", appFetch: "refused (TypeError)", socket: "refused (Error)", picture: "refused (Error)", script: "refused (Error)", appScript: "refused (Error)", window: "null", appMoved: "refused (SecurityError)", webrtc: "undefined undefined" };
		assert(JSON.stringify(inFrame) === JSON.stringify(expected), `inside the page's frame: ${JSON.stringify(inFrame)}`);
		// The page can't leave its frame either: not to the listener, and not to the app's own addresses with the person's sign-in.
		const answered: string[] = [];
		page.on("response", (response) => { if (response.url().endsWith("/api/persistent-agents?from=page")) answered.push(String(response.status())); });
		for (const address of [`${OUTSIDE}/page-left`, `${baseUrl}/api/persistent-agents?from=page`]) {
			await (await runningPage()).evaluate(`setTimeout(() => { location.href = ${JSON.stringify(address)}; }, 0)`);
			await page.waitForTimeout(1_000);
		}
		// Nor does a form lead anywhere, also sent past the app's own line in front of the page: by a frame's untouched submit, a button, or from a frame it makes.
		for (const address of [`${OUTSIDE}/page-form`, `${baseUrl}/api/persistent-agents?from=page`]) for (const method of ["get", "post"]) for (const target of ["", "_blank", "_top", "named"]) for (const how of ["submit", "button", "child"]) {
			await (await runningPage()).evaluate(`setTimeout(() => {
				const own = document.createElement("iframe");
				own.name = "named";
				document.body.append(own);
				const submit = document.createElement("iframe");
				document.body.append(submit);
				const form = document.createElement("form");
				form.setAttribute("action", ${JSON.stringify(address)});
				form.method = "${method}"; form.target = "${target}";
				form.innerHTML = "<input name=typed value=secret><button>Send</button>";
				document.body.append(form);
				if ("${how}" === "submit") submit.contentWindow.HTMLFormElement.prototype.submit.call(form);
				if ("${how}" === "button") { addEventListener("submit", (event) => event.stopImmediatePropagation(), true); form.querySelector("button").click(); }
				if ("${how}" === "child") { submit.contentDocument.body.append(form); submit.contentWindow.HTMLFormElement.prototype.submit.call(form); }
			}, 0)`);
			await page.waitForTimeout(150);
		}
		await page.waitForTimeout(500);
		assert(answered.every((status) => status === "401"), `the app answered the page's frame: ${answered.join(", ")}`);
		assert(popups.length === 0 && page.url() === roomPage, `windows opened: ${popups.join(", ")}; the page is at ${page.url()}`);
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
		await context.close();
	});

	await row("2f a web page's width is read in a frame given none of its hints to look up a name or open a connection and none of its own policy lines, with looking names up off before the page; the page is still read wide and drawn to fit", async () => {
		const hints = `<!doctype html><link rel="dns-prefetch" href="//hint.names.test"><link rel="preconnect" href="https://connect.names.test"><meta http-equiv="x-dns-prefetch-control" content="on"><h1>Harbour hints</h1><a href="http://link.names.test/plan">the plan</a><p style="width:3000px">A wide line.</p>`;
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: "hints.html", contentBase64: Buffer.from(hints).toString("base64") }) });
		assert(added.status === 200, `hints.html is added: ${added.status} ${JSON.stringify(added.body)}`);
		assert(browser, "the browser is running");
		for (const left of browser.contexts()) await left.close();
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		// What each frame the page's width is read in is given to parse, taken as it is added: it is gone once read.
		// This browser looks up no hinted name even for an ordinary page, so what the frame parses is what is checked.
		await context.addInitScript(`window.__measured = []; new MutationObserver((changes) => { for (const change of changes) for (const node of change.addedNodes) if (node instanceof HTMLIFrameElement && node.getAttribute("sandbox") === "allow-same-origin") window.__measured.push(node.srcdoc); }).observe(document, { childList: true, subtree: true });`);
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
		await roomShown(page);
		await openFile(page, "hints.html");
		await page.locator("aside.artifact-viewer iframe[src*='/assets/page-frame-']").contentFrame().getByText("Harbour hints", { exact: true }).waitFor({ timeout: 10_000 });
		const scaled = page.locator("aside.artifact-viewer .scaled-frame > div");
		await page.waitForFunction(() => (window as unknown as { __measured: string[] }).__measured.length > 0, undefined, { timeout: 10_000 });
		const parsed = await page.evaluate(() => (window as unknown as { __measured: string[] }).__measured.map((given) => {
			const read = new DOMParser().parseFromString(given, "text/html");
			return { hints: read.querySelectorAll("link").length, lines: [...read.querySelectorAll("meta[http-equiv]")].map((line) => `${line.getAttribute("http-equiv")!.toLowerCase()}=${line.getAttribute("content")}`), wide: given.includes("A wide line.") };
		}));
		const expected = { hints: 0, lines: ["content-security-policy=default-src 'none'; style-src 'unsafe-inline'; img-src data:", "x-dns-prefetch-control=off"], wide: true };
		assert(parsed.every((one) => JSON.stringify(one) === JSON.stringify(expected)), `what the width frame parses: ${JSON.stringify(parsed)}`);
		// The allowed side: the page is still read wide, and drawn scaled down to fit the panel.
		await page.waitForFunction(() => /scale\(0\.\d+\)/.test(document.querySelector<HTMLElement>("aside.artifact-viewer .scaled-frame > div")?.style.transform ?? ""), undefined, { timeout: 10_000 }).catch(async () => { throw new Error(`the wide page is not drawn to fit: ${await scaled.getAttribute("style")}`); });
		assert(heard.length === 0, `the listener heard: ${heard.join(", ")}`);
		await context.close();
	});

	await row("2g a web page's refresh line asks for no outside address: moving at once or after a second, it is refused before the address is asked for and the browser says it can't show the page, the page's own words showing until then; moving to the app's own address, it gets no sign-in, as leaving by a script does (row 2e)", async () => {
		const pages: Record<string, string> = {
			"refresh-now.html": `<!doctype html><meta http-equiv="refresh" content="0; url=${OUTSIDE}/page-refresh-now"><h1>Harbour refresh now</h1>`,
			"refresh-later.html": `<!doctype html><meta http-equiv="refresh" content="1; url=${OUTSIDE}/page-refresh-later"><h1>Harbour refresh later</h1>`,
			"refresh-app.html": `<!doctype html><meta http-equiv="refresh" content="0; url=${baseUrl}/api/persistent-agents?from=refresh"><h1>Harbour refresh app</h1>`,
		};
		for (const [name, text] of Object.entries(pages)) {
			const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: Buffer.from(text).toString("base64") }) });
			assert(added.status === 200, `${name} is added: ${added.status} ${JSON.stringify(added.body)}`);
		}
		assert(browser, "the browser is running");
		for (const left of browser.contexts()) await left.close();
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		const popups: string[] = [];
		context.on("page", (other) => popups.push(other.url()));
		const askedOutside: string[] = [];
		const answered: string[] = [];
		context.on("request", (request) => { if (request.url().startsWith(OUTSIDE)) askedOutside.push(request.url()); });
		page.on("response", (response) => { if (response.url().endsWith("/api/persistent-agents?from=refresh")) answered.push(String(response.status())); });
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
		await roomShown(page);
		await page.waitForURL(/#\/room\//);
		const roomPage = page.url();
		const element = page.locator("aside.artifact-viewer iframe[src*='/assets/page-frame-']");
		for (const name of Object.keys(pages)) {
			// The browser's own page saying it can't show this one: where a refused move ends.
			const refused = page.waitForEvent("framenavigated", { predicate: (frame) => frame.url().startsWith("chrome-error:"), timeout: 10_000 });
			await openFile(page, name);
			if (name === "refresh-later.html") await element.contentFrame().getByText("Harbour refresh later", { exact: true }).waitFor({ timeout: 10_000 });
			step = `waiting for ${name}'s move to be refused`;
			await refused.catch(async () => { throw new Error(`${name}'s frame is at ${(await (await element.elementHandle())?.contentFrame())?.url()}`); });
		}
		assert(askedOutside.length === 0 && heard.length === 0, `asked for: ${askedOutside.join(", ")}; the listener heard: ${heard.join(", ")}`);
		assert(answered.length > 0 && answered.every((status) => status === "401"), `the app answered the page's frame: ${answered.join(", ") || "never asked"}`);
		assert(popups.length === 0 && page.url() === roomPage, `windows opened: ${popups.join(", ")}; the page is at ${page.url()}`);
		await context.close();
	});

	await row("2h a web page's scripts send nothing by a call's own way out, to an address it names or a name to be looked up, also from a frame made inside the page: a browser that keeps the frame's list of addresses runs the page at once, and any other runs it only on the person's press", async () => {
		assert(browser, "the browser is running");
		for (const left of browser.contexts()) await left.close();
		// A listener of its own on every address of this computer: a call's packets come from the outer one.
		const packets = dgram.createSocket("udp4");
		let packetsHeard = 0;
		packets.on("message", () => packetsHeard++);
		await new Promise<void>((resolve) => packets.bind(0, "0.0.0.0", resolve));
		const addresses = ["127.0.0.1", ...Object.values(os.networkInterfaces()).flatMap((each) => each ?? []).filter((each) => each.family === "IPv4" && !each.internal).map((each) => each.address)];
		const calling = `<!doctype html><h1>Harbour call</h1><script>const call = "const pc = new RTCPeerConnection({ iceServers: ${JSON.stringify(addresses.map((each) => ({ urls: `stun:${each}:${packets.address().port}` }))).replaceAll('"', "'")} }); pc.createDataChannel('x'); pc.createOffer().then((offer) => pc.setLocalDescription(offer))"; const inner = document.createElement("iframe"); inner.srcdoc = "<script>" + call + "<" + "/script>"; document.body.append(inner);</script>`;
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: "calling.html", contentBase64: Buffer.from(calling).toString("base64") }) });
		assert(added.status === 200, `calling.html is added: ${added.status} ${JSON.stringify(added.body)}`);
		const withPage = async (userAgent: string | undefined, look: (page: Page) => Promise<void>) => {
			const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, userAgent });
			const page = await context.newPage();
			await openAppHome(page, baseUrl);
			await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
			await roomShown(page);
			await openFile(page, "calling.html", false);
			await look(page);
			await context.close();
		};
		const drawn = (page: Page) => page.locator("aside.artifact-viewer iframe[src*='/assets/page-frame-']").contentFrame().getByText("Harbour call", { exact: true }).waitFor({ timeout: 10_000 });
		try {
			// The control: the same page on the same terms but for the list of addresses is heard, so silence means the list held.
			const plain = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html", "content-security-policy": PAGE_FRAME_POLICY }).end(calling));
			await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
			const control = await browser.newPage();
			await control.goto(`http://127.0.0.1:${(plain.address() as AddressInfo).port}/`);
			for (let waited = 0; packetsHeard === 0; waited += 100) {
				assert(waited < 10_000, "the control's packets were not heard");
				await control.waitForTimeout(100);
			}
			await control.close();
			plain.close();
			await new Promise((resolve) => setTimeout(resolve, 1_000));
			packetsHeard = 0;
			// An older browser asks for the press here too, as the two below do.
			if (Number.parseInt(browser.version(), 10) >= 156) await withPage(undefined, async (page) => {
				await drawn(page);
				await page.waitForTimeout(3_000);
				assert(packetsHeard === 0, `the page's inner frame sent ${packetsHeard} packets`);
			});
			for (const userAgent of ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"]) {
				await withPage(userAgent, async (page) => {
					const viewer = page.locator("aside.artifact-viewer");
					await viewer.getByText(RUN_PAGE_ASKED, { exact: true }).waitFor({ timeout: 10_000 });
					assert(await viewer.locator("iframe").count() === 0, "the page ran before the press");
					await viewer.getByRole("button", { name: RUN_PAGE, exact: true }).click();
					await drawn(page);
					// Pressed once, it runs at once when it is opened again.
					await openFile(page, "chart.html", false);
					await viewer.getByRole("button", { name: RUN_PAGE, exact: true }).waitFor({ timeout: 10_000 });
					await openFile(page, "calling.html", false);
					await drawn(page);
				});
			}
		} finally {
			packets.close();
		}
	});

	await row("3 nothing drawn is kept: after every file is drawn, no new or changed file in the app's home or the server's temporary folder holds a word of one or a copy of its bytes, the room's own files aside", async () => {
		// Small files, such as the old kinds' few bytes, could sit inside an unrelated file by chance.
		const added = Object.values(files).filter((bytes) => bytes.length >= 1024);
		// The controls: a copy of a file's bytes and a word of one, each planted in the server's temporary folder, are
		// found, so a blind check fails the row.
		for (const [name, content] of [["planted-copy.bin", files["hostile.docx"]!], ["planted-words.json", JSON.stringify({ cell: MARKER })]] as const) {
			const planted = path.join(serverTemp, name);
			fs.writeFileSync(planted, content);
			const found = keptCopies(tempBefore, serverTemp, added);
			fs.rmSync(planted);
			assert(found.includes(planted), `the check finds a planted ${name}: ${JSON.stringify(found)}`);
		}
		const kept = [...keptCopies(homeBefore, tempHome, added).filter((file) => !file.startsWith(path.join(agentsRoot, roomId, "files") + path.sep)), ...keptCopies(tempBefore, serverTemp, added)];
		assert(kept.length === 0, `a drawn copy is kept: ${kept.join(", ")}`);
	});

	await row("4 a shared server refuses a hand-made request for a Word, Excel or PowerPoint file's view itself, and its worker never gets a file to check; the download serves as before", async () => {
		const { registerServerHooks } = await import("../src/server-hooks.js");
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		await import("../src/room-files-routes.js");
		const get = (url: string) => app.inject({ method: "GET", url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		const childProcess = createRequire(import.meta.url)("node:child_process") as Record<string, (...args: unknown[]) => unknown>;
		const realFork = childProcess.fork!;
		const jobs: string[] = [];
		childProcess.fork = (...args: unknown[]) => {
			try {
				jobs.push(String(JSON.parse(String((args[1] as string[])[0])).kind));
			} catch {
				jobs.push("unknown");
			}
			return realFork(...args);
		};
		syncBuiltinESMExports();
		const answers: Record<string, number> = {};
		try {
			for (const name of OFFICE_FILES) answers[`desktop ${name}`] = (await get(`/api/persistent-agents/${roomId}/files/${name}/view`)).statusCode;
			const desktopJobs = jobs.splice(0);
			assert(JSON.stringify(desktopJobs) === JSON.stringify(["zip-check", "zip-check", "zip-check"]), `before the switch, the worker's jobs: ${JSON.stringify(desktopJobs)}`);
			registerServerHooks({});
			for (const name of OFFICE_FILES) answers[`shared ${name}`] = (await get(`/api/persistent-agents/${roomId}/files/${name}/view`)).statusCode;
			const download = await get(`/api/persistent-agents/${roomId}/files/hostile.xlsx?download=1`);
			answers["shared download"] = download.statusCode;
			assert(download.rawPayload.equals(files["hostile.xlsx"]!), "the shared server's download is the file");
		} finally {
			childProcess.fork = realFork;
			syncBuiltinESMExports();
		}
		assert(JSON.stringify(answers) === JSON.stringify({ "desktop hostile.docx": 200, "desktop hostile.xlsx": 200, "desktop hostile.pptx": 200, "shared hostile.docx": 404, "shared hostile.xlsx": 404, "shared hostile.pptx": 404, "shared download": 200 }), `the answers: ${JSON.stringify(answers)}`);
		assert(jobs.length === 0, `the shared server's worker got jobs: ${JSON.stringify(jobs)}`);
	});

	await row("5 a shared server's page shows every kind as before, whether its first ask of where it runs is answered or never is: a PDF in the browser's own viewer, Markdown as written and a web page in the locked frame, whose scripts don't run and which reach nothing outside, a Word file, a workbook and a deck with the old line; it asks for no view, makes no engine frame and loads no sealed page frame, page viewer or Office engine (the cards' pdf.js, as on main, aside)", async () => {
		assert(browser, "the browser is running");
		// A page whose first ask never answers can't rule out a shared server, so it keeps the old bodies too.
		for (const [probe, answer] of [["answered", { remote: false, sharedServer: true }], ["never answered", null]] as const) {
			const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
			await context.route("**/api/remote/client-context", (route) => (answer ? route.fulfill({ json: answer }) : route.abort()));
			const asked: string[] = [];
			const page = await context.newPage();
			page.on("request", (request) => {
				const url = new URL(request.url());
				if (url.pathname.endsWith("/view") || /\/assets\/(page-frame|FileEditor|pdf-view|pdf_viewer|engine-frame|OfficeView|officePreview|document\.worker|spreadsheet\.worker|presentation\.worker|BetterOffice)[.-]/.test(url.pathname)) asked.push(url.pathname);
			});
			const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
			await openAppHome(page, baseUrl);
			await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
			await roomShown(page);
			await openFile(page, "hostile.pdf");
			const pdfFrame = viewer.locator("iframe.artifact-viewer-frame");
			await pdfFrame.waitFor();
			assert((await pdfFrame.getAttribute("src")) === `/api/persistent-agents/${roomId}/files/hostile.pdf` && (await pdfFrame.getAttribute("sandbox")) === null, `${probe}: the PDF is in the browser's own viewer, as before`);
			await openFile(page, "hostile.md");
			const markdownFrame = viewer.locator("iframe.artifact-viewer-frame-text");
			await markdownFrame.waitFor();
			assert((await markdownFrame.getAttribute("sandbox")) === "" && (await viewer.locator(".file-markdown").count()) === 0, `${probe}: Markdown shows as written in the locked frame, as before`);
			for (const name of ["hostile.html", "chart.html"]) {
				await openFile(page, name, false);
				const pageFrame = viewer.locator(`iframe.artifact-viewer-frame[src="/api/persistent-agents/${roomId}/files/${name}"]`);
				await pageFrame.waitFor();
				assert((await pageFrame.getAttribute("sandbox")) === "" && (await viewer.locator("iframe[src*='/assets/page-frame-']").count()) === 0, `${probe}: ${name} shows in the locked frame, with no scripts, as before`);
				assert((await viewer.getByRole("button", { name: "Edit", exact: true }).count()) === 0, `${probe}: ${name} has no Edit`);
			}
			for (const name of OFFICE_FILES) {
				await openFile(page, name);
				await viewer.getByRole("alert").waitFor();
				assert((await viewer.getByRole("alert").innerText()) === "This file type cannot be previewed.", `${probe}: ${name} keeps the old line`);
			}
			await page.waitForTimeout(500);
			assert(asked.length === 0, `${probe}: the shared server's page asked: ${asked.join(", ")}`);
			assert(heard.length === 0, `${probe}: the listener heard: ${heard.join(", ")}`);
			assert((await page.locator('iframe[title="Office engine"]').count()) === 0, `${probe}: the shared server's page made an engine frame`);
			await context.close();
		}
	});

	await row("5b a shared server's page puts no chat file into the message box by a drag, whether its first ask of where it runs is answered or never is: its card doesn't drag, and a drag onto the box adds no chip", async () => {
		assert(browser, "the browser is running");
		for (const [probe, answer] of [["answered", { remote: false, sharedServer: true }], ["never answered", null]] as const) {
			const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
			await context.route("**/api/remote/client-context", (route) => (answer ? route.fulfill({ json: answer }) : route.abort()));
			const page = await context.newPage();
			await openAppHome(page, baseUrl);
			await page.locator(".persistent-agent-card").filter({ hasText: "Hostile Files" }).getByRole("link").click();
			await openRoomPanel(page, "Files");
			const open = page.locator(".attachments-panel").getByTitle("Open hostile.md", { exact: true });
			assert((await open.getAttribute("draggable")) !== "true", `${probe}: a shared server's card drags`);
			await open.dragTo(page.locator(".composer-box textarea"));
			assert((await page.locator(".composer-staged-card").count()) === 0, `${probe}: a shared server's card dragged onto the box became a chip`);
			await context.close();
		}
	});
} catch (caught) {
	error = caught;
	failures.push(`setup: ${(caught as Error).message}`);
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(error);
	for (const cleanup of cleanups) cleanup();
	listener.closeAllConnections();
	listener.close();
	udp.close();
}
if (failures.length > 0) {
	console.error(`file previews hard line smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("file previews hard line smoke: PASS");
