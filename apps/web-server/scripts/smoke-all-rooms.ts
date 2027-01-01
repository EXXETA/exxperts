import type { Locator, Page } from "playwright";

// ALL ROOMS for the smokes: what waits on that page, and the window that asks all rooms, over any page.

/** On top of All rooms: the reminders that are due. */
export const remindersOnTop = (page: Page): Locator => page.locator(".due-on-top");
/** A room's door on All rooms, by what it says. */
export const doorSaying = (page: Page, words: string | RegExp): Locator => page.locator(".home-page .room-row").filter({ hasText: words });
/** What a room does now, as its door on All rooms says it; empty for one that only says when it was used. */
export const stateOf = (card: Locator): Promise<string[]> => card.locator(".room-row-line > span:first-child").allTextContents();

/** The window that asks all rooms, opened as a person opens it: from the search, which stands on every page. */
export async function openAskAll(page: Page): Promise<Locator> {
	const asks = page.locator(".ask-window");
	if (await asks.count()) return asks;
	const row = page.locator(".finder").getByText("Ask all rooms", { exact: true });
	await page.keyboard.press("ControlOrMeta+k");
	await row.first().click();
	await asks.locator("textarea").waitFor();
	return asks;
}

/** Closed again, which keeps its chat. */
export async function closeAskAll(page: Page): Promise<void> {
	await page.locator(".ask-bar").getByRole("button", { name: "Close", exact: true }).click();
	await page.locator(".ask-window").waitFor({ state: "detached" });
}

/** Opens the choice of whom the question goes to, and presses the choices named. */
export async function askWhom(page: Page, ...names: string[]): Promise<void> {
	await page.getByRole("button", { name: /^Goes to: / }).click();
	const menu = page.getByRole("menu", { name: "Goes to" });
	for (const name of names) await menu.getByRole(name === "All rooms" ? "menuitemradio" : "menuitemcheckbox", { name, exact: true }).click();
	if (await menu.count()) await page.keyboard.press("Escape");
}

/** Under the newest answer: the same question in one of the rooms, which opens with it. */
export async function askOneRoom(page: Page, name: string): Promise<void> {
	await page.getByRole("button", { name: "Ask one room" }).last().click();
	await page.getByRole("menu", { name: "Ask one room" }).getByRole("menuitem", { name, exact: true }).click();
}

