// The settings windows' new look on a room's Model and Memory pages and on
// both Instructions pages (45-settings-look-room-pages.css). With the switch
// off, each page renders as before. Every rule of the page file sits under the switch's class or the
// model list's root on <body>, and the page loads it after the look's first
// file. With the switch on, in both themes and on a phone: the model picker's
// words on the card's text edge and its list in the menu's look, with today's
// role and keys; Memory's slider value on the card's edge with no saving switch, and no
// archive, notes list or History; and on both Instructions pages the box
// 320 tall, with Save, Discard, Clear, the save state and the counter on one
// line under it. A Web search choice and Phone access turned on while the
// page's opening read is out stay after that read lands. A shared room's member reads no Forget on Room
// settings' Conversation page, a conversation open or none. Set LOOK_OFF_READING to a file to keep the
// switch-off reading (markup and every element's computed style) for comparing
// two builds.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";
import { OPENING_READ_SLOW_LINE } from "../../web-ui/src/components/kept-state.js";
import { CHAT_MODEL_ANSWERS_LINE, MEMORY_BUDGET_LINE, MEMORY_MODEL_RUNS_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { ROOM_READ_ONLY_LINE } from "../../web-ui/src/room-read-only.js";
import { answered, assert, closeWindow, DARK, desktop, goToPage, installColourTools, LIGHT, LOOK_FILE, lookPages, notLookPageFilesAfterLook, phone, rulesOutsideRoots, same, SWITCH_CLASS, type Theme } from "./settings-look-smoke-parts.js";

const waitUntil = waitEvery(100);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings look room pages ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const stylesDir = path.join(repoRoot, "apps", "web-ui", "src", "styles");
const PAGES_FILE = "45-settings-look-room-pages.css";
const MENU_ROOT = `body:has(${SWITCH_CLASS}) > .room-model-menu`;
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-look-room-pages-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

// A room with notes in three topics (and Open items, always there) and one in the archive, and one whose archive is empty.
const ROOM = "Look Room";
const QUIET_ROOM = "Quiet Room";
const look = lookPages({ baseUrl, room: ROOM });
const quiet = lookPages({ baseUrl, room: QUIET_ROOM });
const { openPage } = look;
/** The four pages: the window, the page's name in it and its root. */
const PAGES = [
	["room", "Model", ".room-model-section"],
	["room", "Memory", ".room-maintenance-section"],
	["room", "Instructions", ".room-instructions-section"],
	["settings", "Instructions", ".room-instructions-section"],
] as const;

let server: ChildProcessWithoutNullStreams | null = null;

async function startServer(): Promise<void> {
	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 100 });
}

const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true }).first();

/** Opens a page of the four, with its requests answered and the pointer away. */
async function openOn(page: Page, which: "room" | "settings", label: string, rooms = look): Promise<Locator> {
	await rooms.openWindow(page, which);
	await goToPage(page, label);
	const root = PAGES.find(([w, l]) => w === which && l === label)![2];
	const element = visible(page, `.settings-dialog-pane ${root}`);
	await element.waitFor({ timeout: 10000 });
	await answered(page, `${which} ${label}`);
	await page.mouse.move(5, 5);
	return element;
}

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
const boxOf = (target: Locator): Promise<Box> => target.evaluate((element) => { const { left, right, top, bottom, width, height } = element.getBoundingClientRect(); return { left, right, top, bottom, width, height }; });
/** Where the words or marks inside an element end and start, by its content rather than its box. */
const contentOf = (target: Locator): Promise<Box> => target.evaluate((element) => { const range = document.createRange(); range.selectNodeContents(element); const { left, right, top, bottom, width, height } = range.getBoundingClientRect(); return { left, right, top, bottom, width, height }; });
/** A card's text edge on the right: its box less its edge and padding. */
const textEdgeOf = (card: Locator): Promise<number> => card.evaluate((element) => { const style = getComputedStyle(element); return element.getBoundingClientRect().right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight); });
const near = (a: number, b: number, what: string, within = 1) => assert(Math.abs(a - b) <= within, `${what}: ${a.toFixed(1)} against ${b.toFixed(1)}`);

// --- The page file -------------------------------------------------------------

async function checkRulesUnderSwitch(browser: Browser): Promise<void> {
	const page = await openPage(browser, desktop(1280), "off");
	const roots = [SWITCH_CLASS, MENU_ROOT];
	const css = fs.readFileSync(path.join(stylesDir, PAGES_FILE), "utf8");
	same(await rulesOutsideRoots(page, css, roots), [], `rules in ${PAGES_FILE} outside ${SWITCH_CLASS} and the model list on <body>`);
	// The check finds a rule outside, in a media query too, and a longer class name is not the root.
	same(await rulesOutsideRoots(page, `.room-model-menu { color: red; } body > .room-model-menu .x { color: red; } ${MENU_ROOT}-note { color: red; } .settings-dialog .memory-topics { color: red; } @media (max-width: 720px) { ${SWITCH_CLASS} .a, .b { color: red; } }`, roots), [".room-model-menu", "body > .room-model-menu .x", `${MENU_ROOT}-note`, ".settings-dialog .memory-topics", ".b"], "the check's own probe");
	const imports = [...fs.readFileSync(path.join(repoRoot, "apps", "web-ui", "src", "styles.css"), "utf8").matchAll(/@import "\.\/styles\/([^"]+)";/g)].map((match) => match[1]);
	same(notLookPageFilesAfterLook(imports), [], `the style files after ${LOOK_FILE} that are not the look's page files`);
	assert(imports.indexOf(PAGES_FILE) > imports.indexOf(LOOK_FILE), `${PAGES_FILE} loads after ${LOOK_FILE}`);
	same(notLookPageFilesAfterLook(["01-base.css", LOOK_FILE, PAGES_FILE, "47-memory.css"]), ["47-memory.css"], "the order check's own probe");
	const loaded = await page.evaluate((prefix) => [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => rule instanceof CSSStyleRule && rule.selectorText.startsWith(prefix))), MENU_ROOT);
	assert(loaded, "the page's stylesheet carries the page file's rules");
	await page.context().close();
	console.log(`  ok  every rule of ${PAGES_FILE} sits under ${SWITCH_CLASS} or on the model list a window in the look shows, and it loads after ${LOOK_FILE}`);
}

// --- With the switch off ---------------------------------------------------------

/** A page's markup, with React's generated ids and the moments it shows blanked, and every element's computed style. */
async function readOffPage(root: Locator) {
	return root.evaluate((element) => {
		const blank = (text: string) => text.replace(/«[^»]*»|:r[0-9a-z]+:/g, "#id").replace(/\b\d{1,2} [A-Z][a-z]{2}(, \d{2}:\d{2})?/g, "#when");
		const styles = [element, ...element.querySelectorAll("*")].map((one) => {
			const style = getComputedStyle(one);
			// Sorted: the browser lists custom properties in an order that changes between runs.
			return `${one.tagName.toLowerCase()}.${[...one.classList].join(".")} ${[...style].sort().map((name) => `${name}:${style.getPropertyValue(name)}`).join(";")}`;
		});
		return { markup: blank(element.outerHTML), styles: styles.map(blank) };
	});
}

async function checkOff(browser: Browser): Promise<void> {
	const reading: Record<string, unknown> = {};
	// Every element's computed style, read only to be kept: a run that keeps nothing finds each page's root instead.
	const keep = Boolean(process.env.LOOK_OFF_READING);
	for (const [where, options] of [["1440 light", desktop(1440, 900, LIGHT)], ["390 light", phone(LIGHT)]] as const) {
		const page = await openPage(browser, options, "off");
		for (const [which, label] of PAGES) {
			const root = await openOn(page, which, label);
			same(await page.locator(".settings-look-next").count(), 0, `${where}, switch off, ${which} ${label}: elements with the look's class`);
			if (keep) reading[`${where}, ${which} ${label}`] = await readOffPage(root);
			else await root.waitFor({ state: "attached" });
			await closeWindow(page);
		}
		await page.context().close();
	}
	if (process.env.LOOK_OFF_READING) fs.writeFileSync(process.env.LOOK_OFF_READING, JSON.stringify(reading, null, 1));
	console.log(`  ok  switch off: the four pages at 1440 and 390 with no look class${process.env.LOOK_OFF_READING ? ` (reading kept in ${process.env.LOOK_OFF_READING})` : ""}`);
}

// --- With the switch on -----------------------------------------------------------

const INK = { [LIGHT]: "#111111", [DARK]: "#f1f1f1" };

/** The ink-filled buttons and the coloured words and fills on the open page, as a person sees them. Needs installColourTools. */
async function inkAndColour(page: Page, root: string, ink: string) {
	return page.evaluate(({ root, ink }) => {
		const w = window as any;
		const scope = [...document.querySelectorAll(root)].find((element) => element.getClientRects().length)!;
		const shown = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
		const chroma = (hex: string) => { const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)); return Math.max(...rgb) - Math.min(...rgb); };
		const all = [scope, ...scope.querySelectorAll("*")].filter(shown);
		const inked = all.filter((element) => element.matches("button") && w.__painted(getComputedStyle(element).backgroundColor) && w.__seen(element, getComputedStyle(element).backgroundColor) === ink).map((element) => element.textContent);
		const coloured = all.flatMap((element) => {
			const style = getComputedStyle(element);
			const paints = [style.backgroundColor];
			if ([...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())) paints.push(style.color);
			return paints.filter((colour) => w.__painted(colour) && chroma(w.__seen(element, colour)) > 24 && !element.closest("[class*='-dot'], .rs-btn-danger")).map((colour) => `${element.className} ${w.__seen(element, colour)}`);
		});
		return { inked, coloured };
	}, { root, ink });
}

/** A text's contrast on what is behind it, for each first visible match. Needs installColourTools. */
async function contrastOf(page: Page, selectors: Record<string, string>): Promise<Array<[string, number]>> {
	return page.evaluate((selectors) => Object.entries(selectors).flatMap(([name, selector]) => {
		const element = [...document.querySelectorAll(selector)].find((one) => one.getClientRects().length);
		return element ? [[name, Number((window as any).__contrast(element).toFixed(2))] as [string, number]] : [];
	}), selectors);
}

async function checkModel(browser: Browser): Promise<void> {
	const measured: string[] = [];
	for (const theme of [LIGHT, DARK] as const) {
		const page = await openPage(browser, desktop(1440, 900, theme), "on");
		const at = `${theme}, Model`;
		const subs = page.locator(".settings-dialog-pane .room-model-section .settings-row-sub").filter({ visible: true });
		const picks = page.locator(".settings-dialog-pane .room-model-pick").filter({ visible: true });
		const rowHeights = () => page.locator(".settings-dialog-pane .room-model-section .room-model-row").filter({ visible: true }).evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height - parseFloat(getComputedStyle(row).borderTopWidth)));
		// On the desktop a room has one model: one row, whose line says what the room's pick sets.
		await installColourTools(page);
		await openOn(page, "room", "Model");
		same(await picks.count(), 1, `${at}: one picker on the desktop`);
		same(await subs.allInnerTexts(), [CHAT_MODEL_ANSWERS_LINE], `${at}: the desktop's one row`);
		near((await contentOf(picks.nth(0))).right, await textEdgeOf(visible(page, ".settings-dialog-pane .room-model-section .settings-rows")), `${at}: the picker's words end on the card's text edge`);
		same(await rowHeights(), [67], `${at}: a row of 67 under its divider, as the copy`);
		await closeWindow(page);
		// A shared server's page has the Memory row too, with what it does, whose list is measured.
		await page.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "admin-1", name: "Alex", admin: true } }) }));
		// Room settings opened from inside the room: the reload goes back to All rooms, where the window opens from.
		await page.evaluate(() => { window.location.hash = "#/rooms"; });
		await page.reload();
		await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
		await installColourTools(page);
		await openOn(page, "room", "Model");
		const card = visible(page, ".settings-dialog-pane .room-model-section .settings-rows");
		const edge = await textEdgeOf(card);
		await waitUntil(async () => (await picks.count()) === 2, `${at}: a shared server's two pickers`);
		same(await subs.allInnerTexts(), [CHAT_MODEL_ANSWERS_LINE, MEMORY_MODEL_RUNS_LINE], `${at}: a shared server's two rows`);
		for (let i = 0; i < 2; i++) near((await contentOf(picks.nth(i))).right, edge, `${at}: picker ${i + 1}'s words end on the card's text edge`);
		same(await rowHeights(), [67, 67], `${at}: two form rows of 67 under their dividers, as the desktop's one`);

		// The Memory row's list: a model too small for the room's memory has its reason on a second line.
		const pick = picks.nth(1);
		await pick.click();
		const menu = page.locator(".room-model-menu");
		await menu.waitFor();
		await waitUntil(async () => (await menu.evaluate((element) => getComputedStyle(element).visibility)) === "visible", `${at}: the list is placed`);
		// The list grows in from a little smaller: measured once it has opened.
		await menu.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
		const list = await menu.evaluate((element) => {
			const style = getComputedStyle(element);
			const options = [...element.querySelectorAll("[role=option]")];
			return {
				role: element.getAttribute("role"),
				radius: style.borderRadius,
				box: element.getBoundingClientRect().toJSON() as DOMRect,
				items: options.map((option) => [option.querySelector(".room-model-option-reason") !== null, option.getBoundingClientRect().height]),
				// Each item's name, whether it carries the check, and its name's weight.
				weights: options.map((option) => [option.querySelector(".room-model-option-name")!.textContent, option.querySelector(".room-model-option-check svg") !== null, getComputedStyle(option.querySelector(".room-model-option-name")!).fontWeight]),
				cut: [...element.querySelectorAll(".room-model-option-name")].filter((name) => name.scrollWidth > name.clientWidth + 0.5).map((name) => name.textContent),
				focused: document.activeElement?.className,
			};
		});
		const button = await boxOf(pick);
		// The focus stays on the picker as today: the list asks for it while it is still hidden.
		same([list.role, list.radius, list.focused], ["listbox", "12px", "room-model-pick inherited"], `${at}: the list's role, radius and the focus as today`);
		assert(list.items.some(([second]) => second) && list.items.some(([second]) => !second), `${at}: items with and without a second line (${JSON.stringify(list.items)})`);
		for (const [second, height] of list.items) same(height, second ? 48 : 32, `${at}: an item ${second ? "with" : "without"} a second line`);
		// Only the chosen item, the one with the check, reads at 500: the model a default stands for stays at 400.
		assert(list.weights.some(([, checked]) => checked), `${at}: an item with the check`);
		for (const [name, checked, weight] of list.weights) same(weight, checked ? "500" : "400", `${at}: ${name}'s weight`);
		near(list.box.top >= button.bottom ? list.box.top - button.bottom : button.top - list.box.bottom, 6, `${at}: 6 px from its button`, 0.5);
		near(list.box.right, button.right, `${at}: its right edge on its button's`);
		same(list.cut, [], `${at}: names cut`);
		assert(list.box.width >= 200, `${at}: the list is ${list.box.width} wide, at least 200`);
		// Wider than 280 only where a name would be cut at 280.
		if (list.box.width > 280.5) {
			const cutAt280 = await menu.evaluate((element) => { (element as HTMLElement).style.width = "280px"; const cut = [...element.querySelectorAll(".room-model-option-name")].some((name) => name.scrollWidth > name.clientWidth + 0.5); (element as HTMLElement).style.width = ""; return cut; });
			assert(cutAt280, `${at}: the list is ${list.box.width} wide though every name fits 280`);
		}
		measured.push(`${theme} list ${list.box.width.toFixed(0)} wide`);
		// An item: the quiet fill under the pointer and pressed, a ring by the keyboard.
		const item = menu.locator("[role=option]:not(.unpickable)").last();
		const fillOf = () => item.evaluate((element) => (window as any).__seen(element, getComputedStyle(element).backgroundColor));
		// Each fill read once its fade has settled: the same twice in a row, and changed.
		const settled = async (from: string[], what: string) => { let last = ""; let fill = ""; await waitUntil(async () => { [last, fill] = [fill, await fillOf()]; return fill === last && !from.includes(fill); }, what); return fill; };
		const rest = await fillOf();
		await item.hover();
		const hover = await settled([rest], `${at}: an item under the pointer fills (${rest})`);
		// The item's words on its own fill under the pointer. A second line belongs to a model
		// that cannot be picked, which never fills, so it is read on the list's surface below.
		const onFill = await item.evaluate((element) => [["model name", ".room-model-option-name"], ["context", ".room-model-option-context"]].flatMap(([name, selector]) => { const part = element.querySelector(selector); return part ? [[name, Number((window as any).__colourContrast(part, getComputedStyle(part).color).toFixed(2))] as const] : []; }));
		same(onFill.map(([name]) => name), ["model name", "context"], `${at}: the hovered item's parts`);
		for (const [name, ratio] of onFill) { assert(ratio >= 4.5, `${at}: a hovered item's ${name} at ${ratio}:1`); measured.push(`${theme} hovered item ${name} ${ratio}`); }
		await page.mouse.down();
		await settled([rest, hover], `${at}: a pressed item fills more`);
		await page.mouse.move(5, 5);
		await page.mouse.up();
		// The keys as today, from an item: arrows move, Escape closes and gives the focus back.
		const focusName = () => page.evaluate(() => document.activeElement?.textContent ?? "");
		await menu.locator("[role=option]").first().focus();
		const first = await focusName();
		await page.keyboard.press("ArrowDown");
		assert((await focusName()) !== first, `${at}: ArrowDown moves the focus`);
		// The arrow key's item fills as the pointer's does, the ring in addition.
		let keyFill = "";
		await waitUntil(async () => { const last = keyFill; keyFill = await page.evaluate(() => (window as any).__seen(document.activeElement, getComputedStyle(document.activeElement!).backgroundColor)); return keyFill === hover && keyFill === last; }, `${at}: the arrow key's item fills as under the pointer (${keyFill} against ${hover})`);
		same(await page.evaluate(() => { const element = document.activeElement!; const style = getComputedStyle(element); return [element.matches(":focus-visible"), style.outlineStyle, style.outlineWidth]; }), [true, "solid", "2px"], `${at}: the keyboard's ring on an item`);
		await page.keyboard.press("ArrowUp");
		same(await focusName(), first, `${at}: ArrowUp moves it back`);
		const words = await contrastOf(page, { "provider name": ".room-model-menu-kicker", "model name": ".room-model-option-name", "second line": ".room-model-option-reason", "context": ".room-model-option-context" });
		for (const [name, ratio] of words) { assert(ratio >= 4.5, `${at}: the list's ${name} at ${ratio}:1`); measured.push(`${theme} list ${name} ${ratio}`); }
		same((await inkAndColour(page, ".room-model-menu", INK[theme])).coloured, [], `${at}: colour in the list`);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		assert(await pick.evaluate((element) => element === document.activeElement), `${at}: Escape gives the focus back to its picker`);
		// Enter picks, as today: the Conversation row takes the model, then its default again.
		await picks.first().click();
		await menu.waitFor();
		await menu.locator("[role=option]", { hasText: "Narrow Model" }).focus();
		await page.keyboard.press("Enter");
		await menu.waitFor({ state: "detached" });
		await waitUntil(async () => (await picks.first().innerText()).includes("Narrow Model") && !(await picks.first().isDisabled()), `${at}: Enter picks the model`);
		await picks.first().click();
		await menu.locator("[role=option]").first().click();
		await waitUntil(async () => (await picks.first().innerText()).startsWith("Default") && !(await picks.first().isDisabled()), `${at}: the default again`);
		await closeWindow(page);
		await page.context().close();
	}
	// On a phone the list is today's sheet from the bottom, inside the screen.
	const page = await openPage(browser, phone(LIGHT), "on");
	await openOn(page, "room", "Model");
	await visible(page, ".settings-dialog-pane .room-model-pick").click();
	const sheet = page.locator(".room-model-menu");
	await sheet.waitFor();
	const box = await boxOf(sheet);
	assert(box.left >= 0 && box.right <= 390 && box.top >= 0 && box.bottom <= 844, `phone: the list inside the screen (${JSON.stringify(box)})`);
	for (const height of await sheet.locator("[role=option]").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height))) assert(height >= 44, `phone: an item ${height} tall`);
	await page.context().close();
	console.log(`  ..  ${measured.join("; ")}`);
	console.log("  ok  Model: the pickers' words on the card's text edge, two rows of 64; the list white with radius 12, items 32 and 48, 6 px from its button, no name cut, its states, keys and role as today; on a phone inside the screen");
}

async function checkMemory(browser: Browser): Promise<void> {
	// The pane keeps the room's budget; the notes, their changes and Archived notes are the room's Memory tab
	// (memory-tab-ui-smoke.ts measures them there).
	for (const [theme, options] of [[LIGHT, desktop(1440, 900, LIGHT)], [DARK, desktop(1440, 900, DARK)]] as const) {
		const page = await openPage(browser, options, "on");
		await installColourTools(page);
		const root = await openOn(page, "room", "Memory");
		const at = `${theme}, Memory`;
		await root.locator(".memory-budget-row").waitFor({ timeout: 15_000 });
		same(await root.locator(".memory-topics, .memory-notes-search, .room-memory-history").count(), 0, `${at}: no notes list and no History in Room settings`);
		same([await root.getByText(/archive/i).count(), await root.getByRole("button", { name: /^(Show|Hide|Restore|Delete)$/ }).count()], [0, 0], `${at}: no archive and none of its buttons in Room settings, Memory`);
		const saving = root.locator(":scope > .settings-rows").first();
		const edge = await textEdgeOf(saving);
		const ends = await root.locator(":scope > .settings-rows :is(.workspaces-tool-switch, .memory-budget-value)").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().right));
		// On the desktop the room learns from the chat, so Memorize's and Remember's two switches are gone: the slider's value is alone.
		same(ends.length, 1, `${at}: the slider's value alone, no saving switch`);
		// Its words name neither the saving switches nor waiting conversations.
		same([await root.locator(".pane-lead").count(), await root.locator(".memory-budget-row .settings-row-sub").first().innerText()], [0, MEMORY_BUDGET_LINE], `${at}: no line under the page's name, and the budget's`);
		for (const end of ends) near(end, edge, `${at}: the slider's value ends on the card's text edge`);
		const seen = await inkAndColour(page, ".settings-dialog-pane .room-maintenance-section", INK[theme]);
		same([seen.inked, seen.coloured], [[], []], `${at}: ink buttons and colour`);
		await closeWindow(page);
		await page.context().close();
	}
	// On a phone: the budget's slider inside its row, and nothing scrolls sideways.
	const page = await openPage(browser, phone(LIGHT), "on");
	const root = await openOn(page, "room", "Memory");
	const row = await boxOf(root.locator(".memory-budget-row"));
	const slider = await boxOf(root.locator(".memory-budget-slider"));
	assert(slider.top >= row.top && slider.bottom <= row.bottom && slider.left >= row.left && slider.right <= row.right, `phone: the slider inside its row (${JSON.stringify(slider)} in ${JSON.stringify(row)})`);
	same(await page.evaluate(() => { const pane = document.querySelector(".settings-dialog-pane")!; return [pane.scrollWidth - pane.clientWidth, document.documentElement.scrollWidth - window.innerWidth]; }), [0, 0], "phone, Memory: sideways scroll");
	await page.context().close();
	console.log("  ok  Memory: no saving switch, the slider's value on the card's text edge; no archive, notes list or History; no ink button and no colour; on a phone the slider in its row, nothing sideways");
}

async function checkInstructions(browser: Browser): Promise<void> {
	for (const [where, options] of [["1440 light", desktop(1440, 900, LIGHT)], ["1440 dark", desktop(1440, 900, DARK)], ["390 light", phone(LIGHT)]] as const) {
		const page = await openPage(browser, options, "on");
		await installColourTools(page);
		const theme: Theme = where.endsWith("dark") ? DARK : LIGHT;
		for (const which of ["room", "settings"] as const) {
			const at = `${where}, ${which} Instructions`;
			const root = await openOn(page, which, "Instructions");
			const box = root.locator("textarea");
			await waitUntil(async () => !(await box.isDisabled()), `${at}: the box is read`);
			const above = await boxOf(root.locator(":scope > .pane-top"));
			let rest = await boxOf(box);
			same(rest.height, which === "room" ? 104 : 160, `${at}: the box at rest`);
			same(Math.round(rest.top - above.bottom), which === "room" ? 13 : 23, `${at}: the box under the page's title`);
			await box.fill("Answer in German unless I write in English.\nLead with the recommendation.");
			const foot = root.locator(".room-instructions-foot");
			await foot.locator(".rs-btn-primary").waitFor();
			rest = await boxOf(box);
			const frame = await boxOf(root.locator(".instructions-box"));
			const wordsLeft = await box.evaluate((element) => { const style = getComputedStyle(element); return element.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth); });
			/** The line under the words, inside the box's frame: the save state on the words' left edge, the last button's edge 14 in from the frame's right (its words further in by the button's own padding, which a phone sets per kind), every part on one middle. */
			const checkLine = async (expected: (words: string) => boolean, what: string) => {
				const parts = foot.locator(".rs-pane-actions > *");
				const words = (await parts.allTextContents()).map((text) => text.trim());
				assert(expected(words.join("|")), `${at}: ${what}, got ${JSON.stringify(words)}`);
				const firstWords = await contentOf(parts.first());
				near(firstWords.left, wordsLeft, `${at}: ${what}, its first words on the box's words' left edge`);
				near((await boxOf(parts.last())).right, frame.right - 14, `${at}: ${what}, its last button's edge 14 in from the frame's right`);
				for (const middle of await parts.evaluateAll((all) => all.map((part) => { const box = part.getBoundingClientRect(); return box.top + box.height / 2; }))) near(middle, firstWords.top + firstWords.height / 2, `${at}: ${what}, on one middle`);
				const row = await boxOf(foot.locator(".rs-pane-actions"));
				assert(row.top >= rest.bottom - 0.5 && row.bottom <= frame.bottom + 0.5, `${at}: ${what}, under the words inside the frame`);
			};
			await checkLine((words) => words === "Unsaved changes|Clear|Discard|Save", "the save state, then Clear, Discard and Save");
			// While the words are far from the limit, the counter speaks only to a screen reader.
			const hiddenCounter = async (what: string) => { const counter = await boxOf(root.locator(".room-instructions-count")); assert(counter.width <= 1 && counter.height <= 1, `${at}: ${what}, the counter out of sight (${JSON.stringify(counter)})`); };
			await hiddenCounter("typing");
			same(/73 of 8,000 characters$/.test((await root.locator(".room-instructions-count").textContent())!), true, `${at}: what the counter says to a screen reader`);
			const seen = await inkAndColour(page, `.settings-dialog-pane ${PAGES.find(([w, l]) => w === which && l === "Instructions")![2]}`, INK[theme]);
			same(seen.inked, ["Save"], `${at}: Save is the page's one ink button`);
			// Save keeps the family's padding; Clear, Discard and Save stand as far apart.
			const savePad = await foot.locator(".rs-btn-primary").evaluate((element) => getComputedStyle(element).paddingLeft);
			same(savePad, where.startsWith("390") ? "16px" : "14px", `${at}: Save's padding`);
			const [clearBox, discardBox, saveBox] = [await boxOf(foot.getByRole("button", { name: "Clear" })), await boxOf(foot.getByRole("button", { name: "Discard" })), await boxOf(foot.locator(".rs-btn-primary"))];
			near(discardBox.left - clearBox.right, saveBox.left - discardBox.right, `${at}: Clear as far from Discard as Discard from Save`);
			// Discard and Clear are quiet, as a page's cancel is: no fill at rest.
			same(await foot.locator(".rs-btn:not(.rs-btn-primary)").evaluateAll((buttons) => buttons.map((button) => [button.textContent, getComputedStyle(button).backgroundColor])), [["Clear", "rgba(0, 0, 0, 0)"], ["Discard", "rgba(0, 0, 0, 0)"]], `${at}: Clear and Discard without a fill`);
			same(seen.coloured, [], `${at}: colour`);
			for (const [name, ratio] of await contrastOf(page, { "save state": ".room-instructions-state" })) assert(ratio >= 4.5, `${at}: the ${name} at ${ratio}:1`);
			// Clear empties the box, and reads Undo in its place on the line.
			await foot.getByRole("button", { name: "Clear" }).click();
			same(await box.inputValue(), "", `${at}: Clear empties the box`);
			await foot.getByRole("button", { name: "Undo" }).click();
			assert((await box.inputValue()).startsWith("Answer in German"), `${at}: Undo puts it back`);
			await foot.getByRole("button", { name: "Discard" }).click();
			await waitUntil(async () => (await box.inputValue()) === "", `${at}: Discard empties the box again`);
			// Saved: Save and Discard go, the save state and Clear stay on the line.
			await box.fill("Lead with the recommendation.");
			await foot.getByRole("button", { name: "Save" }).click();
			await waitUntil(async () => (await foot.locator(".rs-btn-primary").count()) === 0, `${at}: Save goes once the words are saved`);
			await checkLine((words) => /^Saved\b[^|]*\|Clear$/.test(words), "once saved, the save state and Clear");
			await hiddenCounter("once saved");
			await foot.getByRole("button", { name: "Clear" }).click();
			await foot.getByRole("button", { name: "Save" }).click();
			await waitUntil(async () => (await foot.locator(".rs-btn-primary").count()) === 0 && (await box.inputValue()) === "", `${at}: the emptied box saved`);
			await closeWindow(page);
		}
		await page.context().close();
	}
	console.log("  ok  both Instructions pages, desktop and phone: the box 104 tall on the room's page and 160 on Settings', under the title; inside its frame one line of the save state, Clear, Discard and Save on one middle, the counter for a screen reader only while far from the limit; Save the one ink button, Clear and Discard quiet; Clear then Undo, Discard, and once saved the state and Clear");
}

/** A rename left open on General ends at Close while General shows it; from another page, Close and Escape close the window. */
async function checkRenameLeftOpen(browser: Browser): Promise<void> {
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	const dialog = page.locator(".settings-dialog").first();
	const startRename = async () => {
		// The room's Model part stands on General.
		await openOn(page, "room", "Model");
		await visible(page, ".room-name-row [aria-label='Rename room']").click();
		await page.getByRole("textbox", { name: "Room name", exact: true }).fill("Renamed Look Room");
	};
	await startRename();
	await page.locator(".settings-dialog-close").first().click();
	await page.getByRole("textbox", { name: "Room name", exact: true }).waitFor({ state: "detached", timeout: 5000 });
	assert(await dialog.isVisible(), "Close with the rename showing: it ends the rename and the window stays");
	same(await visible(page, ".room-name-row .room-name").innerText(), ROOM, "the rename ended: the room keeps its name");
	await closeWindow(page);
	for (const how of ["Close", "Escape"] as const) {
		await startRename();
		await goToPage(page, "Skills");
		if (how === "Close") await page.locator(".settings-dialog-close").first().click();
		else await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached", timeout: 5000 });
	}
	await page.context().close();
	console.log("  ok  a rename left open on General: Close there ends it and keeps the name; from Skills, Close and Escape each close the window at once");
}

/** Web search opens with what it showed last time, Your own; Off saved elsewhere meanwhile stays Off, even when the
 * engine's status reports it ready only after the page has read Off. */
async function checkWebSearchKeptAfterOff(browser: Browser): Promise<void> {
	const ENGINE = "http://127.0.0.1:65530";
	const saveSearch = async (body: Record<string, unknown>) => {
		const answer = await authedFetch(`${baseUrl}/api/settings/web-search`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `saving web search ${JSON.stringify(body)}: ${answer.status}`);
	};
	const savedProvider = async () => ((await (await authedFetch(`${baseUrl}/api/settings/web-search`)).json()) as { saved: { provider: string } }).saved.provider;
	await saveSearch({ provider: "searxng", baseUrl: ENGINE });
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	let settingsRead = false;
	let engineAsked = false;
	let engineAnswered = false;
	// Ready until the last part, which types an address of its own.
	let engineReady = true;
	const puts: string[] = [];
	page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/api/settings/web-search")) puts.push(request.postData() ?? ""); });
	page.on("response", (response) => { if (response.request().method() === "GET" && response.url().endsWith("/api/settings/web-search")) settingsRead = true; });
	// The engine this computer started is running and ready at the saved address; its answer waits for the page's own read.
	await page.route((url) => url.pathname === "/api/web-search/searxng/setup", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		engineAsked = true;
		await waitUntil(async () => settingsRead, "the page read its web search settings");
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(engineReady ? { phase: "ready", baseUrl: ENGINE, message: null, running: false } : { phase: "idle", baseUrl: null, message: null, running: false }) });
		engineAnswered = true;
	});
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	await waitUntil(async () => settingsRead && engineAnswered, "Web search read with Your own chosen");
	await closeWindow(page);
	await saveSearch({ provider: "disabled" });
	settingsRead = false;
	engineAsked = false;
	engineAnswered = false;
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	await waitUntil(async () => settingsRead, "Web search read again");
	// The engine's answer, if the page still asks for it, lands after Off was read; the page then has two frames to act on it.
	const twoFrames = () => page.waitForFunction(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
	await twoFrames();
	if (engineAsked) await waitUntil(async () => engineAnswered, "the engine's held answer");
	await twoFrames();
	same(puts, [], "reopened after Off was saved elsewhere: the page saved web search by itself");
	same(await savedProvider(), "disabled", "reopened after Off was saved elsewhere: web search");
	// Reopened with Off shown last time and its read held: greyed, DuckDuckGo and Your own take no press; once read, each works.
	await closeWindow(page);
	let releaseRead = () => {};
	const readReleased = new Promise<void>((done) => { releaseRead = done; });
	let readHeld = false;
	await page.route((url) => url.pathname === "/api/settings/web-search", async (route) => {
		if (route.request().method() !== "GET" || readHeld) return route.fallback();
		const before = await route.fetch();
		// Held once the answer is taken: it is the one from before anything is pressed.
		readHeld = true;
		await readReleased;
		await route.fulfill({ response: before });
	});
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	await waitUntil(async () => readHeld, "the reopened page's read is held");
	const choice = (name: string) => page.locator(".settings-dialog-pane").getByRole("radiogroup", { name: "Web search" }).getByRole("radio", { name, exact: true });
	const segment = (name: string) => page.locator(".settings-dialog-pane label.settings-segment", { hasText: name });
	const address = page.locator("#web-search-base-url");
	same(await waitingPage(page).count(), 1, "reopened while it reads again: Web search greyed and waiting");
	const putsBefore = puts.length;
	await pressAt(page, segment("DuckDuckGo"));
	await pressAt(page, segment("Your own"));
	await twoFrames();
	same([puts.length - putsBefore, await address.count(), await choice("Off").isChecked()], [0, 0, true], "DuckDuckGo and Your own pressed while Web search reads again: saves, the address field, Off still chosen");
	const lateRead = page.waitForResponse((response) => response.request().method() === "GET" && response.url().endsWith("/api/settings/web-search"));
	releaseRead();
	await lateRead;
	await waitUntil(async () => (await waitingPage(page).count()) === 0, "Web search read again");
	const savedHere = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/api/settings/web-search"));
	await segment("DuckDuckGo").click();
	assert((await savedHere).ok(), "choosing DuckDuckGo once read saves");
	same([await choice("DuckDuckGo").isChecked(), await savedProvider()], [true, "duckduckgo"], "DuckDuckGo chosen once read");
	// Your own and an address typed, not saved: they stay as typed (no engine of this computer's is ready to fill one in).
	engineReady = false;
	const putsTyped = puts.length;
	await segment("Your own").click();
	const typed = "http://127.0.0.1:65531";
	await address.fill(typed);
	await twoFrames();
	await twoFrames();
	same([await choice("Your own").isChecked(), await address.inputValue(), puts.length - putsTyped, await savedProvider()], [true, typed, 0, "duckduckgo"], "Your own and an address typed, not saved");
	await saveSearch({ provider: "disabled" });
	await page.context().close();
	console.log("  ok  Web search reopens with Your own it showed, Off saved elsewhere meanwhile stays Off, and the engine's late ready answer saves nothing; while it reads again it is greyed and DuckDuckGo and Your own take no press; once read, DuckDuckGo saves and an address typed under Your own stays as typed");
}

/** Web search kept as Your own at one address, Off saved elsewhere, and the reopening read failing: with an engine of
 * this computer's ready at another address, the page neither asks for it nor saves anything until a read answers. */
async function checkWebSearchFailedReadActsOnNothing(browser: Browser): Promise<void> {
	const KEPT = "http://127.0.0.1:65530";
	const READY = "http://127.0.0.1:65532";
	const saveSearch = async (body: Record<string, unknown>) => {
		const answer = await authedFetch(`${baseUrl}/api/settings/web-search`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `saving web search ${JSON.stringify(body)}: ${answer.status}`);
	};
	const savedProvider = async () => ((await (await authedFetch(`${baseUrl}/api/settings/web-search`)).json()) as { saved: { provider: string } }).saved.provider;
	await saveSearch({ provider: "searxng", baseUrl: KEPT });
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	const pane = page.locator(".settings-dialog-pane");
	const puts: string[] = [];
	page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/api/settings/web-search")) puts.push(request.postData() ?? ""); });
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	await pane.getByRole("radiogroup", { name: "Web search" }).waitFor();
	await waitUntil(async () => (await waitingPage(page).count()) === 0, "Web search read with Your own chosen");
	await closeWindow(page);
	await saveSearch({ provider: "disabled" });
	// From here this computer's engine is ready at another address, and the reopening read fails.
	let engineAsked = 0;
	await page.route((url) => url.pathname === "/api/web-search/searxng/setup", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		engineAsked += 1;
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ phase: "ready", baseUrl: READY, message: null, running: false }) });
	});
	let failRead = true;
	await page.route((url) => url.pathname === "/api/settings/web-search", async (route) => {
		if (route.request().method() !== "GET" || !failRead) return route.fallback();
		await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The settings could not be read." }) });
	});
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	const tryAgain = pane.getByRole("alert").getByRole("button", { name: "Try again", exact: true });
	await tryAgain.waitFor();
	await twoFramesOn(page);
	await twoFramesOn(page);
	same([engineAsked, puts, await savedProvider()], [0, [], "disabled"], "reopened kept as Your own, its read failed: the engine asked, saves sent, web search saved");
	// Read on Try again, the page shows Off, still with nothing saved by itself.
	failRead = false;
	await tryAgain.click();
	await pane.getByRole("radiogroup", { name: "Web search" }).getByRole("radio", { name: "Off", exact: true }).waitFor();
	await twoFramesOn(page);
	same([await pane.getByRole("radiogroup", { name: "Web search" }).getByRole("radio", { name: "Off", exact: true }).isChecked(), engineAsked, puts, await savedProvider()], [true, 0, [], "disabled"], "read on Try again: Off shown, the engine asked, saves sent, web search saved");
	await page.context().close();
	console.log("  ok  Web search kept as Your own whose reopening read fails asks for no engine and saves nothing, with one ready elsewhere; read on Try again it shows the Off saved meanwhile");
}

/** Your own saved at address A, and an engine of this computer already ready at B when Settings opens: General shows Web
 * search, and nothing is saved over A. Control: an engine still starting at the page's first look, ready at B a moment
 * later, is the run the page watched, and its address is saved. */
async function checkWebSearchReadyEngineKeepsSavedAddress(browser: Browser): Promise<void> {
	const SAVED = "http://127.0.0.1:65533";
	const READY = "http://127.0.0.1:65534";
	const saveSearch = async (body: Record<string, unknown>) => {
		const answer = await authedFetch(`${baseUrl}/api/settings/web-search`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `saving web search ${JSON.stringify(body)}: ${answer.status}`);
	};
	const savedSearch = async () => ((await (await authedFetch(`${baseUrl}/api/settings/web-search`)).json()) as { saved: { provider: string | null; baseUrl: string } }).saved;
	const opened = async (running: boolean[]) => {
		const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
		const puts: string[] = [];
		page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/api/settings/web-search")) puts.push(request.postData() ?? ""); });
		// Each read of the engine answers the next of `running`, then ready from there on.
		let engineAsked = 0;
		await page.route((url) => url.pathname === "/api/web-search/searxng/setup", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			const still = running[engineAsked] ?? false;
			engineAsked += 1;
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(still ? { phase: "starting", baseUrl: null, message: null, running: true } : { phase: "ready", baseUrl: READY, message: null, running: false }) });
		});
		await look.openWindow(page, "settings");
		await goToPage(page, "Web search");
		await page.locator(".settings-dialog-pane").getByRole("radiogroup", { name: "Web search" }).waitFor();
		return { page, puts, asked: () => engineAsked };
	};
	await saveSearch({ provider: "searxng", baseUrl: SAVED });
	const first = await opened([]);
	await waitUntil(async () => first.asked() >= 1, "the page asks how this computer's engine stands");
	// The page has taken the ready answer once it says where the engine runs; the save it would make follows in the same turn.
	await first.page.locator(".web-search-searxng-status", { hasText: READY }).waitFor({ timeout: 10000 });
	await twoFramesOn(first.page);
	await twoFramesOn(first.page);
	same([first.puts, await savedSearch()], [[], { provider: "searxng", baseUrl: SAVED }], "Your own saved at A, an engine already ready at B: saves sent, web search saved");
	await first.page.context().close();
	// Control: the engine is still starting when the page first looks, and ready a moment later.
	const watched = await opened([true]);
	await waitUntil(async () => watched.puts.length === 1, "an engine the page saw starting, once ready, is saved");
	await waitUntil(async () => (await savedSearch()).baseUrl === READY, "the engine the page watched is the saved address");
	same((await savedSearch()).provider, "searxng", "the engine the page watched: web search saved as Your own");
	await watched.page.context().close();
	await saveSearch({ provider: "disabled" });
	console.log("  ok  Web search saved as Your own at one address keeps it when Settings opens with this computer's engine already ready at another; an engine the page saw starting is saved once ready");
}

/** A press where a person presses: at the control's place on screen, so a page that waits takes none. */
async function pressAt(page: Page, target: Locator): Promise<void> {
	const box = await target.boundingBox();
	assert(box !== null, "the control to press is on the page");
	await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}
/** A Settings page shown as it was last time while it reads again: greyed, busy, and nothing on it takes a press. */
const waitingPage = (page: Page) => page.locator(".settings-dialog-pane [data-kept-reading][inert][aria-busy=true]");
const twoFramesOn = (page: Page) => page.waitForFunction(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));

/** A read held until released: `hold()` holds the next one, `held` says it is held. */
function heldRead() {
	let release = () => {};
	let holding = false;
	const state = { held: false, next: false };
	return {
		state,
		hold() { state.next = true; state.held = false; },
		release() { release(); },
		async answer<T>(fulfil: () => Promise<T>): Promise<T> {
			if (!state.next || holding) return fulfil();
			state.next = false;
			holding = true;
			const released = new Promise<void>((done) => { release = done; });
			state.held = true;
			await released;
			holding = false;
			return fulfil();
		},
	};
}

/** Phone access stood in for (no tunnel is needed): reopened with off shown last time and its read held, the page is greyed and its switch takes no press; once read, the switch turns it on. */
async function checkPhoneAccessKeptAfterOn(browser: Browser): Promise<void> {
	const status = (enabled: boolean) => ({ enabled, address: enabled ? "100.64.0.1" : null, port: 4000, tunnelAddress: "100.64.0.1", scheme: enabled ? "http" : null, dnsName: null, tlsFallbackReason: null, degradedReason: null, stateFile: enabled ? "valid" : "absent" });
	let enabled = false;
	let enableAsked = 0;
	const read = heldRead();
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname.startsWith("/api/remote/") && url.pathname !== "/api/remote/client-context", async (route) => {
		const where = new URL(route.request().url()).pathname;
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (where === "/api/remote/status") {
			const now = status(enabled);
			return read.answer(() => json(now));
		}
		if (where === "/api/remote/enable") { enableAsked += 1; enabled = true; return json({ status: status(true) }); }
		if (where === "/api/remote/devices") return json({ devices: [] });
		if (where === "/api/remote/rooms") return json({ rooms: [] });
		if (where === "/api/remote/enroll-pending") return json({ pending: [] });
		if (where === "/api/remote/enroll-code") return json({ url: "http://100.64.0.1:4000/pair#code" });
		return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Not here." }) });
	});
	const phoneSwitch = () => page.locator(".settings-dialog-pane").getByRole("checkbox", { name: "Phone access", exact: true });
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await waitUntil(async () => await phoneSwitch().isEnabled() && !(await phoneSwitch().isChecked()), "Phone access read as off");
	same(await waitingPage(page).count(), 0, "Phone access read: the page waits");
	await closeWindow(page);
	read.hold();
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await waitUntil(async () => read.state.held, "the reopened page's read is held");
	same(await waitingPage(page).count(), 1, "reopened while it reads again: Phone access greyed and waiting");
	await pressAt(page, phoneSwitch());
	await twoFramesOn(page);
	same([enableAsked, await phoneSwitch().isChecked()], [0, false], "the switch pressed while Phone access reads again: turned on");
	read.release();
	await waitUntil(async () => (await waitingPage(page).count()) === 0 && await phoneSwitch().isEnabled(), "Phone access read again");
	await phoneSwitch().click();
	await waitUntil(async () => enabled && await phoneSwitch().isChecked(), "Phone access turned on once read");
	same(enableAsked, 1, "turning Phone access on once read: the times it was asked");
	await page.context().close();
	console.log("  ok  Phone access reopens with off shown last time, greyed while it reads again, and its switch takes no press then; once read, the switch turns it on");
}

/** Phone access keeps its devices with its status: reopened while they are read again, the paired phone stands, never a line that none is paired. */
async function checkPhoneAccessDevicesHeld(browser: Browser): Promise<void> {
	const status = { enabled: true, address: "100.64.0.1", port: 4000, tunnelAddress: "100.64.0.1", scheme: "http", dnsName: null, tlsFallbackReason: null, degradedReason: null, stateFile: "valid" };
	const phone = { id: "phone-1", name: "Work phone", capability: "full", createdAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z" };
	let devices: unknown[] = [phone];
	const read = heldRead();
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname.startsWith("/api/remote/") && url.pathname !== "/api/remote/client-context", async (route) => {
		const where = new URL(route.request().url()).pathname;
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (where === "/api/remote/status") return json(status);
		if (where === "/api/remote/devices") {
			const now = devices;
			return read.answer(() => json({ devices: now }));
		}
		if (where === "/api/remote/rooms") return json({ rooms: [] });
		if (where === "/api/remote/enroll-pending") return json({ pending: [] });
		if (where === "/api/remote/enroll-code") return json({ url: "http://100.64.0.1:4000/pair#code" });
		return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Not here." }) });
	});
	const pane = page.locator(".settings-dialog-pane");
	const noneLine = pane.getByText("No devices are paired yet.", { exact: true });
	const phoneRow = pane.locator(".remote-device-row").filter({ hasText: "Work phone" });
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await phoneRow.waitFor({ timeout: 10_000 });
	await closeWindow(page);
	read.hold();
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await waitUntil(async () => read.state.held, "the reopened page's read of its devices is held");
	await twoFramesOn(page);
	same([await phoneRow.count(), await noneLine.count(), await waitingPage(page).count()], [1, 0, 1], "reopened while its devices are read again: the paired phone, the line that none is paired, the page waiting");
	read.release();
	await waitUntil(async () => (await waitingPage(page).count()) === 0, "Phone access read again");
	same([await phoneRow.count(), await noneLine.count()], [1, 0], "read again with the phone paired: its row, the line that none is paired");
	// The control: a page that reads no devices says so.
	await closeWindow(page);
	devices = [];
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await noneLine.waitFor({ timeout: 10_000 });
	await page.context().close();
	console.log("  ok  Phone access reopened while its devices are read again shows the paired phone it showed, greyed, never that none is paired [control] a page that reads none says so");
}

/** Phone access kept as on, turned off elsewhere, and the reopening read failing: the page makes no pairing code and
 * asks for no pairing until a read answers [control] opened while on, it makes one. */
async function checkPhoneAccessFailedReadActsOnNothing(browser: Browser): Promise<void> {
	const status = (enabled: boolean) => ({ enabled, address: enabled ? "100.64.0.1" : null, port: 4000, tunnelAddress: "100.64.0.1", scheme: enabled ? "http" : null, dnsName: null, tlsFallbackReason: null, degradedReason: null, stateFile: enabled ? "valid" : "absent" });
	let enabled = true;
	let failRead = false;
	let pairingAsked = 0;
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname.startsWith("/api/remote/") && url.pathname !== "/api/remote/client-context", async (route) => {
		const where = new URL(route.request().url()).pathname;
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (where === "/api/remote/status") return failRead ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The status could not be read." }) }) : json(status(enabled));
		if (where === "/api/remote/devices") return json({ devices: [] });
		if (where === "/api/remote/rooms") return json({ rooms: [] });
		if (where === "/api/remote/enroll-pending") { pairingAsked += 1; return json({ pending: [] }); }
		if (where === "/api/remote/enroll-code") { pairingAsked += 1; return json({ url: "http://100.64.0.1:4000/pair#code" }); }
		return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Not here." }) });
	});
	const pane = page.locator(".settings-dialog-pane");
	const phoneSwitch = () => pane.getByRole("checkbox", { name: "Phone access", exact: true });
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	await waitUntil(async () => await phoneSwitch().isEnabled() && await phoneSwitch().isChecked(), "Phone access read as on");
	await waitUntil(async () => pairingAsked > 0, "opened while on, the page makes a pairing code");
	await closeWindow(page);
	enabled = false;
	failRead = true;
	pairingAsked = 0;
	await look.openWindow(page, "settings");
	await goToPage(page, "Phone access");
	const tryAgain = pane.getByRole("alert").getByRole("button", { name: "Try again", exact: true });
	await tryAgain.waitFor();
	await twoFramesOn(page);
	await twoFramesOn(page);
	same(pairingAsked, 0, "reopened kept as on, its read failed: the times a pairing code or a pairing was asked for");
	failRead = false;
	await tryAgain.click();
	await waitUntil(async () => await phoneSwitch().isEnabled() && !(await phoneSwitch().isChecked()), "read on Try again: Phone access off");
	await twoFramesOn(page);
	same(pairingAsked, 0, "read on Try again as off: the times a pairing code or a pairing was asked for");
	await page.context().close();
	console.log("  ok  Phone access kept as on whose reopening read fails makes no pairing code and asks for no pairing; read on Try again it shows off [control] opened while on, it makes one");
}

/** Profiles reopened while the list is read again: greyed, New profile takes no press; once read, it opens the name field. */
async function checkProfilesHeld(browser: Browser): Promise<void> {
	const read = heldRead();
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname === "/api/settings/state-profile", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		// A page closed while its read was out has nothing left to answer.
		await read.answer(async () => route.fulfill({ response: await route.fetch() })).catch(() => {});
	});
	const pane = page.locator(".settings-dialog-pane");
	const newProfile = pane.getByRole("button", { name: "New profile", exact: true });
	const nameField = pane.getByRole("textbox", { name: "Name of the new profile", exact: true });
	await look.openWindow(page, "settings");
	await goToPage(page, "Profiles");
	await newProfile.waitFor({ timeout: 10_000 });
	await closeWindow(page);
	read.hold();
	await look.openWindow(page, "settings");
	await goToPage(page, "Profiles");
	await waitUntil(async () => read.state.held, "the reopened page's read of the profiles is held");
	same(await waitingPage(page).count(), 1, "reopened while the profiles are read again: Profiles greyed and waiting");
	await pressAt(page, newProfile);
	await twoFramesOn(page);
	same(await nameField.count(), 0, "New profile pressed while the profiles are read again: the name field");
	read.release();
	await waitUntil(async () => (await waitingPage(page).count()) === 0, "Profiles read again");
	await newProfile.click();
	await nameField.waitFor({ timeout: 10_000 });
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await page.context().close();
	console.log("  ok  Profiles reopened while the list is read again is greyed and New profile takes no press; once read, New profile opens the name field");
}

/** Skills reopened with its read failing reads nothing by itself, on the window's focus or its minute, until Try again
 * has read it [control] once read, the window's focus reads it again. */
async function checkSkillsFailedReadActsOnNothing(browser: Browser): Promise<void> {
	let failRead = false;
	let reads = 0;
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname === "/api/skills", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		reads += 1;
		if (failRead) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The skills could not be read." }) });
		return route.fallback();
	});
	const pane = page.locator(".settings-dialog-pane");
	const skillsRead = () => page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/skills");
	const firstRead = skillsRead();
	await look.openWindow(page, "settings");
	await goToPage(page, "Skills");
	assert((await firstRead).ok(), "Skills read");
	await closeWindow(page);
	failRead = true;
	await look.openWindow(page, "settings");
	await goToPage(page, "Skills");
	const tryAgain = pane.getByRole("button", { name: "Try again", exact: true });
	await tryAgain.waitFor({ timeout: 10_000 });
	const readsAfterFailing = reads;
	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await twoFramesOn(page);
	await twoFramesOn(page);
	same(reads - readsAfterFailing, 0, "Skills whose opening read failed, on the window's focus: the reads it made by itself");
	failRead = false;
	const readOnTryAgain = skillsRead();
	await tryAgain.click();
	assert((await readOnTryAgain).ok(), "Skills read on Try again");
	await twoFramesOn(page);
	same(await tryAgain.count(), 0, "Skills read on Try again: its Try again");
	const readsOnceRead = reads;
	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await waitUntil(async () => reads > readsOnceRead, "once read, the window's focus reads the skills again");
	await page.context().close();
	console.log("  ok  Skills whose reopening read failed reads nothing by itself on the window's focus until Try again has read it [control] once read, the focus reads it again");
}

/** Skills reopened while the library is read again: greyed, Add skill takes no press, then works; a read that fails takes the kept list away and offers Try again. */
async function checkSkillsHeld(browser: Browser): Promise<void> {
	const made = await authedFetch(`${baseUrl}/api/skills`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "kept-check", displayName: "Kept check", description: "A skill for the kept-page check.", instructions: "Say hello." }) });
	assert(made.ok, `making the skill: ${made.status}`);
	const read = heldRead();
	let failNext = false;
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname === "/api/skills", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		if (failNext) {
			failNext = false;
			return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The skills could not be read." }) });
		}
		// A page closed while its read was out has nothing left to answer.
		await read.answer(async () => route.fulfill({ response: await route.fetch() })).catch(() => {});
	});
	const pane = page.locator(".settings-dialog-pane");
	const addSkill = pane.getByRole("button", { name: "Add skill", exact: true });
	const kept = pane.getByText("Kept check", { exact: true });
	await look.openWindow(page, "settings");
	await goToPage(page, "Skills");
	await kept.first().waitFor({ timeout: 10_000 });
	await closeWindow(page);
	read.hold();
	await look.openWindow(page, "settings");
	await goToPage(page, "Skills");
	await waitUntil(async () => read.state.held, "the reopened page's read of the skills is held");
	same([await kept.count() > 0, await waitingPage(page).count()], [true, 1], "reopened while the skills are read again: the kept skill, the page waiting");
	await pressAt(page, addSkill);
	await twoFramesOn(page);
	same(await addSkill.getAttribute("aria-expanded"), "false", "Add skill pressed while the skills are read again: its menu open");
	read.release();
	await waitUntil(async () => (await waitingPage(page).count()) === 0, "Skills read again");
	await addSkill.click();
	await waitUntil(async () => (await addSkill.getAttribute("aria-expanded")) === "true", "Add skill opens its menu once read");
	await page.keyboard.press("Escape");
	// Reopened with its read failing: the kept list goes, the page says why and offers Try again, which reads it.
	await closeWindow(page);
	failNext = true;
	await look.openWindow(page, "settings");
	await goToPage(page, "Skills");
	const tryAgain = pane.getByRole("button", { name: "Try again", exact: true });
	await tryAgain.waitFor({ timeout: 10_000 });
	same(await kept.count(), 0, "Skills whose read failed: the kept skill shown");
	await tryAgain.click();
	await kept.first().waitFor({ timeout: 10_000 });
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await page.context().close();
	const removed = await authedFetch(`${baseUrl}/api/skills/kept-check`, { method: "DELETE" });
	assert(removed.ok, `removing the skill: ${removed.status}`);
	console.log("  ok  Skills reopened while the library is read again shows it greyed and Add skill takes no press, then opens its menu; a read that fails takes the kept list away and Try again reads it");
}

/** A page's opening read that never answers ends, after the limit, in the page's own line with Try again, never a page greyed for good. */
async function checkOpeningReadLimit(browser: Browser): Promise<void> {
	let answer = false;
	const page = await openPage(browser, desktop(1440, 900, LIGHT), "on");
	await page.route((url) => url.pathname === "/api/settings/web-search", async (route) => {
		if (route.request().method() !== "GET" || answer) return route.fallback();
		await new Promise(() => {});
	});
	await look.openWindow(page, "settings");
	await goToPage(page, "Web search");
	const pane = page.locator(".settings-dialog-pane");
	const slow = pane.getByText(OPENING_READ_SLOW_LINE, { exact: true });
	await slow.waitFor({ timeout: 25_000 });
	same(await waitingPage(page).count(), 0, "a read past its limit: the page still waiting");
	answer = true;
	await pane.getByRole("button", { name: "Try again", exact: true }).click();
	await pane.getByRole("radiogroup", { name: "Web search" }).waitFor({ timeout: 10_000 });
	same(await slow.count(), 0, "read on Try again: the line that it didn't load");
	await page.context().close();
	console.log("  ok  a page's opening read that never answers ends in its line that it didn't load in time, with Try again, which reads it");
}

/**
 * Room settings' last page for someone who can't forget the room's conversation (a shared room's member) and for an
 * editor beside them, each with a conversation open and with none, as a shared server says them: the member reads
 * no Forget and no promise that it becomes available, and the page says who can change it; the editor keeps both.
 */
async function checkConversationForMember(browser: Browser): Promise<void> {
	// Every case is read, and the row fails at the end with each one that failed.
	const failed: string[] = [];
	for (const role of ["member", "editor"] as const) {
		for (const open of [true, false]) {
			const at = `the Conversation page, ${open ? "a conversation open" : "none open"}, for ${role === "member" ? "a member" : "an editor"}`;
			const page = await openPage(browser, desktop(1280, 900, LIGHT), "on");
			try {
				// A conversation open when the room has none yet: the fields its page reads.
				const thread = { threadId: "member-row-thread", state: "active", origin: "user", runtime: {}, itemCount: 2, hasUserVisibleTurns: true, preparedByBoundary: null, preparedByCheckpoint: false };
				const as = (room: { displayName?: string; activeThread?: unknown }) => (room.displayName === QUIET_ROOM ? { ...room, activeThread: open ? room.activeThread ?? thread : null, sharing: { yourRole: role, ownerName: "Room Owner", isNew: false, withOthers: true } } : room);
				await page.route(/\/api\/persistent-agents$/, async (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify((await (await route.fetch()).json() as Array<{ displayName?: string }>).map(as)) }));
				await page.route(/\/api\/persistent-agents\/[^/]+\/status$/, async (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(as(await (await route.fetch()).json() as { displayName?: string })) }));
				// Rooms with members are a shared server's: its words, Forget among them.
				await page.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "admin-1", name: "Alex", admin: true } }) }));
				await page.reload();
				await page.locator(".persistent-agent-card").filter({ hasText: QUIET_ROOM }).waitFor({ timeout: 15000 });
				await quiet.openWindow(page, "room");
				await goToPage(page, "Conversation");
				const pane = visible(page, ".settings-dialog-pane .room-settings-section");
				const words = (await pane.innerText()).replace(/\s+/g, " ").trim();
				const forget = await pane.getByRole("button", { name: "Forget", exact: true }).count();
				if (role === "member") {
					assert(!/forget|becomes available/i.test(words), `${at}: it names Forget: ${JSON.stringify(words)}`);
					same(forget, 0, `${at}: Forget buttons`);
					same(await pane.getByText(ROOM_READ_ONLY_LINE, { exact: true }).count(), 1, `${at}: the line saying who can change it`);
					assert(open ? /Open conversation/.test(words) : words.includes("No open conversation yet."), `${at}: what it says of the conversation: ${JSON.stringify(words)}`);
				} else {
					assert(open ? words.includes("Forget the conversation") : words.includes("No open conversation yet. Forget becomes available once the room has one."), `${at}: ${JSON.stringify(words)}`);
					same(forget, open ? 1 : 0, `${at}: Forget buttons`);
					same(await pane.getByText(ROOM_READ_ONLY_LINE, { exact: true }).count(), 0, `${at}: a line saying only others can change it`);
				}
			} catch (error) {
				failed.push((error as Error).message.split("\n")[0]);
			}
			await page.unrouteAll({ behavior: "ignoreErrors" });
			await page.context().close();
		}
	}
	same(failed, [], "the Conversation page's cases that failed");
	console.log("  ok  a shared room's member reads no Forget on Room settings' Conversation page, with a conversation open or none, and the page says who can change it [control] an editor's page offers Forget, or says it becomes available");
}

let model: http.Server | undefined;
try {
	const agents = await import("../src/persistent-agents.js");
	const lookRoom = agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const quietRoom = agents.createPersistentAgentFromScaffoldInput({ displayName: QUIET_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	// A model server is never asked here; two models, one too small for a room's memory, so its line in the list has a reason.
	const modelPort = await freePort();
	model = http.createServer((_req, res) => { res.writeHead(500); res.end(); }).listen(modelPort, "127.0.0.1");
	const appDir = path.join(tempHome, ".exxperts", "app");
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { synthetic: { name: "Synthetic", baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", input: ["text"], contextWindow: 128000, maxTokens: 16384 }, { id: "narrow-model", name: "Narrow Model", input: ["text"], contextWindow: 16000, maxTokens: 4096 }] } } }));
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-synthetic", providerId: "synthetic", label: "Synthetic", roomModels: ["room-model", "narrow-model"], learnModel: "room-model", reviewMemoryModel: "room-model" }] }));
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-synthetic" }));
	await startServer();
	const seed = async (method: "POST" | "PUT" | "DELETE", route: string, body?: unknown) => {
		const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await answer.text();
		assert(answer.ok, `seeding ${route}: ${answer.status} ${text}`);
		return (text ? JSON.parse(text) : {}) as { entry?: { id: string } };
	};
	await seed("POST", "/api/auth/api-key", { provider: "synthetic", key: "synthetic-test-key" });
	const room = `/api/persistent-agents/${encodeURIComponent(lookRoom)}`;
	const made: string[] = [];
	for (const [topic, text] of [["General", "Reports go out on Fridays."], ["Clients", "Acme prefers short summaries."], ["Clients", "Bosch wants German."], ["Style", "Plain words, short sentences."], ["People", "Dana owns the budget."]]) {
		made.push((await seed("POST", `${room}/memory/entries`, { topic, kind: "fact", text, newTopic: true })).entry!.id);
	}
	// The last note into the archive, so three of its topics stay.
	await seed("DELETE", `${room}/memory/entries/${encodeURIComponent(made.at(-1)!)}`);
	(await seed("POST", `/api/persistent-agents/${encodeURIComponent(quietRoom)}/memory/entries`, { topic: "General", kind: "fact", text: "Check the budget sheet.", newTopic: true })).entry!.id;

	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		// Each row runs on its own and the run fails at the end with every row that failed.
		const failed: string[] = [];
		for (const row of [checkRulesUnderSwitch, checkOff, checkModel, checkMemory, checkInstructions, checkRenameLeftOpen, checkWebSearchKeptAfterOff, checkWebSearchFailedReadActsOnNothing, checkWebSearchReadyEngineKeepsSavedAddress, checkPhoneAccessKeptAfterOn, checkPhoneAccessFailedReadActsOnNothing, checkPhoneAccessDevicesHeld, checkProfilesHeld, checkSkillsHeld, checkSkillsFailedReadActsOnNothing, checkOpeningReadLimit, checkConversationForMember]) {
			try {
				await row(browser);
			} catch (error) {
				failed.push(`${row.name}: ${(error as Error).message.split("\n").filter((line, i) => i === 0 || /waiting for/.test(line)).slice(0, 2).join(" ").replace(/\u001b\[\d+m/g, "")}`);
				console.log(`  FAIL ${failed.at(-1)}`);
				for (const context of browser.contexts()) await context.close();
			}
		}
		assert(failed.length === 0, `${failed.length} rows failed:\n${failed.join("\n")}`);
	} finally {
		await browser.close();
	}
	console.log("settings look room pages ui smoke passed");
} finally {
	model?.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
