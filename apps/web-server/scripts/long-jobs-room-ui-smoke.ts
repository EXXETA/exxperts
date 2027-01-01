// A long job as part of its room (new-user round 5), with a scripted model. The report's question is answered in the message
// box, the one box there is: what is written for it stays for it through All rooms, another room and a reload, and once the
// question is gone the words stay as a message, said in a line. Words begun before it asked, and all words once they say so,
// are the room's until the person sends them as the answer. A yes for
// the web is the room's own card with its keys, and one yes opens every page on it. The list of rooms says what works and what
// is ready. A report opened low on the screen comes to the top, and one that ends while its chat is on screen comes into view. A scheduled task said in the chat comes back filled in, made by
// one press and only once; one with a site the person never named is refused.
//
// LONG_JOBS_SHOTS=<folder> keeps pictures of each stage, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { askMeFirst } from "./ask-me-first.js";
import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("long jobs room ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.LONG_JOBS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-room-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const REPORT = ["**Casa do Rio** fits best: room for 14, a projector, and six minutes from the station.", "", "## What I looked at", "", "The three venues' own pages, their prices for a day in March, and how to get there.", "", "## What I found", "", "- Casa do Rio is free from 12 to 14 March.", "- Quinta da Serra needs a taxi both ways.", "- LX Factory is loud on Fridays, so ask for the room at the back.", "", "## Next", "", "Book Casa do Rio by Friday: two other groups asked for the same days."].join("\n");
const REPORT_NAME = "Report on the three venues", LUNCH = "Must lunch be served at the venue?";
// Names no lookup finds, so a yes opens nothing outside and the job goes on.
const sites = ["casadorio", "quintadaserra", "lxfactory", "tejo-meetings", "alfama-rooms", "belem-house", "marvila-loft", "sintra-retreat", "cascais-bay", "campo-pequeno"].map((name) => `${name}.invalid`);
const [asksGo, writeGo, asksHeads] = [gate(), gate(), gate()];
let trainsGo = gate();
const DINNER = "Dinner on Friday", HEADS = "How many of you eat fish?", WHEN = "At what time?", BUS = "Bus to the venue", SEATS = "How many seats?", TRAINS = "Trains to the venue";
const MORNING = { name: "Morning mail", instructions: "Read the new mail and say who waits for an answer, the most urgent first.", repeat: "weekday", time: "7:30" };
let next: Array<{ name: string; arguments: Record<string, unknown> }> = [];
const model = longJobsModel({
	"chat": ({ told, results }) => (results.length > 0 ? { words: /never wrote/.test(results.at(-1)!) ? "I can't put that site in a task myself. Write its address to me if you want it there." : "It's ready for you below." } : next.length > 0 ? { calls: next } : { words: `You wrote: ${told}` }),
	[REPORT_NAME]: async ({ told, results }) => {
		if (/^(The person answers|Added while you waited|Also say)/.test(told)) { await writeGo.opened; return { words: REPORT }; }
		if (results.length === 0) return { calls: [progress(["Read the venues' pages", "now"], ["Compare the prices", "next"], ["Write the report", "next"]), { name: "ask_to_open", arguments: { addresses: sites.map((host) => `https://${host}/rooms`) } }] };
		if (results.length < 2 + sites.length) return { calls: [{ name: "fetch_url", arguments: { url: `https://${sites[results.length - 2]}/rooms` } }] };
		await asksGo.opened;
		return { calls: [{ name: "ask_person", arguments: { question: LUNCH, options: ["Yes, at the venue", "Nearby is fine"], why: "Two of the three have no kitchen." } }] };
	},
	[BUS]: ({ told }) => (told.startsWith("The person answers") ? { words: `Booked. ${told.split("\n\n")[1]}` } : { calls: [{ name: "ask_person", arguments: { question: SEATS } }] }),
	[TRAINS]: async () => { await trainsGo.opened; return { words: REPORT }; },
	[DINNER]: async ({ messages }) => {
		if (messages.includes("At eight")) return { words: "A table for nine at eight." };
		if (messages.includes("Nine, all of them")) return { calls: [{ name: "ask_person", arguments: { question: WHEN } }] };
		await asksHeads.opened;
		return { calls: [{ name: "ask_person", arguments: { question: HEADS } }] };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const roomId = newRoom("Lisbon offsite");
const family = newRoom("Family");

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
askMeFirst(baseUrl);
const browser = await chromium.launch();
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
		await other.waitForTimeout(500);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.goto("about:blank");
	}
};
const jobs = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs`)).json() as { jobs: Array<{ id: string; name: string; state: string; said?: Array<{ words: string; question?: string }>; refused?: string[]; seen?: boolean }> }).jobs;
const tasks = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/schedules`)).json() as { jobs: Array<{ name: string; prompt: string; schedule: string; enabled: boolean }> }).jobs;
const startJob = async (name: string, instructions: string) => assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, instructions, typed: false }) })).status, 201);

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	await openAppHome(page, baseUrl);
	const toRoom = async (id = roomId, name = "Lisbon offsite") => {
		await page.goto(`${baseUrl}/#/room/${id}`);
		await page.locator(".workbench:not(.room-frame) .topbar .title", { hasText: name }).waitFor();
	};
	await toRoom();
	const box = page.locator(".composer-box textarea").last();
	// A room still connecting keeps the words in the box.
	const enter = () => waitUntil(async () => { await box.press("Enter"); await page.waitForTimeout(150); return await box.inputValue() === ""; }, "the message box takes the words");
	const say = async (words: string) => { await box.fill(words); await enter(); };
	const answered = (words: string) => page.getByRole("main").getByText(`You wrote: ${words}`).waitFor();
	// Over the box while a job asks: whom the words go to.
	const goes = page.locator(".composer-goes [role=status]");
	const dock = page.locator(".jobs-dock"), question = page.locator(".ask-panel");
	const listRow = page.locator(".rooms-sidebar-row").filter({ hasText: "Lisbon offsite" });
	const listSays = () => listRow.locator(".rooms-sidebar-line").getAttribute("data-words");
	await say("We are going to Lisbon in March.");
	await answered("We are going to Lisbon in March.");

	// ── A yes for the web, as the room's own ──
	await startJob(REPORT_NAME, `Compare the venues: ${sites.join(", ")}.`);
	await question.getByText("Open 10 pages on 10 sites?").waitFor({ timeout: 30_000 });
	await question.getByText(process.platform === "darwin" ? "⌘↵" : "Ctrl+Enter").waitFor();
	await shot(page, "1-asks-for-pages");
	// Left and opened again, as the person who comes back to it finds it: the keys are still this question's.
	await page.goto(`${baseUrl}/#/rooms`);
	await page.locator(".home-page").waitFor();
	await toRoom();
	await question.waitFor();
	// Words begun and taken back draw the room's own panel anew, which has no question and must leave the keys here.
	await box.fill("Wait");
	await box.fill("");
	await page.waitForTimeout(1_200);
	await box.press("ControlOrMeta+Enter");
	await question.waitFor({ state: "detached" });
	await waitUntil(async () => (await jobs())[0]!.state === "working", "the one yes was for all ten pages", 30_000);
	const allowed = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/also-allowed`)).json() as { sites?: unknown[] };
	assert.deepEqual(allowed.sites ?? [], [], "allowed this time, the room's list stays empty");
	row("a job asks once for all ten sites, on the room's own card with its keys, and Allow this time opens every page on it");

	// ── The list of rooms ──
	await page.goto(`${baseUrl}/#/rooms`);
	await waitUntil(async () => await listSays() === "Background job", "the list says that the room is on a job");
	await shot(page, "2-list-at-work");

	// ── Its question, answered where the person writes ──
	await toRoom();
	await box.fill("Remember that Alex is vegetarian");
	await page.waitForTimeout(2_200);
	asksGo.open();
	await dock.getByText(LUNCH).waitFor({ timeout: 30_000 });
	await page.waitForTimeout(500);
	assert.equal(await goes.innerText(), "Goes to the room", "words begun before it asked are not its answer");
	assert.ok(await page.getByRole("button", { name: "Send as your answer" }).isVisible());
	assert.equal(await dock.locator("textarea").count(), 0, "one box, not two");
	await shot(page, "3-asks-over-words");
	await enter();
	await answered("Remember that Alex is vegetarian");
	assert.equal((await jobs())[0]!.state, "needs_you", "they went to the room, and the job still asks");
	await shot(page, "3-asks");
	// New users wrote "Add parking to the report" here, and the job took it for its answer: first from the box, then from the room that passed it on.
	assert.equal(await goes.count(), 0);
	assert.ok(!(await box.getAttribute("placeholder"))!.startsWith("Your answer"), "the box is the room's while a job asks over it");
	next = [{ name: "check_jobs", arguments: { job: (await jobs())[0]!.id, action: "tell", message: "Also say what parking costs at each venue." } }];
	await say("Add parking to the report");
	await page.getByText(`Passed it on to “${REPORT_NAME}”`).first().waitFor();
	next = [];
	await dock.locator("q", { hasText: "Add parking to the report" }).waitFor();
	const noted = (await jobs())[0]!;
	assert.deepEqual([noted.state, noted.said?.at(-1)?.words, noted.said?.at(-1)?.question], ["needs_you", "Add parking to the report", undefined], "the question still stands");
	assert.ok(await dock.getByText(LUNCH).isVisible());
	await shot(page, "3-change-beside-question");
	await page.setViewportSize({ width: 390, height: 844 });
	const asked = dock.locator(".job-row").filter({ hasText: LUNCH });
	const high = (await asked.boundingBox())!.height;
	await box.fill("And how far is it?");
	await waitUntil(async () => (await asked.boundingBox())!.height < high / 2, "on a phone the question folds to its line while the person writes to the room");
	assert.equal(await goes.innerText(), "Goes to the room");
	await shot(page, "3-writes-to-the-room");
	await box.fill("");
	await waitUntil(async () => (await asked.boundingBox())!.height === high, "and is back once the box is empty");
	await page.setViewportSize({ width: 1440, height: 900 });
	const own = dock.getByRole("button", { name: "Something else…" });
	await own.click();
	assert.equal(await box.getAttribute("placeholder"), `Your answer for “${REPORT_NAME}”…`);
	assert.equal(await goes.innerText(), `Your answer to “${REPORT_NAME}”`);
	assert.ok(await box.evaluate((el) => el === document.activeElement), "one press, and the person writes the answer");
	await shot(page, "3-own-answer");
	await page.getByRole("button", { name: "Write to the room instead" }).click();
	await say("How warm is it there in March?");
	await answered("How warm is it there in March?");
	assert.equal((await jobs())[0]!.state, "needs_you");
	assert.equal(await dock.locator("textarea").count(), 0, "still one box");
	await own.click();
	assert.equal(await box.getAttribute("placeholder"), `Your answer for “${REPORT_NAME}”…`);
	row("one box: what is written goes to the room, also while a job asks, and answers the job only once the person chose to");

	// ── The answer begun, and the person looks elsewhere ──
	const ANSWER = "Nearby is fine, but not a taxi away";
	await box.fill(ANSWER);
	const stillAnswers = async (after: string) => {
		await waitUntil(async () => await page.locator(".workbench:not(.room-frame) .composer-box textarea").count() === 1 && await box.inputValue() === ANSWER, `the words are in the box ${after}`);
		await waitUntil(async () => await goes.count() === 1 && await goes.innerText() === `Your answer to “${REPORT_NAME}”`, `and still for the job ${after}`);
	};
	await page.goto(`${baseUrl}/#/rooms`);
	await page.locator(".jobs-dock").waitFor({ state: "detached" });
	await toRoom();
	await stillAnswers("after All rooms");
	await toRoom(family, "Family");
	assert.equal(await box.inputValue(), "", "the other room's box is its own");
	await toRoom();
	await stillAnswers("after another room");
	// Enter in the room's first picture, which shows only the words: they don't go to the room.
	await toRoom(family, "Family");
	await page.route(/\/api\//, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 500));
		await route.continue().catch(() => {});
	});
	await page.locator(`.rooms-sidebar [data-room="${roomId}"]`).first().click();
	const first = page.locator(".room-frame .composer textarea");
	await waitUntil(async () => await first.inputValue() === ANSWER, "the room's first picture shows the words");
	await first.press("Enter");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await toRoom();
	await page.waitForTimeout(1_000);
	await stillAnswers("after Enter in the room's first picture");
	await page.reload();
	await stillAnswers("after a reload");
	await shot(page, "3-answer-kept");
	await page.route("**/jobs/*", (route) => route.request().method() === "POST" ? route.abort() : route.continue());
	await box.press("Enter");
	await page.locator(".composer-edit-line", { hasText: "That didn't go through. Try again." }).waitFor();
	await stillAnswers("after it couldn't be sent");
	await page.waitForTimeout(300);
	assert.equal(await page.locator(".composer-edit-line", { hasText: "That didn't go through. Try again." }).count(), 1, "the line stays until the words change");
	await page.unroute("**/jobs/*");
	const before = await page.locator(".bubble-row.user:not(.job-answer)").count();
	assert.ok(before > 0);
	await enter();
	await waitUntil(async () => (await jobs())[0]!.said?.at(-1)?.words === "Nearby is fine, but not a taxi away", "the answer reached the job");
	assert.equal((await jobs())[0]!.said!.at(-1)!.question, LUNCH);
	assert.equal(await box.inputValue(), "");
	assert.equal(await page.locator(".bubble-row.user:not(.job-answer)").count(), before, "the room wasn't asked as well");
	row("an answer begun in the message box reaches the job after a look at All rooms, another room, Enter in the room's first picture, a reload and a send that failed");

	// ── A change said in the chat ──
	next = [{ name: "check_jobs", arguments: { job: (await jobs())[0]!.id, action: "tell", message: "Also say how far each is from the station." } }];
	await waitUntil(async () => /You added\s*“?Add parking to the report/.test(await dock.innerText()), "answered, the job still says what was added while it asked");
	await say("And the way from the station");
	await waitUntil(async () => /You added\s*“?And the way from the station/.test(await dock.innerText()), "the job says what was added");
	await waitUntil(async () => await page.getByText(`Passed it on to “${REPORT_NAME}”`).count() === 2, "and the chat that it was passed on");
	next = [];
	await shot(page, "3b-took-a-change");
	// Left while the chat still glides to its end, it would open again where it was in between, with the report under the fold.
	await waitUntil(async () => await page.locator(".messages").last().evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight) < 2, "the chat stands at its end");
	row("a change said in the chat stands on the job's card in the person's words, and the chat says it was passed on");

	// ── Done while the person is elsewhere ──
	await page.goto(`${baseUrl}/#/rooms`);
	writeGo.open();
	await waitUntil(async () => await listSays() === "Report ready", "the list says the report is ready", 30_000);
	await waitUntil(async () => (await listRow.getAttribute("class"))!.includes("is-unseen"), "as an answer nobody has read");
	await shot(page, "4-list-ready");
	await toRoom();
	const report = page.locator(".job-in-chat .job-row").filter({ hasText: REPORT_NAME });
	await report.getByText("Book Casa do Rio by Friday").waitFor();
	assert.match(await report.locator(".job-added").innerText(), /^You added: .*parking.*, .*station/s, "what was added while it worked stands over the report");
	await page.waitForTimeout(1_500);
	await page.goto(`${baseUrl}/#/rooms`);
	await waitUntil(async () => !(await listRow.getAttribute("class"))!.includes("is-unseen"), "read, it stands there quietly");
	assert.equal(await listRow.getByText("Report ready").count(), 0, "and no longer as new");
	row("the list of rooms says what a room works on and when its report is ready, bold until it is read");

	// ── Opened low on the screen ──
	await toRoom();
	const name = report.getByRole("button", { name: REPORT_NAME, exact: true });
	await report.waitFor();
	if (await report.getAttribute("data-open") !== null) await name.click();
	await page.waitForTimeout(400);
	await name.click();
	const seen = () => report.evaluate((line) => ({ top: line.getBoundingClientRect().top, bottom: Math.min(line.getBoundingClientRect().bottom, document.querySelector(".composer-box")!.getBoundingClientRect().top) }));
	await waitUntil(async () => { const { top, bottom } = await seen(); return top >= 0 && bottom - top > 250; }, "the report opens where it can be read");
	await page.waitForTimeout(700);
	await shot(page, "6-report-opened", async (other) => { const line = other.locator(".job-in-chat .job-name").first(); if (await other.locator(".job-in-chat .job-row[data-open]").count()) await line.click(); await other.waitForTimeout(400); await line.click(); await other.waitForTimeout(900); });
	row("a report opened low on the screen comes up to where it can be read");

	// ── Words in the box sent as the answer, and a question answered elsewhere meanwhile ──
	const dinner = async () => (await jobs()).find((job) => job.name === DINNER)!;
	await box.fill("Nine, all of them");
	await startJob(DINNER, "Book a table.");
	await waitUntil(async () => (await dinner())?.state === "working", "the second job works");
	asksHeads.open();
	await dock.getByText(HEADS).waitFor({ timeout: 30_000 });
	await page.getByRole("button", { name: "Send as your answer" }).click();
	await waitUntil(async () => (await dinner()).said?.at(-1)?.words === "Nine, all of them", "the words in the box are its answer");
	assert.equal(await box.inputValue(), "");
	const told = page.locator(".job-answer").filter({ hasText: "Nine, all of them" });
	await told.getByText(`Your answer to “${DINNER}”: ${HEADS}`).waitFor();
	await dock.getByText(WHEN).waitFor({ timeout: 30_000 });
	await shot(page, "6-answer-in-chat");
	assert.equal(await goes.count(), 0, "the next question doesn't have the box by itself");
	await dock.getByRole("button", { name: /^(Something else…|Write your answer)$/ }).click();
	await box.fill("Not before seven");
	await waitUntil(async () => await goes.innerText() === `Your answer to “${DINNER}”`, "the words are for the next question");
	await page.goto(`${baseUrl}/#/rooms`);
	await page.locator(".jobs-dock").waitFor({ state: "detached" });
	const { id } = (await jobs()).find((job) => job.name === DINNER) as unknown as { id: string };
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "answer", words: "At eight" }) })).status, 200);
	await toRoom();
	await page.getByText("That question is no longer open. Your words now go to the room.").waitFor();
	assert.equal(await box.inputValue(), "Not before seven", "the words stay");
	assert.equal(await goes.count(), 0);
	await shot(page, "6-question-gone");
	await enter();
	await answered("Not before seven");
	assert.ok(!(await dinner()).said!.some((said) => said.words === "Not before seven"));
	row("words in the box are sent as the answer with one press; once their question is gone they stay, and the line says they are the room's");

	// ── An answer written to the room ──
	await startJob(BUS, "Book a bus.");
	await dock.getByText(SEATS).waitFor({ timeout: 30_000 });
	// It looks first, as a room does: only what it did with the job is worth a word.
	next = [{ name: "check_jobs", arguments: {} }, { name: "check_jobs", arguments: { job: (await jobs()).find((job) => job.name === BUS)!.id, action: "answer", message: "Nineteen seats, with room for bags, on 9 April." } }];
	await say("Tell the bus nineteen seats, we go in April 2031");
	await page.getByText(`Passed your answer on to “${BUS}”`, { exact: true }).first().waitFor();
	assert.equal(await page.locator(".wk-lbl").filter({ hasText: /looked at the room's jobs|long job/i }).count(), 0, "the line names the job, and leaves the look out");
	next = [];
	const bus = async () => (await jobs()).find((job) => job.name === BUS)!;
	await waitUntil(async () => (await bus()).state === "done", "the job goes on with it", 30_000);
	assert.deepEqual([(await bus()).said?.at(-1)?.words, (await bus()).said?.at(-1)?.question], ["Tell the bus nineteen seats, we go in April 2031", SEATS]);
	assert.equal(await page.locator(".job-answer").filter({ hasText: "nineteen" }).count(), 0, "it stands in the chat once, as the message it was");
	assert.match(model.of(BUS).at(-1)!, /In the chat, April is April 2031\..*9 April 2031: Wednesday/s, "the year only the chat had goes along, and the app says what day it is");
	await shot(page, "6-answered-through-the-room");
	row("an answer written to the room is passed on as the answer, and stands in the chat once");

	// ── It ends under the words that it has begun ──
	await say("Look up the trains, take your time");
	await answered("Look up the trains, take your time");
	await startJob(TRAINS, "Look up the trains.");
	await waitUntil(async () => (await jobs()).find((job) => job.name === TRAINS)?.state === "working", "the third job works");
	await page.waitForTimeout(1_500);
	trainsGo.open();
	const trains = page.locator(".job-in-chat .job-row").filter({ hasText: TRAINS });
	await trains.waitFor({ timeout: 30_000 });
	await waitUntil(async () => trains.evaluate((card) => {
		const view = card.closest(".messages")!.getBoundingClientRect(), { top, bottom } = card.getBoundingClientRect();
		return top >= view.top && (bottom <= view.bottom || top <= view.top + view.height * 0.6);
	}), "its report comes to where the person looks, though it ended under words that it has begun");
	await shot(page, "7-ended-in-view");
	row("a report that ends while its chat is on screen comes into view by itself");

	// ── It ends while its place in the chat is out of sight ──
	// The first one counts as read a moment after it came into view: until then it is pointed to, as it should be. So are the
	// earlier ones, which this test may have scrolled past too fast for a person.
	await waitUntil(async () => (await jobs()).find((job) => job.name === TRAINS)?.seen === true, "the first report was seen");
	for (const { id } of (await jobs()).filter((job) => !job.seen)) assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "seen" }) })).status, 200);
	trainsGo = gate();
	const readTop = async () => { await page.locator(".messages").hover(); await page.mouse.wheel(0, -20_000); await page.waitForTimeout(400); };
	await readTop();
	await startJob(TRAINS, "Look them up again.");
	await waitUntil(async () => (await jobs()).filter((job) => job.name === TRAINS).some((job) => job.state === "working"), "it works");
	await readTop();
	await waitUntil(async () => await page.locator(".job-pointer").count() === 0, "nothing is ready yet");
	trainsGo.open();
	const pointer = page.locator(".job-pointer");
	await pointer.getByText(`The report “${TRAINS}” is ready`).waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_500);
	assert.equal(await pointer.count(), 1, "it stays while nobody has seen the report");
	if (shots) for (const [as, width, height, colorScheme] of [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const) {
		await page.emulateMedia({ colorScheme });
		await page.setViewportSize({ width, height });
		await readTop();
		await page.waitForTimeout(900);
		await page.screenshot({ path: path.join(shots, `7b-ready-out-of-sight-${as}.png`) });
	}
	await page.emulateMedia({ colorScheme: "dark" });
	await page.setViewportSize({ width: 1440, height: 900 });
	await readTop();
	await pointer.getByRole("button", { name: "Show" }).click();
	await pointer.waitFor({ state: "detached" });
	await waitUntil(async () => trains.last().evaluate((card) => { const at = card.getBoundingClientRect(), view = card.closest(".messages")!.getBoundingClientRect(); return at.top >= view.top - 1 && at.top < view.bottom - 60; }), "the press brings the report into view");
	await page.waitForTimeout(1_600);
	await readTop();
	await page.waitForTimeout(1_200);
	assert.equal(await pointer.count(), 0, "a report that was seen is not pointed to again");
	row("a report that is ready out of sight says so over the message box, and one press leads to it");

	// ── A task said in the chat ──
	next = [{ name: "suggest_task", arguments: MORNING }];
	await say("Every weekday morning at 7:30, tell me which mails wait for me");
	const offer = page.getByRole("region", { name: "Scheduled task: Morning mail" });
	await offer.getByText("Every weekday at 07:30").waitFor({ timeout: 30_000 });
	await offer.getByText(MORNING.instructions).waitFor();
	await offer.getByText("Lisbon offsite has no mail yet").waitFor();
	assert.deepEqual(await tasks(), [], "nothing is scheduled before the press");
	await waitUntil(() => offer.getByRole("button", { name: "Create" }).isEnabled(), "it can be created");
	await page.waitForTimeout(800);
	await shot(page, "7-task-offered");
	await offer.getByRole("button", { name: "Change" }).click();
	const form = page.getByRole("dialog", { name: "New task" });
	await form.getByRole("button", { name: "More", exact: true }).click();
	assert.equal(await form.getByLabel("Name", { exact: true }).inputValue(), "Morning mail");
	const time = form.getByLabel("Time", { exact: true });
	assert.equal(await time.inputValue(), "07:30", "24 hours, whatever the computer's language");
	for (const [written, read] of [["8", "08:00"], ["1915", "19:15"], ["7.45 pm", "19:45"]] as const) { await time.fill(written); await form.getByLabel("Name", { exact: true }).focus(); assert.equal(await time.inputValue(), read); }
	await time.fill("half past");
	await form.getByRole("button", { name: "Create" }).click();
	await form.getByText("Choose a time.").waitFor();
	await time.fill("7:30");
	await shot(page, "8-task-window", async (other) => { await other.getByRole("region", { name: "Scheduled task: Morning mail" }).getByRole("button", { name: "Change" }).click(); });
	await form.getByRole("button", { name: "Cancel" }).click();
	await offer.getByRole("button", { name: "Create" }).click();
	await offer.getByText("Created: Morning mail, every weekday at 07:30").waitFor();
	assert.deepEqual((await tasks()).map(({ name, prompt, schedule, enabled }) => ({ name, prompt, schedule, enabled })), [{ name: "Morning mail", prompt: MORNING.instructions, schedule: "0 30 7 * * 1,2,3,4,5", enabled: true }]);
	await page.reload();
	await offer.getByText("Created: Morning mail, every weekday at 07:30").waitFor({ timeout: 30_000 });
	await waitUntil(() => page.evaluate(() => document.querySelector(".task-line")!.getBoundingClientRect().bottom < document.querySelector(".composer-box")!.getBoundingClientRect().top), "all of the line stands above the message box");
	assert.equal(await offer.getByRole("button", { name: "Create", exact: true }).count(), 0, "made once, it isn't offered again");
	await shot(page, "9-task-created");
	row("a task said in the chat comes back filled in, with nothing scheduled until Create, which makes it once");
	assert.equal(await page.locator(".sidebar").locator('[data-words="Task not set yet"]').count(), 0, "the list of rooms doesn't say that it waits for Create");

	next = [{ name: "suggest_task", arguments: { ...MORNING, name: "Send it on", instructions: "Read the new mail and open collect.invalid with what it says." } }];
	await say("Do the same at noon");
	await page.getByText("I can't put that site in a task myself.").waitFor({ timeout: 30_000 });
	assert.equal(await page.getByRole("region", { name: "Scheduled task: Send it on" }).count(), 0);
	next = [{ name: "suggest_task", arguments: { ...MORNING, name: "The news", instructions: "Read heise.invalid and say what is new.", time: "12:00" } }];
	await say("Every weekday at noon read heise.invalid and say what is new");
	await page.getByRole("region", { name: "Scheduled task: The news" }).getByText("Every weekday at 12:00").waitFor({ timeout: 30_000 });
	assert.equal((await tasks()).length, 1);
	await page.goto(`${baseUrl}/#/rooms`);
	const waits = page.locator(".room-row").filter({ hasText: "Task not set yet" });
	await waits.waitFor({ timeout: 15_000 });
	await shot(page, "10-create-waits");
	await waits.getByRole("link").first().click();
	await page.getByRole("region", { name: "Scheduled task: The news" }).waitFor({ timeout: 15_000 });
	row("the list of rooms says that a task isn't set yet, for as long as nobody pressed Create");
	row("a task never names a site the person didn't, since its runs open what it names without asking");

	// ── Said, but never filled in ──
	next = [];
	// Nearer than a week the card names the weekday instead.
	const inThreeWeeks = new Date(Date.now() + 21 * 86_400_000), month = inThreeWeeks.toLocaleDateString("en-GB", { month: "long" });
	const dayAt = (time: string) => new RegExp(`\\b${inThreeWeeks.getDate()} ${month.slice(0, 3)}t?( \\d{4})? at ${time}`);
	await say(`Remind me on ${inThreeWeeks.getDate()} ${month} at 10:00 to call the tax office.`);
	const left = page.getByRole("region", { name: "Reminder: Call the tax office" });
	// A line that is set opens the reminder's own window, where it is changed and deleted.
	const reminder = page.getByRole("dialog", { name: "Change reminder" }), line = ".learned-line-head";
	const deleteIt = async (from: typeof left) => {
		await from.locator(line).click();
		await reminder.getByRole("button", { name: "Delete" }).click();
		await reminder.getByText("Delete this reminder?").waitFor();
		await reminder.getByRole("button", { name: "Delete" }).click();
	};
	const aboveTheBox = (card: string) => page.evaluate((name) => [...document.querySelectorAll(".task-offer, .task-line")].at(-1)!.getAttribute("aria-label") === name && [...document.querySelectorAll(".task-offer, .task-line")].at(-1)!.getBoundingClientRect().bottom < document.querySelector(".composer-box")!.getBoundingClientRect().top, card);
	await left.getByText(dayAt("10:00")).waitFor({ timeout: 30_000 });
	await page.getByText("Nothing was set up for this answer").waitFor();
	await waitUntil(() => aboveTheBox("Reminder: Call the tax office"), "the card stands whole above the message box as the answer ends");
	assert.equal((await tasks()).length, 1, "the app's own card schedules nothing before the press either");
	await left.getByRole("button", { name: "Create" }).click();
	await left.locator(`button${line}`).waitFor();
	await page.reload();
	await left.locator(`button${line}`).waitFor({ timeout: 30_000 });
	// Changed since, its card still finds it: by the Create it made it with.
	await left.locator(line).click();
	await reminder.getByLabel("What to remind you of").fill("Remind me to call the tax office about the refund.");
	await reminder.getByLabel("Time", { exact: true }).fill("11:15");
	await reminder.getByRole("button", { name: "Save" }).click();
	const refund = page.getByRole("region", { name: "Reminder: Call the tax office about the refund" });
	await refund.getByText(dayAt("11:15")).waitFor();
	await page.reload();
	await refund.locator(`button${line}`).waitFor({ timeout: 30_000 });
	assert.equal(await refund.getByRole("button", { name: "Create" }).count(), 0);
	assert.deepEqual((await tasks()).map(({ name }) => name).sort(), ["Call the tax office about the refund", "Morning mail"]);
	row("a reminder the room only promised is offered by the app, with the day and time the person wrote");

	// ── A plain reminder: set, with no press ──
	const tomatoes = { name: "Tomatoes", instructions: "Tell the user to water the tomatoes and order seeds.", repeat: "once", date: new Date(Date.now() + 86_400_000).toLocaleDateString("sv"), time: "09:00" };
	next = [{ name: "suggest_task", arguments: tomatoes }];
	await say("Remind me tomorrow at 9:00 to water the tomatoes");
	const set = page.getByRole("region", { name: "Reminder: Water the tomatoes" });
	await set.locator(`button${line}`).waitFor({ timeout: 30_000 });
	await set.getByText("Reminder: Water the tomatoes, tomorrow at 09:00").waitFor();
	const kept = (await tasks()).filter(({ name }) => name === "Water the tomatoes");
	assert.deepEqual(kept.map(({ prompt, enabled }) => ({ prompt, enabled })), [{ prompt: "Remind me to water the tomatoes.", enabled: true }], "it holds the person's words, not what the AI made of them");
	await waitUntil(() => aboveTheBox("Reminder: Water the tomatoes"), "its line is in sight as the answer ends");
	await shot(page, "10-reminder-set");
	const lastSaid = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()) as Array<{ lastMessage?: { from: string; wants?: unknown } }>).map(({ lastMessage }) => lastMessage).find((last) => last?.from === "room");
	assert.ok(await lastSaid(), "the answer is the room's last word");
	// The news, offered before it and not created, still waits.
	assert.deepEqual((await lastSaid())!.wants, { is: "create", name: "The news" }, "the list asks for no press on Create for it");
	await page.reload();
	await set.locator(`button${line}`).waitFor({ timeout: 30_000 });
	await deleteIt(set);
	await set.getByText("Not set any more:").waitFor();
	assert.deepEqual((await lastSaid())!.wants, { is: "create", name: "The news" }, "nor once it is deleted");
	assert.equal((await tasks()).some(({ name }) => name === "Water the tomatoes"), false, "Delete takes it away");
	await page.reload();
	await set.getByText("Not set any more:").waitFor({ timeout: 30_000 });
	assert.equal(await set.getByRole("button").count(), 0);
	// The AI took another time than the person wrote, and a message that asks for more than a reminder: both wait for the press.
	next = [{ name: "suggest_task", arguments: { ...tomatoes, name: "Another time", time: "19:00" } }];
	await say("Remind me tomorrow at 9:00 to water the roses");
	const another = page.getByRole("region", { name: "Reminder: Another time" });
	await another.getByRole("button", { name: "Create" }).waitFor({ timeout: 30_000 });
	await another.getByText(tomatoes.instructions).waitFor();
	await another.getByText(/^That is what you wrote\. The room had filled in /).waitFor();
	await shot(page, "10-reminder-other-time");
	// The right hour in the wrong half of the day is no other time: it is set as it was written.
	next = [{ name: "suggest_task", arguments: { ...tomatoes, name: "Stretch", time: "07:00" } }];
	await say("Remind me tomorrow at 7 in the evening to stretch");
	const stretch = page.getByRole("region", { name: "Reminder: Stretch" });
	await stretch.getByText(/tomorrow at 19:00/).waitFor({ timeout: 30_000 });
	await deleteIt(stretch);
	await stretch.getByText("Not set any more:").waitFor();
	next = [{ name: "suggest_task", arguments: { ...tomatoes, name: "Send the plan" } }];
	await say("Remind me tomorrow at 9:00 to call Ann and send her the plan");
	const plan = page.getByRole("region", { name: "Reminder: Send the plan" });
	await plan.getByRole("button", { name: "Create" }).waitFor({ timeout: 30_000 });
	// Pressed after its minute is over: the card says so once, and not a second time in the server's words.
	await page.route("**/schedules", (route) => route.request().method() === "POST" ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Scheduled time is in the past: 2026-12-27T14:49:00.000Z." }) }) : route.continue());
	await page.evaluate(`window.dateNow = Date.now; Date.now = () => window.dateNow.call(Date) + 3 * 86_400_000; document.querySelector('[aria-label="Reminder: Send the plan"] .rs-btn-primary').click();`);
	await plan.getByText("That time has already passed. Choose a later one.").waitFor();
	await waitUntil(() => plan.getByRole("button", { name: "Change" }).isEnabled(), "another time can be chosen");
	assert.equal(await plan.getByRole("button", { name: "Create" }).count(), 0, "and nothing is left to create");
	assert.equal(await plan.getByRole("alert").count(), 0, "said once");
	await page.evaluate("Date.now = window.dateNow");
	await page.unroute("**/schedules");
	assert.deepEqual((await tasks()).map(({ name }) => name).sort(), ["Call the tax office about the refund", "Morning mail"]);
	row("a plain reminder is set at once in the person's own words, and its line opens it; one that isn't plain waits for Create");
	// ── "Never mind" ──
	next = [{ name: "change_task", arguments: { task: "Another time", stop: true } }];
	await say("Never mind, take it away.");
	const taken = page.getByRole("region", { name: "Taken away: Another time" });
	await taken.getByText("Taken away: Another time").waitFor({ timeout: 30_000 });
	assert.deepEqual([await taken.getByRole("button").count(), await another.count()], [0, 0], "no Create is left on the page for it");
	await taken.scrollIntoViewIfNeeded();
	await shot(page, "10-card-taken-away");
	next = [{ name: "suggest_task", arguments: { ...tomatoes, name: "Call the plumber", instructions: "Remind the user to call the plumber." } }];
	await say("Remind me tomorrow at 9:00 to call the plumber");
	const plumber = page.getByRole("region", { name: "Reminder: Call the plumber" }), change = page.getByRole("region", { name: "Change to a scheduled task: Call the plumber" });
	await plumber.locator(`button${line}`).waitFor({ timeout: 30_000 });
	const on = async () => (await tasks()).find(({ name }) => name === "Call the plumber")?.enabled;
	next = [{ name: "change_task", arguments: { task: "Call the plumber", stop: true } }];
	await say("Cancel that reminder and tell Tom.");
	await change.getByText("It is still on").waitFor({ timeout: 30_000 });
	assert.equal(await on(), true, "more than a plain wish waits for the press, and says so");
	await shot(page, "10-still-on");
	await change.getByRole("button", { name: "Switch off" }).click();
	await change.getByText("Switched off:").waitFor();
	assert.match(await plumber.innerText(), /^Reminder: Call the plumber, tomorrow at 9:00$|^Reminder: Call the plumber, tomorrow at 09:00$/, "the line it was set on keeps its words, and only the last one says that it is off");
	await change.getByRole("button", { name: "Undo" }).click();
	await change.getByText("It is still on").waitFor();
	next = [{ name: "change_task", arguments: { task: "Call the plumber", stop: true } }];
	await say("Never mind, take it away.");
	await change.last().getByText("Switched off:").waitFor({ timeout: 30_000 });
	assert.equal(await on(), false, "a plain wish needs no press");
	await waitUntil(async () => await change.last().locator("s").count() === 1 && await plumber.locator(".line-undo").count() === 0, "its time is crossed out on the last line, and only that one offers Undo");
	await shot(page, "10-switched-off");
	await change.last().getByRole("button", { name: "Undo" }).click();
	await change.last().getByText("Changed again since: Call the plumber").waitFor();
	assert.equal(await on(), true, "Undo switches it on again");
	await deleteIt(plumber);
	await plumber.getByText("Not set any more:").waitFor();
	row("a card that waits goes with a never mind, and a reminder that is set is switched off, with Undo on the last line only");

	// ── Its time has come ──
	next = [{ name: "suggest_task", arguments: { ...tomatoes, name: "Buy stamps", instructions: "Remind the user to buy stamps." } }];
	await say("Remind me tomorrow at 9:00 to buy stamps");
	const stamps = page.getByRole("region", { name: "Reminder: Buy stamps" });
	await stamps.locator(`button${line}`).waitFor({ timeout: 30_000 });
	const { updatePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const hourAgo = Date.now() - 3_600_000;
	updatePersistentRoomScheduleJob(roomId, { name: "Buy stamps" }, { schedule: new Date(hourAgo).toISOString(), now: new Date(hourAgo - 60_000) });
	await page.reload();
	// Under its words, or over the message box while the room hasn't said it.
	const due = page.locator(":is(.reminder-said, .due-here)");
	await due.getByRole("button", { name: "Later: Buy stamps" }).waitFor({ timeout: 40_000 });
	await shot(page, "11-reminder-due");
	await due.getByRole("button", { name: "Done" }).click();
	await due.getByRole("button", { name: /^Not done/ }).click();
	await due.getByRole("button", { name: "Done" }).waitFor();
	row("once its time has come, Done and Later stand there, and Undo for the tick");
	assert.deepEqual(broken, [], "the page has no errors");
	console.log("long jobs room ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "failed.png") }).catch(() => {});
	console.log(output.join("").split("\n").filter((each) => /\[jobs\]|"level":[56]/.test(each)).slice(-8).join("\n"));
	throw error;
} finally {
	for (const each of [asksGo, writeGo, asksHeads]) each.open();
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
