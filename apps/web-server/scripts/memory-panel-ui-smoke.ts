// What a room knows, beside its chat, driven in the real page as a person does:
// - a learned note is marked New among the notes, with its source, and the source leads to the message it was said in; the
//   chat says "Memory updated" and no word of the note;
// - Undo in the panel takes it back and Put back brings it back, and the chat's line says so both times;
// - several notes are one line in the chat, which leads to them; they are one card in All changes, with Undo all;
// - each subject has a head of its own, also with one note;
// - a note is changed where it stands: a click, Enter saves, Escape leaves it as it was;
// - Forget works at once, with Undo in its place; Ctrl+Z takes the last change back, but not while she types;
// - a forgotten note can be deleted for good right there: it asks first, Keep it leaves it under Archived notes, and
//   Delete leaves none of its words in memory;
// - a note and an open item are added in place; an item is ticked off;
// - after each of these the keyboard is still on something in the page;
// - a room that knows nothing says so and takes a note there and then;
// - what isn't noted yet is noted by a press in the panel's ⋯, and only a failure is said by itself.
import { openRoomPanel } from "./smoke-open-app.js";
import { sendFromBox } from "./smoke-wait.js";
import type { Page } from "playwright";
import { chatLinesOf, notesShownIn } from "./smoke-learn-model.js";
import { assert, waitUntil, withLearningRoom } from "./memory-panel-smoke-room.js";
import { forgetNote, memoryPanel, noteDo, noteField, noteRow, noteSource, openNote, openPanelMenu, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { desktop } from "./settings-look-smoke-parts.js";
import { HISTORY_UNDO_ALL_LABEL } from "../../web-ui/src/memory-surface-copy.js";
import { CHANGED_NOTE, EMPTY_LINE, MEMORY_UPDATED, MEMORY_UPDATE_UNDONE, NEW_NOTE, PANEL_HEAD } from "../../web-ui/src/memory-panel-words.js";

const ok = (what: string) => console.log(`  ok  ${what}`);
/** What has the keyboard, by name; null when it fell to the page itself. */
const keyboardOn = (page: Page) => page.evaluate(() => {
	const at = document.activeElement;
	return !at || at === document.body ? null : (at.getAttribute("aria-label") ?? at.textContent ?? at.tagName).trim().slice(0, 80);
});
async function keyboardStays(page: Page, after: string, on?: RegExp): Promise<void> {
	// A busy computer takes longer over the change itself.
	for (let tries = 0; on && tries < 50 && !on.test(await keyboardOn(page) ?? ""); tries++) await page.waitForTimeout(100);
	// The page reads its notes again after each change: the keyboard is still there once that has settled.
	await page.waitForTimeout(700);
	const at = await keyboardOn(page);
	assert(at !== null && (!on || on.test(at)), `after ${after} the keyboard is on ${on ?? "something"}, got ${at}`);
}

await withLearningRoom("memory-panel-ui-smoke", async (room) => {
	const page = await room.open(desktop(1440));
	if (!(await memoryPanel(page).isVisible())) {
		if (!(await page.locator(".attachments-browser").first().isVisible())) await openRoomPanel(page, "Memory");
		await toMemory(page);
	}
	const panel = memoryPanel(page);
	const last = page.locator(".learned-lines").last();
	const lastSays = (words: string) => waitUntil(async () => (await last.innerText()).trim() === words, `the last line in the chat says "${words}" and no more`);
	const marked = panel.locator(".note.is-asked");

	await panel.getByRole("heading", { name: PANEL_HEAD }).waitFor();
	await panel.getByText(EMPTY_LINE).waitFor();
	await panel.getByRole("button", { name: "Add a note", exact: true }).click();
	await panel.getByRole("textbox").fill("The new flat is on the third floor");
	await page.keyboard.press("Enter");
	await noteRow(page, "third floor").waitFor();
	await keyboardStays(page, "the first note");
	assert(room.memory().includes("third floor"), "the first note is in the room's memory");
	ok("a room that knows nothing says so and takes a note there and then");

	await room.teach(page, "the van is booked for Saturday.");
	await lastSays(MEMORY_UPDATED);
	const learned = panel.locator(".note").filter({ hasText: "van is booked" });
	await learned.getByText(`${NEW_NOTE}:`, { exact: true }).waitFor();
	// Where it came from stands in its menu.
	const source = (await noteSource(await openNote(page, learned))).getByRole("button", { name: /^From your chat, \d{2}:\d{2}$/ });
	await source.waitFor();
	await source.click();
	await waitUntil(() => page.evaluate(() => document.activeElement?.classList.contains("bubble") === true && document.activeElement.textContent!.includes("van is booked")), "the source leads to her message");
	ok("a learned note is marked new among the notes, and its source leads to the message");

	await last.getByRole("button", { name: MEMORY_UPDATED, exact: true }).click();
	await waitUntil(async () => (await marked.count()) === 1 && (await marked.innerText()).includes("van is booked"), "a press on the chat's line marks the note in the panel");
	await noteDo(page, learned, "Undo");
	await lastSays(MEMORY_UPDATE_UNDONE);
	assert(!room.memory().includes("van is booked"), "Undo in the panel takes the note back");
	await keyboardStays(page, "Undo in the panel", /Put back/);
	const undone = panel.locator("[data-taken-back]").filter({ hasText: "van is booked" });
	assert(!(await undone.innerText()).includes(NEW_NOTE), "a note taken back is no new one");
	const archived = panel.locator("[data-archived]").filter({ hasText: "van is booked" });
	if (!(await archived.isVisible())) await panel.getByRole("button", { name: /^Archived notes/ }).click();
	await archived.waitFor();
	const over = await panel.locator(".note-run").allInnerTexts();
	assert(over.some((words) => words.startsWith("Undone, ")) && !over.some((words) => words.startsWith("Forgotten")), `Archived notes calls it undone too, got ${JSON.stringify(over)}`);
	if (process.env.PANEL_PICTURES) await page.screenshot({ path: `${process.env.PANEL_PICTURES}/undone.png` });
	await panel.getByRole("button", { name: /^Archived notes/ }).click();
	await undone.getByRole("button", { name: "Put back" }).click();
	await lastSays(MEMORY_UPDATED);
	await keyboardStays(page, "Put back in the panel");
	ok("Undo and Put back in the panel show in the chat too, and the keyboard stays");

	await room.teach(page, "the lift is free.", "parking is north.", "the keys are at reception.", "the boxes are here.");
	await lastSays(MEMORY_UPDATED);
	await panel.locator(".note").filter({ hasText: "lift is free" }).waitFor();
	assert((await panel.locator(".note").filter({ hasText: NEW_NOTE }).filter({ hasText: /lift is free|parking is north|keys are at reception|boxes are here/ }).count()) === 4, "each of them is marked new in the panel");
	const subject = panel.locator('.note-topic[data-topic="Facts"]');
	assert((await subject.locator("h3").innerText()).startsWith("Facts") && (await subject.locator(".note").count()) === 5, "the notes on one subject stand under its name");
	await last.getByRole("button", { name: MEMORY_UPDATED, exact: true }).click();
	await waitUntil(async () => (await marked.count()) === 4 && (await marked.allInnerTexts()).every((words) => /lift is free|parking is north|keys are at reception|boxes are here/.test(words)), "the line of several notes marks them all");
	await toView(page, "history");
	await waitUntil(async () => (await panel.locator(".memory-change-group").first().locator(".memory-change").count()) === 4, "one answer's notes are one card in All changes");
	await panel.locator(".memory-change-group").first().getByRole("button", { name: HISTORY_UNDO_ALL_LABEL }).click();
	await waitUntil(() => !/lift is free|parking is north|keys are at reception|boxes are here/.test(room.memory()), "Undo all takes the answer's notes back in one press");
	await lastSays(MEMORY_UPDATE_UNDONE);
	await toView(page, "notes");
	ok("a learn of several notes is one line that leads to them, one card in All changes, and Undo all there takes it back");

	const flat = noteRow(page, "third floor");
	// The mouse on a note, then its press: nothing below moves, its ⋯ and what is new stay where they are, and no line is drawn around it.
	const looks = () => flat.evaluate((row) => {
		const at = (element: Element | null) => { const { top, left } = element!.getBoundingClientRect(); return [Math.round(top), Math.round(left)]; };
		return { below: [...document.querySelectorAll(".memory-notes .note.is-row, .memory-notes h3")].map(at), more: at(row.querySelector(".note-more")), isNew: getComputedStyle(row, "::before").content, line: `${getComputedStyle(row).boxShadow} ${getComputedStyle(row).outlineStyle}`, adds: [...document.querySelectorAll(".note-topic-add")].filter((add) => getComputedStyle(add).opacity !== "0").length };
	});
	await page.mouse.move(5, 5);
	await page.waitForTimeout(300);
	const before = await looks();
	await flat.hover();
	await page.waitForTimeout(300);
	const pointed = await looks();
	assert(JSON.stringify(pointed) === JSON.stringify({ ...before, adds: 0 }), `the mouse over a note brings its ⋯ alone, got ${JSON.stringify([before, pointed])}`);
	const flatById = await openNote(page, flat);
	await page.waitForTimeout(300);
	const pressed = await looks();
	assert(JSON.stringify(pressed) === JSON.stringify(pointed), `a press on a note moves nothing and draws no line, got ${JSON.stringify([pointed, pressed])}`);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
	await noteField(flatById).waitFor();
	assert((await looks()).line !== pointed.line, "opened with the keyboard, a line shows where that is");
	await page.keyboard.press("Escape");
	await keyboardStays(page, "Escape", /third floor/);
	await openNote(page, flat);
	await noteField(flatById).fill("The new flat is on the fourth floor");
	await waitUntil(() => room.memory().includes("fourth floor"), "the words save by themselves once the typing stops");
	await flatById.getByRole("button", { name: /^Undo/ }).click();
	await waitUntil(() => !room.memory().includes("fourth floor"), "Undo takes back what was typed");
	await openNote(page, flat);
	await noteField(flatById).fill("The new flat is on the fourth floor");
	await page.keyboard.press("Enter");
	await waitUntil(() => room.memory().includes("fourth floor"), "Enter saves the words at once");
	assert(await page.getByRole("dialog").count() === 0, "a note is changed where it stands, in no window");
	await keyboardStays(page, "saving a note", /fourth floor/);
	await flatById.getByRole("button", { name: /^Undo/ }).waitFor();
	ok("a note is changed where it stands: its words save by themselves and at Enter, with Undo under them");

	await page.keyboard.press("ControlOrMeta+z");
	await waitUntil(() => room.memory().includes("third floor") && !room.memory().includes("fourth floor"), "Ctrl+Z takes the edit back");
	await keyboardStays(page, "Ctrl+Z", /third floor/);
	await forgetNote(page, flat);
	const gone = flatById.filter({ hasText: "Forgotten" });
	await gone.getByRole("button", { name: /^Undo/ }).waitFor();
	await waitUntil(() => !room.memory().includes("third floor"), "Forget works at once, with no question");
	await keyboardStays(page, "Forget", /^Undo/);
	await page.keyboard.press("Enter");
	await waitUntil(() => room.memory().includes("third floor"), "Undo beside it brings the note back");
	await keyboardStays(page, "the Undo of a Forget", /third floor/);
	await forgetNote(page, flat);
	await waitUntil(() => !room.memory().includes("third floor"), "forgotten again");
	await page.keyboard.press("ControlOrMeta+z");
	await waitUntil(() => room.memory().includes("third floor"), "Ctrl+Z brings a forgotten note back");
	await keyboardStays(page, "the Ctrl+Z of a Forget");
	ok("Forget works at once, and Undo beside it or Ctrl+Z brings the note back");

	await panel.getByRole("button", { name: "Add a note", exact: true }).click();
	await page.keyboard.type("Sweep the cellar");
	await panel.locator(".note-add").getByRole("button", { name: "Other notes" }).click();
	await page.getByRole("menuitemradio", { name: "Still to do" }).click();
	await page.keyboard.press("Enter");
	await noteRow(page, "Sweep the cellar").waitFor();
	await waitUntil(async () => (await panel.locator(".note-add").count()) === 0, "a saved note's field closes, by Enter too");
	await keyboardStays(page, "adding a note as an open item");
	await panel.locator('[data-section="items"]').hover();
	await panel.getByRole("button", { name: "Add something to do", exact: true }).click();
	await page.keyboard.type("Order bubble wrap");
	await page.keyboard.press("Enter");
	await noteRow(page, "Order bubble wrap").waitFor();
	await waitUntil(() => room.memory().includes("Order bubble wrap"), "the item is saved");
	await keyboardStays(page, "adding an item", /Add something to do/);
	// Enter goes on with the next thing to do; Save ends it, and the keys are at the + again.
	await page.keyboard.type("Fold the boxes");
	await panel.locator(".note-add").getByRole("button", { name: "Save", exact: true }).click();
	await noteRow(page, "Fold the boxes").waitFor();
	await waitUntil(async () => (await panel.locator(".note-add").count()) === 0, "Save closes the field for things to do");
	await keyboardStays(page, "saving an item", /Add something to do/);
	await page.keyboard.press("Enter");
	await page.keyboard.type("Half a word");
	await page.keyboard.press("ControlOrMeta+z");
	await page.waitForTimeout(500);
	assert(room.memory().includes("Order bubble wrap"), "Ctrl+Z while she types is the field's own");
	await page.keyboard.press("Escape");
	await keyboardStays(page, "Escape in the add line", /Add/);
	const item = noteRow(page, "Order bubble wrap");
	await item.getByRole("button", { name: "Done", exact: true }).click();
	await item.getByRole("button", { name: /^Undo/ }).waitFor();
	await keyboardStays(page, "ticking an item off");
	await page.keyboard.press("ControlOrMeta+z");
	await item.getByRole("button", { name: "Done", exact: true }).waitFor();
	await keyboardStays(page, "the Ctrl+Z of a tick");
	ok("an open item is added in place and ticked off, and Ctrl+Z leaves words being typed alone");

	const SECRET = "Takes tablets against epilepsy";
	const typed = await room.api(`/api/persistent-agents/${room.roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: SECRET }) });
	assert(typed.status < 300, `the note is added, got ${typed.status}`);
	await page.reload();
	await toMemory(page);
	const forgetIt = async () => {
		await forgetNote(page, SECRET);
	};
	const goneNow = panel.locator(".note.is-gone");
	await forgetIt();
	await goneNow.getByRole("button", { name: "Delete for good", exact: true }).click();
	await goneNow.getByText("Delete this note? You can't bring it back.").waitFor();
	if (process.env.PANEL_PICTURES) await page.screenshot({ path: `${process.env.PANEL_PICTURES}/sure.png` });
	// Past the time a forgotten row stands, with the pointer elsewhere: the question waits.
	await page.mouse.move(5, 5);
	await page.waitForTimeout(11_000);
	await goneNow.getByRole("button", { name: "Keep it", exact: true }).click();
	await keyboardStays(page, "Keep it", /Delete for good/);
	if (process.env.PANEL_PICTURES) await page.screenshot({ path: `${process.env.PANEL_PICTURES}/gone.png` });
	await goneNow.getByRole("button", { name: "Undo", exact: true }).click();
	await noteRow(page, SECRET).waitFor();
	await forgetIt();
	await goneNow.getByRole("button", { name: "Delete for good", exact: true }).click();
	await goneNow.getByRole("button", { name: "Delete", exact: true }).click();
	await goneNow.waitFor({ state: "detached" });
	await keyboardStays(page, "Delete");
	const archive = JSON.stringify((await room.api(`/api/persistent-agents/${room.roomId}/memory/archive`)).body);
	assert(!archive.includes("epilepsy") && !room.memory().includes("epilepsy"), "none of its words are left in the notes or the archive");
	ok("a forgotten note is deleted for good right where it was forgotten, after a question");

	await toView(page, "history");
	assert(!(await panel.innerText()).includes("epilepsy"), "nor in All changes");
	const newest = panel.locator(".memory-change").filter({ hasText: "Order bubble wrap" }).last();
	// Slower than the wait after which the page gives a lost keyboard some place: it still ends on the row.
	const slowUndo = (url: URL) => /\/undo$/.test(url.pathname);
	await page.route(slowUndo, async (route) => { await new Promise((done) => setTimeout(done, 2500)); await route.continue(); });
	await newest.getByRole("button", { name: /^Undo/ }).click();
	await waitUntil(() => !room.memory().includes("Order bubble wrap"), "Undo in All changes takes the item back");
	await keyboardStays(page, "Undo in All changes", /Put back/);
	await page.unroute(slowUndo);
	ok("All changes takes a change back, and the keyboard stays on its row");

	await toView(page, "notes");
	await room.teach(page, "the deposit is 1,200 euros.");
	await lastSays(MEMORY_UPDATED);
	const usual = room.model.replyFor;
	room.model.replyFor = (call) => {
		const known = notesShownIn(call.prompt).find((note) => note.text.includes("deposit"));
		const said = chatLinesOf(call.prompt).filter((row) => row.text.includes("1,500")).at(-1);
		return known && said ? JSON.stringify({ ops: [{ op: "change", id: known.id.split(" ")[0], text: "the deposit is 1,500 euros.", sources: [said.ref] }] }) : usual(call);
	};
	await room.teach(page, "the deposit is 1,500 euros.");
	room.model.replyFor = usual;
	await lastSays(MEMORY_UPDATED);
	const changed = panel.locator(".note").filter({ hasText: "deposit is 1,500 euros" });
	await changed.getByText(`${CHANGED_NOTE}:`, { exact: true }).waitFor();
	await noteSource(await openNote(page, changed));
	await changed.getByText(/^Before: .*1,200 euros/).waitFor();
	await page.keyboard.press("Escape");
	await last.getByRole("button", { name: MEMORY_UPDATED, exact: true }).click();
	await waitUntil(async () => (await marked.count()) === 1 && (await marked.innerText()).includes("1,500"), "the line of a changed note leads to it");
	ok("a note that a later answer changed says so and from what, and the chat's line leads to it");

	// Not noted yet: the panel's ⋯ offers to do it now, and nothing in the panel says when it comes by itself.
	const noteNow = panel.getByRole("menuitem", { name: "Take notes now", exact: true }), couldNot = panel.getByText("isn't noted yet");
	await openPanelMenu(page);
	assert(await noteNow.count() === 0, "with all of the chat noted there is nothing to take notes of");
	await page.keyboard.press("Escape");
	room.model.replyFor = usual;
	await page.locator("textarea").first().fill("FACT the bell is broken.");
	await sendFromBox(page);
	await openPanelMenu(page);
	await noteNow.waitFor();
	assert(await panel.locator(".memory-learn-line").count() === 0 && !/takes? notes in|noting/i.test(await panel.innerText()), "no line counts down to it");
	await noteNow.click();
	await panel.getByText("Taking notes…", { exact: true }).waitFor();
	await panel.locator(".note").filter({ hasText: "bell is broken" }).waitFor();
	await openPanelMenu(page);
	await noteNow.waitFor({ state: "detached" });
	await page.keyboard.press("Escape");
	await panel.getByText("Taking notes…", { exact: true }).waitFor({ state: "detached" });
	assert(await panel.getByText("Nothing new to note").count() === 0, "after a note came it doesn't say that there was none");
	await page.locator("textarea").first().fill("Thank you, that is all for today.");
	await sendFromBox(page);
	await openPanelMenu(page);
	await noteNow.click();
	await panel.getByText("Nothing new to note", { exact: true }).waitFor();
	await panel.locator(".memory-learn-line").waitFor({ state: "detached" });
	ok("what isn't noted yet is noted by a press in the panel's menu, which is there only then, and says what came of it");

	// That it couldn't be noted is the one thing the panel says by itself, with a press to try again.
	let learns = "paused";
	const learning = (url: URL) => url.pathname.endsWith("/memory/learning");
	await page.route(learning, (route) => { if (route.request().method() === "POST") learns = "now"; return route.fulfill({ json: { state: learns } }); });
	await couldNot.waitFor({ timeout: 15_000 });
	await panel.getByRole("button", { name: "Try now", exact: true }).click();
	await panel.getByText("Taking notes…", { exact: true }).waitFor();
	learns = "paused";
	await couldNot.waitFor();
	await page.unroute(learning);
	ok("notes that couldn't be taken are said, with Try now");
});
