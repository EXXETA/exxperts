import type { Page } from "playwright";

// What the desktop app gives its page (apps/desktop/src/preload.ts), stood in for in a browser: each call is kept in
// `window.shellCalls`, as its name and what it was given, and nothing happens. What the shell tells the page by itself a check
// says through `window.shellSays`. With a user agent of the desktop app the
// page then draws what it draws there, the Windows app's menus among it.
export async function standInShell(page: Page): Promise<void> {
	await page.addInitScript({ content: SHELL });
}

// As text: tsx wraps the functions of a function in a helper that the page does not have.
const SHELL = `{
	const calls = window.shellCalls = [];
	let onTop = false;
	const say = (name) => (...given) => { calls.push([name, ...given]); };
	const settings = async () => ({ mac: navigator.userAgent.includes("Macintosh"), login: null, askKeys: null, suggestedKeys: "Control+Alt+Space", newest: false });
	window.shellSays = {};
	window.exxpertsShell = {
		tellsDownloads: true, zoomed: say("zoomed"), onFull: (does) => { window.shellSays.full = does; },
		settings, setLogin: settings, setAskKeys: async () => true, lookForUpdate: async () => "none",
		ask: { size: say("ask.size"), chat: say("ask.chat"), close: say("ask.close"), openInApp: say("ask.openInApp") },
		menu: { tell: say("menu.tell"), role: say("menu.role"), act: say("menu.act") },
		rooms: { popOut: say("rooms.popOut"), begun: async () => [], backToApp: say("rooms.backToApp"), keepOnTop: async (on) => { calls.push(["rooms.keepOnTop", on]); return onTop = on ?? onTop; } },
	};
}`;

/** The calls of one name since the page was loaded, each with what it was given. */
export const shellCalls = (page: Page, name: string): Promise<unknown[][]> =>
	page.evaluate((wanted) => (window as unknown as { shellCalls: [string, ...unknown[]][] }).shellCalls.filter(([one]) => one === wanted).map(([, ...given]) => given), name);
