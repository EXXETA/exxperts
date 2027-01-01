// What a person meets of a task whose reports nobody opens, one whose day has passed, and a report they want otherwise.
// A real server, a scripted model, Chromium.
//
// - Scheduled says it once under its task: Less often, Switch off, Keep; the task changes only by a press,
//   Undo stands in its place, and an answer that can't be saved says so;
// - in the room it stands above the message box;
// - under a report, "shorter, and only on Mondays" brings a card; nothing changes until Change it, the next run reads
//   the wish, and Undo takes it back; the card says how it stands after a reload;
// - on a phone nothing is wider than the screen.
//
// REPORTS_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("scheduled reports ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.REPORTS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-reports-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const NEWS = "Look up what is new for the bakery trade this morning and tell me what matters.", ASK = "Shorter, and only on Mondays please.";
const model = longJobsModel({
	chat: ({ told, results }) => {
		if (told.startsWith(ASK)) return results.length === 0 ? { calls: [{ name: "change_task", arguments: { report: "Three sentences at most.", repeat: "week", days: ["Mon"] } }] } : { words: "Flour is up 4 percent, and the new oven rules start in May. The change is ready, press Change it to keep it." };
		if (told.includes("Report: Three sentences")) return { words: "Butter fell back to last month's price." };
		if (told.includes(NEWS)) return { words: "**Flour went up by 4 percent** since yesterday, the second rise this month. Your supplier's price list from 1 March still holds until the end of the month, so ordering before then saves about 60 euros.\n\nThe new rules for gas ovens start on 1 May. Your oven is from 2019 and falls under them: it needs one inspection, and the guild has a list of who does it.\n\nNothing needs an answer from you today." };
		return { words: "Noted." };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { writeReportOffers } = await import("../src/scheduled-report-offers-store.js");
const DAY = 86_400_000, ago = (days: number) => new Date(Date.now() - days * DAY);
const roomOf = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const bakery = roomOf("Bakery"), lisbon = roomOf("Lisbon trip"), studio = roomOf("Studio");
// The trip's comes tomorrow and came on no day since it was set up, so nothing is late.
const early = "0 0 7 * * *";
const add = (roomId: string, name: string, prompt: string, days: number, schedule = early) => schedules.addPersistentRoomScheduleJob(roomId, { name, type: "cron", schedule, prompt, now: ago(days) }).id;
const news = add(bakery, "Bakery news", NEWS, 0), last = ago(1);
const weather = add(lisbon, "Lisbon weather", `The weather in Lisbon for our trip until ${last.getDate()} ${last.toLocaleDateString("en-GB", { month: "long" })}.`, 2, `0 0 7 * * ${ago(-1).getUTCDay()}`);
const digest = add(studio, "Industry digest", "Sum up what other studios published.", 0);
writeReportOffers(studio, { [digest]: { unread: { at: new Date().toISOString(), count: 5 } } }, [digest]);

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_ENABLED: "false" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
const shot = async (page: Page, name: string) => {
	for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
		await page.setViewportSize(viewport);
		await page.waitForTimeout(shots ? 500 : 150);
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
		for (const colorScheme of shots ? ["light", "dark"] as const : []) {
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(400);
			await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
		}
	}
	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize(WIDE);
};

try {
	const page = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: WIDE, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);
	const jobNow = (roomId: string, jobId: string) => schedules.listPersistentRoomScheduleJobs(roomId).find(({ id }) => id === jobId)!;

	// ── Scheduled ──
	await page.goto(`${baseUrl}/#/scheduled`);
	const listed = (name: string) => page.locator(".task-row").filter({ hasText: name });
	const over = listed("Lisbon weather"), unread = listed("Industry digest");
	await over.getByRole("button", { name: /^Switch off/ }).waitFor({ timeout: 20_000 });
	assert.equal(await over.getByRole("button", { name: /^Less often/ }).count(), 0, "what is over isn't offered less often");
	await shot(page, "1-scheduled");
	await over.getByRole("button", { name: /^Switch off/ }).click();
	await over.getByText("Switched off. Scheduled keeps it.").waitFor();
	assert.equal(jobNow(lisbon, weather).enabled, false);
	row("Scheduled says under the task that it is over, and Switch off switches it off");

	await unread.getByText("You haven't opened its last 5 reports.").waitFor({ timeout: 20_000 });
	await page.route("**/api/report-offers/*", (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"synthetic"}' }));
	await unread.getByRole("button", { name: /^Less often/ }).click();
	await unread.getByText("That didn't save. Try again.").waitFor();
	await page.unroute("**/api/report-offers/*");
	assert.equal(jobNow(studio, digest).schedule, early);
	await unread.getByRole("button", { name: /^Less often/ }).click();
	await unread.getByText("OK, it comes every Monday at 07:00 now.").waitFor();
	assert.equal(jobNow(studio, digest).schedule, "0 0 7 * * 1");
	assert.ok(await unread.getByRole("button", { name: "Undo" }).evaluate((button) => button === document.activeElement), "the keyboard is at Undo");
	await shot(page, "2-answered");
	await unread.getByRole("button", { name: "Undo" }).click();
	await unread.getByRole("button", { name: /^Keep/ }).waitFor();
	assert.equal(jobNow(studio, digest).schedule, early, "Undo puts its time back");
	row("and what lies unopened; less often is one press with Undo");

	// ── In its room ──
	await page.goto(`${baseUrl}/#/room/${studio}`);
	const box = page.locator(".composer textarea:not(.page-left *)");
	await box.waitFor();
	await box.fill("Hello");
	await box.press("Enter");
	const line = page.locator(".room-workspace-nudge.report-offer");
	await page.getByText("Noted.").first().waitFor({ timeout: 20_000 });
	await line.getByText("You haven't opened its last 5 reports.").waitFor({ timeout: 20_000 });
	await shot(page, "4-room-line");
	await line.getByRole("button", { name: /^Keep/ }).click();
	await line.getByText("OK, it stays as it is.").waitFor();
	assert.equal(jobNow(studio, digest).schedule, early);
	await page.reload();
	await page.getByText("Noted.").first().waitFor({ timeout: 20_000 });
	await page.waitForTimeout(1_000);
	assert.equal(await line.count(), 0, "after Keep it isn't said again");
	row("the room says it above the message box, and never again after Keep");

	// ── A report, wanted otherwise ──
	const runNow = async () => {
		await page.goto(`${baseUrl}/#/scheduled`);
		await listed("Bakery news").hover();
		await listed("Bakery news").getByRole("button", { name: "Run now" }).click();
		// The row's marks give way to its time again.
		await page.mouse.move(2, 2);
	};
	await runNow();
	await waitUntil(() => model.of("chat").some((each) => each.includes(NEWS)), "the task runs");
	await listed("Bakery news").getByText(/^Ran at /).waitFor({ timeout: 30_000 });
	await page.goto(`${baseUrl}/#/room/${bakery}`);
	await page.getByText("Flour went up by 4 percent").first().waitFor({ timeout: 20_000 });
	await box.fill(ASK);
	await box.press("Enter");
	const card = page.getByRole("region", { name: /^Change to a scheduled task: / });
	await card.getByText("From then on: every Monday at 07:00").waitFor({ timeout: 20_000 });
	await card.getByText("Its reports: “Three sentences at most.”").waitFor();
	await page.getByText("The change is ready").waitFor();
	assert.equal(jobNow(bakery, news).prompt, NEWS, "nothing has changed yet");
	assert.equal(jobNow(bakery, news).schedule, early);
	await shot(page, "5-change");
	await card.getByRole("button", { name: "Change it" }).click();
	await card.getByText(/^Changed: .*, every Monday at 07:00\. Its reports: “Three sentences at most\.”$/).waitFor();
	assert.deepEqual([jobNow(bakery, news).prompt, jobNow(bakery, news).schedule], [`${NEWS}\n\nReport: Three sentences at most.`, "0 0 7 * * 1"]);
	await shot(page, "6-changed");
	await card.getByRole("button", { name: "Undo" }).click();
	await card.getByRole("button", { name: "Change it" }).waitFor();
	assert.deepEqual([jobNow(bakery, news).prompt, jobNow(bakery, news).schedule], [NEWS, early], "Undo takes all of it back");
	await card.getByRole("button", { name: "Change it" }).click();
	await card.getByText(/^Changed: .*, every Monday at 07:00\. Its reports: “Three sentences at most\.”$/).waitFor();
	await page.reload();
	await card.getByText(/^Changed: .*, every Monday at 07:00\. Its reports: “Three sentences at most\.”$/).waitFor({ timeout: 20_000 });
	await runNow();
	await waitUntil(async () => model.of("chat").some((each) => each.includes("Three sentences at most.")), "it ran again as changed", 40_000);
	row("“shorter, and only on Mondays” holds after one press, for the next run too, and can be undone");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("scheduled reports ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
