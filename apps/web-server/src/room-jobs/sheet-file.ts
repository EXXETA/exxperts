/**
 * An Excel file from plain rows, written by the app itself: a long job makes one without a program, so also where it runs
 * no commands (Windows) and where the computer's Python has no library for it. Formulas stay formulas; what they give is
 * worked out afterwards (workbook-results.ts).
 */
import JSZip from "jszip";
import { countsItself } from "../cells-named.js";

export type SheetCell = string | number | boolean | null;
export const SHEET_FORMATS = ["text", "number", "money", "percent", "date", "link"] as const;
export type SheetFormat = (typeof SHEET_FORMATS)[number];
export interface SheetColumn { title: string; format?: SheetFormat }
export interface Sheet { name: string; columns: SheetColumn[]; rows: SheetCell[][]; /** The last row adds the others up. */ total?: boolean; /** Its rows begin at once, in row 1: `columns` has no titles. */ noHead?: true }

const SHEETS_MAX = 20;
const COLUMNS_MAX = 60;
const ROWS_MAX = 5_000;
const CELL_MAX = 32_000;
const WIDTH_MAX = 60;

/** What reaches out of the file when Excel opens it: a page that could be told what stands in the cells, another file, a program. */
const REACHES_OUT = /\b(?:WEBSERVICE|FILTERXML|HYPERLINK|IMAGE|IMPORT\w*|RTD|DDE\w*|CALL|EXEC|REGISTER(?:\.ID)?|STOCKHISTORY|CUBE\w*)\s*\(|https?:|\\\\|\||\[/i;
/** Functions younger than the file format: Excel knows them there only by this name. */
const YOUNGER = /(?<![\w.])(IFS|MAXIFS|MINIFS|SWITCH|TEXTJOIN|CONCAT|XLOOKUP|XMATCH)(?=\s*\()/gi;

/** Why these rows make no file, for the model to put right. */
export class SheetProblem extends Error {}

const escaped = (text: string): string => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const letters = (column: number): string => (column < 26 ? "" : letters(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));
/** Such a formula that means to: which row or column this is. */
const ONLY_WHERE = /\b(?:ROWS?|COLUMNS?|OFFSET|CELL|ADDRESS)\s*\(/i;

const isLink = (text: string): boolean => /^https?:\/\/\S+$/i.test(text) && text.length <= 2_000 && URL.canParse(text);
/** Days since the start of Excel's calendar. */
function dayNumber(text: string): number | null {
	const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? [];
	if (!year) return null;
	const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
	return at.getUTCDate() === Number(day) && Number(year) >= 1901 ? at.getTime() / 86_400_000 + 25_569 : null;
}

/** A name Excel takes, which no other sheet has. */
function sheetNames(sheets: readonly Sheet[]): string[] {
	const taken = new Set<string>();
	return sheets.map(({ name }, at) => {
		const plain = name.replace(/[[\]:*?/\\\p{C}]/gu, " ").replace(/\s+/g, " ").replace(/^[' ]+|[' ]+$/g, "").slice(0, 31).trim() || `Sheet ${at + 1}`;
		let mine = plain;
		for (let count = 2; taken.has(mine.toLowerCase()); count += 1) mine = `${plain.slice(0, 28).trim()} ${count}`;
		taken.add(mine.toLowerCase());
		return mine;
	});
}

// The looks a cell can have, by their place in styles.xml: head, link, then each format plain and in bold.
const HEAD = 1, LINK = 2;
/** A day has its month as a word: 1/9/27 is another day in Zurich than in New York. */
const NUMBER_FORMATS: Array<[SheetFormat, number]> = [["text", 0], ["number", 0], ["money", 4], ["percent", 164], ["date", 165]];
const lookOf = (format: SheetFormat, bold: boolean): number => 3 + Math.max(0, NUMBER_FORMATS.findIndex(([each]) => each === format)) * 2 + (bold ? 1 : 0);
/** The head over a column of numbers, which stand to the right. */
const HEAD_RIGHT = 3 + NUMBER_FORMATS.length * 2;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEFF2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA1AC"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF9AA1AC"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${HEAD_RIGHT + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>${NUMBER_FORMATS.map(([, id]) => [0, 1].map((bold) => `<xf numFmtId="${id}" fontId="${bold}" fillId="0" borderId="${bold ? 2 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`).join("")).join("")}<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** One sheet's own file, and the links in it. */
function sheetXml({ name, columns, rows, total, noHead }: Sheet, first: boolean): { xml: string; links: string[] } {
	if (columns.length === 0 || columns.length > COLUMNS_MAX) throw new SheetProblem(`“${name}” needs 1 to ${COLUMNS_MAX} columns.`);
	if (rows.length > ROWS_MAX) throw new SheetProblem(`“${name}” has more than ${ROWS_MAX} rows.`);
	const top = noHead ? 1 : 2;
	const links: Array<{ at: string; to: string }> = [];
	const widths = columns.map(({ title }) => title.length + 4);
	const words = (at: string, look: number, text: string) => `<c r="${at}" s="${look}" t="inlineStr"><is><t xml:space="preserve">${escaped(text)}</t></is></c>`;
	const cell = (value: SheetCell | undefined, row: number, column: number, bold: boolean): string => {
		const at = `${letters(column)}${row}`, format = columns[column].format ?? "text", look = lookOf(format, bold);
		if (value === null || value === undefined || value === "") return bold ? `<c r="${at}" s="${look}"/>` : "";
		if (typeof value === "boolean") return `<c r="${at}" s="${look}" t="b"><v>${value ? 1 : 0}</v></c>`;
		if (typeof value === "number") {
			if (!Number.isFinite(value)) throw new SheetProblem(`${at} in “${name}” is no number.`);
			widths[column] = Math.max(widths[column], String(value).length + 4);
			return `<c r="${at}" s="${look}"><v>${value}</v></c>`;
		}
		if (value.length > CELL_MAX) throw new SheetProblem(`${at} in “${name}” is too long for a cell.`);
		if (value.startsWith("=") && value.length > 1) {
			if (REACHES_OUT.test(value)) throw new SheetProblem(`The formula in ${at} of “${name}” reaches out of the file. Use values and this file's own cells, and put a web address into its cell as plain text.`);
			if (countsItself(value, column + 1, row) && !ONLY_WHERE.test(value)) throw new SheetProblem(`The formula in ${at} of “${name}” counts ${at} itself, so it gives 0. The first row under the head is row ${top}: name the cells it is meant to count.`);
			widths[column] = Math.max(widths[column], 12);
			return `<c r="${at}" s="${look}"><f>${escaped(value.slice(1).replace(YOUNGER, "_xlfn.$1"))}</f></c>`;
		}
		const day = format === "date" ? dayNumber(value) : null;
		if (day !== null) {
			widths[column] = Math.max(widths[column], 12);
			return `<c r="${at}" s="${look}"><v>${day}</v></c>`;
		}
		widths[column] = Math.max(widths[column], ...value.split("\n").map((line) => line.length + 2));
		if (!isLink(value)) return words(at, look, value);
		links.push({ at, to: value });
		return words(at, LINK, value);
	};
	const lines = rows.map((row, at) => {
		if (row.length > columns.length) throw new SheetProblem(`Row ${at + 1} of “${name}” has ${row.length} cells for ${columns.length} columns.`);
		return `<row r="${at + top}">${columns.map((_, column) => cell(row[column], at + top, column, total === true && at === rows.length - 1)).join("")}</row>`;
	});
	const last = letters(columns.length - 1);
	// A row that adds up stays out of what sorting moves.
	const filtered = noHead ? 0 : rows.length - (total ? 1 : 0);
	return {
		links: links.map(({ to }) => to),
		xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${last}${rows.length + top - 1}"/><sheetViews><sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ""}>${noHead ? "" : '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${Math.min(WIDTH_MAX, Math.max(9, width))}" customWidth="1"/>`).join("")}</cols><sheetData>${noHead ? "" : `<row r="1">${columns.map(({ title, format }, at) => words(`${letters(at)}1`, format === undefined || format === "text" || format === "link" ? HEAD : HEAD_RIGHT, title.slice(0, 250))).join("")}</row>`}${lines.join("")}</sheetData>${filtered > 1 ? `<autoFilter ref="A1:${last}${filtered + 1}"/>` : ""}${links.length > 0 ? `<hyperlinks>${links.map(({ at }, index) => `<hyperlink ref="${at}" r:id="rId${index + 1}"/>`).join("")}</hyperlinks>` : ""}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`.replace("<dimension", '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension'),
	};
}

const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relations = (each: readonly string[]): string => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${each.join("")}</Relationships>`;

export async function sheetFile(sheets: readonly Sheet[]): Promise<Buffer> {
	if (sheets.length === 0 || sheets.length > SHEETS_MAX) throw new SheetProblem(`Give 1 to ${SHEETS_MAX} sheets.`);
	const names = sheetNames(sheets), zip = new JSZip();
	const written = sheets.map((sheet, at) => sheetXml(sheet, at === 0));
	zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, at) => `<Override PartName="/xl/worksheets/sheet${at + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
	zip.file("_rels/.rels", relations([`<Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/>`]));
	const filters = sheets.flatMap(({ columns, rows, total, noHead }, at) => {
		const filtered = noHead ? 0 : rows.length - (total ? 1 : 0);
		return filtered > 1 ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${at}" hidden="1">'${escaped(names[at].replaceAll("'", "''"))}'!$A$1:$${letters(columns.length - 1)}$${filtered + 1}</definedName>`] : [];
	});
	zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELATIONS}"><sheets>${names.map((name, at) => `<sheet name="${escaped(name)}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`).join("")}</sheets>${filters.length > 0 ? `<definedNames>${filters.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
	zip.file("xl/_rels/workbook.xml.rels", relations([...names.map((_, at) => `<Relationship Id="rId${at + 1}" Type="${RELATIONS}/worksheet" Target="worksheets/sheet${at + 1}.xml"/>`), `<Relationship Id="rId${names.length + 1}" Type="${RELATIONS}/styles" Target="styles.xml"/>`]));
	zip.file("xl/styles.xml", STYLES);
	written.forEach(({ xml, links }, at) => {
		zip.file(`xl/worksheets/sheet${at + 1}.xml`, xml);
		if (links.length > 0) zip.file(`xl/worksheets/_rels/sheet${at + 1}.xml.rels`, relations(links.map((to, index) => `<Relationship Id="rId${index + 1}" Type="${RELATIONS}/hyperlink" Target="${escaped(new URL(to).href)}" TargetMode="External"/>`)));
	});
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
