// A job's question about every public page it finds, as the person meets it: over the message box of its room with its two
// answers and what each does, on Home, and after the yes a line on the job with the way back. A real server, a scripted
// model, Chromium. The rules behind it are job-pages-smoke.ts's.
//
// JOB_PAGES_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { gate, longJobsModel } from "./long-jobs-model.js";
import { doorSaying } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("job pages ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.JOB_PAGES_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-pages-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const [first, second] = [gate(), gate()];
const open = (...urls: string[]) => ({ calls: urls.map((url) => ({ name: "fetch_url", arguments: { url } })) });
const steps = (now: number) => ({ calls: [{ name: "job_progress", arguments: { steps: ["Find tents for four", "Read each offer", "Compare them"].map((text, at) => ({ text, state: at < now ? "done" : at === now ? "now" : "next" })) } }] });
// As a real AI wrote them: how a shop builds its address, and an everyday word that stands in the room's notes too.
const SHOPS = ["https://marmot.invalid/tungsten-4-person-tent/", "https://decathlon.invalid/en/search?Ntt=4%20person%20tent", "https://walmart.invalid/search?q=coleman+skydome+4+person", "https://dicks.invalid/search/SearchDisplay?searchTerm=coleman+skydome+4"];
const TOLD = ["https://camps.invalid/en/search?q=Quarnelle+4+person", "https://tents.invalid/search/SearchDisplay?searchTerm=quarnelle"];
const model = longJobsModel({
	"Look in shops": async ({ results }) => (results.length === 0 ? steps(1) : results.length === 1 ? open(...SHOPS) : results.length === 5 ? open(...TOLD) : { words: "The first one is the cheapest." }),
	"Compare tents": async ({ results }) => {
		if (results.length === 0) return steps(0);
		if (results.length === 1) return open("https://tents.invalid/four", "https://camping.invalid/tents");
		if (results.length === 3) { await first.opened; return steps(1); }
		if (results.length === 4) { await second.opened; return open("https://outdoor.invalid/"); }
		return { words: "The first one fits best." };
	},
	chat: ({ told, results }) => (/shops/.test(told) && results.length === 0 ? { calls: [{ name: "start_job", arguments: { name: "Look in shops", instructions: "Look for tents for four in shops.", web: true, start_now: true } }] } : /tents/.test(told) && results.length === 0 ? { calls: [{ name: "start_job", arguments: { name: "Compare tents", instructions: "Compare tents for four.", web: true, start_now: true } }] } : { words: "It is on it." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const { agentId } = agents.createPersistentAgentFromScaffoldInput({ displayName: "Tents", userName: "Alex", preferredUserAddress: "Alex" }).agent;
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");
const instance = createPersistentAgentInstance(agentId);
fs.appendFileSync(instance.l1bCurrentPath(instance.readAgentJson()), "\n\n- A person of few words, who reads what the display says.\n- Camps at the Lac de Quarnelle each summer.\n");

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
	const enter = async () => { await page.locator(".sidebar").getByRole("link", { name: /Tents/ }).first().click(); await page.locator(".composer-box textarea").first().waitFor(); };
	await enter();
	await page.locator(".composer-box textarea").first().fill("Compare tents for four in the background");
	await page.keyboard.press("Enter");
	const ask = page.locator(".ask-panel");
	await ask.getByText("Open the public pages it finds, for this job?").waitFor({ timeout: 30_000 });
	await ask.getByText("Open them:").waitFor();
	await ask.getByText(/It still asks before words from your files, mail or notes go to a new site/).waitFor();
	await ask.getByText("With “Ask me first” it shows you the addresses").waitFor();
	assert.equal(await ask.getByRole("button", { name: /Allow/ }).count(), 0, "it has its own two answers");
	await shot(page, "1-asks");
	await page.locator(".sidebar").getByRole("link", { name: "All rooms", exact: true }).click();
	await doorSaying(page, "Waits for you").waitFor();
	await shot(page, "2-all-rooms");
	await enter();
	await ask.getByRole("button", { name: "Open them" }).waitFor();
	// A press right as the question appears doesn't count.
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Open them" }).click();
	await ask.waitFor({ state: "detached" });
	const job = page.locator(".job-row").filter({ hasText: "Compare tents" });
	await job.locator(".job-name").click();
	await job.getByText("Opens public pages without asking until it is done.").waitFor();
	first.open();
	await job.getByText("Read each offer").first().waitFor();
	await shot(page, "3-opens");
	await job.getByRole("button", { name: "Ask me first" }).click();
	await job.getByText("Opens public pages without asking until it is done.").waitFor({ state: "detached" });
	second.open();
	await ask.getByText("Open a page on outdoor.invalid?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Not now" }).click();
	await page.locator(".job-in-chat .job-row").getByText("You didn't allow outdoor.invalid, so it went on without.").waitFor({ timeout: 30_000 });
	row("the question stands over the box with its two answers and what each does, on Home too; a yes shows on the job and can be taken back");

	await page.locator(".composer-box textarea").first().fill("Now look in shops in the background");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Open them" }).click({ timeout: 30_000 });
	await ask.getByText("Tell 2 sites “Quarnelle” from this room's notes?", { exact: true }).waitFor({ timeout: 30_000 });
	const asked = await ask.innerText();
	assert.ok(TOLD.every((address) => asked.includes(address)) && !SHOPS.some((address) => asked.includes(address)), `the shops' own addresses opened, and only these two ask: ${asked}`);
	assert.deepEqual(await ask.locator(".asked-word").allInnerTexts(), ["Quarnelle", "quarnelle"], "the word stands out in each address");
	assert.doesNotMatch(asked, /Check that nothing private/, "a question that names the words doesn't send the person looking for some");
	await shot(page, "4-tells");
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Not now" }).click();
	await page.locator(".job-in-chat .job-row").getByText("The first one is the cheapest.").first().waitFor({ timeout: 30_000 });
	row("a shop's own address with an everyday word of the notes opens unasked, and a name from them asks in one short question that shows where it stands");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("job pages ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "job-pages-failed.png") }).catch(() => {});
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
