// The plan of a research job, as the person meets it: over the message box of its room before anything runs, changed, started
// with one press, and put aside with Not now. A real server, a scripted model, Chromium. How the limit holds is
// job-limit-smoke.ts's.
//
// JOB_PLAN_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark; JOB_PLAN_TIME=1 with an AI nobody pays
// by use.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { doorSaying } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("job plan ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.JOB_PLAN_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-plan-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const work = gate();
const QUESTIONS = ["Which tents for two weigh under 2 kg?", "What do they cost in Swiss shops today?", "How do they do in rain and wind?"];
const start = (more: Record<string, unknown> = {}) => ({ calls: [{ name: "start_job", arguments: { name: "Compare light tents for two", instructions: "Compare light tents for two people.", web: true, plan: { questions: QUESTIONS, places: "Makers' own pages, Swiss outdoor shops and two test magazines" }, ...more } }] });
const model = longJobsModel({
	"Compare light tents": async ({ results }) => {
		if (results.length === 0) return { calls: [progress(["Find tents under 2 kg", "now"], ["Read prices", "next"], ["Read tests", "next"])] };
		await work.opened;
		return { words: "The Aster 2 is the lightest that stays dry.\n\n| Tent | Weight |\n|---|---|\n| Aster 2 | 1.4 kg |" };
	},
	"Compare boats": ({ told, asked, mayWrite }) => (told.startsWith("You are at the limit")
		? { words: "Two of the three boats fit on the lake. Prices of the third are still open.", tokens: { prompt: 30_000, completion: 900 } }
		: { calls: [progress(["Read about boats", asked > 1 ? "done" : "now"], ["Read prices", asked > 1 ? "now" : "next"])], tokens: { prompt: 20_000 + 2_000 * asked, completion: Math.min(mayWrite, 4_000) } }),
	chat: ({ told, results }) => (results.length > 0 ? { words: "The plan is ready. Change it, or just press Start." } : /tent/.test(told) ? start() : /boats/.test(told) ? start({ name: "Compare boats", instructions: "Compare boats." }) : { words: "Hello." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir, process.env.JOB_PLAN_TIME ? undefined : { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 });
const agents = await import("../src/persistent-agents.js");
agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Alex", preferredUserAddress: "Alex" });
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000" }) });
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
	const enter = async () => { await page.locator(".sidebar").getByRole("link", { name: /Trips/ }).first().click(); await page.locator(".composer-box textarea").first().waitFor(); };
	await enter();
	const say = async (words: string) => { await page.locator(".composer-box textarea").first().fill(words); await page.keyboard.press("Enter"); };
	await say("Which light tent for two should we buy? Look into it properly in the background.");
	const ask = page.locator(".ask-panel");
	await ask.getByText("Plan: Compare light tents for two").waitFor({ timeout: 30_000 });
	assert.deepEqual(await ask.locator(".plan-questions li").allInnerTexts(), QUESTIONS);
	await page.getByText("The plan is ready. Change it, or just press Start.").first().waitFor();
	assert.equal(model.of("Compare light tents").length, 0, "nothing of the job runs before Start");
	await shot(page, "1-plan");
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Change" }).click();
	await shot(page, "2-change");
	await ask.getByRole("textbox", { name: "Question 3" }).fill("Which of them can be repaired?");
	await ask.getByRole("button", { name: /Start/ }).click();
	await ask.waitFor({ state: "detached" });
	await waitUntil(() => model.of("Compare light tents").length > 0, "the job began");
	assert.match(model.of("Compare light tents")[0]!, /Which of them can be repaired\?/);
	assert.doesNotMatch(model.of("Compare light tents")[0]!, /rain and wind/);
	await shot(page, "3-works");
	work.open();
	await page.locator(".job-in-chat .job-row").getByText("The Aster 2 is the lightest that stays dry.").first().waitFor({ timeout: 30_000 });
	await shot(page, "4-done");
	row("the plan stands over the box before anything runs, can be changed, and one press starts it as it reads then");

	await say("And another look at tents, please.");
	await ask.getByText("Plan: Compare light tents for two").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: /Not now/ }).click();
	await ask.waitFor({ state: "detached" });
	const put = page.locator(".job-in-chat .job-row").filter({ hasText: "Not started" });
	await put.waitFor();
	await shot(page, "5-not-now");
	await put.getByRole("button", { name: /Show the plan/ }).first().click();
	await ask.getByText("Plan: Compare light tents for two").waitFor();
	row("Not now puts the plan aside, and it can be shown again");
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: /Not now/ }).click();

	if (!process.env.JOB_PLAN_TIME) {
		await say("Now boats.");
		await ask.getByText("Plan: Compare boats").waitFor({ timeout: 30_000 });
		await page.locator(".sidebar").getByRole("link", { name: "All rooms", exact: true }).click();
		await doorSaying(page, "Waits for you").waitFor();
		await shot(page, "6-all-rooms");
		await enter();
		await ask.getByLabel("Stops at").selectOption("$1");
		await page.waitForTimeout(1_200);
		await ask.getByRole("button", { name: /Start/ }).click();
		const boats = page.locator(".job-in-chat .job-row").filter({ hasText: "Compare boats" });
		await boats.getByText("It stopped at its limit of $1. The report is what it had found by then.").waitFor({ timeout: 30_000 });
		await boats.getByText("Two of the three boats fit on the lake.").first().waitFor();
		await shot(page, "7-limit");
		await boats.getByRole("button", { name: "Go on, up to $1 more" }).click();
		await waitUntil(() => model.of("Compare boats").some((asked) => asked.includes("gives you as much again")), "it goes on");
		row("the plan waits on Home too, and a job that stopped at the limit chosen on its card says so and goes on with one press");
	}
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("job plan ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "job-plan-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
