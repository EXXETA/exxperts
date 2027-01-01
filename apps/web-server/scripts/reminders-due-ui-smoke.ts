// A reminder that is due, as the person meets it: a real server with a scripted model, on All rooms, over the message box of its room, in Scheduled and in the chat.
//
// - the list of rooms marks it from a page's start on;
// - All rooms has it on top, once, and it stands there after a look into its room;
// - in its room it stands over the message box, and Done there takes the room's mark away too;
// - where the AI of its room can't answer, the chat holds nothing of it, and it still stands in all three places;
// - over the monthly limit it still stands, and a task that can't run gives Scheduled its dot;
// - Done ticks it off, also for a reload, and Undo brings it back; when the server can't be reached it stays and says so;
// - Later has it come again, by one press or at a time of the person's own; one that repeats is only ticked off;
// - Scheduled has the same fields for each of them, however it was made, and the whole window behind them;
// - what the room answers right after one is a new answer;
// - a task beside it is told as ever, and a request that isn't one is refused.
//
// REMINDER_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Locator, type Page } from "playwright";

import { longJobsModel } from "./long-jobs-model.js";
import { remindersOnTop } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("reminders due ui smoke skipped (needs Chromium)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.REMINDER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-reminders-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const model = longJobsModel({ chat: async ({ told }) => told.includes("How much shade") ? (await new Promise((resolve) => setTimeout(resolve, 4_000)), { words: "Half a day of it is enough." }) : told.includes("water the ferns") ? { fails: "Incorrect API key provided.", status: 401 } : ({ words: told.includes("local news") ? "The bridge is open again, and the market moves to Friday." : "Time to do it. The number is on the inside of the folder." }) });
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Wim", preferredUserAddress: "Wim" }).agent.agentId;
const moving = newRoom("Moving house"), work = newRoom("Work"), town = newRoom("Town"), balcony = newRoom("Balcony");

/** With something to look up, so its room's AI is asked; and longer than two lines. */
const WATER = "Remind me to water the ferns, and look up whether it rains tomorrow or on the day after, how warm the nights get this week and next week, how much water ferns need in winter, whether the big one may stand outside, and who has the key";
const MINUTE = 60_000, HOUR = 60 * MINUTE, now = Date.now(), at = (ms: number) => new Date(ms).toISOString();
const add = (roomId: string, name: string, schedule: string, since: number, prompt: string, type: "once" | "cron" = "once") => schedules.addPersistentRoomScheduleJob(roomId, { name, type, schedule, prompt, ...(type === "cron" ? { timeZone: "UTC" } : {}), now: new Date(since) }).id;
const movers = add(moving, "Ring the movers", at(now - 20 * MINUTE), now - 5 * HOUR, "Remind me to ring the movers.");
const before = new Date(now - 40 * MINUTE);
const hours = add(work, "Remind me to send in my hours", `0 ${before.getUTCMinutes()} ${before.getUTCHours()} * * *`, now - 30 * HOUR, "Remind me to send in my hours.", "cron");
const news = add(town, "Morning news", at(now - 30 * MINUTE), now - 5 * HOUR, "Tell me the local news.");

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH, EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const zone = { timezoneId: "UTC", locale: "en-GB" };
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-light", { ...zone, viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { ...zone, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { ...zone, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const looks: Array<[string, Page]> = [];
const shot = async (page: Page, name: string, prepare?: (page: Page) => Promise<unknown>) => {
	if (!shots) return;
	await page.waitForTimeout(400);
	await page.screenshot({ path: path.join(shots, `${name}-desktop-dark.png`) });
	if (looks.length === 0) for (const [look, options] of LOOKS) {
		const other = await (await browser.newContext({ ...options, deviceScaleFactor: 2 })).newPage();
		await openAppHome(other, baseUrl);
		looks.push([look, other]);
	}
	for (const [look, other] of looks) {
		await other.goto("about:blank");
		await other.goto(page.url());
		await other.waitForTimeout(1_800);
		await prepare?.(other).catch((error: Error) => console.log(`(${name}-${look}: ${error.message.split("\n")[0]})`));
		await other.waitForTimeout(400);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.goto("about:blank");
	}
};
type Job = { id: string; name: string; prompt: string; schedule: string; type: string };
const jobIn = async (roomId: string, id: string) => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/schedules`)).json() as { jobs: Job[] }).jobs.find((job) => job.id === id)!;
const answer = (roomId: string, id: string, body: unknown) => authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/schedules/${id}/reminder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

try {
	const page = await (await browser.newContext({ ...zone, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark", serviceWorkers: "block" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	await openAppHome(page, baseUrl);
	const goTo = async (where: string) => { await page.goto(`${baseUrl}/#/${where}`); };
	const reminders = remindersOnTop(page).locator(".due-reminder"), line = (name: string) => reminders.filter({ hasText: name });

	// ── The list of rooms ──
	const sideRow = (room: string) => page.locator(".rooms-sidebar-row").filter({ hasText: room });
	await goTo("rooms");
	await page.reload();
	await waitUntil(async () => (await authedFetch(`${baseUrl}/api/persistent-agents`)).json().then((rooms: Array<{ unseenLandedAnswer?: unknown }>) => rooms.filter((room) => room.unseenLandedAnswer).length === 3), "all three rooms have answered", 90_000);
	for (const room of ["Moving house", "Work"]) await sideRow(room).getByText("Reminder", { exact: true }).waitFor();
	await sideRow("Town").getByText("New answer", { exact: true }).waitFor();
	row("the list of rooms marks a due reminder");

	// ── All rooms ──
	await line("Ring the movers").getByText(/, since (?:yesterday at )?\d\d:\d\d$/).waitFor({ timeout: 40_000 });
	await line("Send in my hours").getByText(/, since /).waitFor();
	assert.equal(await remindersOnTop(page).getByText("Ring the movers").count(), 1, "it stands there once");
	await waitUntil(async () => await page.getByText("starts now").count() === 0, "nothing says that it starts, once it ran", 5_000);
	await shot(page, "1-due");
	await line("Ring the movers").locator(".list-row-words").click();
	await page.getByText(/^Reminder: ring the movers/).last().waitFor();
	await page.waitForTimeout(1_500);
	for (const press of ["Done", "Later"]) await page.locator(".reminder-said").getByRole("button", { name: `${press}: Ring the movers` }).waitFor();
	assert.equal(await page.locator(".due-here").count(), 0, "it is told once there");
	await shot(page, "1-due-in-its-room");
	await goTo("rooms");
	await line("Ring the movers").getByRole("button", { name: "Done" }).waitFor();
	assert.equal(await reminders.count(), 2);
	const inOrder = async (rows: Locator) => (await rows.allInnerTexts()).map((words) => ["Ring the movers", "Send in my hours"].find((name) => words.includes(name)));
	const byTime = await inOrder(reminders), waits = page.getByRole("region", { name: "Waiting for you" }).locator(".task-row");
	await goTo("scheduled");
	await waitUntil(async () => (await waits.count()) === 2, "both wait on Scheduled too");
	assert.deepEqual(await inOrder(waits), byTime, "on Scheduled they stand in the same order, by when they were due");
	await goTo("rooms");
	await line("Ring the movers").waitFor();
	row("a due reminder is told as one, and stands on All rooms after a look into its room, where Done and Later stand under its words");

	// ── Done ──
	await page.route("**/reminder", (route) => route.abort());
	await line("Ring the movers").getByRole("button", { name: "Done" }).click();
	await line("Ring the movers").getByText("That didn't go through. Try again.").waitFor();
	await page.unroute("**/reminder");
	const pressed = (await line("Ring the movers").getByRole("button", { name: "Done" }).boundingBox())!;
	await page.mouse.click(pressed.x + pressed.width / 2, pressed.y + pressed.height / 2);
	await line("Ring the movers").getByText("Undo").waitFor();
	// The second press of a double-click finds the row where Done was.
	await page.mouse.down({ clickCount: 2 });
	await page.mouse.up({ clickCount: 2 });
	await page.waitForTimeout(300);
	assert.equal(await page.evaluate(() => location.hash), "#/rooms", "a double-click on Done opens no room");
	await line("Ring the movers").getByText(/, done$/).waitFor();
	await shot(page, "2-done");
	await line("Ring the movers").getByRole("button", { name: "Not done: Ring the movers" }).click();
	await line("Ring the movers").getByRole("button", { name: "Done" }).waitFor();
	await line("Send in my hours").getByRole("button", { name: "Done" }).click();
	await line("Send in my hours").getByText("Undo").waitFor();
	assert.equal(await line("Send in my hours").getByRole("button", { name: "Later" }).count(), 0);
	await page.reload();
	await line("Ring the movers").waitFor();
	assert.equal(await line("Send in my hours").count(), 0, "ticked off, it is gone");
	row("Done ticks it off for good, Undo brings it back, and without an answer it stays and says so");

	// ── Later ──
	await line("Ring the movers").getByRole("button", { name: "Later" }).click();
	const menu = page.getByRole("menu", { name: "Remind me again" });
	await menu.getByRole("menuitem", { name: "Tomorrow at 09:00" }).waitFor();
	if (shots) await shot(page, "3-later", (other) => other.getByRole("button", { name: "Later: Ring the movers" }).click());
	await menu.getByRole("menuitem", { name: "In an hour" }).click();
	await line("Ring the movers").getByText(/^Moving house, comes back (?:today|tomorrow) at \d\d:\d\d$/).waitFor();
	assert.ok(Math.abs(Date.parse((await jobIn(moving, movers)).schedule) - Date.now() - HOUR) < MINUTE, "it comes again in an hour");
	await page.reload();
	await sideRow("Moving house").waitFor();
	await page.waitForTimeout(1_000);
	assert.equal(await reminders.count(), 0, "and nothing waits meanwhile");
	const soon = add(moving, "Pay the deposit", at(Date.now() - 1_000), Date.now() - HOUR, "Remind me to pay the deposit.");
	await line("Pay the deposit").getByRole("button", { name: "Later" }).waitFor({ timeout: 40_000 });
	// Pressed by mistake, with the list of rooms read late: until then it still has the room's answer, which was the reminder.
	type Run = { source: { scheduleId?: string } };
	const unseen = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ id: string; unseenLandedAnswer?: unknown }>).some((room) => room.id === moving && room.unseenLandedAnswer);
	const said = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${moving}/background-runs`)).json() as { runs: Run[] }).runs.filter((run) => run.source.scheduleId === soon).length;
	await waitUntil(unseen, "the room said it", 40_000);
	await page.waitForTimeout(3_000);
	const itsDoor = page.locator(".home-page .room-row").filter({ hasText: "Moving house" }), rooms = (url: URL) => url.pathname === "/api/persistent-agents";
	await page.route(rooms, async (route) => { await new Promise((resolve) => setTimeout(resolve, 3_000)); await route.continue().catch(() => {}); });
	await line("Pay the deposit").getByRole("button", { name: "Later" }).click();
	await menu.getByRole("menuitem", { name: "In an hour" }).click();
	await line("Pay the deposit").getByText(/, comes back /).waitFor();
	for (let look = 0; look < 20; look++) {
		for (const place of [itsDoor, sideRow("Moving house")]) assert.ok(!(await place.innerHTML()).includes("New answer"), "put off, it is no new answer of its room");
		await page.waitForTimeout(100);
	}
	await page.unroute(rooms);
	await shot(page, "3-put-off");
	await line("Pay the deposit").getByRole("button", { name: "Not later: Pay the deposit" }).click();
	await line("Pay the deposit").getByText(/, since /).waitFor();
	assert.ok(Date.parse((await jobIn(moving, soon)).schedule) < Date.now(), "Undo gives it its old time back");
	await page.waitForTimeout(2_500);
	assert.equal(await said(), 1, "and its room doesn't say it a second time");
	await line("Pay the deposit").getByRole("button", { name: "Later" }).click();
	await menu.getByRole("menuitem", { name: "Choose a time…" }).click();
	const inRow = line("Pay the deposit").locator("form");
	await inRow.getByLabel("Time").fill("07:15");
	await shot(page, "4-choose-a-time", async (other) => { await other.getByRole("button", { name: "Later: Pay the deposit" }).click(); await other.getByRole("menuitem", { name: "Choose a time…" }).click(); });
	await inRow.getByRole("button", { name: "Save" }).click();
	await line("Pay the deposit").getByText(/, comes back .*07:15$/).waitFor();
	assert.equal((await jobIn(moving, soon)).schedule.slice(11, 16), "07:15");
	row("Later has it come again in an hour, or when the person says; the row says when, and Undo has it due again");

	// ── Scheduled ──
	await goTo("scheduled");
	const task = (name: string) => page.locator(".task-row").filter({ hasText: name });
	await task("Ring the movers").waitFor();
	await task("Send in my hours").getByText("Done", { exact: true }).waitFor();
	await task("Send in my hours").hover();
	await task("Send in my hours").getByRole("button", { name: "Not done yet" }).click();
	await task("Send in my hours").getByRole("button", { name: "Done" }).waitFor();
	await sideRow("Work").getByText("Reminder", { exact: true }).waitFor();
	await shot(page, "5-scheduled");
	await task("Send in my hours").getByRole("button", { name: "Send in my hours", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Change reminder" });
	assert.equal(await dialog.getByLabel("What to remind you of").inputValue(), "Remind me to send in my hours.");
	assert.equal(await dialog.getByRole("switch").count(), 0, "nothing of a task's stands in it");
	await shot(page, "6-change", (other) => other.locator(".task-row").filter({ hasText: "Send in my hours" }).getByRole("button", { name: "Send in my hours", exact: true }).click());
	await dialog.getByLabel("What to remind you of").fill(" ");
	await dialog.getByRole("button", { name: "Save" }).click();
	await dialog.getByText("Say what it should remind you of.").waitFor();
	await dialog.getByLabel("What to remind you of").fill("Hours and expenses to Ann");
	await dialog.getByRole("button", { name: "How often: Every day" }).click();
	await page.getByRole("menuitemradio", { name: "Every week", exact: true }).click();
	// "Every week" begins with today's day chosen, and a press on a Friday would take it away again.
	const friday = dialog.getByRole("button", { name: "Friday" });
	if ((await friday.getAttribute("aria-pressed")) !== "true") await friday.click();
	await dialog.getByRole("button", { name: "Save" }).click();
	await dialog.waitFor({ state: "detached" });
	const changed = await jobIn(work, hours);
	assert.deepEqual({ name: changed.name, prompt: changed.prompt }, { name: "Hours and expenses to Ann", prompt: "Remind me: Hours and expenses to Ann" });
	assert.match(changed.schedule, / 5$/);
	await task("Hours and expenses to Ann").getByRole("button", { name: "Hours and expenses to Ann", exact: true }).click();
	await dialog.getByRole("button", { name: "Room and more choices" }).click();
	await page.getByRole("dialog", { name: "Edit task" }).getByText("Remember what this task finds", { exact: true }).waitFor();
	await page.keyboard.press("Escape");
	row("Scheduled changes what it says and when it comes in one small window, with the whole one behind it");

	// ── Its room's AI can't answer ──
	add(balcony, "Water the ferns", at(Date.now() - 1_000), Date.now() - HOUR, WATER);
	await goTo("rooms");
	await line("Water the ferns").getByRole("button", { name: "Done" }).waitFor({ timeout: 40_000 });
	await waitUntil(async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${balcony}/background-runs`)).json()) as { runs: Array<{ status: string }> }).runs.some((run) => run.status === "failed"), "its room couldn't answer", 40_000);
	await sideRow("Balcony").getByText("Reminder", { exact: true }).waitFor();
	await page.locator(".home-page .room-row").filter({ hasText: "Balcony" }).getByText("Reminder", { exact: true }).waitFor();
	await sideRow("Balcony").click();
	const unsaid = page.locator(".due-here .due-reminder").filter({ hasText: "Water the ferns" });
	await unsaid.getByRole("button", { name: "Later" }).waitFor();
	// All of its words, two lines at first and the rest with a press.
	const words = unsaid.locator(".list-row-title"), lines = () => words.evaluate((title) => Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)));
	assert.ok((await words.innerText()).endsWith("who has the key"), "all its words are there");
	assert.equal(await lines(), 2, "two lines of it show");
	await unsaid.locator(".list-row-words").click();
	assert.ok(await lines() > 2, "a press shows the rest");
	// The whole menu of Later can be pressed: nothing lies over it, in no size of the window.
	for (const [width, height] of [[1440, 900], [1000, 600], [720, 560], [390, 700]] as const) {
		await page.setViewportSize({ width, height });
		await unsaid.getByRole("button", { name: "Later" }).click();
		await menu.getByRole("menuitem", { name: "Choose a time…" }).waitFor();
		const under = await menu.getByRole("menuitem").evaluateAll((items) => items.filter((item) => { const box = item.getBoundingClientRect(); return [[box.left + 6, box.top + 4], [box.right - 6, box.bottom - 4]].some(([x, y]) => !item.contains(document.elementFromPoint(x!, y!))); }).map((item) => item.textContent));
		assert.deepEqual(under, [], `${width} by ${height}: every line of the menu can be pressed`);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await shot(page, "7-its-ai-cannot-answer");
	// Four at once: once the chat has gone on two stand there, the others a press away.
	const others = ["Feed the cat", "Fold the laundry", "Post the letter"], dock = page.locator(".due-here"), standing = () => dock.locator(".due-reminder").count();
	for (const [n, name] of others.entries()) add(balcony, name, at(Date.now() - 1_000 - n), Date.now() - HOUR, `Remind me to ${name.toLowerCase()}`);
	// The three that were said are answered there, until the chat goes on.
	await waitUntil(async () => (await page.locator(".reminder-said").count()) === others.length, "each said one has its own Done and Later", 90_000);
	await waitUntil(async () => (await standing()) === 1, "only the one that wasn't said stands over the box");
	await page.locator(".composer-box textarea").first().fill("Thank you");
	await page.keyboard.press("Enter");
	await dock.getByRole("button", { name: "2 more" }).click({ timeout: 40_000 });
	assert.equal(await standing(), 4);
	await dock.getByRole("button", { name: "Show less" }).click();
	assert.equal(await standing(), 2);
	await shot(page, "7-four-at-once");
	await dock.getByRole("button", { name: "2 more" }).click();
	for (const name of others) await dock.getByRole("button", { name: `Done: ${name}` }).click();
	await unsaid.getByRole("button", { name: "Done" }).click();
	await sideRow("Balcony").getByText("Reminder", { exact: true }).waitFor({ state: "detached" });
	row("a reminder whose room can't answer is marked in the list, stands on All rooms and over the message box of its room, with all its words and a menu that lies over everything");

	// ── Asked right after a reminder ──
	add(balcony, "Turn the pots", at(Date.now() - 1_000), Date.now() - HOUR, "Remind me to turn the pots.");
	await page.locator(".reminder-said").getByRole("button", { name: "Done: Turn the pots" }).click({ timeout: 40_000 });
	await page.locator(".composer-box textarea").first().fill("How much shade do they need?");
	await page.keyboard.press("Enter");
	await page.locator(".bubble.user").filter({ hasText: "How much shade" }).waitFor();
	await goTo("rooms");
	for (const place of [sideRow("Balcony"), page.locator(".home-page .room-row").filter({ hasText: "Balcony" })]) await place.getByText("New answer", { exact: true }).waitFor({ timeout: 30_000 });
	await shot(page, "8-answer-right-after");
	await page.waitForTimeout(1_500);
	assert.equal(await reminders.locator(":focus").count(), 0, "Done was pressed in its room: here the keyboard isn't put on Undo, where Enter would take it back and hold every row still");
	row("an answer to what was asked right after a reminder is new, in the list and on All rooms");

	// ── What isn't one ──
	assert.equal((await answer(town, news, { is: "done", at: at(now) })).status, 404, "a task isn't ticked off");
	for (const body of [{ is: "done" }, { is: "gone", at: at(now) }, { is: "done", at: "soon" }, { is: "done", at: at(now), room: "x" }]) assert.equal((await answer(moving, movers, body)).status, 400, JSON.stringify(body));
	assert.equal((await answer(moving, movers, { is: "later", at: at(now - HOUR) })).status, 400, "never to a time that is over");
	row("a task can't be ticked off, and what isn't an answer to a reminder is refused");

	// ── The monthly limit is reached ──
	const { appendUsage } = await import("../src/usage-log.js");
	appendUsage({ ts: Date.now(), agent: town, persona: "business", model: "paid", provider: "anthropic", authType: "api_key", kind: "chat", input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: 5 } as Parameters<typeof appendUsage>[0]);
	const limited = await authedFetch(`${baseUrl}/api/usage/limit`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: null, limit: 1 }) });
	assert.equal(limited.status, 200, await limited.clone().text());
	await goTo("rooms");
	add(town, "Evening news", at(Date.now() - 1_000), Date.now() - HOUR, "Look up the evening news and tell me the headlines.");
	add(town, "Pay the gardener", at(Date.now() - 1_000), Date.now() - HOUR, "Remind me to pay the gardener.");
	const scheduledLine = page.locator(".rooms-sidebar-foot").getByRole("button", { name: "Scheduled. A task didn't run", exact: true });
	await scheduledLine.locator(".side-dot").waitFor({ timeout: 60_000 });
	await line("Pay the gardener").getByRole("button", { name: "Done" }).waitFor();
	await shot(page, "8-monthly-limit");
	await scheduledLine.click();
	await page.getByText(/monthly limit/i).first().waitFor();
	await page.locator(".rooms-sidebar-foot").getByRole("button", { name: "Scheduled", exact: true }).waitFor();
	row("over the monthly limit a due reminder stands as ever, and Scheduled has a dot for the task that can't run, until it is looked at");
	assert.deepEqual(broken, [], "the page has no errors");
	console.log("reminders due ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "failed.png") }).catch(() => {});
	console.log(output.join("").split("\n").filter((each) => /"level":[56]/.test(each)).slice(-8).join("\n"));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
