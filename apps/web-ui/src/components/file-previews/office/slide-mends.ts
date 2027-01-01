// What PowerPoint does and the slide engine doesn't, written into the copy of the deck that is drawn. The file itself
// stays as it is.
//
// - Text in a shape that isn't a rectangle stands in that shape's text area (shape-text-areas.ts). The engine gives it
//   the whole box, so white words in an arrow began outside it, on a white slide. SmartArt writes the area down.
// - Lines with elbows and some signs of flow charts get their right outline (shape-outlines.ts).
// - A shape that takes the theme's font does so also in a deck whose usual text has another. The engine gave it that one.
// - Marks from the Wingdings fonts, such as a tick before a point, become the same mark in Unicode, which any computer
//   can draw. The engine knows a few and draws the rest as dots.
// - Gradients, and the colours of text (slide-paints.ts).
// - A chart's axis that is turned off without a word for it (`<c:delete/>`) isn't drawn, and a number grouped by an
//   apostrophe is grouped: the engine drew the one, and 84000' for the other.
import type JSZip from "jszip";
import { deckWithParts } from "./deck-package";
import { shapeOutline } from "./shape-outlines";
import { hasTextArea, shapeTextArea } from "./shape-text-areas";
import { withGradientStarts, withTextColours } from "./slide-paints";
import { markFonts, unicodeMark } from "./symbol-marks";

const PARTS = /^ppt\/(slides|slideLayouts|slideMasters|theme|charts|diagrams(?=\/drawing))\/[^/]+\.xml$/;

/** The shapes whose text the engine keeps to its area by itself. */
const PLACED_BY_ENGINE = new Set(["ellipse", "roundRect", "round1Rect", "round2SameRect", "round2DiagRect"]);

/** A part bigger than this is drawn as the engine finds it. Real slides are a few hundred KB at most. */
const MOST_PART_LENGTH = 8 * 1024 * 1024;

/** The room PowerPoint leaves around text where the file says nothing: a tenth of an inch at the sides, half that above and below. */
const USUAL_INSETS = { lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720 } as const;

/** A font for the marks. A computer with it draws them with it, any other with what it has. */
const MARK_FONT = "Segoe UI Symbol";

/** A tag: closing or not, its name without the prefix, its attributes, and whether it closes itself. Quoted values may hold ">". */
const TAG = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

/** The deck to draw: the same one, or a copy with the mends. */
export async function mendedDeck(bytes: Uint8Array, zip: JSZip | undefined): Promise<Uint8Array> {
	const parts = new Map<string, Uint8Array>();
	const deck = (await zip?.file("ppt/presentation.xml")?.async("string").catch(() => "")) ?? "";
	const usual = /<p:defaultTextStyle>.*?<a:latin\s+typeface="([^"]*)"/s.exec(deck)?.[1];
	const ownFont = usual !== undefined && usual !== THEME_FONTS.minor;
	for (const file of Object.values(zip?.files ?? {})) {
		if (!PARTS.test(file.name)) continue;
		const xml = await file.async("string").catch(() => "");
		const mended = xml.length > MOST_PART_LENGTH ? xml : mendedPart(file.name, xml, ownFont);
		if (mended !== xml) parts.set(file.name, new TextEncoder().encode(mended));
	}
	return parts.size > 0 ? deckWithParts(bytes, parts) : bytes;
}

/** A part of a deck, by its name, as the engine is to read it. */
export function mendedPart(name: string, xml: string, ownFont: boolean) {
	if (name.startsWith("ppt/theme/")) return withGradientStarts(xml);
	if (name.startsWith("ppt/charts/")) return mendedChart(xml);
	const slide = withGradientStarts(mendedSlide(xml, ownFont));
	return name.startsWith("ppt/slides/") ? withTextColours(slide) : slide;
}

/** The engine groups by a comma alone, so that is the sign drawn between the thousands. */
const mendedChart = (xml: string): string => xml.replace(/<c:delete\s*\/>/g, '<c:delete val="1"/>').replace(/#(?:\\|&quot;)?(?:['’]|&apos;)(?:&quot;)?##0/g, "#,##0");

type Geometry = { readonly from: number; readonly kind: string; readonly adjusted: Map<string, number> };

type Box = { x: number; y: number; width: number; height: number };

type Shape = Box & {
	geometry: Geometry | undefined;
	themeFont: string | undefined;
	placeholder: boolean;
	turned: boolean;
	/** Left and right are exchanged. The engine turns the text of a shape flipped upside down, which exchanges them too. */
	mirrored: boolean;
	/** The text's own box and its tag with the insets, in SmartArt. */
	textBox: Box | undefined;
	body: { from: number; to: number; tag: string; attributes: string } | undefined;
};

const THEME_FONTS: Readonly<Record<string, string>> = { minor: "+mn-lt", major: "+mj-lt" };

/** One slide, layout or master with the mends in place. `ownFont`: the deck's usual text isn't in the theme's font. */
export function mendedSlide(xml: string, ownFont = false): string {
	const marks = markFonts.some((font) => xml.includes(`"${font}"`));
	if (!marks && !ownFont && !/prst="(?!rect")/.test(xml)) return xml;

	const changes: { from: number; to: number; text: string }[] = [];
	// How much larger or smaller each group around the current shape draws what it holds.
	const groups: { x: number; y: number; width: number; height: number }[] = [];
	let shape: Shape | undefined;
	let geometry: Geometry | undefined;
	let inGroupProperties = false;
	let bulletFont: string | undefined;
	let bulletFontTag: { from: number; to: number; tag: string } | undefined;
	let run: { font?: string; symbols?: string; fontTag?: { from: number; to: number; tag: string } } | undefined;

	// What a named shape is made of is known once its element ends, with the last of its adjustments.
	const outlined = (tag: string, to: number) => {
		const prefix = /^<\/?([\w.-]+:)?/.exec(tag)?.[1] ?? "";
		const outline = geometry && shapeOutline(geometry.kind, geometry.adjusted, prefix);
		if (geometry && outline) changes.push({ from: geometry.from, to, text: outline });
		geometry = undefined;
	};

	for (const found of xml.matchAll(TAG)) {
		const [tag, closing, name, attributes = "", selfClosing] = found as unknown as [string, string, string, string, string];
		const from = found.index;
		const to = from + tag.length;

		if (closing) {
			if (name === "grpSp") groups.pop();
			else if (name === "grpSpPr") inGroupProperties = false;
			else if (name === "prstGeom") outlined(tag, to);
			else if (name === "sp") {
				if (shape?.body) {
					const insets = textInsets(shape, groups, shape.body.attributes);
					if (insets) changes.push({ ...shape.body, text: withAttributes(shape.body.tag, insets) });
				}
				shape = undefined;
			}
			else if (name === "r") run = undefined;
			continue;
		}

		// Each paragraph, and each level of a list's style, starts with no bullet of its own.
		if (name.endsWith("pPr")) bulletFont = bulletFontTag = undefined;

		switch (name) {
			case "grpSp":
				groups.push({ x: 1, y: 1, width: 0, height: 0 });
				break;
			case "grpSpPr":
				inGroupProperties = !selfClosing;
				break;
			case "sp":
				shape = {
					...{ x: 0, y: 0, width: 0, height: 0, geometry: undefined, themeFont: undefined, placeholder: false },
					...{ turned: false, mirrored: false, textBox: undefined, body: undefined },
				};
				break;
			case "ph":
				if (shape) shape.placeholder = true;
				break;
			case "fontRef":
				if (shape && ownFont) shape.themeFont = THEME_FONTS[attribute(attributes, "idx") ?? ""];
				break;
			case "lstStyle":
				// A placeholder's font comes from its layout. A list style with something in it is one somebody chose.
				if (shape?.themeFont && !shape.placeholder && selfClosing) changes.push({ from, to, text: listStyle(tag, shape.themeFont) });
				break;
			case "ext": {
				const width = Number(attribute(attributes, "cx"));
				const height = Number(attribute(attributes, "cy"));
				const group = groups.at(-1);
				if (!(width > 0 && height > 0)) break;
				if (inGroupProperties && group) Object.assign(group, { width, height });
				else if (shape?.textBox) Object.assign(shape.textBox, { width, height });
				else if (shape && !shape.geometry) Object.assign(shape, { width, height });
				break;
			}
			case "off": {
				const at = { x: Number(attribute(attributes, "x")), y: Number(attribute(attributes, "y")) };
				if (shape?.textBox) Object.assign(shape.textBox, at);
				else if (shape && !shape.geometry) Object.assign(shape, at);
				break;
			}
			case "xfrm":
				if (!shape || shape.geometry) break;
				shape.turned = Number(attribute(attributes, "rot") ?? 0) !== 0;
				shape.mirrored = isOn(attribute(attributes, "flipH")) !== isOn(attribute(attributes, "flipV"));
				break;
			case "txXfrm":
				if (!shape) break;
				shape.turned ||= Number(attribute(attributes, "rot") ?? 0) !== 0;
				shape.textBox = { x: 0, y: 0, width: 0, height: 0 };
				break;
			case "chExt": {
				const width = Number(attribute(attributes, "cx"));
				const height = Number(attribute(attributes, "cy"));
				const group = groups.at(-1);
				if (inGroupProperties && group && width > 0 && height > 0 && group.width > 0)
					Object.assign(group, { x: group.width / width, y: group.height / height });
				break;
			}
			case "prstGeom":
				geometry = { from, kind: attribute(attributes, "prst") ?? "", adjusted: new Map() };
				if (shape) shape.geometry = geometry;
				if (selfClosing) outlined(tag, to);
				break;
			case "gd": {
				const set = /^val (-?\d+)$/.exec(attribute(attributes, "fmla") ?? "");
				if (geometry && set) geometry.adjusted.set(attribute(attributes, "name") ?? "", Number(set[1]));
				break;
			}
			case "bodyPr": {
				// SmartArt names the text's box after the text.
				if (shape) shape.body = { from, to, tag, attributes };
				break;
			}
			case "buFont":
				bulletFont = attribute(attributes, "typeface");
				bulletFontTag = { from, to, tag };
				break;
			case "buChar": {
				const mark = bulletFont && unicodeMark(bulletFont, decoded(attribute(attributes, "char") ?? ""));
				if (mark && bulletFontTag) {
					changes.push({ from: bulletFontTag.from, to: bulletFontTag.to, text: withAttributes(bulletFontTag.tag, { typeface: MARK_FONT }) });
					changes.push({ from, to, text: withAttributes(tag, { char: mark }) });
				}
				bulletFont = bulletFontTag = undefined;
				break;
			}
			case "r":
				run = marks ? {} : undefined;
				break;
			case "latin":
				if (run) Object.assign(run, { font: attribute(attributes, "typeface"), fontTag: { from, to, tag } });
				break;
			case "sym":
				if (run) run.symbols = attribute(attributes, "typeface");
				break;
			case "t": {
				if (!run || selfClosing) break;
				const close = xml.indexOf("<", to);
				const text = decoded(xml.slice(to, close));
				const written = markedText(text, run.font, run.symbols);
				if (written === text) break;
				if (run.fontTag && markFonts.includes(run.font ?? ""))
					changes.push({ from: run.fontTag.from, to: run.fontTag.to, text: withAttributes(run.fontTag.tag, { typeface: MARK_FONT }) });
				changes.push({ from: to, to: close, text: encoded(written) });
				break;
			}
		}
	}

	let out = "";
	let at = 0;
	changes.sort((one, other) => one.from - other.from);
	for (const change of changes) {
		out += xml.slice(at, change.from) + change.text;
		at = change.to;
	}
	return out + xml.slice(at);
}

/** A list style that says only which font its nine levels are in. */
function listStyle(tag: string, font: string) {
	const prefix = /^<([\w.-]+:)?/.exec(tag)?.[1] ?? "";
	const levels = Array.from({ length: 9 }, (_, index) => {
		const level = `${prefix}lvl${index + 1}pPr`;
		return `<${level}><${prefix}defRPr><${prefix}latin typeface="${font}"/></${prefix}defRPr></${level}>`;
	});
	return `<${prefix}lstStyle>${levels.join("")}</${prefix}lstStyle>`;
}

/** The insets that keep a shape's text to its text area, its own added; nothing for one that uses the whole box. */
function textInsets(shape: Shape, groups: readonly { x: number; y: number }[], attributes: string) {
	const { geometry, textBox } = shape;
	const known = geometry !== undefined && hasTextArea(geometry.kind);
	const placed = known && PLACED_BY_ENGINE.has(geometry.kind);
	if (!shape.width || !shape.height) return undefined;
	if (textBox ? shape.turned || !textBox.width || !textBox.height : !known || placed) return undefined;
	// The text keeps its size when its group is drawn smaller, so the area counts at the size the shape is drawn in.
	const width = groups.reduce((size, group) => size * group.x, shape.width);
	const height = groups.reduce((size, group) => size * group.y, shape.height);
	const area = known ? shapeTextArea(geometry.kind, width, height, geometry.adjusted) : undefined;
	const sides = area && { left: area.left, top: area.top, right: width - area.right, bottom: height - area.bottom };
	let added: typeof sides;
	if (textBox) {
		const left = textBox.x - shape.x;
		const top = textBox.y - shape.y;
		added = { left, top, right: width - left - textBox.width, bottom: height - top - textBox.height };
		// What the engine adds by itself comes off again.
		if (placed && sides) for (const side of ["left", "top", "right", "bottom"] as const) added[side] -= sides[side];
	} else added = sides && shape.mirrored ? { ...sides, left: sides.right, right: sides.left } : sides;
	// Nothing to add, or a number no real slide has.
	if (!added || Object.values(added).every((side) => Math.abs(side) < 1) || !Object.values(added).every((side) => Math.abs(side) < 1e9)) return undefined;
	const own = (name: keyof typeof USUAL_INSETS) => {
		const set = attribute(attributes, name);
		return set !== undefined && Number.isFinite(Number(set)) ? Number(set) : USUAL_INSETS[name];
	};
	return {
		lIns: String(Math.round(own("lIns") + added.left)),
		tIns: String(Math.round(own("tIns") + added.top)),
		rIns: String(Math.round(own("rIns") + added.right)),
		bIns: String(Math.round(own("bIns") + added.bottom)),
	};
}

/**
 * A run's text with its marks in Unicode. PowerPoint writes an arrow typed as "-->" as one letter with Wingdings as the
 * font for symbols, and words typed on after it can keep that setting: only a letter alone, or one in the fonts' own
 * private range, is a mark there.
 */
function markedText(text: string, font: string | undefined, symbols: string | undefined) {
	if (font && markFonts.includes(font)) return Array.from(text, (letter) => unicodeMark(font, letter) ?? letter).join("");
	if (!symbols || !markFonts.includes(symbols)) return text;
	const alone = Array.from(text.trim()).length === 1;
	return Array.from(text, (letter) => ((alone && letter > "\u00a0") || letter >= "\uf000" ? unicodeMark(symbols, letter) : undefined) ?? letter).join("");
}

function isOn(value: string | undefined) {
	return value === "1" || value === "true";
}

function attribute(attributes: string, name: string): string | undefined {
	const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
	return found?.[1] ?? found?.[2];
}

function withAttributes(tag: string, values: Readonly<Record<string, string>>) {
	return Object.entries(values).reduce((out, [name, value]) => {
		const written = `${name}="${encoded(value)}"`;
		const old = new RegExp(`(\\s)${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
		return old.test(out) ? out.replace(old, (_, space: string) => space + written) : out.replace(/\s*\/?>$/, (end) => ` ${written}${end.trim()}`);
	}, tag);
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decoded(text: string) {
	return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, decimal?: string, named?: string) => {
		const code = hex ? Number.parseInt(hex, 16) : decimal ? Number(decimal) : undefined;
		if (code !== undefined) return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		return NAMED[named ?? ""] ?? whole;
	});
}

function encoded(text: string) {
	return text.replace(/[&<>"]/g, (letter) => `&${Object.keys(NAMED).find((name) => NAMED[name] === letter)};`);
}
