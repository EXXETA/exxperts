// The app on a paired phone, held in one hand:
// A1  the phone starts on its rooms: the bar with its four places, 48 px each and Rooms marked; no drawer button; a room
//     whose question waits is counted there and stands above the rooms
// A2  one tap opens that room, where the bar is gone and Back is there; Run once runs the command, the finished answer
//     shows, Back leads to the rooms and the count is gone
// A3  Not now: the command doesn't run and the room answers on
// A4  another room's question shows on Back while the person is in a room, and a note says it over the chat, sideways too,
//     where the list of rooms isn't in sight either; Back goes to the page they came from
// A5  the keyboard: the bar goes while it is up and comes back; a room's newest line stays in view above the box
// A6  More: Usage, this phone, Settings, with the bar under it still in use; a room's settings are behind its ⋯; no line asks the phone to choose a folder
// A7  a notification's address opens its room in the open app, and Back from there is the rooms; #/settings/phone opens
//     Settings at this phone
// A8  a phone that slept: its connection still says open and carries nothing; back in view, what the room answered
//     meanwhile shows within a few seconds, with the draft and no warning [control: nothing new came while it slept]
// A9  a phone that can only look: told so on its rooms, no question can be answered from it, and the question still waits
// A11 a question still open at the computer: opening the room on the phone brings it along, the computer says the room is
//     open elsewhere, and the phone's yes runs it, though its list of rooms is from before the conversation began; a phone that can only look leaves it at the computer
// A12 the phone's own Back closes what lies on top first: a room's settings, its panel, the More sheet, and a half-written
//     task only at the second time, after saying so; with nothing on top it leaves the room
// A13 without a connection the page says so within seconds, in a room too, and the line goes by itself once it is back
// A14 turned sideways: the bar, no sidebar beside the page
// A15 a job's own answer box stays above the keyboard with its button in the room, the way Android opens a
//     keyboard and the way an iPhone does
// A16 set to viewing only while it is in a room, also out of reach, it says so and shows the room to read; full access opens
//     the room again with what was written
// A17 the screen left behind keeps the question and shows what came of it, and a room made elsewhere appears by itself
// A18 sideways, a room's Files and Memory are as tall as the screen, Memory's own menu opens inside them, and every line of
//     More can be reached
// A19 Search asks all rooms, in a window as tall as the screen, whose box stays above the keyboard
// A10 a narrow window at the computer has no bar and keeps the drawer button
// A20 a phone that can only look gets no file: a picture from a room's files is its name, Usage offers no download, and
//     nothing it asks for is refused; the picture on the room's door still shows
import fs from "node:fs";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { assert, openPhoneWorld, PHONE_SCREEN } from "./phone-smoke-parts.js";
import { closeAskAll, doorSaying } from "./smoke-all-rooms.js";
import { waitEvery } from "./smoke-wait.js";
import { openRoomPanel, panelStill } from "./smoke-open-app.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

const world = await openPhoneWorld();
const browser = await chromium.launch();
const failed: string[] = [];
const row = async (name: string, run: () => Promise<void>) => {
	try {
		await run();
		console.log(`ok   ${name}`);
	} catch (error) {
		failed.push(name);
		console.log(`FAIL ${name}: ${(error as Error).stack}`);
	}
};
const waitUntil = waitEvery(100);
const file = (name: string) => path.join(world.home, "Documents", name);
let answerNow = () => {};
const held = new Promise<void>((resolve) => { answerNow = resolve; });
let askNow = () => {};
const quiet = new Promise<void>((resolve) => { askNow = resolve; });
world.scripts.push(
	{ when: "Save the list", legs: [{ tool: "bash", args: { command: "printf milk > list.txt" } }, { say: "Saved. Milk is on the list." }] },
	{ when: "Save the plan", legs: [{ tool: "bash", args: { command: "printf plan > plan.txt" } }, { say: "All right, I left it." }] },
	{ when: "Water the plants", legs: [{ tool: "bash", args: { command: "printf wet > water.txt" } }, { say: "The plants are watered." }] },
	{ when: "Save the bill", legs: [{ tool: "bash", args: { command: "printf bill > bill.txt" }, hold: quiet }, { say: "The bill is saved." }] },
	{ when: "Tell me a long story", legs: [{ say: `${"Once upon a time there was a garden. ".repeat(120)}The end.` }] },
	{ when: "Think it over", legs: [{ say: "I thought it over: yes.", hold: held }] },
);

try {
	const travel = await world.room("Travel", { commands: true }), kitchen = await world.room("Kitchen");
	const { page, context } = await world.phone(browser, { deviceScaleFactor: 1 });
	page.setDefaultTimeout(15_000);
	const threw: string[] = [];
	page.on("pageerror", (error) => threw.push(error.message));
	const bar = page.locator(".phone-bar"), back = page.locator(".topbar-home-btn"), box = page.locator(".composer textarea").first();
	const place = (name: string) => bar.locator(".phone-bar-place").filter({ hasText: name });
	const badge = place("Rooms").locator(".phone-badge");
	const say = async (words: string) => {
		await box.fill(words);
		await page.locator(".send-btn:enabled").first().click();
	};
	/** The room itself, not its frame while it opens. */
	const inRoom = async () => { await page.locator(".workbench:not(.room-frame) .composer textarea").first().waitFor(); };
	const hash = () => new URL(page.url()).hash;
	const goTo = async (address: string) => { await page.evaluate((next) => { window.location.hash = next; }, address); };
	const press = (name: string) => page.getByRole("button", { name, exact: true }).click();

	await page.goto(world.phoneUrl);
	await bar.waitFor();
	assert(hash() === "#/rooms", `the phone starts on its rooms: ${hash()}`);
	await page.getByRole("link", { name: "Open Travel", exact: true }).click();
	await inRoom();
	await say("Save the list");
	await page.getByRole("button", { name: "Run once", exact: true }).waitFor();
	await back.click();
	await bar.waitFor();

	await row("A1 the bar is in reach, and the door of the waiting room says so", async () => {
		await badge.waitFor();
		assert(await badge.innerText() === "1", `one room is counted: ${await badge.innerText()}`);
		assert(await place("Rooms").getAttribute("aria-label") === "Rooms, 1 room waits for you", "the count is said");
		assert(await place("Rooms").getAttribute("aria-current") === "page", "Rooms is marked as the page");
		assert(await bar.evaluate((element) => /^rgb\(/.test(getComputedStyle(element).backgroundColor)), "nothing of the page shows through the bar");
		for (const name of ["Rooms", "Search", "Scheduled", "More"]) {
			const at = (await place(name).boundingBox())!;
			assert(at.width >= 48 && at.height >= 48, `${name} is a finger wide: ${JSON.stringify(at)}`);
			assert(at.y > PHONE_SCREEN.viewport!.height * 0.85, `${name} is at the bottom`);
		}
		assert(!(await page.locator(".sidebar-toggle-floating").isVisible()), "no drawer button");
		await doorSaying(page, "Waits for you").filter({ hasText: "Travel" }).waitFor();
		assert(await page.locator(".phone-welcome").count() === 0, "nothing else is offered while a room waits");
	});

	await row("A2 one tap opens the room, one more answers, and Back is the rooms with nothing counted", async () => {
		await page.getByRole("link", { name: "Open Travel", exact: true }).click();
		await page.getByRole("button", { name: "Run once", exact: true }).waitFor();
		assert(!(await bar.isVisible()), "no bar in a room");
		const at = (await back.boundingBox())!;
		assert(at.width >= 44 && at.height >= 44, `Back is a finger wide: ${JSON.stringify(at)}`);
		assert(await back.getAttribute("aria-label") === "Back to Rooms", `Back says where: ${await back.getAttribute("aria-label")}`);
		assert(await back.locator(".topbar-waiting").count() === 0, "the open room's own question is not counted on Back");
		for (const place of ["Memory", "Files"]) {
			await page.locator(".room-places").getByRole("tab", { name: place, exact: true }).click();
			await page.locator(".attachments-panel [data-tone=asks]").getByRole("button").click({ timeout: 5_000 });
			await page.locator(".attachments-panel").waitFor({ state: "hidden" });
			await page.getByRole("button", { name: "Run once", exact: true }).waitFor();
		}
		// The card takes no answer in its first moment, so a tap meant for something else gives nothing.
		await page.waitForTimeout(1200);
		await press("Run once");
		await page.getByRole("main").getByText("Saved. Milk is on the list.").waitFor();
		assert(fs.readFileSync(file("list.txt"), "utf8") === "milk", "the command ran");
		await back.click();
		await bar.waitFor();
		assert(hash() === "#/rooms", `Back is the rooms: ${hash()}`);
		await badge.waitFor({ state: "detached" });
		await page.locator(".phone-welcome").waitFor();
	});

	await row("A3 Not now runs nothing, and the room answers on", async () => {
		await goTo(`#/room/${travel}`);
		await inRoom();
		await say("Save the plan");
		await page.getByRole("button", { name: "Not now", exact: true }).waitFor();
		await page.waitForTimeout(1200);
		await press("Not now");
		await page.getByRole("main").getByText("All right, I left it.").waitFor();
		assert(!fs.existsSync(file("plan.txt")), "the command did not run");
	});

	await row("A4 another room's question shows on Back and in a note, sideways too, and Back goes where the person came from", async () => {
		await say("Save the bill");
		await back.click();
		await bar.waitFor();
		await place("Rooms").click();
		await page.getByRole("link", { name: "Open Kitchen", exact: true }).click();
		await inRoom();
		await page.setViewportSize({ width: 844, height: 390 });
		askNow();
		await page.locator(".room-asks-note").getByRole("button", { name: "Open Travel" }).waitFor();
		await page.setViewportSize(PHONE_SCREEN.viewport!);
		await back.locator(".topbar-waiting").waitFor();
		assert(await back.getAttribute("aria-label") === "Back to Rooms. Another room waits for you", `Back says so: ${await back.getAttribute("aria-label")}`);
		await back.click();
		await bar.waitFor();
		assert(hash() === "#/rooms", `Back is the page it came from: ${hash()}`);
		assert(await place("Rooms").getAttribute("aria-current") === "page", "Rooms is marked");
	});

	const { width, height } = PHONE_SCREEN.viewport!;
	await row("A5 the keyboard takes the bar's place, and the newest line stays above the box", async () => {
		await place("Search").click();
		await page.getByText("Ask all rooms", { exact: true }).first().click();
		const asks = page.locator(".ask-window");
		await asks.locator("textarea").click();
		await page.setViewportSize({ width, height: height - 320 });
		await waitUntil(async () => { const at = (await asks.locator(".composer-box").boundingBox())!; return at.y >= 0 && at.y + at.height <= height - 320; }, "A19 its box stays above the keyboard");
		await bar.waitFor({ state: "hidden" });
		await page.setViewportSize({ width, height });
		await bar.waitFor();
		await closeAskAll(page);
		await goTo(`#/room/${kitchen}`);
		await inRoom();
		await say("Tell me a long story");
		await page.getByText("The end.").waitFor();
		const messages = page.locator(".messages");
		const under = () => messages.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
		await page.waitForTimeout(1500);
		await messages.evaluate((el) => { el.scrollTop = el.scrollHeight; });
		await box.click();
		await page.setViewportSize({ width, height: height - 320 });
		await page.waitForTimeout(500);
		assert(await under() < 4, `the newest line is in view: ${await under()} px under`);
		await page.setViewportSize({ width, height });
	});

	await row("A6 More and the room's name hold the rest, and nothing asks the phone for a folder", async () => {
		assert(await page.locator(".room-workspace-nudge").count() === 0, "no folder line in a room without one");
		await page.locator(".topbar .room-name-button").click();
		await page.getByRole("dialog").filter({ hasText: "Room settings" }).first().waitFor();
		await page.keyboard.press("Escape");
		await back.click();
		await place("More").click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await sheet.getByRole("button", { name: "Usage" }).click();
		await page.locator(".settings-dialog .use-page").waitFor();
		assert(hash() === "#/rooms", `Usage stands over the page there is: ${hash()}`);
		await page.locator(".settings-dialog-close").filter({ visible: true }).click();
		await page.locator(".settings-overlay").waitFor({ state: "detached" });
		// The bar stays in sight under the open sheet, so it has to answer a tap there too.
		await place("More").click();
		await sheet.waitFor();
		await place("Rooms").click();
		await sheet.waitFor({ state: "detached" });
		assert(hash() === "#/rooms", `Rooms from under the open sheet: ${hash()}`);
		await place("More").click();
		await sheet.waitFor();
		await place("More").click();
		await sheet.waitFor({ state: "detached" });
		await place("More").click();
		await sheet.getByRole("button", { name: "Settings" }).click();
		await page.locator(".settings-overlay").waitFor();
		await page.keyboard.press("Escape");
		await page.locator(".settings-overlay").waitFor({ state: "detached" });
	});

	await row("A7 a notification's address opens its room, Back is the rooms, and #/settings/phone is this phone's page", async () => {
		await place("Scheduled").click();
		await page.getByRole("heading", { name: "Scheduled" }).first().waitFor();
		await goTo(`#/room/${kitchen}`);
		await inRoom();
		await back.click();
		await bar.waitFor();
		assert(hash() === "#/rooms", `Back is the rooms: ${hash()}`);
		await goTo("#/settings/phone");
		await page.locator(".settings-overlay").getByRole("heading", { name: "This phone" }).waitFor();
		assert(hash() === "#/rooms", `the address is that of the page behind it: ${hash()}`);
		await page.locator(".settings-overlay").getByRole("button", { name: "Close" }).first().click();
		await page.locator(".settings-overlay").waitFor({ state: "detached" });
	});

	await row("A8 a phone that slept shows what came meanwhile, with the draft and no warning", async () => {
		const asleep = await context.newPage();
		asleep.setDefaultTimeout(15_000);
		let sockets = 0, slept = 0;
		await asleep.routeWebSocket(/\/ws\?/, (phone) => {
			const server = phone.connectToServer(), mine = ++sockets;
			// The connections of before the sleep carry nothing from it on, and nobody is told.
			const carries = () => mine > slept;
			phone.onMessage((message) => { if (carries()) server.send(message); });
			server.onMessage((message) => { if (carries()) phone.send(message); });
		});
		const shown = (is: "hidden" | "visible") => asleep.evaluate(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${JSON.stringify(is)} }); document.dispatchEvent(new Event("visibilitychange"));`);
		await asleep.goto(`${world.phoneUrl}/#/room/${kitchen}`);
		const its = asleep.locator(".composer textarea").first();
		await its.fill("Think it over");
		await asleep.locator(".send-btn:enabled").first().click();
		await asleep.locator(".stop-btn").waitFor();
		await its.fill("half a thought");
		await shown("hidden");
		slept = sockets;
		answerNow();
		await asleep.waitForTimeout(3500);
		const answer = asleep.getByRole("main").getByText("I thought it over: yes.");
		assert(await answer.count() === 0, "nothing came while it slept");
		const woke = Date.now();
		await shown("visible");
		await answer.first().waitFor({ timeout: 6000 });
		console.log(`     live again after ${Date.now() - woke} ms`);
		assert(await its.inputValue() === "half a thought", `the draft stays: ${await its.inputValue()}`);
		assert(await asleep.getByRole("alert").count() === 0, "no warning for a sleep");
		// Words left in the box of a page that closes come back on the next one.
		await its.fill("");
		await shown("hidden");
		await asleep.close();
	});

	await row("A9 a phone that can only look is told so, and the question still waits", async () => {
		const looks = await world.phone(browser, { deviceScaleFactor: 1, capability: "read-only" });
		await looks.page.goto(world.phoneUrl);
		await looks.page.getByText("This phone can only look.").waitFor();
		const reads = looks.page.locator(".look-room"), offersAnAnswer = () => looks.page.getByRole("button", { name: "Run once", exact: true }).count();
		await looks.page.getByRole("link", { name: "Open Travel", exact: true }).click();
		await reads.getByText("This room waits for your answer. This phone can only look.").waitFor();
		await reads.locator(".bubble.user").first().waitFor();
		assert(await offersAnAnswer() === 0 && await looks.page.locator(".composer").count() === 0, "it shows the conversation, with no answer to give and no box");
		await reads.getByRole("button", { name: "Memory" }).click();
		await looks.page.locator(".memory-panel").waitFor();
		await looks.page.keyboard.press("Escape");
		await looks.page.locator(".memory-panel").waitFor({ state: "detached" });
		await looks.page.evaluate("window.history.back()");
		await looks.page.getByRole("region", { name: "Rooms" }).getByText("Kitchen", { exact: true }).waitFor();
		await looks.page.evaluate((next) => { window.location.hash = next; }, `#/room/${travel}`);
		await reads.waitFor();
		assert(await offersAnAnswer() === 0, "nor by the room's address");
		await reads.locator(".topbar-home-btn").click();
		await looks.page.getByRole("link", { name: "Open Kitchen", exact: true }).waitFor();
		assert(await looks.page.getByRole("button", { name: /New room|Room settings/ }).filter({ visible: true }).count() === 0, "and nothing is offered that would be refused");
		assert(!fs.existsSync(file("bill.txt")), "nothing ran");
		await looks.context.close();
		await place("Rooms").click();
		await badge.waitFor();
	});

	await row("A10 a narrow window at the computer has no bar", async () => {
		const narrow: Page = await (await browser.newContext({ viewport: PHONE_SCREEN.viewport })).newPage();
		await narrow.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await narrow.locator(".sidebar-toggle-floating").waitFor();
		await doorSaying(narrow, "Waits for you").waitFor();
		assert(await narrow.locator(".phone-bar").count() === 0, "no bar");
		await narrow.context().close();
	});
	await row("A16 set to viewing only inside a room it says so at once, and full access opens the room again with the draft", async () => {
		const mine = await world.phone(browser, { deviceScaleFactor: 1 });
		const id = (await world.json("/api/remote/devices")).body.devices.at(-1).id as string;
		const may = async (capability: string) => assert((await world.json("/api/remote/devices/capability", { method: "POST", json: { id, capability } })).status === 200, `it is set to ${capability}`);
		const its = mine.page.locator(".composer textarea").first();
		await mine.page.goto(`${world.phoneUrl}/#/room/${kitchen}`);
		await mine.page.locator(".workbench:not(.room-frame) .composer textarea").first().waitFor();
		await its.fill("half a message");
		for (const lost of [false, true]) {
			// The second time while the phone is out of reach, so nothing tells it.
			if (lost) await mine.context.setOffline(true);
			await may("read-only");
			if (lost) await mine.context.setOffline(false);
			await mine.page.locator(".look-room").getByText("This phone can only look.").waitFor({ timeout: 20_000 });
			await mine.page.locator(".look-room .bubble.user").first().waitFor();
			await may("full");
			await its.waitFor({ timeout: 20_000 });
			assert(await its.inputValue() === "half a message", `the draft is kept: ${await its.inputValue()}`);
		}
		await mine.context.close();
	});

	await row("A17 the screen left behind keeps the question and shows the answer given at the other, and a room made elsewhere appears", async () => {
		const asks = await world.room("Pantry", { commands: true });
		world.scripts.push({ when: "Count the jars", legs: [{ tool: "bash", args: { command: "echo jars" } }, { say: "There are nine jars." }] });
		const desk = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
		desk.setDefaultTimeout(15_000);
		await desk.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await desk.getByRole("link", { name: "Open Pantry", exact: true }).waitFor();
		await goTo(`#/room/${asks}`);
		await page.locator(".workbench:not(.room-frame) .title").filter({ hasText: "Pantry" }).waitFor();
		await say("Count the jars");
		await page.getByRole("button", { name: "Run once", exact: true }).waitFor();
		await desk.evaluate((next) => { window.location.hash = next; }, `#/room/${asks}`);
		const yes = desk.getByRole("button", { name: /^Run once/ });
		await yes.waitFor();
		await page.getByText("This question waits on your computer.").waitFor();
		await page.getByText("Waits for your answer on your computer").waitFor();
		await page.waitForTimeout(2500);
		assert(await page.getByText("echo jars").count() === 1, "the question stays, without its buttons");
		await desk.waitForTimeout(1200);
		await yes.click();
		await page.getByRole("main").getByText("There are nine jars.").waitFor();
		await page.getByText("Waits for your answer on your computer").waitFor({ state: "detached" });
		// With the answer done nothing keeps the phone out, so it has the room again by itself.
		await page.getByText("This question waits on your computer.").waitFor({ state: "detached" });
		await inRoom();
		await back.click();
		await desk.evaluate(() => { window.location.hash = "#/rooms"; });
		await desk.getByRole("link", { name: "Open Pantry", exact: true }).waitFor();
		await world.room("Cellar");
		await desk.getByRole("link", { name: "Open Cellar", exact: true }).waitFor();
		await desk.context().close();
	});

	await row("A18 sideways, Files and Memory stand beside the room in full height, and More can be scrolled", async () => {
		await goTo(`#/room/${kitchen}`);
		await inRoom();
		await page.setViewportSize({ width: PHONE_SCREEN.viewport!.height, height: PHONE_SCREEN.viewport!.width });
		await openRoomPanel(page, "Files");
		const at = (await page.locator(".attachments-panel").boundingBox())!;
		assert(at.y === 0 && at.height === PHONE_SCREEN.viewport!.width, `the panel is as tall as the screen: ${JSON.stringify(at)}`);
		await page.locator(".attachments-panel [data-tab=memory]").click();
		await page.getByRole("button", { name: "More for memory" }).click();
		// Measured once it stands: it grows a little as it opens.
		const opened = page.locator(".memory-more > [role=menu]");
		await opened.evaluate((element) => Promise.all(element.getAnimations().map((each) => each.finished)));
		const menu = (await opened.boundingBox())!;
		assert(menu.x >= at.x && menu.x + menu.width <= at.x + at.width, `Memory's own menu opens inside the panel: ${JSON.stringify(menu)}`);
		await page.keyboard.press("Escape");
		await page.evaluate("window.history.back()");
		await page.locator(".attachments-panel").waitFor({ state: "detached" });
		assert(hash() === `#/room/${kitchen}`, `Back closes the panel alone, and the room stays: ${hash()}`);
		await back.click();
		await place("More").click();
		const more = page.getByRole("dialog", { name: "More" });
		// Sideways, a browser's own bars leave a phone little more than this.
		await page.setViewportSize({ width: 740, height: 320 });
		await panelStill(page);
		await more.evaluate((sheet) => sheet.scrollTo(0, 0));
		const first = (await more.getByRole("button").first().boundingBox())!;
		assert(first.y >= 0, `the first line of More can be reached: ${JSON.stringify(first)}`);
		await page.keyboard.press("Escape");
		await page.setViewportSize(PHONE_SCREEN.viewport!);
	});
	// Upright again for the rows after it, also where that one failed.
	await page.setViewportSize(PHONE_SCREEN.viewport!);

	await row("A12 Back closes what lies on top", async () => {
		await goTo("#/rooms");
		await page.getByRole("link", { name: "Open Kitchen", exact: true }).click();
		await inRoom();
		const inKitchen = hash();
		const goBack = async (what: string) => { await page.evaluate("window.history.back()"); await page.waitForTimeout(500); assert(hash() === inKitchen || !hash().includes("room"), `${what}: at ${hash()}`); };
		await page.locator(".room-name-button").click();
		const settings = page.getByRole("dialog");
		await settings.waitFor();
		await goBack("room settings");
		assert(await settings.count() === 0 && hash() === inKitchen, `the settings close and the room stays: ${await settings.count()} at ${hash()}`);
		await page.locator(".room-places").getByRole("tab", { name: "Files", exact: true }).click();
		const panel = page.getByText("No files yet");
		await panel.waitFor();
		await goBack("the panel");
		assert(!(await panel.isVisible()) && hash() === inKitchen, `the panel closes and the room stays: ${hash()}`);
		await page.evaluate("window.history.back()");
		await bar.waitFor();
		assert(hash() === "#/rooms", `with nothing on top it leaves the room: ${hash()}`);
		await place("Scheduled").click();
		await page.getByRole("button", { name: "New task" }).first().click();
		const task = page.getByRole("dialog").locator("input, textarea").first();
		await task.fill("Half a task");
		await page.evaluate("window.history.back()");
		await page.getByText("Your changes aren't saved. Go back again to leave without saving.").waitFor();
		assert(await task.inputValue() === "Half a task", "the words are still there");
		await page.evaluate("window.history.back()");
		await task.waitFor({ state: "detached" });
		assert(hash() === "#/scheduled", `and the page stays: ${hash()}`);
		await place("More").click();
		await page.locator(".phone-sheet").waitFor();
		await page.evaluate("window.history.back()");
		await page.locator(".phone-sheet").waitFor({ state: "detached" });
		assert(hash() === "#/scheduled", `the sheet closes alone: ${hash()}`);
	});

	await row("A13 without a connection it says so, and goes on by itself", async () => {
		const line = page.getByText("No connection. What you send waits until it's back.");
		await goTo(`#/room/${kitchen}`);
		await inRoom();
		await context.setOffline(true);
		const from = Date.now();
		await line.waitFor({ timeout: 10_000 });
		console.log(`     said after ${Date.now() - from} ms`);
		await page.waitForTimeout(2_500);
		await context.setOffline(false);
		const again = Date.now();
		await line.waitFor({ state: "detached", timeout: 10_000 });
		await say("Save the bill");
		await page.getByText("The bill is saved.").or(page.getByText("Done.")).last().waitFor();
		console.log(`     answered again ${Date.now() - again} ms after it was back`);
		assert(await page.getByText("restart exxperts").count() === 0, "nobody is told to restart anything");
		await back.click();
	});

	await row("A14 turned sideways it is still the phone's app", async () => {
		await page.setViewportSize({ width: 844, height: 390 });
		await bar.waitFor();
		await page.locator("aside.rooms-sidebar").waitFor({ state: "hidden" });
		assert((await page.locator(".landing").first().boundingBox())!.width > 700, "the page has the whole width");
		await page.setViewportSize(PHONE_SCREEN.viewport!);
	});

	await row("A15 the keyboard covers neither a job's own answer box nor its button", async () => {
		const jobId = `job_${"a1".repeat(10)}`;
		const job = path.join(world.home, ".exxperts", "app", "personalized-agents", kitchen, "jobs", jobId, "job.json");
		fs.mkdirSync(path.dirname(job), { recursive: true });
		fs.writeFileSync(job, JSON.stringify({ version: 1, id: jobId, roomId: kitchen, name: "Compare ovens", instructions: "x", model: { provider: "fake-gpt", model: "gpt-fake" }, steps: ["Read the tests", "Compare the prices", "Write it up"].map((text) => ({ text, state: "next" })), createdAt: Date.now(), state: "needs_you", question: { text: "Gas or electric?", options: ["Gas", "Electric"], askedAt: Date.now() } }));
		await page.goto(`${world.phoneUrl}/#/rooms`);
		await page.reload();
		await doorSaying(page, "Kitchen").filter({ hasText: "Waits for you" }).getByRole("link").click();
		await inRoom();
		const above = async (what: string, field: Locator) => {
			const visible = await page.evaluate(() => visualViewport!.height);
			for (let tries = 0; ; tries++) {
				const at = (await field.boundingBox())!;
				if (at.y >= 0 && at.y + at.height <= visible) return;
				assert(tries < 20, `${what} is above the keyboard: ${JSON.stringify(at)}, ${visible} in view`);
				await page.waitForTimeout(100);
			}
		};
		// As an iPhone does it: the page keeps its height and only what is in view shrinks.
		const covered = (by: number) => page.evaluate(`{ window.coveredBy = ${by}; if (!window.wasHeight) { window.wasHeight = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height"); Object.defineProperty(VisualViewport.prototype, "height", { configurable: true, get() { return window.wasHeight.get.call(this) - window.coveredBy; } }); } visualViewport.dispatchEvent(new Event("resize")); }`);
		// The person chose to answer in the message box, and the line on it says so, also with the keyboard up.
		await page.locator(".jobs-dock").getByRole("button", { name: /^(Something else…|Write your answer)$/ }).click();
		// As Android does it: the page itself gets shorter.
		await page.setViewportSize({ width, height: height - 336 });
		await above("the message box", page.locator(".composer-box").first());
		await page.setViewportSize({ width, height });
		await above("the job's question in the room", page.locator(".jobs-dock .job-below"));
		await covered(336);
		await above("whom the words go to", page.getByRole("button", { name: "Write to the room instead" }));
		await above("the message box", page.locator(".composer-box").first());
		await covered(0);
		fs.rmSync(path.dirname(job), { recursive: true });
		await back.click();
	});

	await row("A11 a question still open at the computer is answered on the phone", async () => {
		const garden = await world.room("Garden", { commands: true });
		const there: Page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
		there.setDefaultTimeout(15_000);
		await there.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${garden}`);
		await there.locator(".workbench:not(.room-frame) .composer textarea").first().fill("Water the plants");
		await there.locator(".send-btn:enabled").first().click();
		const asks = there.getByRole("button", { name: "Run once" });
		await asks.waitFor();
		const looks = await world.phone(browser, { deviceScaleFactor: 1, capability: "read-only" });
		await looks.page.goto(`${world.phoneUrl}/#/room/${garden}`);
		await looks.page.locator(".look-room").getByText("This room waits for your answer.").waitFor();
		await looks.page.waitForTimeout(500);
		assert(await asks.isVisible(), "a phone that can only look takes nothing from the computer");
		await looks.context.close();
		await goTo(`#/room/${garden}`);
		await page.getByRole("button", { name: "Run once", exact: true }).waitFor();
		await there.getByText("This question waits on your phone.").waitFor();
		assert(await asks.count() === 0, "the computer's window no longer asks");
		await press("Run once");
		await page.getByRole("main").getByText("The plants are watered.").waitFor();
		assert(fs.existsSync(file("water.txt")), "the command ran");
		await there.context().close();
		await back.click();
	});
	await row("A20 a phone that can only look gets a file's name and never the file, and still sees a room's picture", async () => {
		const shed = await world.room("Shed"), dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		assert((await world.json(`/api/persistent-agents/${shed}/files`, { method: "POST", json: { filename: "shed.png", contentBase64: dot } })).status < 300, "the room has a picture in its files");
		assert((await world.json(`/api/persistent-agents/${shed}/look`, { method: "POST", json: { look: { colour: "#123456", sign: { is: "picture" } }, picture: `data:image/png;base64,${dot}` } })).status === 200, "and one on its door");
		world.scripts.push({ when: "Show me the shed", legs: [{ say: `Here it is.\n\n![The shed](/api/persistent-agents/${shed}/files/shed.png)` }] });
		await goTo(`#/room/${shed}`);
		await page.locator(".workbench:not(.room-frame) .title").filter({ hasText: "Shed" }).waitFor();
		await say("Show me the shed");
		await page.locator(".md img[alt='The shed']").waitFor();
		// The app steps back over the address once Settings stands: on a slow phone that comes late, and is no Back of the person's.
		await page.evaluate("{ const go = history.go.bind(history); history.go = (by) => { history.go = go; setTimeout(go, 400, by); }; }");
		await goTo("#/dashboard");
		await page.waitForTimeout(800);
		const download = (on: Page) => on.getByRole("link", { name: "Download as a spreadsheet" });
		await download(page).waitFor();
		const looks = await world.phone(browser, { deviceScaleFactor: 1, capability: "read-only" });
		looks.page.setDefaultTimeout(15_000);
		const refused: string[] = [], served: string[] = [];
		looks.page.on("response", (answer) => {
			const { pathname } = new URL(answer.url());
			// The page asks for the person's name, which only a phone that may make rooms is told.
			// At ::1, the tunnel's address on a Mac here, the page takes itself for the computer's own and asks for its key; a real phone never has that address.
			if (answer.status() >= 400 && pathname !== "/api/your-name" && !(pathname === "/auth/page-key" && world.phoneUrl.includes("[::1]"))) refused.push(`${answer.status()} ${pathname}`);
			else served.push(pathname);
		});
		await looks.page.goto(`${world.phoneUrl}/#/room/${shed}`);
		await looks.page.locator(".look-room").getByText("The shed (shed.png)").waitFor();
		assert(await looks.page.locator(".look-room .md img").count() === 0, "no broken picture stands there");
		// A picture that once hung on a door is fitted to the round first, and has another address then.
		await looks.page.locator(".look-room .room-mark image[href]").first().waitFor({ state: "attached" });
		assert(served.some((address) => address.endsWith("/look/picture")), "the room's door shows its picture");
		await looks.page.evaluate("window.location.hash = '#/dashboard'");
		await looks.page.locator(".settings-dialog .use-page .use-top").waitFor({ state: "attached" });
		assert(await download(looks.page).count() === 0, "nor is a download offered");
		for (const address of ["#/", "#/rooms", "#/scheduled", "#/settings/phone"]) {
			await looks.page.evaluate((next) => { window.location.hash = next; }, address);
			await looks.page.waitForTimeout(700);
		}
		assert(refused.length === 0, `its pages ask for nothing they are refused: ${refused.join(", ")}`);
		await looks.context.close();
	});
	assert(threw.length === 0, `the phone's page threw: ${threw.join("; ")}`);
} finally {
	await browser.close();
	await world.close();
}
if (failed.length) throw new Error(`phone-app-ui smoke: ${failed.length} row(s) failed: ${failed.join("; ")}`);
console.log("phone-app-ui smoke: ok");
