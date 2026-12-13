// A room's Files entry sits in the room's top bar, after the room's gear: one
// icon that opens the panel beside the chat, named for what it holds, with the
// same name whether the room has files or not; the sidebar has none. In the page
// against a real server, light and dark: Enter opens the panel with the focus on
// its close button, and Space there closes it and brings the focus back. At phone
// width the entry stays in the top bar with the drawer closed, no wider than the
// gear, and a tap opens the files. The sidebar keeps its line: the pages' icons
// and a room's row start on --sidebar-text-left, All rooms' word after its icon,
// the wordmark right of the sidebar button in the browser and on the line in the
// mac app's look, and the logo is 22 high. Offline: a synthetic model. Throwaway HOME.
import fs from "node:fs";
import { chromium, type Page } from "playwright";
import { assert, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { openAppHome } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("sidebar-files-lineup-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const ROOM = "Garden Plans";
const EMPTY_ROOM = "Quiet Plot";
const FILES = ["watering.md", "bed-layout.md", "seed-order.md"];
const LOGO_HEIGHT = 22;

interface Entry {
	inTopBar: boolean;
	afterGear: boolean;
	inSidebar: number;
	words: string;
	iconShown: boolean;
}

// The entry as the page draws it, read in one evaluate. No named function
// inside it: tsx wraps those in a helper the page does not have.
async function entry(page: Page): Promise<Entry> {
	return page.evaluate(() => {
		const button = document.querySelector<HTMLElement>(".topbar .attachments-entry")!;
		return {
			inTopBar: !!button.closest(".topbar"),
			afterGear: button.previousElementSibling?.getAttribute("aria-label") === "Room settings",
			inSidebar: document.querySelectorAll(".sidebar .attachments-entry").length,
			words: (button.textContent ?? "").trim(),
			iconShown: (button.querySelector("svg")?.getBoundingClientRect().width ?? 0) > 0,
		};
	});
}

/** Where the sidebar's text starts: its edge, the wordmark, All rooms' icon and its word's own text, and a room row's word. */
async function lineup(page: Page): Promise<{ edge: number; logoLeft: number; logoHeight: number; allRoomsIcon: number; allRoomsIconRight: number; allRoomsWord: number; roomRow: number }> {
	return page.evaluate(() => {
		const allRoomsButton = document.querySelector(".rooms-sidebar .sidebar-home-btn");
		const icon = allRoomsButton?.querySelector("svg")?.getBoundingClientRect();
		const word = [...(allRoomsButton?.childNodes ?? [])].find((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim());
		// A function in a const would be wrapped by tsx in a helper the page does not have.
		const [allRoomsWord, roomRow] = [word, document.querySelector(".rooms-sidebar .rooms-sidebar-row .rooms-sidebar-name")].map((node) => {
			if (!node) return Number.NaN;
			const range = document.createRange();
			range.selectNodeContents(node);
			return range.getClientRects()[0]?.left ?? Number.NaN;
		});
		const logo = document.querySelector(".sidebar-header .brand img.logo")?.getBoundingClientRect();
		return {
			edge: parseFloat(getComputedStyle(document.querySelector(".rooms-sidebar")!).getPropertyValue("--sidebar-text-left")),
			logoLeft: logo?.left ?? Number.NaN,
			logoHeight: logo?.height ?? Number.NaN,
			allRoomsIcon: icon?.left ?? Number.NaN,
			allRoomsIconRight: icon?.right ?? Number.NaN,
			allRoomsWord,
			roomRow,
		};
	});
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const failures: string[] = [];
let passes = 0;
const check = (ok: boolean, message: string) => {
	if (ok) passes += 1;
	else failures.push(message);
};

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	await startRoomStateServer();
	await openRoom(EMPTY_ROOM);
	const { roomId } = await openRoom(ROOM);
	for (const file of FILES) {
		const uploaded = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: file, contentBase64: Buffer.from(`# ${file}\n`).toString("base64") }) });
		assert(uploaded.status === 200 || uploaded.status === 201, `${file} reaches the room's shelf, got ${uploaded.status} ${JSON.stringify(uploaded.body)}`);
	}

	browser = await chromium.launch();
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
	await openAppHome(page, baseUrl);
	const enter = (room: string) => page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
	const macLook = (on: boolean) => page.evaluate((mac) => document.documentElement.classList.toggle("desktop-app-mac", mac), on);
	const button = page.locator(".topbar .attachments-entry");

	await enter(EMPTY_ROOM);
	await button.waitFor({ timeout: 15_000 });
	const name = await button.getAttribute("aria-label");
	check(name === "Files and Memory", `with no files the entry is named ${JSON.stringify(name)}`);
	await page.locator(".rooms-sidebar .sidebar-home-btn").click();
	await enter(ROOM);
	await button.waitFor({ timeout: 15_000 });
	check((await button.getAttribute("aria-label")) === name, `with ${FILES.length} files the entry keeps its name`);

	for (const scheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		const look = `1280 wide, ${scheme}`;
		const at = await entry(page);
		check(at.inTopBar && at.afterGear, `${look}: the entry is ${at.inTopBar ? "" : "not "}in the top bar, ${at.afterGear ? "" : "not "}right after Room settings`);
		check(at.inSidebar === 0, `${look}: ${at.inSidebar} entries are left in the sidebar`);
		check(at.words === "" && at.iconShown, `${look}: the entry shows ${JSON.stringify(at.words)}, its icon ${at.iconShown ? "shown" : "hidden"}`);
	}
	await page.emulateMedia({ colorScheme: "light" });

	for (const mac of [false, true]) {
		await macLook(mac);
		const look = `1280 wide, ${mac ? "mac app" : "browser"}`;
		const at = await lineup(page);
		check(at.edge === 24, `${look}: the sidebar's text edge is ${at.edge}`);
		check(near(at.logoLeft, mac ? at.edge : 52) && near(at.allRoomsIcon, at.edge) && near(at.roomRow, at.edge), `${look}: the wordmark starts at ${at.logoLeft}, All rooms' icon at ${at.allRoomsIcon}, a room's row at ${at.roomRow}; the edge is ${at.edge}`);
		check(at.allRoomsWord > at.allRoomsIconRight, `${look}: All rooms' word starts at ${at.allRoomsWord}, not after its icon, which ends at ${at.allRoomsIconRight}`);
		check(near(at.logoHeight, LOGO_HEIGHT), `${look}: the logo is ${at.logoHeight} high, not ${LOGO_HEIGHT}`);
	}
	await macLook(false);

	// Enter opens the panel with the focus on its close button; Space there closes it, and the focus is back on the entry.
	const close = page.locator(".att-head .artifact-viewer-close");
	await button.focus();
	await page.keyboard.press("Enter");
	await waitUntil(() => close.evaluate((element) => element === document.activeElement).catch(() => false), "Enter opens Files, with the focus on its close button", 3_000);
	check((await button.count()) === 0, "the entry makes way for the open panel");
	await page.keyboard.press("Space");
	await waitUntil(() => button.evaluate((element) => element === document.activeElement).catch(() => false), "Space closes Files, with the focus back on the entry", 3_000);

	// Narrowing to phone width closes the drawer (sidebar-collapse.tsx), on the
	// media query's change event; the entry stays in the top bar.
	await page.setViewportSize({ width: 390, height: 844 });
	await waitUntil(() => page.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed")), "the phone's drawer starts closed", 5_000);
	const phone = await entry(page);
	const box = await button.boundingBox();
	check(phone.inTopBar && box !== null && box.x >= 0 && box.x + box.width <= 390, `at phone width the entry sits at ${JSON.stringify(box)}, ${phone.inTopBar ? "" : "not "}in the top bar`);
	check(phone.words === "" && phone.iconShown, `at phone width the entry shows ${JSON.stringify(phone.words)}, its icon ${phone.iconShown ? "shown" : "hidden"}`);
	// The entry takes no more width than the gear beside it, so the room's name keeps its room.
	const gearBox = await page.locator(".topbar-actions").getByRole("button", { name: "Room settings" }).boundingBox();
	check(box !== null && gearBox !== null && box.width <= gearBox.width, `at phone width the entry is ${box?.width} wide, the gear ${gearBox?.width}`);
	await button.click();
	await waitUntil(async () => (await close.filter({ visible: true }).count()) === 1, "a tap opens Files at phone width", 3_000);
	passes += 1;

	assert(failures.length === 0, `the room's Files entry:\n  ${failures.join("\n  ")}`);
	console.log("  ok at 1280 wide, light and dark: the entry sits in the top bar after Room settings, an icon alone, and none is left in the sidebar");
	console.log(`  ok in the browser and the mac app's look the pages' icons and the rooms start on the sidebar's text edge, All rooms' word after its icon, and the logo is ${LOGO_HEIGHT} high`);
	console.log("  ok the entry has one name with and without files; Enter opens the panel and Space closes it, the focus kept");
	console.log("  ok at phone width the entry stays in the top bar with the drawer closed, no wider than the gear, and a tap opens the files");
	console.log(`sidebar-files-lineup-ui-smoke: ${passes} checks passed`);
} catch (caught) {
	error = caught;
	console.error(`sidebar-files-lineup-ui-smoke FAILED: ${(caught as Error).message}`);
	if (failures.length > 0 && !(caught as Error).message.includes(failures[0]!)) console.error(`  before that:\n  ${failures.join("\n  ")}`);
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser).catch(() => {});
	await stopRoomStateServer(error);
}
