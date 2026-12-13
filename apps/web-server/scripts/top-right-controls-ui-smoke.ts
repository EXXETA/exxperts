// The controls at the top right of All rooms, a room and Settings are one
// family, in the page against a real server, in light and dark. At 1280 px
// with a mouse every icon-only control there is 32 px square with a 16 px
// icon, two side by side 8 px apart, its icon the muted grey at rest and the
// text colour under the pointer; at 390 px with touch each is 44 px square,
// with the same icon and grey. The room's gear is drawn at the stroke of the
// Files icon beside it; More is drawn with dots and no stroke. Every one has a
// tooltip, Settings' Close "Close". Each screen's title sits where it did
// before the controls changed. Offline: a synthetic model; throwaway HOME.
import fs from "node:fs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { clickSidebarGear, openAppHome } from "./smoke-open-app.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("top-right-controls-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const ROOM = "Lisbon Trip";
// Two rooms, so All rooms shows its order control.
const SECOND_ROOM = "Porto Trip";
const DEVICES = [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]] as const;
const FAMILY = { desktop: { box: 32, icon: 16, gap: 8 }, phone: { box: 44, icon: 16 } };

// Each screen's controls at its top right, the row that holds them (its
// buttons, worded ones too, give the gaps: All rooms' order and New room, the
// room's three, Settings' Close alone), and its title.
type Screen = "All rooms" | "a room" | "Settings";
const SCREENS: Record<Screen, { icons: string; row: string; gaps: number; title: string }> = {
	"All rooms": { icons: ".room-sort-row .rs-btn-icon", row: ".landing-hero-actions", gaps: 1, title: "h1" },
	"a room": { icons: ".topbar-actions .rs-btn-icon", row: ".topbar-actions", gaps: 2, title: ".topbar .title" },
	"Settings": { icons: ".settings-dialog .settings-dialog-close", row: ".settings-dialog-bar", gaps: 0, title: ".settings-dialog-title" },
};
// Where each title's box starts, left and top in CSS px, at each width: read
// from the page before the controls changed, and the same in both themes.
const TITLES: Record<string, [number, number]> = {
	"All rooms desktop": [284, 22], "a room desktop": [284, 15], "Settings desktop": [207, 83],
	"All rooms phone": [16, 56], "a room phone": [84, 9], "Settings phone": [20, 16],
};

interface Control { name: string; title: string | null; box: [number, number, number, number]; icon: [number, number]; colour: string; muted: string; strokes: string[] }
interface Read { controls: Control[]; gaps: number[]; title: [number, number] | null }

// The screen's controls, read in one evaluate. No named function inside it:
// tsx wraps those in a helper the page does not have.
async function read(page: Page, screen: Screen): Promise<Read> {
	return page.evaluate(({ icons, row, title }) => {
		const controls = [...document.querySelectorAll(icons)].filter((element) => element.getClientRects().length > 0).map((element) => {
			const box = element.getBoundingClientRect();
			const svg = element.querySelector("svg")!.getBoundingClientRect();
			// The muted grey as the button's own place resolves it.
			const probe = document.createElement("span");
			probe.style.color = "var(--muted)";
			element.parentElement!.append(probe);
			const muted = getComputedStyle(probe).color;
			probe.remove();
			const strokes = [...element.querySelectorAll("svg *")].filter((part) => getComputedStyle(part).stroke !== "none").map((part) => getComputedStyle(part).strokeWidth);
			return { name: element.getAttribute("aria-label") ?? "", title: element.getAttribute("title"), box: [box.left, box.top, box.width, box.height].map((n) => Math.round(n * 2) / 2), icon: [svg.width, svg.height].map((n) => Math.round(n * 2) / 2), colour: getComputedStyle(element).color, muted, strokes };
		});
		const buttons = [...document.querySelectorAll(`${row} button`)].filter((element) => element.getClientRects().length > 0 && !element.closest("[role=menu]")).map((element) => element.getBoundingClientRect()).sort((a, b) => a.left - b.left);
		const gaps = buttons.slice(1).map((box, at) => Math.round((box.left - buttons[at].right) * 2) / 2);
		const heading = [...document.querySelectorAll(title)].find((element) => element.getClientRects().length > 0)?.getBoundingClientRect();
		return { controls, gaps, title: heading ? [heading.left, heading.top].map((n) => Math.round(n * 2) / 2) : null } as Read;
	}, SCREENS[screen]);
}

const failures: string[] = [];
let checked = 0;

async function check(page: Page, screen: Screen, where: string, device: keyof typeof FAMILY): Promise<void> {
	await page.mouse.move(0, 0);
	await page.evaluate(async () => {
		(document.activeElement as HTMLElement | null)?.blur();
		await document.fonts.ready;
	});
	const now = await read(page, screen);
	const at = `${where} ${screen}`;
	if (now.controls.length === 0) failures.push(`${at}: no icon control at the top right`);
	const want = FAMILY[device];
	for (const control of now.controls) {
		checked++;
		const [, , width, height] = control.box;
		if (width !== want.box || height !== want.box) failures.push(`${at}: ${control.name} is ${width}x${height}, not ${want.box}x${want.box}`);
		if (control.icon[0] !== want.icon || control.icon[1] !== want.icon) failures.push(`${at}: ${control.name}'s icon is ${control.icon.join("x")}, not ${want.icon}x${want.icon}`);
		if (control.colour !== control.muted) failures.push(`${at}: ${control.name} at rest is ${control.colour}, not the muted ${control.muted}`);
		if (!control.title) failures.push(`${at}: ${control.name} has no tooltip`);
	}
	if (screen === "Settings") {
		const close = now.controls.find((control) => control.name === "Close");
		if (close?.title !== "Close") failures.push(`${at}: Close's tooltip is ${JSON.stringify(close?.title)}, not "Close"`);
	}
	if (screen === "a room") {
		// The gear at the stroke of the Files icon; More's dots carry none.
		const strokes = new Set(now.controls.flatMap((control) => control.strokes));
		const more = now.controls.find((control) => control.name === "More for this room");
		if (strokes.size !== 1) failures.push(`${at}: the icons are drawn at ${[...strokes].join(", ")}, not one stroke: ${now.controls.map((control) => `${control.name} ${[...new Set(control.strokes)].join("/") || "none"}`).join("; ")}`);
		if (!more || more.strokes.length > 0) failures.push(`${at}: More is ${more ? `stroked at ${more.strokes.join(", ")}` : "missing"}`);
		const names = now.controls.map((control) => control.name);
		if (names.join("|") !== "More for this room|Room settings|Files and Memory") failures.push(`${at}: the controls are ${names.join(", ")}`);
	}
	if (device === "desktop") {
		if (now.gaps.length !== SCREENS[screen].gaps || now.gaps.some((gap) => gap !== FAMILY.desktop.gap)) failures.push(`${at}: neighbours ${now.gaps.join(", ")} px apart, not ${SCREENS[screen].gaps} gaps of ${FAMILY.desktop.gap}`);
		// Under the pointer each takes the text colour.
		for (const control of now.controls) {
			const button = page.locator(SCREENS[screen].icons).filter({ visible: true }).and(page.getByRole("button", { name: control.name, exact: true }));
			await button.hover();
			const hovered = await waitColour(button, "var(--fg)");
			if (!hovered.ok) failures.push(`${at}: ${control.name} under the pointer is ${hovered.colour}, not the text colour ${hovered.want}`);
		}
		await page.mouse.move(0, 0);
	}
	const before = TITLES[`${screen} ${device}`];
	if (JSON.stringify(before) !== JSON.stringify(now.title)) failures.push(`${at}: the title starts at ${JSON.stringify(now.title)}, before at ${JSON.stringify(before)}`);
}

// A colour change eases in, so the button's colour is read until it settles on `want`.
async function waitColour(button: Locator, want: string): Promise<{ ok: boolean; colour: string; want: string }> {
	const readOnce = () => button.evaluate((element, token) => {
		const probe = document.createElement("span");
		probe.style.color = token;
		element.parentElement!.append(probe);
		const wanted = getComputedStyle(probe).color;
		probe.remove();
		return { colour: getComputedStyle(element).color, want: wanted };
	}, want);
	let last = await readOnce();
	await waitUntil(async () => (last = await readOnce()).colour === last.want, "the colour settles").catch(() => {});
	return { ok: last.colour === last.want, ...last };
}

let browser: Browser | undefined;
let error: unknown;
try {
	await startRoomStateServer();
	await openRoom(ROOM);
	await openRoom(SECOND_ROOM);
	browser = await chromium.launch();
	for (const [device, viewport] of DEVICES) {
		for (const colorScheme of ["light", "dark"] as const) {
			const context = await browser.newContext({ reducedMotion: "reduce", viewport, colorScheme, hasTouch: device === "phone", isMobile: device === "phone" });
			const page = await context.newPage();
			const where = `${device} ${colorScheme}`;
			await openAppHome(page, baseUrl, page.locator(".room-sort-row .room-sort-btn"));
			await check(page, "All rooms", where, device);

			await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			await page.locator(".topbar .attachments-entry").waitFor({ timeout: 30_000 });
			await page.locator(".topbar-actions").getByRole("button", { name: "Room settings" }).waitFor({ timeout: 30_000 });
			await check(page, "a room", where, device);

			await clickSidebarGear(page);
			await page.locator(".sidebar-config-menu").waitFor({ timeout: 5000 });
			await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
			await page.locator(".settings-dialog .settings-dialog-close").filter({ visible: true }).waitFor({ timeout: 10_000 });
			await check(page, "Settings", where, device);
			await closeContext(context);
		}
	}
	assert(failures.length === 0, `the top right's controls:\n  ${failures.join("\n  ")}`);
	console.log(`  ok on All rooms, in a room and in Settings, light and dark, every icon control at the top right is 32 px square with a 16 px icon and 8 px from its neighbour at 1280 px, 44 px square with a 16 px icon at 390 px; muted at rest, the text colour under the pointer; the room's icons share one stroke; every one has a tooltip, Settings' Close "Close"; each title sits where it did (${checked} controls)`);
} catch (caught) {
	error = caught;
	console.error(`top-right-controls-ui-smoke FAILED: ${(caught as Error).message}`);
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser).catch(() => {});
	await stopRoomStateServer(error);
}
