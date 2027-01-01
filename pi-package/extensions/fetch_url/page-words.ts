import { createRequire } from "node:module";
import { Readability } from "@mozilla/readability";
import { NodeHtmlMarkdown } from "node-html-markdown";
import { markdownOf } from "./page-markdown.js";

/**
 * What a web page says, as Markdown. Runs in a thread of its own (page-reader.ts), since a long page takes seconds.
 */

export interface ExtractedContent {
	/** The links to the same site, for a page of few words. */
	links?: Array<{ name: string; address: string }>;
	/** It has a form to fill in, more than a box to search with. */
	form?: true;
	/** The names of what that form asks for, and of what a page of few words has to press or choose in. */
	fields?: string[];
	toPress?: string[];
	title?: string;
	markdown: string;
	textLength: number;
	/** What stands beside the main text and isn't in it: a price, a date, opening hours. */
	beside?: string;
}

// Cookie/consent banners (OneTrust and friends) and modal overlays are often
// scored by Readability as the "main content", so a fetch can return cookie
// legalese instead of the article. Remove them — plus non-content tags — before
// extraction. Errs toward removing consent chrome, not article text.
const BOILERPLATE_SELECTOR = [
	'[id*="onetrust" i]',
	'[class*="onetrust" i]',
	'[id*="cookie" i]',
	'[class*="cookie" i]',
	'[id*="consent" i]',
	'[class*="consent" i]',
	'[id*="gdpr" i]',
	'[class*="gdpr" i]',
	'[aria-label*="cookie" i]',
	'[aria-label*="consent" i]',
	'[role="dialog"]',
	'[aria-modal="true"]',
].join(",");
const DIALOG = "[role=dialog], [aria-modal=true]";
const MAIN_TEXT = "main, article, [role=main]";
/** A link that is pressed as a banner's button is. */
const CONSENTS = /^\s*(?:accept|agree|allow|ok(?:ay)?|got it|i (?:accept|agree|understand)|reject|decline|manage|akzeptieren|zustimmen|einverstanden|ablehnen|alle akzeptieren|accepter|tout accepter|refuser|aceptar|rechazar|accett[ao]|rifiuta)(?!\p{L})[^\n]{0,30}$/iu;
/** What holds the page's own text is no banner, whatever it is called: a recipe filed under "cookies", a body marked "cookies-not-set". Nor is a part of that text with nothing to press, such as a policy's section on cookies. */
function ownText(el: Element): boolean {
	if (el.matches("html, body")) return true;
	if (el.closest(DIALOG) !== null) return false;
	if (el.matches("main, article")) return true;
	const presses = el.querySelector("button, [role=button], input") !== null || Array.from(el.querySelectorAll("a")).some((link) => CONSENTS.test(link.textContent ?? ""));
	return el.querySelector(MAIN_TEXT) !== null || (!presses && (el.closest(MAIN_TEXT) !== null || el.querySelector("h1") !== null));
}
const NOISE_TAGS = ["script", "style", "noscript", "iframe", "svg", "template"];

function stripBoilerplate(doc: Document): void {
	try {
		for (const el of Array.from(doc.querySelectorAll(BOILERPLATE_SELECTOR))) if (el.isConnected && !ownText(el)) el.remove();
	} catch {
		// A malformed selector engine state shouldn't abort extraction.
	}
	for (const tag of NOISE_TAGS) {
		for (const el of Array.from(doc.getElementsByTagName(tag))) el.remove();
	}
}

// jsdom opens about 1,100 files when it loads, so it is loaded on the first
// page parsed, not at every server start.
let jsdomModule: typeof import("jsdom") | null = null;
function loadJsdom(): typeof import("jsdom") {
	jsdomModule ??= createRequire(import.meta.url)("jsdom") as typeof import("jsdom");
	return jsdomModule;
}

const LINKS_LISTED = 25;

/**
 * A page's links to its own site, by name. Its menu is no part of what it says
 * and is left out of that, so a small AI that was at the right site guessed the
 * next address, and read "not found".
 */
function linksOf(doc: Document): Array<{ name: string; address: string }> {
	const here = new URL(doc.location.href);
	const found = new Map<string, string>();
	for (const link of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		if (found.size >= LINKS_LISTED) break;
		const name = (link.textContent?.trim() || link.getAttribute("aria-label") || "").replace(/\s+/g, " ").replace(/[[\]]/g, "").trim();
		if (!name || name.length > 60) continue;
		try {
			const to = new URL(link.href);
			to.hash = "";
			if (!/^https?:$/.test(to.protocol) || to.host !== here.host || to.href.length > 200 || (to.pathname === here.pathname && to.search === here.search) || found.has(to.href)) continue;
			found.set(to.href, name);
		} catch {
			// Not an address.
		}
	}
	return [...found].map(([address, name]) => ({ name, address }));
}

/** Menus and what is the same on each page of a site. */
const AROUND_SELECTOR = "nav, [role=navigation], [role=search], [role=menu], footer, [role=contentinfo], [role=banner], body > header, [hidden], [aria-hidden=true], button, select, dialog";
const FIELDS = "select, textarea, input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=number], input[type=date], input[type=time], input[type=radio], input[type=checkbox], [role=combobox]";
/** A page that says no more than this may keep what it is asked for behind its menus and buttons. */
const FEW_WORDS = 1_000;
const NAMES_LISTED = 8;

/** What a page has to fill in and to press. Its text says nothing of either, so an AI that only read it took a price behind a menu for one that isn't there. */
function controlsOf(doc: Document): { form: boolean; fields: string[]; toPress: string[] } {
	const around = "nav, footer, [role=navigation], [role=search], [role=banner], [role=contentinfo], body > header, [hidden], [aria-hidden=true], dialog, [role=dialog]";
	const clean = (words: string | null | undefined): string => (words ?? "").replace(/[\s"<>`]+/g, " ").trim();
	const nameOf = (each: Element): string => {
		const labelled = each.getAttribute("aria-labelledby");
		const label = each.id ? [...doc.querySelectorAll("label")].find((one) => one.getAttribute("for") === each.id) : undefined;
		const wraps = each.closest("label")?.cloneNode(true) as Element | undefined;
		for (const inner of wraps?.querySelectorAll("select, textarea, button") ?? []) inner.remove();
		return [each.getAttribute("aria-label"), labelled ? doc.getElementById(labelled)?.textContent : "", label?.textContent, wraps?.textContent, each.getAttribute("placeholder"), each.getAttribute("name")].map(clean).find(Boolean) ?? "";
	};
	const names = (all: string[]): string[] => [...new Set(all.filter((name) => name !== "" && name.length <= 40))].slice(0, NAMES_LISTED);
	const asks = (each: Element): boolean => each.closest(around) === null && each.getAttribute("type") !== "search";
	const forms = [...doc.querySelectorAll("form")].filter((each) => each.getAttribute("role") !== "search" && !each.querySelector("input[type=search], input[type=password]") && each.querySelectorAll(FIELDS).length >= 2);
	// Many a page draws its form without the element for it.
	const loose = [...doc.querySelectorAll(FIELDS)].filter((each) => asks(each) && each.closest("form") === null);
	const drawn = loose.length >= 2 && !doc.querySelector("input[type=password]") && [...doc.querySelectorAll("button, [role=button]")].some((each) => asks(each) && each.closest("form") === null);
	const fields = [...forms.flatMap((each) => [...each.querySelectorAll(FIELDS)]), ...(drawn ? loose : [])];
	const pressed = [...doc.querySelectorAll("button, [role=button], [role=tab], [role=combobox], [aria-haspopup], select")].filter((each) => asks(each) && !each.hasAttribute("disabled"));
	return {
		form: fields.length > 0,
		fields: names(fields.map(nameOf)),
		toPress: names(pressed.map((each) => (each.tagName === "SELECT" ? nameOf(each) || clean(each.querySelector("option")?.textContent) : clean(each.getAttribute("aria-label")) || clean(each.textContent)))),
	};
}

/** An article shorter than this, with this share of the page or less, is one entry of a list and not what the page says. */
const ENTRY_CHARS = 1_500;
const ENTRY_SHARE = 0.4;
const BESIDE_CHARS = 1_500;
const BESIDE_LINES = 25;
/** The words of a piece of Markdown, without its marks, pictures and addresses. */
const plainOf = (markdown: string): string => markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[\s>#*+|-]+(?=\s)/gm, "").replace(/[*`|\\]+/g, " ").replace(/\s+/g, " ").trim();
/** Compared without spaces: a word and the link after it may be glued in one and not in the other. */
const glued = (words: string): string => words.replace(/\s+/g, "").toLowerCase();

/**
 * The page without its menus, as Markdown, and the short lines of it the article lacks. Readability keeps the longest text and
 * drops the box beside it, which on a page about a product or a place holds the answer: what it costs, when it was made, when it
 * is open. Lines with a number come first where not all fit.
 */
function besideArticle(doc: Document, article: string): { whole: string; beside: string } {
	const page = doc.cloneNode(true) as Document;
	if (!page.body) return { whole: "", beside: "" };
	for (const each of Array.from(page.querySelectorAll(AROUND_SELECTOR))) each.remove();
	// The box may stand outside the page's main part too.
	const everything = markdownOf(page.body);
	const main = page.querySelector("main, [role=main]");
	const whole = plainOf(article).length < ENTRY_CHARS && main ? markdownOf(main) : everything;
	let known = glued(plainOf(article));
	// Most lines of a page are the article's own: found here at once, not by reading the whole article for each.
	const own = new Set(article.split("\n").map((line) => glued(plainOf(line))));
	const lines: string[] = [];
	let headed = "";
	for (const line of everything.split("\n")) {
		const words = plainOf(line);
		// A checksum or a bare address is no answer to anything.
		if (words.length < 2 || words.length > 200 || own.has(glued(words)) || known.includes(glued(words)) || /\S{45}|^\S+\/\S+\/\S*$/.test(words)) continue;
		// A head such as "Released" goes with what stands under it; one with a number in it says something by itself.
		if ((/^#+ /.test(line) && !/\d/.test(words)) || (/:$/.test(words) && words.length < 40)) {
			headed = words.replace(/:$/, "");
			continue;
		}
		const link = /^[\s*+-]*\[[^\]]*\]\([^)]*\)\s*$/.test(line);
		// One link after another is a menu, or other things to read.
		if (link && !/\d/.test(words) && !headed) continue;
		lines.push(headed ? `${headed}: ${words}` : words);
		known += `\n${glued(words)}`;
		headed = "";
	}
	const kept = new Set<string>();
	let left = BESIDE_CHARS;
	for (const first of [true, false]) for (const line of lines) if (/\d/.test(line) === first && line.length + 3 <= left && kept.size < BESIDE_LINES) {
		kept.add(line);
		left -= line.length + 3;
	}
	return { whole, beside: lines.filter((line) => kept.has(line)).map((line) => `- ${line}`).join("\n") };
}

/** Finding the article takes longer than the whole rest on a page of more elements, which is a list or a register, and is read whole. */
const MOST_ELEMENTS = 50_000;

// Turn an HTML document into readable Markdown: isolate the main article with
// Readability, then convert that HTML to Markdown. Falls back to converting the
// whole <body> when Readability cannot find an article. Exported for testing.
export function extractReadable(html: string, url: string): ExtractedContent {
	// Outside the try: a missing jsdom must fail loudly, not degrade every page
	// to the bare conversion below.
	const { JSDOM } = loadJsdom();
	let doc: Document;
	try {
		doc = new JSDOM(html, { url }).window.document;
	} catch {
		// Malformed HTML — degrade to a bare Markdown conversion of the raw string.
		const md = NodeHtmlMarkdown.translate(html);
		return { markdown: md, textLength: md.replace(/\s+/g, "").length };
	}

	const documentTitle = doc.querySelector("title")?.textContent?.trim() || undefined;
	const links = linksOf(doc);
	const { form, fields, toPress } = controlsOf(doc);
	stripBoilerplate(doc);

	let articleBody: Element | null = null;
	let articleTitle: string | undefined;
	try {
		// Readability mutates the document, so parse a clone.
		const parsed = new Readability<Element>(doc.cloneNode(true) as Document, { serializer: (each) => each as Element, maxElemsToParse: MOST_ELEMENTS }).parse();
		if (parsed?.content && (parsed.textContent?.trim().length ?? 0) > 0) {
			articleBody = parsed.content;
			articleTitle = parsed.title?.trim() || undefined;
		}
	} catch {
		articleBody = null;
	}

	const source = articleBody ?? doc.body;
	let markdown = source ? markdownOf(source) : NodeHtmlMarkdown.translate(html).trim();
	let beside = "";
	if (articleBody !== null) {
		const around = besideArticle(doc, markdown);
		const [article, page] = [plainOf(markdown).length, plainOf(around.whole).length];
		if (article < ENTRY_CHARS && article < page * ENTRY_SHARE) markdown = around.whole;
		else beside = around.beside;
	}
	return {
		title: articleTitle || documentTitle,
		markdown,
		...(beside ? { beside } : {}),
		links,
		...(form ? { form: true as const, fields } : {}),
		...(toPress.length > 0 && markdown.length <= FEW_WORDS ? { toPress } : {}),
		textLength: markdown.replace(/\s+/g, "").length,
	};
}
