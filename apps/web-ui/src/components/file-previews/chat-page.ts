import { scriptedPage } from "./scripted-page";

// What a web page gets in front of its own words when it runs under an answer: how tall and how wide it wants to be, an
// answer when it is asked whether it still runs, a press on a link to elsewhere said, as the frame can't follow it, and no
// caret in the page before the person is in it.

/** How tall the frame stands before the page has said its height. */
export const FIRST_HEIGHT = 420;

/**
 * The page's own height. Asked of a page that fills whatever it gets (min-height: 100vh), the browser only says the
 * frame's: then what stands in it is measured, and the frame may come down to that in the page's first moments.
 */
function measure(word: string): void {
	let said = "", first = 0, began = 0, across = 0, own = 0;
	// Many pages put the caret in their first field as they load. Here the person is in the message box: not before they
	// touched the page. (The app holds a page that goes around this to it: page-in-chat.tsx.)
	const focus = HTMLElement.prototype.focus;
	HTMLElement.prototype.focus = function (options?: FocusOptions) { if (navigator.userActivation?.hasBeenActive !== false) focus.call(this, options); };
	// The app gives the keyboard to a page that was pressed, and tells it by this word, which only stands in this script and
	// goes with it before the page's own scripts run. A press or key a script makes up is none.
	const app = parent;
	document.currentScript?.remove();
	for (const act of ["pointerdown", "pointerup", "keydown"]) addEventListener(act, (event) => { if (event.isTrusted) app.postMessage({ word, key: act === "keydown" }, "*"); }, true);
	// A page that starts itself again (location.reload) would find nothing: its frame reaches no address. The app starts it.
	addEventListener("pagehide", () => app.postMessage({ word, again: true }, "*"));
	const frame = (): number => document.documentElement.clientHeight;
	const holds = (): number => {
		let top = Infinity, bottom = 0, seen = 0;
		for (const part of document.body.querySelectorAll("*")) {
			if (++seen > 2000) return frame();
			if (/^(?:SCRIPT|STYLE|TEMPLATE|LINK|META)$/.test(part.tagName)) continue;
			// What a closed part holds has a size, though nobody sees it.
			if (part.checkVisibility?.() === false) continue;
			const box = part.getBoundingClientRect();
			if (box.width < 1 || box.height < 1) continue;
			if (box.height > frame() * 0.97 && !/^(?:CANVAS|IMG|VIDEO|svg|IFRAME)$/.test(part.tagName)) continue;
			top = Math.min(top, box.top + scrollY);
			bottom = Math.max(bottom, box.bottom + scrollY);
		}
		return bottom ? bottom + Math.min(Math.max(top, 0), 32) - Math.max(top - 32, 0) : frame();
	};
	const endsItself = (): number => { const { height } = document.documentElement.getBoundingClientRect(); return height < frame() ? height : 0; };
	// A page that centres all it has in the window's height pushes the first of it out over the top where that is too low, and
	// nobody can scroll there. Centred safely, it begins at the top then, and what is too much goes down.
	const fromTheTop = (): void => {
		for (const box of [document.body, ...document.body.children] as HTMLElement[]) {
			const look = getComputedStyle(box);
			if (!/flex|grid/.test(look.display)) continue;
			const top = box.getBoundingClientRect().top;
			if (![...box.children].some((part) => part.getBoundingClientRect().top < top - 1 && !/^(?:absolute|fixed)$/.test(getComputedStyle(part).position))) continue;
			for (const way of ["justify-content", "align-items", "align-content"]) if (look.getPropertyValue(way) === "center") box.style.setProperty(way, "safe center");
		}
	};
	const look = (): void => {
		const root = document.documentElement;
		if (!root || !document.body) return;
		// As wide as never before, by the window or as a page for a wide screen is drawn smaller: its height is looked for anew. A bar to scroll by is no such change.
		if (Math.abs(root.clientWidth - across) > 20) { across = root.clientWidth; first = frame(); began = performance.now(); }
		fromTheTop();
		let tall = root.scrollHeight;
		if (tall > frame()) own = tall;
		if (tall <= frame() && tall !== own && frame() === first && performance.now() - began < 1500) tall = Math.min(tall, Math.ceil(Math.max(holds(), endsItself())));
		const now = `${tall} ${root.scrollWidth}`;
		if (now === said) return;
		said = now;
		parent.postMessage({ pageTall: tall, pageWide: root.scrollWidth }, "*");
	};
	addEventListener("load", () => {
		look();
		const sizes = new ResizeObserver(look);
		sizes.observe(document.documentElement);
		sizes.observe(document.body);
		setTimeout(look, 250);
	});
	addEventListener("message", (event) => {
		if (event.source === parent && event.data === "there?") parent.postMessage({ pageHere: true }, "*");
	});
	addEventListener("click", (event) => {
		const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
		if (!link || link.getAttribute("href")!.startsWith("#") || link.protocol === "javascript:") return;
		event.preventDefault();
		parent.postMessage({ pageLink: true }, "*");
	});
}

export const chatPage = (html: string, word: string): string => scriptedPage(html, 0).replace("<!doctype html>", () => `<!doctype html><script>(${measure})("${word}")</script>`);

/**
 * How a page made by a room can stand in the chat. "runs": all it needs is in it. "asks": it takes tools from the
 * internet, so it waits for a press, as opening it beside the chat is one. "apart": it needs other files beside it,
 * which no frame has.
 */
export type InChat = "runs" | "asks" | "apart";
export function pageInChat(html: string): InChat {
	const page = new DOMParser().parseFromString(html, "text/html");
	const needs = [...page.querySelectorAll("script[src], link[rel~='stylesheet'][href]")].map((part) => (part.getAttribute("src") ?? part.getAttribute("href"))!.trim());
	const inner = [...page.querySelectorAll("script:not([src])")].map((part) => part.textContent ?? "").join("\n");
	if (needs.some((address) => address && !/^(?:https?:)?\/\/|^data:/i.test(address))) return "apart";
	// A font of a page's own choice is no reason to ask: without it the page has another.
	const tools = needs.filter((address) => !/^data:|^(?:https?:)?\/\/fonts\./i.test(address));
	return tools.length || /\bimport\b[^;\n]*["'`](?:https?:)?\/\//.test(inner) ? "asks" : "runs";
}
