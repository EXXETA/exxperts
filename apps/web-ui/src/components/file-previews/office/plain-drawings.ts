// A drawing made of lines (SVG) from somebody's file is written anew before a browser draws it, with nothing in it but
// what is known here. As an image it runs no script and loads nothing anyway, but a few lines can ask for billions of
// shapes, and nothing stops a browser once it draws. What is known can be weighed, so a drawing too heavy to draw is
// found out before. One that needs anything else for its look isn't drawn: looking otherwise would be worse than coarse.
import { IMAGE_DIMENSIONS_HEADER_BYTES, readImageDimensions } from "./image-dimensions";

const SVG = "http://www.w3.org/2000/svg";
const words = (text: string) => new Set(text.split(" "));

/** How many elements a drawing may come to, counting each as often as others name it. */
const MOST_ELEMENTS = 50_000;
/** The same for the letters of its lines, which is what drawing them takes; other things are counted in letters. */
const MOST_WORK = 8_000_000;
/** Each step of a filter is a whole picture of its own, whatever size the drawing has. */
const MOST_FILTER_STEPS = 30;
const WORK = { element: 50, letterOfText: 30, dash: 10, stop: 20, layer: 2_000, fontOfText: 100 };
/** A browser looks for each font on the whole computer, one after the other. */
const MOST_FONTS = 50;
/** What takes its look from where it stands, not from what names it. */
const STANDS_ALONE = words("pattern marker mask clipPath");
/** How many times as large as the drawing something in it may be: far larger, its edges take long though nobody sees them. */
const MOST_REACH = 1_000;
/** The same for the field of a filter, which is said in sizes of the shape it is for. */
const MOST_FIELD = 100;
/** Points of a photo that take as long as one letter of a line. */
const POINTS_PER_WORK = 10;
/** A shape's lines may all cross one another, so the time grows with the square of the numbers in it: this many squares take as long as one letter. */
const SQUARES_PER_WORK = 250;
const MOST_SHEET = 256 * 1024;
/** Weighing takes time as well. What a drawing may ask of it: things its style sheets say, counted for each element they are said of, */
const MOST_SAID = 1_000_000;
/** letters of a value with brackets, */
const MOST_CALLS_LENGTH = 1_000;
/** and parts named by the groups around an element. */
const MOST_HANDED = 50;

const FILTER_STEPS = "feBlend feColorMatrix feComponentTransfer feComposite feDropShadow feFlood feGaussianBlur feMerge feOffset";
const DRAWN = words(`svg g defs symbol use path rect circle ellipse line polyline polygon text tspan clipPath mask pattern marker linearGradient radialGradient stop image filter feFuncR feFuncG feFuncB feFuncA feMergeNode ${FILTER_STEPS}`);
const STEPS = words(FILTER_STEPS);
/** They say something about the drawing, or would do something that an image doesn't. */
const SILENT = words("title desc metadata script style");

/** How something looks: said by an attribute, or in a style. */
const LOOKS = words(
  "clip-path clip-rule color color-interpolation color-interpolation-filters display dominant-baseline alignment-baseline baseline-shift fill fill-opacity fill-rule filter flood-color flood-opacity " +
  "font-family font-size font-size-adjust font-stretch font-style font-variant font-weight image-rendering letter-spacing lighting-color marker-end marker-mid marker-start mask mask-type opacity overflow paint-order " +
  "shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering " +
  "transform transform-origin vector-effect visibility word-spacing writing-mode",
);
const LOOKS_IN_STYLES = words("marker mix-blend-mode isolation");
const PLACES = words(
  "x y x1 y1 x2 y2 cx cy r rx ry fx fy fr dx dy width height d points viewBox preserveAspectRatio offset gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits patternTransform clipPathUnits " +
  "maskUnits maskContentUnits markerUnits markerWidth markerHeight refX refY orient rotate textLength lengthAdjust filterUnits primitiveUnits in in2 result stdDeviation edgeMode mode operator k1 k2 k3 k4 values type " +
  "tableValues slope intercept amplitude exponent",
);
/** These change what is shown in ways not followed here. */
const REFUSED = words("requiredFeatures requiredExtensions systemLanguage pathLength clip");
/** What styles say though it changes nothing here. */
const NOTHING_SAID = /^(?:none|normal|auto|start|baseline|ltr|mixed|0(?:\.0+)?(?:[a-z]+|%)?)$/i;
const NO_MATTER = /^(?:-|enable-background$|line-height$|text-align$|block-progression$|white-space$|cursor$|pointer-events$|solid-(?:color|opacity)$|font-(?:variant|feature|variation)-)/;

/** The only things with brackets a value may have. */
const CALLS = /^(?:url|rgba?|hsla?|matrix|translate|scale|rotate|skewX|skewY)$/i;
const VALUE = /^[^\\{}<>;@!]*$/;
const NAMED = /url\(([^()]*)\)/gi;
const OWN_ONLY = /^(?:mask|filter|clip-path)$/;
/** What says where something is and how large. */
const SIZES = words("x y x1 y1 x2 y2 cx cy r rx ry dx dy width height d points stroke-width font-size markerWidth markerHeight refX refY letter-spacing word-spacing stroke-dashoffset baseline-shift stdDeviation");
const GIVEN = words("SourceGraphic SourceAlpha BackgroundImage BackgroundAlpha FillPaint StrokePaint");
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;
/** Kinds whose head says how large all of it is. A GIF or WebP can hold larger pictures than it says. */
const PHOTO = /^data:image\/(?:png|jpe?g);base64,/i;

export interface PlainDrawing {
  readonly drawing: Blob;
  /** What it takes to draw, in letters of a line. */
  readonly work: number;
}

/** The drawing with nothing in it but what is known here, or nothing where it is too heavy or needs more. `times`: how many times as heavy it may be. */
export async function plainDrawing(drawing: Blob, times = 1): Promise<PlainDrawing | undefined> {
  try {
    const plain = new Rewritten(new DOMParser().parseFromString(await drawing.text(), "image/svg+xml"), times);

    return { drawing: new Blob([new XMLSerializer().serializeToString(plain.file)], { type: "image/svg+xml" }), work: plain.work };
  } catch {
    // Refused below, not a drawing at all, or nested deeper than anybody can follow.
    return undefined;
  }
}

class Refused extends Error {}

type Looks = Map<string, string>;
/** `reach`: how far it goes at most, in its own measure. */
interface Cost { elements: number; work: number; steps: number; reach: number }
/** A part named by an element: `each`, for every element inside it, such as a fill; `corners`, at every corner of a line. */
interface Named { readonly part: Element; readonly each: boolean; readonly corners: boolean }

class Rewritten {
  readonly file: XMLDocument;
  readonly work: number;
  private readonly sheet: Sheet;
  private readonly ids = new Map<string, Element>();
  /** The new name of each part, so that a name means here what it means to a browser. */
  private readonly newIds = new Map<Element, string>();
  private readonly names = new Map<Element, Named[]>();
  private readonly own = new Map<Element, number>();
  private readonly reach = new Map<Element, number>();
  private readonly zoom = new Map<Element, number>();
  private readonly measure: number;
  private largestUse = 0;
  /** The longest side of any place in it, which is the most that a size in percent can mean. */
  private readonly widest: number;
  private readonly known = new Map<Element, Cost>();
  private readonly fonts = new Set<string>();
  private texts = 0;
  private corners = 0;
  private shortestDash = Infinity;
  private largestLetter = 16;
  /** What may have dashed lines, said of itself or around it. What a "use" puts somewhere takes them from there. */
  private readonly dashed = new Set<Element>();
  private readonly fixedLines = new Set<Element>();
  private dashedUse = false;

  constructor(from: XMLDocument, times: number) {
    const root = from.documentElement;

    if (root.localName !== "svg" || root.namespaceURI !== SVG) throw new Refused();
    if ([...from.childNodes].some((node) => node.nodeType === Node.PROCESSING_INSTRUCTION_NODE)) throw new Refused();
    const elements = [root, ...root.querySelectorAll("*")];

    if (elements.length > MOST_ELEMENTS * times) throw new Refused();
    for (const element of elements) {
      const id = element.getAttribute("id");
      if (id && !this.ids.has(id)) this.ids.set(id, element);
    }
    this.measure = measureOf(root);
    this.largestUse = Math.max(this.measure, ...elements.filter((each) => each.localName === "use" && this.part(hrefOf(each))?.hasAttribute("viewBox")).flatMap((each) => [amount(each, "width"), amount(each, "height")]));
    this.widest = widestOf(elements, this.measure);
    this.sheet = new Sheet(elements.filter((each) => each.localName === "style").map((each) => each.textContent ?? "").join("\n"));
    this.file = document.implementation.createDocument(SVG, "svg");
    this.write(root, this.file.documentElement, ROOT);

    if ([...this.fixedLines].some((each) => this.isDashed(each))) throw new Refused();
    const cost = this.cost(root);
    this.work = cost.work + cost.steps * WORK.layer + this.texts * this.fonts.size * WORK.fontOfText;

    if (!(cost.elements <= MOST_ELEMENTS * times && cost.steps <= MOST_FILTER_STEPS * times && cost.reach <= MOST_REACH * this.measure && this.work <= MOST_WORK * times)) throw new Refused();
  }

  /** Writes what `from` is and holds into `to`. `handed`: the parts named around it, which reach it too. */
  private write(from: Element, to: Element, handed: readonly Named[]) {
    let work = WORK.element;
    const names: Named[] = [];
    let reach = 0, zoom = 1;
    const says = (name: string, value: string) => {
      work += value.length;
      if (name === "transform" || name === "patternTransform") zoom *= zoomOf(value);
      if (SIZES.has(name) && !(from.localName === "use" && (name === "width" || name === "height"))) reach = Math.max(reach, reachOf(name, value, this.measure));

      return this.checked(from, name, value, names);
    };
    const id = from.getAttribute("id");

    if (id && this.ids.get(id) === from) to.setAttribute("id", this.newId(from));

    for (const { localName, prefix, name, value } of from.attributes) {
      if (localName === "href" && (!prefix || !from.hasAttribute("href"))) work += this.link(from, to, value, names);
      else if (name === "xml:space") to.setAttribute(name, value === "preserve" ? value : "default");
      else if (prefix) continue;
      else if (REFUSED.has(name)) throw new Refused();
      else if (PLACES.has(name) || LOOKS.has(name)) to.setAttribute(name, says(name, value));
      if (!prefix && (name === "d" || name === "points")) {
        const numbers = value.match(NUMBER)?.length ?? 0;
        work += numbers ** 2 / SQUARES_PER_WORK;
        this.corners = Math.max(this.corners, numbers + (value.match(/[a-z]/gi)?.length ?? 0));
      }
    }

    const looks: Looks = this.sheet.of(from);
    for (const [name, value] of declarations(from.getAttribute("style") ?? "")) looks.set(name, value);
    const style = [...looks].flatMap(([name, value]) => {
      if (LOOKS.has(name) || LOOKS_IN_STYLES.has(name)) return [`${name}:${says(name, value)}`];
      if (NO_MATTER.test(name) || NOTHING_SAID.test(value)) return [];
      throw new Refused();
    });
    if (style.length) to.setAttribute("style", style.join(";"));

    if (from.localName === "text" || from.localName === "tspan") this.texts++;
    if (from.localName === "mask") work += WORK.layer;
    const passed = [...handed, ...names.filter((each) => each.each)];
    if (passed.length > MOST_HANDED) throw new Refused();

    if (from.localName === "use" && this.dashed.has(from)) this.dashedUse = true;

    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        const text = node.nodeValue ?? "";
        if (from.localName !== "text" && from.localName !== "tspan") continue;
        work += text.length * WORK.letterOfText;
        to.append(this.file.createTextNode(text));
      }
      if (!(node instanceof Element)) continue;
      // What other programs keep for themselves isn't drawn.
      if (node.namespaceURI !== SVG || SILENT.has(node.localName)) {
        if (node.namespaceURI === SVG || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
        throw new Refused();
      }
      if (!DRAWN.has(node.localName)) throw new Refused();
      const child = this.file.createElementNS(SVG, node.localName);
      if (this.dashed.has(from)) this.dashed.add(node);
      this.write(node, child, passed);
      to.append(child);
    }
    if (STANDS_ALONE.has(from.localName)) names.push(...handed);
    if (names.length) this.names.set(from, names);
    this.own.set(from, work);
    this.reach.set(from, reach);
    // What has a measure of its own inside is drawn as large as its place, or as what names it says.
    if (from.hasAttribute("viewBox") && handed !== ROOT) zoom *= Math.max(this.largestUse, amount(from, "width"), amount(from, "height")) / measureOf(from);
    this.zoom.set(from, zoom);
    if (from.localName === "filter" && from.getAttribute("filterUnits") !== "userSpaceOnUse" && ["x", "y", "width", "height"].some((name) => !(amount(from, name) <= MOST_FIELD))) throw new Refused();
  }

  /** What `href` names: a part of this drawing, or a photo written into it. Nothing outside is ever loaded, so it is left out. */
  private link(from: Element, to: Element, value: string, names: Named[]): number {
    const address = value.replace(/[\t\n\r]/g, "").trim();

    if (/^data:/i.test(address)) {
      const photo = address.replace(/\s+/g, "");
      if (from.localName !== "image" || !PHOTO.test(photo)) throw new Refused();
      to.setAttribute("href", photo);

      return photoPoints(photo) / POINTS_PER_WORK;
    }
    const part = this.part(address);
    if (part && from.localName !== "image") {
      to.setAttribute("href", `#${this.newId(part)}`);
      names.push({ part, each: false, corners: false });
    }

    return 0;
  }

  private part(address: string): Element | undefined {
    if (!address.startsWith("#")) return undefined;
    let id = address.slice(1);
    try { id = decodeURIComponent(id); } catch { throw new Refused(); }

    return this.ids.get(id);
  }

  private newId(part: Element): string {
    const id = this.newIds.get(part) ?? `p${this.newIds.size}`;
    this.newIds.set(part, id);

    return id;
  }

  /** A value with nothing in it that isn't known, its parts by their new names. */
  private checked(from: Element, name: string, value: string, names: Named[]): string {
    if (!VALUE.test(value)) throw new Refused();
    // Lines are the longest there is, and have only numbers.
    if (name === "d" || name === "points") {
      if (/[^\s\d.,+\-eEa-zA-Z]/.test(value)) throw new Refused();
      return value;
    }
    const own = OWN_ONLY.test(name);
    if (value.includes("(") && value.length > MOST_CALLS_LENGTH) throw new Refused();
    const rest = !value.includes("(") ? value : value.replace(NAMED, (_, inside: string) => {
      const said = inside.trim(), quoted = /^["']/.test(said) && said.at(-1) === said[0];
      const part = this.part((quoted ? said.slice(1, -1) : said).replace(/[\t\n\r]/g, "").trim());
      // One that isn't there: nothing is drawn with it.
      if (!part) return "url(#none)";
      names.push({ part, each: !own, corners: name === "marker-mid" || name === "marker" });

      return `url(#${this.newId(part)})`;
    });

    if (/url\((?!#(?:p\d+|none)\))/i.test(rest)) throw new Refused();
    for (const { call } of callsIn(rest)) if (!CALLS.test(call)) throw new Refused();
    // Said for each element alone, or none: no handing down, and no blurs or shapes said in words.
    if (own && !/^\s*(?:none|url\(#(?:p\d+|none)\))\s*$/i.test(rest)) throw new Refused();
    if (name === "stroke-dasharray") this.dashes(from, rest);
    if (name === "font-family") {
      for (const font of rest.split(",", MOST_FONTS + 1)) this.fonts.add(font.trim().toLowerCase());
      if (this.fonts.size > MOST_FONTS) throw new Refused();
    }
    if (name === "font-size") this.largestLetter = Math.max(this.largestLetter, sizeOf(rest, NaN));
    if (name === "vector-effect" && !/^\s*none\s*$/i.test(rest)) this.fixedLines.add(from);
    if (name === "opacity" && from.children.length > 0) names.push({ part: LAYER, each: false, corners: false });
    if (name === "mix-blend-mode" && !NOTHING_SAID.test(rest)) names.push({ part: LAYER, each: false, corners: false });

    return rest;
  }

  private isDashed(element: Element) {
    return this.dashedUse || this.dashed.has(element);
  }

  private dashes(from: Element, value: string) {
    if (/^(?:none|0)?$/i.test(value.trim())) return;
    const each = value.split(/[\s,]+/).filter(Boolean);
    // Each one plain number: some browsers read two where they stand without a space, as in ".5.5".
    if (!each.every((one) => ONE_DASH.test(one))) throw new Refused();
    const sum = each.reduce((all, one) => all + Math.abs(parseFloat(one)), 0);
    if (!(sum > 0)) return;
    this.shortestDash = Math.min(this.shortestDash, sum);
    this.dashed.add(from);
    // A text is counted with all that is in it.
    for (let around: Element | null = from; around?.localName === "tspan"; around = around.parentElement) if (around.parentElement) this.dashed.add(around.parentElement);
  }

  /** What it takes to draw an element with all it holds and names. */
  private cost(element: Element): Cost {
    const before = this.known.get(element);

    if (before === BUSY) throw new Refused();
    if (before) return before;
    if (element === LAYER) return { elements: 0, work: WORK.layer, steps: 0, reach: 0 };
    this.known.set(element, BUSY);
    const sum: Cost = { elements: 1, work: this.own.get(element) ?? 0, steps: element.localName === "filter" ? stepsOf(element) : 0, reach: this.reach.get(element) ?? 0 };
    const add = (cost: Cost, times: number) => {
      sum.elements += cost.elements * times;
      sum.work += cost.work * times;
      sum.steps += cost.steps * times;
      sum.reach = Math.max(sum.reach, cost.reach);
    };

    if (element.localName === "stop") sum.work = WORK.stop;
    // Dashes are drawn one by one, however short they are.
    if (this.isDashed(element)) sum.work += (lengthOf(element, this.largestLetter, this.widest) / this.shortestDash) * WORK.dash;
    for (const child of element.children) if (this.own.has(child)) add(this.cost(child), 1);
    const names = this.names.get(element) ?? [];
    for (const { part, each } of names) if (!each) add(this.cost(part), 1);
    const inside = sum.elements;
    for (const { part, each, corners } of names) if (each) add(this.cost(part), inside * (corners ? Math.max(1, this.corners) : 1));
    // Colours that run into each other take only their stops.
    if (element.localName.endsWith("Gradient")) sum.elements = 0;
    sum.reach *= this.zoom.get(element) ?? 1;
    this.known.set(element, sum);

    return sum;
  }
}

const ROOT: readonly Named[] = [];
const BUSY: Cost = { elements: 0, work: 0, steps: 0, reach: 0 };
/** Stands for a picture of its own that a group is drawn on first. */
const LAYER = {} as Element;

/** The style sheets of a drawing, as drawing programs write them: names of classes, parts and elements, nothing cleverer. */
class Sheet {
  private readonly rules = new Map<string, { rank: number; at: number; looks: [string, string][] }[]>();

  constructor(text: string) {
    if (text.length > MOST_SHEET) throw new Refused();
    const plain = withoutComments(text);
    if (/[\\!]/.test(plain)) throw new Refused();

    for (let at = nextLetter(plain, 0); at < plain.length; ) {
      if (plain[at] === "@") {
        // Fonts and other sheets aren't loaded, so naming them does nothing.
        NOT_LOADED.lastIndex = at;
        if (!NOT_LOADED.test(plain)) throw new Refused();
        at = nextLetter(plain, NOT_LOADED.lastIndex);
        continue;
      }
      const open = plain.indexOf("{", at), close = plain.indexOf("}", at);
      const body = plain.slice(open + 1, close);
      if (open < 0 || close < open || body.includes("{")) throw new Refused();
      this.add(plain.slice(at, open), declarations(body));
      at = nextLetter(plain, close + 1);
    }
  }

  private add(selectors: string, looks: [string, string][]) {
    for (const selector of selectors.split(",").map((each) => each.trim())) {
      const [, element = "", sign = "", name = ""] = /^([\w-]*|\*)(?:([.#])([\w-]+))?$/.exec(selector) ?? [];
      if (!element && !name) throw new Refused();
      if (name && element && element !== "*") throw new Refused();
      const key = name ? sign + name : element, all = this.rules.get(key) ?? [];
      all.push({ rank: sign === "#" ? 2 : sign === "." ? 1 : element === "*" ? -1 : 0, at: this.count++, looks });
      this.rules.set(key, all);
    }
  }

  private said = 0;
  private count = 0;

  /** What the sheets say of an element, the stronger rule last. */
  of(element: Element): Looks {
    const looks: Looks = new Map();
    if (this.rules.size === 0) return looks;
    const classes = new Set((element.getAttribute("class") ?? "").split(/\s+/)), id = element.getAttribute("id");
    const found = ["*", element.localName, ...[...classes].map((each) => `.${each}`), ...(id ? [`#${id}`] : [])].flatMap((key) => this.rules.get(key) ?? []);

    this.said += found.reduce((sum, each) => sum + 1 + each.looks.length, 0);
    if (this.said > MOST_SAID) throw new Refused();
    for (const { looks: each } of found.sort((a, b) => a.rank - b.rank || a.at - b.at)) for (const [name, value] of each) looks.set(name, value);

    return looks;
  }
}

const NOT_LOADED = /@(?:(?:import|charset)\s(?:"[^"]*"|'[^']*'|[^;"'{}])*;|font-face\s*\{[^{}]*\})/iy;

function nextLetter(text: string, from: number): number {
  let at = from;
  while (at < text.length && /\s/.test(text[at]!)) at++;

  return at;
}

function withoutComments(text: string): string {
  const kept: string[] = [];
  for (let at = 0; at < text.length; ) {
    const open = text.indexOf("/*", at), close = open < 0 ? text.length : text.indexOf("*/", open + 2);
    if (close < 0) throw new Refused();
    kept.push(text.slice(at, open < 0 ? text.length : open));
    at = close + 2;
  }

  return kept.join(" ").replaceAll("<!--", " ").replaceAll("-->", " ");
}

function declarations(text: string): [string, string][] {
  if (/\/\*|[\\!]/.test(text)) throw new Refused();

  return (text.match(/(?:"[^"]*"|'[^']*'|[^;"'])+/g) ?? []).flatMap((each): [string, string][] => {
    const at = each.indexOf(":");

    if (at < 0) {
      if (each.trim()) throw new Refused();
      return [];
    }

    return [[each.slice(0, at).trim().toLowerCase(), each.slice(at + 1).trim()]];
  });
}

const ONE_DASH = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px)?$/i;
const UNITS: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/** A size in the measure of the drawing; percents are parts of `whole`. NaN where it is said in letters or can't be read. */
function sizeOf(value: string, whole: number): number {
  const [, digits = "", unit = ""] = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(px|pt|pc|mm|cm|in|%)?$/i.exec(value.trim()) ?? [];

  return Math.abs(parseFloat(digits)) * (unit === "%" ? whole / 100 : (UNITS[unit.toLowerCase()] ?? NaN));
}

const number = (element: Element, name: string, whole: number) => sizeOf(element.getAttribute(name) ?? "0", whole);

/** A size an element says of itself, its percents as parts of one; 0 where it says none. */
function amount(element: Element, name: string): number {
  const value = element.getAttribute(name) ?? "";
  return Math.abs(parseFloat(value) || 0) / (value.trim().endsWith("%") ? 100 : 1);
}

/** How large a drawing is in its own measure. */
function measureOf(element: Element): number {
  const [, , width = 0, height = 0] = (element.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const size = element.hasAttribute("viewBox") ? Math.min(width, height) : Math.max(amount(element, "width"), amount(element, "height")) || 100;
  if (!(size > 0)) throw new Refused();

  return size;
}

/** What makes a place of its own for what is in it, which percents there are parts of. */
const PLACE_SIDES: Record<string, string[]> = { svg: ["width", "height"], symbol: ["width", "height"], use: ["width", "height"], marker: ["markerWidth", "markerHeight"] };

/** The longest side any place in a drawing can have; NaN where one can't be known. */
function widestOf(elements: Element[], measure: number): number {
  let widest = Math.max(300, measure), larger = 1;

  for (const element of elements) {
    const inside = (element.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).slice(2, 4);
    const own = (PLACE_SIDES[element.localName] ?? []).flatMap((name) => element.getAttribute(name) ?? []);
    for (const side of [...inside, ...own]) {
      // Places in percent stand inside one another, each a part of the one around it.
      if (side.trim().endsWith("%")) larger *= Math.max(1, sizeOf(side, 1));
      else if (side.trim() !== "auto") widest = Math.max(widest, sizeOf(side, 1));
    }
  }

  return widest * larger;
}

const hrefOf = (element: Element) => (element.getAttribute("href") ?? element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "").trim();

function reachOf(name: string, value: string, measure: number): number {
  const numbers = (value.match(NUMBER) ?? []).map(Number);
  // In small letters a line goes on from where it is. Following it takes time, so only where it might go far.
  const goesOn = name === "d" && /[a-df-z]/.test(value);
  const most = numbers.reduce((all, each) => (goesOn ? all + each : Math.max(all, each)), 0);

  return goesOn && most > measure ? lineReach(value) : most;
}

/** How many numbers each kind of step in a line has. */
const NUMBERS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const STEP = /[\s,]*([a-z])/iy;
const VALUE_HERE = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy;
/** The two yes or no of an arc may stand without a space. */
const YES_NO = /[\s,]*([01])/y;

/** How far a line goes from the corner of its measure; Infinity where it can't be followed. */
function lineReach(d: string): number {
  let at = 0, kind = "", x = 0, y = 0, startX = 0, startY = 0, reach = 0;
  const next = (what: RegExp) => {
    what.lastIndex = at;
    const found = what.exec(d)?.[1];
    if (found !== undefined) at = what.lastIndex;

    return found;
  };

  while (at < d.length) {
    const step = next(STEP);
    if (step) kind = step;
    else if (!d.slice(at, at + 1_000).trim()) break;
    const low = kind.toLowerCase(), goesOn = low === kind, count = NUMBERS[low];
    if (count === undefined || (!step && count === 0)) return Infinity;
    if (count === 0) { x = startX; y = startY; continue; }
    const values: number[] = [];
    for (let index = 0; index < count; index++) {
      const value = Number(next(low === "a" && (index === 3 || index === 4) ? YES_NO : VALUE_HERE));
      if (Number.isNaN(value)) return Infinity;
      values.push(value);
    }
    const [fromX, fromY] = goesOn ? [x, y] : [0, 0];
    if (low === "h") x = fromX + values[0]!;
    else if (low === "v") y = fromY + values[0]!;
    else {
      for (let index = low === "a" ? 5 : 0; index < count; index += 2) {
        x = fromX + values[index]!;
        y = fromY + values[index + 1]!;
        reach = Math.max(reach, Math.abs(x), Math.abs(y));
      }
      if (low === "a") reach = Math.max(reach, Math.abs(values[0]!), Math.abs(values[1]!));
    }
    reach = Math.max(reach, Math.abs(x), Math.abs(y));
    if (low === "m") { startX = x; startY = y; kind = goesOn ? "l" : "L"; }
  }

  return reach;
}

/** Each name before a bracket, and what stands in it. Not by one expression: over a long value that takes the square of its length. */
function callsIn(value: string): { call: string; inside: string }[] {
  const parts = value.split("(");

  return parts.slice(1).map((after, at) => {
    const before = parts[at]!.trimEnd();
    let from = before.length;
    while (from > 0 && !/[\s,)]/.test(before[from - 1]!)) from--;

    return { call: before.slice(from), inside: after.split(")", 1)[0] ?? "" };
  });
}

/** How many times larger a transform makes things at most. */
function zoomOf(value: string): number {
  let zoom = 1;
  for (const { call, inside } of callsIn(value)) {
    const [a = 1, b = a, c = 0, d = 0] = (inside.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map((each) => Math.abs(Number(each)));
    if (/^scale$/i.test(call)) zoom *= Math.max(a, b);
    else if (/^matrix$/i.test(call)) zoom *= Math.max(a + c, b + d);
    else if (/^skew/i.test(call)) zoom *= 1 + Math.abs(Math.tan((a * Math.PI) / 180));
  }

  return zoom;
}

/** How many pictures a filter comes to: each step is made anew for every other one that names it. */
function stepsOf(filter: Element): number {
  const made = new Map<string, number>();
  let last = 0, all = 0;
  const input = (from: Element, name: string) => {
    const said = from.getAttribute(name)?.trim();
    if (said === undefined && name === "in2") return 0;
    if (said && GIVEN.has(said)) return 0;

    return (said ? made.get(said) : undefined) ?? last;
  };

  for (const step of filter.children) {
    if (!STEPS.has(step.localName)) continue;
    const from = step.localName === "feMerge" ? [...step.children].map((node) => input(node, "in")) : [input(step, "in"), input(step, "in2")];
    last = from.reduce((sum, each) => sum + each, 1);
    all = Math.max(all, last);
    const name = step.getAttribute("result")?.trim();
    if (name) made.set(name, last);
  }

  return all;
}

/** How long the lines of a shape are, in its own measure; NaN where that can't be known. Percents are parts of `whole`. Counted only for dashes. */
function lengthOf(element: Element, largestLetter: number, whole: number): number {
  const [n, sum] = [(name: string) => number(element, name, whole), (...names: string[]) => names.reduce((all, name) => all + number(element, name, whole), 0)];

  switch (element.localName) {
    case "path": return pathLength(element.getAttribute("d") ?? "");
    case "polyline":
    case "polygon": return pathLength(`M${element.getAttribute("points") ?? ""}z`);
    case "line": return sum("x1", "x2", "y1", "y2");
    case "rect": return 2 * sum("width", "height");
    case "circle": return 7 * n("r");
    case "ellipse": return 7 * sum("rx", "ry");
    // Around a letter it is about as long as ten times its height.
    case "text": return (element.textContent?.length ?? 0) * 10 * largestLetter;
    default: return 0;
  }
}

function pathLength(d: string): number {
  if (!d.trim()) return 0;
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", d);

  return path.getTotalLength();
}

/** How many points a photo inside a drawing has. One nobody can measure isn't let in. */
function photoPoints(photo: string) {
  const start = photo.indexOf(",") + 1;
  const letters = photo.slice(start, start + Math.ceil(IMAGE_DIMENSIONS_HEADER_BYTES / 3) * 4);
  const head = atob(letters.slice(0, letters.length - (letters.length % 4)));
  const size = readImageDimensions(Uint8Array.from(head, (letter) => letter.charCodeAt(0)));

  if (!size) throw new Refused();

  return size.width * size.height;
}
