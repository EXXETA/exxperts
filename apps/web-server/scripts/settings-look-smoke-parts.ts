// The parts the settings windows' smokes share: a signed-in page, a window and a page opened in it, the page's
// requests waited for, the palette's colours by their token, and the page's clock held still. Importing it does
// nothing: each smoke starts its own server and passes its address and its room's name to `lookPages`.
import fs from "node:fs";
import type { Browser, BrowserContextOptions, Page, Request } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";
import { closeSidebarDrawer, openRoomSettings, openSettingsFromSidebar, wayBack } from "./smoke-open-app.js";

const waitUntil = waitEvery(100);

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
export function same(actual: unknown, expected: unknown, what: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
/** The contrast of two #rrggbb colours, as WCAG has it. */
export function contrast(one: string, other: string): number {
	const luminance = (hex: string) => {
		const [r, g, b] = [1, 3, 5].map((at) => { const c = parseInt(hex.slice(at, at + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const [hi, lo] = [luminance(one), luminance(other)].sort((a, b) => b - a);
	return (hi + 0.05) / (lo + 0.05);
}
/** The whole app's calm look, last of all: the rooms' with its palette, then the pages', Settings among them. */
const CALM_FILE = "60-calm.css";
export const SETTINGS_ORDER = ["General", "Appearance", "AI models", "Skills", "Connectors", "Privacy and data", "Voice", "Phone access"];
/** The pages that stand under another one , which has a row for each. */
export const SETTINGS_UNDER: Record<string, string> = { Instructions: "General", "Web search": "AI models", "Copy and move": "Privacy and data", Profiles: "Privacy and data", "What rooms may do": "Privacy and data" };
export const ROOM_ORDER = ["General", "What it may do", "Skills", "Connectors", "Memory", "Archive or delete"];
export const LIGHT = "light";
export const DARK = "dark";
export type Theme = typeof LIGHT | typeof DARK;
export type Window = "settings" | "room";

/** The palette as the app's stylesheet writes it, a theme's tokens by name; light keeps dark's where it sets none of its own. */
const PALETTE = (() => {
	const tokens = (opening: string, file = "01-base.css") => {
		const css = fs.readFileSync(new URL(`../../web-ui/src/styles/${file}`, import.meta.url), "utf8"), from = css.indexOf(opening);
		assert(from >= 0, `${file} has no block that opens with ${opening}`);
		return Object.fromEntries([...css.slice(from, css.indexOf("\n}", from)).matchAll(/^\t(--[\w-]+): ([^;]+);/gm)].map((match) => [match[1], match[2]]));
	};
	const dark = tokens(':root[data-theme="dark"] {'), calm = tokens(":root:root {", CALM_FILE);
	return { [DARK]: { ...dark, ...calm }, [LIGHT]: { ...dark, ...tokens(':root[data-theme="light"] {'), ...calm, ...tokens(':root:root[data-theme="light"] {', CALM_FILE) } };
})();

/** A plain colour of the palette as #rrggbb, through the tokens it stands for. A mix is not one: `tokenSeen` reads it where it is drawn. */
export function paletteColour(theme: Theme, token: string): string {
	const value = PALETTE[theme][token];
	const other = /^var\((--[\w-]+)\)$/.exec(value ?? "")?.[1];
	if (other) return paletteColour(theme, other);
	assert(/^#[0-9a-f]{6}$/.test(value ?? ""), `${theme}, ${token} is no plain colour: ${value}`);
	return value;
}

/** The page's clock held still, a few milliseconds ahead of the page's time (a page timer that fires on the way there
 * moves that time too), until the smoke moves it on or lets it run. Held, it stops the page's animation frames too.
 * Each frame on the page keeps a clock of its own, and one can read ahead of the page's: it is held past the latest.
 * Returns the time it holds. */
export async function holdClock(page: Page): Promise<number> {
	for (let tries = 1; ; tries += 1) {
		const at = Math.max(...await Promise.all(page.frames().map((frame) => frame.evaluate(() => Date.now()).catch(() => 0)))) + 50;
		try {
			await page.clock.pauseAt(at);
			return at;
		} catch (error) {
			if (tries === 3) throw error;
		}
	}
}

export const desktop = (width = 1440, height = 900, colorScheme: Theme = LIGHT): BrowserContextOptions => ({ viewport: { width, height }, colorScheme });
export const phone = (colorScheme: Theme = LIGHT): BrowserContextOptions => ({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme });
export const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 1280) <= 760;

/** The requests to the server made since the settings window opened that are still out. The app's own requests
 * from before (such as marking what's new as seen) are not the window's. */
const apiPending = new WeakMap<Page, () => string[]>();
const windowOpenedAt = new WeakMap<Page, number>();

/** From now on `answered` waits only for the page's requests made from here: a window opened, or a part outside it. */
export function requestsFromNow(page: Page): void {
	windowOpenedAt.set(page, Date.now());
}

/** Waits until none of the page's requests to the server is out, twice in a row: the open page has filled in. */
export async function answered(page: Page, what: string): Promise<void> {
	let idle = 0;
	await waitUntil(() => { idle = apiPending.get(page)!().length === 0 ? idle + 1 : 0; return idle >= 2; }, `${what}: the page's requests are answered`, 30000)
		.catch((error) => { throw new Error(`${(error as Error).message}; still out: ${apiPending.get(page)!().join(", ")}`); });
}

export async function closeWindow(page: Page): Promise<void> {
	await page.locator(".settings-dialog-close").first().click();
	await page.locator(".settings-dialog").first().waitFor({ state: "detached", timeout: 5000 });
}

export const navItem = (page: Page, label: string) => page.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${label}$`) }).first();

/** The parts that have no page of their own, and the page each stands on;
 * and the pages that were renamed, under their old names. */
const PAGE_OF_PART: Record<string, string> = { "Your name": "General", Model: "General", Instructions: "General", Conversation: "Archive or delete", "Scheduled tasks": "Scheduled", "Remote access": "Phone access", "AI setup": "AI models", Privacy: "Privacy and data" };

/** The page as a shared server's administrator has it, where a room's settings keep a page Scheduled: call it before the page is read, or read the page again. */
export const asSharedServer = async (page: Page): Promise<void> => { await page.route("**/api/remote/client-context", (route) => route.fulfill({ json: { remote: false, capability: "full", sharedServer: true, person: { id: "p1", name: "Alex", admin: true }, signOut: null, publicPages: null } })); };

/** Opens a page by its name, or the page a part stands on by the part's. */
export async function goToPage(page: Page, part: string): Promise<void> {
	// On a phone a page inside a page has only its own way back; the way to the list is on the page over it.
	const up = wayBack(page);
	if (isPhone(page) && await up.isVisible()) await up.click();
	const back = page.locator(".settings-dialog-back");
	if (isPhone(page) && await back.isVisible()) await back.click();
	await page.locator(".settings-dialog-nav-item").first().waitFor();
	const over = await navItem(page, part).count() || !await page.locator(".settings-overlay").count() ? undefined : SETTINGS_UNDER[part];
	const label = over ?? (await navItem(page, part).count() ? part : PAGE_OF_PART[part] ?? part);
	await navItem(page, label).click();
	await waitUntil(async () => (await page.locator(".settings-dialog-nav-item.active").first().innerText()).trim() === label, `the page ${label} is open`);
	if (over) await page.locator(".settings-page-row").filter({ has: page.locator(".settings-row-label, .settings-page-row-end", { hasText: new RegExp(`^${part}( for all rooms)?$`) }) }).click();
	// A page fills in from its own request; its header, with its name as the title, is there first. A phone hides the title and keeps its page.
	const names = over ? [part] : [label, part, ...Object.keys(PAGE_OF_PART).filter((one) => PAGE_OF_PART[one] === label)];
	await waitUntil(() => page.evaluate((names) => [...document.querySelectorAll(".settings-dialog-pane .pane-head")].some((head) => {
		let holder = head.parentElement!;
		// On a phone a header that holds nothing but its title goes whole.
		while (getComputedStyle(holder).display === "contents" || (holder.matches(".pane-top") && getComputedStyle(holder).display === "none")) holder = holder.parentElement!;
		return names.includes(head.querySelector("h2")?.textContent?.trim() ?? "") && holder.getClientRects().length > 0;
	}), names), `the page ${label} shows its header`, 10000);
}

/** Opening pages on the server at `baseUrl`; the room's window is the one of the room named `room`. */
export function lookPages({ baseUrl, room }: { baseUrl: string; room: string }) {
	/** A signed-in page in its own context. `clock`: the page's clock installed before it loads,
	 * running with the wall's until the smoke moves it. */
	async function openPage(browser: Browser, options: BrowserContextOptions, { clock = false } = {}): Promise<Page> {
		// What's new seen before the page opens: shown late, its window would be closed, and its request sent, while a settings window waits for its own.
		const seen = await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
		assert(seen.ok, `marking what's new as seen: ${seen.status}`);
		const context = await browser.newContext({ reducedMotion: "reduce", ...options });
		if (clock) await context.clock.install();
		// tsx wraps named functions in a helper the page does not have.
		await context.addInitScript("globalThis.__name = (target) => target");
		const page = await context.newPage();
		// Settings, Skills' own check as it opens is answered with nothing: what a page shows changes only by what its smoke does.
		await page.route("**/api/skills/updates/check", (route) => JSON.parse(route.request().postData() ?? "{}").quiet === true ? route.fulfill({ contentType: "application/json", body: JSON.stringify({ checkedAt: new Date().toISOString(), results: [] }) }) : route.fallback());
		const pending = new Map<Request, number>();
		// What a room's browser shows comes over one request that stays open as long as its Workspace does.
		page.on("request", (request) => { if (request.url().includes("/api/") && !request.url().includes("/browser/live")) pending.set(request, Date.now()); });
		page.on("requestfinished", (request) => { pending.delete(request); });
		page.on("requestfailed", (request) => { pending.delete(request); });
		apiPending.set(page, () => [...pending].filter(([, at]) => at >= (windowOpenedAt.get(page) ?? 0)).map(([request]) => new URL(request.url()).pathname));
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
		return page;
	}

	async function openWindow(page: Page, which: Window): Promise<void> {
		requestsFromNow(page);
		if (which === "settings") {
			await openSettingsFromSidebar(page);
			await page.waitForSelector(".settings-overlay", { timeout: 10000 });
		} else {
			await closeSidebarDrawer(page);
			await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: room }));
			await page.waitForSelector(".rs-shell", { timeout: 10000 });
		}
		// Measured once the window's opening motion has run: mid-way it is drawn larger than it is.
		await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"), undefined, { timeout: 10000 });
	}

	/** Each page of both windows, in order, with the page open. */
	async function everyPage(page: Page, visit: (which: Window, label: string) => Promise<void>): Promise<void> {
		for (const which of ["settings", "room"] as const) {
			await openWindow(page, which);
			for (const label of (await page.locator(".settings-dialog-nav-item").allInnerTexts()).map((text) => text.trim())) {
				await goToPage(page, label);
				await visit(which, label);
			}
			await closeWindow(page);
		}
	}

	return { openPage, openWindow, everyPage };
}

// What a sighted person gets: a colour flattened to sRGB through a canvas, and
// a colour over everything painted behind it.
export async function installColourTools(page: Page): Promise<void> {
	await page.evaluate(() => {
		type Rgba = [number, number, number, number];
		const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		const rgba = (colour: string): Rgba => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = colour;
			context.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
			return [r, g, b, a / 255];
		};
		const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => Math.round(top[i] * top[3] + under[i] * (1 - top[3]))).concat(1) as Rgba;
		const behind = (element: Element): Rgba => {
			const layers: Rgba[] = [];
			for (let at: Element | null = element; at; at = at.parentElement) layers.push(rgba(getComputedStyle(at).backgroundColor));
			return layers.reduceRight<Rgba>((under, top) => over(top, under), [255, 255, 255, 1]);
		};
		const luminance = (colour: Rgba): number => {
			const [r, g, b] = colour.slice(0, 3).map((value) => {
				const c = value / 255;
				return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const ratio = (a: Rgba, b: Rgba): number => {
			const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
			return (hi + 0.05) / (lo + 0.05);
		};
		const hex = (colour: Rgba) => `#${colour.slice(0, 3).map((value) => value.toString(16).padStart(2, "0")).join("")}`;
		const w = window as any;
		/** The fill a person sees behind an element, as #rrggbb. */
		w.__fill = (element: Element) => hex(behind(element));
		/** A colour (a word's, an edge's) over what is behind the element, as #rrggbb. */
		w.__seen = (element: Element, colour: string) => hex(over(rgba(colour), behind(element)));
		/** A word's contrast against what is behind it. */
		w.__contrast = (element: Element) => { const back = behind(element); return ratio(over(rgba(getComputedStyle(element).color), back), back); };
		/** An edge's contrast against what is behind its element's parent. */
		w.__edgeContrast = (element: Element, colour: string) => { const back = behind(element.parentElement!); return ratio(over(rgba(colour), behind(element)), back); };
		/** A colour's contrast over what is behind an element (a placeholder over its field). */
		w.__colourContrast = (element: Element, colour: string) => { const back = behind(element); return ratio(over(rgba(colour), back), back); };
		/** Whether a colour paints at all. */
		w.__painted = (colour: string) => rgba(colour)[3] > 0;
	});
}
