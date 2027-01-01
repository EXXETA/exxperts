// Turns an HTML mail into the text a person would see: links kept, and what the
// mail hides left out. Text a person can't see is a common way to slip
// instructions past them to a model, so anything invisible never gets that far.
import { BLANKS_AT_END } from "./mail-text.mjs";

const LATIN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const ENTITIES = new Map(LATIN.map((name, index) => [name, String.fromCharCode(160 + index)]));
for (const [name, code] of Object.entries({
	amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, AMP: 38, LT: 60, GT: 62, QUOT: 34, Tab: 9, NewLine: 10, colon: 58, sol: 47, period: 46, comma: 44, excl: 33, quest: 63, lpar: 40, rpar: 41, commat: 64, num: 35, equals: 61, lowbar: 95,
	OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Zcaron: 381, zcaron: 382, Yuml: 376, fnof: 402, circ: 710, tilde: 732,
	ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240, prime: 8242, lsaquo: 8249, rsaquo: 8250, euro: 8364, trade: 8482, larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, rArr: 8658, minus: 8722, infin: 8734, asymp: 8776, ne: 8800, le: 8804, ge: 8805, check: 10003, star: 9734, hearts: 9829,
	Alpha: 913, Beta: 914, Gamma: 915, Delta: 916, Omega: 937, alpha: 945, beta: 946, gamma: 947, delta: 948, epsilon: 949, lambda: 955, mu: 956, pi: 960, sigma: 963, omega: 969,
})) ENTITIES.set(name, String.fromCodePoint(code));
// The numbers 128 to 159 mean Windows-1252 characters in HTML, whatever the mail's character set.
const WINDOWS = new TextDecoder("windows-1252");

export function decodeEntities(text) {
	return text.replace(/&(?:#x([0-9a-f]{1,8})|#(\d{1,8})|([a-z][a-z0-9]{1,30}));?/gi, (whole, hex, decimal, name) => {
		if (name) return ENTITIES.get(name) ?? whole;
		const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10);
		if (code >= 128 && code < 160) return WINDOWS.decode(Uint8Array.of(code));
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
	});
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Of these a browser shows words that aren't read here. */
const DRAWN = new Set(["svg", "math", "select", "option", "object", "map"]);
const NOT_DRAWN = new Set(["head", "title", "template", "datalist", "audio", "video", "canvas", "iframe"]);
const SILENT = new Set([...DRAWN, ...NOT_DRAWN]);
/** Elements whose content isn't markup: it ends only at their own end tag. */
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "noembed", "noframes"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "center", "dd", "div", "dl", "dt", "fieldset", "figure", "figcaption", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tbody", "thead", "tfoot", "tr", "ul"]);
const SPACED = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre"]);
/** What a start tag closes when it is still open, up to the element in `within`. */
const CLOSES = {
	li: { ends: ["li"], within: ["ul", "ol"] },
	td: { ends: ["td", "th"], within: ["tr", "table"] },
	th: { ends: ["td", "th"], within: ["tr", "table"] },
	tr: { ends: ["tr"], within: ["table"] },
	thead: { ends: ["thead", "tbody", "tfoot"], within: ["table"] },
	tbody: { ends: ["thead", "tbody", "tfoot"], within: ["table"] },
	tfoot: { ends: ["thead", "tbody", "tfoot"], within: ["table"] },
	dt: { ends: ["dt", "dd"], within: ["dl"] },
	dd: { ends: ["dt", "dd"], within: ["dl"] },
};

/** Comments, addresses and texts in quotes: what stands in them is no style. One that never closes goes on to the end, a text to the end of its line. */
const NO_STYLE = /\/\*[\s\S]*?(?:\*\/|$)|\burl\(\s*(?![\s"'])(?:[^)\\]|\\[\s\S])*(?:\)|\\?$)|"(?:[^"\\\n]|\\[\s\S])*(?:"|(?=\n)|\\?$)|'(?:[^'\\\n]|\\[\s\S])*(?:'|(?=\n)|\\?$)/gi;
const withoutTexts = (css) => css.replace(NO_STYLE, (found) => (found.startsWith("/*") ? "" : /^url/i.test(found) ? "url()" : '""'));

/** Any letter may be written by its number in a style: "dis\70 lay" is display. */
const BY_NUMBER = /\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi;
const unescaped = (text) => text.replace(BY_NUMBER, (_, code, letter) => letter ?? (Number.parseInt(code, 16) <= 0x10ffff ? String.fromCodePoint(Number.parseInt(code, 16)) : ""));

/** Up to the next ";" that stands in no brackets: a picture inside a mail is "url(data:image/png;base64,...)". */
const DECLARATION = /(?:[^;(]+|\((?:[^()]+|\([^()]*\))*\)?)+/g;

function parseDeclarations(text) {
	const found = [];
	for (const [part] of withoutTexts(text).matchAll(DECLARATION)) {
		const colon = part.indexOf(":");
		if (colon < 1) continue;
		let value = unescaped(part.slice(colon + 1)).trim().toLowerCase();
		// A sum of one part is that part.
		value = value.replace(/^calc\(([^()*/]*)\)/, "$1").trim();
		const important = /!\s*important$/.test(value);
		if (important) value = value.replace(/!\s*important$/, "").trimEnd();
		const name = unescaped(part.slice(0, colon)).trim().toLowerCase();
		if (HIDING.test(name)) found.push({ name, value, important, taken: takes(name, value) });
	}
	return found;
}

/** Only these can hide text. */
const HIDING = /^(display|visibility|opacity|font|font-size|height|max-height|width|max-width|overflow|overflow-x|overflow-y|color|background|background-color|text-indent|left|top|right|margin-left|margin-top|clip|clip-path|transform|translate|scale|zoom|filter|inset|position|min-height|min-width|padding(?:-\w+)*|mso-hide|line-height|-webkit-text-fill-color|content-visibility)$/;

/** A tag or a star, then classes and ids. Other alphabets have names too. */
const STEP = /^(\*|[a-z][\w-]*)?((?:[.#](?!-?\d)(?:[\w-]|[^\0-\x7f])+)*)$/i;
/** What else a step may say that every browser knows: a list with something it doesn't know counts for nothing. */
const KNOWN = /::?(?:hover|active|focus|link|visited|before|after|first-line|first-letter|first-child|last-child|only-child|first-of-type|last-of-type|empty|root|checked|disabled|enabled|target|(?:not|nth-child|nth-last-child|nth-of-type)\([^()]*\))(?![\w(-])|\[[\w-]+\s*(?:[~|^$*]?=\s*(?:""|[\w-]+)\s*i?\s*)?\]/gi;
/** Said of a moment, or of something beside the words. */
const PASSING = /:(?:hover|active|focus|visited|target|checked|disabled)|:(?:before|after|first-l)|::/i;

/** `loose`: only what its last step says is known, and it may be for far fewer; undefined for one that is for nothing here. */
function parseSelector(written) {
	// A point or a colon in a name, as in ".p-1\\.5", is set aside, so that it ends nothing.
	const text = written.replace(BY_NUMBER, (one) => unescaped(one).replace(/[^\w\x80-\u{10ffff}-]/u, (sign) => String.fromCharCode(ASIDE + sign.charCodeAt(0)))).trim().replace(/\s+/g, " ");
	const pieces = text.split(/( ?> ?| )/);
	const parts = pieces.filter((_, at) => at % 2 === 0).map((step) => step && STEP.exec(step));
	const loose = parts.some((part) => !part);
	if (loose) {
		if (PASSING.test(text)) return undefined;
		const last = STEP.exec(text.replace(KNOWN, "").split(/[ >+~]+/).at(-1));
		if (!last) return undefined;
		return { steps: [stepOf(last)], weight: 900, loose };
	}
	// Nothing stands around the whole page: "* html" was a way to speak to one old browser alone.
	if (parts.some((part, index) => index && part[1]?.toLowerCase() === "html")) return undefined;
	return weighed(parts.map((part, index) => ({ ...stepOf(part), child: index > 0 && pieces[index * 2 - 1].includes(">") })));
}

const ASIDE = 0xe000;
const back = (name) => name?.replace(/[\ue000-\ue07f]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - ASIDE));
const stepOf = ([, tag, names]) => ({
	tag: tag === "*" ? undefined : tag?.toLowerCase(),
	classes: [...new Set([...names.matchAll(/\.([^.#]+)/g)].map((match) => back(match[1])))],
	id: back(/#([^.#]+)/.exec(names)?.[1]),
});
const weighed = (steps) => ({ steps, weight: steps.reduce((sum, step) => sum + (step.id ? 100 : 0) + step.classes.length * 10 + (step.tag ? 1 : 0), 0) });

/** What shows words again that another rule hides. */
const shows = ({ name, value }) => (name === "display" ? value !== "none" : name === "visibility" ? value === "visible" : name === "content-visibility" ? value !== "hidden" : name === "opacity" ? !(Number.parseFloat(value) < 0.05)
	: name === "font-size" || /^(?:max-)?(?:height|width)$/.test(name) ? !(pixels(value) <= 1.5) : /^overflow/.test(name) && value === "visible");

const MOST_RULES = 1500;
/** So many looks at a rule are allowed in one mail, several times what the largest newsletter needs. One made to need more would take minutes. */
const MOST_LOOKS = 15_000_000;

/** The style sheets in a mail. One that never closes goes on to the end. */
function styleSheets(html) {
	const found = [];
	const start = /<style\b/gi, end = /<\/style\s*>/gi;
	while (start.exec(html)) {
		const from = html.indexOf(">", start.lastIndex) + 1;
		if (!from) break;
		end.lastIndex = from;
		const close = end.exec(html);
		found.push(html.slice(from, close?.index));
		if (!close) break;
		start.lastIndex = end.lastIndex;
	}
	return found;
}

/** The selectors of one rule: what stands between its commas, those in brackets aside. */
function partsOf(head) {
	const parts = [];
	let depth = 0, from = 0;
	for (const { 0: sign, index } of head.matchAll(/[(),]/g)) {
		if (sign === "(") depth += 1;
		else if (sign === ")") depth = Math.max(0, depth - 1);
		else if (!depth) {
			parts.push(head.slice(from, index));
			from = index + 1;
		}
	}
	return [...parts, head.slice(from)];
}

function parseStyleSheet(css, rules) {
	const text = withoutTexts(css).replace(/<!--|-->/g, "");
	let at = 0;
	let around = 0; // open @media whose rules count
	let perhaps = 0; // from which of them on nobody here knows whether they do
	let elsewhere = 0; // and from which on they count on some screens alone
	let over = 0; // the next closing bracket, -1 for none
	while (at < text.length && rules.length < MOST_RULES) {
		const open = text.indexOf("{", at);
		if (around) {
			if (over >= 0 && over < at) over = text.indexOf("}", at);
			if (over >= 0 && (over < open || open < 0)) {
				around -= 1;
				if (around < perhaps) perhaps = 0;
				if (around < elsewhere) elsewhere = 0;
				at = over + 1;
				continue;
			}
		}
		if (open < 0) return;
		const before = text.slice(at, open).split(";"), head = before.pop().replace(/\s+/g, " ").trim();
		// A ";" too many belongs to what comes after it, which then is nothing.
		const stray = before.some((one) => !one.trim().startsWith("@"));
		const named = stray ? "" : unescaped(head);
		if (/^@media\s+(only\s+)?(all|screen)\s*$/i.test(named)) {
			around += 1;
			at = open + 1;
			continue;
		}
		// A rule with a condition is for phones or dark mode: the text it hides is seen elsewhere, and what it shows is seen there.
		const some = /^@media\b(?!\s+(?:only\s+)?(?:print|speech)\b[^,]*$)/i.test(named);
		if (some || /^@(?:supports|layer|container)\b/i.test(named)) {
			around += 1;
			if (some) elsewhere ||= around;
			else perhaps ||= around;
			at = open + 1;
			continue;
		}
		let depth = 1;
		let end = open + 1;
		for (; end < text.length && depth; end += 1) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
		const inside = text.slice(open + 1, depth ? end : end - 1);
		at = end;
		if (stray || named.startsWith("@")) continue;
		// Of one name the last counts, so a rule holds no more of them than there are names.
		const last = new Map();
		for (const one of parseDeclarations(inside)) {
			const key = `${one.name} ${one.important}`;
			if (last.has(key) && !one.taken) continue;
			last.delete(key);
			last.set(key, one);
		}
		const declarations = [...last.values()];
		if (!declarations.length) continue;
		const list = partsOf(head);
		// One that no browser knows makes the whole list count for nothing.
		const unsure = perhaps > 0 || /[^\w\s.#>+~*,\x80-\u{10ffff}-]|[.#]-?\d/u.test(head.replace(BY_NUMBER, "x").replace(KNOWN, "")) || list.some((one) => /^\s*(?:$|[>+~])|[>+~]\s*(?:$|[>+~])|::?(?:before|after|first-l\w+|placeholder|selection|marker|-[\w-]+)\s*[^:\s)]/.test(one.trim()));
		for (const one of list) {
			const selector = parseSelector(one);
			const counting = selector?.loose || elsewhere ? declarations.filter(shows) : declarations;
			if (selector && counting.length && rules.length < MOST_RULES) rules.push({ ...selector, declarations: counting, unsure: unsure || elsewhere > 0 || selector.loose, order: rules.length });
		}
	}
}

const fits = (step, element) => (!step.tag || step.tag === element.tag) && (!step.id || step.id === element.id) && step.classes.every((name) => element.classes.has(name));

/** `cost.looks` goes up by about the work it was: a quarter for each element around this one, the most for one with many classes. */
function matches({ steps }, element, cost) {
	let step = steps.length - 1;
	cost.looks += 1 + steps[step].classes.length / 4;
	if (!fits(steps[step], element)) return false;
	// Steps joined by ">" have to stand right in each other. Wherever such a row is found first is the best place for it.
	const row = (last) => {
		let node = last, at = step;
		while (steps[at].child) {
			node = node.up;
			at -= 1;
			cost.looks += (1 + steps[at].classes.length) / 4;
			if (!node || !fits(steps[at], node)) return undefined;
		}
		step = at - 1;
		return node;
	};
	let found = row(element);
	while (found && step >= 0) {
		let node = found.up;
		for (found = undefined; node && !found; node = node.up) {
			cost.looks += (1 + steps[step].classes.length) / 4;
			if (fits(steps[step], node)) found = row(node);
		}
	}
	return Boolean(found);
}

const COLOR_NAMES = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32".split(" ");
const NAMED_COLORS = new Map([["canvas", "ffffff"], ["field", "ffffff"], ["canvastext", "000000"], ["fieldtext", "000000"], ...COLOR_NAMES.flatMap((name, index) => (index % 2 ? [] : [[name, COLOR_NAMES[index + 1]]]))]);
const A_NAMED_COLOR = new RegExp(String.raw`(?<!\S)(?:${[...NAMED_COLORS.keys()].join("|")})(?!\S)`);

/** The red, green and blue of a color given by its hue in degrees, and its strength and light from 0 to 1. */
const fromHue = (hue, strength, light) => [0, 8, 4].map((from) => {
	const at = (((from + hue / 30) % 12) + 12) % 12;
	return 255 * (light - strength * Math.min(light, 1 - light) * Math.max(-1, Math.min(at - 3, 9 - at, 1)));
});

/** The same for hwb(): how much white and how much black is in it, of 100. */
const fromWhite = (hue, white, black) => fromHue(hue, 1, 0.5).map((one) => (white + black >= 100 ? 255 * (white / (white + black)) : (one * (100 - white - black) + 255 * white) / 100));

/** `alpha` is how solid it is; `clear` for one nobody sees, `unknown` where a color is meant that can't be told here, undefined for none. */
function readColor(value) {
	const text = value.trim();
	if (text === "transparent") return { clear: true };
	const hex = /#([0-9a-f]{3,8})\b/.exec(text)?.[1];
	if (hex) {
		const wide = hex.length < 6 ? [...hex].map((digit) => digit + digit).join("") : hex;
		if (wide.length === 8 && Number.parseInt(wide.slice(6), 16) < 13) return { clear: true };
		return { rgb: [0, 2, 4].map((from) => Number.parseInt(wide.slice(from, from + 2), 16)), alpha: wide.length === 8 ? Number.parseInt(wide.slice(6), 16) / 255 : 1 };
	}
	const [, way, inside] = /\b(rgba?|hsla?|hwb|(?:ok)?(?:lab|lch))\(([^()]*)\)/.exec(text) ?? [];
	const parts = inside?.split(/[\s,/]+/).filter(Boolean);
	if (parts?.length >= 3) {
		const alpha = parts.length > 3 ? Math.min(1, parts[3].endsWith("%") ? Number.parseFloat(parts[3]) / 100 : Number(parts[3])) : 1;
		if (alpha < 0.05) return { clear: true };
		const rgb = way.startsWith("rgb") ? parts.slice(0, 3).map((part) => (part.endsWith("%") ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part)))
			: way.startsWith("hsl") ? fromHue(Number.parseFloat(parts[0]) * ({ turn: 360, rad: 180 / Math.PI, grad: 0.9 }[/[a-z]+$/.exec(parts[0])?.[0]] ?? 1), ...parts.slice(1, 3).map((part) => Math.min(1, Math.max(0, Number.parseFloat(part) / 100))))
			: way === "hwb" ? fromWhite(...parts.slice(0, 3).map(Number.parseFloat))
			: undefined;
		if (rgb) return rgb.every(Number.isFinite) && Number.isFinite(alpha) ? { rgb: rgb.map((one) => Math.min(255, Math.max(0, one))), alpha } : { unknown: true };
		// Of the others only white and black are told: the light of them says so.
		const light = Number.parseFloat(parts[0]) / (way.startsWith("ok") && !parts[0].endsWith("%") ? 1 : 100);
		return light >= 0.98 || light <= 0.02 ? { rgb: light >= 0.98 ? [255, 255, 255] : [0, 0, 0], alpha } : { unknown: true };
	}
	const name = A_NAMED_COLOR.exec(text)?.[0];
	if (name) return readColor(`#${NAMED_COLORS.get(name)}`);
	// A function that isn't a picture.
	return /^(?!url\(|[\w-]*gradient\()[\w-]+\(/.test(text) ? { unknown: true } : undefined;
}

/** A color in an attribute, as bgcolor="003366": there every text is one, read by the old rule of all browsers. */
function readOldColor(value) {
	const text = value?.trim().toLowerCase();
	if (!text || text === "transparent") return undefined;
	if (NAMED_COLORS.has(text)) return readColor(`#${NAMED_COLORS.get(text)}`);
	if (/^#[0-9a-f]{3}$/.test(text)) return readColor(text);
	let digits = text.replace(/[\u{10000}-\u{10ffff}]/gu, "00").slice(0, 128).replace(/^#/, "").replace(/[^0-9a-f]/g, "0");
	digits = digits.padEnd(Math.max(3, Math.ceil(digits.length / 3) * 3), "0");
	const long = digits.length / 3;
	let parts = [0, 1, 2].map((at) => digits.slice(at * long, (at + 1) * long).slice(-8));
	while (parts[0].length > 2 && parts.every((part) => part.startsWith("0"))) parts = parts.map((part) => part.slice(1));
	return { rgb: parts.map((part) => Number.parseInt(part.slice(0, 2), 16)), alpha: 1 };
}

const near = (one, other) => one && other && one.every((value, index) => Math.abs(value - other[index]) <= 6);
/** A length in pixels, near enough to tell nothing from something; undefined for one that depends on its surroundings. */
function pixels(value) {
	const match = /^(-?[\d.]+)\s*(px|pt|em|rem|ex|%|cm|mm|in|vw|vh)?$/.exec(value ?? "");
	if (!match) return undefined;
	const number = Number.parseFloat(match[1]);
	return number * ({ em: 16, rem: 16, ex: 8, cm: 38, mm: 3.8, in: 96, pt: 1.33, vw: 10, vh: 8, "%": 0.16 }[match[2]] ?? 1);
}

/** What stands in brackets is not looked at: "calc(1px + (2px))" is "calc()". One that never closes stays, and no browser takes it. */
function withEmptyBrackets(value) {
	let out = "", depth = 0;
	for (const [piece] of value.matchAll(/[()]|[^()]+/g)) {
		if (piece === ")" && --depth < 0) return value;
		if (depth === 0) out += piece;
		if (piece === "(") depth += 1;
	}
	return depth ? value : out;
}
const UNIT = "(?:%|px|p[tc]|r?em|r?ex|r?ch|r?lh|r?ic|r?cap|cm|mm|q|in|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))";
const LENGTH = `(?:[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?${UNIT}|[+-]?0+(?:\\.0+)?|(?:calc|min|max|clamp|env|var)\\(\\)|auto|none|normal|(?:min|max|fit)-content|-webkit-fill-available)`;
const whole = (pattern) => new RegExp(`^(?:${pattern}|inherit|initial|unset|revert|revert-layer|var\\(\\))$`);
const SHARE = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?%?|(?:calc|min|max|clamp)\\(\\)";
const [ONE_LENGTH, LENGTHS, COLOR] = [whole(LENGTH), whole(`${LENGTH}(?:\\s+${LENGTH}){0,3}`), whole("currentcolor|transparent|canvas(?:text)?|field(?:text)?|button(?:face|text)|graytext|linktext|#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\\(\\)")];
/** What a browser takes for each; any other value it passes over, and the one before it stays. */
const TAKEN = {
	display: whole("none|contents|block|inline|inline-block|flow|flow-root|list-item|run-in|flex|inline-flex|grid|inline-grid|inline-table|table(?:-(?:row|cell|column|caption|row-group|header-group|footer-group|column-group))?|ruby(?:-\\w+)*|-webkit-(?:inline-)?(?:box|flex)|(?:block|inline)\\s+(?:flow|flow-root|table|flex|grid|ruby)|(?:flow|flow-root|table|flex|grid|ruby)\\s+(?:block|inline)"),
	visibility: whole("visible|hidden|collapse"), "content-visibility": whole("visible|hidden|auto"), opacity: whole(SHARE), zoom: whole(`normal|reset|document|${SHARE}`), scale: whole(`none|(?:${SHARE})(?:\\s+(?:${SHARE})){0,2}`),
	"font-size": whole(`${LENGTH}|(?:xx?-)?small|small|medium|large|(?:xx?x?-)?large|smaller|larger`), "text-indent": ONE_LENGTH, inset: LENGTHS, translate: LENGTHS,
	overflow: whole("(?:visible|hidden|clip|scroll|auto|overlay)(?:\\s+(?:visible|hidden|clip|scroll|auto))?"),
	transform: whole("none|(?:(?:matrix|translate|scale|rotate|skew|perspective)[xyz3d]*\\(\\)\\s*)+"),
	filter: whole("none|(?:(?:blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|opacity|saturate|sepia|url)\\(\\)\\s*)+"),
	clip: whole("auto|rect\\(\\)"), "clip-path": whole("none|(?:inset|circle|ellipse|polygon|path|rect|xywh|url)\\(\\)|(?:border|padding|content|margin|fill|stroke|view)-box"),
	font: new RegExp(String.raw`^(?:inherit|initial|unset|revert|revert-layer|caption|icon|menu|message-box|small-caption|status-bar|var\(\)|(?:.*\s)?(?:(?:(?:\d+(?:\.\d+)?|\.\d+)${UNIT}|0)(?:\s*\/\s*[\w.%]+)?|(?:xx?-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*[\w.%]+)?\s+\S.*)$`),
};
for (const name of ["width", "height", "max-width", "max-height", "min-width", "min-height", "left", "top", "right", "margin-left", "margin-top"]) TAKEN[name] = ONE_LENGTH;
for (const name of ["overflow-x", "overflow-y"]) TAKEN[name] = whole("visible|hidden|clip|scroll|auto|overlay");
const BEHIND = /^(?:|none|repeat|repeat-[xy]|no-repeat|space|round|scroll|fixed|local|left|right|top|bottom|center|cover|contain|(?:border|padding|content)-box|text)$/;
/** All parts of a background have to be known, or none of it counts. */
const takesBehind = (value) => value.replace(/[\w-]+\(\)/g, " ").split(/[\s,/]+/).every((part) => BEHIND.test(part) || NAMED_COLORS.has(part) || COLOR.test(part) || ONE_LENGTH.test(part));
const takes = (name, written) => {
	const value = withEmptyBrackets(written);
	// Nobody writes one this long.
	if (value.length > 300) return false;
	if (name === "background") return takesBehind(value);
	return /^(?:color|background-color|-webkit-text-fill-color)$/.test(name) ? NAMED_COLORS.has(value) || COLOR.test(value) : (TAKEN[name]?.test(value) ?? true);
};

/** What a person sees of a color that lets through a part of what lies under it; undefined where that isn't known. */
const laidOver = ({ rgb, alpha }, under) => (alpha >= 1 ? rgb : under && rgb.map((one, index) => one * alpha + under[index] * (1 - alpha)));

/**
 * A style's color, else the one of the attribute. One without its "#" counts in some mail programs and is nothing in the
 * others, where the attribute goes on counting: it is told as `maybe`.
 */
function colorIn(written, attribute) {
	if (written === undefined) return { color: attribute };
	return /^(?:[0-9a-f]{3}){1,2}$/.test(written) ? { color: attribute, maybe: readColor(`#${written}`) } : { color: readColor(written) };
}

/** Beside the page and the table, only these take a color or a picture behind them from an attribute, and only inside a table. */
const TABLE_PARTS = new Set(["thead", "tbody", "tfoot", "tr", "td", "th"]);

/** What may stand between a table and its cells; a form there holds nothing. */
const TABLE_ROWS = new Set(["thead", "tbody", "tfoot", "tr", "form"]);
const IN_TABLE = new Set([...TABLE_PARTS, "caption", "colgroup", "col", "form"]);

/** What counts of the styles for one element, by the order in which they win. */
function winning(applied) {
	const style = {};
	for (const one of applied) {
		if (style[one.name] !== undefined && !one.taken) continue;
		style[one.name] = one.value;
		if (one.name === "font") style["font-size"] = FONT_SIZE.exec(one.value)?.[1] ?? "";
		if (one.name === "background") style["background-color"] = one.value;
	}
	return style;
}
const FONT_SIZE = new RegExp(String.raw`(?:^|\s)((?:\d+(?:\.\d+)?|\.\d+)${UNIT}|0(?:\.0+)?|(?:xx?-)?(?:small|large)|medium)(?=\s|\/)`);

/** Blocks that are as small as they say. A cell of a table grows with its words. */
const KEEPS_SIZE = new Set([...BLOCK].filter((tag) => !/^t(?:able|body|head|foot|r)$/.test(tag)));

/**
 * Whether these styles let an element be seen. `gone` and `clipped` are sure. Where it only looks so (moved far away,
 * shrunk, cut off), `perhapsGone` says it: a browser draws some of those words after all.
 */
function shape(style, element, attributes, parent) {
	const size = (name) => pixels(style[name]);
	const cuts = /hidden|clip/.test(`${style.overflow ?? ""} ${style["overflow-x"] ?? ""} ${style["overflow-y"] ?? ""}`);
	const small = ["height", "max-height", "width", "max-width"].some((name) => size(name) !== undefined && size(name) <= 1);
	// What is around the words, or a least size, makes room for them.
	const kept = KEEPS_SIZE.has(element.tag) && /^(?:|block|flow-root|list-item)$/.test(style.display ?? "") && !Object.keys(style).some((name) => /^(?:padding|min-)/.test(name) && size(name) !== 0);
	const away = ["left", "top", "right", "margin-left", "margin-top", "text-indent"].some((name) => size(name) !== undefined && size(name) <= -500)
		|| (`${style.inset ?? ""} ${style.translate ?? ""} ${/translate[xy3d]*\(([^()]*)\)/.exec(style.transform ?? "")?.[1] ?? ""}`.match(/-[\d.]+[a-z%]+/g) ?? []).some((length) => pixels(length) <= -500);
	const shrunk = [style.scale, style.zoom, /scale[xy3d]*\(([^(),]*)/.exec(style.transform ?? "")?.[1]].some((value) => value !== undefined && Number.parseFloat(value) / (value.trim().endsWith("%") ? 100 : 1) < 0.05);
	const now = { ...parent };
	now.gone ||= style.display === "none" || ("hidden" in attributes && style.display === undefined) || (style.opacity !== undefined && Number.parseFloat(style.opacity) / (style.opacity.endsWith("%") ? 100 : 1) < 0.05);
	now.perhapsGone ||= element.tag === "noscript" || style["content-visibility"] === "hidden" || style["mso-hide"] === "all" || (cuts && small && !kept) || size("max-height") === 0 || size("max-width") === 0 || away || shrunk
		|| /inset\((100|50)%|rect\((0|1px)[\s,p]|circle\(0[^\d.]/.test(`${style["clip-path"] ?? ""} ${style.clip ?? ""}`)
		|| /opacity\((0?\.0\d*|0)%?\)/.test(style.filter ?? "");
	now.clipped ||= cuts && small && kept;
	// Lifted off the page, it isn't cut off by what lies around it.
	if (parent.clipped && /absolute|fixed/.test(style.position ?? "")) Object.assign(now, { clipped: false, perhapsGone: true });
	if (/^(?:visible|hidden|collapse|initial)$/.test(style.visibility ?? "")) now.invisible = style.visibility === "hidden" || style.visibility === "collapse";
	if (style["font-size"]) {
		const own = style["font-size"];
		const relative = /^[\d.]+(em|%)$/.test(own) ? Number.parseFloat(own) / (own.endsWith("%") ? 100 : 1) * parent.fontSize : /^(?:xx?x?-)?(?:small|large)$|^medium$/.test(own) ? 13 : pixels(own);
		if (relative !== undefined) now.fontSize = relative;
		// A size without its unit counts in some mail programs and not in others.
		if (parent.fontSize <= 1.5 && Number(own) > 1.5) now.perhapsGone = true;
	} else if (element.tag === "font" && attributes.size === "0") now.fontSize = 0;
	return now;
}
const shown = (state) => !state.gone && !state.clipped && !state.invisible && state.fontSize > 1.5;

/** Works out what one element looks like from its own styles and from what it inherits. */
function look(element, attributes, stack, rules, parent, cost) {
	const applied = [];
	for (const rule of rules) if (matches(rule, element, cost)) for (const one of rule.declarations) applied.push({ ...one, weight: rule.weight, order: rule.order, unsure: rule.unsure });
	// A long value is read letter by letter, again for each element it is for.
	for (const { value } of applied) cost.looks += 1 + value.length / 10;
	if (attributes.style) for (const one of parseDeclarations(attributes.style)) applied.push({ ...one, weight: 1000, order: 0 });
	applied.sort((a, b) => Number(a.important) - Number(b.important) || a.weight - b.weight || a.order - b.order);
	const sure = applied.filter((one) => !one.unsure), style = winning(sure);
	let now = shape(style, element, attributes, parent);
	if (sure.length < applied.length) {
		// Seen only with the rules nobody knows to count here, or only without them.
		const other = shape(winning(applied), element, attributes, parent);
		if (shown(now) !== shown(other)) now = { ...(shown(now) ? now : other), perhapsGone: true };
		else now.perhapsGone ||= other.perhapsGone;
	}
	// Written after other things, a body speaks for the page and not for what lies on it by now.
	const again = element.tag === "body" && stack.some((one) => one.tag !== "html");
	const inAttribute = element.tag === "body" || element.tag === "table" || TABLE_PARTS.has(element.tag);
	const behind = colorIn(style["background-color"], inAttribute ? readOldColor(attributes.bgcolor) : undefined);
	const background = again && parent.ownBackground ? undefined : behind.color;
	if (background?.rgb) {
		now.background = laidOver(background, parent.background);
		if (background.alpha >= 1) now.unknownBackground = false;
	} else if (background?.unknown) now.unknownBackground = true;
	// A picture behind the text can make white on white readable, and what it looks like isn't known here.
	const picture = !(again && parent.ownBackground) && (/url\(|gradient/.test(`${style.background ?? ""}`) || (inAttribute && attributes.background));
	if (picture) now.background = undefined;
	if (background || behind.maybe) now.maybeBackground = behind.maybe;
	if (element.tag !== "body" && (background?.rgb || background?.unknown || picture)) now.ownBackground = true;
	// The color letters are filled with goes down to all words in it, whatever color they have themselves.
	const filled = style["-webkit-text-fill-color"];
	if (filled !== undefined && !/^(?:inherit|unset|revert|revert-layer)$/.test(filled)) now.filled = !/^(?:currentcolor|initial)$/.test(filled);
	if (now.filled && (parent.filled && filled === undefined)) return now;
	const written = now.filled ? filled : style.color;
	const { color, maybe } = colorIn(written, element.tag === "font" ? readOldColor(attributes.color)
		: element.tag === "body" ? readOldColor(attributes.text)
		: element.tag === "a" && attributes.href !== undefined ? { rgb: [0, 0, 238], alpha: 1 } : undefined);
	if (again && parent.ownColor) return now;
	if (color && !color.unknown) now.color = color;
	if (color && element.tag !== "body") now.ownColor = true;
	if (color || maybe) now.maybeColor = maybe;
	// Hardly a mail mixes its colors; a variable is what many a newsletter has for its ordinary text.
	if (color) now.unknownColor = Boolean(color.unknown) && !/^var\(/.test(written);
	return now;
}

const bleached = (state) => state.color?.rgb && near(laidOver(state.color, state.background), state.background);
/** Hidden in the mail programs that take a color without its "#". */
const perhapsBleached = (state) => (state.maybeColor && near(state.maybeColor.rgb, state.maybeBackground?.rgb ?? state.background)) || (state.maybeBackground && near((state.maybeColor ?? state.color)?.rgb, state.maybeBackground.rgb));
const seen = (state) => shown(state) && !state.perhapsGone && !state.color?.clear && !state.unknownColor && !bleached(state) && !perhapsBleached(state);
/** Left out, and that is said: every word that only its color hides, or that isn't surely hidden. A color can be read wrongly here, and a word a person sees must not go without a word. */
const doubtful = (state) => shown(state) && !seen(state);

// Of blanks only these five count in a tag: a hard one is a letter of a name.
const BLANK = /[ \t\r\n\f/]*/y, NAME = /[^ \t\r\n\f/>][^ \t\r\n\f/>=]*/y, VALUE = /[ \t\r\n\f]*=[ \t\r\n\f]*(?:"([^"]*)("?)|'([^']*)('?)|([^ \t\r\n\f>]*))/y;
/**
 * The attributes of the tag that is open at `at`, and where it ends, read as a
 * browser does: a quote opens a value only after "=", and one too many is part
 * of a name. A value that never ends swallows the rest of the mail, as it does
 * in a mail program: nobody sees that text.
 */
function readTag(html, at) {
	const attributes = {};
	const next = (pattern) => {
		pattern.lastIndex = at;
		const match = pattern.exec(html);
		if (match) at = pattern.lastIndex;
		return match;
	};
	for (;;) {
		next(BLANK);
		if (at >= html.length || html[at] === ">") return { attributes, end: at };
		const name = next(NAME)[0].toLowerCase();
		const value = next(VALUE);
		if (value && (value[2] === "" || value[4] === "")) return { attributes, end: html.length };
		if (!(name in attributes)) attributes[name] = decodeEntities(value?.[1] ?? value?.[3] ?? value?.[5] ?? "");
	}
}

/** A comment ends at "-->"; "<!-->" is a whole one. */
const COMMENT = /<!--(?:-?>|[\s\S]*?--!?>)/y;

const elementOf = (tag, attributes, up) => ({ tag, id: attributes.id, classes: classesOf(attributes), up });
const classesOf = (attributes) => new Set((attributes.class ?? "").split(/\s+/).filter(Boolean));

/** Whether an element starts the mail this one answers, as the common mail programs mark it. */
const startsQuote = (element) => element.tag === "blockquote" || [...element.classes].some((name) => /^(gmail_quote|gmail_attr|gmail_extra|moz-cite-prefix|yahoo_quoted|protonmail_quote|tutanota_quote)$/.test(name)) || /^(divRplyFwdMsg|appendonsend|isForwardContent|mail-editor-reference-message-container)$/.test(element.id ?? "");
const endsMail = (element) => /^(divRplyFwdMsg|appendonsend|mail-editor-reference-message-container)$/.test(element.id ?? "");

/**
 * The visible text of an HTML mail. `leftOut`: words that may be seen or not
 * aren't in it; `cut`: only the beginning is.
 */
export function readHtml(html, { quotes = true, links = true } = {}) {
	const rules = [];
	for (const css of styleSheets(html)) parseStyleSheet(css, rules);
	const page = { tag: "html", classes: new Set() }, body = { tag: "body", classes: new Set(), up: page };
	const root = { gone: false, clipped: false, perhapsGone: false, invisible: false, fontSize: 16, color: { rgb: [0, 0, 0], alpha: 1 }, background: [255, 255, 255] };
	const stack = [];
	const out = []; // in pieces: as one text it was copied whole at each of a mail's many links
	let wanted = 0; // line breaks owed before the next text
	let space = false;
	let depth = 0; // of quoting
	let over = false;
	let cut = false;
	let leftOut = false;
	let inForm = false;
	let tangled = false; // links in links: what lies in what is only guessed from there on
	const cost = { looks: 0 };
	const said = { body: new Set(), html: new Set() };
	const state = () => stack.at(-1)?.state ?? root;
	/** The same for what isn't a part of a table: straight inside one, beside its cells, a browser puts it before the table. */
	const besideCells = () => {
		const at = stack.findLastIndex((one) => !TABLE_ROWS.has(one.tag) && one.tag !== "body");
		if (stack[at]?.tag !== "table") return state();
		return stack[at - 1]?.state ?? root;
	};
	/** What an element stands in as a browser has it: the page and its body are always there, and so are the parts of a table nobody writes. */
	const around = (tag) => {
		const above = (at) => (stack[at] ? (stack[at].node === page ? body : stack[at].node) : body);
		const at = IN_TABLE.has(tag) ? stack.findLastIndex((one) => one.tag !== "form") : stack.findLastIndex((one) => !TABLE_ROWS.has(one.tag));
		if (!IN_TABLE.has(tag)) return stack[at]?.tag === "table" && at < stack.length ? above(at - 1) : above(stack.length - 1);
		let node = above(at);
		const inside = (part) => { node = { tag: part, classes: new Set(), up: node }; };
		if (/^t[rdh]$/.test(tag) && node.tag === "table") inside("tbody");
		if (/^t[dh]$/.test(tag) && /^t(?:body|head|foot)$/.test(node.tag)) inside("tr");
		return node;
	};
	/** A link in a link ends the one around it, and what is still open in that goes on without it. What the link hid may be seen from here on. */
	const loosen = () => {
		const from = stack.findLastIndex((one) => one.tag === "a" || ["table", "td", "th", "caption", "object"].includes(one.tag));
		if (stack[from]?.tag !== "a") return;
		tangled = true;
		if (shown(state()) || !shown(stack[from - 1]?.state ?? root)) return;
		for (const one of stack.slice(from)) if (!shown(one.state)) one.state = { ...one.state, gone: false, clipped: false, invisible: false, fontSize: Math.max(one.state.fontSize, 16), perhapsGone: true };
	};
	const lineBreak = (count) => {
		wanted = Math.max(wanted, count);
		space = false;
	};
	const put = (text) => {
		if (wanted && out.length) out.push("\n".repeat(wanted));
		if (wanted || !out.length) {
			if (depth) out.push("> ".repeat(depth));
		} else if (space) out.push(" ");
		wanted = 0;
		space = false;
		out.push(text);
	};
	const silent = (of = SILENT) => stack.some((one) => of.has(one.tag) || one.skipped);
	/** Notes words that are left out, where a person may well see them. */
	const doubt = (raw) => {
		if (!leftOut && /[\p{L}\p{N}]/u.test(decodeEntities(raw)) && !silent(NOT_DRAWN)) leftOut = true;
	};
	const write = (raw) => {
		if (over) return;
		const now = besideCells();
		if (!seen(now)) {
			if (tangled || doubtful(now)) doubt(raw);
			return;
		}
		if (silent()) return doubt(raw);
		const text = decodeEntities(raw);
		if (stack.some((one) => one.tag === "pre")) {
			const lines = text.replace(/\r\n?/g, "\n").split("\n");
			lines.forEach((line, index) => {
				if (index) lineBreak(wanted + 1);
				if (line) put(line);
			});
			return;
		}
		const words = text.replace(/[ \t\r\n\f\u00a0]+/g, " ");
		if (words.startsWith(" ") && out.length && !wanted) space = true;
		const trimmed = words.trim();
		if (!trimmed) return;
		put(trimmed);
		space = words.endsWith(" ");
	};
	const close = (from) => {
		while (stack.length > from) {
			const element = stack.pop();
			if (element.tag === "a" && element.href && links && !over && !element.skipped && seen(element.state)) {
				const label = out.slice(element.start).join("").trim();
				const bare = (text) => text.replace(/^(https?:\/\/|mailto:|tel:)/i, "").replace(/\/$/, "").toLowerCase();
				if (label && bare(label) !== bare(element.href)) out.push(` (${element.href})`);
				else if (!label && element.picture) put(`[picture: ${element.picture}] (${element.href})`);
			}
			if (BLOCK.has(element.tag)) lineBreak(SPACED.has(element.tag) ? 2 : 1);
			if (element.quoted) depth -= 1;
		}
	};
	let at = 0;
	while (at < html.length && !over) {
		const open = html.indexOf("<", at);
		if (open < 0) break;
		if (open > at) write(html.slice(at, open));
		if (html.startsWith("<!--", open)) {
			COMMENT.lastIndex = open;
			COMMENT.exec(html);
			at = COMMENT.lastIndex || html.length;
			continue;
		}
		const named = /^<(\/?)([a-z][^\s/>]{0,60})/i.exec(html.slice(open, open + 64));
		if (!named && !/^<[!?/]/.test(html.slice(open, open + 2))) {
			write("<");
			at = open + 1;
			continue;
		}
		if (!named) {
			at = html.indexOf(">", open + 2) + 1 || html.length;
			continue;
		}
		const { attributes, end } = readTag(html, open + named[0].length);
		at = end + 1;
		const tag = named[2].toLowerCase();
		// These end nothing: a browser goes on in the page, inside whatever is still open.
		if (named[1] && (tag === "body" || tag === "html")) continue;
		if (named[1]) {
			if (tag === "form") inForm = false;
			let found = stack.length - 1;
			// Nothing that is ended inside a cell ends what lies around it, and no part of a table one of the table around.
			const ends = tag === "table" ? [] : TABLE_PARTS.has(tag) || tag === "caption" ? ["table"] : ["table", "caption", "td", "th"];
			while (found >= 0 && stack[found].tag !== tag) found = ends.includes(stack[found].tag) ? -1 : found - 1;
			if (found >= 0) close(found);
			else if (tag === "p") lineBreak(2);
			continue;
		}
		if (RAW.has(tag)) {
			const closer = new RegExp(`</${tag}\\s*>`, "gi");
			closer.lastIndex = at;
			const from = at;
			at = closer.exec(html) ? closer.lastIndex : html.length;
			// A field of a form shows its words, though maybe not all of them.
			if ((tag === "textarea" || tag === "xmp") && cost.looks <= MOST_LOOKS && shown(look(elementOf(tag, attributes, around(tag)), attributes, stack, rules, state(), cost))) doubt(html.slice(from, at).replace(/<\/\w+\s*>$/, ""));
			continue;
		}
		// No real mail is nested this deep, and one made to be would take minutes to read.
		if (stack.length > 400 || cost.looks > MOST_LOOKS) {
			over = true;
			cut = true;
			break;
		}
		if (tag === "body" || tag === "html") {
			// Both are written once around everything; a second one only adds the attributes the first doesn't have.
			for (const name of Object.keys(attributes)) if (said[tag].has(name) || (name !== "style" && said[tag].has("style"))) delete attributes[name]; else said[tag].add(name);
			// What it adds to a hidden one may show it.
			if (stack.some((one) => one.tag === tag && !shown(one.state))) leftOut = true;
			// Named in a style, it is the one around everything, wherever it was written.
			const node = tag === "html" ? page : body;
			node.id ??= attributes.id;
			for (const name of classesOf(attributes)) node.classes.add(name);
			stack.push({ tag, classes: node.classes, id: node.id, up: node.up, node, state: look(node, attributes, stack, rules, state(), cost) });
			continue;
		}
		// A form in a form is nothing to a browser.
		if (tag === "form") {
			if (inForm) continue;
			inForm = true;
		}
		if (tag === "a") loosen();
		if (BLOCK.has(tag)) {
			const open = stack.findLastIndex((one) => one.tag === "p");
			if (open >= 0 && !stack.slice(open).some((one) => ["table", "td", "th", "caption", "object", "button"].includes(one.tag))) close(open);
		}
		if (tag === "table") {
			// A table straight inside another, outside its cells, ends that one.
			const outer = stack.findLastIndex((one) => ["table", "td", "th", "caption"].includes(one.tag));
			if (stack[outer]?.tag === "table") close(outer);
		}
		const inTable = stack.some((one) => one.tag === "table");
		if (TABLE_PARTS.has(tag) && inTable) {
			// What was put before the table ends where its next part begins.
			const part = stack.findLastIndex((one) => one.tag === "table" || one.tag === "caption" || TABLE_PARTS.has(one.tag));
			if (part >= 0 && !["td", "th", "caption"].includes(stack[part].tag) && stack.slice(part + 1).some((one) => one.tag !== "form")) close(part + 1);
		}
		const closing = CLOSES[tag];
		if (closing) {
			for (let above = stack.length - 1; above >= 0 && !closing.within.includes(stack[above].tag); above -= 1) {
				if (closing.ends.includes(stack[above].tag)) {
					close(above);
					break;
				}
			}
		}
		// Outside a table its parts are nothing to a browser.
		if (TABLE_PARTS.has(tag) && !inTable) {
			if (BLOCK.has(tag)) lineBreak(1);
			else if (out.length && !wanted) space = true;
			continue;
		}
		const element = elementOf(tag, attributes, around(tag));
		element.node = element;
		const now = look(element, attributes, stack, rules, IN_TABLE.has(tag) ? state() : besideCells(), cost);
		if (tag === "br") {
			if (seen(now)) lineBreak(Math.min(wanted + 1, 2));
			continue;
		}
		if (tag === "hr") {
			if (seen(now) && !over) {
				lineBreak(1);
				put("---");
				lineBreak(1);
			}
			continue;
		}
		if (tag === "img") {
			const link = stack.findLast((one) => one.tag === "a");
			if (link && attributes.alt?.trim() && seen(now)) link.picture = attributes.alt.replace(/\s+/g, " ").trim().slice(0, 100);
			continue;
		}
		if (VOID.has(tag)) continue;
		if (!quotes && endsMail(element)) {
			over = true;
			break;
		}
		element.state = now;
		element.skipped = !quotes && startsQuote(element);
		if (BLOCK.has(tag)) lineBreak(SPACED.has(tag) ? 2 : 1);
		if (tag === "blockquote" && quotes) {
			element.quoted = true;
			depth += 1;
		}
		if ((tag === "td" || tag === "th") && out.length && !wanted) space = true;
		stack.push(element);
		if (tag === "li" && seen(now) && !stack.some((one) => one.skipped)) {
			put("- ");
			space = false;
		}
		if (tag === "a") {
			const href = attributes.href?.trim().replace(/[\u0000-\u0020]+/g, "") ?? "";
			element.href = /^(https?:\/\/|mailto:|tel:)/i.test(href) ? href : "";
			element.start = out.length;
		}
	}
	if (!over && at < html.length) write(html.slice(at));
	close(0);
	return { text: out.join("").replace(BLANKS_AT_END, "\n").replace(/^- \n+/gm, "- ").trim(), leftOut, cut };
}

export const htmlToText = (html, how) => readHtml(html, how).text;

const ONLY_ITS_BEGINNING = "[This mail is far longer than this. Only its beginning can be read here.]";
/** What the reader of the text has to know about words that aren't in it. */
export const saidOf = ({ leftOut, cut }) => [
	...(leftOut ? ["[Words that may be hidden from the person are left out here. They can see in their own mail program whether there is more.]"] : []),
	...(cut ? [ONLY_ITS_BEGINNING] : []),
];
