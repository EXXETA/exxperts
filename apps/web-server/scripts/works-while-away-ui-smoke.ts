// What the person sees of work that goes on without them, in a real server that is made to sleep (it is stopped as a whole
// and let go on), with a scripted model and the system's own tool played by a script:
//
// - Scheduled says of a task due in the night when it was due and when it ran, and of one that was left out that it didn't run;
// - while a job works, its room says on battery that the computer may go to sleep, and one press keeps it awake; plugged in,
//   the opened job says that it stays awake; Settings has the same choices, and a paired page's request can't make them;
// - a job whose AI is gone when the computer wakes goes on by itself once it is back, and says so;
// - one whose AI stays away ends as ever, with the reason.
//
// AWAY_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (process.platform !== "linux" || !fs.existsSync(chromium.executablePath())) {
	console.log("works while away ui smoke skipped (needs Linux and Chromium)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.AWAY_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-away-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const bin = path.join(tempHome, "bin"), held = path.join(tempHome, "held.log"), power = path.join(tempHome, "power");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "systemd-inhibit"), `#!/bin/sh\necho held >> ${held}\ncat > /dev/null\necho ended >> ${held}\n`, { mode: 0o755 }); // portability-ok: Linux only, above
const heldNow = () => fs.existsSync(held) && fs.readFileSync(held, "utf8").trim().endsWith("held");
const supply = (name: string, values: Record<string, string>) => { fs.mkdirSync(path.join(power, name), { recursive: true }); for (const [what, value] of Object.entries(values)) fs.writeFileSync(path.join(power, name, what), `${value}\n`); };
supply("BAT0", { type: "Battery", status: "Discharging" });
supply("AC", { type: "Mains", online: "1" });

const OFFERS = "Look for new offers and tell me what changed.", REVIEW = "Go through what is still open.";
const VENUES = "Compare the three venues", TRAINS = "Trains to Lisbon";
const venuesGo = gate(), trainsGo = gate();
const model = longJobsModel({
	chat: () => ({ words: "Two new offers came in: Casa do Rio is 40 euros cheaper, and Quinta da Serra has a free Friday." }),
	[VENUES]: async ({ results }) => {
		if (results.length === 0) return { calls: [progress(["Read the venues' pages", "done"], ["Compare the prices", "now"], ["Write the report", "next"])] };
		await venuesGo.opened;
		return { words: "**Casa do Rio** fits best: room for 14 and six minutes from the station." };
	},
	[TRAINS]: async () => { await trainsGo.opened; return { words: "The 9:39 is the best one." }; },
});
// The connection to the AI: cut as a sleep cuts it, and gone for as long as `away` says.
let away = false;
const sockets = new Set<Socket>();
model.server.on("connection", (socket) => {
	if (away) return void socket.destroy();
	sockets.add(socket);
	socket.on("close", () => sockets.delete(socket));
});
const cutOff = () => { away = true; for (const socket of sockets) socket.destroy(); };
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const roomId = newRoom("Lisbon offsite"), workRoom = newRoom("Work");

// The night before: asleep for three days until a moment ago, with an hourly task and a weekly one.
const now = Date.now(), HOUR = 3_600_000, DAY = 24 * HOUR, from = now - 3 * DAY;
schedules.addPersistentRoomScheduleJob(roomId, { name: "New offers", type: "interval", schedule: "6h", prompt: OFFERS, now: new Date(from - 5 * HOUR) });
const missed = new Date(now - 2 * DAY);
schedules.addPersistentRoomScheduleJob(workRoom, { name: "Weekly review", type: "cron", schedule: `0 0 8 * * ${missed.getUTCDay()}`, timeZone: "UTC", prompt: REVIEW, now: new Date(now - 6 * DAY) });
fs.writeFileSync(path.join(appDir, "time-away.json"), JSON.stringify({ seenAt: now, away: [{ from, to: now, why: "slept" }] }));

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", PATH: `${bin}:${process.env.PATH}`, XDG_CURRENT_DESKTOP: "", EXXPERTS_TEST_POWER_SUPPLY: power, EXXPERTS_TEST_SLEPT_MS: "4000", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH, EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" }) });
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
/** The whole server stands still, as in a sleep, while the test runs on. */
const sleepFor = async (ms: number, during: () => void = () => {}) => {
	process.kill(server.pid!, "SIGSTOP");
	during();
	await new Promise((resolve) => setTimeout(resolve, ms));
	process.kill(server.pid!, "SIGCONT");
};
type Job = { id: string; name: string; state: string; problem?: string; result?: string; wentOn?: { why: string } };
const jobOf = async (name: string) => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs`)).json() as { jobs: Job[] }).jobs.find((job) => job.name === name);
const jobsAt = `${baseUrl}/api/persistent-agents/${roomId}/jobs`, json = { "content-type": "application/json" };
/** A job of the room, with the yes that one asks for first when its words speak of pages to find: that it may open them. */
const startJob = async (name: string, asks = false) => {
	assert.equal((await authedFetch(jobsAt, { method: "POST", headers: json, body: JSON.stringify({ name, instructions: `${name}, please.`, typed: false }) })).status, 201);
	if (!asks) return;
	type Job = { id: string; name: string; card?: { id: string } };
	let job: Job | undefined;
	await waitUntil(async () => { job = ((await (await authedFetch(jobsAt)).json()) as { jobs: Job[] }).jobs.find((one) => one.name === name); return job?.card !== undefined; }, `${name} asks whether it may open pages`, 20_000);
	// No yes is taken right after the question.
	await new Promise((resolve) => setTimeout(resolve, 900));
	assert.equal((await authedFetch(`${jobsAt}/${job!.id}`, { method: "POST", headers: json, body: JSON.stringify({ do: "card", card: job!.card!.id, answer: { value: "once" } }) })).status, 200);
};

try {
	const page = await (await browser.newContext({ ...zone, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	await openAppHome(page, baseUrl);
	const goTo = async (screen: "scheduled" | `room/${string}`) => { await page.goto(`${baseUrl}/#/${screen}`); };

	// ── The night ──
	await goTo("scheduled");
	const line = (name: string) => page.locator(".task-row").filter({ hasText: name });
	await line("New offers").getByText(/was due (at|yesterday at) \d\d:\d\d/).waitFor({ timeout: 30_000 });
	await line("Weekly review").getByText(new RegExp(`Didn't run on ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(missed)}( \\d{4})? at 08:00, as this computer slept`)).waitFor();
	assert.equal(model.of("chat").length, 1, "it ran once for all of them");
	await shot(page, "1-after-the-night");
	await line("Weekly review").getByRole("button", { name: /Run now/ }).first().click();
	await waitUntil(async () => await line("Weekly review").getByText("Didn't run").count() === 0, "run by hand, it is made good", 30_000);
	row("Scheduled says what was due in the night and ran once, and what won't run by itself, until it is run");

	// ── Awake for a job ──
	await waitUntil(() => !heldNow(), "nothing works, so the computer may sleep", 60_000);
	await startJob(VENUES, true);
	await waitUntil(heldNow, "the computer is held awake while it works", 20_000);
	await goTo(`room/${roomId}`);
	const awake = page.locator(".jobs-dock .awake-line"), job = page.locator(".jobs-dock").getByRole("button", { name: VENUES, exact: true });
	await job.waitFor();
	await page.waitForTimeout(1_500);
	assert.equal(await awake.count(), 0, "while all is well the job is one line");
	await job.click();
	await awake.getByText("This computer stays awake until it's done. On a laptop, leave the lid open.").waitFor();
	await shot(page, "2-stays-awake");
	await job.click();
	await awake.waitFor({ state: "detached" });
	supply("AC", { online: "0" });
	await awake.getByText("This computer runs on battery, so it may go to sleep. What works now then goes on when it wakes.").waitFor({ timeout: 60_000 });
	assert.equal(heldNow(), false, "on battery it is let go");
	await shot(page, "3-on-battery");
	await awake.getByRole("button", { name: "Stay awake on battery" }).click();
	await awake.waitFor({ state: "detached" });
	await waitUntil(heldNow, "one press holds it on battery");
	supply("AC", { online: "1" });
	assert.equal((await authedFetch(`${baseUrl}/api/keep-awake`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ onBattery: "yes" }) })).status, 400);
	row("while a job works, its room says on battery that the computer may go to sleep, and one press keeps it awake");

	await openSettingsFromSidebar(page);
	const awakeWhen = (on: Page) => on.getByRole("group", { name: "Stay awake while a room works" });
	await awakeWhen(page).scrollIntoViewIfNeeded();
	assert.equal(await awakeWhen(page).getByRole("button", { name: "Always" }).getAttribute("aria-pressed"), "true", "the press is a setting");
	await shot(page, "4-settings", async (other) => {
		await openSettingsFromSidebar(other);
		if (other.viewportSize()!.width < 600) await other.getByRole("button", { name: /^General/ }).click();
		await awakeWhen(other).scrollIntoViewIfNeeded();
	});
	// One choice of three: Never leaves no Always behind it for a battery.
	const chosen = async () => { const { whileWorking, onBattery } = await (await authedFetch(`${baseUrl}/api/keep-awake`)).json() as { whileWorking: boolean; onBattery: boolean }; return `${whileWorking} ${onBattery}`; };
	for (const [name, want] of [["Never", "false false"], ["Plugged in", "true false"]] as const) {
		await awakeWhen(page).getByRole("button", { name }).click();
		await waitUntil(async () => (await chosen()) === want, `${name} is saved`);
	}
	await page.keyboard.press("Escape");
	row("the three answers are one row in Settings, General");

	// ── A sleep in the middle of it ──
	await waitUntil(() => model.of(VENUES).length === 2, "it waits for the AI");
	await sleepFor(8_000, cutOff);
	// The runtime asks again by itself, for 14 seconds and what each try takes, and as long again once the job goes on: the
	// network comes back in the second of these.
	await page.waitForTimeout(24_000);
	assert.equal((await jobOf(VENUES))?.state, "working", "it doesn't give up");
	away = false;
	await waitUntil(async () => model.of(VENUES).length >= 3, "it asks again once the AI is back", 40_000);
	assert.match(model.of(VENUES).at(-1)!, /Read the venues' pages/, "from where it was");
	venuesGo.open();
	await waitUntil(async () => (await jobOf(VENUES))?.state === "done", "and is done", 40_000);
	assert.equal((await jobOf(VENUES))?.wentOn?.why, "slept");
	await goTo(`room/${roomId}`);
	// Its row still says "working" for a moment on a busy computer, and one pressed while the room is still coming closes
	// with the page it was on: it is pressed until it stays open.
	const venuesRow = page.locator(".job-row.is-done").filter({ hasText: VENUES }), wentOn = page.getByText(/^Went on by itself at \d\d:\d\d, after this computer slept\.$/);
	await waitUntil(async () => {
		if (await wentOn.isVisible()) return true;
		if (await venuesRow.and(page.locator(":not([data-open])")).count()) await venuesRow.getByRole("button").first().click();
		return wentOn.waitFor({ timeout: 1_000 }).then(() => true, () => false);
	}, "the row says that it went on by itself");
	await shot(page, "5-went-on", (other) => other.locator(".job-row").filter({ hasText: VENUES }).getByRole("button").first().click());
	row("a job the sleep cut off goes on by itself once the AI is back, and says so");

	await startJob(TRAINS);
	await waitUntil(() => model.of(TRAINS).length === 1, "the second one waits for the AI");
	await sleepFor(8_000, cutOff);
	await waitUntil(async () => (await jobOf(TRAINS))?.state === "failed", "an AI that stays away ends it", 90_000);
	assert.match((await jobOf(TRAINS))!.problem!, /What is done so far is kept\.$/);
	row("one whose AI stays away ends with the reason, and doesn't try for ever");

	assert.deepEqual(broken, []);
	console.log("works while away ui smoke passed");
} catch (error) {
	if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "0-failed.png") }).catch(() => {});
	const left = await authedFetch(`${baseUrl}/api/scheduled-tasks`).then((answer) => answer.text()).catch(String);
	console.error(left.slice(0, 6_000));
	console.error(output.join("").split("\n").slice(-25).join("\n"));
	throw error;
} finally {
	try { process.kill(server.pid!, "SIGCONT"); } catch {}
	venuesGo.open();
	trainsGo.open();
	await browser.close().catch(() => {});
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
