import { ASKS, SEARCHES } from "../src/room-box/card-text.js";
import type { Browser, Locator, Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { RUN_PAGE } from "../../web-ui/src/components/file-previews/file-view-words.js";

// How a page smoke opens the app, at All rooms: What's new is marked seen on
// the server first, so its window never opens over the page and no step has to
// close it; then the page signs in, and the open waits for `ready`, what the
// next step needs (the page drawn unless the caller names more, such as a room's card), and
// for the fonts the page uses, so a measured layout is the one that stays. No
// wait for the network to go quiet: that cost half a second or more on every
// load and proved nothing the next step's own wait does not.
export async function openAppHome(page: Page, baseUrl: string, ready: Locator = page.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts|What should we do first\?|You're in)$/ })): Promise<void> {
	await markWhatsNewSeen(baseUrl);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await ready.waitFor({ timeout: 30_000 });
	await page.evaluate(async () => { await document.fonts.ready; });
}

// What's new marked seen on the server at `baseUrl`, as its window's close
// marks it on a person's own computer.
export async function markWhatsNewSeen(baseUrl: string): Promise<void> {
	const seen = await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST" });
	if (!seen.ok) throw new Error(`marking What's new as seen: ${seen.status}`);
}

/** A sign-in link's code goes once: a page closed before it has fetched its key leaves the browser signed out. */
export async function keyKept(page: Page): Promise<void> {
	await page.waitForFunction(() => localStorage.getItem("exxperts.page-key") !== null);
}

// All rooms on a page loaded anew: going to its address alone reloads nothing when the app is open.
export async function openAllRooms(page: Page, baseUrl: string): Promise<void> {
	if (page.url().startsWith(`${baseUrl}/`)) { await page.evaluate(() => { history.replaceState(null, "", "#/rooms"); }); await page.reload(); }
	else await page.goto(`${baseUrl}/#/rooms`);
	await page.locator(".landing").first().waitFor();
}

/** The app as a person starts it: with no address, so it opens on All rooms, or in the only room. */
export async function startApp(page: Page, baseUrl: string): Promise<void> {
	if (page.url().startsWith(`${baseUrl}/`)) { await page.evaluate(() => { history.replaceState(null, "", "/"); }); await page.reload(); }
	else await page.goto(`${baseUrl}/`);
}

// A web page just opened in the side panel, running: a browser that can't keep it from sending words out runs it on the press.
export async function runPageFile(page: Page): Promise<void> {
	const viewer = page.locator("aside.artifact-viewer"), press = viewer.getByRole("button", { name: RUN_PAGE, exact: true });
	await press.or(viewer.locator("iframe[src*='/assets/page-frame-']")).first().waitFor({ timeout: 10_000 });
	if (await press.count()) await press.click();
}

/** The window comes once what it shows is read (settings-ahead.ts), not with the press. */
const comesUp = (page: Page) => page.locator(".settings-dialog").first().waitFor();

// A room's settings as a person reaches them on All rooms, without going into the room: by the menu of its row in the
// list. A room that can't be opened has them on its door. On touch they are under the room's name, in the room.
export async function openRoomSettings(card: Locator): Promise<void> {
	const page = card.page();
	await page.evaluate(() => { location.hash = "#/rooms"; });
	const gear = card.getByRole("button", { name: "Room settings", exact: true });
	await card.first().waitFor({ timeout: 30_000 });
	if ((await gear.count()) > 0) { await gear.click(); return void (await comesUp(page)); }
	const link = card.getByRole("link"), inList = page.locator(`.rooms-sidebar-row[href="${await link.getAttribute("href")}"]`).filter({ visible: true });
	if (await page.evaluate(() => matchMedia("(hover: hover)").matches) && (await inList.count()) > 0) {
		await inList.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Room settings", exact: true }).click();
		return void (await comesUp(page));
	}
	await link.click();
	await openSettingsHere(page);
}

// The settings of the room on screen, by its name, or where the name opens none by its More menu; on All rooms, those of the first room. In a part of the page, the first of the two there.
export async function openSettingsHere(at: Page | Locator): Promise<void> {
	const page = "goto" in at ? at : at.page();
	// A question asked from there and left with Cancel leaves them open.
	if ((await page.locator(".rs-shell").count()) > 0) return;
	// Nothing opens from the still picture of a room on its way (still-picture.tsx), and the page being left still stands behind it.
	await page.waitForFunction(() => !document.querySelector(".room-frame"));
	const name = at.locator(".topbar button.room-name-button"), more = at.locator(`${"goto" in at ? ".topbar-actions " : ""}.room-menu-button:not(.still-picture *)`);
	const door = at.locator(".home-page .persistent-agent-card").first();
	await name.or(more).or(door).first().waitFor({ timeout: 30_000 });
	if ((await name.count()) > 0) { await name.click(); return void (await comesUp(page)); }
	if ((await more.count()) === 0) return openRoomSettings(door);
	await more.click();
	await page.getByRole("menuitem", { name: "Room settings", exact: true }).click();
	await comesUp(page);
}

/** From the Connectors page, Settings' or a room's: More apps, then a way to add what no list has. Its form is open after it. */
export async function openAddConnector(page: Page, way: string): Promise<void> {
	const row = page.locator(".settings-dialog .connector-other-row").filter({ hasText: way, visible: true });
	const door = page.locator(".settings-dialog .connector-more-row").filter({ visible: true });
	await row.or(door).first().waitFor();
	if ((await row.count()) === 0) await door.click();
	await row.click();
}

// The gear at the sidebar's foot, pressed as a person reaches it: at phone width the sidebar is a drawer that starts
// closed, so its button opens it first.
export async function clickSidebarGear(page: Page): Promise<void> {
	await clickInSidebar(page, page.locator("button.sidebar-config-gear"));
}

/** The way back from a page inside a page of either window: in the page's own head, or for a page of Settings on a phone in the window's bar. */
export const wayBack = (page: Page) => page.locator('.settings-dialog-pane .pane-head-back, .settings-dialog-back[aria-label^="Back to"]').filter({ visible: true }).first();

// Settings, which the button at the sidebar's foot opens.
export async function openSettingsFromSidebar(page: Page): Promise<void> {
	await clickSidebarGear(page);
	await page.locator(".settings-overlay").waitFor();
}

// Usage is a page of the Settings window; on a shared server, a row at the foot of its list.
export async function openUsageFromSidebar(page: Page): Promise<void> {
	await openSettingsFromSidebar(page);
	await page.locator(".settings-dialog-side").getByRole("button", { name: "Usage" }).click();
}

/** The short guide, from its row at the foot of the Settings window's list, which stays open under it. */
export async function openGuideFromSidebar(page: Page): Promise<void> {
	await openSettingsFromSidebar(page);
	await page.locator(".settings-foot").getByRole("button", { name: "How it works" }).click();
	await page.locator(".help-modal").waitFor();
}

/** Closes the Settings window, whichever of its pages is open. */
export async function closeSettings(page: Page): Promise<void> {
	await page.locator(".settings-dialog-close").filter({ visible: true }).first().click();
	await page.locator(".settings-overlay").waitFor({ state: "detached" });
}

// The way to All rooms on this screen: the sidebar's All rooms, or the button in
// a room's top bar where the sidebar is a closed drawer.
export function allRoomsLink(page: Page): Locator {
	return page.locator("a.sidebar-home-btn").or(page.getByRole("button", { name: "All rooms", exact: true })).filter({ visible: true }).first();
}

// Settings from a page of the phone app, whose bar holds what the sidebar has elsewhere.
export async function openSettingsFromPhoneBar(page: Page): Promise<void> {
	await page.locator(".phone-bar").getByRole("button", { name: "More", exact: true }).click();
	await page.getByRole("dialog", { name: "More", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
}

// Something in the sidebar clicked as a person reaches it: on a screen where
// the sidebar is a closed drawer, Show sidebar first; a room on a phone has the
// way back to the rooms in that place, and the drawer is theirs.
export async function clickInSidebar(page: Page, target: Locator): Promise<void> {
	const shown = target.filter({ visible: true });
	if ((await shown.count()) === 0) {
		const drawer = page.getByRole("button", { name: "Show sidebar" }).filter({ visible: true }).first();
		const back = page.locator(".topbar-home-btn").filter({ visible: true });
		await drawer.or(back).first().waitFor({ timeout: 30_000 });
		if ((await drawer.count()) === 0) await back.click();
		await drawer.click();
	}
	await shown.first().click();
}

// What a room's bar has for the room: its name, which opens its settings, or the ⋯ where the name opens none (a room only to view).
export const roomMenuButton = (page: Page): Locator => page.locator(".topbar button.room-name-button, .topbar-actions .room-menu-button:not(.still-picture *)");

/** The open room's settings on their last page: what can be done with its conversation and with the room. Left as it is where it stands open. */
export async function openRoomEnd(page: Page): Promise<Locator> {
	const end = page.locator(".settings-dialog .room-session-section").filter({ visible: true });
	if ((await end.count()) > 0) return end;
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^(Archive or delete|Conversation)$/ }).filter({ visible: true }).first().click();
	await end.waitFor();
	return end;
}

// What a room offers for its conversation, by name: on its settings' last page, or under the ⋯ where its name opens none;
// nothing when the room has none. The row for the settings is left out. The panel, or the button that opens it, comes
// first, so a page still loading never reads as one that offers nothing.
const ROOM_MENU = "More for this room";
export async function roomMenuItems(page: Page): Promise<string[]> {
	await roomShown(page);
	// The name is plain text for a moment while the room loads, and a button after.
	await roomMenuButton(page).first().waitFor({ timeout: 5000 }).catch(() => {});
	if ((await page.locator(".topbar button.room-name-button").count()) > 0) {
		const names = (await (await openRoomEnd(page)).getByRole("button").evaluateAll((all) => all.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? ""))).map((text) => text.trim());
		await closeSettings(page);
		return names;
	}
	const more = roomMenuButton(page);
	if ((await more.count()) === 0) return [];
	await more.click();
	const menu = page.getByRole("menu", { name: ROOM_MENU, exact: true });
	await menu.waitFor({ timeout: 30_000 });
	const items = (await menu.getByRole("menuitem").evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label") ?? row.textContent ?? ""))).map((text) => text.trim()).filter((text) => text !== "Room settings");
	await page.keyboard.press("Escape");
	await menu.waitFor({ state: "detached", timeout: 30_000 });
	return items;
}

// One of them, chosen as a person chooses it. Delete conversation, Forget and Start fresh ask
// first; answering the question is the caller's.
export async function chooseInRoomMenu(page: Page, item: string): Promise<void> {
	await roomShown(page);
	await roomMenuButton(page).first().waitFor();
	if ((await page.locator(".topbar button.room-name-button").count()) > 0) return void (await (await openRoomEnd(page)).getByRole("button", { name: item, exact: true }).click());
	await roomMenuButton(page).click();
	await page.getByRole("menuitem", { name: item, exact: true }).click();
}
/** Copy this room, on the first page of the open room's settings; none there where it can't be. */
export async function newRoomFromThis(page: Page): Promise<Locator> {
	await openSettingsHere(page);
	const heading = page.locator(".settings-dialog .pane-head h1, .settings-dialog h2, .settings-dialog h3").filter({ hasText: /^General$/, visible: true }), general = page.locator(".settings-dialog-nav-item").filter({ hasText: /^General$/ });
	if ((await heading.count()) === 0) await general.click();
	return page.locator(".settings-dialog").getByRole("button", { name: "Copy this room", exact: true });
}
/** The open room's picture, changed from its settings: the editor stands open after it. */
export async function openDoorEditorHere(page: Page): Promise<void> {
	if ((await page.locator(".settings-dialog").count()) === 0) await openSettingsHere(page);
	const change = page.locator(".settings-dialog").getByRole("button", { name: "Change picture", exact: true }), general = page.locator(".settings-dialog-nav-item").filter({ hasText: /^General$/ });
	await change.or(general).filter({ visible: true }).first().waitFor();
	if (!(await change.isVisible())) await general.click();
	await change.click();
}
/** A shared server's Forget. */
export const chooseForget = (page: Page): Promise<void> => chooseInRoomMenu(page, "Forget");
/** The desktop's Delete conversation. */
export const chooseDeleteConversation = (page: Page): Promise<void> => chooseInRoomMenu(page, "Delete conversation");

// An open drawer closed again, as a person closes it: by its own Hide sidebar,
// since on a phone the drawer covers the page. Nothing happens when no drawer
// is open (a wide screen's sidebar is no drawer, and has no dim).
export async function closeSidebarDrawer(page: Page): Promise<void> {
	const dim = page.locator(".sidebar-drawer-backdrop");
	if ((await dim.count()) === 0) return;
	await page.getByRole("button", { name: "Hide sidebar", exact: true }).filter({ visible: true }).first().click();
	await dim.waitFor({ state: "detached", timeout: 5_000 });
}

/**
 * The browser as a person finds it who closed the panel beside the chat, with Files as the tab they last chose: for a
 * smoke that opens the panel itself. On a wide window it stands open at Memory otherwise. Holds for every page of it.
 */
export function withPanelClosed(browser: Browser): Browser {
	const newContext = browser.newContext.bind(browser);
	browser.newContext = async (options) => {
		const context = await newContext(options);
		await context.addInitScript(() => { try { localStorage.setItem("exxperts.room-panel-closed", "1"); localStorage.setItem("exxperts.room-panel-tab", "files"); } catch { /* no storage on this page */ } });
		return context;
	};
	return browser;
}

/** The room is on the page: the panel beside its chat, or the button that opens it, or a phone's tabs. */
export async function roomShown(page: Page, timeout = 30_000): Promise<void> {
	await page.locator(".topbar .side-button, .workbench > .attachments-panel:not([aria-hidden]), .room-places").first().waitFor({ timeout });
}

/** The panel beside the chat on one of its places, opened first where it is closed. */
export async function openRoomPanel(page: Page, tab: "Memory" | "Files" | "Browser"): Promise<void> {
	const strip = page.locator(".attachments-panel:not(.is-closing, [aria-hidden]) > .att-head > .panel-tabs, .room-places").filter({ visible: true });
	await strip.or(panelOpener(page)).first().waitFor({ timeout: 30_000 });
	if (!(await strip.count())) await panelOpener(page).click();
	// Its own words name the place: a mark beside them says that the room works there.
	const place = strip.first().getByRole("tab", { name: tab, exact: true });
	await place.waitFor({ timeout: 15_000 });
	if ((await place.getAttribute("aria-selected")) !== "true") await place.click();
}

/** The one button that opens the panel where it last stood, in the room's bar while the panel is closed. */
export const panelOpener = (page: Page): Locator => page.locator(".topbar .side-button:not(.still-picture *, .page-left *)");

/** The same button in the open panel's head, which closes it. */
export const panelCloser = (page: Page): Locator => page.locator(".workbench > .attachments-panel:not(.is-closing, [aria-hidden]) .side-button:not(.panel-picture *, .still-picture *, .page-left *)");
export const closeRoomPanel = (page: Page): Promise<void> => panelCloser(page).click();

/** The panel stands still: it opens and closes in a moment, and what is measured on the way is measured nowhere. */
export async function panelStill(page: Page): Promise<void> {
	await page.locator("html:not(.panel-slides)").waitFor({ state: "attached" });
}

/** The list of what the room may do (its folder, programs, websites, searches, the person's other files), opened as a person opens it: from the room's name, on its page of the room's settings. */
export async function openMayDo(page: Page): Promise<Locator> {
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^What it may do$/ }).first().click();
	const list = page.locator(".room-rights");
	await list.locator(".rights-row").first().waitFor({ timeout: 30_000 });
	return list;
}

/** One row of that list, by the words it starts with. */
export const rightRow = (list: Locator, name: string): Locator => list.locator(".rights-row").filter({ has: list.page().locator(".list-row-title", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }) });
/** How it stands, as its end says. */
export const rightNow = async (list: Locator, name: string): Promise<string> => (await rightRow(list, name).locator(".list-row-end").innerText()).trim();
/** Its choices, opened by a press on the row. */
export async function openRight(list: Locator, name: string): Promise<Locator> {
	const menu = rightRow(list, name).getByRole("menu");
	if (!(await menu.count())) await rightRow(list, name).locator("button.list-row-words").click();
	await menu.waitFor({ timeout: 10_000 });
	return menu;
}
/** One of them by its own words, without the note under them. */
export const rightChoice = (menu: Locator, choice: string): Locator => menu.locator("button").filter({ has: menu.page().locator("span", { hasText: new RegExp(`^${choice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }) }).first();
/** Whether a web search with private words asks. */
export const searchesAsk = async (list: Locator): Promise<boolean> => await rightNow(list, SEARCHES) === ASKS;
export async function chooseRight(list: Locator, name: string, choice: string): Promise<void> {
	await rightChoice(await openRight(list, name), choice).click();
}

/** The model's button stands under the message box, on a phone too, whether the box has words or none. */
export async function modelButtonShown(page: Page): Promise<Locator> {
	const button = page.locator(".model-pick-trigger").first();
	await button.waitFor({ timeout: 30_000 });
	return button;
}
