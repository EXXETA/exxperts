// How the page's smokes work an open file's own ⋯ menu.
import type { Locator, Page } from "playwright";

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

/** A file open for writing: Save is pressed, which it can be only with something to save, and all of it is in the file. */
export async function saveFile(viewer: Locator): Promise<void> {
	await viewer.getByRole("button", { name: "Save", exact: true }).click();
	// Beside words the editor could not take the tick is there, unseen.
	await viewer.locator(".file-edit-saved.is-saved").waitFor({ timeout: 20_000, state: "attached" });
}

/** How far a file's page moves down as Edit is pressed: its tools, and the air under them. */
export const toolsTall = (viewer: Locator): Promise<number> => viewer.locator(".file-edit-bar").evaluate((bar) => bar.getBoundingClientRect().height + parseFloat(getComputedStyle(bar).marginBottom));

/** Whether the browser asks as the page is about to go; it stays. */
export async function asksAtClosing(page: Page): Promise<boolean> {
	const asked = page.waitForEvent("dialog", { timeout: 4_000 }).then(async (dialog) => { await dialog.dismiss(); return dialog.type() === "beforeunload"; }, () => false);
	await page.close({ runBeforeUnload: true });
	return asked;
}

/** The question before a file closes with changes nobody saved, answered. */
export async function answerUnsaved(viewer: Locator, name: string, answer: "Save" | "Don't save" | "Cancel"): Promise<void> {
	const asks = viewer.page().getByRole("alertdialog", { name: `Save your changes to ${name}?` });
	await asks.getByRole("button", { name: answer, exact: true }).click({ timeout: 10_000 });
	await asks.waitFor({ state: "detached", timeout: 10_000 });
}
