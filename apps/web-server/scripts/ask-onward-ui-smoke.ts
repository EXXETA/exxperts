// Told to all rooms to do something at a time, or to write a whole report, the app says that a room can, and its window opens
// with those words in it: a task with its days and time, or a job. Nothing is made before the person's press there, and a
// question stays a question.
//
// ASK_ONWARD_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openAskAll } from "./smoke-all-rooms.js";
import { type BrowserContextOptions, chromium } from "playwright";
import { saidTask } from "../src/room-jobs/said-task.js";
import { startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const row = (text: string) => console.log(`✓ ${text}`);
const MORNING = "Every weekday morning at 7:30, tell me what is new and what I need to do";

// ── The words ──
assert.deepEqual(saidTask(MORNING), { name: "What is new", prompt: "Tell me what is new and what I need to do", when: { repeat: "weekday", time: "07:30" } });
assert.deepEqual(saidTask("Remind me every Friday at 3 pm to send my hours")?.when, { repeat: "week", time: "15:00", days: [5] });
assert.deepEqual(saidTask("Jeden Montag und Donnerstag um 8 Uhr sag mir, was offen ist"), { name: "Was offen ist", prompt: "Sag mir, was offen ist", when: { repeat: "week", time: "08:00", days: [1, 4] } });
// The hour as people say it, and the days they leave out.
for (const [told, time, prompt] of [
	["Every evening at 8 tell me what is open", "20:00", "Tell me what is open"], ["Every evening at 7:30 tell me what is open", "19:30", "Tell me what is open"], ["Jeden Abend um 8 Uhr sag mir, was offen ist", "20:00", "Sag mir, was offen ist"], ["Every night at 11 tell me what is open", "23:00", "Tell me what is open"], ["Every night at 2 tell me what is open", "02:00", "Tell me what is open"],
	["Every day at half past seven tell me what is open", "07:30", "Tell me what is open"], ["Jeden Montag um halb acht sag mir, was offen ist", "07:30", "Sag mir, was offen ist"], ["Jeden Freitag um halb vier sag mir, was offen ist", "15:30", "Sag mir, was offen ist"], ["Jeden Tag um 14 Uhr 30 sag mir, was offen ist", "14:30", "Sag mir, was offen ist"],
	["Jeden Montag um 9 Uhr 30 sende mir den Bericht", "09:30", "Sende mir den Bericht"], ["Jeden Montag um 9 Uhr 30 starte die Musik", "09:30", "Starte die Musik"],
	// Ten eggs or ten past: the time is left for the person.
	["Jeden Tag um 9 Uhr 10 Eier kochen", "", null], ["Jeden Tag um 8 Uhr 20 tropfen nehmen", "", null], ["Jeden Tag um 21 Uhr 20 seiten aus dem buch lesen", "", null], ["Jeden Tag um 9 Uhr 10 chf einzahlen", "09:00", "10 chf einzahlen"], ["Jeden Tag um 9 Uhr 50 € zurücklegen", "", null], ["Jeden Montag um 9 Uhr 10 kg Mehl bestellen", "", null],
	["Every day at noon tell me what is open", "12:00", "Tell me what is open"], ["Every day at midnight tell me what is open", "00:00", "Tell me what is open"], ["Every Friday at 3 tell me what is open", "15:00", "Tell me what is open"], ["Every day at 6 tell me what is open", "06:00", "Tell me what is open"], ["Every morning at 4:30 tell me what is open", "04:30", "Tell me what is open"],
	["Every morning at 8 tell me what is on tonight", "08:00", "Tell me what is on tonight"], ["Every weekday at 6:30 tell me what is open", "06:30", "Tell me what is open"], ["Every evening tell me what is open", "18:00", "Tell me what is open"], ["Every Friday at 9 go through the 10:30 list", "09:00", "Go through the 10:30 list"], ["Every Friday go through the 10:30 list", "08:00", "Go through the 10:30 list"],
	["Le dernier vendredi de chaque mois à 9h envoie-moi la liste", "09:00", "Envoie-moi la liste"], ["El último viernes de cada mes a las 9:30 envíame la lista", "09:30", "Envíame la lista"], ["L'ultimo venerdì di ogni mese alle 9:30 mandami la lista", "09:30", null],
	// What the work is about is no time of the task's.
	["Every day at 9 summarise what changed last night", "09:00", "Summarise what changed last night"], ["Jeden Tag um 9 Uhr sag mir, was heute Abend läuft", "09:00", "Sag mir, was heute Abend läuft"], ["Every day at 10 tell me the weather for the afternoon", "10:00", "Tell me the weather for the afternoon"], ["Every weekday at 7 tell me the evening's appointments", "07:00", "Tell me the evening's appointments"],
	["Every evening tell me what is planned until noon tomorrow", "18:00", "Tell me what is planned until noon tomorrow"], ["Every weekday tell me the noon menu", "08:00", "Tell me the noon menu"], ["Every evening at 8 tell me about tomorrow morning", "20:00", "Tell me about tomorrow morning"], ["At noon every day tell me what is open", "12:00", "Tell me what is open"],
] as const) { const task = saidTask(told); assert.equal(task?.when.time, time, told); if (prompt) assert.equal(task?.prompt, prompt, told); }
for (const [told, days, prompt] of [
	["Every day except Sunday at 8 tell me the news", [1, 2, 3, 4, 5, 6], "Tell me the news"], ["Every day at 8, but not on Sundays, tell me the news", [1, 2, 3, 4, 5, 6], "Tell me the news"], ["Every day at 8 tell me the news, except on Sundays", [1, 2, 3, 4, 5, 6], "Tell me the news"], ["Every day at 8 tell me the news, except on Sundays, please.", [1, 2, 3, 4, 5, 6], "Tell me the news, please."], ["Every day at 8 tell me the news, except on Sundays. Thanks!", [1, 2, 3, 4, 5, 6], "Tell me the news. Thanks!"], ["Jeden Tag um 8 sag mir die Nachrichten, ausser sonntags, danke", [1, 2, 3, 4, 5, 6], "Sag mir die Nachrichten, danke"], ["Every weekday at 8 tell me the news, but not on Fridays", [1, 2, 3, 4], "Tell me the news"], ["Except on Sundays, tell me the news every day at 8", [1, 2, 3, 4, 5, 6], "Tell me the news"], ["Every weekday except Friday at 8 tell me the news", [1, 2, 3, 4], "Tell me the news"], ["Every day except weekends at 8 tell me the news", [1, 2, 3, 4, 5], "Tell me the news"],
	["Jeden Tag außer Samstag und Sonntag um 8 Uhr sag mir die Nachrichten", [1, 2, 3, 4, 5], "Sag mir die Nachrichten"], ["Jeden Tag um 8 sag mir die Nachrichten, außer am Sonntag.", [1, 2, 3, 4, 5, 6], "Sag mir die Nachrichten."],
] as const) { const task = saidTask(told); assert.deepEqual([task?.when, task?.prompt], [{ repeat: "week", time: "08:00", days }, prompt], told); }
assert.deepEqual(saidTask("Every day at 7 tell me the news, but on Sundays only the weather"), { name: "News", prompt: "Tell me the news, but on Sundays only the weather", when: { repeat: "day", time: "07:00" } });
for (const work of ["List shops open on Friday but not on Monday", "List trains except Sunday trains"]) assert.deepEqual([saidTask(`Every day at 8, ${work}`)?.when, saidTask(`Every day at 8, ${work}`)?.prompt], [{ repeat: "day", time: "08:00" }, work], `days in the work stay there: ${work}`);
assert.deepEqual(saidTask("Every morning at half past seven, but not on Sundays, tell me the news")?.when, { repeat: "week", time: "07:30", days: [1, 2, 3, 4, 5, 6] });
assert.deepEqual(saidTask("Every day at 9 tell me what is not on Monday's list")?.when, { repeat: "day", time: "09:00" });
{ const began = Date.now(); for (const text of [" ".repeat(200_000), `every day ${" ".repeat(200_000)}x`, "every day except ".repeat(12_000), "-".repeat(200_000)]) saidTask(text); assert.ok(Date.now() - began < 1000, "long texts pass quickly"); }
assert.equal(saidTask("A full report on the three venues")?.when.repeat, "now");
for (const question of ["What do I do every Monday?", "Who comes every Friday", "What is in the full report?", "The bakery opens every day at 7", "every day", "Tell me about the report"]) assert.equal(saidTask(question), null, question);
row("days, times and whole reports are read from what was told; a question and a fact are neither");

if (!fs.existsSync(chromium.executablePath())) {
	console.log("ask onward ui smoke skipped its page (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const shots = process.env.ASK_ONWARD_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const world = await startEverydayWorld();
const read = async (pathname: string) => (await authedFetch(`${world.baseUrl}${pathname}`)).json() as Promise<any>;
const LOOKS: Array<[string, BrowserContextOptions]> = [
	["desktop-light", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["desktop-dark", { viewport: { width: 1440, height: 900 }, colorScheme: "dark" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const browser = await chromium.launch();
try {
	const ids: string[] = [];
	for (const displayName of ["Client reports", "Cooking"]) ids.push((await (await authedFetch(`${world.baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName, userName: "Ben", preferredUserAddress: "Ben" }) })).json() as any).agent.id);
	for (const [look, options] of shots ? LOOKS : LOOKS.slice(0, 1)) {
		const page = await (await browser.newContext({ ...options, deviceScaleFactor: shots ? 2 : 1 })).newPage();
		page.setDefaultTimeout(20_000);
		const broken: string[] = [];
		page.on("pageerror", (error) => broken.push(error.message));
		await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		const shot = (name: string) => (shots ? page.waitForTimeout(500).then(() => page.screenshot({ path: path.join(shots, `${name}-${look}.png`) })) : undefined);
		const ask = async (words: string) => { const box = page.locator(".ask-window textarea"); await box.waitFor(); await box.fill(words); await page.waitForTimeout(200); await box.press("Enter"); };
		const note = page.locator(".ask-app").last();
		const before = (await read("/api/scheduled-tasks")).rooms.flatMap((room: any) => room.jobs).length;

		// The answer is held until the window stands open: coming in, it must not close it on the person.
		let answers = () => {};
		const held = new Promise<void>((resolve) => { answers = resolve; });
		await page.route("**/api/memory/ask", async (route) => { await held; await route.continue(); }, { times: 1 });
		await openAskAll(page);
		await ask(MORNING);
		await note.getByText("every weekday at 07:30").waitFor();
		await shot("1-task");
		await note.getByRole("button", { name: "Make it a task" }).click();
		const form = page.getByRole("dialog", { name: "New task" });
		assert.equal(await form.getByLabel("Time", { exact: true }).inputValue(), "07:30");
		await form.getByRole("button", { name: "More", exact: true }).click();
		assert.equal(await form.getByLabel("Name", { exact: true }).inputValue(), "What is new");
		answers();
		await page.getByText("Reading your rooms").waitFor({ state: "detached" });
		await page.waitForTimeout(300);
		assert.ok(await form.isVisible(), "the window stays open when the answer comes");
		assert.equal((await read("/api/scheduled-tasks")).rooms.flatMap((room: any) => room.jobs).length, before, "nothing is made before the press");
		await shot("2-window");
		await form.getByRole("button", { name: "Create" }).click();
		assert.ok(await form.isVisible(), "it asks which room first");
		await form.getByRole("button", { name: /room/i }).first().click();
		await page.getByRole("menuitemradio", { name: "Client reports" }).click();
		await form.getByRole("button", { name: "Create" }).click();
		await note.getByText("Client reports has the task now.").waitFor();
		const made = (await read("/api/scheduled-tasks")).rooms.find((room: any) => room.room.id === ids[0]).jobs[0];
		assert.deepEqual([made.name, made.prompt, made.schedule], ["What is new", "Tell me what is new and what I need to do", "0 30 7 * * 1,2,3,4,5"]);
		await shot("3-made");

		await ask("Write me a full report on the three venues");
		await note.getByRole("button", { name: "Make it a job" }).click();
		const job = page.getByRole("dialog", { name: "New task" });
		await job.getByRole("button", { name: /room/i }).first().click();
		await page.getByRole("menuitemradio", { name: "Client reports" }).click();
		await job.getByRole("button", { name: "Start" }).click();
		await note.getByText("has taken it on").waitFor();
		await waitUntil(async () => (await read("/api/room-jobs")).jobs.some((each: any) => each.name === "Full report on the three venues" && each.roomId === ids[0]), "the room has the job");
		await shot("4-job");

		await ask("What do I do every Monday?");
		await page.getByText("What do I do every Monday?").last().waitFor();
		await page.waitForTimeout(1_000);
		assert.equal(await page.getByRole("button", { name: "Make it a task" }).count(), 0, "a question gets an answer and no task");
		assert.deepEqual(broken, [], "the page has no errors");
		await page.context().close();
	}
	row("told to all rooms, a task opens filled in and a report as a job; each is made only by the press in its window");
	console.log("ask onward ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/failed-onward.png" }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
