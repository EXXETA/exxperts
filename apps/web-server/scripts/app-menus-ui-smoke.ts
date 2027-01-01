// Page smoke for the desktop app's menus and a room's window of its own, with a stand-in for the shell:
// on Windows the one button lays the menus' names out and opens the first, Alt alone does the same and Alt with another
// key doesn't, arrows and Esc work in them and the keys go back to where they were; an entry does what it says, one of
// the system's is asked of the shell; the names cover no part of the window's own buttons and a menu stays inside the
// smallest window at 100, 150 and 200 %; the shell is told the menus anew as the page changes, a Mac's with
// capitals; a room's window has only the chat, a pin and the way back, by press and by key, which take half-written words along,
// and opens the search from the system's menu in itself.
import { chromium, type Page } from "playwright";
import { assert, baseUrl, openRoom, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { openAppHome } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";
import { shellCalls, standInShell } from "./smoke-shell-stand-in.js";

const APP = (system: string) => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0`;
const WINDOWS = APP("Windows NT 10.0; Win64; x64"), MAC = APP("Macintosh; Intel Mac OS X 10_15_7");
const WINDOWS_BUTTONS = 138;
const NAMES = ["File", "Edit", "View", "Rooms", "Window", "Help"];

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined, error: unknown;
const failures: string[] = [];
let handed = "";
const step = async (what: string, does: () => Promise<void>) => {
	try { await does(); console.log(`  ok   ${what}`); } catch (caught) { failures.push(what); console.log(`  FAIL ${what}: ${(caught as Error).message}`); }
};
const open = async (userAgent: string, viewport = { width: 1280, height: 860 }): Promise<Page> => {
	const page = await (await browser!.newContext({ viewport, userAgent })).newPage();
	page.setDefaultTimeout(10_000);
	await standInShell(page);
	await openAppHome(page, baseUrl);
	return page;
};
const names = (page: Page) => page.locator(".app-menu-name").allTextContents();
/** As the shell hands on a line of the system's own menu; `byKey`, not by the mouse. */
const systemMenu = (page: Page, id: string, byKey: boolean) => page.evaluate(([line, key]) => (window as unknown as { exxpertsMenu: (id: string, byKey: boolean) => void }).exxpertsMenu(line as string, key as boolean), [id, byKey]);
const list = (page: Page, name: string) => page.getByRole("menu", { name, exact: true });
const pick = async (page: Page, menu: string, entry: string) => {
	await page.getByRole("button", { name: "Menu", exact: true }).click();
	await page.locator(".app-menu-name", { hasText: menu }).hover();
	await list(page, menu).locator("button").filter({ has: page.locator(".app-menu-words", { hasText: new RegExp(`^${entry}`) }) }).click();
	assert(await page.locator(".app-menu-names").count() === 0, `the menus close once "${entry}" is picked`);
};
const toldLabels = async (page: Page): Promise<string[]> => ((await shellCalls(page, "menu.tell")).at(-1)?.[0] as { items: { label?: string; on?: boolean }[] }[] ?? []).flatMap(({ items }) => items.map(({ label, on }) => `${label ?? "-"}${on ? " ✓" : ""}`));

try {
	await startRoomStateServer();
	const garden = await openRoom("Garden");
	await openRoom("Thesis");
	browser = await chromium.launch();
	const page = await open(WINDOWS);
	const box = page.locator(".composer-box textarea").first();
	const inRoom = async () => { await page.goto(`${baseUrl}/#/room/${garden.roomId}`); await box.waitFor(); };
	await inRoom();

	await step("the button lays the names out, opens the first, and a second press closes them", async () => {
		assert(await page.locator(".app-menu-names").count() === 0, "at rest the names are not there");
		await page.getByRole("button", { name: "Menu", exact: true }).click();
		assert((await names(page)).join() === NAMES.join(), `the names, got ${(await names(page)).join()}`);
		await list(page, "File").waitFor();
		await page.locator(".app-menu-name", { hasText: "View" }).hover();
		await list(page, "View").waitFor();
		assert(await page.getByRole("menuitemcheckbox", { name: "Sidebar" }).getAttribute("aria-checked") === "true", "an open sidebar has its tick");
		await page.getByRole("button", { name: "Menu", exact: true }).click();
		assert(await page.locator(".app-menu-names").count() === 0, "closed again");
	});

	await step("Alt alone opens them from the message box, arrows go along and down, Esc gives the keys back", async () => {
		await box.click();
		await page.keyboard.press("Alt");
		await list(page, "File").waitFor();
		await page.keyboard.press("ArrowRight");
		await list(page, "Edit").waitFor();
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.press("ArrowLeft");
		await list(page, "Help").waitFor();
		await page.keyboard.press("ArrowDown");
		assert((await page.evaluate(() => document.activeElement?.textContent ?? "")).startsWith("How exxperts works"), "Down goes to the first entry");
		await page.keyboard.press("Escape");
		await waitUntil(() => box.evaluate((el) => el === document.activeElement), "the keys are back in the message box");
		assert(await page.locator(".app-menu-names").count() === 0, "Esc closed them");
	});

	await step("Alt with another key, and Alt under a dialog, open nothing", async () => {
		await page.keyboard.press("Alt+ArrowDown");
		await page.keyboard.press("Alt+x");
		assert(await page.locator(".app-menu-names").count() === 0, "Alt was used for another key");
		await inRoom();
		await page.keyboard.press("Control+,");
		await page.locator('[aria-modal="true"]').first().waitFor();
		await page.keyboard.press("Alt");
		assert(await page.locator(".app-menu-names").count() === 0, "Settings has the keys");
		await page.keyboard.press("Escape");
		await page.locator('[aria-modal="true"]').first().waitFor({ state: "detached" });
	});

	await step("an entry does what it says", async () => {
		await page.locator(".composer-box textarea").first().fill("Before the frost");
		await pick(page, "File", "Open room in new window");
		const [room, begun] = (await shellCalls(page, "rooms.popOut")).at(-1)!;
		assert(room === garden.roomId && JSON.parse(String(begun)).text === "Before the frost", "the open room goes into its own window, with the words begun");
		assert(await page.locator(".composer-box textarea").first().inputValue() === "", "and they stand in one box only");
		await pick(page, "Edit", "Undo");
		await pick(page, "Window", "Minimize");
		assert((await shellCalls(page, "menu.role")).join() === "undo,minimize", "the system's own are asked of the shell");
		await pick(page, "View", "Memory");
		await page.locator(".attachments-panel").waitFor();
		await pick(page, "View", "Memory");
		await page.locator(".attachments-panel").waitFor({ state: "detached" });
		await pick(page, "Rooms", "Thesis");
		await waitUntil(async () => page.url().endsWith("#/room/thesis"), "the other room is open");
		await pick(page, "Rooms", "Scheduled");
		await waitUntil(async () => page.url().endsWith("#/scheduled"), "Scheduled is open");
		await page.getByRole("button", { name: "Menu", exact: true }).click();
		assert(await list(page, "File").getByRole("menuitem", { name: "Open room in new window" }).isDisabled(), "without a room it is off");
		await page.keyboard.press("Escape");
		await pick(page, "Help", "About exxperts");
		await page.getByRole("dialog", { name: "About exxperts" }).getByText(/^Version /).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "About exxperts" }).waitFor({ state: "detached" });
		await inRoom();
	});

	await step("the names stay clear of the window's buttons and every menu inside the window, in the smallest one and at 200 % too", async () => {
		// The smallest window is 720 by 540: at 150 and 200 % its page is this small, and so is the room the window's buttons take.
		for (const [width, height, zoom] of [[1280, 860, 1], [720, 540, 1], [640, 430, 2], [480, 360, 1.5], [360, 270, 2]] as const) {
			await page.setViewportSize({ width, height });
			await page.getByRole("button", { name: "Menu", exact: true }).click();
			for (const name of NAMES) {
				await page.locator(".app-menu-name", { hasText: name }).hover();
				const at = await list(page, name).evaluate((el) => { const menu = el.getBoundingClientRect(), bar = document.querySelector(".app-menu")!.getBoundingClientRect(); return { left: menu.left, right: menu.right, bottom: menu.bottom, bar: bar.right }; });
				assert(at.left >= 0 && at.right <= width && at.bottom <= height, `${name} at ${width} x ${height} ends at ${Math.round(at.right)}, ${Math.round(at.bottom)}`);
				assert(at.bar <= width - WINDOWS_BUTTONS / zoom, `the names at ${width} end at ${Math.round(at.bar)}, under the window's buttons`);
			}
			await page.keyboard.press("Escape");
		}
		await page.setViewportSize({ width: 1280, height: 860 });
	});

	await step("a Mac draws no button; its shell is told the menus with capitals, and anew as the page changes", async () => {
		const mac = await open(MAC);
		await waitUntil(async () => (await toldLabels(mac)).includes("Open Room in New Window"), "the Mac's menus are told");
		assert(await mac.locator(".app-menu").count() === 0, "nothing is drawn");
		assert((await toldLabels(mac)).includes("All Rooms ✓"), "the open page has its tick");
		await systemMenu(mac, "room:garden", false);
		await waitUntil(async () => (await toldLabels(mac)).includes("Garden ✓"), "the room opened from the menu has the tick");
		await systemMenu(mac, "sidebar", false);
		await waitUntil(async () => (await toldLabels(mac)).includes("Sidebar"), "the closed sidebar has lost its tick");
	});

	await step("a room's window has its chat alone, a pin and the way back", async () => {
		const own = await (await browser!.newContext({ viewport: { width: 480, height: 720 }, userAgent: WINDOWS })).newPage();
		own.setDefaultTimeout(10_000);
		await standInShell(own);
		await openAppHome(own, baseUrl, own.locator("body"));
		await own.waitForFunction(() => localStorage.getItem("exxperts.page-key") !== null);
		await own.goto(`${baseUrl}/?small&own#/room/${garden.roomId}`);
		await own.locator(".composer-box textarea").first().waitFor();
		assert(await own.locator(".rooms-sidebar:visible, .app-menu:visible").count() === 0, "no sidebar and no menus");
		const pin = own.getByRole("button", { name: "Keep in front of other windows" });
		await pin.click();
		await waitUntil(async () => await pin.getAttribute("aria-pressed") === "true", "the pin stays pressed");
		assert(JSON.stringify((await shellCalls(own, "rooms.keepOnTop")).at(-1)) === "[true]", "the shell keeps it in front");
		await own.keyboard.press("Escape");
		assert((await shellCalls(own, "ask.close")).length === 0, "Esc doesn't close it");
		await own.evaluate(() => (window as unknown as { exxpertsOnTop: (on: boolean) => void }).exxpertsOnTop(false));
		await waitUntil(async () => await pin.getAttribute("aria-pressed") === "false", "the pin follows the Window menu");
		const ownBox = own.locator(".composer-box textarea").first(), back = () => shellCalls(own, "rooms.backToApp");
		// Its list names no key that has nothing to do here, and the rooms' keys don't take its room away, which would close it.
		await own.keyboard.press("Control+/");
		const named = await own.getByRole("dialog", { name: "Shortcuts" }).locator("tbody").first().innerText();
		assert(/Find a room[^]*The room in a window of its own/.test(named) && !/sidebar|Room above|by its number|Move a room|Back, Forward/.test(named), `the keys named here, got ${named}`);
		await own.keyboard.press("Escape");
		await ownBox.click();
		for (const key of ["Alt+ArrowUp", "Alt+ArrowDown", "Alt+Digit1", "Alt+Digit2"]) await own.keyboard.press(key);
		await own.waitForTimeout(500);
		assert(new URL(own.url()).hash === `#/room/${garden.roomId}` && (await back()).length === 0, "the window keeps its room");
		await own.getByRole("button", { name: "Back into exxperts" }).click();
		await waitUntil(async () => JSON.stringify(await back()) === JSON.stringify([[garden.roomId, null]]), "the way back, with an empty box");
		await ownBox.fill("Which roses");
		await own.keyboard.press("Control+Shift+N");
		await waitUntil(async () => (await back()).length === 2, "the key leads back too");
		const [room, kept] = (await back())[1] as [string, string];
		assert(room === garden.roomId && (JSON.parse(kept) as { text: string }).text === "Which roses", `the half-written words go along, got ${kept}`);
		assert(await ownBox.inputValue() === "", "and stand in one window only");
		handed = kept;
	});

	await step("another room chosen in that window's search opens in the big window, not the room it came from", async () => {
		const own = await (await browser!.newContext({ viewport: { width: 480, height: 720 }, userAgent: WINDOWS })).newPage();
		own.setDefaultTimeout(10_000);
		await standInShell(own);
		await openAppHome(own, baseUrl, own.locator("body"));
		await own.goto(`${baseUrl}/?small&own#/room/${garden.roomId}`);
		await own.locator(".composer-box textarea").first().fill("Which roses");
		await own.keyboard.press("Control+K");
		await own.keyboard.type("Thesis");
		await own.locator(".finder-row").filter({ hasText: "Thesis" }).first().click();
		await waitUntil(async () => (await shellCalls(own, "rooms.backToApp")).length > 0, "the window gives way");
		await own.waitForTimeout(500);
		const back = await shellCalls(own, "rooms.backToApp");
		assert(back.length === 1 && back[0]![0] === "thesis", `the big window is asked for the chosen room, got ${JSON.stringify(back)}`);
		await inRoom();
		await box.fill("");
		await page.evaluate(([id, words]) => (window as unknown as { exxpertsRooms: { back: (id: string, words: string) => void } }).exxpertsRooms.back(id!, words!), back[0] as string[]);
		await waitUntil(async () => page.url().endsWith("#/room/thesis"), "it opens");
		assert(await box.inputValue() === "", "with nothing in its box");
		await inRoom();
		await waitUntil(async () => await box.inputValue() === "Which roses", "the words begun in the window stand in their own room");
		await box.fill("");
	});

	await step("the system's menu opens the search in a room's own window, and it has the keys", async () => {
		const own = await (await browser!.newContext({ viewport: { width: 480, height: 720 }, userAgent: MAC })).newPage();
		own.setDefaultTimeout(10_000);
		await standInShell(own);
		await openAppHome(own, baseUrl, own.locator("body"));
		await own.goto(`${baseUrl}/?small&own#/room/${garden.roomId}`);
		const ownBox = own.locator(".composer-box textarea").first(), search = own.locator(".finder input");
		await ownBox.click();
		await systemMenu(own, "find", true);
		await search.waitFor();
		await own.keyboard.type("Thesis");
		assert(await search.inputValue() === "Thesis" && await ownBox.inputValue() === "", "what is typed stands in the search, not in the room's box");
		await own.keyboard.press("Escape");
		await search.waitFor({ state: "detached" });
		await systemMenu(own, "settings", false);
		await own.locator(".settings-dialog").waitFor();
		await own.keyboard.press("Escape");
		await own.locator(".settings-dialog").waitFor({ state: "detached" });
		await systemMenu(own, "shortcuts", false);
		await own.getByRole("dialog", { name: "Shortcuts" }).waitFor();
		await systemMenu(own, "find", true);
		assert(await search.count() === 0, "a key that the page didn't take opens nothing over a window");
	});

	await step("half-written words come into the big window's box, after what stands there, in the open room and in another", async () => {
		const comesBack = (roomId: string, box: string) => page.evaluate(([id, words]) => (window as unknown as { exxpertsRooms: { back: (id: string, box: string) => void } }).exxpertsRooms.back(id!, words!), [roomId, box]);
		await inRoom();
		await box.fill("In March");
		await comesBack(garden.roomId, handed);
		await waitUntil(async () => await box.inputValue() === "In March\n\nWhich roses", "both stand in the open room's box");
		// Words for this room never go to the one a label in the box names.
		await box.fill("@Thesis");
		await box.press("Enter");
		await page.locator(".composer-asking-name").waitFor();
		await box.fill("Is it done?");
		await comesBack(garden.roomId, handed);
		await waitUntil(async () => await box.inputValue() === "Is it done?\n\nWhich roses", "both stand in the box");
		assert(await page.locator(".composer-asking-name").count() === 0, "and all of it is the open room's");
		// Begun for that room in both windows, it still goes there.
		await box.fill("@Thesis");
		await box.press("Enter");
		await page.locator(".composer-asking-name").waitFor();
		await box.fill("Is it done?");
		await pick(page, "File", "Open room in new window");
		const forThesis = String((await shellCalls(page, "rooms.popOut")).at(-1)![1]);
		await box.fill("@Thesis");
		await box.press("Enter");
		await page.locator(".composer-asking-name").waitFor();
		await box.fill("And printed?");
		await comesBack(garden.roomId, forThesis);
		await waitUntil(async () => await box.inputValue() === "And printed?\n\nIs it done?", "both questions stand in the box");
		assert(await page.locator(".composer-asking-name").count() === 1, "and both are for the room on the label");
		await box.fill("");
		await box.press("Backspace");
		await box.fill("");
		await comesBack("thesis", handed);
		await waitUntil(async () => page.url().endsWith("#/room/thesis") && await box.inputValue() === "Which roses", "the other room opens with the words");
		await comesBack("thesis", "no box");
		assert(await box.inputValue() === "Which roses", "what isn't a box changes nothing");
	});

	assert(failures.length === 0, `${failures.length} failed: ${failures.join("; ")}`);
	console.log("app-menus-ui-smoke: PASS");
} catch (caught) {
	error = caught;
	console.error(`app-menus-ui-smoke FAILED: ${(caught as Error).message}`);
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser).catch(() => {});
	await stopRoomStateServer(error);
}
