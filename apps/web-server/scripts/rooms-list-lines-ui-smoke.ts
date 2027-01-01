// The rooms in the left column, as a list to read and to work from, in the
// browser against a real spawned server.
//
// - Under a name stand a few words that are true now, else the newest line of
//   its chat, and nothing in a room with nothing in it: when it was, its hint says.
// - A room that waits for the person says so in its own row and moves nothing,
//   not a row nor a heading, on Home and in a room alike, and nothing on the
//   row answers it.
// - No row changes its place by what a room does: the order on screen is the
//   person's own.
// - On a phone a page's bar has the list's button with the number that wait, the
//   app's name and the finder, whose rows say in words what waits or is new.
// - The arrows, Home, End and letters go from row to row; Alt with an arrow
//   opens the next room from anywhere, the message box too, and Alt with a
//   digit the room with that number.
// - A row's menu has Room settings, New tab (New window in the desktop app) and
//   Delete, which opens the room's settings, and they ask first. Opened with the
//   pointer none of its lines looks chosen; with the keys the first one does.
// - Archive, in the room's settings, happens at once, and Undo over the list
//   brings the room back to its place.
// - The no: an archive the server refuses says so in the server's words, leaves
//   the room as it was and offers no Undo. A paired device that can only look
//   has no menu on a row, by the pointer or by the key.
//
// The rooms, their names and their archive are the server's own. What a room
// said and what it asks are put into the page's read of the rooms, so no model
// is called.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { menuByKeyboard } from "./smoke-mac-keys.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeRoomPanel, openAppHome, panelOpener } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { ANSWER_READY_MARK, INPUT_NEEDED_MARK } from "../../web-ui/src/turn-running-words.js";

const waitUntil = waitEvery(50, 10_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("rooms-list-lines ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-rooms-list-lines-")));

const [ALDER, BIRCH, CEDAR, DUNE] = ["Alder Notes", "Birch Plans", "Cedar Accounts", "Dune Drafts"];
const ROOMS = [ALDER, BIRCH, CEDAR, DUNE];
const QUESTION = "May I open accounts.example.com to read the invoice?";

const failures: string[] = [];
async function row(name: string, run: () => Promise<string | null>): Promise<void> {
	const failed = await run().catch((error) => (error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error)));
	console.log(failed === null ? `  ok  ${name}` : `  FAIL  ${name}: ${failed}`);
	if (failed !== null) failures.push(name);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const says = (got: unknown, want: unknown): string | null => (same(got, want) ? null : `it reads ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);

const side = (page: Page) => page.locator("aside.rooms-sidebar");
const rowOf = (page: Page, room: string) => side(page).locator("a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${room}$`) }) });
const lineOf = async (page: Page, room: string) => (await rowOf(page, room).locator(".rooms-sidebar-line").evaluateAll((lines) => lines.map((line) => (line as HTMLElement).dataset.words ?? ""))).join(" | ");
const names = (page: Page, group: string) => side(page).getByRole("navigation", { name: group, exact: true }).locator(".rooms-sidebar-name").allTextContents();
const undo = (page: Page) => side(page).locator(".rooms-sidebar-notice").getByRole("button", { name: "Undo", exact: true });
const menu = (page: Page, room: string) => side(page).getByRole("menu", { name: `More for ${room}` });
const focused = (page: Page) => page.evaluate(() => document.activeElement?.querySelector(".rooms-sidebar-name")?.textContent ?? document.activeElement?.tagName ?? "");
const location = (page: Page) => new URL(page.url()).hash;
/** The pointer and the keyboard both out of the column. */
const leaveColumn = async (page: Page) => {
	await page.mouse.move(900, 600);
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const output: string[] = [];

try {
	const home = path.join(tempRoot, "home"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	// An AI setup that nothing reaches: a room only opens where one is connected.
	const model = { provider: "openai-compatible", model: "room-model" };
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [model.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${await freePort()}/v1`, api: "openai-completions", models: [{ id: model.model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	write(path.join(agentDir, "auth.json"), { [model.provider]: { type: "api_key", key: "synthetic-list" } });
	write(path.join(home, ".exxperts", "app", "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: model.provider, label: "Synthetic Gateway", roomModels: [{ modelId: model.model, label: "Room Model" }], maintenanceModel: model.model });
	write(path.join(home, ".exxperts", "app", "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
	server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: "warn" }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const listed = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()) as { id: string; displayName: string }[];
	const ids: Record<string, string> = {};
	for (const displayName of ROOMS) {
		const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		if (made.status !== 201) throw new Error(`${displayName} was not made: ${made.status}`);
		ids[displayName] = ((await made.json()) as { agent: { id: string } }).agent.id;
		await authedFetch(`${baseUrl}/api/persistent-agents/${ids[displayName]}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: model }) });
	}

	// What each room says, by its id, over the server's own answer.
	const HOUR = 3_600_000;
	const at = (hoursAgo: number) => Date.now() - hoursAgo * HOUR;
	const said: Record<string, Record<string, unknown>> = {
		[ids[ALDER]!]: { lastMessage: { words: "The ferry leaves on Friday at noon.", at: new Date(at(1)).toISOString(), from: "room" }, lastUsedAt: new Date(at(1)).toISOString(), openItems: 2 },
		[ids[BIRCH]!]: { lastMessage: { words: "Which paint did we pick?", at: new Date(at(2)).toISOString(), from: "you" }, lastUsedAt: new Date(at(2)).toISOString() },
		[ids[CEDAR]!]: {},
		[ids[DUNE]!]: { lastUsedAt: new Date(at(24 * 400)).toISOString() },
	};
	browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await context.route((url) => url.pathname === "/api/persistent-agents", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const response = await route.fetch();
		await route.fulfill({ response, json: ((await response.json()) as { id: string }[]).map((room) => { const { lastMessage: _said, asks: _asks, ...rest } = room as Record<string, unknown>; return { ...rest, ...said[room.id] }; }) }).catch(() => undefined);
	});
	/** The page reads the rooms again, as it does when the person comes back to the window. */
	const readAgain = async () => {
		const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents" && response.request().method() === "GET");
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await read;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	};
	await openAppHome(page, baseUrl);
	await waitUntil(async () => (await names(page, "Rooms")).length === ROOMS.length, "the list has the four rooms");

	await row("a row says the newest line of its chat or that a new one can begin, and nothing of a room with nothing in it", async () => {
		const lines = { alder: await lineOf(page, ALDER), birch: await lineOf(page, BIRCH), cedar: await lineOf(page, CEDAR), dune: await lineOf(page, DUNE) };
		return says(lines, { alder: "The ferry leaves on Friday at noon.", birch: "You: Which paint did we pick?", cedar: "", dune: "Ready for a new chat" });
	});
	await row("when it was last used is the row's hint, and the row is read by its name alone with the rest after it", async () => {
		const title = (await rowOf(page, DUNE).getAttribute("title")) ?? "", unused = await rowOf(page, CEDAR).getAttribute("title");
		if (!/^Dune Drafts, .*\d{4}/.test(title) || (await side(page).locator("time").count()) !== 0) return `the hints read ${JSON.stringify([title, unused])}`;
		if ((await side(page).getByRole("link", { name: ALDER, exact: true }).count()) !== 1) return "the link isn't named by the room alone";
		const rest = await rowOf(page, ALDER).evaluate((link) => document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent ?? "");
		return rest === "The ferry leaves on Friday at noon." ? null : `after the name it says ${JSON.stringify(rest)}`;
	});

	await row("the arrows, End, Home and a letter go from row to row", async () => {
		const order = await names(page, "Rooms");
		await rowOf(page, order[0]!).focus();
		const reached: string[] = [];
		for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "End", "Home", "d"]) {
			await page.keyboard.press(key);
			reached.push(await focused(page));
		}
		await leaveColumn(page);
		return says(reached, [order[1], order[2], order[1], order[3], order[0], DUNE]);
	});

	/** Where everything in the column stands, from the top of the window. */
	const places = () => side(page).locator(".rooms-sidebar-search, .product-nav, .rooms-sidebar-head, [data-room], .rooms-sidebar-foot").evaluateAll((all) => all.map((one) => `${(one as HTMLElement).dataset.room ?? one.className} ${Math.round(one.getBoundingClientRect().top)}`));
	const WAITS = "Waits for you";
	await row("a room that starts to wait moves nothing in the column, on Home and in a room, and says so in its own row, not what it asks", async () => {
		await leaveColumn(page);
		const before = await places();
		const { asks: _none, waitsForYou: _no, ...quiet } = said[ids[CEDAR]!] ?? {};
		said[ids[CEDAR]!] = { ...quiet, waitsForYou: true, asks: QUESTION };
		await readAgain();
		await waitUntil(async () => (await lineOf(page, CEDAR)) === WAITS, "the row says that it waits");
		const home = await places();
		const buttons = await side(page).locator(`[data-room="${ids[CEDAR]}"] button`).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
		await rowOf(page, ALDER).click();
		await waitUntil(() => location(page) === `#/room/${ids[ALDER]}`, "the room is open");
		await page.locator(".composer textarea:enabled").first().waitFor({ timeout: 20_000 });
		await page.mouse.move(900, 600);
		const inside = await places();
		await page.evaluate(() => { window.location.hash = "#/rooms"; });
		await page.locator(".persistent-agent-card").first().waitFor({ timeout: 20_000 });
		const back = await places();
		const { asks: _asks, waitsForYou: _waits, ...over } = said[ids[CEDAR]!]!;
		said[ids[CEDAR]!] = over;
		await readAgain();
		return says({ home, inside, back, buttons }, { home: before, inside: before, back: before, buttons: [`More for ${CEDAR}`] });
	});
	await row("a room used just now keeps its place, with the pointer in the list, the keyboard in it, and neither", async () => {
		const before = await names(page, "Rooms"), last = before.at(-1)!;
		await rowOf(page, before[0]!).hover();
		said[ids[last]!] = { ...said[ids[last]!], openItems: 1, lastMessage: { words: "Reading the invoice.", at: new Date().toISOString(), from: "room" }, lastUsedAt: new Date(Date.now() + 60_000).toISOString() };
		await readAgain();
		await waitUntil(async () => (await lineOf(page, last)) === "Reading the invoice.", "the row has the newest words");
		const under = await names(page, "Rooms");
		await page.mouse.move(900, 600);
		await rowOf(page, before[1]!).focus();
		await page.keyboard.press("ArrowDown");
		await readAgain();
		const byKeys = await names(page, "Rooms");
		await leaveColumn(page);
		await readAgain();
		return says({ under, byKeys, left: await names(page, "Rooms") }, { under: before, byKeys: before, left: before });
	});

	await row("the menu opens with a right click and with Shift+F10, has Room settings, New tab and Delete, and only the keys light its first line", async () => {
		const menuLine = () => menu(page, BIRCH).getByRole("menuitem").first().evaluate((line) => ({ focused: line === document.activeElement, lit: getComputedStyle(line).backgroundColor !== "rgba(0, 0, 0, 0)" }));
		await rowOf(page, BIRCH).click({ button: "right" });
		await menu(page, BIRCH).waitFor({ timeout: 5_000 });
		const byPointer = await menu(page, BIRCH).getByRole("menuitem").allInnerTexts(), pointed = await menuLine();
		await page.keyboard.press("Escape");
		await menu(page, BIRCH).waitFor({ state: "detached", timeout: 5_000 });
		await rowOf(page, BIRCH).focus();
		await menuByKeyboard(page);
		await menu(page, BIRCH).waitFor({ timeout: 5_000 });
		const keyed = await menuLine();
		await page.keyboard.press("Escape");
		await waitUntil(async () => (await focused(page)) === BIRCH, "Escape gives the row the focus back");
		return says({ lines: byPointer.map((words) => words.trim()), pointed, keyed }, { lines: ["Room settings", "New tab", "Delete"], pointed: { focused: true, lit: false }, keyed: { focused: true, lit: true } });
	});
	const pick = async (room: string, item: string) => {
		await rowOf(page, room).hover();
		await side(page).getByRole("button", { name: `More for ${room}`, exact: true }).click();
		await menu(page, room).getByRole("menuitem", { name: item, exact: true }).click();
	};
	const dialogOf = (room: string) => page.getByRole("dialog").filter({ hasText: room }).first();
	const archive = async (room: string) => {
		await pick(room, "Room settings");
		await dialogOf(room).locator(".settings-dialog-nav-item").filter({ hasText: "Archive or delete" }).click();
		await dialogOf(room).getByRole("button", { name: "Archive", exact: true }).click();
	};
	/** Why its settings say it was not archived; they are closed again after it. */
	const refused = async (room: string) => {
		await archive(room);
		const why = dialogOf(room).locator(".workspaces-error");
		await why.waitFor({ timeout: 10_000 });
		const words = (await why.innerText()).replace(/\s+/g, " ");
		await page.keyboard.press("Escape");
		await dialogOf(room).waitFor({ state: "detached", timeout: 5_000 });
		return words;
	};
	await row("New tab opens the room in a tab of its own, and Delete the settings' page that asks first", async () => {
		const opened = context.waitForEvent("page");
		await pick(BIRCH, "New tab");
		const tab = await opened;
		await tab.waitForURL((url) => url.hash.includes(ids[BIRCH]!));
		await tab.close();
		await pick(BIRCH, "Delete");
		await dialogOf(BIRCH).getByText("Delete the room", { exact: true }).waitFor({ timeout: 10_000 });
		await page.keyboard.press("Escape");
		await dialogOf(BIRCH).waitFor({ state: "detached", timeout: 5_000 });
		return (await listed()).some((room) => room.id === ids[BIRCH]) ? null : "the room is gone";
	});
	await row("a new name given in the settings shows in the list, and Undo there brings the old one back", async () => {
		await pick(BIRCH, "Room settings");
		await dialogOf(BIRCH).getByRole("button", { name: "Rename room", exact: true }).click();
		await page.getByRole("dialog").getByRole("textbox").first().fill("Hazel House");
		await page.keyboard.press("Enter");
		await rowOf(page, "Hazel House").waitFor({ timeout: 10_000 });
		await page.keyboard.press("Escape");
		await undo(page).click();
		await rowOf(page, BIRCH).waitFor({ timeout: 10_000 });
		return says((await listed()).find((room) => room.id === ids[BIRCH])?.displayName, BIRCH);
	});
	await row("Archive asks nothing and takes the room out of the list; Undo brings it back to its place", async () => {
		const before = await names(page, "Rooms");
		await archive(ALDER);
		await rowOf(page, ALDER).waitFor({ state: "detached", timeout: 10_000 });
		if ((await page.getByRole("alertdialog").count()) !== 0) return "it asked first";
		if ((await listed()).some((room) => room.id === ids[ALDER])) return "the server still lists the room";
		await undo(page).click();
		await rowOf(page, ALDER).waitFor({ timeout: 10_000 });
		if (!(await listed()).some((room) => room.id === ids[ALDER])) return "the server doesn't list the room after Undo";
		return says(await names(page, "Rooms"), before);
	});
	await row("the side panel opens on the place last chosen in that room, not in another", async () => {
		// The room's own panel: a picture of what stood there lies over it until it has read (room-picture.ts), and while a
		// room fades out its panel is still drawn under the next one's.
		const head = page.locator(".att-head:not(.panel-picture *, .still-picture *, .page-left *)").filter({ visible: true });
		const picked = head.locator("[role=tab][aria-selected=true]");
		const shown = async () => { await waitUntil(async () => await picked.count() === 1, "one panel is left in sight"); return picked.getAttribute("data-tab", { timeout: 5_000 }); };
		const open = async (room: string, place?: string) => {
			await rowOf(page, room).click();
			await page.locator(".workbench:not(.room-frame, .page-left, .page-left *) .topbar .title").getByText(room, { exact: true }).waitFor({ timeout: 10_000 });
			await page.waitForTimeout(400);
			const closed = panelOpener(page);
			if (await closed.count()) await closed.click();
			const tab = head.locator(`[role=tab][data-tab="${place}"]`);
			if (place && await tab.getAttribute("aria-selected") !== "true") await tab.click();
			return shown();
		};
		await open(BIRCH, "computer");
		const other = await open(ALDER);
		await open(ALDER, "files");
		const seen = [other, await open(BIRCH), await open(ALDER)];
		await closeRoomPanel(page);
		return says(seen, ["memory", "computer", "files"]);
	});
	await row("an archive refused because the room is busy elsewhere says so in the page's words", async () => {
		const lines = { room_lock: "It is open in another window. Close it there, then try again.", detached_cooking: "Its last answer is still finishing. Try again when it's done.", specialist_running: "It is still working on something. Stop that or wait, then try again." };
		for (const [reason, line] of Object.entries(lines)) {
			await page.route("**/api/persistent-agents/*/archive", (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ reason, error: "persistent room is still open in a browser session; leave the room (or close the other session) and try again: birch" }) }));
			try {
				const words = await refused(BIRCH);
				if (!words.includes(line)) return `${reason} reads ${JSON.stringify(words)}`;
			} finally {
				await page.unroute("**/api/persistent-agents/*/archive");
			}
		}
		return null;
	});
	await row("an archive the server refuses says why, keeps the room in its place and offers no Undo", async () => {
		const why = "The disk is full.", before = await names(page, "Rooms");
		await page.route("**/api/persistent-agents/*/archive", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: why }) }));
		try {
			const words = await refused(BIRCH);
			if (!words.includes(why)) return `the notice reads ${JSON.stringify(words)}`;
			if ((await undo(page).count()) !== 0) return "it offers an Undo";
			return says(await names(page, "Rooms"), before);
		} finally {
			await page.unroute("**/api/persistent-agents/*/archive");
		}
	});

	await row("Room settings in the menu opens that room's settings with the screen left where it was", async () => {
		const before = location(page);
		await pick(DUNE, "Room settings");
		const dialog = page.getByRole("dialog").filter({ hasText: DUNE }).first();
		await dialog.waitFor({ timeout: 10_000 });
		const after = location(page);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached", timeout: 5_000 });
		return after === before ? null : `the address went to ${after}`;
	});
	await row("Alt with a digit opens the room with that number, Alt with an arrow the next one, and the numbers show while Alt is held", async () => {
		await leaveColumn(page);
		await page.keyboard.down("Alt");
		await waitUntil(() => side(page).evaluate((element) => element.classList.contains("is-numbered")), "the numbers show");
		const order = await names(page, "Rooms");
		// Listening before the key goes up: started together, the key can be first, and the wait never ends.
		await page.evaluate(() => { (window as unknown as { menuStaysShut: Promise<boolean> }).menuStaysShut = new Promise((resolve) => window.addEventListener("keyup", (event) => resolve(event.defaultPrevented), { once: true })); });
		await page.keyboard.up("Alt");
		if (!(await page.evaluate(() => (window as unknown as { menuStaysShut: Promise<boolean> }).menuStaysShut))) return "letting go of Alt after the numbers opens the window's own menu";
		await waitUntil(async () => !(await side(page).evaluate((element) => element.classList.contains("is-numbered"))), "the numbers go");
		await page.keyboard.press("Alt+Digit2");
		await waitUntil(() => location(page) === `#/room/${ids[order[1]!]}`, `Alt+2 opens ${order[1]}`);
		await page.keyboard.press("Alt+ArrowDown");
		await waitUntil(() => location(page) === `#/room/${ids[order[2]!]}`, `Alt+Down opens ${order[2]}`);
		await page.keyboard.press("Alt+ArrowUp");
		await waitUntil(() => location(page) === `#/room/${ids[order[1]!]}`, `Alt+Up opens ${order[1]}`);
		return (await rowOf(page, order[1]!).getAttribute("aria-current")) === "page" ? null : "the open room's row is not current";
	});
	await row("in a window too narrow for the list, the chat and the panel, the panel never lies on the message box; asked for, the list takes its place", async () => {
		const wrong: string[] = [];
		for (const width of [761, 800, 860, 900, 920]) {
			await page.setViewportSize({ width, height: 800 });
			const panel = page.locator(".attachments-panel"), shown = async () => (await panel.count()) > 0;
			if (!(await shown())) await panelOpener(page).click();
			await panel.waitFor({ timeout: 10_000 });
			await page.waitForTimeout(500);
			const box = (await page.locator(".composer-box").first().boundingBox())!, beside = (await panel.boundingBox())!;
			if (box.x + box.width > beside.x || beside.x + beside.width > width || box.width < 300) wrong.push(`${width}: the box ends at ${Math.round(box.x + box.width)}, the panel begins at ${Math.round(beside.x)}`);
			await page.keyboard.press("ControlOrMeta+b");
			await side(page).waitFor({ timeout: 5_000 });
			if (await shown()) wrong.push(`${width}: the panel stays beside the list`);
		}
		await page.setViewportSize({ width: 1280, height: 900 });
		return wrong.length ? wrong.join("; ") : null;
	});
	await closeContext(context);

	const viewOnly = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	await viewOnly.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	const viewer = await viewOnly.newPage();
	await openAppHome(viewer, baseUrl);
	await row("at a phone's width a page's bar holds the list's button with how many rooms wait, the app's name and the finder's button, clear of each other and a finger's size", async () => {
		const phone = await (await browser!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
		try {
			await phone.route((url) => url.pathname === "/api/persistent-agents", async (route) => {
				if (route.request().method() !== "GET") return route.fallback();
				const response = await route.fetch();
				await route.fulfill({ response, json: ((await response.json()) as { id: string }[]).map((room) => ([ids[ALDER], ids[BIRCH]].includes(room.id) ? { ...room, waitsForYou: true, asks: QUESTION } : room.id === ids[DUNE] ? { ...room, unseenLandedAnswer: { threadId: "t", turnId: "t1", terminalReason: "completed", landedAt: Date.now() }, lastMessage: { from: "room", words: "The draft is done.", at: new Date().toISOString() } } : room)) }).catch(() => undefined);
			});
			await openAppHome(phone, baseUrl);
			const list = phone.getByRole("button", { name: "Show sidebar. 2 rooms wait for you", exact: true });
			await list.waitFor({ timeout: 10_000 });
			const search = phone.locator(".page-bar").getByRole("button", { name: "Search", exact: true });
			const [button, name, find] = await Promise.all([list.boundingBox(), phone.locator(".page-bar-name").boundingBox(), search.boundingBox()]);
			if ((await list.innerText()).trim() !== "2" || (await phone.locator(".page-bar-name").getAttribute("aria-label")) !== "exxperts") return `the bar reads ${JSON.stringify([await list.innerText(), await phone.locator(".page-bar-name").getAttribute("aria-label")])}`;
			if (button!.x + button!.width > name!.x || name!.x + name!.width > find!.x || find!.x + find!.width > 390 || find!.width < 44 || find!.height < 44) return `they stand at ${JSON.stringify([button, name, find])}`;
			await search.tap();
			const lines = await phone.locator(".finder-row .finder-under").allInnerTexts();
			if (!lines.includes(`${INPUT_NEEDED_MARK} · ${QUESTION}`) || !lines.includes(`${ANSWER_READY_MARK} · The draft is done.`)) return `the finder's rooms read ${JSON.stringify(lines)}`;
			await phone.getByRole("button", { name: "Close", exact: true }).tap();
			await phone.locator(".finder").waitFor({ state: "detached" });
			await phone.evaluate((id) => { window.location.hash = `#/room/${id}`; }, ids[CEDAR]);
			await phone.locator(".topbar-home-btn").waitFor({ timeout: 10_000 });
			return (await phone.locator(".page-bar").isVisible()) ? "the page's bar lies over a room's own" : null;
		} finally {
			// The phone still asks for its rooms as the row ends: its stand-in answer stops before the page goes.
			await closeContext(phone.context());
		}
	});
	await row("a device that can only look has no menu on a row, by the pointer or by the key", async () => {
		await rowOf(viewer, ALDER).waitFor({ timeout: 10_000 });
		await rowOf(viewer, ALDER).click({ button: "right" });
		await rowOf(viewer, ALDER).focus();
		await menuByKeyboard(viewer);
		const seen = { menus: await side(viewer).getByRole("menu").count(), buttons: await side(viewer).getByRole("button", { name: /^More for / }).count() };
		return says(seen, { menus: 0, buttons: 0 });
	});
	await closeContext(viewOnly);

	if (errors.length) failures.push(`the page threw: ${errors.join("; ")}`);
	if (failures.length) throw new Error(`rooms-list-lines ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("rooms-list-lines ui smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
