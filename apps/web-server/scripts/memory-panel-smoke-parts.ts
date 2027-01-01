// The room's Memory panel as a person uses it, for every smoke that works in it.
import type { Locator, Page } from "playwright";
import { CHANGES_SEARCH_PLACEHOLDER, FORGET_NOTE_LABEL, MEMORY_HISTORY_LABEL, MEMORY_SWITCH_LABEL, MEMORY_SWITCH_OFF_MEANS, NOTES_SEARCH_PLACEHOLDER } from "../../web-ui/src/memory-surface-copy.js";
import { openRoomPanel } from "./smoke-open-app.js";

export const ADD_LINE = "Add a note or something to do";
/** The line a note is typed into, opened by Add beside the notes; it closes again when it is left empty. */
export async function openAddLine(page: Page): Promise<Locator> {
	const line = memoryPanel(page).getByRole("textbox", { name: ADD_LINE, exact: true });
	if (!(await line.isVisible())) await memoryPanel(page).getByRole("button", { name: "Add a note", exact: true }).click();
	await line.waitFor({ timeout: 5_000 });
	return line;
}

export const memoryPanel = (page: Page): Locator => page.locator(".memory-panel");
/** A note's row among the notes, by its words; never one in the archive at their end. */
export const noteRow = (page: Page, words: string | RegExp): Locator => memoryPanel(page).locator(".note[data-note]").filter({ hasText: words });

/** The panel's Memory tab, from whichever tab is up. */
export async function toMemory(page: Page): Promise<void> {
	const looking = page.locator(".look-room");
	if (await looking.isVisible()) {
		if (!(await memoryPanel(page).isVisible())) await looking.getByRole("button", { name: "Memory", exact: true }).click();
	} else if (!(await memoryPanel(page).isVisible())) await openRoomPanel(page, "Memory");
	await memoryPanel(page).waitFor({ timeout: 10_000 });
}

/** The panel's own ⋯, opened: every change, and bringing in memory. */
export async function openPanelMenu(page: Page): Promise<Locator> {
	const button = memoryPanel(page).getByRole("button", { name: "More for memory", exact: true });
	if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
	const menu = memoryPanel(page).locator(".memory-more > [role=menu]");
	await menu.waitFor({ timeout: 5_000 });
	return menu;
}
/** The + of the message box, opened: files, and whether the room learns. */
export async function openAddMenu(page: Page): Promise<Locator> {
	const holder = page.locator(".composer .room-menu-holder"), button = holder.getByRole("button", { name: "Add", exact: true });
	if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
	await holder.getByRole("menu").waitFor({ timeout: 5_000 });
	return holder.getByRole("menu");
}
/** Learning in that menu, once it is open: its only place in a room. */
export const learningItem = (page: Page): Locator => page.locator(".composer").getByRole("menuitemcheckbox", { name: MEMORY_SWITCH_LABEL, exact: true });
/** What the menu says of Learning now: null while the page has not read it from the room, as then it says neither. */
export async function learningShown(page: Page): Promise<boolean | null> {
	await openAddMenu(page);
	const item = learningItem(page);
	const on = await item.getAttribute("aria-checked") === "true";
	// Not read yet, it can't be pressed and gives no reason for that.
	const unread = !on && await item.isDisabled() && await item.getAttribute("title") === MEMORY_SWITCH_OFF_MEANS;
	await page.keyboard.press("Escape");
	return on ? true : unread ? null : false;
}
/** A press on Learning. The menu stays open, so that its switch is seen to move. */
export async function pressLearning(page: Page, timeout = 30_000): Promise<void> {
	await openAddMenu(page);
	await learningItem(page).click({ timeout });
	await page.keyboard.press("Escape");
}

/** The notes, or the history in their place. */
export async function toView(page: Page, view: "notes" | "history"): Promise<void> {
	const shown = memoryPanel(page).locator(view === "notes" ? ".memory-notes" : ".memory-changes");
	if (!(await shown.isVisible())) {
		if (view === "notes") await memoryPanel(page).getByRole("button", { name: "Back to the notes", exact: true }).click();
		else await (await openPanelMenu(page)).getByRole("menuitem", { name: MEMORY_HISTORY_LABEL, exact: true }).click();
	}
	await shown.waitFor({ timeout: 10_000 });
}

/** The search of the notes, which a room with more than a dozen has, or of the changes; opened when it's closed. */
export async function searchBox(page: Page, view: "notes" | "history" = "notes"): Promise<Locator> {
	const box = memoryPanel(page).getByPlaceholder(view === "notes" ? NOTES_SEARCH_PLACEHOLDER : CHANGES_SEARCH_PLACEHOLDER, { exact: true });
	if (!(await box.isVisible())) await memoryPanel(page).getByRole("button", { name: "Search", exact: true }).click();
	await box.waitFor({ timeout: 5_000 });
	return box;
}

/** A note and what stands under it, by its id: a sentence in a paragraph has its line under that paragraph. */
export const noteById = (page: Page, id: string): Locator => memoryPanel(page).locator(`:is(.note[data-note="${id}"], .note-under[data-under="${id}"])`);
export async function noteIdOf(row: Locator): Promise<string> {
	return (await row.getAttribute("data-note", { timeout: 15_000 }))!;
}
/** A press on a note's words opens it: the cursor in them. The note, held by its id while its words are being typed. */
export async function openNote(page: Page, words: string | RegExp | Locator): Promise<Locator> {
	const id = await noteIdOf(typeof words === "string" || words instanceof RegExp ? noteRow(page, words) : words);
	const note = noteById(page, id);
	const open = memoryPanel(page).locator(`.note.is-open[data-note="${id}"]`);
	if (!(await open.isVisible())) await note.locator(".note-words").click();
	await open.waitFor({ timeout: 5_000 });
	return note;
}
/** Where an open note came from: under it for a finger, else at the end of its ⋯, which this opens. */
export async function noteSource(note: Locator): Promise<Locator> {
	const source = note.locator(".note-from");
	if (!(await source.isVisible())) await note.getByRole("button", { name: /^More for: / }).click();
	await source.waitFor({ timeout: 5_000 });
	return source;
}
/** The words of an open note, being typed. */
export const noteField = (note: Locator): Locator => note.getByRole("textbox", { name: "Note", exact: true });
/** Opens a note and presses one of what its ⋯ offers. */
export async function noteDo(page: Page, words: string | RegExp | Locator, what: string): Promise<Locator> {
	const note = await openNote(page, words);
	await note.getByRole("button", { name: /^More for: / }).click();
	await note.getByRole("menuitem", { name: what, exact: true }).click();
	return note;
}
/** Forgets a note, from its menu. */
export const forgetNote = (page: Page, words: string | RegExp | Locator): Promise<Locator> => noteDo(page, words, FORGET_NOTE_LABEL);
/** Moves a note to another topic. */
export async function moveNote(page: Page, words: string | RegExp | Locator, topic: string): Promise<Locator> {
	const note = await noteDo(page, words, "Move to…");
	await note.getByRole("menuitemradio", { name: topic, exact: true }).click();
	return note;
}

/** A change's row in the history as one sentence: what happened, the note, and what it said before. */
export async function changeWords(rows: Locator): Promise<string[]> {
	return rows.evaluateAll((all) => all.map((row) => {
		// No function by name in here: the smokes' compiler would wrap it in a helper the page doesn't have.
		const [note, act, was] = [".memory-change-words", ".memory-change-act", ".memory-change-was"].map((name) => row.querySelector(name)?.textContent?.trim());
		return act === undefined ? note ?? "" : `${act}: "${note}"${was === undefined ? "" : `, was "${was}"`}`;
	}));
}
