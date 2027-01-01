// Safari, on a Mac and an iPhone, gives a pressed button no focus, and what had it loses it to nothing. Keys that a
// window, a panel or an open file hears for itself then went nowhere, or to what lies below: Escape in a
// file's menu closed the whole file. In the app a pressed button has the focus there too, by mouse and by finger, without a ring around it.
// Run: npm run smokes -- pressed-focus-ui   In Safari's own engine, on a Mac: REAL_WEBKIT=1 before it.

import type { Locator, Page } from "playwright";
import { likeSafari, realWebkit, safariLaunch } from "./like-safari.js";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch } from "./smoke-server-process.js";

await startRoomStateServer();
const browser = await safariLaunch();
let failure: unknown;
const holds = (page: Page, what: Locator) => what.evaluate((one) => document.activeElement === one, undefined, { timeout: 5_000 });
/** A picture enlarged by a press, then its menu left by Escape: only the menu goes, and the next Escape closes the picture. */
async function leavesTheFileAlone(page: Page, press: (what: Locator) => Promise<void>, how: string): Promise<void> {
	const viewer = page.locator(".artifact-viewer"), larger = viewer.getByRole("button", { name: "Zoom in" }), menu = viewer.getByRole("menu", { name: "More for this file" });
	await page.locator('[data-opens-file="file:Flag.png"]').first().click();
	await viewer.waitFor();
	await press(larger);
	assert(await holds(page, larger), `${how}: the pressed button has the focus`);
	assert(!(await larger.evaluate((one) => one.matches(":focus-visible"))), `${how}: and no ring, which is for the keys`);
	await press(viewer.getByRole("button", { name: "More for this file", exact: true }));
	await menu.waitFor();
	await page.keyboard.press("Escape");
	await menu.waitFor({ state: "detached" });
	assert(await viewer.isVisible(), `${how}: Escape leaves the menu, not the file`);
	await press(larger);
	await page.keyboard.press("Escape");
	await viewer.waitFor({ state: "detached" });
}
try {
	const { roomId } = await openRoom("Garden");
	await openRoom("Kitchen");
	const wide = await (await likeSafari(await browser.newContext({ viewport: { width: 1280, height: 850 } }))).newPage();
	const errors: string[] = [];
	wide.on("pageerror", (error) => errors.push(error.message));
	const picture = (await wide.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } })).toString("base64");
	assert((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: "Flag.png", contentBase64: picture }) })).status === 200, "the picture is in the room");

	await openAppHome(wide, baseUrl);
	const make = wide.getByRole("main").getByRole("button", { name: "New room" }).filter({ visible: true }).last();
	await make.click();
	const window_ = wide.locator('[aria-modal="true"]');
	await window_.waitFor();
	await wide.keyboard.type("Plan");
	await wide.keyboard.press("Escape");
	await window_.waitFor({ state: "detached" });
	await waitUntil(() => holds(wide, make), "a window closed by Escape gives the keys back to what opened it");
	const ring = () => wide.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
	assert(await ring() === "none", `opened by mouse, written in and left by Escape, it has no ring, got ${await ring()}`);
	await wide.keyboard.press("Tab");
	await wide.keyboard.press("Shift+Tab");
	assert(await holds(wide, make) && await ring() === "solid", `gone to by keys it has its ring, got ${await ring()}`);
	console.log("ok a window gives the keys back to the button that opened it, and only the keys show a ring");

	await wide.locator("[data-room]").filter({ hasText: "Garden" }).first().click();
	await openRoomPanel(wide, "Files");
	await leavesTheFileAlone(wide, (what) => what.click(), "by mouse");
	console.log("ok Escape in a panel leaves what is on top alone, also after a button in it was pressed");

	const box = wide.getByRole("main").locator(".composer textarea").first();
	await box.fill("Half a sentence");
	await box.click();
	await wide.keyboard.type(", and more");
	assert(await holds(wide, box) && (await box.inputValue()).includes("and more"), "a field that is pressed is typed in as before");
	console.log("ok a field keeps what a press on it does");

	// Native drags begin with the press itself, so the press on a row is left to the browser.
	const order = () => wide.locator(".rooms-sidebar [data-room]").evaluateAll((rows) => rows.map((one) => one.getAttribute("data-room")));
	const [first, second] = await order(), rowAt = async (at: number) => (await wide.locator(".rooms-sidebar [data-room]").nth(at).boundingBox())!;
	const from = await rowAt(0), to = await rowAt(1);
	await wide.mouse.move(from.x + 60, from.y + from.height / 2);
	await wide.mouse.down();
	await wide.mouse.move(to.x + 60, to.y + to.height / 2 + 4, { steps: 6 });
	await wide.mouse.move(to.x + 60, to.y + to.height - 3, { steps: 3 });
	await waitUntil(async () => (await order())[1] === first, "the room moves under the pointer");
	await wide.mouse.up();
	await waitUntil(async () => (await order()).join() === [second, first].join(), "a room dragged to another place stays there");
	console.log("ok a room is dragged to another place as before");

	const phone = await (await likeSafari(await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }))).newPage();
	phone.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(phone, baseUrl);
	await phone.goto(wide.url());
	await openRoomPanel(phone, "Files");
	await leavesTheFileAlone(phone, (what) => what.tap(), "by finger");
	console.log("ok the same by finger, on a phone");
	assert(errors.length === 0, `no page error, got ${errors.join("; ")}`);
} catch (error) {
	failure = error;
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log(`pressed-focus-ui-smoke passed${realWebkit ? " in WebKit itself" : ""}`);
process.exit(0);
