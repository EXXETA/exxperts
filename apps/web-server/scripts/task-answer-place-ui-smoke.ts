// Where a task's answer stands in the open chat, in a real room with a scripted model:
//
// TA1 it comes right under the last words while one looks: the chat stands still, with no empty space between, and the
//     task's name is in the chat while it runs
// TA2 two that end together leave no empty space between them either
// TA3 who reads further up stays there, and finds no empty space at the end
// TA4 back in the room once it ran elsewhere: its answer is in sight, right under what came before
// TA5 each of several reminders comes into sight, where the person had scrolled up and back down before the first
// TA6 who reads the beginning of a long answer stays there as a reminder comes, without having scrolled
// TA7 a message sent while a task runs stands still as the task's answer comes over it
// TA8 a reminder that is moved and taken away in the chat is told as it is at once, and never as changed by something else, also
//     beside another one of its name; where it isn't clear which one is meant, the question alone stands there
// TA13 while the room works through several steps with words between, one line says so all the time, and no count of steps
//     comes and goes
// TA13 a change that waited on a reminder that was switched off or deleted says so, and has no button
// TA9 as the app opens into the room, what a card made is its line from the first picture on, and never the card first
// TA10 a card waits under the answer that made it, above what is written meanwhile, and never goes as that is answered
// TA11 Done and Later stand once: under each reminder that ends the chat, and over the message box once the chat has gone on
// TA12 who reads further up is told by the round arrow which reminder came, and a press leads to it
//
// The minute of quiet is a second and a half here (EXXPERTS_ROOM_QUIET_MS). ANSWER_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { inMore } from "./smoke-message-menu.js";
import { gate, longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("task answer place ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ANSWER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-task-answer-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const TIP = "Mulch the bed for winter: a layer around the plants, not over them, protects the roots.\n\nFrost cloth also helps on cold nights.";
let holds = gate();
const model = longJobsModel({
	chat: async ({ told, results }) => {
		const calls = /plumber/.test(told) ? { name: "suggest_task", arguments: { name: "Call the plumber", instructions: "Remind me to call the plumber.", repeat: "once", date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), time: "14:00" } }
			: told.includes("Make it") ? { name: "change_task", arguments: { task: "Call the plumber", time: "15:00" } }
			: told.includes("reminder away") ? { name: "change_task", arguments: { task: "Call the plumber", stop: true } }
			: told.includes("half past three") ? { name: "change_task", arguments: { task: "Call the plumber", time: "15:30" } } : null;
		if (calls) return results.length > 0 ? { words: told.includes("green") ? "The one at 15:00 or the one at 18:00?" : "That is done." } : { calls: [calls] };
		if (told.includes("weekly plan")) return results.length > 0 ? { words: "It is ready." } : { calls: [{ name: "suggest_task", arguments: { name: "Weekly plan", instructions: "Write a plan for the garden.", repeat: "week", days: ["Sun"], time: "18:14" } }] };
		if (told.includes("the rent")) { await holds.opened; return { words: "I look at that first.", calls: [{ name: "suggest_task", arguments: { name: "Pay the rent", instructions: "Pay the rent of the garden.", repeat: "week", days: ["Mon"], time: "10:00" } }] }; }
		if (told.includes("long story")) return { words: Array.from({ length: 40 }, (_, n) => `Chapter ${n + 1} of the garden.`).join("\n\n") };
		if (told.includes("step by step")) {
			await new Promise((done) => setTimeout(done, 900));
			return results.length > 2 ? { words: "Those were three looks." } : { words: `Look number ${results.length + 1}.`, calls: [{ name: "exxperts_guide", arguments: { question: `Files, part ${results.length + 1}` } }] };
		}
		if (!told.includes("gardening tip")) return { words: "Here is a thing about gardens. ".repeat(12) };
		await holds.opened;
		return { words: TIP };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const newRoom = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const garden = newRoom("Garden");
newRoom("Kitchen");
// Both are far away and run when they are told to.
const task = (name: string): string => schedules.addPersistentRoomScheduleJob(garden, { name, type: "cron", schedule: "0 0 3 1 1 *", prompt: "Look up one gardening tip.", now: new Date() }).id;
const weekly = task("Weekly gardening tip"), second = task("Second tip");

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000", EXXPERTS_ROOM_QUIET_MS: "1500" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();

/** Where the chat stands, how far it goes on below, and the empty space at the end of each turn but the last. */
const look = (page: Page) => page.evaluate(() => {
	const box = document.querySelector<HTMLElement>(".messages")!, turns = [...box.querySelectorAll(":scope > .transcript-turn")];
	return {
		top: Math.round(box.scrollTop),
		below: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight),
		holes: turns.slice(0, -1).map((turn) => Math.round(turn.getBoundingClientRect().bottom - turn.lastElementChild!.getBoundingClientRect().bottom)),
	};
});

try {
	// The server's clock: a reminder written in another time zone waits for a press, and on Windows the browser doesn't read TZ.
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, serviceWorkers: "block", timezoneId: "UTC" })).newPage();
	page.on("pageerror", (error) => output.push(`PAGE ${error.stack}\n`));
	page.setDefaultTimeout(20_000);
	const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/rooms`);
	const room = page.locator(".rooms-sidebar-row").filter({ hasText: "Garden" });
	await room.click();
	const box = page.locator(".composer-box textarea").first(), told = page.locator(".messages").getByText("Here is a thing about gardens."), tips = page.getByText("Frost cloth also helps");
	let asked = 0;
	const send = async () => {
		await box.fill(`Tell me something about gardens, ${asked += 1}`);
		await box.press("Enter");
		await waitUntil(async () => (await told.count()) === asked, "the answer", 20_000);
		await page.waitForTimeout(800);
	};
	const run = async (id: string) => { const answer = await authedFetch(`${baseUrl}/api/persistent-agents/${garden}/schedules/${id}/run`, { method: "POST" }); assert.equal(answer.status, 200, await answer.text()); };
	const came = async (count: number) => { await waitUntil(async () => (await tips.count()) === count, `${count} answers of a task`, 60_000); await page.waitForTimeout(1_500); };
	const noHole = (at: Awaited<ReturnType<typeof look>>, what: string) => assert.ok(at.holes.every((hole) => hole <= 1), `${what}: ${JSON.stringify(at)}`);
	for (let n = 0; n < 4; n++) await send();

	const before = await look(page);
	await run(weekly);
	const line = page.locator(".messages .task-asked, .messages .thinking-row").filter({ hasText: "Weekly gardening tip" });
	await line.waitFor();
	holds.open();
	await came(1);
	const after = await look(page);
	noHole(after, "an empty space over the task's answer");
	assert.equal(after.top, before.top, "the chat moved");
	assert.ok(after.below <= 1, `the chat goes on below the answer: ${JSON.stringify(after)}`);
	await shot("1-while-looking");
	row("TA1 a task's answer comes right under the last words while one looks, and nothing moves");

	await send();
	await run(weekly);
	await run(second);
	await came(3);
	noHole(await look(page), "an empty space between two that came together");
	assert.ok(await tips.last().isVisible());
	await shot("2-two-at-once");
	row("TA2 two that end together leave no empty space between them");

	await send();
	await page.mouse.move(800, 450);
	await page.mouse.wheel(0, -500);
	await page.waitForTimeout(500);
	const up = await look(page);
	await run(weekly);
	await came(4);
	const stayed = await look(page);
	assert.equal(stayed.top, up.top, "who reads further up was moved");
	noHole(stayed, "an empty space for who reads further up");
	row("TA3 who reads further up stays there, with no empty space at the end");

	await page.mouse.wheel(0, 9_000);
	await page.waitForTimeout(500);
	await send();
	await page.goto(`${baseUrl}/#/scheduled`);
	holds = gate();
	await run(weekly);
	await page.waitForTimeout(2_500);
	holds.open();
	await room.click();
	await came(5);
	const back = await look(page);
	noHole(back, "an empty space after coming back");
	assert.ok(back.below <= 1, `the chat goes on below the answer: ${JSON.stringify(back)}`);
	assert.ok(await tips.last().isVisible());
	await shot("4-back");
	row("TA4 back in the room, its answer is in sight right under what came before");

	await page.mouse.move(800, 450);
	await page.mouse.wheel(0, -500);
	await page.waitForTimeout(300);
	await page.mouse.wheel(0, 9_000);
	await page.waitForTimeout(500);
	for (const thing of ["water the ferns", "feed the cat", "ring the plumber"]) {
		schedules.addPersistentRoomScheduleJob(garden, { name: thing, type: "once", schedule: new Date(Date.now() + 1_000).toISOString(), prompt: `Remind me to ${thing}.`, now: new Date() });
		const said = page.locator(".messages").getByText(`Reminder: ${thing}.`);
		await said.waitFor({ timeout: 60_000 });
		await page.waitForTimeout(1_500);
		const [words, chat] = await Promise.all([said.boundingBox(), page.locator(".messages").boundingBox()]);
		assert.ok(words!.y + words!.height < chat!.y + chat!.height, `${thing} stands below the message box`);
		assert.ok(await page.getByRole("button", { name: `Done: ${thing}` }).isVisible(), `${thing} waits for its buttons`);
	}
	await shot("5-reminders");
	row("TA5 each reminder comes into sight, also after a look further up");

	const under = page.locator(".reminder-said"), dock = page.locator(".due-here .due-reminder");
	await under.getByRole("button", { name: "Done: ring the plumber" }).waitFor();
	assert.equal(await under.count(), 3, "each has its own");
	await under.getByRole("button", { name: "Done: ring the plumber" }).click();
	await under.last().getByText("Done", { exact: true }).waitFor();
	await shot("6-done");
	await under.getByRole("button", { name: "Not done: ring the plumber" }).click();
	await under.getByRole("button", { name: "Later: ring the plumber" }).click();
	await page.getByRole("menuitem", { name: "Choose a time…" }).click();
	await under.getByLabel("Time").waitFor();
	const [save, chat] = await Promise.all([under.getByRole("button", { name: "Save" }).boundingBox(), page.locator(".messages").boundingBox()]);
	assert.ok(save!.y + save!.height <= chat!.y + chat!.height, "its fields are in sight");
	await shot("7-choose");
	await under.getByRole("button", { name: "Cancel" }).click();
	await page.waitForTimeout(22_000);
	assert.equal(await dock.count(), 0, "they are told once");
	await send();
	await dock.filter({ hasText: "ring the plumber" }).waitFor({ timeout: 30_000 });
	assert.equal(await under.count(), 0);
	await shot("8-gone-on");
	row("TA11 Done and Later stand under the reminders that end the chat, and over the message box once the chat has gone on");
	await box.fill("Tell me a long story");
	await box.press("Enter");
	const begins = page.getByText("Chapter 1 of the garden.");
	await page.getByText("Chapter 40 of the garden.").waitFor({ state: "attached" });
	await page.waitForTimeout(1_500);
	const reads = (await begins.boundingBox())!.y;
	schedules.addPersistentRoomScheduleJob(garden, { name: "Lock the shed", type: "once", schedule: new Date(Date.now() + 1_000).toISOString(), prompt: "Remind me to lock the shed.", now: new Date() });
	await page.locator(".messages").getByText("Reminder: lock the shed.").waitFor({ state: "attached", timeout: 60_000 });
	await page.waitForTimeout(1_500);
	assert.ok(Math.abs((await begins.boundingBox())!.y - reads) <= 1, "the long answer jumped away under the reader");
	assert.ok(await page.getByRole("button", { name: "Reminder: lock the shed" }).isVisible(), "the arrow doesn't say it yet");
	await shot("9-reads-on");
	noHole(await look(page), "an empty space under a long answer");
	row("TA6 who reads the beginning of a long answer stays there as a reminder comes");
	await page.getByRole("button", { name: "Reminder: lock the shed" }).click();
	await under.getByRole("button", { name: "Done: lock the shed" }).waitFor();
	await page.locator(".jump-to-latest").waitFor({ state: "detached" });
	row("TA12 the round arrow says which reminder came below what is read, and leads to it");
	await box.fill("Set up a weekly plan");
	await box.press("Enter");
	await page.locator(".task-offer").getByRole("button", { name: "Create" }).click();
	await page.getByText("Created:").waitFor();

	holds = gate();
	await page.waitForTimeout(2_000);
	await run(second);
	await page.locator(".messages").getByText("Second tip").waitFor();
	await box.fill("Tell me one more thing");
	await box.press("Enter");
	const waiting = page.locator(".messages .bubble.user").filter({ hasText: "Tell me one more thing" });
	await waiting.waitFor();
	await page.waitForTimeout(500);
	// As words: a function with a name of its own can't go to the page from here.
	await page.evaluate(`const faint = window.faint = []; const look = () => {
		const mine = [...document.querySelectorAll(".messages .bubble.user")].filter((each) => each.textContent.includes("Tell me one more thing"));
		const seen = mine.length === 1 ? Number(getComputedStyle(mine[0]).opacity) : mine.length;
		if (seen !== 1) faint.push(seen);
		requestAnimationFrame(look);
	}; look();`);
	holds.open();
	await waitUntil(async () => (await told.count()) === asked + 1, "the answer to the message that waited", 60_000);
	assert.deepEqual(await page.evaluate("window.faint"), [], "the message blinked");
	row("TA7 a message sent while a task runs stands still as the task's answer comes");

	// One of the same name stands there from an earlier try.
	const evening = new Date(Date.now() + 2 * 86_400_000);
	evening.setHours(18, 0, 0, 0);
	schedules.addPersistentRoomScheduleJob(garden, { name: "Call the plumber", type: "once", schedule: evening.toISOString(), prompt: "Remind me to call the plumber.", now: new Date() });
	const lines = page.locator(".messages .task-line").filter({ hasText: "Call the plumber" });
	await page.evaluate(`const again = window.again = []; const see = () => {
		if (document.querySelector(".messages").textContent.includes("Changed again since")) again.push(Math.round(performance.now()));
		requestAnimationFrame(see);
	}; see();`);
	for (const [n, [words, said]] of [["Remind me tomorrow at 14:00 to call the plumber", /^Reminder: Call the plumber, tomorrow at 14:00/], ["Make it 15:00", /^Changed: Call the plumber, tomorrow at 15:00/], ["Take that reminder away", /^Switched off: Call the plumber, tomorrow at 15:00/]].entries() as IterableIterator<[number, [string, RegExp]]>) {
		if (n === 2) {
			// Which one isn't said: the question alone stands there, and nothing of what went on behind it.
			await box.fill("Take the green reminder away");
			await box.press("Enter");
			await page.locator(".messages").getByText("The one at 15:00 or the one at 18:00?").waitFor();
			await page.waitForTimeout(800);
			if (shots) await page.screenshot({ path: path.join(shots, "which-one.png") });
			const after = (await page.locator(".messages").innerText()).split("Take the green reminder away").at(-1)!;
			assert.doesNotMatch(after, /scheduled task|Couldn.t/i, after);
			assert.equal(await lines.count(), 2, "a card came, though it isn't known which one is meant");
			// Right after that question nothing goes at once, so they speak of something else first.
			const answers = page.locator(".messages").getByText("Here is a thing about gardens."), before = await answers.count();
			await box.fill("Tell me of the garden instead");
			await box.press("Enter");
			await waitUntil(async () => (await answers.count()) > before, "the answer in between", 20_000);
			await page.waitForTimeout(800);
		}
		await box.fill(words);
		await box.press("Enter");
		if (n === 2) {
			// Another one has that name: the card says which one goes, and waits.
			const off = page.locator(".messages").getByRole("button", { name: "Switch off" });
			await off.waitFor();
			await page.waitForTimeout(500);
			await shot("which-goes");
			assert.equal(await lines.count(), 2, "it went without a press");
			await off.click();
		}
		await waitUntil(async () => (await lines.count()) === n + 1 && said.test(await lines.last().innerText()), words, 20_000);
		await page.waitForTimeout(800);
	}
	assert.deepEqual(await page.evaluate("window.again"), [], "a change made at once was told as changed again");
	row("TA8 a reminder moved and taken away in the chat is told as it is at once");

	// The one that is left, with a change that waits for its press, is switched off in another window. This page can't read it just then.
	await box.fill("Maybe half past three suits them better");
	await box.press("Enter");
	const change = page.locator(".messages .task-change").filter({ hasText: "Call the plumber" }).getByRole("button", { name: "Change it" });
	await change.waitFor();
	await page.waitForTimeout(1_500);
	const plumber = () => schedules.listPersistentRoomScheduleJobs(garden).filter((job: { name: string }) => job.name === "Call the plumber").find((job: { schedule: string }) => job.schedule === evening.toISOString())!;
	await page.route(/\/(?:schedules|scheduled-tasks)$/, (route) => route.abort());
	schedules.updatePersistentRoomScheduleJob(garden, { jobId: plumber().id }, { enabled: false });
	await page.waitForTimeout(1_000);
	const refused = page.waitForResponse((answer) => answer.request().method() === "PATCH");
	await change.click();
	assert.equal((await refused).status(), 409, "the press from a window that doesn't know");
	await page.locator(".task-change .job-problem").filter({ hasText: "This reminder is switched off." }).waitFor();
	await page.unroute(/\/(?:schedules|scheduled-tasks)$/);
	await page.evaluate(`window.dispatchEvent(new Event("exxperts-rooms-changed"))`);
	const isOff = page.locator(".messages .task-line").filter({ hasText: "This reminder is switched off: Call the plumber" });
	await isOff.waitFor();
	await shot("switched-off-meanwhile");
	assert.equal(await page.getByRole("button", { name: "Change it" }).count(), 0, "a button that changes nothing");
	assert.equal(plumber()?.enabled, false, "its time stands as it was, and it is off");
	await page.reload();
	await isOff.waitFor({ state: "attached" });
	assert.equal(await page.getByRole("button", { name: "Change it" }).count(), 0, "the button is back");
	schedules.removePersistentRoomScheduleJob(garden, { jobId: plumber().id });
	await page.reload();
	await page.locator(".messages .task-line").filter({ hasText: "Not there any more: Call the plumber" }).first().waitFor({ state: "attached" });
	assert.equal(await page.getByRole("button", { name: "Change it" }).count(), 0, "one that is deleted has no button either");
	row("TA13 a change that waited on a reminder that was switched off or deleted says so, and has no button");

	// The line goes as the first word of the answer comes: from there on it isn't missed.
	await page.evaluate(`const blank = window.blank = [], counts = window.counts = []; let since = 0; const watch = () => {
		const turn = [...document.querySelectorAll(".messages .transcript-turn")].at(-1), now = performance.now();
		if (turn.textContent.includes("step by step") && !turn.textContent.includes("Those")) {
			const lines = [...turn.querySelectorAll(".wk-card")];
			if (lines.length !== 1) { since ||= now; if (now - since > 200) blank.push(lines.map((line) => line.textContent)); } else since = 0;
			if (lines.some((line) => /\\d+ steps?/.test(line.textContent))) counts.push(turn.textContent);
		}
		requestAnimationFrame(watch);
	}; watch();`);
	await box.fill("Look it up step by step");
	await box.press("Enter");
	await page.locator(".messages").getByText("Those were three looks.").waitFor();
	assert.deepEqual(await page.evaluate("[window.blank, window.counts]"), [[], []], "the line of the work went away, stood twice or counted steps");
	assert.deepEqual([(await page.locator(".transcript-turn").last().locator(".steps-beside .wk-turn").getAttribute("data-steps"))!.split(" ").length, (await inMore(page.locator(".bubble-row.with-marks:not(.user)").last())).includes("What it did")], [3, true], "the steps wait in the answer's menu");
	await shot("10-step-by-step");
	row("TA13 while the room works its one line stands all the time");

	await page.waitForTimeout(1_500);
	await page.addInitScript(`const cards = window.cards = []; const look = () => {
		if (document.querySelector(".task-offer")) cards.push(Math.round(performance.now()));
		requestAnimationFrame(look);
	}; look();`);
	await page.reload();
	await page.getByText("Created:").waitFor({ state: "attached" });
	assert.deepEqual(await page.evaluate("window.cards"), [], "the card stood there before its line");
	row("TA9 as the app opens into the room, what a card made is its line from the first picture on");

	holds = gate();
	await box.fill("Think of the rent for me");
	await box.press("Enter");
	await page.locator(".thinking-row").waitFor();
	await box.fill("Tell me a long story meanwhile");
	await box.press("Enter");
	await page.evaluate(`const wrong = window.wrong = []; let stood = false; const look = () => {
		const card = [...document.querySelectorAll(".task-offer")].at(-1), mine = [...document.querySelectorAll(".bubble-row")].find((row) => row.textContent.includes("a long story meanwhile"));
		if (card) stood = true;
		if (stood && (!card || (mine && mine.getBoundingClientRect().top < card.getBoundingClientRect().top))) wrong.push([Math.round(performance.now()), !!card]);
		requestAnimationFrame(look);
	}; look();`);
	holds.open();
	await page.getByText("Chapter 40 of the garden.").last().waitFor({ state: "attached" });
	await page.locator(".task-offer").getByText("Pay the rent", { exact: true }).waitFor({ state: "attached" });
	await page.waitForTimeout(1_000);
	assert.deepEqual(await page.evaluate("window.wrong.slice(0, 5)"), [], "the card went, or stood under the later message");
	row("TA10 a card waits under its own answer and stays as the next one is written");
	assert.ok(!output.some((text) => text.startsWith("PAGE ")), output.join(""));
} catch (error) {
	console.error(output.join("").slice(-4_000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
