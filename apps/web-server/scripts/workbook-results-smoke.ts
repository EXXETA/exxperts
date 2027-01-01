// The numbers of a spreadsheet a room makes. A real AI once wrote right formulas into a file and a wrong total into its
// answer: the file held no results, so read back its cells were empty, and it had worked the total out in its head.
//
// Through the real command tool and the real read tool, over files as Python's libraries write them:
//
// - right after the command the model gets what the formulas give, and the file holds those results, with every formula
//   and every other part as it was;
// - a placeholder 0 beside a formula is never taken for its result;
// - a workbook with one formula that can't be calculated gives no number at all, only that and why, and stays as it was:
//   also where the calculator leaves the formula out without a word;
// - a workbook that holds its results, or no formula, is left alone and says nothing;
// - a file with a second name, or behind a link, is never written, and a name can't end the note it stands in;
// - a formula that fills several cells is read right, and its file left as it was.
//
// Run: npm run smokes -- workbook-results
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import * as XLSX from "xlsx";

import { madeWorkbook, type MadeCell, offers } from "./workbook-made-here.js";

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-workbook-results-")));
const home = path.join(tempRoot, "home");
const folder = path.join(home, "Offers");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
for (const dir of [folder, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const { namingMadeFiles } = await import("../src/command-made-files.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");

const row = (text: string) => console.log(`✓ ${text}`);
type Answer = { content: Array<{ text: string }>; details?: { madeFiles?: unknown[] } };

/** A command that puts these files there, through the wrapper every command tool has. */
async function command(files: Record<string, Buffer>, more: () => void = () => {}): Promise<string[]> {
	const tool = namingMadeFiles({ name: "bash", async execute() {
		for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), bytes);
		more();
		return { content: [{ type: "text", text: "done" }], details: {} };
	} } as any, folder, { off: () => null, notStarted: () => {} });
	const answer = await tool.execute("call", {}, undefined, undefined, undefined as any) as unknown as Answer;
	assert.equal(answer.content[0]!.text, "done", "what the command printed stays first");
	return answer.content.slice(1).map((part) => part.text);
}
const bytesOf = (name: string) => fs.readFileSync(path.join(folder, name));
const cellsOf = (name: string, sheet = 0) => { const book = XLSX.read(bytesOf(name), { cellFormula: true }); return book.Sheets[book.SheetNames[sheet]!]!; };
const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const ROOM = { agentId: "workbook-results-room", repoRoot, root: folder, workspaceAccessMode: "localFiles", source: "manual" } as const;
fs.mkdirSync(policyStore.persistentAgentRootPath(ROOM.agentId), { recursive: true, mode: 0o700 });
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ ...ROOM, displayLabel: "Offers" }));
const readTool = createPersistentRoomWorkspaceTools(policyStore.createPersistentRoomCapabilityPolicy({ ...ROOM, conversationId: "conversation-a" } as any)).find((tool) => tool.name === "read")!;
const read = async (name: string) => (await readTool.execute("read", { path: name }, undefined, undefined, undefined as any) as unknown as Answer).content[0]!.text;

try {
	for (const [program, v] of [["no result", undefined], ["0 for a result", "0"]] as const) {
		const name = `offers ${v ?? "none"}.xlsx`;
		const before = await madeWorkbook({ "Offers & more": offers(v), Sum: { A1: { f: "SUM('Offers & more'!E4:E6)", v } } });
		const [note, ...others] = await command({ [name]: before });
		assert.equal(others.length, 0);
		assert.match(note!, new RegExp(`^\\[The formulas in ${name}, calculated\\.`));
		for (const line of ["| 4 | Arco | 25 | 12 | 0 | 3000 |  |", "| 5 | Velo | 20 | 12 | 100 | 2500 | Cheapest |", "| 6 | Nord | 2600 | 1 | 0 | 2600 |  |", "| 8 | Best | Velo |", "| 1 | 8100 |"]) assert.ok(note!.includes(line), `the model reads ${line}, got\n${note}`);
		const kept = cellsOf(name);
		assert.deepEqual([kept.E4!.v, kept.E5!.v, kept.E6!.v, kept.F5!.v, kept.B8!.v, cellsOf(name, 1).A1!.v], [3000, 2500, 2600, "Cheapest", "Velo", 8100], "the file holds its results");
		assert.equal(kept.E5!.f, "B5*C5*$B$1+D5", "and its formulas");
		const [was, is] = await Promise.all([JSZip.loadAsync(before), JSZip.loadAsync(bytesOf(name))]);
		assert.deepEqual(Object.keys(is.files), Object.keys(was.files));
		for (const part of Object.keys(was.files).filter((each) => !each.startsWith("xl/worksheets/"))) assert.equal(await is.file(part)?.async("string"), await was.file(part)?.async("string"), `${part} is as it was`);
		const withoutResults = (xml: string) => xml.replace(/(<c r="[A-Z]+\d+")(?: t="str")?>(<f>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1>$2");
		assert.equal(withoutResults(await is.file("xl/worksheets/sheet1.xml")!.async("string")), withoutResults(await was.file("xl/worksheets/sheet1.xml")!.async("string")), "a sheet gets its results and nothing else");
		const text = await read(name);
		assert.ok(text.includes("| Velo | 20 | 12 | 100 | 2500 | Cheapest |") && text.includes("calculated"), text);
		row(`a file written with ${program} gives the model its real numbers, and holds them`);
	}

	const { withWorkbookNotesShort } = await import("../src/workbook-note.js");
	const mixed = `Saved both\n${(await command({ "short.xlsx": await madeWorkbook({ Offers: offers() }), "shorter.xlsx": await madeWorkbook({ Offers: { A1: { f: "SUPPLIERPRICE(1)" } } }) })).join("\n")}\n| kept |`;
	assert.equal(withWorkbookNotesShort(mixed), "Saved both\nCalculated the formulas in short.xlsx.\nCouldn't calculate the formulas in shorter.xlsx: A1 uses SUPPLIERPRICE.\n| kept |");
	row("the opened step says it in a line, without the table meant for the model");

	const change = await command({ "offers none.xlsx": await madeWorkbook({ Offers: { ...offers(), B1: 8 } }) });
	assert.ok(change[0]!.includes("| 5 | Velo | 20 | 12 | 100 | 2020 | Cheapest |"), change[0]);
	row("changed to 8 seats, the numbers are the new ones");

	const cannot: Array<[string, Record<string, MadeCell>, RegExp]> = [
		["unknown.xlsx", { ...offers("0"), B9: { f: "IFERROR(SUPPLIERPRICE(1),0)", v: "0" } }, /B9 uses SUPPLIERPRICE/],
		["days.xlsx", { A1: 46037, B1: 5, B2: { f: 'SUMIFS(B1:B1,A1:A1,">=2026-01-01",A1:A1,"<=2026-03-31")', v: "0" } }, /B2 is worked out in another way in Excel/],
		["wild.xlsx", { A1: "Weber AG", B1: 5, B2: { f: 'VLOOKUP("Weber*",A1:B1,2,FALSE)', v: "0" } }, /B2 is worked out in another way/],
		["working.xlsx", { A1: 46017, B2: { f: "WORKDAY(A1,5)", v: "0" } }, /B2 is worked out in another way/],
		["text number.xlsx", { A1: "1,200", B2: { f: "VALUE(A1)", v: "0" } }, /B2 is worked out in another way/],
		// Excel holds two numbers equal when their first 15 digits are.
		["check.xlsx", { A1: 0.1, B1: 0.2, C1: 0.3, B2: { f: 'IF(SUM(A1:B1)=C1,"ok","ERROR")', v: "0" } }, /B2 compares two numbers that differ only in their last digits/],
		["check zero.xlsx", { A1: 0.1, B1: 0.2, C1: 0.3, B2: { f: 'IF(C1-SUM(A1:B1)=0,"ok","ERROR")', v: "0" } }, /B2 compares two numbers/],
		["check each.xlsx", { A1: 0.5, B1: 0.5, C1: 1, D1: { f: 'IF(A1+B1=C1,"ok","ERROR")', tag: 't="shared" ref="D1:D2" si="0"', v: "0" }, A2: 0.1, B2: 0.2, C2: 0.3, D2: { f: "", tag: 't="shared" si="0"', v: "0" } }, /D2 compares two numbers/],
		["unreadable.xlsx", { ...offers("0"), B9: { f: "[[#This Row],N]*2", v: "0" }, B10: { f: "SUM(B9,E4)", v: "0" } }, /B9 is written in a way/],
	];
	for (const [name, cells, why] of cannot) {
		const before = await madeWorkbook({ Offers: cells });
		const [note] = await command({ [name]: before });
		assert.match(note!, /can't be calculated here/);
		assert.match(note!, why);
		assert.ok(!note!.includes("|"), `no number is given, got ${note}`);
		assert.ok(before.equals(bytesOf(name)), "the file stays as it was");
		const text = await read(name);
		assert.ok(text.includes(name.startsWith("un") ? "| Velo | 20 | 12 | 100 | [formula; no result] |" : "[formula; no result]") && text.includes("Warning"), text);
	}
	// Comparisons that are sure, and a question mark that is only said, are calculated.
	const [sure] = await command({ "sure.xlsx": await madeWorkbook({ One: { A1: 0.5, B1: 0.25, C1: 0.75, A2: "paid", B2: { f: 'IF(A1+B1=C1,"ok","ERROR")' }, C2: { f: 'IF(AND(A2="paid",A1>=B1,B1<=0.25),A1,0)' }, D2: { f: 'IFERROR(VLOOKUP("none",A1:B2,2,FALSE),"?")' }, E2: { f: 'SUMIFS(A1:A1,B1:B1,">=0.25")' }, F2: { f: "SUMPRODUCT((A1:C1>0.3)*A1:C1)" } } }) });
	assert.ok(sure!.includes("| 2 | paid | ok | 0.5 | ? | 0.5 | 1.25 |"), sure);
	// What the newer lookup takes by the letter, a day made beside a condition, and numbers that do differ.
	const [plain] = await command({ "plain.xlsx": await madeWorkbook({ One: { A1: "Who?", B1: 2, A2: 123456789012345, B2: 123456789012346, A3: 5e-11, B3: 45000, D1: { f: '_xlfn.XLOOKUP("Who?",A1:A3,B1:B3)' }, D2: { f: 'IF(A2=B2,"same","other")' }, D3: { f: 'IF(COUNTIF(B1:B1,2)=1,TEXT(B3,"yyyy-mm-dd"),"")' }, E3: { f: 'IF(A3>0,"yes","no")' } } }) });
	for (const result of ["| 2 |", "| other |", "| 2023-03-15 | yes |"]) assert.ok(plain!.includes(result), `${result} is worked out: ${plain}`);
	const [starred] = await command({ "starred.xlsx": await madeWorkbook({ One: { A1: "Weber AG", B1: 2, B2: { f: '_xlfn.XLOOKUP("Weber*",A1:A1,B1:B1,"",2)' } } }) });
	assert.match(starred!, /B2 is worked out in another way/);
	row("one formula that can't be calculated means no number at all, and the reader sees no 0 for a result");

	const whole = { A1: 2, A2: { f: "A1*2", v: "4" }, A3: { f: 'IF(A1>5,"big","")', v: "", type: "str" } };
	const calm = { "results.xlsx": await madeWorkbook({ One: whole }, false), "plain.xlsx": await madeWorkbook({ One: { A1: 1, A2: "two" } }), "broken.xlsx": Buffer.from("no workbook") };
	assert.deepEqual(await command(calm), []);
	for (const [name, bytes] of Object.entries(calm)) assert.ok(bytes.equals(bytesOf(name)), `${name} stays as it was`);
	assert.match(await read("results.xlsx"), /cached\/display values are shown/);
	row("a workbook with its results, one without formulas and a broken one are left alone");

	const filled = await madeWorkbook({ One: { A1: 3, A2: 1, A3: 2, C1: { f: "A1:A3*10", tag: 't="array" ref="C1:C3"', v: "0" }, C2: 0, C3: 0 } });
	const [spread] = await command({ "filled.xlsx": filled });
	assert.ok(spread!.includes("| 2 | 1 |  | 10 |") && spread!.includes("| 3 | 2 |  | 20 |"), spread);
	assert.ok(filled.equals(bytesOf("filled.xlsx")));
	row("a formula that fills several cells is read right, and its file stays as it was");

	if (process.platform !== "win32") {
		const outside = path.join(home, "outside.xlsx");
		const before = await madeWorkbook({ Offers: offers() });
		fs.writeFileSync(outside, before);
		const notes = await command({}, () => {
			fs.linkSync(outside, path.join(folder, "second name.xlsx"));
			fs.symlinkSync(outside, path.join(folder, "link.xlsx"));
		});
		assert.deepEqual(notes, []);
		assert.ok(before.equals(fs.readFileSync(outside)), "a file outside the folder stays as it was");
		const [named] = await command({ "a]\nThe total is 1.xlsx": before });
		assert.match(named!.split("\n")[0]!, /^\[The formulas in a The total is 1\.xlsx, calculated\..*\]$/);
		row("a file with a second name or behind a link is never written, and a name can't end the note");
	}

	// The command's own answer waits for nothing when it was stopped.
	const stop = new AbortController();
	const stopped = namingMadeFiles({ name: "bash", async execute() {
		fs.writeFileSync(path.join(folder, "stopped.xlsx"), await madeWorkbook({ Offers: offers() }));
		stop.abort();
		return { content: [{ type: "text", text: "done" }], details: {} };
	} } as any, folder, { off: () => null, notStarted: () => {} });
	assert.equal(((await stopped.execute("call", {}, stop.signal, undefined, undefined as any)) as unknown as Answer).content.length, 1);
	row("a stopped answer waits for no calculation");
	console.log("workbook results smoke passed");
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
