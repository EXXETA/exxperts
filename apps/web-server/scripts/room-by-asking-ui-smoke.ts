// Asking for a new room in the chat, as the person sees it. A real server, a scripted model, Chromium.
//
// - asked plainly, the room is there at once: one quiet line with its name, and it stands in the list of rooms;
// - the line opens it, with its first job in the message box and nothing sent; its Undo stands there;
// - without a plain wish a card waits, and one press makes the room.
//
// ASKING_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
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
	console.log("room by asking ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ASKING_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-asking-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const JOB = "We have a small garden with two raised beds. Slugs eat the lettuce. What helps, without poison?";
const model = longJobsModel({
	chat: ({ told, results }) => {
		const done = results.at(-1);
		const room = (name: string, job: string, said: string) => (done === undefined ? { calls: [{ name: "suggest_room", arguments: { name, job } }] } : { words: said });
		if (/new room for the garden/.test(told)) return room("Garden", JOB, "Your room Garden is ready. Its first job waits there for you to send.");
		if (/taxes take/.test(told)) return room("Taxes", "Which receipts do I need for last year's taxes?", "I filled in a room for it: press Create to make it.");
		if (/some room/.test(told)) return { words: "Sure. What should the new room be for?" };
		return { words: "Beer traps and copper tape help, and watering in the morning." };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
for (const displayName of ["Everyday", "Flat"]) agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" });

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 800 }, PHONE = { width: 390, height: 844 };
const shot = async (page: Page, name: string) => {
	for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
		await page.setViewportSize(viewport);
		await page.waitForTimeout(shots ? 600 : 150);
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
	const inList = (name: string) => page.locator(".sidebar").getByRole("link", { name: new RegExp(name) });
	const box = page.locator(".composer-box textarea").first();
	const enter = async (name: string) => {
		await inList(name).first().click();
		await page.locator(".topbar").getByText(name).first().waitFor();
		await box.click();
	};
	const say = async (words: string, answer: string) => {
		await box.fill(words);
		await page.keyboard.press("Enter");
		await page.locator(".messages .assistant-markdown").filter({ hasText: answer }).last().waitFor();
		await waitUntil(async () => await page.locator(".stop-btn").count() === 0, `answered: ${words}`);
	};
	const line = (name: string) => page.locator(".messages").getByRole("region", { name: `New room: ${name}` });

	await enter("Everyday");
	await say("I need some room to think. Can you make one?", "What should the new room be for?");
	await say("Please make a new room for the garden, the slugs eat our lettuce", "Your room Garden is ready");
	await line("Garden").getByText("Its first job waits in its message box.").waitFor();
	assert.equal(await line("Garden").getByRole("button", { name: "Undo" }).count(), 0, "Undo stands in the new room");
	await inList("Garden").first().waitFor();
	assert.equal(await page.locator(".task-offer").count(), 0, "no card stands where nothing is to press");
	await page.mouse.move(640, 5);
	await shot(page, "1-made-at-once");
	row("asked plainly, the room is there at once, as one line and in the list of rooms");

	await line("Garden").getByRole("button").click();
	await page.locator(".topbar").getByText("Garden").first().waitFor();
	await waitUntil(async () => await box.inputValue() === JOB, "its first job stands in its message box");
	assert.equal(await page.locator(".messages .assistant-markdown").count(), 0, "nothing was sent");
	await page.getByText("Started from Everyday").locator("..").getByRole("button", { name: "Undo" }).waitFor();
	await shot(page, "2-the-new-room");
	await page.setViewportSize(PHONE);
	await page.reload();
	await waitUntil(async () => await box.inputValue() === JOB, "it still stands there after a reload, on a phone too");
	await waitUntil(() => box.evaluate((area) => area.scrollHeight <= area.clientHeight + 1), "and is read whole");
	if (shots) await page.screenshot({ path: path.join(shots, "2-the-new-room-phone-light.png") });
	await page.setViewportSize(WIDE);
	await enter("Flat");
	await enter("Garden");
	await box.press("Enter");
	await page.locator(".messages .assistant-markdown").filter({ hasText: "Beer traps" }).waitFor();
	await enter("Flat");
	await enter("Garden");
	assert.equal(await box.inputValue(), "", "sent, it doesn't come again");
	await enter("Everyday");
	await waitUntil(async () => await line("Garden").getByText("Its first job waits").count() === 0, "sent, its first job waits no more");
	row("the line opens it with the first job in its box, which its person sends");

	await say("The taxes take a lot of space in here", "press Create to make it");
	const card = page.locator(".task-offer");
	await card.getByText("Which receipts do I need").waitFor();
	assert.equal(await inList("Taxes").count(), 0, "nothing is made before the press");
	await page.mouse.move(640, 5);
	await shot(page, "3-a-card");
	await card.getByRole("button", { name: "Change" }).click();
	await card.getByLabel("Room name").fill("Garden");
	await card.getByRole("button", { name: "Create", exact: true }).click();
	await card.getByRole("alert").waitFor();
	await card.getByLabel("Room name").fill("Taxes 2025");
	await card.getByRole("button", { name: "Create", exact: true }).click();
	await line("Taxes 2025").getByRole("button").waitFor();
	await inList("Taxes 2025").first().waitFor();
	await enter("Taxes 2025");
	await waitUntil(async () => await box.inputValue() !== "", "its first job stands in its box");
	row("without a plain wish a card waits, whose name can be changed, and one press makes the room");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("room by asking ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "room-by-asking-failed.png") }).catch(() => {});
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
