// A chat file opened in the side panel, driven in the page against a real
// server as a person does: a workbook drawn as Excel draws it, a tab each, its
// values in their saved formats and a formula's saved result (row 1); totals
// saved without a result calculated, or shown as their formula (row 1b), and a workbook
// that asks for a full calculation calculated (row 1c); a sheet
// of 100,000 rows cut with one line saying so, "too big" past the server's limits, and the
// server answering while it checks (row 2); a workbook left before its bytes
// come gives up its request (row 2b); a deck slide by slide, Next through
// every slide (row 3); a Word file page by page, its words to select (row
// 3b); a PDF's pages drawn as the person scrolls, with text to select, find
// and zoom, and no frame (row 4); Markdown drawn with its raw HTML as text and
// no picture fetched, a Raw view, and pictures, text and web pages as before
// (row 5), a web page without colours of its own on white (row 5b); old and
// macro kinds in one line beside Download (row 6), and a file
// named as another kind in one line (row 6b); an unreadable workbook in one
// line, with none of its words in the console (row 6k); no console error (row 7); the
// same views at a phone's width (row 8).
// What a file reaches and opens is file-previews-hard-line-smoke.ts's.
// Offline: a synthetic model. Throwaway HOME.
// Run: npm run smokes -- file-previews-ui
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { baseUrl, openRoom, personsNewest, requestJson, requests, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { pdfScannedAsJpeg2000, pdfThatNamesItsMap } from "./pdf-stand-ins.js";
import { RELS, type SlidePart, deckFile, esc, prefixedPackage, rels, sheetCell, slidePicture, slideText, wordFile, wordParagraph, workbookFile, zipOf } from "./office-fixtures.js";
import { closeRoomPanel, openAppHome, openRoomPanel, roomShown, runPageFile, withPanelClosed } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";
import { freePort } from "./smoke-server-process.js";
import { fileMenuItems, flipAsWritten } from "./file-viewer-smoke-parts.js";
import { shownFileName } from "../../web-ui/src/components/file-line.js";
import { CANT_SHOW, CANT_SHOW_KIND, LINK_QUESTION, ONLY_PART, TOO_BIG } from "../../web-ui/src/components/file-previews/file-view-words.js";
import { pageBackground } from "../../web-ui/src/components/file-previews/office/word-protocol.js";
import { PANEL_FILE_DRAG } from "../../web-ui/src/panel-file-drag.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: file-previews-ui-smoke (Chromium not installed)");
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
/** Waits for a state the page reaches, polled, or fails with what was awaited. */
async function waitUntil(check: () => Promise<boolean>, what: string, timeoutMs: number): Promise<void> {
	const until = Date.now() + timeoutMs;
	while (!(await check())) {
		if (Date.now() > until) throw new Error(`waited ${timeoutMs} ms: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

// ── The files ──────────────────────────────────────────────────────────────

const BOLD = 1;
const EURO = 2;
const RED = 3;
const DATE = 4;

/** A budget sheet with a merged bold title, euro amounts, a red fill, a formula whose saved result is not what a run gives, a formula saved with no result, a row and a column saved hidden, and a second tab. */
function richWorkbook(): Promise<Buffer> {
	return workbookFile([
		{
			name: "Budget",
			before: '<cols><col min="4" max="4" width="12" hidden="1" customWidth="1"/></cols>',
			rows: [
				sheetCell("A1", { text: "Invented quarterly budget" }, BOLD),
				["Item", "Amount", "Note"].map((text, at) => sheetCell(`${"ABC"[at]}2`, { text }, BOLD)).join(""),
				sheetCell("A3", { text: "Office rent" }) + sheetCell("B3", { number: 4200 }, EURO) + sheetCell("C3", { text: "fixed" }) + sheetCell("D3", { text: "Secret column" }),
				sheetCell("A4", { text: "Laptops" }) + sheetCell("B4", { number: 3150.5 }, EURO) + sheetCell("C4", { text: "two new" }),
				sheetCell("A5", { text: "Travel" }) + sheetCell("B5", { number: 1890.25 }, EURO) + sheetCell("C5", { text: "over plan" }, RED),
				// The saved result differs from what the formula would give (9,240.75), so a formula run would show.
				sheetCell("A6", { text: "Total" }, BOLD) + sheetCell("B6", { formula: "SUM(B3:B5)", saved: "1234.5" }, EURO),
				{ cells: sheetCell("A7", { text: "Secret row" }), hidden: true },
				sheetCell("A8", { text: "After the hidden row" }) + sheetCell("B8", { formula: "DATE(2026,3,1)", saved: "46082" }, DATE),
				// A formula saved with no result, as a script writes one: the engine calculates it, and that alone must not run the others.
				sheetCell("A9", { formula: `"calcu"&"lated"`, text: true }),
			],
			after: '<mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells>',
		},
		{ name: "People", rows: [sheetCell("A1", { text: "Name" }, BOLD) + sheetCell("B1", { text: "Team" }, BOLD), sheetCell("A2", { text: "Robin" }) + sheetCell("B2", { text: "Design" })] },
	]);
}

/** A workbook as Python's openpyxl saves one: an empty result beside every formula. B5's total reads another sheet, B6 and B7 can't be calculated, B8 is an empty text Excel saved and B9 a number it saved, neither what a run gives. B10 reads a text longer than the panel keeps. */
function totalsWorkbook(): Promise<Buffer> {
	return workbookFile([
		{
			name: "Costs",
			rows: [
				sheetCell("A1", { text: "Rent" }) + sheetCell("B1", { number: 4200 }, EURO),
				sheetCell("A2", { text: "Laptops" }) + sheetCell("B2", { number: 3150.5 }, EURO),
				sheetCell("A3", { text: "Total" }, BOLD) + sheetCell("B3", { formula: "SUM(B1:B2)", saved: "" }, EURO),
				sheetCell("A4", { text: "Average" }) + sheetCell("B4", { formula: "B3/2", saved: "" }, EURO),
				sheetCell("A5", { text: "With travel" }) + sheetCell("B5", { formula: "B3+Travel!A1", saved: "" }, EURO),
				sheetCell("A6", { text: "From our add-in" }) + sheetCell("B6", { formula: 'OURRATE("A&B")', saved: "" }, EURO),
				sheetCell("A7", { text: "With the rate" }) + sheetCell("B7", { formula: "B3*B6", saved: "" }, EURO),
				sheetCell("A8", { text: "Nothing to say" }) + sheetCell("B8", { formula: 'IF(B1>0,"run","")', saved: "", text: true }),
				sheetCell("A9", { text: "As saved" }) + sheetCell("B9", { formula: "SUM(B1:B2)", saved: "1234.5" }, EURO),
				sheetCell("A10", { text: "long note ".repeat(500) }) + sheetCell("B10", { formula: "LEN(A10)", saved: "" }),
			],
		},
		{ name: "Travel", rows: [sheetCell("A1", { number: 100 }, EURO)] },
	]);
}

/** A workbook as Python's xlsxwriter saves one: 0 beside every formula, and the file asks for a full calculation on opening. B5 to B7 can't be calculated; B6 and B7 were saved with a result. */
function zerosWorkbook(): Promise<Buffer> {
	return workbookFile([
		{
			name: "Costs",
			rows: [
				sheetCell("A1", { text: "Rent" }) + sheetCell("B1", { number: 4200 }, EURO),
				sheetCell("A2", { text: "Laptops" }) + sheetCell("B2", { number: 3150.5 }, EURO),
				sheetCell("A3", { text: "Total" }) + sheetCell("B3", { formula: "SUM(B1:B2)", saved: "0" }, EURO),
				sheetCell("A4", { text: "Old total" }) + sheetCell("B4", { formula: "SUM(B1:B2)", saved: "99" }, EURO),
				sheetCell("A5", { text: "Rate" }) + sheetCell("B5", { formula: "OURRATE(1)", saved: "0" }, EURO),
				sheetCell("A6", { text: "Saved rate" }) + sheetCell("B6", { formula: "OURRATE(2)", saved: "1.08" }, EURO),
				sheetCell("A7", { text: "Saved words" }) + sheetCell("B7", { formula: "OURNAME(1)", saved: "Pier & quay", text: true }),
			],
		},
	], { calcFull: true });
}

/** A total over a column past the panel's limit of 1,024. */
function wideWorkbook(): Promise<Buffer> {
	return workbookFile([
		{ name: "Total", rows: [sheetCell("A1", { text: "Total" }) + sheetCell("B1", { formula: "SUM(Wide!A1:AMK1)", saved: "" })] },
		{ name: "Wide", rows: [sheetCell("A1", { number: 1 }) + sheetCell("AMK1", { number: 5 })] },
	]);
}

function stockWorkbook(): Promise<Buffer> {
	const line = (row: number, values: [string, number, number]) => sheetCell(`A${row}`, { text: values[0] }) + sheetCell(`B${row}`, { number: values[1] }) + sheetCell(`C${row}`, { number: values[2] });
	return workbookFile([{ name: "Stock", rows: [["Product", "Count", "Price"].map((text, at) => sheetCell(`${"ABC"[at]}1`, { text })).join(""), line(2, ["Pens", 120, 1.2]), line(3, ["Notebooks", 45, 3.5])] }]);
}

/** 100,000 rows of a number and a name, with the numbers' total saved without a result. */
function bigWorkbook(): Promise<Buffer> {
	const rows = Array.from({ length: 100_000 }, (_, at) => sheetCell(`A${at + 1}`, { number: at + 1 }) + sheetCell(`B${at + 1}`, { text: `Item ${at + 1}` }) + (at === 0 ? sheetCell("C1", { formula: "SUM(A1:A100000)", saved: "" }) : ""));
	return workbookFile([{ name: "Rows", rows }]);
}

/** A workbook of `count` one-cell sheets: past 100 the panel's limit says it is too big. */
function sheetsWorkbook(count: number): Promise<Buffer> {
	return workbookFile(Array.from({ length: count }, (_, at) => ({ name: `Sheet ${at + 1}`, rows: [sheetCell("A1", { text: `Sheet ${at + 1} first cell` })] })));
}

/** A workbook whose one sheet unpacks past the server's limit on one part. */
function overLimitWorkbook(): Promise<Buffer> {
	const line = (number: number) => `<row r="${number}"><c r="A${number}" t="inlineStr"><is><t>${"padding ".repeat(40)}</t></is></c></row>`;
	const rows: string[] = [];
	for (let number = 1, size = 0; size <= 33 * 1024 * 1024; number++) {
		rows.push(line(number));
		size += rows[rows.length - 1]!.length;
	}
	return zipOf({
		"[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
		"_rels/.rels": rels([{ id: "rId1", type: "officeDocument", target: "xl/workbook.xml" }]),
		"xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheets><sheet name="Huge" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": rels([{ id: "rId1", type: "worksheet", target: "worksheets/sheet1.xml" }]),
		"xl/worksheets/sheet1.xml": `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`,
	});
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const EMF = Buffer.concat([Buffer.from([0x01, 0, 0, 0, 0x6c, 0, 0, 0]), Buffer.alloc(100)]);
const SLIDE_TITLES = ["Harbour Lane project", "Picture and drawing", "Results by team", "Next steps"];

/** Four slides of a title and a line; the second holds a PNG and a drawing no browser draws (an EMF). */
function reviewDeck(): Promise<Buffer> {
	return deckFile(SLIDE_TITLES.map((title, at): SlidePart => ({
		shapes: slideText(2, title, [600000, 400000, 10000000, 900000]) + slideText(3, `Line on slide ${at + 1}`, [600000, 1500000, 10000000, 700000])
			+ (at === 1 ? slidePicture(4, "r:embed", "rIdPng", [600000, 2400000, 2000000, 2000000]) + slidePicture(5, "r:embed", "rIdEmf", [3000000, 2400000, 2000000, 2000000]) : ""),
		rels: at === 1 ? [{ id: "rIdPng", type: "image", target: "../media/picture.png" }, { id: "rIdEmf", type: "image", target: "../media/drawing.emf" }] : [],
		media: at === 1 ? { "picture.png": PNG, "drawing.emf": EMF } : {},
	})));
}

/** A letter over two pages. */
function letter(): Promise<Buffer> {
	return wordFile(wordParagraph("Dear neighbour.", '<w:b/><w:sz w:val="32"/>') + Array.from({ length: 70 }, (_, at) => wordParagraph(`Line ${at + 1} of the harbour letter.`)).join(""));
}

/** A letter of about ten pages, its last line on the last. */
function longLetter(): Promise<Buffer> {
	return wordFile(Array.from({ length: 360 }, (_, at) => wordParagraph(`Line ${at + 1} of the long letter.`)).join(""));
}
const LONG_LETTER_LAST = "Line 360 of the long letter.";
/** Long enough that the engine lays out its first pages alone and the rest after. */
function longestLetter(): Promise<Buffer> {
	return wordFile(Array.from({ length: 4000 }, (_, at) => wordParagraph(`Line ${at + 1} of the longest letter.`)).join(""));
}
const LONGEST_LETTER_LAST = "Line 4000 of the longest letter.";

const HEADER_WORDS = "Harbour board header";
/**
 * A landscape page with a header, its section the body's last element, written in Word's Transitional or Strict
 * namespaces: the panel draws both alike.
 */
function sectionedLetter(strict: boolean, quoted = false): Promise<Buffer> {
	const w = strict ? "http://purl.oclc.org/ooxml/wordprocessingml/main" : "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
	const r = strict ? "http://purl.oclc.org/ooxml/officeDocument/relationships" : RELS;
	const paragraph = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
	return zipOf({
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>`,
		"_rels/.rels": rels([{ id: "rId1", type: `${r}/officeDocument`, target: "word/document.xml" }]),
		"word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${w}" xmlns:r="${r}"${strict ? ' w:conformance="strict"' : ""}><w:body>${paragraph("The pier plan, laid out wide.")}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
		// Written as some tools write it: single quotes, spaces around the equals sign.
		"word/_rels/document.xml.rels": quoted ? rels([{ id: "rIdHeader", type: `${r}/header`, target: "header1.xml" }]).replace(/Type="([^"]*)"/g, "Type = '$1'") : rels([{ id: "rIdHeader", type: `${r}/header`, target: "header1.xml" }]),
		"word/header1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${w}" xmlns:r="${r}">${paragraph(HEADER_WORDS)}</w:hdr>`,
	});
}

/** A PDF of the given pages, each a few lines of text. */
function pdfOf(pages: string[][]): Buffer {
	const objects = ["<</Type/Catalog/Pages 2 0 R>>", "", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
	const kids: string[] = [];
	for (const lines of pages) {
		const content = lines.map((line, at) => `BT /F1 18 Tf 60 ${720 - at * 30} Td (${line}) Tj ET`).join("\n");
		objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${objects.length + 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`);
		kids.push(`${objects.length} 0 R`);
		objects.push(`<</Length ${content.length}>>\nstream\n${content}\nendstream`);
	}
	objects[1] = `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${pages.length}>>`;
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

const SURVEY_PAGES = [
	["Harbour survey", "The north pier needs new decking."],
	["Tide tables", "Tide tables follow the decking plan."],
	...Array.from({ length: 28 }, (_, index) => [`Appendix page ${index + 3}`]),
];

const FILE_MARKER = "HARBOUR-PRIVATE-7731";
const OLE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);
const OLD_KINDS = ["minutes.doc", "costs.xls", "deck.ppt", "macros.xlsm", "flow.drawio"];

const FILES: Record<string, () => Buffer | Promise<Buffer>> = {
	"budget.xlsx": richWorkbook,
	"totals.xlsx": totalsWorkbook,
	"zeros.xlsx": zerosWorkbook,
	"wide.xlsx": wideWorkbook,
	"stock.xlsx": stockWorkbook,
	"prefixed.xlsx": async () => prefixedPackage(await stockWorkbook()),
	"rows.xlsx": bigWorkbook,
	"huge.xlsx": overLimitWorkbook,
	"sheets-100.xlsx": () => sheetsWorkbook(100),
	"sheets-101.xlsx": () => sheetsWorkbook(101),
	"slides-501.pptx": () => deckFile(Array.from({ length: 501 }, (_, at) => ({ shapes: slideText(2, `Slide ${at + 1}`, [600000, 400000, 10000000, 900000]) }))),
	"review.pptx": reviewDeck,
	"letter.docx": letter,
	"long-letter.docx": longLetter,
	"longest-letter.docx": longestLetter,
	"wide.docx": () => sectionedLetter(false),
	"wide-strict.docx": () => sectionedLetter(true),
	"wide-strict-quoted.docx": () => sectionedLetter(true, true),
	// One cell links to an address, the next to a place on another sheet.
	"links.xlsx": () => workbookFile([
		{
			name: "Links",
			rows: [sheetCell("A1", { text: "The pier plan" }), sheetCell("A2", { text: "To the people" })],
			after: '<hyperlinks><hyperlink ref="A1" r:id="rIdPlan"/><hyperlink ref="A2" location="People!B2"/></hyperlinks>',
			rels: [{ id: "rIdPlan", type: "hyperlink", target: "https://example.com/pier-plan", external: true }],
		},
		{ name: "People", rows: ["", sheetCell("B2", { text: "Robin" })] },
	]),
	// A file's own words in its XML declaration, where the decoder's error repeats them.
	"declared.docx": () => wordFile(wordParagraph("Dear neighbour."), [], {}, `<?xml version="1.0" encoding="${FILE_MARKER}"?>`),
	"survey.pdf": () => pdfOf(SURVEY_PAGES),
	"scan.pdf": pdfScannedAsJpeg2000,
	"map.pdf": pdfThatNamesItsMap,
	"notes.md": () => Buffer.from(`# Harbour notes\n\nThe **north pier** needs work, as [the plan](https://example.com/plan) says.[^1]\n\nCosts are <b>Budget</b> lines.\n\n<div>Totals</div>\n\n| Pier | State |\n| --- | --- |\n| North | poor |\n\n![outside picture](https://example.com/pier.png)\n\n<img src=\"https://example.com/raw.png\">\n\n- one\n- two\n\n${"A line of the notes.\n\n".repeat(60)}[^1]: The May survey.\n`),
	"photo.png": () => PNG,
	"drawing.svg": () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#1F4E79"/></svg>'),
	"tides.txt": () => Buffer.from("High water at six.\n"),
	"piers.csv": () => Buffer.from('Pier,Cost; net\r\n"North, old","1,200"\r\n<b>South</b>,90\r\n'),
	// As Excel on Windows saves a CSV.
	"werften.csv": () => Buffer.from("Werft;Ort\r\nM\xfcller & S\xf6hne;K\xf6ln\r\n", "latin1"),
	"wide.csv": () => Buffer.from(`${Array.from({ length: 100 }, () => Array.from({ length: 4_000 }, () => 7).join(",")).join("\n")}\n`),
	"report.py": () => Buffer.from("print('hello')\n# <b>done</b>\n"),
	"app.ts": () => Buffer.from("export const a: number = 1;\n"),
	"config.yaml": () => Buffer.from("name: room\n"),
	"piers.json": () => Buffer.from('{"north": "poor"}\n'),
	"site.html": () => Buffer.from("<!doctype html><h1>Site</h1>"),
	"minutes.doc": () => OLE,
	"costs.xls": () => OLE,
	"deck.ppt": () => OLE,
	"macros.xlsm": () => zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/vbaProject.bin": Buffer.alloc(16) }),
	"flow.drawio": () => Buffer.from("<mxfile><diagram>x</diagram></mxfile>"),
	// A workbook and a deck under each other's name: the name picks the view, the content the worker's reading.
	"budget-named-as-deck.pptx": richWorkbook,
	"review-named-as-sheet.xlsx": reviewDeck,
	// A sheet whose own declaration names an encoding no browser knows: words the file chose, which no log may carry.
	"marked.xlsx": async () => {
		const { default: JSZip } = await import("jszip");
		const zip = await JSZip.loadAsync(await stockWorkbook());
		const sheet = (await zip.file("xl/worksheets/sheet1.xml")!.async("string")).replace(/^<\?xml[^?]*\?>/, `<?xml version="1.0" encoding="${FILE_MARKER}"?>`);
		return zip.file("xl/worksheets/sheet1.xml", sheet).generateAsync({ type: "nodebuffer" });
	},
};

// ── The page ───────────────────────────────────────────────────────────────

async function enterRoom(page: Page, room: string): Promise<void> {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
	await roomShown(page);
}

/** A chat file's row or card. Past twelve files the older ones stand behind a button. */
async function listed(page: Page, name: string): Promise<Locator> {
	const row = page.locator(".attachments-panel").getByTitle(`Open ${name}`, { exact: true }), older = page.locator(".attachments-panel .att-all");
	await row.or(older).first().waitFor({ timeout: 10_000 });
	if (!(await row.count())) await older.click();
	return row;
}

async function openFile(page: Page, name: string): Promise<Locator> {
	const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
	// The list already showing (a file closed by Back to Files) stays; the entry would close it.
	else if (!(await page.locator(".attachments-panel").isVisible())) await openRoomPanel(page, "Files");
	await (await listed(page, name)).click();
	await viewer.waitFor({ timeout: 10_000 });
	await viewer.locator(`.artifact-viewer-template[title="${name}"]`).waitFor({ timeout: 5_000 });
	if (name.endsWith(".html")) await runPageFile(page);
	return viewer;
}

/** How many sampled pixels of a canvas carry ink (neither clear nor near white): a drawn page or sheet has some. */
const inkOf = (canvas: Locator) => canvas.evaluate(async (element: HTMLCanvasElement) => {
	if (!element.width || !element.height) return 0;
	const bitmap = await createImageBitmap(element);
	const copy = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
	copy.drawImage(bitmap, 0, 0);
	const { data } = copy.getImageData(0, 0, bitmap.width, bitmap.height);
	let ink = 0;
	for (let at = 0; at < data.length; at += 16) if (data[at + 3]! > 0 && (data[at]! < 230 || data[at + 1]! < 230 || data[at + 2]! < 230)) ink++;
	return ink;
});

/** The words of each cell the sheet's grid gives a screen reader, by its address (A1, B6 and so on), the first part of its name. */
const gridCells = (viewer: Locator) => viewer.getByRole("gridcell").evaluateAll((cells) => Object.fromEntries(cells.map((cell) => [(cell.getAttribute("aria-label") ?? "").split(", ")[0], cell.textContent ?? ""])));
/** A cell as a screen reader names it: its address, then its words if it has any. */
const cellNamed = (ref: string) => new RegExp(`^${ref}(, |$)`);

/** Waits until the open sheet's grid gives the named cell, and returns every cell then. */
async function cellsOnceShown(viewer: Locator, ref: string): Promise<Record<string, string>> {
	await viewer.getByRole("gridcell", { name: cellNamed(ref) }).waitFor({ state: "attached", timeout: 20_000 });
	return gridCells(viewer);
}

/** The longest gap between the server's answers to /healthz while `work` runs. */
async function longestGapWhile<T>(work: Promise<T>): Promise<{ result: T; gapMs: number }> {
	let done = false;
	const finished = work.finally(() => {
		done = true;
	});
	let last = performance.now();
	let gapMs = 0;
	while (!done) {
		await fetch(`${baseUrl}/healthz`);
		const now = performance.now();
		gapMs = Math.max(gapMs, now - last);
		last = now;
	}
	return { result: await finished, gapMs };
}

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	console.log("file previews ui smoke");
	await startRoomStateServer();
	const { roomId } = await openRoom("Harbour Files");
	for (const [name, make] of Object.entries(FILES)) {
		const bytes = await make();
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: bytes.toString("base64") }) });
		assert(added.status === 200 && added.body.name === name, `${name} is added: ${added.status} ${JSON.stringify(added.body).slice(0, 300)}`);
	}
	const view = (name: string) => requestJson(`/api/persistent-agents/${roomId}/files/${encodeURIComponent(name)}/view`);
	browser = withPanelClosed(await chromium.launch());
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const consoleErrors: string[] = [];
	const consoleLines: string[] = [];
	page.on("console", (message) => {
		consoleLines.push(message.text());
		if (message.type() === "error") consoleErrors.push(message.text());
	});
	await enterRoom(page, "Harbour Files");

	await row("1 a workbook drawn as Excel draws it, a tab each: its values in their saved formats, a formula's saved result never a run, one saved with no result calculated, a row and a column saved hidden left out; a plain list with no tab for its one sheet, also when its package is written with namespace prefixes", async () => {
		const viewer = await openFile(page, "budget.xlsx");
		const cells = await cellsOnceShown(viewer, "B6");
		const tabs = await viewer.getByRole("tab").allInnerTexts();
		assert(JSON.stringify(tabs) === JSON.stringify(["Budget", "People"]), `the tabs: ${JSON.stringify(tabs)}`);
		await waitUntil(async () => (await inkOf(viewer.locator("[role=grid] canvas"))) > 0, "the sheet is drawn", 10_000);
		const shown = Object.values(cells).join(" | ");
		for (const [ref, text] of Object.entries({ A1: "Invented quarterly budget", A3: "Office rent", B3: "€ 4,200.00", B4: "€ 3,150.50", C5: "over plan", A8: "After the hidden row", B8: "1 Mar 2026", A9: "calculated" })) {
			assert(cells[ref] === text, `${ref} shows ${JSON.stringify(text)} as saved: ${JSON.stringify(cells[ref])}`);
		}
		assert(cells.B6 === "€ 1,234.50" && !shown.includes("9,240.75"), `the formula shows its saved result, never a run: ${JSON.stringify(cells.B6)}`);
		assert(!shown.includes("Secret row") && !shown.includes("Secret column"), `a row and a column saved hidden stay hidden: ${shown}`);
		await viewer.getByRole("tab", { name: "People" }).click();
		await viewer.getByRole("grid", { name: "People" }).waitFor({ timeout: 10_000 });
		const people = await cellsOnceShown(viewer, "A2");
		assert(people.A2 === "Robin" && (await viewer.getByRole("tab", { name: "People" }).getAttribute("aria-selected")) === "true", `the People tab, marked: ${JSON.stringify(people)}`);
		const stock = await openFile(page, "stock.xlsx");
		const stockCells = await cellsOnceShown(stock, "C2");
		assert(stockCells.A3 === "Notebooks" && stockCells.C2 === "1.2" && (await stock.getByRole("tab").count()) === 0, `a plain list shows as it is, with no tab for its one sheet: ${JSON.stringify(stockCells)}`);
		// The same list with its package's content types and relationships written with namespace prefixes.
		const prefixed = await openFile(page, "prefixed.xlsx");
		const prefixedCells = await cellsOnceShown(prefixed, "C2");
		assert(prefixedCells.A3 === "Notebooks" && prefixedCells.C2 === "1.2", `a package written with prefixes shows as it is: ${JSON.stringify(prefixedCells)}`);
	});

	await row("1b formulas saved with an empty result show what they come to; one that can't be calculated, or whose cells were left out, shows the formula; an empty text and a result Excel saved stay as saved", async () => {
		const cells = await cellsOnceShown(await openFile(page, "totals.xlsx"), "B10");
		for (const [ref, text] of Object.entries({ B3: "€ 7,350.50", B4: "€ 3,675.25", B5: "€ 7,450.50", B6: '=OURRATE("A&B")', B7: "=B3*B6", B8: "", B9: "€ 1,234.50", B10: "=LEN(A10)" })) {
			assert((cells[ref] ?? "") === text, `${ref} shows ${JSON.stringify(text)}: ${JSON.stringify(cells[ref])}`);
		}
		assert(cells.A10?.startsWith("long note long note") && cells.A10.length === 4096, `a long text shows its first part: ${cells.A10?.length}`);
		const wide = await openFile(page, "wide.xlsx");
		const wideCells = await cellsOnceShown(wide, "B1");
		assert(wideCells.B1 === "=SUM(Wide!A1:AMK1)", `a total over cells left out shows its formula, not a wrong total: ${JSON.stringify(wideCells.B1)}`);
		assert((await wide.getByRole("status").allInnerTexts()).includes(ONLY_PART), "and one line says only part is shown");
	});

	await row("1c a workbook that asks for a full calculation on opening is calculated, whatever results it saved; one that can't be calculated shows its saved result, or the formula where that is 0", async () => {
		const cells = await cellsOnceShown(await openFile(page, "zeros.xlsx"), "B7");
		for (const [ref, text] of Object.entries({ B3: "€ 7,350.50", B4: "€ 7,350.50", B5: "=OURRATE(1)", B6: "€ 1.08", B7: "Pier & quay" })) {
			assert(cells[ref] === text, `${ref} shows ${JSON.stringify(text)}: ${JSON.stringify(cells[ref])}`);
		}
	});

	await row("2 a sheet of 100,000 rows opens on its first rows, past the panel's limits with one line saying only part is shown, and the server keeps answering while it checks the file; a workbook with a part past the server's limits, or with more than 100 sheets, and a deck over 500 slides say they are too big, beside Download; 100 sheets show", async () => {
		const started = performance.now();
		const { result: rows, gapMs } = await longestGapWhile(view("rows.xlsx"));
		const readMs = Math.round(performance.now() - started);
		assert(rows.status === 200, `the big sheet's view answered ${rows.status}`);
		assert(gapMs < 200, `the server's longest gap while it checked: ${Math.round(gapMs)} ms`);
		console.log(`       100,000 rows: checked and sent in ${readMs} ms, the server's longest gap ${Math.round(gapMs)} ms`);
		const { result: huge, gapMs: hugeGapMs } = await longestGapWhile(view("huge.xlsx"));
		assert(huge.status === 413, `a workbook over the limits answered ${huge.status}`);
		assert(hugeGapMs < 200, `the server's longest gap while it refused: ${Math.round(hugeGapMs)} ms`);
		let viewer = await openFile(page, "rows.xlsx");
		const first = await cellsOnceShown(viewer, "B1");
		assert(first.B1 === "Item 1", `the first row: ${JSON.stringify(first.B1)}`);
		assert(first.C1 === "=SUM(A1:A100000)", `a total whose rows were left out shows its formula, not a wrong total: ${JSON.stringify(first.C1)}`);
		// Past the panel's budget of words a sheet is cut, and one line says so.
		await waitUntil(async () => (await inkOf(viewer.locator("[role=grid] canvas"))) > 0, "the big sheet is drawn", 10_000);
		const notes = await viewer.getByRole("status").allInnerTexts();
		assert(notes.includes(ONLY_PART), `one line says only part is shown: ${JSON.stringify(notes)}`);
		viewer = await openFile(page, "huge.xlsx");
		await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
		assert((await viewer.getByRole("alert").innerText()) === TOO_BIG, "huge.xlsx says it is too big");
		assert((await fileMenuItems(viewer)).includes("Download"), "huge.xlsx keeps Download");
		viewer = await openFile(page, "sheets-100.xlsx");
		const hundred = await cellsOnceShown(viewer, "A1");
		assert(hundred.A1 === "Sheet 1 first cell" && (await viewer.getByRole("tab").count()) === 100, `100 sheets show, a tab each: ${JSON.stringify(hundred.A1)}`);
		viewer = await openFile(page, "sheets-101.xlsx");
		await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
		assert((await viewer.getByRole("alert").innerText()) === TOO_BIG, "a workbook of 101 sheets says it is too big");
		assert((await fileMenuItems(viewer)).includes("Download"), "a workbook of 101 sheets keeps Download");
		viewer = await openFile(page, "slides-501.pptx");
		await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
		assert((await viewer.getByRole("alert").innerText()) === TOO_BIG, "a deck of 501 slides says it is too big");
		assert((await fileMenuItems(viewer)).includes("Download"), "a deck of 501 slides keeps Download");
	});

	await row("2b a workbook left before its bytes come gives up its request, whether the person opens another file or closes the panel", async () => {
		// The request is held at the page's edge, so the person always leaves before the answer.
		const held = "**/files/rows.xlsx/view";
		const leaveWhileHeld = async (leave: () => Promise<void>): Promise<string | null> => {
			let release = () => {};
			const released = new Promise<void>((resolve) => { release = resolve; });
			await page.route(held, async (route) => {
				await released;
				await route.continue().catch(() => undefined);
			});
			const cancelled = page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/files/rows.xlsx/view"), timeout: 5_000 }).then((request) => request.failure()?.errorText ?? "", () => null);
			await openFile(page, "rows.xlsx");
			await leave();
			const failure = await cancelled;
			release();
			await page.unroute(held);
			return failure;
		};
		let viewer: Locator | undefined;
		const switched = await leaveWhileHeld(async () => { viewer = await openFile(page, "budget.xlsx"); });
		assert(switched !== null && /ABORTED/.test(switched), `the request of a workbook left for another file: ${switched ?? "still open after 5 s"}`);
		await viewer!.getByRole("tab", { name: "Budget" }).waitFor({ timeout: 15_000 });
		const closed = await leaveWhileHeld(() => page.getByRole("button", { name: "Close file viewer" }).click());
		assert(closed !== null && /ABORTED/.test(closed), `the request of a workbook whose panel closed: ${closed ?? "still open after 5 s"}`);
	});

	await row("3 a deck drawn slide by slide, Next going through every slide, the second to last included, and stopping at the last; a slide with a drawing no browser draws still draws", async () => {
		const viewer = await openFile(page, "review.pptx");
		const counter = viewer.getByText(/^Slide \d+ of \d+$/);
		await counter.waitFor({ timeout: 20_000 });
		const next = viewer.getByRole("button", { name: "Next slide" });
		// Where a slide sits in the list's view: its top, and the bottom of the slide before it, from the view's top edge.
		const placeOf = (number: number) => viewer.evaluate((root, at) => {
			// No named function in here: the smokes' runner names it with a helper the page doesn't have.
			const view = root.querySelector("[data-office-pages]")!.getBoundingClientRect();
			const chosen = root.querySelector(`[role=group][aria-label="Slide ${at}"]`)!.getBoundingClientRect();
			const before = at > 1 ? root.querySelector(`[role=group][aria-label="Slide ${at - 1}"]`)!.getBoundingClientRect() : null;
			return { top: Math.round(chosen.top - view.top), before: before ? Math.round(before.bottom - view.top) : null };
		}, number);
		const seen: string[] = [await counter.innerText()];
		const places: string[] = [];
		for (let step = 1; step < SLIDE_TITLES.length; step++) {
			// Next greyed out early means it skipped a slide on the way.
			if (await next.isDisabled()) break;
			await next.click();
			await counter.filter({ hasText: `Slide ${step + 1} of ` }).waitFor({ timeout: 5_000 }).catch(() => undefined);
			seen.push(await counter.innerText());
			// Next shows the slide it names at the top of the view, the one before wholly gone, the last slide too.
			const landed = await waitUntil(async () => {
				const place = await placeOf(step + 1);
				return place.top >= 0 && place.top <= 24 && place.before !== null && place.before <= 0;
			}, `slide ${step + 1} at the top`, 3_000).then(() => true, () => false);
			if (!landed) places.push(`slide ${step + 1}: ${JSON.stringify(await placeOf(step + 1))}`);
		}
		assert(JSON.stringify(seen) === JSON.stringify(SLIDE_TITLES.map((_, at) => `Slide ${at + 1} of ${SLIDE_TITLES.length}`)), `Next went: ${JSON.stringify(seen)}`);
		assert(places.length === 0, `Next left a slide out of place (top and the slide before's bottom, from the view's top): ${places.join("; ")}`);
		assert(await next.isDisabled(), "Next stops at the last slide");
		for (let number = 1; number <= SLIDE_TITLES.length; number++) {
			const slide = viewer.getByRole("group", { name: `Slide ${number}`, exact: true });
			await slide.scrollIntoViewIfNeeded();
			await waitUntil(async () => (await inkOf(slide.locator("canvas"))) > 0, `slide ${number} is drawn`, 10_000);
		}
		assert((await viewer.getByText("This slide could not be drawn.").count()) === 0, "every slide draws");
	});

	await row("3b a Word file drawn page by page, its words there to select", async () => {
		const viewer = await openFile(page, "letter.docx");
		const first = viewer.getByRole("group", { name: "Page 1", exact: true });
		await first.waitFor({ timeout: 20_000 });
		await waitUntil(async () => (await inkOf(first.locator("canvas"))) > 0, "page 1 is drawn", 10_000);
		await waitUntil(async () => (await viewer.getByRole("group", { name: "Page 2", exact: true }).count()) === 1, "the letter has a second page", 10_000);
		const words = first.locator("span", { hasText: "Dear neighbour." });
		await words.waitFor({ timeout: 10_000 });
		await words.click({ clickCount: 3 });
		const selected = await page.evaluate(() => String(window.getSelection()));
		assert(selected.includes("Dear neighbour."), `the words select: ${JSON.stringify(selected)}`);
	});

	await row("3d Select All, then Copy, in a Word file takes every page's words, the pages not yet drawn included", async () => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
		const viewer = await openFile(page, "long-letter.docx");
		const first = viewer.getByRole("group", { name: "Page 1", exact: true });
		await first.locator("span", { hasText: "Line 1 of the long letter." }).waitFor({ timeout: 20_000 });
		const pages = await viewer.getByRole("group", { name: /^Page \d+$/ }).count();
		assert(pages >= 6, `the long letter runs to its pages: ${pages}`);
		assert((await viewer.locator("span", { hasText: LONG_LETTER_LAST }).count()) === 0, "the last page's words are not drawn yet");
		await page.evaluate(() => navigator.clipboard.writeText(""));
		await first.locator("span", { hasText: "Line 1 of the long letter." }).click();
		await page.keyboard.press("ControlOrMeta+KeyA");
		await page.keyboard.press("ControlOrMeta+KeyC");
		let copied = "";
		await waitUntil(async () => (copied = await page.evaluate(() => navigator.clipboard.readText())).includes(LONG_LETTER_LAST), "the copy holds the last page's words", 10_000).catch(() => { throw new Error(`the copy holds the last page's words: copied ${copied.length} characters, ending ${JSON.stringify(copied.slice(-60))}`); });
		assert(copied.startsWith("Line 1 of the long letter.") && copied.includes("Line 180 of the long letter."), `the copy holds every page in order: ${JSON.stringify(copied.slice(0, 60))}`);
	});

	await row("3f Select All while a long Word file is still laid out copies every page once its layout ends", async () => {
		// The engine's layout calls are held in the page, so its first pages show and the rest wait.
		await page.evaluate(`(() => {
			const held = (window.__layoutHeld = []);
			window.__posted = [];
			window.__holdLayout = true;
			const post = MessagePort.prototype.postMessage;
			window.__postMessage = post;
			MessagePort.prototype.postMessage = function (message, ...rest) {
				window.__posted.push(message && (message.method || Object.keys(message).join("+")));
				if (window.__holdLayout && message && message.method === "layout") { held.push(() => post.call(this, message, ...rest)); return; }
				return post.call(this, message, ...rest);
			};
		})()`);
		try {
			const viewer = await openFile(page, "longest-letter.docx");
			const first = viewer.getByRole("group", { name: "Page 1", exact: true });
			await first.locator("span", { hasText: "Line 1 of the longest letter." }).waitFor({ timeout: 20_000 });
			await waitUntil(async () => (await page.evaluate("window.__layoutHeld.length")) as number > 0, "the layout waits", 10_000).catch(async (error) => { throw new Error(`${(error as Error).message}; posted ${JSON.stringify(await page.evaluate("window.__posted"))}`); });
			await page.evaluate(() => navigator.clipboard.writeText(""));
			await first.locator("span", { hasText: "Line 1 of the longest letter." }).click();
			await page.keyboard.press("ControlOrMeta+KeyA");
			await page.keyboard.press("ControlOrMeta+KeyC");
			await page.evaluate("window.__holdLayout = false; window.__layoutHeld.splice(0).forEach((send) => send())");
			let copied = "";
			await waitUntil(async () => (copied = await page.evaluate(() => navigator.clipboard.readText())).includes(LONGEST_LETTER_LAST), "the copy holds the last page's words", 30_000).catch(() => { throw new Error(`the copy holds the last page's words: copied ${copied.length} characters, ending ${JSON.stringify(copied.slice(-60))}`); });
		} finally {
			await page.evaluate("window.__holdLayout = false; MessagePort.prototype.postMessage = window.__postMessage; window.__layoutHeld.splice(0).forEach((send) => send())");
		}
	});

	await row("3g Select All and Copy in a Word file still laid out, then closed before its layout ends, leaves the copy as it was", async () => {
		await page.evaluate(`(() => {
			const held = (window.__layoutHeld = []);
			window.__holdLayout = true;
			const post = MessagePort.prototype.postMessage;
			window.__postMessage = post;
			MessagePort.prototype.postMessage = function (message, ...rest) {
				if (window.__holdLayout && message && message.method === "layout") { held.push(() => post.call(this, message, ...rest)); return; }
				return post.call(this, message, ...rest);
			};
			// Every later write to the clipboard, so one after the file closed shows.
			window.__clipboardWrites = [];
			const write = navigator.clipboard.writeText.bind(navigator.clipboard);
			navigator.clipboard.writeText = (text) => { window.__clipboardWrites.push(text); return write(text); };
		})()`);
		try {
			const viewer = await openFile(page, "longest-letter.docx");
			const first = viewer.getByRole("group", { name: "Page 1", exact: true });
			await first.locator("span", { hasText: "Line 1 of the longest letter." }).waitFor({ timeout: 20_000 });
			await waitUntil(async () => (await page.evaluate("window.__layoutHeld.length")) as number > 0, "the layout waits", 10_000);
			await page.evaluate(() => navigator.clipboard.writeText(""));
			await page.evaluate("window.__clipboardWrites = []");
			await first.locator("span", { hasText: "Line 1 of the longest letter." }).click();
			await page.keyboard.press("ControlOrMeta+KeyA");
			await page.keyboard.press("ControlOrMeta+KeyC");
			let copied = "";
			await waitUntil(async () => (copied = await page.evaluate(() => navigator.clipboard.readText())).includes("Line 1 of the longest letter."), "the copy holds what is selected", 10_000);
			await viewer.getByRole("button", { name: "Back to Files" }).click();
			await page.evaluate("window.__holdLayout = false; window.__layoutHeld.splice(0).forEach((send) => send())");
			// Nothing to wait for when nothing is written: a second is the bound a write after closing comes within.
			await new Promise((resolve) => setTimeout(resolve, 1_000));
			const writes = (await page.evaluate("window.__clipboardWrites")) as string[];
			const now = await page.evaluate(() => navigator.clipboard.readText());
			assert(writes.length === 0 && now === copied, `the copy stays as it was after the file closed: ${writes.length} writes (${JSON.stringify(writes.map((one) => one.slice(0, 40)))}), now ${now.length} characters`);
		} finally {
			await page.evaluate("window.__holdLayout = false; MessagePort.prototype.postMessage = window.__postMessage; window.__layoutHeld.splice(0).forEach((send) => send())");
		}
	});

	await row("3e a Word file's last section keeps its page size and header, written in Word's Transitional namespace or its Strict one", async () => {
		for (const name of ["wide.docx", "wide-strict.docx", "wide-strict-quoted.docx"]) {
			const viewer = await openFile(page, name);
			const first = viewer.getByRole("group", { name: "Page 1", exact: true });
			await first.locator("span", { hasText: "The pier plan, laid out wide." }).waitFor({ timeout: 20_000 });
			const box = (await first.boundingBox())!;
			assert(box.width > box.height, `${name}'s page is landscape: ${Math.round(box.width)} by ${Math.round(box.height)}`);
			await first.locator("span", { hasText: HEADER_WORDS }).waitFor({ timeout: 5_000 }).catch(() => { throw new Error(`${name}'s header shows`); });
		}
	});

	await row("4 a PDF's pages drawn by pdf.js as the person scrolls, with text to select, find (next and back) and zoom; no frame", async () => {
		// pdf.js's styles stay inside the PDF view: the app's own sidebar looks the same before and after.
		const sidebarLook = () => page.locator("aside.sidebar").evaluate((sidebar) => {
			const style = getComputedStyle(sidebar);
			return `${style.borderTopWidth} ${style.borderTopLeftRadius} ${Math.round(sidebar.getBoundingClientRect().width)} ${getComputedStyle(document.documentElement).colorScheme}`;
		});
		const sidebarBefore = await sidebarLook();
		const viewer = await openFile(page, "survey.pdf");
		const firstPage = viewer.locator('.pdfViewer .page[data-page-number="1"]');
		await firstPage.locator("canvas").waitFor({ timeout: 20_000 });
		assert((await viewer.locator("iframe").count()) === 0, "no frame");
		assert((await sidebarLook()) === sidebarBefore, `opening a PDF changed the sidebar: ${sidebarBefore} -> ${await sidebarLook()}`);
		assert((await viewer.locator(".pdfViewer .page").count()) === SURVEY_PAGES.length, "a place for every page");
		const lastPage = viewer.locator(`.pdfViewer .page[data-page-number="${SURVEY_PAGES.length}"]`);
		assert((await lastPage.locator("canvas").count()) === 0, "the last page waits until it is near");
		const span = firstPage.locator(".textLayer span", { hasText: "The north pier needs new decking." });
		await span.waitFor({ timeout: 10_000 });
		// The drawn page and its text are one size, so a selection or a find mark sits on its words.
		const sizes = await firstPage.evaluate((pageBox) => [pageBox.querySelector("canvas")!.getBoundingClientRect().width, pageBox.querySelector(".textLayer")!.getBoundingClientRect().width].map(Math.round));
		assert(Math.abs(sizes[0]! - sizes[1]!) <= 1, `the drawn page is ${sizes[0]} px wide and its text ${sizes[1]} px`);
		// pdf.js measures text on a canvas it puts on the body, outside the view's styles: it stays hidden.
		const measuring = await page.evaluate(() => [...document.querySelectorAll("body > canvas.hiddenCanvasElement")].map((canvas) => getComputedStyle(canvas).display));
		assert(measuring.length > 0 && measuring.every((display) => display === "none"), `pdf.js's measuring canvas is hidden: ${JSON.stringify(measuring)}`);
		// Three clicks select the line, as in a document.
		await span.click({ clickCount: 3 });
		const selected = await page.evaluate(() => String(window.getSelection()));
		assert(selected.includes("north pier needs new decking"), `the text selects: ${JSON.stringify(selected)}`);
		await viewer.getByRole("button", { name: "Find in this document" }).click();
		const find = viewer.getByRole("searchbox", { name: "Find in this document" });
		const count = viewer.locator(".file-pdf-find-count");
		await find.fill("decking");
		await find.press("Enter");
		await count.filter({ hasText: "1 of 2" }).waitFor({ timeout: 10_000 });
		await find.press("Enter");
		await count.filter({ hasText: "2 of 2" }).waitFor({ timeout: 5_000 });
		await find.press("Shift+Enter");
		await count.filter({ hasText: "1 of 2" }).waitFor({ timeout: 5_000 });
		await find.fill("lighthouse");
		await find.press("Enter");
		await count.filter({ hasText: "No matches" }).waitFor({ timeout: 5_000 });
		await find.press("Escape");
		await viewer.getByRole("button", { name: "Find in this document" }).waitFor({ timeout: 5_000 });
		assert(await viewer.isVisible() && (await find.count()) === 0, "Escape closes the find line, not the file");
		const width = () => firstPage.evaluate((each) => each.getBoundingClientRect().width);
		const fitted = await width();
		await viewer.getByRole("button", { name: "Zoom in" }).click();
		await page.waitForFunction((before) => (document.querySelector('.pdfViewer .page[data-page-number="1"]')?.getBoundingClientRect().width ?? 0) > before + 10, fitted);
		await viewer.getByRole("button", { name: "Fit", exact: true }).click();
		await page.waitForFunction((before) => Math.abs((document.querySelector('.pdfViewer .page[data-page-number="1"]')?.getBoundingClientRect().width ?? 0) - before) < 2, fitted);
		await viewer.locator(".file-pdf-scroll").evaluate((scroller) => scroller.scrollTo({ top: scroller.scrollHeight }));
		await lastPage.locator("canvas").waitFor({ timeout: 10_000 });
	});

	await row("4b a PDF that leaves its reader a part shows whole: a page scanned as JPEG 2000, and words only a named character map can read", async () => {
		const scan = await openFile(page, "scan.pdf");
		const canvas = scan.locator('.pdfViewer .page[data-page-number="1"] canvas');
		await canvas.waitFor({ timeout: 20_000 });
		const dark = () => canvas.evaluate((element) => {
			const { width, height } = element as HTMLCanvasElement, context = (element as HTMLCanvasElement).getContext("2d")!;
			return [0.25, 0.75].map((across) => 255 - context.getImageData(Math.floor(width * across), Math.floor(height / 2), 1, 1).data[0]!);
		});
		let sides = await dark();
		for (let tries = 0; tries < 50 && sides[0]! < 150; tries++) {
			await page.waitForTimeout(200);
			sides = await dark();
		}
		assert(sides[0]! > 150 && sides[1]! < 60, `the scanned page is drawn, dark on its left half only: ${sides.join(" and ")}`);
		const map = await openFile(page, "map.pdf");
		await map.locator(".textLayer span", { hasText: "中文" }).waitFor({ timeout: 20_000 }).catch(() => { throw new Error("the words behind the character map show"); });
	});

	await row("5 Markdown drawn, its raw HTML as text and no picture fetched, the picture's address shown, with the file as written behind ⋯; pictures and SVG as pictures; a CSV file as a table, code with its lines, plain text as words; a web page in its sealed frame", async () => {
		const pictureAsks: string[] = [];
		page.on("request", (request) => {
			if (request.url().startsWith("https://example.com/")) pictureAsks.push(request.url());
		});
		const viewer = await openFile(page, "notes.md");
		const drawn = viewer.locator(".file-markdown-page");
		await drawn.locator("h1", { hasText: "Harbour notes" }).waitFor({ timeout: 10_000 });
		assert((await drawn.locator("strong", { hasText: "north pier" }).count()) === 1 && (await drawn.getByRole("cell", { name: "poor" }).count()) === 1 && (await drawn.locator("ul > li").count()) === 2, "headings, bold, a table and a list are drawn");
		const words = await drawn.innerText();
		assert((await drawn.locator("img").count()) === 0 && words.includes("https://example.com/pier.png") && words.includes('<img src="https://example.com/raw.png">') && words.includes("<b>Budget</b>") && words.includes("<div>Totals</div>"), `no picture, its address and the raw HTML as text: ${words}`);
		// A footnote and its return arrow move inside the file, with no address.
		const inView = (target: Locator) => target.evaluate((element) => {
			let scroller = element.parentElement;
			while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
			const box = element.getBoundingClientRect();
			const frame = (scroller ?? document.documentElement).getBoundingClientRect();
			return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
		});
		const footnoteRef = drawn.locator("sup a");
		const footnote = drawn.locator("li", { hasText: "The May survey." });
		assert((await footnoteRef.getAttribute("href")) === null && !(await inView(footnote)), "the footnote starts out of view, its mark with no address");
		await footnoteRef.click();
		await waitUntil(() => inView(footnote), "the footnote mark brings its note into view", 5_000);
		await footnote.locator("a").last().click();
		await waitUntil(() => inView(footnoteRef), "the note's return arrow brings the mark back into view", 5_000);
		// Escape answers the link's question and leaves the file open.
		await drawn.locator("a", { hasText: "the plan" }).click();
		const question = page.locator(".file-link-question");
		await question.waitFor({ timeout: 5_000 });
		assert((await question.locator(".file-link-question-title").innerText()) === LINK_QUESTION, "a link asks first");
		await page.keyboard.press("Escape");
		await question.waitFor({ state: "detached", timeout: 5_000 });
		await page.waitForTimeout(300);
		assert((await viewer.isVisible()) && (await drawn.locator("h1").isVisible()), "Escape closes the question, not the file");
		await flipAsWritten(viewer);
		const raw = viewer.locator("iframe.artifact-viewer-frame-text");
		await raw.waitFor();
		assert((await raw.getAttribute("sandbox")) === "" && (await raw.getAttribute("src")) === `/api/persistent-agents/${roomId}/files/notes.md`, "plain text is the file as written, in the locked frame");
		await flipAsWritten(viewer);
		await drawn.locator("h1").waitFor();
		for (const name of ["photo.png", "drawing.svg"]) {
			const shown = await openFile(page, name);
			const image = shown.locator("img.artifact-viewer-image");
			await image.waitFor();
			assert((await image.getAttribute("src")) === `/api/persistent-agents/${roomId}/files/${name}`, `${name} is a picture`);
		}
		const table = (await openFile(page, "piers.csv")).locator(".file-table");
		await table.waitFor({ timeout: 10_000 });
		assert(JSON.stringify(await table.locator("tr").evaluateAll((rows) => rows.map((each) => [...each.children].map((cell) => cell.textContent)))) === JSON.stringify([["Pier", "Cost; net"], ["North, old", "1,200"], ["<b>South</b>", "90"]]), `piers.csv as a table: ${await table.innerText()}`);
		await (await openFile(page, "werften.csv")).locator(".file-table td", { hasText: "Müller & Söhne" }).waitFor({ timeout: 10_000 });
		// A measurement's file of 4,000 columns: 400,000 cells drawn at once would hold up the whole page.
		const wide = await openFile(page, "wide.csv");
		await wide.getByText("The first 500 of 4,000 columns.").waitFor({ timeout: 10_000 });
		assert(await wide.locator(".file-table tr").first().locator("th").count() === 500 && await wide.locator(".file-table td").count() <= 60_000, "a very wide table is drawn in part, and says so");
		for (const [name, lines] of [["piers.json", ['{"north": "poor"}']], ["report.py", ["print('hello')", "# <b>done</b>"]], ["app.ts", ["export const a: number = 1;"]], ["config.yaml", ["name: room"]]] as const) {
			const code = (await openFile(page, name)).locator(".file-code-line");
			await code.first().waitFor({ timeout: 10_000 });
			assert(JSON.stringify((await code.allTextContents()).map((each) => each.trimEnd())) === JSON.stringify(lines), `${name} line by line: ${JSON.stringify(await code.allTextContents())}`);
		}
		const plain = await openFile(page, "tides.txt");
		await plain.locator(".file-plain", { hasText: "High water at six." }).waitFor({ timeout: 10_000 });
		// Drawn in this page, so its header claims no locked-down frame, to the eye or to a screen reader.
		const claims = (viewer: Locator) => viewer.locator(".artifact-viewer-sr-note, .artifact-viewer-kicker[title]").count();
		assert(await claims(plain) === 0, "a text file drawn in this page claims no locked-down frame");
		// A web page runs in its sealed frame (file-previews-hard-line-smoke.ts row 2e holds what it may not reach), and says so.
		const siteView = await openFile(page, "site.html");
		const site = siteView.locator("iframe.artifact-viewer-frame");
		await site.contentFrame().getByRole("heading", { name: "Site" }).waitFor({ timeout: 10_000 });
		assert((await site.getAttribute("sandbox")) === "allow-scripts allow-forms", "a web page in its sealed frame");
		assert(await claims(siteView) === 2, "a web page in its sealed frame says so");
		assert(pictureAsks.length === 0, `pictures were fetched: ${pictureAsks.join(", ")}`);
	});

	await row("5b a web page with no colours of its own shows black words on white, like a page, in the light and the dark look", async () => {
		// A page of its own reads the pictures: the app's page may not load them.
		const decoder = await context.newPage();
		try {
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme });
				await waitUntil(() => page.evaluate((theme) => document.documentElement.dataset.theme === theme, colorScheme), `the page turns ${colorScheme}`, 5_000);
				const shown = await openFile(page, "site.html");
				const frame = shown.locator("iframe.artifact-viewer-frame");
				await frame.contentFrame().getByRole("heading", { name: "Site" }).waitFor({ timeout: 10_000 });
				await shown.evaluate((aside) => Promise.all(aside.getAnimations({ subtree: true }).map((animation) => animation.finished)));
				const png = (await frame.screenshot()).toString("base64");
				const seen = await decoder.evaluate(async (data) => {
					const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
					const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
					canvas.drawImage(bitmap, 0, 0);
					const { data: pixels } = canvas.getImageData(0, 0, bitmap.width, bitmap.height);
					const at = ((bitmap.height - 10) * bitmap.width + bitmap.width - 10) * 4;
					let darkest = 255;
					for (let each = 0; each < pixels.length; each += 4) darkest = Math.min(darkest, Math.max(pixels[each]!, pixels[each + 1]!, pixels[each + 2]!));
					return { paper: [pixels[at], pixels[at + 1], pixels[at + 2]].join(","), darkest };
				}, png);
				// A page wider than the panel is drawn scaled down, and on a screen of one pixel per point its white comes out 254.
				assert(seen.paper.split(",").every((channel) => Number(channel) >= 250) && seen.darkest < 60, `${colorScheme}: black words on white: ${JSON.stringify(seen)}`);
			}
		} finally {
			await page.emulateMedia({ colorScheme: null });
			await decoder.close();
		}
	});

	await row("5k a workbook's links follow by keyboard as by pointer: Enter on a cell that links out asks first, Enter on one that links into the workbook shows that place; Enter elsewhere moves down", async () => {
		const viewer = await openFile(page, "links.xlsx");
		const grid = viewer.getByRole("grid");
		await cellsOnceShown(viewer, "A2");
		await waitUntil(async () => (await inkOf(grid.locator("canvas"))) > 0, "the sheet is drawn", 10_000);
		const question = page.locator(".file-link-question");
		const asked = (step: string) => question.waitFor({ timeout: 5_000 }).catch(() => { throw new Error(`${step}: no question`); });
		// The pointer, the neighbour: a click on the link asks first. A cell is past the row numbers (44 px) and the
		// column letters (20 px), a row being 20 px.
		const box = (await grid.boundingBox())!;
		// The columns fit their words just after the first drawing, and the sheet is drawn again: a click in between
		// finds no drawn cells to follow, so the click comes again until it asks, a click on a cell being harmless.
		await waitUntil(async () => {
			await page.mouse.click(box.x + 44 + 20, box.y + 20 + 10);
			return question.waitFor({ timeout: 1_000 }).then(() => true, () => false);
		}, "a click on the cell's link asks first", 10_000);
		await page.keyboard.press("Escape");
		await question.waitFor({ state: "detached", timeout: 5_000 });
		// The keyboard: Enter on the chosen cell, the one just clicked.
		await grid.focus();
		await page.keyboard.press("Enter");
		await asked("Enter on the cell's link");
		assert((await question.locator(".file-link-question-title").innerText()) === LINK_QUESTION, "Enter on a link out asks first");
		await page.keyboard.press("Escape");
		await question.waitFor({ state: "detached", timeout: 5_000 });
		await grid.focus();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await viewer.getByRole("tab", { name: "People" }).getAttribute("aria-selected")) === "true", "Enter on a link into the workbook shows its sheet", 5_000);
		assert((await question.count()) === 0, "a place in the workbook asks nothing");
		// Its place, B2, is the chosen cell. Up to B1, a cell with no link: Enter there moves down, back to B2 (the
		// sheet's last used row, past which the view goes no further).
		await waitUntil(async () => (await grid.getAttribute("aria-activedescendant")) === "office-cell-1-1", "the link's place, B2, is chosen", 5_000);
		assert((await viewer.getByRole("gridcell", { name: "B2, Robin", exact: true }).getAttribute("id")) === "office-cell-1-1", "the chosen cell is named by its address and its words, as a screen reader says it");
		await grid.focus();
		await page.keyboard.press("ArrowUp");
		await waitUntil(async () => (await grid.getAttribute("aria-activedescendant")) === "office-cell-0-1", "ArrowUp chooses B1", 5_000);
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await grid.getAttribute("aria-activedescendant")) === "office-cell-1-1", "Enter on a cell with no link moves down", 5_000);
		assert((await question.count()) === 0, "Enter on a cell with no link asks nothing");
	});

	await row("6 old and macro kinds say in one line that the panel can't show them, beside Download, and offer no Open in app", async () => {
		for (const name of OLD_KINDS) {
			const viewer = await openFile(page, name);
			await viewer.getByRole("alert").waitFor({ timeout: 10_000 });
			assert((await viewer.getByRole("alert").innerText()) === CANT_SHOW_KIND, `${name}'s line`);
			assert((await fileMenuItems(viewer)).includes("Download"), `${name} keeps Download`);
			assert((await viewer.getByRole("button", { name: /Open in app/i }).count()) === 0, `${name} offers no Open in app`);
		}
		// "Download it" under the line downloads the file: no answer of the server's takes the app's place.
		const shown = page.url(), viewer = await openFile(page, OLD_KINDS[0]!);
		const [download] = await Promise.all([page.waitForEvent("download", { timeout: 10_000 }), viewer.getByRole("link", { name: "Download it" }).click()]);
		assert(download.suggestedFilename() === OLD_KINDS[0] && await download.failure() === null && page.url() === shown, `Download it saves ${OLD_KINDS[0]}, got ${download.suggestedFilename()}`);
	});

	await row("6b a workbook named as a deck, a deck named as a workbook, and a Word file whose XML names an encoding no browser has say in one line that the panel can't show them, and the page stays", async () => {
		for (const name of ["budget-named-as-deck.pptx", "review-named-as-sheet.xlsx", "declared.docx"]) {
			const viewer = await openFile(page, name);
			await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
			assert((await viewer.getByRole("alert").innerText()) === CANT_SHOW, `${name}'s line`);
			assert((await fileMenuItems(viewer)).includes("Download"), `${name} keeps Download`);
		}
		// What the page writes about a failed file is its own code, never words from the file.
		const leaked = consoleLines.filter((line) => line.includes(FILE_MARKER));
		assert(leaked.length === 0, `the file's own words reached the console: ${JSON.stringify(leaked).slice(0, 400)}`);
	});

	await row("6k a workbook the panel can't read says so in one line, and nothing the file wrote reaches the page's console", async () => {
		const viewer = await openFile(page, "marked.xlsx");
		await viewer.getByRole("alert").waitFor({ timeout: 15_000 });
		assert((await viewer.getByRole("alert").innerText()) === CANT_SHOW, "marked.xlsx's line");
		const carried = consoleLines.filter((line) => line.includes(FILE_MARKER));
		assert(consoleLines.some((line) => line.startsWith("office preview")) && carried.length === 0, `the console carried the file's words: ${carried.join(" | ")}`);
	});

	// The room's folder holds the same kinds; a file added in the chat sits beside it. Word, Excel and PowerPoint
	// where macOS installs a person's own apps, so a Mac's words don't hang on what this computer has.
	const folder = path.join(tempHome, "Projects", "Harbour Folder");
	fs.mkdirSync(folder, { recursive: true });
	for (const name of ["budget.xlsx", "review.pptx", "survey.pdf", "notes.md", "drawing.svg", "photo.png", "tides.txt", "site.html", "letter.docx"]) fs.writeFileSync(path.join(folder, name), await FILES[name]!());
	// Files saved again while they are open (rows 6f to 6j): their first versions.
	const SAVED_AGAIN: Record<string, () => Buffer | Promise<Buffer>> = {
		"grow.xlsx": () => sheetsWorkbook(101),
		"saved.docx": () => wordFile(wordParagraph("The first draft of the plan.")),
		"saved.xlsx": () => workbookFile([{ name: "Plan", rows: [sheetCell("A1", { text: "First draft" })] }]),
		"saved.pptx": () => deckFile([{ shapes: slideText(2, "First draft", [600000, 400000, 10000000, 900000]) }]),
		"saved.pdf": () => pdfOf([["The first draft of the survey."]]),
		"shrink.pptx": () => deckFile(["One", "Two", "Three", "Four"].map((title) => ({ shapes: slideText(2, title, [600000, 400000, 10000000, 900000]) }))),
		// Named a PDF and starting as one, but nothing pdf.js can read.
		"broken.pdf": () => Buffer.from("%PDF-1.4\nnot a document at all\n%%EOF\n"),
		// Named a picture, but nothing the browser can draw.
		"broken.png": () => Buffer.from("not a picture at all"),
		"bookmark.docx": () => wordFile('<w:p><w:hyperlink w:anchor="end"><w:r><w:t>To the end of the letter</w:t></w:r></w:hyperlink></w:p>' + wordParagraph("The first draft.") + '<w:p><w:bookmarkStart w:id="0" w:name="end"/><w:r><w:t>The end of the letter.</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>'),
	};
	for (const [name, make] of Object.entries(SAVED_AGAIN)) fs.writeFileSync(path.join(folder, name), await make());
	for (const app of ["Microsoft Word.app", "Microsoft Excel.app", "Microsoft PowerPoint.app"]) fs.mkdirSync(path.join(tempHome, "Applications", app), { recursive: true });
	const folderRoom = await openRoom("Harbour Folder", async (id) => {
		const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		assert(saved.status === 200, `the folder becomes the room's: ${saved.status} ${JSON.stringify(saved.body)}`);
	});
	const tideNotes = await requestJson(`/api/persistent-agents/${folderRoom.roomId}/files`, { method: "POST", body: JSON.stringify({ filename: "tide-notes.md", contentBase64: Buffer.from("# Tide notes\n").toString("base64") }) });
	assert(tideNotes.status === 200, `tide-notes.md is added: ${tideNotes.status}`);
	const system = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : null;
	const finder = system === "windows" ? "Explorer" : "Finder";
	// How each opens on a Mac; Windows says Open for each kind on the list, and Linux offers neither.
	const OPENS_ON_A_MAC: Record<string, string | null> = { "budget.xlsx": "Open in Excel", "review.pptx": "Open", "survey.pdf": "Open", "notes.md": "Open", "tides.txt": "Open", "photo.png": "Open", "letter.docx": "Open in Word", "drawing.svg": null, "site.html": null, "tide-notes.md": "Open" };
	const opensAs = (name: string): string | null => (system === "mac" ? OPENS_ON_A_MAC[name]! : system === "windows" && OPENS_ON_A_MAC[name] ? "Open" : null);
	// A text's row is without its .md, as everywhere in Files.
	const folderRow = (name: string) => page.locator(".attachments-panel .ff-row").filter({ has: page.locator(".ff-name", { hasText: new RegExp(`^${shownFileName(name).replace(/[.]/g, "\\.")}$`) }) });
	const openFolderFile = async (name: string): Promise<Locator> => {
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
		else if (!(await folderRow(name).isVisible())) await openRoomPanel(page, "Files");
		await folderRow(name).click({ timeout: 10_000 });
		await viewer.locator(".artifact-viewer-template", { hasText: name }).waitFor({ timeout: 10_000 });
		return viewer;
	};
	/** Requests to open or show, held in the page: no program starts on this computer. */
	const held: Array<{ url: string; mark: string | undefined; body: string }> = [];
	await page.route(/\/api\/persistent-agents\/[^/]+\/(folder\/open|files\/[^/]+\/open)$/, (route) => {
		held.push({ url: route.request().url(), mark: route.request().headers()["x-exxperts-local-action"], body: route.request().postData() ?? "" });
		return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
	});

	await row("6c a file in the room's folder opens in the same viewer on a click, kind by kind as a chat file shows; it has no Open in a new tab, and its head offers Open in its program and its ⋯ Show, as its menu in the list does; a chat file's menu and head offer Open in its program too", async () => {
		await enterRoom(page, "Harbour Folder");
		if (!(await page.locator(".attachments-panel").isVisible())) await openRoomPanel(page, "Files");
		await folderRow("budget.xlsx").waitFor({ timeout: 10_000 });
		const drawn: Array<[string, (viewer: Locator) => Locator]> = [
			["budget.xlsx", (viewer) => viewer.locator("[role=grid] canvas")],
			["review.pptx", (viewer) => viewer.getByRole("group", { name: "Slide 1", exact: true }).locator("canvas")],
			["survey.pdf", (viewer) => viewer.locator('.pdfViewer .page[data-page-number="1"] canvas')],
			["notes.md", (viewer) => viewer.locator(".file-markdown-page h1", { hasText: "Harbour notes" })],
			["drawing.svg", (viewer) => viewer.locator("img.artifact-viewer-image")],
			["photo.png", (viewer) => viewer.locator("img.artifact-viewer-image")],
			["tides.txt", (viewer) => viewer.locator(".file-plain", { hasText: "High water at six." })],
			["site.html", (viewer) => viewer.locator("iframe.artifact-viewer-frame[sandbox='allow-scripts allow-forms']").contentFrame().getByRole("heading", { name: "Site" })],
			["letter.docx", (viewer) => viewer.getByRole("group", { name: "Page 1", exact: true }).locator("canvas")],
		];
		for (const [name, shown] of drawn) {
			const viewer = await openFolderFile(name);
			if (name === "site.html") await runPageFile(page);
			await shown(viewer).waitFor({ timeout: 20_000 });
			// An Office file is drawn by its engine into that canvas: ink shows it did.
			if (/\.(docx|xlsx|pptx)$/.test(name)) await waitUntil(async () => (await inkOf(shown(viewer))) > 0, `${name} is drawn`, 20_000);
			const opens = (await viewer.locator(".asset-viewer-open").allInnerTexts()).map((each) => each.trim());
			assert(JSON.stringify(opens) === JSON.stringify([opensAs(name)].filter(Boolean)), `${name}'s Open: ${JSON.stringify(opens)}`);
			const expected = name === "notes.md" ? [system ? `Show in ${finder}` : "Download", "Rename", "Download for Word", "Show formatting or plain text", "Delete"] : [];
			const offered = expected.length ? await fileMenuItems(viewer) : [];
			assert(JSON.stringify(offered) === JSON.stringify(expected), `${name}'s ⋯: ${JSON.stringify(offered)}, not ${JSON.stringify(expected)}`);
			if (name === "notes.md") {
				// The guide says so of every .md file, and one in the folder comes over a route that wants the page's own header.
				await viewer.getByRole("button", { name: "More for this file" }).click();
				const [word] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), page.getByRole("menuitem", { name: "Download for Word" }).click()]);
				assert(word.suggestedFilename() === "notes.docx", `a folder's text for Word: ${word.suggestedFilename()}`);
			}
		}
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		if (system) {
			const before = held.length;
			await viewer.getByRole("button", { name: "Open in Word" }).or(viewer.getByRole("button", { name: "Open", exact: true })).click();
			await viewer.getByRole("button", { name: "More for this file" }).click();
			await page.getByRole("menuitem", { name: `Show in ${finder}`, exact: true }).click();
			await waitUntil(async () => held.length === before + 2, "the head's Open and Show are sent", 5_000);
			const sent = held.slice(before).map((each) => ({ ...JSON.parse(each.body), mark: each.mark }));
			assert(JSON.stringify(sent) === JSON.stringify([{ path: path.join(fs.realpathSync(folder), "letter.docx"), action: "open", mark: "folder-files" }, { path: path.join(fs.realpathSync(folder), "letter.docx"), action: "show", mark: "folder-files" }]), `the head sent: ${JSON.stringify(sent)}`);
		}
		// A chat file beside the folder: Open in its program sits in its menu and its head, for a fresh copy.
		await viewer.getByRole("button", { name: "Back to Files" }).click();
		await page.locator(".att-row").filter({ hasText: "tide-notes" }).click({ button: "right" });
		const items = (await page.locator(".att-menu [role=menuitem]").allInnerTexts()).map((each) => each.trim());
		assert(JSON.stringify(items) === JSON.stringify([opensAs("tide-notes.md"), "Download", "Download for Word", "Rename", "Move to another room…", "Delete"].filter(Boolean)), `a chat file's menu: ${JSON.stringify(items)}`);
		const before = held.length;
		if (system) {
			await page.locator(".att-menu").getByRole("menuitem", { name: opensAs("tide-notes.md")!, exact: true }).click();
			await waitUntil(async () => held.length === before + 1, "the menu's Open is sent", 5_000);
			assert(held.at(-1)!.url.endsWith(`/files/tide-notes.md/open`) && held.at(-1)!.mark === "open-file", `the menu sent: ${JSON.stringify(held.at(-1))}`);
		} else await page.keyboard.press("Escape");
		await folderRow("budget.xlsx").waitFor();
		await page.locator(".att-row-open", { hasText: "tide-notes" }).click();
		await viewer.locator(".file-markdown-page h1", { hasText: "Tide notes" }).waitFor({ timeout: 10_000 });
		const head = (await viewer.locator(".artifact-viewer-actions > button").allInnerTexts()).map((each) => each.trim());
		// Open comes first after Edit, with its icon.
		assert((system !== null) === (head.filter((word) => word !== "Edit")[0] === opensAs("tide-notes.md")) && (await viewer.locator(".asset-viewer-open svg.ui-icon").count()) === (system ? 1 : 0), `a chat file's head: ${JSON.stringify(head)}`);
		const offered = await fileMenuItems(viewer);
		assert(JSON.stringify(offered) === JSON.stringify(["Download", "Rename", "Download for Word", "Save to a folder…", "Show formatting or plain text", "Open in a new tab", "Delete"]), `a chat file's ⋯: ${JSON.stringify(offered)}`);
		await viewer.getByRole("button", { name: "Back to Files" }).click();
	});

	const saveAgain = async (name: string, bytes: Buffer | Promise<Buffer>) => fs.writeFileSync(path.join(folder, name), await bytes);
	await row("6f a workbook open in the panel, too big, then saved again small, shows its sheets", async () => {
		const grow = await openFolderFile("grow.xlsx");
		await grow.getByText(TOO_BIG).waitFor({ timeout: 20_000 });
		await saveAgain("grow.xlsx", sheetsWorkbook(2));
		await grow.getByRole("tab", { name: "Sheet 2" }).waitFor({ timeout: 20_000 }).catch(() => { throw new Error("the workbook saved small shows its sheets"); });
		assert((await grow.getByText(TOO_BIG).count()) === 0, "the too-big line goes once the file shows");
	});

	await row("6g a Word file, a workbook and a deck open in the panel and saved again show loading while the new version's engine opens, so Zoom in then shows no error, and then the new version", async () => {
		// Each engine's own file, held while the new version's engine opens.
		const engines: Array<[string, RegExp, Promise<Buffer>, (viewer: Locator) => Locator]> = [
			["saved.docx", /docx_edit_bg[^/]*\.wasm/, wordFile(wordParagraph("The second draft of the plan.")), (viewer) => viewer.locator("span", { hasText: "The second draft of the plan." })],
			["saved.xlsx", /xlsx_wasm_bg[^/]*\.wasm/, workbookFile([{ name: "Plan", rows: [sheetCell("A1", { text: "Second draft" })] }]), (viewer) => viewer.getByRole("gridcell", { name: "A1, Second draft", exact: true })],
			["saved.pptx", /pptx_wasm_bg[^/]*\.wasm/, deckFile([{ shapes: slideText(2, "Second draft", [600000, 400000, 10000000, 900000]) }, { shapes: slideText(2, "Added slide", [600000, 400000, 10000000, 900000]) }]), (viewer) => viewer.getByText(/^Slide 1 of 2$/)],
		];
		for (const [name, engineFile, next, shown] of engines) {
			const viewer = await openFolderFile(name);
			await waitUntil(async () => (await viewer.locator("canvas").count()) > 0 && (await inkOf(viewer.locator("canvas").first())) > 0, `${name} is drawn`, 20_000);
			const held: Array<() => Promise<void>> = [];
			await page.route(engineFile, (route) => { held.push(() => route.continue()); });
			try {
				await saveAgain(name, next);
				await waitUntil(async () => held.length > 0, `${name}'s new version opens a new engine`, 20_000);
				await viewer.getByRole("button", { name: "Zoom in" }).click();
			} finally {
				await page.unroute(engineFile);
				for (const release of held) await release();
			}
			await shown(viewer).first().waitFor({ timeout: 20_000 }).catch(async () => { throw new Error(`${name}'s new version shows after Zoom in: ${JSON.stringify(await viewer.locator(".artifact-viewer-error").allInnerTexts())}`); });
			assert((await viewer.getByText(CANT_SHOW).count()) === 0, `${name} shows no error`);
			await viewer.getByRole("button", { name: "Fit", exact: true }).click();
		}
	});

	await row("6h a PDF open in the panel and saved again shows its new pages", async () => {
		const survey = await openFolderFile("saved.pdf");
		await survey.locator(".textLayer span", { hasText: "The first draft of the survey." }).waitFor({ timeout: 20_000 });
		await saveAgain("saved.pdf", pdfOf([["The second draft of the survey."], ["Its new second page."]]));
		await survey.locator(".textLayer span", { hasText: "The second draft of the survey." }).waitFor({ timeout: 20_000 }).catch(() => { throw new Error("the PDF saved again shows its new words"); });
		assert((await survey.locator(".pdfViewer .page").count()) === 2, "the PDF saved again shows its new pages");
		await survey.getByRole("button", { name: "Back to Files" }).click();
	});

	await row("6i a PDF that could not be shown, saved again whole while open, shows its pages", async () => {
		const broken = await openFolderFile("broken.pdf");
		await broken.getByText(CANT_SHOW).waitFor({ timeout: 20_000 });
		await saveAgain("broken.pdf", pdfOf([["The survey, saved whole."]]));
		await broken.locator(".textLayer span", { hasText: "The survey, saved whole." }).waitFor({ timeout: 20_000 }).catch(async () => { throw new Error(`the PDF saved whole shows its words: ${JSON.stringify(await broken.locator(".artifact-viewer-error").allInnerTexts())}, ${await broken.locator(".pdfViewer .page").count()} pages`); });
		assert((await broken.getByText(CANT_SHOW).count()) === 0, "the line saying it can't be shown goes");
		await broken.getByRole("button", { name: "Back to Files" }).click();
	});

	await row("6l a Word file saved again while a link into it is still being followed shows its new version, never an error", async () => {
		const viewer = await openFolderFile("bookmark.docx");
		const link = viewer.getByRole("link", { name: "To the end of the letter" });
		await link.first().waitFor({ timeout: 20_000 });
		// The link's look-up held: the page's message asking the engine for the bookmark goes nowhere, so it stays unanswered.
		await page.evaluate(() => {
			const send = MessagePort.prototype.postMessage;
			const held = window as unknown as { heldBookmark?: boolean; sendAgain?: () => void };
			MessagePort.prototype.postMessage = function (this: MessagePort, message: any, ...rest: any[]) {
				if (message?.method === "bookmark") {
					held.heldBookmark = true;
					return;
				}
				return (send as any).call(this, message, ...rest);
			};
			held.sendAgain = () => (MessagePort.prototype.postMessage = send);
		});
		try {
			await link.first().click();
			await waitUntil(async () => page.evaluate(() => (window as unknown as { heldBookmark?: boolean }).heldBookmark === true), "the link's look-up is held", 5_000);
			await saveAgain("bookmark.docx", wordFile(wordParagraph("The second draft, with no link.")));
			await viewer.locator("span", { hasText: "The second draft, with no link." }).first().waitFor({ timeout: 20_000 }).catch(async () => { throw new Error(`the Word file saved again shows its new version: ${JSON.stringify(await viewer.locator(".artifact-viewer-error").allInnerTexts())}`); });
			assert((await viewer.getByText(CANT_SHOW).count()) === 0, "the old look-up's end shows no error");
		} finally {
			await page.evaluate(() => (window as unknown as { sendAgain?: () => void }).sendAgain?.());
		}
		await viewer.getByRole("button", { name: "Back to Files" }).click();
	});

	await row("6k a picture that could not be shown, saved again whole while open, shows itself", async () => {
		const broken = await openFolderFile("broken.png");
		await broken.getByText(CANT_SHOW).waitFor({ timeout: 20_000 });
		await saveAgain("broken.png", PNG);
		await broken.locator("img.artifact-viewer-image").waitFor({ timeout: 20_000 }).catch(() => { throw new Error("the picture saved whole shows"); });
		assert((await broken.getByText(CANT_SHOW).count()) === 0, "the line saying it can't be shown goes");
		await broken.getByRole("button", { name: "Back to Files" }).click();
	});

	await row("6j a deck open on its last slide and saved again with one slide counts within the new deck", async () => {
		const deck = await openFolderFile("shrink.pptx");
		const next = deck.getByRole("button", { name: "Next slide" });
		await deck.getByText("Slide 1 of 4", { exact: true }).waitFor({ timeout: 20_000 });
		for (let step = 2; step <= 4; step++) {
			await next.click();
			await deck.getByText(`Slide ${step} of 4`, { exact: true }).waitFor({ timeout: 5_000 });
		}
		await saveAgain("shrink.pptx", deckFile([{ shapes: slideText(2, "Only", [600000, 400000, 10000000, 900000]) }]));
		await deck.getByText(/^Slide \d+ of 1$/).waitFor({ timeout: 20_000 });
		const counter = await deck.getByText(/^Slide \d+ of 1$/).innerText();
		assert(counter === "Slide 1 of 1" && (await next.isDisabled()) && (await deck.getByRole("button", { name: "Previous slide" }).isDisabled()), `the deck saved with one slide: ${JSON.stringify(counter)}, Next ${(await next.isDisabled()) ? "off" : "on"}`);
		await deck.getByRole("button", { name: "Back to Files" }).click();
	});

	await row("6m an Office engine built on Windows gets the engines' address as on a Mac: Vite names a worker's source with forward slashes there, the folder is written with backslashes; a worker from anywhere else keeps its own address", async () => {
		const { officeEngineBase } = await import("../../web-ui/vite.config.js");
		type Hooks = { options: (options: { input: Record<string, string> }) => void; resolveImportMeta: (property: string) => string | null };
		const addressFor = (folder: string, input: string) => {
			const plugin = officeEngineBase(folder) as unknown as Hooks;
			plugin.options({ input: { engine: input } });
			return plugin.resolveImportMeta("url");
		};
		const windows = "C:\\exxperts\\apps\\web-ui\\src\\components\\file-previews\\office\\";
		const mac = "/exxperts/apps/web-ui/src/components/file-previews/office/";
		assert(addressFor(windows, "C:/exxperts/apps/web-ui/src/components/file-previews/office/spreadsheet.worker.ts") !== null, "built on Windows, an engine's worker gets the engines' address");
		assert(addressFor(mac, `${mac}spreadsheet.worker.ts`) !== null, "built on a Mac, an engine's worker gets the engines' address");
		assert(addressFor(windows, "C:/exxperts/apps/web-ui/src/components/file-previews/office-notes/notes.worker.ts") === null, "built on Windows, a worker beside the engines' folder keeps its own address");
		assert(addressFor(mac, "/exxperts/apps/web-ui/src/components/file-previews/office-notes/notes.worker.ts") === null, "built on a Mac, a worker beside the engines' folder keeps its own address");
	});

	await row("6e the development and preview servers send a web page's two frames and the Office engine's frame shut, however the address spells their names, so no script of a file runs there; the app's page beside them keeps its own answer", async () => {
		const webUi = path.resolve(import.meta.dirname, "..", "..", "web-ui");
		const shut = "sandbox; default-src 'none'";
		const builtFrame = (name: string) => {
			const built = fs.readdirSync(path.join(webUi, "dist", "assets")).find((each) => new RegExp(`^${name}-[\\w-]+\\.html$`).test(each));
			assert(built, `the built page has its ${name}`);
			return `assets/${built}`;
		};
		// Each frame as named, with its last letter written as its code, and in capitals, which a disk that doesn't mind
		// case serves as the same file; then a name whose code can't be read.
		const spellings = (address: string, name: string) => [address, address.replace(name, `${name.slice(0, -1)}%${name.charCodeAt(name.length - 1).toString(16)}`), address.replace(name, name.toUpperCase())];
		const frames = (pageFrame: string, chatPageFrame: string, engineFrame: string) => [...spellings(pageFrame, "page-frame"), ...spellings(chatPageFrame, "chat-page-frame"), ...spellings(engineFrame, "engine-frame"), pageFrame.replace("page-frame", "page-frame%ZZ")];
		// Vite reads port 0 as its own default port, so each gets a free one. Both servers run in a process of their
		// own: closed inside the smoke, Vite now and then leaves the smoke unable to exit after its last row, with nothing
		// in it that Node can name. The process sends back each answer's status and header on one line, then ends.
		const ask = [
			["development", frames("src/components/file-previews/page-frame.html", "src/components/file-previews/chat-page-frame.html", "src/components/file-previews/office/engine-frame.html")],
			["preview", frames(builtFrame("page-frame"), builtFrame("chat-page-frame"), builtFrame("engine-frame"))],
		] as const;
		const probe = `
			const [config, devPort, previewPort, ask] = JSON.parse(process.argv[1]);
			const { createServer, preview } = await import("vite");
			const dev = await createServer({ root: process.cwd(), configFile: config, logLevel: "silent", server: { port: devPort, strictPort: true, hmr: false } });
			const served = await preview({ root: process.cwd(), configFile: config, logLevel: "silent", preview: { port: previewPort, strictPort: true } });
			const answers = {};
			try {
				await dev.listen();
				const at = { development: dev.resolvedUrls.local[0], preview: served.resolvedUrls.local[0] };
				for (const [where, addresses] of ask) {
					answers[where] = [];
					for (const address of [...addresses, "./"]) {
						const answer = await fetch(new URL(address, at[where]));
						answers[where].push({ address, status: answer.status, policy: answer.headers.get("content-security-policy") });
					}
				}
			} finally {
				await dev.close();
				await served.close();
			}
			console.log(JSON.stringify(answers));
			process.exit(0);
		`;
		const child = spawn(process.execPath, ["--input-type=module", "-e", probe, JSON.stringify([path.join(webUi, "vite.config.ts"), await freePort(), await freePort(), ask])], { cwd: webUi, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => { out += chunk; });
		child.stderr.on("data", (chunk) => { err += chunk; });
		const ended = await Promise.race([
			new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code))),
			new Promise<"late">((resolve) => setTimeout(() => resolve("late"), 60_000).unref()),
		]);
		if (ended === "late") child.kill("SIGKILL");
		assert(ended === 0, `the development and preview servers answered: ${ended}, ${err.slice(-500)}`);
		const answers = JSON.parse(out.trim().split("\n").pop()!) as Record<string, { address: string; status: number; policy: string | null }[]>;
		for (const [where] of ask) {
			const each = answers[where]!;
			const page = each.pop()!;
			// The frames as named are there to be had, so a frame address answered below is the frame itself.
			for (const answer of each.filter((one) => !/%|[A-Z]{4}/.test(one.address))) assert(answer.status === 200, `the ${where} server serves ${answer.address}`);
			for (const answer of each) assert(answer.status >= 400 || answer.policy === shut, `the ${where} server's ${answer.address}: ${answer.status}, ${JSON.stringify(answer.policy)}`);
			assert(page.address === "./" && page.status === 200 && page.policy !== shut, `the ${where} server's own page: ${page.status}, ${JSON.stringify(page.policy)}`);
		}
	});

	await row("6d a file dragged from the panel onto the message box: a chat file's row or card becomes its chip and the message carries its note, a folder file's path goes in at the caret; dropped elsewhere it adds nothing; the drag carries only the app's own type", async () => {
		const box = page.locator(".composer-box textarea");
		const chips = page.locator(".composer-staged-card");
		// What each drag carries, read after the page's own handler has set it.
		const watchDrags = () => page.evaluate(() => {
			const seen: string[][] = [];
			(window as unknown as { __dragTypes: string[][] }).__dragTypes = seen;
			window.addEventListener("dragstart", (event) => seen.push([...(event.dataTransfer?.types ?? [])]));
		});
		await watchDrags();
		const dragTypes = () => page.evaluate(() => (window as unknown as { __dragTypes: string[][] }).__dragTypes.splice(0));
		// A list read again in the middle of a press can take the row from under the pointer: that drag never starts, so it is made again.
		const drags = (from: Locator, to: Locator) => waitUntil(async () => {
			const before = await page.evaluate(() => (window as unknown as { __dragTypes: string[][] }).__dragTypes.length);
			await from.dragTo(to);
			return await page.evaluate(() => (window as unknown as { __dragTypes: string[][] }).__dragTypes.length) > before;
		}, "the drag starts", 10_000);
		// Elsewhere first: onto the panel itself and onto the chat.
		for (const target of [page.locator(".attachments-panel .ff-room"), page.locator(".rooms-sidebar-list").first()]) await drags(folderRow("budget.xlsx"), target);
		await drags(page.locator(".att-row-open", { hasText: "tide-notes" }), page.locator(".attachments-panel .ff-room"));
		assert((await box.inputValue()) === "" && (await chips.count()) === 0, `dropped elsewhere, something was added: ${JSON.stringify(await box.inputValue())}, ${await chips.count()} chips`);
		// Another page can drag the app's own type with anything in it: nothing is added, and the page has no error.
		const thrown: string[] = [];
		const onPageError = (error: Error) => thrown.push(error.message);
		page.on("pageerror", onPageError);
		for (const payload of ["null", "7", "{}", '{"kind":"chat"}', '{"kind":"folder","path":7}', '{"kind":"chat","name":"tide-notes.md"}', '{"kind":"chat","name":"tide-notes.md","room":"elsewhere"}', "not json"]) {
			await box.evaluate((element, [type, text]) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.setData(type, text);
				element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
			}, [PANEL_FILE_DRAG, payload] as const);
		}
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
		page.off("pageerror", onPageError);
		assert(thrown.length === 0 && (await box.inputValue()) === "" && (await chips.count()) === 0, `another page's drag: ${JSON.stringify(thrown)}, ${JSON.stringify(await box.inputValue())}, ${await chips.count()} chips`);
		await box.fill("Read ");
		await drags(folderRow("budget.xlsx"), box);
		await waitUntil(async () => (await box.inputValue()) === `Read ${path.join(fs.realpathSync(folder), "budget.xlsx")} `, "the folder file's path goes in at the caret", 5_000);
		await drags(page.locator(".att-row-open", { hasText: "tide-notes" }), box);
		await chips.filter({ hasText: "tide-notes.md" }).waitFor({ timeout: 5_000 });
		// The chip's ✕ takes a dragged file out of the message only: the file was the room's before, and stays.
		await page.getByRole("button", { name: "Remove tide-notes.md", exact: true }).click();
		await chips.filter({ hasText: "tide-notes.md" }).waitFor({ state: "detached", timeout: 5_000 });
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
		const shelf = await requestJson(`/api/persistent-agents/${folderRoom.roomId}/files`);
		assert((shelf.body?.files ?? []).some((file: { name?: string }) => file.name === "tide-notes.md"), `a dragged chip's ✕ deleted the room's file: ${JSON.stringify(shelf.body).slice(0, 300)}`);
		await drags(page.locator(".att-row-open", { hasText: "tide-notes" }), box);
		await chips.filter({ hasText: "tide-notes.md" }).waitFor({ timeout: 5_000 });
		const types = await dragTypes();
		assert(types.length === 6 && types.every((each) => JSON.stringify(each) === JSON.stringify([PANEL_FILE_DRAG])), `the drags carried: ${JSON.stringify(types)}`);
		const sentBefore = requests.length;
		await box.fill("Compare the notes.");
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').click();
		await waitUntil(async () => requests.slice(sentBefore).some((request) => personsNewest(request).includes("[FILE ATTACHED: tide-notes.md")), "the message carries the chat file's note", 15_000);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 15_000 });
		// A chat file where the room has no folder goes in the same way. From here a message with these words comes back
		// refused, as when another window's answer runs: the page's own sends are wrapped, on every page it loads from here,
		// and everything else goes as it is.
		const refusedWords = "Hold this one back.";
		await page.addInitScript((words) => {
			const send = WebSocket.prototype.send;
			WebSocket.prototype.send = function (this: WebSocket, data: string | ArrayBufferLike | Blob | ArrayBufferView) {
				let said: { type?: string; text?: string; id?: string } | null = null;
				try { said = JSON.parse(String(data)); } catch { said = null; }
				if (said?.type === "prompt" && String(said.text).includes(words)) {
					const id = said.id;
					setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "error", code: "turn_running", message: "An answer is running.", id }) })), 0);
					return;
				}
				return send.call(this, data);
			};
		}, refusedWords);
		await enterRoom(page, "Harbour Files");
		await watchDrags();
		await openRoomPanel(page, "Files");
		// A chat file can be dragged once the room's files are listed, which comes after the panel shows them.
		await listed(page, "tides.txt");
		await page.locator('.attachments-panel [title="Open tides.txt"][draggable="true"]').waitFor({ timeout: 10_000 });
		// The folder's part is read after the rows show and comes in above them, moving every row down, so a drag starts once it is there.
		await page.locator(".attachments-panel .att-grid-rows > .ff-span:not(.att-chat)").waitFor({ timeout: 10_000 });
		await page.locator(".attachments-panel").getByTitle("Open tides.txt", { exact: true }).dragTo(box);
		await chips.filter({ hasText: "tides.txt" }).waitFor({ timeout: 5_000 });
		assert(JSON.stringify(await dragTypes()) === JSON.stringify([[PANEL_FILE_DRAG]]), "its drag carries only the app's own type");
		await chips.filter({ hasText: "tides.txt" }).locator(".composer-staged-remove").click();
		await chips.filter({ hasText: "tides.txt" }).waitFor({ state: "detached", timeout: 5_000 });
		// A message the room refused comes back by Edit with its files: ✕ on one the room had before still leaves the file.
		const step = <T,>(what: string, work: Promise<T>) => work.catch((error: Error) => { throw new Error(`${what}: ${error.message.split("\n")[0]}`); });
		await listed(page, "tides.txt");
		await page.locator('.attachments-panel [title="Open tides.txt"][draggable="true"]').waitFor({ timeout: 10_000 });
		await page.locator(".attachments-panel").getByTitle("Open tides.txt", { exact: true }).dragTo(box);
		await step("the file dragged in again", chips.filter({ hasText: "tides.txt" }).waitFor({ timeout: 5_000 }));
		await box.fill(refusedWords);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').click();
		const held = page.locator(".bubble-row.queued").filter({ hasText: refusedWords });
		await step("the refused message is held", held.waitFor({ timeout: 10_000 }));
		await held.hover();
		await held.getByRole("button", { name: "Edit", exact: true }).click();
		await step("Edit puts the file back", chips.filter({ hasText: "tides.txt" }).waitFor({ timeout: 5_000 }));
		await chips.filter({ hasText: "tides.txt" }).locator(".composer-staged-remove").click();
		await chips.filter({ hasText: "tides.txt" }).waitFor({ state: "detached", timeout: 5_000 });
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
		const files = await requestJson(`/api/persistent-agents/${roomId}/files`);
		assert((files.body?.files ?? []).some((file: { name?: string }) => file.name === "tides.txt"), `✕ on a refused message's file, back by Edit, deleted the room's file: ${JSON.stringify(files.body).slice(0, 300)}`);
		await box.fill("");
		await closeRoomPanel(page);
	});
	await page.unroute(/\/api\/persistent-agents\/[^/]+\/(folder\/open|files\/[^/]+\/open)$/);

	// 413: row 2's files over the limits; 422: row 6b's workbook named as a deck, read as a deck by its name and found damaged.
	const unexpected = consoleErrors.filter((line) => !/status of (413|422)/.test(line));
	await row("3c a Word page's colour from the engine's frame is painted only as a colour, anything else as white", async () => {
		for (const colour of ["#fff", "#1F4E79", "#1f4e79cc"]) assert(pageBackground(colour) === colour, `the colour ${colour} is painted`);
		for (const value of ["url(/api/persistent-agents)", "#fff url(/x)", "red;background:url(/x)", "#12345", "", undefined, 7]) {
			assert(pageBackground(value) === "#fff", `${JSON.stringify(value)} is painted white`);
		}
	});

	await row("7 no error in the page's console beyond the refusals the rows asked for", async () => {
		assert(unexpected.length === 0, `console errors: ${unexpected.join(" | ")}`);
	});
	// A room is open in one place at a time: the phone opens it after the desktop has left.
	await context.close();

	await row("8 at a phone's width, a workbook's tabs and a PDF's pages show in the full-screen file", async () => {
		const phone = await browser!.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const small = await phone.newPage();
		await enterRoom(small, "Harbour Files");
		let viewer = await openFile(small, "budget.xlsx");
		await cellsOnceShown(viewer, "B3");
		await viewer.getByRole("tab", { name: "People" }).tap();
		await viewer.getByRole("grid", { name: "People" }).waitFor({ timeout: 10_000 });
		assert((await cellsOnceShown(viewer, "A2")).A2 === "Robin", "the People tab opens by a tap");
		const fits = await viewer.evaluate((aside) => aside.getBoundingClientRect().width <= 390 && document.documentElement.scrollWidth <= 390);
		assert(fits, "the file fits the phone's width; the grid scrolls inside it");
		// A finger's size where nothing hovers: the sheet's tabs, the file's ⋯ and its zoom, as the app's buttons are.
		const tabHeight = (await viewer.getByRole("tab", { name: "People" }).boundingBox())!.height;
		assert(tabHeight >= 44, `a sheet's tab is a finger's size on a phone: ${tabHeight} px`);
		const strip = (await viewer.getByRole("tablist", { name: "Sheets" }).boundingBox())!;
		const tab = (await viewer.getByRole("tab", { name: "People" }).boundingBox())!;
		assert(tab.y >= strip.y && tab.y + tab.height <= strip.y + strip.height, `the tab strip holds its tabs whole on a phone: strip ${strip.y}+${strip.height}, tab ${tab.y}+${tab.height}`);
		viewer = await openFile(small, "notes.md");
		for (const name of ["More for this file", "Zoom in", "Zoom out"]) {
			const { width, height } = (await viewer.getByRole("button", { name, exact: true }).boundingBox())!;
			assert(Math.min(width, height) >= 44, `${name} is a finger's size on a phone: ${width} by ${height} px`);
		}
		viewer = await openFile(small, "survey.pdf");
		await viewer.locator('.pdfViewer .page[data-page-number="1"] canvas').waitFor({ timeout: 20_000 });
		const pageWidth = await viewer.locator('.pdfViewer .page[data-page-number="1"]').evaluate((each) => each.getBoundingClientRect().width);
		assert(pageWidth > 300 && pageWidth <= 390, `the page fits the phone's width: ${pageWidth}`);
		// The tools stay on one row: the find box, its count and arrows.
		await viewer.getByRole("button", { name: "Find in this document" }).click();
		const find = viewer.getByRole("searchbox", { name: "Find in this document" });
		await find.fill("decking");
		await find.press("Enter");
		await viewer.locator(".file-pdf-find-count").filter({ hasText: "1 of 2" }).waitFor({ timeout: 10_000 });
		const tools = await Promise.all([find, ...["Previous match", "Next match"].map((name) => viewer.getByRole("button", { name }))].map((each) => each.boundingBox()));
		const middles = tools.map((box) => Math.round(box!.y + box!.height / 2));
		assert(Math.max(...middles) - Math.min(...middles) <= 2, `the PDF's tools sit on one row at a phone's width: ${middles.join(", ")}`);
		await phone.close();
	});

	await row("9 on a shared server a PDF opens in the browser's own viewer, which has its own zoom, so the panel offers none; Markdown there keeps the panel's zoom", async () => {
		const shared = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
		await shared.route("**/api/remote/client-context", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true }) }));
		try {
			const page = await shared.newPage();
			await enterRoom(page, "Harbour Files");
			let viewer = await openFile(page, "survey.pdf");
			await viewer.locator("iframe.artifact-viewer-frame").waitFor({ timeout: 10_000 });
			assert(await viewer.getByRole("button", { name: "Zoom in", exact: true }).count() === 0, "the browser's own PDF viewer has its zoom, and the panel shows none beside it");
			viewer = await openFile(page, "notes.md");
			await viewer.locator("iframe.artifact-viewer-frame").waitFor({ timeout: 10_000 });
			await viewer.getByRole("button", { name: "Zoom in", exact: true }).waitFor({ timeout: 5_000 });
		} finally {
			await shared.close();
		}
	});

} catch (caught) {
	error = caught;
	failures.push(`setup: ${(caught as Error).message}`);
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(error);
}
if (failures.length > 0) {
	console.error(`file previews ui smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("file previews ui smoke: PASS");
