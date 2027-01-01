// Scheduled's calendar: what ran and what comes, by day. A real server, no model, Chromium.
//
// - what a task did on a day is told without a word of it, only for tasks that are there, and for at most 45 days;
// - a single thing stands in its day, a task of every day is one line across the week with a dot where it didn't finish;
// - what comes opens its task, what ran opens its room, the + on a day starts a task for that day;
// - the month is kept after a reload, and on a phone a day pressed lists its tasks.
//
// CALENDAR_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { openAppHome } from "./smoke-open-app.js";
import { keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("scheduled calendar ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.CALENDAR_SHOTS;
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-calendar-ui-")), "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { createBackgroundRun } = await import("../src/background-runs.js");
const roomOf = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const bakery = roomOf("Bakery"), studio = roomOf("Studio");
/** That day at noon, so that no hour of the check's own falls on another day. */
const day = (plus: number) => { const at = new Date(); at.setUTCHours(12, 0, 0, 0); at.setUTCDate(at.getUTCDate() + plus); return at; };
const NEWS = "Bakery news", OFFERS = "Compare the oven offers", REVIEW = "Weekly review";
const add = (roomId: string, name: string, type: "cron" | "once", schedule: string) => schedules.addPersistentRoomScheduleJob(roomId, { name, type, schedule, prompt: `Do this: ${name}.`, now: new Date() }).id;
const news = add(bakery, NEWS, "cron", "0 0 12 * * *");
add(studio, OFFERS, "once", day(1).toISOString());
const review = add(studio, REVIEW, "cron", `0 0 12 * * ${day(-1).getUTCDay()}`);
const ran = (roomId: string, schedulerJobId: string, at: Date, status: "succeeded" | "failed") => createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { schedulerJobId, trigger: "schedule-due", dueAt: at.toISOString() }, status, message: "Flour is up", now: at });
ran(bakery, news, day(-1), "failed");
ran(bakery, news, day(-2), "succeeded");
ran(studio, review, day(-1), "succeeded");
ran(studio, "sched_deleted1", day(-1), "succeeded");

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const said = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const fits = async (page: Page, what: string) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} is wider than the screen`);
const shot = async (page: Page, name: string) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

try {
	const page = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: { width: 1280, height: 900 } })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);

	const past = (from: Date, to: Date) => page.evaluate(async (query: string) => { const answer = await fetch(`/api/scheduled-tasks/past?${query}`); return { status: answer.status, body: await answer.json() }; }, `from=${from.toISOString()}&to=${to.toISOString()}`);
	const read = await past(day(-3), day(0));
	assert.deepEqual(read.body.runs.map((run: { jobId: string; as: string }) => `${run.jobId === news ? "news" : run.jobId === review ? "review" : run.jobId} ${run.as}`).sort(), ["news bad", "news done", "review done"], "what ran, of tasks that are there");
	assert.ok(!JSON.stringify(read.body).includes("Flour"), "none of its words");
	assert.equal((await past(day(-60), day(0))).status, 400, "at most 45 days");
	row("what tasks did on past days is told by day, without a word of it");

	await page.getByRole("link", { name: "Scheduled", exact: true }).or(page.getByRole("button", { name: "Scheduled", exact: true })).filter({ visible: true }).first().click();
	const calendar = page.getByRole("region", { name: "Calendar" });
	/** The day's own cell, in this week or the one beside it. */
	const cell = async (plus: number) => {
		await calendar.waitFor();
		const today = calendar.getByRole("button", { name: "Today", exact: true });
		if (await today.isVisible()) await today.click();
		const found = calendar.getByRole("group", { name: said.format(day(plus)), exact: true });
		if (!(await found.isVisible())) await calendar.getByRole("button", { name: plus < 0 ? "Earlier week" : "Later week" }).click();
		await found.waitFor();
		return found;
	};
	await (await cell(1)).getByRole("button", { name: new RegExp(`^${OFFERS}, `) }).waitFor();
	await (await cell(-1)).getByRole("button", { name: new RegExp(`^${REVIEW}, .*, done$`) }).waitFor();
	assert.equal(await calendar.getByRole("group").getByRole("button", { name: new RegExp(`^${NEWS}`) }).count(), 0, "a task of every day is no thing on each day");
	assert.equal(await calendar.getByRole("button", { name: `${NEWS}, Every day at ${await page.locator(".task-row", { hasText: NEWS }).innerText().then((words) => /at (\d\d:\d\d)/.exec(words)![1])}` }).count(), 1, "but one line");
	await calendar.locator(".cal-habit i.is-bad").first().waitFor();
	await fits(page, "the week");
	await shot(page, "week");
	row("a single thing stands in its day, a task of every day is one line with a dot where it didn't finish");

	await (await cell(1)).getByRole("button", { name: new RegExp(`^${OFFERS}, `) }).click();
	const window = page.getByRole("dialog");
	await window.getByText(`Do this: ${OFFERS}.`).first().waitFor();
	await page.keyboard.press("Escape");
	await window.waitFor({ state: "detached" });
	const free = await cell(1);
	await free.hover();
	await free.getByRole("button", { name: `Add a task on ${said.format(day(1))}` }).click();
	assert.equal(await window.locator('input[type="date"]').inputValue(), day(1).toISOString().slice(0, 10), "the + takes the day along");
	await page.keyboard.press("Escape");
	await window.waitFor({ state: "detached" });
	await (await cell(-1)).getByRole("button", { name: new RegExp(`^${REVIEW}, `) }).click();
	await page.waitForURL((url) => url.hash.includes(studio));
	row("what comes opens its task, the + takes its day along, what ran opens its room");

	await page.goBack();
	await page.setViewportSize({ width: 761, height: 600 });
	const times = calendar.locator(".cal-chip > small");
	await times.first().waitFor();
	assert.deepEqual(await times.evaluateAll((all) => all.filter((one) => one.scrollWidth > one.parentElement!.clientWidth - (one as HTMLElement).offsetLeft).map((one) => one.textContent)), [], "in a small window a day's times aren't cut off");
	await page.setViewportSize({ width: 1280, height: 900 });
	await calendar.getByRole("button", { name: "Month", exact: true }).click();
	assert.ok(await calendar.getByRole("group").count() >= 28, "a whole month");
	await page.reload();
	await calendar.getByRole("button", { name: "Month", exact: true, pressed: true }).waitFor();
	await calendar.locator(".cal-habits").getByText(NEWS).waitFor();
	assert.ok(await calendar.getByRole("img", { name: NEWS }).count() > 0, "in a month the days of a daily task show its room's door");
	await fits(page, "the month");
	await shot(page, "month");
	await page.setViewportSize({ width: 390, height: 844 });
	await fits(page, "the month on a phone");
	const month = calendar.getByRole("group", { name: said.format(day(1)), exact: true });
	if (!(await month.isVisible())) await calendar.getByRole("button", { name: "Later month" }).click();
	await month.getByRole("button", { name: `Show ${said.format(day(1))}` }).click();
	await calendar.locator(".cal-picked").getByText(OFFERS).waitFor();
	await calendar.locator(".cal-picked").getByText(NEWS).waitFor();
	await shot(page, "month-phone");
	row("the month is kept, and on a phone a day pressed lists its tasks");

	const december = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: { width: 1280, height: 900 } })).newPage();
	await december.clock.setFixedTime(new Date("2026-12-31T12:00:00Z"));
	await openAppHome(december, baseUrl);
	await december.getByRole("link", { name: "Scheduled", exact: true }).or(december.getByRole("button", { name: "Scheduled", exact: true })).filter({ visible: true }).first().click();
	const week = december.getByRole("region", { name: "Calendar" });
	await week.getByRole("group", { name: "Thursday 31 December", exact: true }).waitFor();
	assert.equal(await week.getByRole("heading").first().innerText(), "December 2026");
	await week.getByRole("button", { name: "Later week" }).click();
	assert.equal(await week.getByRole("heading").first().innerText(), "January 2027");
	await shot(december, "december");
	row("a week over the end of a month has the name of the month it begins in");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("scheduled calendar ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-1500));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
