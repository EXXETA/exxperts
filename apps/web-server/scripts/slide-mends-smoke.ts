// What is put right in the copy of a presentation that is drawn, laid out by the slide engine itself, without a page:
// text in an arrow stands inside it, also mirrored, in a group and in SmartArt (row 1); a line with elbows and a flow
// chart's signs have their outline (row 2); marks from Wingdings (row 3); the theme's font in a shape (row 4); what
// needs nothing stays as it is, byte for byte, and what can't be read too (row 5); gradients run from edge to edge and
// start where the file says (row 6); text has its gradient and its outline (row 7); the font handed out for Aptos has Aptos's widths (row 8);
// a chart's axis that is turned off is off, and its numbers keep their thousands (row 9).
// Offline. Run: npm run smokes -- slide-mends
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, openPresentation, type SlidePrimitive } from "@betteroffice/pptx";
import JSZip from "jszip";
import { aptosStandIn } from "../../web-ui/src/components/file-previews/office/aptos-stand-in.js";
import { shapeTextArea } from "../../web-ui/src/components/file-previews/office/shape-text-areas.js";
import { repainted } from "../../web-ui/src/components/file-previews/office/slide-paints.js";
import { mendedDeck, mendedPart, mendedSlide } from "../../web-ui/src/components/file-previews/office/slide-mends.js";
import { blockFont } from "./font-stand-ins.js";
import { deckFile } from "./office-fixtures.js";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const EMU = 9525;
const WIDTH = 2400000;
const HEIGHT = 1200000;

type Shape = { kind: string; adjust?: string; place?: string; words?: string; body?: string; run?: string; bullet?: string; style?: string };
/** A shape 2.4 million units wide and half as high, its text at the top left without any room around it. */
const shape = ({ kind, adjust = "", place = "", words = "in", body = 'lIns="0" tIns="0" rIns="0" bIns="0"', run = "", bullet = "", style = "" }: Shape) =>
	`<p:sp><p:nvSpPr><p:cNvPr id="7" name="One"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${place}><a:off x="1000000" y="1000000"/><a:ext cx="${WIDTH}" cy="${HEIGHT}"/></a:xfrm>` +
	`<a:prstGeom prst="${kind}"><a:avLst>${adjust}</a:avLst></a:prstGeom></p:spPr>${style}<p:txBody><a:bodyPr anchor="t" ${body}/><a:lstStyle/><a:p><a:pPr algn="l">${bullet}</a:pPr><a:r><a:rPr lang="en-US" sz="800">${run}</a:rPr><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp>`;

/** A canvas that only says which gradients it was asked for. */
type Gradient = { from: number[]; stops: [number, string][] };
const gradient = (...from: number[]) => {
	const made: Gradient & { addColorStop(at: number, colour: string): void } = { from, stops: [], addColorStop: (at, colour) => void made.stops.push([at, colour.toLowerCase()]) };
	return made;
};
const canvas = { createLinearGradient: gradient, createRadialGradient: gradient } as unknown as OffscreenCanvasRenderingContext2D;

type Text = Extract<SlidePrimitive, { kind: "textBox" }>;
/** The first slide's text and drawn shapes, as the engine lays the mended deck out. */
async function laidOut(shapes: string, change?: (zip: JSZip) => Promise<void> | void) {
	const zip = await JSZip.loadAsync(await deckFile([{ shapes }]));
	await change?.(zip);
	const bytes = await zip.generateAsync({ type: "uint8array" });
	const deck = openPresentation(await mendedDeck(bytes, await JSZip.loadAsync(bytes)));
	try {
		for (const family of ["Calibri", "Arial"]) deck.registerFont({ family, bold: false, italic: false, bytes: new Uint8Array(blockFont({ family })) });
		const all = repainted(deck.layoutSlide(0), canvas).primitives;
		const texts = all.filter((one): one is Text => one.kind === "textBox");
		return { all, texts, start: texts[0] && { x: Math.round(texts[0].lines[0]!.x * EMU), y: Math.round(texts[0].lines[0]!.y * EMU) } };
	} finally {
		deck.dispose();
	}
}
const near = (one: number | undefined, other: number) => one !== undefined && Math.abs(one - other) < 2000;

const engine = path.join(path.dirname(fileURLToPath(import.meta.resolve("@betteroffice/pptx"))), "generated", "pptx_wasm_bg.wasm");
await initWasm(fs.readFileSync(engine));
console.log("slide mends smoke");

await row("1 text stands in a shape's own text area: plain, adjusted, mirrored, in a group drawn at half size, and in SmartArt", async () => {
	// A chevron's text area runs from its notch to where its point begins: half its height from each side.
	const notch = HEIGHT / 2;
	assert(near((await laidOut(shape({ kind: "chevron" }))).start?.x, 1000000 + notch), "a chevron's text starts at its notch");
	const flat = '<a:gd name="adj" fmla="val 20000"/>';
	assert(near((await laidOut(shape({ kind: "chevron", adjust: flat }))).start?.x, 1000000 + HEIGHT / 5), "at a flatter notch, further left");
	// An arrow's text runs from its tail halfway into its head; mirrored, the head is on the left.
	const arrow = shapeTextArea("rightArrow", WIDTH, HEIGHT, new Map())!;
	const plain = (await laidOut(shape({ kind: "rightArrow" }))).start;
	assert(near(plain?.x, 1000000) && near(plain?.y, 1000000 + HEIGHT / 4), "an arrow's text is in its shaft");
	assert(near((await laidOut(shape({ kind: "rightArrow", place: ' flipH="1"' }))).start?.x, 1000000 + WIDTH - arrow.right), "a mirrored arrow's text starts in its head");
	assert(near((await laidOut(shape({ kind: "chevron", body: "" }))).start?.x, 1000000 + notch + 91440), "the usual room around text counts where the file says nothing");

	const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="2000000"/><a:chOff x="0" y="0"/><a:chExt cx="4000000" cy="4000000"/></a:xfrm></p:grpSpPr>${shape({ kind: "chevron" })}</p:grpSp>`;
	assert(near((await laidOut(group)).start?.x, 500000 + notch / 2), "in a group drawn at half size, half as far");

	const smart = mendedSlide(shape({ kind: "chevron" }).replaceAll("p:", "dsp:").replace("</dsp:sp>", '<dsp:txXfrm><a:off x="1500000" y="1100000"/><a:ext cx="1000000" cy="1000000"/></dsp:txXfrm></dsp:sp>'));
	assert(smart.includes('lIns="500000" tIns="100000" rIns="900000" bIns="100000"'), "SmartArt's own text box counts");
	const round = mendedSlide(shape({ kind: "roundRect" }));
	assert(round === shape({ kind: "roundRect" }), "a rounded box is left to the engine, which places its text right");
});

await row("2 a line with elbows bends at right angles, and a flow chart's sign has its outline", async () => {
	const line = shape({ kind: "bentConnector3", adjust: '<a:gd name="adj1" fmla="val 25000"/>', words: "" });
	const drawn = mendedSlide(line);
	assert(!drawn.includes("prstGeom") && drawn.includes('<a:pt x="25000" y="0"/></a:lnTo><a:lnTo><a:pt x="25000" y="100000"/></a:lnTo><a:lnTo><a:pt x="100000" y="100000"/>'), "the elbow is where the file says");
	const { all } = await laidOut(shape({ kind: "bentConnector3" }));
	const path = all.flatMap((one) => (one.kind === "shape" ? one.path : [])).map((step) => ("x" in step ? `${step.type} ${step.x} ${step.y}` : step.type));
	assert(path.join() === "move 0 0,line 0.5 0,line 0.5 1,line 1 1", `the engine draws it so, not ${path.join()}`);
	for (const kind of ["bentConnector2", "bentConnector4", "bentConnector5", "curvedConnector2", "curvedConnector3", "curvedConnector4", "curvedConnector5", "flowChartInputOutput", "flowChartMagneticDisk", "pentagon"]) {
		const own = mendedSlide(shape({ kind }));
		assert(own.includes("<a:custGeom>") && own.includes("</a:custGeom></p:spPr>") && !/NaN|undefined/.test(own), `${kind} has its outline`);
		assert((await laidOut(shape({ kind }))).all.length > 0, `the engine takes ${kind}`);
	}
});

await row("3 a mark from Wingdings is that mark, as a bullet and in the text, and words beside it stay", async () => {
	const bullet = '<a:buFont typeface="Wingdings" pitchFamily="2"/><a:buChar char="ü"/>';
	const words = (await laidOut(shape({ kind: "rect", bullet }))).texts[0]!.lines[0]!.runs.map((run) => run.text);
	assert(words[0] === "✓", `a tick before the point, not ${words[0]}`);
	assert(mendedSlide(shape({ kind: "rect", bullet: '<a:buFont typeface="Wingdings"/><a:buChar char="&#xF0D8;"/>' })).includes('char="➢"'), "also written in the font's private range");
	const symbols = '<a:sym typeface="Wingdings"/>';
	assert(mendedSlide(shape({ kind: "rect", run: symbols, words: "à" })).includes("<a:t>→</a:t>"), "an arrow typed as two dashes and a point");
	assert(mendedSlide(shape({ kind: "rect", run: symbols, words: "voilà &amp; là" })).includes("<a:t>voilà &amp; là</a:t>"), "words typed on after it");
	const unknown = shape({ kind: "rect", bullet: '<a:buFont typeface="Wingdings"/><a:buChar char="€"/>' });
	assert(mendedSlide(unknown) === unknown, "a mark without a twin is left alone");
});

await row("4 a shape in the theme's font keeps it where the deck's usual text has another", async () => {
	const style = '<p:style><a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="tx1"/></a:fontRef></p:style>';
	const usual = async (zip: JSZip) => {
		const deck = await zip.file("ppt/presentation.xml")!.async("string");
		zip.file("ppt/presentation.xml", deck.replace("</p:presentation>", '<p:defaultTextStyle><a:lvl1pPr><a:defRPr><a:latin typeface="Arial"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>'));
	};
	const font = async (own: string) => (await laidOut(shape({ kind: "rect", style: own }), usual)).texts[0]!.lines[0]!.runs[0]!.fontFamily;
	assert((await font("")) === "Arial", `a plain text box is in the usual font, not ${await font("")}`);
	assert((await font(style)) !== "Arial", "a shape that asks for the theme's font is not");
});

await row("5 a deck that needs nothing, or can't be read, stays as it is; a mended one keeps every other file", async () => {
	const plain = new Uint8Array(await deckFile([{ shapes: shape({ kind: "rect" }) }]));
	assert((await mendedDeck(plain, await JSZip.loadAsync(plain))) === plain, "the same bytes");
	const broken = new Uint8Array([1, 2, 3]);
	assert((await mendedDeck(broken, undefined)) === broken, "what isn't a deck");
	const cut = '<p:sp><p:spPr><a:prstGeom prst="chevron"><a:avLst><a:gd name="adj"';
	assert(mendedSlide(cut) === cut, "a slide cut short");
	const odd = shape({ kind: "chevron" }).replace(`cx="${WIDTH}"`, 'cx="1e300"').replace(`cy="${HEIGHT}"`, 'cy="1e300"');
	assert(mendedSlide(odd) === odd, "a shape of a size no slide has");
	const before = await JSZip.loadAsync(await deckFile([{ shapes: shape({ kind: "chevron" }) }]));
	before.file("ppt/media/image1.png", new Uint8Array(5000).map((_, at) => at % 251));
	const bytes = await before.generateAsync({ type: "uint8array", compression: "DEFLATE" });
	// JSZip checks each file against its checksum.
	const after = await JSZip.loadAsync(await mendedDeck(bytes, await JSZip.loadAsync(bytes)), { checkCRC32: true });
	const changed: string[] = [];
	for (const name of Object.keys(before.files).filter((one) => !before.files[one]!.dir)) if ((await before.file(name)!.async("base64")) !== (await after.file(name)?.async("base64"))) changed.push(name);
	assert(changed.join() === "ppt/slides/slide1.xml", `only the slide changes, not ${changed.join(", ")}`);
});

const fade = (way: string) => `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="102030"/></a:gs><a:gs pos="100000"><a:srgbClr val="F0E0D0"/></a:gs></a:gsLst>${way}</a:gradFill>`;

await row("6 a gradient runs from edge to edge, and a round one starts where the file says", async () => {
	const fill = async (way: string) => {
		const one = (await laidOut(shape({ kind: "rect", words: "" }).replace("</p:spPr>", `${fade(way)}</p:spPr>`))).all.find((each) => each.kind === "shape");
		return one?.kind === "shape" ? one.fill : undefined;
	};
	// The painter spreads the stops over the diagonal, so they stand as far in as the edge is on it.
	const down = await fill('<a:lin ang="5400000" scaled="0"/>');
	const share = HEIGHT / Math.hypot(WIDTH, HEIGHT);
	assert(down?.kind === "gradient" && Math.abs(down.stops[0]!.position - (0.5 - share / 2)) < 0.001 && Math.abs(down.stops[1]!.position - (0.5 + share / 2)) < 0.001, `from top to bottom: ${JSON.stringify(down)}`);
	const corner = await fill('<a:path path="circle"><a:fillToRect l="100000" b="100000"/></a:path>');
	const made = corner?.kind === "solid" ? (corner.color as unknown as Gradient) : undefined;
	const right = (1000000 + WIDTH) / EMU, top = 1000000 / EMU;
	assert(made && Math.abs(made.from[0]! - right) < 0.1 && Math.abs(made.from[1]! - top) < 0.1, `from the top right corner: ${JSON.stringify(corner)}`);
	assert(made.stops.length === 2 && made.stops[1]![1].startsWith("#f0e0d0"), `in its two colours: ${JSON.stringify(made.stops)}`);
	const middle = await fill('<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>');
	assert(middle?.kind === "gradient" && middle.stops.length === 2, "one from the middle is the engine's");
});

await row("7 text has its gradient and its outline, and nothing of what finds them shows", async () => {
	const words = async (run: string) => {
		const { all, texts } = await laidOut(shape({ kind: "rect", run }));
		assert(all.length === (await laidOut(shape({ kind: "rect" }))).all.length, "no shape is added to the slide");
		return texts[0]!.lines[0]!.runs[0]!.color as unknown as Gradient | string;
	};
	const across = await words(fade('<a:lin ang="0" scaled="0"/>'));
	assert(typeof across === "object" && across.from[2]! > across.from[0]! && across.stops.map(([, colour]) => colour.slice(0, 7)).join() === "#102030,#f0e0d0", `a gradient across the words: ${JSON.stringify(across)}`);
	const line = '<a:ln w="12700"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:ln>';
	const hollow = await words(`${line}<a:noFill/>`);
	assert(typeof hollow === "object" && /00$/.test(hollow.stops[0]![1]), `nothing inside an outline without a fill: ${JSON.stringify(hollow)}`);
	const plain = await words('<a:solidFill><a:srgbClr val="00B0F0"/></a:solidFill>');
	assert(typeof plain === "string" && plain.toLowerCase().startsWith("#00b0f0"), `plain text keeps its colour: ${JSON.stringify(plain)}`);
});

await row("8 the font handed out for Aptos has Aptos's widths, regular and bold, and no other font is touched", async () => {
	// Measured in PowerPoint's own Aptos, of 2048 units: T, h, r, e, e, the space, 1 and 2.
	for (const [bold, units] of [[false, 980 + 1129 + 685 + 1079 * 2 + 416 + 1094 * 2], [true, 1035 + 1186 + 756 + 1139 * 2 + 416 + 1094 * 2]] as const) {
		const font = await aptosStandIn("Aptos Display", bold, false);
		assert(font, "there is one for Aptos Display");
		const deck = openPresentation(new Uint8Array(await deckFile([{ shapes: shape({ kind: "rect", words: "Three 12" }).replace('sz="800"', `sz="800" b="${bold ? 1 : 0}"`) }])));
		deck.registerFont({ family: "Calibri", bold, italic: false, bytes: new Uint8Array(font) });
		const text = deck.layoutSlide(0).primitives.find((one): one is Text => one.kind === "textBox")!;
		const width = text.lines[0]!.runs.reduce((sum, run) => sum + run.width, 0), wanted = (units / 2048) * 8 * (96 / 72);
		deck.dispose();
		assert(Math.abs(width - wanted) < wanted * 0.01, `${bold ? "bold" : "regular"}: ${width} pixels, not ${wanted}`);
	}
	assert((await aptosStandIn("Aptos Mono", false, false)) === undefined && (await aptosStandIn("Calibri", false, false)) === undefined, "nothing for another font");
});

await row("9 a chart's axis that is turned off is off, and numbers grouped by an apostrophe stay grouped", async () => {
	const chart = `<c:valAx><c:delete/><c:numFmt formatCode="#\\'##0" sourceLinked="0"/></c:valAx><c:catAx><c:delete val="0"/><c:numFmt formatCode="0.0" sourceLinked="0"/></c:catAx>`;
	assert(mendedPart("ppt/charts/chart1.xml", chart, false) === chart.replace("<c:delete/>", '<c:delete val="1"/>').replace("#\\'##0", "#,##0"), mendedPart("ppt/charts/chart1.xml", chart, false));
	for (const written of ["#'##0", "#’##0", "#&quot;'&quot;##0", "#&quot;’&quot;##0"]) assert(mendedPart("ppt/charts/chart2.xml", `formatCode="${written}"`, false) === 'formatCode="#,##0"', written);
});

if (failures.length > 0) {
	console.error(`slide mends smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("slide mends smoke: PASS");
