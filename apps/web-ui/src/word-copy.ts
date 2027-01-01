// A Markdown file as a Word document, made in this page: most people a report is sent to can't open the first. It holds
// what the page shows (headings, lists, tables, links) and leaves the look to Word's own styles. Nothing is sent
// anywhere, and the room's file stays as it is.
import JSZip from "jszip";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmNodes } from "./components/gfm-nodes";
import { gfm } from "micromark-extension-gfm";

interface Node { type: string; value?: string; children?: Node[]; depth?: number; ordered?: boolean | null; start?: number | null; checked?: boolean | null; url?: string; alt?: string | null; identifier?: string; align?: (string | null)[] }
interface Marks { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: boolean }
/** A paragraph's own place: its style, the list it is in, how far in it stands. */
interface Place { style?: string; list?: { id: number; level: number }; indent?: number; align?: string }

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
export const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Text as XML takes it: control characters have no place there, and one would make Word refuse the file. */
const xml = (text: string) => text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function run(text: string, marks: Marks): string {
	const props = [marks.link && '<w:rStyle w:val="Hyperlink"/>', marks.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>', marks.bold && "<w:b/>", marks.italic && "<w:i/>", marks.strike && "<w:strike/>"].filter(Boolean).join("");
	const words = text.split("\n").map((line) => `<w:t xml:space="preserve">${xml(line)}</w:t>`).join("<w:br/>");
	return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${words}</w:r>`;
}

const paragraph = (runs: string, { style, list, indent, align }: Place = {}) => {
	const props = [style && `<w:pStyle w:val="${style}"/>`, list && `<w:numPr><w:ilvl w:val="${list.level}"/><w:numId w:val="${list.id}"/></w:numPr>`, indent && `<w:ind w:left="${indent}"/>`, align && `<w:jc w:val="${align}"/>`].filter(Boolean).join("");
	return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${runs}</w:p>`;
};

const LEVELS = 9;
const IN = 720;

function bodyOf(markdown: string): { body: string; links: string[]; lists: { ordered: boolean; start: number }[] } {
	const tree = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmNodes()] }) as unknown as Node;
	const links: string[] = [];
	const lists: { ordered: boolean; start: number }[] = [];
	const defined = new Map((tree.children ?? []).filter((node) => node.type === "definition").map((node) => [node.identifier, node.url ?? ""]));

	const inline = (nodes: readonly Node[] = [], marks: Marks = {}): string => nodes.map((node): string => {
		switch (node.type) {
			case "strong": return inline(node.children, { ...marks, bold: true });
			case "emphasis": return inline(node.children, { ...marks, italic: true });
			case "delete": return inline(node.children, { ...marks, strike: true });
			case "inlineCode": return run(node.value ?? "", { ...marks, code: true });
			case "break": return "<w:r><w:br/></w:r>";
			case "image": case "imageReference": return node.alt ? run(node.alt, { ...marks, italic: true }) : "";
			case "footnoteReference": return run(`[${node.identifier ?? ""}]`, marks);
			case "html": return /^<br\s*\/?>$/i.test(node.value ?? "") ? "<w:r><w:br/></w:r>" : "";
			case "link": case "linkReference": {
				const url = node.url ?? defined.get(node.identifier) ?? "";
				// Only addresses a person could press in the page: a file's or a script's would do something else in Word.
				if (!/^(https?|mailto|tel):/i.test(url)) return inline(node.children, marks);
				if (!links.includes(url)) links.push(url);
				return `<w:hyperlink r:id="link${links.indexOf(url) + 1}">${inline(node.children, { ...marks, link: true })}</w:hyperlink>`;
			}
			// A line's end in the file is a space on the page.
			case "text": return run((node.value ?? "").replace(/\s*\n\s*/g, " "), marks);
			default: return node.children ? inline(node.children, marks) : node.value ? run(node.value, marks) : "";
		}
	}).join("");

	const table = (node: Node): string => {
		const rows = node.children ?? [], columns = Math.max(1, ...rows.map((row) => row.children?.length ?? 0));
		const width = Math.floor(9000 / columns);
		const drawn = rows.map((row, at) => `<w:tr>${at === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from({ length: columns }, (_, column) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(inline(row.children?.[column]?.children, { bold: at === 0 }), { style: "TableText", align: node.align?.[column] ?? undefined })}</w:tc>`).join("")}</w:tr>`).join("");
		const edges = ["top", "left", "bottom", "right", "insideH", "insideV"].map((edge) => `<w:${edge} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join("");
		// Word joins two tables that touch, and wants a paragraph after the last.
		return `<w:tbl><w:tblPr><w:tblW w:w="${width * columns}" w:type="dxa"/><w:tblBorders>${edges}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>${drawn}</w:tbl>${paragraph("")}`;
	};

	const blocks = (nodes: readonly Node[] = [], place: Place = {}): string => nodes.map((node): string => {
		switch (node.type) {
			case "heading": return paragraph(inline(node.children), { ...place, style: `Heading${Math.min(node.depth ?? 1, 6)}` });
			case "paragraph": return paragraph(inline(node.children), place);
			case "blockquote": return blocks(node.children, { ...place, style: "Quote", indent: (place.indent ?? 0) + IN });
			case "code": return paragraph(run(node.value ?? "", { code: true }), { style: "Code", indent: place.indent });
			case "thematicBreak": return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr></w:pPr></w:p>';
			case "table": return table(node);
			case "list": {
				const level = Math.min((place.list?.level ?? -1) + 1, LEVELS - 1);
				lists.push({ ordered: node.ordered === true, start: node.start ?? 1 });
				const id = lists.length;
				return (node.children ?? []).map((item) => {
					const [first, ...rest] = item.children ?? [];
					const box = typeof item.checked === "boolean" ? run(item.checked ? "☑ " : "☐ ", {}) : "";
					const own = { style: "ListParagraph", list: { id, level } }, under = (each: Node): Place => (each.type === "list" ? own : { indent: IN * (level + 1) });
					return `${first?.type === "paragraph" ? paragraph(box + inline(first.children), own) : paragraph(box, own) + (first ? blocks([first], under(first)) : "")}${rest.map((each) => blocks([each], under(each))).join("")}`;
				}).join("");
			}
			case "footnoteDefinition": return blocks([{ type: "paragraph", children: [{ type: "text", value: `[${node.identifier ?? ""}] ` }, ...(node.children ?? []).flatMap((each) => each.children ?? [])] }], place);
			case "definition": case "html": case "yaml": return "";
			default: return node.children ? blocks(node.children, place) : node.value ? paragraph(run(node.value, {}), place) : "";
		}
	}).join("");
	return { body: blocks(tree.children), links, lists };
}

const HEADING_SIZES = [36, 28, 24, 22, 22, 22];
const STYLES = `${HEAD}<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="271" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${HEADING_SIZES.map((size, at) => `<w:style w:type="paragraph" w:styleId="Heading${at + 1}"><w:name w:val="heading ${at + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${at === 0 ? 0 : 260}" w:after="100"/><w:outlineLvl w:val="${at}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`).join("")}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/></w:pPr><w:rPr><w:sz w:val="19"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;

const numberingOf = (lists: readonly { ordered: boolean; start: number }[]) => {
	const levels = (ordered: boolean) => Array.from({ length: LEVELS }, (_, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? "decimal" : "bullet"}"/><w:lvlText w:val="${ordered ? `%${level + 1}.` : level % 2 ? "◦" : "•"}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${IN * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
	// Each list counts for itself, from where the text says it starts.
	const counts = lists.map(({ ordered, start }, at) => `<w:num w:numId="${at + 1}"><w:abstractNumId w:val="${ordered ? 1 : 0}"/>${ordered ? Array.from({ length: LEVELS }, (_, level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride>`).join("") : ""}</w:num>`).join("");
	return `${HEAD}<w:numbering xmlns:w="${WORD}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum>${counts}</w:numbering>`;
};

/** The Word file's bytes. */
export async function wordFrom(markdown: string): Promise<Uint8Array> {
	const { body, links, lists } = bodyOf(markdown);
	const zip = new JSZip();
	zip.file("[Content_Types].xml", `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD_TYPE}.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`);
	zip.file("_rels/.rels", `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="document" Type="${RELATIONS}/officeDocument" Target="word/document.xml"/></Relationships>`);
	zip.file("word/_rels/document.xml.rels", `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="styles" Type="${RELATIONS}/styles" Target="styles.xml"/><Relationship Id="numbering" Type="${RELATIONS}/numbering" Target="numbering.xml"/>${links.map((url, at) => `<Relationship Id="link${at + 1}" Type="${RELATIONS}/hyperlink" Target="${xml(url)}" TargetMode="External"/>`).join("")}</Relationships>`);
	zip.file("word/styles.xml", STYLES);
	zip.file("word/numbering.xml", numberingOf(lists));
	zip.file("word/document.xml", `${HEAD}<w:document xmlns:w="${WORD}" xmlns:r="${RELATIONS}"><w:body>${body || paragraph("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`);
	return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
