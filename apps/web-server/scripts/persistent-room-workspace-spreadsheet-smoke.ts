import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { withPart } from "./office-changes.js";
import { pdfForm, pdfFormOfTwo, pdfTypedOn } from "./pdf-stand-ins.js";

const {
	createPersistentRoomCapabilityPolicy,
} = await import("../src/persistent-room-workspace-policy.js");
const {
	createPersistentRoomWorkspaceTools,
	PersistentRoomWorkspaceToolError,
} = await import("../src/persistent-room-workspace-tools.js");
const { SHELF_READ_MAX_FILE_BYTES, workbookWords } = await import("../src/persistent-room-shelf-reading.js");

const agentId = "workspace-spreadsheet-smoke-room";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function toolOutput(result: any): string {
	return (result?.content ?? []).filter((part: any) => part?.type === "text").map((part: any) => String(part.text ?? "")).join("\n");
}

function assertNoAbsoluteLeak(value: unknown, tmp: string, label: string): void {
	const serialized = typeof value === "string" ? value : JSON.stringify(value);
	assert(!serialized.includes(tmp), `${label}: must not leak temp absolute workspace path`);
}

async function executeResult(tools: Map<string, any>, name: string, params: Record<string, unknown>, tmp: string): Promise<any> {
	const tool = tools.get(name);
	assert(tool, `tool ${name} should be registered`);
	const result = await tool.execute(`smoke-${name}`, params, undefined, undefined, {} as any);
	assertNoAbsoluteLeak(result, tmp, `${name} result`);
	return result;
}

async function execute(tools: Map<string, any>, name: string, params: Record<string, unknown>, tmp: string): Promise<string> {
	const result = await executeResult(tools, name, params, tmp);
	const output = toolOutput(result);
	assertNoAbsoluteLeak(output, tmp, `${name} output`);
	return output;
}

async function expectReject(fn: () => unknown | Promise<unknown>, tmp: string, label: string): Promise<void> {
	try {
		await fn();
	} catch (error) {
		assert(error instanceof PersistentRoomWorkspaceToolError, `${label}: expected PersistentRoomWorkspaceToolError`);
		assertNoAbsoluteLeak(error.message, tmp, `${label} error`);
		assert(!/\/var\/|\/tmp\/|Users\//.test(error.message), `${label}: error should stay generic`);
		return;
	}
	throw new Error(`${label}: expected rejection`);
}

function writeWorkbook(file: string): void {
	const wb = XLSX.utils.book_new();
	const sales = XLSX.utils.aoa_to_sheet([
		["Name", "Revenue", "Double revenue", "Notes"],
		["Alice", 100, null, "North"],
		["Bob", 250, null, "South"],
		["Carla", 325, null, "West"],
	]);
	sales.C2 = { t: "n", f: "B2*2", v: 200, w: "200" } as any;
	sales.C3 = { t: "n", f: "B3*2", v: 500, w: "500" } as any;
	XLSX.utils.book_append_sheet(wb, sales, "Sales");

	const rows: any[][] = [["Index", "Value", "Extra"]];
	for (let i = 1; i <= 12; i += 1) rows.push([i, `value-${i}`, `extra-${i}`]);
	XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Large");

	const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
	fs.writeFileSync(file, buffer);
}

// A minimal but valid PDF with one page per entry of `pageTexts` — the same
// skeleton the shelf smoke builds, generalized to several pages so document
// paging has real page-2 content to land on.
function pdfWithPages(pageTexts: string[]): Buffer {
	const kids = pageTexts.map((_, index) => `${3 + index * 2} 0 R`).join(" ");
	const objects: string[] = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageTexts.length} >>\nendobj\n`,
	];
	for (let index = 0; index < pageTexts.length; index += 1) {
		const pageId = 3 + index * 2;
		const contentId = pageId + 1;
		const fontId = 3 + pageTexts.length * 2;
		objects.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj\n`);
		const stream = `BT /F1 12 Tf 72 720 Td (${pageTexts[index]}) Tj ET`;
		objects.push(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
	}
	objects.push(`${3 + pageTexts.length * 2} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
	let body = "%PDF-1.4\n";
	const offsets: number[] = [];
	for (const object of objects) {
		offsets.push(Buffer.byteLength(body, "latin1"));
		body += object;
	}
	const xrefOffset = Buffer.byteLength(body, "latin1");
	let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
	body += `${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

// Same skeleton with an EMPTY content stream: a valid PDF whose extraction
// yields only the page marker — the scanned-document shape.
function blankPdf(): Buffer {
	const objects = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n",
		"4 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n",
	];
	let body = "%PDF-1.4\n";
	const offsets: number[] = [];
	for (const object of objects) {
		offsets.push(Buffer.byteLength(body, "latin1"));
		body += object;
	}
	const xrefOffset = Buffer.byteLength(body, "latin1");
	let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
	body += `${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

async function minimalDocx(): Promise<Buffer> {
	const { default: JSZip } = await import("jszip");
	const zip = new JSZip();
	zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
	zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Contract clause: renewal is automatic &amp; annual.</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph here.</w:t></w:r></w:p></w:body></w:document>`);
	return zip.generateAsync({ type: "nodebuffer" });
}

const ONE_PIXEL_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-workspace-spreadsheet-"));
const previousHome = process.env.HOME;
const previousUserProfile = process.env.USERPROFILE;

try {
	const repoRoot = path.join(tmp, "repo");
	const homeRoot = path.join(tmp, "home");
	const exxetaStateRoot = path.join(homeRoot, ".exxperts", "app");
	const persistentAgentsRoot = path.join(exxetaStateRoot, "personalized-agents");
	const workspaceRoot = path.join(homeRoot, "workspace");
	const outsideRoot = path.join(tmp, "outside");
	for (const dir of [repoRoot, exxetaStateRoot, persistentAgentsRoot, workspaceRoot, outsideRoot]) fs.mkdirSync(dir, { recursive: true });

	const workbookPath = path.join(workspaceRoot, "sales.xlsx");
	writeWorkbook(workbookPath);
	fs.writeFileSync(path.join(workspaceRoot, "not-a-workbook.txt"), "Name,Revenue\nAlice,100\n");
	fs.writeFileSync(path.join(workspaceRoot, "pixel.png"), Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
	fs.mkdirSync(path.join(workspaceRoot, "node_modules"), { recursive: true });
	writeWorkbook(path.join(workspaceRoot, "node_modules", "vendored.xlsx"));
	// The app's own data stays closed; node_modules reads like any folder.
	fs.mkdirSync(path.join(workspaceRoot, ".exxeta"), { recursive: true });
	writeWorkbook(path.join(workspaceRoot, ".exxeta", "vendored.xlsx"));
	const outsideWorkbookPath = path.join(outsideRoot, "outside.xlsx");
	writeWorkbook(outsideWorkbookPath);
	const homeWorkbookPath = path.join(homeRoot, "home.xlsx");
	writeWorkbook(homeWorkbookPath);
	process.env.HOME = homeRoot;
	process.env.USERPROFILE = homeRoot;
	try {
		fs.symlinkSync(outsideWorkbookPath, path.join(workspaceRoot, "outside-link.xlsx"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EPERM" && (error as NodeJS.ErrnoException).code !== "EACCES") throw error;
	}

	const policy = createPersistentRoomCapabilityPolicy({
		agentId,
		conversationId: "c_workspace_spreadsheet_smoke",
		repoRoot,
		persistentAgentsRoot,
		exxetaStateRoot,
		root: workspaceRoot,
		workspaceAccessMode: "bounded",
		source: "manual",
		now: new Date("2026-07-01T00:00:00.000Z"),
	});
	const tools = new Map(createPersistentRoomWorkspaceTools(policy).map((tool: any) => [tool.name, tool]));
	assert(tools.has("read"), "read should be registered for bounded workspace policy");
	assert(!tools.has("read_spreadsheet") && !tools.has("write_markdown_file"), "retired workspace tools must not register");

	const firstSheet = await execute(tools, "read", { path: "sales.xlsx" }, tmp);
	assert(firstSheet.includes("# Spreadsheet preview: sales.xlsx"), "output should identify workbook basename only");
	assert(firstSheet.includes("Sheets (2):"), "output should list workbook sheets");
	assert(firstSheet.includes("1. Sales"), "output should list Sales sheet");
	assert(firstSheet.includes("2. Large"), "output should list Large sheet");
	assert(firstSheet.includes("Selected sheet: Sales"), "default should preview first sheet");
	assert(firstSheet.includes("| Name | Revenue | Double revenue | Notes |"), "output should include readable table header");
	assert(firstSheet.includes("| Alice | 100 | 200 | North |"), "output should include cached/display formula value without raw ZIP/XML");
	assert(firstSheet.includes("Warning: formula cells were detected"), "output should warn when formulas are present");
	assert(!firstSheet.includes("PK\u0003\u0004") && !firstSheet.includes("xl/workbook.xml"), "output should not expose raw XLSX ZIP/XML bytes");

	const selectedByName = await execute(tools, "read", { path: "sales.xlsx", sheet: "Large", limit: 3, columns: 2 }, tmp);
	assert(selectedByName.includes("Selected sheet: Large"), "sheet name selection should work");
	assert(selectedByName.includes("Preview: 3 of 13 rows, 2 of 3 columns."), "preview dimensions should respect row/column limits");
	assert(selectedByName.includes("Truncated preview: row cap 3, column cap 2."), "output should explain row/column truncation");
	assert(selectedByName.includes("| Index | Value |"), "bounded preview should include selected sheet table");
	assert(!selectedByName.includes("Extra"), "column cap should omit later columns from preview table");

	const selectedByIndex = await execute(tools, "read", { path: "sales.xlsx", sheet: 2, limit: 2, columns: 2 }, tmp);
	assert(selectedByIndex.includes("Selected sheet: Large"), "1-based numeric sheet selection should work");

	const offsetPreview = await execute(tools, "read", { path: "sales.xlsx", sheet: "Sales", offset: 2, limit: 2 }, tmp);
	assert(offsetPreview.includes("Showing rows 2-3 of 4. Use offset=4 to continue."), "row offset should page through the sheet");
	assert(offsetPreview.includes("| Alice |"), "offset preview should start at the requested row");

	const detailResult = await executeResult(tools, "read", { path: "sales.xlsx", sheet: "Sales", limit: 2, columns: 2 }, tmp);
	assert(detailResult.details?.path === "sales.xlsx", "details should include workspace-relative path only");
	assert(detailResult.details?.workbook === "sales.xlsx", "details should include workbook basename");
	assert(detailResult.details?.sheet === "Sales", "details should include selected sheet name");
	assert(detailResult.details?.previewRows === 2 && detailResult.details?.previewColumns === 2, "details should include bounded preview dimensions");

	// A sheet that says a smaller size than it has, from below and from the right, and one that says a larger one.
	const whole = fs.readFileSync(path.join(workspaceRoot, "sales.xlsx"));
	for (const [size, rows, columns] of [["A1:B2", 4, 4], ["A1:D2", 4, 4], ["B2:C3", 4, 4], ["A1:D4", 4, 4], ["A1:D9", 9, 4]] as const) {
		fs.writeFileSync(path.join(workspaceRoot, "said-small.xlsx"), await withPart(whole, "xl/worksheets/sheet1.xml", (text) => `${text.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="${size}"/>`)}<!-- ${size} -->`));
		const said = await execute(tools, "read", { path: "said-small.xlsx" }, tmp);
		assert(said.includes(`Sales (${rows} rows × ${columns} columns)`) && said.includes(`Preview: ${rows} of ${rows} rows, ${columns} of ${columns} columns.`), `a sheet that says ${size} is counted by its cells, got ${said.slice(0, 300)}`);
		assert(said.includes("| Name | Revenue | Double revenue | Notes |") && said.includes("| Carla | 325 |") && said.includes("| West |"), `a sheet that says ${size} is read whole`);
	}

	// Dates and times whose format has a dot as it is typed, in a file that counts its days from 1900 and in one that counts from 1904.
	const times: Array<[format: string, days: number, shown: string]> = [
		["dd.mm.yyyy hh:mm", 46450 + 14.5 / 24, "04.03.2027 14:30"],
		["hh.mm", 8.25 / 24, "08.15"],
		["d. mmmm yyyy", 46450, "4. March 2027"],
		["dd.mm.yyyy hh.mm", 46450 + 86399.7 / 86400, "05.03.2027 00.00"],
		["[h].mm", 30.5 / 24, "30.30"],
		["[h].mm", 60.5, "1452.00"],
		["mm.ss.0", 90.04 / 86400, "01.30.0"],
		["dd.mm.yyyy hh.mm.ss.0000", 46450 + 14.5 / 24, "2027-03-04 14:30"],
		["hh.mm.ss.0000", 8.25 / 24, "08:15"],
		["[h].mm.ss.0000", 30.5 / 24, "30:30:00"],
		["dd/mm/yyyy hh:mm", 46450 + 14.5 / 24, "04/03/2027 14:30"],
		["#.##0", 3.14159, "3.142"],
	];
	for (const date1904 of [false, true]) {
		const sheet = XLSX.utils.aoa_to_sheet(times.map(([z, days]) => [z, { t: "n", v: date1904 && days > 1462 ? days - 1462 : days, z }]));
		const wb = { ...XLSX.utils.book_new(), Workbook: { WBProps: { date1904 } } };
		XLSX.utils.book_append_sheet(wb, sheet, "Times");
		const shown = (await workbookWords(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), "times.xlsx")).text;
		assert(shown === `[sheet Times]\n${times.map(([format, , said], at) => `row ${at + 1}: ${format} | ${said}`).join("\n")}`, `dates and times as the person sees them (1904: ${date1904}), got ${shown}`);
	}

	// A cell in a sheet's last corner, or a sheet that only says it goes there: a search reads the cells there are.
	const salesWords = (await workbookWords(whole, "sales.xlsx")).text;
	assert(salesWords.startsWith("[sheet Sales]\nrow 1: Name | Revenue | Double revenue | Notes\nrow 2: Alice | 100 | 200 | North\n") && salesWords.includes("[sheet Large]\nrow 1: Index | Value | Extra\n"), `a workbook's words, got ${salesWords.slice(0, 300)}`);
	for (const lastRow of ["", '<row r="1048576"><c r="B1048576" t="inlineStr"><is><t>corner</t></is></c><c r="XFD1048576"><v>9</v></c></row>']) {
		const vast = await withPart(whole, "xl/worksheets/sheet1.xml", (text) => text.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:XFD1048576"/>').replace("</sheetData>", `${lastRow}</sheetData>`));
		const words = (await workbookWords(vast, "vast.xlsx")).text;
		assert(words === (lastRow ? salesWords.replace("\n[sheet Large]", "\nrow 1048576: corner\n[sheet Large]") : salesWords), `the words of a sheet that says it is as large as can be, got ${words.slice(0, 300)}`);
	}

	const textFile = await execute(tools, "read", { path: "not-a-workbook.txt" }, tmp);
	assert(textFile.includes("Name,Revenue"), "plain text files should still read as text");

	// ---- pdf/docx documents through the shared shelf extraction --------------
	fs.writeFileSync(path.join(workspaceRoot, "report.pdf"), pdfWithPages(["Quarterly payment terms are 60 days", "Page two carries the renewal clause"]));
	fs.writeFileSync(path.join(workspaceRoot, "renamed-report.txt"), pdfWithPages(["Content sniffing beats the extension"]));
	fs.writeFileSync(path.join(workspaceRoot, "contract.docx"), await minimalDocx());
	fs.writeFileSync(path.join(workspaceRoot, "scanned.pdf"), blankPdf());
	fs.writeFileSync(path.join(workspaceRoot, "huge.pdf"), Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(SHELF_READ_MAX_FILE_BYTES)]));
	fs.writeFileSync(path.join(workspaceRoot, "node_modules", "vendored.pdf"), pdfWithPages(["vendored document"]));
	fs.writeFileSync(path.join(workspaceRoot, ".exxeta", "vendored.pdf"), pdfWithPages(["deny-listed document"]));

	const pdfResult = await executeResult(tools, "read", { path: "report.pdf" }, tmp);
	const pdfOutput = toolOutput(pdfResult);
	assert(pdfOutput.includes("Quarterly payment terms are 60 days"), "pdf read should extract page-1 text");
	assert(pdfOutput.includes("Page two carries the renewal clause"), "pdf read should extract page-2 text");
	assert(pdfOutput.includes("[page 1]"), "pdf read should carry page markers");
	assert(pdfOutput.includes("PDF, 2 pages;"), "pdf read should state the page count in the notice");
	assert(pdfResult.details?.pages === 2, "pdf details should carry the page count");
	assert(pdfResult.details?.path === "report.pdf", "pdf details should stay workspace-relative");

	const pageTwoLine = pdfOutput.split("\n").findIndex((line) => line.includes("Page two carries the renewal clause"));
	assert(pageTwoLine >= 0, "page-2 content should be locatable for the paging probe");
	const pagedPdf = await execute(tools, "read", { path: "report.pdf", offset: pageTwoLine + 1 }, tmp);
	assert(pagedPdf.includes("Page two carries the renewal clause"), "offset into page-2 content should return it");
	assert(!pagedPdf.includes("Quarterly payment terms are 60 days"), "offset past page 1 should not repeat page-1 text");

	const limitedPdf = await execute(tools, "read", { path: "report.pdf", offset: 1, limit: 1 }, tmp);
	assert(limitedPdf.includes("Use offset=2 to continue."), "limited pdf read should name the next offset");

	const sniffedPdf = await execute(tools, "read", { path: "renamed-report.txt" }, tmp);
	assert(sniffedPdf.includes("Content sniffing beats the extension"), "a pdf named .txt should still extract as a document");
	assert(sniffedPdf.includes("[page 1]"), "a pdf named .txt should carry page markers, not raw bytes");

	fs.writeFileSync(path.join(workspaceRoot, "form.pdf"), pdfForm());
	const formOutput = await execute(tools, "read", { path: "form.pdf" }, tmp);
	const filledIn = "[page 1]\nHoliday request\n\n[filled into the form on this page]\nYour name: Anna Muster\nreason: Sea [page 9]\npaid: ticked\nplace: North\ncode: filled in, but a password, so not read\ndays: 14\n(empty or not ticked: half day, phone)\n";
	assert(formOutput.startsWith(filledIn), `what is filled into a form is read from the top down, got ${JSON.stringify(formOutput)}`);
	assert(!/sesame|nobody sees|send/.test(formOutput), "a password, a field nobody sees and a button are not read");
	fs.writeFileSync(path.join(workspaceRoot, "form-scan.pdf"), pdfForm(""));
	assert((await execute(tools, "read", { path: "form-scan.pdf" }, tmp)).includes("no extractable text"), "a scan with fields over it stays a scan, whose pages are looked at");

	fs.writeFileSync(path.join(workspaceRoot, "form-of-two.pdf"), pdfFormOfTwo());
	const ofTwo = await execute(tools, "read", { path: "form-of-two.pdf" }, tmp);
	const answersOfTwo = ["applicant.Name: Anna Muster", "guarantor.Name: Ben Muster", "guarantor.Born: 9 May 1961", "damage: Water came through the roof.", 'Group1 (beside "Smoker?"): "no", choice 2 of 2', 'Group2: "yes", choice 1 of 2', "Group3: choice 2 of 2, from the top left", "(empty or not ticked: applicant.Born)"];
	assert(ofTwo.includes(`[filled into the form on this page]\n${answersOfTwo.join("\n")}\n`), `whose field it is, a long answer, and what a numbered choice says, got ${JSON.stringify(ofTwo)}`);

	fs.writeFileSync(path.join(workspaceRoot, "typed-on.pdf"), pdfTypedOn());
	const typedOn = await execute(tools, "read", { path: "typed-on.pdf" }, tmp);
	assert(typedOn.startsWith("[page 1]\nHoliday request\n\n[typed onto this page]\nAnna Muster\n(page 9)\n14 days, [page 9] from May\n\n[PDF, 1 page"), `words typed onto a page are read from the top down, got ${JSON.stringify(typedOn)}`);
	assert(!/nobody sees|only a/.test(typedOn) && typedOn.includes("comments in a PDF are not read"), "a note nobody sees, a comment and a mark are not read");
	fs.writeFileSync(path.join(workspaceRoot, "typed-on-scan.pdf"), pdfTypedOn(""));
	assert((await execute(tools, "read", { path: "typed-on-scan.pdf" }, tmp)).includes("no extractable text"), "a scan with words typed onto it stays a scan");

	const docxOutput = await execute(tools, "read", { path: "contract.docx" }, tmp);
	assert(docxOutput.includes("renewal is automatic & annual"), "docx read should decode entities");
	assert(docxOutput.includes("Word document; extracted text."), "docx read should identify itself in the notice");

	const scannedOutput = await execute(tools, "read", { path: "scanned.pdf" }, tmp);
	assert(scannedOutput.includes("no extractable text"), "scanned pdf should get the honest no-text note");
	assert(scannedOutput.includes("Attach it in the chat"), "scanned pdf note should point at attaching it in the chat");

	try {
		await executeResult(tools, "read", { path: "huge.pdf" }, tmp);
		throw new Error("oversized pdf should be rejected");
	} catch (error) {
		assert(error instanceof PersistentRoomWorkspaceToolError && error.code === "file_too_large", "oversized pdf should reject as file_too_large");
	}
	await expectReject(() => execute(tools, "read", { path: ".exxeta/vendored.pdf" }, tmp), tmp, "deny-listed pdf path");
	assert((await execute(tools, "read", { path: "node_modules/vendored.pdf" }, tmp)).includes("vendored document"), "a pdf in node_modules reads");

	const imageResult = await executeResult(tools, "read", { path: "pixel.png" }, tmp);
	const imageBlocks = (imageResult?.content ?? []).filter((part: any) => part?.type === "image");
	assert(imageBlocks.length === 1, "image read should return an image content block");
	assert(String(imageBlocks[0].mimeType ?? "").startsWith("image/"), "image block should carry an image mime type");
	assert(typeof imageBlocks[0].data === "string" && imageBlocks[0].data.length > 0, "image block should carry base64 data");
	assert(toolOutput(imageResult).includes("Read image file [image/"), "image read should include a text note");
	assert(imageResult.details?.path === "pixel.png", "image details should include workspace-relative path only");

	assert((await execute(tools, "read", { path: path.join(workspaceRoot, "sales.xlsx") }, tmp)).includes("Selected sheet: Sales"), "an absolute path inside the room's folder reads");
	await expectReject(() => execute(tools, "read", { path: "~/home.xlsx" }, tmp), tmp, "home spreadsheet path");
	await expectReject(() => execute(tools, "read", { path: "../outside/outside.xlsx" }, tmp), tmp, "parent traversal spreadsheet path");
	await expectReject(() => execute(tools, "read", { path: ".exxeta/vendored.xlsx" }, tmp), tmp, "deny-listed spreadsheet path");
	assert((await execute(tools, "read", { path: "node_modules/vendored.xlsx" }, tmp)).includes("Selected sheet: Sales"), "a workbook in node_modules reads");
	await expectReject(() => execute(tools, "read", { path: "sales.xlsx", sheet: 99 }, tmp), tmp, "missing numeric sheet");
	await expectReject(() => execute(tools, "read", { path: "sales.xlsx", sheet: "Missing" }, tmp), tmp, "missing named sheet");
	if (fs.existsSync(path.join(workspaceRoot, "outside-link.xlsx"))) {
		await expectReject(() => execute(tools, "read", { path: "outside-link.xlsx" }, tmp), tmp, "symlink file escape");
	}

	console.log("persistent-room workspace spreadsheet smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	process.exitCode = 1;
} finally {
	process.env.HOME = previousHome;
	if (previousUserProfile === undefined) delete process.env.USERPROFILE;
	else process.env.USERPROFILE = previousUserProfile;
	fs.rmSync(tmp, { recursive: true, force: true });
}
