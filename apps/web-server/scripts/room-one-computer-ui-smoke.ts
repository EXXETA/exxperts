// What a room does by itself, what it asks about and what it never does, chosen in its settings: a real
// room and a practice shop on this computer. First the Browser beside the chat at rest, and with a page:
// the menu, and an empty tab as wide as the page. Then commands and public websites, each with Yes, Asks
// first and No, also where the window closes at once; and without protection, where working unasked has a
// question of its own.
//
// ROOM_ONE_COMPUTER_SHOTS=<folder> keeps pictures of each stage, wide and phone width, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { ALWAYS_ASKS_BUT_LINE, ALWAYS_ASKS_LINE, ASKS, CANCEL, COMMANDS, FULL_ACCESS, MODE_NAMES, NO, OPEN_REACH_ASKED_LINE, OPEN_REACH_LINE, OTHER_FILES_NAMES_LINE, PUBLIC_SITES, RUN_WITHOUT_ASKING, RUN_WITHOUT_ASKING_BODY, RUN_WITHOUT_ASKING_TITLE, YES } from "../src/room-box/card-text.js";
import { startPracticeSites } from "./practice-sites.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { chooseRight, openAppHome, openMayDo, openRoomPanel, rightNow, rightRow } from "./smoke-open-app.js";
import { authedFetch, keptPort, putRunWithoutAsking, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (process.platform === "win32") {
	console.log("room one computer ui smoke skipped (its commands are written for bash)");
	process.exit(0);
}
if (!fs.existsSync(chromium.executablePath())) {
	console.log("room one computer ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_ONE_COMPUTER_SHOTS;

// The runner keeps the box off on Linux; here the real one runs. A home below /tmp is a room no person has.
delete process.env.EXXPERTS_LINUX_BOX;
// The runner's no-flush preload takes only a home in the temp folder, and says so by ending the process.
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");
const tempRoot = fs.mkdtempSync(path.join(process.platform === "linux" ? "/var/tmp" : os.tmpdir(), "exxperts-one-computer-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const folder = path.join(tempHome, "Autumn walk");
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, "Packing.csv"), "thing,grams\nBoots,900\nJacket,480\nMap,60\n");

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const shop = await startPracticeSites();
const output: string[] = [];
const browse = (url: string): GatewayCall => ({ name: "browser", arguments: { action: "open", url } });

await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Walk", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const room = `${baseUrl}/api/persistent-agents/${roomId}`;
const person = await chromium.launch();
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const put = await authedFetch(`${room}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles", bashEnabled: true }) });
	assert.equal(put.status, 200, await put.clone().text());
	assert.ok((await putRunWithoutAsking(`${room}/bash-settings`, true)).ok);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light" })).newPage();
	const panel = page.locator(".browser-panel");
	/** One stage, four pictures: wide and phone width, light and dark. */
	const shot = async (name: string) => {
		if (!shots) return;
		await page.mouse.move(0, 0);
		const drawn = await page.locator(".workbench").evaluate((bench) => (bench as HTMLElement).style.getPropertyValue("--right-pane-width"));
		for (const [size, width, height] of [["wide", 1440, 900], ["phone", 390, 844]] as const) {
			await page.setViewportSize({ width, height });
			for (const scheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme: scheme });
				await page.waitForTimeout(700);
				await page.screenshot({ path: path.join(shots, `${name}-${size}-${scheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.locator(".workbench").evaluate((bench, was) => (bench as HTMLElement).style.setProperty("--right-pane-width", was), drawn);
	};
	const say = async (words: string) => {
		await page.locator("textarea").first().fill(words);
		await page.locator('button[title="Send"]').first().click();
	};
	/** What the room may do stands in its settings, a window over the page: closed again before the chat goes on. */
	const closeMayDo = async (on: Page = page) => {
		await on.locator(".settings-dialog .settings-dialog-close").filter({ visible: true }).click();
		await on.locator(".settings-dialog").waitFor({ state: "detached", timeout: 10_000 });
	};
	const answered = async (words: string) => page.getByText(words, { exact: true }).last().waitFor({ timeout: 60_000 });

	// ── Before anything: one place, also for who left the room on the browser's own tab of before ──
	await openAppHome(page, baseUrl);
	await page.evaluate((id) => localStorage.setItem("exxperts.room-panel-tabs", JSON.stringify([[id, "browser"]])), roomId);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.reload();
	await page.locator("textarea").first().waitFor({ timeout: 30_000 });
	await openRoomPanel(page, "Browser");
	assert.deepEqual((await page.locator(".att-head").getByRole("tab").allInnerTexts()).map((each) => each.trim()), ["Memory", "Files", "Browser"]);
	// At rest one field opens a website: people looked for it, and found it only by asking the room.
	await panel.getByPlaceholder("Open a website, or search the web").waitFor();
	assert.equal(await panel.getByRole("button", { name: /^(?:Close the browser|Go back a page|New tab)$/ }).count(), 0, "with no page nothing of a page's is there");
	assert.equal(await panel.locator(".browser-strip").count(), 0, "with no page there are no tabs");
	await shot("1-before-anything");
	row("before anything the Browser has one field, and nothing of a page's");

	// ── A page ──
	gateway.legs.push([browse(shop.origin)]);
	gateway.words.push("They have walking boots.");
	await say(`What does ${shop.origin} sell?`);
	await answered("They have walking boots.");
	await panel.locator(".browser-stage canvas").waitFor({ timeout: 30_000 });
	await panel.locator(".browser-waits").waitFor({ state: "detached" });
	assert.equal(await panel.locator(".browser-rest").count(), 0, "a page has the place");
	// The way out to the person's own browser, and a menu one can take in at a glance.
	await panel.getByRole("button", { name: "More for the browser" }).click();
	const outside = panel.getByRole("menuitem", { name: "Open in your browser" });
	assert.deepEqual([await outside.getAttribute("href"), await outside.getAttribute("rel")], [`${shop.origin}/`, "noopener noreferrer"]);
	assert.equal(await panel.getByRole("menuitem").count(), 6);
	await shot("3b-the-menu");
	// An empty tab is as wide as the page, and coming back from another place shows neither the room's face nor another width on the way.
	const wide = (await panel.boundingBox())!.width;
	await panel.getByRole("menuitem", { name: "New tab" }).click();
	await panel.locator(".browser-rest").waitFor();
	assert.equal((await panel.boundingBox())!.width, wide, "an empty tab leaves the panel as wide as it was");
	await panel.getByRole("button", { name: "Close New tab" }).click();
	await panel.locator(".browser-rest").waitFor({ state: "detached" });
	await shot("3-a-page");
	row("a page takes the place, and an empty tab leaves it as wide");

	// ── Asking first or working by itself, with and without protection ──
	const read = async () => await (await authedFetch(`${room}/bash-settings`)).json() as { settings: { autoApprove: boolean; opensSites?: boolean }; protection: { state: string } };
	const stored = async () => { const { settings } = await read(); return [settings.autoApprove, settings.opensSites === true]; };
	const mayDo = page.locator(".room-rights");
	const standsAt = (what: string, how: string, why: string) => waitUntil(async () => await rightNow(mayDo, what) === how, why);
	if ((await read()).protection.state === "on") {
		assert.ok((await putRunWithoutAsking(`${room}/bash-settings`, false)).ok);
		await page.reload();
		await openMayDo(page);
		/** The websites' row stands as the choice for commands says, with nothing to choose there. */
		const goesAlong = async (how: string, why: string) => {
			await standsAt(PUBLIC_SITES, how, why);
			assert.equal(await rightRow(mayDo, PUBLIC_SITES).locator("button.list-row-words").count(), 0, `${why}: with no choice of its own`);
		};
		await goesAlong(ASKS, "a room that asks before commands asks for websites too");
		await chooseRight(mayDo, COMMANDS, MODE_NAMES.semi);
		await waitUntil(async () => (await stored())[0] === true, "the row has it run programs by itself");
		await goesAlong(ASKS, "on Semi it asks before new websites");
		assert.deepEqual(await stored(), [true, false]);
		await chooseRight(mayDo, COMMANDS, MODE_NAMES.auto);
		await waitUntil(async () => (await stored())[1] === true, "on Auto it opens public websites too");
		await goesAlong(YES, "and the websites' row says so");
		assert.deepEqual(await stored(), [true, true]);
		await shot("10-the-row-in-what-it-may-do");
		await closeMayDo();
		await openMayDo(page);
		await standsAt(COMMANDS, MODE_NAMES.auto, "it stands there when the window opens again");
		await chooseRight(mayDo, COMMANDS, ASKS);
		await waitUntil(async () => (await stored())[0] === false, "the row has it ask before each program");
		await goesAlong(ASKS, "and before new websites");
		assert.deepEqual(await stored(), [false, false]);
		// Chosen apart before, the two stay so, each with its own choice, until one is chosen anew.
		const { protection } = await read();
		assert.ok((await authedFetch(`${room}/bash-settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoApprove: false, sites: "open", protection }) })).ok);
		await closeMayDo();
		await openMayDo(page);
		await standsAt(COMMANDS, "Asks before commands", "the row says that it asks for commands alone");
		await standsAt(PUBLIC_SITES, YES, "and that websites open");
		await chooseRight(mayDo, PUBLIC_SITES, ASKS);
		await waitUntil(async () => (await stored())[1] === false, "the row asks again before new websites");
		await standsAt(COMMANDS, ASKS, "it asks for both");
		assert.deepEqual(await stored(), [false, false]);
		await closeMayDo();
		row("Auto, Semi and Asks say what of programs and public websites asks, and the two chosen apart before stay so");

		// ── The window closed at once, while the list still reads the room again ──
		assert.ok((await authedFetch(`${room}/bash-settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoApprove: false, sites: "open", protection }) })).ok);
		const quick = await (await person.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" })).newPage();
		let letRead = () => {};
		let held: Promise<void> | null = null;
		await quick.route("**/search-asks", async (route) => { await held; await route.continue(); });
		await openAppHome(quick, baseUrl);
		await quick.goto(`${baseUrl}/#/room/${roomId}`);
		await quick.locator("textarea").first().waitFor({ timeout: 30_000 });
		const quickList = await openMayDo(quick);
		await waitUntil(async () => await rightNow(quickList, COMMANDS) === "Asks before commands", "the list stands");
		held = new Promise((resolve) => { letRead = resolve; });
		await chooseRight(quickList, COMMANDS, NO);
		await waitUntil(async () => (await (await authedFetch(`${room}/workspace-default`)).json() as { policy: { bashEnabled: boolean } }).policy.bashEnabled === false, "the first change is made");
		await chooseRight(quickList, PUBLIC_SITES, ASKS);
		await closeMayDo(quick);
		letRead();
		held = null;
		await waitUntil(async () => (await stored())[1] === false, "the change pressed after it is made too");
		const opened = await openMayDo(quick);
		await waitUntil(async () => await rightNow(opened, PUBLIC_SITES) === ASKS, "and stands there when the window opens again");
		await quick.unrouteAll({ behavior: "ignoreErrors" });
		await quick.context().close();
		row("a choice counts though the window closes at once: it is saved, and one pressed right after it isn't lost");
		assert.ok((await authedFetch(`${room}/protection`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "off" }) })).ok, "the protection goes off for what follows");
	}

	// ── Without protection ──
	{
		await page.reload();
		await openMayDo(page);
		if (await rightNow(mayDo, COMMANDS) !== ASKS) await chooseRight(mayDo, COMMANDS, ASKS);
		await waitUntil(async () => (await stored())[0] === false, "without protection the room asks before each program");
		const saysOnTop = mayDo.getByRole("note");
		await saysOnTop.getByText(OPEN_REACH_ASKED_LINE).waitFor();
		await mayDo.getByText(ALWAYS_ASKS_LINE).waitFor();
		const asked = page.getByRole("alertdialog", { name: RUN_WITHOUT_ASKING_TITLE });
		const writes: string[] = [];
		page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/bash-settings")) writes.push(request.postData() ?? ""); });
		for (const no of ["Cancel", "Escape"]) {
			await chooseRight(mayDo, COMMANDS, FULL_ACCESS);
			await asked.waitFor();
			assert.equal(await asked.locator("p").first().innerText(), RUN_WITHOUT_ASKING_BODY);
			assert.equal(await page.evaluate(() => document.activeElement?.textContent), CANCEL, "the focus starts on Cancel");
			if (no === "Cancel") await asked.getByRole("button", { name: CANCEL }).click();
			else await page.keyboard.press("Escape");
			await asked.waitFor({ state: "detached" });
			assert.deepEqual([writes, await stored()], [[], [false, (await stored())[1]]], `${no} changes nothing`);
		}
		await chooseRight(mayDo, COMMANDS, FULL_ACCESS);
		await asked.getByRole("button", { name: RUN_WITHOUT_ASKING }).click();
		await waitUntil(async () => (await stored())[0] === true, "the question's own button has it work unasked");
		assert.equal(writes.length, 1, `one write, ${JSON.stringify(writes)}`);
		await saysOnTop.getByText(OPEN_REACH_LINE).waitFor();
		await mayDo.getByText(ALWAYS_ASKS_BUT_LINE).waitFor();
		await closeMayDo();
		row("without protection a room works unasked only after its question's own yes, and the list says what commands can do then");
	}
	await page.context().close();

	// ── Windows, where names above the room's folder can be listed: the page says so (the server's answer is made here) ──
	const windows = await (await person.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" })).newPage();
	await windows.route(`**/api/persistent-agents/${roomId}/computer`, async (route) => {
		const answer = await route.fetch();
		await route.fulfill({ response: answer, json: { ...await answer.json() as object, protection: { state: "on" }, internet: "asks", namesSeen: true } });
	});
	// The list reads the protection with the folder.
	await windows.route(`**/api/persistent-agents/${roomId}/workspace-default`, async (route) => {
		const answer = await route.fetch();
		await route.fulfill({ response: answer, json: { ...await answer.json() as object, protection: { state: "on" } } });
	});
	await openAppHome(windows, baseUrl);
	await windows.goto(`${baseUrl}/#/room/${roomId}`);
	await windows.locator("textarea").first().waitFor({ timeout: 30_000 });
	await (await openMayDo(windows)).getByText(OTHER_FILES_NAMES_LINE, { exact: true }).waitFor({ timeout: 15_000 });
	if (shots) await windows.screenshot({ path: path.join(shots, "12-names-on-windows.png") });
	await windows.unrouteAll({ behavior: "ignoreErrors" });
	await windows.context().close();
	row("where the names of other files can be seen, the list of what the room may do says so");
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((each) => /error|warn/i.test(each)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	await shop.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
console.log("room one computer ui smoke passed");
process.exit(0);
