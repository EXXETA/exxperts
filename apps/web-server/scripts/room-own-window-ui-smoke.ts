// A room opens in a window of its own, and nowhere is there a way to two rooms side by side. In the desktop app the
// room's menu in the list does it, on a Mac and on Windows, with the words begun in the box; its bar has no button for it.
// In a browser that menu opens the room in a tab of its own. Two rooms that stood side by side before the page was
// loaded anew are one room again, and the words begun in both are there.
// Run: npm run smokes -- room-own-window-ui
import { chromium, type Page } from "playwright";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { onTheStrip } from "./fuzz/page-faults.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";
import { shellCalls, standInShell } from "./smoke-shell-stand-in.js";

const APP = (system: string) => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0`;
const SYSTEMS = { Mac: APP("Macintosh; Intel Mac OS X 10_15_7"), Windows: APP("Windows NT 10.0; Win64; x64") };

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	const garden = await openRoom("Garden"), kitchen = await openRoom("Kitchen");
	const open = async (userAgent?: string): Promise<Page> => {
		const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block", ...(userAgent ? { userAgent } : {}) })).newPage();
		page.setDefaultTimeout(10_000);
		if (userAgent) await standInShell(page);
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${garden.roomId}`);
		await box(page).waitFor();
		return page;
	};
	const box = (page: Page) => page.locator(".workbench:not(.room-frame) > .main .composer textarea").first();
	const row = (page: Page, name: string) => page.locator(".rooms-sidebar [data-room]").filter({ hasText: name }).first();
	const holds = (page: Page, words: string) => waitUntil(async () => await box(page).inputValue() === words, `the box holds "${words}"`);
	const menuOf = async (page: Page, name: string): Promise<string[]> => {
		await row(page, name).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Room settings", exact: true }).waitFor();
		const lines = await page.getByRole("menuitem").allTextContents();
		await page.keyboard.press("Escape");
		return lines;
	};
	const pops = (page: Page) => shellCalls(page, "rooms.popOut");
	const NAME = "New window";

	for (const [system, userAgent] of Object.entries(SYSTEMS)) {
		const page = await open(userAgent);
		const lines = await menuOf(page, "Kitchen");
		assert(lines.includes(NAME) && !lines.some((line) => /beside|new tab/.test(line)), `${system}: the room's menu has the one way, got ${lines.join()}`);
		assert(await page.getByRole("button", { name: NAME, exact: true }).count() === 0, `${system}: and the bar has no button for it`);
		const pop = async (name: string) => {
			const before = (await pops(page)).length;
			await row(page, name).click({ button: "right" });
			await page.getByRole("menuitem", { name: NAME, exact: true }).click();
			await waitUntil(async () => (await pops(page)).length === before + 1, `${system}: one press opens ${name}`);
			return (await pops(page)).at(-1)!;
		};
		await box(page).fill("Which roses");
		assert((await pop("Kitchen"))[0] === kitchen.roomId, `${system}: another room goes into its own window`);
		await holds(page, "Which roses");
		const [room, begun] = await pop("Garden");
		assert(room === garden.roomId && JSON.parse(String(begun)).text === "Which roses", `${system}: the open room goes with the words begun, got ${room}, ${begun}`);
		await holds(page, "");
		// The bar moves the window, and a press on what lies over it must not. As narrow as the app gets, and in the room's own window.
		await page.setViewportSize({ width: 720, height: 540 });
		for (const at of [`#/room/${garden.roomId}`, `?small&own#/room/${garden.roomId}`]) {
			await page.goto(`${baseUrl}/${at}`);
			await box(page).click();
			await page.keyboard.press(system === "Mac" ? "Meta+k" : "Control+k");
			await page.locator("input[aria-label=Find]").waitFor();
			const dead = await page.evaluate(onTheStrip);
			assert(dead.length === 0, `${system}, ${at}: the search can be pressed, got ${dead.join()}`);
		}
		// Large, it has the side panel: closed and open its button stands at one spot, so a second press there never sends the room back.
		await page.setViewportSize({ width: 1400, height: 800 });
		await page.goto(`${baseUrl}/?small&own#/room/${garden.roomId}`);
		await page.reload();
		await box(page).click();
		await page.keyboard.press("Escape");
		const side = page.locator(".workbench .side-button:not(.panel-picture *, .still-picture *, .page-left *)").filter({ visible: true });
		const stands = async (name: string) => { await waitUntil(async () => await side.count() === 1 && await side.getAttribute("aria-label") === name, `${system}, its own window: "${name}"`); const { x, y } = (await side.boundingBox())!; return { x, y }; };
		const first = (await side.first().getAttribute("aria-label", { timeout: 15_000 }))!, other = first === "Show panel" ? "Hide panel" : "Show panel", was = await stands(first);
		for (const name of [other, first]) {
			await page.mouse.click(was.x + 18, was.y + 18);
			const is = await stands(name);
			assert(Math.abs(is.x - was.x) <= 18 && Math.abs(is.y - was.y) <= 18, `${system}, its own window: "${name}" stands where "${first}" was pressed, got ${JSON.stringify([was, is])}`);
		}
		const level = await page.evaluate(() => [...document.querySelectorAll(".workbench > .main > .topbar > .left, .topbar-actions button, .att-head .side-button")].filter((one) => one.checkVisibility()).map((one) => { const box = one.getBoundingClientRect(); return Math.round(box.top + box.height / 2); }));
		assert(level.length > 3 && new Set(level).size === 1, `${system}, its own window: the row is level, got ${level.join()}`);
		await page.context().close();
		console.log(`ok ${system}: a room opens in a window of its own from its menu, and the search can be pressed in both`);
	}

	const page = await open();
	await box(page).fill("Half a sentence");
	const lines = await menuOf(page, "Kitchen");
	assert(lines.includes("New tab") && !lines.some((line) => /beside|New window/.test(line)), `in a browser the menu offers a tab, got ${lines.join()}`);
	await row(page, "Kitchen").click({ button: "right" });
	const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("menuitem", { name: "New tab", exact: true }).click()]);
	await box(tab).waitFor();
	assert(tab.url().endsWith(`#/room/${kitchen.roomId}`) && await box(tab).inputValue() === "", `the room is there in its own tab, got ${tab.url()}`);
	await tab.close();
	assert(page.url().endsWith(`#/room/${garden.roomId}`), "and the first tab stays where it was");
	await holds(page, "Half a sentence");
	console.log("ok in a browser a room opens in a tab of its own");

	console.log("room-own-window-ui-smoke: PASS");
} catch (caught) {
	failure = caught;
	console.error(`room-own-window-ui-smoke FAILED: ${(caught as Error).message}`);
} finally {
	await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
process.exit(failure ? 1 : 0);
