// High contrast, as a person has it: chosen in Settings, Appearance, it holds at once and after a reload, in this window
// and another; where nobody chose it follows the device; and on every main screen, light and dark, all words stand out
// from what is behind them by 7 to 1, in the room of every door's colour. Standard draws what it did before.
// Run: npm run smokes -- high-contrast-ui

import { chromium, type Page } from "playwright";
import { faintWords } from "./contrast-measure.js";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";

const contrast = (page: Page) => page.evaluate(() => document.documentElement.dataset.contrast);
const DOORS = ["#e0a82e", "#1d8a57", "#c8508f", "#3b7dd8", "#6e6e6e", "#d2542f"];

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	await openRoom("Garden");
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, colorScheme: "light" });
	const page = await context.newPage(), problems: string[] = [];
	const look = async (where: string) => {
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await page.waitForFunction((dark) => (document.documentElement.dataset.theme !== "light") === dark, colorScheme === "dark");
			await page.waitForTimeout(250);
			const { faint, read } = await faintWords(page, 7);
			assert(read > 5, `${where}: only ${read} pieces of text were found`);
			problems.push(...faint.map((each) => `${where}, ${colorScheme}: "${each.words}" stands out by ${each.ratio} (${each.where})`));
		}
	};
	await openAppHome(page, baseUrl);
	assert(await contrast(page) === "standard", "standard at first");
	await openSettingsFromSidebar(page);
	const settings = page.getByRole("dialog");
	await settings.getByRole("button", { name: "Appearance", exact: true }).click();
	const choice = settings.getByRole("group", { name: "Contrast" });
	await choice.scrollIntoViewIfNeeded();
	const before = await faintWords(page, 7);
	assert(before.faint.length > 0, "the measure finds nothing even where the look is standard, so it measures nothing");
	await choice.getByRole("button", { name: "High" }).click();
	assert(await contrast(page) === "high" && await choice.getByRole("button", { name: "High" }).getAttribute("aria-pressed") === "true", "chosen at once");
	for (const pane of ["Appearance", "General", "AI models", "Skills", "Connectors", "Privacy and data", "Voice"]) {
		await settings.getByRole("button", { name: pane, exact: true }).click();
		await look(`Settings, ${pane}`);
	}
	await page.keyboard.press("Escape");
	console.log("ok chosen in Settings, and every page there reads well");

	await page.reload();
	assert(await contrast(page) === "high", "there after a reload");
	const second = await context.newPage();
	await openAppHome(second, baseUrl);
	assert(await contrast(second) === "high", "in another window too");
	for (const place of ["Scheduled", "All rooms"]) {
		await page.locator(".rooms-sidebar").getByText(place, { exact: true }).click();
		await look(place);
	}
	await page.locator("[data-room]").filter({ hasText: "Garden" }).first().click();
	const box = page.getByRole("main").locator("textarea").first();
	await box.fill("When do the bulbs go in?");
	await box.press("Enter");
	await page.getByText("Noted.").first().waitFor();
	const accents = await page.evaluate(() => document.querySelectorAll(".in-room").length);
	assert(accents > 0, "a room carries its colour");
	await look("a room");
	for (const door of DOORS) {
		// The colours a door gives are set on the room by the page (room-look.ts): each door's in turn.
		const parts = (await import("../../web-ui/src/room-look.js")).roomAccent(door);
		await page.evaluate(({ dark, light, ink }) => { for (const room of document.querySelectorAll<HTMLElement>(".in-room")) for (const [name, value] of [["dark", dark], ["light", light], ["ink", ink]]) room.style.setProperty(`--room-own-${name}`, value!); }, parts);
		await look(`a room with the door ${door}`);
	}
	assert(problems.length === 0, `words too faint:\n${[...new Set(problems)].join("\n")}`);
	console.log("ok every screen reads well, whatever the room's colour");

	const other = await browser.newContext({ viewport: { width: 390, height: 844 }, contrast: "more" });
	const phone = await other.newPage();
	await openAppHome(phone, baseUrl);
	assert(await contrast(phone) === "high", "a device that asks for more contrast gets it by itself");
	await phone.evaluate(() => localStorage.setItem("exxperts.contrast", "standard"));
	await phone.reload();
	assert(await contrast(phone) === "standard", "unless Standard was chosen here");
	console.log("ok follows the device until one is chosen");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/high-contrast-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("high-contrast-ui-smoke passed");
process.exit(0);
