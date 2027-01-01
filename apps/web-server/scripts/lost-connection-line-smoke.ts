// The page has lost its server, in the browser against a real one that is
// killed and started again:
//
// - a loss of a moment shows nothing at all, on no painted frame;
// - a longer one is said once, in one line over the message box, with one
//   button; the message box, the room's side and the page's edge don't say it again;
// - what ran when the connection went is not shown as running: no "Thinking",
//   no turning ring, no Stop, and one line says that it can't be told;
// - a step that ran and a long job stand still and say the same;
// - it all goes by itself once the server is back, also after the page had
//   slowed its tries down.
//
// LOST_SHOTS=<folder> keeps pictures, wide and as narrow as a phone, light and dark.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type WebSocketRoute } from "playwright";
import { markWhatsNewSeen, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, freePort, killSmokeServer, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { sendFromBox } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("lost connection line smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as { serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[] };
const shots = process.env.LOST_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-lost-line-"));

// The AI: a short answer, one that ends when told to, or one that begins and never ends.
let finish: (() => void) | null = null;
const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const say = (event: string, payload: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...payload })}\n\n`);
		const asked = JSON.stringify((JSON.parse(raw || "{}").messages ?? []).filter((m: { role?: string }) => m.role === "user").at(-1) ?? "");
		res.writeHead(200, { "content-type": "text/event-stream" });
		say("message_start", { message: { id: "msg", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		if (asked.includes("long walk")) return;
		if (asked.includes("trowel")) return void (finish = answer);
		answer();
		function answer() {
		say("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		say("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Two plus two is four." } });
		say("content_block_stop", { index: 0 });
		say("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		say("message_stop", {});
		res.end();
		}
	});
});
await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));

async function waitUntil(what: string, holds: () => Promise<boolean> | boolean, within = 25_000): Promise<void> {
	for (const by = Date.now() + within; Date.now() < by; await new Promise((resolve) => setTimeout(resolve, 100))) if (await holds()) return;
	throw new Error(`timed out waiting until ${what}`);
}

const servers: { stop: () => Promise<unknown> }[] = [];
/** A server of its own, with one room, that can be killed and started again. */
async function serverOf(name: string) {
	const home = path.join(tempRoot, name), agents = path.join(home, ".exxperts", "app", "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
	for (const dir of [agents, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const write = (file: string, value: object) => fs.writeFileSync(path.join(agentDir, file), JSON.stringify(value), { mode: 0o600 });
	write("models.json", { providers: { "anthropic-api-key": { baseUrl: `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}` } } });
	write("auth.json", { "anthropic-api-key": { type: "api_key", key: "synthetic-anthropic-key" } });
	const port = await freePort(), url = `http://127.0.0.1:${port}`;
	let child: ChildProcessWithoutNullStreams;
	const start = async () => {
		const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agents }) as NodeJS.ProcessEnv;
		delete env.EXXPERTS_SERVER_BUNDLE;
		child = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env });
		child.stdout.resume();
		child.stderr.resume();
		await waitUntil("the server answers", () => fetch(`${url}/healthz`).then((r) => r.ok).catch(() => false), 60_000);
	};
	await start();
	const put = async (to: string, method: string, body: object) => { const res = await authedFetch(`${url}${to}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); assert(res.ok, `${method} ${to}: ${res.status}`); };
	await put("/api/persistent-agent-ai-profiles/custom", "PUT", { providerId: "anthropic-api-key", label: "Claude API key", roomModels: ["claude-haiku-5-5"], learnModel: "claude-haiku-5-5" });
	await put("/api/persistent-agents", "POST", { displayName: "Garden", userName: "Made Up", preferredUserAddress: "Made" });
	await put("/api/persistent-agents/garden/models", "PUT", { conversation: { provider: "anthropic-api-key", model: "claude-haiku-5-5" } });
	await markWhatsNewSeen(url);
	const server = { url, start, kill: () => killSmokeServer(child), stop: () => stopSmokeServer(child) };
	servers.push(server);
	return server;
}
type Server = Awaited<ReturnType<typeof serverOf>>;

async function roomPage(browser: Browser, server: Server, look: { width: number; height: number; dark?: boolean }): Promise<Page> {
	const context = await browser.newContext({ viewport: { width: look.width, height: look.height }, colorScheme: look.dark ? "dark" : "light", deviceScaleFactor: shots ? 2 : 1 });
	// The page's clock can be moved on, so it needs no minutes to slow its tries down.
	await context.addInitScript(`{ const real = Date.now.bind(Date); let ahead = 0; Date.now = () => real() + ahead; window.moveClockOn = (ms) => { ahead += ms; }; }`);
	const page = await context.newPage();
	await enterRoom(page, server);
	return page;
}
async function enterRoom(page: Page, server: Server): Promise<void> {
	await page.goto(`${server.url}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/garden`);
	await page.locator("textarea").first().waitFor({ timeout: 30_000 });
	await waitUntil("the room is connected", async () => /^Ask/.test((await page.locator("textarea").first().getAttribute("placeholder")) ?? ""));
}
const ask = async (page: Page, words: string) => {
	await page.locator("textarea").first().fill(words);
	await sendFromBox(page);
	await page.locator(".bubble-row.user").filter({ hasText: words }).waitFor();
};
/** What says on screen that the connection is gone, each with where it stands. */
const said = (page: Page) => page.evaluate(`[...document.querySelectorAll("body *")].filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest(".sr-only") && ([...el.childNodes].some((node) => node.nodeType === 3 && /reconnect|offline|connection|connected|could not reach|can't be reached/i.test(node.textContent)) || /connection|connected/i.test(el.getAttribute("placeholder") ?? ""))).map((el) => el.className + ": " + (el.textContent || el.getAttribute("placeholder")).trim())`) as Promise<string[]>;
/** What still claims to be at work. */
const atWork = (page: Page) => page.evaluate(`[...document.querySelectorAll(".room-mark.is-answering, .stop-btn, .thinking-row.is-waiting, .is-running, .spinner, .wk-spin, .wk-sweep, .job-mark.is-working")].filter((el) => el.checkVisibility() && el.getAnimations({ subtree: true }).length + (el.className.startsWith("wk-") || el.className.startsWith("job-") ? 0 : 1) > 0).map((el) => el.className + ": " + el.textContent.trim())`) as Promise<string[]>;
const none = (list: string[], what: string) => assert(list.length === 0, `${what}: ${JSON.stringify(list)}`);
const one = (list: string[], words: string) => assert(list.length === 1 && list[0].includes(words), `one place says "${words}": ${JSON.stringify(list)}`);
const UNSEEN = "Can't see whether this is still running.";
const picture = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

let failed = false;
const row = async (name: string, does: () => Promise<void>) => {
	try { await does(); console.log(`  ok   ${name}`); }
	catch (error) { failed = true; console.log(`  FAIL ${name}: ${(error as Error).message}`); }
};
const browser = await chromium.launch();

/** A server killed in the middle of an answer, away for long, and started again; the page is never touched. */
async function longLoss(name: string, look: { width: number; height: number; dark?: boolean }) {
	const server = await serverOf(name), page = await roomPage(browser, server, look);
	if (look.width > 900) await openRoomPanel(page, "Browser");
	await ask(page, "What is two plus two?");
	await page.locator(".messages").getByText("Two plus two is four.").waitFor();
	await ask(page, "Plan a long walk for Sunday.");
	await waitUntil("the room is at work", async () => (await atWork(page)).length >= (look.width > 900 ? 3 : 2));
	const box = await page.locator(".composer-box").first().boundingBox();
	await server.kill();
	await row(`${name}: for the first moments nothing is said`, async () => { await page.waitForTimeout(2_000); none(await said(page), "said at once"); });
	await row(`${name}: then one line says it, nothing claims to work, and one line says that it can't be seen`, async () => {
		await page.locator(".connection-banner").waitFor({ timeout: 8_000 });
		await page.waitForTimeout(400);
		one(await said(page), "Reconnecting…");
		none(await atWork(page), "still at work");
		assert(await page.getByText(UNSEEN).count() === 1, "the line for what ran");
		await picture(page, `${name}-1-lost`);
	});
	await row(`${name}: it can be tried at once after a while, and the line stays the only one when it lasts`, async () => {
		await page.getByRole("button", { name: "Try now" }).waitFor({ timeout: 12_000 });
		await page.evaluate("moveClockOn(600000)");
		await page.getByText("No connection. If it stays, restart exxperts.").waitFor({ timeout: 12_000 });
		// Long enough for the side of the room to have asked for its state again.
		await page.waitForTimeout(6_000);
		one(await said(page), "No connection.");
		none(await atWork(page), "still at work");
		assert(await page.getByRole("button", { name: /Try now|Reconnect/ }).count() === 1, "one button");
		const now = await page.locator(".composer-box").first().boundingBox();
		assert(now!.y === box!.y && now!.height === box!.height, `the message box moved from ${box!.y} to ${now!.y}`);
		await picture(page, `${name}-2-lasts`);
	});
	await server.start();
	await row(`${name}: the server is back: all of it goes without a press, and the answer says that it was cut off`, async () => {
		await page.locator(".connection-banner").waitFor({ state: "detached", timeout: 20_000 });
		await page.getByText("Connected again.").waitFor({ timeout: 5_000 });
		await waitUntil("the line for what ran is gone", async () => await page.getByText(UNSEEN).count() === 0);
		await waitUntil("nothing is at work", async () => (await atWork(page)).length === 0);
		await waitUntil("the answer says so", async () => /interrupted|stopped before|didn't finish|cut off/i.test(await page.locator(".messages").innerText()));
		await picture(page, `${name}-3-back`);
		await ask(page, "What is two plus two now?");
		await waitUntil("the room answers again", async () => await page.locator(".messages").getByText("Two plus two is four.").count() === 2);
	});
	await server.stop();
}

/** The connection cut for less than a second, in the middle of an answer, watched on every painted frame. */
async function shortLoss() {
	const server = await serverOf("short"), context = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await context.newPage();
	const open: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
	await page.routeWebSocket(/\/ws\?/, (ws) => { const up = ws.connectToServer(); open.push({ page: ws, server: up }); ws.onMessage((m) => up.send(m)); up.onMessage((m) => ws.send(m)); });
	await enterRoom(page, server);
	await ask(page, "Plan a long walk for Sunday.");
	await page.locator(".thinking-row.is-waiting").waitFor();
	await waitUntil("the list shows the room at work", async () => (await atWork(page)).length >= 3);
	await page.evaluate(`{ window.framesSeen = []; let last = ""; const look = () => { const now = JSON.stringify([!!document.querySelector(".connection-banner"), document.body.innerText.includes("Connected again."), document.querySelector("textarea").placeholder, document.querySelectorAll(".room-mark.is-answering").length, document.querySelectorAll(".stop-btn").length, (document.querySelector(".messages .thinking-row")?.textContent ?? "").replace(/\\d+ s/, "")]); if (now !== last) window.framesSeen.push(last = now); requestAnimationFrame(look); }; look(); }`);
	const sockets = open.length;
	for (const pair of open) { await pair.page.close({ code: 4000, reason: "dropped" }); await pair.server.close(); }
	await waitUntil("the page is connected again", () => open.length > sockets);
	await page.waitForTimeout(3_000);
	await row("a loss of a moment changes nothing on any frame", async () => {
		const frames = await page.evaluate("window.framesSeen") as string[];
		assert(frames.length === 1, frames.join("\n"));
	});
	await context.close();
	await server.stop();
}

/** A step under way in the chat and a long job over the message box, handed to the page as the server sends them. */
async function stepAndJob() {
	const server = await serverOf("step"), page = await roomPage(browser, server, { width: 1280, height: 900 });
	let toPage: WebSocketRoute | null = null;
	await page.routeWebSocket(/\/ws\?/, (ws) => { toPage = ws; const up = ws.connectToServer(); ws.onMessage((m) => up.send(m)); up.onMessage((m) => ws.send(m)); up.onClose((code, reason) => void ws.close({ code, reason })); ws.onClose(() => void up.close()); });
	const job = { id: "job-1", roomId: "garden", name: "Compare twelve gardens", state: "working", steps: [{ text: "Read their pages", state: "now" }], createdAt: Date.now(), startedAt: Date.now() };
	let up = true;
	await page.route("**/api/room-jobs", (route) => up ? route.fulfill({ json: { jobs: [job], rooms: [{ id: "garden", displayName: "Garden" }] } }) : route.abort());
	await page.reload();
	await enterRoom(page, server);
	await ask(page, "Plan a long walk for Sunday.");
	await page.locator(".thinking-row.is-waiting").waitFor();
	const event = (payload: object) => toPage!.send(JSON.stringify({ type: "event", event: payload }));
	event({ type: "message_update", assistantMessageEvent: { type: "toolcall_end", id: "toolu_1", name: "read", preview: { path: "notes.md" } } });
	event({ type: "tool_execution_start", toolCallId: "toolu_1", toolName: "read", startedAt: Date.now() });
	await page.locator(".wk-card .wk-sweep").getByText("Reading notes.md").waitFor();
	await page.locator(".job-row").getByText("Read their pages").waitFor();
	await picture(page, "step-0-runs");
	up = false;
	await server.kill();
	await row("a step that ran and a long job stand still, and each says that it can't be seen", async () => {
		await page.locator(".connection-banner").waitFor({ timeout: 8_000 });
		await page.waitForTimeout(500);
		none(await atWork(page), "still at work");
		assert(await page.locator(".wk-card").getByText("Reading notes.md").isVisible(), "the step keeps its words");
		assert(await page.locator(".turn-status-line").innerText() === UNSEEN && await page.locator(".job-now").innerText() === UNSEEN, "both say so");
		await picture(page, "step-1-lost");
		const head = page.locator(".wk-card .wk-head"), stood = await head.innerText();
		await page.waitForTimeout(2_200);
		assert(await head.innerText() === stood, `it stands still: ${stood}, then ${await head.innerText()}`);
	});
}

/** The page saw the answer end, but read its list of rooms before that: the list must not bring the work back. */
async function endedBefore() {
	const server = await serverOf("ended"), page = await roomPage(browser, server, { width: 1280, height: 900 });
	await ask(page, "Where is the trowel?");
	await waitUntil("the list shows the room at work", async () => (await atWork(page)).length >= 3 && finish !== null);
	await page.waitForTimeout(3_000);
	await page.route(/\/api\/persistent-agents(\?|$)/, () => {});
	finish!();
	await page.locator(".messages").getByText("Two plus two is four.").waitFor();
	await waitUntil("the answer is over", async () => await page.locator(".stop-btn").count() === 0);
	await server.kill();
	await row("an answer that had ended doesn't begin again with the loss", async () => {
		for (let i = 0; i < 25; i++) {
			await page.waitForTimeout(200);
			assert(await page.locator(".messages .thinking-row, .stop-btn").count() === 0, `after ${(i + 1) * 200} ms: ${await page.locator(".messages .thinking-row").allInnerTexts()}`);
		}
		one(await said(page), "Reconnecting…");
		none(await atWork(page), "still at work");
	});
}

/** Outside a room: one line at the page's foot, and no room there claims to work. */
async function onAllRooms() {
	const server = await serverOf("rooms"), page = await roomPage(browser, server, { width: 1280, height: 900 });
	await ask(page, "Plan a long walk for Sunday.");
	await page.locator(".thinking-row.is-waiting").waitFor();
	await page.evaluate(() => { location.hash = "#/rooms"; });
	await waitUntil("both lists show the room at work", async () => (await atWork(page)).length >= 1 && await page.locator(".room-row.is-answering").count() === 1);
	await server.kill();
	await row("All rooms: one line, and no room claims to work", async () => {
		await page.locator(".connection-lost-banner").waitFor({ timeout: 30_000 });
		await page.waitForTimeout(500);
		one(await said(page), "No connection right now.");
		none(await atWork(page), "still at work");
		await picture(page, "rooms-lost");
	});
}

const only = process.env.ONLY;
const all: [string, () => Promise<void>][] = [["wide", () => longLoss("wide", { width: 1280, height: 900, dark: true })], ["narrow", () => longLoss("narrow", { width: 390, height: 800 })], ["short", shortLoss], ["step", stepAndJob], ["ended", endedBefore], ["rooms", onAllRooms]];
await Promise.all(all.filter(([name]) => !only || only.split(" ").includes(name)).map(([name, run]) => run().catch((error: Error) => { failed = true; console.log(`  FAIL ${name}: ${error.message}`); })));
await browser.close();
for (const server of servers) await server.stop().catch(() => {});
endpoint.closeAllConnections();
endpoint.close();
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log(`lost connection line smoke: ${failed ? "FAIL" : "PASS"}`);
process.exit(failed ? 1 : 0);
