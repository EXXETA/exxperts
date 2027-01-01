// Widths of tables as other programs write them reach the engine as Word writes them (word-tables.ts), and all others stay.
import assert from "node:assert/strict";
import JSZip from "jszip";
import { withOpenTables, withWordWidths } from "../../web-ui/src/components/file-previews/office/word-tables.js";
import { wordFile, wordParagraph } from "./office-fixtures.js";

const table = (width: string, columns: number[], cells: string[], inside = "") => `<w:tbl><w:tblPr>${width}</w:tblPr><w:tblGrid>${columns.map((each) => `<w:gridCol w:w="${each}"/>`).join("")}</w:tblGrid><w:tr>${cells.map((each) => `<w:tc><w:tcPr>${each}</w:tcPr>${inside}<w:p/></w:tc>`).join("")}</w:tr></w:tbl>`;
const wide = (kind: string, value: number | string) => `<w:tblW w:type="${kind}" w:w="${value}"/>`, cell = (kind: string, value: number | string) => `<w:tcW w:type="${kind}" w:w="${value}"/>`;
const same = (xml: string) => assert.equal(withWordWidths(xml), xml);
assert.equal(withWordWidths(table(wide("auto", 100), [4513, 4513], ["", ""])), table(wide("auto", 0), [4513, 4513], ["", ""]));
assert.equal(withWordWidths("<tbl><tblW w:w='100' w:type='auto'></tblW></tbl>"), "<tbl><tblW w:w=\"0\" w:type='auto'></tblW></tbl>");
assert.equal(withWordWidths(table(wide("pct", "50%"), [100, 100], ["", ""])), table(wide("pct", 2500), [100, 100], ["", ""]));
assert.equal(withWordWidths(table(wide("auto", 0), [100, 100], [cell("dxa", 3000), cell("dxa", 6000)])), table(wide("auto", 0), [3000, 6000], [cell("dxa", 3000), cell("dxa", 6000)]));
assert.equal(withWordWidths(table(wide("pct", 5000), [100, 100], [cell("pct", "30%"), cell("pct", 3500)])), table(wide("pct", 5000), [2700, 6300], [cell("pct", "30%"), cell("pct", 3500)]));
const inner = table(wide("dxa", 900), [100, 100], [cell("dxa", 300), cell("dxa", 600)]);
assert.equal(withWordWidths(table(wide("dxa", 9000), [100, 100], [cell("dxa", 4000), cell("dxa", 5000)], inner)), table(wide("dxa", 9000), [4000, 5000], [cell("dxa", 4000), cell("dxa", 5000)], inner.replace(/<w:gridCol w:w="100"\/><w:gridCol w:w="100"\/>/, '<w:gridCol w:w="300"/><w:gridCol w:w="600"/>')));
for (const fine of [wide("auto", 0), wide("dxa", 100), wide("pct", 5000), wide("nil", 100)]) same(table(fine, [4513, 4513], [cell("dxa", 3000), cell("auto", 100)]));
same(table(wide("auto", 0), [100, 100], [`${cell("dxa", 6000)}<w:gridSpan w:val="2"/>`]));
same(table(wide("auto", 0), [100, 100], [cell("dxa", 6000), ""]));
const opens = new Uint8Array(await wordFile(table(wide("auto", 100), [4513, 4513], ["", ""]))), whole = new Uint8Array(await wordFile(wordParagraph("Quay")));
assert.ok((await (await JSZip.loadAsync(await withOpenTables(opens))).file("word/document.xml")!.async("string")).includes(wide("auto", 0)));
assert.equal(await withOpenTables(whole), whole);
const broken = opens.slice(0, 200);
assert.equal(await withOpenTables(broken), broken);
console.log("office-word-tables-smoke: ok");
