// What a person's press does on the settings pages, and what they read when it
// fails. AI setup: a refused sign-in says why, a sign-in under way can be
// cancelled, and a key saved without its check says so. Web search and Remote
// access say why a save failed; profiles that could not be read offer Try
// again. A device's Remove, a profile's Delete and the data folder's Move ask
// first, and Cancel leaves things as they are. A room's new name is saved, and
// a name another room has is refused in words. A task's switch turns it off and
// on, and takes no press while the task's window is open. A task's Memory switch
// says what it does, and with the room's Memory off shows off and takes no press.
// Delete room's question starts on Cancel.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeBrowser } from "./smoke-close-context.js";
import { pairDevice } from "./smoke-pairing.js";
import { waitEvery } from "./smoke-wait.js";
import { asSharedServer, assert, closeWindow, desktop, goToPage, lookPages, same, type Window } from "./settings-look-smoke-parts.js";
import { REMOVE_PHONE_LINE } from "../../web-ui/src/remote-client-context.js";
import { TASK_LEARNING_LABEL, TASK_LEARNING_ROOM_OFF_LABEL } from "../../web-ui/src/components/scheduled-tasks.js";

const waitUntil = waitEvery(50, 10_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings page steps ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-page-steps-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const newDataFolder = path.join(tempRoot, "new data folder");
for (const dir of [agentsRoot, agentDir, newDataFolder]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// A provider whose key is not saved yet; its models are never called.
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { synthetic: { name: "Synthetic", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "room-model", name: "Room Model", input: ["text"], contextWindow: 128000, maxTokens: 16384 }] } } }));
fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-synthetic", providerId: "synthetic", label: "Synthetic", roomModels: ["room-model"], learnModel: "room-model", reviewMemoryModel: "room-model" }] }));

const ROOM = "Client offers";
const OTHER_ROOM = "Board papers";
const NEW_NAME = "Client offers 2026";
const PROFILE = "client-demo";
const DEVICE = "Alex's phone";
const TASK = "Weekly summary";
const { openPage, openWindow } = lookPages({ baseUrl, room: ROOM });

async function api(method: "GET" | "POST" | "PUT", route: string, body?: unknown): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await answer.text();
	assert(answer.ok, `${method} ${route}: ${answer.status} ${text}`);
	return JSON.parse(text);
}

let roomId = "";
/** The writes the open page has sent, by path. */
let sent: string[] = [];

/** Answers the page's requests to `route` with a failure in these words. */
const refuse = async (page: Page, method: string, route: string, words: string): Promise<void> => void await page.route(`**${route}`, (one) => one.request().method() === method ? one.fulfill({ status: 500, json: { error: words } }) : one.fallback());
const saysWhy = (pane: Locator, words: string) => pane.getByRole("alert").filter({ hasText: words }).waitFor();

// --- Settings --------------------------------------------------------------------

async function aiSetup(page: Page, pane: Locator): Promise<void> {
	const row = pane.locator('[data-provider-id="openai-codex"]');
	const signIn = row.getByRole("button", { name: "Sign in", exact: true });
	await refuse(page, "POST", "/api/auth/login", "The sign-in could not start.");
	await signIn.click();
	await saysWhy(pane, "The sign-in could not start.");
	await page.unroute("**/api/auth/login");

	// A sign-in under way, answered here: nothing signs in anywhere.
	await page.evaluate(() => { window.open = () => null; });
	await page.route("**/api/auth/login", (route) => route.fulfill({ json: { url: "about:blank" } }));
	await page.route("**/api/auth/login/status", (route) => route.fulfill({ json: { pending: true } }));
	await signIn.click();
	await row.getByRole("button", { name: "Cancel", exact: true }).click();
	await signIn.waitFor();
	assert(sent.includes("/api/auth/login/cancel"), "Cancel stops the sign-in at the server");

	const notice = "Saved. Its service didn't answer, so the key isn't checked yet.";
	await page.route("**/api/auth/api-key", (route) => route.fulfill({ json: { ok: true, notice } }));
	const keyRow = pane.locator('[data-provider-id="synthetic"]');
	await keyRow.getByRole("button", { name: "Add key", exact: true }).click();
	await keyRow.locator("input").fill("synthetic-test-key");
	await keyRow.getByRole("button", { name: "Save key", exact: true }).click();
	await pane.getByRole("status").filter({ hasText: notice }).waitFor();
}

async function webSearch(page: Page, pane: Locator): Promise<void> {
	await refuse(page, "PUT", "/api/settings/web-search", "The settings file could not be written.");
	await pane.getByRole("radio", { name: /^Off/ }).click({ force: true });
	await saysWhy(pane, "The settings file could not be written.");
	same(await pane.getByRole("radio", { name: /^The AI's own/ }).isChecked(), true, "the saved search is still the one chosen");
}

async function remoteAccess(page: Page, pane: Locator): Promise<void> {
	await refuse(page, "POST", "/api/remote/rooms/exposure", "The room could not be changed.");
	// The rooms the phone shows are under Choose, one switch each.
	await pane.getByRole("button", { name: "Choose", exact: true }).click();
	await pane.locator(".remote-room-row input[type=checkbox]").first().click();
	await saysWhy(pane, "The room could not be changed.");

	const paired = async () => ((await api("GET", "/api/remote/devices")).devices as Array<{ name: string }>).some((device) => device.name === DEVICE);
	const row = pane.locator(".remote-device-row").filter({ hasText: DEVICE }), unsaved = row.getByText("Viewing only, but not saved yet. Press Viewing only once more.");
	// As on a full disk: the choice holds, isn't saved, and the same button once more saves it.
	let full = true;
	await page.route("**/api/remote/devices/capability", (one) => (full ? one.fulfill({ status: 507, json: { error: "This couldn't be saved." } }) : one.fallback()));
	await page.route("**/api/remote/devices", async (one) => {
		const answer = await one.fetch(), { devices } = await answer.json() as { devices: Array<{ name: string }> };
		await one.fulfill({ response: answer, json: { devices: devices.map((device) => (full && device.name === DEVICE ? { ...device, capability: "read-only", unsaved: true } : device)) } });
	});
	await row.getByRole("button", { name: "Viewing only", exact: true }).click();
	await saysWhy(pane, "This couldn't be saved.");
	await unsaved.waitFor();
	full = false;
	await row.getByRole("button", { name: "Viewing only", exact: true }).click();
	await unsaved.waitFor({ state: "detached" });
	same(((await api("GET", "/api/remote/devices")).devices as Array<{ name: string; capability: string }>).find((device) => device.name === DEVICE)?.capability, "read-only", "Viewing only pressed once more is saved");
	const remove = row.getByRole("button", { name: "Remove", exact: true });
	const question = page.locator(".confirm-dialog-backdrop");
	await remove.click();
	// The question says what Remove will do: until it is pressed, the phone keeps its access.
	same((await question.locator(".maintain-confirm-card").innerText()).includes(REMOVE_PHONE_LINE), true, "Remove's question says the phone is signed out only once removed");
	// Nor does it promise more than Remove can do: what the phone holds stays on it, and what it began goes on.
	same(/already on it stay there, and work it began may still finish/.test(REMOVE_PHONE_LINE), true, "Remove's question says what removing can't take back");
	await question.getByRole("button", { name: "Cancel", exact: true }).click();
	await question.waitFor({ state: "detached" });
	same(await paired(), true, "Remove asked and Cancel pressed: the device is still paired");
	await remove.click();
	await question.getByRole("button", { name: "Remove", exact: true }).click();
	await waitUntil(async () => !(await paired()), "Remove confirmed removes the device");
}

async function profiles(page: Page, pane: Locator): Promise<void> {
	// Their first read failed (ROWS).
	await saysWhy(pane, "The profiles could not be read.");
	await page.unroute("**/api/settings/state-profile");
	await pane.getByRole("button", { name: "Try again", exact: true }).click();

	const folder = path.join(tempHome, `.exxperts-${PROFILE}`);
	// A profile's Delete is in its ··· menu.
	const remove = async () => {
		await pane.getByRole("button", { name: `More for ${PROFILE}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
	};
	const question = page.locator(".confirm-dialog-backdrop");
	await remove();
	await question.getByRole("button", { name: "Cancel", exact: true }).click();
	await question.waitFor({ state: "detached" });
	same(fs.existsSync(folder), true, "Delete asked and Cancel pressed: the profile's folder is still there");
	await remove();
	await question.getByRole("button", { name: "Delete profile", exact: true }).click();
	await waitUntil(() => !fs.existsSync(folder), "Delete confirmed deletes the profile");

	// A folder picked, without the computer's own window for it.
	await page.route("**/api/system/choose-folder", (route) => route.fulfill({ json: { supported: true, cancelled: false, path: newDataFolder } }));
	await pane.getByRole("button", { name: "Move", exact: true }).click();
	await question.filter({ hasText: newDataFolder }).waitFor();
	await question.getByRole("button", { name: "Cancel", exact: true }).click();
	await question.waitFor({ state: "detached" });
	assert(!sent.includes("/api/settings/state-home/apply"), "Move asked and Cancel pressed: nothing moves");
}

// --- A room's settings -------------------------------------------------------------

async function task(page: Page, pane: Locator): Promise<void> {
	const enabled = async () => (await api("GET", `/api/persistent-agents/${roomId}/schedules`)).jobs[0].enabled as boolean;
	const toggle = pane.getByRole("switch", { name: TASK, exact: true });
	await toggle.click();
	await waitUntil(async () => !(await enabled()), "the switch turns the task off");
	await toggle.click();
	await waitUntil(enabled, "the switch turns the task on again");
	// The window holds the task as it was, so a press on the switch behind it would leave the two apart.
	await pane.locator(".room-task-open").filter({ hasText: TASK }).click();
	const taskWindow = page.getByRole("dialog", { name: "Edit task", exact: true });
	await taskWindow.waitFor();
	same(await pressable(toggle), false, "the switch takes a press while the task's window is open");
	await taskWindow.getByRole("button", { name: "Cancel", exact: true }).click();
	await taskWindow.waitFor({ state: "detached" });
	same(await pressable(toggle), true, "the switch takes a press once the task's window is closed");
}

/** On the page Scheduled, where a task's window opens as it does everywhere. */
async function taskMemory(page: Page): Promise<void> {
	await closeWindow(page);
	await page.evaluate(() => { location.hash = "#/scheduled"; });
	const setRoomMemory = (on: boolean) => api("PUT", `/api/persistent-agents/${roomId}/memory-switch`, { on });
	const openTask = async (): Promise<Locator> => {
		await page.locator(".task-row button.list-row-words").filter({ hasText: TASK }).click();
		const taskWindow = page.getByRole("dialog", { name: "Edit task", exact: true });
		await taskWindow.waitFor();
		return taskWindow;
	};
	const close = async (taskWindow: Locator) => {
		await taskWindow.getByRole("button", { name: "Cancel", exact: true }).click();
		await taskWindow.waitFor({ state: "detached" });
	};
	await setRoomMemory(true);
	let taskWindow = await openTask();
	let memory = taskWindow.getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true });
	const row = taskWindow.locator(".sched-switches label").filter({ has: page.getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true }) });
	await row.getByText(TASK_LEARNING_LABEL, { exact: true }).waitFor();
	same(await memory.isChecked() && await memory.isEnabled(), true, "with the room's Memory on, the task's switch is on and takes a press");
	same(await taskWindow.locator(".sched-switches p").count(), 0, "the Learning row is one line, with no text under it");
	await memory.click();
	same(await memory.isChecked(), false, "a press turns it off");
	same(await row.innerText(), TASK_LEARNING_LABEL, "switched off, the row keeps its label");
	await close(taskWindow);
	await setRoomMemory(false);
	try {
		taskWindow = await openTask();
		memory = taskWindow.getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true });
		await taskWindow.locator(".sched-switches label").filter({ has: page.getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true }) }).getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }).waitFor();
		same(await memory.getAttribute("aria-describedby") === await taskWindow.getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }).getAttribute("id"), true, "the room's Learning off describes the switch");
		same(await memory.isChecked(), false, "with the room's Memory off, the task's switch shows off");
		same(await memory.isDisabled(), true, "and takes no press");
		await close(taskWindow);
		same((await api("GET", `/api/persistent-agents/${roomId}/schedules`)).jobs[0].memoryOff === true, false, "the task keeps its own switch as saved");
	} finally {
		await setRoomMemory(true);
	}
	await openWindow(page, "room");
}

/** Whether a press at the middle of `control` lands on it, rather than on something drawn over it. */
const pressable = (control: Locator): Promise<boolean> => control.evaluate((element) => {
	const box = element.getBoundingClientRect();
	const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
	return top !== null && (top === element || element.contains(top));
});

async function deleteRoom(page: Page, pane: Locator): Promise<void> {
	await pane.getByRole("button", { name: "Delete", exact: true }).click();
	const question = page.locator(".confirm-dialog-backdrop");
	await question.waitFor();
	same(await page.evaluate(() => document.activeElement?.textContent), "Cancel", "where the keyboard is in Delete room's question");
	await page.keyboard.press("Enter");
	await question.waitFor({ state: "detached" });
	same(fs.existsSync(path.join(agentsRoot, roomId, "agent.json")), true, "Enter on the question keeps the room");
}

async function roomName(page: Page): Promise<void> {
	const savedName = () => JSON.parse(fs.readFileSync(path.join(agentsRoot, roomId, "agent.json"), "utf8")).displayName as string;
	const field = page.getByRole("textbox", { name: "Room name", exact: true });
	const save = page.getByRole("button", { name: "Save", exact: true });
	await page.getByRole("button", { name: "Rename room", exact: true }).click();
	await field.fill(OTHER_ROOM);
	await save.click();
	await page.locator(".settings-dialog").getByText(`A room named ${OTHER_ROOM} already exists`).waitFor();
	same(savedName(), ROOM, "a name another room has is not saved");
	// Only the lines written with the room name it: they change with it, and nothing asks a second time.
	await field.fill(NEW_NAME);
	await save.click();
	await page.locator("#room-settings-title").filter({ hasText: NEW_NAME }).waitFor();
	same(savedName(), NEW_NAME, "the new name, saved");
}

// Only a shared server keeps a room's tasks in its settings.
const shared = async (page: Page): Promise<void> => { await asSharedServer(page); await page.reload(); };
const afresh = async (page: Page): Promise<void> => { await page.unrouteAll({ behavior: "ignoreErrors" }); await page.reload(); };
const ROWS: Array<{ name: string; which: Window; label: string; check: (page: Page, pane: Locator) => Promise<void>; before?: (page: Page) => Promise<void> }> = [
	{ name: "a refused sign-in and an unchecked key say so, and a sign-in under way can be cancelled", which: "settings", label: "AI setup", check: aiSetup },
	{ name: "a failed save on Web search is said", which: "settings", label: "Web search", check: webSearch },
	{ name: "a failed save on Remote access is said, and a device's Remove asks first", which: "settings", label: "Remote access", check: remoteAccess },
	{ name: "unreadable profiles offer Try again, and a profile's Delete and the data folder's Move ask first", which: "settings", label: "Profiles", check: profiles, before: (page) => refuse(page, "GET", "/api/settings/state-profile", "The profiles could not be read.") },
	{ name: "a task's switch turns it off and on, and takes no press while its window is open", which: "room", label: "Scheduled", check: task, before: shared },
	{ name: "a task's Memory switch says what it does, and with the room's Memory off shows off and takes no press", which: "room", label: "General", check: taskMemory, before: afresh },
	{ name: "Delete room's question starts on Cancel", which: "room", label: "Archive or delete", check: deleteRoom },
	// Last: the room's card has its new name afterwards.
	{ name: "a name another room has is refused in words, and a new name is saved", which: "room", label: "Model", check: roomName },
];

let server: ChildProcessWithoutNullStreams | null = null;
try {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, {
			PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
			// A profile's folder is made in the home these name, ahead of HOME.
			EXXPERTS_REAL_HOME: tempHome, EXXPERTS_LOGIN_HOME: tempHome,
			// A device pairs without a tunnel and no certificate is asked for; Move is offered as under the launcher.
			EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_REMOTE_TEST_TLS_DIR: path.join(tempRoot, "no certificate"),
			EXXPERTS_SWITCH_SUPERVISED: "1", EXXPERTS_HOME_MOVE_SUPERVISED: "1",
		}) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	});
	await waitForServer(server, baseUrl, { tries: 100 });
	const newRoom = async (displayName: string): Promise<string> => (await api("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
	await newRoom(OTHER_ROOM);
	roomId = await newRoom(ROOM);
	await api("POST", `/api/persistent-agents/${roomId}/schedules`, { name: TASK, type: "cron", schedule: "0 0 9 * * 1", prompt: "Write the weekly summary.", enabled: true });
	await api("POST", "/api/settings/state-profile/create", { name: PROFILE });
	await api("POST", "/api/remote/enable");
	await pairDevice(port, DEVICE);

	const browser = await chromium.launch();
	try {
		const open = async (): Promise<Page> => {
			const page = await openPage(browser, desktop());
			page.setDefaultTimeout(8_000);
			sent = [];
			page.on("request", (request) => { if (request.method() !== "GET") sent.push(new URL(request.url()).pathname); });
			return page;
		};
		// Each row runs on its own, and the smoke fails at the end with every row that failed.
		const failed: string[] = [];
		let page = await open();
		for (const { name, which, label, check, before } of ROWS) {
			try {
				await before?.(page);
				await openWindow(page, which);
				await goToPage(page, label);
				await check(page, page.locator(".settings-dialog-pane").filter({ visible: true }).first());
				await closeWindow(page);
				console.log(`  ok  ${name}`);
			} catch (error) {
				failed.push(`${label}: ${(error as Error).message.split("\n").filter((line, i) => i === 0 || /waiting for/.test(line)).slice(0, 2).join(" ")}`);
				console.log(`  FAIL ${failed.at(-1)}`);
				await page.context().close();
				page = await open();
			}
		}
		assert(failed.length === 0, `${failed.length} rows failed:\n${failed.join("\n")}`);
	} finally {
		await closeBrowser(browser);
	}
	console.log("settings page steps ui smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
