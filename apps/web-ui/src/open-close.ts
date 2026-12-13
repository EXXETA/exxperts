// How menus, windows and the sidebar open and close. The timings are in styles/54-motion.css. Only transform and
// opacity move, and no click waits for a movement: the app is already where it goes, the picture follows.

const MENUS = '[role="menu"], .model-pick-panel, .room-model-menu, .composer-context-popover, .rs-info-tip';
/** The dimmed page behind a window; the window is its first child. */
const WINDOWS = ".settings-dialog-backdrop, .room-settings-overlay, .checkpoint-preview-backdrop, .help-overlay, .skill-upload-overlay, .whats-new-backdrop";
/**
 * The windows that fade as they close: those with the app's own words only (Help, Shortcuts, What's new). Any other may
 * show what a person deletes or forgets (a room in its settings, a file in a confirm), whose
 * words must not come back for the fade once it went; those close at once.
 */
const FADES_CLOSED = ".help-overlay, .whats-new-backdrop";
/** What stands in the middle or at the left of a page, and so has a new place once the sidebar opens or closes. */
const PAGE_PARTS = ".topbar > .left, .messages > *, .above-composer-dock > *, .composer-layout, .landing > *";

/** A timing from the stylesheet, or null where the person wants no movement. */
function timing(name: "small" | "large"): { duration: number; easing: string } | null {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
	const css = getComputedStyle(document.documentElement), time = css.getPropertyValue(`--move-${name}`).trim();
	return { duration: parseFloat(time) * (time.endsWith("ms") ? 1 : 1000), easing: css.getPropertyValue("--move-ease") };
}

/** Moves the mark of the picked one, its ::before, from where it stood on the last one. */
export function glideMark(from: HTMLElement, to: HTMLElement): void {
	const t = timing("large");
	if (t) to.animate([{ offset: 0, transform: `translateX(${from.offsetLeft - to.offsetLeft}px) scaleX(${from.offsetWidth / to.offsetWidth})` }], { ...t, pseudoElement: "::before" });
}

export function installOpenClose(): void {
	let byKey = false, pressed: Element | null = null, pressedOutside = false;
	const openedAt = new WeakMap<Element, number>(), scrolled = new WeakMap<Element, number>();

	window.addEventListener("keydown", () => { byKey = true; }, true);
	window.addEventListener("pointerdown", (event) => {
		byKey = false;
		pressed = event.target instanceof Element ? event.target.closest("button, a, summary, [role]") : null;
		// Only a press on the dimmed page closes a window, and a menu open over the window, so after it in the page, takes that press for itself.
		const dimmed = event.target instanceof Element && event.target.matches(WINDOWS) ? event.target : null;
		pressedOutside = dimmed !== null && ![...document.querySelectorAll('[role="menu"], [role="listbox"]')].some((menu) => dimmed.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING);
	}, true);
	// A press that began inside (marking text) and ends outside arrives as a click on the dimmed page.
	window.addEventListener("click", (event) => {
		if (event.target instanceof Element && event.target.matches(WINDOWS) && !pressedOutside) event.stopPropagation();
	}, true);
	// A node taken out of the page loses how far it was scrolled.
	document.addEventListener("scroll", (event) => {
		if (event.target instanceof Element && event.target.closest(WINDOWS)) scrolled.set(event.target, event.target.scrollTop);
	}, { capture: true, passive: true });

	function growMenu(menu: HTMLElement): void {
		const t = timing("small"), opener = menu.parentElement?.querySelector(':scope > [aria-expanded="true"]') ?? pressed;
		if (!t || byKey) return;
		if (opener) {
			const at = opener.getBoundingClientRect(), box = menu.getBoundingClientRect();
			menu.style.transformOrigin = `${at.x + at.width / 2 - box.x}px ${at.y + at.height / 2 - box.y}px`;
		}
		menu.animate([{ offset: 0, opacity: 0, scale: ".97" }], t);
	}

	function openWindow(page: HTMLElement): void {
		const t = timing("large");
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
		for (const part of page.querySelectorAll("*")) { const top = scrolled.get(part); if (top) part.scrollTop = top; }
		page.firstElementChild?.animate([{ offset: 1, scale: ".98" }], { ...t, fill: "forwards" });
		page.animate([{ offset: 1, opacity: 0 }], { ...t, fill: "forwards" }).onfinish = () => page.remove();
	}

	new MutationObserver((changes) => {
		const is = (node: Node, what: string): node is HTMLElement => node instanceof HTMLElement && node.matches(what) && !node.classList.contains("is-closing");
		const opened = changes.flatMap((change) => [...change.addedNodes]).filter((node) => node.isConnected);
		const closed = changes.flatMap((change) => [...change.removedNodes].map((node) => ({ node, change }))).filter(({ node }) => !node.isConnected && is(node, WINDOWS));
		const windows = opened.filter((node) => is(node, WINDOWS)) as HTMLElement[];
		for (const node of opened) if (is(node, MENUS)) growMenu(node);
		// One window in place of another: the page stays dimmed, so neither moves.
		if (windows.length && closed.length) return;
		windows.forEach(openWindow);
		for (const { node, change } of closed) closeWindow(node as HTMLElement, change.target, change.nextSibling);
	}).observe(document.body, { childList: true, subtree: true });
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
	const edgeNow = () => root.classList.contains("sidebar-collapsed") ? 0 : parseFloat(root.style.getPropertyValue("--sidebar-width"));
	const middle = (part: Element) => { const box = part.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight ? box.x + box.width / 2 : null; };
	const parts = [...shell.querySelectorAll<HTMLElement>(PAGE_PARTS)];
	// Pressed again on the way, it turns round where it is.
	const from = sheet ? parseFloat(getComputedStyle(shell, "::after").translate) || 0 : edgeNow(), before = parts.map(middle);
	for (const part of parts) for (const move of part.getAnimations()) if (move.id === "slide") move.cancel();
	change();
	const after = parts.map(middle);
	parts.forEach((part, i) => {
		const by = (before[i] ?? 0) - (after[i] ?? 0);
		if (before[i] !== null && after[i] !== null && by) part.animate([{ offset: 0, translate: `${by}px` }], { ...t, id: "slide" });
	});
	root.classList.add("sidebar-slides");
	sheet?.cancel();
	const to = edgeNow();
	// Opening starts beside the sidebar's button, so that never blinks under the pointer.
	const mine = sheet = shell.animate([{ translate: `${to > 0 ? Math.max(from, 48) : from}px` }, { translate: `${to}px` }], { ...t, pseudoElement: "::after" });
	mine.onfinish = () => { sheet = null; root.classList.remove("sidebar-slides"); };
}
