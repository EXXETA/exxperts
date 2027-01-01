// Changes in the room's Memory tab, driven as a person does, with the server's answers held or lost on purpose:
// - an Undo on a change reached through "Show older changes" keeps the older changes shown, and its answer under it;
// - an older page that comes back after the list was read again is dropped, so no change is skipped;
// - an Undo whose answer was lost is sent again with the same click's id, and the answer it gives is the one shown;
// - an Undo on the last change of a list that ends on a page's end keeps that change shown;
// - a list read again after an Undo, answering after a newer reading (a search), is dropped;
// - an Undo refused because the note changed since names that later change by its day and time;
// - a lost Undo is not sent again once the panel it was clicked in is closed, nor when it is lost after that;
// - an undone change reads "Undone" with Put back, which sends the undo's own row through the same undo route;
// - the search is asked of the server, so a match on a page not yet loaded is found, and each empty list says why;
// - each of the fifteen kinds of change has its line, newest first under day heads;
// - a member of the shared room, and a device let in to look only, read the changes with no Undo on them;
// - a Delete for good in Archived notes shows in Changes at once, with no words;
// - a note forgotten from another device leaves the open Notes, and the open Changes shows the Forget, unasked;
// - a Forget that took a repeat too, as an older History row shows it, counts both in Changes, naming none of them.
// Changes and Undo are answered by the smoke (45 saves over two pages, as the server pages them, and as the server
// reads them for Changes: an undo's own save left out, an undone change with its Put back); the rest of the page is the
// real server's, and the Delete and Forget rows read the real server's Changes in a room of their own.
import fs from "node:fs";
import { chromium, type Browser, type Page, type Route } from "playwright";
import { assert, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeRoomPanel, openAppHome, openRoomPanel, withPanelClosed } from "./smoke-open-app.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { changeWords, noteRow, searchBox, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { archiveDeleteCopy, archiveDeleteWords, CHANGES_EMPTY_SENTENCE, changesNoMatchSentence, FORGOTTEN_NOTE_HISTORY_LINE, forgottenHistoryLine, HISTORY_OLDER_LABEL } from "../../web-ui/src/memory-surface-copy.js";
import { SAVE_ANSWER_RETRY_MS } from "../../web-ui/src/memory-save-answer.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory history ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const ROOM = "History Room";
const PAGE_SIZE = 40;
const DAY = 86_400_000;

// --- the room's history, as the server would page it for Changes ----------------------------

interface Change { change: string; note: string | null; before?: string; after?: string; topic?: string; fromTopic?: string; undone?: true; redo?: { saveId: string; note: string } }
interface SaveEvent { ts: number; kind: string; saveId: string; operation?: string; topic?: string; sessions?: number; changes: Change[] }

/** Save n of 45, newest first: one note changed, n days ago. */
const save = (n: number, now: number): SaveEvent => ({ ts: now - n * DAY, kind: "learn", saveId: `s${n}`, sessions: n, changes: [{ change: "changed", note: `m-${n}`, before: `- Note ${n} old.`, after: `- Note ${n} new.`, topic: "General" }] });

/** A history the smoke answers from: pages of 40 by the last save shown, the filter and the words applied as the server applies them. */
function historyOf(count = 45) {
	const now = Date.now();
	const all: SaveEvent[] = Array.from({ length: count }, (_, i) => save(i + 1, now));
	let undos = 0;
	const removed = (change: Change) => change.change === "archived" || change.change === "deleted" || (change.change === "added" && change.undone === true);
	return {
		all,
		pageOf(url: URL) {
			const before = url.searchParams.get("before");
			const filter = url.searchParams.get("filter");
			const q = (url.searchParams.get("q") ?? "").toLowerCase();
			assert(filter === "all" || filter === "removed", `Changes always names its filter, got ${JSON.stringify(filter)}`);
			const kept = all
				.map((event) => ({ ...event, changes: event.changes.filter((change) => (filter === "all" || removed(change)) && (!q || [change.before, change.after, change.topic].some((words) => words?.toLowerCase().includes(q)))) }))
				.filter((event) => event.changes.length > 0);
			const from = before ? kept.slice(kept.findIndex((event) => event.saveId === before) + 1) : kept;
			const page = from.slice(0, PAGE_SIZE);
			return { history: page, ...(from.length > page.length ? { next: page[page.length - 1].saveId } : {}) };
		},
		/** One row's undo lands: the row marked undone, with the undo's own row as its Redo. The undo's own save is not listed. */
		undo(saveId: string): string {
			const change = all.find((event) => event.saveId === saveId)!.changes[0];
			undos += 1;
			change.undone = true;
			change.redo = { saveId: `u${undos}`, note: change.note ?? "" };
			change.note = null;
			return `u${undos}`;
		},
		/** The undo's own row taken back: the row is in force again. */
		redo(undoId: string): void {
			const change = all.flatMap((event) => event.changes).find((candidate) => candidate.redo?.saveId === undoId)!;
			change.note = change.redo!.note;
			delete change.undone;
			delete change.redo;
		},
	};
}

/** The undo route's answer to one note's Undo: it is undone or refused, so it names no note left as it is. */
function undoAnswer(saveId: string, undoId = `u-${saveId}`) {
	return { agentId: "history-room", undoId, undone: { saveId, kind: "memorize", approvedAt: new Date().toISOString(), note: `m-${saveId.slice(1)}` }, memoryBudget: { budgetTokens: 24000, reviewTargetEstimatedTokens: 100, overBudget: false }, recentContextCount: 0 };
}

const json = (route: Route, body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
const urlOf = (route: Route) => new URL(route.request().url());
const HISTORY = /\/memory\/history(\?|$)/;

/** The page on the room's Memory tab, on Changes, with `answer` set before the page opens. */
async function openChanges(browser: Browser, answer: (page: Page) => Promise<void>, firstRow = true): Promise<Page> {
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
	await answer(page);
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
	// A device that may only look can't go into a room: its door opens the room to read, with its notes behind Memory.
	const looking = page.locator(".look-room");
	await page.locator(".topbar .side-button").or(looking).first().waitFor({ timeout: 15_000 });
	if (await looking.isVisible()) {
		await looking.getByRole("button", { name: "Memory" }).click();
		await page.locator(".memory-panel-alone").waitFor({ timeout: 15_000 });
	} else {
		await openRoomPanel(page, "Files");
		await page.locator(".attachments-browser").first().waitFor({ timeout: 15_000 });
		await toMemory(page);
	}
	await toView(page, "history");
	if (firstRow) await changes(page).locator(".memory-change").first().waitFor({ timeout: 15_000 });
	return page;
}

const changes = (page: Page) => page.locator(".memory-panel .memory-changes");
/** Save n's change row. */
const rowOf = (page: Page, n: number) => changes(page).locator(".memory-change").filter({ has: page.locator(".memory-change-words", { hasText: new RegExp(`^Note ${n} new\\.$`) }) });
const undoOf = (page: Page, n: number) => rowOf(page, n).getByRole("button", { name: /^Undo: / });
const redoOf = (page: Page, n: number) => rowOf(page, n).getByRole("button", { name: /^Put back: / });
const older = (page: Page) => changes(page).getByRole("button", { name: HISTORY_OLDER_LABEL, exact: true });
/** The same button while it reads the next page. */
const olderOrReading = (page: Page) => changes(page).getByRole("button", { name: new RegExp(`^(${HISTORY_OLDER_LABEL}|Reading…)$`) });
const undoneOn = (page: Page, n: number) => rowOf(page, n).locator(".memory-change-undone");

async function checkUndoOnAnOlderPage(browser: Browser): Promise<void> {
	const saves = historyOf();
	const asked: Array<string | null> = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => { asked.push(urlOf(route).searchParams.get("before")); return json(route, saves.pageOf(urlOf(route))); });
		await page.route(/\/memory\/undo$/, (route) => {
			saves.undo("s43");
			return json(route, undoAnswer("s43"));
		});
	});
	await older(page).click();
	await rowOf(page, 45).waitFor({ timeout: 10_000 });
	await undoOf(page, 43).click();
	await undoneOn(page, 43).waitFor({ timeout: 10_000 });
	await waitUntil(async () => asked.filter((before) => before !== null).length === 2, "the list read again with its older page");
	assert(await rowOf(page, 45).isVisible() && await undoneOn(page, 43).count() === 1, "the older changes still shown, the change marked undone");
	await closeContext(page.context());
	console.log("  ok  an Undo on a change reached through Show older changes keeps the older changes shown, and marks that change undone");
}

async function checkStaleOlderPageDropped(browser: Browser): Promise<void> {
	const saves = historyOf();
	const held: { release?: () => void } = {};
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, async (route) => {
			const answer = saves.pageOf(urlOf(route));
			// The first older page is held until the list has been read again after an Undo: it answers for the old list.
			if (urlOf(route).searchParams.get("before") === "s40" && !held.release) await new Promise<void>((resolve) => { held.release = resolve; });
			return json(route, answer);
		});
		await page.route(/\/memory\/undo$/, (route) => { saves.undo("s1"); return json(route, undoAnswer("s1")); });
	});
	await older(page).click();
	await waitUntil(async () => held.release !== undefined, "the older page asked for");
	await undoOf(page, 1).click();
	await undoneOn(page, 1).waitFor({ timeout: 10_000 });
	held.release!();
	// The held page answered: Show older changes is offered again, or (had it been taken) gone with nothing older.
	await waitUntil(async () => (await olderOrReading(page).count()) === 0 || (await older(page).count() === 1 && await older(page).isEnabled()), "the older page's answer handled");
	if (await older(page).count()) await older(page).click();
	await waitUntil(async () => (await older(page).count()) === 0 && await rowOf(page, 45).isVisible(), "every page shown");
	const missing: number[] = [];
	for (let n = 1; n <= 45; n++) if ((await rowOf(page, n).count()) !== 1) missing.push(n);
	assert(missing.length === 0, `each change shown once, got none or two for ${missing.join(", ")}`);
	await closeContext(page.context());
	console.log("  ok  an older page that answers after the list was read again is dropped, and every change is still reached, once");
}

async function checkLostUndoSentAgain(browser: Browser): Promise<void> {
	const saves = historyOf();
	const sent: Array<{ requestId: string; saveId: string; note: string }> = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		await page.route(/\/memory\/undo$/, (route) => {
			const body = JSON.parse(route.request().postData() ?? "{}");
			sent.push({ requestId: String(body.requestId ?? ""), saveId: String(body.saveId ?? ""), note: String(body.note ?? "") });
			// The first send never reaches the server; the one sent again does.
			if (sent.length === 1) return route.abort("connectionreset");
			saves.undo("s2");
			return json(route, undoAnswer("s2"));
		});
	});
	await undoOf(page, 2).click();
	await undoneOn(page, 2).waitFor({ timeout: 15_000 });
	assert(sent.length === 2 && sent[0].requestId !== "" && sent[0].requestId === sent[1].requestId && sent.every((one) => one.saveId === "s2" && one.note === "m-2"), `the Undo of that one note sent again with its click's id, got ${JSON.stringify(sent)}`);
	assert(await rowOf(page, 2).locator(".memory-history-line-problem").count() === 0, "no line about the lost answer once it was answered");
	await closeContext(page.context());
	console.log("  ok  an Undo whose answer was lost is sent again with the same id, and the change reads undone");
}

async function checkLostUndoStopsWhenClosed(browser: Browser): Promise<void> {
	const saves = historyOf();
	const sent: string[] = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		// No send reaches the server: the page keeps asking while Changes is open.
		await page.route(/\/memory\/undo$/, (route) => { sent.push(String(JSON.parse(route.request().postData() ?? "{}").requestId ?? "")); return route.abort("connectionreset"); });
	});
	await undoOf(page, 2).click();
	await waitUntil(() => sent.length === 2, "the lost Undo is sent again once at once");
	await closeRoomPanel(page);
	// Past the pause before the next ask: nothing more is sent once the panel is closed.
	await page.waitForTimeout(SAVE_ANSWER_RETRY_MS + 1_500);
	assert(sent.length === 2, `no Undo is sent after the panel closed, got ${sent.length} sends`);
	await closeContext(page.context());
	console.log("  ok  a lost Undo is not sent again once the panel it was clicked in is closed");
}

async function checkLostAfterCloseNotSent(browser: Browser): Promise<void> {
	const saves = historyOf();
	const sent: string[] = [];
	let first: Route | null = null;
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		// The first send is held until the panel is closed, then lost; nothing reaches the server.
		await page.route(/\/memory\/undo$/, (route) => {
			sent.push(String(JSON.parse(route.request().postData() ?? "{}").requestId ?? ""));
			if (!first) { first = route; return; }
			return route.abort("connectionreset");
		});
	});
	await undoOf(page, 2).click();
	await waitUntil(() => first !== null, "the Undo is sent");
	await closeRoomPanel(page);
	await (first as Route | null)!.abort("connectionreset");
	// Past the pause a resend would wait: nothing is sent from the closed panel.
	await page.waitForTimeout(SAVE_ANSWER_RETRY_MS + 1_500);
	assert(sent.length === 1, `an Undo lost after its panel closed is not sent again, got ${sent.length} sends`);
	await closeContext(page.context());
	console.log("  ok  an Undo whose answer is lost after its panel closed is not sent again");
}

async function checkMemberSeesNoUndo(browser: Browser): Promise<void> {
	// A member of the shared room reads every change with no Undo and no Put back; the room's owner beside has them.
	for (const role of ["member", "owner"] as const) {
		const saves = historyOf();
		// One change already undone, so a Redo a member must not get is there to be offered.
		saves.undo("s2");
		const page = await openChanges(browser, async (page) => {
			await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
			// The room list and the room's own status say who the person reading is, as a shared server says it.
			const as = (room: { displayName?: string }) => (room.displayName === ROOM ? { ...room, sharing: { yourRole: role, ownerName: "Room Owner", isNew: false, withOthers: true } } : room);
			await page.route(/\/api\/persistent-agents$/, async (route) => json(route, (await (await route.fetch()).json() as Array<{ displayName?: string }>).map(as)));
			await page.route(/\/api\/persistent-agents\/[^/]+\/status$/, async (route) => json(route, as(await (await route.fetch()).json() as { displayName?: string })));
		});
		await undoneOn(page, 2).waitFor({ timeout: 10_000 });
		const actions = changes(page).getByRole("button", { name: /^(Undo|Put back)/ });
		const undos = await actions.count();
		const redos = await changes(page).getByRole("button", { name: /^Put back/ }).count();
		assert(role === "member" ? undos === 0 : undos > 0 && redos === 1, `the room's ${role} reads the changes with ${undos} Undo and Redo buttons, ${redos} of them Redo`);
		await closeContext(page.context());
	}
	console.log("  ok  a member of the shared room reads the changes with no Undo or Put back on them, and the owner has them");
}

async function checkViewOnlyDeviceSeesNoUndo(browser: Browser): Promise<void> {
	// A device the room's computer lets in to look only has no Undo; a device with full access beside it has them.
	for (const capability of ["read-only", "full"] as const) {
		const saves = historyOf();
		saves.undo("s2");
		const page = await openChanges(browser, async (page) => {
			await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
			await page.route(/\/api\/remote\/client-context$/, (route) => json(route, { remote: true, capability, sharedServer: false }));
		});
		await undoneOn(page, 2).waitFor({ timeout: 10_000 });
		const undos = await changes(page).getByRole("button", { name: /^(Undo|Put back)/ }).count();
		const redos = await changes(page).getByRole("button", { name: /^Put back/ }).count();
		assert(capability === "read-only" ? undos === 0 : undos > 0 && redos === 1, `a ${capability} device ${capability === "read-only" ? "has no Undo or Put back" : "has its Undo and Redo buttons"} in Changes, got ${undos}, ${redos} of them Redo`);
		await closeContext(page.context());
	}
	console.log("  ok  a device that may only look reads the changes with no Undo or Put back, and one with full access has them");
}

async function checkRefusalNamesTheLaterChange(browser: Browser): Promise<void> {
	const saves = historyOf();
	const later = saves.all[0];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		// The server words the day on its own clock; the page names the change by the day and time Changes shows for it.
		await page.route(/\/memory\/undo$/, (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "This note changed again on 1 Jan. Undo that change first.", code: "memory_undo_changed_since", details: { laterAt: new Date(later.ts).toISOString() } }) }));
	});
	await undoOf(page, 3).click();
	const problem = rowOf(page, 3).locator(".memory-history-line-problem");
	await problem.waitFor({ timeout: 15_000 });
	const laterRow = rowOf(page, 1);
	// Its card says when: the day over it, the time in its head.
	const card = laterRow.locator("xpath=ancestor::section[1]");
	const day = (await card.locator("xpath=preceding-sibling::h3[1]").innerText()).trim();
	const time = (await card.locator("header time").innerText()).trim();
	assert(day !== "" && time !== "" && (await problem.innerText()) === `This note changed again on ${day}, ${time}. Undo that change first.`, `the refusal names the later change by the day and time Changes shows (${day}, ${time}), got ${JSON.stringify(await problem.innerText())}`);
	assert(await undoOf(page, 3).count() === 1 && await undoneOn(page, 3).count() === 0, "a refused Undo leaves the change as it was, its Undo still there");
	await closeContext(page.context());
	console.log("  ok  an Undo refused because the note changed since names the later change by the day and time Changes shows for it");
}

async function checkUndoOnAPageEnd(browser: Browser): Promise<void> {
	const saves = historyOf(80);
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		await page.route(/\/memory\/undo$/, (route) => {
			saves.undo("s80");
			return json(route, undoAnswer("s80"));
		});
	});
	await older(page).click();
	await rowOf(page, 80).waitFor({ timeout: 10_000 });
	await undoOf(page, 80).click();
	await waitUntil(async () => (await changes(page).getByText("Undo…", { exact: true }).count()) === 0 && (await undoneOn(page, 80).count()) === 1 && (await changes(page).locator(".memory-change").count()) > 40, "the list read again after the Undo");
	await closeContext(page.context());
	console.log("  ok  an Undo on the last change of a list that ends on a page's end keeps that change shown, marked undone");
}

async function checkStaleReadAgainDropped(browser: Browser): Promise<void> {
	const saves = historyOf();
	const held: { release?: () => void; hold: boolean } = { hold: false };
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, async (route) => {
			const answer = saves.pageOf(urlOf(route));
			// The list read again after the Undo is held, and answers with what was true when it was asked.
			if (held.hold && !held.release) {
				held.hold = false;
				await new Promise<void>((resolve) => { held.release = resolve; });
			}
			return json(route, answer);
		});
		await page.route(/\/memory\/undo$/, (route) => { saves.undo("s3"); held.hold = true; return json(route, undoAnswer("s3")); });
	});
	await undoOf(page, 3).click();
	await waitUntil(async () => held.release !== undefined, "the list read again after the Undo, held");
	// A newer reading: a search that finds nothing.
	await (await searchBox(page, "history")).fill("zebra");
	await changes(page).getByText(changesNoMatchSentence("zebra"), { exact: true }).waitFor({ timeout: 10_000 });
	held.release!();
	await waitUntil(async () => (await changes(page).getByText("Undo…", { exact: true }).count()) === 0, "the Undo's reading of the list handled");
	assert(await changes(page).locator(".memory-change").count() === 0 && await changes(page).getByText(changesNoMatchSentence("zebra"), { exact: true }).isVisible(), "the newer list, the search's, is still shown");
	await closeContext(page.context());
	console.log("  ok  a list read again after an Undo that answers after a newer reading is dropped");
}

async function checkUndoAnsweredAfterASearch(browser: Browser): Promise<void> {
	const saves = historyOf();
	const held: { release?: () => void } = {};
	const asked: string[] = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => { asked.push(urlOf(route).searchParams.get("q") ?? ""); return json(route, saves.pageOf(urlOf(route))); });
		// The Undo's answer is held until the person has searched for something.
		await page.route(/\/memory\/undo$/, async (route) => {
			await new Promise<void>((resolve) => { held.release = resolve; });
			saves.undo("s3");
			return json(route, undoAnswer("s3"));
		});
	});
	await undoOf(page, 3).click();
	await waitUntil(async () => held.release !== undefined, "the Undo sent, its answer held");
	await (await searchBox(page, "history")).fill("zebra");
	await changes(page).getByText(changesNoMatchSentence("zebra"), { exact: true }).waitFor({ timeout: 10_000 });
	const before = asked.length;
	held.release!();
	await waitUntil(async () => (await changes(page).getByText("Undo…", { exact: true }).count()) === 0 && asked.length > before, "the list read again after the Undo answered");
	assert(asked.slice(before).every((words) => words === "zebra"), `the list read again after the Undo asks for the search, the list shown now, got ${JSON.stringify(asked.slice(before))}`);
	assert(await changes(page).locator(".memory-change").count() === 0 && await changes(page).getByText(changesNoMatchSentence("zebra"), { exact: true }).isVisible(), "the search is still what the list shows");
	await closeContext(page.context());
	console.log("  ok  an Undo answered after the person searched reads the search again, never the list they left");
}

async function checkUndoneAndRedo(browser: Browser): Promise<void> {
	const saves = historyOf();
	const sent: Array<{ saveId: string; note: string }> = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => json(route, saves.pageOf(urlOf(route))));
		await page.route(/\/memory\/undo$/, (route) => {
			const body = JSON.parse(route.request().postData() ?? "{}") as { saveId: string; note: string };
			sent.push({ saveId: body.saveId, note: body.note });
			if (body.saveId.startsWith("u")) {
				saves.redo(body.saveId);
				return json(route, undoAnswer(body.saveId));
			}
			const undoId = saves.undo(body.saveId);
			return json(route, undoAnswer(body.saveId, undoId));
		});
	});
	await undoOf(page, 2).click();
	await undoneOn(page, 2).waitFor({ timeout: 10_000 });
	assert((await undoneOn(page, 2).innerText()).trim() === "Undone" && await undoOf(page, 2).count() === 0 && await redoOf(page, 2).count() === 1, "an undone change reads Undone, with Put back in place of Undo");
	await redoOf(page, 2).click();
	await undoOf(page, 2).waitFor({ timeout: 10_000 });
	assert(await undoneOn(page, 2).count() === 0, "after Put back the change is in force again, with its Undo");
	assert(JSON.stringify(sent) === JSON.stringify([{ saveId: "s2", note: "m-2" }, { saveId: "u1", note: "m-2" }]), `Undo sends that note's row, Redo the undo's own row for it, through the same route, got ${JSON.stringify(sent)}`);
	await closeContext(page.context());
	console.log("  ok  an undone change reads Undone with Put back, and Put back takes the undo's own row back through the undo route");
}

async function checkSearchOnTheServer(browser: Browser): Promise<void> {
	const saves = historyOf();
	const asked: Array<string | null> = [];
	const page = await openChanges(browser, async (page) => {
		await page.route(HISTORY, (route) => { asked.push(urlOf(route).searchParams.get("q")); return json(route, saves.pageOf(urlOf(route))); });
	});
	assert(await rowOf(page, 44).count() === 0 && await older(page).count() === 1, "save 44 is past the first page");
	const box = await searchBox(page, "history");
	await box.fill("zebra");
	await changes(page).getByText(changesNoMatchSentence("zebra"), { exact: true }).waitFor({ timeout: 10_000 });
	await box.fill("note 44 NEW");
	await rowOf(page, 44).waitFor({ timeout: 10_000 });
	assert(await changes(page).locator(".memory-change").count() === 1 && await older(page).count() === 0, "the search finds the match from the first page, and nothing else");
	assert(asked.includes("zebra") && asked.at(-1) === "note 44 NEW", `the words are asked of the server, got ${JSON.stringify(asked)}`);
	// Escape ends the search, not the panel, and every change is back.
	await page.keyboard.press("Escape");
	await rowOf(page, 1).waitFor({ timeout: 10_000 });
	await closeContext(page.context());
	const empty = await openChanges(browser, async (page) => { await page.route(HISTORY, (route) => json(route, { history: [] })); }, false);
	await changes(empty).getByText(CHANGES_EMPTY_SENTENCE, { exact: true }).waitFor({ timeout: 10_000 });
	await closeContext(empty.context());
	console.log("  ok  the search is asked of the server, so a match past the first page is found, and each empty list says why");
}

async function checkEveryKindHasItsLine(browser: Browser): Promise<void> {
	// Noon today, so a row a few minutes before it never falls on yesterday.
	const noon = new Date();
	noon.setHours(12, 0, 0, 0);
	const at = (days: number) => noon.getTime() - days * DAY;
	const one =(saveId: string, ts: number, kind: string, change: Change): SaveEvent => ({ saveId, ts, kind, changes: [change] });
	const events: SaveEvent[] = [
		one("k1", at(0), "user_edit", { change: "added", note: "m-1", after: "- Pallets ship on Tuesdays.", topic: "Shipping" }),
		one("k2", at(0) - 60_000, "user_edit", { change: "restored", note: "m-2", after: "- The rack code is 4411.", topic: "Site" }),
		one("k3", at(0) - 120_000, "user_edit", { change: "changed", note: "m-3", before: "- Offer ends 1 July.", after: "- Offer ends 1 August.", topic: "Prices" }),
		one("k4", at(1), "user_edit", { change: "moved", note: "m-4", after: "- Jonas signs off.", topic: "Sign-off", fromTopic: "Prices" }),
		one("k5", at(1) - 60_000, "user_edit", { change: "pinned", note: "m-5", after: "- Copy Jonas on prices.", topic: "Prices" }),
		one("k6", at(1) - 120_000, "user_edit", { change: "unpinned", note: "m-6", after: "- Copy Jonas on prices.", topic: "Prices" }),
		one("k7", at(2), "user_edit", { change: "finished", note: "m-7", after: "- Ask for the certificate.", topic: "Open items" }),
		one("k8", at(2) - 60_000, "user_edit", { change: "reopened", note: "m-8", after: "- Ask for the certificate.", topic: "Open items" }),
		one("k9", at(2) - 120_000, "user_edit", { change: "archived", note: "m-9", before: "- Old depot hours.", topic: "Site" }),
		one("k10", at(3), "learn", { change: "removed", note: "m-10", before: "- A repeat of the rack code.", topic: "Site" }),
		one("k11", at(3) - 60_000, "learn", { change: "kept", note: null, after: "- Offer ends 1 July.", topic: "Prices" }),
		one("k12", at(3) - 120_000, "user_edit", { change: "deleted", note: null, before: "- Old depot hours.", topic: "Site" }),
		one("k13", at(4), "checkpoint", { change: "remembered", note: null, after: "Harbour visit" }),
		one("k14", at(4) - 60_000, "learn", { change: "folded", note: null, before: "Harbour visit" }),
		one("k15", at(4) - 120_000, "review", { change: "page-changed", note: null, after: "Harbour visit" }),
	];
	const page = await openChanges(browser, async (page) => { await page.route(HISTORY, (route) => json(route, { history: events })); });
	const rows = changes(page).locator(".memory-change");
	await waitUntil(async () => (await rows.count()) === 15, "the fifteen changes shown");
	const words = await changeWords(rows);
	const expected = [
		"Pallets ship on Tuesdays.",
		`Put back: "The rack code is 4411."`,
		`Changed: "Offer ends 1 August.", was "Offer ends 1 July."`,
		`Moved to Sign-off from Prices: "Jonas signs off."`,
		`Pinned: "Copy Jonas on prices."`,
		`Unpinned: "Copy Jonas on prices."`,
		`Marked done: "Ask for the certificate."`,
		`Open again: "Ask for the certificate."`,
		`Forgotten: "Old depot hours."`,
		`Removed: "A repeat of the rack code."`,
		`Earlier words kept in the archive: "Offer ends 1 July."`,
		`Deleted from the archive: "Old depot hours."`,
		`Remembered the conversation "Harbour visit"`,
		`Memorized the conversation "Harbour visit"`,
		`Reworded the conversation "Harbour visit"`,
	];
	const wrong = expected.map((line, i) => (line === words[i] ? null : `${i + 1}: ${JSON.stringify(words[i])} for ${JSON.stringify(line)}`)).filter(Boolean);
	assert(wrong.length === 0, `each kind has its line, newest first:\n${wrong.join("\n")}`);
	const heads = (await changes(page).locator(".memory-change-day").allInnerTexts()).map((text) => text.trim());
	assert(heads.length === 5 && heads[0] === "Today", `one day head per day, newest first, today's as Today, got ${JSON.stringify(heads)}`);
	// A row with no note has no Undo; each note's row has one.
	const withUndo = await rows.filter({ has: page.getByRole("button", { name: /^Undo: / }) }).count();
	assert(withUndo === 10, `the ten rows with a note have Undo, the five without none, got ${withUndo}`);
	await closeContext(page.context());
	console.log("  ok  each of the fifteen kinds of change has its line, newest first under day heads, and a row with no note has no Undo");
}

// --- Forget on a note, against the real server ------------------------------------------------

const FORGET_ROOM = "Forget Room";
/** The room the Forget rows use, and its conversation. */
let forgetRoom = { roomId: "", conversationId: "" };

/** A note added through the route the page uses; returns its id. */
async function seedNote(text: string, topic: string): Promise<string> {
	const made = await requestJson(`/api/persistent-agents/${encodeURIComponent(forgetRoom.roomId)}/memory/entries`, { method: "POST", body: JSON.stringify({ topic, kind: "fact", text, newTopic: true }) });
	assert(made.status === 200 || made.status === 201, `seeding "${text}": ${made.status}`);
	return String(made.body?.entry?.id ?? "");
}

/** What another device sends: the same Forget the sheet sends. */
async function forgetElsewhere(noteId: string, requestId: string): Promise<void> {
	const gone = await requestJson(`/api/persistent-agents/${encodeURIComponent(forgetRoom.roomId)}/memory/entries/${encodeURIComponent(noteId)}/forget`, { method: "POST", body: JSON.stringify({ alsoIds: [], requestId }) });
	assert(gone.status === 200, `the Forget from another device: ${gone.status} ${JSON.stringify(gone.body)}`);
}

/** The Forget room's Memory tab, on Notes, each topic opened. */
async function openForgetNotes(browser: Browser): Promise<Page> {
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: FORGET_ROOM }).getByRole("link").click();
	await openRoomPanel(page, "Files");
	await page.locator(".attachments-browser").first().waitFor({ timeout: 15_000 });
	await toMemory(page);
	await toView(page, "notes");
	return page;
}

const forgetLines = (page: Page, line: string) => changes(page).locator(".memory-change-words", { hasText: line });

async function checkDeleteForGoodShowsInChanges(browser: Browser): Promise<void> {
	const noteId = await seedNote("The history row note pays 31877.", "History rows");
	const archived = await requestJson(`/api/persistent-agents/${encodeURIComponent(forgetRoom.roomId)}/memory/entries/${encodeURIComponent(noteId)}`, { method: "DELETE" });
	assert(archived.status === 200, `archiving the note: ${archived.status} ${JSON.stringify(archived.body)}`);
	const page = await openForgetNotes(browser);
	const fold = page.locator(".memory-panel .note-archive-fold");
	await fold.getByRole("button", { name: /^Archived notes/ }).click();
	const row = fold.locator(`[data-archived="${noteId}"]`);
	await row.hover();
	await row.getByRole("button", { name: archiveDeleteCopy(false).label, exact: true }).click();
	await row.locator(".note-sure").getByRole("button", { name: "Delete", exact: true }).click();
	await row.waitFor({ state: "detached", timeout: 10_000 });
	await toView(page, "history");
	// The line names the note's topic only while that topic stands; the erase may take a topic its words alone made.
	await forgetLines(page, archiveDeleteWords(1, null)).first().waitFor({ timeout: 10_000 });
	const shown = await changes(page).innerText();
	assert(!shown.includes("history row") && !shown.includes("31877"), "Changes shows none of the deleted note's words");
	await closeContext(page.context());
	console.log("  ok  a Delete for good in Archived notes shows in Changes at once, with none of the note's words");
}

async function checkForgetElsewhereReadAgain(browser: Browser): Promise<void> {
	const first = await seedNote("The elsewhere note.", "Elsewhere");
	const second = await seedNote("The second elsewhere note.", "Elsewhere");
	// In the room, so the page holds the room's live connection: that is how the page hears of a change elsewhere.
	const page = await openForgetNotes(browser);
	await noteRow(page, "The elsewhere note.").waitFor({ timeout: 15_000 });
	await forgetElsewhere(first, "forget-elsewhere-notes");
	await waitUntil(async () => (await noteRow(page, "The elsewhere note.").count()) === 0, "the forgotten note leaves the open Notes");
	await toView(page, "history");
	await changes(page).locator(".memory-change").first().waitFor({ timeout: 15_000 });
	const before = await forgetLines(page, FORGOTTEN_NOTE_HISTORY_LINE).count();
	await forgetElsewhere(second, "forget-elsewhere-changes");
	await waitUntil(async () => (await forgetLines(page, FORGOTTEN_NOTE_HISTORY_LINE).count()) > before, "the open Changes shows the Forget without opening it again");
	assert(!(await changes(page).innerText()).includes("elsewhere note"), "Changes shows none of the forgotten notes' words");
	await closeContext(page.context());
	console.log("  ok  a note forgotten from another device leaves the open Notes, and the open Changes shows the Forget, unasked");
}

/** A Forget that took a repeat too, as an older History row shows it: sent through the route, as no page offers it now. */
async function checkForgetCountsInChanges(browser: Browser): Promise<void> {
	const noteId = await seedNote("The harbour fee is 4410.", "Harbour");
	const repeatId = await seedNote("We paid 4410 at the harbour.", "Harbour paid");
	const forgetRoute = `/api/persistent-agents/${encodeURIComponent(forgetRoom.roomId)}/memory/entries/${encodeURIComponent(noteId)}/forget`;
	const listing = await requestJson(forgetRoute);
	assert(listing.status === 200, `the listing: ${listing.status} ${JSON.stringify(listing.body)}`);
	const listed = (listing.body?.groups ?? []).flatMap((group: { notes: Array<{ id: string }> }) => group.notes.map((note) => note.id));
	assert(listed.includes(repeatId), `the other note is listed under the value, got ${JSON.stringify(listing.body?.groups)}`);
	const gone = await requestJson(forgetRoute, { method: "POST", body: JSON.stringify({ alsoIds: [repeatId], requestId: "forget-counts-in-changes" }) });
	assert(gone.status === 200, `the Forget: ${gone.status} ${JSON.stringify(gone.body)}`);
	const page = await openForgetNotes(browser);
	await toView(page, "history");
	const counted = forgottenHistoryLine(2, 0);
	await forgetLines(page, counted).first().waitFor({ timeout: 10_000 });
	assert(!(await changes(page).innerText()).includes("4410"), "Changes names none of what went");
	await closeContext(page.context());
	console.log(`  ok  a Forget that took a repeat too counts both in Changes: "${counted}"`);
}

let failure: unknown;
try {
	await startRoomStateServer();
	await openRoom(ROOM);
	forgetRoom = await openRoom(FORGET_ROOM);

	const browser = withPanelClosed(await chromium.launch());
	try {
		const failed: string[] = [];
		for (const row of [checkUndoOnAnOlderPage, checkStaleOlderPageDropped, checkLostUndoSentAgain, checkUndoOnAPageEnd, checkStaleReadAgainDropped, checkUndoAnsweredAfterASearch, checkRefusalNamesTheLaterChange, checkLostUndoStopsWhenClosed, checkLostAfterCloseNotSent, checkUndoneAndRedo, checkSearchOnTheServer, checkEveryKindHasItsLine, checkMemberSeesNoUndo, checkViewOnlyDeviceSeesNoUndo, checkDeleteForGoodShowsInChanges, checkForgetElsewhereReadAgain, checkForgetCountsInChanges]) {
			try {
				await row(browser);
			} catch (error) {
				failed.push(`${row.name}: ${(error as Error).message.split("\n").filter((line, i) => i === 0 || /waiting for/.test(line)).slice(0, 2).join(" ").replace(/\u001b\[\d+m/g, "")}`);
				console.log(`  FAIL ${failed.at(-1)}`);
				for (const context of browser.contexts()) await closeContext(context);
			}
		}
		assert(failed.length === 0, `${failed.length} rows failed:\n${failed.join("\n")}`);
	} finally {
		await closeBrowser(browser);
	}
	console.log("memory history ui smoke passed");
} catch (error) {
	failure = error;
	throw error;
} finally {
	await stopRoomStateServer(failure);
}
