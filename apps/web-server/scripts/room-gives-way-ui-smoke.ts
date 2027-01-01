// A task that comes due while its room is open on a screen, in a real room with a scripted model:
//
// GW1 nobody writes there: the task starts all the same, the page shows it at work and then its answer, without a reload
// GW2 a message sent in the moment the room makes way waits in sight, and goes once, after the task
// GW3 while the room answers, the task waits; it starts once the answer is there and the room is quiet
// GW4 somebody who writes keeps the room: the task waits as long as the last message is fresh
// GW5 a task whose AI isn't connected never takes the room from the person
// GW6 a reminder comes in the open room, in a chat nobody wrote in yet, and with no empty space before it
// GW7 who reads further up stays there when the task has ended
//
// GW8 a reminder comes within seconds of its time in an open room, also right after an answer, however seldom the
//     scheduler looks; what somebody types, changes in a message or fills in on a task's window meanwhile stays
//
// A task's quiet spell is five seconds here (EXXPERTS_ROOM_QUIET_MS); the scheduler's second loop looks every 15 s, as in the app. GIVES_WAY_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type WebSocketRoute } from "playwright";

import { gate, longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room gives way ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.GIVES_WAY_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const QUIET = 5_000;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-gives-way-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const MAIL = "Read the new mail and say who waits for an answer.";
let holds = gate(), slow = gate();
const model = longJobsModel({
	chat: async ({ told, results }) => {
		if (told.includes("every morning") && results.length === 0) return { calls: [{ name: "suggest_task", arguments: { name: "Morning news", instructions: "Say what is new.", repeat: "day", time: "07:30" } }] };
		if (told.includes(MAIL)) {
			await holds.opened;
			return { words: "Jonas waits for an answer about Thursday." };
		}
		if (told.includes("Which venues are there?")) return { words: Array.from({ length: 24 }, (_, n) => `${n + 1}. A venue by the river.`).join("\n\n") };
		if (told.includes("Think long")) {
			await slow.opened;
			return { words: "Thought about it." };
		}
		return { words: `Noted: ${told.trim().split("\n").at(-1)}` };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const newRoom = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const offsite = newRoom("Lisbon offsite"), kitchen = newRoom("Kitchen"), unused = newRoom("Garden");

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_ROOM_QUIET_MS: String(QUIET) }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, serviceWorkers: "block" })).newPage();
	page.on("pageerror", (error) => output.push(`PAGE ${error.stack}\n`));
	// What the server says can be held back, so a message leaves the page before it hears that the room makes way.
	let deaf = 0;
	await page.routeWebSocket(/\/ws/, (ws: WebSocketRoute) => {
		const up = ws.connectToServer();
		ws.onMessage((frame) => up.send(frame));
		up.onMessage((frame) => { if (deaf) setTimeout(() => ws.send(frame), deaf); else ws.send(frame); });
	});
	await openAppHome(page, baseUrl);
	const box = page.locator(".composer textarea");
	const chat = page.locator(".messages");
	const queued = page.locator(".queued-messages .bubble-row");
	const notice = page.locator(".workbench:not(.room-frame) .room-model-notice");
	const openRoom = async (id: string) => { await page.goto(`${baseUrl}/#/room/${id}`); await waitUntil(async () => await box.count() === 1, "the room is there"); };
	const say = async (words: string) => { await box.fill(words); await box.press("Enter"); };
	const surface = async (id: string) => page.evaluate(async (room) => (Object.values(await (await fetch("/api/persistent-agents", { credentials: "include" })).json()) as any[]).flat().find((each) => each?.id === room)?.activeLock?.surface, id);
	const due = (id: string, name: string, prompt = MAIL, inMs = 1_000) => schedules.addPersistentRoomScheduleJob(id, { name, type: "once", schedule: new Date(Date.now() + inMs).toISOString(), prompt });
	const answers = () => chat.getByText("Jonas waits for an answer about Thursday.").count();
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [as, width, height, colorScheme] of [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const) {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(500);
			await page.screenshot({ path: path.join(shots, `${name}-${as}.png`) });
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
	};

	await openRoom(unused);
	await waitUntil(async () => await surface(unused) === "web", "GW9 the unused room is open");
	due(unused, "First mail");
	await notice.getByText(/“First mail” is running/).waitFor({ timeout: 30_000 });
	await say("Ask for the room number too.");
	await waitUntil(async () => await queued.count() === 1, "GW9 it waits in sight");
	holds.open();
	await chat.getByText("Noted: Ask for the room number too.").waitFor({ timeout: 40_000 });
	assert.equal(await answers(), 1, "GW9 the task's answer stands in the same chat");
	assert.equal(await chat.locator(".bubble.user", { hasText: "Ask for the room number too." }).count(), 1, "GW9 it went once");
	assert.equal(await page.getByText(/not sent/i).count(), 0);
	row("GW9 the first message in an unused room goes, also when written while its task runs");
	holds = gate();

	await openRoom(offsite);
	await say("Which venues have room?");
	await chat.getByText("Noted: Which venues have room?").waitFor({ timeout: 40_000 });

	await box.fill("Half a thou");
	due(offsite, "Morning mail");
	await notice.getByText("“Morning mail” is running. What you write now is sent when it's done.").waitFor({ timeout: 30_000 });
	assert.equal(await page.getByText(/Reconnecting|Waiting for the connection|open in another/i).count(), 0, "GW1 nothing reads like a fault");
	await waitUntil(async () => await surface(offsite) === "scheduler", "GW1 the task has the room");
	await shot("1-at-work");
	holds.open();
	await waitUntil(async () => await answers() === 1 && await notice.count() === 0, "GW1 its answer stands in the open room", 30_000);
	assert.equal(await box.inputValue(), "Half a thou", "GW1 what stood in the box still does");
	assert.ok(await box.evaluate((element) => element === document.activeElement), "GW1 and the keyboard is still in it");
	await say("Thanks.");
	await chat.getByText("Noted: Thanks.").waitFor({ timeout: 30_000 });
	assert.equal(await chat.getByText("Which venues have room?", { exact: true }).count(), 1, "GW1 the chat goes on as it was");
	row("GW1 a quiet open room lets its task run, shows it at work, keeps a half-written message, and goes on after it");

	holds = gate();
	due(offsite, "Noon mail");
	deaf = 600;
	// Sent the moment the server has begun to make way, which this page hears only later.
	const ways = () => output.join("").split("an open room gives way").length - 1, before = ways();
	// Written before, so that only Enter falls into the moment, which is short (GIVING_WAY_MS in room-socket.ts).
	await box.fill("Also ask for the room number.");
	for (const end = Date.now() + 30_000; ways() === before && Date.now() < end;) await new Promise((go) => setTimeout(go, 20));
	assert.ok(ways() > before, "GW2 the room makes way");
	await box.press("Enter");
	await notice.getByText(/“Noon mail” is running/).waitFor({ timeout: 30_000 });
	deaf = 0;
	await waitUntil(async () => await queued.count() === 1 && await box.inputValue() === "", "GW2 it waits in sight");
	holds.open();
	await chat.getByText("Noted: Also ask for the room number.").waitFor({ timeout: 40_000 });
	assert.equal(await chat.locator(".bubble.user", { hasText: "Also ask for the room number." }).count(), 1, "GW2 it went once");
	assert.equal(await page.getByText(/not sent|still answering/i).count(), 0, "GW2 and no line of a refusal stays");
	row("GW2 a message sent as the room makes way is not lost");

	holds = gate();
	holds.open();
	await say("Think long about the hotel.");
	due(offsite, "Evening mail");
	await page.waitForTimeout(QUIET + 3_000);
	assert.equal(await surface(offsite), "web", "GW3 an answer under way keeps the room");
	slow.open();
	await chat.getByText("Thought about it.").waitFor({ timeout: 20_000 });
	await waitUntil(async () => await answers() === 3, "GW3 then the task runs", 40_000);
	row("GW3 a task never cuts an answer");

	await say("One.");
	await chat.getByText("Noted: One.").waitFor({ timeout: 20_000 });
	due(offsite, "Late mail", MAIL, 500);
	for (const words of ["Two.", "Three."]) {
		await page.waitForTimeout(QUIET - 2_000);
		assert.equal(await surface(offsite), "web", "GW4 the person keeps the room");
		await say(words);
		await chat.getByText(`Noted: ${words}`).waitFor({ timeout: 20_000 });
	}
	await waitUntil(async () => await answers() === 4, "GW4 once they stop, it runs", 40_000);
	row("GW4 somebody who writes is not interrupted");

	const auth = path.join(agentDir, "auth.json"), keys = fs.readFileSync(auth, "utf-8");
	await waitUntil(async () => await surface(offsite) === "web", "GW5 the room is open again");
	fs.writeFileSync(auth, "{}");
	due(offsite, "Night mail");
	for (let n = 0; n < QUIET / 500 + 8; n += 1) {
		assert.equal(await notice.getByText(/is running/).count(), 0, "GW5 the room isn't taken");
		await page.waitForTimeout(500);
	}
	fs.writeFileSync(auth, keys);
	row("GW5 a task that can't run leaves the person in the room");

	await openRoom(kitchen);
	await waitUntil(async () => await surface(kitchen) === "web", "GW6 the empty room is open");
	due(kitchen, "Call the plumber", "Remind me to call the plumber.");
	await chat.getByText(/plumber/i).first().waitFor({ timeout: 40_000 });
	assert.equal(await chat.getByText(/^Scheduled/).count(), 0, "GW6 it is told once, in its own words");
	assert.equal(await notice.count(), 0, "GW6 and no line with Stop comes over the box for a moment's work");
	await waitUntil(async () => await surface(kitchen) === "web" && await notice.count() === 0, "GW6 and the room is the person's again", 20_000);
	assert.equal(await chat.locator(".transcript-turn.reserved").count(), 0, "GW6 and no empty space is kept under it, as under a message of the person's");
	await shot("2-reminder");
	await say("Done, he comes on Monday.");
	await chat.getByText("Noted: Done, he comes on Monday.").waitFor({ timeout: 30_000 });
	assert.equal(await chat.getByRole("button", { name: /^(?:Done|Later): / }).count(), 0, "GW6 its buttons stand over the message box, and not here as well");
	row("GW6 a reminder comes in the open room, also in an empty chat, as its words alone");

	// The question stands high with free space under its answer. Who looked further up since keeps their place, and the space goes to the reminder.
	await page.waitForTimeout(1_000);
	await chat.hover();
	await page.mouse.wheel(0, -40);
	await page.waitForTimeout(600);
	const question = chat.getByText("Done, he comes on Monday.", { exact: true }), high = (await question.boundingBox())!.y;
	due(kitchen, "Water the plants", "Remind me to water the plants.");
	await chat.getByText(/water the plants/i).first().waitFor({ timeout: 40_000 });
	await waitUntil(async () => await surface(kitchen) === "web" && await notice.count() === 0, "GW6 and the room is the person's again after it", 20_000);
	await page.waitForTimeout(600);
	const free = await chat.locator(".transcript-turn").evaluateAll((turns) => turns.slice(0, -1).map((turn) => Math.round(turn.getBoundingClientRect().bottom - turn.lastElementChild!.getBoundingClientRect().bottom)));
	assert.ok(free.every((space) => space < 60), `GW6 no empty space stands before a reminder: ${free}`);
	const now = (await question.boundingBox())!.y;
	assert.ok(Math.abs(now - high) < 60, `GW6 and what was read stands where it stood: ${now}, not ${high}`);
	row("GW6 a reminder stands right under what was said before, also for who looked further up");

	holds = gate();
	await openRoom(offsite);
	await waitUntil(async () => await surface(offsite) === "web", "GW7 the room is open again");
	await say("Which venues are there?");
	await waitUntil(async () => await chat.getByText("A venue by the river.").count() === 24, "GW7 the answer is whole", 40_000);
	await page.waitForTimeout(1_000);
	await chat.hover();
	await page.mouse.wheel(0, -350);
	await page.waitForTimeout(600);
	const placeRead = () => chat.evaluate((element) => [Math.round(element.scrollTop), element.scrollHeight - element.clientHeight - element.scrollTop > 100] as const);
	const [reading, further] = await placeRead();
	assert.ok(further, "GW7 they read further up");
	due(offsite, "Last mail");
	await notice.getByText(/“Last mail” is running/).waitFor({ timeout: 30_000 });
	const was = await answers();
	holds.open();
	await waitUntil(async () => await answers() === was + 1 && await notice.count() === 0, "GW7 its answer is there", 30_000);
	// A glide would be under way by now.
	await page.waitForTimeout(1_000);
	assert.ok(Math.abs((await placeRead())[0] - reading) < 60, `GW7 the chat is where it was read: ${(await placeRead())[0]}, not ${reading}`);
	row("GW7 a task's answer doesn't pull the chat away from who reads further up");

	await openRoom(kitchen);
	await waitUntil(async () => await surface(kitchen) === "web", "GW8 the room is open");
	/** A reminder due in a second and a half, and how long after its time its words stood there: sooner than a task may have the room. */
	const lates: number[] = [];
	const comes = async (work: string) => {
		const at = Date.now() + 1_500;
		due(kitchen, work, `Remind me to ${work}.`, 1_500);
		await chat.getByText(`Reminder: ${work}.`).waitFor({ timeout: 40_000 });
		const late = Date.now() - at;
		await waitUntil(async () => await surface(kitchen) === "web" && await notice.count() === 0, "GW8 the room is the person's again", 20_000);
		lates.push(late);
	};
	await say("Book for ten.");
	await chat.getByText("Noted: Book for ten.").waitFor({ timeout: 20_000 });
	const sentence = "All this is typed while a reminder comes in, and none of it may get lost on the way.";
	await box.click();
	await Promise.all([page.keyboard.type(sentence, { delay: 90 }), comes("feed the cat")]);
	assert.equal(await box.inputValue(), sentence, "GW8 what was typed all the while");

	const place = (from: number, to: number) => box.evaluate((element: HTMLTextAreaElement, [start, end]) => element.setSelectionRange(start!, end!), [from, to]);
	const start = "Dear team,", rest = " see you on Friday.", middle = " this is written in the middle of it while a reminder comes in,";
	await box.fill(start + rest);
	await place(start.length, start.length);
	await Promise.all([page.keyboard.type(middle, { delay: 100 }), comes("post the letter")]);
	assert.equal(await box.inputValue(), start + middle + rest, "GW8 what was typed in the middle stands there whole");
	await place(5, 9);
	await comes("oil the gate");
	assert.deepEqual(await box.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]), [5, 9], "GW8 marked words stay marked");
	await box.fill("");

	await say("Book for ten again.");
	await chat.getByText("Noted: Book for ten again.").waitFor({ timeout: 20_000 });
	await chat.locator(".bubble.user", { hasText: "Book for ten again." }).hover();
	await page.getByRole("button", { name: "Edit", exact: true }).last().click();
	await page.keyboard.press("End");
	await page.keyboard.type(" Or twelve.");
	await comes("close the window");
	assert.equal(await box.inputValue(), "Book for ten again. Or twelve.", "GW8 a message being changed goes into the box, as the reminder stands after it now");
	await box.fill("");
	await say("Book the small hall.");
	await chat.getByText("Noted: Book the small hall.").waitFor({ timeout: 20_000 });
	await box.click();
	await page.keyboard.type("@Garden What grows there?");
	await page.locator(".composer .composer-asking").waitFor();
	await chat.locator(".bubble.user", { hasText: "Book the small hall." }).hover();
	await page.getByRole("button", { name: "Edit", exact: true }).last().click();
	await page.keyboard.press("End");
	await page.keyboard.type(" Or nine.");
	await comes("shut the door");
	assert.deepEqual([await box.inputValue(), await page.locator(".composer .composer-asking").count()], ["What grows there?\n\nBook the small hall. Or nine.", 0], "GW8 a message being changed never goes to the other room the box was asking");
	await box.fill("");

	await page.locator(".composer input[type=file], input[type=file]").first().setInputFiles({ name: "shopping.txt", mimeType: "text/plain", buffer: Buffer.from("milk and bread") });
	await page.locator(".composer").getByText("shopping.txt").waitFor();
	await say("Here is the list.");
	await chat.getByText("Noted:", { exact: false }).last().waitFor({ timeout: 20_000 });
	await waitUntil(async () => await box.getAttribute("placeholder") !== "Add something…", "GW8 the answer is over");
	await chat.getByText("shopping.txt").first().click();
	const open = page.getByText("milk and bread");
	await open.first().waitFor({ timeout: 10_000 });
	await comes("lock the shed");
	assert.ok(await open.first().isVisible(), "GW8 a file open beside the chat stays open");

	await say("Tell me the news every morning");
	await page.getByRole("region", { name: "Scheduled task: Morning news" }).getByRole("button", { name: "Change" }).click({ timeout: 20_000 });
	const form = page.getByRole("dialog", { name: "New task" });
	await form.getByRole("button", { name: "More", exact: true }).click();
	await form.getByLabel("Name", { exact: true }).fill("My own name for it");
	await comes("ring the bell");
	assert.equal(await form.getByLabel("Name", { exact: true }).inputValue(), "My own name for it", "GW8 a window that is being filled in stays as it was");
	assert.ok(lates.every((late) => late < QUIET), `GW8 the reminders came ${lates.join(", ")} ms after their time`);
	row("GW8 a reminder comes on time in an open room, and nothing the person is writing is lost");
	console.log("room gives way ui smoke passed");
} catch (error) {
	for (const [index, open] of browser.contexts().flatMap((context) => context.pages()).entries()) await open.screenshot({ path: path.join(shots ?? os.tmpdir(), `gives-way-failed-${index}.png`) }).catch(() => {});
	console.error(output.filter((line) => /^PAGE|"level":(?:40|50)/.test(line)).join("").slice(-4_000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
