// The room's Memory panel as a person uses it, for every smoke that works in it.
import type { Locator, Page } from "playwright";
import { CHANGES_SEARCH_PLACEHOLDER, MEMORY_TAB_LABEL, NOTES_SEARCH_PLACEHOLDER } from "../../web-ui/src/memory-surface-copy.js";

export const ADD_LINE = "Add a note or open item";

export const memoryPanel = (page: Page): Locator => page.locator(".memory-panel");
/** A note's row among the notes, by its words; never one in the archive at their end. */
export const noteRow = (page: Page, words: string | RegExp): Locator => memoryPanel(page).locator(".note[data-note]").filter({ hasText: words });

/**
 * Opens each topic of the notes as it shows, as a person who reads them all does: topics start folded. For the rows
 * that are not about folding: a context's init script, or evaluated in a page already open. A second press before the
 * page draws the first asks the same, so the topic stays open.
 */
export const OPEN_EVERY_TOPIC = `(() => {
	const open = () => { for (const name of document.querySelectorAll('.memory-panel .note-topic:not(.note-archive-fold) > h3 > .note-topic-name[aria-expanded="false"]')) name.click(); };
	new MutationObserver(open).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
	open();
})()`;

/** The panel's Memory tab, from whichever tab is up. */
export async function toMemory(page: Page): Promise<void> {
	if (!(await memoryPanel(page).isVisible())) await page.locator(".attachments-browser .panel-tabs").getByRole("tab", { name: MEMORY_TAB_LABEL, exact: true }).click();
	await memoryPanel(page).waitFor({ timeout: 10_000 });
}

/** The notes, or the history in their place. */
export async function toView(page: Page, view: "notes" | "history"): Promise<void> {
	const shown = memoryPanel(page).locator(view === "notes" ? ".memory-notes" : ".memory-changes");
	const way = memoryPanel(page).getByRole("button", { name: view === "notes" ? "Back to the notes" : "History", exact: true });
	if (await way.isVisible()) await way.click();
	await shown.waitFor({ timeout: 10_000 });
}

/** The search in the panel's head, opened when it's closed. */
export async function searchBox(page: Page, view: "notes" | "history" = "notes"): Promise<Locator> {
	const box = memoryPanel(page).getByPlaceholder(view === "notes" ? NOTES_SEARCH_PLACEHOLDER : CHANGES_SEARCH_PLACEHOLDER, { exact: true });
	if (!(await box.isVisible())) await memoryPanel(page).getByRole("button", { name: "Search", exact: true }).click();
	await box.waitFor({ timeout: 5_000 });
	return box;
}

/** A click on a note's words opens it; the row it is in, held by the note's id while its words are being typed. */
export async function openNote(page: Page, words: string | RegExp): Promise<Locator> {
	const found = noteRow(page, words);
	const row = memoryPanel(page).locator(`.note[data-note="${await found.getAttribute("data-note", { timeout: 15_000 })}"]`);
	await row.locator(".note-words").click();
	await row.locator(".note-foot").waitFor({ timeout: 5_000 });
	return row;
}

/** A change's row in the history as one sentence: what happened, the note, and what it said before. */
export async function changeWords(rows: Locator): Promise<string[]> {
	return rows.evaluateAll((all) => all.map((row) => {
		// No function by name in here: the smokes' compiler would wrap it in a helper the page doesn't have.
		const [note, time, was] = [".memory-change-words", ".memory-change-time", ".memory-change-was"].map((name) => row.querySelector(name)?.textContent?.trim());
		const act = (time ?? "").replace(/(?: · )?\d{2}:\d{2}$/, "");
		return act === "" ? note ?? "" : `${act}: "${note}"${was === undefined ? "" : `, was "${was}"`}`;
	}));
}
