// A question asked in the chat that exxperts is closed on, as the person meets
// it the next day: a real room, a scripted model and a practice shop on this
// computer. The room asks before it pays; exxperts stops, cleanly and then by
// a kill. After the start the sidebar and All rooms say which room
// stopped before the OK, what it was about and that it wasn't done; the room
// shows the same in place of its cut-answer line. Ask again sends the
// person's message anew, which asks anew, and only that yes pays; the chat
// then says what was allowed. Dismiss, the person's own message and Delete
// conversation each end it.
//
// STOPPED_QUESTION_SHOTS=<folder> keeps pictures, light and dark, wide and on a phone's width.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";

import { startPracticeSites } from "./practice-sites.js";
import { doorSaying } from "./smoke-all-rooms.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { askForget, authedFetch, keptPort, killSmokeServer, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("stopped question ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.STOPPED_QUESTION_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-stopped-question-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const shop = await startPracticeSites();
const output: string[] = [];
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Shopping", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

async function start() {
	const started = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
	started.stdout.on("data", (chunk) => output.push(String(chunk)));
	started.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(started, baseUrl, 60_000);
	return started;
}
let server = await start();

const ASKS = "Press “Pay CHF 120” on 127.0.0.1? This is a payment.";
const NOT_DONE = "Press “Pay CHF 120” on 127.0.0.1. This is a payment.";
const MARK = "Not done yet, needs your OK";
const orders = () => shop.received.filter((each) => each.includes("/order")).length;
type Row = { id: string; waitsForYou?: boolean; stoppedQuestion?: { asked: string; dismissed?: true }; activeThread?: { threadId: string } | null };
const roomRow = async (): Promise<Row> => (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Row[]).find((each) => each.id === roomId)!;
/** The question's file, by the name its piece has in the room's own folder. */
const kept = () => {
	const dir = path.join(agentsRoot, roomId, "runtime", "turn-pieces");
	return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".asked.json")) : [];
};

/** Presses Pay, the button's ref read from the page the room was last given. The room hears first that the form is empty, so it takes a second press before anyone is asked. */
const pressPay = (): GatewayCall[] => [{ name: "browser", arguments: { toJSON: () => {
	const texts = (JSON.parse(gateway.said.at(-1) ?? "[]") as Array<{ content?: unknown }>).map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content ?? "").replaceAll('\\"', '"').replaceAll("\\n", "\n")));
	const line = texts.join("\n").split("\n").reverse().find((each) => /button "Pay/.test(each)) ?? "";
	return { action: "click", ref: /\[ref=(\w+)\]/.exec(line)?.[1] ?? "missing" };
} } }];
/** The room's next answer opens the checkout and pays. */
const pays = (): GatewayCall[][] => [
	[{ name: "browser", arguments: { action: "open", url: `${shop.origin}/checkout` } }],
	pressPay(),
	pressPay(),
];

const person = await chromium.launch();
let context: BrowserContext | null = null;
let page!: Page;
/** The app opened anew, as the next morning. */
const openApp = async () => {
	await context?.close();
	context = await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", reducedMotion: "reduce" });
	page = await context.newPage();
	await openAppHome(page, baseUrl);
};
const shot = async (name: string, looks: ReadonlyArray<readonly ["wide" | "phone", "light" | "dark"]> = [["wide", "light"], ["wide", "dark"], ["phone", "light"], ["phone", "dark"]]) => {
	if (!shots) return;
	for (const [size, colorScheme] of looks) {
		await page.emulateMedia({ colorScheme });
		await page.setViewportSize(size === "wide" ? { width: 1440, height: 900 } : { width: 390, height: 844 });
		await page.waitForTimeout(500);
		await page.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
	}
	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForTimeout(300);
};
const openRoom = async () => {
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
};
const say = async (words: string) => {
	await page.locator("textarea").first().fill(words);
	await page.locator('button[title="Send"]').first().click();
};
const question = () => page.locator(".ask-panel");
const card = () => page.locator("section.stopped-question");
const waits = () => doorSaying(page, "Shopping");
const cutLine = () => page.getByText("exxperts stopped before this answer finished.");

try {
	const MESSAGE = `Pay for my boots at ${shop.origin}/checkout`;
	await openApp();
	await openRoom();
	gateway.legs.push(...pays());
	await say(MESSAGE);
	await question().getByText(ASKS).waitFor({ timeout: 40_000 });
	assert.equal(kept().length, 1, "the open question is in the room's own folder while it waits");
	assert.equal((await roomRow()).stoppedQuestion, undefined, "a question that waits now is no stopped one");

	// ── Closed for the night, opened in the morning ──
	await stopSmokeServer(server);
	server = await start();
	await openApp();
	await page.goto(`${baseUrl}/#/rooms`);
	await waits().waitFor({ timeout: 20_000 });
	await page.locator(`.rooms-sidebar-line[data-words="Waits for you"]`).waitFor();
	await waits().getByText("Waits for you", { exact: true }).waitFor();
	await shot("1-all-rooms", [["wide", "light"], ["phone", "dark"]]);
	row("the sidebar and All rooms say which room stopped before the OK");

	await page.goto(`${baseUrl}/#/rooms`);
	await waits().getByRole("link", { name: "Open Shopping" }).click();
	await card().waitFor({ timeout: 30_000 });
	assert.match(await card().innerText(), /exxperts stopped while this waited for your OK, so it wasn't done:\s+Press “Pay CHF 120”/);
	await card().getByText(NOT_DONE).waitFor();
	assert.equal(await cutLine().count(), 0, "the card stands in place of the line about a cut answer");
	assert.equal(await page.getByText("Not answered").count(), 0, "nor does the chat say it a second time");
	assert.equal(await page.getByText(/You didn't allow/).count(), 0, "what exxperts closed is no no of the person's");
	assert.equal(await question().count(), 0, "the old question takes no answer any more");
	await shot("3-room");
	assert.equal(orders(), 0);
	row("the room shows what wasn't done, and the old question can't be answered");

	// ── Ask again ──
	gateway.legs.push(...pays());
	gateway.words.push("Your boots are paid.");
	await card().getByRole("button", { name: "Ask again" }).click();
	await question().getByText(ASKS).waitFor({ timeout: 40_000 });
	assert.equal(await page.locator(".bubble.user", { hasText: MESSAGE }).count(), 2, "it went as a new message of the person's");
	assert.equal(await card().count(), 0);
	assert.equal((await roomRow()).stoppedQuestion, undefined);
	assert.equal(orders(), 0, "nothing was paid without a new yes");
	await page.waitForTimeout(900);
	await question().getByRole("button", { name: "Allow payment" }).click();
	await page.getByRole("main").getByText("Your boots are paid.", { exact: true }).waitFor({ timeout: 40_000 });
	await waitUntil(() => orders() === 1, "the order went after the new yes");
	assert.deepEqual(kept(), [], "an answered question leaves no file");
	await page.locator(".wk-head", { hasText: "You allowed: Pay CHF 120 at 127.0.0.1" }).waitFor();
	await shot("4-allowed", [["wide", "light"], ["phone", "light"]]);
	row("Ask again asks anew, only that yes pays, and the chat says what was allowed");

	// ── A crash, and Dismiss ──
	const again = async (words: string) => {
		gateway.legs.push(...pays());
		await say(words);
		await question().getByText(ASKS).waitFor({ timeout: 40_000 });
	};
	await again("And a second pair, please");
	await killSmokeServer(server);
	server = await start();
	await openApp();
	await page.goto(`${baseUrl}/#/rooms`);
	await waits().getByText("Waits for you", { exact: true }).waitFor();
	await openRoom();
	await card().getByRole("button", { name: "Dismiss" }).click();
	const quiet = () => page.locator("p.stopped-question", { hasText: `Not done, because exxperts was closed before you answered: ${NOT_DONE}` });
	await quiet().waitFor();
	await waitUntil(async () => (await roomRow()).waitsForYou === false, "a dismissed question needs nobody");
	await shot("5-dismissed", [["wide", "light"], ["phone", "dark"]]);
	await openApp();
	assert.equal(await page.getByText(MARK).count(), 0);
	await openRoom();
	await quiet().waitFor();
	assert.equal(await card().count(), 0);
	gateway.words.push("All right.");
	await say("Leave it, thanks");
	await page.getByRole("main").getByText("All right.", { exact: true }).waitFor({ timeout: 40_000 });
	assert.equal(await page.locator(".stopped-question").count(), 0);
	assert.deepEqual(kept(), []);
	assert.equal(orders(), 1);
	row("it holds after a kill; dismissed, one quiet line stays until the person writes");

	// ── A no, the person's own message, Delete conversation ──
	await again("Try the second pair once more");
	gateway.words.push("I left it.");
	await page.waitForTimeout(900);
	await question().getByRole("button", { name: "Not now" }).click();
	await page.getByRole("main").getByText("I left it.", { exact: true }).waitFor({ timeout: 40_000 });
	assert.deepEqual(kept(), [], "a no is an answer: nothing is kept for the morning");
	await again("One last time");
	await stopSmokeServer(server);
	server = await start();
	await openApp();
	await openRoom();
	await card().waitFor({ timeout: 30_000 });
	gateway.words.push("Good morning.");
	await say("Good morning");
	await waitUntil(async () => await card().count() === 0, "the person's own message ends it");
	await page.getByRole("main").getByText("Good morning.", { exact: true }).waitFor({ timeout: 40_000 });
	assert.equal((await roomRow()).stoppedQuestion, undefined);
	await again("And the boots?");
	await killSmokeServer(server);
	server = await start();
	const { activeThread, stoppedQuestion } = await roomRow();
	assert.equal(stoppedQuestion?.asked, ASKS);
	const deleted = await (await askForget(`${baseUrl}/api/persistent-agents/${roomId}/memento`, activeThread!.threadId))();
	assert.equal(deleted.status, 200, await deleted.clone().text());
	assert.deepEqual(kept(), []);
	assert.equal((await roomRow()).waitsForYou, false);
	assert.equal(orders(), 1);
	row("a no, a message of the person's and Delete conversation each leave nothing behind");
} catch (error) {
	if (shots) await page?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => /error|warn|stop/i.test(line)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	await shop.close();
}
console.log("stopped question ui smoke passed");
process.exit(0);
