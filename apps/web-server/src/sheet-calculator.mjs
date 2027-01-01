// What a spreadsheet's formulas give, for the document worker (shelf-parse-worker.mjs): programs that write workbooks save
// a formula without its result, or with 0 for one, and leave the calculating to Excel. A room that reads such a file back
// sees an empty cell or a wrong 0, and a preview that doesn't calculate shows the same to the person.
//
// The engine is the side panel's own (@betteroffice/xlsx), with no network and a time budget of its own. It can leave a
// formula out without a word, and a total over that cell would then be wrong, so every formula goes in with a mark for a
// result: one that keeps its mark, or that the engine names, means that nothing of the workbook counts as calculated.
//
// Only the worker loads this file.
import JSZip from "jszip";

/** What stands in a cell whose formula has no result, for the engine and for the reader. */
export const NO_RESULT = "[formula; no result]";
/** Past these no formula is calculated: it would take the memory and the time of reading the workbook. */
const MOST_FORMULAS = 100_000;
const MOST_SHEET_CHARS = 12 * 1024 * 1024;
/** Past this a workbook isn't even looked through for formulas without results. */
const MOST_CHARS_LOOKED_THROUGH = 48 * 1024 * 1024;
const NAMED_AT_MOST = 5;
/** Past this the comparisons aren't tried one by one. */
const MOST_COMPARISONS = 20_000;

const SHEET_PART = /^xl\/worksheets\/[^/]+\.xml$/;
const attributeOf = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((value) => value !== undefined);

/** A sheet's cells in order, each found by looking forward only, or null where the part isn't written the plain way every program writes it. */
function cellsOf(xml) {
	const cells = [];
	const opening = /<c(?=[\s/>])[^>]*>/g;
	for (let found = opening.exec(xml); found; found = opening.exec(xml)) {
		const tag = found[0];
		const start = found.index;
		const ref = attributeOf(tag, "r");
		if (!ref) return null;
		if (tag.endsWith("/>")) {
			cells.push({ ref, tag, start, end: opening.lastIndex, formula: null, formulaTag: "", value: null });
			continue;
		}
		const close = xml.indexOf("</c>", opening.lastIndex);
		if (close === -1) return null;
		const body = xml.slice(opening.lastIndex, close);
		const formula = /^\s*(<f(?=[\s/>])[^>]*>)/.exec(body);
		let formulaXml = null;
		if (formula) {
			const end = formula[1].endsWith("/>") ? formula[0].length : body.indexOf("</f>") + 4;
			if (end < formula[0].length) return null;
			formulaXml = body.slice(0, end).trim();
		}
		const value = /<v(?=[\s/>])[^>]*>([^<]*)<\/v>/.exec(body);
		cells.push({ ref, tag, start, end: close + 4, formula: formulaXml, formulaTag: formula ? formula[1] : "", value: value ? value[1] : null });
		opening.lastIndex = close + 4;
	}
	return cells;
}

/** The sheet with the cells `change` answers for written anew; every other character stays as it was. */
function withCells(xml, cells, change) {
	const parts = [];
	let at = 0;
	for (const cell of cells) {
		const written = change(cell);
		if (written === null) continue;
		parts.push(xml.slice(at, cell.start), written);
		at = cell.end;
	}
	parts.push(xml.slice(at));
	return parts.join("");
}

const placeOf = (ref) => {
	const [, letters, row] = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref) ?? ["", "", "0"];
	return { column: [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0), row: Number(row) };
};

/** Whether a cell lies where a formula of another cell puts its results. */
function filledBy(cells) {
	const areas = cells.flatMap(({ formulaTag }) => {
		const [from, to] = attributeOf(formulaTag, "t") === "shared" ? [] : (attributeOf(formulaTag, "ref") ?? "").split(":");
		return to ? [[placeOf(from), placeOf(to)]] : [];
	});
	return (ref) => {
		if (areas.length === 0) return false;
		const at = placeOf(ref);
		return areas.some(([from, to]) => at.column >= from.column && at.column <= to.column && at.row >= from.row && at.row <= to.row);
	};
}

const typed = (tag, type) => `${tag.replace(/\s*\/?>$/, "").replace(/\st\s*=\s*(?:"[^"]*"|'[^']*')/, "")}${type ? ` t="${type}"` : ""}>`;
const typeOf = (cell) => attributeOf(cell.tag, "t") ?? "n";
// An empty result counts only as an empty text: some programs save one beside every formula.
const hasResult = (cell) => cell.value !== null && (cell.value !== "" || typeOf(cell) === "str");

// What the engine works out in another way than Excel, without a word.
const WORKING_DAYS = /\bWORKDAY(?:\.INTL)?\(/i;
/** A day written as text in a condition: ">=2026-01-01", "1 Feb 2026", or what TEXT makes one of. */
const CONDITION = /^(?:SUM|COUNT|AVERAGE|MAX|MIN)IFS?$/;
const DAY_IN_WORDS = /"(?:[<>]=?|<>|=)? ?(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[-. ]{1,2}(?:jan|fe[bv]|fév|m[aä]r|a[pvb]r|ma[iyg]|ju[nilf]|giu|lug|a[ug][go]|ao[uû]|se[pt]|o[ckt]t|nov|d[eéi][cz]|ene|gen)[a-zà-ÿ]*[-. ]{1,2}\d{2,4}|(?:jan|fe[bv]|fév|m[aä]r|a[pvb]r|ma[iyg]|ju[nilf]|giu|lug|a[ug][go]|ao[uû]|se[pt]|o[ckt]t|nov|d[eéi][cz]|ene|gen)[a-zà-ÿ]*\.? \d{1,2}, ?\d{4}|[ymd]{1,4}[-/.][ymd]{1,4}[-/.][ymd]{1,4})"/i;
/** "?" and "*" in what is looked for stand for any letters, but not where only the nearest is looked for, nor in the newer two unless they ask for it. */
const ANY_LETTERS = /"[^"]*[?*~][^"]*"/;
const looksForAny = (name, [first = "", second, third, fourth, fifth]) => {
	if (!ANY_LETTERS.test(first)) return false;
	if (name === "SEARCH") return true;
	if (name === "VLOOKUP" || name === "HLOOKUP") return fourth !== undefined && !/^(?:TRUE|1)$/i.test(fourth);
	if (name === "MATCH") return third !== undefined && !/^-?1$/.test(third);
	const way = name === "XLOOKUP" ? fifth : name === "XMATCH" ? third : undefined;
	return way !== undefined && !/^(?:0|-?1|)$/.test(way);
};
/** Every function a formula calls, with what stands between its commas. */
function callsIn(formula) {
	const calls = [], open = [];
	for (const { 0: sign, 1: name, index } of formula.matchAll(/"[^"]*"|'[^']*'|((?<![\w.])[A-Z_][\w.]*)?\(|[){},]/gi)) {
		const here = open.at(-1);
		if (sign.endsWith("(") || sign === "{") open.push({ name: (name ?? "").toUpperCase().replace(/^_XLFN\./, ""), values: [], from: index + sign.length });
		else if (here && /^[,)}]$/.test(sign)) {
			here.values.push(formula.slice(here.from, index).trim());
			here.from = index + 1;
			if (sign !== ",") calls.push(open.pop());
		}
	}
	return calls;
}
/** The engine reads fewer texts as a number than Excel does. */
const READS_NUMBER = /\bVALUE\(/i;
const HIDES_ERRORS = /\b(?:IFERROR|IFNA|IS\w+)\(/i;
const plainFormula = (formulaXml) => (formulaXml ?? "").replace(/^<[^>]*>|<\/f>$/g, "").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const worksOutOtherwise = (formula) => WORKING_DAYS.test(formula) || (READS_NUMBER.test(formula) && HIDES_ERRORS.test(formula)) || callsIn(formula).some(({ name, values }) => looksForAny(name, values) || (CONDITION.test(name) && values.some((value) => DAY_IN_WORDS.test(value))));

/** The two sides of every comparison in a formula, but for those with a text of its own. */
function comparedIn(formula) {
	const sides = [];
	const open = [{ from: 1, left: null }];
	for (const { 0: sign, index } of formula.matchAll(/"[^"]*"|'[^']*'|\[[^\]]*\]|<>|[<>]=?|[=(){},;]|$/g)) {
		if (index === 0 || /^["'[]/.test(sign)) continue;
		if (sign === "(" || sign === "{") {
			open.push({ from: index + 1, left: null });
			continue;
		}
		const here = open.at(-1);
		const side = formula.slice(here.from, index).trim();
		if (here.left && side && !/^(?:"|(?:TRUE|FALSE)$)/i.test(here.left) && !/^(?:"|(?:TRUE|FALSE)$)/i.test(side)) sides.push([here.left, side]);
		if (sign === ")" || sign === "}") {
			if (open.length > 1) open.pop();
		} else Object.assign(here, { from: index + sign.length, left: /^[<>=]/.test(sign) ? side : null });
	}
	return sides;
}

/**
 * The first cell that compares two numbers which differ only in their last digits, as 0.1+0.2 and 0.3 do. Excel holds
 * them equal and the engine doesn't: a sum was called wrong beside its own right total. Each comparison is tried in a
 * cell far off the sheet. Two whole numbers are never that near, and a cell with a tiny number typed in it isn't 0.
 */
function nearlyEqualIn(workbook, sheetAt, sheets) {
	const { sheetIds } = workbook.sheetInfo();
	let tried = 0;
	for (const { name, cells } of sheets) {
		const sheet = sheetAt.get(name);
		// A formula shared by several cells stands in the first of them alone.
		const asking = cells.filter(({ formula }) => formula !== null && (/[<>=]/.test(plainFormula(formula)) || /\st="shared"/.test(formula)));
		if (asking.length > 0 && sheet === undefined) return "";
		const worked = new Set(cells.filter(({ formula }) => formula !== null).map(({ ref }) => ref));
		const typedIn = (side) => /^\$?[A-Z]{1,3}\$?\d+$/i.test(side) && !worked.has(side.replaceAll("$", "").toUpperCase());
		const probes = asking.flatMap(({ ref }) => {
			const at = placeOf(ref);
			return comparedIn(workbook.cell(sheet, at.row - 1, at.column - 1).input).map(([left, right]) => {
				const apart = `ABS((${left})-(${right}))`;
				const [oneWhole, otherWhole] = [left, right].map((side) => `((${side})=INT(${side}))`);
				// What is left of a sum that comes to nothing, as in C1-SUM(A1:B1)=0.
				const nothing = [[left, right], [right, left]].flatMap(([side, other]) => (typedIn(other) ? [] : [`((${side})=0)`])).join("+") || "0";
				return { ref, input: `=SUMPRODUCT((${apart}>0)*(${oneWhole}*${otherWhole}=0)*(${apart}<=ABS(${left})*5E-15+(${nothing})*1E-10))` };
			});
		});
		if (probes.length === 0) continue;
		if ((tried += probes.length) > MOST_COMPARISONS) return "";
		const [row, col] = [1_048_575 - probes.length, 16_383];
		workbook.editCells(sheet, probes.map(({ input }, at) => ({ row: row + at, col, input })), { protectedSheets: "allow" });
		const read = workbook.readCells({ ranges: [{ sheetId: sheetIds[sheet], range: { kind: "rowCol", start: { row, col }, end: { row: row + probes.length - 1, col } } }] });
		if (!read.ok) return "";
		// An error means that these aren't numbers.
		const found = read.ranges[0].cells.findIndex(([{ value }]) => value.kind === "number" && value.value > 0);
		if (found !== -1) return probes[found].ref;
	}
	return null;
}

let engine;
function loadEngine() {
	engine ??= import("@betteroffice/xlsx").then(async (module) => {
		await module.initWasm(undefined, { png: false });
		return module;
	});
	return engine;
}

/**
 * The workbook's formulas calculated, where the file says or shows that they need it; null where every formula holds a
 * result already, or there is none. `bytes` then hold the workbook to read: with every result in its cell, or, where not
 * all could be calculated, with NO_RESULT in every formula's cell and `why` for the reader. `keep`: these bytes are the
 * person's file with nothing but results added.
 */
export async function calculated(buffer) {
	const zip = await JSZip.loadAsync(buffer);
	const book = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
	const calculation = /<calcPr(?=[\s/>])[^>]*>/.exec(book)?.[0];
	const asked = /^(?:1|true)$/.test((calculation && attributeOf(calculation, "fullCalcOnLoad")) ?? "");
	const sheets = [];
	let formulas = 0;
	let missing = false;
	let chars = 0;
	for (const name of Object.keys(zip.files).filter((each) => SHEET_PART.test(each))) {
		const xml = await zip.file(name).async("string");
		chars += xml.length;
		if (chars > MOST_CHARS_LOOKED_THROUGH) return null;
		const cells = cellsOf(xml);
		if (cells === null) return null;
		for (const cell of cells) {
			if (cell.formula === null) continue;
			formulas += 1;
			if (!hasResult(cell)) missing = true;
		}
		sheets.push({ name, xml, cells, filled: filledBy(cells) });
	}
	if (formulas === 0 || !(asked || missing)) return null;

	const pack = (changed) => {
		for (const [name, xml] of changed) zip.file(name, xml);
		return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
	};
	const mark = (which) => pack(sheets.map(({ name, xml, cells, filled }) => [name, withCells(xml, cells, (cell) => ((cell.formula !== null || filled(cell.ref)) && which(cell) ? `${typed(cell.tag, "str")}${cell.formula ?? ""}<v>${NO_RESULT}</v></c>` : null))]));
	// A result the file holds and doesn't call old stays one to read.
	const not = async (why) => ({ bytes: await mark((cell) => asked || !hasResult(cell)), keep: false, why });
	if (formulas > MOST_FORMULAS || chars > MOST_SHEET_CHARS) return not("the workbook is too large");

	const other = sheets.flatMap(({ cells }) => cells).find(({ formula }) => formula !== null && worksOutOtherwise(plainFormula(formula)));
	if (other) return not(`${other.ref} is worked out in another way in Excel`);

	let answer;
	let status;
	let workbook;
	try {
		const { openWorkbook } = await loadEngine();
		workbook = openWorkbook(new Uint8Array(await mark(() => true)), { recalculate: "stale" });
		status = workbook.recalculate();
		answer = await JSZip.loadAsync(workbook.saveWithWarnings().bytes);
	} catch {
		return not("the calculator could not open this workbook");
	}
	const named = status.unevaluatedCells.map(({ address, functions }) => `${address}${functions?.length ? ` uses ${functions.join(", ")}` : ""}`);
	if (named.length > 0) return not(`${named.slice(0, NAMED_AT_MOST).join("; ")}${named.length > NAMED_AT_MOST ? `; and ${named.length - NAMED_AT_MOST} more` : ""}`);
	if (status.limitedCells.length > 0) return not("they take too long");

	const changed = [];
	let keep = true;
	for (const { name, xml, cells, filled } of sheets) {
		const results = cellsOf((await answer.file(name)?.async("string")) ?? "");
		if (results === null) return not("the calculator could not finish");
		const byRef = new Map(results.map((cell) => [cell.ref, cell]));
		for (const cell of cells) {
			const result = byRef.get(cell.ref);
			if (cell.formula === null) continue;
			if (!result || result.value === null || result.value === NO_RESULT || !["n", "str", "b", "e"].includes(typeOf(result))) return not(`${cell.ref} is written in a way the calculator doesn't know`);
			if (typeOf(result) === "e" && READS_NUMBER.test(cell.formula)) return not(`${cell.ref} is worked out in another way in Excel`);
		}
		// A formula that fills several cells puts results in cells without one of their own, and may need some the file lacks: the engine's copy has them, for reading only.
		const known = new Set(cells.map((cell) => cell.ref));
		if (results.some((cell) => cell.value !== null && !known.has(cell.ref)) || cells.some((cell) => cell.formula === null && filled(cell.ref))) keep = false;
		changed.push([name, withCells(xml, cells, (cell) => {
			if (cell.formula === null) return null;
			const result = byRef.get(cell.ref);
			const type = typeOf(result);
			return `${typed(cell.tag, type === "n" ? null : type)}${cell.formula}<v>${result.value}</v></c>`;
		})]);
	}
	const parts = new Map([...((await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "").matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => [attributeOf(tag, "Id"), (attributeOf(tag, "Target") ?? "").replace(/^(?:\/xl\/)?/, "xl/")]));
	const sheetAt = new Map([...book.matchAll(/<sheet\s[^>]*>/g)].map(([tag], at) => [parts.get(attributeOf(tag, "r:id")), at]));
	let nearly = "";
	try {
		if (sheetAt.size === workbook.sheetInfo().sheetIds.length) nearly = nearlyEqualIn(workbook, sheetAt, sheets);
	} catch {}
	if (nearly !== null) return not(nearly ? `${nearly} compares two numbers that differ only in their last digits` : "its comparisons could not be tried");
	if (!keep) return { bytes: await answer.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), keep, why: null };
	return { bytes: await pack(changed), keep, why: null };
}
