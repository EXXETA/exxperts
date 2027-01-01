// An answer's places in a file, found by the app alone: a sentence whose figures and words stand together in one place
// gets a link there, and one that stands nowhere, or in several places alike, stays as the AI wrote it. PDF, Word,
// PowerPoint, Excel, CSV, Markdown and plain text, real files read by the real readers. No server and no AI: what an AI
// would write is written here, without a word about places.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream } from "@exxeta/exxperts-ai";
import { filesInChat, findPlacesInAnswers, placeNow, type ReadFile, withoutAppPlaces } from "../src/answer-places.js";
import { findQuote, fold, placeOf, withoutPlaces } from "../src/file-place.js";
import { sentencesOf } from "../src/place-finder.js";
import { deckFile, sheetCell, slideText, wordFile, wordParagraph, workbookFile } from "./office-fixtures.js";
import { LEASE_PAGES, pdfFile } from "./file-place-fixtures.js";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-places-"));
process.on("exit", () => fs.rmSync(folder, { recursive: true, force: true }));
const save = (name: string, bytes: Buffer | string) => fs.writeFileSync(path.join(folder, name), bytes);
const heading = (text: string) => `<w:p><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const cells = (row: number, values: Array<string | number>) => values.map((value, at) => sheetCell(`${"ABCDEF"[at]}${row}`, typeof value === "number" ? { number: value } : { text: value })).join("");

save("lease.pdf", pdfFile(LEASE_PAGES));
save("lease-2.pdf", pdfFile(LEASE_PAGES.map((lines) => lines.map((line) => line.replace("three net monthly", "two net monthly")))));
save("scan.pdf", pdfFile([[], []]));
save("forged.pdf", pdfFile([["The first page.", "[page 7]", "The fee is 90 francs."], ["The second page."]]));
save("split.pdf", pdfFile([["A long first page that ends with the words the club closes at"], ["midnight on every Friday of the year, but for holidays"]]));
save("rules.docx", await wordFile([wordParagraph("House rules of an invented club"), heading("Opening hours"), wordParagraph("The hall is open from eight in the morning."), heading("Guests"), wordParagraph("Each member may bring two guests a month.")].join(""), [{ id: "rS", type: "styles", target: "styles.xml" }], {
	"styles.xml": Buffer.from('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>'),
}));
save("plan.pptx", await deckFile([["The plan", "We start in spring"], ["Money", "The hall costs 4,800 francs"], ["People", "Seven people help"]].map(([title, body]) => ({ shapes: slideText(2, title!, [0, 0, 9_000_000, 900_000]) + slideText(3, body!, [0, 1_000_000, 9_000_000, 900_000]) }))));
save("costs.xlsx", await workbookFile([
	{ name: "Flat", rows: [cells(1, ["Item", "Month", "Year"]), cells(2, ["Rent", 2150, 25800]), cells(3, ["Power", 85, 1020]), cells(4, ["Water", 85, 1020])] },
	{ name: "Car", rows: [cells(1, ["Item", "Month"]), cells(2, ["Insurance", 60]), cells(3, ["Power", 40])] },
]));
save("members.csv", 'Name,Town,Since\nRobin,"Bern\nWest",2019\nKim,Basel,2021\nSam,Bern,2021\n');
save("notes.md", "# Trip\n\nWe leave on Friday.\n\n```sh\n# not a heading\nls\n```\n\n## What to **pack**\n\n- a raincoat\n- 20 tent pegs, not 1.20\n");
save("log.txt", "first line\nsecond line\nthe pump stopped at 04:12\nfourth line\nfourth line\n");
save("page.html", "<p>The tide is high at nine</p>");

/** A chat that has read `files`, its AI saying what it is told to: the answer as the session gets it. */
function chat(files: string[], bytesOf = async ({ name }: ReadFile) => fs.readFileSync(path.join(folder, name)), waitsMs?: number, question = "What does it say?", before = 0) {
	const branch: object[] = files.map((name) => ({ type: "message", message: { role: "toolResult", toolName: "read_file", content: [{ type: "text", text: "…" }], details: { name, versions: { [name]: { bytes: 1, mtimeMs: 1 } } } } }));
	branch.splice(before, 0, { type: "message", message: { role: "user", content: [{ type: "text", text: question }] } });
	return {
		answer: async (text: string, stopReason = "stop"): Promise<string> => {
			const message = { role: "assistant", stopReason, content: [{ type: "text", text }] };
			const agent = { streamFn: async () => {
				const stream = createAssistantMessageEventStream();
				stream.push((stopReason === "aborted" ? { type: "error", reason: "aborted", error: message } : { type: "done", reason: stopReason, message }) as never);
				return stream;
			} };
			findPlacesInAnswers({ agent, sessionManager: { getBranch: () => branch } } as never, { bytesOf, roomFilesInFolder: () => false, ...(waitsMs ? { waitsMs } : {}) });
			const kept = await (await (agent.streamFn as (...args: unknown[]) => Promise<ReturnType<typeof createAssistantMessageEventStream>>)({}, {}, {})).result();
			return (kept.content[0] as { text: string }).text;
		},
	};
}
/** An answer with each link as [label → file kind at sheet|words]. */
const read = (text: string) => text.replace(/\u00a0?\[([^\]]*)\]\((#from[^)]*)\)/g, (_all, label: string, address: string) => {
	const place = placeOf(address)!;
	return `⟦${label} → ${place.file} ${place.kind} ${place.at}${place.sheet ? ` ${place.sheet}` : ""}: ${place.words.join(" / ")}⟧`;
});

/** What is given behind an answer's sentences, in order: "page 7: its words". The answer itself is as the AI wrote it. */
async function places(files: string[], text: string, question?: string): Promise<string[]> {
	const kept = await chat(files, undefined, undefined, question).answer(text);
	assert.equal(withoutPlaces(kept), text, "an answer's own words stay as they are");
	return [...kept.matchAll(/\[([^\]]*)\]\((#from[^)]*)\)/g)].map(([, label, address]) => `${label}: ${placeOf(address!)!.words.join(" / ")}`);
}

{
	const lease = ["lease.pdf"];
	assert.equal(read(await chat(lease).answer("Notice is **three months**, to the end of March or September. It has to be in writing.")), "Notice is **three months**, to the end of March or September.⟦page 7 → lease.pdf page 7: Either party may end the lease with three months' notice to the end of March or the end of September.⟧ It has to be in writing.");
	assert.deepEqual(await places(lease, "The rent is CHF 3,150 a month."), [], "a figure the file doesn't hold, though every other word stands there");
	assert.deepEqual(await places(lease, "The rent costs 150 a month."), [], "half a number is another number");
	assert.deepEqual(await places(lease, "There is a pool that is open to all tenants."), []);
	assert.deepEqual(await places(lease, "It is a lease for the flat at Example Street 12."), [], "the same words on every page");
	assert.deepEqual(await places(lease, "- Rent: CHF 2,150 net a month\n- Extra costs: CHF 240 on account"), ["page 3: The net rent is CHF 2,150.00 a month, due on the first day of each month. / Extra costs of CHF 240.00 a month are paid on account."], "item after item from one page: one link, behind the last");
	assert.deepEqual((await places(lease, "The rent is CHF 2,150 a month, and the deposit is three net monthly rents.")).map((each) => each.slice(0, 6)), ["page 3", "page 4"], "one sentence out of two places");
	assert.match((await places(lease, "Die Nettomiete beträgt CHF 2’150.00 pro Monat und ist immer am ersten Tag fällig."))[0]!, /^Seite 3: /, "a German answer, the figure written its own way");
	assert.deepEqual(await places(lease, "The deposit isn't the rent, and no dog is a tenant in writing."), []);
	assert.deepEqual(await places(lease, "`The rent is CHF 2,150.00 a month`\n\n```\nThe rent is CHF 2,150.00 a month.\n```\n\n## The rent is CHF 2,150.00 a month"), ["page 3: The net rent is CHF 2,150.00 a month, due on the first day of each month."], "none in a fence or a heading, and one behind a code span");
	assert.deepEqual((await places(lease, "| What | How much |\n| --- | --- |\n| Net rent | CHF 2,150 |")).length, 1);
	assert.match(await chat(lease).answer("| What | How much |\n| --- | --- |\n| Net rent | CHF 2,150 |"), /\| CHF 2,150\u00a0\[page 3\]\([^)]*\) \|$/, "in a table's last cell");
	const own = "The rent is CHF 3,150\u00a0[page 9](#from/file/lease.pdf/page/9//made%20up%20words). See [the tip](#from/file/lease.pdf/page/2//more%20of%20them).";
	assert.equal(await chat(lease).answer(own), "The rent is CHF 3,150\u00a0page 9. See the tip.", "only the app gives a place");
	assert.equal(await chat(lease).answer("The rent is CHF 2,150.00 a month", "aborted"), "The rent is CHF 2,150.00 a month", "a stopped answer stays as it came");
	assert.deepEqual(sentencesOf("Der Umsatz stieg auf 48,7 Mio. Franken. Das EBIT fiel.").map((each) => each.text.trim()), ["Der Umsatz stieg auf 48,7 Mio. Franken.", "Das EBIT fiel."], "no link between a figure and its currency");
	console.log("✓ a PDF: a sentence gets the one page its figures and words stand on, or nothing");
}
{
	assert.deepEqual(await places(["forged.pdf"], "The fee is 90 francs."), ["page 1: The fee is 90 francs."], "a page's own words don't move it");
	assert.deepEqual(await places(["split.pdf"], "At midnight on every Friday of the year, the club closes, but for holidays."), ["page 2: midnight on every Friday of the year, but for holidays"], "a passage stays on its page");
	assert.deepEqual(await places(["scan.pdf"], "The rent is CHF 2,150 a month."), []);
	assert.deepEqual(await places(["page.html"], "The tide is high at nine."), []);
	assert.deepEqual(await places(["gone.pdf"], "The tide is high at nine."), [], "a file that is gone");
	assert.deepEqual(await places([], "The tide is high at nine."), []);
	assert.equal(await chat(["lease.pdf"], () => new Promise(() => {}), 50).answer("The rent is CHF 2,150 a month."), "The rent is CHF 2,150 a month.", "an answer doesn't wait for a file that never comes");
	console.log("✓ pages that lie about their number, a scan, a web page, a file that is gone or never comes");
}
{
	assert.deepEqual(await places(["rules.docx"], "Each member may bring two guests a month. The hall is open from eight in the morning."), ["Guests: Each member may bring two guests a month.", "Opening hours: The hall is open from eight in the morning."]);
	assert.deepEqual(await places(["plan.pptx"], "The hall costs 4,800 francs."), ["slide 2: The hall costs 4,800 francs"]);
	assert.deepEqual(await places(["notes.md"], "Pack a raincoat and 20 tent pegs."), ["What to pack: - 20 tent pegs, not 1.20"]);
	assert.deepEqual(await places(["log.txt"], "The pump stopped at 04:12. Then came a fourth line."), ["line 3: the pump stopped at 04:12"]);
	console.log("✓ Word by its headings, a deck by its slides, Markdown by its headings, plain text by its lines");
}
{
	const costs = ["costs.xlsx"];
	assert.deepEqual(await places(costs, "Rent is 25,800 a year."), ["Flat C2: Rent / 25800"]);
	assert.deepEqual(await places(costs, "Rent is 2,150 a month."), ["Flat B2: Rent / 2150"]);
	assert.deepEqual(await places(costs, "Rent is 2,200 a month."), []);
	assert.deepEqual(await places(costs, "Power costs 40 a month."), ["Car B3: Power / 40"]);
	assert.deepEqual(await places(costs, "CHF 2,150."), [], "a bare amount");
	assert.deepEqual(await places(costs, "CHF 2,150.", "What is the rent?"), ["Flat B2: Rent / 2150"], "but for what was asked");
	assert.deepEqual(await places(costs, "It isn't said.", "What is the rent for power and water?"), [], "a question's words alone lead nowhere");
	assert.deepEqual(await places(costs, "Rent and power come to 2,235 a month."), [], "a sum the AI worked out");
	assert.deepEqual(await places(["members.csv"], "Kim came in 2021. Robin joined in 2019."), ["row 3: Kim / 2021", "row 2: Robin / 2019"], "a line end inside a cell ends no row");
	assert.deepEqual(await places(["members.csv"], "Kim lives in Bern."), []);
	assert.match(await chat(costs).answer("| What | Now | New |\n| --- | --- | --- |\n| Rent | 2,150 | 2,300 |"), /\| Rent \| 2,150\u00a0\[Flat B2\]\([^)]*\) \| 2,300 \|$/, "behind the figure that is in the file, not behind the new one");
	console.log("✓ a workbook by its cells, a CSV by its rows");
}
{
	const both = ["lease-2.pdf", "lease.pdf"];
	assert.deepEqual(await places(both, "The deposit is two net monthly rents, paid into a blocked account."), ["page 4: The tenant pays a deposit of two net monthly rents into a blocked account at a bank of their choice."]);
	assert.deepEqual(await places(both, "Notice is three months, to the end of March or September."), [], "in both files alike");
	assert.deepEqual((await places(["lease.pdf", "costs.xlsx"], "The rent is CHF 2,150.00 a month, due on the first day. Rent is 25,800 a year.")).map((each) => each.split(":")[0]), ["lease, page 3", "costs, Flat C2"], "with the file's name where an answer rests on two");
	assert.match(await chat(["lease-2.pdf", "lease.pdf"], undefined, undefined, undefined, 1).answer("Notice is three months, to the end of March or September."), /#from\/file\/lease\.pdf\/page\/7/, "but for the one read for this very answer");
	fs.copyFileSync(path.join(folder, "lease.pdf"), path.join(folder, "copy.pdf"));
	assert.equal((await places(["copy.pdf", "lease.pdf"], "Notice is three months, to the end of March or September.")).length, 1, "a copy of a file is the same file");
	console.log("✓ two files: the one that holds the words, and none where both do");
}
{
	const now = async (name: string, link: string) => { const { file: _file, ...place } = placeOf(/\((#from[^)]*)\)/.exec(link)![1]!)!; return placeNow({ ...place, file: name }, fs.readFileSync(path.join(folder, name))); };
	const notice = await chat(["lease.pdf"]).answer("Notice is three months, to the end of March or September.");
	assert.deepEqual(await now("lease.pdf", notice), { state: "there", at: "7" });
	save("longer.pdf", pdfFile([["A new page."], ...LEASE_PAGES]));
	save("other.pdf", pdfFile([["Nothing of it."]]));
	assert.deepEqual(await now("longer.pdf", notice), { state: "there", at: "8" });
	assert.deepEqual(await now("other.pdf", notice), { state: "gone" });
	assert.deepEqual(await now("scan.pdf", notice), { state: "gone" }, "a scan has none of the words");
	const rent = await chat(["costs.xlsx"]).answer("Rent is 2,150 a month.");
	assert.deepEqual(await now("costs.xlsx", rent), { state: "there", at: "B2", sheet: "Flat" });
	save("costs-2.xlsx", await workbookFile([{ name: "Flat", rows: [cells(1, ["Item", "Month"]), cells(2, ["Heating", 90]), cells(3, ["Water", 85]), cells(4, ["Rent", 2150])] }]));
	save("costs-3.xlsx", await workbookFile([{ name: "Flat", rows: [cells(1, ["Item", "Month"]), cells(2, ["Rent", 2300])] }]));
	assert.deepEqual(await now("costs-2.xlsx", rent), { state: "there", at: "B4", sheet: "Flat" });
	assert.deepEqual(await now("costs-3.xlsx", rent), { state: "gone" }, "another rent is another fact");
	console.log("✓ opened later, words are found where they moved to, or said to be gone");
}
{
	const kept = await chat(["lease.pdf"]).answer("Notice is three months, to the end of March or September. More.");
	assert.notEqual(kept, withoutPlaces(kept));
	const cut = kept.slice(0, kept.indexOf("#from") + 20);
	assert.equal(withoutPlaces(cut), "Notice is three months, to the end of March or September.", "of an answer cut in the middle of a place, nothing of it is seen");
	assert.equal(findQuote(fold("1.50 and 150"), "150").length, 1);
	const messages = [{ role: "user", content: "What about notice?" }, { role: "assistant", content: [{ type: "text", text: kept, textSignature: "s" }] }, { role: "assistant", content: [{ type: "text", text: "None." }] }];
	const sent = withoutAppPlaces(messages) as any[];
	assert.deepEqual(sent[1], { role: "assistant", content: [{ type: "text", text: "Notice is three months, to the end of March or September. More.", textSignature: "s" }] }, "the AI reads what it wrote");
	assert(sent[0] === messages[0] && sent[2] === messages[2] && (messages[1] as any).content[0].text === kept, "and nothing else changes");
	const odd = `${"[".repeat(20_000)}${"[a](#from/".repeat(5_000)}${" ".repeat(20_000)}`;
	const began = performance.now();
	withoutPlaces(odd);
	await chat(["lease.pdf"]).answer(`${odd}\n${"2,150.00 rent month ".repeat(5_000)}`);
	assert(performance.now() - began < 4_000, `odd text takes ${Math.round(performance.now() - began)} ms`);
	console.log("✓ the AI and every list, voice and copy get the answer's words alone");
}
{
	const result = (toolName: string, name: string, more: object = {}) => ({ role: "toolResult", toolName, content: [{ type: "text", text: `words of ${name}` }], details: { versions: { [name]: {} }, ...more } });
	const branch = [result("read_file", "lease.pdf"), result("read_file", "scan.pdf", { kind: "scanned-pdf" }), result("bash", "x.txt"), result("read", "a/b.md")].map((message) => ({ type: "message", message }));
	assert.deepEqual(filesInChat([...branch, { type: "custom_message", customType: "room-attached-words", details: {} }], false), [{ name: "a/b.md", folder: true }, { name: "lease.pdf", folder: false }]);
	// One search looks through the chat's files and the folder, and names the two apart.
	const both = [{ type: "message", message: { role: "toolResult", toolName: "search_file", content: [], details: { versions: { "lease.pdf": {} }, folderVersions: { "papers/lease.pdf": {}, "plan.png": {} } } } }];
	assert.deepEqual(filesInChat(both, false), [{ name: "lease.pdf", folder: false }, { name: "papers/lease.pdf", folder: true }]);
	assert.deepEqual(filesInChat(both, true).map(({ folder }) => folder), [false, false]);
	// A file the room made is its own: what the answer says of it gets no place, read again or not.
	const ran = (...madeFiles: object[]) => ({ role: "toolResult", toolName: "bash", content: [], details: { madeFiles } });
	const made = [result("read", "given.xlsx"), result("write", "plan.md", { created: true }), result("write", "given.md", { created: false }), ran({ path: "hours.xlsx", created: true }, { path: "given.xlsx", created: false }), result("read", "hours.xlsx"), result("edit", "plan.md")].map((message) => ({ type: "message", message }));
	assert.deepEqual(filesInChat(made, true).map(({ name }) => name), ["given.md", "given.xlsx"]);
	console.log("✓ looked at are the files this chat has read words of, the latest first, but for those it made");
}
