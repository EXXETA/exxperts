// The two workbooks measured to hold a server that read them in its own
// process: a small workbook whose sheets each stay under the zip check's caps
// and swell past a gigabyte in the spreadsheet engine, and a CSV named .xlsx,
// which is no zip, so the zip check never sees it. Built at run time.
import JSZip from "jszip";

/**
 * Four sheets of 31 MB of plain cells each, under the caps alone and together:
 * about 0.5 MB packed. A comment in the zip makes other bytes of the same workbook.
 */
export async function swellingWorkbook(comment = ""): Promise<Buffer> {
	const sheets = 4;
	const row = `<row>${"<c><v>1</v></c>".repeat(20)}</row>`;
	const sheetXml = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${row.repeat(Math.ceil((31 * 1024 * 1024) / row.length))}</sheetData></worksheet>`;
	const numbered = (make: (index: number) => string) => Array.from({ length: sheets }, (_, index) => make(index + 1)).join("");
	const zip = new JSZip();
	zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${numbered((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`);
	zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
	zip.file("xl/workbook.xml", `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${numbered((n) => `<sheet name="S${n}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`);
	zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${numbered((n) => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)}</Relationships>`);
	for (let n = 1; n <= sheets; n += 1) zip.file(`xl/worksheets/sheet${n}.xml`, sheetXml);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 }, comment });
}

/**
 * The same zip with `comment` as its comment, from one that has none, as JSZip writes it: a zip ends with its end
 * record, whose last field is the comment's length, and the comment follows. No sheet is packed again.
 */
export function withZipComment(zip: Buffer, comment: string): Buffer {
	const end = zip.length - 22;
	if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt16LE(end + 20) !== 0) throw new Error("withZipComment: the zip does not end with an end record and no comment");
	const words = Buffer.from(comment, "utf8");
	const length = Buffer.alloc(2);
	length.writeUInt16LE(words.length);
	return Buffer.concat([zip.subarray(0, end + 20), length, words]);
}

/** 9.9 MB of CSV, 500 columns of ones: under the read tool's 10 MB cap for a workbook. */
export function csvNamedXlsx(): Buffer {
	return Buffer.from(`${"1,".repeat(499)}1\n`.repeat(Math.floor((9.9 * 1024 * 1024) / 1000)));
}
