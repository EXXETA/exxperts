// A room whose saved folder is gone from this computer says so above the
// composer, with the folder's name and one button, Choose folder, that opens
// the computer's folder window. The line has no Dismiss; it leaves by itself,
// without a reload, once the folder is back (on returning to the page) or
// another folder is chosen there; a re-check that fails keeps it. A folder
// that goes while its room is open is said on returning to the page. A room
// that never had a folder says nothing until a task needs one; then a line at
// the end of the chat has one button, Choose folder, which opens the computer's
// window and sets the room's own folder: a closed window leaves the line, a
// folder takes it away. A room whose folder exists shows neither. Offline: a
// synthetic model. Throwaway HOME.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page, type Route } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, type AuthedFetchInit } from "./smoke-server-process.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { NEEDS_FOLDER_LINE } from "../../web-ui/src/workspace-nudge.js";
import { createHash } from "node:crypto";
import { CHANGEABLE_AT_COMPUTER, CHOOSE_FOLDER, FOLDER_CHOOSE_FAILED, FOLDER_PICK_REFUSED, folderRefusedLine, LOCATION, ROOM_FOLDER_REFUSED_LINE } from "../src/room-box/card-text.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room folder gone line smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const goneLine = (name: string) => `${name} was not found on this computer. Until you choose it again, or another folder, the room can’t open or save files.`;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-gone-line-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const projects = path.join(tempHome, "Projects");
const hereFolder = path.join(projects, "still-here");
const goneFolder = path.join(projects, "Quarterly Reports");
const movedFolder = path.join(projects, "moved-away");
const newFolder = path.join(projects, "new-home");
const toolsFolder = path.join(projects, "tools");
// Folders no room may have as its own, by the Also allowed list's rule: home, inside ~/Library, a folder other programs run from, another tool's connector folder, a folder holding a closed place (~/.config holds ~/.config/gh).
const refusedFolders = [tempHome, path.join(tempHome, "Library", "Notes"), path.join(tempHome, ".local", "bin"), path.join(tempHome, ".cursor"), path.join(tempHome, ".config")];
for (const dir of [toolsFolder, ...refusedFolders]) fs.mkdirSync(dir, { recursive: true });
const firstFolder = path.join(projects, "first-home");
for (const dir of [hereFolder, goneFolder, movedFolder, newFolder, firstFolder]) fs.mkdirSync(dir, { recursive: true });

// The rooms without a folder are asked for something in one, and say they have none.
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);

const waitUntil = waitEvery(150, 15_000);

async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createRoom(displayName: string, folder?: string): Promise<string> {
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `${displayName} is created, got ${created.status}`);
	const agentId = String(created.body?.agent?.id ?? "");
	if (folder) {
		const saved = await api(`/api/persistent-agents/${encodeURIComponent(agentId)}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		assert(saved.status === 200, `${displayName}'s folder is saved, got ${saved.status} ${JSON.stringify(saved.body)}`);
	}
	return agentId;
}

// Enters a room from Home and waits until the page has its folder answer, so
// "no line" is read after the page could have shown one.
async function enterRoom(page: Page, roomName: string, agentId: string): Promise<void> {
	await page.evaluate(() => { window.location.hash = "#/rooms"; });
	const card = page.locator(".persistent-agent-card").filter({ hasText: roomName });
	await card.waitFor({ timeout: 10_000 }).catch(async () => { throw new Error(`no ${roomName} on All rooms: ${page.url()}, ${JSON.stringify((await page.locator("main").first().innerText().catch(() => "")).slice(0, 300))}`); });
	const answered = page.waitForResponse((response) => response.request().method() === "GET" && response.url().endsWith(`/api/persistent-agents/${encodeURIComponent(agentId)}/workspace-default`), { timeout: 15_000 });
	await card.getByRole("link").click();
	await (await answered).finished();
	// Its still picture has the line too, with no button in it.
	await page.waitForFunction(() => !document.querySelector(".room-frame"));
	await settled(page);
}

// The page has applied an answer it has fully read: React renders it within the next frames.
async function settled(page: Page): Promise<void> {
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

// A task that needs a folder, in a room that has none.
async function askForFiles(page: Page): Promise<void> {
	gateway.words.push("I can't look there: this room has no folder.");
	await page.locator(".composer textarea").first().fill("What is in my Downloads folder?");
	await sendFromBox(page);
	await page.locator(".chat-needs[role=note]").waitFor({ timeout: 20_000 });
}

/** The list stands in the room's settings, a window over the chat: closed, the chat is there again. */
async function closeList(page: Page): Promise<void> {
	await page.locator(".settings-dialog .settings-dialog-close").filter({ visible: true }).click();
	await page.locator(".settings-dialog").waitFor({ state: "detached", timeout: 10_000 });
}

/** The list What it may do, with the box where a folder's path is typed. */
async function pathTypedIn(page: Page, name: string) {
	const list = page.getByRole("group", { name: `What ${name} may do`, exact: true });
	await list.getByRole("textbox", { name: LOCATION }).waitFor({ timeout: 10_000 });
	return list;
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
try {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);

	const emptyDesk = await createRoom("Empty Desk");
	const hereDesk = await createRoom("Here Desk", hereFolder);
	const goneDesk = await createRoom("Gone Desk", goneFolder);
	const movedDesk = await createRoom("Moved Desk", movedFolder);
	const refusedDesk = await createRoom("Refused Desk", toolsFolder);
	// The pick: each refused folder is turned down before anything is saved; the room keeps its own.
	for (const folder of refusedFolders) {
		const saved = await api(`/api/persistent-agents/${encodeURIComponent(refusedDesk)}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		assert(saved.status === 400, `${folder} is refused at the pick, got ${saved.status} ${JSON.stringify(saved.body)}`);
		const kept = await api(`/api/persistent-agents/${encodeURIComponent(refusedDesk)}/workspace-default`);
		assert(fs.realpathSync(String(kept.body?.policy?.roots?.[0]?.path ?? "")) === fs.realpathSync(toolsFolder) && kept.body?.folderRefused === false, `the room keeps its folder after ${folder} is refused, got ${JSON.stringify(kept.body?.policy?.roots)}`);
	}
	// The same reason on Windows: its own places name no ~/.local/bin, unlike ~/.cursor below.
	const homeOnly = (await api(`/api/persistent-agents/${encodeURIComponent(refusedDesk)}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: path.join(tempHome, ".local", "bin"), workspaceAccessMode: "localFiles" }) })).body;
	assert(homeOnly?.code === "folder_refused" && homeOnly?.error === folderRefusedLine({ reason: "programs" }, "", ""), `a program folder is refused with its reason, got ${JSON.stringify(homeOnly)}`);
	console.log("  ok  the pick refuses home, ~/Library, ~/.local/bin, ~/.cursor and ~/.config, and the room keeps its folder");
	// A stored room on one, as an older room's folder was saved before the rule: the file names ~/.local/bin, its hash matching.
	const storedFile = path.join(agentsRoot, refusedDesk, "runtime", "workspace-default.json");
	const stored = JSON.parse(fs.readFileSync(storedFile, "utf8"));
	const programs = fs.realpathSync(path.join(tempHome, ".local", "bin"));
	stored.roots[0] = { ...stored.roots[0], path: programs, realpath: programs, basename: "bin", displayLabel: "bin", pathHash: { algorithm: "sha256", value: createHash("sha256").update(programs, "utf-8").digest("hex") } };
	fs.writeFileSync(storedFile, JSON.stringify(stored, null, 2));
	assert((await api(`/api/persistent-agents/${encodeURIComponent(refusedDesk)}/workspace-default`)).body?.folderRefused === true, "a stored room on ~/.local/bin reads as refused");
	fs.rmSync(goneFolder, { recursive: true, force: true });
	fs.rmSync(movedFolder, { recursive: true, force: true });

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		const hint = page.locator(":is(.room-workspace-nudge, .chat-needs)[role=note]");
		const hintText = hint.locator(".room-workspace-nudge-text, > span");
		// A button's name: the cross's is its label, the others' their words.
		const hintButtons = () => hint.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent));

		// A room that never had a folder says nothing of one, until a task needs it: then the line, with Choose folder alone.
		await enterRoom(page, "Empty Desk", emptyDesk);
		assert(await hint.count() === 0, "a room without a folder says nothing before a task needs one");
		await askForFiles(page);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE, `a room without a folder shows the no-folder line, got ${await hintText.textContent()}`);
		assert(JSON.stringify(await hintButtons()) === JSON.stringify([CHOOSE_FOLDER]), `the line has Choose folder alone, got ${JSON.stringify(await hintButtons())}`);
		console.log("  ok  a room without a folder says so once a task needs one, and not before");

		// Choose folder opens the computer's window: closed with no folder, the line stays and the room has none.
		const chooser = "**/api/system/choose-folder";
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: true, path: null }) }));
		const cancelled = page.waitForResponse((response) => response.url().endsWith("/api/system/choose-folder"), { timeout: 15_000 });
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await (await cancelled).finished();
		await settled(page);
		await waitUntil(async () => await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "the button is back after the window closed");
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE, "a window closed with no folder keeps the line");
		assert((await api(`/api/persistent-agents/${encodeURIComponent(emptyDesk)}/workspace-default`)).body?.policy === null, "a window closed with no folder sets nothing");
		await page.unroute(chooser);
		console.log("  ok  Choose folder: a window closed with no folder keeps the line and sets nothing");

		// A folder from the window becomes the room's own folder, and the line goes without a reload.
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: false, path: firstFolder }) }));
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await waitUntil(async () => (await hint.count()) === 0, "the line leaves once the window gave a folder");
		const chosen = await api(`/api/persistent-agents/${encodeURIComponent(emptyDesk)}/workspace-default`);
		assert(fs.realpathSync(String(chosen.body?.policy?.roots?.[0]?.path ?? "")) === fs.realpathSync(firstFolder), `the folder from the window is the room's own folder, got ${JSON.stringify(chosen.body?.policy?.roots)}`);
		await page.unroute(chooser);
		console.log("  ok  Choose folder: the folder from the window is the room's own folder, and the line leaves");

		// A room whose folder exists shows neither, until the folder goes while the room is open.
		await enterRoom(page, "Here Desk", hereDesk);
		assert(await hint.count() === 0, `a room whose folder exists shows no folder hint, got ${await hint.allTextContents()}`);
		console.log("  ok  a room whose folder exists shows no hint");
		fs.rmSync(hereFolder, { recursive: true, force: true });
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await waitUntil(async () => (await hintText.textContent().catch(() => null)) === goneLine("still-here"), "a folder gone while its room is open is said on returning to the page");
		console.log("  ok  a folder gone while its room is open is said on returning to the page");
		fs.mkdirSync(hereFolder);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await waitUntil(async () => (await hint.count()) === 0, "the line leaves once the folder is back");
		fs.rmSync(hereFolder, { recursive: true, force: true });
		gateway.words.push("I couldn't save it.");
		await page.locator(".composer textarea").first().fill("Save a note.");
		await sendFromBox(page);
		await waitUntil(async () => (await hintText.textContent().catch(() => null)) === goneLine("still-here"), "a folder that went is said once the next answer is over");
		console.log("  ok  a folder that went while its person stayed on the page is said once the next answer is over");

		// A room whose folder is gone names it, offers Choose folder alone, and the button opens the computer's window.
		await enterRoom(page, "Gone Desk", goneDesk);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === goneLine("Quarterly Reports"), `a gone folder's room names the folder, got ${await hintText.textContent()}`);
		assert(JSON.stringify(await hintButtons()) === JSON.stringify(["Choose folder"]), `the line has one button and no Dismiss, got ${JSON.stringify(await hintButtons())}`);
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: true, path: null }) }));
		const looked = page.waitForResponse((response) => response.url().endsWith("/api/system/choose-folder"), { timeout: 15_000 });
		await hint.getByRole("button", { name: "Choose folder" }).click();
		await (await looked).finished();
		await settled(page);
		await page.unroute(chooser);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === goneLine("Quarterly Reports"), "a window closed with no folder keeps the line");
		console.log("  ok  a gone folder's room names it, and Choose folder opens the window");

		// A re-check that fails keeps the line: the folder is still missing as far as the page knows.
		const workspaceRoute = "**/api/persistent-agents/*/workspace-default";
		await page.route(workspaceRoute, (route) => (route.request().method() === "GET" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Bad Request" }) }) : route.continue()));
		const refused = page.waitForResponse((response) => response.request().method() === "GET" && response.url().endsWith(`/api/persistent-agents/${encodeURIComponent(goneDesk)}/workspace-default`) && response.status() === 500, { timeout: 15_000 });
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await (await refused).finished();
		await settled(page);
		assert(await hintText.textContent().catch(() => null) === goneLine("Quarterly Reports"), `a failed re-check keeps the line, got ${await hint.allTextContents()}`);
		await page.unroute(workspaceRoute);
		console.log("  ok  a failed re-check keeps the line");

		// The folder is put back outside the page: returning to the page clears the line.
		fs.mkdirSync(goneFolder, { recursive: true });
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await waitUntil(async () => (await hint.count()) === 0, "the line leaves once the folder is back");
		console.log("  ok  the line leaves once the folder is back, without a reload");

		// Another folder chosen in the window clears the line.
		await enterRoom(page, "Moved Desk", movedDesk);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === goneLine("moved-away"), `the moved room names its folder, got ${await hintText.textContent()}`);
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: false, path: newFolder }) }));
		await hint.getByRole("button", { name: "Choose folder" }).click();
		await waitUntil(async () => (await hint.count()) === 0, "the line leaves once another folder is chosen");
		await page.unroute(chooser);
		console.log("  ok  the line leaves once another folder is chosen, without a reload");
		// A stored room on a folder no room may use says so, with Choose folder alone, which opens the window.
		await enterRoom(page, "Refused Desk", refusedDesk);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === ROOM_FOLDER_REFUSED_LINE, `a stored room on a refused folder shows its line, got ${await hintText.textContent()}`);
		assert(JSON.stringify(await hintButtons()) === JSON.stringify(["Choose folder"]), `the refused folder's line has one button and no Dismiss, got ${JSON.stringify(await hintButtons())}`);
		console.log("  ok  a stored room on a refused folder shows its line, with Choose folder");

		// The no-folder line's Choose folder: a refused pick says so and sets nothing.
		const noFolderDesk = await createRoom("Second Empty Desk");
		await enterRoom(page, "Second Empty Desk", noFolderDesk);
		await askForFiles(page);
		await hintText.waitFor({ timeout: 10_000 });
		await page.route("**/api/system/choose-folder", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: false, path: path.join(tempHome, ".cursor") }) }));
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await hint.getByRole("alert").waitFor({ timeout: 10_000 });
		// Windows refuses an editor's folder as one of its own places first, with the plain line.
		const why = process.platform === "win32" ? FOLDER_PICK_REFUSED : folderRefusedLine({ reason: "programs" }, "", "");
		assert(await hint.getByRole("alert").textContent() === why, `a refused pick on the no-folder line says why, got ${await hint.getByRole("alert").textContent()}`);
		assert(await hintText.textContent() === why, `the refusal stands in place of the no-folder sentence, got ${await hintText.textContent()}`);
		assert((await api(`/api/persistent-agents/${encodeURIComponent(noFolderDesk)}/workspace-default`)).body?.policy === null, "a refused pick sets nothing");
		await page.unroute("**/api/system/choose-folder");
		console.log("  ok  a refused pick on the no-folder line says so and sets nothing");

		// A window that failed says so on the line and the button works again; only a computer with no folder window opens the list What it may do, where the path is typed.
		const failingDesk = await createRoom("Third Empty Desk");
		const otherDesk = await createRoom("Fourth Empty Desk");
		await enterRoom(page, "Third Empty Desk", failingDesk);
		await askForFiles(page);
		await hintText.waitFor({ timeout: 10_000 });
		await page.route(chooser, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Folder chooser failed. Enter the path manually.", code: "choose_folder_failed", supported: true, cancelled: false }) }));
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await hint.getByRole("alert").waitFor({ timeout: 10_000 });
		assert(await hint.getByRole("alert").textContent() === FOLDER_CHOOSE_FAILED, `a failed window says so on the line, got ${await hint.getByRole("alert").textContent()}`);
		assert(await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "after a failed window the button works again");
		assert(await page.locator(".settings-dialog, .room-rights").count() === 0, "a failed window stays in the chat");
		await page.unroute(chooser);
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: true, path: null }) }));
		const closedAgain = page.waitForResponse((response) => response.url().endsWith("/api/system/choose-folder"), { timeout: 15_000 });
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await (await closedAgain).finished();
		await settled(page);
		await waitUntil(async () => await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "the button is back after the window closed");
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE && await hint.getByRole("alert").count() === 0, `a window closed with no folder shows nothing, got ${await hintText.textContent()}`);
		await page.unroute(chooser);
		console.log("  ok  a failed window says so on the no-folder line and the button works again; a closed one shows nothing");

		for (const [status, code] of [[501, "unsupported_platform"], [503, "folder_chooser_unavailable"]] as const) {
			await page.route(chooser, (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: "No folder window here.", code, supported: false, cancelled: false }) }));
			await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
			await pathTypedIn(page, "Third Empty Desk").catch(() => { throw new Error(`no folder window (${code}): the list has no box for the path`); });
			await closeList(page);
			await page.unroute(chooser);
		}
		console.log("  ok  a computer with no folder window opens the list What it may do, where the path is typed");

		// A window open for one room holds only that room: in another room the button works and no sentence shows, leaving closed the window, and its late answer changes nothing.
		let held: Route | undefined;
		await page.route(chooser, (route) => { held = route; });
		const pickGone = page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/api/system/choose-folder"), timeout: 15_000 });
		// Read below; a row that fails first must not leave it to fail unheard.
		pickGone.catch(() => {});
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await waitUntil(() => held !== undefined, "the window is open for the third room");
		assert(await hint.getByRole("button", { name: CHOOSE_FOLDER }).isDisabled(), "the button waits while its room's window is open");
		await enterRoom(page, "Fourth Empty Desk", otherDesk);
		await askForFiles(page);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "another room's button works while the first room's window was open");
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE && await hint.getByRole("alert").count() === 0, `another room shows no sentence, got ${await hintText.textContent()}`);
		await pickGone;
		console.log("  ok  with a window open in one room, another room's button works and shows no sentence, and leaving closed the first room's window");

		await held?.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Folder chooser failed. Enter the path manually.", code: "choose_folder_failed", supported: true, cancelled: false }) }).catch(() => {});
		await settled(page);
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE && await hint.getByRole("alert").count() === 0, `a late failure from the first room changes nothing here, got ${await hintText.textContent()}`);
		assert(await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled() && await page.locator(".settings-dialog, .room-rights").count() === 0, "a late failure from the first room holds no button and opens nothing");
		await page.unroute(chooser);
		await enterRoom(page, "Third Empty Desk", failingDesk);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE && await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), `back in the first room, the line is as it was, got ${await hintText.textContent()}`);
		console.log("  ok  a failure that arrives after the move changes nothing in the other room");

		// The window's pick came back in the first room; its save fails once the person is in the other room: the other room's line stays as it is.
		let heldSave: Route | undefined;
		const saveRoute = "**/api/persistent-agents/*/workspace-default";
		await page.route(saveRoute, (route) => (route.request().method() === "PUT" ? void (heldSave = route) : route.continue()));
		await page.route(chooser, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: false, path: firstFolder }) }));
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await waitUntil(() => heldSave !== undefined, "the pick's save is on its way");
		await enterRoom(page, "Fourth Empty Desk", otherDesk);
		await hintText.waitFor({ timeout: 10_000 });
		assert(await hintText.textContent() === NEEDS_FOLDER_LINE && await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "the other room's line is its own while the first room's save waits");
		// Back in the first room, a newer press opens the window again; the old save's failure must not touch it.
		await enterRoom(page, "Third Empty Desk", failingDesk);
		await hintText.waitFor({ timeout: 10_000 });
		await page.unroute(chooser);
		let heldAgain: Route | undefined;
		await page.route(chooser, (route) => { heldAgain = route; });
		await hint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await waitUntil(() => heldAgain !== undefined, "the newer press opened the window");
		const saveAnswered = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/workspace-default"), { timeout: 15_000 });
		await heldSave?.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: FOLDER_PICK_REFUSED, code: "folder_refused" }) });
		await (await saveAnswered).finished();
		await settled(page);
		assert(await hint.getByRole("button", { name: CHOOSE_FOLDER }).isDisabled() && await hint.getByRole("alert").count() === 0, `an older press's failed save leaves the newer press's window as it is, got ${await hintText.textContent()}`);
		await heldAgain?.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ supported: true, cancelled: true, path: null }) });
		await waitUntil(async () => await hint.getByRole("button", { name: CHOOSE_FOLDER }).isEnabled(), "the newer press's window closed");
		await page.unroute(chooser);
		await page.unroute(saveRoute);
		console.log("  ok  a save that fails after the move, or after a newer press, changes nothing");
		await context.close();

		// A page away from the computer has no folder window and no list What it may do: Choose folder says where the folder is chosen, never the failure sentence.
		const away = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await away.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
		const awayPage = await away.newPage();
		await openAppHome(awayPage, baseUrl);
		await awayPage.route(chooser, (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "This action is only available on the computer running Exxperts.", code: "remote_local_only" }) }));
		await enterRoom(awayPage, "Fourth Empty Desk", otherDesk);
		const awayHint = awayPage.locator(".chat-needs[role=note]");
		await awayHint.waitFor({ timeout: 10_000 });
		await awayHint.getByRole("button", { name: CHOOSE_FOLDER }).click();
		await awayHint.getByRole("alert").waitFor({ timeout: 10_000 });
		assert(await awayHint.getByRole("alert").textContent() === `${CHANGEABLE_AT_COMPUTER}.`, `a page away from the computer says where the folder is chosen, got ${await awayHint.getByRole("alert").textContent()}`);
		assert(await awayPage.locator(".settings-dialog, .room-rights").count() === 0, "a page away from the computer opens a window that can't change anything");
		// The line of a folder that is refused says it at once, in place of a button.
		await enterRoom(awayPage, "Refused Desk", refusedDesk);
		const awayLine = awayPage.locator(".room-workspace-nudge[role=note]");
		await awayLine.waitFor({ timeout: 10_000 });
		assert(await awayLine.getByRole("button").count() === 0 && (await awayLine.innerText()).includes(CHANGEABLE_AT_COMPUTER), `a refused folder's line away from the computer: ${await awayLine.innerText()}`);
		await away.close();
		console.log("  ok  a page away from the computer says that the folder is chosen at the computer, and opens nothing");
	} finally {
		await browser.close();
	}
	console.log("room-folder-gone-line-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-4000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
