// Back and Forward by keys in the desktop apps, whose menus have both too
// (desktop/app-menu-list.ts). A browser has its own keys, so it gets none. They move the history App.tsx keeps, whose popstate does the rest,
// a refused move included; this file holds no route of its own.

type Navigation = EventTarget & { readonly canGoBack: boolean; readonly canGoForward: boolean };
// Undefined in a browser without it, where nothing here runs.
const { navigation } = window as unknown as { navigation: Navigation };

// Settings and the other dialogs are not places: nothing moves behind one.
const dialogOpen = () => !!document.querySelector('[aria-modal="true"]');
// Checked here too, for the keys: an entry before the app's first is another page, not a place in it.
export function goBack(): void {
	if (navigation.canGoBack && !dialogOpen()) window.history.back();
}
export function goForward(): void {
	if (navigation.canGoForward && !dialogOpen()) window.history.forward();
}

const inDesktopApp = () => document.documentElement.classList.contains("desktop-app");
const inMacApp = () => document.documentElement.classList.contains("desktop-app-mac");

/**
 * On a Mac the two are ⌘[ and ⌘]. A German keyboard has no key for [ and ]: macOS gives its menus ⌘Ö and ⌘Ä there, and
 * so does the page. On any other keyboard without them the list of shortcuts leaves the two out, and the menu has them.
 */
const MAC_KEYS: Record<string, () => void> = { "[": goBack, "]": goForward, "ö": goBack, "ä": goForward };
let macKeys: [string, string] | null = ["⌘[", "⌘]"];
async function readKeyboard(): Promise<void> {
	const letters = await (navigator as { keyboard?: { getLayoutMap(): Promise<ReadonlyMap<string, string>> } }).keyboard?.getLayoutMap().catch(() => undefined);
	if (!letters?.size) return;
	const typed = new Set(letters.values()), have = (back: string, forward: string) => typed.has(back) && typed.has(forward);
	macKeys = have("[", "]") ? ["⌘[", "⌘]"] : have("ö", "ä") ? ["⌘Ö", "⌘Ä"] : null;
}

/** The two keys as this computer writes them, Back's first; null in a browser, and where the keyboard has none for them. */
export function historyKeyWords(): [string, string] | null {
	if (!inDesktopApp()) return null;
	return inMacApp() ? macKeys : ["Alt+Left", "Alt+Right"];
}

const ALT_KEYS: Record<string, () => void> = { ArrowLeft: goBack, ArrowRight: goForward };

/** Listens for the two keys for the page's whole life. Called once the desktop classes are set. */
export function installHistoryKeys(): void {
	if (!inDesktopApp()) return;
	const mac = inMacApp();
	if (mac) {
		void readKeyboard();
		// The keyboard may have been changed meanwhile.
		window.addEventListener("focus", () => void readKeyboard());
	}
	document.addEventListener("keydown", (event) => {
		if (event.isComposing || event.repeat) return;
		// Ctrl with Alt is AltGr, which types.
		const held = mac ? event.metaKey && !event.ctrlKey : event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
		const move = held ? (mac ? MAC_KEYS : ALT_KEYS)[event.key] : undefined;
		if (!move) return;
		event.preventDefault();
		move();
	});
}
