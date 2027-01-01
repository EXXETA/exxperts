// "Make me an Excel file" in a room without commands: the AI writes the rows under the file's name, and the app makes a real
// workbook of them (table-in-text.ts, table-as-workbook.ts). No server and no AI: the room's own write tool.
//
// It plants a folder in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`excel by write smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- excel-by-write`);
	process.exit(1);
}
const { tableIn } = await import("../src/table-in-text.js");
const agents = await import("../src/persistent-agents.js"), policies = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { undoFiles } = await import("../src/room-file-undo.js");

const rows = (text: string) => { const table = tableIn(text); return table && [table.columns.map(({ title }) => title), ...table.rows]; };
const BUDGET = [["What", "CHF"], ["Rent", 1200], ["Food", 450.5]];
for (const text of ["What,CHF\nRent,1200\nFood,450.5\n", "\uFEFFWhat;CHF\r\nRent;1200\r\nFood;450.5", "What\tCHF\nRent\t1200\nFood\t450.5", "| What | CHF |\n|---|---:|\n| Rent | 1200 |\n| Food | 450.5 |", '"What","CHF"\n"Rent","1200"\n\n"Food","450.5"']) assert.deepEqual(rows(text), BUDGET, text);
assert.deepEqual(rows('Name,Note\n"Keller, Ana","said ""yes"""\nBen,'), [["Name", "Note"], ["Keller, Ana", 'said "yes"'], ["Ben", null]], "a comma and quotes in a cell");
assert.deepEqual(rows("Code,Card\n007,1234567890123456"), [["Code", "Card"], ["007", "1234567890123456"]], "what is no amount keeps its digits");
for (const text of ["", "Rent: 1200", "Rent: 1200\nFood: to be seen", "Meet: 12:30\nHome: 18:00", "Note: 3 of us come\nFood: 450", "What,CHF", "Dear Ana, dear Ben,\nthe heating is broken, again, since Monday.\nBye", "What,CHF\nTotal,=IF(B1>0,1,2)", 'What,CHF\n"Rent,1200']) assert.equal(tableIn(text), undefined, text);
// A long file takes no time worth naming: one line of JSON, text full of quotes, a line of spaces, many columns and many formulas.
const wide = Array.from({ length: 100 }, (_, at) => at);
for (const [what, text] of [
	["JSON in one line", `[${'{"name":"Ana","amount":12},'.repeat(7_500)}{}]`],
	["quotes in one line", `a,b\n${'he said "yes", then '.repeat(5_000)}`],
	["nothing but quotes", '"'.repeat(200_001)],
	["1,000 rows of formulas", [wide.map((at) => `C${at}`).join(","), ...Array.from({ length: 1_000 }, (_, row) => wide.map((at) => (at < 2 ? row : `=A${row + 2}+B${row + 2}`)).join(","))].join("\n")],
	["a line of spaces", `Rent: 1200\n${" ".repeat(20_000)}x\nFood: 450`],
	["very many columns", `${"a,".repeat(100_000)}a\n${"1,".repeat(100_000)}1`],
] as const) {
	const began = performance.now();
	tableIn(text);
	assert.ok(performance.now() - began < 1_000 * Number(process.env.SMOKE_SLOW_MACHINE_FACTOR ?? 1), `${what}: ${Math.round(performance.now() - began)} ms`);
}
// The rows a small AI wrote with a head row in mind that it left out: the total counted itself, and the file said 0.
const NO_HEAD = [["", ""], ["Rent", 1200], ["Food", 450], ["Phone", 40], ["Total", "=SUM(B1:B3)"]];
for (const [text, wanted] of [
	["Rent,1200\nFood,450\nPhone,40\nTotal,=SUM(B2:B4)", NO_HEAD],
	["Rent,1200\nFood,450\nPhone,40\nTotal,=SUM(B1:B3)", NO_HEAD],
	["Rent,1200\nFood,450\nPhone,40\nTotal,=SUM(B1:B4)", NO_HEAD],
	// "Rent: 1200", line after line, was refused, and the next try got its total wrong.
	["Rent: 1200\nFood: 450\nPhone: 40\nTotal: 1690", [["", ""], ["Rent", 1200], ["Food", 450], ["Phone", 40], ["Total", 1690]]],
	["- Rent: CHF 1'200\n- Food: CHF 450\nTotal: =SUM(B1:B2)", [["", ""], ["- Rent", 1200], ["- Food", 450], ["Total", "=SUM(B1:B2)"]].map((row) => row.map((cell) => (typeof cell === "string" ? cell.replace(/^- /, "") : cell)))],
	// A formula that can be worked out stays as it was written, whatever it leaves out: the app made 1800 of a total of 1500.
	...["Deposit already paid,300", "Of that VAT,120", "davon MwSt,120", "Optional training,2000", "Employees,12"].flatMap((line) => ["Total", "Gesamt", "Total CHF:", "Total costs"].map((name) => [`Item,CHF\nTable,900\nChairs,600\n${line}\n${name},=SUM(B2:B3)`, [["Item", "CHF"], ["Table", 900], ["Chairs", 600], [line.split(",")[0], Number(line.split(",")[1])], [name, "=SUM(B2:B3)"]]] as const)),
	["What,CHF\nRent,1200\nFood,450\nPhone,40\nTotal,=SUM(B1:B3)", [["What", "CHF"], ["Rent", 1200], ["Food", 450], ["Phone", 40], ["Total", "=SUM(B1:B3)"]]],
	["What,CHF\nRent,1200\nFood,450\nTotal,=SUM(B2:D2)", [["What", "CHF"], ["Rent", 1200], ["Food", 450], ["Total", "=SUM(B2:D2)"]]],
	["Budget,=B2*12\nRent a month,1200", [["", ""], ["Budget", "=B2*12"], ["Rent a month", 1200]]],
	// Counting itself from a later line on, or with a first line that may be a year, nobody can tell what was meant.
	["What,CHF\nPay,2000\nRent,1200\nFood,300\nCosts,=SUM(B3:B5)", [["What", "CHF"], ["Pay", 2000], ["Rent", 1200], ["Food", 300], ["Costs", "=SUM(B3:B5)"]]],
	["What,CHF\nRent,1200\nFood,450\nBoth,=SUM(B2:B3)\nPhone,40\nTotal,=SUM(B2:B6)", [["What", "CHF"], ["Rent", 1200], ["Food", 450], ["Both", "=SUM(B2:B3)"], ["Phone", 40], ["Total", "=SUM(B2:B6)"]]],
	// Nothing, a word or a heading between the lines ends no table: 450 was given as the total of 1650.
	["Item,CHF\nRent,1200\nPhone,\nFood,450\nTotal,=SUM(B2:B5)", [["Item", "CHF"], ["Rent", 1200], ["Phone", null], ["Food", 450], ["Total", "=SUM(B2:B4)"]]],
	["Item,CHF\nRent,1200\nPhone,open\nFood,450\nTotal,=SUM(B2:B5)", [["Item", "CHF"], ["Rent", 1200], ["Phone", "open"], ["Food", 450], ["Total", "=SUM(B2:B4)"]]],
	["Item,CHF\nFixed costs\nRent,1200\nPhone,40\nOther costs\nFood,450\nFun,60\nTotal,=SUM(B2:B8)", [["Item", "CHF"], ["Fixed costs"], ["Rent", 1200], ["Phone", 40], ["Other costs"], ["Food", 450], ["Fun", 60], ["Total", "=SUM(B2:B7)"]]],
	["Item,CHF\nRent,1200\n\nFood,450\nTotal,=SUM(B2:B5)", [["Item", "CHF"], ["Rent", 1200], [null], ["Food", 450], ["Total", "=SUM(B2:B4)"]]],
	["Rent,2000\nFood,450\nTotal,=SUM(B2:B3)", [["", ""], ["Rent", 2000], ["Food", 450], ["Total", "=SUM(B2:B3)"]]],
	["Q,Jan,Feb,All\nRent,5,6,=SUM(B2:C2)\nFood,1,2,=SUM(B3:C3)\nTotal,=SUM(B2:B3),=SUM(C2:C3),=SUM(B4:C4)", [["Q", "Jan", "Feb", "All"], ["Rent", 5, 6, "=SUM(B2:C2)"], ["Food", 1, 2, "=SUM(B3:C3)"], ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=SUM(B4:C4)"]]],
	["What,CHF\nRent,1200\nFood,450\nTotal,=SUM(B2:B4)", [["What", "CHF"], ["Rent", 1200], ["Food", 450], ["Total", "=SUM(B2:B3)"]]],
	["What,2025,2026\nRent,1200,1250\nTotal,=SUM(B2:B2),=SUM(C2:C2)", [["What", "2025", "2026"], ["Rent", 1200, 1250], ["Total", "=SUM(B2:B2)", "=SUM(C2:C2)"]]],
	["Pens,3,2.5,=B2*C2\nInk,1,9,=B3*C3", [["", "", "", ""], ["Pens", 3, 2.5, "=B1*C1"], ["Ink", 1, 9, "=B2*C2"]]],
	["What,Cost\nRent,$1200\nFood,\"$1,450.50\"\nTotal,=SUM(B2:B3)", [["What", "Cost ($)"], ["Rent", 1200], ["Food", 1450.5], ["Total", "=SUM(B2:B3)"]]],
	["What,Cost\nRent,$1200\nFood,€450", [["What", "Cost"], ["Rent", "$1200"], ["Food", "€450"]]],
	["Q,Sales\nJan,5\nFeb,6\nSubtotal,=SUM(B2:B3)\nMar,7\nTotal,=B4+B5", [["Q", "Sales"], ["Jan", 5], ["Feb", 6], ["Subtotal", "=SUM(B2:B3)"], ["Mar", 7], ["Total", "=B4+B5"]]],
	["Item,CHF\nPay,2000\nRent,1200\nFood,300\nTotal costs,=SUM(B3:B4)\nTotal hours,=SUM(B2:B2)", [["Item", "CHF"], ["Pay", 2000], ["Rent", 1200], ["Food", 300], ["Total costs", "=SUM(B3:B4)"], ["Total hours", "=SUM(B2:B2)"]]],
	...[["Total income", "Total expenses"], ["Summe Einnahmen", "Summe Ausgaben"], ["Total des revenus", "Total des dépenses"], ["Total ingresos", "Total gastos"], ["Totale entrate", "Totale uscite"]].map(([one, two]) => [`Item,CHF\nPay,2000\nBonus,500\nRent,1200\nFood,300\n${one},=SUM(B2:B3)\n${two},=SUM(B4:B5)\nLeft,=B6-B7`, [["Item", "CHF"], ["Pay", 2000], ["Bonus", 500], ["Rent", 1200], ["Food", 300], [one, "=SUM(B2:B3)"], [two, "=SUM(B4:B5)"], ["Left", "=B6-B7"]]] as const),
	["Item,Jan,Feb,Sum\nRent,5,6,=SUM(B2:C2)", [["Item", "Jan", "Feb", "Sum"], ["Rent", 5, 6, "=SUM(B2:C2)"]]],
] as const) assert.deepEqual(rows(text), wanted, text);
for (const [text, wanted] of [
	// An empty line is a row where the formulas counted it, and none where they didn't.
	["What,CHF,Twice\nRent,1200,=B2*2\n\nFood,450,=B4*2\nTotal,=SUM(B2:B4)", [["What", "CHF", "Twice"], ["Rent", 1200, "=B2*2"], [null], ["Food", 450, "=B4*2"], ["Total", "=SUM(B2:B4)"]]],
	["What,CHF,Twice\nRent,1200,=B2*2\n\nFood,450,=B3*2\nTotal,=SUM(B2:B3)", [["What", "CHF", "Twice"], ["Rent", 1200, "=B2*2"], ["Food", 450, "=B3*2"], ["Total", "=SUM(B2:B3)"]]],
	["Was;Betrag;Am\nMiete;1.200;24.12.2026\nEssen;450,50;25.12.2026\nTotal;=SUM(B2:B3)", [["Was", "Betrag", "Am"], ["Miete", 1200, "24.12.2026"], ["Essen", 450.5, "25.12.2026"], ["Total", "=SUM(B2:B3)"]]],
	["Was;Betrag\nMiete;1.200 €\nEssen;450 €\nSumme;=SUM(B2:B3)", [["Was", "Betrag (€)"], ["Miete", 1200], ["Essen", 450], ["Summe", "=SUM(B2:B3)"]]],
	["Tag;Stunden\nMo;7,5\nDi;8,5\nSumme;=SUM(B2:B3)", [["Tag", "Stunden"], ["Mo", 7.5], ["Di", 8.5], ["Summe", "=SUM(B2:B3)"]]],
	// The price of a litre or a kilowatt hour has three digits behind its point, and rooms 1 and 5 are only counted.
	["Station,Price per litre\nShell,1.759 €\nAral,1.779 €\nAverage,=AVERAGE(B2:B3)", [["Station", "Price per litre (€)"], ["Shell", 1.759], ["Aral", 1.779], ["Average", "=AVERAGE(B2:B3)"]]],
	["Tarif;Preis\nTag;1.329 €\nNacht;0.329 €\nMittel;=AVERAGE(B2:B3)", [["Tarif", "Preis (€)"], ["Tag", 1.329], ["Nacht", 0.329], ["Mittel", "=AVERAGE(B2:B3)"]]],
	["Floor;Rooms;Area\nOne;1,5;12.345\nTwo;2,6;11.250\nAll;=COUNTA(B2:B3);=SUM(C2:C3)", [["Floor", "Rooms", "Area"], ["One", "1,5", 12.345], ["Two", "2,6", 11.25], ["All", "=COUNTA(B2:B3)", "=SUM(C2:C3)"]]],
	["Item;Hours;Version\nA;7,5;1.234\nB;3,5;2.100\nTotal;=SUM(B2:B3);", [["Item", "Hours", "Version"], ["A", 7.5, 1.234], ["B", 3.5, 2.1], ["Total", "=SUM(B2:B3)", null]]],
	["Std;Satz;Betrag\n7,5;80;=A2*B2", [["Std", "Satz", "Betrag"], [7.5, 80, "=A2*B2"]]],
	["Raum;Tage;Kosten\nA;1,2;80\nB;3,5;90\nSumme;;=SUM(C2:C3)", [["Raum", "Tage", "Kosten"], ["A", "1,2", 80], ["B", "3,5", 90], ["Summe", null, "=SUM(C2:C3)"]]],
	["What,Amount\n\nRent,1200\nFood,450\n\nTotal,=SUM(B2:B3)", [["What", "Amount"], ["Rent", 1200], ["Food", 450], ["Total", "=SUM(B2:B3)"]]],
	["What,Amount\n\nRent,1200\nFood,450\n\nTotal,=SUM(B3:B4)", [["What", "Amount"], [null], ["Rent", 1200], ["Food", 450], [null], ["Total", "=SUM(B3:B4)"]]],
	["Part,Length\nA,1.200\nB,3.55", [["Part", "Length"], ["A", 1.2], ["B", 3.55]]],
	[",Jan,Feb\nRent,5,6", [["", "Jan", "Feb"], ["Rent", 5, 6]]],
	["What,CHF\nFixed costs\nRent,1200\nPhone,40", [["What", "CHF"], ["Fixed costs"], ["Rent", 1200], ["Phone", 40]]],
] as const) assert.deepEqual(rows(text), wanted, text);
console.log("✓ empty lines, a line that heads others, an empty first cell and amounts with a comma are read as they are meant");
console.log("✓ a total never counts itself, with or without a head row, and one that can be worked out stays as it was written");
console.log("✓ a table is read from commas, semicolons, tabs and Markdown, and prose is none");

const folder = path.join(home, "Budget");
fs.mkdirSync(folder);
const at = (name: string) => path.join(folder, name);
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Budget", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Budget", source: "manual" }));
const policy = policies.readPersistentRoomDefaultCapabilityPolicy(roomId)!;
const write: any = createPersistentRoomWorkspaceTools(policy).find((tool: any) => tool.name === "write");
const call = (params: object) => write.execute("w", params, undefined, undefined, { sessionManager: { getBranch: () => [] } });

const done = await call({ path: "budget.xlsx", content: "What,CHF\nRent,1200\nFood,450\nPhone,40\nTotal,=SUM(B2:B4)\n" });
const bytes = fs.readFileSync(at("budget.xlsx")), sheet = XLSX.read(Buffer.from(bytes)).Sheets.Sheet1!;
assert.equal(bytes.subarray(0, 2).toString(), "PK", "a real workbook");
assert.deepEqual([sheet.A1?.v, sheet.B2?.v, sheet.B2?.t, sheet.B5?.f, sheet.B5?.v], ["What", 1200, "n", "SUM(B2:B4)", 1690], "numbers add up, the formula stays one and its result is in the file");
const told = done.content.map(({ text }: { text: string }) => text).join("\n");
assert.match(told, /budget\.xlsx.*real Excel file.*formulas in budget\.xlsx, calculated.*1690/s, "the room is told the total instead of working it out");
assert.equal(done.details.bytes, bytes.length);
assert.equal(done.details.fileStep.files[0].path, "budget.xlsx");
console.log("✓ rows written as budget.xlsx are a real Excel file with its total worked out");

const bare = await call({ path: "bare.xlsx", content: "Rent,1200\nFood,450\nPhone,40\nTotal,=SUM(B2:B4)" });
const plain = XLSX.read(Buffer.from(fs.readFileSync(at("bare.xlsx")))).Sheets.Sheet1!;
assert.deepEqual([plain["!ref"], plain.A1?.v, plain.B1?.v, plain.B1?.t, plain.B4?.f, plain.B4?.v], ["A1:B4", "Rent", 1200, "n", "SUM(B1:B3)", 1690], "without a head the first line is a line like the others");
assert.match(bare.content.map(({ text }: { text: string }) => text).join("\n"), /1690/);
await assert.rejects(() => call({ path: "round.xlsx", content: "What,CHF\nRent,5\nTwice,=B3*2" }), /Nothing was saved: The formula in B3 of .* counts B3 itself/);
await assert.rejects(() => call({ path: "round.xlsx", content: "Rent,2000\nFood,450\nTotal,=SUM(B2:B3)" }), /Nothing was saved: The formula in B3 of .* counts B3 itself/);
fs.rmSync(at("bare.xlsx"));
for (const [name, content, said] of [
	["paid", "Item,CHF\nTable,900\nChairs,600\nDeposit already paid,300\nTotal,=SUM(B2:B3)", /1500.*The total in B5 leaves out row 4\. The file has it as you wrote it/s],
	["early", "Item,CHF\nTable,900\nChairs,600\nLamp,300\nMat,20\nTotal costs,=SUM(B3:B3)", /The total in B6 leaves out row 2 and rows 4 to 5\./],
	["across", "Item,CHF\nTable,900\nChairs,600\nTotal,=SUM(B2:D2)", /The total in B4 adds up row 2 alone\./],
	["gaps", "Item,CHF\nFixed costs\nTable,900\nChairs,open\nOther costs\nLamp,300\nMat,20\nTotal,=SUM(B6:B6)", /The total in B8 leaves out row 3 and row 7\./],
	["whole", "Item,CHF\nTable,900\nChairs,600\nTotal,=SUM(B2:B3)", null],
	["named", "Item,CHF\nPay,2000\nRent,1200\nFood,300\nTotal expenses,=SUM(B3:B4)", null],
] as const) {
	const text = (await call({ path: `${name}.xlsx`, content })).content.map(({ text }: { text: string }) => text).join("\n");
	if (said) assert.match(text, said, name);
	else assert.doesNotMatch(text, /The total in/, name);
	fs.rmSync(at(`${name}.xlsx`));
}
console.log("✓ the room is told which rows a total leaves out, and the file keeps the total as it was written");
console.log("✓ rows without a head are a file of their own, and a formula that counts itself is refused");

// A table the app made itself, untouched since, may be put right: a small AI saw its total wrong and couldn't write it again.
await assert.rejects(() => call({ path: "budget.xlsx", content: "What,CHF\nRent,1" }), /already exists.*overwrite=true/s);
const again = await call({ path: "budget.xlsx", content: "What,CHF\nRent,1300\nFood,450\nTotal,=SUM(B2:B3)", overwrite: true });
assert.match(again.content.map(({ text }: { text: string }) => text).join("\n"), /1750/);
await undoFiles(policy, [again.details.fileStep.id], "before");
assert.ok(fs.readFileSync(at("budget.xlsx")).equals(bytes), "Undo brings the one before back");
const book = XLSX.read(Buffer.from(bytes));
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Mine"]]), "Mine");
fs.writeFileSync(at("budget.xlsx"), XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
const theirs = fs.readFileSync(at("budget.xlsx"));
for (const overwrite of [true, false]) await assert.rejects(() => call({ path: "budget.xlsx", content: "What,CHF\nRent,1", overwrite }), /^\w*Error: Nothing was saved: budget\.xlsx is there already/);
assert.ok(fs.readFileSync(at("budget.xlsx")).equals(theirs), "a workbook somebody else worked on stays as it is");
fs.writeFileSync(at("budget.xlsx"), bytes);
await assert.rejects(() => call({ path: "x.xlsx", content: 'What,Is\nRate,"=WEBSERVICE(""https://example.com"")"' }), /Nothing was saved: The formula in B2 .* reaches out/);
await call({ path: "plain.csv", content: "What,CHF\nRent,1200" });
assert.equal(fs.readFileSync(at("plain.csv"), "utf-8"), "What,CHF\nRent,1200", "a CSV file stays text");
await undoFiles(policy, [done.details.fileStep.id], "before");
assert.deepEqual(fs.readdirSync(folder), ["plain.csv"], "Undo takes it away again");
console.log("✓ a workbook that is there isn't replaced, a formula reaches nothing outside, and Undo works");
process.exit(0);
