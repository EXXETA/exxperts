// Small made-up documents of each kind, for the smokes that search in them.
import JSZip from "jszip";
import * as XLSX from "xlsx";

export function pdf(pages: string[]): Buffer {
	const font = 3 + pages.length * 2;
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, at) => `${3 + at * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`];
	pages.forEach((words, at) => {
		const stream = words ? `BT /F1 12 Tf 72 720 Td (${words}) Tj ET` : "";
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + at * 2} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
	});
	objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, at) => {
		const offset = body.length;
		body += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return `${String(offset).padStart(10, "0")} 00000 n \n`;
	});
	const start = body.length;
	return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`, "latin1");
}

const TYPES = `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`;

export function docx(paragraphs: string[]): Promise<Buffer> {
	const zip = new JSZip();
	zip.file("[Content_Types].xml", TYPES);
	zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((words) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
	return zip.generateAsync({ type: "nodebuffer" });
}

export function pptx(slides: string[]): Promise<Buffer> {
	const names = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
	const zip = new JSZip();
	zip.file("[Content_Types].xml", TYPES);
	zip.file("ppt/presentation.xml", `<?xml version="1.0"?><p:presentation ${names}><p:sldIdLst>${slides.map((_, at) => `<p:sldId id="${256 + at}" r:id="rId${at + 1}"/>`).join("")}</p:sldIdLst></p:presentation>`);
	zip.file("ppt/_rels/presentation.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slides.map((_, at) => `<Relationship Id="rId${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${at + 1}.xml"/>`).join("")}</Relationships>`);
	slides.forEach((words, at) => zip.file(`ppt/slides/slide${at + 1}.xml`, `<?xml version="1.0"?><p:sld ${names}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`));
	return zip.generateAsync({ type: "nodebuffer" });
}

export function xlsx(sheets: Record<string, unknown[][]>): Buffer {
	const book = XLSX.utils.book_new();
	for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
	return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}
