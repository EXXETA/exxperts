// How the page's smokes work an open file's own ⋯ menu.
import type { Locator } from "playwright";

const more = (viewer: Locator) => viewer.getByRole("button", { name: "More for this file", exact: true });

/** What the open file's ⋯ offers, read from the open menu, which closes again. */
export async function fileMenuItems(viewer: Locator): Promise<string[]> {
	await more(viewer).click();
	const menu = viewer.getByRole("menu", { name: "More for this file" });
	await menu.waitFor({ timeout: 5_000 });
	const items = (await menu.getByRole("menuitem").allInnerTexts()).map((each) => each.trim());
	await more(viewer).click();
	await menu.waitFor({ state: "detached", timeout: 5_000 });
	return items;
}

export async function chooseForFile(viewer: Locator, item: string): Promise<void> {
	await more(viewer).click();
	await viewer.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Turns an open Markdown file from its page to the file as written, and back. */
export const flipAsWritten = (viewer: Locator): Promise<void> => chooseForFile(viewer, "Show formatting or plain text");
