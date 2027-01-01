// What the assistant gets from a document is the whole document, or says what
// is left out. The same file is read attached (read_file) and in the room's
// folder (read), through the real tools in this process. Row 1: a Word file's
// footnotes, endnotes, comments, page headers, tracked changes, pictures and
// charts. Row 2: a reading kept from before is not given again. Row 3: every
// sheet and row of a workbook, with the saved results of its formulas. Row 4:
// text files that aren't UTF-8. Row 5: a deck in a folder, and one in the
// old format. Row 6: a long read names the line it goes on from, and loses none.
// Row 7: a file that changed since the room read it is named before the next
// message, until it is read again. Row 8: in a table of a PDF, Word file or
// deck, a figure stands under the head of its column. Row 9: raised
// figures and struck-out words of a Word file.
// Run: npm run smokes -- read-whole-document
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import * as XLSX from "xlsx";

import { lettersOf } from "../../web-ui/src/components/file-previews/text-letters.js";
import { pdf } from "./pdf-stand-ins.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-read-whole-")));
const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { persistentRoomReadingCacheDirPath, persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { createPersistentRoomShelfTools } = await import("../src/persistent-room-shelf-tools.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");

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

const ROOM_ID = "read-whole-room";
fs.mkdirSync(policyStore.persistentAgentRootPath(ROOM_ID), { recursive: true, mode: 0o700 });
const roomFolder = fs.realpathSync(fs.mkdtempSync(path.join(home, "room-folder-")));
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM_ID, repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", displayLabel: "Room Folder", source: "manual" }));
const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: ROOM_ID, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
const tools = new Map([...createPersistentRoomWorkspaceTools(policy), ...createPersistentRoomShelfTools({ roomId: ROOM_ID })].map((tool) => [String(tool.name), tool]));
const shelf = persistentRoomShelfDirPath(ROOM_ID);
fs.mkdirSync(shelf, { recursive: true, mode: 0o700 });

/** The conversation so far, as the session keeps it: each tool call's result with its details. */
const branch: unknown[] = [];
async function call(toolName: string, params: Record<string, unknown>): Promise<string> {
	const result = await tools.get(toolName)!.execute("read-whole", params as any, undefined, undefined, undefined as any);
	branch.push(JSON.parse(JSON.stringify({ type: "message", message: { role: "toolResult", toolName, isError: false, ...result } })));
	return (result.content ?? []).map((part: any) => part.text ?? "").join("");
}

/** The file put in both places; each read's text, the attached one first. */
async function bothReads(name: string, bytes: Buffer | string, params: Record<string, unknown> = {}): Promise<Array<[string, string]>> {
	fs.writeFileSync(path.join(shelf, name), bytes);
	fs.writeFileSync(path.join(roomFolder, name), bytes);
	return [
		["attached", await call("read_file", { name, ...params })],
		["in a folder", await call("read", { path: name, ...params })],
	];
}

function has(where: string, text: string, ...expected: string[]): void {
	for (const each of expected) assert(text.includes(each), `${where}: expected ${JSON.stringify(each)} in ${JSON.stringify(text.slice(0, 1500))}`);
}

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W = `xmlns:w="${WORD}" xmlns:r="${REL}" xmlns:pic="pic" xmlns:c="c" xmlns:mc="mc" xmlns:v="v"`;
const run = (text: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const paragraph = (inside: string) => `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${inside}</w:p>`;
const change = (kind: "ins" | "del", text: string) => `<w:${kind} w:id="9" w:author="Rolf Anders" w:date="2026-11-02T09:00:00Z"><w:r><w:${kind === "del" ? "delText" : "t"} xml:space="preserve">${text}</w:${kind === "del" ? "delText" : "t"}></w:r></w:${kind}>`;

/** A table's row taken out with its mark on the row alone, its text unmarked, and one that stays. */
const tableRow = (text: string, mark = "") => `<w:tr><w:trPr>${mark}</w:trPr><w:tc>${paragraph(run(text))}</w:tc></w:tr>`;
const removedRow = `<w:tbl>${tableRow("Late fee 5%", `<w:del w:id="8" w:author="Rolf Anders"/>`)}${tableRow("Late fee 2%")}</w:tbl>`;

/** A Word file shaped as Word writes one, its notes and comments in parts of their own. */
async function wordFile(prefix = "w"): Promise<Buffer> {
	const zip = new JSZip();
	const part = (name: string, root: string, inside: string) => zip.file(`word/${name}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${root} ${W}>${inside}</w:${root}>`.replace(/(<\/?)w:/g, prefix ? `$1${prefix}:` : "$1").replace(/\bw([:=])/g, prefix ? `${prefix}$1` : "w$1").replace(" xmlns:", prefix ? " xmlns:" : ` xmlns="${WORD}" xmlns:`));
	zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`);
	zip.file("word/_rels/document.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${["footnotes", "endnotes", "comments", "header"].map((name, index) => `<Relationship Id="rId${index + 1}" Type="${REL}/${name}" Target="${name}${name === "header" ? "1" : ""}.xml"/>`).join("")}</Relationships>`);
	part("footnotes", "footnotes", `<w:footnote w:type="separator" w:id="-1">${paragraph("<w:r><w:separator/></w:r>")}</w:footnote><w:footnote w:id="2">${paragraph(`<w:r><w:footnoteRef/></w:r>${run(" Below 5 °C: 600 kg.")}`)}</w:footnote>`);
	part("endnotes", "endnotes", `<w:endnote w:id="3">${paragraph(run("Measured by the maker."))}</w:endnote>`);
	part("comments", "comments", `<w:comment w:id="0" w:author="Petra &amp; Lund" w:initials="PL">${paragraph(run("Check the date."))}${paragraph(run("And the place."))}</w:comment>`);
	part("header1", "hdr", paragraph(run("Draft, not in force")));
	part("document", "document", `<w:body>${[
		`${run("The lift carries 1,000 kg")}<w:r><w:footnoteReference w:id="2"/></w:r>${run(" in hall C")}<w:r><w:endnoteReference w:id="3"/></w:r>${run(".")}`,
		`${run("Notice is ")}${change("del", "si")}${change("del", "x")}${change("ins", "nine")}${run(" months.")}`,
		change("del", "The deposit is repaid."),
		`<w:commentRangeStart w:id="0"/>${run("Starts 1 March")}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>${run(" &amp; runs on.")}`,
		`${run("Site:")}<w:r><w:tab/><w:t>Ulm</w:t></w:r><w:r><w:drawing><pic:pic/></w:drawing></w:r><w:r><w:drawing><c:chart r:id="rId9"/></w:drawing></w:r>`,
		run("See ns0:Invoice"),
		`<mc:AlternateContent><mc:Choice>${run("Boxed once")}</mc:Choice><mc:Fallback>${run("Boxed once")}</mc:Fallback></mc:AlternateContent>`,
	].map(paragraph).join("")}${removedRow}</w:body>`);
	return zip.generateAsync({ type: "nodebuffer" });
}

const WORD_TEXT = [
	"[page header: Draft, not in force]",
	"[This document has tracked changes: text marked [removed: …] was taken out and [added: …] was put in.]",
	"The lift carries 1,000 kg[footnote 1: Below 5 °C: 600 kg.] in hall C[endnote 1: Measured by the maker.].",
	"Notice is [removed: six][added: nine] months.",
	"[removed: The deposit is repaid.]",
	"Starts 1 March[comment from Petra & Lund: Check the date. And the place.] & runs on.",
	"Site:\tUlm[picture, not read][chart, not read]",
	"See ns0:Invoice",
	"Boxed once",
	"[removed: Late fee 5%]",
	"Late fee 2%",
].join("\n");

function workbook(): Buffer {
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Customer"], ["Quellwerk"]]), "Customers");
	const sales = XLSX.utils.aoa_to_sheet([["Row", "Amount"], ...Array.from({ length: 250 }, (_, index) => [index + 1, (index + 1) * 10])]);
	sales.B252 = { t: "n", f: "SUM(B2:B251)", v: 313750, w: "313750" };
	sales["!ref"] = "A1:B252";
	XLSX.utils.book_append_sheet(book, sales, "Sales 2026");
	return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

/** A deck of one slide with a title, a picture, a chart and speaker notes. */
async function deckFile(): Promise<Buffer> {
	const zip = new JSZip();
	const ns = `xmlns:a="a" xmlns:r="${REL}" xmlns:p="p" xmlns:c="c"`;
	const rels = (inside: string) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`;
	const shape = (text: string, type: string) => `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
	zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
	zip.file("ppt/presentation.xml", `<p:presentation ${ns}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`);
	zip.file("ppt/_rels/presentation.xml.rels", rels(`<Relationship Id="rId1" Type="${REL}/slide" Target="slides/slide1.xml"/>`));
	zip.file("ppt/slides/slide1.xml", `<p:sld ${ns}>${shape("Depots", "title")}<p:pic/><p:graphicFrame><c:chart r:id="rId5"/></p:graphicFrame></p:sld>`);
	zip.file("ppt/slides/_rels/slide1.xml.rels", rels(`<Relationship Id="rId2" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>`));
	zip.file("ppt/notesSlides/notesSlide1.xml", `<p:notes ${ns}>${shape("Tilburg is not decided", "body")}</p:notes>`);
	return zip.generateAsync({ type: "nodebuffer" });
}

try {
	await row("1. a Word file's notes, comments, tracked changes and header are read, and its pictures are named", async () => {
		for (const [where, text] of await bothReads("handbook.docx", await wordFile())) has(where, text, WORD_TEXT);
		// Some programs write the same file with a prefix of their own.
		for (const [where, text] of await bothReads("prefixed.docx", await wordFile("ns0"))) has(`${where}, another prefix`, text, WORD_TEXT);
		for (const [where, text] of await bothReads("bare.docx", await wordFile(""))) has(`${where}, no prefix`, text, WORD_TEXT);
	});

	await row("2. a Word file read before the reader knew footnotes is read again", async () => {
		// The reading cache as an earlier version left it: this file's hash, with the old reader's text.
		const cache = persistentRoomReadingCacheDirPath(ROOM_ID);
		const record = fs.readdirSync(cache).find((name) => name.endsWith(".json") && fs.readFileSync(path.join(cache, name), "utf-8").includes("handbook.docx"))!;
		const { schemaVersion, name, contentHash, sizeBytes, mtimeMs, kind, pages, truncated, parsedAt } = JSON.parse(fs.readFileSync(path.join(cache, record), "utf-8"));
		fs.writeFileSync(path.join(cache, record), JSON.stringify({ schemaVersion, name, contentHash, sizeBytes, mtimeMs, kind, pages, truncated, parsedAt }));
		fs.writeFileSync(path.join(cache, record.replace(".json", ".txt")), "The lift carries 1,000 kg in hall C.");
		has("attached", await call("read_file", { name: "handbook.docx" }), "[footnote 1: Below 5 °C: 600 kg.]");
	});

	await row("3. every sheet and row of a workbook is read, with the saved results of its formulas", async () => {
		const bytes = workbook();
		for (const [where, text] of await bothReads("sales.xlsx", bytes)) has(where, text, "1. Customers (2 rows × 1 columns)", "2. Sales 2026 (252 rows × 2 columns)", "| Quellwerk |", "Comments on cells, charts and pictures are not read.");
		for (const [where, text] of await bothReads("sales.xlsx", bytes, { sheet: "Sales 2026", offset: 201, limit: 100 })) has(where, text, "| 200 | 2000 |", "| 250 | 2500 |", "|  | 313750 |");
		for (const [where, text] of await bothReads("sales.xlsx", bytes, { sheet: 2 })) has(where, text, "| 1 | 10 |", "Use offset=31 to continue.");
		has("search", await call("search_file", { query: "2500" }), "sales.xlsx:", "[sheet Sales 2026]", "250 | 2500");
	});

	await row("4. text files that aren't UTF-8 keep their letters", async () => {
		const umlauts = "Frau Möller zahlt 12 € für „Süd“\n";
		const utf16 = Buffer.from(`\uFEFF${umlauts}`, "utf16le");
		const windows = Buffer.from(Array.from(umlauts, (letter) => ({ "€": 0x80, "„": 0x84, "“": 0x93 })[letter] ?? letter.charCodeAt(0)));
		for (const [name, bytes] of [["utf8.txt", Buffer.from(umlauts)], ["windows.csv", windows], ["utf16le.txt", utf16], ["utf16be.txt", Buffer.from(utf16).swap16()]] as const) {
			for (const [where, text] of await bothReads(name, bytes)) has(`${name} ${where}`, text, umlauts.trim());
			// And the page beside the chat shows the same.
			assert(lettersOf(bytes) === umlauts, `${name} beside the chat: ${JSON.stringify(lettersOf(bytes))}`);
		}
		for (const [bytes, wanted] of [[Buffer.from("Möller, ö").subarray(0, 10), "Möller, "], [Buffer.from("Plain").subarray(0, 4), "Plai"], [Buffer.from("abc ö").subarray(0, 5), "abc "]] as const) assert(lettersOf(bytes, true) === wanted, `a file's first bytes, cut in a letter: ${JSON.stringify(lettersOf(bytes, true))}`);
		assert(lettersOf(Buffer.concat([Buffer.from("Möller, Süd, "), Buffer.from([0xc3])])).startsWith("Möller, Süd, "), "one broken letter spoils no other");
		// Bytes that only start as marked text stay what they were: a file the room can't read.
		fs.writeFileSync(path.join(shelf, "blob.dat"), Buffer.from([0xff, 0xfe, 0, 0, 1, 0, 0, 0]));
		const blob = await call("read_file", { name: "blob.dat" }).catch((error: Error) => error.message);
		assert(blob === "The room can't read this kind of file.", `blob.dat: got ${JSON.stringify(blob)}`);
		// A UTF-8 file cut inside a letter stays UTF-8.
		for (const [where, text] of await bothReads("cut.log", Buffer.concat([Buffer.from("Möller, Süd, "), Buffer.from("ö").subarray(0, 1)]))) has(`cut.log ${where}`, text, "Möller, Süd, ");
	});

	await row("5. a deck in a folder gives its slides and notes, and an old one says how to get it read", async () => {
		for (const [where, text] of await bothReads("depots.pptx", await deckFile())) has(where, text, "[slide 1] Depots\n[1 picture on this slide is not read]\n[1 chart on this slide is not read]\nSpeaker notes: Tilburg is not decided");
		fs.writeFileSync(path.join(roomFolder, "old.ppt"), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]));
		const said = await call("read", { path: "old.ppt" }).catch((error: Error) => error.message);
		assert(said === "The room can't read the old .ppt format. Save it as .pptx and add it again.", `old.ppt: got ${JSON.stringify(said.slice(0, 200))}`);
	});

	await row("6. a long file read in steps gives every line once", async () => {
		const lines = Array.from({ length: 1500 }, (_, index) => `line ${index + 1} ${"é".repeat(40)}`);
		for (const name of ["read_file", "read"]) {
			const got: string[] = [];
			for (let offset: number | undefined = 1; offset !== undefined;) {
				const text: string = (await bothReads("long.txt", lines.join("\n"), { offset }))[name === "read_file" ? 0 : 1]![1];
				got.push(...(text.match(/^line \d+ é+$/gm) ?? []));
				offset = Number(/offset=(\d+) to continue/.exec(text)?.[1]) || undefined;
				assert(got.length <= lines.length, `${name}: lines came twice`);
			}
			assert(got.join("\n") === lines.join("\n"), `${name}: ${got.length} of ${lines.length} lines came`);
		}
	});

	await row("7. a file changed since it was read is named, until it is read again", async () => {
		const { changedSinceReadSection } = await import("../src/changed-since-read.js");
		const { attachedFileVersion } = await import("../src/persistent-room-shelf-tools.js");
		const { workspaceFileVersions } = await import("../src/persistent-room-workspace-tools.js");
		let folderWait: InstanceType<typeof import("../src/room-box/windows/folder-wait.js").FolderWait> | undefined;
		const named = () => changedSinceReadSection(branch, {
			attached: (name) => attachedFileVersion(ROOM_ID, name),
			inFolder: (paths) => workspaceFileVersions(policy, paths, { asksNothing: false, folderWait }),
		});
		branch.length = 0;
		await bothReads("prices.txt", "Label roll 4.10");
		fs.writeFileSync(path.join(roomFolder, "calm.txt"), "as it was");
		await call("read", { path: "calm.txt" });
		assert(await named() === "", `nothing changed, yet it says ${await named()}`);

		// A copy from the Finder keeps its old time: the size tells.
		const old = new Date("2020-01-01T10:00:00Z");
		fs.writeFileSync(path.join(roomFolder, "prices.txt"), "Label roll 4.95 now");
		fs.utimesSync(path.join(roomFolder, "prices.txt"), old, old);
		has("in a folder", await named(), '"prices.txt" (read it again with read');
		assert(!(await named()).includes("read_file") && !(await named()).includes("calm.txt"), `an unchanged file is named: ${await named()}`);
		await call("read", { path: "prices.txt" });
		assert(await named() === "", `read again, yet it says ${await named()}`);

		// A change of the same size: the time tells.
		fs.writeFileSync(path.join(shelf, "prices.txt"), "Label roll 4.99");
		fs.utimesSync(path.join(shelf, "prices.txt"), old, old);
		has("attached", await named(), '"prices.txt" (read it again with read_file');
		await call("read_file", { name: "prices.txt" });
		assert(await named() === "", `read again, yet it says ${await named()}`);

		// A price found by a search was read too.
		branch.length = 0;
		await call("search_file", { query: "label roll" });
		fs.writeFileSync(path.join(shelf, "prices.txt"), "Label roll 5.20 from now on");
		has("after a search", await named(), '"prices.txt" (read it again with read_file');
		await call("read_file", { name: "prices.txt" });

		// A command that holds the folder never holds the message up: the assistant is told its files could not be compared, and still which attached one changed.
		await call("read", { path: "calm.txt" });
		fs.writeFileSync(path.join(shelf, "prices.txt"), "Label roll 6");
		const { FolderWait } = await import("../src/room-box/windows/folder-wait.js");
		folderWait = new FolderWait();
		let endCommand!: () => void;
		const command = folderWait.hold("command", [roomFolder], undefined, () => new Promise<void>((resolve) => { endCommand = resolve; }));
		const during = await Promise.race([named(), new Promise<string>((resolve) => setImmediate(() => setImmediate(() => resolve("it waited for the command"))))]);
		has("while a command runs", during, '"prices.txt" (read it again with read_file', "every file you read in the room's folder");
		endCommand();
		await command;
		const after = await named();
		assert(!after.includes("every file"), `the command ended, yet it says ${after}`);
		folderWait = undefined;
		await call("read_file", { name: "prices.txt" });

		// The room's own change is no news to it; a person's change after it is.
		await call("edit", { path: "calm.txt", edits: [{ oldText: "was", newText: "is" }] });
		await call("write", { path: "new.txt", content: "made here" });
		assert(await named() === "", `the room's own changes are named: ${await named()}`);
		fs.writeFileSync(path.join(roomFolder, "new.txt"), "changed by the person");
		has("written by the room", await named(), '"new.txt"');

		// A file that has gone is named too, or the assistant still gives it as its source.
		branch.length = 0;
		await bothReads("gone.txt", "Label roll 4.10");
		fs.rmSync(path.join(roomFolder, "gone.txt"));
		has("gone from the folder", await named(), '"gone.txt" (read couldn\'t open it now)');
		assert(!(await named()).includes("read_file"), `the attached one is still there, yet it says ${await named()}`);
		fs.rmSync(path.join(shelf, "gone.txt"));
		has("gone from the room's files", await named(), '"gone.txt" (read_file couldn\'t open it now)');

		// A deck's name may be a key's the next time, and nothing is said of a key.
		branch.length = 0;
		const deck = path.join(roomFolder, "talk.key");
		fs.writeFileSync(deck, await new JSZip().file("Index/Document.iwa", "slides").generateAsync({ type: "nodebuffer" }));
		await call("read", { path: "talk.key" });
		fs.writeFileSync(deck, "-----BEGIN PRIVATE KEY-----");
		assert(!/now \d+ bytes/.test(await named()), `a key's size is given: ${await named()}`);
	});
	await row("8. in a table with empty cells each figure keeps its column", async () => {
		const HEAD = ["Text", "Out", "In"], PAID = ["Rent", "150.00", ""], CAME = ["Rent", "", "150.00"];
		/** Where the figure stands: under which of the heads its last letter is. */
		const statement = (cells: string[]) => pdf([HEAD, cells].flatMap((row, line) => row.map((text, at) => (text ? `BT /F1 10 Tf ${[20, 160, 260][at]} ${150 - line * 20} Td (${text}) Tj ET` : ""))).join(" ") + " BT /F1 10 Tf 20 90 Td (A line of plain words) Tj ET", "/Font << /F1 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]);
		for (const [cells, under] of [[PAID, "Out"], [CAME, "In"]] as const) for (const [where, text] of await bothReads(`statement ${under}.pdf`, statement([...cells]))) {
			const [head, line] = ["Text", "Rent"].map((first) => text.split("\n").find((each) => each.startsWith(first)) ?? "") as [string, string];
			assert(head.indexOf(under) === line.indexOf("150.00") && line.includes("150.00"), `${where}: 150.00 stands under ${under}, got\n${head}\n${line}`);
			has(where, text, "\nA line of plain words");
		}
		const words = pdf([[20, 150, "1."], [60, 150, "First point"], [20, 130, "2."], [60, 130, "Second point"], [20, 100, "WIDE"], [90, 100, "TITLE"], [20, 80, "Plain words below"]].map(([x, y, text]) => `BT /F1 10 Tf ${x} ${y} Td (${text}) Tj ET`).join(" "), "/Font << /F1 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]);
		for (const [where, text] of await bothReads("list.pdf", words)) has(where, text, "1. First point\n2. Second point\nWIDE TITLE\nPlain words below");
		// As an earlier version read it: one that lost the columns isn't given again.
		const cache = persistentRoomReadingCacheDirPath(ROOM_ID), record = path.join(cache, fs.readdirSync(cache).find((name) => name.endsWith(".json") && fs.readFileSync(path.join(cache, name), "utf-8").includes("statement In.pdf"))!);
		fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(fs.readFileSync(record, "utf-8")), reader: 2 }));
		fs.writeFileSync(record.replace(".json", ".txt"), "[page 1]\nText Out In\nRent 150.00");
		assert(!(await call("read_file", { name: "statement In.pdf" })).includes("Text Out In"), "a PDF read before is read again");
		const cell = (text: string, more = "") => `<w:tc><w:tcPr>${more}</w:tcPr>${paragraph(text ? run(text) : "")}</w:tc>`;
		const word = async (cells: string) => {
			const zip = await JSZip.loadAsync(await wordFile());
			zip.file("word/document.xml", `<w:document ${W}><w:body>${paragraph(run("Costs"))}<w:tbl><w:tr>${HEAD.map((text) => cell(text)).join("")}</w:tr><w:tr>${cells}</w:tr></w:tbl>${paragraph(run("Below"))}</w:body></w:document>`);
			return zip.generateAsync({ type: "nodebuffer" });
		};
		for (const [name, cells, line] of [["paid", PAID.map((text) => cell(text)).join(""), "Rent\t150.00"], ["came", CAME.map((text) => cell(text)).join(""), "Rent\t\t150.00"], ["joined", cell("Rent and heat", '<w:gridSpan w:val="2"/>') + cell("150.00"), "Rent and heat\t\t150.00"]] as const) for (const [where, text] of await bothReads(`${name}.docx`, await word(cells))) has(`${name}, ${where}`, text, `Costs\nText\tOut\tIn\n${line}\nBelow`);
		const slide = async (cells: readonly string[]) => {
			const zip = await JSZip.loadAsync(await deckFile());
			zip.file("ppt/slides/slide1.xml", `<p:sld xmlns:a="a" xmlns:p="p"><p:graphicFrame><a:tbl>${[HEAD, cells].map((row) => `<a:tr>${row.map((text) => `<a:tc><a:txBody><a:p>${text ? `<a:r><a:t>${text}</a:t></a:r>` : ""}</a:p></a:txBody></a:tc>`).join("")}</a:tr>`).join("")}</a:tbl></p:graphicFrame></p:sld>`);
			return zip.generateAsync({ type: "nodebuffer" });
		};
		for (const [name, cells, line] of [["paid", PAID, "Rent\t150.00"], ["came", CAME, "Rent\t\t150.00"]] as const) for (const [where, text] of await bothReads(`${name}.pptx`, await slide(cells))) has(`${name}, ${where}`, text, `Text\tOut\tIn\n${line}\n`);
	});
	await row("9. a raised figure is no part of the number before it, and words struck out by hand are marked", async () => {
		const looks = (look: string, text: string) => `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`, raised = '<w:vertAlign w:val="superscript"/>';
		const zip = await JSZip.loadAsync(await wordFile());
		zip.file("word/document.xml", `<w:document ${W}><w:body>${[
			`${run("Makes 10")}${looks(raised, "6")}${run(" parts, within 10")}${looks(raised, "-3")}${run(" mm on 20 m")}${looks(raised, "2")}${run(", the 1")}${looks(raised, "st")}${run(" and H")}${looks('<w:vertAlign w:val="subscript"/>', "2")}${run("O.")}`,
			`${run("Price ")}${looks("<w:strike/>", "50 ")}${looks("<w:dstrike/><w:b/>", "net")}${run(" 60")}${looks('<w:strike w:val="0"/>', " Euro")}${looks(`<w:rPrChange w:id="1"><w:rPr><w:strike/>${raised}</w:rPr></w:rPrChange>`, " 7")}`,
		].map(paragraph).join("")}</w:body></w:document>`);
		for (const [where, text] of await bothReads("signs.docx", await zip.generateAsync({ type: "nodebuffer" }))) {
			has(where, text, "Makes 10⁶ parts, within 10⁻³ mm on 20 m², the 1st and H2O.\nPrice [struck out: 50 net] 60 Euro 7\n");
			assert(!text.includes("tracked changes"), `${where}: words struck out by hand are no tracked change`);
		}
	});
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
if (failures.length > 0) {
	console.error(`read-whole-document-smoke failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("read-whole-document-smoke passed");
