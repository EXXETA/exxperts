// Exxperts without a mouse, in a window enlarged to 200 % (720 by 450) and in a wide one, in the browser against a real
// spawned server with a synthetic model:
//
// - Tab stays in what covers the page: the open sidebar, and Memory and Files, never the chat under them. Escape gives the
//   keys back to where they came from.
// - The keys of their own: the sidebar, the panel, the message box, a new room. None of them works through a window.
// - The room's question, its addresses and its answers are in view together, and the message box under them. Enter alone
//   answers nothing and says which keys do; a long question says that it goes on.
// - Settings: from a section Escape goes back to its row, and Keep editing goes back to the words.
// - A number key stays with its room, and leads back to the message box of the room it is in.
// - The browser's Larger gives the page the whole window, and Escape takes it back before it closes anything.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, wayBack } from "./smoke-open-app.js";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startPracticeSites } from "./practice-sites.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 20_000);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("zoomed window ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-zoomed-window-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const memory = await import("../src/memory-entries-api.js");
const ids: Record<string, string> = {};
for (const displayName of ["Alder", "Birch", "Cedar", "Damson"]) {
	ids[displayName] = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	memory.addMemoryEntry(ids[displayName] as never, { kind: "fact", text: `The ${displayName} plan is ready` });
}

const site = await startPracticeSites();
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) });
const browser = await chromium.launch();

const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea");
async function openRoom(page: Page, name: string): Promise<void> {
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids[name]!);
	await page.locator(".workbench:not(.room-frame) .topbar .title").filter({ hasText: new RegExp(`^${name}$`) }).waitFor({ timeout: 20_000 });
	await page.locator(".workbench:not(.room-frame) .composer textarea:enabled").waitFor();
}
/** Where the keys are, in one word. */
const keysIn = (page: Page) => page.evaluate(() => {
	const at = document.activeElement;
	return !at || at === document.body ? "nowhere" : at.closest(".composer-box") ? "message box" : at.closest(".rooms-sidebar") ? "sidebar" : at.closest(".messages") ? "chat"
		: at.closest('[aria-modal="true"]') ? "window" : at.closest(".attachments-panel, .panel-tabs") ? "panel" : at.closest(".room-places, .topbar") ? "bar" : at.className;
});
async function walk(page: Page, presses: number): Promise<string[]> {
	const seen = new Set<string>();
	for (let i = 0; i < presses; i++) {
		await page.keyboard.press("Tab");
		seen.add(await keysIn(page));
	}
	return [...seen];
}

try {
	await waitForServer(server, baseUrl, 60_000);
	const context = await browser.newContext({ viewport: { width: 720, height: 450 } });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(page, baseUrl);

	// ── The microphone in a field ──
	await page.evaluate(() => { location.hash = "#/scheduled"; });
	await page.getByRole("button", { name: "New task", exact: true }).first().click();
	const mic = page.locator('[aria-modal="true"] .field-mic').first();
	await mic.waitFor();
	const over = () => mic.evaluate((button) => { const at = button.getBoundingClientRect(), top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2); return top !== null && button.contains(top); });
	await waitUntil(over, "New task's microphone lies over its field, where it can be pressed");
	await page.keyboard.press("Escape");
	await page.locator('[aria-modal="true"]').waitFor({ state: "detached" });
	console.log("  ok  New task's microphone can be seen and pressed");

	// ── The sidebar, over the page ──
	await openRoom(page, "Alder");
	await page.keyboard.press("ControlOrMeta+b");
	await page.locator(".rooms-sidebar").waitFor();
	await waitUntil(async () => await keysIn(page) === "sidebar", "the sidebar opens with the keys in it");
	const inView = await page.locator(".rooms-sidebar-scroll").evaluate((list) => [...list.querySelectorAll("a.rooms-sidebar-row")].filter((row) => row.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1).length);
	assert(inView >= 4, `four rooms are in view in the sidebar, not ${inView}`);
	const walked = await walk(page, 24);
	assert(walked.every((place) => place === "sidebar" || place === "nowhere"), `Tab stays in the open sidebar (${walked.join(", ")})`);
	await page.keyboard.press("Escape");
	await waitUntil(async () => ["bar", "message box"].includes(await keysIn(page)), "Escape closes the sidebar and the keys are in the room again");
	console.log("  ok  the sidebar keeps the keys while it covers the page, and shows four rooms");

	// ── The places over the chat ──
	await page.keyboard.press("ControlOrMeta+i");
	await waitUntil(async () => await keysIn(page) === "message box", "Ctrl+I goes to the message box");
	for (const place of ["Memory", "Files"]) {
		await page.locator(".room-places").getByRole("tab", { name: place, exact: true }).click();
		// Once what is in it is drawn: before that there is nothing for Tab to stop at.
		await page.locator(".attachments-panel").getByRole("button", { name: place === "Memory" ? "Add a note" : "Attach a file" }).waitFor();
		const places = await walk(page, 24);
		assert(!places.includes("chat") && !places.includes("message box") && places.includes("panel"), `over the chat, ${place} has the keys and the chat none (${places.join(", ")})`);
		await page.keyboard.press("ControlOrMeta+i");
		await waitUntil(async () => await keysIn(page) === "message box" && await page.locator(".attachments-panel").count() === 0, `Ctrl+I leads from ${place} back to the message box`);
	}
	await page.keyboard.press("ControlOrMeta+Shift+B");
	await page.locator(".attachments-panel").waitFor();
	await waitUntil(async () => await keysIn(page) === "bar", "the panel's key opens it with the keys on its tab");
	await page.keyboard.press("Escape");
	await waitUntil(async () => await keysIn(page) === "message box" && await page.locator(".attachments-panel").count() === 0, "Escape gives them back to the message box");
	console.log("  ok  Memory and Files keep the keys off the chat they cover");

	// ── No key works through a window ──
	await page.keyboard.press("ControlOrMeta+Shift+O");
	await page.getByRole("dialog", { name: /room/i }).waitFor();
	for (const key of ["ControlOrMeta+b", "ControlOrMeta+Shift+B", "ControlOrMeta+i"]) await page.keyboard.press(key);
	await page.waitForTimeout(300);
	assert(await keysIn(page) === "window" && await page.locator(".attachments-panel").count() === 0 && await page.locator(".sidebar-drawer-backdrop").count() === 0, "over the window for a new room the other keys do nothing");
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "detached" });
	console.log("  ok  a new room has its key, and no key works through its window");

	// ── A question ──
	gateway.legs.push([{ name: "browser", arguments: { action: "open", urls: ["http://venue-one.invalid/", "http://venue-two.invalid/", "http://venue-three.invalid/"], doing: "Comparing three pages" } }]);
	gateway.words.push("I left them closed.");
	await box(page).fill("Compare the three venues");
	await sendFromBox(page);
	const question = page.getByRole("region", { name: "The room's question" });
	await question.waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1_300);
	const fits = () => page.evaluate(() => {
		const panel = document.querySelector(".ask-panel")!.getBoundingClientRect(), words = document.querySelector(".ask-panel-in")!, composer = document.querySelector(".composer-box")!.getBoundingClientRect();
		const last = [...document.querySelectorAll(".ask-panel .ask-actions .rs-btn")].map((button) => button.getBoundingClientRect());
		return { top: Math.round(panel.top), hidden: words.scrollHeight - words.clientHeight, answers: last.every((at) => at.top >= panel.top && at.bottom <= panel.bottom), composer: composer.bottom <= innerHeight, over: document.querySelector(".room-places")!.getBoundingClientRect().bottom };
	});
	const whole = await fits();
	assert(whole.hidden <= 1 && whole.answers && whole.composer && whole.top >= whole.over - 1, `the question, its answers and the message box are all in the window (${JSON.stringify(whole)})`);
	await page.keyboard.press("Enter");
	await question.getByText(/^Enter alone answers nothing here\. (Ctrl\+Enter|⌘↵) is “Allow this time”, Esc is “Not now”\.$/).waitFor();
	assert(await question.count() === 1 && await page.locator(".bubble.user").count() === 1, "Enter alone answered nothing and sent nothing");
	// On the yes itself it says which key presses it.
	await question.getByRole("button", { name: /^Allow this time/ }).focus();
	await page.keyboard.press("Enter");
	await question.getByText("Space is “Allow this time”. Enter alone never says yes.", { exact: true }).waitFor();
	assert(await question.count() === 1, "Enter on the yes answered nothing");
	await page.locator(".composer textarea").focus();
	// Lower still, the words scroll and say so; the answers stay.
	await page.setViewportSize({ width: 720, height: 340 });
	await page.waitForTimeout(300);
	const goesOn = () => page.locator('.ask-panel .ask-fade[data-end="bottom"]').evaluate((fade) => getComputedStyle(fade, "::after").visibility === "visible");
	const low = await fits();
	assert(low.hidden > 1 && low.answers && low.composer && await goesOn(), `in a lower window the words scroll, say so, and the answers stay (${JSON.stringify(low)})`);
	await page.locator(".ask-panel-in").evaluate((words) => { words.scrollTop = words.scrollHeight; });
	await waitUntil(async () => !(await goesOn()), "at the end of the words nothing says that they go on");
	await page.setViewportSize({ width: 720, height: 450 });
	// Under another place no key answers it.
	await page.locator(".room-places").getByRole("tab", { name: "Memory", exact: true }).click();
	await page.locator(".attachments-panel").waitFor();
	await page.keyboard.press("ControlOrMeta+Enter");
	await page.waitForTimeout(300);
	await page.keyboard.press("ControlOrMeta+i");
	await page.waitForTimeout(1_300);
	assert(await question.count() === 1, "no key answered the question while Memory covered it");
	// The Escape that was still for Memory answers nothing: it says what the next one does.
	await page.keyboard.press("Escape");
	await question.getByText("Esc again is “Not now”.", { exact: true }).waitFor();
	assert(await question.count() === 1, "an Escape right after Memory covered the question left it asking");
	await page.keyboard.press("Escape");
	await question.waitFor({ state: "detached" });
	await page.locator(".bubble", { hasText: "I left them closed." }).waitFor({ timeout: 20_000 });
	console.log("  ok  a question is whole in the window, and Enter alone says which keys answer it");

	// ── Settings, one page at a time ──
	const rowOf = () => page.evaluate(() => document.activeElement?.closest("[data-section]")?.getAttribute("data-section") ?? document.activeElement?.tagName ?? "");
	await page.keyboard.press("ControlOrMeta+Comma");
	// Settings, General, whose row leads to the instructions.
	const GENERAL = "general";
	await page.locator(`.settings-overlay [data-section="${GENERAL}"]`).press("Enter");
	const door = page.locator('.settings-overlay [data-opens="instructions"]');
	const words = page.locator(".settings-overlay .room-instructions-textarea");
	await door.waitFor();
	await waitUntil(() => page.evaluate(() => document.activeElement?.classList.contains("settings-dialog-pane") ?? false), "a section has the keys, which scroll it");
	await door.press("Enter");
	await words.waitFor();
	const back = wayBack(page);
	await waitUntil(() => back.evaluate((button) => document.activeElement === button), "a page under a section has the keys on its way back");
	await page.keyboard.press("Enter");
	await waitUntil(() => door.evaluate((row) => document.activeElement === row), "the way back leads to the row the page was opened from");
	await page.keyboard.press("Escape");
	await waitUntil(async () => await rowOf() === GENERAL, "Escape goes back to the row the section was opened from");
	await page.keyboard.press("Enter");
	await door.press("Enter");
	await words.fill("Answer in two sentences.");
	await page.keyboard.press("Escape");
	await waitUntil(async () => await rowOf() === GENERAL, "also with words not saved yet");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Keep editing" }).press("Enter");
	await waitUntil(() => words.evaluate((field) => document.activeElement === field), "Keep editing goes back to the words");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Close without saving" }).press("Enter");
	await page.locator(".settings-overlay").waitFor({ state: "detached" });
	console.log("  ok  Settings gives the keys back to its rows, and to words not saved yet");

	// ── The browser's Larger ──
	await page.locator(".room-places").getByRole("tab", { name: "Browser", exact: true }).click();
	const larger = page.locator(".browser-bar").getByRole("button", { name: "Make the browser larger" });
	if (await page.locator(".browser-bar").waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
		assert(await larger.count() === 0, "with no page there is nothing to enlarge");
		await page.getByLabel("Address").fill(`${site.origin}/`);
		await page.keyboard.press("Enter");
		await larger.press("Enter");
		await waitUntil(async () => (await page.locator(".browser-panel").boundingBox())!.y === 0, "the browser has the whole window");
		await page.keyboard.press("Escape");
		await waitUntil(async () => (await page.locator(".browser-panel").boundingBox())!.y > 40, "Escape gives the room's bar back, and the browser stays");
		console.log("  ok  the browser takes the whole window, and gives it back");
	}
	assert(errors.length === 0, `the page threw: ${errors.join(" / ")}`);
	await closeContext(context);

	// ── A wide window ──
	const wideContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const wide = await wideContext.newPage();
	await openAppHome(wide, baseUrl);
	await openRoom(wide, "Birch");
	// Alder is written in: neither its place nor its number changes.
	const numberOf = (name: string) => wide.locator(`.rooms-sidebar-item[data-room="${ids[name]}"]`).getAttribute("data-number");
	const placesOf = () => wide.locator(".rooms-sidebar-item").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-room")).join());
	const stood = await placesOf();
	const alder = await numberOf("Alder"), cedar = await numberOf("Cedar");
	assert(alder && cedar, "the first rooms have a number");
	// On a Mac Alt writes a sign while the keys are in the message box.
	await wide.locator(".messages button, .rooms-sidebar-row").first().focus();
	await wide.keyboard.press(`Alt+${alder}`);
	await wide.waitForURL((url) => url.hash.includes(ids.Alder!));
	await wide.locator(".workbench:not(.room-frame) .topbar .title").filter({ hasText: /^Alder$/ }).waitFor();
	await box(wide).fill("Hello there");
	await sendFromBox(wide);
	await wide.locator(".bubble-row.user", { hasText: "Hello there" }).first().waitFor();
	assert(await placesOf() === stood, "the room written in keeps its place");
	assert(await numberOf("Alder") === alder && await numberOf("Cedar") === cedar, "every number stays with its room");
	await wide.locator(".messages button").first().focus();
	await wide.keyboard.press(`Alt+${alder}`);
	await waitUntil(async () => await keysIn(wide) === "message box", "the number of the open room leads back to its message box");
	console.log("  ok  number keys stay with their rooms");
	await openRoom(wide, "Birch");
	const shown = () => wide.locator(".workbench:not(.room-frame) > .attachments-panel").count();
	const before = await shown();
	await wide.keyboard.press("ControlOrMeta+Shift+B");
	await waitUntil(async () => await shown() !== before, "the panel's key works in a wide window");
	await wide.keyboard.press("ControlOrMeta+Shift+B");
	await waitUntil(async () => await shown() === before, "and again");
	await wide.keyboard.press("ControlOrMeta+b");
	await waitUntil(() => wide.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed")), "the sidebar's key hides it");
	await waitUntil(async () => await keysIn(wide) !== "nowhere", "the keys are somewhere with the sidebar gone");
	await wide.keyboard.press("ControlOrMeta+b");
	await waitUntil(async () => await keysIn(wide) === "sidebar", "and shows it, with the keys on the room that is open");
	assert((await wide.evaluate(() => document.activeElement?.textContent ?? "")).includes("Birch"), "on the open room's row");
	await closeContext(wideContext);
	console.log("  ok  the same keys in a wide window");
	console.log("zoomed window ui smoke passed");
} finally {
	await closeBrowser(browser);
	await stopSmokeServer(server);
	await site.close();
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
