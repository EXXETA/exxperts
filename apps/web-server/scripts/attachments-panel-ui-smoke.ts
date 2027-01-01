// A room's Attachments, driven in the page against a real server: the panel
// beside the chat with one line between them and a handle that resizes it,
// a file opened in it, the verbs behind ⋯, the phone's sheet, and the cards'
// previews on a paired device. pdf.js is
// watched by its requests: none in a room without PDFs, one fetch of a PDF
// however often its card comes back. Offline: a synthetic model. Throwaway HOME.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { chromium, type Request } from "playwright";
import { CHOOSE_FOLDER, NO_FOLDER_LINE, ROOM_FOLDER_REFUSED_LINE } from "../src/room-box/card-text.js";
import { folderGoneLine } from "../../web-ui/src/workspace-nudge.js";
import { agentsRoot, answersHeld, assert, baseUrl, HOLD_ANSWER_MARKER, openRoom, releaseHeldAnswers, requestJson, startRoomStateServer, stopRoomStateServer, tempHome, waitUntil } from "./room-state-setup.js";
import { closeRoomPanel, openAppHome, openRoomPanel, panelOpener, roomShown, withPanelClosed } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";
import { fileMenuItems } from "./file-viewer-smoke-parts.js";
import { SHELF_UNREADABLE_LINE } from "../src/shelf-file-unreadable.js";
import { CANT_SHOW } from "../../web-ui/src/components/file-previews/file-view-words.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("attachments-panel-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const FILE_ROOM = "Harbour Survey";
const PLAIN_ROOM = "No Pdf Here";
const EMPTY_ROOM = "Bare Shelf";
const PHONE_EMPTY_ROOM = "Bare Pocket";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// The route takes a zip's magic and the extension; no preview reads further.
const OFFICE = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]).toString("base64");
// A Word file the room reads, the readable neighbour of the zip the room can't.
const WORD = new JSZip().file("[Content_Types].xml", "<Types/>").file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Renewal is annual.</w:t></w:r></w:p></w:body></w:document>");
const CONTRACT = (await WORD.generateAsync({ type: "nodebuffer" })).toString("base64");
const EMPTY_LINE = "Drop a file here to add it.";
const MADE_PAGE = "<!doctype html><title>Market</title><h1>Market</h1>";
const PHONE_EMPTY_LINE = "Attach a file to add it to the room.";
// The Files panel's folders (folder-files.tsx): its words are the row's subject.
const FOLDER_ROOM = "Harbour Folder";
const MOVED_ROOM = "Moved Desk";
const REFUSED_ROOM = "Refused Desk";
const QUIET_ROOM = "Quiet Desk";
const SCREEN_ROOM = "Screen Desk";
const ADDED_IN_THE_CHAT = "From the chat";
const FOLDER_HIDDEN_LINE = "Secret files and the app's own data are hidden here.";
const FINDER = process.platform === "win32" ? "Explorer" : "Finder";
// A Markdown file added in the chat opens as a fresh copy in its program on a Mac (TextEdit) or Windows; Linux has no program to name.
const OPENS_A_COPY = process.platform === "darwin" || process.platform === "win32" ? ["Open"] : [];
// The chat's files beside the folder: kinds the room reads and kinds it can't, one name too long to fit on a line.
const LONG_ZIP = "harbour-site-photos-from-the-december-visit-with-the-surveyors.zip";
const CHAT_FILES: Record<string, { kind: string; why: string | null }> = {
	"tide-notes.md": { kind: "", why: null },
	"survey-contract.docx": { kind: "is-word", why: null },
	[LONG_ZIP]: { kind: "is-packed", why: SHELF_UNREADABLE_LINE.archive },
	"voice-memo.m4a": { kind: "", why: SHELF_UNREADABLE_LINE.kind },
};

/** A room with a folder the person chose, as its Workspace saves it. */
async function withFolder(roomId: string, folder: string): Promise<void> {
	const saved = await requestJson(`/api/persistent-agents/${roomId}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
	assert(saved.status === 200, `${folder} becomes the room's folder, got ${saved.status} ${JSON.stringify(saved.body)}`);
}

/** One page, 400 by 600, a blue box from 120 to 360 down it on the card's 480px-wide canvas. */
function onePagePdf(): string {
	const content = "0.1 0.3 0.8 rg 40 300 320 200 re f";
	const objects = [
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 600]/Contents 4 0 R>>",
		`<</Length ${content.length}>>\nstream\n${content}\nendstream`,
	];
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, index) => {
		const offset = body.length;
		body += `${index + 1} 0 obj\n${object}\nendobj\n`;
		return offset;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
	body += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(body, "latin1").toString("base64");
}

const text = (body: string) => Buffer.from(body).toString("base64");
// Too long for two lines on a card: its card cuts it in the middle, keeping "-v2".
const LONG_NOTE = "minutes-of-the-harbour-board-meeting-about-the-northern-breakwater-and-the-old-pier-v2.md";
const FILES: Record<string, string> = {
	"survey.pdf": onePagePdf(),
	"harbour-photo.png": PNG,
	"tide-notes.md": text("# Tide notes\nHigh water at six.\n"),
	"soundings.csv": text("depth,site\n12,north\n"),
	"contract.docx": CONTRACT,
	"costs.xlsx": OFFICE,
	"site.html": text("<h1>Site</h1>\n"),
	"bundle.zip": OFFICE,
	[LONG_NOTE]: text("# Minutes\n"),
};

async function upload(roomId: string, files: Record<string, string>): Promise<void> {
	for (const [filename, contentBase64] of Object.entries(files)) {
		const uploaded = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename, contentBase64 }) });
		assert(uploaded.status === 200 || uploaded.status === 201, `${filename} reaches the room's shelf, got ${uploaded.status} ${JSON.stringify(uploaded.body)}`);
	}
}

// A computed colour as 0-255 channels and alpha: "rgb(...)", "rgba(...)" or "color(srgb r g b / a)".
function channels(color: string): { rgb: number[]; alpha: number } {
	const values = (color.match(/[\d.]+/g) ?? []).map(Number);
	const scale = color.startsWith("color(") ? 255 : 1;
	return { rgb: values.slice(0, 3).map((value) => value * scale), alpha: values[3] ?? 1 };
}

// The colour a person sees: each layer painted over the ones under it, the first layer opaque.
function painted(...layers: string[]): number[] {
	return layers.map(channels).reduce((under, { rgb, alpha }) => rgb.map((value, index) => value * alpha + under[index]! * (1 - alpha)), [0, 0, 0]);
}

// WCAG 2 contrast ratio between two seen colours.
function contrast(first: number[], second: number[]): number {
	const luminance = (rgb: number[]) => {
		const [r, g, b] = rgb.map((value) => { const channel = value / 255; return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
		return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
	};
	const [lighter, darker] = [luminance(first), luminance(second)].sort((x, y) => y - x);
	return (lighter! + 0.05) / (darker! + 0.05);
}

const ok = (lines: string[], line: string) => lines.push(`  ok ${line}`);
const said: string[] = [];

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	await startRoomStateServer();
	await openRoom(EMPTY_ROOM);
	await openRoom(PHONE_EMPTY_ROOM);
	const plain = await openRoom(PLAIN_ROOM);
	await upload(plain.roomId, { "plain-notes.md": text("Only words here.\n") });
	const files = await openRoom(FILE_ROOM);
	await upload(files.roomId, FILES);
	// What the room made: a shelf file of a task, and an old run's file outside the shelf.
	const roomDir = path.join(agentsRoot, files.roomId);
	const ledger = (taskId: string, title: string, relativePath: string, bytes: number) => fs.writeFileSync(path.join(roomDir, "runtime", "task-ledger", `${taskId}.json`), JSON.stringify({ schemaVersion: 1, taskId, roomId: files.roomId, conversationId: files.conversationId, templateId: "deck", templateVersion: 1, title, startedAt: "2026-10-02T10:00:00.000Z", endedAt: "2026-10-02T10:05:00.000Z", outcome: "ok", viewedAt: "2026-10-02T10:06:00.000Z", artifacts: [{ relativePath, bytes, extension: ".html" }] }));
	fs.mkdirSync(path.join(roomDir, "runtime", "task-ledger"), { recursive: true });
	fs.writeFileSync(path.join(roomDir, "files", "market-overview.html"), MADE_PAGE);
	ledger("tsk-made1", "Market overview", "files/market-overview.html", MADE_PAGE.length);
	ledger("tsk-oldrun", "Old run", "tasks/tsk-oldrun/old-run.html", MADE_PAGE.length);

	// A room with a folder: a subfolder, documents, a script, a secret; two Also allowed folders; a file added in the chat.
	const projects = path.join(tempHome, "Projects");
	const made = (...parts: string[]) => {
		const folder = path.join(projects, ...parts);
		fs.mkdirSync(folder, { recursive: true });
		return fs.realpathSync(folder);
	};
	const harbour = made(FOLDER_ROOM);
	made(FOLDER_ROOM, "Reports");
	const written = new Date();
	for (const [name, body] of [["contract.docx", OFFICE], ["budget.xlsx", OFFICE], ["run.sh", "echo ran\n"], [".env", "TOKEN=synthetic\n"], [path.join("Reports", "q3.docx"), OFFICE]]) {
		fs.writeFileSync(path.join(harbour, name), body);
		fs.utimesSync(path.join(harbour, name), written, written);
	}
	for (const [at, name] of ["contract.docx", "Reports", "run.sh", "budget.xlsx"].entries()) fs.utimesSync(path.join(harbour, name), written, new Date(written.getTime() - at * 60_000));
	const finance = made("Finance");
	fs.writeFileSync(path.join(finance, "ledger.xlsx"), OFFICE);
	const archive = made("Archive 2025");
	fs.writeFileSync(path.join(archive, "old-plan.docx"), OFFICE);
	// Word and Excel where macOS installs a person's own apps, so a Mac's menu offers them.
	for (const app of ["Microsoft Word.app", "Microsoft Excel.app"]) fs.mkdirSync(path.join(tempHome, "Applications", app), { recursive: true });
	const folderRoom = await openRoom(FOLDER_ROOM, (roomId) => withFolder(roomId, harbour));
	fs.writeFileSync(path.join(agentsRoot, folderRoom.roomId, "runtime", "also-allowed.json"), JSON.stringify({ folders: [{ path: finance, access: "read" }, { path: archive, access: "write" }], sites: [] }));
	await upload(folderRoom.roomId, { "tide-notes.md": text("# Tide notes\n"), "survey-contract.docx": CONTRACT, [LONG_ZIP]: OFFICE, "voice-memo.m4a": text("ID3 not really sound\n") });
	// A folder moved away since it was chosen, and one no room may use, stored before the rule, as an older room's was.
	const moved = made("moved-away");
	const movedRoom = await openRoom(MOVED_ROOM, (roomId) => withFolder(roomId, moved));
	fs.rmSync(moved, { recursive: true, force: true });
	await upload(movedRoom.roomId, { "moved-notes.md": text("# Moved notes\n") });
	const refusedRoom = await openRoom(REFUSED_ROOM, (roomId) => withFolder(roomId, made("tools")));
	await upload(refusedRoom.roomId, { "refused-notes.md": text("# Refused notes\n") });
	// A folder and nothing added in the chat.
	const quiet = made("quiet");
	fs.writeFileSync(path.join(quiet, "plan.docx"), OFFICE);
	await openRoom(QUIET_ROOM, (roomId) => withFolder(roomId, quiet));
	const screenRoom = await openRoom(SCREEN_ROOM, (roomId) => withFolder(roomId, quiet));
	await upload(screenRoom.roomId, { "Budget.md": text("# Budget\n"), "Guest list.txt": text("Ada, Ben\n"), ...Object.fromEntries(["Offer for a cargo bike", "Offer for a cargo bike 2", "Room for the 23rd", "Costs of the party"].map((name) => [`From the screen, ${name}.txt`, text(`${name}\n`)])) });
	const programs = path.join(tempHome, ".local", "bin");
	fs.mkdirSync(programs, { recursive: true });
	const programsReal = fs.realpathSync(programs);
	const storedFile = path.join(agentsRoot, refusedRoom.roomId, "runtime", "workspace-default.json");
	const stored = JSON.parse(fs.readFileSync(storedFile, "utf8"));
	stored.roots[0] = { ...stored.roots[0], path: programsReal, realpath: programsReal, basename: "bin", displayLabel: "bin", pathHash: { algorithm: "sha256", value: createHash("sha256").update(programsReal, "utf-8").digest("hex") } };
	fs.writeFileSync(storedFile, JSON.stringify(stored, null, 2));

	browser = withPanelClosed(await chromium.launch());
	// The cards are a paired device's: at the computer the panel lists rows (the folders' part, below).
	const paired = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 }, acceptDownloads: true });
	await paired.route("**/api/remote/client-context", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
	const page = await paired.newPage();
	const pdfjsRequests: string[] = [];
	const pdfFetches: string[] = [];
	const fileWrites: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (/\/assets\/pdf[.-]/.test(url.pathname)) pdfjsRequests.push(url.pathname);
		if (request.method() === "GET" && url.pathname.endsWith("/files/survey.pdf")) pdfFetches.push(url.pathname);
		if (request.method() !== "GET" && url.pathname.includes(`/api/persistent-agents/${files.roomId}/files/`)) fileWrites.push(`${request.method()} ${url.pathname}`);
	});
	const pageErrors: string[] = [];
	page.on("pageerror", (caught) => pageErrors.push(caught.message));
	await openAppHome(page, baseUrl);

	const enter = async (room: string) => {
		await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
		await roomShown(page);
	};
	const home = () => page.locator(".sidebar-home-btn").click();
	const entry = panelOpener(page);
	const openFiles = () => openRoomPanel(page, "Files");
	const panel = page.locator(".attachments-panel");
	const card = (name: string) => page.locator(".att-card").filter({ has: page.locator(".att-name", { hasText: name }) });
	const cards = page.locator(".att-card");
	const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	const composer = page.locator(".composer-box textarea");
	const menuOn = async (name: string) => {
		await card(name).hover();
		await card(name).locator(".att-more").click();
		return page.locator(".att-menu");
	};
	const countIs = (n: number) => waitUntil(async () => (await cards.count()) === n, `the panel shows ${n} cards`, 10_000);

	// The empty room: its words, and a file attached from the panel.
	await enter(EMPTY_ROOM);
	await openFiles();
	await panel.waitFor({ timeout: 5_000 });
	assert((await cards.count()) === 0, "a room with no files shows a card");
	assert((await panel.locator(".att-empty-title").innerText()) === "No files yet", "the empty panel's title");
	assert((await panel.locator(".att-empty-line").innerText()) === EMPTY_LINE, "the empty panel's line");
	await panel.locator("input[type=file]").setInputFiles({ name: "first-note.txt", mimeType: "text/plain", buffer: Buffer.from("a first note\n") });
	await card("first-note").waitFor({ timeout: 10_000 });
	await countIs(1);
	ok(said, "an empty room's panel says so and offers Attach a file; a file attached there makes a card");
	await panel.getByRole("tab", { name: "Files", exact: true }).focus();
	await page.keyboard.press("Escape");
	await panel.waitFor({ state: "detached", timeout: 5_000 });
	await home();

	// One line between the chat and the pane, Files and Memory, light and dark: the pane's own left border in the
	// colour of the line on the chat's other side, the sidebar's. The handle between them paints nothing at rest, and the chat's scroller ends before it.
	const divider = () => page.evaluate(() => {
		const pane = document.querySelector(".workbench > .attachments-panel");
		const handle = document.querySelector(".workbench > .pane-resizer");
		const chat = document.querySelector(".workbench > .main .messages");
		const sidebar = document.querySelector(".rooms-sidebar");
		if (!pane || !handle || !chat || !sidebar) return null;
		const edge = pane.getBoundingClientRect().left;
		const tall = pane.getBoundingClientRect().height / 2;
		// Each pixel column within 12px of the pane's edge that a tall element's side border paints.
		const columns = new Set<number>();
		for (const element of document.querySelectorAll(".workbench, .workbench *")) {
			const box = element.getBoundingClientRect();
			if (box.height < tall) continue;
			const style = getComputedStyle(element);
			for (const [width, line, color, at, inward] of [
				[style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor, box.left, 1],
				[style.borderRightWidth, style.borderRightStyle, style.borderRightColor, box.right, -1],
			] as const) {
				const drawn = parseFloat(width) > 0 && line !== "none" && line !== "hidden" && !/^rgba\(.*,\s*0\)$/.test(color) && color !== "transparent";
				if (!drawn || Math.abs(at - edge) > 12) continue;
				for (let x = 0; x < parseFloat(width); x += 1) columns.add(inward === 1 ? Math.round(at) + x : Math.round(at) - 1 - x);
			}
		}
		const otherLine = getComputedStyle(sidebar);
		const borderColour = `${otherLine.borderRightWidth} ${otherLine.borderRightStyle} ${otherLine.borderRightColor}`;
		const handleStyle = getComputedStyle(handle);
		return {
			columns: [...columns].sort((a, b) => a - b),
			edge: Math.round(edge),
			lineColour: `${getComputedStyle(pane).borderLeftWidth} ${getComputedStyle(pane).borderLeftStyle} ${getComputedStyle(pane).borderLeftColor}`,
			borderColour,
			handleFill: handleStyle.backgroundColor,
			chatEnds: Math.round(chat.getBoundingClientRect().right),
			handleStarts: Math.round(handle.getBoundingClientRect().left),
		};
	});
	const oneDivider = async (where: string) => {
		await page.mouse.move(5, 450);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await waitUntil(() => page.evaluate((scheme) => document.documentElement.dataset.theme === scheme, colorScheme), `the page turns ${colorScheme}`, 5_000);
			const seen = await divider();
			assert(seen, `${where}, ${colorScheme}: the pane, its handle and the chat are all on screen`);
			const one = seen.columns.length === 1 && seen.columns[0] === seen.edge && seen.lineColour === seen.borderColour;
			const quiet = channels(seen.handleFill).alpha === 0 && seen.chatEnds <= seen.handleStarts;
			assert(one && quiet, `${where}, ${colorScheme}: one 1px line in the dividers' colour where the pane starts, the handle painting nothing and the chat's scroller ending before it: ${JSON.stringify(seen)}`);
		}
		await page.emulateMedia({ colorScheme: null });
	};

	// A room with no PDF never loads pdf.js.
	await enter(PLAIN_ROOM);
	await openFiles();
	await card("plain-notes").locator(".peek-text").waitFor({ timeout: 10_000 });
	assert(pdfjsRequests.length === 0, `a room without a PDF loaded pdf.js: ${pdfjsRequests.join(", ")}`);
	await oneDivider("Files");
	await page.locator(".att-head").getByRole("tab", { name: "Memory", exact: true }).click();
	await page.locator(".workbench > .memory-panel").waitFor({ timeout: 5_000 });
	await oneDivider("Memory");
	await page.locator(".att-head").getByRole("tab", { name: "Files", exact: true }).click();
	await page.locator(".workbench > .attachments-panel:not(.memory-panel)").waitFor({ timeout: 5_000 });
	await card("plain-notes").waitFor({ timeout: 5_000 });
	await closeRoomPanel(page);
	await panel.waitFor({ state: "detached", timeout: 5_000 });
	await home();
	ok(said, "a room without a PDF shows its first lines and never asks for pdf.js");
	ok(said, "one 1px line in the dividers' colour between the chat and the pane, Files and Memory, light and dark; the handle paints nothing and the chat's scroller ends before it");

	// The panel beside the chat, the box still usable.
	await enter(FILE_ROOM);
	const startingCards = Object.keys(FILES).length + 2;
	assert((await page.locator(".sidebar .att-card").count()) === 0, "the sidebar holds no cards");
	assert((await panel.count()) === 0, "the panel starts closed");
	await openFiles();
	await panel.waitFor({ timeout: 5_000 });
	await waitUntil(async () => (await cards.count()) === startingCards, "a card per file", 5_000);
	await countIs(startingCards);
	assert((await entry.count()) === 0, "the entry makes way for the open panel");
	const sides = await page.evaluate(() => ({ main: document.querySelector(".workbench > .main")?.getBoundingClientRect().right ?? 0, panel: document.querySelector(".attachments-panel")?.getBoundingClientRect().left ?? 0 }));
	assert(sides.main > 360 && sides.main <= sides.panel, `the panel sits beside the chat: the chat ends at ${sides.main}, the panel starts at ${sides.panel}`);
	await composer.fill("Which file has the tides?");
	assert((await composer.inputValue()) === "Which file has the tides?" && (await composer.isVisible()), "the box stays usable beside the panel");
	await composer.fill("");
	await page.locator(".composer input.composer-attach-input").first().setInputFiles({ name: "from-the-box.txt", mimeType: "text/plain", buffer: Buffer.from("from the box\n") });
	await card("from-the-box").waitFor({ timeout: 10_000 });
	await countIs(startingCards + 1);
	// A chip in the box says why the room can't read a file, whole.
	await page.locator(".composer input.composer-attach-input").first().setInputFiles({ name: "minutes.doc", mimeType: "application/msword", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]) });
	const chip = page.locator(".composer-staged-card").filter({ hasText: "minutes.doc" });
	await waitUntil(async () => (await chip.locator(".composer-staged-note").count()) === 1 && (await chip.locator(".composer-staged-note").innerText()) === SHELF_UNREADABLE_LINE.old_doc, "the chip says why the room can't read the old file", 10_000);
	const chipNote = await chip.locator(".composer-staged-note").evaluate((note) => ({ cut: note.scrollWidth > note.clientWidth || note.scrollHeight > note.clientHeight, ellipsis: getComputedStyle(note).textOverflow }));
	assert(!chipNote.cut && chipNote.ellipsis !== "ellipsis", `the chip's note shows whole: ${JSON.stringify(chipNote)}`);
	await chip.locator(".composer-staged-remove").click();
	await countIs(startingCards + 1);
	// Removing the chip deleted its file; the checks of writes below start after it.
	await waitUntil(async () => fileWrites.some((write) => write.endsWith("/minutes.doc/delete/commit")), "the chip's file is deleted", 10_000);
	fileWrites.length = 0;
	ok(said, "the panel opens beside the chat with a card per file, the box stays usable, and attaching from the box adds a card");

	// The previews.
	const pdfCanvas = card("survey").locator("canvas");
	// A card reads its file only once it comes into view.
	for (const name of ["harbour-photo", "tide-notes", "soundings", "contract", "site", "costs", "survey"]) {
		await card(name).scrollIntoViewIfNeeded();
		await page.waitForTimeout(150);
	}
	await pdfCanvas.waitFor({ timeout: 20_000 });
	const pixel = () => pdfCanvas.evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, rgba: [...canvas.getContext("2d")!.getImageData(240, 240, 1, 1).data] }));
	await waitUntil(async () => (await pixel()).rgba[2]! > 150 && (await pixel()).rgba[0]! < 80, "the PDF's first page is drawn on its card", 10_000);
	assert((await pixel()).width === 480, `the first page is ${(await pixel()).width}px wide`);
	assert(pdfjsRequests.length > 0, "the PDF card asked for pdf.js");
	assert(pdfFetches.length === 1, `the PDF was fetched ${pdfFetches.length} times`);
	await card("harbour-photo").locator(".peek.is-picture canvas").waitFor({ timeout: 10_000 });
	await waitUntil(async () => (await card("tide-notes").locator(".peek-text").count()) === 1, "the Markdown's lines load", 10_000);
	assert((await card("tide-notes").locator(".peek-text").innerText()).startsWith("Tide notes\nHigh water"), "a Markdown card shows its first lines");
	assert((await card("soundings").locator(".peek-table .is-head").allInnerTexts()).join("|").startsWith("depth|site"), "a CSV card shows its first rows as a table");
	const fade = await card("tide-notes").locator(".peek").evaluate((paper) => getComputedStyle(paper, "::after").backgroundImage);
	assert(fade.startsWith("linear-gradient"), `a text card's lines fade out at the sheet's foot, not cut mid-letter: ${fade}`);
	for (const [name, letters] of [["contract", "DOCX"], ["site", "HTML"], ["costs", "XLSX"]] as const) await waitUntil(async () => (await card(name).locator(".peek .file-mark text").allTextContents()).join() === letters || (await card(name).locator(".peek :is(.peek-text, .peek-table)").count()) === 1, `${name} shows what is in it, or its kind`, 10_000);
	// A card names the file itself, with its extension, a room-made one too; a long name is cut in the middle, its end and extension kept, two lines at most, whole on hover and for a screen reader.
	const nameOn = (name: string) => card(name).locator(".att-name").evaluate((element) => ({
		shown: element.querySelector('[aria-hidden="true"]')?.textContent ?? element.textContent,
		read: element.querySelector(".sr-only")?.textContent ?? null,
		title: element.getAttribute("title"),
		lines: Math.round(((element as HTMLElement).clientHeight - 2) / parseFloat(getComputedStyle(element).lineHeight)),
	}));
	const long = await nameOn(LONG_NOTE);
	assert(long.title === LONG_NOTE && long.read === LONG_NOTE && long.lines <= 2 && /^minutes-of-the.+….*-v2$/.test(long.shown ?? "") && (long.shown ?? "").length > 30, `a long name is cut in the middle, kept whole on hover: ${JSON.stringify(long)}`);
	for (const name of ["tide-notes.md", "market-overview.html", "old-run.html"]) {
		const whole = await nameOn(name);
		assert(whole.shown === name.replace(/\.md$/, "") && whole.title === name && whole.lines === 1, `${name}'s card names it whole: ${JSON.stringify(whole)}`);
	}
	ok(said, "a card names its own file with its extension, a room-made one too, and a Markdown file without it; a long name is cut in the middle, two lines at most, its end and extension kept and the whole name on hover");

	// The pane's handle still resizes it, and a width change measures a hidden copy only of a name that doesn't fit:
	// the cards whose names fit two lines add none.
	await page.evaluate(() => {
		const copies: string[] = [];
		(window as any).__nameCopies = copies;
		new MutationObserver((records) => {
			for (const record of records) for (const node of record.addedNodes) {
				// The copy is gone by now; the card it was added to names it.
				if (node instanceof HTMLElement && node.classList.contains("att-name") && node.style.visibility === "hidden") copies.push((record.target as Element).querySelector(".att-name[title]")?.getAttribute("title") ?? "?");
			}
		}).observe(document.querySelector(".workbench")!, { childList: true, subtree: true });
	});
	const paneWidth = () => panel.evaluate((element) => Math.round(element.getBoundingClientRect().width));
	const widthBefore = await paneWidth();
	const dragHandle = async (by: number) => {
		const box = (await page.locator(".workbench > .pane-resizer").boundingBox())!;
		const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + by, y, { steps: 1 });
		await page.mouse.up();
	};
	await dragHandle(-120);
	await waitUntil(async () => (await paneWidth()) > widthBefore + 60, "the handle widens the pane", 5_000);
	await waitUntil(() => page.evaluate((long) => ((window as any).__nameCopies as string[]).includes(long), LONG_NOTE), "the long name is measured again", 5_000);
	const copied = [...new Set(await page.evaluate(() => (window as any).__nameCopies as string[]))];
	assert(copied.length === 1 && copied[0] === LONG_NOTE, `only the name that doesn't fit is measured on a hidden copy, got ${JSON.stringify(copied)}`);
	assert(/^minutes-of-the.+….*-v2$/.test((await nameOn(LONG_NOTE)).shown ?? ""), "the long name is still cut in the middle at the new width");
	await dragHandle((await paneWidth()) - widthBefore);
	await waitUntil(async () => Math.abs((await paneWidth()) - widthBefore) <= 2, "the handle brings the pane back", 5_000);
	ok(said, "the handle resizes the pane; a width change measures a hidden copy only of the name that doesn't fit two lines");
	const foot = await card("tide-notes").locator(".att-foot").innerText();
	assert(/tide-notes\.md/.test(foot) && /Text · \d+ B/.test(foot) && /added · /.test(foot), `a card names its kind, size and when: ${JSON.stringify(foot)}`);
	const madeFoot = await card("market-overview.html").locator(".att-foot").innerText();
	assert(/created · Oct 2/.test(madeFoot), `a file the room made reads created: ${JSON.stringify(madeFoot)}`);
	ok(said, "cards show the real picture, the PDF's real first page on a canvas, text's first lines, and the drawn page for Word, Excel and HTML, with name, kind, size and when");

	// A kind the room can't read is kept, and its card says so under its whole name; one it reads says nothing.
	const bundleFoot = await card("bundle.zip").locator(".att-foot").innerText();
	assert(/bundle\.zip/.test(bundleFoot) && /ZIP · \d+ B/.test(bundleFoot), `the zip's card names it whole: ${JSON.stringify(bundleFoot)}`);
	assert((await card("bundle.zip").locator(".att-unreadable").innerText()) === SHELF_UNREADABLE_LINE.archive, "the zip's card says the room can't read inside it, and what helps");
	// The reason sits under the name in the name's colour; the kind and the time stay level with the cards beside it.
	const placed = await page.evaluate(() => {
		const cards = [...document.querySelectorAll(".att-card")];
		const zip = cards.find((each) => each.querySelector(".att-name")?.textContent?.includes("bundle.zip"))!;
		const zipBox = zip.getBoundingClientRect();
		// The one beside it, or any other where it stands alone in its day's last row.
		const others = cards.filter((each) => each !== zip && !each.querySelector(".att-unreadable"));
		const neighbour = others.find((each) => Math.round(each.getBoundingClientRect().top) === Math.round(zipBox.top)) ?? others[0];
		const reason = zip.querySelector(".att-unreadable")!;
		const zipKind = zip.querySelector(".att-meta")!.getBoundingClientRect();
		const neighbourKind = neighbour?.querySelector(".att-meta")?.getBoundingClientRect();
		return {
			underName: reason.previousElementSibling?.classList.contains("att-name") === true && reason.getBoundingClientRect().bottom <= zipKind.top,
			nameColour: getComputedStyle(reason).color === getComputedStyle(zip.querySelector(".att-name")!).color,
			level: neighbour && neighbourKind ? zipBox.bottom - zipKind.bottom === neighbour.getBoundingClientRect().bottom - neighbourKind.bottom : null,
		};
	});
	assert(placed.underName && placed.nameColour && placed.level === true, `the reason sits under the name in its colour, the kind level with the row: ${JSON.stringify(placed)}`);
	const reasonLine = await card("bundle.zip").locator(".att-unreadable").evaluate((line) => ({ wraps: getComputedStyle(line).whiteSpace === "normal", cut: line.scrollWidth > line.clientWidth }));
	assert(reasonLine.wraps && !reasonLine.cut, `the reason wraps and shows whole: ${JSON.stringify(reasonLine)}`);
	assert((await card("tide-notes").locator(".att-unreadable").count()) === 0 && (await card("contract").locator(".att-unreadable").count()) === 0, "a card the room reads carries no such line");
	ok(said, "a zip is kept, and its card says under its whole name that the room can't read inside it, and what helps; a note and a Word file the room reads carry no such line");

	// A file in the panel, and back.
	await card("tide-notes").locator(".att-open").click();
	await viewer.waitFor({ timeout: 5_000 });
	assert((await panel.count()) === 0, "the file takes the panel's place");
	assert((await composer.isVisible()), "the box stays beside the open file");
	const offered = await fileMenuItems(viewer);
	assert(JSON.stringify(offered) === JSON.stringify(["Download", "Rename", "Download for Word", "Show formatting or plain text", "Open in a new tab", "Delete"]), `the open file's ⋯ on another device: ${JSON.stringify(offered)}`);
	assert((await viewer.getByRole("button", { name: "Maximize panel" }).count()) === 1, "the viewer keeps its maximize");
	assert((await entry.count()) === 0, "the entry stays away while a file is open");
	await viewer.getByRole("button", { name: "Back to Files" }).click();
	await panel.waitFor({ timeout: 5_000 });
	await card("contract").locator(".att-open").click();
	await viewer.waitFor({ timeout: 5_000 });
	// The contract is a bare zip the room reads, not a file Word opens: the panel's Word view says it can't show it.
	await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
	assert((await viewer.getByRole("alert").innerText()) === CANT_SHOW, `a Word file Word can't open says so in one line: ${await viewer.getByRole("alert").innerText()}`);
	await page.keyboard.press("Escape");
	await panel.waitFor({ timeout: 5_000 });
	ok(said, "a card opens the file in the panel with Download and maximize; the back arrow and Escape return to the cards");

	// With a mouse a card's ⋯ shows on the card's hover, and Tab from the card reaches it, shown while its menu is open.
	const holder = card("tide-notes").locator(".att-more-holder");
	const shownIs = (opacity: string, what: string) => waitUntil(async () => (await holder.evaluate((one) => getComputedStyle(one).opacity)) === opacity, what, 3_000);
	await page.mouse.move(2, 2);
	await shownIs("0", "a card's ⋯ hides while the card is not pointed at");
	await card("tide-notes").hover();
	await shownIs("1", "a card's ⋯ shows on the card's hover");
	await page.mouse.move(2, 2);
	await shownIs("0", "a card's ⋯ hides again");
	await card("tide-notes").locator(".att-open").focus();
	await page.keyboard.press("Tab");
	assert(await card("tide-notes").locator(".att-more").evaluate((one) => one === document.activeElement), "Tab from a card reaches its ⋯");
	await shownIs("1", "a card's focused ⋯ shows");
	await page.keyboard.press("Enter");
	await page.locator(".att-menu").waitFor({ timeout: 5_000 });
	await shownIs("1", "a card's ⋯ stays shown while its menu is open");
	await page.keyboard.press("Escape");
	await page.locator(".att-menu").waitFor({ state: "detached", timeout: 5_000 });
	ok(said, "a card's ⋯ shows on its hover, by Tab, and while its menu is open");

	// ⋯: Download, Rename, Delete with Undo.
	const download = page.waitForEvent("download", { timeout: 10_000 });
	await (await menuOn("tide-notes")).getByRole("menuitem", { name: "Download", exact: true }).click();
	assert((await download).suggestedFilename() === "tide-notes.md", "Download saves the file");
	assert((await page.locator(".att-menu").count()) === 0, "the menu closes after Download");
	const items = (await (await menuOn("tide-notes")).getByRole("menuitem").allInnerTexts()).map((each) => each.trim());
	assert(JSON.stringify(items) === JSON.stringify(["Download", "Download for Word", "Rename", "Move to another room…", "Delete"]), `the menu holds Download, Rename, Move, Delete: ${JSON.stringify(items)}`);
	const pageTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
	const deleteColors = () => page.evaluate(() => {
		const item = getComputedStyle(document.querySelector(".att-menu .danger")!);
		return { text: item.color, tint: item.backgroundColor, menu: getComputedStyle(document.querySelector(".att-menu")!).backgroundColor };
	});
	for (const theme of ["light", "dark"]) {
		await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
		// Colours ease between themes: read them once every transition has ended.
		await page.waitForFunction(() => document.getAnimations().length === 0, null, { timeout: 3_000 });
		const rest = await deleteColors();
		const atRest = contrast(painted(rest.text), painted(rest.menu));
		assert(atRest >= 4.5, `the menu's Delete reads at 4.5:1 in ${theme}, got ${atRest.toFixed(2)}`);
		await page.locator(".att-menu .danger").hover();
		const pointed = await deleteColors();
		const background = painted(pointed.menu, pointed.tint);
		const whilePointed = contrast(painted(pointed.menu, pointed.text), background);
		assert(whilePointed >= 4.5, `the menu's Delete reads at 4.5:1 in ${theme} while pointed at, got ${whilePointed.toFixed(2)}`);
		await page.locator(".att-menu").getByRole("menuitem", { name: "Download", exact: true }).hover();
		const entry = await page.evaluate(() => ({
			tab: getComputedStyle(document.querySelector(".attachments-panel [role=tab][aria-selected=false]")!).color,
			panel: getComputedStyle(document.querySelector(".attachments-panel")!).backgroundColor,
		}));
		const tabRatio = contrast(painted(entry.tab), painted(entry.panel));
		assert(tabRatio >= 4.5, `the panel's other tab reads at 4.5:1 in ${theme}, got ${tabRatio.toFixed(2)}`);
	}
	await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, pageTheme);
	await page.keyboard.press("Escape");
	await page.locator(".att-menu").waitFor({ state: "detached", timeout: 3_000 });
	assert((await panel.count()) === 1, "Escape closes the menu, not the panel");

	await (await menuOn("tide-notes")).getByRole("menuitem", { name: "Rename" }).click();
	const rename = page.locator(".att-card .assets-rename-input");
	await rename.waitFor({ timeout: 3_000 });
	await rename.fill("should-not-land.md");
	await page.keyboard.press("Escape");
	await rename.waitFor({ state: "detached", timeout: 3_000 });
	assert((await panel.count()) === 1 && (await card("tide-notes").count()) === 1 && fileWrites.length < 1, `Escape ends a rename and nothing else (${fileWrites.join(", ")})`);
	await (await menuOn("tide-notes")).getByRole("menuitem", { name: "Rename" }).click();
	await rename.fill("high-water.md");
	await page.keyboard.press("Enter");
	await card("high-water").waitFor({ timeout: 10_000 });
	await waitUntil(async () => (await card("tide-notes").count()) === 0, "the old name goes", 5_000);
	assert(fileWrites.length === 1, `a rename writes once: ${fileWrites.join(", ")}`);

	// The desktop's ⋯ reads the same on every card, a file's or a run's.
	for (const name of ["high-water", "old-run.html"]) {
		const title = await card(name).locator(".att-more").getAttribute("title");
		assert(title === "Download, rename or delete", `the ⋯ on ${name} reads "Download, rename or delete": ${title}`);
	}
	// An old run's file is no shelf file: it keeps Download and today's list operation.
	const oldRun = (await (await menuOn("old-run.html")).getByRole("menuitem").allInnerTexts()).map((each) => each.trim());
	assert(JSON.stringify(oldRun) === JSON.stringify(["Download", "Remove from the list"]), `an old run's menu: ${JSON.stringify(oldRun)}`);
	await page.getByRole("menuitem", { name: "Remove from the list" }).click();
	await waitUntil(async () => (await card("old-run.html").count()) === 0, "the old run leaves the list", 10_000);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await card("old-run.html").waitFor({ timeout: 10_000 });

	const before = await cards.count();
	await (await menuOn("high-water")).getByRole("menuitem", { name: "Delete" }).click();
	await waitUntil(async () => (await cards.count()) === before - 1, "the deleted card goes", 10_000);
	await countIs(before - 1);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await card("high-water").waitFor({ timeout: 10_000 });
	await countIs(before);
	ok(said, "⋯ gives Download, Rename and Delete; Escape leaves a menu or a rename and not the panel; Delete's Undo brings the card back");

	await closeRoomPanel(page);
	await panel.waitFor({ state: "detached", timeout: 5_000 });
	await page.setViewportSize({ width: 1100, height: 900 });
	await openFiles();
	await panel.waitFor({ timeout: 5_000 });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForTimeout(500);
	assert(await panel.isVisible(), "opened in a narrow window, the panel stays as the window gets wide");
	await closeRoomPanel(page);
	await panel.waitFor({ state: "detached", timeout: 5_000 });
	await openFiles();
	await panel.waitFor({ timeout: 5_000 });
	// The cards keep the panel's scroll: the PDF's card is brought into view, as a person scrolls to it.
	await card("survey").scrollIntoViewIfNeeded();
	await card("survey").locator("canvas").waitFor({ timeout: 5_000 });
	assert(pdfFetches.length === 1, `reopening the panel fetched the PDF again: ${pdfFetches.length}`);
	ok(said, "a panel opened again shows the PDF's page without asking for the file again");

	// Another room has other files: an open panel does not follow.
	await home();
	await enter(PLAIN_ROOM);
	assert((await panel.count()) === 0 && (await composer.isVisible()), "entering another room shows its chat, not the last room's Attachments");
	await home();
	await enter(FILE_ROOM);
	ok(said, "the panel stays with its room");

	// The phone: the cards under the tabs, two a row; a file full screen.
	await page.setViewportSize({ width: 390, height: 844 });
	await waitUntil(() => page.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed")), "the phone's drawer starts closed", 5_000);
	// On a phone the places are tabs over the chat.
	await openFiles();
	await panel.waitFor({ timeout: 5_000 });
	// The cards come with the room's file list, after the panel itself.
	await page.locator(".att-card").nth(2).waitFor({ timeout: 10_000 });
	const sheet = await page.evaluate(() => {
		const box = document.querySelector(".attachments-panel")!.getBoundingClientRect();
		const tops = [...document.querySelectorAll(".att-card")].slice(0, 3).map((each) => each.getBoundingClientRect().top);
		return { top: box.top, bottom: box.bottom, left: box.left, width: box.width, tops };
	});
	assert(sheet.bottom === 844 && sheet.left === 0 && sheet.width === 390 && sheet.top > 80 && sheet.top < 200, `the cards fill the page under the tabs: ${JSON.stringify(sheet)}`);
	assert(sheet.tops[0] === sheet.tops[1] && sheet.tops[2]! > sheet.tops[1]!, `two cards a row: ${JSON.stringify(sheet.tops)}`);
	await card("high-water").scrollIntoViewIfNeeded();
	await card("high-water").locator(".att-more").click();
	await page.locator(".att-menu").getByRole("menuitem", { name: "Delete" }).click();
	const undo = page.getByRole("button", { name: "Undo", exact: true });
	await undo.waitFor({ timeout: 5_000 });
	await undo.click();
	await card("high-water").waitFor({ timeout: 10_000 });
	await card("high-water").locator(".att-open").click();
	await viewer.waitFor({ timeout: 5_000 });
	// The viewer slides in, so its box settles a moment after it shows.
	await waitUntil(async () => {
		const shown = await viewer.boundingBox();
		return shown?.x === 0 && shown.y === 0 && Math.round(shown.width) === 390 && shown.height === 844;
	}, "a tapped file fills the screen", 3_000);
	assert((await fileMenuItems(viewer)).includes("Open in a new tab"), "a phone's file keeps Open in a new tab");
	assert(!(await viewer.getByRole("button", { name: "Maximize panel" }).isVisible()), "a phone's full-screen file has nothing to maximize");
	await viewer.getByRole("button", { name: "Back to Files" }).click();
	await panel.waitFor({ timeout: 5_000 });
	// Back from a file lands where the person was.
	await page.locator(".att-grid").evaluate((grid) => { grid.scrollTop = 300; });
	const scrolledTo = await page.locator(".att-grid").evaluate((grid) => grid.scrollTop);
	await page.locator(".att-card").nth(5).locator(".att-open").click();
	await viewer.waitFor({ timeout: 5_000 });
	await viewer.getByRole("button", { name: "Back to Files" }).click();
	await panel.waitFor({ timeout: 5_000 });
	await waitUntil(async () => (await page.locator(".att-grid").evaluate((grid) => grid.scrollTop)) === scrolledTo, "the cards keep their scroll", 3_000);
	// A card scrolled to the sheet's top: its menu comes into view, not behind the head.
	await page.locator(".att-grid").evaluate((grid) => {
		const foot = [...grid.querySelectorAll(".att-card")][4]!.querySelector(".att-foot")!;
		grid.scrollTop += foot.getBoundingClientRect().top - grid.getBoundingClientRect().top;
	});
	await page.locator(".att-card").nth(4).locator(".att-more").click();
	const menuGap = () => page.evaluate(() => document.querySelector(".att-card:has(.att-menu)")!.getBoundingClientRect().top - document.querySelector(".att-grid")!.getBoundingClientRect().top);
	await waitUntil(async () => (await menuGap()) >= -1, "the menu and its card show in full", 3_000).catch(async () => { throw new Error(`the menu's card starts ${await menuGap()}px under the cards' top edge`); });
	await page.keyboard.press("Escape");
	// A mac window that narrow: the file keeps its place over everything.
	await page.evaluate(() => document.documentElement.classList.add("desktop-app-mac"));
	await card("survey").locator(".att-open").click();
	await viewer.waitFor({ timeout: 5_000 });
	await waitUntil(async () => (await viewer.boundingBox())?.x === 0, "a narrow mac window's file fills the screen", 3_000);
	await viewer.getByRole("button", { name: "Back to Files" }).click();
	await panel.waitFor({ timeout: 5_000 });
	await page.evaluate(() => document.documentElement.classList.remove("desktop-app-mac"));
	await page.locator(".room-places").getByRole("tab", { name: "Chat", exact: true }).click();
	await panel.waitFor({ state: "detached", timeout: 5_000 });
	ok(said, "on a phone the cards stand under the tabs, two a row, Undo shows above them, a tapped file fills the screen, and the back arrow and the Chat tab work");

	// The phone's empty words.
	await openAppHome(page, baseUrl);
	await enter(PHONE_EMPTY_ROOM);
	await openRoomPanel(page, "Files");
	await panel.waitFor({ timeout: 5_000 });
	assert((await panel.locator(".att-empty-line").innerText()) === PHONE_EMPTY_LINE, "the phone's empty line");
	ok(said, "a phone's empty sheet has its own line");

	// The room's folders, at the computer's desktop width. Nothing is opened here: a click on Open
	// or Choose folder starts a real program on this computer (files-panel-hard-line-smoke.ts holds those).
	const desk = await (await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } })).newPage();
	desk.on("pageerror", (caught) => pageErrors.push(caught.message));
	const folderReads: string[] = [];
	desk.on("request", (request) => { if (/\/folder(\?|$|\/open)/.test(new URL(request.url()).pathname + new URL(request.url()).search)) folderReads.push(request.url()); });
	await openAppHome(desk, baseUrl);
	const enterOn = async (on: typeof desk, room: string) => {
		await on.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
		await roomShown(on);
		await openRoomPanel(on, "Files");
		await on.locator(".attachments-panel").waitFor({ timeout: 5_000 });
	};
	const deskPanel = desk.locator(".attachments-panel");
	/** A folder's row in the list on show: a press shows what is in it instead of the list. */
	const folderRow = (name: string) => deskPanel.locator(".ff-folder").filter({ has: desk.locator(".ff-name", { hasText: new RegExp(`^${name}$`) }) });
	const wayBack = deskPanel.locator(".ff-back");
	const rowNames = async () => (await deskPanel.locator(".ff-level .ff-row .ff-name").allInnerTexts()).map((each) => each.trim());
	const FIRST_LEVEL = "Reports|budget.xlsx|contract.docx|run.sh";
	const listIs = (names: string, what: string) => waitUntil(async () => (await rowNames()).join("|") === names, what, 10_000).catch(async () => { throw new Error(`${what}: ${JSON.stringify(await rowNames())}`); });
	await enterOn(desk, FOLDER_ROOM);
	await listIs("contract.docx|Reports|run.sh|budget.xlsx", "the room's folder shows its files at once, the last changed first, the secret left out");
	const orderBy = async (name: string) => { await deskPanel.getByRole("button", { name: "Order of the files" }).click(); await deskPanel.getByRole("menuitemradio", { name }).click(); };
	await orderBy("Name A→Z");
	await listIs(FIRST_LEVEL, "by name, folders first");
	const headings = async () => (await deskPanel.locator(".att-section-title").evaluateAll((all) => all.map((each) => (each.querySelector(".ff-name") ?? each).textContent!.trim()))).join("|");
	assert((await headings()) === [ADDED_IN_THE_CHAT, FOLDER_ROOM].join("|"), `the two groups by their headings: ${await headings()}`);
	assert((await folderRow("Finance").count()) === 0 && !(await deskPanel.innerText()).includes("Archive 2025"), "the other folders the room may use stand in the menu under the message box alone");
	assert((await deskPanel.locator(".ff-folder[aria-expanded]").count()) === 0 && (await folderRow(FOLDER_ROOM).count()) === 0, "no folder opens in its place, and the room's own has no row, its files stand under its heading");
	assert((await deskPanel.locator(".ff-note").allInnerTexts()).includes(FOLDER_HIDDEN_LINE), "the hidden-files line under the room's folder");
	ok(said, "at the computer the panel names the chat's files first, then the room's folder with its files, and none of the other folders it may use");
	const chatHead = deskPanel.locator(".att-chat > .att-section-title");
	// Each file added in the chat is one row, as a file in the folder is: its kind, its whole name, its date and ⋯.
	await waitUntil(async () => (await deskPanel.locator(".att-row").count()) === Object.keys(CHAT_FILES).length, "the chat's files show as rows", 10_000);
	assert((await deskPanel.locator(".att-card").count()) === 0, "beside the folder the panel shows no card");
	const chatRows = await deskPanel.locator(".att-row").evaluateAll((rows) => rows.map((row) => {
		const name = row.querySelector(".att-row-name")!;
		const why = row.querySelector(".att-row-why");
		const [nameBox, whyBox, kindBox, whenBox] = [name.getBoundingClientRect(), why?.getBoundingClientRect(), row.querySelector(".file-sign")!.getBoundingClientRect(), row.querySelector(".att-row-when")!.getBoundingClientRect()];
		return {
			kind: [...row.querySelector(".file-sign")!.classList].find((each) => each.startsWith("is-")) ?? "",
			name: name.getAttribute("title") ?? "",
			shown: name.textContent ?? "",
			why: why?.textContent ?? null,
			whyUnder: whyBox ? whyBox.top >= nameBox.bottom - 1 && Math.round(whyBox.left) === Math.round(nameBox.left) : true,
			when: row.querySelector(".att-row-when")?.textContent ?? "",
			more: row.querySelector("[aria-haspopup=menu]")?.getAttribute("aria-label") ?? "",
			height: Math.round(row.querySelector(".att-row-open")!.getBoundingClientRect().height),
			nameLeft: Math.round(nameBox.left),
			// One line: the kind, the name, and the day at the end, clear of the name.
			placed: kindBox.right <= nameBox.left && nameBox.right <= whenBox.left && whenBox.top < nameBox.bottom && whenBox.bottom > nameBox.top,
		};
	}));
	const folderRowHeight = Math.round((await deskPanel.locator(".ff-level .ff-file:not(:has(.ff-folder)) .ff-row").first().boundingBox())!.height);
	assert(chatRows.map((row) => row.name).sort().join("|") === Object.keys(CHAT_FILES).sort().join("|"), `a row per chat file, by its whole name: ${JSON.stringify(chatRows)}`);
	for (const row of chatRows) {
		const expected = CHAT_FILES[row.name]!;
		assert(row.kind === expected.kind && row.why === expected.why && row.shown === row.name.replace(/\.md$/, "") && row.whyUnder && /^\S/.test(row.when) && row.more === `More for ${row.name}`, `the row for ${row.name}: its kind, whole name, can't-read reason under the name, date and ⋯: ${JSON.stringify(row)}`);
		if (expected.why === null) assert(row.height === folderRowHeight, `${row.name}'s row is as tall as a folder's file row: ${row.height} against ${folderRowHeight}`);
		assert(row.placed, `${row.name}: its kind stands before the name and its day after it, in one line: ${JSON.stringify(row)}`);
	}
	assert(new Set(chatRows.map((row) => row.nameLeft)).size === 1, `every chat file's name starts at one line, whatever its kind: ${JSON.stringify(chatRows.map((row) => [row.name, row.nameLeft]))}`);
	// "From the chat" is spaced as the folder's group is: the heading as tall, and its rows right under it.
	const spacing = await deskPanel.evaluate((panel) => {
		const [chat, folders] = [...panel.querySelectorAll(".ff-group, .att-chat")].map((group) => {
			const [box, heading] = [group.getBoundingClientRect(), group.querySelector("h3")!.getBoundingClientRect()];
			return { top: box.top, bottom: box.bottom, heading: Math.round(heading.height), under: Math.round(group.querySelector(".ff-row")!.getBoundingClientRect().top - heading.bottom) };
		});
		return { heights: [folders, chat].map((each) => each!.heading), under: [folders, chat].map((each) => each!.under) };
	});
	assert(new Set(spacing.heights).size === 1 && new Set(spacing.under).size === 1, `"From the chat" is spaced as the folder's group: ${JSON.stringify(spacing)}`);
	// A taller window for this step, so the menu has room under its row.
	const deskSize = desk.viewportSize()!;
	await desk.setViewportSize({ ...deskSize, height: deskSize.height + 240 });
	// ⋯ holds all a file offers, the same as a right click, and no other mark comes up under the pointer.
	const deskNotes = deskPanel.locator(".att-row").filter({ hasText: "tide-notes" });
	const wholeMenu = [...OPENS_A_COPY, "Download", "Download for Word", "Rename", "Move to another room…", "Delete"].join("|");
	const menuWords = async () => (await deskPanel.locator(".att-menu [role=menuitem]").allInnerTexts()).map((each) => each.trim()).join("|");
	// ⋯ and the middle of the row are both reached, as wide as the panel gets and as narrow.
	for (const width of [340, 820]) {
		await desk.evaluate((wide) => { document.querySelector<HTMLElement>(".workbench")!.style.setProperty("--right-pane-width", `${wide}px`); }, width);
		await deskNotes.hover();
		const ends = await deskNotes.evaluate((row) => {
			const [more, box] = [row.querySelector(".att-more")!, row.getBoundingClientRect()], dots = more.getBoundingClientRect();
			const [onMore, inTheMiddle] = [dots, box].map((rect) => document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
			const name = document.createRange();
			name.selectNodeContents(row.querySelector(".att-row-name")!);
			const shown = [...row.querySelectorAll("button, a")].filter((each) => each.checkVisibility({ visibilityProperty: true, opacityProperty: true })).length;
			return { clear: dots.left >= name.getBoundingClientRect().right, reached: more.contains(onMore!), opens: inTheMiddle!.closest(".att-row-open") !== null, shown };
		});
		assert(ends.clear && ends.reached && ends.opens && ends.shown === 2, `the file and its ⋯ alone can be pressed on a row, ⋯ clear of the name, in a panel ${width} px wide: ${JSON.stringify(ends)}`);
	}
	await deskNotes.locator(".att-more").click();
	assert((await menuWords()) === wholeMenu, `⋯ holds all a chat file offers: ${await menuWords()}`);
	await desk.keyboard.press("Escape");
	await deskPanel.locator(".att-menu").waitFor({ state: "detached", timeout: 5_000 });
	await deskNotes.click({ button: "right" });
	const [deskMore, deskMenu] = [await deskPanel.locator("[aria-label='More for tide-notes.md']").boundingBox(), await deskPanel.locator(".att-menu").boundingBox()];
	assert(deskMore && deskMenu && deskMenu.y >= deskMore.y + deskMore.height, `with room under it, a chat file's menu drops under ⋯: ${JSON.stringify({ deskMore, deskMenu })}`);
	assert((await menuWords()) === wholeMenu, `a right click on a chat file gives the same: ${await menuWords()}`);
	await desk.keyboard.press("Escape");
	await deskPanel.locator(".att-menu").waitFor({ state: "detached", timeout: 5_000 });
	await desk.setViewportSize(deskSize);
	ok(said, "beside the folder each file added in the chat is one line as tall as a folder's file, with its kind, name and day, all it offers behind ⋯ and in a right click's menu alike; a file the room can't read says why under its name; the headings are spaced alike");
	assert((await deskPanel.locator(".att-count").count()) === 0, "beside the room's folder the panel doesn't show the chat's files' number");

	// A folder takes the list's place, one press leads back, and the list stands where it was.
	const list = deskPanel.locator(".att-grid");
	await desk.setViewportSize({ ...deskSize, height: 460 });
	await folderRow("Reports").evaluate((row) => row.scrollIntoView({ block: "start" }));
	const stoodAt = await list.evaluate((each) => each.scrollTop);
	assert(stoodAt > 0, "the list is long enough to be scrolled in a low window");
	await folderRow("Reports").click();
	await listIs("q3.docx", "a folder shows its files on a press");
	assert((await wayBack.getAttribute("aria-label")) === "Back from Reports" && (await deskPanel.locator(".att-row:visible, .att-section-title:visible").count()) === 0, "in a folder its files stand alone, under the way back");
	await wayBack.click();
	await listIs(FIRST_LEVEL, "the way back leads to the list");
	await waitUntil(async () => Math.abs((await list.evaluate((each) => each.scrollTop)) - stoodAt) <= 1, "back from a folder the list stands where it was", 5_000).catch(async () => { throw new Error(`back from a folder the list stands at ${await list.evaluate((each) => each.scrollTop)}, not at ${stoodAt}`); });
	await desk.setViewportSize(deskSize);
	// By keyboard too: the focus goes along, in and out.
	await folderRow("Reports").focus();
	await desk.keyboard.press("Enter");
	await listIs("q3.docx", "a subfolder shows its files on Enter");
	const focusIs = (on: typeof wayBack, what: string) => waitUntil(() => on.evaluate((each) => each === document.activeElement), what, 5_000);
	await focusIs(wayBack, "in the folder the keyboard stands on the way back");
	await desk.keyboard.press("Enter");
	await listIs(FIRST_LEVEL, "Enter on the way back leads to the list");
	await focusIs(folderRow("Reports"), "back in the list the keyboard stands on the folder it was in");
	ok(said, "a folder takes the list's place on a press or Enter, the way back names the folder, and the list stands where it was, the keyboard on the folder");

	// A file the room makes in its folder is listed once the answer ends, and one it removes is gone, without leaving the panel:
	// the folder on show is read when an answer ends, never while it runs, and an open ⋯ menu stays.
	const contentsReads = () => folderReads.filter((url) => new URL(url).pathname.endsWith("/folder") && new URL(url).searchParams.has("path")).length;
	const deskBox = desk.locator(".composer-box textarea");
	const readsBefore = contentsReads();
	await deskBox.fill(`${HOLD_ANSWER_MARKER}: write the tides`);
	await deskBox.press("Enter");
	await waitUntil(() => answersHeld() > 0, "the model holds the answer", 10_000);
	await desk.locator(".stop-btn").waitFor({ timeout: 10_000 });
	fs.writeFileSync(path.join(harbour, "tides.md"), "# Tides\n");
	await deskPanel.locator(".ff-file").filter({ hasText: "budget.xlsx" }).last().click({ button: "right" });
	await deskPanel.locator(".ff-menu").waitFor({ timeout: 5_000 });
	assert(contentsReads() === readsBefore && !(await rowNames()).includes("tides"), `no folder is read while the answer runs: ${contentsReads() - readsBefore} reads`);
	releaseHeldAnswers();
	await desk.locator(".stop-btn").waitFor({ state: "detached", timeout: 10_000 });
	await waitUntil(async () => (await rowNames()).includes("tides"), "the file the answer made is listed once it ends", 10_000);
	assert((await deskPanel.locator(".ff-menu").count()) === 1, "the open menu stays");
	const readsAfterOne = contentsReads() - readsBefore;
	await desk.keyboard.press("Escape");
	fs.rmSync(path.join(harbour, "tides.md"));
	await deskBox.fill("Remove the tides");
	await deskBox.press("Enter");
	await waitUntil(async () => !(await rowNames()).includes("tides"), "the file the room removed is gone after the next answer", 10_000);
	assert(contentsReads() - readsBefore === 2 * readsAfterOne, `the next answer has the folders read no more often than the first: ${readsAfterOne}, then ${contentsReads() - readsBefore - readsAfterOne}`);
	ok(said, "a file made in the room's folder during an answer is listed once it ends and a removed one is gone after the next, with no read while it runs, the ⋯ menu staying open");

	// Back from a file of a folder, that folder still shows, and back from a chat file the list, both at once.
	const deskViewer = desk.locator("aside.artifact-viewer:not(.is-closing)");
	await folderRow("Reports").click();
	await deskPanel.locator(".ff-row", { hasText: "q3.docx" }).click();
	await deskViewer.getByRole("button", { name: "Back to Files" }).click();
	await deskPanel.waitFor({ timeout: 5_000 });
	assert((await rowNames()).join("|") === "q3.docx" && (await wayBack.count()) === 1, `back from a file in Reports, Reports still shows: ${JSON.stringify(await rowNames())}`);
	await wayBack.click();
	await deskPanel.locator(".att-row").filter({ hasText: "tide-notes" }).locator(".att-row-open").click();
	await deskViewer.getByRole("button", { name: "Back to Files" }).click();
	await deskPanel.waitFor({ timeout: 5_000 });
	assert((await rowNames()).join("|") === FIRST_LEVEL, `back from a chat file, the list stands there at once: ${JSON.stringify(await rowNames())}`);
	ok(said, "back from a file, the folder it lies in still shows, and back from a chat file the whole list");

	// The chat's rows show while the places are read; a row the keyboard is on keeps the focus when they arrive, and
	// when the open folder's contents arrive after them. Each is held until let through, the contents after the places.
	let letPlacesThrough = () => {};
	let letContentsThrough = () => {};
	const placesHeld = new Promise<void>((resolve) => { letPlacesThrough = resolve; });
	const contentsHeld = new Promise<void>((resolve) => { letContentsThrough = resolve; });
	const heldReads: Request[] = [];
	const isContents = (read: Request) => new URL(read.url()).searchParams.has("path");
	const anyFolderRead = (url: URL) => url.pathname.endsWith("/folder");
	await desk.route(anyFolderRead, async (route) => {
		heldReads.push(route.request());
		await (isContents(route.request()) ? contentsHeld : placesHeld);
		await route.continue();
	});
	await closeRoomPanel(desk);
	await deskPanel.waitFor({ state: "detached", timeout: 5_000 });
	// Read once, the folders stand there at once: only a page just loaded has to wait for them.
	await desk.reload();
	await openRoomPanel(desk, "Files");
	const heldRow = deskPanel.locator(".att-row").filter({ hasText: "tide-notes" }).locator(".att-row-open");
	await heldRow.waitFor({ timeout: 10_000 });
	// The panel puts the keyboard on the open place's own mark a frame after it opens; the person moves on from there.
	await waitUntil(() => desk.evaluate(() => document.activeElement?.matches(".att-head [role=tab][aria-selected=true]") ?? false), "opened from its button, the panel puts the keyboard on Files", 10_000);
	assert((await rowNames()).length === 0, "the folders are still on their way");
	await heldRow.focus();
	const rowFocused = () => heldRow.evaluate((button) => button === document.activeElement);
	letPlacesThrough();
	await chatHead.waitFor({ timeout: 10_000 });
	await waitUntil(() => heldReads.some(isContents), "the open folder's contents are asked for", 10_000);
	assert(await rowFocused(), "a chat file's row keeps the focus when the places arrive");
	letContentsThrough();
	await Promise.all(heldReads.map(async (read) => (await read.response())?.finished()));
	await listIs(FIRST_LEVEL, "the room's folder shows its files");
	await desk.unroute(anyFolderRead);
	assert(heldReads.filter(isContents).length > 0 && heldReads.length > heldReads.filter(isContents).length, `the row held the places and the folder's contents: ${JSON.stringify(heldReads.map((read) => read.url()))}`);
	assert(await rowFocused(), "a chat file's row keeps the focus when the folder's contents arrive");
	ok(said, "a chat file's row the keyboard is on keeps the focus when the folders arrive");

	if (process.platform === "darwin" || process.platform === "win32") {
		const more = (name: string) => deskPanel.locator(`[aria-label="More for ${name}"]`);
		const rowOf = (name: string) => deskPanel.locator(`.ff-file:has(> .ff-more-holder > [aria-label="More for ${name}"])`);
		// On the row itself, or on its ⋯ where it has one.
		const onRow = (name: string) => rowOf(name).evaluate((row) => row.contains(document.activeElement));
		await rowOf("contract.docx").click({ button: "right" });
		const items = async () => (await deskPanel.locator(".ff-menu [role=menuitem]").allInnerTexts()).map((each) => each.trim());
		assert((await items()).join("|") === [process.platform === "darwin" ? "Open in Word" : "Open", `Show in ${FINDER}`, "Rename", "Delete"].join("|"), `the .docx menu: ${JSON.stringify(await items())}`);
		await desk.keyboard.press("Escape");
		await deskPanel.locator(".ff-menu").waitFor({ state: "detached", timeout: 5_000 });
		assert(await onRow("contract.docx"), "Escape returns to the row");
		assert((await deskPanel.count()) === 1, "Escape closes the menu, not the panel");
		await rowOf("run.sh").click({ button: "right" });
		assert((await items()).join("|") === [`Show in ${FINDER}`, "Rename", "Delete"].join("|"), `a script is never opened: ${JSON.stringify(await items())}`);
		await desk.keyboard.press("Escape");
		ok(said, "a right click on a .docx gives Open in Word, Show in Finder, Rename and Delete; a script no Open; Escape leaves the menu");

		// A choice from the menu: held in the page, so no program starts on this computer.
		const held: string[] = [];
		await desk.route("**/folder/open", (route) => {
			held.push(route.request().postData() ?? "");
			return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
		});
		await rowOf("contract.docx").click({ button: "right" });
		await deskPanel.locator(".ff-menu").getByRole("menuitem", { name: `Show in ${FINDER}` }).click();
		await deskPanel.locator(".ff-menu").waitFor({ state: "detached", timeout: 5_000 });
		await waitUntil(() => held.length === 1, "the choice is sent", 5_000);
		assert(JSON.parse(held[0]!).action === "show" && JSON.parse(held[0]!).path.endsWith("contract.docx"), `the choice sent: ${held[0]}`);
		assert(await onRow("contract.docx"), "a choice returns to the row");
		await desk.unroute("**/folder/open");
		ok(said, "a choice from the menu sends that file and that action, and returns to the row");

		await more("Reports").click();
		assert((await items()).join("|") === `Show in ${FINDER}`, `a subfolder's menu: ${JSON.stringify(await items())}`);
		await desk.keyboard.press("Escape");
		await deskPanel.locator(".ff-menu").waitFor({ state: "detached", timeout: 5_000 });
		ok(said, "a subfolder's ⋯ shows it in Finder");

		// The ground under the pointer spans the whole row and stays on the row whose menu is open.
		const ground = (name: string) => rowOf(name).evaluate((row) => getComputedStyle(row).backgroundColor);
		const lit = (name: string, on: boolean, what: string) => waitUntil(async () => ((await ground(name)) !== "rgba(0, 0, 0, 0)") === on, what, 5_000);
		await desk.mouse.move(2, 2);
		await lit("contract.docx", false, "at rest a row has no ground");
		await rowOf("contract.docx").hover();
		await lit("contract.docx", true, "under the pointer the whole row takes it");
		await rowOf("contract.docx").click({ button: "right" });
		await desk.mouse.move(2, 2);
		await lit("contract.docx", true, "with its menu open the row keeps it");
		await desk.keyboard.press("Escape");
		await deskPanel.locator(".ff-menu").waitFor({ state: "detached", timeout: 5_000 });
		ok(said, "the ground under the pointer spans the whole row and stays while the menu is open");

		// A right-click opens the same menu, on a file, a folder and a chat file; the chat file's menu has words alone, and Delete last, set apart.
		await rowOf("contract.docx").click({ button: "right" });
		assert((await items()).join("|") === [process.platform === "darwin" ? "Open in Word" : "Open", `Show in ${FINDER}`, "Rename", "Delete"].join("|"), `a right-click on a file: ${JSON.stringify(await items())}`);
		await desk.keyboard.press("Escape");
		await rowOf("Reports").click({ button: "right" });
		assert((await items()).join("|") === `Show in ${FINDER}`, `a right-click on a folder: ${JSON.stringify(await items())}`);
		await desk.keyboard.press("Escape");
		await deskPanel.locator(".att-row").filter({ hasText: "tide-notes" }).click({ button: "right" });
		const chatMenu = deskPanel.locator(".att-row .att-menu");
		await chatMenu.waitFor({ timeout: 5_000 });
		const chatItems = await chatMenu.evaluate((menu) => [...menu.children].map((child) => (child.textContent ?? "").trim()));
		const icons = await chatMenu.locator("svg").count();
		assert(chatItems.join("|") === [...OPENS_A_COPY, "Download", "Download for Word", "Rename", "Move to another room…", "Delete"].join("|") && icons === chatItems.length, `a right-click on a chat file: ${JSON.stringify({ chatItems, icons })}`);
		await desk.keyboard.press("Escape");
		await chatMenu.waitFor({ state: "detached", timeout: 5_000 });
		ok(said, "a right-click opens the row's own menu on a file, a folder and a chat file; every line of the menu has its mark, and Delete is last");
	}
	// Every request to open was the held one: none reached the server.
	assert(folderReads.filter((url) => url.includes("/folder/open")).length === (process.platform === "darwin" || process.platform === "win32" ? 1 : 0), `nothing was opened: ${JSON.stringify(folderReads)}`);

	for (const [room, line] of [[EMPTY_ROOM, NO_FOLDER_LINE], [MOVED_ROOM, folderGoneLine("moved-away")], [REFUSED_ROOM, ROOM_FOLDER_REFUSED_LINE]] as const) {
		await desk.locator(".sidebar-home-btn").click();
		await enterOn(desk, room);
		const shown = deskPanel.locator(".ff-line");
		await shown.waitFor({ timeout: 10_000 });
		assert((await shown.locator("span").first().innerText()).trim() === line, `${room}: ${await shown.innerText()}`);
		assert((await shown.getByRole("button", { name: CHOOSE_FOLDER }).count()) === 1, `${room}: its button`);
		assert((await deskPanel.locator(".ff-folder, .ff-level").count()) === 0 && (await deskPanel.locator(".att-section-title").count()) === 0, `${room}: no folder listed, no heading for the chat's files alone`);
		// The rows come from their own read, which may land after the folder's.
		await waitUntil(async () => (await deskPanel.locator(".att-row").count()) > 0, `${room}: its file added in the chat shows`, 10_000);
		// The notice shows once: while the panel shows it with its action, the same line above the message box stands aside, and it is back once the panel closes.
		const chatNotice = desk.locator(".room-workspace-nudge:not(.room-model-notice)");
		// A room that never had a folder says so in its Files alone, until a task needs one.
		if (room === EMPTY_ROOM) {
			assert((await chatNotice.count()) === 0, "a room without a folder says so above the message box too");
			continue;
		}
		await chatNotice.waitFor({ state: "attached", timeout: 10_000 });
		assert(!(await chatNotice.isVisible()), `${room}: the line above the message box repeats the panel's notice`);
		await closeRoomPanel(desk);
		await deskPanel.waitFor({ state: "detached", timeout: 5_000 });
		await chatNotice.waitFor({ timeout: 5_000 });
		const back = (await chatNotice.locator(".room-workspace-nudge-text").innerText()).trim();
		assert(back === line, `${room}: with the panel closed the line above the message box is back: ${back}`);
		await openRoomPanel(desk, "Files");
		await deskPanel.waitFor({ timeout: 5_000 });
	}
	ok(said, "a room with no folder shows the line and its button in its Files alone; a moved or refused folder shows today's lines; none lists a folder; their line shows once, in the panel, and is back above the message box when the panel closes");

	// After Choose folder the files of the folder just picked show. The computer's window is held in the page, so none opens here.
	const picked = made("Picked");
	fs.writeFileSync(path.join(picked, "brief.docx"), OFFICE);
	const chooser = "**/api/system/choose-folder";
	await desk.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: false, path: picked }) }));
	await desk.locator(".sidebar-home-btn").click();
	await enterOn(desk, EMPTY_ROOM);
	await deskPanel.locator(".ff-line").getByRole("button", { name: CHOOSE_FOLDER }).click();
	await listIs("brief.docx", "the picked folder shows its files");
	await desk.unroute(chooser);
	ok(said, "after Choose folder the files of the folder just picked show");

	await openAppHome(desk, baseUrl);
	await enterOn(desk, SCREEN_ROOM);
	const screenFold = deskPanel.getByRole("button", { name: "4 files from the screen" }), chatNames = async () => (await deskPanel.locator(".att-row-name").allInnerTexts()).sort().join("|");
	await screenFold.waitFor({ timeout: 10_000 });
	assert(await chatNames() === "Budget|Guest list.txt", `the files from the screen don't stand among the others: ${await chatNames()}`);
	if (process.env.PICTURES) await desk.screenshot({ path: path.join(process.env.PICTURES, "folded.png") });
	await screenFold.click();
	assert((await chatNames()).split("|").length === 6, `a press lists them too: ${await chatNames()}`);
	if (process.env.PICTURES) await desk.screenshot({ path: path.join(process.env.PICTURES, "open.png") });
	ok(said, "what was pointed at on the screen stands folded in one line under the chat's files, and a press lists it");

	// Two more files, so that the list scrolls and its last row stands at its foot: a Mac's menu has one row more ("Show in Finder") and needs that room above.
	const more = { "ferry-times.md": text("# Ferry times\n"), "mooring-fees.md": text("# Mooring fees\n") };
	await upload(folderRoom.roomId, more);
	// At the computer on a touch screen, a tapped row keeps no hover wash.
	const touch = await (await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
	touch.on("pageerror", (caught) => pageErrors.push(caught.message));
	await openAppHome(touch, baseUrl);
	await touch.locator(".persistent-agent-card").filter({ hasText: FOLDER_ROOM }).getByRole("link").click();
	await openRoomPanel(touch, "Files");
	const reportsRow = touch.locator(".attachments-panel .ff-folder").filter({ hasText: "Reports" });
	await reportsRow.waitFor({ timeout: 10_000 });
	// The room's own folder is drawn whole first, so nothing moves under the finger or grows the list after it is measured below.
	await touch.locator(".attachments-panel").getByText("run.sh", { exact: true }).waitFor({ timeout: 10_000 });
	const heights = await touch.locator(".attachments-panel .ff-row").evaluateAll((rows) => rows.map((each) => Math.round(each.getBoundingClientRect().height)));
	assert(heights.length > 3 && heights.every((each) => each >= 44), `on touch every folder and file row takes the tap size: ${JSON.stringify(heights)}`);
	await reportsRow.tap();
	await touch.locator(".attachments-panel").getByText("q3.docx").waitFor({ timeout: 10_000 });
	const backBox = (await touch.locator(".attachments-panel .ff-back").boundingBox())!;
	assert(backBox.height >= 44, `on touch the way back takes the tap size: ${backBox.height}`);
	await touch.locator(".attachments-panel .ff-back").tap();
	await reportsRow.waitFor({ timeout: 5_000 });
	const washed = await reportsRow.evaluate((row) => getComputedStyle(row).backgroundColor);
	assert(channels(washed).alpha === 0, `a tapped folder keeps a wash on touch: ${washed}`);
	// At phone width a chat file's day ends its line, clear of the name and of ⋯, and a reason stands under the name.
	const touchRows = touch.locator(".attachments-panel .att-row");
	// Six files from the chat: the four newest above the room's folder, so what the room made there isn't far below, the rest on a press.
	await waitUntil(async () => (await touchRows.count()) === 4, "the four newest of the chat's files stand above the room's folder", 10_000);
	assert((await touch.locator(".attachments-panel .att-section-title").first().innerText()).trim() === ADDED_IN_THE_CHAT, "however many they are, one heading says where they came from");
	await touch.locator(".attachments-panel").getByRole("button", { name: "Show 2 more", exact: true }).tap();
	await waitUntil(async () => (await touchRows.count()) === Object.keys(CHAT_FILES).length + Object.keys(more).length, "the chat's files show as rows on the phone", 10_000);
	const beside = await touchRows.evaluateAll((rows) => rows.map((row) => {
		const [name, when, why] = [row.querySelector(".att-row-name")!.getBoundingClientRect(), row.querySelector(".att-row-when")!.getBoundingClientRect(), row.querySelector(".att-row-why")?.getBoundingClientRect()];
		return { name: row.querySelector(".att-row-name")!.textContent, clear: name.right <= when.left && when.right <= row.querySelector(".att-more")!.getBoundingClientRect().left + 1, whyUnder: why ? why.top >= name.bottom - 1 && Math.round(why.left) === Math.round(name.left) : true };
	}));
	assert(beside.every((row) => row.clear && row.whyUnder), `at phone width the day ends the line, clear of the name and of ⋯, a reason under the name: ${JSON.stringify(beside)}`);
	// A row's ⋯ at the foot of the list: the menu opens upward, whole on screen with room to spare, and the list stays put under the finger.
	const touchList = touch.locator(".attachments-panel .att-grid");
	// A short phone, scrolled until the last chat file stands at its foot, with the folders under it.
	await touch.setViewportSize({ width: 390, height: 560 });
	const lastMore = touchRows.last().locator(".att-more");
	let footRoom = -1;
	// The list may take the new height after the first scroll: a row still under its foot is brought up again.
	await waitUntil(async () => {
		await touchRows.last().evaluate((row) => row.scrollIntoView({ block: "end" }));
		footRoom = await lastMore.evaluate((button) => Math.min(button.closest(".att-grid")!.getBoundingClientRect().bottom, window.innerHeight) - button.getBoundingClientRect().bottom);
		return footRoom >= 0;
	}, "the last row stands in the list", 10_000);
	assert(footRoom < 120, `the last row is at the foot of the list, so the menu has no room under it: ${footRoom}px`);
	const footScroll = await touchList.evaluate((list) => list.scrollTop);
	await lastMore.tap();
	const touchMenu = touch.locator(".attachments-panel .att-row .att-menu");
	await touchMenu.waitFor({ timeout: 5_000 });
	const footPlace = await touchMenu.evaluate((menu) => {
		const list = menu.closest(".att-grid")!;
		const [box, more, room] = [menu.getBoundingClientRect(), menu.parentElement!.querySelector(".att-more")!.getBoundingClientRect(), list.getBoundingClientRect()];
		return { up: box.bottom <= more.top, fits: more.top - Math.max(room.top, 0) >= box.height + 16, top: Math.round(box.top - Math.max(room.top, 0)), spare: Math.round(Math.min(room.bottom, window.innerHeight) - box.bottom), scrollTop: list.scrollTop };
	});
	assert(footPlace.up === footPlace.fits && footPlace.top >= 0 && footPlace.spare >= 8 && (footPlace.up || OPENS_A_COPY.length > 0) && (!footPlace.up || footPlace.scrollTop === footScroll), `at the foot the menu opens upward where it fits, whole on screen, and the list stays put (was ${footScroll}): ${JSON.stringify(footPlace)}`);
	await touch.keyboard.press("Escape");
	// The ⋯ shows only where the system has a file manager to show a file in.
	if (process.platform === "darwin" || process.platform === "win32") {
		const restingMore = await touch.locator(".attachments-panel").getByRole("button", { name: "More for contract.docx" }).evaluate((button) => getComputedStyle(button.parentElement!).opacity);
		assert(restingMore === "1", `on touch a row's ⋯ shows at rest: ${restingMore}`);
		await touch.locator(".attachments-panel").getByRole("button", { name: "More for contract.docx" }).tap();
		const touchItem = touch.locator(".attachments-panel .ff-menu button").first();
		await touchItem.waitFor({ timeout: 5_000 });
		const itemHeight = await touchItem.evaluate((item) => item.getBoundingClientRect().height);
		assert(itemHeight >= 43.5, `on touch the folder menu's items are a finger's 44 px tall: ${itemHeight}`);
	}
	// A folder and nothing added in the chat: the folder's files stand alone, no heading over nothing.
	await openAppHome(touch, baseUrl);
	await touch.locator(".persistent-agent-card").filter({ hasText: QUIET_ROOM }).getByRole("link").click();
	await openRoomPanel(touch, "Files");
	await touch.locator(".attachments-panel").getByText("plan.docx", { exact: true }).waitFor({ timeout: 10_000 });
	const quietHeadings = (await touch.locator(".attachments-panel .att-section-title:visible").evaluateAll((all) => all.map((each) => (each.querySelector(".ff-name") ?? each).textContent!.trim()))).join("|");
	assert(quietHeadings === "quiet", `with nothing from the chat the folder's files stand alone: ${quietHeadings}`);
	await touch.context().close();
	ok(said, "on a touch screen a tapped folder keeps no hover wash, every row and menu item takes the touch size, the way back from a folder too, a chat file's day ends its line, the last row's menu opens upward on screen, and with nothing from the chat the folder's files stand alone");

	// A paired phone: the chat's files alone, and the folder routes never asked.
	const phoneReads: string[] = [];
	const phoneContext = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
	await phoneContext.route("**/api/remote/client-context", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
	const pocket = await phoneContext.newPage();
	pocket.on("request", (request) => { if (new URL(request.url()).pathname.includes("/folder")) phoneReads.push(request.url()); });
	await openAppHome(pocket, baseUrl);
	// On a phone the entry is in the room's top bar.
	await pocket.locator(".persistent-agent-card").filter({ hasText: FOLDER_ROOM }).getByRole("link").click();
	await openRoomPanel(pocket, "Files");
	const pocketPanel = pocket.locator(".attachments-panel");
	await pocketPanel.waitFor({ timeout: 10_000 });
	await pocketPanel.locator(".att-card").filter({ hasText: "tide-notes.md" }).waitFor({ timeout: 10_000 });
	assert((await pocketPanel.locator(".ff-line").count()) === 0 && (await pocketPanel.locator(".att-section-title").count()) === 0, "a paired phone shows the chat's files alone, with no heading");
	assert(phoneReads.length === 0, `a paired phone asked for the folder: ${JSON.stringify(phoneReads)}`);
	// Its head holds the Files, Memory and Browser tabs, as everywhere beside the chat; a count stands in a tab alone, never beside them.
	assert((await pocketPanel.locator(".att-head [role=tab]").allInnerTexts()).map((tab) => tab.trim()).join("|") === "Memory|Files|Browser" && (await pocketPanel.locator(".att-count").count()) === 0, "a paired phone's panel is headed by its tabs");
	ok(said, "a paired phone sees the chat's files alone and never asks for the folder");
	// Undo never outlives the minute the server holds a deleted file: the notice's last moment counts from
	// the Delete, so neither a slow answer to it nor a pointer resting on the notice keeps Undo offered longer.
	{
		await upload(files.roomId, { "slow-reply.md": Buffer.from("held\n").toString("base64") });
		const held = await (await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } })).newPage();
		held.on("pageerror", (caught) => pageErrors.push(caught.message));
		const commits: string[] = [];
		held.on("request", (request) => { if (request.url().includes("/slow-reply.md/delete/commit")) commits.push(request.url()); });
		await openAppHome(held, baseUrl);
		await held.locator(".persistent-agent-card").filter({ hasText: FILE_ROOM }).getByRole("link").click({ timeout: 15_000 });
		await openRoomPanel(held, "Files");
		// At the computer a chat file is a row, and a right click on it opens its menu.
		await held.locator(".att-row").filter({ hasText: "slow-reply" }).click({ button: "right" });
		let answer!: () => void;
		const answered = new Promise<void>((resolve) => { answer = resolve; });
		await held.route("**/slow-reply.md/delete", async (route) => { await answered; await route.continue(); });
		// The page's clock from here on, so time can pass at once.
		await held.clock.install();
		await held.locator(".att-menu").getByRole("menuitem", { name: "Delete" }).click();
		// The answer to the Delete comes 20 seconds late.
		await held.clock.fastForward(20_000);
		answer();
		const undo = held.getByRole("button", { name: "Undo", exact: true });
		await undo.waitFor({ timeout: 10_000 });
		await undo.hover();
		// 25 seconds under the pointer: 45 since the Delete, long past the notice's own 6 seconds, so the pointer holds it.
		await held.clock.runFor(25_000);
		assert((await undo.count()) === 1 && commits.length === 0, "the pointer on the notice keeps Undo offered before its last moment");
		// 6 seconds more: 51 since the Delete, past the notice's last moment and short of the server's minute.
		await held.clock.runFor(6_000);
		await waitUntil(async () => (await undo.count()) === 0 && commits.length === 1, "the notice goes, and the delete is finished, 50 seconds after the Delete", 10_000);
		await held.context().close();
		ok(said, "a Delete answered late, with the pointer resting on its notice, offers Undo no longer than 50 seconds from the Delete");
	}
	// A page that stood still past the notice's last moment, as on a computer that slept, sends no Undo once it wakes:
	// the server may have let the file go, so the delete is finished and the person is told the file can't come back.
	{
		await upload(files.roomId, { "slept.md": Buffer.from("held\n").toString("base64") });
		const slept = await (await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } })).newPage();
		slept.on("pageerror", (caught) => pageErrors.push(caught.message));
		const sent: string[] = [];
		slept.on("request", (request) => { if (/\/slept\.md\/delete\/(undo|commit)$/.test(request.url())) sent.push(request.url().replace(/.*\/delete\//, "")); });
		await openAppHome(slept, baseUrl);
		await slept.locator(".persistent-agent-card").filter({ hasText: FILE_ROOM }).getByRole("link").click({ timeout: 15_000 });
		await openRoomPanel(slept, "Files");
		await slept.locator(".att-row").filter({ hasText: "slept" }).click({ button: "right" });
		await slept.clock.install();
		await slept.locator(".att-menu").getByRole("menuitem", { name: "Delete" }).click();
		const undo = slept.getByRole("button", { name: "Undo", exact: true });
		await undo.waitFor({ timeout: 10_000 });
		// The page's timers stand still, and its clock wakes 51 seconds after the Delete.
		const deletedAt = await slept.evaluate(() => Date.now());
		await slept.clock.pauseAt(deletedAt + 1_000);
		await slept.clock.setSystemTime(deletedAt + 51_000);
		await undo.click();
		await slept.getByText("The file could not be restored.").waitFor({ timeout: 10_000 });
		await waitUntil(async () => sent.length === 1, "the delete is finished", 10_000);
		assert(sent[0] === "commit", `a woken page sends no Undo, got ${JSON.stringify(sent)}`);
		await slept.context().close();
		ok(said, "an Undo pressed after the notice's last moment, on a page that stood still, sends nothing back and says the file can't be restored");
	}

	assert(pageErrors.length === 0, `the page threw: ${pageErrors.join("; ")}`);
	for (const line of said) console.log(line);
	console.log("attachments-panel-ui-smoke: all checks passed");
} catch (caught) {
	error = caught;
	console.error(`attachments-panel-ui-smoke FAILED: ${(caught as Error).message}`);
	for (const line of said) console.error(line);
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser).catch(() => {});
	await stopRoomStateServer(error);
}
