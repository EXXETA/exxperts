// What a person learns of a scheduled task without opening its chat, in a real room with a scripted model and a browser
// in another time zone than the server:
//
// - a task whose time passed while exxperts was closed says when it was due and that it starts now, then that it came late;
// - one that couldn't open its pages says so on Scheduled, in place of a tick, names the sites, and one press
//   allows exactly those and runs it again; the room's list then holds them;
// - in the chat its run stands under the task's name and time, never as a message of the person's;
// - Run now starts one beside its times; one that fails says why there and what helps, with Run again;
// - the window: the first day pressed takes today's place, any number that can't be used gets one line, the sites the room
//   opened before are offered, and a time is the person's own clock's in the form, the list and the week;
// - the server allows only what a run's own record names, and only a site the room's chat opened.
//
// SCHEDULED_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("scheduled news ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SCHEDULED_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-news-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

// Names under .invalid never resolve, so an allowed page is asked for and fails without leaving this computer.
const SITES = ["casadorio.invalid", "quintadaserra.invalid", "lxfactory.invalid"];
const VENUES = "Check whether anything changed at the three venues and tell me the short version.";
const BUDGET = "Compare this week's costs with the budget.";
const MAIL = "Read the new mail and say who waits for an answer.";
let budgetFails = true;
const model = longJobsModel({
	chat: ({ told, results }) => {
		if (told.includes(BUDGET)) return budgetFails ? { fails: "Incorrect API key provided: sk-SECRET-1234.", status: 401 } : { words: "The budget holds, with 640 euros left." };
		if (told.includes(MAIL)) return { words: "NOTHING_NEW\nNo new mail." };
		if (results.length === 0) return { calls: SITES.map((site) => ({ name: "fetch_url", arguments: { url: `https://${site}/news` } })) };
		return { words: "Take Casa do Rio: nothing changed there, and it is still free from 12 to 14 March." };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { readAlsoAllowed } = await import("../src/room-box/also-allowed.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Lisbon offsite", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

// Due four hours ago, in a store from before tasks kept a zone.
const due = new Date(Date.now() - 4 * 3_600_000);
due.setUTCSeconds(0, 0);
schedules.addPersistentRoomScheduleJob(roomId, { name: "Morning venue news", type: "cron", schedule: `0 ${due.getUTCMinutes()} ${due.getUTCHours()} * * *`, prompt: VENUES, now: new Date(Date.now() - 3 * 86_400_000) });
const zurich = (at: Date) => at.toLocaleTimeString("en-GB", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const start = async (env: Record<string, string> = {}) => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", ...env }) });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	return server;
};
// First with nothing looking for due tasks, so what the page says before one begins stays to be read.
let server = await start({ EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_ENABLED: "false" });
const browser = await chromium.launch();
const zone = { timezoneId: "Europe/Zurich", locale: "en-GB" };
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-light", { ...zone, viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { ...zone, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { ...zone, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const looks: Array<[string, Page]> = [];
const shot = async (page: Page, name: string, prepare?: (page: Page) => Promise<unknown>) => {
	if (!shots) return;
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
		// A room left open here would hold the next run back.
		await other.goto("about:blank");
	}
};

try {
	const page = await (await browser.newContext({ ...zone, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	await openAppHome(page, baseUrl);
	const task = (name: string) => page.locator(".task-row").filter({ hasText: name });
	const goTo = async (screen: "rooms" | "scheduled") => { await page.goto(`${baseUrl}/#/${screen}`); };
	const ask = (pathname: string, init?: { method: string; body?: unknown }) => page.evaluate(async ({ pathname, init }) => {
		const response = await fetch(pathname, { method: init?.method ?? "GET", credentials: "include", ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }) });
		return { status: response.status, body: await response.json().catch(() => null) as any };
	}, { pathname, init });

	// ── Late ──
	const wasDue = new RegExp(`Was due (at |yesterday at )${zurich(due)}, starts now`);
	await goTo("scheduled");
	await task("Morning venue news").getByText(wasDue).waitFor({ timeout: 30_000 });
	assert.equal(await task("Morning venue news").locator(".task-when").innerText(), `Every day at ${zurich(due)}`, "the list shows the person's own clock");
	await shot(page, "2-scheduled-starts-late");
	row("a task whose time passed says when it was due and that it starts now, in the person's own time");

	// ── It runs at once, and can't open its pages ──
	await stopSmokeServer(server);
	const restarted = Date.now();
	server = await start();
	await page.reload();
	const venues = task("Morning venue news");
	await venues.getByText("Couldn't open 3 pages").waitFor({ timeout: 40_000 });
	assert.ok(Date.now() - restarted < 40_000, "it started as the app opened, not at the scheduler's next minute");
	await venues.getByText(new RegExp(`, was due (at |yesterday at )${zurich(due)}$`)).waitFor();
	assert.ok(await page.getByRole("region", { name: "Waiting for you" }).filter({ has: venues }).isVisible(), "it stands with what waits for the person");
	assert.equal(await venues.getByText(/^Ran /).count(), 0, "and doesn't say that it ran");
	assert.ok((await venues.locator(".task-closed").innerText()).includes(`${SITES[0]}, ${SITES[1]} and ${SITES[2]}`), "it names each site");
	await shot(page, "3-scheduled-closed-pages");
	row("a task that couldn't open its pages says so on Scheduled, late as it came");

	// ── In the chat ──
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const asked = page.locator(".task-asked");
	await asked.getByText("Morning venue news").waitFor({ timeout: 30_000 });
	assert.equal(await page.locator(".bubble.user").count(), 0, "nothing stands as the person's own message");
	assert.match(await asked.innerText(), /^Morning venue news, \d\d:\d\d/, "its name and when it ran, on one line");
	assert.equal(await page.locator(".messages").getByText(VENUES).count(), 0, "what the AI was told isn't in the chat");
	await shot(page, "5-chat-task", async (other) => { await other.locator(".task-asked").waitFor({ timeout: 10_000 }); });
	await asked.getByRole("button").click();
	await page.waitForURL(/#\/scheduled/);
	await goTo("scheduled");
	row("in the chat its run stands under the task's name and time");

	// ── No ──
	const list = await ask("/api/scheduled-tasks");
	const run = list.body.rooms[0].runs[0], jobId = list.body.rooms[0].jobs[0].id as string;
	const of = (rest: string) => `/api/persistent-agents/${roomId}/${rest}`;
	assert.equal((await ask(of("scheduled-runs/bg_00000000000000000000000000000000/allow-sites"), { method: "POST" })).status, 404, "no such run");
	assert.equal((await ask(of(`schedules/sched_${"0".repeat(32)}/run`), { method: "POST" })).status, 404, "no such task");
	assert.equal((await ask(of(`schedules/${jobId}`), { method: "PATCH", body: { openSites: [{ host: "elsewhere.invalid", port: 443 }] } })).status, 400, "a site the room never opened");
	assert.equal((await ask(of(`schedules/${jobId}`), { method: "PATCH", body: { timeZone: "Nowhere/Land" , schedule: "0 0 8 * * *", type: "cron" } })).status, 400, "no such zone");
	assert.deepEqual(readAlsoAllowed(roomId).sites, [], "nothing was allowed by any of it");
	assert.equal(run.closed.pages, 3);
	row("the server refuses a run, a task, a site and a zone it doesn't know, and allows nothing");

	// ── Yes, and again ──
	await venues.getByRole("button", { name: "Allow and run again" }).click();
	await waitUntil(() => readAlsoAllowed(roomId).sites.length === 3, "the three sites are on the room's list", 10_000);
	assert.deepEqual(readAlsoAllowed(roomId).sites.map(({ host }) => host).sort(), [...SITES].sort(), "exactly the sites it named");
	await venues.getByText(/^Ran at /).waitFor({ timeout: 40_000 });
	assert.equal(await venues.locator(".task-closed").count(), 0);
	assert.equal(await venues.getByText(/was due/).count(), 0, "one the person started isn't late");
	await shot(page, "6-scheduled-after-yes");
	row("one press allows exactly those sites and runs it again");

	// ── The window ──
	const conversation = agents.getPersistentAgentStatus(roomId).activeThread!.threadId, thread = agents.getPersistentAgentThread(roomId, conversation)!;
	agents.writePersistentAgentThread(roomId, conversation, { state: thread.state, origin: thread.origin, model: thread.model, items: [...(thread.items ?? []), { kind: "tool", id: "seen-1", name: "fetch_url", args: { url: "https://www.timeout.example/lisbon" }, status: "done", result: "ok" }] }, { allowInactiveProfileModel: true });
	await page.getByRole("button", { name: "New task" }).click();
	const form = page.getByRole("dialog");
	await form.getByRole("button", { name: "More", exact: true }).click();
	await form.getByLabel("Name", { exact: true }).fill("Budget check");
	await form.locator("textarea").fill(BUDGET);
	const pick = async (label: string, choice: string) => { await form.getByRole("button", { name: new RegExp(`^${label}`) }).click(); await page.getByRole("menuitemradio", { name: choice, exact: true }).click(); };
	await pick("How often", "Custom");
	for (const value of ["", "0", "2.5", "999999"]) {
		await form.getByLabel("How many").fill(value);
		await form.getByRole("button", { name: "Create" }).click();
		assert.equal(await form.getByRole("alert").innerText(), "Choose a whole number of hours, from 1 to 8,784.", `one line for ${JSON.stringify(value)}`);
	}
	await pick("How often", "Every month");
	await pick("Date", "last day");
	await pick("A date or a day of the week", "first");
	await pick("Day of the week", "Sunday");
	assert.match((await form.locator(".sched-row").filter({ hasText: "Every month" }).innerText()).replace(/\s+/g, " "), /Every month ?on the ?first ?Sunday/, "a monthly task reads as a sentence");
	await pick("How often", "Every week");
	const days = form.getByRole("group", { name: "Days" });
	const today = new Date().toLocaleDateString("en", { weekday: "long", timeZone: "Europe/Zurich" }), other = today === "Monday" ? "Tuesday" : "Monday";
	await days.getByRole("button", { name: other }).click();
	assert.deepEqual(await days.locator('[aria-pressed="true"]').evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))), [other], "the first day pressed takes today's place");
	const picked = form.getByRole("button", { name: "How often: Every week" }).locator("span").first();
	assert.ok(await picked.evaluate((span) => span.scrollWidth <= span.clientWidth), "Every week is whole");
	await form.getByLabel("Time").fill("08:00");
	await form.getByRole("button", { name: "timeout.example" }).click();
	await shot(page, "7-window", async (each) => {
		await each.getByRole("button", { name: "New task" }).tap().catch(() => each.getByRole("button", { name: "New task" }).click());
		await each.getByRole("dialog").locator("textarea").fill("Every Monday, read lisbon.example and tell me what's on.");
		await each.getByRole("button", { name: /^How often/ }).click();
		await each.getByRole("menuitemradio", { name: "Every week", exact: true }).click();
	});
	await form.getByRole("button", { name: "Create" }).click();
	await form.waitFor({ state: "detached" });
	const budget = task("Budget check");
	assert.equal(await budget.locator(".task-when").innerText(), `Every ${other} at 08:00`);
	const stored = schedules.listPersistentRoomScheduleJobs(roomId).find(({ name }) => name === "Budget check")!;
	assert.equal(stored.timeZone, "Europe/Zurich");
	assert.equal(schedules.nextPersistentRoomScheduleRunAt(stored)?.slice(11, 16), new Date(Date.parse(`${stored.updatedAt.slice(0, 10)}T08:00:00Z`) - 60_000 * offset()).toISOString().slice(11, 16), "and it runs then");
	assert.ok(readAlsoAllowed(roomId).sites.some(({ host }) => host === "www.timeout.example"), "the site it was given is on the list");
	row("the window: days, numbers, sites opened before, and one time everywhere");

	// ── Run now, and a failure ──
	await budget.hover();
	await budget.getByRole("button", { name: "Run now" }).click();
	const WHY = /did not accept the saved key/;
	await budget.getByText(WHY).waitFor({ timeout: 40_000 });
	// Its room holds an older answer nobody has read, but what came last is that this one failed.
	assert.equal(await page.locator(".rooms-sidebar-line").first().getAttribute("data-words"), "Didn't finish");
	assert.equal(await page.getByText("New answer").count(), 0, "a failed task is no new answer");
	assert.equal(await page.getByText(BUDGET).count(), 0, "nor do its instructions stand there as if somebody said them");
	assert.doesNotMatch(await page.content(), /SECRET/, "the provider's own words, which can hold a key, are nowhere");
	await shot(page, "8-failed");
	await goTo("rooms");
	await page.locator(".room-row").getByText("Didn't finish", { exact: true }).waitFor();
	await goTo("scheduled");
	await budget.getByRole("button", { name: "Replace key" }).click();
	await page.getByRole("dialog", { name: "Settings" }).getByRole("heading", { name: "AI models" }).first().waitFor();
	// The key's own window opens with it, and the first Escape is for that one.
	const keyWindow = page.getByRole("dialog", { name: /^Edit / });
	await keyWindow.waitFor();
	await page.keyboard.press("Escape");
	await keyWindow.waitFor({ state: "detached" });
	await page.keyboard.press("Escape");
	await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "detached" });
	if (shots) {
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		await page.getByText(/did not accept the saved key/).first().waitFor();
		await page.waitForTimeout(800);
		await shot(page, "8b-chat-failed");
		await goTo("scheduled");
	}
	budgetFails = false;
	await budget.getByRole("button", { name: "Run again" }).click();
	// Under the pointer a row shows what can be done with it in place of its time.
	await page.mouse.move(2, 2);
	await budget.getByText(/^Ran at /).waitFor({ timeout: 40_000 });
	await shot(page, "9-scheduled-all-well");
	row("Run now starts one, a failed one says why there and what helps, and Run again brings its answer");

	// ── Nothing new ──
	await goTo("rooms");
	const said = () => page.locator(".rooms-sidebar-line").first().getAttribute("data-words");
	await waitUntil(async () => await said() === "New answer", "the list tells of the budget's answer", 30_000);
	const mail = schedules.addPersistentRoomScheduleJob(roomId, { name: "Morning mail", type: "cron", schedule: "0 0 7 * * *", timeZone: "Europe/Zurich", prompt: MAIL, tellOnlyNew: true });
	assert.equal((await ask(of(`schedules/${mail.id}/run`), { method: "POST" })).status, 200);
	await waitUntil(async () => ((await ask(of("background-runs"))).body.runs as Array<{ source: { scheduleId?: string }; status: string }>).some((run) => run.source.scheduleId === mail.id && run.status === "succeeded"), "it ran", 40_000);
	await page.reload();
	await page.locator(".room-row").first().waitFor();
	assert.equal(await said(), "New answer", "what was new before still is, and nothing else");
	await shot(page, "10-rooms-nothing-new");
	row("a task that found nothing new leaves no message, and neither the list nor All rooms speaks of it");
	console.log("scheduled news ui smoke passed");
} catch (error) {
	if (shots) for (const [index, open] of browser.contexts().flatMap((context) => context.pages()).entries()) await open.screenshot({ path: path.join(shots, `failed-${index}.png`) }).catch(() => {});
	console.error(output.join("").slice(-3_000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}

/** Minutes the browser's zone stands ahead of UTC today. */
function offset(): number {
	const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
	return (Date.parse(`${now.toLocaleString("sv-SE", { timeZone: "Europe/Zurich" }).replace(" ", "T")}Z`) - now.getTime()) / 60_000;
}
