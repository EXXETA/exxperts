// The keyboard and the windows. Every window over the page says aria-modal, so one watcher serves them all: the keys go
// into a window as it opens, what stands behind it takes none (and no screen reader) while it is open, and they go back
// to where they were once it closes. A window that places the focus itself keeps its own choice. It watches the page
// rather than being called, so a window made later has this without asking, and none can be forgotten: with the keys
// left in the box behind Settings, Enter there would send the message.
//
// The keys never fall off the page either: when what has them goes away (a panel closed, a button that leaves with its
// row), they go back to what had them before, or to the message box, so the next letter isn't typed into nothing. A
// switch that can't be pressed while it saves drops them too, and has them again as soon as it can.

const WINDOW = '[aria-modal="true"]';
/** Kept usable over a window: they speak of the whole app, or belong to a field in the window (components/voice-field.tsx), not to the page behind. */
const ALWAYS = ".connection-lost-banner, .desktop-drag-strip, .voice-field-bar, .voice-field-toasts, .call-elsewhere";
/**
 * Windows with something of the page still in sight and in use beside them: the list of rooms (sidebar-collapse.tsx) has
 * the menus in its top line in the Windows app, and the phone's More sheet stands on the bar that opened it.
 */
const STAYS_WITH: readonly (readonly [window: string, beside: string])[] = [[".sidebar", ".app-menu"], [".phone-sheet", ".phone-dock"]];

interface OpenWindow {
	element: HTMLElement;
	/** What had the keys as it opened, newest first: a menu's entry is gone by the time the window closes, its button isn't. */
	from: HTMLElement[];
}

/** Long enough for whoever took the control away to place the keys itself: that choice goes first. */
const OWNERS_TURN_MS = 60;
/** So long a switch may take to save before the keys go elsewhere. */
const SAVES_WITHIN_MS = 600;
/** What sends a yes gets no keys back by itself: with Enter held down, one that failed would be sent again. */
const YES = '.ask-panel, .jobs-dock, [role="alertdialog"]';

const seen = (element: HTMLElement): boolean => element.isConnected && element.getClientRects().length > 0;

export function installWindowFocus(): void {
	let open: OpenWindow[] = [];
	let recent: HTMLElement[] = [];
	const quieted = new Set<HTMLElement>();
	/** What has the keys now; none once the person took them away with a press on the page itself. */
	let held: HTMLElement | null = null;
	let looksAgain = 0;
	let saves = false;

	const has = (now: EventTarget | null) => {
		if (!(now instanceof HTMLElement)) return;
		held = now;
		// A look still due was for what had them before: late, it would take them from a button that only saves.
		window.clearTimeout(looksAgain);
		looksAgain = 0;
		recent = [now, ...recent.filter((one) => one !== now && one.isConnected)].slice(0, 6);
	};
	document.addEventListener("focusin", (event) => has(event.target), true);
	// A press into a page inside this one, such as a file's, is told by nothing but the keys leaving. Where they went is
	// known a moment later.
	window.addEventListener("blur", () => window.setTimeout(() => { if (document.activeElement?.matches("iframe")) has(document.activeElement); }));
	document.addEventListener("mousedown", () => window.setTimeout(() => { if (nobodyHas() && held && takes(held)) held = null; }), true);

	const nobodyHas = () => !document.activeElement || document.activeElement === document.body;
	const takes = (element: HTMLElement) => seen(element) && !element.matches(":disabled") && !element.closest("[inert]");
	const messageBox = () => [...document.querySelectorAll<HTMLElement>(".composer-box textarea")].find(takes);
	// On a touch screen a box taking the keys brings the keyboard up over the page.
	const mayTake = (element: HTMLElement) => !(element.matches("textarea, input") && window.matchMedia("(hover: none)").matches);

	/** What had the keys is gone: they go to what had them before it, or to the message box. Inside a window they stay in it. */
	function catchFalling(): void {
		if (!held || !nobodyHas() || takes(held)) return;
		// Gone after all while it was waited for.
		if (looksAgain && !(saves && !seen(held))) return;
		window.clearTimeout(looksAgain);
		saves = seen(held) && held.matches(":disabled");
		looksAgain = window.setTimeout(() => {
			looksAgain = 0;
			if (!held || !nobodyHas() || takes(held)) return;
			held = null;
			// Words being marked on the page keep their mark.
			if (window.getSelection()?.isCollapsed === false) return;
			const top = open.at(-1)?.element;
			const back = top ? recent.find((one) => top.contains(one) && takes(one)) ?? top : recent.find(takes) ?? messageBox();
			if (back && mayTake(back)) back.focus({ preventScroll: true });
		}, saves ? SAVES_WITHIN_MS : OWNERS_TURN_MS);
	}

	/** Everything beside the window, up to the page's body, takes no keys; what already took none is left to its owner. */
	function quietBehind(top: HTMLElement | null, arrived: boolean): void {
		const behind = new Set<HTMLElement>();
		for (let at: HTMLElement | null = top; at && at !== document.body; at = at.parentElement) {
			// What comes to the body itself while the window is open is the window's own menu, never the page behind.
			if (!arrived && at.parentElement === document.body) {
				for (const each of quieted) if (each.parentElement === document.body) behind.add(each);
				break;
			}
			for (const beside of at.parentElement?.children ?? []) {
				if (!(beside instanceof HTMLElement) || beside === at || beside.matches(ALWAYS) || beside.querySelector(ALWAYS)) continue;
				if (STAYS_WITH.some(([over, stays]) => top?.matches(over) && (beside.matches(stays) || beside.querySelector(stays)))) continue;
				// A window's own dimmed page closes it on a press.
				if (beside.getAttribute("aria-hidden") === "true" && /backdrop/.test(beside.className)) continue;
				behind.add(beside);
			}
		}
		for (const each of quieted) if (!behind.has(each)) { each.inert = false; quieted.delete(each); }
		for (const each of behind) if (!each.inert) { each.inert = true; quieted.add(each); }
	}

	function follow(): void {
		// A window of a room that another room's frame covers is there, undrawn: it holds nothing until it shows again.
		const shown = [...document.querySelectorAll<HTMLElement>(WINDOW)].filter(seen);
		if (shown.length === 0 && open.length === 0) return;
		const closed = open.filter(({ element }) => !shown.includes(element));
		const opened = shown.filter((element) => !open.some((each) => each.element === element));
		if (closed.length === 0 && opened.length === 0) return quietBehind(open.at(-1)!.element, false);
		const active = document.activeElement;
		open = open.filter((each) => !closed.includes(each));
		for (const element of opened) {
			// Inside it already: the window placed the focus itself, and what had it before is next in line.
			open.push({ element, from: recent.filter((one) => !element.contains(one)) });
		}
		const top = open.at(-1)?.element ?? null;
		quietBehind(top, true);
		if (top) {
			if (top.contains(active) && document.activeElement === active) return;
			const back = closed.flatMap(({ from }) => from).find((one) => top.contains(one) && seen(one));
			if (back) back.focus({ preventScroll: true });
			else {
				// The window itself, not its first control: no ring shows until the first Tab, and an Enter still on its way presses nothing.
				if (!top.hasAttribute("tabindex")) top.tabIndex = -1;
				top.focus({ preventScroll: true });
			}
			return;
		}
		// Back where it was, unless the window's own close, or what it opened, has put it somewhere.
		if (document.activeElement && document.activeElement !== document.body) return;
		const from = closed.at(-1)?.from ?? [];
		// The message box of a room that opened meanwhile stands for the one its frame had.
		const box = from[0]?.matches(".composer-box textarea") && !from[0].isConnected ? [...document.querySelectorAll<HTMLElement>(".composer-box textarea")].find(seen) : undefined;
		const back = box ?? from.find(seen);
		if (back && mayTake(back)) back.focus({ preventScroll: true });
	}

	new MutationObserver((changes) => {
		if (changes.some((change) => change.addedNodes.length > 0 || change.removedNodes.length > 0)) follow();
		catchFalling();
	}).observe(document.body, { childList: true, subtree: true });
	new MutationObserver((changes) => {
		if (!held || !changes.some((change) => change.target === held)) return;
		if (nobodyHas() && takes(held) && mayTake(held) && !held.closest(YES)) held.focus({ preventScroll: true });
		else catchFalling();
	}).observe(document.body, { attributes: true, attributeFilter: ["disabled"], subtree: true });
}
