import type { Locator, Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

// How a page smoke opens the app, at All rooms: What's new is marked seen on
// the server first, so its window never opens over the page and no step has to
// close it; then the page signs in, and the open waits for `ready`, what the
// next step needs (the page drawn unless the caller names more, such as a room's card), and
// for the fonts the page uses, so a measured layout is the one that stays. No
// wait for the network to go quiet: that cost half a second or more on every
// load and proved nothing the next step's own wait does not.
export async function openAppHome(page: Page, baseUrl: string, ready: Locator = page.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts)$/ })): Promise<void> {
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

// All rooms on a page loaded anew: going to its address alone reloads nothing when the app is open.
// The address changes once the app has drawn its first page: changed before, the app's own first address can win.
export async function openAllRooms(page: Page, baseUrl: string): Promise<void> {
	await page.goto(`${baseUrl}/`);
	await page.locator(".landing").first().waitFor();
	await page.evaluate(() => { location.hash = "#/rooms"; });
}

// A room's settings as a person reaches them from anywhere: All rooms, and the
// gear on the room's door, without going into the room.
export async function openRoomSettings(card: Locator): Promise<void> {
	await card.page().evaluate(() => { location.hash = "#/rooms"; });
	await card.getByRole("button", { name: "Room settings", exact: true }).click();
}

// The sidebar's gear, clicked as a person reaches it: at phone width the
// sidebar is a drawer that starts closed, so its button opens it first.
export async function clickSidebarGear(page: Page): Promise<void> {
	await clickInSidebar(page, page.locator("button.sidebar-config-gear"));
}

// Something in the sidebar clicked as a person reaches it: on a screen where
// the sidebar is a closed drawer, Show sidebar first.
export async function clickInSidebar(page: Page, target: Locator): Promise<void> {
	const shown = target.filter({ visible: true });
	if ((await shown.count()) === 0) await page.getByRole("button", { name: "Show sidebar" }).first().click();
	await shown.first().click();
}

// What the ⋯ menu of a room's top bar offers, by name: nothing when the bar
// has no ⋯. The Files icon, which the bar always has while no panel is open,
// comes first, so a page still loading never reads as one that offers nothing.
const ROOM_MENU = "More for this room";
export async function roomMenuItems(page: Page): Promise<string[]> {
	await page.locator(".topbar .attachments-entry").waitFor({ timeout: 30_000 });
	const more = page.getByRole("button", { name: ROOM_MENU, exact: true });
	if ((await more.count()) === 0) return [];
	await more.click();
	const menu = page.getByRole("menu", { name: ROOM_MENU, exact: true });
	await menu.waitFor({ timeout: 30_000 });
	const items = (await menu.getByRole("menuitem").allTextContents()).map((text) => text.trim());
	await page.keyboard.press("Escape");
	await menu.waitFor({ state: "detached", timeout: 30_000 });
	return items;
}

// One of its items, chosen as a person chooses it. Delete conversation, Forget and Start fresh ask
// first; answering the question is the caller's.
export async function chooseInRoomMenu(page: Page, item: string): Promise<void> {
	await page.getByRole("button", { name: ROOM_MENU, exact: true }).click();
	await page.getByRole("menuitem", { name: item, exact: true }).click();
}
/** A shared server's Forget. */
export const chooseForget = (page: Page): Promise<void> => chooseInRoomMenu(page, "Forget");
/** The desktop's Delete conversation. */
export const chooseDeleteConversation = (page: Page): Promise<void> => chooseInRoomMenu(page, "Delete conversation");

// An open drawer closed again, as a person closes it: a tap on the dim beside
// it. Nothing happens when no drawer is open (a wide screen's sidebar is no
// drawer, and has no dim).
export async function closeSidebarDrawer(page: Page): Promise<void> {
	const dim = page.locator(".sidebar-drawer-backdrop");
	if ((await dim.count()) === 0) return;
	await dim.click({ position: { x: (page.viewportSize()?.width ?? 390) - 8, y: 200 } });
	await dim.waitFor({ state: "detached", timeout: 5_000 });
}
