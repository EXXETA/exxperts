// The row under an answer that took notes out of memory at the person's ask, driven in the real page as a person does,
// on a served room whose chat model goes to a local stand-in (smoke-learn-model.ts).
// On the desktop a forget shows the notes and asks, and deletes on Allow:
// - the answer's line, one quiet line as every memory action is, says "Deleted from memory" and no word of the note, with
//   Undo beside it; a press, Enter or Space opens it with the note; Undo puts it back and the line says so;
// - a forget that matched no note says so in its step, and shows no line;
// - more than one note: the same line, and opened it shows each;
// - the row is still there after a reload, and in another window at phone width; a page that may only look sees the
//   notes and no buttons;
// - a forget from another window shows its row when the person comes back without a reload;
// - with Learning off the same: the line with Undo, after a reload too; History leads to it, and Undo puts the note back.
// An answer from before that change moved the notes to the archive (a shared server still does): such answers are
// planted as the earlier code left them, and their row is read from the archive:
// - Delete asks first, on the desktop promising nothing of them stays, as the delete erases every wording; Keep it leaves
//   them; Delete takes them out of the archive for good and the row says so; one refused after others went says how
//   many went and that the rest stayed.
// - a failed archive read is read again once the room's connection is back;
// - an answer cut before its forget's result still shows its line, from the archive, and opened shows every note.
// On a shared server that row stays as it was: up to three notes and "and N more", with Undo and Delete shown.
// A gateway that sends a call with an empty id, or the same id in every answer: each forget shows its step once and its
// own line with Undo, and the earlier answers' lines stay.
// Undo of a part of a note kept puts the whole note back, and the opened line no longer says what it said shortened.
// FORGET_ROW_SHOTS=<folder> also writes the pictures, desktop and phone, light and dark.
// Offline: the stand-in answers on this computer. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page, type Route } from "playwright";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { allRoomsLink, markWhatsNewSeen, openRoomPanel, withPanelClosed } from "./smoke-open-app.js";
import { plantLearnStart, plantMemoryOn, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { DARK, desktop, phone } from "./settings-look-smoke-parts.js";
import { learningShown, memoryPanel, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { forgottenRowKey, PERSISTENT_ROOM_FORGET_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { ROOM_MEMORY_UPDATED } from "../src/thread-items-by-id.js";
import { DELETE_CHANGED_SENTENCE } from "../src/forget-note-words.js";
import { archivedDeleteBody, chatDeleteWords, DELETED_ROW_CHAT_STAYS, FORGET_LINE, FORGET_STEP_NOTHING_LINE, forgetStepDone, FORGOTTEN_DELETE_LABEL, FORGOTTEN_DELETED_LINE, FORGOTTEN_BACK_LINE, FORGOTTEN_KEEP_LABEL, FORGOTTEN_ROW_LEAD, forgottenDeletedSome, forgottenDeleteQuestion, forgottenRowMore, HISTORY_UNDO_LABEL, shortenedNowWords } from "../../web-ui/src/memory-surface-copy.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("forget in chat page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const ROOM = "Forget Row Room";
const MODEL_ID = "room-model";
const waitUntil = waitEvery(100, 20_000);
const shotsDir = process.env.FORGET_ROW_SHOTS ? path.resolve(process.env.FORGET_ROW_SHOTS) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

const BERLIN = "I'm moving to Berlin in March.";
const OFFICE = ["Works from the Hamburg office on Fridays.", "Prefers meetings before ten in the morning.", "Keeps contracts in the shared drive.", "Reports to the finance lead each month."];
const ASK_ONE = "please forget that I'm moving to Berlin";
const ASK_MANY = "please forget everything about my office habits";
/** A tool-call id as GPT through GitHub Copilot sends one: 498 characters, with "+", "/" and "=". */
const longCallId = (lead = "") => `call_${lead}${"Qm9yZ2V0+bm90ZQ/c2F2ZQ==".repeat(21)}`.slice(0, 498);
const LONG_CALL_ID = longCallId();

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forget-row-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
// The earlier code's move to the archive, run in this process on the served room's folder to plant an older answer.
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const { FORGET_ASK_STAYS_LINE, FORGET_ASK_TITLE, moveAskedNotes } = await import("../src/persistent-room-forget-tool.js");
const { PERSISTENT_AGENTS_ROOT } = await import("../src/persistent-agent-store.js");
if (PERSISTENT_AGENTS_ROOT !== agentsRoot) throw new Error(`the planting writes to the served rooms, got ${PERSISTENT_AGENTS_ROOT}`);

const model = await startLearnModel();
model.roomAnswer = "I took that out of memory. This chat still has your words.";
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: MODEL_ID, contextWindow: 128_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
// Without the data-folder settings of whoever runs it: a profile they name would have its skills moved into this
// smoke's folders, and deleted with them.
const server = startSmokeServer({ env: { ...smokeHomeEnv(home), ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot } });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** A signed-in page in its own context, in the room's last conversation; `capability` answers who the page is, as a phone's would be told. */
async function openRoom(browser: Browser, options: BrowserContextOptions, capability?: "read-only" | "full", prepare?: (page: Page) => Promise<void>): Promise<Page> {
	await markWhatsNewSeen(baseUrl);
	const context = await browser.newContext(options);
	await context.addInitScript("globalThis.__name = (target) => target");
	const page = await context.newPage();
	if (prepare) await prepare(page);
	if (capability) await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability, sharedServer: false }) }));
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const door = page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link");
	await door.click();
	// A device that may only look gets the room as a page to read, with no message box.
	await page.locator(capability === "read-only" ? ".look-room .messages" : "textarea").first().waitFor({ timeout: 15_000 });
	return page;
}

/** The answers a page shows, once it has drawn the chat it opened: counted while they still come in, one more answer looks like many.
 * On a busy computer the page stands empty for longer than it is watched here, so it shows as many as the chat holds first. */
const answersShown = async (on: Page, agentId: string): Promise<number> => {
	const count = () => on.locator(".messages").getByText(model.roomAnswer).count();
	const threadId = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`)).body?.runtime?.activeThreadId;
	const items: any[] = threadId ? (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(String(threadId))}`)).body?.thread?.items ?? [] : [];
	const held = items.filter((item) => item.kind === "assistant" && String(item.text).includes(model.roomAnswer)).length;
	await waitUntil(async () => (await count()) >= held, `the page shows the ${held} answers of the chat`);
	for (let was = await count(); ; ) {
		await new Promise((done) => setTimeout(done, 400));
		const now = await count();
		if (now === was) return now;
		was = now;
	}
};

const rows = (page: Page) => page.locator(".memory-line");
/** An opened line that holds the note: closed, none says a word of it. */
const rowWith = (page: Page, text: string) => rows(page).filter({ hasText: text });
/** Opens every line still closed, as a person presses each, so every note's words and the line's buttons show. A line
 * may stop opening meanwhile (its delete undone, read after a reload): the closed ones are found again after each press. */
const openAll = async (page: Page) => {
	const closed = page.locator('.memory-line button.learned-line-head[aria-expanded="false"]');
	for (let pressed = 0; pressed < 50 && (await closed.count()) > 0; pressed += 1) await closed.first().click({ timeout: 2_000 }).catch(() => {});
};
/** The line of the note says that it is back in memory. */
const saysBack = (page: Page, text: string) => rowWith(page, text).filter({ hasText: FORGET_LINE.back }).first().waitFor({ timeout: 10_000 });
const button = async (page: Page, text: string, name: string) => {
	await openAll(page);
	// Undo stands behind the words as a sign, and its name says what it takes back.
	return rowWith(page, text).getByRole("button", name === HISTORY_UNDO_LABEL ? { name: /^Undo(: |$)/ } : { name, exact: true });
};
/** Waits for as many lines holding the note, opening each as it comes. */
const lineHolding = async (page: Page, text: string, count = 1) => waitUntil(async () => {
	await openAll(page);
	return (await rowWith(page, text).count()) >= count;
}, `${count} line(s) hold "${text}"`, 15_000);
const shownNotes = async (page: Page, text: string) => {
	await openAll(page);
	return (await rowWith(page, text).locator(".learned-notes li").allInnerTexts()).map((line) => line.trim());
};
/** A line's words as it reads closed. */
const closedWords = async (line: ReturnType<typeof rows>) => (await line.locator(".memory-line-words").innerText()).trim();

let shotCount = 0;
async function shot(page: Page, name: string): Promise<void> {
	if (!shotsDir) return;
	// Animations that end; one that repeats for ever (a step waiting on its question) never finishes.
	await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined))));
	shotCount += 1;
	await page.screenshot({ path: path.join(shotsDir, `${String(shotCount).padStart(2, "0")}-${name}.png`) });
}

let passed = 0;
let shown: Page | null = null;
const pass = (label: string) => { passed += 1; console.log(`  ok  ${label}`); };

try {
	await waitForServer(server, baseUrl, 30_000);
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `the room is created, got ${created.status}`);
	const agentId = String(created.body.agent.id);
	plantLearnStart(path.join(agentsRoot, agentId), null);
	plantMemoryOn(path.join(agentsRoot, agentId), new Date(Date.now() - 60 * 60 * 1000));
	for (const text of [BERLIN, ...OFFICE]) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
	const inMemory = async (): Promise<string[]> => (await api(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries.map((entry: any) => String(entry.text)));
	const inArchive = async (): Promise<string[]> => (await api(`/api/persistent-agents/${agentId}/memory/archive?limit=200`)).body.entries.map((entry: any) => String(entry.text));

	/** The forget steps the conversation holds, as a page reads it back. */
	const savedForgets = async (): Promise<any[]> => {
		const threadId = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`)).body?.runtime?.activeThreadId;
		const items: any[] = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(String(threadId))}`)).body?.thread?.items ?? [];
		return items.filter((item) => item.kind === "tool" && item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME);
	};

	const browser = withPanelClosed(await chromium.launch());
	try {
		let page = await openRoom(browser, desktop(1280));
		shown = page;
		/** Sends a request to forget, as the person types it, and waits for the whole answer. */
		const ask = async (text: string, notes: string[], on: Page = page, callId?: string, answer: "Allow" | "Deny" | "not asked" = "Allow") => {
			const answers = await answersShown(on, agentId);
			model.roomLegs.push([{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: text, notes }, ...(callId ? { id: callId } : {}) }]);
			await on.locator("textarea").first().fill(`${text}, thanks.`);
			await sendFromBox(on);
			if (answer !== "not asked") {
				const card = on.locator(".wk-ask").filter({ hasText: FORGET_ASK_TITLE });
				await card.waitFor({ timeout: 15_000 });
				const words = await card.innerText();
				assert(notes.every((note) => words.includes(note)), `the question shows every note, got ${JSON.stringify(words)}`);
				const before = await inMemory();
				assert(notes.every((note) => before.includes(note)), "and none is gone while it asks");
				if (notes.length > 1 || answer === "Deny") await shot(on, `question-${notes.length}-${answer}`);
				await card.getByRole("button", { name: new RegExp(`^${answer}`) }).click();
			}
			await waitForTurnSettled(api, agentId, `the answer to "${text}" ends`);
			// The answer's words show one by one: the pictures wait for all of them.
			await waitUntil(async () => (await on.locator(".messages").getByText(model.roomAnswer).count()) === answers + 1, "the whole answer shows");
		};

		// No keeps the note, with no line under the answer.
		await ask(ASK_ONE, [BERLIN], page, undefined, "Deny");
		assert((await inMemory()).includes(BERLIN) && await rows(page).count() === 0, "Deny keeps the note, and no line says that it went");
		pass("the question shows the note, and Deny keeps it");

		// One note, allowed: the line says that it was deleted and none of its words, with Undo beside it, and opens to the note
		// and what stays in the chat; Undo puts it back, and the same line says so.
		await ask(ASK_ONE, [BERLIN]);
		const berlinLine = rows(page).first();
		await berlinLine.waitFor({ timeout: 15_000 });
		assert(await closedWords(berlinLine) === FORGET_LINE.deleted && (await berlinLine.innerText()).trim() === "Deleted from memory", `the line says what happened, and no word of the note, got ${JSON.stringify(await berlinLine.innerText())}`);
		const berlinHead = berlinLine.locator("button.learned-line-head");
		assert(await berlinLine.getByRole("button").count() === 2 && await berlinLine.getByRole("button", { name: `${HISTORY_UNDO_LABEL}: ${FORGET_LINE.deleted}`, exact: true }).count() === 1 && await berlinLine.getByText(DELETED_ROW_CHAT_STAYS).count() === 0, "the line is its words, with Undo beside them, and no Delete");
		assert((await berlinHead.getAttribute("aria-expanded")) === "false" && await berlinHead.locator("svg").count() === 1, "closed, it says that it opens, with the memory sign and no arrow beside its words");
		await shot(page, "one-note-desktop-light");
		await berlinHead.focus();
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await berlinHead.getAttribute("aria-expanded")) === "true", "Enter opens the line");
		await waitUntil(async () => JSON.stringify(await berlinLine.locator(".learned-notes li").allInnerTexts()) === JSON.stringify([BERLIN]), "opened, it shows the note");
		await berlinLine.getByText(DELETED_ROW_CHAT_STAYS).waitFor({ timeout: 5_000 });
		await shot(page, "one-note-open-desktop-light");
		await page.keyboard.press("Space");
		await waitUntil(async () => (await berlinHead.getAttribute("aria-expanded")) === "false", "Space closes it again");
		assert(!(await inMemory()).includes(BERLIN) && !(await inArchive()).includes(BERLIN), "the note is in neither memory nor the archive");
		await (await button(page, BERLIN, HISTORY_UNDO_LABEL)).click();
		await saysBack(page, BERLIN);
		assert((await inMemory()).filter((text) => text === BERLIN).length === 1 && !(await inArchive()).includes(BERLIN), "Undo put the note back in memory, once");
		assert(await rowWith(page, BERLIN).getByRole("button", { name: /^Undo/ }).count() === 0 && await rowWith(page, BERLIN).getByText(DELETED_ROW_CHAT_STAYS).count() === 0, "the line that is back offers no Undo");
		await shot(page, "undone-desktop-light");
		pass("one note: on Allow the line says it was deleted, with Undo beside it, and opens to the note; Undo puts it back and the line says so");

		// No note says it: the step says it took nothing, and no row shows; the step that deleted one says so.
		await ask("please forget my cat's name", ["My cat is called Felix."], page, undefined, "not asked");
		const steps = page.locator(".wk-card").filter({ hasText: /(out of|from) memory/ });
		const captions = (await steps.locator(".wk-head .wk-lbl").allInnerTexts()).map((words) => words.replace(/\s+/g, " ").trim());
		assert(JSON.stringify(captions) === JSON.stringify([forgetStepDone({ outcome: "declined" }), forgetStepDone({ outcome: "none" })]) && forgetStepDone({ outcome: "none" }) === "Took nothing out of memory", `each step that took nothing says so, and the one that deleted leaves it to its line, got ${JSON.stringify(captions)}`);
		assert(await rows(page).filter({ hasText: "Felix" }).count() === 0, "no row for a forget that took nothing");
		await shot(page, "nothing-matched-desktop-light");
		pass("a forget that matched no note says it took nothing out, and shows no row");

		// Four notes: the line says the same; opened, it shows all four.
		const FOUR_DELETED = FORGET_LINE.deleted;
		await ask(ASK_MANY, OFFICE);
		await rows(page).filter({ hasText: FOUR_DELETED }).waitFor({ timeout: 15_000 });
		assert((await rows(page).filter({ hasText: FOUR_DELETED }).innerText()).trim() === FOUR_DELETED, `closed, the line says no note's words, got ${JSON.stringify(await rows(page).filter({ hasText: FOUR_DELETED }).innerText())}`);
		await shot(page, "four-notes-desktop-light");
		assert(JSON.stringify(await shownNotes(page, OFFICE[0]!)) === JSON.stringify(OFFICE), `opened, all four notes show, got ${JSON.stringify(await shownNotes(page, OFFICE[0]!))}`);
		await shot(page, "four-notes-open-desktop-light");
		pass("four notes: one line, and opened it shows all four");

		// A reload keeps the line.
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await lineHolding(page, OFFICE[0]!);
		assert(await (await button(page, OFFICE[0]!, HISTORY_UNDO_LABEL)).count() === 1, "after a reload the row still has Undo");
		// A line whose delete was undone reads back after a reload too, with no Undo: what is saved says so, not the page.
		const berlinReloaded = rowWith(page, BERLIN);
		await waitUntil(async () => (await closedWords(berlinReloaded)) === FORGET_LINE.back, "after a reload the undone line reads back").catch(async () => { throw new Error(`after a reload the undone line reads back, got ${JSON.stringify(await closedWords(berlinReloaded))}`); });
		assert(await berlinReloaded.getByRole("button", { name: /^Undo/ }).count() === 0, "the undone line offers no Undo");
		pass("after a reload an undone line reads back, with no Undo; one not undone keeps its Undo");
		// The next message takes the conversation's start text afresh, without the notes deleted.
		const sentBefore = model.roomRequests.length;
		const answered = await answersShown(page, agentId);
		await page.locator("textarea").first().fill("Thanks.");
		await sendFromBox(page);
		await waitForTurnSettled(api, agentId, "the answer to \"Thanks.\" ends");
		await waitUntil(async () => (await page.locator(".messages").getByText(model.roomAnswer).count()) === answered + 1, "the whole answer shows");
		const startText = String(JSON.parse(model.roomRequests[sentBefore]?.body ?? "{}").messages?.find((message: any) => message.role === "system" || message.role === "developer")?.content ?? "");
		assert(startText !== "" && OFFICE.every((text) => !startText.includes(text)) && startText.includes(BERLIN), "the next message's start text holds none of the notes deleted, and the one put back");
		// The person took it out themselves: a line that the memory was updated, under their next words, read as news of those.
		await page.reload();
		await waitUntil(async () => (await page.locator(".messages").getByText(model.roomAnswer).count()) === answered + 1, "the chat shows again");
		assert(await page.getByText(ROOM_MEMORY_UPDATED, { exact: true }).count() === 0, "no line says the memory was updated");
		// Two forgets stand here, one put back since: the row's own state, read after the reload, decides.
		const stays = page.locator(".memory-line").filter({ hasText: DELETED_ROW_CHAT_STAYS });
		await openAll(page);
		await waitUntil(async () => await stays.count() === 1 && await stays.filter({ hasText: BERLIN }).count() === 0, "what was deleted says, opened, that the messages stay, and under what was put back none does");
		await shot(page, "memory-taken-afresh-desktop-light");
		pass("a reload keeps the row, its Undo and that the messages stay; nothing says the memory was updated");
		await page.context().close();

		// In dark, at phone width with full access, and on a page that may only look.
		const dark = await openRoom(browser, desktop(1280, 900, DARK));
		await rows(dark).nth(1).waitFor({ timeout: 15_000 });
		await shot(dark, "four-notes-desktop-dark");
		await lineHolding(dark, OFFICE[0]!);
		await shot(dark, "four-notes-open-desktop-dark");
		await dark.context().close();
		for (const [capability, theme] of [["full", DARK], ["read-only", undefined]] as const) {
			const small = await openRoom(browser, phone(theme), capability);
			await rows(small).nth(1).waitFor({ timeout: 15_000 });
			await shot(small, `four-notes-closed-phone-${capability}-${theme ?? "light"}`);
			await lineHolding(small, OFFICE[0]!);
			const buttons = await rowWith(small, OFFICE[0]!).getByRole("button", { name: new RegExp(`^(${HISTORY_UNDO_LABEL}: .*|${FORGOTTEN_DELETE_LABEL})$`) }).count();
			assert(capability === "read-only" ? buttons === 0 : buttons === 1, `the ${capability} phone ${capability === "read-only" ? "has no Undo" : "has Undo"}, got ${buttons}`);
			assert(JSON.stringify(await shownNotes(small, OFFICE[0]!)) === JSON.stringify(OFFICE), `the ${capability} phone shows the notes`);
			await shot(small, `four-notes-phone-${capability}-${theme ?? "light"}`);
			await small.context().close();
		}
		pass("at phone width the opened line has Undo; a page that may only look sees the notes and no Undo");

		// Undo of four: all four back in memory.
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await lineHolding(page, OFFICE[0]!);
		await (await button(page, OFFICE[0]!, HISTORY_UNDO_LABEL)).click();
		await saysBack(page, OFFICE[0]!);
		const officeBack = await inMemory();
		assert(OFFICE.every((text) => officeBack.filter((note) => note === text).length === 1), `Undo puts all four back, once each, got ${JSON.stringify(officeBack)}`);
		pass("Undo under a delete of four puts all four back");

		// Left for the rooms, a forget from another window, and back without a reload: its row shows, with its Undo.
		const away = page;
		await allRoomsLink(away).click();
		await away.locator(".persistent-agent-card").filter({ hasText: ROOM }).waitFor({ timeout: 15_000 });
		const forgetsBefore = (await savedForgets()).length;
		page = await openRoom(browser, desktop(1280));
		await ask(ASK_ONE, [BERLIN]);
		await lineHolding(page, BERLIN);
		// The page saves the answer just after it ends: the window closes once the conversation holds its step.
		await waitUntil(async () => (await savedForgets()).length === forgetsBefore + 1, "the conversation holds the newer forget step");
		await page.context().close();
		page = away;
		await away.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
		// The first answer's row names the note too: what a step deleted stays in its row, whose Undo adds nothing twice.
		await waitUntil(async () => (await openAll(away), await rowWith(away, BERLIN).count()) === 2 && ((await rowWith(away, BERLIN).last().getByRole("button", { name: /^Undo: / }).count()) === 1), "back in the room, the newer forget's line shows with Undo");
		assert(!(await inMemory()).includes(BERLIN), "the newer forget deleted the note");
		pass("back in the room without a reload, a forget made in another window shows its row");
		await away.context().close();

		/**
		 * An answer from before a forget deleted: its step, then the notes moved to the archive as the earlier code moved
		 * them, named by that step, and its result as that code wrote it; `cut`: an answer cut before its result, which
		 * the conversation keeps with no result. The stand-in's forget names a note no room holds, so the step itself took
		 * nothing; the page is closed before the conversation is written, so its own save can't put the step back.
		 */
		const plantOldAnswer = async (notes: readonly string[], cut = false, callId?: string) => {
			const forgets = (await savedForgets()).length;
			const planting = await openRoom(browser, desktop(1280));
			await ask("please forget the zebra code QX-9", ["the zebra code is QX-9"], planting, callId, "not asked");
			await waitUntil(async () => (await savedForgets()).length === forgets + 1, "the conversation holds the step");
			await planting.context().close();
			const threadId = String((await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`)).body?.runtime?.activeThreadId);
			const recordFile = path.join(agentsRoot, agentId, "runtime", "threads", `${threadId}.json`);
			const record = JSON.parse(fs.readFileSync(recordFile, "utf-8"));
			const step = [...record.items].reverse().find((item: any) => item.kind === "tool" && item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME);
			assert(step?.callId && step.details?.outcome === "none", `the planting step took nothing, got ${JSON.stringify(step)}`);
			const cards: Array<{ id: string; text: string }> = (await api(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries);
			// A long call id is planted as the code before its digest named the rows: by the whole id.
			const moved = await moveAskedNotes(agentId, notes.map((text) => cards.find((card) => card.text === text)!), callId ? `${threadId}/${callId}` : forgottenRowKey(threadId, String(step.callId)));
			assert(typeof moved === "object" && "notes" in moved && moved.notes.length === notes.length, `the notes moved to the archive, got ${JSON.stringify(moved)}`);
			const details = { outcome: "removed", notes: moved.notes, saveId: moved.saveId };
			const { details: _details, result: _result, ...bare } = step;
			fs.writeFileSync(recordFile, JSON.stringify({ ...record, items: record.items.map((item: any) => (item === step ? (cut ? { ...bare, status: "stopped" } : { ...step, details }) : item)) }, null, 2));
			// The session file holds the same, or the server lands the step from it again.
			const sessionFile = path.join(agentsRoot, agentId, String(record.runtime?.sessionFileRelPath));
			const sessionLines = fs.readFileSync(sessionFile, "utf-8").split("\n");
			const resultAt = sessionLines.findIndex((line) => line.includes(`"toolCallId":"${step.callId}"`) && line.includes('"role":"toolResult"'));
			assert(resultAt >= 0, "the session file holds the forget's result");
			const resultEntry = JSON.parse(sessionLines[resultAt]!);
			if (cut) delete resultEntry.message.details;
			else resultEntry.message.details = details;
			sessionLines[resultAt] = JSON.stringify(resultEntry);
			fs.writeFileSync(sessionFile, sessionLines.join("\n"));
			const reread = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}`)).body.thread.items.find((item: any) => item.callId === step.callId);
			assert(reread && (cut ? reread.details === undefined : reread.details?.outcome === "removed"), `the planted answer is what the room reads, got ${JSON.stringify(reread)}`);
		};

		// An older answer's row: Delete asks first; Keep it leaves them; Delete takes them out of the archive for good.
		await plantOldAnswer(OFFICE);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		// The delete's row named the same notes before its Undo: the older answer's row is the newer one, from the archive.
		await lineHolding(page, OFFICE[0]!, 2);
		assert(await closedWords(rowWith(page, OFFICE[0]!).last()) === FORGET_LINE["taken-out"], "the older answer's line says the notes were taken out");
		await (await button(page, OFFICE[0]!, FORGOTTEN_DELETE_LABEL)).click();
		const question = page.getByRole("group", { name: forgottenDeleteQuestion(4) });
		await question.waitFor({ timeout: 5_000 });
		const asked = await question.innerText();
		assert(asked.includes(archivedDeleteBody(4, false)) && !asked.includes(archivedDeleteBody(4)), `on the desktop the question promises nothing of them stays, got ${JSON.stringify(asked)}`);
		await shot(page, "delete-asks-desktop-light");
		await question.getByRole("button", { name: FORGOTTEN_KEEP_LABEL, exact: true }).click();
		await (await button(page, OFFICE[0]!, FORGOTTEN_DELETE_LABEL)).waitFor({ timeout: 5_000 });
		const archived = await inArchive();
		assert(OFFICE.every((text) => archived.includes(text)), "Keep it leaves the notes in the archive");
		await (await button(page, OFFICE[0]!, FORGOTTEN_DELETE_LABEL)).click();
		await question.getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		await page.getByRole("status").filter({ hasText: FORGOTTEN_DELETED_LINE }).waitFor({ timeout: 10_000 });
		const left = await inArchive();
		const memory = await inMemory();
		assert(OFFICE.every((text) => !left.includes(text) && !memory.includes(text)), `Delete takes them out of the archive and they are not in memory, got archive ${JSON.stringify(left)}`);
		await shot(page, "deleted-desktop-light");
		pass("an older answer's row: Delete asks first; Keep it leaves them; Delete takes them out for good and the row says so");
		await page.context().close();

		// The first archive read fails; once the room's connection is back, the row reads it again and shows.
		const PLANTS = "Waters the office plants on Mondays.";
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: PLANTS }) })).status < 300, "the plants note is added");
		await plantOldAnswer([PLANTS]);
		let failArchive = true;
		let failedReads = 0;
		const sockets: Array<{ close: () => Promise<void> }> = [];
		page = await openRoom(browser, desktop(1280), undefined, async (opening) => {
			await opening.route(/\/memory\/archive\?/, (route) => {
				if (!failArchive) return route.fallback();
				failedReads += 1;
				return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) });
			});
			await opening.routeWebSocket(/\/ws\?/, (socket) => { socket.connectToServer(); sockets.push(socket); });
		});
		shown = page;
		await waitUntil(() => failedReads > 0, "the first archive read fails");
		await page.locator(".messages").getByText(model.roomAnswer).last().waitFor({ timeout: 15_000 });
		assert(await rowWith(page, PLANTS).count() === 0, "with the archive unread, the older answer's row doesn't show");
		failArchive = false;
		const before = sockets.length;
		await sockets.at(-1)!.close();
		await waitUntil(() => sockets.length > before, "the room's connection comes back");
		await lineHolding(page, PLANTS);
		assert(await (await button(page, PLANTS, HISTORY_UNDO_LABEL)).count() === 1, "the row read again has Undo");
		pass("a failed archive read is read again once the room's connection is back, and the row shows");
		await page.context().close();

		// An older answer cut between a forget of four notes' save and its result: the step was saved with no result, and its
		// line is drawn from the archive rows that name it, and opened shows every note.
		const DESK = ["Has lunch at noon.", "Parks on level two.", "Uses the standing desk.", "Leaves at five on Thursdays."];
		for (const text of DESK) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
		await plantOldAnswer(DESK, true);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await lineHolding(page, DESK[0]!);
		assert(await (await button(page, DESK[0]!, HISTORY_UNDO_LABEL)).count() === 1, "the cut answer's line has Undo");
		assert(JSON.stringify(await shownNotes(page, DESK[0]!)) === JSON.stringify(DESK), `all four notes show, got ${JSON.stringify(await shownNotes(page, DESK[0]!))}`);
		// Its step, opened, never says nothing was taken out: with no result, what it did is unknown, and the row shows it.
		const cutCard = page.locator(".wk-card").filter({ hasText: /out of memory/ }).last();
		const cutHead = cutCard.locator("button.wk-head");
		if ((await cutHead.count()) && (await cutHead.getAttribute("aria-expanded")) === "false") await cutHead.click();
		const cutOpen = cutCard.locator("button.wk-open");
		if ((await cutOpen.count()) && (await cutOpen.first().getAttribute("aria-expanded")) === "false") await cutOpen.first().click();
		const cutWords = (await cutCard.innerText()).replace(/\s+/g, " ");
		assert(!cutWords.includes(FORGET_STEP_NOTHING_LINE), `the cut step doesn't say nothing was taken out, got ${JSON.stringify(cutWords)}`);
		await shot(page, "cut-before-result-desktop-light");
		pass("an answer cut before its forget's result still shows its line, from the archive, and opened shows every note");

		// Delete goes one note at a time: the second is refused as changed since the question (sent as the question had
		// said it goes from the archive alone), after the first is gone. The row says what went and what stayed, and
		// Delete again takes the rest. The press's own read of the archive is held until a change heard meanwhile (another
		// window adds a note) has started a newer read: the first read to land asks the question anew all the same.
		let deletes = 0;
		let refusals = 0;
		await page.route(/\/memory\/archive\/[^/?]+\?/, async (route) => {
			if (route.request().method() !== "DELETE") return route.fallback();
			deletes += 1;
			if (deletes !== 2 && deletes !== 4) return route.fallback();
			const answer = await route.fetch({ url: `${route.request().url()}&inUse=1` });
			refusals += 1;
			return route.fulfill({ response: answer });
		});
		let pressRead: "to hold" | "held" | "gone on" = "to hold";
		let readsWhileHeld = 0;
		const archiveRead = /\/memory\/archive\?/;
		const holdPressRead = async (route: Route) => {
			if (route.request().method() !== "GET" || refusals === 0 || pressRead === "gone on") return route.fallback();
			if (pressRead === "held") { readsWhileHeld += 1; return route.fallback(); }
			pressRead = "held";
			const added = await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "Waters the plants on Mondays." }) });
			assert(added.status < 300, "another window adds a note while the press's read is held");
			await waitUntil(() => readsWhileHeld > 0, "the change heard starts a newer read of the archive", 10_000);
			pressRead = "gone on";
			return route.fallback();
		};
		await page.route(archiveRead, holdPressRead);
		await (await button(page, DESK[0]!, FORGOTTEN_DELETE_LABEL)).click();
		await page.getByRole("group", { name: forgottenDeleteQuestion(4) }).getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		const refused = rowWith(page, DESK[1]!).getByRole("alert");
		await refused.waitFor({ timeout: 10_000 });
		const said = await refused.innerText();
		const afterRefusal = await inArchive();
		assert(deletes === 2 && refusals === 1 && !afterRefusal.includes(DESK[0]!) && DESK.slice(1).every((text) => afterRefusal.includes(text)), `the first note went and the refused one and the rest stayed, got ${deletes} deletes, archive ${JSON.stringify(afterRefusal)}`);
		assert(said === forgottenDeletedSome(1, 4) && said === "1 of 4 notes was deleted. One changed meanwhile, so 3 stayed: try Delete again.", `the row says one went and three stayed, got ${JSON.stringify(said)}`);
		await waitUntil(async () => JSON.stringify(await shownNotes(page, DESK[1]!)) === JSON.stringify(DESK.slice(1)), "the row shows the three that stayed");
		await waitUntil(() => pressRead === "gone on", "the press's read goes on once a newer one has started");
		const again = page.getByRole("group", { name: forgottenDeleteQuestion(3) });
		await waitUntil(async () => (await again.count()) === 1, "the question asks anew, naming the three notes left");
		await shot(page, "delete-partly-refused-desktop-light");
		// A question she opens again after that is left alone by a read since, as one asked before any press is: here the
		// archive read again leaves out the fourth note, and the question still names the three it asked about.
		await page.unroute(archiveRead, holdPressRead);
		await again.getByRole("button", { name: FORGOTTEN_KEEP_LABEL, exact: true }).click();
		await (await button(page, DESK[1]!, FORGOTTEN_DELETE_LABEL)).click();
		await again.waitFor({ timeout: 10_000 });
		const withoutFourth = async (route: Route) => {
			if (route.request().method() !== "GET") return route.fallback();
			const answer = await route.fetch();
			const read = await answer.json();
			await route.fulfill({ response: answer, json: { ...read, entries: (read.entries as Array<{ text: string }>).filter((entry) => entry.text !== DESK[3]) } });
		};
		await page.route(archiveRead, withoutFourth);
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "Takes the stairs, not the lift." }) })).status < 300, "another window adds a note under the open question");
		await waitUntil(async () => JSON.stringify(await shownNotes(page, DESK[1]!)) === JSON.stringify(DESK.slice(1, 3)), "the row read again shows two notes");
		assert(await again.count() === 1, `the question opened again still names three notes, got ${JSON.stringify(await rowWith(page, DESK[1]!).locator(".forgotten-row-confirm > span").allInnerTexts())}`);
		await page.unroute(archiveRead, withoutFourth);
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "Keeps a spare charger in the drawer." }) })).status < 300, "another window adds a note once the archive reads as it is");
		await waitUntil(async () => JSON.stringify(await shownNotes(page, DESK[1]!)) === JSON.stringify(DESK.slice(1)), "the row read again shows the three notes once more");
		// Its press is refused on its second note too, after the first went, and every read of the archive fails from its
		// first note on, the press's own and those a change heard starts. She opens the question again before any read
		// lands, from the notes the row still shows, and the read that lands after that leaves her question alone as well.
		let readsFail = true;
		let readsFailed = 0;
		const failReads = (route: Route) => {
			if (route.request().method() !== "GET" || deletes < 3 || !readsFail) return route.fallback();
			readsFailed += 1;
			return route.abort();
		};
		await page.route(archiveRead, failReads);
		await again.getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		await rowWith(page, DESK[2]!).getByRole("alert").filter({ hasText: forgottenDeletedSome(1, 3) }).waitFor({ timeout: 10_000 });
		await waitUntil(() => readsFailed > 0, "the press's own read of the archive fails");
		await again.getByRole("button", { name: FORGOTTEN_KEEP_LABEL, exact: true }).click();
		await (await button(page, DESK[2]!, FORGOTTEN_DELETE_LABEL)).click();
		await again.waitFor({ timeout: 10_000 });
		readsFail = false;
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "Locks the bike in the yard." }) })).status < 300, "another window adds a note under the question opened after the failed read");
		await waitUntil(async () => JSON.stringify(await shownNotes(page, DESK[2]!)) === JSON.stringify(DESK.slice(2)), "the row read again shows the two notes left");
		assert(await again.count() === 1, `the question opened after the failed read still names three notes, got ${JSON.stringify(await rowWith(page, DESK[2]!).locator(".forgotten-row-confirm > span").allInnerTexts())}`);
		await page.unroute(archiveRead, failReads);
		await again.getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		await page.getByRole("status").filter({ hasText: FORGOTTEN_DELETED_LINE }).waitFor({ timeout: 10_000 });
		const afterAgain = await inArchive();
		assert(DESK.every((text) => !afterAgain.includes(text)), `Delete again takes the rest, got archive ${JSON.stringify(afterAgain)}`);
		assert(forgottenDeletedSome(3, 4) === "3 of 4 notes were deleted. The last one changed meanwhile, so it stayed: try Delete again.", "the last note refused reads as one");
		pass("a Delete refused on its second note, after the first went, says one went and three stayed; Delete again takes the rest");
		await page.context().close();

		// A Delete's question keeps what it asked. Read while the first note's id was a note in use's, the archive read again
		// under the open question says otherwise and has the second note brought back. The question's words stay, and its
		// press sends the first note as the question had it, so the server, where no note in use has that id, refuses it:
		// nothing is deleted, the row says why, and the question asks anew from the archive as it is now.
		const BAY = ["Parks in bay four.", "Charges the van overnight."];
		for (const text of BAY) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
		await plantOldAnswer(BAY);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await lineHolding(page, BAY[0]!);
		let underIdInUse = true;
		await page.route(/\/memory\/archive(\?|$)/, async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			const answer = await route.fetch();
			const read = await answer.json();
			const entries = (read.entries as Array<{ text: string }>).flatMap((entry) => (entry.text === BAY[0] && underIdInUse ? [{ ...entry, idInUse: true }] : entry.text === BAY[1] && !underIdInUse ? [] : [entry]));
			await route.fulfill({ response: answer, json: { ...read, entries } });
		});
		await page.reload();
		await lineHolding(page, BAY[0]!);
		await (await button(page, BAY[0]!, FORGOTTEN_DELETE_LABEL)).click();
		const bayQuestion = rowWith(page, BAY[0]!).locator(".forgotten-row-confirm > span");
		const bayAsked = (await bayQuestion.innerText()).trim();
		assert(bayAsked === `${forgottenDeleteQuestion(2)} ${archivedDeleteBody(2, false)}`, `the question names both notes, got ${JSON.stringify(bayAsked)}`);
		underIdInUse = false;
		const vanKey = await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: "The van key hangs by the door." }) });
		assert(vanKey.status < 300 && (await api(`/api/persistent-agents/${agentId}/memory/entries/${encodeURIComponent(String(vanKey.body?.entry?.id))}`, { method: "DELETE" })).status === 200, "another window adds a note and archives it");
		await waitUntil(async () => (await closedWords(rowWith(page, BAY[0]!))) === FORGET_LINE["taken-out"], "the archive is read again under the open question");
		const bayStill = (await bayQuestion.innerText()).trim();
		assert(bayStill === bayAsked, `the open question's words stay as asked, got ${JSON.stringify(bayStill)}`);
		const baySent = page.waitForRequest((request) => request.method() === "DELETE" && new URL(request.url()).pathname.includes("/memory/archive/"));
		await rowWith(page, BAY[0]!).locator(".forgotten-row-confirm").getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		const bayUrl = new URL((await baySent).url());
		assert(bayUrl.searchParams.get("inUse") === "1", `the press sends the first note as its question had it, got ${bayUrl.search}`);
		const bayRefused = rowWith(page, BAY[0]!).getByRole("alert");
		await bayRefused.waitFor({ timeout: 10_000 });
		assert((await bayRefused.innerText()).trim() === DELETE_CHANGED_SENTENCE, `the row says why nothing was deleted, got ${JSON.stringify(await bayRefused.innerText())}`);
		const afterBay = await inArchive();
		assert(BAY.every((text) => afterBay.includes(text)), `nothing was deleted, got archive ${JSON.stringify(afterBay)}`);
		await waitUntil(async () => (await bayQuestion.innerText()).trim() === `${forgottenDeleteQuestion(1)} ${archivedDeleteBody(1, false)}`, "the question asks anew from the archive as it is now");
		pass("a Delete's question keeps its words when the archive is read again under it, and its press sends what it showed, so a changed note is refused, nothing is deleted, and it asks anew");
		await page.context().close();

		// History leads to a delete asked in the chat, and to a part of a note kept, while its line is in the chat: a press
		// brings the line into view, opened. Once the conversation is forgotten, the rows are their words alone.
		const CALL = "Has a standing call at noon on Tuesdays.";
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: CALL }) })).status < 300, "the call note is added");
		page = await openRoom(browser, desktop(1280));
		shown = page;
		model.roomLegs.push([{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: "please forget that the call is on Tuesdays", notes: [], shorten: [{ note: CALL, keep: "Has a standing call at noon." }] } }]);
		await page.locator("textarea").first().fill("please forget that the call is on Tuesdays, thanks.");
		await sendFromBox(page);
		const partCard = page.locator(".wk-ask").filter({ hasText: FORGET_ASK_TITLE });
		await partCard.waitFor({ timeout: 15_000 });
		assert(JSON.stringify([await partCard.locator("li").allInnerTexts(), await partCard.locator("del").allInnerTexts()]) === JSON.stringify([[CALL], ["on Tuesdays"]]) && (await partCard.innerText()).includes(`${FORGET_ASK_STAYS_LINE} Has a standing call at noon.`), `the question shows the note whole, with what goes struck out, got ${JSON.stringify(await partCard.innerHTML())}`);
		await shot(page, "question-part-desktop-light");
		const linesBefore = await rows(page).count();
		await partCard.getByRole("button", { name: /^Allow/ }).click();
		await waitForTurnSettled(api, agentId, "the kept part's answer ends");
		const keptLine = rows(page).last();
		await waitUntil(async () => (await rows(page).count()) > linesBefore, "the kept part's line lands");
		assert(await closedWords(keptLine) === FORGET_LINE.deleted, `the kept part's line says that something was deleted, and none of its words, got ${JSON.stringify(await closedWords(keptLine))}`);
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		// The second line of the chat is that of the four notes. Its delete was undone above, so after the reload it reads back.
		const fourLine = rows(page).nth(1).filter({ hasText: FORGET_LINE.back });
		await fourLine.first().waitFor({ timeout: 15_000 });
		await openRoomPanel(page, "Files");
		await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
		await toMemory(page);
		await toView(page, "history");
		const toLine = (words: string | RegExp) => memoryPanel(page).locator("button.memory-change-to-line").filter({ hasText: words });
		await toLine(chatDeleteWords(4)).first().waitFor({ timeout: 15_000 });
		await shot(page, "history-leads-to-line-desktop-light");
		const fourHead = fourLine.first().locator("button.learned-line-head");
		assert((await fourHead.getAttribute("aria-expanded")) === "false", "the line is closed before the press");
		await toLine(chatDeleteWords(4)).first().click();
		await waitUntil(async () => (await fourHead.getAttribute("aria-expanded")) === "true" && await fourHead.evaluate((head) => head === document.activeElement), "the press opens the delete's line and puts the keyboard on it");
		const inView = await fourLine.first().evaluate((line) => { const box = line.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; });
		assert(inView && JSON.stringify(await fourLine.first().locator(".learned-notes li").allInnerTexts()) === JSON.stringify(OFFICE), "the delete's line is in view, opened, with its notes");
		await shot(page, "history-led-to-line-desktop-light");
		const keptHead = keptLine.locator("button.learned-line-head");
		const keptLinks = memoryPanel(page).locator(".memory-change").filter({ has: page.locator("button.memory-change-to-line") }).filter({ hasText: /Tuesdays|standing call/ });
		await keptLinks.first().waitFor({ timeout: 10_000 });
		await keptLinks.first().locator("button.memory-change-to-line").click();
		await waitUntil(async () => (await keptHead.getAttribute("aria-expanded")) === "true", "the kept part's row opens its line");
		assert((await keptLine.locator(".learned-notes li").innerText()).includes("Now: Has a standing call at noon."), "opened, the kept part's line shows the note and what it says now");
		pass("History's row for a delete or a kept part asked in the chat brings its line into view, opened, with the keyboard on it");
		// Undo of the kept part puts the whole note back: the opened line no longer says what it says now.
		const callLine = rows(page).filter({ hasText: CALL });
		await callLine.getByRole("button", { name: /^Undo(: |$)/ }).click();
		await waitUntil(async () => (await closedWords(callLine)) === FORGET_LINE.back, "Undo of the kept part says the note is back");
		const undoneBody = await callLine.locator(".learned-notes li").innerText();
		assert(undoneBody.includes(CALL) && !undoneBody.includes(shortenedNowWords("Has a standing call at noon.")), `opened after Undo, the line shows the whole note and no shortened words, got ${JSON.stringify(undoneBody)}`);
		pass("after Undo of a kept part, the opened line shows the whole note back and not the shortened words");

		// A model whose call ids are long and hold "+", "/" and "=" (GPT through GitHub Copilot): Undo puts the note back
		// through the real route, the line says so, and after a reload it still reads back undone.
		const PARKING = "Parks in the blue garage on level two.";
		assert(LONG_CALL_ID.length === 498 && ["+", "/", "="].every((mark) => LONG_CALL_ID.includes(mark)), "the id is as such a model sends it");
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: PARKING }) })).status < 300, "the parking note is added");
		await ask("please forget where I park", [PARKING], page, LONG_CALL_ID);
		const parkingLine = rowWith(page, PARKING);
		await lineHolding(page, PARKING);
		assert(String((await savedForgets()).at(-1)?.callId) === LONG_CALL_ID && !(await inMemory()).includes(PARKING), "the step carries the long id, and the note is deleted");
		await (await button(page, PARKING, HISTORY_UNDO_LABEL)).click();
		await waitUntil(async () => (await closedWords(parkingLine)) === FORGET_LINE.back, "Undo with the long id says the note is back").catch(async () => { throw new Error(`Undo with the long id says the note is back, got ${JSON.stringify(await closedWords(parkingLine))} ${JSON.stringify(await parkingLine.innerText())}`); });
		assert((await inMemory()).filter((text) => text === PARKING).length === 1, "Undo put the note back in memory, once");
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		const parkingReloaded = rowWith(page, PARKING);
		await waitUntil(async () => (await openAll(page), await parkingReloaded.count()) === 1 && (await closedWords(parkingReloaded)) === FORGET_LINE.back, "after a reload the long id's line reads back undone");
		// The line offers Undo until its notes are read, so its button may go a moment after its words come.
		await waitUntil(async () => (await parkingReloaded.getByRole("button", { name: /^Undo/ }).count()) === 0, "after a reload it offers no Undo");
		pass("a call id of 498 characters with \"+\", \"/\" and \"=\": Undo puts the note back once, the line says so, and after a reload it reads back undone");
		await page.context().close();

		// With Learning off the room still deletes a note the person asks for, as with it on: the line with Undo, still there
		// after a reload, History's row leads to the line, and Undo puts the note back. Learning goes on again for the rest.
		const BUDGET = "The budget for the spring fair is 12,000 euros.";
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: BUDGET }) })).status < 300, "the budget note is added");
		const learningOff = await api(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
		assert(learningOff.status === 200 && learningOff.body?.on === false, `Learning is switched off, got ${learningOff.status} ${JSON.stringify(learningOff.body)}`);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await toMemory(page);
		await waitUntil(async () => (await learningShown(page)) === false, "the page shows Learning off");
		await ask("Delete the note about the budget", [BUDGET]);
		const budgetLine = rowWith(page, BUDGET);
		await lineHolding(page, BUDGET);
		assert(await closedWords(budgetLine) === FORGET_LINE.deleted, `with Learning off the line says it was deleted, got ${JSON.stringify(await closedWords(budgetLine))}`);
		await shot(page, "learning-off-deleted-desktop-light");
		assert(!(await inMemory()).includes(BUDGET) && !(await inArchive()).includes(BUDGET), "the note is in neither memory nor the archive");
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await lineHolding(page, BUDGET);
		assert(await closedWords(rowWith(page, BUDGET)) === FORGET_LINE.deleted, "after a reload the line still says it was deleted");
		await openRoomPanel(page, "Files");
		await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
		await toMemory(page);
		await toView(page, "history");
		const budgetToLine = memoryPanel(page).locator("button.memory-change-to-line").filter({ hasText: chatDeleteWords(1) }).first();
		await budgetToLine.waitFor({ timeout: 15_000 });
		await budgetToLine.click();
		await waitUntil(async () => rowWith(page, BUDGET).evaluate((line) => line.contains(document.activeElement)), "History's newest delete row leads to the budget's line, with the keyboard on it");
		await shot(page, "learning-off-history-led-to-line-desktop-light");
		// The row in All changes has the line's own Undo, and offers it no more once the note is back.
		const budgetRow = memoryPanel(page).locator(".memory-change").filter({ hasText: chatDeleteWords(1) }).first();
		const undosOffered = async () => memoryPanel(page).getByRole("button", { name: `${HISTORY_UNDO_LABEL}: ${chatDeleteWords(1)}`, exact: true }).count();
		const offered = await undosOffered();
		await budgetRow.getByRole("button", { name: `${HISTORY_UNDO_LABEL}: ${chatDeleteWords(1)}`, exact: true }).click();
		await waitUntil(async () => (await undosOffered()) === offered - 1, "the undone delete offers no Undo in All changes");
		await saysBack(page, BUDGET);
		assert((await inMemory()).filter((text) => text === BUDGET).length === 1, "Undo put the note back in memory, once");
		pass("with Learning off a note the person asks for is deleted with the line and Undo, kept after a reload; History's row leads to the line, and its own Undo puts the note back");
		await page.context().close();
		const learningOn = await api(`/api/persistent-agents/${agentId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
		assert(learningOn.status === 200 && learningOn.body?.on === true, `Learning is switched on again, got ${learningOn.status} ${JSON.stringify(learningOn.body)}`);

		// The conversation forgotten: its lines are gone, and History's rows are their words alone.
		const conversationId = String((await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`)).body?.runtime?.activeThreadId ?? "");
		const preview = await api(`/api/persistent-agents/${agentId}/memento`, { method: "POST", body: JSON.stringify({ conversationId, preview: true }) });
		assert(preview.status === 200, `the Forget's question is answered, got ${preview.status} ${JSON.stringify(preview.body)}`);
		const gone = await api(`/api/persistent-agents/${agentId}/memento`, { method: "POST", body: JSON.stringify({ conversationId, clears: preview.body.questionKey }) });
		assert(gone.status === 200, `the conversation is forgotten, got ${gone.status} ${JSON.stringify(gone.body)}`);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await openRoomPanel(page, "Files");
		await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
		await toMemory(page);
		await toView(page, "history");
		await memoryPanel(page).locator(".memory-change-words").filter({ hasText: chatDeleteWords(4) }).first().waitFor({ timeout: 15_000 });
		assert(await rows(page).count() === 0 && await memoryPanel(page).locator("button.memory-change-to-line").count() === 0, "with the conversation forgotten, no line is in the chat and no History row is a way to one");
		await shot(page, "history-without-line-desktop-light");
		pass("once the conversation is forgotten, History's rows for deletes asked in the chat are their words alone");
		await page.context().close();

		// Older answers whose model's call ids were long: their archive rows hold the whole id, and their lines still find
		// them; Undo puts one's note back and Delete takes the other's out for good.
		const OLD_LONG = ["Orders the team's coffee beans.", "Waters the balcony herbs."];
		for (const text of OLD_LONG) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
		await plantOldAnswer([OLD_LONG[0]!], false, longCallId("a"));
		await plantOldAnswer([OLD_LONG[1]!], false, longCallId("b"));
		assert((await api(`/api/persistent-agents/${agentId}/memory/archive?limit=200`)).body.entries.filter((entry: any) => String(entry.askedIn ?? "").length > 498).length === 2, "the archive rows hold the whole ids");
		page = await openRoom(browser, desktop(1280));
		shown = page;
		await lineHolding(page, OLD_LONG[0]!);
		await lineHolding(page, OLD_LONG[1]!);
		await (await button(page, OLD_LONG[0]!, HISTORY_UNDO_LABEL)).click();
		await waitUntil(async () => (await inMemory()).includes(OLD_LONG[0]!) && !(await inArchive()).includes(OLD_LONG[0]!), "Undo under the older long-id answer puts its note back");
		await (await button(page, OLD_LONG[1]!, FORGOTTEN_DELETE_LABEL)).click();
		await page.getByRole("group", { name: forgottenDeleteQuestion(1) }).getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).click();
		await waitUntil(async () => !(await inArchive()).includes(OLD_LONG[1]!) && !(await inMemory()).includes(OLD_LONG[1]!), "Delete under the older long-id answer takes its note out for good");
		pass("older answers with long call ids: their lines find their archive rows; Undo puts the note back and Delete takes the other out for good");
		await page.context().close();

		// On a shared server the row stays as it was before the desktop's line: the notes, up to three and "and N more",
		// with Undo and Delete, shown without a press.
		const SHELF = ["Orders paper on the first Monday.", "Keeps the spare keys in the top drawer.", "Signs for parcels at reception.", "Books the large room for reviews."];
		for (const text of SHELF) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
		await plantOldAnswer(SHELF);
		page = await openRoom(browser, desktop(1280), undefined, async (opening) => {
			await opening.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true }) }));
		});
		shown = page;
		const shelfRow = page.locator(".forgotten-row").filter({ hasText: SHELF[0]! });
		await shelfRow.waitFor({ timeout: 15_000 });
		assert((await shelfRow.locator(".system-line-text").first().innerText()).trim() === FORGOTTEN_ROW_LEAD, `the row leads with its words as before, got ${JSON.stringify(await shelfRow.innerText())}`);
		assert(JSON.stringify((await shelfRow.locator(".forgotten-row-notes li").allInnerTexts()).map((line) => line.trim())) === JSON.stringify(SHELF.slice(0, 3)), `the row lists the first three notes, got ${JSON.stringify(await shelfRow.locator(".forgotten-row-notes li").allInnerTexts())}`);
		assert(await shelfRow.getByRole("button", { name: forgottenRowMore(1), exact: true }).isVisible(), "the row offers the one more note");
		assert(await shelfRow.getByRole("button", { name: HISTORY_UNDO_LABEL, exact: true }).isVisible() && await shelfRow.getByRole("button", { name: FORGOTTEN_DELETE_LABEL, exact: true }).isVisible(), "Undo and Delete show without a press");
		assert(await rowWith(page, SHELF[0]!).count() === 0, "the row is not a line that opens");
		await shot(page, "shared-server-row-desktop-light");
		await shelfRow.getByRole("button", { name: HISTORY_UNDO_LABEL, exact: true }).click();
		await page.getByRole("status").filter({ hasText: FORGOTTEN_BACK_LINE }).waitFor({ timeout: 10_000 });
		const shelfBack = await inMemory();
		assert(SHELF.every((text) => shelfBack.includes(text)), `Undo puts the four notes back, got ${JSON.stringify(shelfBack)}`);
		pass("on a shared server the forget's row is as before: three notes and \"and N more\", Undo and Delete shown, and Undo says the notes are back");
		await page.context().close();

		// A gateway that sends a call with an empty id, then the same id ("call_0") in three answers: each forget's step shows
		// once, its line says what was deleted, and the earlier answers' lines stay, with Undo; after a reload the same; Undo
		// under each puts its note back.
		const GATEWAY = ["Brings a red umbrella on rainy days.", "Waters the cactus on Fridays.", "Signs emails with initials.", "Takes the early bus on Tuesdays."];
		for (const text of GATEWAY) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
		page = await openRoom(browser, desktop(1280));
		shown = page;
		const forgetSteps = () => page.locator('.steps-beside .wk-turn:not([data-steps*=" "])');
		/** Her request to forget one note, the stand-in sending its call under `callId` as the gateway does. */
		const askSent = async (note: string, callId: string) => {
			const text = `please forget this note: ${note}`;
			const answers = await answersShown(page, agentId);
			const steps = await forgetSteps().count();
			model.roomLegs.push([{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: text, notes: [note] }, id: callId }]);
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
			await page.locator(".wk-ask").filter({ hasText: note }).getByRole("button", { name: /^Allow/ }).click({ timeout: 15_000 });
			await waitForTurnSettled(api, agentId, `the answer to "${text}" ends`);
			await waitUntil(async () => (await page.locator(".messages").getByText(model.roomAnswer).count()) === answers + 1, "the whole answer shows");
			assert(await forgetSteps().count() === steps + 1, `the forget's step shows once, got ${(await forgetSteps().count()) - steps}`);
		};
		/** Every gateway line shows once, saying its note was deleted, with Undo. */
		const eachLine = async (label: string) => {
			for (const text of GATEWAY) {
				await lineHolding(page, text);
				const line = rowWith(page, text);
				assert(await line.count() === 1 && (await closedWords(line)).length > 0 && (await line.innerText()).includes(text), `${label}: one line holds "${text}", got ${await line.count()}`);
				assert(await (await button(page, text, HISTORY_UNDO_LABEL)).count() === 1, `${label}: the line of "${text}" has Undo`);
			}
		};
		await askSent(GATEWAY[0]!, "");
		await waitUntil(async () => (await openAll(page), await rowWith(page, GATEWAY[0]!).count()) === 1, "the line of the call sent with an empty id shows");
		assert(await closedWords(rowWith(page, GATEWAY[0]!)) === FORGET_LINE.deleted, `the line says the note was deleted, got ${JSON.stringify(await closedWords(rowWith(page, GATEWAY[0]!)))}`);
		for (const text of GATEWAY.slice(1)) await askSent(text, "call_0");
		const afterForgets = await inMemory();
		assert(GATEWAY.every((text) => !afterForgets.includes(text)), `each forget deleted its own note, got ${JSON.stringify(afterForgets)}`);
		await eachLine("as the answers come");
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await eachLine("after a reload");
		for (const text of GATEWAY) {
			await (await button(page, text, HISTORY_UNDO_LABEL)).click();
			await saysBack(page, text);
		}
		const back = await inMemory();
		assert(GATEWAY.every((text) => back.filter((note) => note === text).length === 1), `Undo under each line puts its note back, once, got ${JSON.stringify(back)}`);
		pass("a gateway that sends an empty call id, then \"call_0\" in three answers: each step shows once, each line opens to what it deleted, the earlier lines stay, after a reload too, and Undo under each puts its note back");
		await page.context().close();
	} catch (error) {
		if (shown) await shown.screenshot({ path: path.join(tempRoot, "failed.png") }).catch(() => {});
		throw error;
	} finally {
		await browser.close();
	}
	console.log(`forget in chat page smoke passed (${passed} rows)`);
} catch (error) {
	console.error(output.join("").split("\n").filter((line) => !line.includes("token=")).join("\n").slice(-4000));
	console.error(`stand-in: ${model.roomRequests.length} room requests`);
	console.error(error);
	process.exitCode = 1;
} finally {
	model.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
