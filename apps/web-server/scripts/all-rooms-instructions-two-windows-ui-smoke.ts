// Instructions for all rooms, open in one window while another place adds a line, as a room's note given to all rooms does:
// Save doesn't take that line away without a word. It says so and keeps what was typed; Discard shows the text as it is
// by now, and Save again replaces it.
// Run: npm run smokes -- all-rooms-instructions-two-windows
import { chromium } from "playwright";
import { assert, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";

const saved = async () => String((await requestJson("/api/settings/instructions")).body.instructions.text);
const elsewhere = (text: string) => requestJson("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text }) });

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	await openRoom("Garden");
	await elsewhere("Be brief.");
	const page = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
	await openAppHome(page, baseUrl);
	await openSettingsFromSidebar(page);
	const settings = page.locator(".settings-overlay");
	await settings.getByRole("button", { name: /Instructions for all rooms/ }).click();
	const box = settings.getByRole("textbox", { name: "Global instructions" }), press = (name: string) => settings.getByRole("button", { name, exact: true }).click();
	const holds = async (text: string) => await waitUntil(async () => await box.inputValue() === text, `the box holds ${JSON.stringify(text)}, not ${JSON.stringify(await box.inputValue())}`);
	await holds("Be brief.");

	await box.fill("Be brief. Use metric units.");
	await elsewhere("Be brief.\n- The user is vegetarian.");
	await press("Save");
	const told = settings.getByText("These instructions were changed somewhere else meanwhile.");
	await told.waitFor();
	assert(await saved() === "Be brief.\n- The user is vegetarian.", "the line added elsewhere is still there");
	assert(await box.inputValue() === "Be brief. Use metric units.", "and so is what was typed");
	await press("Discard");
	await holds("Be brief.\n- The user is vegetarian.");
	console.log("ok a line added elsewhere isn't saved over without a word");

	await box.fill("Mine.");
	await elsewhere("Theirs.");
	await press("Save");
	await told.waitFor();
	await press("Save");
	await waitUntil(async () => await saved() === "Mine.", "a second Save replaces it");
	assert(await told.count() === 0, "and the line about it goes");
	await box.fill("");
	await press("Save");
	await waitUntil(async () => await saved() === "", "nothing in its way, one Save is enough");
	console.log("ok a second Save replaces what stands there");
} catch (error) {
	failure = error;
} finally {
	await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
if (failure) throw failure;
console.log("all rooms instructions two windows ui smoke passed");
process.exit(0);
