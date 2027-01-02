// The room's Memory tab, beside its files in the panel next to the chat, driven in the page against a real server:
// - the panel's strip holds Memory, the files and the computer, opens on the tab last used (a reload too), counts its notes at the
//   Memory tab's top, and Learning in its menu; on a phone the tab covers the chat as the files do;
// - Notes: under their topics, what is pinned first and then the newest, a search that marks its matches and says when nothing matches, the empty tab's words;
// - the order says itself: each day once, at the end of its first note; a full memory keeps a long subject's older notes
//   behind one button;
// - where a note stands, by mouse, keyboard and touch: add one or an open item, change its words, its topic, pin it,
//   tick it off, archive it with its way back; the history holds each change without a reload; the archive at the end
//   of the notes brings a note back or, asked first, deletes it for good; Room settings, Memory keeps the budget, with
//   no notes list, no history and no archive;
// - a device let in to look only, and a member of a shared room, read the notes and their history and get no action;
// - a note added, one changed and a changed item archived while the room answers are saved at once, and stay once the
//   answer ends; a delete for good is refused until it ends, as on main, and the archive says so; Archived notes read
//   late never brings back a note deleted meanwhile, and a Delete for good there takes a note's older text too;
// - Room settings, Memory, left open: the size line follows a note added or archived in another window;
// - an item changed and ticked off, or ticked twice, keeps the words and the state the server has;
// - a note's changes reach the server one at a time, in her order: words saved again, ticks and an Undo made while an
//   earlier change is on its way wait for it, also after Changes was opened and closed or the Files tab and back, and
//   the newest words are the ones kept; words on their way stay hers through an Undo in History, an archive and its
//   Undo, and the note closed with Escape;
// - while the room answers nothing in the notes or the history moves: a note and the add line stay on, a note or the add
//   line open as she sends a message keeps her words, and Undo stays in its place, off, with its reason, on again once
//   the answer ends;
// - scrolled, nothing of a note shows behind the panel's head.
// Offline: a synthetic model, never asked. Throwaway HOME.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type APIResponse, type Browser, type BrowserContextOptions, type Locator, type Page, type Request, type Response, type Route } from "playwright";
import { agentsRoot, assert, baseUrl, answersHeld, HOLD_ANSWER_MARKER, openRoom, releaseHeldAnswers, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { clickInSidebar, closeRoomPanel, openAppHome, openRoomPanel, openSettingsHere, roomShown, withPanelClosed } from "./smoke-open-app.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { sendFromBox } from "./smoke-wait.js";
import { classifyRemoteRoute, remoteRoutePolicyKeys } from "../src/remote-route-policy.js";
import { DARK, desktop, installColourTools, LIGHT, phone } from "./settings-look-smoke-parts.js";
import { ADD_LINE, changeWords as wordsOfRows, learningShown, memoryPanel, moveNote, noteRow, noteSource, openAddLine, openNote, searchBox, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { archiveDeleteCopy, ARCHIVE_DELETE_WAITS_LINE, ARCHIVE_PRESS_FAILED_LINE, ARCHIVE_READ_FAILED_LINE, archiveRowMeta, DISAGREES_WITH_PINNED, HISTORY_UNDO_LABEL, MEMORY_TAB_LABEL, notesNoMatchSentence } from "../../web-ui/src/memory-surface-copy.js";
import { EMPTY_LINE, EMPTY_LINE_VIEW, ITEMS_HEAD } from "../../web-ui/src/memory-panel-words.js";
import { MEMORY_EDIT_BLOCKED_SENTENCE } from "../../web-ui/src/memory-v2-copy.js";
import { MEMORY_NOTE_MAX_CHARS } from "../src/memory-typed-text.js";
import { DELETE_CHANGED_SENTENCE, DELETE_EARLIER_CONVERSATION_SENTENCE, DELETE_NOT_FINISHED_SENTENCE, DELETE_WAITS_SENTENCE } from "../src/forget-note-words.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("memory-tab-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const NOTES_ROOM = "Harbour Notes";
/** A room of enough notes to search them. */
const MANY_ROOM = "Many Shelves";
const LONG_ROOM = "Long Words";
const LONG_TOPIC = "Riverside cold storage and the pallet schedule for the northern depots";
const LONG_WORD = "Kühlhauslagerungsvertragsverlängerungsvereinbarungsentwurf";
const LONG_NOTE = `The rates are in ${LONG_WORD} at https://supplier.example.com/orders/riverside-cold-storage-pallet-schedule-and-rates-final.pdf`;
const PARTS_NOTE = "Rates\n- 8.20 per pallet per day\n- 7.90 above 40 pallets\n\nAsk again in May.";
const EMPTY_ROOM = "Quiet Shelf";
const COLD = "Cold storage costs 8.20 per pallet per day.";
const ORDER = "We order about 40 pallets a month.";
const SIGN = "Jonas signs off anything above 500.";
const ARCHIVED = "Last year's supplier was Hansen.";
const ADDED = "Cold storage at Riverside holds 40 pallets.";
// A room whose one topic mixes her notes with the room's, in this order in its memory.
const WHOSE_ROOM = "Whose Notes";
const READ_NOTE = "Nordwind delivers on Tuesdays.";
const OLD_NOTE = "The loading bay closes at six.";
const OLD_PIN = "Pallets are stacked three high.";
const KEPT_NOTE = "Nordwind's invoices come by post.";
const HER_NOTE = "Call Nordwind before ordering more.";
const BUSY_ROOM = "Busy Notes";
const BUSY_NOTE = "Deliveries come before noon.";
/** Added while the busy room answers (checkAnswerEnds): its second note. */
const BUSY_LATER = "Saturday deliveries need a call first.";
const CALM_ROOM = "Calm Notes";
const CALM_NOTE = "The delivery at the Riverside depot comes before noon, and the driver calls ahead when the gate on the north side is closed.";
const LATE_ROOM = "Late Reads";
const DRAFT_ROOM = "Kept Drafts";
const DRAFT_A = "The rack code changes every month.";
const DRAFT_B = "Visitors sign in at reception.";
const LATE_KEPT = "The forklift is serviced in March.";
const LATE_EDITED = "The forklift is serviced in April.";
const LATE_ARCHIVED = "Pallet wrap comes from Brandt.";
/** Three archived notes: one deleted here, one deleted from another window while the read after that Delete is held. */
const HELD_ROOM = "Held Reads";
const HELD_FIRST = "The dock radio is on channel four.";
const HELD_OTHER = "The spare forklift key hangs by the door.";
const HELD_KEPT = "The cold room alarm is tested on Fridays.";
/** An archived note, and its older text kept in the archive beside it: the note's Delete for good takes both. */
const OLDER_ROOM = "Older Texts";
/** A room whose archive holds two older values kept as history beside an archived note of its own. */
const OLDER_VALUES_ROOM = "Older Values";
const OLDER_VALUE_NOTE = "The loading dock code is 7781.";
const OLDER_VALUE_FIRST = "The loading dock code is 5512.";
const OLDER_VALUE_SECOND = "The loading dock code is 3304.";
const OLDER_VALUE_ARCHIVED = "The dock closes at six.";
const STALE_ROOM = "Stale Read";
const STALE_NOTE = "The yard code is 6620.";
const STALE_GONE = "The yard code is 4108.";
const STALE_KEPT = "The yard code is 2297.";
const OLDER_NOW = "The side rack code is 2210.";
const OLDER_THEN = "The side rack code is 1105.";
/**
 * A note in use, an older archive's row under its id, and an archived note of its own: the row under the id in use goes
 * from the archive alone, so only its question says its earlier versions stay.
 */
const FILED_TWICE_ROOM = "Filed Twice";
const FILED_TWICE_IN_USE = "The yard rack code is 3321.";
const FILED_TWICE_ARCHIVED = "The yard rack code is 1190.";
const FILED_ALONE = "The yard lamp is on a timer.";
/**
 * Rooms seeded as Filed Twice, plus a second note in use: while a Delete's question is open in the panel, or its Delete
 * all's, another window archives both notes in use, and the second one showing in the archive says the archive was read
 * again.
 */
const FILED_MEANWHILE_ROOM = "Yard Row Meanwhile";
const FILED_ALL_MEANWHILE_ROOM = "Yard Archive Meanwhile";
const FILED_ARCHIVED_ELSEWHERE = "The yard bins go out on Mondays.";
// A room whose note is forgotten in another window while this one's first read is on its way.
const FORGET_ROOM = "Forgotten Reads";
const SHELF_ROOM = "Shelf List";
const longNote = (n: number) => `Shelf number ${n} holds the boxes for order ${100 + n}${n % 3 === 0 ? ", the ones that came back from the printer in autumn and still have to be counted before they go out again" : ""}.`;
const FORGOTTEN = "The rack code is 4417.";
const FORGET_STAYS = "Visitors sign in at reception.";
// A room whose notes are from different days, first a few and then many.
const ORDER_ROOM = "In Order";
/** Open items' topic as the memory names it; the tab shows it as Open items. */
const ITEMS_TOPIC = "Active Items";
// A room of open items ticked off while it answers.
const TICKS_ROOM = "Ticked While Answering";
/** An open item changed and ticked at once, in the ticks room. */
const TICK_ITEM = "Sweep the loading bay.";
const TICK_ITEM_CHANGED = "Sweep and hose down the loading bay.";
/** An item ticked twice at once, the first tick held on its way, in the ticks room. */
const TICK_LATE_ITEM = "Lock the side gate.";
/** In the ticks room: an item changed and ticked, then given newer words while that change is held. */
const NEWER_ITEM = "Paint the dock line.";
const NEWER_TICKED = "Paint the dock line yellow.";
const NEWER_WORDS = "Paint the dock line white.";
/** In the ticks room: a note saved three times, the first save held on its way. */
const TWICE_NOTE = "The forklift charges overnight.";
const TWICE_OLDER = "The forklift charges overnight in bay two.";
const TWICE_MIDDLE = "The forklift charges overnight in bay one.";
const TWICE_NEWER = "The forklift charges overnight in bay three.";
/** In the ticks room: a note saved, Changes opened and closed while that save is held, then saved again. */
const AWAY_NOTE = "The night shift parks by the fence.";
const AWAY_OLDER = "The night shift parks by the north fence.";
const AWAY_NEWER = "The night shift parks by the south fence.";
/** In the ticks room: a note saved, History opened and closed while that save is held, then its first words saved back. */
const BACK_NOTE = "The day shift parks by the gate.";
const BACK_OTHER = "The day shift parks by the west gate.";
/** In the ticks room: a note saved, the Files tab and back while that save is held, then its first words saved back. */
const TAB_NOTE = "The visitors' car park is at the back.";
const TAB_OTHER = "The visitors' car park is at the front.";
/** In the ticks room: a note changed in another window, then saved here and, while that save is held, the other change undone in History. */
const UNDO_FIRST = "The bins go out on Monday.";
const UNDO_EDITED = "The bins go out on Tuesday.";
const UNDO_HERS = "The bins go out on Friday.";
/** In the ticks room: a note changed in another window while it is open here, and again while words typed here are on their way. */
const TWO_FIRST = "The side door opens at eight.";
const TWO_ELSEWHERE = "The side door opens at nine.";
const TWO_HERS = "The side door opens at seven.";
const TWO_LATER = "The side door stays shut in winter.";
/** In the ticks room: a note given new words, archived and brought back with Undo while they are on their way, and the words refused. */
const UNDO_ARCHIVED_NOTE = "The paper towels are in the store room.";
const UNDO_ARCHIVED_WORDS = "The paper towels are in the cupboard.";
/** In the ticks room: a note saved, opened again while that save is held, other words typed and Escape pressed, and the save refused. */
const ESC_NOTE = "The ladder is kept in bay four.";
const ESC_HELD = "The ladder is kept in bay five.";
const ESC_OTHER = "The ladder is kept in bay six.";
/** In the ticks room: a note archived, its archive's answer held, and brought back with Undo. */
const UNDONE_NOTE = "The canteen opens at seven.";
/** In the ticks room: a note brought back with Undo while it is deleted for good in another window. */
const UNDO_REFUSED_NOTE = "The bike shed is unlocked at eight.";
/** In the forget room: a note brought back with Undo and forgotten in another window before the restore's answer. */
const UNDO_FORGOTTEN_NOTE = "The fire door is checked on Fridays.";
/** In the ticks room: a note given new words, archived while they are on their way, and the words refused. */
const REFUSED_NOTE = "The loading bay closes at six.";
const REFUSED_WORDS = "The loading bay closes at five.";
const AWAY_REFUSED_NOTE = "The yard lights go off at midnight.";
const AWAY_REFUSED_WORDS = "The yard lights go off at eleven.";
const TICK_REFUSED_ITEM = "Wipe down the scales.";
const TICK_REFUSED_WORDS = "Wipe down and check the scales.";
/** In the ticks room: notes given new words, the panel closed while they are on their way, and the words refused. */
const CLOSED_REFUSED_NOTE = "The forklift keys hang in the office.";
const CLOSED_REFUSED_WORDS = "The forklift keys hang by the office door.";
const CHANGED_REFUSED_NOTE = "Visitors sign in at the front desk.";
const CHANGED_REFUSED_WORDS = "Visitors sign in at reception.";
const CHANGED_ELSEWHERE = "Visitors sign in at the gatehouse.";
const GONE_REFUSED_NOTE = "The first aid kit is in the canteen.";
const GONE_REFUSED_WORDS = "The first aid kit is by the canteen door.";
/** In the ticks room: notes open, archived in another window meanwhile, one with her words typed and one left as it was. */
const OPEN_GONE_NOTE = "The spill kit is under the sink.";
const OPEN_GONE_WORDS = "The spill kit is under the sink by the loading bay.";
const OPEN_GONE_UNTOUCHED = "The ladder is chained to the wall.";
/** In the ticks room: the note pinned after a held change, so every change the page sent before has its answer. */
const LATER_NOTE = "Hi-vis vests hang by the door.";
/** A room whose note is given words too long to save. */
const TOO_LONG_ROOM = "Too Long Kept";
/** A room with two notes, whose memory reads as above its size once it holds a third. */
const BUDGET_ROOM = "Budget Follows";
const BUDGET_THIRD = "The forklift is serviced on Mondays.";
const TOO_LONG_NOTE = "The back door is locked at ten.";
const TOO_LONG_OTHER = "The front door is locked at eleven.";
const TOO_LONG_WORDS = `The back door is locked at nine. ${"Ask the porter for the key. ".repeat(Math.ceil(MEMORY_NOTE_MAX_CHARS / 28))}`;
const ok = (what: string) => console.log(`  ok  ${what}`);

const filesPanel = (page: Page) => page.locator(".attachments-browser:not(.memory-panel)");
const changeRows = (page: Page) => memoryPanel(page).locator(".memory-change");

async function enter(page: Page, room: string): Promise<void> {
	await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
	await roomShown(page);
}

async function home(page: Page): Promise<void> {
	await page.locator(".sidebar-home-btn").filter({ visible: true }).first().click().catch(async () => {
		await clickInSidebar(page, page.locator(".sidebar-home-btn"));
	});
	await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: 15_000 });
}

/** The panel opened from the room's bar, on whichever tab it opens on. */
async function openPanel(page: Page): Promise<void> {
	await openRoomPanel(page, "Files");
	await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
}

async function toTab(page: Page, tab: "files" | "memory"): Promise<void> {
	await openRoomPanel(page, tab === "memory" ? "Memory" : "Files");
	await (tab === "memory" ? memoryPanel(page) : filesPanel(page)).waitFor({ timeout: 10_000 });
}

/** The changes in the history, newest first, once the list is read. */
async function changeWords(page: Page): Promise<string[]> {
	await changeRows(page).first().waitFor({ timeout: 10_000 });
	return wordsOfRows(changeRows(page));
}

const addLine = (page: Page) => memoryPanel(page).getByRole("textbox", { name: ADD_LINE, exact: true });
/** Every control that changes a note, a search and a fold left out: none of them for someone who may only read. */
const noteControls = (page: Page) => memoryPanel(page).locator(".note-add, .note-acts button, .note .note-more > button, .note-topic > h3 > .note-act, .memory-note-tick:not(:disabled)");
const typed = (row: Locator) => row.getByRole("textbox", { name: "Note", exact: true });
/** One of what a note's ⋯ offers, which shows at its row's end while the mouse is on the row, and stays there while it is open; for a finger under its words. */
async function rowAction(row: Locator, name: string | RegExp): Promise<void> {
	if (await row.locator("textarea").count() === 0) {
		await row.page().mouse.move(5, 5);
		await row.hover();
	}
	await row.locator(".note-more > button").click();
	await row.getByRole("menuitem", { name, ...(typeof name === "string" ? { exact: true } : {}) }).click();
}
const archiveFold = (page: Page) => memoryPanel(page).locator(".note-archive-fold");
async function openArchive(page: Page): Promise<void> {
	const name = archiveFold(page).locator(".note-topic-name");
	await name.waitFor({ timeout: 10_000 });
	if (await name.getAttribute("aria-expanded") !== "true") await name.click();
}
/** The topic of the line that adds, picked from its menu. */
async function pickTopic(row: Locator, topic: string): Promise<void> {
	await row.locator(".topic-pick > .note-act").click();
	await row.getByRole("menuitemradio", { name: topic, exact: true }).click();
}

/** The notes shown, by the topic each is in, in order; a room of few notes shows them as one list, with no topic named. */
async function shownTopics(page: Page): Promise<Array<{ title: string; notes: string[] }>> {
	return memoryPanel(page).locator(".note-topic:not(.note-archive-fold) .note[data-in-topic]:not(.is-gone)").evaluateAll((rows, items) => {
		const out: Array<{ title: string; notes: string[] }> = [];
		for (const row of rows as HTMLElement[]) {
			const title = row.dataset.inTopic === items ? "Open items" : row.dataset.inTopic!;
			const words = row.querySelector<HTMLElement>(".memory-entry-text")?.innerText.trim();
			if (words === undefined) continue;
			const topic = out.find((one) => one.title === title) ?? out[out.push({ title, notes: [] }) - 1]!;
			topic.notes.push(words);
		}
		return out;
	}, ITEMS_TOPIC);
}

/** A room's notes into the archive: all of them, or the one with these words. */
async function emptyNotes(roomId: string, only?: string): Promise<void> {
	const listed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	for (const entry of (listed.body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries).filter((entry) => only === undefined || entry.text === only)) {
		const gone = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${entry.id}`, { method: "DELETE" });
		assert(gone.status === 200, `emptying a room's notes: ${gone.status}`);
	}
}

async function addNote(roomId: string, topic: string, text: string): Promise<void> {
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ topic, kind: "fact", text, newTopic: topic !== ITEMS_TOPIC }) });
	assert(made.status === 200, `seeding a note: ${made.status} ${JSON.stringify(made.body)}`);
}

/**
 * A room as Filed Twice holds it: an archived note of its own, a note in use, and an older archive's row under the
 * note in use's id; `alsoInUse` is a second note in use. Answers the room's id and its notes in use's ids.
 */
async function seedFiledTwice(name: string, alsoInUse?: string): Promise<{ roomId: string; inUseIds: string[] }> {
	const { roomId } = await openRoom(name);
	await emptyNotes(roomId);
	await addNote(roomId, "Yard", FILED_ALONE);
	await emptyNotes(roomId);
	await addNote(roomId, "Yard", FILED_TWICE_IN_USE);
	if (alsoInUse) await addNote(roomId, "Yard", alsoInUse);
	const notes = ((await requestJson(`/api/persistent-agents/${roomId}/memory/entries`)).body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries);
	const inUseIds = [FILED_TWICE_IN_USE, ...(alsoInUse ? [alsoInUse] : [])].map((text) => notes.find((entry) => entry.text === text)?.id);
	assert(inUseIds.every(Boolean), "the notes in use are among the notes");
	(await import("../src/memory-entries-store.js")).appendArchive(roomId, [{ entry: { id: inUseIds[0]!, kind: "fact", saved: "2026-11-01", pinned: false, text: FILED_TWICE_ARCHIVED }, why: "user", topic: "Yard", section: "Deep Memory" }]);
	return { roomId, inUseIds: inUseIds as string[] };
}

/** Another window archives these notes in use, as its own presses would. */
async function archiveElsewhere(roomId: string, ids: readonly string[]): Promise<void> {
	for (const id of ids) {
		const archived = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${encodeURIComponent(id)}`, { method: "DELETE" });
		assert(archived.status === 200, `the other window archives a note: ${archived.status} ${JSON.stringify(archived.body)}`);
	}
}

/** The files under the room's folder that hold these words. */
function roomFilesHolding(roomId: string, words: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (entry.isFile()) {
				// A temporary file the server renames away between the listing and the read holds nothing any more.
				let text: string;
				try {
					text = fs.readFileSync(file, "utf-8");
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
					throw error;
				}
				if (text.includes(words)) found.push(file);
			}
		}
	};
	walk(path.join(agentsRoot, roomId));
	return found;
}

async function newPage(browser: Browser, options: BrowserContextOptions = { viewport: { width: 1440, height: 900 } }, before?: (page: Page) => Promise<void>): Promise<Page> {
	const context = await browser.newContext({ reducedMotion: "reduce", ...options });
	// tsx wraps named functions in a helper the page does not have.
	await context.addInitScript("globalThis.__name = (target) => target");
	const page = await context.newPage();
	await before?.(page);
	await openAppHome(page, baseUrl);
	return page;
}

async function checkStrip(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, NOTES_ROOM);
	await openRoomPanel(page, "Files");
	assert(await filesPanel(page).isVisible(), "each icon opens its own place");
	await toTab(page, "memory");
	const strip = memoryPanel(page).locator(".panel-tabs .panel-tab-label");
	assert(JSON.stringify(await strip.allInnerTexts()) === JSON.stringify([MEMORY_TAB_LABEL, "Files", "Browser"]), `the strip names Memory, the files and the computer, got ${JSON.stringify(await strip.allInnerTexts())}`);
	const head = memoryPanel(page).locator(".att-head");
	// Counted as it waits: a fast computer opens the tab before its notes are drawn.
	await memoryPanel(page).locator(".note[data-note]").first().waitFor();
	const shownNotes = () => memoryPanel(page).locator(".note[data-note]").count();
	await waitUntil(async () => (await head.locator("[data-tab=memory]").getAttribute("aria-description") ?? "").startsWith(`${await shownNotes()} `) && await head.getByRole("tab", { name: MEMORY_TAB_LABEL, exact: true }).count() === 1, "to who hears the page Memory says how many notes it shows, and its tab is named Memory alone");
	assert(await memoryPanel(page).getByRole("switch").count() === 0 && await learningShown(page) === true, "no switch stands among a room's notes: Learning is in the + of the message box");
	await closeRoomPanel(page);
	await waitUntil(async () => (await page.locator(".attachments-browser").count()) === 0, "the panel closes");
	await openPanel(page);
	assert(await filesPanel(page).isVisible(), "the files are one tab further");
	await closeRoomPanel(page);
	await page.reload();
	await roomShown(page);
	await openRoomPanel(page, "Files");
	assert(await page.locator(".attachments-browser").first().isVisible() && await page.locator(".topbar .side-button").count() === 0, "after a reload the button opens the panel again, and the bar's makes way for the panel's");
	await closeContext(page.context());
	ok("the panel's strip holds Memory, the files and the computer, by name, and one button opens and closes it, with Memory's count and Learning in its menu");
}

/** A topic's section, with its name and the notes it shows. */
const topicOf = (page: Page, title: string) => memoryPanel(page).locator(`.note-topic[data-topic="${title}"]`);

/** The room's Memory tab, its panel opened first where it is closed. */
async function memoryOpen(page: Page): Promise<void> {
	if (!(await page.locator(".attachments-browser").first().isVisible())) await openPanel(page);
	await toMemory(page);
}

/**
 * The order says itself: under a subject what she pinned stands first, then the newest, and a day is said once, at the
 * end of its first note. A subject of one note too. In a full memory a long subject shows its newest
 * notes and the rest at a press, except those that are pinned; a search shows every match.
 */
async function checkOrder(browser: Browser): Promise<void> {
	const { roomId } = await openRoom(ORDER_ROOM);
	await emptyNotes(roomId);
	const said = (n: number) => `Crate ${n} stands in the hall.`;
	for (let n = 1; n <= 9; n += 1) await addNote(roomId, "Crates", said(n));
	await addNote(roomId, "Yard", "The yard gate squeaks.");
	const file = path.join(agentsRoot, roomId, "L1b", "current.md");
	const today = new Date(), day = (back: number) => { const at = new Date(today); at.setDate(at.getDate() - back); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; };
	// Crates 1 to 3 from last year, 4 to 6 from yesterday, 7 to 9 from today.
	const { parseMemoryDocument, renderMemoryDocument } = await import("../src/memory-entries.js");
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
	for (const topic of doc.topics) for (const entry of topic.entries) {
		const n = Number(/Crate (\d+)/.exec(entry.text)?.[1] ?? 9);
		entry.saved = entry.learned = n <= 3 ? day(400) : n <= 6 ? day(1) : day(0);
		if (n === 2) entry.pinned = true;
	}
	fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
	const page = await newPage(browser);
	await enter(page, ORDER_ROOM);
	await memoryOpen(page);
	const rows = () => topicOf(page, "Crates").locator(".note[data-note]:not([hidden])").evaluateAll((all) => all.map((row) => [/\d+/.exec(row.querySelector(".note-words")!.textContent!)![0], row.querySelector(".note-pinned") ? "pinned" : ""].join("|")));
	const all = ["2|pinned", "9|", "8|", "7|", "6|", "5|", "4|", "3|", "1|"];
	await waitUntil(async () => JSON.stringify(await rows()) === JSON.stringify(all), "pinned, then the newest").catch(async (error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(await rows())}`); });
	assert(await topicOf(page, "Crates").getByRole("heading", { name: /^Crates/ }).count() === 1, "a subject of several notes has its name over them");
	assert(await topicOf(page, "Yard").getByText("yard gate").isVisible(), "a subject of one note has its name over it too");
	assert(await topicOf(page, "Crates").locator(".note-older").count() === 0, "a memory of few notes keeps none back");

	for (let n = 1; n <= 31; n += 1) await addNote(roomId, n % 2 ? "Shelves" : "Weights", longNote(n));
	for (let n = 1; n <= 12; n += 1) await addNote(roomId, ITEMS_TOPIC, `Call supplier ${n} back`);
	await page.reload();
	await memoryOpen(page);
	await waitUntil(async () => JSON.stringify(await rows()) === JSON.stringify(all.slice(0, 6)), "a full memory shows a long subject's newest notes").catch(async (error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(await rows())}`); });
	assert(await topicOf(page, ITEMS_TOPIC).locator(".note[data-note]:not([hidden])").count() === 12 && await topicOf(page, ITEMS_TOPIC).locator(".note-older").count() === 0, "nothing still to do is ever put away");
	const box = await searchBox(page);
	await box.fill("Crate 1 ");
	await noteRow(page, said(1)).waitFor({ timeout: 5_000 });
	await box.fill("");
	const older = topicOf(page, "Crates").getByRole("button", { name: "3 older notes", exact: true });
	await older.focus();
	await page.keyboard.press("Enter");
	await waitUntil(async () => JSON.stringify(await rows()) === JSON.stringify(all), "the older ones show at a press");
	await waitUntil(() => page.evaluate(() => document.activeElement?.textContent?.includes("Crate 4") === true), "and the keyboard goes on at the first of them");
	await closeContext(page.context());
	ok("under a subject the pinned notes stand first, then the newest, with each day said once; a full memory keeps a long subject's older notes behind one button, and a search shows them");
}

async function checkNotes(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, NOTES_ROOM);
	await openPanel(page);
	await toTab(page, "memory");
	await waitUntil(async () => (await shownTopics(page)).length === 2, "the notes read").catch(async (error) => {
		throw new Error(`${(error as Error).message}: the tab shows ${JSON.stringify(await shownTopics(page))} and reads ${JSON.stringify((await memoryPanel(page).innerText().catch(() => "")).slice(0, 300))}`);
	});
	const topics = await shownTopics(page);
	// A new room starts with no open item: only the notes added to it.
	assert(JSON.stringify(topics) === JSON.stringify([{ title: "Prices", notes: [ORDER, COLD] }, { title: "Sign-off", notes: [SIGN] }]), `the notes under their topics, the newest first, got ${JSON.stringify(topics)}`);
	assert(await memoryPanel(page).getByRole("button", { name: "Search", exact: true }).count() === 0, "a few notes are read at a glance: no search over them");
	await home(page);
	await enter(page, MANY_ROOM);
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });
	const box = await searchBox(page);
	await box.fill("PALLET");
	await waitUntil(async () => JSON.stringify(await shownTopics(page)) === JSON.stringify([{ title: "Prices", notes: [ORDER, COLD] }]), "the search keeps the notes that hold its words");
	const marks = await memoryPanel(page).locator(".memory-entry-text mark").allInnerTexts();
	assert(marks.length === 2 && marks.every((mark) => mark === "pallet"), `each match is marked, whatever its case, got ${JSON.stringify(marks)}`);
	await box.fill("zebra");
	await memoryPanel(page).getByText(notesNoMatchSentence("zebra"), { exact: true }).waitFor({ timeout: 5_000 });
	await box.fill("");
	await waitUntil(async () => (await shownTopics(page)).length === 2, "clearing the search brings every note back");
	// What is pinned first, whoever pinned it, then the rest day by day back.
	await home(page);
	await enter(page, WHOSE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await waitUntil(async () => (await shownTopics(page))[0]?.notes.length === 5, "the mixed topic reads");
	const mixed = (await shownTopics(page))[0];
	assert(JSON.stringify(mixed) === JSON.stringify({ title: "Suppliers", notes: [KEPT_NOTE, OLD_PIN, HER_NOTE, OLD_NOTE, READ_NOTE] }), `the pinned notes first, then the rest day by day back, got ${JSON.stringify(mixed)}`);
	// A note that disagrees with a pinned one says so under its words; no other note does.
	for (const words of mixed!.notes) {
		const says = (await noteRow(page, words).locator(".note-problem").allInnerTexts()).map((text) => text.trim());
		assert(JSON.stringify(says) === JSON.stringify(words === READ_NOTE ? [DISAGREES_WITH_PINNED] : []), `"${words}" ${words === READ_NOTE ? "says it disagrees with a pinned note" : "says nothing under its words"}, got ${JSON.stringify(says)}`);
	}
	// A pin shows on its row; what a note came from stands in its menu.
	for (const words of mixed!.notes) {
		const row = await openNote(page, words);
		const from = (await (await noteSource(row)).innerText()).trim();
		const pinned = await row.getByRole("menuitem", { name: "Unpin", exact: true }).count() === 1;
		await page.keyboard.press("Escape");
		assert(pinned === (words === KEPT_NOTE || words === OLD_PIN), `"${words}" shows ${pinned ? "a" : "no"} pin`);
		assert(/^Added by you\b/.test(from) === (words === HER_NOTE) && !/confirmed/i.test(from), `"${words}" says where it came from, got ${JSON.stringify(from)}`);
		await page.keyboard.press("Escape");
	}
	await home(page);
	await enter(page, EMPTY_ROOM);
	await openPanel(page);
	await toMemory(page);
	await memoryPanel(page).getByText(EMPTY_LINE, { exact: true }).waitFor({ timeout: 10_000 });
	assert(await memoryPanel(page).getByRole("button", { name: "Search", exact: true }).count() === 0, "a room with no note offers a search over nothing");
	await closeContext(page.context());
	ok("Notes shows the notes under their topics, what is pinned first, its search marks the matches and says when none matches, and an empty room says how notes come");
}

async function checkKeyboard(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, NOTES_ROOM);
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });
	// Held by its id: while she types, the note's words are the field's.
	const row = memoryPanel(page).locator(`.note[data-note="${await noteRow(page, COLD).getAttribute("data-note")}"]`);
	const words = row.locator(".note-words");
	const focusIs = async (target: Locator, what: string) => waitUntil(async () => target.evaluate((element: Element) => element === document.activeElement), what);
	const panelStays = async (what: string) => assert(await memoryPanel(page).isVisible(), `${what}: the panel stays open`);

	// Escape ends the typing, keeps the panel, and the keyboard is back on the note; the words are the note's.
	await words.focus();
	await page.keyboard.press("Enter");
	await focusIs(typed(row), "Enter on a note opens it for typing");
	await typed(row).fill("Words she thinks better of.");
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await typed(row).count()) === 0, "Escape closes the note");
	await panelStays("Escape in a note");
	await focusIs(words, "the keyboard is back on the note after Escape");
	await waitUntil(() => savedWords(page, NOTES_ROOM, "Words she thinks better of."), "what she typed is saved");
	await row.getByRole("button", { name: /^Undo: / }).press("Enter");
	await waitUntil(() => savedWords(page, NOTES_ROOM, COLD), "Undo beside it brings the words from before back");
	await focusIs(words, "the keyboard is back on the note again");
	// Enter saves, then gives the keyboard back; the second puts the note's words back.
	for (const next of [`${COLD} For now.`, COLD]) {
		await page.keyboard.press("Enter");
		await typed(row).fill(next);
		await page.keyboard.press("Enter");
		await focusIs(words, "the keyboard is back on the note after Enter");
		await waitUntil(async () => (await words.innerText()).trim() === next && await savedWords(page, NOTES_ROOM, next), "the change is saved");
	}
	// Shift+Enter is a new line in the note, not a save.
	await page.keyboard.press("Enter");
	await page.keyboard.press("Shift+Enter");
	assert((await typed(row).inputValue()) === `${COLD}\n`, "Shift and Enter start a new line");

	// The note's menu takes the keyboard; Escape ends it alone, then the note.
	await typed(row).fill(COLD);
	const more = row.locator(".note-more > button");
	await more.focus();
	await page.keyboard.press("Enter");
	await focusIs(row.getByRole("menuitem", { name: "Edit", exact: true }), "the first of what the note can do has the keyboard");
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await row.getByRole("menu").count()) === 0, "Escape closes the menu");
	await focusIs(more, "the keyboard is back on the note's menu");
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await typed(row).count()) === 0, "Escape closes the note");
	await panelStays("Escape in the menu and the note");
	assert((await words.innerText()).trim() === COLD, "the note keeps its words again");

	// Forgotten from the keyboard, its Undo has the keyboard, and gives the note back.
	await focusIs(words, "the keyboard is back on the note");
	await page.keyboard.press("Enter");
	await row.locator(".note-more > button").focus();
	await page.keyboard.press("Enter");
	await row.getByRole("menuitem", { name: "Forget", exact: true }).focus();
	await page.keyboard.press("Enter");
	await focusIs(row.getByRole("button", { name: "Undo", exact: true }), "a forgotten note's Undo has the keyboard");
	await page.keyboard.press("Enter");
	await focusIs(words, "the keyboard is on the note Undo brought back");
	await waitUntil(() => savedWords(page, NOTES_ROOM, COLD), "the note is back");

	// Archive pressed in an open note whose words changed: the new words are saved first, and they are what the archive keeps.
	const rewritten = `${COLD} Rewritten before it was archived.`;
	await words.click();
	await typed(row).fill(rewritten);
	await row.locator(".note-more > button").click();
	await row.getByRole("menuitem", { name: "Forget", exact: true }).click();
	await waitUntil(() => archivedHas(NOTES_ROOM, rewritten), "the archive keeps the words she changed", 10_000);
	assert(!(await savedWords(page, NOTES_ROOM, COLD)), "the old words are not left in the notes");
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	await waitUntil(() => savedWords(page, NOTES_ROOM, rewritten), "Undo brings the note back with its new words");
	await noteRow(page, rewritten).locator(".note-words").click();
	await typed(noteRow(page, rewritten)).fill(COLD);
	await page.keyboard.press("Enter");
	await waitUntil(() => savedWords(page, NOTES_ROOM, COLD), "the note has its first words again");

	// The question before a note is deleted for good starts on the answer that changes nothing; Escape is that answer.
	await openArchive(page);
	const bin = archiveFold(page).getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).first();
	await bin.focus();
	const archivedBefore = await archiveFold(page).locator(".note").count();
	await page.keyboard.press("Enter");
	await focusIs(archiveFold(page).getByRole("button", { name: "Keep it", exact: true }), "the question's Keep it has the keyboard");
	// The lab's words: on the desktop the delete erases every wording the note had.
	assert((await archiveFold(page).locator(".note-sure > span").innerText()).trim() === "Delete this note? You can't bring it back.", "the question before a delete is the lab's");
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await archiveFold(page).locator(".note-sure").count()) === 0, "Escape closes the question");
	await panelStays("Escape in the question");
	await focusIs(bin, "the keyboard is back on the note's bin");
	assert(await archiveFold(page).locator(".note").count() === archivedBefore, "the note is not deleted");

	// The line that adds a note, opened by its Add: Escape ends it and keeps its words for when it opens again; Cancel lets them go. The same for a topic's own.
	for (const [button, field] of [["Add a note", ADD_LINE], ["Add a note to Prices", "Add a note to Prices"]] as const) {
		const here = memoryPanel(page).getByRole("button", { name: button, exact: true });
		await here.focus();
		await page.keyboard.press("Enter");
		const line = memoryPanel(page).getByRole("textbox", { name: field, exact: true });
		await focusIs(line, "the line has the keyboard");
		await page.keyboard.type("Words she gave up on.");
		await page.keyboard.press("Escape");
		await waitUntil(async () => (await line.count()) === 0, "Escape ends the line");
		await panelStays("Escape in the line");
		await focusIs(here, "the keyboard is back on its Add");
		await page.keyboard.press("Enter");
		assert(await line.inputValue() === "Words she gave up on.", "opened again, the line has her words");
		await memoryPanel(page).locator(".note-add").getByRole("button", { name: "Cancel", exact: true }).press("Enter");
		await focusIs(here, "the keyboard is back on its Add again");
	}

	// With nothing open, Escape closes the panel, as it always has.
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await memoryPanel(page).count()) === 0, "Escape with nothing open closes the panel");
	await closeContext(page.context());
	ok("by keyboard: Enter opens a note and saves it, Escape in a note, its menu, the delete question or the line that adds ends that alone and gives the keyboard back to where it opened, an archived note's Undo has it, and with nothing open Escape closes the panel");
}

/** Whether the server holds a note with these words in a room. */
/** Whether the room's archive holds a note with these words. */
async function archivedHas(room: string, words: string): Promise<boolean> {
	const rooms = await requestJson("/api/persistent-agents");
	const id = (rooms.body as Array<{ id: string; displayName: string }>).find((one) => one.displayName === room)!.id;
	const archive = await requestJson(`/api/persistent-agents/${id}/memory/archive`);
	return ((archive.body?.entries ?? []) as Array<{ text: string }>).some((entry) => entry.text === words);
}

async function savedWords(page: Page, room: string, words: string): Promise<boolean> {
	const rooms = await requestJson("/api/persistent-agents");
	const id = (rooms.body as Array<{ id: string; displayName: string }>).find((one) => one.displayName === room)!.id;
	const listed = await requestJson(`/api/persistent-agents/${id}/memory/entries`);
	return (listed.body.topics as Array<{ entries: Array<{ text: string }> }>).some((topic) => topic.entries.some((entry) => entry.text === words));
}

async function checkActions(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, NOTES_ROOM);
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });

	// A note opened offers Forget, which has its Undo, and no window that erases it: that is asked of the room in the chat.
	const opened = await openNote(page, COLD);
	await opened.locator(".note-more > button").click();
	assert(await opened.getByRole("menuitem", { name: "Forget", exact: true }).count() === 1, "an opened note's menu offers Forget");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");

	// One line adds a note under the topic picked for it.
	await (await openAddLine(page)).fill(ADDED);
	await pickTopic(memoryPanel(page).locator(".note-add").first(), "Prices");
	await addLine(page).press("Enter");
	const added = memoryPanel(page).locator(".note.is-new");
	await added.waitFor({ timeout: 10_000 });
	// Its tint is set in from its words, never edge to edge with the text.
	const inset = await added.evaluate((row) => Math.round(row.querySelector(".memory-entry-text")!.getBoundingClientRect().left - row.getBoundingClientRect().left));
	assert(inset >= 8, `the added note's tint keeps clear of its words, got ${inset} px in`);
	const under = async (title: string) => (await shownTopics(page)).find((topic) => topic.title === title)?.notes ?? [];
	assert(JSON.stringify((await under("Prices")).sort()) === JSON.stringify([ADDED, COLD, ORDER].sort()), `the added note is under Prices, got ${JSON.stringify(await shownTopics(page))}`);
	await toView(page, "history");
	assert((await changeWords(page))[0] === ADDED, `the history holds the add first, got ${JSON.stringify(await changeWords(page))}`);
	assert(await changeRows(page).first().getByRole("button", { name: new RegExp(`^${HISTORY_UNDO_LABEL}: `) }).count() === 1, "the add has its Undo");
	await toView(page, "notes");
	// With no topic picked it goes to General; Save does what Enter does, and both close the field.
	await (await openAddLine(page)).fill("The canteen closes at two.");
	await memoryPanel(page).locator(".note-add").first().getByRole("button", { name: "Save", exact: true }).click();
	await waitUntil(async () => (await under("General")).includes("The canteen closes at two."), "a note with no topic picked is under General");
	await waitUntil(async () => (await memoryPanel(page).locator(".note-add").count()) === 0, "a saved note's field closes");
	await (await openAddLine(page)).fill("Ana signs when Jonas is away.");
	await pickTopic(memoryPanel(page).locator(".note-add").first(), "Sign-off");
	await addLine(page).press("Enter");
	await waitUntil(async () => (await under("Sign-off")).includes("Ana signs when Jonas is away."), "a note with a topic picked is there");
	await waitUntil(async () => (await memoryPanel(page).locator(".note-add").count()) === 0, "a saved note's field closes");

	// An open item: added, ticked off, open again, and ticked off for good it is in the archive.
	const item = "Ask Riverside for the new rates.";
	await (await openAddLine(page)).fill(item);
	await pickTopic(memoryPanel(page).locator(".note-add").first(), "Still to do");
	await addLine(page).press("Enter");
	const itemRow = noteRow(page, item);
	// The ticks are saved one after another: the history is read once the three have landed.
	let ticksSaved = 0;
	page.on("response", (answer) => { if (answer.request().method() === "PUT" && /\/memory\/entries\//.test(answer.url()) && answer.status() === 200) ticksSaved += 1; });
	await itemRow.getByRole("button", { name: "Done", exact: true }).click();
	await itemRow.getByRole("button", { name: "Not done", exact: true }).click();
	await itemRow.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(async () => ticksSaved === 3, "the three ticks are saved", 10_000);
	await toView(page, "history");
	const ticks = (await changeWords(page)).slice(0, 4);
	assert(JSON.stringify(ticks) === JSON.stringify([`Marked done: "${item}"`, `Open again: "${item}"`, `Marked done: "${item}"`, item]), `the history holds each tick, got ${JSON.stringify(ticks)}`);
	await toView(page, "notes");
	await openArchive(page);
	const archivedItem = archiveFold(page).locator(".note").filter({ hasText: item });
	await archivedItem.getByRole("button", { name: "Put back", exact: true }).click();
	await itemRow.getByRole("button", { name: "Done", exact: true }).waitFor({ timeout: 10_000 });
	assert((await under("Open items")).includes(item), "a ticked item brought back is an open item again");

	// A note's words, changed where they stand: a click beside it saves them.
	const order = await openNote(page, ORDER);
	assert(await typed(order).inputValue() === ORDER, `the note opens on its words, got ${JSON.stringify(await typed(order).inputValue())}`);
	await typed(order).fill("We order about 45 pallets a month.");
	await memoryPanel(page).getByRole("heading", { name: ITEMS_HEAD }).click();
	await noteRow(page, "We order about 45 pallets a month.").locator(".note-words").waitFor({ timeout: 10_000 });
	await waitUntil(() => savedWords(page, NOTES_ROOM, "We order about 45 pallets a month."), "a click beside the note saves it");
	await toView(page, "history");
	assert((await changeWords(page))[0] === `Changed: "We order about 45 pallets a month.", was "${ORDER}"`, `the history holds the edit, got ${(await changeWords(page))[0]}`);
	await toView(page, "notes");

	// To another topic.
	await moveNote(page, "45 pallets", "Sign-off");
	await waitUntil(async () => (await under("Sign-off")).includes("We order about 45 pallets a month."), "the note moves under Sign-off");
	await toView(page, "history");
	assert((await changeWords(page))[0] === `Moved to Sign-off from Prices: "We order about 45 pallets a month."`, `the history holds the move, got ${(await changeWords(page))[0]}`);
	await toView(page, "notes");

	// Pin, then its way back, in the same place of its menu.
	const sign = noteRow(page, SIGN);
	await rowAction(sign, "Pin");
	await sign.locator(".note-pinned").waitFor({ state: "attached" });
	await rowAction(sign, "Unpin");
	await sign.locator(".note-pinned").waitFor({ state: "detached" });
	await toView(page, "history");
	await waitUntil(async () => (await changeWords(page))[0] === `Unpinned: "${SIGN}"` && (await changeWords(page))[1] === `Pinned: "${SIGN}"`, "the history holds the pin and the unpin");
	await toView(page, "notes");

	// Archived at once, with Undo in its place; left there it is in the archive.
	await rowAction(noteRow(page, COLD), "Forget");
	const gone = memoryPanel(page).locator(".note.is-gone");
	await gone.getByRole("button", { name: "Undo", exact: true }).click();
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });
	await rowAction(noteRow(page, COLD), "Forget");
	await gone.waitFor({ timeout: 10_000 });
	await toView(page, "history");
	await waitUntil(async () => (await changeWords(page))[0] === `Forgotten: "${COLD}"`, "the history holds the Forget");

	// Room settings, Memory: the budget, with no notes, no history and no archive; Archived notes brings the note back.
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Memory$/ }).first().click();
	const pane = page.locator(".room-maintenance-section");
	await pane.waitFor({ timeout: 10_000 });
	// The standard size is asked about only once the notes nearly fill it; a size somebody chose always stands there, with no percent while memory fits.
	await waitUntil(async () => /\d+ notes?/.test(await pane.innerText()), "the memory at a glance shows");
	await page.waitForLoadState("networkidle");
	assert(!(await pane.innerText()).includes("Memory size") && !/% full/.test(await pane.innerText()), "memory that fits its standard size asks nothing about it");
	const roomId = ((await requestJson("/api/persistent-agents")).body as Array<{ id: string; displayName: string }>).find((one) => one.displayName === NOTES_ROOM)!.id;
	const sizeTo = (tokens: number) => requestJson(`/api/persistent-agents/${roomId}/maintenance-settings`, { method: "PUT", body: JSON.stringify({ memoryBudgetTokens: tokens }) });
	assert((await sizeTo(25_000)).status === 200, "[setup] another size is kept");
	await page.keyboard.press("Escape");
	await page.locator(".rs-shell").waitFor({ state: "detached", timeout: 10_000 });
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Memory$/ }).first().click();
	await waitUntil(async () => (await pane.innerText()).includes("Memory size") && await pane.locator(".memory-budget-slider").inputValue() === "25000" && !/% full/.test(await pane.innerText()), "a size somebody chose shows, with no percent while memory fits");
	assert((await sizeTo(20_000)).status === 200, "[setup] the standard size again");
	const paneWords = await pane.innerText();
	assert(await pane.locator(".note-topic, .note, .memory-change").count() === 0 && !paneWords.includes("History"), "Room settings has no notes list and no history");
	assert(!/archive/i.test(paneWords) && !paneWords.includes(COLD) && await pane.getByRole("button", { name: /^(Show|Restore|Delete)$/ }).count() === 0, `Room settings lists no archive, got ${JSON.stringify(paneWords)}`);
	await page.keyboard.press("Escape");
	await page.locator(".rs-shell").waitFor({ state: "detached", timeout: 10_000 });
	await toView(page, "notes");
	await openArchive(page);
	await archiveFold(page).locator(".note").filter({ hasText: COLD }).getByRole("button", { name: "Put back", exact: true }).click();
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });
	await toView(page, "history");
	await waitUntil(async () => (await changeWords(page))[0] === `Put back: "${COLD}"`, "the history holds the bringing back");
	await toView(page, "notes");

	// The archive at the end of the notes: deleted for good only once asked, one or all of them.
	await rowAction(noteRow(page, "The canteen closes at two."), "Forget");
	await rowAction(noteRow(page, "Ana signs when Jonas is away."), "Forget");
	await openArchive(page);
	const canteen = archiveFold(page).locator(".note").filter({ hasText: "The canteen closes at two." });
	await canteen.hover();
	await canteen.getByRole("button", { name: "Delete for good", exact: true }).click();
	await canteen.getByRole("button", { name: "Delete", exact: true }).click();
	await waitUntil(async () => (await canteen.count()) === 0, "a note deleted for good leaves the archive");
	await archiveFold(page).getByRole("button", { name: "Delete all", exact: true }).click();
	// The lab's words, with the count.
	const askAll = (await archiveFold(page).locator(".note-sure > span").innerText()).trim();
	assert(/^Delete all \d+ notes\? You can't bring them back\.$/.test(askAll), `the question before Delete all is the lab's, got ${JSON.stringify(askAll)}`);
	await archiveFold(page).getByRole("button", { name: "Keep them", exact: true }).click();
	assert(await archiveFold(page).locator(".note").filter({ hasText: "Ana signs when Jonas is away." }).count() === 1, "Keep them deletes nothing");
	await closeContext(page.context());
	ok("a note or an open item is added, changed, moved, pinned, ticked off and archived where it stands, the history holds each, the archive brings it back or, asked first, deletes it for good, and Room settings, Memory keeps the budget and lists no archive");
}

/** Whether the server holds a turn in flight for the room. */
async function answering(roomId: string): Promise<boolean> {
	const statuses = await requestJson("/api/persistent-agents");
	const rows = statuses.body?.agents ?? statuses.body ?? [];
	return (Array.isArray(rows) ? rows : []).find((row: { id?: string }) => row.id === roomId)?.activeThread?.inFlight === true;
}

/** Whether a control is there, off, and says why. */
async function offWithReason(control: Locator): Promise<boolean> {
	return await control.count() === 1 && await control.isDisabled() && await control.getAttribute("title") === MEMORY_EDIT_BLOCKED_SENTENCE;
}

/**
 * Where the first row of the open view stands and how wide its words run, each place it was drawn at since the first
 * call. The view's own rows: the notes stay in the page, hidden, while History shows.
 */
async function placesDrawn(page: Page, view: "notes" | "history"): Promise<string[]> {
	return page.evaluate(async (rows) => {
		const seen = ((window as any).__places ??= new Set<string>()) as Set<string>;
		if (!(window as any).__watching) {
			(window as any).__watching = true;
			const draw = () => {
				const row = document.querySelector(rows);
				const words = row?.querySelector(".note-words, .memory-change-words");
				const panel = document.querySelector(".memory-panel-body");
				if (row && words && panel) {
					const [a, b] = [row.getBoundingClientRect(), words.getBoundingClientRect()];
					seen.add(`top ${Math.round(a.top)}, ${Math.round(a.height)} tall, words ${Math.round(b.width)} wide`);
				}
				if ((window as any).__watching) requestAnimationFrame(draw);
			};
			draw();
		}
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		return [...seen];
	}, view === "notes" ? ".memory-panel .memory-notes .note[data-note]" : ".memory-panel .memory-changes .memory-change");
}

/** A held answer begun from the message box, and the page showing it runs. */
async function holdAnAnswer(page: Page, roomId: string, words: string): Promise<void> {
	await page.locator(".composer-box textarea").fill(`${HOLD_ANSWER_MARKER}: ${words}`);
	await sendFromBox(page);
	await waitUntil(() => answersHeld() > 0, "the model holds the answer");
	await waitUntil(async () => await answering(roomId), "the room is answering");
	await page.locator(".stop-btn").waitFor({ timeout: 10_000 });
}

/** The held answer let go, and the page showing it ended. */
async function endTheAnswer(page: Page, roomId: string): Promise<void> {
	releaseHeldAnswers();
	await waitUntil(async () => !(await answering(roomId)), "the answer ends");
	await page.locator(".stop-btn").waitFor({ state: "detached", timeout: 10_000 });
}

/**
 * A message sent with the notes, then the history, open: the list stays where it is before, during and after the answer.
 * A note's menu and the add line stay on, as a change made then is saved once the answer ends; Undo stays in its place, off.
 */
async function checkNothingMoves(browser: Browser, roomId: string): Promise<void> {
	for (const view of ["notes", "history"] as const) {
		const page = await newPage(browser);
		// Behind History the notes stay, hidden: their read is held until History is watched, so they draw behind it then.
		const notesRead = view === "history" ? await holdNotesReads(page, roomId) : null;
		notesRead?.hold();
		await enter(page, CALM_ROOM);
		await openPanel(page);
		await toMemory(page);
		await toView(page, view);
		const action = view === "notes"
			? noteRow(page, CALM_NOTE).locator(".note-more > button")
			: changeRows(page).first().getByRole("button", { name: new RegExp(`^${HISTORY_UNDO_LABEL}: `) });
		await action.waitFor({ timeout: 10_000 });
		let before = await placesDrawn(page, view);
		if (notesRead) {
			await waitUntil(async () => notesRead.held() > 0, "history: the notes' read is held");
			await notesRead.release();
			await noteRow(page, CALM_NOTE).waitFor({ state: "attached", timeout: 10_000 });
			before = await placesDrawn(page, view);
		}
		await holdAnAnswer(page, roomId, "what do we keep about deliveries?");
		// Read before the wait for "off", so a page that takes its controls away is measured too.
		if (view === "history") await waitUntil(async () => (await action.count()) === 0 || (await action.isDisabled()), "history: the answer reaches the tab");
		const during = await placesDrawn(page, view);
		assert(before.length === 1 && during.length === 1, `${view}: the list moved as the room began to answer: before ${JSON.stringify(before)}, during ${JSON.stringify(during)}`);
		if (view === "notes") assert(await action.isEnabled() && await memoryPanel(page).getByRole("button", { name: "Add a note", exact: true }).isEnabled(), "notes: while the room answers, a note's menu and Add stay on");
		else assert(await offWithReason(action), `history: while the room answers, Undo stays in its place, off, with the reason; it is ${await action.count() === 0 ? "gone" : JSON.stringify(await action.evaluate((element) => element.outerHTML))}`);
		await endTheAnswer(page, roomId);
		await waitUntil(async () => await action.count() === 1 && await action.isEnabled() && await action.getAttribute("title") !== MEMORY_EDIT_BLOCKED_SENTENCE, `${view}: the action is on once the answer ends`, 10_000);
		const after = await placesDrawn(page, view);
		assert(after.length === 1, `${view}: the list moved as the answer ended: ${JSON.stringify(after)}`);
		await page.evaluate(() => { (window as any).__watching = false; });
		await closeContext(page.context());
	}
	ok("sending a message moves nothing in the notes or the history, before, during or after the answer: a note and the add line stay on, Undo stays in its place, off with the reason");
}

/**
 * The add line and a note open as she sends a message keep her words: the note's are saved as she leaves it for the
 * message box, and it opens again with them while the room answers; the add line keeps its words through the answer,
 * and Escape leaves them unsaved.
 */
async function checkOpenForms(browser: Browser, roomId: string): Promise<void> {
	const page = await newPage(browser);
	await enter(page, CALM_ROOM);
	await openPanel(page);
	await toMemory(page);
	await toView(page, "notes");
	await noteRow(page, CALM_NOTE).waitFor({ timeout: 10_000 });
	const half = "Half a note.";
	const edit = `${CALM_NOTE} Half an edit.`;
	await (await openAddLine(page)).fill(half);
	const row = await openNote(page, CALM_NOTE);
	await typed(row).fill(edit);
	await holdAnAnswer(page, roomId, "and for the forms?");
	const lineKept = async (when: string) => assert((await addLine(page).inputValue()) === half && await addLine(page).isEditable(), `${when}: the add line keeps its words and stays on`);
	await lineKept("while the room answers");
	const again = await openNote(page, edit);
	assert((await typed(again).inputValue()) === edit && await again.locator(".note-more > button").isEnabled(), "while the room answers, the note opens again with the words she typed, and its menu stays on");
	await typed(again).press("Escape");
	await typed(again).waitFor({ state: "detached", timeout: 5_000 });
	await endTheAnswer(page, roomId);
	await lineKept("once the answer ends");
	await waitUntil(async () => await savedWords(page, CALM_ROOM, edit), "the note's words are saved", 15_000);
	await addLine(page).press("Escape");
	await waitUntil(async () => (await addLine(page).count()) === 0, "Escape ends the add line");
	assert(!(await savedWords(page, CALM_ROOM, half)), "the add line's words, left with Escape, are not written");
	await closeContext(page.context());
	ok("a note open as she sends a message keeps her words, saved, and opens with them while the room answers; the add line keeps its words through the answer, and Escape leaves them unsaved");
}

/** Words typed in the add line and not saved yet stay through a search: the line is out of view while it runs, and back with them once it is cleared. */
async function checkAddLineThroughSearch(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, MANY_ROOM);
	await openPanel(page);
	await toMemory(page);
	await toView(page, "notes");
	await noteRow(page, COLD).waitFor({ timeout: 10_000 });
	const draft = "Half a note, typed before a search.";
	await (await openAddLine(page)).fill(draft);
	const box = await searchBox(page);
	await box.fill("zebra");
	await waitUntil(async () => !(await addLine(page).isVisible()), "the add line is out of view while the search runs");
	await box.fill("");
	await addLine(page).waitFor({ timeout: 5_000 });
	assert((await addLine(page).inputValue()) === draft, `the add line keeps its words through a search, got ${JSON.stringify(await addLine(page).inputValue())}`);
	assert(!(await savedWords(page, MANY_ROOM, draft)), "the add line's words are not written by the search");
	await addLine(page).press("Escape");
	await closeContext(page.context());
	ok("words typed in the add line and not saved yet stay through a search");
}

/**
 * An add whose answer is lost before the server has it, so the line says it wasn't saved; the add then reaches the
 * server late, and she changes the words and saves again: her changed words are added as a note too, never answered
 * with the first ones.
 */
async function checkChangedAddAfterLateFirst(browser: Browser, roomId: string): Promise<void> {
	const page = await newPage(browser);
	await enter(page, CALM_ROOM);
	await openPanel(page);
	await toMemory(page);
	await toView(page, "notes");
	await noteRow(page, CALM_NOTE).waitFor({ timeout: 10_000 });
	const first = "The north gate opens at seven.";
	const changed = "The north gate opens at half past seven.";
	// The first add never reaches the server from the page: its answer is lost, and the page reads the notes without it.
	let lost: string | null = null;
	const adds = (url: URL) => url.pathname.endsWith(`/${roomId}/memory/entries`);
	await page.route(adds, async (route) => {
		if (route.request().method() !== "POST" || lost !== null) return route.fallback();
		lost = route.request().postData();
		await route.abort("connectionreset");
	});
	const line = memoryPanel(page).locator(".note-add").first();
	await (await openAddLine(page)).fill(first);
	await addLine(page).press("Enter");
	await waitUntil(async () => lost !== null && (await line.locator(".note-foot-said").innerText()).trim() !== "" && await line.getByRole("button", { name: "Save", exact: true }).isEnabled(), "the first add is said not saved", 10_000);
	assert(!(await savedWords(page, CALM_ROOM, first)), "the first add hasn't reached the server yet");
	// It reaches the server late, as sent.
	const late = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: lost! });
	assert(late.status === 200 && await savedWords(page, CALM_ROOM, first), `the first add lands late: ${late.status}`);
	// She changes the words and saves again.
	await (await openAddLine(page)).fill(changed);
	await addLine(page).press("Enter");
	// The line is read in one look: once an add lands, the line leaves with its words, so a read of one
	// after another can wait for a said-line that is gone for good.
	await waitUntil(() => memoryPanel(page).locator(".note-add").evaluateAll(([add]) => {
		if (!add) return true;
		const words = add.querySelector("textarea")?.value ?? "";
		const said = add.querySelector<HTMLElement>(".note-foot-said")?.innerText.trim() ?? "";
		const save = [...add.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Save");
		return words === "" || (said !== "" && save !== undefined && !save.disabled);
	}), "the changed words have their answer", 10_000);
	assert(await savedWords(page, CALM_ROOM, changed), `her changed words are saved, not answered with the first ones`);
	await noteRow(page, changed).waitFor({ timeout: 10_000 });
	await page.unroute(adds);
	await closeContext(page.context());
	await emptyNotes(roomId, first);
	await emptyNotes(roomId, changed);
	ok("an add whose answer was lost and that reached the server late, then changed and saved again: the changed words are added too");
}

/** A note added while History shows: back at the notes, the add line can be seen and typed in. */
async function checkAddLineAfterHistory(browser: Browser, roomId: string): Promise<void> {
	const page = await newPage(browser);
	await enter(page, CALM_ROOM);
	await openPanel(page);
	await toMemory(page);
	await toView(page, "notes");
	await noteRow(page, CALM_NOTE).waitFor({ timeout: 10_000 });
	const words = "The side door stays locked after six.";
	let held: Route | null = null;
	const adds = (url: URL) => url.pathname.endsWith(`/${roomId}/memory/entries`);
	await page.route(adds, async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		held = route;
	});
	const before = await (await openAddLine(page)).boundingBox();
	await (await openAddLine(page)).fill(words);
	await addLine(page).press("Enter");
	await waitUntil(() => held !== null, "the add is held", 5_000);
	await toView(page, "history");
	const answered = page.waitForResponse((response) => response.request().method() === "POST" && adds(new URL(response.url())), { timeout: 10_000 });
	await held!.continue();
	await answered;
	await waitUntil(() => savedWords(page, CALM_ROOM, words), "the add is saved", 10_000);
	// Out of view behind History, the line is found by its place, not its name.
	await waitUntil(async () => (await memoryPanel(page).locator(".note-add").count()) === 0, "the line closes once the add is saved", 10_000);
	await toView(page, "notes");
	// Opened again it is as tall as a new one, not as the words that were in it.
	await openAddLine(page);
	let after: Awaited<ReturnType<Locator["boundingBox"]>> = null;
	await waitUntil(async () => { after = await addLine(page).boundingBox(); return before !== null && after !== null && Math.abs(after.height - before.height) < 1; }, `back from History the add line is as tall as before: ${JSON.stringify(before)}`, 3_000).catch(() => { throw new Error(`back from History the add line is as tall as before: ${JSON.stringify(before)} then ${JSON.stringify(after)}`); });
	await (await openAddLine(page)).click({ timeout: 5_000 });
	await page.keyboard.type("Back at the notes.");
	assert((await addLine(page).inputValue()) === "Back at the notes.", "back from History, the add line takes her words");
	await addLine(page).press("Escape");
	await page.unroute(adds);
	await closeContext(page.context());
	await emptyNotes(roomId, words);
	ok("a note added while History shows: back at the notes, the add line shows and takes words");
}

/**
 * Nothing of a note behind the panel's head as the notes scroll under it: the notes are drawn in one loud colour, with a
 * note just added and its menu open among them, and none of it may show in the head. Also at a screen scale that
 * puts the head's edge between two pixels, as the browser's zoom does.
 */
async function checkNotesHeader(browser: Browser): Promise<void> {
	const showing: string[] = [];
	for (const [where, options] of [
		["1440 light", desktop(1440, 900, LIGHT)],
		["1440 dark", desktop(1440, 900, DARK)],
		["1440 at 110%", { ...desktop(1440, 900, LIGHT), deviceScaleFactor: 2.2 }],
		["390 light", phone(LIGHT)],
		["390 dark", phone(DARK)],
		["390 at 2.625", { ...phone(LIGHT), deviceScaleFactor: 2.625 }],
	] as const) {
		const page = await newPage(browser, options);
		await enter(page, LONG_ROOM);
		await openPanel(page);
		await toMemory(page);
		await toView(page, "notes");
		await noteRow(page, LONG_WORD).waitFor({ timeout: 10_000 });
		const words = `Header check ${where}.`;
		await (await openAddLine(page)).fill(words);
		await addLine(page).press("Enter");
		await memoryPanel(page).locator(".note.is-new").filter({ hasText: words }).waitFor({ timeout: 10_000 });
		const added = await openNote(page, words);
		await added.locator(".note-more > button").click();
		await added.getByRole("menu").waitFor({ timeout: 5_000 });
		const header = await memoryPanel(page).evaluate((panel) => {
			// On a phone the notes stand under the room's own tabs, with no head of theirs.
			const own = panel.querySelector(":scope > .att-head")!.getBoundingClientRect();
			const head = own.height > 0 ? own : document.querySelector(".room-places")!.getBoundingClientRect();
			const box = panel.getBoundingClientRect();
			return { x: box.left, y: head.top, width: box.width, height: Math.floor(head.bottom - head.top) - 1 };
		});
		const loudIn = async () => {
			const picture = (await page.screenshot({ clip: header })).toString("base64");
			return page.evaluate(async (data) => {
				const image = new Image();
				image.src = `data:image/png;base64,${data}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				[canvas.width, canvas.height] = [image.width, image.height];
				const context = canvas.getContext("2d")!;
				context.drawImage(image, 0, 0);
				const { data: rgba } = context.getImageData(0, 0, image.width, image.height);
				let count = 0;
				for (let i = 0; i < rgba.length; i += 4) if (rgba[i]! - rgba[i + 1]! > 30 && rgba[i + 2]! - rgba[i + 1]! > 30) count++;
				return count;
			}, picture);
		};
		// Some computers smooth plain letters with a little colour, the head's own too.
		const before = await loudIn();
		// With room under the list, its last note scrolls under the head too.
		await page.addStyleTag({ content: ".memory-notes::after { content: \"\"; display: block; height: 900px; } .note-topic, .note-topic * { color: #f0f !important; background: #f0f !important; border-color: #f0f !important; box-shadow: none !important; }" });
		const body = memoryPanel(page).locator(".memory-panel-body");
		const end = await body.evaluate((element) => element.scrollHeight - element.clientHeight);
		assert(end > 100, `${where}: the notes scroll, by ${end} px`);
		const loud: string[] = [];
		for (let top = 5; top < end; top += 37) {
			await body.evaluate((element, to) => { element.scrollTop = to; }, top);
			const now = await loudIn();
			if (now > before) loud.push(`${top} (${now} points, ${before} without)`);
		}
		if (loud.length) showing.push(`${where}: scrolled to ${loud.slice(0, 6).join(", ")}${loud.length > 6 ? " and more" : ""}`);
		await closeContext(page.context());
	}
	assert(showing.length === 0, `notes show behind the panel's head:\n${showing.join("\n")}`);
	ok("as the notes scroll, nothing of a note shows behind the panel's head, light and dark, at 1440 and 390, also at a scale between two pixels");
}

/** A note added, one changed and a changed open item archived while the room answers: each is saved at once, and stays once the answer ends. */
async function checkSavedWhileAnswering(browser: Browser, roomId: string): Promise<void> {
	const item = "Book the crane for the north pier.";
	const itemNow = "Book the crane for the north pier on Monday.";
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "item", text: item }) });
	assert(made.status === 200, `seeding an open item: ${made.status} ${JSON.stringify(made.body)}`);
	const page = await newPage(browser);
	await enter(page, BUSY_ROOM);
	await holdAnAnswer(page, roomId, "what do we keep about deliveries?");
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, BUSY_NOTE).waitFor({ timeout: 10_000 });
	await (await openAddLine(page)).fill(BUSY_LATER);
	await addLine(page).press("Enter");
	await waitUntil(() => savedWords(page, BUSY_ROOM, BUSY_LATER), "the added note is saved while the room answers", 10_000);
	const changed = `${BUSY_NOTE} Not on Fridays.`;
	const row = await openNote(page, BUSY_NOTE);
	await typed(row).fill(changed);
	await page.keyboard.press("Enter");
	await waitUntil(() => savedWords(page, BUSY_ROOM, changed), "the changed note is saved while the room answers", 10_000);
	const itemRow = await openNote(page, item);
	await typed(itemRow).fill(itemNow);
	await rowAction(itemRow, "Forget");
	await waitUntil(() => archivedHas(BUSY_ROOM, itemNow), "the item is archived with its new words while the room answers", 10_000);
	assert(await answering(roomId), "the room is still answering after all three are saved");
	assert(await memoryPanel(page).locator(".note-problem").count() === 0, "nothing asks her to wait");
	await endTheAnswer(page, roomId);
	assert(await savedWords(page, BUSY_ROOM, BUSY_LATER) && await savedWords(page, BUSY_ROOM, changed) && await archivedHas(BUSY_ROOM, itemNow), "all three stay once the answer ends");
	await closeContext(page.context());
	ok("a note added, one changed and a changed item archived while the room answers are saved at once, and stay once the answer ends");
}

/** An archived note deleted for good while the room answers is refused, as on main, and the archive says when it can be; once the answer ends, it goes. */
async function checkDeleteWhileAnswering(browser: Browser, roomId: string): Promise<void> {
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "The coach park closes at ten." }) });
	assert(made.status === 200, `seeding a note: ${made.status} ${JSON.stringify(made.body)}`);
	const noteId = String(made.body?.entry?.id);
	assert((await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${noteId}`, { method: "DELETE" })).status === 200, "the note is archived");
	const page = await newPage(browser);
	await enter(page, BUSY_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const row = archiveFold(page).locator(`[data-archived="${noteId}"]`);
	await row.waitFor({ timeout: 10_000 });
	await holdAnAnswer(page, roomId, "and the coach park?");
	const deleteForGood = async () => {
		await row.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
		await archiveFold(page).locator(".note-sure .rs-btn-danger").click();
	};
	await deleteForGood();
	const line = archiveFold(page).locator(".note-problem");
	await line.waitFor({ timeout: 10_000 }).catch(() => { throw new Error("the archive says the delete wasn't done"); });
	assert((await line.innerText()).trim() === ARCHIVE_DELETE_WAITS_LINE, `the archive says she can delete once the answer ends, got ${JSON.stringify(await line.innerText())}`);
	assert(await archivedHas(BUSY_ROOM, "The coach park closes at ten."), "nothing is deleted while the room answers");
	await endTheAnswer(page, roomId);
	await deleteForGood();
	await waitUntil(async () => !(await archivedHas(BUSY_ROOM, "The coach park closes at ten.")), "the note is deleted for good once the answer has ended", 10_000);
	await closeContext(page.context());
	ok("an archived note deleted for good while the room answers is refused with when she can, and goes once the answer has ended");
}

/**
 * In a long list, an archived note's Undo stands where the note was and as tall, so a second press at the same place takes
 * no other note, and stays while the pointer is on it. A note corrected while a search shows it stays until the search
 * changes. The panel and the empty chat count the same.
 */
async function checkUndoInPlace(browser: Browser): Promise<void> {
	const { roomId } = await openRoom(SHELF_ROOM);
	await emptyNotes(roomId);
	for (let n = 1; n <= 40; n += 1) await addNote(roomId, n > 36 ? "Weights" : "Shelves", longNote(n));
	await addNote(roomId, "Paint", "The paint tins stand by the door.");
	await addNote(roomId, "Yard", "The yard gate squeaks.");
	const page = await newPage(browser);
	await enter(page, SHELF_ROOM);
	await openPanel(page);
	await toMemory(page);
	const ids = () => memoryPanel(page).locator(".note[data-note]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.note!));
	const boxOf = async (row: Locator) => (await row.boundingBox())!;
	// A full memory keeps a long subject's older notes behind a button, and draws only their places: a room of years has hundreds.
	await topicOf(page, "Shelves").locator(".note-older").waitFor({ timeout: 15_000 });
	const [places, drawn] = await topicOf(page, "Shelves").locator(".note[data-note][hidden]").evaluateAll((rows) => [rows.length, rows.filter((one) => one.childElementCount > 0).length]);
	assert(places! > 0 && drawn === 0, `the notes behind the button wait undrawn: ${drawn} of ${places} are drawn`);
	await topicOf(page, "Shelves").locator(".note-older").click();
	await noteRow(page, longNote(3)).waitFor({ timeout: 15_000 });
	const before = await ids();
	const third = noteRow(page, longNote(3));
	const id = (await third.getAttribute("data-note"))!;
	const next = noteRow(page, longNote(2));
	await third.hover();
	const nextWas = await boxOf(next);
	const more = await boxOf(third.locator(".note-more > button"));
	const at: [number, number] = [more.x + more.width / 2, more.y + more.height / 2];
	await rowAction(third, "Forget");
	const gone = memoryPanel(page).locator(`.note.is-gone[data-note="${id}"]`);
	await gone.getByRole("button", { name: "Undo", exact: true }).waitFor({ timeout: 10_000 });
	await waitUntil(async () => !(await gone.innerText()).includes("Saving"), "the archive has landed");
	assert(JSON.stringify(await ids()) === JSON.stringify(before), "the archived note's Undo stands where the note was, once the archive has landed too");
	assert(Math.abs((await boxOf(next)).y - nextWas.y) < 1, `the next note stays where it was: ${nextWas.y}, now ${(await boxOf(next)).y}`);
	const counted = async () => /\d+/.exec(await memoryPanel(page).locator("[data-tab=memory]").getAttribute("aria-description") ?? "")?.[0];
	await waitUntil(async () => await counted() === "41", "the panel counts the notes left").catch(async (error) => { throw new Error(`${(error as Error).message}, got ${await counted()}`); });
	// A second press at the same place takes no other note, and under the pointer it waits past its time.
	await page.mouse.click(at[0], at[1]);
	await page.keyboard.press("Escape");
	await gone.hover();
	await page.waitForTimeout(10_500);
	assert(await gone.count() === 1, "under the pointer the Undo stays");
	assert(await noteRow(page, longNote(2)).count() === 1 && await memoryPanel(page).locator(".note.is-gone").count() === 1, "a second press at the same place takes no other note");
	await gone.getByRole("button", { name: "Undo", exact: true }).click();
	await gone.waitFor({ state: "detached", timeout: 10_000 });
	await waitUntil(async () => JSON.stringify(await ids()) === JSON.stringify(before), "brought back, the note stands where it was").catch(async () => { throw new Error(`brought back, the note stands at ${(await ids()).indexOf(id)}, it was at ${before.indexOf(id)}`); });
	// A topic's only note: its topic keeps its place too.
	const paint = noteRow(page, "The paint tins stand by the door.");
	await rowAction(paint, "Forget");
	await waitUntil(async () => { const row = memoryPanel(page).locator(".note.is-gone"); return await row.count() === 1 && !(await row.innerText()).includes("Saving"); }, "the topic's only note is archived");
	const paintNow = await ids();
	assert(JSON.stringify(paintNow) === JSON.stringify(before), `a topic whose only note was archived keeps its place while the Undo shows: ${before} is now ${paintNow}`);
	await page.mouse.move(5, 5);
	await waitUntil(async () => await memoryPanel(page).locator(".note.is-gone").count() === 0, "once the pointer has moved on, the row goes", 15_000);

	// Corrected under a search its new words no longer fit.
	const box = await searchBox(page, "notes");
	await box.fill("shelf number 7 ");
	const found = await openNote(page, longNote(7));
	await typed(found).fill("The seventh one holds lamps.");
	await page.keyboard.press("Enter");
	await waitUntil(() => savedWords(page, SHELF_ROOM, "The seventh one holds lamps."), "the correction is saved");
	assert(await noteRow(page, "The seventh one holds lamps.").count() === 1, "a note corrected under a search stays in sight");
	await box.fill("shelf number 8 ");
	await waitUntil(async () => await noteRow(page, "The seventh one holds lamps.").count() === 0 && await noteRow(page, longNote(8)).count() === 1, "it leaves once the search changes");
	await closeContext(page.context());
	ok("in a long list an archived note's Undo stands where the note was, under the pointer it stays and no other note slides there, brought back the note is where it was, the counts agree, and a note corrected under a search stays until the search changes");
}

/** An open item changed and ticked off at once: its new words are saved before it leaves the notes, never lost. */
async function checkTickWithNewWords(browser: Browser, roomId: string): Promise<void> {
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "item", text: TICK_ITEM }) });
	assert(made.status === 200, `seeding an open item: ${made.status} ${JSON.stringify(made.body)}`);
	const page = await newPage(browser);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, TICK_ITEM);
	await typed(row).fill(TICK_ITEM_CHANGED);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	// Under the pointer it stays, so the next item doesn't slide there.
	await page.mouse.move(5, 5);
	await waitUntil(async () => (await noteRow(page, TICK_ITEM_CHANGED).count()) === 0 && (await noteRow(page, TICK_ITEM).count()) === 0, "the ticked item leaves the notes", 20_000);
	const items = ((await requestJson(`/api/persistent-agents/${roomId}/memory/entries`)).body.topics as Array<{ entries: Array<{ text: string; status?: string }> }>).flatMap((topic) => topic.entries);
	const ticked = items.find((entry) => entry.text.includes(TICK_ITEM_CHANGED));
	assert(ticked?.status === "done", `the item is ticked off with her new words, got ${JSON.stringify(items.filter((entry) => entry.text.includes("loading bay")))}`);
	await closeContext(page.context());
	ok("an open item changed and ticked off before its words were saved is ticked off with her new words");
}

/** A note seeded in a room, by its id. */
async function seedNote(roomId: string, kind: "fact" | "item", text: string): Promise<string> {
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind, text }) });
	assert(made.status === 200, `seeding a note: ${made.status} ${JSON.stringify(made.body)}`);
	return String(made.body?.entry?.id);
}

/** A note as the server lists it now among the notes; undefined when it is not there. */
async function storedNote(roomId: string, noteId: string): Promise<{ text: string; status?: string } | undefined> {
	const listed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	return (listed.body.topics as Array<{ entries: Array<{ id: string; text: string; status?: string }> }>).flatMap((topic) => topic.entries).find((entry) => entry.id === noteId);
}

/**
 * A held request sent on to the server. Playwright keeps one pool of kept-alive connections for every page, and one the
 * server has just closed as idle resets the request sent on it: that request is sent once more. Never a PUT, which
 * writes a history row each time it lands: `sentOn` sends those. Every other request here, sent twice, ends as once: a
 * read changes nothing, and an archive or a restore already done is answered as already saved, or refused, which fails the row.
 */
function forwarded(route: Route): Promise<APIResponse> {
	assert(route.request().method() !== "PUT", "a held PUT goes on through sentOn, never sent twice");
	return route.fetch({ maxRetries: 1 });
}

type Answer = Parameters<Route["fulfill"]>[0];

/**
 * A held change sent on to the server, as the answer to fulfil its route with. A PUT goes once, on a connection of its
 * own, never one of the pool's the server may have closed as idle, with the page's own method, headers and body and the
 * cookies route.fetch would add. Any other change goes through `forwarded`.
 */
async function sentOn(route: Route): Promise<Answer> {
	const request = route.request();
	if (request.method() !== "PUT") return { response: await forwarded(route) };
	const headers = { ...request.headers() };
	const cookies = await request.frame().page().context().cookies(request.url());
	if (headers.cookie === undefined && cookies.length > 0) headers.cookie = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
	const body = request.postDataBuffer() ?? Buffer.alloc(0);
	headers["content-length"] = String(body.byteLength);
	return new Promise<Answer>((resolve, reject) => {
		http.request(request.url(), { method: "PUT", headers, agent: false }, (answer) => {
			const chunks: Buffer[] = [];
			answer.on("data", (chunk: Buffer) => chunks.push(chunk)).on("error", reject).on("end", () => resolve({
				status: answer.statusCode,
				headers: Object.fromEntries(Object.entries(answer.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join("\n") : String(value)])),
				body: Buffer.concat(chunks),
			}));
		}).on("error", reject).end(body);
	});
}

interface HeldChange {
	held: () => boolean;
	/** The note's changes the page sent after the held one, and how many of them have their answer. */
	laterSent: () => number;
	laterAnswered: () => number;
	release: () => void;
}

/**
 * One note's changes as the page sends them: the first held until `release`, before the server sees it, or with
 * `answerHeld` after the server has done it and before the page has its answer. Every later change of the note goes on at once.
 */
async function holdFirstChange(page: Page, noteId: string, answerHeld = false): Promise<HeldChange> {
	let release: (() => void) | null = null;
	let sent = 0;
	let answered = 0;
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${noteId}`) || url.pathname.endsWith(`/memory/archive/${noteId}/restore`), async (route) => {
		if (route.request().method() === "GET") return route.fallback();
		sent += 1;
		if (sent > 1) {
			await route.fulfill(await sentOn(route));
			answered += 1;
			return;
		}
		const answer = answerHeld ? await sentOn(route) : null;
		await new Promise<void>((go) => { release = go; });
		if (answer) await route.fulfill(answer);
		else await route.fallback();
	});
	return { held: () => release !== null, laterSent: () => Math.max(0, sent - 1), laterAnswered: () => answered, release: () => release!() };
}

/**
 * Another note pinned and its answer in: by then every change of the held note the page sent before the pin has its
 * answer too. A page that sends a note's changes one at a time has sent none of them.
 */
async function everySentAnswered(page: Page, laterId: string, first: HeldChange): Promise<void> {
	const pinned = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${laterId}`), { timeout: 10_000 });
	await rowAction(memoryPanel(page).locator(`.note[data-note="${laterId}"]`), /^(Pin|Unpin)$/);
	await pinned;
	await waitUntil(() => first.laterAnswered() === first.laterSent(), "every change sent before the pin has its answer", 10_000);
}

/** The held change let go: waits until the change after it has its answer and the row says Saving… no more. */
async function releaseAndSettle(page: Page, row: Locator, first: HeldChange): Promise<void> {
	first.release();
	await waitUntil(async () => first.laterSent() >= 1 && first.laterAnswered() === first.laterSent() && await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "both changes have their answers", 10_000);
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/** An item ticked off and open again at once, the first tick held on its way: the second waits for it, and the item stays open. */
async function checkTickAnswersOutOfOrder(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", TICK_LATE_ITEM);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, itemId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${itemId}"]`);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(() => first.held(), "the first tick is on its way", 10_000);
	await row.getByRole("button", { name: "Not done", exact: true }).click();
	await everySentAnswered(page, laterId, first);
	assert(first.laterSent() === 0, "the second tick waits until the first has its answer");
	await releaseAndSettle(page, row, first);
	const stored = await storedNote(roomId, itemId);
	assert(stored?.status === "open", `the server has the item open, as the second tick left it, got ${JSON.stringify(stored)}`);
	const tick = await row.locator(".memory-note-tick").getAttribute("aria-label");
	assert(tick === "Done", `the item shows open, as the server has it; its tick says ${JSON.stringify(tick)}`);
	await closeContext(page.context());
	ok("an item ticked off and open again at once is ticked in her order: the second tick waits for the first, and the item stays open");
}

/** An item changed and ticked, that change held on its way while newer words are saved: they wait, are kept, and the tick too. */
async function checkTickAnswerAfterNewerWords(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", NEWER_ITEM);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, itemId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${itemId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(NEWER_TICKED);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(() => first.held(), "the words and the tick are on their way", 10_000);
	await row.locator(".note-words").click();
	await typed(row).fill(NEWER_WORDS);
	await typed(row).press("Enter");
	await everySentAnswered(page, laterId, first);
	assert(first.laterSent() === 0, "the newer words wait until the words and the tick have their answer");
	await releaseAndSettle(page, row, first);
	const stored = await storedNote(roomId, itemId);
	assert(stored?.text.includes(NEWER_WORDS) === true && stored.status === "done", `the server keeps the newer words and the tick, got ${JSON.stringify(stored)}`);
	assert(!(await memoryPanel(page).innerText()).includes(NEWER_TICKED), "the older words show nowhere in the panel");
	await openArchive(page);
	const archived = archiveFold(page).locator(`[data-archived="${itemId}"]`);
	await archived.waitFor({ timeout: 15_000 });
	assert((await archived.innerText()).includes(NEWER_WORDS), `the ticked item reads the newer words in the archive, got ${JSON.stringify(await archived.innerText())}`);
	assert(!(await memoryPanel(page).innerText()).includes(NEWER_TICKED), "the older words show nowhere in the panel, the archive open");
	await closeContext(page.context());
	ok("an item changed and ticked, then given newer words while that change was on its way: the newer words and the tick are kept, and the older words never show again");
}

/** A note saved three times, the first save held before the server sees it: only the newest words are sent after it, and stored, and shown. */
async function checkSavesKeepOrder(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", TWICE_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	for (const words of [TWICE_OLDER, TWICE_MIDDLE, TWICE_NEWER]) {
		await row.locator(".note-words").click();
		await typed(row).fill(words);
		await typed(row).press("Enter");
		await waitUntil(() => first.held(), "the first save is on its way", 10_000);
	}
	await everySentAnswered(page, laterId, first);
	await releaseAndSettle(page, row, first);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === TWICE_NEWER, `the server keeps the newer words, got ${JSON.stringify(stored)}`);
	assert(first.laterSent() === 1, `after the held save, only her newest words are sent, got ${first.laterSent()} saves`);
	assert((await row.innerText()).includes(TWICE_NEWER), `the note shows the newer words, got ${JSON.stringify(await row.innerText())}`);
	await closeContext(page.context());
	ok("a note saved three times, the first save held on its way, sends only the newest words after it and keeps them, on the server and on screen");
}

/** A note saved, its save held before the server sees it, then Changes and back to Notes, and newer words saved: they are kept. */
async function checkOrderAfterHistory(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", AWAY_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(AWAY_OLDER);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the first save is on its way", 10_000);
	await toView(page, "history");
	await toView(page, "notes");
	await row.locator(".note-words").click();
	await typed(row).fill(AWAY_NEWER);
	await typed(row).press("Enter");
	await everySentAnswered(page, laterId, first);
	assert(first.laterSent() === 0, "back from Changes, the newer words wait until the first save has its answer");
	await releaseAndSettle(page, row, first);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === AWAY_NEWER, `the server keeps the newer words, got ${JSON.stringify(stored)}`);
	await closeContext(page.context());
	ok("a note saved, Changes opened and closed while that save was on its way, then saved again: the newer words wait for it and are kept");
}

/**
 * A note saved, its save held before the server sees it, then History and back to Notes, and its first words saved
 * back: they are what the server keeps, never the held words landing after them.
 */
async function checkFirstWordsBackAfterHistory(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", BACK_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(BACK_OTHER);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the first save is on its way", 10_000);
	await toView(page, "history");
	await toView(page, "notes");
	await row.locator(".note-words").click();
	await typed(row).fill(BACK_NOTE);
	await typed(row).press("Enter");
	await everySentAnswered(page, laterId, first);
	assert(first.laterSent() === 0, "back from History, her first words wait until the held save has its answer");
	const heldAnswered = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${noteId}`), { timeout: 10_000 });
	first.release();
	await heldAnswered;
	await waitUntil(async () => first.laterAnswered() === first.laterSent() && await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "every change of the note has its answer", 10_000);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === BACK_NOTE, `the server keeps her first words, saved back after the held save, got ${JSON.stringify(stored)}`);
	assert(first.laterSent() === 1, `her first words are sent once, after the held save, got ${first.laterSent()} saves`);
	await waitUntil(async () => (await row.innerText()).includes(BACK_NOTE), "the note shows her first words", 10_000);
	await closeContext(page.context());
	ok("a note saved, History opened and closed while that save was on its way, then its first words saved back: they wait for it and are kept");
}

/**
 * As above, the Files tab and back in place of History: the notes are shown afresh, read while the save is held, and
 * her first words saved back are still what the server keeps.
 */
async function checkFirstWordsBackAfterTabSwitch(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", TAB_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(TAB_OTHER);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the first save is on its way", 10_000);
	await toTab(page, "files");
	await toTab(page, "memory");
	await waitUntil(async () => (await row.locator(".note-words").count()) === 1 && (await row.locator(".note-words").innerText()) === TAB_OTHER, "back on the Memory tab, the note shows the words on their way", 10_000);
	await row.locator(".note-words").click();
	assert(await typed(row).inputValue() === TAB_OTHER, `the note opens with the words on their way, got ${JSON.stringify(await typed(row).inputValue())}`);
	await typed(row).fill(TAB_NOTE);
	await typed(row).press("Enter");
	await everySentAnswered(page, laterId, first);
	assert(first.laterSent() === 0, "back from the Files tab, her first words wait until the held save has its answer");
	const heldAnswered = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${noteId}`), { timeout: 10_000 });
	first.release();
	await heldAnswered;
	await waitUntil(async () => first.laterAnswered() === first.laterSent() && await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "every change of the note has its answer", 10_000);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === TAB_NOTE, `the server keeps her first words, saved back after the held save, got ${JSON.stringify(stored)}`);
	assert(first.laterSent() === 1, `her first words are sent once, after the held save, got ${first.laterSent()} saves`);
	await waitUntil(async () => (await row.innerText()).includes(TAB_NOTE), "the note shows her first words", 10_000);
	await closeContext(page.context());
	ok("a note saved, the Files tab and back while that save was on its way, then its first words saved back: they wait for it and are kept");
}

/**
 * A note changed in another window, then given her words here; while their save is held, that other change is undone
 * in History. Her words reach a note that says something else by then: it shows what it says, and hers wait under it,
 * where opening the note puts them in the field again and saves them over what it says now.
 */
async function checkHistoryUndoWhileWordsHeld(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", UNDO_FIRST);
	const edited = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${noteId}`, { method: "PUT", body: JSON.stringify({ text: UNDO_EDITED }) });
	assert(edited.status === 200, `the other window's change: ${edited.status}`);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(UNDO_HERS);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "her words are on their way", 10_000);
	await toView(page, "history");
	const undone = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/memory/undo"), { timeout: 10_000 });
	await changeRows(page).filter({ hasText: UNDO_EDITED }).first().getByRole("button", { name: new RegExp(`^${HISTORY_UNDO_LABEL}: `) }).click();
	assert((await undone).ok(), "the other window's change is undone while her words are on their way");
	await toView(page, "notes");
	const heldAnswered = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${noteId}`), { timeout: 10_000 });
	first.release();
	assert((await heldAnswered).status() === 409, "her words, typed over what the note no longer says, are not saved over it without a word");
	await waitUntil(async () => await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "her words have their answer", 10_000);
	assert((await storedNote(roomId, noteId))?.text === UNDO_FIRST, "the Undo stands");
	await waitUntil(async () => (await row.locator(".note-refused").count()) === 1 && (await row.locator(".note-words").innerText()) === UNDO_FIRST, "the note shows what it says, and hers beside it", 10_000);
	await row.locator(".note-words").click();
	assert(await typed(row).inputValue() === UNDO_HERS, `the note opens with her words, got ${await typed(row).inputValue()}`);
	await typed(row).press("Enter");
	await waitUntil(async () => (await storedNote(roomId, noteId))?.text === UNDO_HERS, "saved again from there, her words are kept", 10_000);
	await waitUntil(async () => (await row.locator(".note-problem").count()) === 0, "with nothing said against them", 10_000);
	await closeContext(page.context());
	ok("a note saved while another change of it is undone in History: her words are not lost and not put over it unseen, and one press saves them");
}

/**
 * Two windows on one note. Words finished here over what the note said before the other window changed it are not saved
 * over that; both show. A field open with nothing typed takes the other window's words, and closing it changes nothing.
 */
async function checkTwoWindowsOneNote(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", TWO_FIRST);
	const elsewhere = async (text: string) => {
		const changed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${noteId}`, { method: "PUT", body: JSON.stringify({ text }) });
		assert(changed.status === 200, `the other window's change: ${changed.status}`);
	};
	const page = await newPage(browser);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await elsewhere(TWO_ELSEWHERE);
	await waitUntil(async () => (await typed(row).inputValue()) === TWO_ELSEWHERE, "a field nobody typed in takes the other window's words", 10_000);
	await typed(row).press("Escape");
	await page.waitForTimeout(500);
	assert((await storedNote(roomId, noteId))?.text === TWO_ELSEWHERE && (await row.locator(".note-problem").count()) === 0, "closed, it changes nothing and says nothing");
	// The save is held on its way, as where the connection is slow, and the other window's lands first.
	const first = await holdFirstChange(page, noteId);
	await row.locator(".note-words").click();
	await typed(row).fill(TWO_HERS);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "her words are on their way", 10_000);
	await elsewhere(TWO_LATER);
	first.release();
	await waitUntil(async () => (await row.locator(".note-refused").count()) === 1 && (await row.locator(".note-words").innerText()) === TWO_LATER, "the note shows the other window's words, and hers beside them", 10_000);
	assert((await row.locator(".note-refused").innerText()).includes(TWO_HERS) && (await storedNote(roomId, noteId))?.text === TWO_LATER, "nothing was saved over the other window's words");
	await row.getByRole("button", { name: "Discard", exact: true }).click();
	await closeContext(page.context());
	ok("one note changed in two windows: the later save takes neither one's words without a word, and a field nobody typed in follows");
}

/**
 * A note given new words, archived and brought back with Undo while their save is held, and that save then refused:
 * the archive carried her words, so the note is back with them, on the server and on screen.
 */
async function checkUndoAfterArchiveOverRefusedWords(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", UNDO_ARCHIVED_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstWords(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(UNDO_ARCHIVED_WORDS);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the new words are on their way", 10_000);
	await rowAction(row, "Forget");
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	const restored = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/memory/archive/${noteId}/restore`), { timeout: 10_000 });
	await first.refuse();
	assert((await restored).ok(), "the note is brought back once the archive has gone through");
	await waitUntil(async () => await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "every change of the note has its answer", 10_000);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === UNDO_ARCHIVED_WORDS, `the note is back among the notes with her words, got ${JSON.stringify(stored)}`);
	assert(await typed(row).count() === 0, `the note is not opened to type words the archive has saved, got it open with ${await typed(row).count() ? JSON.stringify(await typed(row).inputValue()) : "nothing"}`);
	await waitUntil(async () => (await row.locator(".note-words").count()) === 1 && (await row.locator(".note-words").innerText()) === UNDO_ARCHIVED_WORDS && await row.locator(".note-problem").count() === 0, "the note shows her words, saved", 10_000);
	await closeContext(page.context());
	ok("a note given new words, archived and brought back with Undo while they were on their way, the words then refused: it is back with her words");
}

/**
 * A note saved, opened again while that save is held, other words typed and Escape pressed: those are the newest, so
 * they are the ones kept, also when the held save is refused.
 */
async function checkEscapeWhileWordsHeld(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", ESC_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstWords(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(ESC_HELD);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "her words are on their way", 10_000);
	await row.locator(".note-words").click();
	assert(await typed(row).inputValue() === ESC_HELD, `opened again, the note shows the words on their way, got ${JSON.stringify(await typed(row).inputValue())}`);
	await typed(row).fill(ESC_OTHER);
	await typed(row).press("Escape");
	await typed(row).waitFor({ state: "detached", timeout: 5_000 });
	await first.refuse();
	await waitUntil(async () => (await storedNote(roomId, noteId))?.text === ESC_OTHER, "the newest words are kept though the save before them was refused", 10_000);
	await waitUntil(async () => (await row.locator(".note-words").innerText()).trim() === ESC_OTHER && await row.locator(".note-problem").count() === 0, "and the note shows them, with nothing said against them", 10_000);
	await closeContext(page.context());
	ok("a note saved, opened again while that save was on its way, given other words and closed with Escape, the first save then refused: the newest words are kept");
}

/**
 * The page's reads of a room's notes from `hold` until `release`, each answered as the server had it when it was
 * sent: a read that starts before a change and arrives after it.
 */
async function holdNotesReads(page: Page, roomId: string): Promise<{ hold: () => void; held: () => number; release: () => Promise<void> }> {
	let holding = false;
	const held: Array<() => Promise<void>> = [];
	await page.route((url) => url.pathname.endsWith(`/${roomId}/memory/entries`), async (route) => {
		if (!holding || route.request().method() !== "GET") return route.fallback();
		const answer = await forwarded(route);
		const go = () => route.fulfill({ response: answer });
		// Its answer in after the release: it goes on at once.
		if (holding) held.push(go);
		else await go();
	});
	return {
		hold: () => { holding = true; },
		held: () => held.length,
		release: async () => {
			holding = false;
			for (const go of held.splice(0)) await go();
		},
	};
}

/** Whether a response answers the page's read of a room's notes. */
function isNotesRead(response: Response, roomId: string): boolean {
	return response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${roomId}/memory/entries`);
}

/** Whether a read of the notes holds the note. */
async function readHolds(response: Response, noteId: string): Promise<boolean> {
	return ((await response.json()).topics as Array<{ entries: Array<{ id: string }> }>).some((topic) => topic.entries.some((entry) => entry.id === noteId));
}

/**
 * A note archived, the archive's answer held, then brought back with Undo: it stays among the notes, on the server and
 * on screen, also when the read the archive caused arrives after the Undo.
 */
async function checkUndoBeforeArchiveAnswer(browser: Browser, roomId: string, laterId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", UNDONE_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId, true);
	const reads = await holdNotesReads(page, roomId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.waitFor({ timeout: 10_000 });
	reads.hold();
	await rowAction(row, "Forget");
	await waitUntil(() => first.held(), "the archive is done and its answer held", 10_000);
	await waitUntil(() => reads.held() >= 1, "the read the archive caused is held", 10_000);
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	await row.locator(".note-words").filter({ hasText: UNDONE_NOTE }).waitFor({ timeout: 10_000 });
	// From here on the note's words never leave the screen, not even until a read brings them back.
	await page.evaluate((id) => {
		const seen = globalThis as unknown as { undoneLeft: boolean };
		seen.undoneLeft = false;
		new MutationObserver(() => { if (!document.querySelector(`.memory-panel .note[data-note="${CSS.escape(id)}"] .note-words`)) seen.undoneLeft = true; }).observe(document.body, { subtree: true, childList: true, characterData: true });
	}, noteId);
	// The archive's read, which holds no note, arrives now, after the Undo and before the archive's answer.
	await reads.release();
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await everySentAnswered(page, laterId, first);
	// From here no read arrives until the restore is answered, as with the live connection down: its answer alone keeps the note.
	reads.hold();
	const restoreRead = page.waitForResponse(async (response) => isNotesRead(response, roomId) && await readHolds(response, noteId), { timeout: 30_000 });
	await releaseAndSettle(page, row, first);
	assert(await storedNote(roomId, noteId) !== undefined, "the server has the note back among the notes");
	assert(!(await page.evaluate(() => (globalThis as unknown as { undoneLeft: boolean }).undoneLeft)), "the note brought back never left the screen when the archive's late answer arrived");
	assert(await row.count() === 1 && (await row.innerText()).includes(UNDONE_NOTE), "the note brought back shows once its restore is answered, before any read after it");
	await reads.release();
	await restoreRead;
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	assert(await row.count() === 1 && (await row.innerText()).includes(UNDONE_NOTE), "the note brought back shows among the notes after the archive's late answer");
	await closeContext(page.context());
	ok("a note archived and brought back with Undo before the archive's answer arrived stays among the notes, also when the archive's read arrives after the Undo and no read follows the restore");
}

/**
 * A note archived, its answer held, brought back with Undo and deleted for good in another window meanwhile: the
 * restore is refused, and the note leaves the notes once it settles.
 */
async function checkUndoRefusedAfterDelete(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", UNDO_REFUSED_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, noteId, true);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.waitFor({ timeout: 10_000 });
	await rowAction(row, "Forget");
	await waitUntil(() => first.held(), "the archive is done and its answer held", 10_000);
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	await row.locator(".note-words").filter({ hasText: UNDO_REFUSED_NOTE }).waitFor({ timeout: 10_000 });
	const deleted = await requestJson(`/api/persistent-agents/${roomId}/memory/archive/${noteId}`, { method: "DELETE" });
	assert(deleted.status === 200, `deleting the note for good in another window: ${deleted.status} ${JSON.stringify(deleted.body)}`);
	const restore = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/memory/archive/${noteId}/restore`), { timeout: 10_000 });
	first.release();
	assert((await restore).status() >= 400, "the restore of a note deleted for good is refused");
	await waitUntil(async () => await row.count() === 0, "the note deleted for good leaves the notes once its restore is refused", 10_000);
	assert(await memoryPanel(page).getByText(UNDO_REFUSED_NOTE).count() === 0 && await memoryPanel(page).locator(".note-problem, [role=alert]").count() === 0, `the note deleted for good leaves no words and no line behind, got ${JSON.stringify(await memoryPanel(page).innerText())}`);
	assert(await storedNote(roomId, noteId) === undefined, "the note deleted for good is not among the notes on the server");
	assert(!(await archivedHas(TICKS_ROOM, UNDO_REFUSED_NOTE)), "the note deleted for good is not in the archive");
	await closeContext(page.context());
	ok("a note brought back with Undo while it was deleted for good in another window leaves the notes once its restore is refused");
}

/**
 * A note given new words, archived while their save is on its way, and that save then refused, as a room still
 * answering refuses it: the archive carries her words, so they are archived, never the old ones with hers dropped.
 */
async function checkArchiveAfterRefusedWords(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", REFUSED_NOTE);
	const page = await newPage(browser);
	let held: Route | null = null;
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${noteId}`), async (route) => {
		if (route.request().method() === "PUT" && held === null) {
			held = route;
			return;
		}
		await route.fallback();
	});
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(REFUSED_WORDS);
	await typed(row).press("Enter");
	await waitUntil(() => held !== null, "the new words are on their way", 10_000);
	await rowAction(row, "Forget");
	const archived = page.waitForResponse((response) => response.request().method() === "DELETE" && new URL(response.url()).pathname.endsWith(`/memory/entries/${noteId}`), { timeout: 10_000 });
	await held!.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The room is answering. Try again when it's done.", code: "busy" }) });
	assert((await archived).ok(), "the archive goes through once the words are refused");
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	assert(await storedNote(roomId, noteId) === undefined, "the note left the notes");
	assert(await archivedHas(TICKS_ROOM, REFUSED_WORDS), "the archive holds her new words");
	assert(!(await archivedHas(TICKS_ROOM, REFUSED_NOTE)), "the archive holds the old words, hers dropped");
	await closeContext(page.context());
	ok("a note given new words and archived while they were on their way, the words then refused: it is archived with her words");
}

/** The note's first PUT held until `refuse`, which fails it before the server sees it, as a dropped connection does. */
async function holdFirstWords(page: Page, noteId: string): Promise<{ held: () => boolean; refuse: () => Promise<void> }> {
	let held: Route | null = null;
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${noteId}`), async (route) => {
		if (route.request().method() === "PUT" && held === null) {
			held = route;
			return;
		}
		await route.fallback();
	});
	return { held: () => held !== null, refuse: () => held!.abort("connectionreset") };
}

/**
 * A note given new words, History opened while their save is on its way, and that save then refused: back at the
 * notes, her words are on her note, and saved from there they are kept.
 */
async function checkWordsKeptAcrossHistory(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", AWAY_REFUSED_NOTE);
	const page = await newPage(browser);
	const first = await holdFirstWords(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(AWAY_REFUSED_WORDS);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the new words are on their way", 10_000);
	await toView(page, "history");
	const reread = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${roomId}/memory/entries`), { timeout: 10_000 });
	await first.refuse();
	await reread;
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	assert((await storedNote(roomId, noteId))?.text === AWAY_REFUSED_NOTE, "the refused words are not saved");
	await toView(page, "notes");
	await waitUntil(async () => (await typed(row).count()) === 1 && (await typed(row).inputValue()) === AWAY_REFUSED_WORDS, "back from History, her refused words are open on her note", 10_000);
	await typed(row).press("Enter");
	await waitUntil(async () => (await storedNote(roomId, noteId))?.text === AWAY_REFUSED_WORDS, "saved again, her words are kept", 10_000);
	await closeContext(page.context());
	ok("a note given new words, History opened while they were on their way, the words then refused: back at the notes they are on her note, and kept once saved");
}

/**
 * A note given new words, the whole panel closed while their save is on its way, and that save refused. `meanwhile`
 * runs with the panel closed, as another window would; then the panel opens again.
 */
async function refusedWithPanelClosed(browser: Browser, roomId: string, note: string, words: string, meanwhile: (noteId: string) => Promise<void> = async () => undefined): Promise<{ page: Page; noteId: string; row: Locator }> {
	const noteId = await seedNote(roomId, "fact", note);
	const page = await newPage(browser);
	const first = await holdFirstWords(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(words);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the new words are on their way", 10_000);
	await closeRoomPanel(page);
	await memoryPanel(page).waitFor({ state: "detached", timeout: 10_000 });
	const reread = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${roomId}/memory/entries`), { timeout: 10_000 });
	await first.refuse();
	await reread;
	assert((await storedNote(roomId, noteId))?.text === note, "the refused words are not saved");
	await meanwhile(noteId);
	await openPanel(page);
	await toMemory(page);
	await memoryPanel(page).locator(".memory-notes").waitFor({ timeout: 10_000 });
	return { page, noteId, row };
}

/** A refused save, then the whole panel closed and opened again: her words are back on her note, and saved from there they are kept. */
async function checkWordsKeptAcrossPanelClose(browser: Browser, roomId: string): Promise<void> {
	const { page, noteId, row } = await refusedWithPanelClosed(browser, roomId, CLOSED_REFUSED_NOTE, CLOSED_REFUSED_WORDS);
	await waitUntil(async () => (await row.locator(".note-words").count()) === 1 && (await row.locator(".note-words").innerText()) === CLOSED_REFUSED_WORDS && (await row.locator(".note-problem").count()) === 1, "the panel opened again, her refused words are on her note, saying they weren't saved", 10_000);
	await row.locator(".note-words").click();
	assert(await typed(row).inputValue() === CLOSED_REFUSED_WORDS, "her note opens with her words");
	await typed(row).press("Enter");
	await waitUntil(async () => (await storedNote(roomId, noteId))?.text === CLOSED_REFUSED_WORDS, "saved again, her words are kept", 10_000);
	await waitUntil(async () => (await row.locator(".note-problem").count()) === 0 && !(await row.locator(".note-state").allInnerTexts()).join().includes("Saving"), "saved, the note no longer says they weren't saved", 10_000);
	await closeContext(page.context());
	ok("a note given new words, the panel closed while they were on their way, the words then refused: the panel opened again shows them on her note, and kept once saved");
}

/** As above, the note given other words in another window meanwhile: its new words show, hers beside them as not saved, and nothing is saved over them. */
async function checkRefusedOverChangedNote(browser: Browser, roomId: string): Promise<void> {
	const { page, noteId, row } = await refusedWithPanelClosed(browser, roomId, CHANGED_REFUSED_NOTE, CHANGED_REFUSED_WORDS, async (id) => {
		const changed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${id}`, { method: "PUT", body: JSON.stringify({ text: CHANGED_ELSEWHERE }) });
		assert(changed.status === 200, `the other window's change: ${changed.status}`);
	});
	await waitUntil(async () => (await row.locator(".note-refused").count()) === 1, "her refused words show on the note", 10_000);
	assert(await row.locator(".note-words").innerText() === CHANGED_ELSEWHERE, `the note shows its new words, got ${JSON.stringify(await row.locator(".note-words").innerText())}`);
	assert((await row.locator(".note-refused").innerText()).includes(CHANGED_REFUSED_WORDS), "her words show beside them");
	assert(await row.locator("[role=alert]").count() === 1, "the note says her words weren't saved");
	assert((await storedNote(roomId, noteId))?.text === CHANGED_ELSEWHERE, "nothing is saved over the new words");
	await row.getByRole("button", { name: "Discard", exact: true }).click();
	await waitUntil(async () => (await row.locator(".note-refused").count()) === 0, "discarded, her words go", 5_000);
	assert(await row.locator(".note-words").innerText() === CHANGED_ELSEWHERE, "the note keeps its new words");
	await closeContext(page.context());
	ok("refused words over a note changed in another window meanwhile: the new words show, hers beside them as not saved, nothing saved over them");
}

/** As above, the note archived in another window meanwhile: her words still show, as not saved, and can be added as a note. */
async function checkRefusedOverGoneNote(browser: Browser, roomId: string): Promise<void> {
	const { page } = await refusedWithPanelClosed(browser, roomId, GONE_REFUSED_NOTE, GONE_REFUSED_WORDS, async (id) => {
		const gone = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${id}`, { method: "DELETE" });
		assert(gone.status === 200, `the other window's archive: ${gone.status}`);
	});
	const kept = memoryPanel(page).locator(".note.is-refused").filter({ hasText: GONE_REFUSED_WORDS });
	await kept.waitFor({ timeout: 10_000 });
	assert(await kept.locator("[role=alert]").count() === 1, "the row says her words weren't saved");
	await kept.getByRole("button", { name: "Add as a note", exact: true }).click();
	await waitUntil(async () => savedWords(page, TICKS_ROOM, GONE_REFUSED_WORDS), "added, her words are a note", 10_000);
	await kept.waitFor({ state: "detached", timeout: 10_000 });
	await noteRow(page, GONE_REFUSED_WORDS).waitFor({ timeout: 10_000 });
	await closeContext(page.context());
	ok("refused words over a note archived in another window meanwhile: they still show, as not saved, and are added as a note");
}

/**
 * A note open with her words typed, archived in another window meanwhile: her words are kept, as not saved, and can be
 * added as a note. The allowed side: a note open with nothing typed, archived the same way, leaves nothing behind.
 */
async function checkOpenWordsKeptWhenArchivedElsewhere(browser: Browser, roomId: string): Promise<void> {
	const untouchedId = await seedNote(roomId, "fact", OPEN_GONE_UNTOUCHED);
	const noteId = await seedNote(roomId, "fact", OPEN_GONE_NOTE);
	const page = await newPage(browser);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const archivedElsewhere = async (id: string) => {
		const reread = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${roomId}/memory/entries`), { timeout: 10_000 });
		const gone = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${id}`, { method: "DELETE" });
		assert(gone.status === 200, `the other window's archive: ${gone.status}`);
		await reread;
		await memoryPanel(page).locator(`.note[data-note="${id}"]`).waitFor({ state: "detached", timeout: 10_000 });
	};
	const untouched = memoryPanel(page).locator(`.note[data-note="${untouchedId}"]`);
	await untouched.locator(".note-words").click();
	await typed(untouched).waitFor({ timeout: 5_000 });
	await archivedElsewhere(untouchedId);
	assert(await memoryPanel(page).locator(".note.is-refused").filter({ hasText: OPEN_GONE_UNTOUCHED }).count() === 0, "a note open with nothing typed, archived elsewhere, leaves words said not saved");
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(OPEN_GONE_WORDS);
	await archivedElsewhere(noteId);
	const kept = memoryPanel(page).locator(".note.is-refused").filter({ hasText: OPEN_GONE_WORDS });
	await kept.waitFor({ timeout: 10_000 }).catch(async () => { throw new Error(`her words typed into the note are gone once it is archived elsewhere: ${JSON.stringify(await memoryPanel(page).locator(".memory-notes").innerText())}`); });
	assert(await kept.locator("[role=alert]").count() === 1, "the row says her words weren't saved");
	await kept.getByRole("button", { name: "Add as a note", exact: true }).click();
	await waitUntil(async () => savedWords(page, TICKS_ROOM, OPEN_GONE_WORDS), "added, her words are a note", 10_000);
	await kept.waitFor({ state: "detached", timeout: 10_000 });
	await closeContext(page.context());
	ok("a note open with her words typed, archived in another window meanwhile: they are kept, as not saved, and added as a note; one open with nothing typed leaves nothing behind");
}

/** An open item given new words, ticked off while their save is on its way, and that save then refused: the tick carries her words. */
async function checkTickAfterRefusedWords(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "item", TICK_REFUSED_ITEM);
	const page = await newPage(browser);
	const first = await holdFirstWords(page, noteId);
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.locator(".note-words").click();
	await typed(row).fill(TICK_REFUSED_WORDS);
	await typed(row).press("Enter");
	await waitUntil(() => first.held(), "the new words are on their way", 10_000);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await first.refuse();
	await waitUntil(async () => (await storedNote(roomId, noteId))?.status === "done", "the item is ticked off", 10_000);
	const stored = await storedNote(roomId, noteId);
	assert(stored?.text === TICK_REFUSED_WORDS, `the item is ticked off with her new words, got ${JSON.stringify(stored)}`);
	await closeContext(page.context());
	ok("an open item given new words and ticked off while they were on their way, the words then refused: it is ticked off with her words");
}

/** Words too long to save, and another note opened by pointer or by keyboard: back at the first, her words are still there. */
async function checkTooLongKept(browser: Browser, roomId: string): Promise<void> {
	const page = await newPage(browser);
	await enter(page, TOO_LONG_ROOM);
	await openPanel(page);
	await toMemory(page);
	const longRow = await openNote(page, TOO_LONG_NOTE);
	const longId = await longRow.getAttribute("data-note");
	const first = memoryPanel(page).locator(`.note[data-note="${longId}"]`);
	const other = noteRow(page, TOO_LONG_OTHER);
	const backAtFirst = async (words: string, how: string) => {
		await first.locator(".note-words").click();
		await typed(first).waitFor({ timeout: 5_000 });
		assert(await typed(first).inputValue() === words, `after another note was opened by ${how}, the first note's words are still there, got ${(await typed(first).inputValue()).length} characters`);
	};
	for (const [how, words] of [["pointer", TOO_LONG_WORDS], ["keyboard", `${TOO_LONG_WORDS} Then the side door.`]] as const) {
		await typed(first).fill(words);
		if (how === "pointer") {
			await other.locator(".note-words").click();
			// The first note says why it can't be saved, which can move the rows under the pointer: a second click opens it then.
			await first.locator(".note-problem").waitFor({ timeout: 5_000 });
			if (!(await typed(other).isVisible())) await other.locator(".note-words").click();
		} else {
			await other.locator(".note-words").focus();
			await page.keyboard.press("Enter");
		}
		await typed(other).waitFor({ timeout: 5_000 });
		await backAtFirst(words, how);
	}
	assert(await savedWords(page, TOO_LONG_ROOM, TOO_LONG_NOTE), "the note keeps its saved words");
	await closeContext(page.context());
	ok("words too long to save stay on their note when another note is opened, by pointer or by keyboard");
}

/** A note's Delete for good in Archived notes takes its older text's row too, and the fold says so without being opened again. */
async function checkDeleteTakesOlderText(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, OLDER_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const rows = archiveFold(page).locator(".note");
	const now = rows.filter({ hasText: OLDER_NOW });
	const then = rows.filter({ hasText: OLDER_THEN });
	await waitUntil(async () => await now.count() === 1 && await then.count() === 1, "Archived notes shows the note and its older text");
	await now.hover();
	await now.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	await now.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	await waitUntil(async () => await now.count() === 0, "the deleted note leaves Archived notes");
	await waitUntil(async () => await then.count() === 0, "its older text leaves Archived notes too, without opening it again", 10_000);
	await closeContext(page.context());
	ok("a note's Delete for good in Archived notes takes its older text's row from the fold shown, without opening it again");
}

/**
 * Archived notes lists an older value kept as history with the words it is kept under and no Put back; Delete for
 * good takes its row and its words from the room's files, and Delete all, asked with the count of every row, leaves
 * the archive file with no row.
 */
async function checkOlderValuesListed(browser: Browser, roomId: string): Promise<void> {
	const stored = async () => (await import("../src/memory-entries-store.js")).readArchive(roomId);
	const page = await newPage(browser);
	await enter(page, OLDER_VALUES_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const older = archiveFold(page).locator(".note").filter({ hasText: OLDER_VALUE_FIRST });
	await older.waitFor({ timeout: 10_000 });
	const line = archiveRowMeta("2026-10-02", "history", { learned: "2026-06-01", until: "2026-10-01" });
	assert((await older.innerText()).includes(line), `the older value says what it is, got ${JSON.stringify(await older.innerText())}`);
	await older.hover();
	assert(await older.getByRole("button", { name: "Put back", exact: true }).count() === 0, "an older value offers no Put back");
	assert(await older.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).count() === 1, "an older value offers Delete for good");
	const ordinary = archiveFold(page).locator(".note").filter({ hasText: OLDER_VALUE_ARCHIVED });
	await ordinary.hover();
	assert(await ordinary.getByRole("button", { name: "Put back", exact: true }).count() === 1, "an archived note of its own keeps Put back");
	await older.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	// The room's files are read once the delete is answered: until then its own record of the erase still names the words.
	const deleted = () => page.waitForResponse((answer) => answer.request().method() === "POST" && new URL(answer.url()).pathname.endsWith("/memory/archive/delete"));
	let answered = deleted();
	await older.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	assert((await answered).status() === 200, "the delete is answered");
	await older.waitFor({ state: "detached", timeout: 10_000 });
	await waitUntil(async () => !(await stored()).some((row) => row.text.includes("5512")), "the older value's row leaves the archive file", 10_000);
	assert(roomFilesHolding(roomId, "code is 5512").length === 0, `no file of the room holds the deleted older value: ${roomFilesHolding(roomId, "code is 5512").join(", ")}`);
	assert(roomFilesHolding(roomId, "code is 3304").length > 0 && roomFilesHolding(roomId, "code is 7781").length > 0, "the other older value and the note stay");
	const rows = (await stored()).length;
	await archiveFold(page).getByRole("button", { name: "Delete all", exact: true }).click();
	const askAll = (await archiveFold(page).locator(".note-sure > span").innerText()).trim();
	assert(askAll === archiveDeleteCopy(false).question(Array.from({ length: rows }, (_, i) => ({ id: `m-${i}` }))), `Delete all asks with the count of every stored row (${rows}), got ${JSON.stringify(askAll)}`);
	answered = deleted();
	await archiveFold(page).locator(".note-sure").getByRole("button", { name: "Delete all", exact: true }).click();
	assert((await answered).status() === 200, "Delete all is answered");
	await waitUntil(async () => (await stored()).length === 0, "Delete all leaves the archive file with no row", 10_000);
	const holding = [...roomFilesHolding(roomId, "code is 3304"), ...roomFilesHolding(roomId, "closes at six")];
	assert(holding.length === 0, `no file of the room holds a deleted row's words: ${holding.join(", ")}`);
	assert(await noteRow(page, OLDER_VALUE_NOTE).count() === 1, "the note in use stays");
	await closeContext(page.context());
	ok("Archived notes lists an older value with its line and no Put back; its Delete for good takes its row and words from the room's files, and Delete all, asked with every row's count, leaves no archive row");
}

/**
 * Another window deletes an older value for good while Archived notes is open here, and the read on that change fails:
 * the deleted words leave the screen, the line says the list can't be shown, and Try again shows the archive as it is.
 */
async function checkFailedReadHidesDeleted(browser: Browser, roomId: string): Promise<void> {
	const page = await newPage(browser);
	await enter(page, STALE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const fold = archiveFold(page);
	await fold.locator(".note").filter({ hasText: STALE_GONE }).waitFor({ timeout: 10_000 });
	await fold.locator(".note").filter({ hasText: STALE_KEPT }).waitFor({ timeout: 10_000 });
	let refused = 0;
	const refuse = async (route: Route) => {
		if (route.request().method() !== "GET") return route.fallback();
		refused += 1;
		await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "read failed" }) });
	};
	const archiveRead = (url: URL) => url.pathname.endsWith("/memory/archive");
	await page.route(archiveRead, refuse);
	const removed = await requestJson(`/api/persistent-agents/${roomId}/memory/archive/m-0960`, { method: "DELETE" });
	assert(removed.status === 200, `[setup] another window deletes the older value, got ${removed.status} ${JSON.stringify(removed.body)}`);
	await waitUntil(() => refused > 0, "[setup] the page reads the archive again on the other window's Delete", 10_000);
	await fold.getByText(ARCHIVE_READ_FAILED_LINE).waitFor({ timeout: 10_000 }).catch(async () => {
		throw new Error(`a failed read after a change says Archived notes can't be shown, got ${JSON.stringify((await fold.innerText().catch(() => "")).slice(-300))}`);
	});
	const said = await memoryPanel(page).innerText();
	assert(!said.includes("4108"), `a deleted older value's words leave the screen when the read after its delete fails, got ${JSON.stringify(said.slice(-300))}`);
	await page.unroute(archiveRead, refuse);
	await fold.getByRole("button", { name: "Try again", exact: true }).click();
	await fold.locator(".note").filter({ hasText: STALE_KEPT }).waitFor({ timeout: 10_000 });
	assert(await fold.getByText(ARCHIVE_READ_FAILED_LINE).count() === 0 && await fold.locator(".note").filter({ hasText: STALE_GONE }).count() === 0, "Try again shows the archive as it is now: the kept older value, not the deleted one, and the line goes");
	await closeContext(page.context());
	ok("Archived notes read again after another window's Delete for good, refused: the deleted words leave the screen, the line says it can't be shown, and Try again shows the archive as it is");
}

/**
 * An older archive's row under the id of a note in use goes from the archive alone: its question says its earlier
 * versions stay, and an archived note of its own says nothing of the kind. Deleted, the row leaves the archive and the
 * note in use stays.
 */
async function checkDeleteFiledTwice(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, FILED_TWICE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const inTab = async (words: string) => {
		const row = archiveFold(page).locator(".note").filter({ hasText: words });
		await row.hover();
		await row.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
		const asked = (await row.locator(".note-sure > span").innerText()).trim();
		await row.getByRole("button", { name: "Keep it", exact: true }).click();
		await waitUntil(async () => (await archiveFold(page).locator(".note-sure").count()) === 0, "Keep it closes the question");
		return asked;
	};
	const tabAlone = await inTab(FILED_ALONE);
	assert(tabAlone === "Delete this note? You can't bring it back.", `the Memory tab asks of an archived note as the desktop deletes it, got ${JSON.stringify(tabAlone)}`);
	const tabTwice = await inTab(FILED_TWICE_ARCHIVED);
	assert(tabTwice === "Delete this note? You can't bring it back. Earlier versions in this memory's history still show it.", `the Memory tab says the row under the id in use keeps its earlier versions, got ${JSON.stringify(tabTwice)}`);
	const twice = archiveFold(page).locator(".note").filter({ hasText: FILED_TWICE_ARCHIVED });
	await twice.hover();
	await twice.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	await twice.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	await waitUntil(async () => (await twice.count()) === 0 && !(await archivedHas(FILED_TWICE_ROOM, FILED_TWICE_ARCHIVED)), "the row under the id in use leaves the archive", 10_000);
	assert(await savedWords(page, FILED_TWICE_ROOM, FILED_TWICE_IN_USE) && await noteRow(page, FILED_TWICE_IN_USE).count() === 1, "the note in use stays");
	assert(await archivedHas(FILED_TWICE_ROOM, FILED_ALONE), "the archived note of its own stays in the archive");
	await closeContext(page.context());
	ok("only an older archive's row under the id of a note in use says its earlier versions stay, and its Delete takes it alone");
}

/**
 * A Delete's question keeps what it asked. While the question on the older row under the id of a note in use is open in
 * the panel, another window archives that note: the archive is read again, yet the question's words stay, and its press
 * sends the rows as the question showed them, so the server refuses it, nothing is deleted, and the words of the note
 * archived in the other window stay in the room. The same for Delete all.
 */
async function checkDeleteKeepsItsQuestion(browser: Browser, one: { roomId: string; inUseIds: string[] }, all: { roomId: string; inUseIds: string[] }): Promise<void> {
	const sentDelete = (page: Page) => page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname.endsWith("/memory/archive/delete"));
	const archivedElsewhereShows = (page: Page) => waitUntil(async () => (await archiveFold(page).locator(".note").filter({ hasText: FILED_ARCHIVED_ELSEWHERE }).count()) === 1, "the archive is read again after the other window's archive", 10_000);
	let page = await newPage(browser);
	await enter(page, FILED_MEANWHILE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const row = archiveFold(page).locator(".note").filter({ hasText: FILED_TWICE_ARCHIVED });
	await row.hover();
	await row.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	const question = row.locator(".note-sure > span");
	const asked = (await question.innerText()).trim();
	assert(asked === "Delete this note? You can't bring it back. Earlier versions in this memory's history still show it.", `the question says the row's earlier versions stay, got ${JSON.stringify(asked)}`);
	await archiveElsewhere(one.roomId, one.inUseIds);
	await archivedElsewhereShows(page);
	const still = (await question.innerText()).trim();
	assert(still === asked, `the open question's words stay as asked, got ${JSON.stringify(still)}`);
	let sent = sentDelete(page);
	await row.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	const body = (await sent).postDataJSON() as { ids: string[]; inUse: string[] };
	assert(JSON.stringify(body) === JSON.stringify({ ids: [one.inUseIds[0]], inUse: [one.inUseIds[0]], over: [{ id: one.inUseIds[0], text: FILED_TWICE_ARCHIVED }] }), `the press sends the row as its question showed it, got ${JSON.stringify(body)}`);
	const refused = archiveFold(page).locator(".note-problem");
	await refused.waitFor({ timeout: 10_000 });
	assert((await refused.innerText()).trim() === DELETE_CHANGED_SENTENCE, `the archive says why nothing was deleted, got ${JSON.stringify(await refused.innerText())}`);
	assert(await archivedHas(FILED_MEANWHILE_ROOM, FILED_TWICE_ARCHIVED), "nothing was deleted: the older row stays in the archive");
	assert(roomFilesHolding(one.roomId, FILED_TWICE_IN_USE).length > 0, "the note archived in the other window keeps its words in the room");
	await closeContext(page.context());

	page = await newPage(browser);
	await enter(page, FILED_ALL_MEANWHILE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const shownBefore = await archiveFold(page).locator(".note").count();
	await archiveFold(page).locator("h3 > .note-act").filter({ hasText: "Delete all" }).click();
	const allQuestion = archiveFold(page).locator(".note-sure > span");
	const askedAll = (await allQuestion.innerText()).trim();
	assert(askedAll === `Delete all ${shownBefore} notes? You can't bring them back.`, `Delete all names the rows shown, got ${JSON.stringify(askedAll)}`);
	await archiveElsewhere(all.roomId, all.inUseIds);
	await archivedElsewhereShows(page);
	const stillAll = (await allQuestion.innerText()).trim();
	assert(stillAll === askedAll, `the open Delete all question's words stay as asked, got ${JSON.stringify(stillAll)}`);
	sent = sentDelete(page);
	await archiveFold(page).locator(".note-sure").getByRole("button", { name: "Delete all", exact: true }).click();
	const allBody = (await sent).postDataJSON() as { ids: string[]; inUse: string[] };
	assert(allBody.ids.length === shownBefore && allBody.ids.includes(all.inUseIds[0]!) && !allBody.ids.includes(all.inUseIds[1]!) && JSON.stringify(allBody.inUse) === JSON.stringify([all.inUseIds[0]]), `Delete all sends the rows as its question showed them, got ${JSON.stringify(allBody)}`);
	const allRefused = archiveFold(page).locator(".note-problem");
	await allRefused.waitFor({ timeout: 10_000 });
	assert((await allRefused.innerText()).trim() === DELETE_CHANGED_SENTENCE, `Delete all says why nothing was deleted, got ${JSON.stringify(await allRefused.innerText())}`);
	assert(await archivedHas(FILED_ALL_MEANWHILE_ROOM, FILED_TWICE_ARCHIVED) && await archivedHas(FILED_ALL_MEANWHILE_ROOM, FILED_ALONE) && await archivedHas(FILED_ALL_MEANWHILE_ROOM, FILED_ARCHIVED_ELSEWHERE), "nothing was deleted by Delete all");
	assert(roomFilesHolding(all.roomId, FILED_TWICE_IN_USE).length > 0, "the note archived in the other window keeps its words in the room after Delete all");
	// Each of Delete's other refusals says why in the server's words too; a press that got no answer says only that it
	// didn't work.
	let answer: { status: number; error: string; code: string } | null = null;
	await page.route((url) => url.pathname.endsWith("/memory/archive/delete"), (route) => (answer === null ? route.abort("connectionreset") : route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify({ error: answer.error, code: answer.code }) })));
	const refusedWith = async (with_: typeof answer, expected: string, what: string): Promise<void> => {
		answer = with_;
		await archiveFold(page).locator("h3 > .note-act").filter({ hasText: "Delete all" }).click();
		await archiveFold(page).locator(".note-sure").getByRole("button", { name: "Delete all", exact: true }).click();
		let said = "";
		await waitUntil(async () => {
			said = (await allRefused.count()) === 1 ? (await allRefused.innerText()).trim() : "";
			return said === expected;
		}, `${what}: the archive says ${JSON.stringify(expected)}`, 10_000).catch(() => { throw new Error(`${what}, got ${JSON.stringify(said)}`); });
	};
	await refusedWith({ status: 500, error: DELETE_NOT_FINISHED_SENTENCE, code: "forget_not_finished" }, DELETE_NOT_FINISHED_SENTENCE, "a refused Delete shows the server's sentence for forget_not_finished");
	// A failure that isn't one of Delete's refusals, such as a full disk, is never shown in its own words, which name files.
	await refusedWith({ status: 500, error: "ENOSPC: no space left on device, open '/home/someone/memory.md'", code: "ENOSPC" }, ARCHIVE_PRESS_FAILED_LINE, "a Delete that failed for another reason says it didn't work");
	for (const [status, error, code] of [[409, DELETE_WAITS_SENTENCE, "forget_waits"], [409, DELETE_EARLIER_CONVERSATION_SENTENCE, "forget_earlier_conversation"]] as const) {
		await refusedWith({ status, error, code }, error, `a refused Delete shows the server's sentence for ${code}`);
	}
	await refusedWith(null, ARCHIVE_PRESS_FAILED_LINE, "a Delete with no answer says it didn't work");
	await closeContext(page.context());
	ok("a Delete's question, for one row and for Delete all, keeps its words when the archive is read again under it, and its press sends what it showed, so a note archived elsewhere meanwhile is refused and keeps its words");
}

/**
 * Room settings, Memory, left open: the size line follows a note added and then archived in another window, read
 * from the notes each time the room's memory changes, never waiting for the room's next status; the pane's first read,
 * answered after a newer one, never takes the newer size off the screen. The page's reads of the notes are answered as
 * a memory above its size once it holds three notes; the status never says so.
 */
async function checkBudgetFollowsNotes(browser: Browser, roomId: string): Promise<void> {
	let holding = false;
	let release: (() => Promise<void>) | null = null;
	const page = await newPage(browser, undefined, async (page) => {
		await page.route(/\/memory\/entries(\?|$)/, async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			const answer = await route.fetch();
			const body = await answer.json();
			const notes = (body.topics as Array<{ entries: unknown[] }>).flatMap((topic) => topic.entries).length;
			const answered = () => route.fulfill({ response: answer, json: { ...body, budget: { ...body.budget, reviewTargetTokens: notes >= 3 ? 999_000 : 10 } } });
			// The pane's first read is answered as the server had it, then held until a newer read shows.
			if (holding && !release) { release = answered; return; }
			await answered();
		});
	});
	await enter(page, BUDGET_ROOM);
	await page.waitForLoadState("networkidle");
	holding = true;
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Memory$/ }).first().click();
	const pane = page.locator(".room-maintenance-section");
	await waitUntil(() => release !== null, "[setup] the pane's first read is held");
	holding = false;
	assert(await pane.locator(".memory-budget-over").count() === 0, "two notes fit");
	await addNote(roomId, "Yard", BUDGET_THIRD);
	await pane.locator(".memory-budget-over").waitFor({ timeout: 10_000 });
	assert(await pane.locator(".memory-budget-slider").count() === 1, "over its size, the row that changes it shows");
	await release!();
	await page.waitForLoadState("networkidle");
	assert(await pane.locator(".memory-budget-over").count() === 1, "the pane's first read, answered late, never takes the newer size off the screen");
	await emptyNotes(roomId, BUDGET_THIRD);
	await pane.locator(".memory-budget-over").waitFor({ state: "detached", timeout: 10_000 });
	await closeContext(page.context());
	ok("Room settings, Memory, left open: the size line follows a note added and archived in another window, and its first read answered late leaves the newer size");
}

/**
 * The page's first read of `path` sent after it has the answer to a POST to `after` is answered as the server had it
 * then, but only when the returned function is called: a read that started before a write and arrives after it.
 */
async function holdReadAfter(page: Page, after: string, path: string): Promise<() => Promise<void>> {
	let armed = false;
	let release: (() => Promise<void>) | null = null;
	// The routes stay until the page closes and pass every other request on: taking the last one away switches the
	// browser's interception off, which can strand the read the page sends on the held answer.
	await page.route((url) => url.pathname.endsWith(after), async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const answer = await forwarded(route);
		// Armed before the page has the answer, so the read it sends on that answer is the one held.
		armed = true;
		await route.fulfill({ response: answer });
	});
	await page.route((url) => url.pathname.endsWith(path), async (route) => {
		if (!armed || release !== null || route.request().method() !== "GET") return route.fallback();
		const answer = await forwarded(route);
		release = () => route.fulfill({ response: answer });
	});
	return async () => {
		await waitUntil(() => release !== null, `the page asked for ${path} after ${after}`);
		await release!();
	};
}

/** A read that a Put back started and that arrives after her own edit never takes the edit off the screen. */
async function checkLateRead(browser: Browser): Promise<void> {
	const page = await newPage(browser);
	await enter(page, LATE_ROOM);
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, LATE_KEPT).waitFor({ timeout: 10_000 });

	// Put back's read of the notes is held past an edit.
	const releaseNotes = await holdReadAfter(page, "/restore", "/memory/entries");
	await openArchive(page);
	const archived = archiveFold(page).locator(".note").filter({ hasText: LATE_ARCHIVED });
	await archived.hover();
	await archived.getByRole("button", { name: "Put back", exact: true }).click();
	await waitUntil(async () => (await archived.count()) === 0, "Put back takes the note out of Archived notes");
	await typed(await openNote(page, LATE_KEPT)).fill(LATE_EDITED);
	await page.keyboard.press("Enter");
	await noteRow(page, LATE_EDITED).waitFor({ timeout: 10_000 });
	await releaseNotes();
	await waitUntil(async () => await noteRow(page, LATE_ARCHIVED).count() === 1, "the restored note shows");
	assert(await noteRow(page, LATE_EDITED).count() === 1 && await noteRow(page, LATE_KEPT).count() === 0, `the edit stays on screen after a read from before it, got ${JSON.stringify(await shownTopics(page))}`);
	await closeContext(page.context());
	ok("a read a Put back started that arrives after her edit keeps the edit on screen, and the note brought back");
}

/** Archived notes read again after a Delete for good there, held while another window deletes a second note: it never comes back. */
async function checkDeleteReadHeld(browser: Browser, roomId: string): Promise<void> {
	const archived = (await requestJson(`/api/persistent-agents/${roomId}/memory/archive?limit=50`)).body.entries as Array<{ id: string; text: string }>;
	const other = archived.find((entry) => entry.text.includes(HELD_OTHER));
	assert(other && archived.some((entry) => entry.text.includes(HELD_FIRST)) && archived.some((entry) => entry.text.includes(HELD_KEPT)), `[setup] the three notes are in the archive, got ${JSON.stringify(archived)}`);
	const page = await newPage(browser);
	await enter(page, HELD_ROOM);
	await openPanel(page);
	await toMemory(page);
	await openArchive(page);
	const rows = archiveFold(page).locator(".note");
	await rows.filter({ hasText: HELD_OTHER }).waitFor({ timeout: 10_000 });
	// The Delete's answer waits until the page has read the archive again on the Delete's own change, so the next read is
	// the one the Delete makes after its answer: that one is answered as the server had it, then held.
	const isArchiveRead = (request: Request) => request.method() === "GET" && new URL(request.url()).pathname.endsWith("/memory/archive");
	let deleteSent = false;
	let deleteAnswered = false;
	let readsOnChange = 0;
	let release: (() => Promise<void>) | null = null;
	page.on("response", (response) => {
		if (deleteSent && !deleteAnswered && isArchiveRead(response.request())) readsOnChange += 1;
	});
	await page.route((url) => url.pathname.endsWith("/memory/archive"), async (route) => {
		if (!isArchiveRead(route.request()) || !deleteAnswered || release) return route.fallback();
		const answer = await route.fetch();
		release = () => route.fulfill({ response: answer });
	});
	let answerDelete: (() => Promise<void>) | null = null;
	await page.route((url) => url.pathname.endsWith("/memory/archive/delete"), async (route) => {
		if (route.request().method() !== "POST" || deleteSent) return route.fallback();
		deleteSent = true;
		const answer = await route.fetch();
		answerDelete = async () => {
			deleteAnswered = true;
			await route.fulfill({ response: answer });
		};
	});
	const first = rows.filter({ hasText: HELD_FIRST });
	await first.hover();
	await first.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	await first.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	await waitUntil(() => answerDelete !== null && readsOnChange > 0, "[setup] the page reads the archive again on the Delete's change before its answer");
	await answerDelete!();
	await waitUntil(() => release !== null, "[setup] the read after the Delete is held");
	const removed = await requestJson(`/api/persistent-agents/${roomId}/memory/archive/${other.id}`, { method: "DELETE" });
	assert(removed.status === 200, `[setup] another window deletes the second note, got ${removed.status} ${JSON.stringify(removed.body)}`);
	await waitUntil(async () => await rows.filter({ hasText: HELD_OTHER }).count() === 0, "[control] the archive read on the other window's Delete leaves its note out", 10_000);
	await release!();
	await page.waitForLoadState("networkidle");
	await rows.filter({ hasText: HELD_KEPT }).waitFor({ timeout: 10_000 });
	assert(await rows.filter({ hasText: HELD_OTHER }).count() === 0 && await rows.filter({ hasText: HELD_FIRST }).count() === 0, `the read after a Delete, answered late, never brings back a note another window deleted meanwhile, got ${JSON.stringify(await rows.allInnerTexts())}`);
	await closeContext(page.context());
	ok("Archived notes read again after a Delete for good, answered after another window deleted a second note, never brings that note back");
}

/**
 * A note's words whose save or archive is refused stay on its own row, with the line saying they weren't saved, and the
 * note opens with them; another note opened and changed meanwhile keeps its editor and its words.
 */
async function checkDraftsKept(browser: Browser, roomId: string): Promise<void> {
	const listed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	const aId = (listed.body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries).find((entry) => entry.text.includes(DRAFT_A))!.id;
	const page = await newPage(browser);
	// The note's saves and archives are held here, then refused as a room still answering refuses them.
	const held: Route[] = [];
	const aWrites = (url: URL) => url.pathname.endsWith(`/memory/entries/${aId}`);
	await page.route(aWrites, async (route) => {
		if (["PUT", "DELETE"].includes(route.request().method())) held.push(route);
		else await route.continue();
	});
	const refuse = async (method: string) => {
		await waitUntil(() => held.some((route) => route.request().method() === method), `the ${method} is held`, 5_000);
		const route = held.splice(held.findIndex((one) => one.request().method() === method), 1)[0]!;
		await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The room is answering. Try again when it's done.", code: "busy" }) });
	};
	const aRow = memoryPanel(page).locator(`.note[data-note="${aId}"]`);
	await enter(page, DRAFT_ROOM);
	await openPanel(page);
	await toMemory(page);
	const otherRow = memoryPanel(page).locator(`.note[data-note="${await noteRow(page, DRAFT_B).getAttribute("data-note", { timeout: 15_000 })}"]`);
	const otherOpenWith = async (words: string, what: string) => {
		const shown = await typed(otherRow).count() ? await typed(otherRow).inputValue() : null;
		assert(shown === words, `${what}: the other note stays open with its words, got ${JSON.stringify(shown)}`);
	};
	const aKeeps = async (words: string, what: string) => {
		await aRow.locator(".note-problem").waitFor({ timeout: 5_000 }).catch(() => undefined);
		const shown = await aRow.innerText();
		assert(shown.includes(words) && await aRow.locator(".note-problem").count() === 1, `${what}: its row keeps its words and says they weren't saved, got ${JSON.stringify(shown)}`);
	};

	// A save refused while another note is open.
	const saved = `${DRAFT_A} Ask the porter.`;
	await typed(await openNote(page, DRAFT_A)).fill(saved);
	await page.keyboard.press("Enter");
	// Opened again while its save is out, and left as it is: its words still wait for the server.
	await aRow.locator(".note-words").click();
	await typed(aRow).waitFor({ timeout: 5_000 });
	// Left by the line above it, so nothing below moves under the pointer.
	await (await openAddLine(page)).click();
	await typed(aRow).waitFor({ state: "detached", timeout: 5_000 });
	// The other note too long to save, its line saying so, when the refusal comes.
	const otherFirst = `${DRAFT_B} ${"Badges at the desk. ".repeat(1_100)}`;
	await typed(await openNote(page, DRAFT_B)).fill(otherFirst);
	await page.keyboard.press("Enter");
	await otherRow.locator(".note-problem").waitFor({ timeout: 5_000 });
	const tooLong = await otherRow.locator(".note-problem").innerText();
	await refuse("PUT");
	await aKeeps(saved, "a refused save");
	await otherOpenWith(otherFirst, "a refused save");
	assert(await otherRow.locator(".note-problem").count() === 1 && (await otherRow.locator(".note-problem").innerText()) === tooLong, `the other note keeps its own line, got ${JSON.stringify(await otherRow.locator(".note-problem").allInnerTexts())}`);
	await page.keyboard.press("Escape");
	await aRow.locator(".note-words").click();
	assert((await typed(aRow).inputValue()) === saved, `the note opens with the words that weren't saved, got ${JSON.stringify(await typed(aRow).inputValue())}`);

	// An archive refused while another note is open.
	const archived = `${DRAFT_A} Ask the porter on duty.`;
	await typed(aRow).fill(archived);
	await rowAction(aRow, "Forget");
	const otherNext = `${DRAFT_B} Badges at the side desk.`;
	await typed(await openNote(page, DRAFT_B)).fill(otherNext);
	await refuse("DELETE");
	await aKeeps(archived, "a refused archive");
	await otherOpenWith(otherNext, "a refused archive");
	await page.keyboard.press("Escape");
	await aRow.locator(".note-words").click();
	assert((await typed(aRow).inputValue()) === archived, `the note opens with the words its archive didn't keep, got ${JSON.stringify(await typed(aRow).inputValue())}`);

	// Two saves, the newer made while the first is out: it goes once the first is taken, and is refused. The newer words stay.
	const firstSave = `${DRAFT_A} Ask the porter at the gate.`;
	const newerSave = `${DRAFT_A} Ask the porter at the main gate.`;
	await typed(aRow).fill(firstSave);
	await page.keyboard.press("Enter");
	await waitUntil(() => held.length === 1, "the first save is held", 5_000);
	await aRow.locator(".note-words").click();
	await typed(aRow).fill(newerSave);
	await page.keyboard.press("Enter");
	const otherLast = `${DRAFT_B} Badges at the back desk.`;
	await typed(await openNote(page, DRAFT_B)).fill(otherLast);
	assert(held.length === 1, "the newer save waits until the first has its answer");
	await held.shift()!.continue();
	await waitUntil(() => savedWords(page, DRAFT_ROOM, firstSave), "the first save is taken", 10_000);
	await refuse("PUT");
	await aKeeps(newerSave, "a newer save refused after the first was taken");
	await otherOpenWith(otherLast, "a newer save refused after the first was taken");
	await page.keyboard.press("Escape");
	await aRow.locator(".note-words").click();
	assert((await typed(aRow).inputValue()) === newerSave, `the note opens with the newer words, got ${JSON.stringify(await typed(aRow).inputValue())}`);

	// An older save taken and its answer lost, newer words made meanwhile: they go after it, and the note stays with
	// them, saying nothing.
	const older = `${DRAFT_A} Ring the porter twice.`;
	const newer = `${DRAFT_A} Ring the gate bell.`;
	await typed(aRow).fill(older);
	await page.keyboard.press("Enter");
	await waitUntil(() => held.length === 1, "the older save is held", 5_000);
	await aRow.locator(".note-words").click();
	await typed(aRow).fill(newer);
	await page.keyboard.press("Enter");
	const olderSave = held.shift()!;
	await olderSave.fetch();
	const reread = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith("/memory/entries"), { timeout: 10_000 });
	await olderSave.abort("connectionreset");
	await reread;
	await waitUntil(() => held.length === 1, "the newer save goes once the older one's answer is lost", 5_000);
	await held.shift()!.continue();
	await waitUntil(() => savedWords(page, DRAFT_ROOM, newer), "the newer save is taken", 10_000);
	// Nothing to wait for when nothing opens: a second is the bound an editor or a line would show within.
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	const shown = await aRow.innerText();
	assert(await typed(aRow).count() === 0 && await aRow.locator(".note-problem").count() === 0 && shown.includes(newer), `an older save's lost answer after a newer save was taken changes nothing: ${await typed(aRow).count() ? `opened with ${JSON.stringify(await typed(aRow).inputValue())}` : JSON.stringify(shown)}`);

	// Three saves, each made while the one before is out, the last with the first's words: the first two taken, the
	// last refused. The last words stay.
	const sameFirst = `${DRAFT_A} Ring the porter.`;
	const between = `${DRAFT_A} Ring the gatehouse.`;
	const saveOnce = async (words: string) => {
		if (await typed(aRow).count() === 0) await aRow.locator(".note-words").click();
		await typed(aRow).fill(words);
		await page.keyboard.press("Enter");
	};
	await saveOnce(sameFirst);
	await waitUntil(() => held.length === 1, "save 1 is held", 5_000);
	await saveOnce(between);
	await held.shift()!.continue();
	await waitUntil(() => savedWords(page, DRAFT_ROOM, sameFirst), "the first save is taken", 10_000);
	await waitUntil(() => held.length === 1, "save 2 is held", 5_000);
	await saveOnce(sameFirst);
	const otherAgain = `${DRAFT_B} Badges at the front desk.`;
	await typed(await openNote(page, DRAFT_B)).fill(otherAgain);
	await held.shift()!.continue();
	await waitUntil(() => savedWords(page, DRAFT_ROOM, between), "the second save is taken", 10_000);
	await refuse("PUT");
	await aKeeps(sameFirst, "the last of three saves refused, its words the first's");
	await otherOpenWith(otherAgain, "the last of three saves refused, its words the first's");
	await page.keyboard.press("Escape");
	await aRow.locator(".note-words").click();
	assert((await typed(aRow).inputValue()) === sameFirst, `the note opens with the last save's words, got ${JSON.stringify(await typed(aRow).inputValue())}`);

	// Saved at last, its row says nothing more.
	await page.unroute(aWrites);
	await page.keyboard.press("Enter");
	await waitUntil(() => savedWords(page, DRAFT_ROOM, sameFirst), "the words are saved once the server takes them", 10_000);
	await aRow.locator(".note-problem").waitFor({ state: "detached", timeout: 5_000 });
	await closeContext(page.context());
	ok("a refused save or archive keeps the note's words on its row and opens with them, and another note open meanwhile keeps its words");
}

/** A read that left before a Forget, in this window or another, and arrives after a newer one never shows the forgotten words again. */
async function checkForgottenStaysGone(browser: Browser): Promise<void> {
	const rooms = await requestJson("/api/persistent-agents");
	const roomId = (rooms.body as Array<{ id: string; displayName: string }>).find((one) => one.displayName === FORGET_ROOM)!.id;
	let release: (() => Promise<void>) | null = null;
	const page = await newPage(browser, undefined, async (page) => {
		// The first read of the notes is held, with the forgotten note in it, until the newer read has answered.
		await page.route((url) => url.pathname.endsWith(`/${roomId}/memory/entries`), async (route) => {
			if (release !== null || route.request().method() !== "GET") return route.fallback();
			const answer = await forwarded(route);
			release = () => route.fulfill({ response: answer });
		});
	});
	await enter(page, FORGET_ROOM);
	await openPanel(page);
	await toMemory(page);
	await waitUntil(async () => release !== null, "the page's first read of the notes is held");
	const listed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	const note = (listed.body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries).find((entry) => entry.text === FORGOTTEN)!;
	const forgot = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${note.id}/forget`, { method: "POST", body: JSON.stringify({ requestId: "forget-late-read" }) });
	assert(forgot.status === 200, `forgetting in another window: ${forgot.status} ${JSON.stringify(forgot.body)}`);
	await noteRow(page, FORGET_STAYS).waitFor({ timeout: 10_000 });
	await release!();
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
	assert(await noteRow(page, FORGET_STAYS).count() === 1 && await memoryPanel(page).getByText(FORGOTTEN).count() === 0, `a read from before the Forget brought its words back: ${JSON.stringify(await shownTopics(page))}`);
	// An open item ticked off here keeps its row and words a few seconds; forgotten meanwhile in another window, the row
	// and its words go as soon as this page reads the change, not when those seconds end.
	const ticked = "Collect the visitor badges.";
	await (await openAddLine(page)).fill(ticked);
	await pickTopic(memoryPanel(page).locator(".note-add").first(), "Still to do");
	await addLine(page).press("Enter");
	const tickedRow = noteRow(page, ticked);
	let tickSaved = false;
	page.on("response", (answer) => { if (answer.request().method() === "PUT" && /\/memory\/entries\//.test(answer.url()) && answer.status() === 200) tickSaved = true; });
	await tickedRow.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(async () => tickSaved, "the tick is saved", 10_000);
	assert(await tickedRow.count() === 1, "the ticked item stays on screen for a moment");
	const now = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	const tickedId = (now.body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries).find((entry) => entry.text.endsWith(ticked))!.id;
	const forgottenAt = Date.now();
	const second = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${tickedId}/forget`, { method: "POST", body: JSON.stringify({ requestId: "forget-ticked-row" }) });
	assert(second.status === 200, `forgetting the ticked item in another window: ${second.status} ${JSON.stringify(second.body)}`);
	await waitUntil(async () => await memoryPanel(page).getByText(ticked).count() === 0, "the forgotten item's row and words leave the screen", 4_000);
	assert(Date.now() - forgottenAt < 5_000, "the row went with the change, not when its moment on screen would have ended");
	// A Pin whose answer comes only after the note was forgotten in another window, and after this page has read that,
	// never puts the forgotten note back on screen.
	const pinned = "The loading bay closes at four.";
	await (await openAddLine(page)).fill(pinned);
	await addLine(page).press("Enter");
	const pinnedRow = noteRow(page, pinned);
	await pinnedRow.waitFor({ timeout: 10_000 });
	let releasePin: (() => Promise<void>) | null = null;
	await page.route((url) => /\/memory\/entries\/[^/]+$/.test(url.pathname), async (route) => {
		if (releasePin !== null || route.request().method() !== "PUT") return route.fallback();
		const answer = await sentOn(route);
		releasePin = () => route.fulfill(answer);
	});
	await rowAction(pinnedRow, "Pin");
	await waitUntil(async () => releasePin !== null, "the Pin's answer is held");
	const listedNow = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	const pinnedId = (listedNow.body.topics as Array<{ entries: Array<{ id: string; text: string; pinned?: boolean }> }>).flatMap((topic) => topic.entries).find((entry) => entry.text.endsWith(pinned))!;
	assert(pinnedId.pinned === true, "the Pin is saved before its answer comes back");
	const third = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${pinnedId.id}/forget`, { method: "POST", body: JSON.stringify({ requestId: "forget-pinned-row" }) });
	assert(third.status === 200, `forgetting the pinned note in another window: ${third.status} ${JSON.stringify(third.body)}`);
	await waitUntil(async () => await memoryPanel(page).getByText(pinned).count() === 0, "the forgotten note leaves the screen once the page reads the change", 10_000);
	await releasePin!();
	// Nothing to wait for when nothing comes back: a second is the bound the held answer lands within.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
	assert(await memoryPanel(page).getByText(pinned).count() === 0, "the Pin's late answer put the forgotten note back on screen");
	await closeContext(page.context());
	ok("a read from before a Forget in another window, arriving after the newer read, leaves the forgotten words off the screen; an item ticked off here and forgotten there leaves the screen at once; a Pin answered after its note was forgotten there leaves it off");
}

/**
 * A note archived and brought back with Undo, the restore's answer held after the server has it, and the note forgotten
 * in another window before that answer arrives: once it does, the forgotten words leave the screen.
 */
async function checkUndoAnswerAfterForget(browser: Browser, roomId: string): Promise<void> {
	const noteId = await seedNote(roomId, "fact", UNDO_FORGOTTEN_NOTE);
	const page = await newPage(browser);
	let release: (() => Promise<void>) | null = null;
	await page.route((url) => url.pathname.endsWith(`/memory/archive/${noteId}/restore`), async (route) => {
		if (route.request().method() !== "POST" || release !== null) return route.fallback();
		const answer = await forwarded(route);
		release = () => route.fulfill({ response: answer });
	});
	await enter(page, FORGET_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = memoryPanel(page).locator(`.note[data-note="${noteId}"]`);
	await row.waitFor({ timeout: 10_000 });
	await rowAction(row, "Forget");
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	await waitUntil(() => release !== null, "the restore is done and its answer held", 10_000);
	// The read the Forget causes: sent after the Forget, and without the note.
	const sentAfter = new Set<Request>();
	let forgetSent = false;
	page.on("request", (request) => { if (forgetSent) sentAfter.add(request); });
	const forgetRead = page.waitForResponse(async (response) => sentAfter.has(response.request()) && isNotesRead(response, roomId) && !(await readHolds(response, noteId)), { timeout: 10_000 });
	forgetSent = true;
	const forgot = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${noteId}/forget`, { method: "POST", body: JSON.stringify({ requestId: "forget-before-undo-answer" }) });
	assert(forgot.status === 200, `forgetting the note in another window: ${forgot.status} ${JSON.stringify(forgot.body)}`);
	await forgetRead;
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await release!();
	await waitUntil(async () => await memoryPanel(page).getByText(UNDO_FORGOTTEN_NOTE).count() === 0, "the note forgotten in another window leaves the screen once its restore is answered", 10_000);
	assert(await storedNote(roomId, noteId) === undefined, "the forgotten note is not among the notes on the server");
	assert(!(await archivedHas(FORGET_ROOM, UNDO_FORGOTTEN_NOTE)), "the forgotten note is not in the archive");
	await closeContext(page.context());
	ok("a note brought back with Undo and forgotten in another window before the restore's answer leaves the screen once that answer arrives");
}

/** An item's tick held while the item is forgotten in another window, then refused: its words stay off the screen, in the notes and the archive. */
async function checkTickHeldAcrossForget(browser: Browser, roomId: string): Promise<void> {
	const item = "Return the gate fob to the porter.";
	const noteId = await seedNote(roomId, "item", item);
	const page = await newPage(browser);
	let held: Route | null = null;
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${noteId}`), async (route) => {
		if (route.request().method() !== "PUT" || held !== null) return route.fallback();
		held = route;
	});
	await enter(page, FORGET_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = noteRow(page, item);
	await row.waitFor({ timeout: 10_000 });
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(() => held !== null, "the tick is held", 5_000);
	const forgot = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${noteId}/forget`, { method: "POST", body: JSON.stringify({ requestId: "forget-held-tick" }) });
	assert(forgot.status === 200, `forgetting the item in another window: ${forgot.status} ${JSON.stringify(forgot.body)}`);
	const answered = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${noteId}`), { timeout: 10_000 });
	const reread = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${roomId}/memory/entries`), { timeout: 10_000 });
	await held!.continue();
	assert((await answered).status() >= 400, "the tick of a forgotten item is refused");
	await reread;
	// Nothing to wait for when nothing comes back: a second is the bound the refusal is put on screen within.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
	if (await archiveFold(page).count()) await openArchive(page);
	assert(await memoryPanel(page).getByText(item).count() === 0, `the refused tick put the forgotten words back on screen: ${JSON.stringify(await shownTopics(page))}`);
	assert(!(await archivedHas(FORGET_ROOM, item)), "the forgotten item is not in the archive");
	await closeContext(page.context());
	ok("an item's tick held while it was forgotten in another window, then refused: its words stay off the screen, in the notes and the archive");
}

/**
 * An item's words saved and held, changed again and ticked off, then opened and saved with the first words once more:
 * the first save lands, then the tick, and the last save is refused. Her last words stay hers, said not saved.
 */
async function checkOlderSaveKeepsNewerWords(browser: Browser, roomId: string): Promise<void> {
	const item = "Order the pallet wrap.";
	const first = "Order the pallet wrap from Hansen.";
	const between = "Order the pallet wrap from Nordwind.";
	const noteId = await seedNote(roomId, "item", item);
	const page = await newPage(browser);
	const held: Route[] = [];
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${noteId}`), async (route) => {
		if (route.request().method() !== "PUT") return route.fallback();
		held.push(route);
	});
	await enter(page, TICKS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, item);
	await typed(row).fill(first);
	await page.keyboard.press("Enter");
	await waitUntil(() => held.length === 1, "the first save is held", 5_000);
	await row.locator(".note-words").click();
	await typed(row).fill(between);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await row.locator(".note-words").click();
	await typed(row).fill(first);
	await page.keyboard.press("Enter");
	assert(held.length === 1, "the tick and the last save wait for the first save's answer");
	await held.shift()!.continue();
	await waitUntil(() => held.length === 1, "the tick goes once the first save is answered", 5_000);
	assert((held[0]!.request().postDataJSON() as { status?: string }).status === "done", "the tick goes second");
	await held.shift()!.continue();
	await waitUntil(() => held.length === 1, "the last save goes once the tick is answered", 5_000);
	await held.shift()!.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The room is answering. Try again when it's done.", code: "busy" }) });
	await waitUntil(async () => (await memoryPanel(page).locator(".note.is-refused").filter({ hasText: first }).count()) === 1 || ((await typed(row).count()) === 1 && (await typed(row).inputValue()) === first), "her last words stay on screen, said not saved, after the first save with the same words landed", 10_000);
	await closeContext(page.context());
	ok("an item saved, changed and ticked off, then saved with its first words again: the first save landing never takes the last words, which stay, said not saved, when refused");
}

/** A device that may only look, and one with full access beside it. */
async function checkViewOnlyDevice(browser: Browser): Promise<void> {
	for (const capability of ["read-only", "full"] as const) {
		const page = await newPage(browser, undefined, async (page) => {
			await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability, sharedServer: false }) }));
		});
		if (capability === "read-only") {
			// A device that may only look can't go into a room: its door opens the room to read, with its notes behind Memory.
			await page.locator(".persistent-agent-card").filter({ hasText: NOTES_ROOM }).getByRole("link").click();
			await page.locator(".look-room").getByRole("button", { name: "Memory" }).click();
			await memoryPanel(page).waitFor({ timeout: 15_000 });
		} else {
			await enter(page, NOTES_ROOM);
			await openPanel(page);
			await toMemory(page);
		}
		await noteRow(page, SIGN).waitFor({ timeout: 10_000 });
		const actions = await noteControls(page).count();
		await toView(page, "history");
		await changeRows(page).first().waitFor({ timeout: 10_000 });
		const undos = await memoryPanel(page).getByRole("button", { name: /^(Undo|Put back): / }).count();
		assert(capability === "read-only" ? actions === 0 && undos === 0 : actions > 0 && undos > 0, `a ${capability} device: ${actions} note actions, ${undos} Undo buttons`);
		await closeContext(page.context());
	}
	ok("a device that may only look reads Notes and Changes with no action, and one with full access beside it has them");
}

/** The server's route patterns, literal segments first, as the router matches them. */
const routePatterns = remoteRoutePolicyKeys()
	.map((key) => { const [method, url] = key.split(" ") as [string, string]; return { method, url, match: new RegExp(`^${url.replace(/:[^/]+/g, "[^/]+")}$`), params: url.split(":").length }; })
	.sort((a, b) => a.params - b.params);

/**
 * A device paired to look only, as the server answers it: every route it may not use (a write, the computer's own, one
 * the policy doesn't name) refused with the server's own 403. Each refused request is listed in `refused`.
 */
async function lookOnlyDevice(page: Page, refused: string[]): Promise<void> {
	await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	await page.route(/\/api\//, async (route) => {
		const method = route.request().method();
		const pathname = new URL(route.request().url()).pathname;
		// The device's own answer, above: the route added last runs first.
		if (pathname === "/api/remote/client-context") return route.fallback();
		const pattern = routePatterns.find((one) => one.method === (method === "HEAD" ? "GET" : method) && one.match.test(pathname));
		const routeClass = pattern ? classifyRemoteRoute(method, pattern.url) : null;
		if (routeClass === "read") return route.continue();
		refused.push(`${method} ${pathname}`);
		await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "This device is set to viewing only. Change it on the computer to interact remotely.", code: "remote_read_only" }) });
	});
}

/**
 * A device that may only look can't open a room (every way in saves its conversation), so a room's name on All rooms opens
 * the room to read, with its memory behind Memory: Notes and Changes, no action, no write.
 */
async function checkLookOnlyFromAllRooms(browser: Browser): Promise<void> {
	const rooms = (await requestJson("/api/persistent-agents")).body as Array<{ id: string; displayName: string }>;
	const item = await requestJson(`/api/persistent-agents/${rooms.find((room) => room.displayName === NOTES_ROOM)!.id}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "item", text: "Ask for new pallet rates." }) });
	assert(item.status === 200, `an open item for All rooms: ${item.status}`);
	for (const options of [desktop(), phone()]) {
		const at = options.isMobile ? "phone" : "desktop";
		const refused: string[] = [];
		const page = await newPage(browser, options, (page) => lookOnlyDevice(page, refused));
		await page.evaluate(() => { location.hash = "#/rooms"; });
		const link = page.locator(options.isMobile ? ".room-row" : ".rooms-sidebar li").filter({ hasText: NOTES_ROOM }).getByRole("link").first();
		await link.waitFor({ timeout: 20_000 });
		assert(await page.locator(".home-page").locator(".home-tick, .memory-ask-box").count() === 0, `${at}: a look-only device can't tick an item, start on it or ask`);
		// What the page did before the link (a room it remembers, say) is not the link's.
		refused.length = 0;
		await link.click();
		await page.locator(".look-room").getByRole("button", { name: "Memory" }).click();
		await noteRow(page, SIGN).waitFor({ timeout: 10_000 }).catch(async () => {
			throw new Error(`${at}: the link on a look-only device showed no notes; refused ${JSON.stringify(refused)}; the page reads ${JSON.stringify((await page.locator("body").innerText()).slice(0, 300))}`);
		});
		assert(await memoryPanel(page).locator(".panel-tabs").count() === 0, `${at}: over the room it reads the panel has no Files tab`);
		assert(await page.locator(".look-room").isVisible(), `${at}: the room's page stays behind the panel`);
		const actions = await noteControls(page).count();
		await toView(page, "history");
		await changeRows(page).first().waitFor({ timeout: 10_000 });
		const undos = await memoryPanel(page).getByRole("button", { name: /^(Undo|Put back): / }).count();
		assert(actions === 0 && undos === 0, `${at}: a look-only device gets no action, got ${actions} note actions and ${undos} Undo or Redo`);
		assert(refused.length === 0, `${at}: reading a room's memory asks for nothing a look-only device may not do, got ${JSON.stringify(refused)}`);
		await page.keyboard.press("Escape");
		await memoryPanel(page).waitFor({ state: "detached", timeout: 5_000 });
		await closeContext(page.context());
	}
	ok("on a device that may only look, a room's name on All rooms opens it to read, and Memory shows its Notes and Changes, with no action and nothing it may not do");
}

/** A member of a shared room, as a shared server says it, and the room's owner beside. */
async function checkMember(browser: Browser): Promise<void> {
	for (const role of ["member", "owner"] as const) {
		const page = await newPage(browser, undefined, async (page) => {
			const as = (room: { displayName?: string }) => (room.displayName === NOTES_ROOM || room.displayName === EMPTY_ROOM ? { ...room, sharing: { yourRole: role, ownerName: "Room Owner", isNew: false, withOthers: true } } : room);
			await page.route(/\/api\/persistent-agents$/, async (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify((await (await forwarded(route)).json() as Array<{ displayName?: string }>).map(as)) }));
			await page.route(/\/api\/persistent-agents\/[^/]+\/status$/, async (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(as(await (await forwarded(route)).json() as { displayName?: string })) }));
		});
		await enter(page, NOTES_ROOM);
		await openPanel(page);
		await toMemory(page);
		await noteRow(page, SIGN).waitFor({ timeout: 10_000 });
		const actions = await noteControls(page).count();
		await toView(page, "history");
		await changeRows(page).first().waitFor({ timeout: 10_000 });
		const undos = await memoryPanel(page).getByRole("button", { name: /^(Undo|Put back): / }).count();
		assert(role === "member" ? actions === 0 && undos === 0 : actions > 0 && undos > 0, `the room's ${role}: ${actions} note actions, ${undos} Undo buttons`);
		// An empty room tells a member how notes come, and offers "add one yourself" only to whoever has Add a note.
		await home(page);
		await enter(page, EMPTY_ROOM);
		await openPanel(page);
		await toMemory(page);
		await toView(page, "notes");
		const empty = memoryPanel(page).locator(".place-empty p");
		await empty.waitFor({ timeout: 10_000 });
		assert((await empty.innerText()).trim() === (role === "member" ? EMPTY_LINE_VIEW : EMPTY_LINE), `an empty room's Notes for its ${role}: ${JSON.stringify(await empty.innerText())}`);
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await closeContext(page.context());
	}
	ok("a member of a shared room reads Notes and Changes with no action, and an empty room never tells them to add one, and the owner has them");
}

/**
 * What runs out in the Memory tab: words or controls past the panel's text edge, the page or the tab scrolling
 * sideways, and words lying on a control. Empty when nothing does.
 */
async function runsOut(page: Page, at: string): Promise<string[]> {
	return (await page.evaluate(() => {
		const panel = document.querySelector(".memory-panel")!;
		const body = panel.querySelector(".memory-panel-body") as HTMLElement;
		const outer = body.getBoundingClientRect();
		const pad = getComputedStyle(body);
		const inner = { left: outer.left + parseFloat(pad.paddingLeft), right: outer.right - parseFloat(pad.paddingRight) };
		const out: string[] = [];
		if (document.documentElement.scrollWidth > window.innerWidth + 0.5) out.push("the page scrolls sideways");
		if (body.scrollWidth > body.clientWidth + 0.5) out.push("the tab scrolls sideways");
		const shown = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
		const controls = [...panel.querySelectorAll("button, input, textarea, select")].filter(shown).map((control) => ({ control, box: control.getBoundingClientRect() }));
		const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = (node.textContent ?? "").trim();
			if (!text || !node.parentElement || !shown(node.parentElement) || node.parentElement.closest(".sr-only")) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			// A line cut with "…" shows only as far as its own box.
			const cut = getComputedStyle(node.parentElement).textOverflow === "ellipsis" ? node.parentElement.getBoundingClientRect() : null;
			// Words scrolled out of the list are not on screen, and a line half out shows only its part inside.
			const list = body.getBoundingClientRect();
			for (const at of [...range.getClientRects()].filter((one) => one.width > 0 && one.bottom > list.top + 0.5 && one.top < list.bottom - 0.5)) {
				const rect = { left: at.left, right: cut ? Math.min(at.right, cut.right) : at.right, top: Math.max(at.top, list.top), bottom: Math.min(at.bottom, list.bottom) };
				if (rect.left < inner.left - 0.5 || rect.right > inner.right + 0.5) out.push(`"${text.slice(0, 40)}" runs past the text edge`);
				for (const { control, box } of controls) {
					// An open menu is drawn over the notes: what lies under it is covered, not crossed.
					const menu = (element: Node) => element.parentElement?.closest(".topic-pick-menu") ?? (element instanceof Element ? element.closest(".topic-pick-menu") : null);
					if (control.contains(node) || menu(control) !== menu(node)) continue;
					// What a row can do shows only under the pointer: on a ground of its own that covers the words' end.
					if (control.closest(".note-acts") && !node.parentElement.closest(".note-acts")) continue;
					if (Math.min(rect.right, box.right) - Math.max(rect.left, box.left) > 0.5 && Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top) > 0.5) out.push(`"${text.slice(0, 40)}" lies on ${control.tagName.toLowerCase()} "${(control.textContent || control.getAttribute("aria-label") || "").trim().slice(0, 30)}"`);
				}
			}
		}
		for (const { control, box } of controls) {
			if (!body.contains(control)) continue;
			if (box.left < outer.left - 0.5 || box.right > outer.right + 0.5) out.push(`${control.tagName.toLowerCase()} "${(control.textContent || control.getAttribute("aria-label") || "").trim().slice(0, 30)}" runs past the tab's edge`);
		}
		return [...new Set(out)];
	})).map((line) => `${at}: ${line}`);
}

/** Each word's contrast against what is behind it, the first shown element of each selector. */
async function contrasts(page: Page, selectors: Record<string, string>): Promise<Array<[string, number]>> {
	return page.evaluate((selectors) => Object.entries(selectors).flatMap(([name, selector]) => {
		const element = [...document.querySelectorAll(selector)].find((one) => one.getClientRects().length);
		return element ? [[name, Number((window as any).__contrast(element).toFixed(2))] as [string, number]] : [[name, 0] as [string, number]];
	}), selectors);
}

/**
 * The tab's look, at 1440 and on a phone at 390, light and dark, with long words, a long topic, a note in parts and
 * more notes than fit: nothing runs out in any state a person opens (the notes, a search with no match, the line that
 * adds, an open note, its topics, the question before a delete, the history, a refused Undo, an undone change with
 * Redo); the words keep 4.5:1 and the marks 3:1; the searches are 32 tall with a mouse and 44 with 16 px text on a
 * phone, so a phone never zooms in; the search stays on top of the notes it scrolls over.
 */
async function checkLook(browser: Browser): Promise<void> {
	const problems: string[] = [];
	const measured: string[] = [];
	for (const [where, options] of [["1440 light", desktop(1440, 900, LIGHT)], ["1440 dark", desktop(1440, 900, DARK)], ["390 light", phone(LIGHT)], ["390 dark", phone(DARK)]] as const) {
		const onPhone = where.startsWith("390");
		const page = await newPage(browser, options);
		const atLeast = async (least: number, selectors: Record<string, string>) => {
			for (const [name, ratio] of await contrasts(page, selectors)) {
				if (ratio < least) problems.push(`${where}: ${name} at ${ratio}:1`);
				measured.push(`${where} ${name} ${ratio}`);
			}
		};
		await enter(page, LONG_ROOM);
		await openPanel(page);
		await toMemory(page);
		await toView(page, "notes");
		await installColourTools(page);
		await noteRow(page, LONG_WORD).waitFor({ timeout: 10_000 });
		problems.push(...await runsOut(page, `${where}, notes`));
		// The archive is read after the notes.
		await archiveFold(page).locator(".note-topic-name").waitFor({ timeout: 10_000 });
		await atLeast(4.5, { "a note's words": ".note[data-note] .memory-entry-text", "a topic's name": ".note-topic > h3 > span", "the archive's name": ".note-archive-fold .note-topic-name", "the files' tab, not chosen": (await page.locator(".room-places").isVisible()) ? ".room-places [aria-selected=\"false\"]" : ".memory-panel .panel-tabs [aria-selected=\"false\"]" });
		await atLeast(3, { "the panel's menu": ".memory-more svg" });
		// The chosen tab stands off its strip, in both themes, as the app's other segments do (1.12:1 in light, its least);
		// on a phone each tab is a finger's height.
		problems.push(...(await memoryPanel(page).evaluate((panel, onPhone) => {
			const out: string[] = [];
			// On a phone the tabs stand under the room's name, not in the panel.
			const strip = [...document.querySelectorAll(".room-places")].find((places) => places.getClientRects().length > 0) ?? panel.querySelector(".panel-tabs")!;
			const chosen = strip.querySelector("[aria-selected=\"true\"]")!;
			const other = strip.querySelector("[aria-selected=\"false\"]")!;
			const [a, b] = [getComputedStyle(chosen), getComputedStyle(other)];
			if (a.backgroundColor === b.backgroundColor && a.color === b.color) out.push(`the chosen "${chosen.textContent?.trim()}" looks like the other tab`);
			// A finger reaches a tab by its drawn box or the wider one around it.
			const tall = (tab: Element) => Math.max(tab.getBoundingClientRect().height, parseFloat(getComputedStyle(tab, "::after").height) || 0);
			if (onPhone) for (const tab of strip.querySelectorAll("[role=tab]")) if (tall(tab) < 44) out.push(`"${tab.textContent?.trim()}" answers ${Math.round(tall(tab))} px`);
			return out;
		}, onPhone)).map((line) => `${where}: ${line}`));
		/** What a finger or the mouse reaches of each, in height: 44 px on a phone. */
		const reach = async (what: string, selector: string) => {
			if (!onPhone) return;
			const short = await memoryPanel(page).locator(selector).evaluateAll((all) => all.filter((element) => element.getClientRects().length > 0).flatMap((element) => {
				const height = Math.max(element.getBoundingClientRect().height, parseFloat(getComputedStyle(element, "::after").height) || 0);
				return height < 44 ? [`"${element.getAttribute("aria-label") ?? element.textContent?.trim()}" answers ${Math.round(height)} px`] : [];
			}));
			problems.push(...[...new Set(short)].map((line) => `${where}, ${what}: ${line}`));
		};
		await reach("the notes", ".att-head button, .note-acts button, .note-topic > h3 > .note-act, .memory-note-tick");
		// The notes' search over their cards: 36 tall with a mouse; on a phone 44 tall with 16 px text.
		const search = await searchBox(page);
		const field = (locator: Locator) => locator.evaluate((element): [number, string] => [Math.round(element.getBoundingClientRect().height), getComputedStyle(element).fontSize]);
		const [height, size] = await field(search);
		if (onPhone ? height < 44 || size !== "16px" : height !== 36) problems.push(`${where}: the notes' search ${height} tall at ${size}`);
		const placeholder = async (box: Locator) => {
			const ratio = await box.evaluate((field) => {
				const probe = document.createElement("span");
				probe.style.color = getComputedStyle(field, "::placeholder").color;
				field.parentElement!.append(probe);
				const value = Number((window as any).__contrast(probe).toFixed(2));
				probe.remove();
				return value;
			});
			if (ratio < 4.5) problems.push(`${where}: "${await box.getAttribute("placeholder")}" at ${ratio}:1`);
			measured.push(`${where} "${await box.getAttribute("placeholder")}" ${ratio}`);
		};
		await placeholder(search);
		// Scrolled to the end, the search stays on top of the notes under it.
		const scroll = (to: "end" | "top") => memoryPanel(page).locator(".memory-panel-body").evaluate((element, to) => { element.scrollTop = to === "end" ? element.scrollHeight : 0; }, to);
		const onTop = (box: Locator) => box.evaluate((element) => { const at = element.getBoundingClientRect(); const top = document.elementFromPoint(at.left + 8, at.top + at.height / 2); return top === element || element.contains(top); });
		await scroll("end");
		if (!(await onTop(search))) problems.push(`${where}: scrolled, a note shows over the search`);
		await scroll("top");
		await search.fill("zebra-no-match");
		await memoryPanel(page).getByText(notesNoMatchSentence("zebra-no-match"), { exact: true }).waitFor({ timeout: 5_000 });
		problems.push(...await runsOut(page, `${where}, a search with no match`));
		await atLeast(4.5, { "no match": ".memory-notes-line", "the search's words": ".memory-search" });
		// A match is marked in the note's own words: the note's size, the app's tint, never the browser's yellow.
		await search.fill("rates");
		const mark = memoryPanel(page).locator(".note .memory-entry-text mark").first();
		await mark.waitFor({ timeout: 5_000 });
		const [markSize, textSize, markFill] = await mark.evaluate((element): [string, string, string] => [getComputedStyle(element).fontSize, getComputedStyle(element.closest(".memory-entry-text")!).fontSize, getComputedStyle(element).backgroundColor]);
		if (markSize !== textSize) problems.push(`${where}: a search match at ${markSize}, its note at ${textSize}`);
		if (markFill === "rgb(255, 255, 0)") problems.push(`${where}: a search match on the browser's own yellow`);
		await atLeast(4.5, { "a search match": ".note .memory-entry-text mark" });
		// In the Mac app the panel's head drags the window, and its buttons click.
		if (!onPhone) {
			const regions = await memoryPanel(page).evaluate((panel) => {
				document.documentElement.classList.add("desktop-app-mac");
				const region = (element: Element | null) => (element ? getComputedStyle(element).getPropertyValue("-webkit-app-region") : "missing");
				const found = { head: region(panel.querySelector(".att-head")), buttons: [...panel.querySelectorAll(".att-head button")].map(region) };
				document.documentElement.classList.remove("desktop-app-mac");
				return found;
			});
			if (regions.head !== "drag" || regions.buttons.length === 0 || regions.buttons.some((each) => each !== "no-drag")) problems.push(`${where}: in the Mac app the head and its buttons: ${JSON.stringify(regions)}`);
		}
		await page.keyboard.press("Escape");
		await placeholder(await openAddLine(page));
		await (await openAddLine(page)).fill(LONG_NOTE);
		problems.push(...await runsOut(page, `${where}, the line that adds`));
		if (onPhone && (await field(addLine(page)))[1] !== "16px") problems.push(`${where}: the line that adds at ${(await field(addLine(page)))[1]}`);
		await reach("the line that adds", ".note-add .note-foot button");
		await atLeast(4.5, { "the topic a note goes to": ".note-add .topic-pick .note-act" });
		// Saved, the note just added sits on its tint: its words keep 4.5:1 against it.
		await (await openAddLine(page)).fill(`Look check ${where}.`);
		await memoryPanel(page).locator(".note-add").first().getByRole("button", { name: "Save", exact: true }).click();
		await memoryPanel(page).locator(".note.is-new").waitFor({ timeout: 10_000 });
		await atLeast(4.5, { "a note just added": ".note.is-new .memory-entry-text" });
		// An open note: its field is at least as wide as its words were, and as large, and what it can do stands under it.
		const closed = noteRow(page, LONG_WORD).locator(".note-words");
		const [wide, large] = await closed.evaluate((element): [number, string] => [Math.round(element.getBoundingClientRect().width), getComputedStyle(element).fontSize]);
		const long = await openNote(page, LONG_WORD);
		const [typedWide, typedLarge] = await typed(long).evaluate((element): [number, string] => [Math.round(element.getBoundingClientRect().width), getComputedStyle(element).fontSize]);
		// Open for typing it takes the room its buttons stood in.
		if (typedWide < wide || typedLarge !== large || (onPhone && typedLarge !== "16px")) problems.push(`${where}: a note's words ${wide} wide at ${large}, typed ${typedWide} at ${typedLarge}`);
		problems.push(...await runsOut(page, `${where}, an open note`));
		await reach("an open note", ".note-line-ends button");
		await atLeast(3, { "an open note's menu": ".note.is-open .note-more svg" });
		await noteSource(long);
		await atLeast(4.5, { "where a note came from": ".note-from" });
		if (!(await long.getByRole("menu").isVisible())) await long.locator(".note-more > button").click();
		await long.getByRole("menuitem", { name: "Move to…", exact: true }).click();
		await long.getByRole("menu", { name: "Move to" }).waitFor({ timeout: 5_000 });
		// The menu grows into place as it opens: measured once it stands still.
		await long.getByRole("menu").evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
		problems.push(...await runsOut(page, `${where}, a note's topics`));
		await reach("a note's topics", ".topic-pick-menu button");
		await atLeast(4.5, { "a topic's choice": ".topic-pick-menu [role=menuitemradio]" });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		// A note just archived: its Undo, while it shows, is a finger's size and reads, as the sweep leaves it to this check.
		const firstWords = (await memoryPanel(page).locator(".note[data-note]:not(.is-open) .memory-entry-text").allInnerTexts()).map((words) => words.trim()).find((words) => words && !words.includes("\n"))!;
		const goneRow = await openNote(page, firstWords);
		const goneId = await goneRow.getAttribute("data-note");
		await goneRow.locator(".note-more > button").click();
		await goneRow.getByRole("menuitem", { name: "Forget", exact: true }).click();
		const goneUndo = memoryPanel(page).locator(`.note.is-gone[data-note="${goneId}"] button`).filter({ hasText: "Undo" });
		await goneUndo.waitFor({ timeout: 5_000 });
		await reach("a gone note's Undo", ".note.is-gone button");
		await atLeast(4.5, { "a gone note's Undo": ".note.is-gone button", "a gone note's words": ".note.is-gone q" });
		await goneUndo.click();
		await memoryPanel(page).locator(`.note[data-note="${goneId}"]:not(.is-gone)`).waitFor({ timeout: 10_000 });
		// The last note's menu opens where it can be seen, all of it.
		const last = memoryPanel(page).locator(".note[data-note]").last();
		const lastNote = await openNote(page, (await last.locator(".memory-entry-text").innerText()).trim());
		await lastNote.locator(".note-more > button").click();
		const menu = lastNote.getByRole("menu");
		await menu.waitFor({ timeout: 5_000 });
		const [menuBottom, shownBottom] = await menu.evaluate((element): [number, number] => [element.getBoundingClientRect().bottom, Math.min(window.innerHeight, element.closest(".memory-panel-body")!.getBoundingClientRect().bottom)]);
		if (menuBottom > shownBottom - 11.5) problems.push(`${where}: the last note's menu ends ${Math.round(shownBottom - menuBottom)} px above the panel's edge, not 12`);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		// The question before a note is deleted for good.
		await openArchive(page);
		await archiveFold(page).locator(".note").first().hover();
		await archiveFold(page).getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).first().click();
		await archiveFold(page).locator(".note-sure").waitFor({ timeout: 5_000 });
		problems.push(...await runsOut(page, `${where}, the question before a delete`));
		await reach("the question before a delete", ".note-sure button");
		await atLeast(4.5, { "the question before a delete": ".note-sure > span", "its Delete": ".note-sure .rs-btn-danger", "an archived note's words": ".note-archive-fold .memory-entry-text" });
		const order = (await archiveFold(page).locator(".note-sure button").allInnerTexts()).map((text) => text.trim());
		if (order[0] !== "Keep it") problems.push(`${where}: the question's answers are ${JSON.stringify(order)}, not Keep it first`);
		await page.keyboard.press("Escape");
		await toView(page, "history");
		await changeRows(page).first().waitFor({ timeout: 10_000 });
		await memoryPanel(page).locator(".memory-change-undone").first().waitFor({ timeout: 10_000 });
		problems.push(...await runsOut(page, `${where}, the history`));
		// Scrolled to its end, the history keeps its name and its search on top.
		await scroll("end");
		if (!(await onTop(memoryPanel(page).getByRole("button", { name: "Search", exact: true })))) problems.push(`${where}: scrolled, the history's search is gone from its head`);
		await scroll("top");
		// An undone change's words are in the grey of its card's time, so they never read as the note's wording now.
		const [undoneWords, liveWords, lineColour] = await memoryPanel(page).evaluate((panel) => {
			const undone = panel.querySelector(".memory-change-undone")!.closest(".memory-change")!;
			const live = [...panel.querySelectorAll(".memory-change")].find((row) => !row.querySelector(".memory-change-undone"))!;
			return [getComputedStyle(undone.querySelector(".memory-change-words")!).color, getComputedStyle(live.querySelector(".memory-change-words")!).color, getComputedStyle(undone.closest(".memory-change-group")!.querySelector("header time")!).color];
		});
		if (undoneWords !== lineColour || undoneWords === liveWords) problems.push(`${where}: an undone change's words are ${undoneWords}, a live one's ${liveWords}, its card's time ${lineColour}`);
		await atLeast(4.5, { "an undone change's words": ".memory-change-undone-row .memory-change-words", "a change's words": ".memory-change:not(.memory-change-undone-row) .memory-change-words", "a card's head": ".memory-change-group > header", "a day's head": ".memory-change-day", "Undone": ".memory-change-undone" });
		// On a phone a change's Undo or Redo answers a finger over 44 px of height.
		await reach("the history", ".memory-change-acts .rs-text-btn");
		const changesSearch = await searchBox(page, "history");
		const [changesHeight, changesSize] = await field(changesSearch);
		// It stands in the head, as tall as the buttons there.
		if (changesHeight !== (onPhone ? height : 32) || changesSize !== size) problems.push(`${where}: the history's search ${changesHeight} tall at ${changesSize}, the notes' ${height} at ${size}`);
		await placeholder(changesSearch);
		await page.keyboard.press("Escape");
		// A refused Undo's line under its change.
		await page.route(/\/memory\/undo$/, (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "This note changed again since.", code: "memory_undo_changed_since", details: { laterAt: new Date().toISOString() } }) }));
		await changeRows(page).filter({ has: page.getByRole("button", { name: /^Undo: / }) }).first().hover();
		await memoryPanel(page).getByRole("button", { name: /^Undo: / }).first().click();
		await memoryPanel(page).locator(".memory-history-line-problem").waitFor({ timeout: 10_000 });
		problems.push(...await runsOut(page, `${where}, a refused Undo`));
		// The refusal is its change's own line: inside the row, and in view.
		problems.push(...(await memoryPanel(page).locator(".memory-history-line-problem").evaluate((line) => {
			const out: string[] = [];
			const row = line.closest(".memory-change");
			const box = line.getBoundingClientRect();
			if (!row || box.bottom > row.getBoundingClientRect().bottom + 0.5) out.push("the refused Undo's line is not inside its change");
			if (box.bottom > Math.min(window.innerHeight, line.closest(".memory-panel-body")!.getBoundingClientRect().bottom) + 0.5) out.push("the refused Undo's line runs past what shows");
			return out;
		})).map((line) => `${where}: ${line}`));
		await atLeast(4.5, { "a refused Undo's line": ".memory-history-line-problem" });
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await closeContext(page.context());
	}
	console.log(`  ..  ${measured.join("; ")}`);
	assert(problems.length === 0, `the tab's look:\n${problems.join("\n")}`);
	ok("the tab's look at 1440 and 390, light and dark, with long words: nothing runs out in the notes, a search with no match, the line that adds, an open note, its topics, the question before a delete, the history or a refused Undo; the words at 4.5:1 and the marks at 3:1; the searches 32 tall, 44 at 16 px on a phone; a finger reaches 44 px of each control there");
}

async function checkPhone(browser: Browser): Promise<void> {
	const page = await newPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	await enter(page, NOTES_ROOM);
	await openPanel(page);
	await toMemory(page);
	await noteRow(page, SIGN).waitFor({ timeout: 10_000 });
	await waitUntil(async () => {
		const box = await memoryPanel(page).boundingBox();
		return box !== null && Math.round(box.x) === 0 && Math.round(box.width) === 390 && Math.round(box.y + box.height) === 844;
	}, "the Memory tab covers the chat to the screen's edges, as the files do");
	await toTab(page, "files");
	const files = await filesPanel(page).boundingBox();
	const memoryBox = { x: 0, width: 390, bottom: 844 };
	assert(files !== null && Math.round(files.x) === memoryBox.x && Math.round(files.width) === memoryBox.width && Math.round(files.y + files.height) === memoryBox.bottom, `the files cover the chat the same way: ${JSON.stringify(files)}`);
	await toTab(page, "memory");
	await closeContext(page.context());
	ok("on a phone the Memory tab covers the chat as the files do");
}

/** A room of open items archived from their open row, each with its way back, and one ticked off beside them. */
const ITEMS_ROOM = "Items Put Away";
const ITEM_AT_ONCE = "Order more pallet wrap.";
const ITEM_UNDONE = "Book the forklift service.";
const ITEM_UNDONE_WORDS = "Book the forklift service for March.";
const ITEM_UNDONE_LATE = "Renew the cold room permit.";
const ITEM_UNDONE_LATE_WORDS = "Renew the cold room permit by June.";
const ITEM_REFUSED = "Replace the dock light.";
const ITEM_REFUSED_WHY = "The room is answering. Try again when it's done.";
const ITEM_TICKED = "Check the fire extinguishers.";
const ITEM_UNDONE_REFUSED = "Mop the cold room floor.";

const itemRow = (page: Page, itemId: string) => memoryPanel(page).locator(`.note[data-note="${itemId}"]`);
/** What an archived row says while it leaves: its line, and whether Undo is there. */
async function leavingLine(row: Locator): Promise<{ line: string; undo: number }> {
	return { line: await row.locator(":scope > span").evaluate((span) => (span.firstChild?.textContent ?? "").trim()), undo: await row.getByRole("button", { name: "Undo", exact: true }).count() };
}

/**
 * An open item archived from its open row: at once its row says so, with Undo and the keyboard on it, before the
 * server answers; "Archived" on the answer; and it leaves when an archived note's row does.
 */
async function checkItemArchivedAtOnce(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_AT_ONCE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, itemId, true);
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, ITEM_AT_ONCE);
	// Taken in the page: the press, the first change of its row to the archived line with Undo, and the row leaving.
	await page.evaluate((id) => {
		const seen = globalThis as unknown as { pressedAt?: number; shownAt?: number; leftAt?: number };
		const rowNow = () => document.querySelector(`.memory-panel .note[data-note="${CSS.escape(id)}"]`);
		document.addEventListener("click", (event) => { if ((event.target as Element).closest?.("button")?.textContent === "Forget") seen.pressedAt = performance.now(); }, true);
		new MutationObserver(() => {
			const now = rowNow();
			if (seen.shownAt === undefined && now?.classList.contains("is-gone") && [...now.querySelectorAll("button")].some((button) => button.textContent === "Undo")) seen.shownAt = performance.now();
			if (seen.shownAt !== undefined && seen.leftAt === undefined && !now) seen.leftAt = performance.now();
		}).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
	}, itemId);
	const times = () => page.evaluate(() => {
		const { pressedAt, shownAt, leftAt } = globalThis as unknown as { pressedAt?: number; shownAt?: number; leftAt?: number };
		return { pressedAt, shownAt, leftAt };
	});
	await rowAction(row, "Forget");
	await waitUntil(() => first.held(), "the archive is done and its answer held", 10_000);
	await waitUntil(async () => (await times()).shownAt !== undefined, "the item's row says it is archived, with Undo, before the server's answer", 5_000);
	const pressed = await times();
	assert(pressed.shownAt! - pressed.pressedAt! < 100, `the archived line shows within 100 ms of the press, took ${Math.round(pressed.shownAt! - pressed.pressedAt!)} ms`);
	const before = await leavingLine(row);
	assert(before.line === "Saving…" && before.undo === 1 && await row.locator(".note-words, .memory-note-tick").count() === 0, `before the answer the row says Saving… with Undo, as a note's does, got ${JSON.stringify(before)} in ${JSON.stringify(await row.innerText())}`);
	await waitUntil(async () => page.evaluate((id) => {
		const focused = document.activeElement;
		return focused?.textContent === "Undo" && focused.closest(".note.is-gone")?.getAttribute("data-note") === id;
	}, itemId), "after the press the keyboard is on Undo", 5_000);
	first.release();
	await waitUntil(async () => (await leavingLine(row)).line === "Forgotten", "on the answer the row says Forgotten", 10_000);
	assert((await leavingLine(row)).undo === 1, "on the answer Undo is still there");
	await page.mouse.move(5, 5);
	await waitUntil(async () => (await times()).leftAt !== undefined, "the archived item's row leaves", 20_000);
	const left = await times();
	assert(left.leftAt! - left.pressedAt! > 9_500 && left.leftAt! - left.pressedAt! < 14_000, `the row leaves when a forgotten note's does, ten seconds after the press, took ${Math.round(left.leftAt! - left.pressedAt!)} ms`);
	assert(await storedNote(roomId, itemId) === undefined && await archivedHas(ITEMS_ROOM, ITEM_AT_ONCE), "the item is archived on the server");
	await closeContext(page.context());
	ok("an open item archived from its open row says so at once with Undo, the keyboard on it, Archived on the answer, and leaves when a note's row does");
}

/** The item's row back as an open item with these words, and the server's copy the same. */
async function itemBackOpen(page: Page, roomId: string, itemId: string, words: string): Promise<void> {
	const row = itemRow(page, itemId);
	await waitUntil(async () => await row.locator(".note-words").filter({ hasText: words }).count() === 1 && await row.locator(".note-state", { hasText: "Saving" }).count() === 0, "the item is back with her words, saved", 10_000);
	assert(await row.getByRole("button", { name: "Done", exact: true }).count() === 1 && !(await row.getAttribute("class"))!.includes("is-done"), `the item is back open, with its tick, got ${JSON.stringify(await row.getAttribute("class"))}`);
	const stored = await storedNote(roomId, itemId);
	assert(stored?.text === words && stored.status === "open", `the server has the item back open with her words, got ${JSON.stringify(stored)}`);
}

/** An open item given new words and archived, then Undo before the server's answer: the words went with the archive, and it is back open with them. */
async function checkItemUndoBeforeAnswer(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_UNDONE);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, itemId, true);
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, ITEM_UNDONE);
	await typed(row).fill(ITEM_UNDONE_WORDS);
	await rowAction(row, "Forget");
	await waitUntil(() => first.held(), "the archive is done and its answer held", 10_000);
	assert(await archivedHas(ITEMS_ROOM, ITEM_UNDONE_WORDS), "the words typed and not yet saved went with the archive");
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	await releaseAndSettle(page, row, first);
	await itemBackOpen(page, roomId, itemId, ITEM_UNDONE_WORDS);
	await closeContext(page.context());
	ok("an open item given new words, archived and brought back with Undo before the server's answer is back open with her words");
}

/** As above, Undo pressed once the row says Archived. */
async function checkItemUndoAfterAnswer(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_UNDONE_LATE);
	const page = await newPage(browser);
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, ITEM_UNDONE_LATE);
	await typed(row).fill(ITEM_UNDONE_LATE_WORDS);
	await rowAction(row, "Forget");
	await waitUntil(async () => (await leavingLine(row)).line === "Forgotten", "on the answer the row says Forgotten", 10_000);
	assert(await archivedHas(ITEMS_ROOM, ITEM_UNDONE_LATE_WORDS), "the words typed and not yet saved went with the archive");
	const restored = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/memory/archive/${itemId}/restore`), { timeout: 10_000 });
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	assert((await restored).ok(), "the item is brought back");
	await itemBackOpen(page, roomId, itemId, ITEM_UNDONE_LATE_WORDS);
	await closeContext(page.context());
	ok("an open item given new words, archived and brought back with Undo after the server's answer is back open with her words");
}

/** An open item whose archive is refused: its row is back as it was, with why. */
async function checkItemArchiveRefused(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_REFUSED);
	const page = await newPage(browser);
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${itemId}`), async (route) => {
		if (route.request().method() !== "DELETE") return route.fallback();
		await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: ITEM_REFUSED_WHY, code: "busy" }) });
	});
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, ITEM_REFUSED);
	await rowAction(row, "Forget");
	await waitUntil(async () => await row.locator(".note-problem").count() === 1, "the refused archive says why on the row", 10_000);
	assert((await row.locator(".note-problem").innerText()).trim() === ITEM_REFUSED_WHY, `the row says why, got ${JSON.stringify(await row.locator(".note-problem").innerText())}`);
	assert(!(await row.getAttribute("class"))!.includes("is-gone") && await row.getByRole("button", { name: "Undo", exact: true }).count() === 0, "the row is back as it was, with no Undo");
	await itemBackOpen(page, roomId, itemId, ITEM_REFUSED);
	await closeContext(page.context());
	ok("an open item whose archive is refused is back as it was, with why");
}

/**
 * An open item archived and Undo pressed while the archive is on its way, then the archive refused: nothing was
 * archived, so the item stays among the notes, open, on screen as on the server.
 */
async function checkItemUndoThenArchiveRefused(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_UNDONE_REFUSED);
	const page = await newPage(browser);
	let held: Route | null = null;
	await page.route((url) => url.pathname.endsWith(`/memory/entries/${itemId}`), async (route) => {
		if (route.request().method() !== "DELETE") return route.fallback();
		held = route;
	});
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = await openNote(page, ITEM_UNDONE_REFUSED);
	await rowAction(row, "Forget");
	await waitUntil(() => held !== null, "the archive is on its way", 10_000);
	await row.getByRole("button", { name: "Undo", exact: true }).click();
	let restores = 0;
	page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname.endsWith(`/memory/archive/${itemId}/restore`)) restores += 1; });
	let refused = false;
	// The read the page makes once the archive's refusal is in, and the read after the Undo, which settles it on screen.
	const settled = page.waitForResponse((response) => refused && isNotesRead(response, roomId), { timeout: 10_000 });
	const refusal = page.waitForResponse((response) => response.request().method() === "DELETE" && new URL(response.url()).pathname.endsWith(`/memory/entries/${itemId}`), { timeout: 10_000 }).then(() => { refused = true; });
	await held!.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: ITEM_REFUSED_WHY, code: "busy" }) });
	await refusal;
	await settled;
	await settled.then(() => page.waitForResponse((response) => isNotesRead(response, roomId), { timeout: 10_000 }));
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	assert(await itemRow(page, itemId).count() === 1, "once the refusal and the Undo have settled, the item is still on screen");
	assert(restores === 0, `with nothing archived, nothing is brought back, got ${restores} restores`);
	assert((await itemRow(page, itemId).locator(".note-problem").innerText()).trim() === ITEM_REFUSED_WHY, `the row says why the archive was refused, got ${JSON.stringify(await itemRow(page, itemId).innerText())}`);
	await itemBackOpen(page, roomId, itemId, ITEM_UNDONE_REFUSED);
	await closeContext(page.context());
	ok("an open item archived and brought back with Undo while the archive was on its way, the archive then refused: it stays among the notes, open");
}

/** An item ticked off: its row stays as it shows today, ticked, with no archived line, before the server's answer and after it. */
async function checkTickedItemRowUnchanged(browser: Browser, roomId: string): Promise<void> {
	const itemId = await seedNote(roomId, "item", ITEM_TICKED);
	const page = await newPage(browser);
	const first = await holdFirstChange(page, itemId);
	await enter(page, ITEMS_ROOM);
	await openPanel(page);
	await toMemory(page);
	const row = itemRow(page, itemId);
	await row.getByRole("button", { name: "Done", exact: true }).click();
	await waitUntil(() => first.held(), "the tick is on its way", 10_000);
	const shows = async () => ({ ticked: (await row.getAttribute("class"))!.split(" ").sort().join(" "), tick: await row.getByRole("button", { name: "Not done", exact: true }).count(), words: (await row.locator(".note-words").innerText()).trim(), undo: await row.getByRole("button", { name: "Undo", exact: true }).count() });
	const ticked = { ticked: "is-done is-item is-row note", tick: 1, words: ITEM_TICKED, undo: 1 };
	const before = await shows();
	assert(JSON.stringify(before) === JSON.stringify(ticked), `before the answer the ticked item's row is as today, got ${JSON.stringify(before)}`);
	const answered = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/memory/entries/${itemId}`), { timeout: 10_000 });
	first.release();
	assert((await answered).ok() && (await storedNote(roomId, itemId))?.status === "done", "the server has the item ticked off");
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	const after = await shows();
	assert(JSON.stringify(after) === JSON.stringify(ticked), `on the answer the ticked item's row is the same, its Undo still beside it, got ${JSON.stringify(after)}`);
	await closeContext(page.context());
	ok("an item ticked off keeps its ticked row, with no archived line, before the server's answer and after it, when Undo stands beside it");
}

let failure: unknown;
try {
	await startRoomStateServer();
	const notes = await openRoom(NOTES_ROOM);
	await emptyNotes((await openRoom(EMPTY_ROOM)).roomId);
	// One note of its is in the archive from the start.
	await addNote(notes.roomId, "Prices", ARCHIVED);
	await emptyNotes(notes.roomId, ARCHIVED);
	await addNote(notes.roomId, "Prices", COLD);
	await addNote(notes.roomId, "Prices", ORDER);
	await addNote(notes.roomId, "Sign-off", SIGN);
	const many = await openRoom(MANY_ROOM);
	await emptyNotes(many.roomId);
	await addNote(many.roomId, "Prices", COLD);
	await addNote(many.roomId, "Prices", ORDER);
	for (let n = 1; n <= 12; n++) await addNote(many.roomId, "Shelves", `Shelf ${n} holds spare cables.`);
	// Her own note through the route, then the room's notes and her kept one written into its memory ahead of it.
	const whose = await openRoom(WHOSE_ROOM);
	await emptyNotes(whose.roomId);
	await addNote(whose.roomId, "Suppliers", HER_NOTE);
	const memoryFile = path.join(agentsRoot, whose.roomId, "L1b", "current.md");
	const written = fs.readFileSync(memoryFile, "utf-8");
	const suppliers = /^### Suppliers\n\n/m.exec(written);
	assert(suppliers, "the room's memory has the Suppliers topic");
	const theirs = [
		// Set beside the pin from before, as a learn sets a newer fact that says otherwise than a pinned note.
		["<!-- e: id=m-0901 kind=fact saved=2026-09-01 learned=2026-09-01 origin=chat disagrees=m-0902 -->", `- ${READ_NOTE}`],
		["<!-- e: id=m-0902 kind=fact saved=2026-09-01 learned=2026-09-01 origin=chat pinned=true -->", `- ${OLD_PIN}`],
		["<!-- e: id=m-0903 kind=fact saved=2026-09-01 -->", `- ${OLD_NOTE}`],
		["<!-- e: id=m-0904 kind=fact saved=2026-09-02 learned=2026-09-02 origin=email source=Nordwind pinned=true pinnedOn=2026-09-03 -->", `- ${KEPT_NOTE}`],
	].map((lines) => `${lines.join("\n")}\n\n`).join("");
	const at = suppliers.index + suppliers[0].length;
	fs.writeFileSync(memoryFile, `${written.slice(0, at)}${theirs}${written.slice(at)}`.replace(/<!-- entries: next=\d+ -->/, "<!-- entries: next=950 -->"), "utf-8");
	// Notes from before show only once the room's older memory was updated (memory-summaries-to-notes.ts): this room was.
	fs.mkdirSync(path.join(agentsRoot, whose.roomId, "runtime"), { recursive: true });
	fs.writeFileSync(path.join(agentsRoot, whose.roomId, "runtime", "summaries-to-notes.json"), `${JSON.stringify({ schemaVersion: 2, done: true })}\n`);
	// A room of long words, a note in parts and more notes than fit, one of them added and then undone.
	const long = await openRoom(LONG_ROOM);
	await emptyNotes(long.roomId);
	await addNote(long.roomId, LONG_TOPIC, LONG_NOTE);
	await addNote(long.roomId, "Prices", PARTS_NOTE);
	for (let n = 1; n <= 12; n++) await addNote(long.roomId, "General", `Delivery window ${n} opens at ${6 + n}:00 on weekdays.`);
	const history = await requestJson(`/api/persistent-agents/${long.roomId}/memory/history?filter=all`);
	const added = (history.body.history as Array<{ saveId: string; changes?: Array<{ change: string; note: string | null; after?: string }> }>).flatMap((event) => (event.changes ?? []).map((change) => ({ saveId: event.saveId, ...change }))).find((change) => change.after?.includes("Delivery window 1 opens"));
	assert(added?.note, "the note to undo is in Changes");
	const undone = await requestJson(`/api/persistent-agents/${long.roomId}/memory/undo`, { method: "POST", body: JSON.stringify({ saveId: added.saveId, note: added.note, requestId: "look-undo" }) });
	assert(undone.status === 200, `undoing an add: ${undone.status} ${JSON.stringify(undone.body)}`);
	// A room with one note, to answer in; and another.
	const busy = await openRoom(BUSY_ROOM);
	await emptyNotes(busy.roomId);
	await addNote(busy.roomId, "Deliveries", BUSY_NOTE);
	const calm = await openRoom(CALM_ROOM);
	await emptyNotes(calm.roomId);
	await addNote(calm.roomId, "Deliveries", CALM_NOTE);
	// A room with one note, and one more in the archive.
	const late = await openRoom(LATE_ROOM);
	await emptyNotes(late.roomId);
	await addNote(late.roomId, "Pallets", LATE_ARCHIVED);
	await emptyNotes(late.roomId);
	await addNote(late.roomId, "Equipment", LATE_KEPT);
	const heldRead = await openRoom(HELD_ROOM);
	await emptyNotes(heldRead.roomId);
	await addNote(heldRead.roomId, "Dock", HELD_FIRST);
	await addNote(heldRead.roomId, "Keys", HELD_OTHER);
	await addNote(heldRead.roomId, "Alarms", HELD_KEPT);
	await emptyNotes(heldRead.roomId);
	const older = await openRoom(OLDER_ROOM);
	await emptyNotes(older.roomId);
	await addNote(older.roomId, "Gates", OLDER_NOW);
	const olderId = ((await requestJson(`/api/persistent-agents/${older.roomId}/memory/entries`)).body.topics as Array<{ entries: Array<{ id: string; text: string }> }>).flatMap((topic) => topic.entries).find((entry) => entry.text === OLDER_NOW)?.id;
	assert(olderId, "the note with an older text is among the notes");
	await emptyNotes(older.roomId);
	(await import("../src/memory-entries-store.js")).appendArchive(older.roomId, [{ entry: { id: `${olderId}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: OLDER_THEN }, why: "superseded", topic: "Gates", section: "Deep Memory" }]);
	const olderValues = await openRoom(OLDER_VALUES_ROOM);
	await emptyNotes(olderValues.roomId);
	await addNote(olderValues.roomId, "Dock", OLDER_VALUE_ARCHIVED);
	await emptyNotes(olderValues.roomId);
	await addNote(olderValues.roomId, "Dock", OLDER_VALUE_NOTE);
	(await import("../src/memory-entries-store.js")).appendArchive(olderValues.roomId, [OLDER_VALUE_FIRST, OLDER_VALUE_SECOND].map((text, i) => ({ entry: { id: `m-095${i}`, kind: "fact" as const, saved: "2026-10-02", pinned: false, learned: "2026-06-01", text }, why: "history" as const, until: "2026-10-01", topic: "Dock", section: "Deep Memory" as const, archived: "2026-10-02" })));
	const stale = await openRoom(STALE_ROOM);
	await emptyNotes(stale.roomId);
	await addNote(stale.roomId, "Yard", STALE_NOTE);
	(await import("../src/memory-entries-store.js")).appendArchive(stale.roomId, [STALE_GONE, STALE_KEPT].map((text, i) => ({ entry: { id: `m-096${i}`, kind: "fact" as const, saved: "2026-10-02", pinned: false, learned: "2026-06-01", text }, why: "history" as const, until: "2026-10-01", topic: "Yard", section: "Deep Memory" as const, archived: "2026-10-02" })));
	await seedFiledTwice(FILED_TWICE_ROOM);
	const filedMeanwhile = await seedFiledTwice(FILED_MEANWHILE_ROOM, FILED_ARCHIVED_ELSEWHERE);
	const filedAllMeanwhile = await seedFiledTwice(FILED_ALL_MEANWHILE_ROOM, FILED_ARCHIVED_ELSEWHERE);
	const drafting = await openRoom(DRAFT_ROOM);
	await emptyNotes(drafting.roomId);
	await addNote(drafting.roomId, "Gate", DRAFT_A);
	await addNote(drafting.roomId, "Visitors", DRAFT_B);
	const forgetting = await openRoom(FORGET_ROOM);
	await emptyNotes(forgetting.roomId);
	await addNote(forgetting.roomId, "Gate", FORGOTTEN);
	await addNote(forgetting.roomId, "Visitors", FORGET_STAYS);
	const ticks = await openRoom(TICKS_ROOM);
	await emptyNotes(ticks.roomId);
	const laterId = await seedNote(ticks.roomId, "fact", LATER_NOTE);
	const budgetRoom = await openRoom(BUDGET_ROOM);
	await emptyNotes(budgetRoom.roomId);
	await addNote(budgetRoom.roomId, "Yard", "The yard opens at seven.");
	await addNote(budgetRoom.roomId, "Yard", "The yard closes at five.");
	const tooLong = await openRoom(TOO_LONG_ROOM);
	await emptyNotes(tooLong.roomId);
	await addNote(tooLong.roomId, "Doors", TOO_LONG_NOTE);
	await addNote(tooLong.roomId, "Doors", TOO_LONG_OTHER);
	const itemsPutAway = await openRoom(ITEMS_ROOM);
	await emptyNotes(itemsPutAway.roomId);
	const browser = withPanelClosed(await chromium.launch());
	try {
		await checkOrder(browser);
		for (const row of [checkStrip, checkNotes, checkKeyboard, checkActions, checkViewOnlyDevice, checkLookOnlyFromAllRooms, checkMember, checkPhone, checkLook]) await row(browser);
		await checkNotesHeader(browser);
		await checkNothingMoves(browser, calm.roomId);
		await checkOpenForms(browser, calm.roomId);
		await checkAddLineThroughSearch(browser);
		await checkAddLineAfterHistory(browser, calm.roomId);
		await checkChangedAddAfterLateFirst(browser, calm.roomId);
		await checkSavedWhileAnswering(browser, busy.roomId);
		await checkDeleteWhileAnswering(browser, busy.roomId);
		await checkUndoInPlace(browser);
		await checkTickWithNewWords(browser, ticks.roomId);
		await checkTickAnswersOutOfOrder(browser, ticks.roomId, laterId);
		await checkTickAnswerAfterNewerWords(browser, ticks.roomId, laterId);
		await checkSavesKeepOrder(browser, ticks.roomId, laterId);
		await checkUndoBeforeArchiveAnswer(browser, ticks.roomId, laterId);
		await checkUndoRefusedAfterDelete(browser, ticks.roomId);
		await checkOrderAfterHistory(browser, ticks.roomId, laterId);
		await checkFirstWordsBackAfterHistory(browser, ticks.roomId, laterId);
		await checkFirstWordsBackAfterTabSwitch(browser, ticks.roomId, laterId);
		await checkHistoryUndoWhileWordsHeld(browser, ticks.roomId);
		await checkTwoWindowsOneNote(browser, ticks.roomId);
		await checkUndoAfterArchiveOverRefusedWords(browser, ticks.roomId);
		await checkEscapeWhileWordsHeld(browser, ticks.roomId);
		await checkArchiveAfterRefusedWords(browser, ticks.roomId);
		await checkTickAfterRefusedWords(browser, ticks.roomId);
		await checkWordsKeptAcrossHistory(browser, ticks.roomId);
		await checkWordsKeptAcrossPanelClose(browser, ticks.roomId);
		await checkRefusedOverChangedNote(browser, ticks.roomId);
		await checkRefusedOverGoneNote(browser, ticks.roomId);
		await checkOpenWordsKeptWhenArchivedElsewhere(browser, ticks.roomId);
		await checkBudgetFollowsNotes(browser, budgetRoom.roomId);
		await checkLateRead(browser);
		await checkDeleteReadHeld(browser, heldRead.roomId);
		await checkDeleteTakesOlderText(browser);
		await checkDeleteFiledTwice(browser);
		await checkOlderValuesListed(browser, olderValues.roomId);
		await checkFailedReadHidesDeleted(browser, stale.roomId);
		await checkDeleteKeepsItsQuestion(browser, filedMeanwhile, filedAllMeanwhile);
		await checkDraftsKept(browser, drafting.roomId);
		await checkForgottenStaysGone(browser);
		await checkTickHeldAcrossForget(browser, forgetting.roomId);
		await checkUndoAnswerAfterForget(browser, forgetting.roomId);
		await checkTooLongKept(browser, tooLong.roomId);
		await checkOlderSaveKeepsNewerWords(browser, ticks.roomId);
		await checkItemArchivedAtOnce(browser, itemsPutAway.roomId);
		await checkItemUndoBeforeAnswer(browser, itemsPutAway.roomId);
		await checkItemUndoAfterAnswer(browser, itemsPutAway.roomId);
		await checkItemArchiveRefused(browser, itemsPutAway.roomId);
		await checkTickedItemRowUnchanged(browser, itemsPutAway.roomId);
		await checkItemUndoThenArchiveRefused(browser, itemsPutAway.roomId);
	} finally {
		await closeBrowser(browser);
	}
	console.log("memory tab ui smoke passed");
} catch (error) {
	failure = error;
	throw error;
} finally {
	await stopRoomStateServer(failure);
}
