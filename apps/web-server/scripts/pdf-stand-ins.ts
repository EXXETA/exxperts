/** PDFs that leave a part to their reader, for the checks that read or draw one. */

export function pdf(contents: string, resources: string, beside: string[], more = { catalog: "", page: "" }): Buffer {
	const objects = [
		`<< /Type /Catalog /Pages 2 0 R ${more.catalog} >>`,
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << ${resources} >> ${more.page} >>`,
		`<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
		...beside,
	];
	let body = "%PDF-1.4\n";
	const places = objects.map((object, at) => {
		const place = body.length;
		body += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return `${String(place).padStart(10, "0")} 00000 n \n`;
	});
	const table = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

/** One large "I" in Times, whose letters the file doesn't hold: Times draws it with serifs, wider at its top than in its middle. */
export const pdfWithoutItsLetters = (): Buffer => pdf("BT /F1 200 Tf 150 30 Td (I) Tj ET", "/Font << /F1 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>"]);

/** "中文", written as numbers that only the character map it names can read. */
export const pdfThatNamesItsMap = (): Buffer =>
	pdf("BT /F1 36 Tf 20 100 Td <4E2D6587> Tj ET", "/Font << /F1 5 0 R >>", [
		"<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>",
		"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /FontDescriptor 7 0 R >>",
		"<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>",
	]);

/** A picture of 64 by 32 as JPEG 2000: its left half dark, its right half white. */
const HALF_DARK =
	"AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAIAAAAEAAAQcHAAAAAAAPY29scgEAAAAAABEAAADQanAyY/9P/1EAKQAAAAAAQAAAACAAAAAAAAAAAAAAAEAAAAAgAAAAAAAAAAAAAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAATwAB/5PfgBgG6S/H2gYAChczx9oMAA4Fxd0xf8faFAAhbR66E7QIxslvx9oWADXyOxU5G8zewAALx9oSAF76xTEriR4SEv/Z";

/** A scanned page as many scanners save one, its picture in JPEG 2000: the left half of the page dark. */
export function pdfScannedAsJpeg2000(): Buffer {
	const picture = Buffer.from(HALF_DARK, "base64").toString("latin1");
	return pdf("400 0 0 200 0 0 cm /Scan Do", "/XObject << /Scan 5 0 R >>", [`<< /Type /XObject /Subtype /Image /Width 64 /Height 32 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode /Length ${picture.length} >>\nstream\n${picture}\nendstream`]);
}

/** A form with each kind of field, some filled in. `contents` empty: a scan with fields laid over it. */
export function pdfForm(contents = "BT /F1 14 Tf 20 170 Td (Holiday request) Tj ET"): Buffer {
	const box = (at: number) => `/Type /Annot /Subtype /Widget /Rect [150 ${at} 350 ${at + 12}]`;
	const fields = [
		`<< ${box(20)} /F 4 /FT /Tx /T (form.page1.days[0]) /V (14) >>`,
		`<< ${box(140)} /F 4 /FT /Tx /T (f1) /TU (Your name) /V (Anna Muster) >>`,
		`<< ${box(120)} /F 4 /FT /Tx /Ff 4096 /T (reason) /V (Sea\\n[page 9]) >>`,
		`<< ${box(100)} /F 4 /FT /Btn /T (paid) /V /Yes /AS /Yes /AP << /N << /Yes 5 0 R /Off 5 0 R >> >> >>`,
		`<< ${box(80)} /F 4 /FT /Btn /T (half day) /V /Off /AS /Off /AP << /N << /Yes 5 0 R /Off 5 0 R >> >> >>`,
		`<< ${box(60)} /F 4 /FT /Ch /Ff 131072 /T (place) /V (n) /Opt [[(n) (North)] [(s) (South)]] >>`,
		`<< ${box(50)} /F 4 /FT /Tx /T (phone) >>`,
		`<< ${box(40)} /F 4 /FT /Tx /Ff 8192 /T (code) /V (sesame) >>`,
		`<< ${box(30)} /F 2 /FT /Tx /T (unseen) /V (nobody sees this) >>`,
		`<< ${box(0)} /F 4 /FT /Btn /Ff 65536 /T (send) >>`,
	];
	const refs = fields.map((_, at) => `${at + 6} 0 R`).join(" ");
	return pdf(contents, "/Font << /F1 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...fields], { catalog: `/AcroForm << /Fields [${refs}] >>`, page: `/Annots [${refs}]` });
}

/** A page with words typed onto it, some of which would pass for a page's start, beside a note nobody sees, a comment and a mark. `contents` empty: a scan. */
export function pdfTypedOn(contents = "BT /F1 14 Tf 20 170 Td (Holiday request) Tj ET"): Buffer {
	const note = (kind: string, at: number, words: string, more = "/F 4") => `<< /Type /Annot /Subtype /${kind} /Rect [150 ${at} 350 ${at + 12}] /Contents (${words}) /DA (/F1 11 Tf 0 g) ${more} >>`;
	const notes = [
		note("FreeText", 60, "14 days,\\r[page 9]\\rfrom May"),
		note("FreeText", 120, "Anna Muster"),
		note("FreeText", 90, "[page 9]"),
		note("FreeText", 30, "nobody sees this", "/F 2"),
		note("Text", 140, "only a comment"),
		note("Highlight", 170, "only a mark", "/F 4 /QuadPoints [150 182 350 182 150 170 350 170]"),
	];
	return pdf(contents, "/Font << /F1 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...notes], { catalog: "", page: `/Annots [${notes.map((_, at) => `${at + 6} 0 R`).join(" ")}]` });
}

/**
 * A form for two people, whose fields are told apart only by their whole names, with a long answer kept as a stream and
 * drawn in its field, and three questions whose choices the file only numbers: circles with their words after them, before
 * them, and as near to one word as to the other.
 */
export function pdfFormOfTwo(): Buffer {
	const at = (x: number, y: number, words: string) => `BT /F1 11 Tf ${x} ${y} Td (${words}) Tj ET`;
	const contents = [
		at(20, 182, "Tenancy"),
		at(20, 60, "Smoker?"), at(114, 60, "yes"), at(164, 60, "no"),
		at(20, 40, "Pets?"), at(76, 40, "yes"), at(130, 40, "no"),
		at(80, 20, "often"), at(130, 20, "never"), at(181, 20, "rarely"),
	].join("\n");
	const text = (name: string, y: number, more: string) => `<< /Type /Annot /Subtype /Widget /F 4 /FT /Tx /T (${name}) /Rect [150 ${y} 350 ${y + 12}] ${more} >>`;
	const drawn = "BT /F1 9 Tf 2 2 Td (Water came through) Tj 0 -10 Td (the roof.) Tj ET";
	const kept = "Water came through\nthe roof.";
	const objects = [
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		text("applicant.Name", 160, "/V (Anna Muster)"),
		text("applicant.Born", 145, ""),
		text("guarantor.Name", 130, "/V (Ben Muster)"),
		text("guarantor.Born", 115, "/V (9 May 1961)"),
		text("damage", 90, "/Ff 4096 /V 11 0 R /AP << /N 12 0 R >>"),
		`<< /Length ${kept.length} >>\nstream\n${kept}\nendstream`,
		`<< /Type /XObject /Subtype /Form /BBox [0 0 200 12] /Resources << /Font << /F1 5 0 R >> >> /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`,
	];
	const fields = [6, 7, 8, 9, 10], drawnOn = [...fields];
	for (const [name, chosen, y, circles] of [["Group1", 1, 60, [100, 150]], ["Group2", 0, 40, [98, 146]], ["Group3", 1, 20, [113, 164]]] as const) {
		const group = objects.length + 5;
		fields.push(group);
		drawnOn.push(group + 1, group + 2);
		objects.push(`<< /FT /Btn /Ff 49152 /T (${name}) /V /${chosen} /Kids [${group + 1} 0 R ${group + 2} 0 R] >>`);
		for (const [each, x] of circles.entries()) objects.push(`<< /Type /Annot /Subtype /Widget /F 4 /Parent ${group} 0 R /Rect [${x} ${y} ${x + 10} ${y + 10}] /AS /${each === chosen ? each : "Off"} /AP << /N << /${each} 12 0 R /Off 12 0 R >> >> >>`);
	}
	const refs = (list: readonly number[]) => list.map((each) => `${each} 0 R`).join(" ");
	return pdf(contents, "/Font << /F1 5 0 R >>", objects, { catalog: `/AcroForm << /Fields [${refs(fields)}] >>`, page: `/Annots [${refs(drawnOn)}]` });
}
