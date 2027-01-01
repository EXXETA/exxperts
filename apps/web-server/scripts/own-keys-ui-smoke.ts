// One's own shortcuts, as a person has them: a press on the keys in Shortcuts takes the next ones pressed; the new ones
// work at once, after a reload and in another window, and the old ones no more; what the browser takes, what another row
// has and a letter alone are refused with a reason; Esc leaves them, and "Set back" gives the first ones again.
// Run: npm run smokes -- own-keys-ui

import { chromium } from "playwright";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	await openRoom("Garden");
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	const window = page.getByRole("dialog", { name: "Shortcuts" }), finder = page.getByRole("dialog", { name: "Find" });
	const keysOf = (what: string) => window.getByRole("row").filter({ hasText: what }).getByRole("button", { name: /^Change the keys/ });
	const says = window.getByRole("status");
	await page.keyboard.press("Control+/");
	const search = keysOf("Find a room, a note or a message");
	assert(await search.innerText() === "Ctrl+K", "the first keys");
	assert(await window.getByRole("row").filter({ hasText: "Stop the answer" }).getByRole("button").count() === 0, "Esc can't be given away");
	await search.click();
	await says.filter({ hasText: "Press the new keys" }).waitFor();
	for (const [press, reason] of [["Control+c", "Ctrl+C belongs to the browser"], ["Control+b", "Ctrl+B is taken: “Show the sidebar, or hide it”"], ["j", "Press Ctrl and a letter"], ["Control+5", "Press Ctrl and a letter"]] as const) {
		await page.keyboard.press(press);
		await says.filter({ hasText: reason }).waitFor();
	}
	assert(await page.locator(".rooms-sidebar").isVisible(), "a refused key does nothing else");
	await page.keyboard.press("Escape");
	assert(await window.isVisible() && await search.innerText() === "Ctrl+K", "Esc leaves the keys and the window");
	console.log("ok what can't be is refused with its reason");

	// The keys of Find are taken too, and don't open it over the row that waits.
	const other = keysOf("Show the sidebar, or hide it");
	await other.click();
	await page.keyboard.press("Control+k");
	await says.filter({ hasText: "Ctrl+K is taken: “Find a room, a note or a message”" }).waitFor();
	assert(await finder.count() === 0, "Find opens over the row that waits for new keys");
	// "ß" as a capital is two letters: it is kept as it is, also by the next start.
	await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "ß", ctrlKey: true, bubbles: true, cancelable: true })));
	await other.filter({ hasText: "Ctrl+ß" }).waitFor();
	await page.reload();
	await page.locator("[data-room]").first().waitFor();
	await page.keyboard.press("Control+/");
	assert(await other.innerText() === "Ctrl+ß", `kept by a reload: ${await other.innerText()}`);
	await window.getByRole("button", { name: /first keys back/ }).click();
	await other.filter({ hasText: "Ctrl+B" }).waitFor();

	await search.click();
	await page.keyboard.press("Control+Shift+F");
	await search.filter({ hasText: "Ctrl+Shift+F" }).waitFor();
	const sidebar = keysOf("Show the sidebar, or hide it");
	await sidebar.focus();
	await page.keyboard.press("Enter");
	await page.keyboard.press("Control+k");
	await sidebar.filter({ hasText: "Ctrl+K" }).waitFor();
	await page.keyboard.press("Escape");
	await window.waitFor({ state: "detached" });
	const works = async (where: typeof page) => {
		await where.keyboard.press("Control+Shift+F");
		await where.getByRole("dialog", { name: "Find" }).waitFor();
		await where.keyboard.press("Escape");
		await where.getByRole("dialog", { name: "Find" }).waitFor({ state: "detached" });
		await where.keyboard.press("Control+k");
		await where.getByRole("button", { name: "Show sidebar" }).waitFor();
		assert(await where.getByRole("dialog", { name: "Find" }).count() === 0, "Ctrl+K is the sidebar's now");
		assert((await where.getByRole("button", { name: "Show sidebar" }).getAttribute("title"))!.includes("Ctrl+K"), "a button's tooltip says the new keys");
		await where.keyboard.press("Control+k");
		await where.getByRole("button", { name: "Hide sidebar" }).waitFor();
	};
	await works(page);
	await page.reload();
	await page.locator("[data-room]").first().waitFor();
	await works(page);
	const second = await context.newPage();
	await openAppHome(second, baseUrl);
	await works(second);
	console.log("ok the new ones work at once, after a reload and in another window");

	await page.keyboard.press("Control+/");
	const back = (what: string) => window.getByRole("row").filter({ hasText: what }).getByRole("button", { name: /first keys back/ });
	await back("Find a room, a note or a message").click();
	await search.filter({ hasText: "Ctrl+K" }).waitFor();
	assert(await sidebar.innerText() === "Ctrl+B", "the row that had them goes back too");
	assert(await window.getByRole("button", { name: /first keys back/ }).count() === 0, "nothing is left to set back");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Control+k");
	await finder.waitFor();
	console.log("ok set back");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/own-keys-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("own-keys-ui-smoke passed");
process.exit(0);
