// Workbooks as the programs a room uses write them: a formula without its result (openpyxl), or with 0 for one
// (XlsxWriter), and a request to calculate on opening. Made here by hand, so no smoke needs Python's packages.
import JSZip from "jszip";

export type MadeCell = string | number | { f: string; v?: string; tag?: string; type?: string };

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function cellXml(ref: string, cell: MadeCell): string {
	if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
	if (typeof cell === "string") return `<c r="${ref}" t="inlineStr"><is><t>${escaped(cell)}</t></is></c>`;
	return `<c r="${ref}"${cell.type ? ` t="${cell.type}"` : ""}><f${cell.tag ? ` ${cell.tag}` : ""}>${escaped(cell.f)}</f><v>${cell.v ?? ""}</v></c>`;
}

export async function madeWorkbook(sheets: Record<string, Record<string, MadeCell>>, calculateOnOpening = true): Promise<Buffer> {
	const zip = new JSZip();
	const names = Object.keys(sheets);
	zip.file("[Content_Types].xml", `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, at) => `<Override PartName="/xl/worksheets/sheet${at + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
	zip.file("_rels/.rels", `<Relationships xmlns="${PKG}/relationships"><Relationship Id="r1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
	zip.file("xl/workbook.xml", `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names.map((name, at) => `<sheet name="${escaped(name)}" sheetId="${at + 1}" r:id="r${at + 1}"/>`).join("")}</sheets>${calculateOnOpening ? '<calcPr calcId="124519" fullCalcOnLoad="1"/>' : ""}</workbook>`);
	zip.file("xl/_rels/workbook.xml.rels", `<Relationships xmlns="${PKG}/relationships">${names.map((_, at) => `<Relationship Id="r${at + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${at + 1}.xml"/>`).join("")}</Relationships>`);
	names.forEach((name, at) => {
		const rows = new Map<number, string[]>();
		for (const [ref, cell] of Object.entries(sheets[name]!)) {
			const row = Number(/\d+$/.exec(ref)![0]);
			rows.set(row, [...(rows.get(row) ?? []), cellXml(ref, cell)]);
		}
		const sorted = [...rows].sort(([a], [b]) => a - b);
		zip.file(`xl/worksheets/sheet${at + 1}.xml`, `<worksheet xmlns="${MAIN}"><sheetData>${sorted.map(([row, cells]) => `<row r="${row}">${cells.join("")}</row>`).join("")}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`);
	});
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Three offers for a number of seats: a price for each seat and month, one with a setup fee, one for all seats together. */
export const offers = (v?: string): Record<string, MadeCell> => ({
	A1: "Seats", B1: 10,
	A3: "Offer", B3: "Price", C3: "Months", D3: "Setup", E3: "Total", F3: "Cheapest",
	A4: "Arco", B4: 25, C4: 12, D4: 0, E4: { f: "B4*C4*$B$1+D4", v }, F4: { f: 'IF(E4=MIN($E$4:$E$6),"Cheapest","")', v },
	A5: "Velo", B5: 20, C5: 12, D5: 100, E5: { f: "B5*C5*$B$1+D5", v }, F5: { f: 'IF(E5=MIN($E$4:$E$6),"Cheapest","")', v },
	A6: "Nord", B6: 2600, C6: 1, D6: 0, E6: { f: "B6*C6+D6", v }, F6: { f: 'IF(E6=MIN($E$4:$E$6),"Cheapest","")', v },
	A8: "Best", B8: { f: "INDEX(A4:A6,MATCH(MIN(E4:E6),E4:E6,0))", v },
});
