// The question before a room deletes notes, in the real page, on a served room whose chat model is a local stand-in:
// - the notes stand as a list with points, in the text's own colour; a note that loses only a part stands whole, with
//   what goes struck out, and beside it one that goes whole is struck out too;
// - Enter deletes nothing, in the box or on the page, and Allow doesn't say that it would; Esc keeps the notes, and the
//   room is told that this was the person's choice; Allow reached with Tab takes Enter;
// - a page closed while the question waits deletes nothing; opened again it still asks, and Allow deletes;
// - a message sent in place of an answer keeps the notes, and is answered; so does Stop, and nothing goes later;
// - under an answer that fills the chat it comes wholly into view by itself, in a large and a narrow window; who has read
//   further up stays there and has a button that shows it.
// FORGET_QUESTION_SHOTS=<folder> also writes the pictures. Offline; throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { markWhatsNewSeen, withPanelClosed } from "./smoke-open-app.js";
import { plantLearnStart, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { DARK, desktop } from "./settings-look-smoke-parts.js";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME } from "../src/persistent-room-tool-policy.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("forget question page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ROOM = "Forget Question Room";
const MODEL_ID = "room-model";
const TITLE = "Take these notes out of memory?";
const waitUntil = waitEvery(100, 20_000);
const shotsDir = process.env.FORGET_QUESTION_SHOTS ? path.resolve(process.env.FORGET_QUESTION_SHOTS) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

const TEA = "Likes green tea in the afternoon.";
const GUEST = "Selma has a sister in Bergen and brings the salads to the summer party.";
const GUEST_STAYS = "Selma has a sister in Bergen.";
const PARTY = "The summer party is on 14 August.";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forget-question-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });

const model = await startLearnModel();
model.roomAnswer = "All right.";
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: MODEL_ID, contextWindow: 128_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: { ...smokeHomeEnv(home), ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot } });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

let passed = 0;
let page: Page | undefined;
const pass = (label: string) => { passed += 1; console.log(`  ok  ${label}`); };

try {
	await waitForServer(server, baseUrl, 30_000);
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `the room is created, got ${created.status}`);
	const agentId = String(created.body.agent.id);
	plantLearnStart(path.join(agentsRoot, agentId), null);
	for (const text of [TEA, GUEST, PARTY]) assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
	const inMemory = async (): Promise<string[]> => (await api(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries.map((entry: any) => String(entry.text)));
	const allThere = async () => { const now = await inMemory(); return [TEA, GUEST, PARTY].every((text) => now.includes(text)); };
	await markWhatsNewSeen(baseUrl);

	const browser = withPanelClosed(await chromium.launch());
	try {
		const openRoom = async (theme?: typeof DARK): Promise<Page> => {
			const context = await browser.newContext(desktop(1280, 900, theme));
			await context.addInitScript("globalThis.__name = (target) => target");
			const opened = await context.newPage();
			await opened.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await opened.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			await opened.locator("textarea").first().waitFor({ timeout: 15_000 });
			page = opened;
			return opened;
		};
		const card = (on: Page) => on.locator(".wk-ask").filter({ hasText: TITLE });
		const shot = async (on: Page, name: string) => { if (shotsDir) await card(on).screenshot({ path: path.join(shotsDir, `${name}.png`) }); };
		/** Asks to forget, and waits for the question. */
		const ask = async (on: Page, text: string, args: { notes: string[]; shorten?: Array<{ note: string; keep: string }> }) => {
			const call = [{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: text, ...args } }];
			// Selma's note says "party" too: the room is told of it first, and means the party's alone.
			model.roomLegs.push(...(args.notes.join() === PARTY && !args.shorten ? [call, call] : [call]));
			await on.locator("textarea").first().fill(text);
			await sendFromBox(on);
			await card(on).waitFor({ timeout: 15_000 });
		};
		const settled = (what: string) => waitForTurnSettled(api, agentId, what);
		const outcomes = async (): Promise<string[]> => {
			const threadId = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`)).body?.runtime?.activeThreadId;
			const items: any[] = (await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(String(threadId))}`)).body?.thread?.items ?? [];
			return items.filter((item) => item.kind === "tool" && item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME).map((item) => String(item.details?.outcome ?? item.status));
		};

		let on = await openRoom();
		await ask(on, "please forget the salads and the green tea", { notes: [TEA], shorten: [{ note: GUEST, keep: GUEST_STAYS }] });
		const seen = await card(on).evaluate((element) => {
			const list = element.querySelector("ul")!;
			const colour = (of: Element) => getComputedStyle(of).color;
			return { notes: [...element.querySelectorAll("li")].map((each) => each.textContent), struck: [...element.querySelectorAll("del")].map((each) => each.textContent), marker: getComputedStyle(list).listStyleType, asText: colour(list) === getComputedStyle(document.body).color, muted: colour(element.querySelector("del")!) !== colour(list), words: (element as HTMLElement).innerText };
		});
		assert(JSON.stringify(seen.notes) === JSON.stringify([TEA, GUEST]) && JSON.stringify(seen.struck) === JSON.stringify([TEA, "and brings the salads to the summer party"]), `each note stands whole, with what goes struck out, got ${JSON.stringify(seen)}`);
		assert(seen.marker === "disc" && seen.asText && seen.muted && seen.words.includes("What is struck out goes, the rest stays.") && seen.words.includes(GUEST_STAYS), `a list with points in the text's colour, and a line on what is struck out, got ${JSON.stringify(seen)}`);
		await shot(on, "part-light");
		pass("the notes stand whole in a list, and what goes of one is struck out");

		// Enter in the empty box, then with nothing focused.
		assert(!/↵|Enter/.test(await card(on).getByRole("button", { name: /^Allow/ }).innerText()), "Allow doesn't say that Enter presses it");
		assert(await card(on).getByRole("button", { name: /^Allow/ }).evaluate((button) => button !== document.activeElement), "nor has it the focus");
		await on.locator("textarea").first().focus();
		await on.keyboard.press("Enter");
		await on.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await on.keyboard.press("Enter");
		await new Promise((done) => setTimeout(done, 700));
		assert(await card(on).isVisible() && await allThere(), "Enter answers nothing: the question stands and every note is there");
		const before = model.roomRequests.length;
		await on.keyboard.press("Escape");
		await settled("the answer after Esc ends");
		assert(await allThere() && (await outcomes()).join() === "declined", `Esc keeps the notes, got ${await outcomes()}`);
		const told = model.roomRequests.slice(before).map((request) => request.body).join("\n");
		assert(told.includes("the person chose to keep the notes") && told.includes("Say only that they stay") && !told.includes("did not say yes"), "the room is told that they chose to keep the notes");
		pass("Enter deletes nothing, Esc keeps the notes, and the room is told that this was the person's choice");

		// Reached with Tab, Allow is a button like any other.
		await ask(on, "please forget the green tea", { notes: [TEA] });
		assert(await card(on).locator("del").count() === 0 && (await card(on).locator("li").allInnerTexts()).join() === TEA, "a note that goes whole, alone, isn't struck out");
		await shot(on, "whole-light");
		await card(on).getByRole("button", { name: /^Deny/ }).focus();
		await on.keyboard.press("Tab");
		await on.keyboard.press("Enter");
		await settled("the answer after Allow ends");
		assert(!(await inMemory()).includes(TEA), "Allow reached with Tab takes Enter, and the note is deleted");
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: TEA }) })).status < 300, "the note is added again");
		pass("Allow reached with Tab takes Enter");

		// The page closed while the question waits.
		await ask(on, "please forget the green tea now", { notes: [TEA] });
		await on.context().close();
		await new Promise((done) => setTimeout(done, 1_500));
		assert(await allThere(), "with the page closed every note is there");
		on = await openRoom(DARK);
		await card(on).waitFor({ timeout: 15_000 });
		// For a moment the last picture of the chat may lie over it, with the same question.
		await waitUntil(async () => (await card(on).locator("li").allInnerTexts()).join() === TEA, "opened again, the page still asks about the same note");
		assert(await allThere(), "and every note is there");
		await shot(on, "back-dark");
		await card(on).getByRole("button", { name: /^Allow/ }).click();
		await settled("the answer after the way back ends");
		assert(!(await inMemory()).includes(TEA) && (await inMemory()).includes(GUEST) && (await inMemory()).includes(PARTY), "and Allow deletes that note, and no other");
		assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text: TEA }) })).status < 300, "the note is added again");
		pass("a page closed while the question waits deletes nothing; opened again it asks, and Allow deletes");

		// Another message in place of an answer, begun once the question could be read.
		await ask(on, "please forget the party", { notes: [PARTY] });
		await new Promise((done) => setTimeout(done, 2_200));
		await on.locator("textarea").first().pressSequentially("What time is it in Lima?");
		await card(on).getByText("Sending your message denies this step.").waitFor({ timeout: 5_000 });
		await sendFromBox(on);
		await waitUntil(async () => (await card(on).count()) === 0, "the question closes");
		await settled("the answer to the other message ends");
		await waitUntil(async () => model.roomRequests.some((request) => request.body.includes("What time is it in Lima?")), "the other message reaches the room");
		await settled("the other message is answered");
		assert(await allThere() && (await outcomes()).at(-1) !== "deleted", `a message in place of an answer keeps the note, got ${await outcomes()}`);
		pass("a message sent in place of an answer keeps the notes, and the room gets it");

		// Stop while the question waits.
		await ask(on, "please forget the party, really", { notes: [PARTY] });
		await on.locator(".stop-btn").click();
		await waitUntil(async () => (await card(on).count()) === 0, "Stop closes the question");
		await settled("the stopped answer ends");
		await new Promise((done) => setTimeout(done, 1_000));
		assert(await allThere() && (await outcomes()).at(-1) !== "deleted", `Stop keeps the note, then and later, got ${await outcomes()}`);
		await ask(on, "please forget the party after all", { notes: [PARTY] });
		await card(on).getByRole("button", { name: /^Allow/ }).click();
		await settled("the answer after Stop ends");
		assert(!(await inMemory()).includes(PARTY) && (await inMemory()).includes(GUEST), "asked anew, it asks again and deletes that note alone");
		pass("Stop while the question waits keeps the notes; asked anew, the room asks again");

		// Under an answer that fills the chat, and for who has read further up.
		const inSight = () => card(on).evaluate((element) => {
			const seen = (part: Element, y: number) => { const at = part.getBoundingClientRect(); return element.contains(document.elementFromPoint(at.left + 8, y < 0 ? at.bottom + y : at.top + y)); };
			return seen(element, 4) && seen(element, -4) && [...element.querySelectorAll("button")].every((button) => seen(button, 6));
		});
		const chat = on.locator(".transcript-turn").first().locator("..");
		for (const [width, height] of [[1440, 920], [520, 480]] as const) {
			await on.setViewportSize({ width, height });
			const long = Array.from({ length: 40 }, (_, i) => `${i + 1}. The offsite needs a venue by Friday, and Anna waits for the budget.`).join("\n");
			model.roomAnswer = long;
			await on.locator("textarea").first().fill("What is open?");
			await sendFromBox(on);
			await settled("the long answer ends");
			model.roomAnswer = "All right.";
			// It says much before it asks: the question comes in far under the message it answers.
			model.roomSaysFirst = long;
			await ask(on, "please forget the green tea", { notes: [TEA] });
			model.roomSaysFirst = "";
			await waitUntil(inSight, `at ${width} by ${height} the question comes wholly into view by itself`, 5_000);
			const show = on.getByRole("button", { name: "Show the question" });
			await waitUntil(async () => await show.count() === 0, "and no button lies over it", 5_000);
			if (shotsDir) await on.screenshot({ path: path.join(shotsDir, `in-view-${width}.png`) });
			await chat.hover();
			await on.mouse.wheel(0, -700);
			await show.waitFor({ timeout: 5_000 });
			assert(!await inSight(), "who reads further up is left there");
			await new Promise((done) => setTimeout(done, 600));
			if (shotsDir) await on.screenshot({ path: path.join(shotsDir, `further-up-${width}.png`) });
			await show.click();
			await waitUntil(inSight, "and the button brings the question into view", 5_000);
			await card(on).getByRole("button", { name: /^Deny/ }).click();
			await settled("the answer after No ends");
		}
		pass("a question that waits comes wholly into view, or a button shows it to who reads further up");
	} catch (error) {
		if (shotsDir) await (page as Page | undefined)?.screenshot({ path: path.join(shotsDir, "failed.png") }).catch(() => {});
		throw error;
	} finally {
		await browser.close();
	}
	console.log(`forget question page smoke passed (${passed} rows)`);
} catch (error) {
	console.error(output.join("").split("\n").filter((line) => !line.includes("token=")).join("\n").slice(-3000));
	console.error(error);
	process.exitCode = 1;
} finally {
	model.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
