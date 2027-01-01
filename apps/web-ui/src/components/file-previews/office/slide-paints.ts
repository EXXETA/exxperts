// Colours as PowerPoint paints them, where the slide engine paints them differently.
//
// - A gradient runs from one edge of a shape to the other. The engine spreads it as far as the shape's diagonal, so a
//   wide title bar or a whole slide that should fade from top to bottom showed little more than the middle colour.
// - A round gradient starts where the file says, often a corner. The engine always starts in the middle, and doesn't
//   pass on where, so the file's copy carries the place along as two more colours at the end.
// - Text can have a gradient and an outline. The engine paints it in one colour and leaves the outline out, so white
//   letters with an outline couldn't be seen on a white slide.
//
// The engine works out what a colour of the theme looks like. For text it is asked with a small shape outside the slide
// that has the same colours, and the text gets a colour of its own by which it is found again.
import type { SlideDisplayList, SlidePrimitive } from "@betteroffice/pptx";

type Paint = NonNullable<SlideDisplayList["background"]>;
type Gradient = Extract<Paint, { kind: "gradient" }>;
type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
type ShapePrimitive = Extract<SlidePrimitive, { kind: "shape" }>;
type TextBoxPrimitive = Extract<SlidePrimitive, { kind: "textBox" }>;
type Outline = NonNullable<ShapePrimitive["stroke"]>;
type Context = OffscreenCanvasRenderingContext2D;

/** Says that the next colour is the place a gradient starts from. */
const START_FOLLOWS = "3b1d7e";

/** A place is written as whole percents of the shape, this much added so that one outside it is a number too. */
const PLACE_OFFSET = 1000;

/** The colours text is found again by, from this one on, and the name of the shapes that go with them. */
const FIRST_MARK = 0xb1a000;
const MOST_MARKS = 256;
const SAMPLE = "exxperts-text-colour-";

const TAG = /<(\/?)([\w.-]+:)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const RUN_STYLE = /<([\w.-]+:)?rPr\b(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*>/g;
const FILLS = new Set(["noFill", "solidFill", "gradFill", "pattFill"]);

/** A slide, layout, master or theme whose round gradients say where they start. */
export function withGradientStarts(xml: string): string {
	return xml.replace(
		/(<\/([\w.-]+:)?gsLst>\s*<(?:[\w.-]+:)?path\b[^>]*?)(\/>|>\s*(?:<(?:[\w.-]+:)?fillToRect\b([^>]*)>)?)/g,
		(whole, _head: string, prefix = "", _end: string, sides = "") => {
			const side = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["'](-?\\d+)["']`).exec(sides)?.[1] ?? 0) / 1000;
			const across = Math.round((side("l") + 100 - side("r")) / 2);
			const down = Math.round((side("t") + 100 - side("b")) / 2);
			if ((across === 50 && down === 50) || Math.abs(across) > PLACE_OFFSET || Math.abs(down) > PLACE_OFFSET) return whole;
			const place = ((across + PLACE_OFFSET) * 4096 + down + PLACE_OFFSET).toString(16).padStart(6, "0");
			const stops = [START_FOLLOWS, place].map((colour) => `<${prefix}gs pos="100000"><${prefix}srgbClr val="${colour}"/></${prefix}gs>`);
			return stops.join("") + whole;
		},
	);
}

/** A slide whose text with a gradient or an outline can be found again once it is laid out. */
export function withTextColours(xml: string): string {
	if (/val=["']b1a0/i.test(xml)) return xml;
	const end = /<\/([\w.-]+:)?spTree>/.exec(xml);
	if (!end) return xml;

	const marks = new Map<string, string>();
	let main = "";
	let out = "";
	let done = 0;
	for (const open of xml.matchAll(RUN_STYLE)) {
		const [tag, prefix = ""] = open;
		const from = open.index + tag.length;
		const to = xml.indexOf(`</${prefix}rPr>`, from);
		if (to < 0) break;
		const parts = children(xml.slice(from, to));
		const fill = parts.find((part) => FILLS.has(part.name));
		const line = parts.find((part) => part.name === "ln");
		const outlined = line && children(line.inner).some((part) => FILLS.has(part.name) && part.name !== "noFill");
		// Without a fill of its own, text has one from its list's style, which isn't known here.
		if (!fill || (fill.name !== "gradFill" && !outlined)) continue;
		const wanted = fill.text + (outlined ? line.text : "");
		if (!marks.has(wanted) && marks.size === MOST_MARKS) continue;
		const mark = marks.get(wanted) ?? (FIRST_MARK + marks.size).toString(16);
		marks.set(wanted, mark);
		main = prefix;
		out += `${xml.slice(done, from + fill.from)}<${prefix}solidFill><${prefix}srgbClr val="${mark}"/></${prefix}solidFill>`;
		done = from + fill.to;
	}
	if (marks.size === 0) return xml;

	const own = end[1] ?? "";
	const samples = [...marks].map(
		([wanted, mark]) =>
			`<${own}sp><${own}nvSpPr><${own}cNvPr id="${Number.parseInt(mark, 16)}" name="${SAMPLE}${mark}"/><${own}cNvSpPr/><${own}nvPr/></${own}nvSpPr>` +
			`<${own}spPr><${main}xfrm><${main}off x="-9525000" y="-9525000"/><${main}ext cx="952500" cy="952500"/></${main}xfrm>` +
			`<${main}prstGeom prst="rect"><${main}avLst/></${main}prstGeom>${wanted}</${own}spPr></${own}sp>`,
	);
	// Whatever follows the last of the slide's shapes has no text to change.
	const at = xml.lastIndexOf(end[0]);
	return at < done ? xml : out + xml.slice(done, at) + samples.join("") + xml.slice(at);
}

type Part = { readonly name: string; readonly text: string; readonly inner: string; readonly from: number; readonly to: number };

/** The elements directly inside a piece of XML. */
function children(xml: string): Part[] {
	const found: Part[] = [];
	let depth = 0;
	let open = { name: "", from: 0, inner: 0 };
	for (const tag of xml.matchAll(TAG)) {
		const [text, closing, , name, , selfClosing] = tag;
		const to = tag.index + text.length;
		if (!closing && depth === 0) open = { name: name!, from: tag.index, inner: to };
		if (closing) depth--;
		else if (!selfClosing) depth++;
		if (depth === 0 && (closing || selfClosing))
			found.push({ name: open.name, from: open.from, to, text: xml.slice(open.from, to), inner: closing ? xml.slice(open.inner, tag.index) : "" });
	}
	return found;
}

/** What text is painted with, by the gradient the engine's painter was given for it. */
const brushes = new WeakMap<CanvasGradient, { readonly fill: Paint | undefined; readonly outline: Outline | undefined; readonly box: Box }>();

/** A laid-out slide with its gradients, and the colours of its text, as PowerPoint paints them. */
export function repainted(slide: SlideDisplayList, context: Context): SlideDisplayList {
	const samples = new Map<string, ShapePrimitive>();
	const rest = slide.primitives.filter((primitive) => {
		if (primitive.kind !== "shape" || !primitive.name.startsWith(SAMPLE)) return true;
		samples.set(primitive.name.slice(SAMPLE.length), primitive);
		return false;
	});

	const paint = (primitive: SlidePrimitive): SlidePrimitive => {
		switch (primitive.kind) {
			case "chart":
			case "table":
				return { ...primitive, primitives: primitive.primitives.map(paint) };
			case "shape":
				return {
					...primitive,
					...(primitive.fill && { fill: asPainted(primitive.fill, primitive, context) }),
					...(primitive.stroke?.paint && { stroke: { ...primitive.stroke, paint: asPainted(primitive.stroke.paint, primitive, context) } }),
				};
			case "textBox":
				return samples.size > 0 ? withColours(primitive, samples, context) : primitive;
			default:
				return primitive;
		}
	};

	const whole = { x: 0, y: 0, w: slide.width, h: slide.height };
	return {
		...slide,
		...(slide.background && { background: asPainted(slide.background, whole, context) }),
		primitives: rest.map(paint),
	};
}

/** Makes a canvas draw text with the outline and the gradient it has, which the engine's painter doesn't know. */
export function drawTextColours(context: Context) {
	const { fillText, scale, translate } = OffscreenCanvasRenderingContext2D.prototype;
	// The painter moves the canvas to a word that it draws narrower or wider, and a gradient would move along.
	let moved = { x: 0, y: 0, wider: 1 };
	context.translate = function (this: Context, x, y) {
		moved = { x, y, wider: 1 };
		translate.call(this, x, y);
	};
	context.scale = function (this: Context, x, y) {
		moved.wider = x;
		scale.call(this, x, y);
	};
	context.fillText = function (this: Context, text, x, y, ...most) {
		const brush = this.fillStyle instanceof CanvasGradient ? brushes.get(this.fillStyle) : undefined;
		if (!brush) return fillText.call(this, text, x, y, ...most);
		let { box } = brush;
		if (x === 0 && y === 0 && moved.wider > 0) {
			box = { x: (box.x - moved.x) / moved.wider, y: box.y - moved.y, w: box.w / moved.wider, h: box.h };
			this.fillStyle = canvasGradient(brush.fill, box, this);
		}
		fillText.call(this, text, x, y, ...most);
		if (!brush.outline) return;
		this.strokeStyle = brush.outline.paint ? canvasGradient(brush.outline.paint, box, this) : brush.outline.color;
		this.lineWidth = brush.outline.width;
		this.lineJoin = "round";
		this.setLineDash([]);
		this.strokeText(text, x, y, ...most);
	};
}

function withColours(primitive: TextBoxPrimitive, samples: ReadonlyMap<string, ShapePrimitive>, context: Context): TextBoxPrimitive {
	return {
		...primitive,
		lines: primitive.lines.map((line) => {
			// Words that follow each other in the same colours share one gradient, as the words of a heading do.
			const boxes = new Map<number, { from: number; to: number; size: number }>();
			line.runs.forEach((run, index) => {
				const before = line.runs[index - 1]?.color === run.color ? boxes.get(index - 1) : undefined;
				const box = before ?? { from: run.x, to: run.x, size: 0 };
				box.to = Math.max(box.to, run.x + run.width);
				box.size = Math.max(box.size, run.fontSizePx);
				boxes.set(index, box);
			});
			return {
				...line,
				runs: line.runs.map((run, index) => {
					const sample = samples.get(run.color.slice(1, 7).toLowerCase());
					if (!sample) return run;
					const { from, to, size } = boxes.get(index)!;
					const box = { x: from, y: line.baseline - size * 0.75, w: to - from, h: size };
					const colour = canvasGradient(sample.fill, box, context);
					brushes.set(colour, { fill: sample.fill, outline: sample.stroke, box });
					return { ...run, color: asColour(colour) };
				}),
			};
		}),
	};
}

/** The painter hands a colour to the canvas as it is, and a canvas takes a gradient in its place. */
function asColour(gradient: CanvasGradient) {
	return gradient as unknown as string;
}

/** A paint that the engine's painter, which spreads a gradient over the diagonal, draws as PowerPoint does. */
function asPainted(paint: Paint, box: Box, context: Context): Paint {
	if (paint.kind !== "gradient") return paint;
	if (startOf(paint)) return { kind: "solid", color: asColour(canvasGradient(paint, box, context)) };
	if (paint.gradientType !== "linear") return paint;
	const diagonal = Math.hypot(box.w, box.h);
	if (!(diagonal > 0)) return paint;
	const share = reach(paint, box) / diagonal;
	return { ...paint, stops: paint.stops.map((stop) => ({ ...stop, position: 0.5 + (stop.position - 0.5) * share })) };
}

/** How long a gradient is that begins and ends at the box's edges. */
function reach(paint: Gradient, box: Box) {
	const angle = ((paint.angleDeg ?? 0) * Math.PI) / 180;
	return Math.abs(box.w * Math.cos(angle)) + Math.abs(box.h * Math.sin(angle));
}

/** Where a round gradient starts, in shares of its box, when that isn't the middle. */
function startOf(paint: Gradient) {
	if (paint.stops.at(-2)?.color.slice(1, 7).toLowerCase() !== START_FOLLOWS) return undefined;
	const place = Number.parseInt(paint.stops.at(-1)!.color.slice(1, 7), 16);
	return { x: ((place >> 12) - PLACE_OFFSET) / 100, y: ((place & 4095) - PLACE_OFFSET) / 100 };
}

function canvasGradient(paint: Paint | undefined, box: Box, context: Context): CanvasGradient {
	if (paint?.kind !== "gradient") {
		const one = context.createLinearGradient(0, 0, 1, 0);
		one.addColorStop(0, paint?.color ?? "#00000000");
		return one;
	}
	const start = startOf(paint);
	let gradient: CanvasGradient;
	if (paint.gradientType === "linear") {
		const angle = ((paint.angleDeg ?? 0) * Math.PI) / 180;
		const half = reach(paint, box) / 2;
		const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
		const [across, down] = [Math.cos(angle) * half, Math.sin(angle) * half];
		gradient = context.createLinearGradient(x - across, y - down, x + across, y + down);
	} else {
		// It ends at the corner farthest from its start.
		const [x, y] = [box.w * (start?.x ?? 0.5), box.h * (start?.y ?? 0.5)];
		const radius = Math.hypot(Math.max(Math.abs(x), Math.abs(box.w - x)), Math.max(Math.abs(y), Math.abs(box.h - y)));
		gradient = context.createRadialGradient(box.x + x, box.y + y, 0, box.x + x, box.y + y, radius);
	}
	for (const stop of start ? paint.stops.slice(0, -2) : paint.stops) gradient.addColorStop(Math.min(1, Math.max(0, stop.position)), stop.color);
	return gradient;
}
