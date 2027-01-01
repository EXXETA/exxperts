// Minimal Word, Excel and PowerPoint files for the side panel's smokes, written part by part, so a smoke can put in
// exactly what it tests (a saved formula result, a link out, a picture) and the Office engines still open the file.
import JSZip from "jszip";

export const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A relationship: its id, its type (a word after the relationships namespace, or a whole address), its target, and whether it points outside. */
export type Rel = { id: string; type: string; target: string; external?: boolean };

export const rels = (items: Rel[]) =>
	`${XML}<Relationships xmlns="${PKG}">${items.map((rel) => `<Relationship Id="${rel.id}" Type="${rel.type.startsWith("http") ? rel.type : `${RELS}/${rel.type}`}" Target="${esc(rel.target)}"${rel.external ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

export async function zipOf(entries: Record<string, string | Buffer>): Promise<Buffer> {
	const zip = new JSZip();
	for (const [name, content] of Object.entries(entries)) zip.file(name, content);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

const types = (defaults: Record<string, string>, overrides: Record<string, string>) =>
	`${XML}<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(defaults).map(([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`).join("")}${Object.entries(overrides).map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join("")}</Types>`;

const MEDIA = { png: "image/png", emf: "image/x-emf", jpeg: "image/jpeg", svg: "image/svg+xml" };

/** The same package with its content types and root relationships written with namespace prefixes, as some tools write them. */
export async function prefixedPackage(file: Buffer): Promise<Buffer> {
	const zip = await JSZip.loadAsync(file);
	const prefix = (xml: string, tag: string, prefix: string, names: string[]) => names.reduce((text, name) => text.replaceAll(`<${name} `, `<${prefix}:${name} `).replaceAll(`<${name}>`, `<${prefix}:${name}>`).replaceAll(`</${name}>`, `</${prefix}:${name}>`), xml).replace(`<${prefix}:${tag} xmlns=`, `<${prefix}:${tag} xmlns:${prefix}=`);
	const contentTypes = await zip.file("[Content_Types].xml")!.async("string");
	zip.file("[Content_Types].xml", prefix(contentTypes, "Types", "ct", ["Types", "Default", "Override"]));
	const root = await zip.file("_rels/.rels")!.async("string");
	zip.file("_rels/.rels", prefix(root, "Relationships", "pr", ["Relationships", "Relationship"]));
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

// ── Word ──────────────────────────────────────────────────────────────────

/** A paragraph of plain text. */
export const wordParagraph = (text: string, runProps = "") => `<w:p><w:r>${runProps ? `<w:rPr>${runProps}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;

/** A Word file: `body` is the content of w:body, `documentRels` the document's relationships, `media` its parts under word/, `declaration` the document part's XML declaration. */
export function wordFile(body: string, documentRels: Rel[] = [], media: Record<string, Buffer> = {}, declaration = XML): Promise<Buffer> {
	return zipOf({
		"[Content_Types].xml": types(MEDIA, { "/word/document.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" }),
		"_rels/.rels": rels([{ id: "rId1", type: "officeDocument", target: "word/document.xml" }]),
		"word/document.xml": `${declaration}<w:document xmlns:w="${W}" xmlns:r="${RELS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="${A}" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
		"word/_rels/document.xml.rels": rels(documentRels),
		...Object.fromEntries(Object.entries(media).map(([name, bytes]) => [`word/${name}`, bytes])),
	});
}

/** A picture in a Word paragraph, embedded (`r:embed`) or linked from elsewhere (`r:link`). */
export const wordPicture = (attribute: "r:embed" | "r:link", rid: string, id: number) =>
	`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="952500"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip ${attribute}="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

// ── Excel ─────────────────────────────────────────────────────────────────

/** A cell: an inline string, a number, or a formula with its saved result (`<v>`). */
/** One cell; a formula with no `saved` result is written as Excel writes one it never calculated, with no value. */
export const sheetCell = (ref: string, value: { text: string } | { number: number } | { formula: string; saved?: string; text?: boolean }, style = 0) => {
	const s = style ? ` s="${style}"` : "";
	if ("text" in value && !("formula" in value)) return `<c r="${ref}" t="inlineStr"${s}><is><t>${esc(value.text)}</t></is></c>`;
	if ("number" in value) return `<c r="${ref}"${s}><v>${value.number}</v></c>`;
	return `<c r="${ref}"${value.text ? ' t="str"' : ""}${s}><f>${esc(value.formula)}</f>${value.saved === undefined ? "" : `<v>${esc(value.saved)}</v>`}</c>`;
};

/** One sheet: its name, the rows of its sheetData (a row saved hidden says so), what goes before sheetData (columns) and after it (merges, hyperlinks), and its relationships. */
export type SheetPart = { name: string; rows: Array<string | { cells: string; hidden: true }>; before?: string; after?: string; rels?: Rel[] };

/**
 * An Excel file of `sheets`, with a style sheet whose cell styles are: 0 plain, 1 bold, 2 a euro amount with two
 * decimals, 3 a red fill, 4 a date as d mmm yyyy. `workbookExtra` goes inside the workbook element after its sheets; `extraParts` are added
 * as they are, with `workbookRels` beside each sheet's.
 */
export function workbookFile(sheets: SheetPart[], extras: { workbookExtra?: string; workbookRels?: Rel[]; extraParts?: Record<string, string>; calcFull?: boolean } = {}): Promise<Buffer> {
	const parts: Record<string, string> = {};
	sheets.forEach((sheet, index) => {
		const rows = sheet.rows.map((each, row) => (typeof each === "string" ? `<row r="${row + 1}">${each}</row>` : `<row r="${row + 1}" hidden="1">${each.cells}</row>`)).join("");
		parts[`xl/worksheets/sheet${index + 1}.xml`] = `${XML}<worksheet xmlns="${S}" xmlns:r="${RELS}">${sheet.before ?? ""}<sheetData>${rows}</sheetData>${sheet.after ?? ""}</worksheet>`;
		if (sheet.rels) parts[`xl/worksheets/_rels/sheet${index + 1}.xml.rels`] = rels(sheet.rels);
	});
	const sheetOverrides = Object.fromEntries(sheets.map((_, index) => [`/xl/worksheets/sheet${index + 1}.xml`, "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"]));
	return zipOf({
		"[Content_Types].xml": types({}, {
			"/xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
			"/xl/styles.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
			...sheetOverrides,
		}),
		"_rels/.rels": rels([{ id: "rId1", type: "officeDocument", target: "xl/workbook.xml" }]),
		"xl/workbook.xml": `${XML}<workbook xmlns="${S}" xmlns:r="${RELS}"><sheets>${sheets.map((sheet, index) => `<sheet name="${esc(sheet.name)}" sheetId="${index + 1}" r:id="rIdSheet${index + 1}"/>`).join("")}</sheets>${extras.workbookExtra ?? ""}${extras.calcFull ? '<calcPr fullCalcOnLoad="1"/>' : ""}</workbook>`,
		"xl/_rels/workbook.xml.rels": rels([
			...sheets.map((_, index) => ({ id: `rIdSheet${index + 1}`, type: "worksheet", target: `worksheets/sheet${index + 1}.xml` })),
			{ id: "rIdStyles", type: "styles", target: "styles.xml" },
			...(extras.workbookRels ?? []),
		]),
		"xl/styles.xml": `${XML}<styleSheet xmlns="${S}"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;€&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fillId="2" applyFill="1"/><xf numFmtId="165" applyNumberFormat="1"/></cellXfs></styleSheet>`,
		...parts,
		...(extras.extraParts ?? {}),
	});
}

// ── PowerPoint ────────────────────────────────────────────────────────────

/** Every deck's slide size, in EMU: 16:9. */
export const SLIDE_WIDTH = 12_192_000;
export const SLIDE_HEIGHT = 6_858_000;

/** A text box on a slide; `link` names a relationship the run links to. */
export const slideText = (id: number, text: string, box: [number, number, number, number], link = "") =>
	`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${box[0]}" y="${box[1]}"/><a:ext cx="${box[2]}" cy="${box[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB" sz="2400">${link ? `<a:hlinkClick r:id="${link}"/>` : ""}</a:rPr><a:t>${esc(text)}</a:t></a:r></a:p></p:txBody></p:sp>`;

/** A picture on a slide, embedded (`r:embed`) or linked from elsewhere (`r:link`); `media` adds a video or audio link. */
export const slidePicture = (id: number, attribute: "r:embed" | "r:link", rid: string, box: [number, number, number, number], media = "") =>
	`<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"/><p:cNvPicPr/><p:nvPr>${media}</p:nvPr></p:nvPicPr><p:blipFill><a:blip ${attribute}="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${box[0]}" y="${box[1]}"/><a:ext cx="${box[2]}" cy="${box[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/** One slide: the shapes of its tree, its relationships and its media parts (under ppt/media/). */
export type SlidePart = { shapes: string; rels?: Rel[]; media?: Record<string, Buffer> };

const THEME = `${XML}<a:theme xmlns:a="${A}" name="Plain"><a:themeElements><a:clrScheme name="Plain"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="DC2626"/></a:accent2><a:accent3><a:srgbClr val="16A34A"/></a:accent3><a:accent4><a:srgbClr val="CA8A04"/></a:accent4><a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const TREE_START = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
const CLR_MAP = `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>`;

/** A 16:9 PowerPoint file of `slides`, on one plain master and layout. */
export function deckFile(slides: SlidePart[]): Promise<Buffer> {
	const parts: Record<string, string | Buffer> = {};
	slides.forEach((slide, index) => {
		const n = index + 1;
		parts[`ppt/slides/slide${n}.xml`] = `${XML}<p:sld xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${RELS}"><p:cSld><p:spTree>${TREE_START}${slide.shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
		parts[`ppt/slides/_rels/slide${n}.xml.rels`] = rels([{ id: "rIdLayout", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }, ...(slide.rels ?? [])]);
		for (const [name, bytes] of Object.entries(slide.media ?? {})) parts[`ppt/media/${name}`] = bytes;
	});
	return zipOf({
		"[Content_Types].xml": types(MEDIA, {
			"/ppt/presentation.xml": "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
			"/ppt/slideMasters/slideMaster1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
			"/ppt/slideLayouts/slideLayout1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
			"/ppt/theme/theme1.xml": "application/vnd.openxmlformats-officedocument.theme+xml",
			...Object.fromEntries(slides.map((_, index) => [`/ppt/slides/slide${index + 1}.xml`, "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"])),
		}),
		"_rels/.rels": rels([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]),
		"ppt/presentation.xml": `${XML}<p:presentation xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${RELS}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rIdSlide${index + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${SLIDE_WIDTH}" cy="${SLIDE_HEIGHT}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": rels([
			{ id: "rIdMaster", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
			{ id: "rIdTheme", type: "theme", target: "theme/theme1.xml" },
			...slides.map((_, index) => ({ id: `rIdSlide${index + 1}`, type: "slide", target: `slides/slide${index + 1}.xml` })),
		]),
		"ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${RELS}"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE_START}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout"/></p:sldLayoutIdLst></p:sldMaster>`,
		"ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([{ id: "rIdLayout", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }, { id: "rIdTheme", type: "theme", target: "../theme/theme1.xml" }]),
		"ppt/slideLayouts/slideLayout1.xml": `${XML}<p:sldLayout xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${RELS}" type="blank"><p:cSld name="Blank"><p:spTree>${TREE_START}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
		"ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([{ id: "rIdMaster", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }]),
		"ppt/theme/theme1.xml": THEME,
		...parts,
	});
}
