// What a room may do and where it works, as a person changes both: a real room, and
// real commands in the room's protection where this computer has one. The settings
// open from the room's name: Change files, the folders and websites the person
// allowed, taken back with Undo, and Where it works with its download, a failure
// and the way back. While a command runs the Browser has no mark for it, and where
// it covers the chat it says so and leads there; on another device it is the
// browser alone, and nothing but the app's own page reads what ran.
//
// ROOM_COMPUTER_SHOTS=<folder> keeps pictures of each stage, wide and phone width, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import type { RoomComputer } from "../src/room-computer-shapes.js";
import { CHANGE_FILES, OTHER_FILES, PUBLIC_SITES, WHERE_IT_WORKS } from "../src/room-box/card-text.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { chooseRight, openAppHome, openMayDo, openRoomPanel, rightNow } from "./smoke-open-app.js";
import { authedFetch, keptPort, putRunWithoutAsking, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (process.platform === "win32") {
	console.log("room computer ui smoke skipped (its commands are written for bash)");
	process.exit(0);
}
if (!fs.existsSync(chromium.executablePath())) {
	console.log("room computer ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_COMPUTER_SHOTS;
const faults = new Set<string>();

// The runner keeps the box off on Linux; here the real one runs. A home below /tmp is a room no person has.
delete process.env.EXXPERTS_LINUX_BOX;
// The runner's no-flush preload takes only a home in the temp folder, and says so by ending the process.
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");
const tempRoot = fs.mkdtempSync(path.join(process.platform === "linux" ? "/var/tmp" : os.tmpdir(), "exxperts-room-computer-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const folder = path.join(tempHome, "Harbour report");
fs.mkdirSync(folder);

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
const command = (text: string): GatewayCall => ({ name: "bash", arguments: { command: text } });

await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Harbour", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const LOCAL = { "x-exxperts-local-action": "folder-files" };
const room = `${baseUrl}/api/persistent-agents/${roomId}`;
const read = async (headers: Record<string, string> = LOCAL): Promise<{ status: number; body: RoomComputer }> => {
	const answer = await authedFetch(`${room}/computer`, { headers });
	return { status: answer.status, body: await answer.json() as RoomComputer };
};
const put = async (what: string, body: unknown) => {
	const answer = await authedFetch(`${room}/${what}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.equal(answer.status, 200, `${what}: ${await answer.clone().text()}`);
};

const person = await chromium.launch();
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light" })).newPage();
	/** One stage, four pictures: wide and phone width, light and dark. */
	const shot = async (name: string, at?: () => Promise<unknown>) => {
		if (!shots) return;
		await page.mouse.move(0, 0);
		for (const [size, width, height] of [["wide", 1440, 900], ["phone", 390, 844]] as const) {
			await page.setViewportSize({ width, height });
			for (const scheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme: scheme });
				await at?.();
				await page.waitForTimeout(350);
				await page.screenshot({ path: path.join(shots, `${name}-${size}-${scheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
		// A window as narrow as a phone leaves the panel at its narrowest: back to a width a person has.
		const divider = await page.locator(".pane-resizer").count() ? await page.locator(".pane-resizer").boundingBox() : null;
		if (!divider) return;
		await page.mouse.move(divider.x + divider.width / 2, 400);
		await page.mouse.down();
		await page.mouse.move(960, 400, { steps: 4 });
		await page.mouse.up();
	};
	/** The list as it reads where this computer is another, while `during` looks. */
	const mayDoAs = async (differs: Partial<RoomComputer>, during: () => Promise<unknown>) => {
		const reads = /\/computer$/;
		await page.route(reads, async (route) => {
			// The page gives a read up when its tab closes: nobody waits for that answer.
			try {
				const answer = await route.fetch();
				await route.fulfill({ response: answer, json: { ...await answer.json() as RoomComputer, ...differs } });
			} catch { /* given up */ }
		});
		await openMayDo(page);
		await during();
		await closeMayDo();
		await page.unroute(reads);
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.locator("textarea").first().waitFor({ timeout: 30_000 });
	const say = async (words: string) => {
		await page.locator("textarea").first().fill(words);
		await page.locator('button[title="Send"]').first().click();
	};
	const answered = async (words: string) => page.getByText(words, { exact: true }).last().waitFor({ timeout: 60_000 });
	const panel = page.locator(".browser-panel");
	/** What the room may do stands in its settings, a window over the page: closed again before the chat goes on. */
	const place = page.locator(".room-rights");
	const closeMayDo = async () => {
		await page.locator(".settings-dialog .settings-dialog-close").filter({ visible: true }).click();
		await page.locator(".settings-dialog").waitFor({ state: "detached", timeout: 10_000 });
	};
	/** A row of the list, by its name. */
	const reaches = (name: string) => place.locator(".list-row").filter({ has: page.locator(".list-row-title", { hasText: name }) });

	await put("workspace-default", { root: folder, workspaceAccessMode: "localFiles", bashEnabled: true });
	assert.ok((await putRunWithoutAsking(`${room}/bash-settings`, true)).ok);
	await page.reload();
	const guarded = (await read()).body.protection.state === "on";

	// ── The folder, and what stands without protection ──
	await openMayDo(page);
	assert.equal(await place.getByText("Harbour report").count(), 0, "the folder stands under the message box alone");
	await reaches(PUBLIC_SITES).getByText("Yes", { exact: true }).waitFor();
	assert.equal(await place.getByRole("note").count(), guarded ? 0 : 1, "a computer that can't protect says it once, over the list");
	assert.equal(await reaches(OTHER_FILES).count(), guarded ? 1 : 0, "and there is a choice only where there is something to choose");
	await shot("1-what-it-may-do");
	await closeMayDo();
	row(`the list says how commands stand, here ${guarded ? "in the room's protection" : "without protection"}`);

	// ── Where the room works, seen and chosen in one row (the download is played: room-linux-machine-smoke makes a real one) ──
	const held = { commands: "on", protection: { state: "on" } } as const;
	const says = (title: string, second: string) => place.locator(".list-row").filter({ hasText: title }).getByText(second, { exact: true }).waitFor();
	const window_ = page.getByRole("dialog", { name: "Where Harbour works" });
	/** A press on one of its buttons. Under another window no pointer reaches it: that is a fault, said at the end, and the keyboard goes on so the rest is still tried. */
	const pressIn = async (name: string) => {
		const button = window_.getByRole("button", { name });
		await button.waitFor();
		const onTop = await button.evaluate((el) => { const at = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)); });
		if (onTop) return button.click();
		faults.add(`"Where Harbour works" opens under the room's settings: no pointer reaches its buttons`);
		await button.press("Enter");
	};
	const offered = { ...held, on: "mac", linux: { is: "offered", downloadBytes: 102e6 } } as const;
	await mayDoAs({ ...held, on: "windows", linux: undefined }, async () => {
		await reaches(CHANGE_FILES).waitFor();
		// The tab shows what it read last until it has read again.
		await waitUntil(async () => (await place.getByText(WHERE_IT_WORKS).count()) === 0, "no row where there is nothing to choose");
	});
	await mayDoAs(offered, async () => {
		await shot("14-where-it-works");
		// Looking and leaving changes nothing: with Cancel and with Escape.
		const told: string[] = [];
		let answer: Partial<RoomComputer> | null = { linux: { is: "getting", have: 38e6, downloadBytes: 102e6 } };
		await page.route("**/computer/linux", async (route) => {
			const wants = (route.request().postDataJSON() as { do: string }).do;
			await route.fulfill(answer ? { json: { ...(await read()).body, ...held, on: "mac", ...answer } } : { status: 409, json: { error: "no", code: "active_turn_in_flight" } });
			told.push(wants);
		});
		const open = () => place.getByRole("button", { name: /^Where it works: / }).click();
		await open();
		// Where it works now is marked, nothing is chosen beforehand, and what stays the same stands under both.
		assert.match(await window_.locator("[data-now]").innerText(), /^On your Mac\n[^]*\nNow$/);
		assert.equal(await window_.getByRole("radio").count(), 0);
		await window_.getByText("102 MB to download, once.", { exact: false }).waitFor();
		await window_.getByText("Either way, its files stay in its folder on your Mac.", { exact: false }).waitFor();
		await window_.getByText("The room asks when a job needs its own computer.", { exact: false }).waitFor();
		// Taking pictures ends with a press beside the window, which closes it.
		await shot("15-choose");
		if (!await window_.isVisible()) await open();
		await pressIn("Cancel");
		await open();
		await page.keyboard.press("Escape");
		await window_.waitFor({ state: "detached" });
		assert.deepEqual(told, []);
		answer = null;
		await open();
		await pressIn("Give it its own computer");
		await place.getByRole("alert").getByText("Change this when the room finishes answering.").waitFor();
		answer = { linux: { is: "getting", have: 38e6, downloadBytes: 102e6 } };
		await open();
		await pressIn("Give it its own computer");
		await waitUntil(() => told.length === 2, "it is asked for");
		assert.deepEqual(told, ["own", "own"]);
		await page.unroute("**/computer/linux");
	});
	await mayDoAs({ ...held, on: "mac", linux: { is: "getting", have: 38e6, downloadBytes: 102e6 } }, async () => {
		await says("Getting its own small computer", "38 of 102 MB. Until then it works on your Mac.");
		await place.getByRole("button", { name: "Stop" }).waitFor();
		await shot("16-getting");
	});
	await mayDoAs({ ...held, on: "mac", linux: { is: "setting-up" } }, () => says("Setting up its own small computer", "This takes a minute or two, once. Until then it works on your Mac."));
	await mayDoAs({ ...held, on: "mac", linux: { is: "failed", why: "offline" } }, async () => {
		await says("On your Mac", "The download stopped, because this computer isn't online or a site didn't answer. Trying again goes on where it stopped.");
		await place.getByRole("button", { name: "Try again" }).waitFor();
		await shot("17-failed");
	});
	await mayDoAs({ ...held, internet: "asks", on: "mac", linux: { is: "used" } }, async () => {
		await says("Where it works", "Its own computer");
		await shot("18-its-own");
		// Going back takes what the room installed: the same window says it, and Cancel changes nothing.
		const change = place.getByRole("button", { name: /^Where it works: / });
		await change.click();
		await window_.getByText("Moving back removes the small computer and the programs in it.").waitFor();
		assert.match(await window_.locator("[data-now]").innerText(), /^In its own small computer/);
		await shot("19-back");
		if (!await window_.isVisible()) await change.click();
		await pressIn("Cancel");
		const told: string[] = [];
		await page.route("**/computer/linux", async (route) => {
			const wants = (route.request().postDataJSON() as { do: string }).do;
			await route.fulfill({ json: { ...(await read()).body, ...offered } });
			told.push(wants);
		});
		await change.click();
		await pressIn("Work on your Mac");
		await waitUntil(() => told.length === 1, "the way back is asked for");
		assert.deepEqual(told, ["back"]);
		await page.unroute("**/computer/linux");
	});
	await mayDoAs({ ...held, on: "mac", linux: { is: "not-here", why: "This room's folder holds a project." } }, () => says("On your Mac", "This room's folder holds a project."));
	await mayDoAs({ ...held, on: "mac", linux: { is: "cannot", why: "This room's folder holds a project." } }, async () => {
		// The row of the reading before says why, too, and its press asks for the way back: the new row must stand first.
		await waitUntil(async () => (await place.getByText("This room's folder holds a project.").count()) === 0, "the row was read again");
		await place.getByRole("button", { name: /^Where it works: / }).click();
		await window_.getByText("This room's folder holds a project.").waitFor();
		assert.equal(await window_.getByRole("button", { name: "Give it its own computer" }).count(), 0);
		await page.keyboard.press("Escape");
	});
	row("where the room works stands in one row, and is chosen there: the download, a failure, the way back, and no choice where there is none");

	// ── What it may do, changed in its row ──
	const mayDo = await openMayDo(page);
	const own = CHANGE_FILES;
	await chooseRight(mayDo, own, "No");
	await reaches(own).getByText("No", { exact: true }).waitFor({ timeout: 10_000 });
	await waitUntil(async () => !((await read()).body.folder as { canChange: boolean }).canChange, "it can only read");
	await shot("20-may-do");
	await chooseRight(mayDo, own, "Yes");
	await waitUntil(async () => ((await read()).body.folder as { canChange: boolean }).canChange, "it is back on");
	await waitUntil(async () => await rightNow(mayDo, own) === "Yes", "the row says so");
	await closeMayDo();
	row("what the room may do is changed in its row, which says it at once");
	// ── What the person allowed stands there, and is taken back there ──
	const list = await import("../src/room-box/also-allowed.js");
	list.addAlsoAllowedSite(roomId, "harbour.example", 443);
	list.addAlsoAllowedSite(roomId, "tides.example", 443);
	const rights = await openMayDo(page);
	const tides = reaches("tides.example");
	await tides.waitFor({ timeout: 15_000 });
	await tides.scrollIntoViewIfNeeded();
	const toAllowed = () => rights.locator(".list-row").last().scrollIntoViewIfNeeded();
	await shot("12-what-its-allowed", toAllowed);
	const stop = () => chooseRight(rights, "tides.example", "Stop allowing");
	await stop();
	const undo = rights.getByRole("button", { name: "Undo: allow tides.example again" });
	await undo.waitFor({ timeout: 10_000 });
	assert.deepEqual(list.readAlsoAllowed(roomId).sites, [{ host: "harbour.example", port: 443 }], "gone from the room's own list, so it asks again");
	await waitUntil(() => undo.evaluate((each) => each === document.activeElement), "the keyboard goes on from Undo");
	await shot("13-one-taken-back", toAllowed);
	await page.keyboard.press("Enter");
	await waitUntil(() => tides.locator("button.list-row-words").evaluate((each) => each === document.activeElement).catch(() => false), "and back on its row");
	assert.deepEqual(list.readAlsoAllowed(roomId).sites.map((site) => site.host), ["harbour.example", "tides.example"], "in its old place");
	// A change that isn't saved says so, and the row stays.
	await page.route("**/also-allowed/remove", (route) => route.fulfill({ status: 500, json: { error: "no" } }));
	await stop();
	await tides.getByRole("alert").getByText("Couldn't save this change. Try again.").waitFor();
	await page.unroute("**/also-allowed/remove");
	assert.equal(list.readAlsoAllowed(roomId).sites.length, 2);
	await closeMayDo();
	row("each folder and website the person allowed has a row, is taken back there with Undo, and says when that failed");


	// ── A command runs: not in the browser, so it has no mark, and where it covers the chat it says so ──
	gateway.legs.push([command("echo Counting berths; while [ ! -e .go ]; do sleep 0.1; done; rm .go")]);
	gateway.words.push("There are twelve berths.");
	await openRoomPanel(page, "Files");
	await say("Count the berths");
	await waitUntil(async () => (await read()).body.runs[0]?.outcome === "running", "the command runs", 40_000);
	assert.deepEqual((await read()).body.runs[0].held, guarded ? "room" : "nothing");
	assert.equal(await page.locator(".panel-tab-runs").count(), 0, "the Browser is marked for a command");
	await openRoomPanel(page, "Browser");
	const tells = panel.getByRole("status").filter({ hasText: "The room runs a command" });
	assert.equal(await tells.count(), 0, "beside the chat the command stands there, so it isn't said twice");
	const wide = page.viewportSize()!;
	await page.setViewportSize({ width: 700, height: 900 });
	await tells.waitFor({ timeout: 30_000 });
	await shot("9-runs-over-the-chat");
	await page.setViewportSize({ width: 700, height: 900 });
	await tells.getByRole("button", { name: "Show me" }).click();
	await panel.waitFor({ state: "hidden", timeout: 10_000 });
	await page.setViewportSize(wide);
	fs.writeFileSync(path.join(folder, ".go"), "");
	await answered("There are twelve berths.");
	assert.equal((await read()).body.runs[0].outcome, "done");
	row("a command marks no tab, and a Browser that covers the chat says that one runs and leads there");

	// ── Only the app's own page at the computer ──
	assert.equal((await read({})).status, 403, "a request that isn't the page's own");
	assert.equal((await read({ ...LOCAL, origin: "https://example.org" })).status, 403, "another site's page");
	const away = await (await person.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
	await away.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
	await page.context().close();
	await openAppHome(away, baseUrl);
	await away.evaluate(() => localStorage.setItem("exxperts.room-panel-tab", "computer"));
	await away.goto(`${baseUrl}/#/room/${roomId}`);
	await away.reload();
	await openRoomPanel(away, "Files");
	await openRoomPanel(away, "Browser");
	await away.locator(".browser-panel :is(.browser-bar, .browser-start)").first().waitFor({ timeout: 15_000 });
	row("on another device the Browser is there alone, and nothing but the app's own page is answered");
	assert.deepEqual([...faults], []);
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => /error|warn|record/i.test(line)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
console.log("room computer ui smoke passed");
