// Long jobs as a person meets them, in a real room with a scripted model: the chat starts two, each gets a line above the
// message box with its steps, and the chat answers something else meanwhile. One asks; the answer is given on its line.
// exxperts is killed in the middle and comes back with both. The results come into the chat. A job is
// started on Scheduled with Now, which shows no job of a chat, and stopped in its room. One that can't go on says so and is
// tried again. A chat nobody wrote in yet shows what ended before it, and a report is deleted there.
//
// LONG_JOBS_SHOTS=<folder> keeps pictures of each stage, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { askMeFirst } from "./ask-me-first.js";
import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { doorSaying } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, killSmokeServer, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("long jobs ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.LONG_JOBS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const [venuesGo, neverGo] = [gate(), gate()];
const VENUES = "**Villa Rosa in Weggis** fits best: 24 rooms, a hall for 30 and the lake outside, at 4,860 francs for two nights.\n\n| Venue | Rooms | Two nights |\n| --- | --- | --- |\n| Villa Rosa, Weggis | 24 | CHF 4,860 |\n| Seehof, Brunnen | 31 | CHF 5,920 |\n| Kloster Kappel | 20 | CHF 5,100 |\n\nKloster Kappel has no room free on the Friday.";
const model = longJobsModel({
	"chat": ({ told, results }) => {
		if (told.includes("offsite")) return results.length > 0 ? { words: "I started both. You'll see them above the message box, and we can go on meanwhile." } : { calls: [
			{ name: "start_job", arguments: { name: "Compare offsite venues", instructions: "Compare three venues by the lake for 24 people.", steps: ["Find venues by the lake", "Read their offers", "Compare the prices", "Write the comparison"] } },
			{ name: "start_job", arguments: { name: "Draft the invitation", instructions: "Draft the invitation to the offsite." } },
		] };
		return { words: "The train to Weggis takes 52 minutes, with a change in Lucerne." };
	},
	"Compare offsite venues": async ({ told, results }) => {
		if (told.startsWith("exxperts was closed")) { await venuesGo.opened; return { words: VENUES }; }
		if (results.length === 0) return { calls: [progress(["Find venues by the lake", "done"], ["Read their offers", "now"], ["Compare the prices", "next"], ["Write the comparison", "next"])] };
		await neverGo.opened;
		return { words: "never read" };
	},
	"Draft the invitation": ({ told, results }) => (told.startsWith("The person answers") ? { words: "The invitation is ready, for 12 to 14 March." } : results.length === 0
		? { calls: [progress(["Read last year's invitation", "done"], ["Settle the date", "now"], ["Write it", "next"])] }
		: { calls: [{ name: "ask_person", arguments: { question: "Which weekend should the invitation name?", options: ["12 to 14 March", "19 to 21 March"], why: "Both are free in the team's calendar, and the invitation can only name one." } }] }),
	"Tidy the notes": async () => { await neverGo.opened; return { words: "never read" }; },
	"Check the budget": ({ asked }) => (asked === 1 ? { fails: "This request is not allowed." } : { words: "The budget holds, with 640 francs left." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const jobs = await import("../src/room-jobs/jobs-store.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Team offsite", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const start = async () => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	askMeFirst(baseUrl);
	return server;
};
let server = await start();
const browser = await chromium.launch();
/** The same page on a phone and in the other theme, opened beside the one the smoke works in. */
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-light", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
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
	}
};

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const sendButton = page.locator(':is(button[title="Send"], .voice-talk-btn)').first();
	const say = async (words: string) => {
		await sendButton.waitFor({ timeout: 30_000 });
		await page.locator(".composer textarea").last().fill(words);
		await sendButton.click();
	};
	const dock = page.locator(".jobs-dock");
	const line = (name: string) => dock.locator(".job-row").filter({ hasText: name });

	// ── Two at once, and the chat goes on ──
	await say("Plan our offsite: compare venues by the lake, and draft the invitation.");
	await page.getByText("I started both.").waitFor({ timeout: 40_000 });
	await page.locator(".wk-job").nth(1).waitFor();
	assert.equal(await page.locator(".wk-job").count(), 2, "each job has its own line in the answer that started it");
	await line("Compare offsite venues").getByText("Read their offers").first().waitFor({ timeout: 30_000 });
	await line("Compare offsite venues").getByRole("img", { name: "1 of 4 steps done" }).waitFor();
	await line("Draft the invitation").getByText("Which weekend should the invitation name?").waitFor({ timeout: 30_000 });
	await shot(page, "1-two-at-once");
	// A question stands open over the box, and what is written still goes to the room.
	await say("How long is the train there?");
	await page.getByText("The train to Weggis takes 52 minutes").waitFor({ timeout: 30_000 });
	assert.ok(await line("Compare offsite venues").getByRole("button", { name: "Stop “Compare offsite venues”" }).isVisible(), "the job works on while the chat answers");
	row("two jobs and a chat run at once; one shows its steps, the other opens with its question");

	// ── Killed in the middle ──
	await killSmokeServer(server);
	server = await start();
	await page.reload();
	await line("Draft the invitation").getByText("Which weekend should the invitation name?").waitFor({ timeout: 40_000 });
	await waitUntil(() => model.of("Compare offsite venues").length === 3, "the cut job goes on", 30_000);
	await line("Compare offsite venues").getByRole("img", { name: "1 of 4 steps done" }).waitFor({ timeout: 30_000 });
	row("after a restart both are still there: one works on, one still asks");

	await page.goto(`${baseUrl}/#/rooms`);
	await doorSaying(page, "Waits for you").waitFor({ timeout: 30_000 });
	await shot(page, "5-all-rooms");
	row("on All rooms the door says that a job there needs the person");
	await page.goto(`${baseUrl}/#/room/${roomId}`);

	await line("Draft the invitation").getByRole("button", { name: "12 to 14 March" }).click();
	// One that ended leaves the line above the message box and stands in the chat, open, as an answer does.
	const ended = (name: string) => page.locator(".job-in-chat .job-row").filter({ hasText: name });
	await ended("Draft the invitation").getByText("The invitation is ready, for 12 to 14 March.").waitFor({ timeout: 30_000 });
	await line("Draft the invitation").waitFor({ state: "detached" });
	venuesGo.open();
	const venues = ended("Compare offsite venues");
	await venues.locator("table").getByText("CHF 5,920").waitFor({ timeout: 30_000 });
	await dock.waitFor({ state: "detached" });
	await shot(page, "2-done");
	await page.reload();
	await venues.waitFor({ timeout: 30_000 });
	assert.ok(await page.evaluate(() => {
		const said = [...document.querySelectorAll("p")].find((each) => each.textContent?.includes("The train to Weggis takes 52 minutes"))!;
		return Boolean(said.compareDocumentPosition(document.querySelector(".job-in-chat")!) & Node.DOCUMENT_POSITION_FOLLOWING);
	}), "the results stand after what was said before they came");
	row("the answer goes in on the line, and the results come in at the bottom of the chat, where they stay");

	// ── Scheduled: Now, Stop, and one that can't go on ──
	await page.goto(`${baseUrl}/#/scheduled`);
	const startNow = async (name: string, words: string, lost = false) => {
		await page.getByRole("button", { name: "New task" }).first().click();
		const form = page.getByRole("dialog");
		await form.getByRole("button", { name: "More", exact: true }).click();
		await form.getByLabel("Name").fill(name);
		await form.locator("textarea").fill(words);
		await form.getByRole("button", { name: /^Repeat|Every|How often/ }).first().click();
		await page.getByRole("option", { name: "Now", exact: true }).or(page.getByRole("menuitemradio", { name: "Now", exact: true })).first().click();
		if (name === "Tidy the notes") await shot(page, "3-now");
		await form.getByRole("button", { name: "Start task", exact: true }).click();
		if (lost) {
			await form.getByRole("alert").first().waitFor();
			await form.getByRole("button", { name: "Start task", exact: true }).click();
		}
		await form.waitFor({ state: "detached" });
	};
	await startNow("Tidy the notes", "Put the notes of the last meeting in order.");
	await page.locator(".sched-started").getByText("Team offsite has started.").waitFor();
	assert.equal(await page.locator(".job-row").count(), 0, "a job has no time, so Scheduled doesn't list it");
	assert.ok(await page.locator(".sched-ideas").isVisible(), "without a task there are ideas for one");
	await shot(page, "4-scheduled");
	await page.locator(".sched-started").getByRole("button", { name: "Open room" }).click();
	await line("Tidy the notes").getByRole("button", { name: "Stop “Tidy the notes”" }).click();
	await ended("Tidy the notes").getByText("Stopped", { exact: true }).first().waitFor({ timeout: 30_000 });
	row("Now starts a job from Scheduled, which says where its answer comes; Stop ends it in its room");
	await page.goto(`${baseUrl}/#/scheduled`);
	// The job is made, and the answer that says so gets lost on the way.
	await page.route("**/api/persistent-agents/*/jobs", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
	await startNow("Check the budget", "Check that the offsite stays within the budget.", true);
	assert.equal(jobs.listRoomJobs(roomId).filter((job) => job.name === "Check the budget").length, 1, "pressed again, the one that was made is found");
	await page.locator(".sched-started").getByRole("button", { name: "Open room" }).click();
	await ended("Check the budget").getByText(/could not answer this message/).first().waitFor({ timeout: 30_000 });
	const edge = await ended("Check the budget").evaluate((card) => card.scrollWidth - card.clientWidth);
	assert.ok(edge <= 0, "a long line stays inside its card");
	await ended("Check the budget").getByRole("button", { name: "Try again" }).click();
	await ended("Check the budget").getByText("The budget holds, with 640 francs left.").first().waitFor({ timeout: 30_000 });
	row("one that couldn't go on says so, and Try again finishes it");

	// ── A chat nobody wrote in yet ──
	const quietRoom = agents.createPersistentAgentFromScaffoldInput({ displayName: "Party money", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	assert.ok((await authedFetch(`${baseUrl}/api/persistent-agents/${quietRoom}/jobs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Check the budget", instructions: "Check that the party stays within the budget.", typed: true }) })).ok);
	await page.goto(`${baseUrl}/#/room/${quietRoom}`);
	const report = line("Check the budget");
	await report.getByRole("button", { name: "Check the budget", exact: true }).click({ timeout: 30_000 });
	await report.getByText("The budget holds, with 640 francs left.").first().waitFor({ timeout: 30_000 });
	await report.getByRole("button", { name: "Close “Check the budget”" }).click();
	await page.reload();
	await report.getByRole("button", { name: "Open the report “Check the budget”" }).click({ timeout: 30_000 });
	await shot(page, "6-empty-chat");
	await page.locator(".report-pane").getByRole("button", { name: "More for this report" }).click();
	await page.getByRole("menuitem", { name: "Delete report" }).click();
	await dock.waitFor({ state: "detached" });
	row("a report read in a chat without a message stays there until it is deleted");
	console.log("long jobs ui smoke passed");
} catch (error) {
	const open = browser.contexts()[0]?.pages()[0];
	await open?.screenshot({ path: path.join(shots ?? os.tmpdir(), "failed.png") }).catch(() => {});
	console.log(output.join("").split("\n").filter((each) => /\[jobs\]|"level":[56]/.test(each)).slice(-8).join("\n"));
	throw error;
} finally {
	neverGo.open();
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
}
process.exit(0);
