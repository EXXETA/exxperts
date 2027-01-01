// A room opened while one of its own scheduled tasks runs, in a real room with a scripted model:
//
// - it shows the room at work on that task, by its name, and nothing of it stays in the chat afterwards: no error, no
//   "Reconnecting", no box waiting for a connection;
// - what is written meanwhile waits in sight, goes once and by itself when the task is done, also after leaving the room;
// - one taken back is not sent, and a page loaded anew has the words in its box;
// - the task's answer is in sight as it comes, and Stop ends the task.
// - once it ran, All rooms names no time for a task that comes only once.
//
// ON_TASK_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { gate, longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room on task ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ON_TASK_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-on-task-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const MAIL = "Read the new mail and say who waits for an answer.";
const LONG = Array.from({ length: 14 }, (_, index) => `${index + 1}. The venue on that day has room for the whole team, and the kitchen can cook for all of them.`).join("\n\n");
let holds = gate();
const model = longJobsModel({
	chat: async ({ told }) => {
		if (told.includes(MAIL)) {
			await holds.opened;
			return { words: `Jonas waits for an answer about Thursday.\n\n${LONG}\n\nThat is all of it.` };
		}
		if (told.includes("Which venues")) return { words: LONG };
		return { words: `Noted: ${told.trim().split("\n").at(-1)}` };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Lisbon offsite", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`PAGE ${error.stack}\n`));
	page.on("console", (message) => { if (message.type() === "error") output.push(`PAGE ${message.text().slice(0, 1_500)}\n`); });
	await openAppHome(page, baseUrl);
	const box = page.locator(".composer textarea");
	const chat = page.locator(".messages");
	const queued = page.locator(".queued-messages .bubble-row");
	const notice = page.locator(".workbench:not(.room-frame) .room-model-notice");
	const openRoom = async (on: Page = page) => { await on.goto(`${baseUrl}/#/room/${roomId}`); };
	const goHome = async () => { await page.goto(`${baseUrl}/#/rooms`); await page.locator(".room-row").first().waitFor(); };
	const status = () => page.evaluate(async (id) => (Object.values(await (await fetch("/api/persistent-agents", { credentials: "include" })).json()) as any[]).flat().find((each) => each?.id === id), roomId);
	const onTask = async () => (await status())?.activeLock?.surface === "scheduler";
	const say = async (words: string) => { await box.fill(words); await box.press("Enter"); };
	const sentWith = (words: string) => model.of("chat").filter((messages) => messages.includes(words));
	/** Starts the task and leaves it at work, with nobody in the room. */
	const runTask = async (name: string, type: "once" | "cron" = "cron") => {
		holds = gate();
		const job = schedules.addPersistentRoomScheduleJob(roomId, { name, type, schedule: type === "once" ? new Date(Date.now() + 1_500).toISOString() : "0 0 7 * * *", prompt: MAIL });
		if (type === "cron") {
			const started = await page.evaluate(async (url) => (await fetch(url, { method: "POST", credentials: "include" })).status, `/api/persistent-agents/${roomId}/schedules/${job.id}/run`);
			assert.equal(started, 200, "it starts");
		}
		await waitUntil(onTask, `${name} runs`, 40_000);
	};
	const shot = async (name: string, look: () => Promise<unknown> = async () => {}) => {
		if (!shots) return;
		for (const [as, width, height, colorScheme] of [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const) {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(600);
			await look();
			await page.screenshot({ path: path.join(shots, `${name}-${as}.png`) });
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
	};

	await openRoom();
	await say("Which venues have room?");
	await chat.getByText("14. The venue").waitFor({ timeout: 40_000 }).catch(() => chat.getByText("The venue on that day").last().waitFor());
	await page.waitForTimeout(1_500);

	// ── At work, and the words wait ──
	await goHome();
	await runTask("Morning mail");
	await openRoom();
	await notice.getByText("“Morning mail” is running. What you write now is sent when it's done.").waitFor();
	await box.waitFor();
	assert.equal(await box.getAttribute("placeholder"), "Ask Lisbon offsite…");
	assert.equal(await page.getByText(/This room is currently|Reconnecting|Waiting for the connection|Offline/).count(), 0, "nothing reads like a fault");
	await say("Also ask Jonas for the room number.");
	await say("And tell me the weather.");
	await waitUntil(async () => await queued.count() === 2, "both wait in sight");
	assert.equal(await page.getByText(/^(Thinking|Answering)$/).count(), 0, "one word for it everywhere");
	assert.ok(await page.locator(".composer").getByRole("button", { name: "Send", exact: true }).isVisible(), "the box keeps its Send");
	assert.equal(await box.inputValue(), "");
	await shot("1-at-work");
	await queued.nth(1).hover();
	await queued.nth(1).getByRole("button", { name: "Remove" }).click();
	await waitUntil(async () => await queued.count() === 1, "the one taken back is gone");
	await goHome();
	await openRoom();
	await waitUntil(async () => await queued.count() === 1 && (await queued.innerText()).includes("room number"), "it still waits after leaving the room");
	assert.equal(sentWith("room number").length, 0, "nothing went during the task");
	row("a room at work on its task says so, and what is written waits in sight, also after leaving the room");

	holds.open();
	await chat.getByText("Noted: Also ask Jonas for the room number.").waitFor({ timeout: 40_000 });
	assert.equal(await page.getByText("Connected again.").count(), 0, "no connection was lost");
	await page.waitForTimeout(1_000);
	const said = await chat.innerText();
	assert.match(said, /Jonas waits for an answer about Thursday/);
	assert.doesNotMatch(said, /This room is currently|weather/, "nothing of the wait stays in the chat");
	assert.equal(await notice.count(), 0);
	assert.equal(await queued.count(), 0);
	assert.equal(sentWith("room number").length, 1, "it went once");
	await shot("2-done");
	row("once the task is done its answer is there, and the message goes by itself, once");

	// ── The answer is in sight ──
	await goHome();
	await runTask("Evening mail");
	await openRoom();
	await notice.getByText(/“Evening mail” is running/).waitFor();
	holds.open();
	await chat.getByText("That is all of it.").nth(1).waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1_200);
	const seen = await chat.getByText("Jonas waits for an answer about Thursday.").nth(1).evaluate((element) => { const at = element.getBoundingClientRect(); return { top: at.top, height: window.innerHeight }; });
	await shot("3-answer-in-sight");
	const end = await chat.getByText("That is all of it.").nth(1).evaluate((element) => element.getBoundingClientRect().top);
	assert.ok((seen.top > 0 && seen.top < seen.height) || (end > 0 && end < seen.height), `the task's answer is in sight (its start at ${seen.top}, its end at ${end})`);
	row("the task's answer is in sight as it comes");

	// ── Sent while the room still opens ──
	await goHome();
	await runTask("Late mail");
	let letGo = () => {};
	const opening = new Promise<void>((resolve) => { letGo = resolve; });
	await page.route((url) => url.pathname.startsWith(`/api/persistent-agents/${roomId}`), async (route) => { await opening; await route.continue().catch(() => {}); });
	await openRoom();
	const early = page.locator(".room-frame .composer textarea");
	await early.waitFor();
	await page.keyboard.type("Second thing, get me the ad spend.");
	await page.keyboard.press("Enter");
	await page.keyboard.type("Only for March.");
	await page.keyboard.press("Enter");
	await waitUntil(async () => await page.locator(".held-bubbles .bubble-row").count() === 2, "each stands above the box");
	await shot("4-sent-while-opening");
	letGo();
	await notice.waitFor();
	const boxAt = await box.evaluate((element) => element.getBoundingClientRect().top);
	await waitUntil(async () => await chat.locator(".queued-messages .bubble-row").count() === 2, "both wait for the task");
	assert.equal(await box.inputValue(), "");
	assert.equal(await page.locator(".held-bubbles").count(), 0);
	assert.equal(await page.locator(".main").getByText("Working", { exact: true }).evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().width > 4).length), 0, "the line above the box says the task runs, and no \"Working\" stands beside it");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await shot("5-they-wait");
	// Whatever the opening is at when Enter comes, the message waits in sight and the box is empty.
	const moments = [0, 40, 80, 130, 200, 300, 450];
	for (const [n, moment] of moments.entries()) {
		await goHome();
		await page.evaluate((id) => { location.hash = `#/room/${id}`; }, roomId);
		await page.locator(".composer textarea").last().waitFor();
		await page.waitForTimeout(moment);
		await page.keyboard.type(`Early ${n}`);
		await page.keyboard.press("Enter");
		await notice.waitFor();
		await waitUntil(async () => await chat.locator(".queued-messages .bubble-row", { hasText: `Early ${n}` }).count() === 1 && await box.inputValue() === "", `sent ${moment} ms into the opening, it waits`);
	}
	assert.equal(await chat.locator(".queued-messages .bubble-row").count(), 2 + moments.length);
	// As they go, no painted frame shows one of them twice: in the chat, and still among those that wait.
	await page.evaluate(() => {
		const seen = window as unknown as { twice: string[]; look: () => void };
		seen.twice = [];
		seen.look = () => {
			const waiting = [...document.querySelectorAll(".messages .queued-messages .bubble.user")].map((one) => one.textContent ?? "");
			const sent = [...document.querySelectorAll(".messages .bubble.user")].filter((one) => !one.closest(".queued-messages")).map((one) => one.textContent ?? "").join("\n");
			seen.twice.push(...waiting.filter((words) => words && sent.includes(words)));
			requestAnimationFrame(seen.look);
		};
		seen.look();
	});
	holds.open();
	await page.waitForTimeout(1_000);
	await waitUntil(async () => await chat.locator(".queued-messages .bubble-row").count() === 0, "all of them went", 40_000);
	assert.deepEqual([...new Set(await page.evaluate(() => (window as unknown as { twice: string[] }).twice))], [], "a message stood in the chat and among those that wait at once");
	for (const words of ["Second thing, get me the ad spend.", "Only for March.", ...moments.map((_, n) => `Early ${n}`)]) assert.equal(await chat.locator(".bubble.user", { hasText: words }).count(), 1, `${words} went once, on its own`);
	assert.equal(await box.inputValue(), "");
	assert.equal(await box.evaluate((element) => element.getBoundingClientRect().top), boxAt, "the box stands where it stood during the task");
	row("messages sent while the room opens on its task wait for it too, each its own, and the box doesn't move");

	// ── A page loaded anew ──
	await goHome();
	await runTask("Noon mail");
	await openRoom();
	await notice.waitFor();
	await say("Book the small room.");
	await waitUntil(async () => await queued.count() === 1, "it waits");
	await page.reload();
	await notice.waitFor();
	await waitUntil(async () => await box.inputValue() === "Book the small room.", "the words are in the box");
	// ── Stop ──
	await notice.getByRole("button", { name: "Stop" }).click();
	await notice.waitFor({ state: "detached", timeout: 20_000 });
	assert.equal(await onTask(), false);
	assert.equal(await box.inputValue(), "Book the small room.");
	assert.equal(sentWith("small room").length, 0);
	holds.open();
	row("a page loaded anew has the words in its box, and Stop ends the task and gives the room back");

	// ── Once ──
	await goHome();
	await runTask("One look", "once");
	holds.open();
	await waitUntil(async () => !(await onTask()), "it ends", 40_000);
	await page.reload();
	await page.locator(".room-row").first().waitFor();
	await page.waitForTimeout(800);
	assert.doesNotMatch(await page.locator(".room-row", { hasText: "Lisbon offsite" }).innerText(), /Next task /, "it has run, and won't again");
	row("All rooms names no time for a task that has run and won't again");
	console.log("room on task ui smoke passed");
} catch (error) {
	for (const [index, open] of browser.contexts().flatMap((context) => context.pages()).entries()) await open.screenshot({ path: path.join(shots ?? os.tmpdir(), `on-task-failed-${index}.png`) }).catch(() => {});
	console.error(output.filter((line) => line.startsWith("PAGE")).join("").slice(-4_000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
