// How menus, windows, the sidebar and the panel beside the chat open and close. The timings are in styles/54-motion.css. Only transform and
// opacity move, but for the message box's width where a window has no room for the whole of it, and no click waits for a
// movement: the app is already where it goes, the picture follows.

import { WRITTEN_IN } from "./pressed-has-focus";

const MENUS = '[role="menu"], .model-pick-panel, .room-model-menu, .composer-context-popover, .rs-info-tip';
/** The dimmed page behind a window; the window is its first child. */
const WINDOWS = ".settings-dialog-backdrop, .room-settings-overlay, .checkpoint-preview-backdrop, .help-overlay, .skill-upload-overlay, .whats-new-backdrop";
/** Those, and the ones whose fade is in their stylesheet. */
const DIMMED = `${WINDOWS}, .finder-veil, .everyday-veil`;
/**
 * The windows that fade as they close: those with the app's own words only (Help, Shortcuts, What's new). Any other may
 * show what a person deletes or forgets (a room in its settings, a file in a confirm), whose
 * words must not come back for the fade once it went; those close at once.
 */
const FADES_CLOSED = ".help-overlay, .whats-new-backdrop";
/** What stands in a page, and so has a new place once the sidebar or the panel opens or closes. */
const PAGE_PARTS = ".topbar > .left, .topbar > .topbar-actions > :not(.side-button), .messages > :not(.transcript-turn), .transcript-turn > *, .above-composer-dock > *, .composer-layout, .landing > *";
/** What the panel beside the chat is drawn in, whatever it holds. */
const PANEL = ".workbench > :not(.main, .pane-resizer, .att-backdrop, [hidden], .is-closing)";

/** What opens and closes it: beside the chat it stands in the room's bar, with the panel open in the panel's head, at the same spot. */
const SIDE_BUTTON = ":is(.topbar, .workbench > .attachments-panel:not(.is-closing)) .side-button";

/** A timing from the stylesheet, or null where the person wants no movement. */
function timing(name: "menu" | "small" | "large"): { duration: number; easing: string } | null {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
	const css = getComputedStyle(document.documentElement), time = css.getPropertyValue(`--move-${name}`).trim();
	return { duration: parseFloat(time) * (time.endsWith("ms") ? 1 : 1000), easing: css.getPropertyValue("--move-ease") };
}

/** How far the parts of windows and of the panel are scrolled: a node taken out of the page loses it. */
const scrolled = new WeakMap<Element, number>();
function scrollAsBefore(left: Element): void {
	for (const part of left.querySelectorAll("*")) { const top = scrolled.get(part); if (top) part.scrollTop = top; }
}

/** Moves the mark of the picked one, its ::before, from where it stood on the last one. */
export function glideMark(from: HTMLElement, to: HTMLElement): void {
	const t = timing("large");
	if (t) to.animate([{ offset: 0, transform: `translateX(${from.offsetLeft - to.offsetLeft}px) scaleX(${from.offsetWidth / to.offsetWidth})` }], { ...t, pseudoElement: "::before" });
}

export function installOpenClose(): void {
	let byKey = false, pressed: Element | null = null, pressedOutside = false, justClosed = false;
	const openedAt = new WeakMap<Element, number>();

	// What a menu puts the keyboard on as it opens is only marked for someone at the keys (01-base.css, one menu).
	// Words typed into a field don't make one of a person who pressed the button that opened its window.
	const byPress = (on: boolean) => document.documentElement.toggleAttribute("data-by-press", on);
	window.addEventListener("keydown", (event) => {
		if (event.key === "Escape") return;
		byKey = true;
		if (event.key === "Tab" || !(event.target instanceof Element && event.target.matches(WRITTEN_IN))) byPress(false);
	}, true);
	window.addEventListener("pointerdown", (event) => {
		byKey = false;
		byPress(true);
		pressed = event.target instanceof Element ? event.target.closest("button, a, summary, [role]") : null;
		// Only a press on the dimmed page closes a window, and a menu open over the window, so after it in the page, takes that press for itself.
		const dimmed = event.target instanceof Element && event.target.matches(WINDOWS) ? event.target : null;
		pressedOutside = dimmed !== null && ![...document.querySelectorAll('[role="menu"], [role="listbox"]')].some((menu) => dimmed.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING);
	}, true);
	// A press that began inside (marking text) and ends outside arrives as a click on the dimmed page.
	window.addEventListener("click", (event) => {
		if (event.target instanceof Element && event.target.matches(WINDOWS) && !pressedOutside) event.stopPropagation();
	}, true);
	document.addEventListener("scroll", (event) => {
		if (event.target instanceof Element && event.target.closest(`${WINDOWS}, ${PANEL}`)) scrolled.set(event.target, event.target.scrollTop);
	}, { capture: true, passive: true });

	function growMenu(menu: HTMLElement): void {
		const t = timing("menu"), opener = menu.parentElement?.querySelector(':scope > [aria-expanded="true"]') ?? pressed;
		if (!t || byKey) return;
		if (opener) {
			const at = opener.getBoundingClientRect(), box = menu.getBoundingClientRect();
			menu.style.transformOrigin = `${at.x + at.width / 2 - box.x}px ${at.y + at.height / 2 - box.y}px`;
		}
		menu.animate([{ offset: 0, opacity: 0, scale: ".97" }], t);
	}

	function openWindow(page: HTMLElement): void {
		const t = timing("small");
		if (!t || byKey) return;
		openedAt.set(page, performance.now() + t.duration);
		page.animate([{ offset: 0, opacity: 0 }], t);
		page.firstElementChild?.animate([{ offset: 0, scale: ".98" }], t);
	}

	// React has closed it already: what fades is the picture it left, put back for a moment, dead to every click and key.
	function closeWindow(page: HTMLElement, parent: Node, before: Node | null): void {
		const t = timing("small");
		if (!t || !page.matches(FADES_CLOSED) || !parent.isConnected || (openedAt.get(page) ?? 0) > performance.now()) return;
		page.inert = true;
		page.classList.add("is-closing");
		for (const named of [page, ...page.querySelectorAll('[role$="dialog"]')]) for (const name of ["role", "aria-modal", "aria-label"]) named.removeAttribute(name);
		parent.insertBefore(page, before?.parentNode === parent ? before : null);
		scrollAsBefore(page);
		page.firstElementChild?.animate([{ offset: 1, scale: ".98" }], { ...t, fill: "forwards" });
		page.animate([{ offset: 1, opacity: 0 }], { ...t, fill: "forwards" }).onfinish = () => page.remove();
	}

	new MutationObserver((changes) => {
		const is = (node: Node, what: string): node is HTMLElement => node instanceof HTMLElement && node.matches(what) && !node.classList.contains("is-closing");
		const opened = changes.flatMap((change) => [...change.addedNodes]).filter((node) => node.isConnected);
		const closed = changes.flatMap((change) => [...change.removedNodes].map((node) => ({ node, change }))).filter(({ node }) => !node.isConnected && is(node, WINDOWS));
		const windows = opened.filter((node) => is(node, WINDOWS)) as HTMLElement[];
		if (changes.some((change) => [...change.removedNodes].some((node) => !node.isConnected && is(node, DIMMED)))) {
			justClosed = true;
			requestAnimationFrame(() => { justClosed = false; });
		}
		for (const node of opened) if (is(node, MENUS)) growMenu(node);
		// One window in place of another, before the page was drawn without either: it stays dimmed, so neither moves.
		const dimmed = opened.filter((node) => is(node, DIMMED)) as HTMLElement[];
		if (dimmed.length && justClosed) {
			for (const page of dimmed) for (const part of [page, page.firstElementChild]) for (const move of part?.getAnimations() ?? []) move.cancel();
			return;
		}
		windows.forEach(openWindow);
		for (const { node, change } of closed) closeWindow(node as HTMLElement, change.target, change.nextSibling);
	}).observe(document.body, { childList: true, subtree: true });
}

/** The parts that begin at their left edge, and those that end at their right one: where the chat gets narrower too, only the other end of their lines is another. */
const FROM_THE_LEFT = ".topbar > .left, .transcript-turn > :not(.chat-day), .composer-layout", TO_THE_RIGHT = ".topbar-actions > *, .transcript-turn > .bubble-row.user:not(.others)";

/**
 * Where the parts of a page stand now. Called again once the page is laid out anew, it slides each from there to its new
 * place. A part keeps to the edge it stands at: an answer and the bar's name to the left one, the person's own words and
 * the bar's buttons to the right one, the rest to the middle. The message box ends up as wide as it will be.
 */
function holdParts(page: HTMLElement): (t: { duration: number; easing: string }) => void {
	const place = (part: Element) => {
		const box = part.getBoundingClientRect();
		if (box.bottom <= 0 || box.top >= window.innerHeight) return null;
		return part.matches(TO_THE_RIGHT) ? box.right : part.matches(FROM_THE_LEFT) ? box.x : box.x + box.width / 2;
	};
	const parts = [...page.querySelectorAll<HTMLElement>(PAGE_PARTS)], before = parts.map(place);
	const box = page.querySelector<HTMLElement>(".composer-layout"), wide = box?.getBoundingClientRect().width ?? 0;
	return (t) => {
		for (const part of parts) for (const move of part.getAnimations()) if (move.id === "slide") move.cancel();
		const after = parts.map(place);
		parts.forEach((part, i) => {
			const by = (before[i] ?? 0) - (after[i] ?? 0);
			if (before[i] !== null && after[i] !== null && by) part.animate([{ offset: 0, translate: `${by}px` }], { ...t, id: "slide" });
		});
		const now = box?.getBoundingClientRect().width ?? 0;
		if (!box || !wide || !now || now === wide) return;
		const { marginLeft, marginRight } = getComputedStyle(box), kept = { maxWidth: "none", marginLeft };
		box.animate([{ ...kept, marginRight: `${parseFloat(marginRight) + now - wide}px` }, { ...kept, marginRight }], { ...t, id: "slide" });
	};
}

let sheet: Animation | null = null;
/**
 * Opens or closes the sidebar, which stays in place while the page slides over it. `change` lays the page out once, at
 * its new width; then its edge and what stands in it slide there from where they were.
 */
export function slidePage(change: () => void): void {
	const root = document.documentElement, t = timing("large");
	const shell = document.querySelector<HTMLElement>(".app, .landing-shell.with-product-sidebar");
	if (!t || !shell) return change();
	// The page's first column is the sidebar, folded or open (02-sidebar.css).
	const edgeNow = () => parseFloat(getComputedStyle(shell).gridTemplateColumns) || 0;
	// Pressed again on the way, it turns round where it is.
	const from = sheet ? parseFloat(getComputedStyle(shell, "::after").translate) || 0 : edgeNow(), slideParts = holdParts(shell);
	change();
	slideParts(t);
	root.classList.add("sidebar-slides");
	sheet?.cancel();
	const to = edgeNow();
	// Opening starts beside the sidebar's button, so that never blinks under the pointer.
	const mine = sheet = shell.animate([{ translate: `${to > 0 ? Math.max(from, 48) : from}px` }, { translate: `${to}px` }], { ...t, pseudoElement: "::after" });
	mine.onfinish = () => { sheet = null; root.classList.remove("sidebar-slides"); };
}

/** From the window's edge to the far side of the panel's button. */
const BUTTON_ROOM = 142;
let panelSheet: Animation | null = null, endPanelSlide = () => {};
/**
 * The same movement at the right edge, for the panel beside a room's chat: it stays in place, and the page slides off it
 * or back over it. To be called while the page still stands as it was; what it returns, once it is laid out anew.
 */
export function holdForPanel(workbench: HTMLElement): (() => void) | null {
	const t = timing("large"), edge = workbench.getBoundingClientRect().right;
	if (!t || !edge) return null;
	const panelNow = () => workbench.parentElement!.querySelector<HTMLElement>(PANEL);
	const widthNow = () => { const panel = panelNow(); return panel ? edge - panel.getBoundingClientRect().left : 0; };
	const icon = () => workbench.querySelector<HTMLElement>(".topbar .side-button"), inBar = !!icon(), hadIcon = inBar || !!workbench.querySelector(SIDE_BUTTON);
	const from = panelSheet ? -parseFloat(getComputedStyle(workbench, "::after").translate) || 0 : widthNow();
	const slideParts = holdParts(workbench), left = panelNow(), at = left?.getBoundingClientRect();
	const pointed = workbench.querySelector(SIDE_BUTTON)?.matches(":hover");
	return () => {
		const to = widthNow();
		if (to === from) return;
		endPanelSlide();
		// Under the pointer is another button now, and the browser takes a moment to see the pointer on it: until then it would blink.
		const button = pointed ? workbench.querySelector(SIDE_BUTTON) : null;
		button?.classList.add("is-pointed");
		slideParts(t);
		const chat = workbench.querySelector<HTMLElement>(".messages");
		// Closed already: what the page slides over is the picture it left, dead to every click and key.
		const picture = left && at && !panelNow() ? left : null;
		if (picture && at) {
			picture.inert = true;
			picture.setAttribute("aria-hidden", "true");
			picture.classList.add("is-closing");
			picture.style.cssText += `;position:absolute;top:0;right:0;width:${at.width}px;height:${at.height}px;box-sizing:border-box`;
			// A page inside would load again.
			picture.querySelectorAll("iframe").forEach((page) => page.remove());
			workbench.append(picture);
			scrollAsBefore(picture);
		}
		// The chat's box is as narrow as it will be, but its words still stand further right: it lets them show there.
		if (chat && to > from) {
			chat.style.paddingRight = `${parseFloat(getComputedStyle(chat).paddingRight) + to - from}px`;
			chat.style.marginRight = `${from - to}px`;
			chat.style.width = "auto";
		}
		// The fades over the chat are as wide as the page will be: they come with the sheet, or they would lie over the panel or leave the ends of the first lines out.
		// They end 14 px before the page does (43-room-frame.css).
		const frame = workbench.querySelector<HTMLElement>(".messages-frame"), stay = inBar && !!icon(), start = to > from && !stay ? Math.max(from, BUTTON_ROOM) : from, wide = frame?.offsetWidth || 1;
		const first = to > from ? { transformOrigin: "left", scale: `${(wide + to - start) / wide} 1` } : { translate: `${to - from + 14}px` };
		const fades: (Animation | undefined)[] = ["::before", "::after"].map((pseudoElement) => frame?.animate([{ offset: 0, ...first }], { ...t, pseudoElement }));
		// Closing, the lines are longer at once, and for the first frames they would reach past the sheet, over the panel.
		if (to < from && chat) {
			const cut = chat.animate([{ clipPath: `inset(0 ${from - to}px 0 0)` }, { clipPath: "inset(0)" }], t);
			setTimeout(() => cut.cancel(), 50);
			fades.push(cut);
		}
		document.documentElement.classList.add("panel-slides");
		// What is beside the chat has no such button, a side chat or a file: it goes with the page's edge, never over what comes or leaves.
		if (stay || (to < from && !hadIcon)) icon()?.animate([{ offset: 0, translate: `${to - from}px` }], { ...t, id: "slide" });
		// Opening starts beside the button where the panel has it too, so it never goes under the sheet.
		// The sidebar gives way or comes back in the same moment: the page lets its parts past its edge then, and the sheet, as wide as the page, would lie over the sidebar.
		const besideSidebar = document.documentElement.classList.contains("sidebar-slides");
		const sheetAt = (by: number) => ({ translate: `${-by}px`, ...(besideSidebar ? { clipPath: `inset(0 0 0 ${by}px)` } : {}) });
		const mine = panelSheet = workbench.animate([sheetAt(start), sheetAt(to)], { ...t, pseudoElement: "::after" });
		endPanelSlide = () => {
			endPanelSlide = () => {};
			mine.onfinish = null;
			for (const move of [mine, ...fades]) move?.cancel();
			panelSheet = null;
			picture?.remove();
			button?.classList.remove("is-pointed");
			for (const name of ["padding-right", "margin-right", "width"]) chat?.style.removeProperty(name);
			document.documentElement.classList.remove("panel-slides");
		};
		mine.onfinish = endPanelSlide;
	};
}
