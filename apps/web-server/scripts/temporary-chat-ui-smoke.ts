// A temporary chat, as a person has it: from the New room window, with what was typed there as its first message; it says
// what it is at its start, has no Memory beside it and no way to be put away; with a file in it the end asks first and
// "Keep it" keeps it; ended, it is gone from the list and the other room stands as it was. Also from the search, on a
// phone's width, and ended there from the room's settings.
// Run: npm run smokes -- temporary-chat-ui

import { chromium } from "playwright";
import { assert, baseUrl, openRoom, requestJson, requests, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";

const names = async () => ((await requestJson("/api/persistent-agents")).body as { displayName: string }[]).map((room) => room.displayName).sort();

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	await openRoom("Garden");
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	const row = page.locator("[data-room]").filter({ hasText: "Temporary chat" });

	await page.getByRole("button", { name: "New room" }).first().click();
	const window = page.getByRole("dialog", { name: "Create room" });
	await window.getByRole("textbox", { name: "First job" }).fill("What rhymes with orange?");
	await window.getByRole("button", { name: "Temporary chat" }).click();
	const start = page.locator(".temporary-chat");
	await start.getByText("Nothing here is noted.").waitFor();
	await waitUntil(() => JSON.stringify(requests).includes("What rhymes with orange?"), "what was typed is its first message");
	assert((await names()).join() === "Garden,Temporary chat", "it has its place in the list");
	assert(await page.getByRole("main").getByRole("button", { name: /^Memory/ }).count() === 0 && await page.getByRole("tab", { name: /^Memory/ }).count() === 0, "no Memory beside it");
	await row.click({ button: "right" });
	const menu = page.getByRole("menu");
	await menu.getByRole("menuitem", { name: "End and delete" }).waitFor();
	assert(await menu.getByRole("menuitem", { name: /Archive|Delete room/ }).count() === 0, "it can only be ended");
	await page.keyboard.press("Escape");
	console.log("ok it starts from the New room window and says what it is");

	await page.locator('input[type="file"]').first().setInputFiles({ name: "rhymes.txt", mimeType: "text/plain", buffer: Buffer.from("door hinge") });
	await page.locator(".composer-staged-card").getByText("rhymes.txt").waitFor();
	const box = page.getByRole("main").locator("textarea").first();
	await box.fill("And this one?");
	await box.press("Enter");
	await waitUntil(() => JSON.stringify(requests).includes("And this one?"), "the file goes with a message");
	await start.getByRole("button", { name: "End and delete" }).click();
	const asks = page.getByRole("alertdialog");
	await asks.getByText("The 1 file in it goes too.").waitFor();
	await asks.getByRole("button", { name: "Keep it" }).click();
	await asks.waitFor({ state: "detached" });
	assert((await names()).length === 2 && await start.count() === 1, "kept, it stands as it was");
	await start.getByRole("button", { name: "End and delete" }).click();
	await asks.getByRole("button", { name: "End and delete" }).click();
	await page.getByText("The temporary chat is deleted.").waitFor();
	assert(await row.count() === 0 && (await names()).join() === "Garden", "ended, it is gone, and the room beside it stays");
	console.log("ok with a file in it the end asks first");

	await page.setViewportSize({ width: 390, height: 844 });
	await page.keyboard.press("ControlOrMeta+k");
	const finder = page.locator(".finder");
	await finder.getByRole("combobox").or(finder.locator("input")).first().fill("incognito");
	await finder.getByText("Temporary chat").first().click();
	await start.getByText("Nothing here is noted.").waitFor();
	await page.locator(".room-name-button").click();
	const settings = page.getByRole("dialog");
	await settings.getByRole("button", { name: "End and delete" }).first().click();
	assert(await settings.getByText("Archive").count() === 0 && await settings.getByRole("button", { name: "Memory", exact: true }).count() === 0, "its settings speak of no memory and no archive");
	await settings.locator(".room-danger-zone").getByRole("button", { name: "End and delete" }).click();
	await page.getByText("The temporary chat is deleted.").waitFor();
	assert((await names()).join() === "Garden", "without a file one press is enough");
	console.log("ok on a phone's width, from the search to the room's settings");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/temporary-chat-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("temporary-chat-ui-smoke passed");
process.exit(0);
