// Settings and Room settings, in the browser, at desktop and phone width, in
// light and dark: rows sit in soft boxes with no outline, no line between
// them and none under a pane's title, while Memory's notes outside a box keep
// theirs. Both lists keep their order and their default pane, also with the
// panes a remote device or a shared server does not get. Appearance holds the
// theme and the chat width (Theme alone on a phone), and Wide widens the
// room's column and survives a reload and a server restart. Delete conversation in Room
// settings asks the ⋯ menu's question, with its running-answer line, and sends
// one request. Instructions' text wraps before Clear, which sits in its box. Every danger word reads at 4.5:1 in dark, and light keeps its red.
// The gear menu's Theme row holds three icons, and each sets its theme.
// Connectors by keyboard and by touch: Add connector's menu, a connector's page and its Remove question; "Add another header" has its help line's size and colour, underlined.
// What a person does runs twice: in the old look, while it is kept, and in
// the default look every person has. The old look's own boxes, lines and
// reds are read in the old look only.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { CHOOSE_FOLDER } from "../src/room-box/card-text.js";
import { SETTINGS_LOOK_KEY, SETTINGS_LOOK_OLD } from "../../web-ui/src/settings-look.js";
import { chooseDeleteConversation, clickSidebarGear, closeSidebarDrawer, openRoomSettings } from "./smoke-open-app.js";
import { keepARoute } from "./smoke-keep-route.js";
import { CONVERSATION_DELETED_LINE, DELETE_CONVERSATION, DELETE_CONVERSATION_TITLE, deleteConversationBody } from "../../web-ui/src/forget-clears-words.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function same(actual: unknown, expected: unknown, what: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
/** The settings windows' look a check runs in: "old" names the old look in the switch's key, "default" sets no key, as every person has it. */
type Look = "old" | "default";
const LOOKS: readonly Look[] = ["old", "default"];
async function lookContext(browser: Browser, look: Look, options: BrowserContextOptions): Promise<BrowserContext> {
	const context = await browser.newContext({ reducedMotion: "reduce", ...options });
	if (look === "old") await context.addInitScript(([key, old]) => localStorage.setItem(key, old), [SETTINGS_LOOK_KEY, SETTINGS_LOOK_OLD]);
	return context;
}
/** The settings window just opened shows the look the check runs in. */
async function assertWindowLook(page: Page, look: Look, where: string): Promise<void> {
	const dialog = page.locator(".settings-dialog").first();
	await dialog.waitFor({ timeout: 10000 });
	same(await dialog.evaluate((element) => element.classList.contains("settings-look-next")), look === "default", `${where}: the window is in the ${look} look`);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings look ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-look-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const { CONNECTOR_WORDS } = await import("../../web-ui/src/connector-rows.js");

// The old look keeps Web search and Appearance as pages; the new one has both on General.
const SETTINGS_ORDER = {
	old: ["AI models", "Instructions", "Skills", "Connectors", "Web search", "Appearance", "Phone access", "Profiles"],
	default: ["General", "AI models", "Instructions", "Skills", "Connectors", "Phone access", "Profiles"],
} as const satisfies Record<Look, readonly string[]>;
const APPEARANCE_PAGE = { old: "Appearance", default: "General" } as const satisfies Record<Look, string>;
const ROOM_ORDER = ["General", "Files and folders", "Skills", "Connectors", "Memory", "Scheduled", "Archive or delete"];
// Each look's own rooms, so the two passes never share a conversation. No name
// holds another's but the old look's Forget pair, as before: a card is found by
// the words it holds.
const ROOMS = {
	old: { width: "Width Room", forget: "Forget Room", homeForget: "Home Forget Room" },
	default: { width: "Column Room", forget: "Bin Room", homeForget: "Card Room" },
} as const satisfies Record<Look, Record<string, string>>;
// Delete conversation leaves every note, so its question is the same whether the room learned from the chat or not.
const QUIET_BODY = deleteConversationBody();
const RUNNING_BODY = `The response currently being written will be stopped. ${QUIET_BODY}`;
const HOLD = "Hold this answer open.";
const SCHEDULE = { name: "Weekly summary", type: "once", schedule: "+30m", prompt: "Write the weekly summary.", enabled: true };
const BOX = ".settings-rows, .ai-profile-card, .room-skills-rows, .connector-list, .skill-table";
// A task that ran, so the Recent runs list has rows to read.
const RUN = { kind: "scheduled-prompt", status: "succeeded", source: { scheduleId: "gone-task" }, createdAt: "2026-01-05T09:00:00.000Z", updatedAt: "2026-01-05T09:01:00.000Z", finishedAt: "2026-01-05T09:01:00.000Z" };
const RECENT_RUNS = { runs: [{ ...RUN, runId: "run-1" }, { ...RUN, runId: "run-2" }] };

// The model: one short answer, or an answer that stays open until the smoke lets it go.
let releaseHeld: (() => void) | null = null;
function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		const finish = (): void => {
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Answer from the model." } });
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
			sse(res, "message_stop", { type: "message_stop" });
			res.end();
		};
		const lastUser = (JSON.parse(raw || "{}").messages ?? []).filter((message: { role?: string }) => message.role === "user").at(-1);
		if (JSON.stringify(lastUser ?? "").includes(HOLD)) {
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Still writing" } });
			releaseHeld = finish;
		} else finish();
	});
});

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

async function signIn(page: Page): Promise<void> {
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
}

const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 1280) <= 760;

async function openSettings(page: Page): Promise<void> {
	await clickSidebarGear(page);
	await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
	await page.waitForSelector(".settings-overlay", { timeout: 10000 });
}

async function openRoomCardSettings(page: Page, room: string): Promise<void> {
	await closeSidebarDrawer(page);
	await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: room }));
	await page.waitForSelector(".rs-shell", { timeout: 10000 });
}

const navItem = (page: Page, label: string) => page.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${label}$`) }).first();
const navLabels = (page: Page) => page.locator(".settings-dialog-nav-item").allInnerTexts();
const activePane = async (page: Page) => (await page.locator(".settings-dialog-nav-item.active").first().innerText()).trim();

async function goToPane(page: Page, label: string): Promise<void> {
	if (isPhone(page) && await page.locator(".settings-dialog-back").isVisible()) await page.locator(".settings-dialog-back").click();
	await navItem(page, label).click();
	await waitUntil(async () => (await activePane(page)) === label, `the pane ${label} is open`);
}

async function closeDialog(page: Page): Promise<void> {
	await page.locator(".settings-dialog-close").first().click();
	await page.locator(".settings-dialog").first().waitFor({ state: "detached", timeout: 5000 });
}

// What a sighted person gets: the page's colours flattened to sRGB through a
// canvas, so a color-mix reads the same as a hex, and the contrast of a word
// against everything painted behind it.
async function installColourTools(page: Page): Promise<void> {
	// tsx wraps the named functions below in a helper the page does not have.
	await page.evaluate("globalThis.__name = (target) => target");
	await page.evaluate(() => {
		type Rgba = [number, number, number, number];
		const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		const rgba = (colour: string): Rgba => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = colour;
			context.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
			return [r, g, b, a / 255];
		};
		const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
		const behind = (element: Element): Rgba => {
			const layers: Rgba[] = [];
			for (let at: Element | null = element; at; at = at.parentElement) layers.push(rgba(getComputedStyle(at).backgroundColor));
			return layers.reduceRight<Rgba>((under, top) => over(top, under), [255, 255, 255, 1]);
		};
		const luminance = (colour: Rgba): number => {
			const [r, g, b] = colour.slice(0, 3).map((value) => {
				const c = value / 255;
				return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const ratio = (a: Rgba, b: Rgba): number => {
			const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
			return (hi + 0.05) / (lo + 0.05);
		};
		(window as any).__contrast = (element: Element) => {
			const back = behind(element);
			return ratio(over(rgba(getComputedStyle(element).color), back), back);
		};
		(window as any).__fillContrast = (element: Element) => ratio(behind(element), behind(element.parentElement!.closest(".settings-dialog")!));
		(window as any).__stepOn = (element: Element) => ratio(behind(element), behind(element.parentElement!));
		(window as any).__colour = (element: Element) => rgba(getComputedStyle(element).color).slice(0, 3).join(",");
		(window as any).__rgb = (element: Element) => rgba(getComputedStyle(element).color).slice(0, 3);
		(window as any).__line = (colour: string, width: string, style: string) => parseFloat(width) > 0 && style !== "none" && rgba(colour)[3] > 0;
	});
}

// The open pane's boxes and every line a person could see in one. A control
// keeps its edge; a row, a table's head and a title may not have a line.
async function readPane(page: Page) {
	return page.evaluate((selector) => {
		const line = (window as any).__line as (colour: string, width: string, style: string) => boolean;
		const fillContrast = (window as any).__fillContrast as (element: Element) => number;
		const pane = document.querySelector(".settings-dialog-pane")!;
		const shown = (element: Element) => element.getClientRects().length > 0;
		const sides = ["Top", "Right", "Bottom", "Left"] as const;
		const edges = (element: Element, which: readonly (typeof sides)[number][]) => {
			const style = getComputedStyle(element);
			return which.filter((side) => line(style[`border${side}Color`], style[`border${side}Width`], style[`border${side}Style`]));
		};
		const name = (element: Element) => `${element.tagName.toLowerCase()}.${String(element.className).split(" ").join(".")}`;
		const boxes = [...pane.querySelectorAll(selector)].filter(shown);
		const offenders: string[] = [];
		for (const box of boxes) {
			if (edges(box, sides).length > 0) offenders.push(`the box ${name(box)} has an outline`);
			const wide = box.getBoundingClientRect().width * 0.7;
			for (const inner of box.querySelectorAll("*")) {
				if (!shown(inner) || inner.closest("button, input, select, textarea, label.toggle, .ai-profile-models, .settings-segments")) continue;
				if (inner.getBoundingClientRect().width >= wide && edges(inner, ["Top", "Bottom"]).length > 0) offenders.push(`a line on ${name(inner)} in ${name(box)}`);
			}
		}
		for (const head of [...pane.querySelectorAll(".pane-head")].filter(shown)) {
			if (edges(head, sides).length > 0) offenders.push(`a line on ${name(head)}`);
		}
		// Every red word on screen, whichever token paints it.
		const contrast = (window as any).__contrast as (element: Element) => number;
		const rgb = (window as any).__rgb as (element: Element) => [number, number, number];
		const lowReds: string[] = [];
		for (const element of pane.parentElement!.parentElement!.querySelectorAll("*")) {
			const words = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
			if (!shown(element) || !words) continue;
			const [r, g, b] = rgb(element);
			if (r > 150 && r > g * 1.3 && r > b * 1.3 && contrast(element) < 4.5) lowReds.push(`"${element.textContent!.trim().slice(0, 40)}" at ${contrast(element).toFixed(2)}:1`);
		}
		return {
			offenders,
			lowReds,
			boxes: boxes.length,
			lowestFill: Math.min(...boxes.map(fillContrast)),
		};
	}, BOX);
}

async function assertLook(page: Page, where: string, panes: string[], paneWithoutBox: string[]): Promise<void> {
	for (const pane of panes) {
		await goToPane(page, pane);
		// A pane fills in from its own request: its box, or its empty line, is there first.
		if (!paneWithoutBox.includes(pane)) await waitUntil(async () => (await readPane(page)).boxes > 0, `${where}, ${pane} shows a box`);
		const read = await readPane(page);
		same(read.offenders, [], `${where}, ${pane}`);
		same(read.lowReds, [], `${where}, ${pane}: red words under 4.5:1`);
		if (read.boxes > 0) assert(read.lowestFill >= 1.08, `${where}, ${pane}: the box reads as a box, its fill is ${read.lowestFill.toFixed(2)}:1 against the dialog`);
	}
}

// Every connector row, its button included, ends inside the list's box,
// and the pane never scrolls sideways.
async function assertRowsInsideBox(page: Page, where: string): Promise<void> {
	await page.locator(".connector-item", { hasText: "From Claude Desktop" }).waitFor({ timeout: 10000 });
	const read = await page.evaluate(() => {
		const pane = document.querySelector(".settings-dialog-pane")!;
		const box = document.querySelector(".connector-list")!.getBoundingClientRect();
		const past = [...document.querySelectorAll(".connector-item")]
			.filter((row) => row.getBoundingClientRect().right > box.right + 0.5)
			.map((row) => row.querySelector(".connector-item-name-text")?.textContent ?? "?");
		return { past, sideways: pane.scrollWidth - pane.clientWidth };
	});
	same(read.past, [], `${where}: rows that run past the box`);
	assert(read.sideways <= 0, `${where}: the pane scrolls ${read.sideways} px sideways`);
}

const focusedControl = (page: Page) => page.evaluate(() => `${document.activeElement?.getAttribute("role") ?? document.activeElement?.tagName.toLowerCase()}: ${document.activeElement?.textContent?.trim()}`);

async function openConnectorPage(page: Page, name: string): Promise<void> {
	await page.locator(".connector-item", { hasText: name }).locator(".connector-item-hit").click();
	await page.locator(".connector-page").waitFor({ timeout: 5000 });
}
async function backToConnectors(page: Page): Promise<void> {
	await page.locator(".connector-page-back").click();
	await page.locator(".connector-list").waitFor({ timeout: 5000 });
}

// By keyboard alone: Add connector's menu opens on Enter with the focus on its
// first item, End reaches its last, and Escape closes the menu only, with the
// focus back on Add connector. A connector's Remove asks in the app's dialog
// with Cancel focused, and Escape keeps the connector and the Settings window,
// with the focus back on Remove. The open Add connector stands out.
async function assertConnectorsByKeyboard(page: Page, where: string): Promise<void> {
	const add = page.locator(".settings-dialog-pane .pane-head-actions").getByRole("button", { name: "Add connector", exact: true });
	await add.focus();
	await page.keyboard.press("Enter");
	// The new look names its first way for what it lists, the old one for where it is.
	const first = where.startsWith("old look") ? CONNECTOR_WORDS.addWays.directory : CONNECTOR_WORDS.appsToAdd;
	await waitUntil(async () => (await focusedControl(page)) === `menuitem: ${first}`, `${where}: Add connector opened by Enter puts the focus on its first item`);
	// The open button stands out from what is behind it in both schemes, once its fill's short fade has run.
	const stepOn = () => add.evaluate((element) => (window as any).__stepOn(element) as number);
	await waitUntil(async () => (await stepOn()) >= 1.06, `${where}: the open Add connector stands out`).catch(async () => assert(false, `${where}: the open Add connector is ${(await stepOn()).toFixed(2)}:1 against what is behind it`));
	await page.keyboard.press("End");
	same(await focusedControl(page), "menuitem: Program on this computer", `${where}: End reaches the last way`);
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await focusedControl(page)) === "button: Add connector", `${where}: Escape closes the menu and gives the focus back to Add connector`);
	assert(await page.locator(".settings-dialog").isVisible(), `${where}: Escape keeps the Settings window`);
	await page.locator(".connector-item", { hasText: "tickets-server" }).locator(".connector-item-hit").focus();
	await page.keyboard.press("Enter");
	await page.locator(".connector-page").waitFor({ timeout: 5000 });
	await page.locator(".connector-remove-group").getByRole("button", { name: "Remove", exact: true }).focus();
	await page.keyboard.press("Enter");
	await waitUntil(async () => (await focusedControl(page)) === `button: ${CONNECTOR_WORDS.button.keep}`, `${where}: Remove asks with ${CONNECTOR_WORDS.button.keep} focused`);
	await page.keyboard.press("Escape");
	await waitUntil(async () => (await focusedControl(page)) === "button: Remove", `${where}: Escape keeps it and gives the focus back to Remove`);
	assert(await page.locator(".connector-page").isVisible() && await page.locator(".settings-dialog").isVisible(), `${where}: Escape keeps the connector and the Settings window`);
	await backToConnectors(page);
}

// On a phone: Add connector's menu items are 44 px tall; a row's button sits
// level with its name line (the old look's rows: the new look draws its own)
// and the longest tag is never cut; on a failed connector's page the fix
// beside what went wrong takes a touch on its whole height; Remove asks in the
// app's dialog with Cancel and Remove each 44 px tall; and an imported
// connector's closing line stands apart from the box above it, as the pairs do.
async function assertPhoneConnectorParts(page: Page, where: string, look: Look): Promise<void> {
	await page.locator(".settings-dialog-pane .pane-head-actions").getByRole("button", { name: "Add connector", exact: true }).click();
	// The menu grows in from a little smaller: measured once it has opened.
	await page.locator(".ai-profile-menu").evaluate((menu) => Promise.all(menu.getAnimations({ subtree: true }).map((animation) => animation.finished)));
	const items = await page.locator(".ai-profile-menu [role=menuitem]").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
	assert(items.length === 3 && items.every((height) => height >= 44), `${where}: Add connector's items are ${items.join(", ")} px tall on touch`);
	await page.keyboard.press("Escape");
	await page.locator(".ai-profile-menu").waitFor({ state: "detached", timeout: 5000 });
	const levels = await page.locator(".connector-item-row").evaluateAll((rows) => rows.map((one) => {
		const middle = (selector: string) => { const box = one.querySelector(selector)?.getBoundingClientRect(); return box ? box.top + box.height / 2 : null; };
		const button = middle(".connector-item-slot .connector-slot-btn");
		return { name: one.querySelector(".connector-item-name-text")?.textContent ?? "?", off: button === null ? null : Math.abs(button - middle(".connector-item-name")!) };
	}));
	assert(levels.some((one) => one.off !== null), `${where}: a row with a button`);
	if (look === "old") same(levels.filter((one) => one.off !== null && one.off > 1).map((one) => one.name), [], `${where}: rows whose button is off their name line`);
	const tag = await page.locator(".connector-item", { hasText: "From Claude Desktop" }).locator(".connector-item-name .connector-dir-kind").evaluate((element) => ({ text: element.textContent, cut: element.scrollWidth > element.clientWidth }));
	assert(!tag.cut, `${where}: the "${tag.text}" tag is cut short`);
	await openConnectorPage(page, "notes-server");
	// The old look's fix sits in a row of what went wrong; the new look's in the Status row.
	const way = page.locator(`${look === "old" ? ".connector-fact-wrong" : ".connector-fact-status"} .connector-slot-btn`).first();
	await way.waitFor({ timeout: 5000 });
	const reach = await way.evaluate((button) => {
		const { left, width, top, bottom } = button.getBoundingClientRect();
		const lands = (y: number) => button.contains(document.elementFromPoint(left + width / 2, y));
		return { height: bottom - top, above: lands(top + 1), below: lands(bottom - 1) };
	});
	assert(reach.height >= 44 && reach.above && reach.below, `${where}: the ${await way.textContent()} button beside what went wrong takes a touch only ${reach.height} px tall`);
	await page.locator(".connector-remove-group").getByRole("button", { name: "Remove", exact: true }).click();
	const asked = page.locator(".confirm-dialog-backdrop");
	await asked.getByRole("button", { name: CONNECTOR_WORDS.button.keep, exact: true }).waitFor({ timeout: 5000 });
	// The question grows in from a little smaller: measured once it has opened.
	await asked.evaluate((backdrop) => Promise.all(backdrop.getAnimations({ subtree: true }).map((animation) => animation.finished)));
	const sizes = await asked.locator(".rs-btn").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
	assert(sizes.length === 2 && sizes.every((height) => height >= 44), `${where}: ${CONNECTOR_WORDS.button.keep} and Remove are ${sizes.join(", ")} px tall`);
	await asked.getByRole("button", { name: CONNECTOR_WORDS.button.keep, exact: true }).click();
	await asked.waitFor({ state: "detached", timeout: 5000 });
	await backToConnectors(page);
	await openConnectorPage(page, "From Claude Desktop");
	const note = page.locator(".connector-remove-group .connector-note").first();
	await note.waitFor({ timeout: 5000 });
	const gap = await note.evaluate((element) => element.getBoundingClientRect().top - element.closest(".connector-remove-group")!.previousElementSibling!.getBoundingClientRect().bottom);
	assert(gap >= 12, `${where}: the imported connector's note sits ${gap} px under the box above it`);
	await backToConnectors(page);
}

// "Add another header", in the web form's fold, has the help line's size and
// colour, underlined, in the old look (the new one draws its own); on touch a
// header's "×" is 44 px in both.
async function assertAddFormQuiet(page: Page, where: string, look: Look): Promise<void> {
	await page.locator(".settings-dialog-pane .pane-head-actions").getByRole("button", { name: "Add connector", exact: true }).click();
	await page.getByRole("menuitem", { name: "By web address" }).click();
	const form = page.locator(".connector-custom-form");
	await form.waitFor({ timeout: 5000 });
	await form.locator(".connector-oauth-toggle").click();
	const add = form.locator(".connector-header-add");
	await add.waitFor({ timeout: 5000 });
	if (look === "old") {
		const read = await add.evaluate((element) => {
			const help = element.parentElement!.querySelector(".cli-note")!;
			const own = getComputedStyle(element);
			return { line: own.textDecorationLine, size: own.fontSize, colour: (window as any).__colour(element), help: [getComputedStyle(help).fontSize, (window as any).__colour(help)] };
		});
		same([read.line, read.size, read.colour], ["underline", ...read.help], `${where}: "Add another header" has the help line's size and colour, underlined`);
	}
	if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
		const remove = await form.locator(".connector-header-remove").first().evaluate((element) => element.getBoundingClientRect());
		assert(remove.width >= 44 && remove.height >= 44, `${where}: a header's remove button is ${remove.width}x${remove.height} px on touch`);
	}
	// By its word: the old look's foot starts with Cancel, the new one's with Add.
	await form.locator(".settings-form-foot").getByRole("button", { name: CONNECTOR_WORDS.form.cancel, exact: true }).click();
	await form.waitFor({ state: "detached", timeout: 5000 });
}

// Clear hangs in the box's corner: a long line and a long unbroken word wrap
// before it, and no text ever runs under it.
async function assertTextWrapsBeforeClear(page: Page, where: string, boxArea: string): Promise<void> {
	const box = page.locator(`${boxArea} .room-instructions-textarea:visible`);
	const before = await box.inputValue();
	for (const [what, text] of [["a long line", "word ".repeat(400)], ["a long unbroken word", "x".repeat(3000)]] as const) {
		await box.fill(text);
		const clear = page.locator(boxArea).getByRole("button", { name: "Clear", exact: true });
		await clear.waitFor({ timeout: 5000 });
		const clearEdges = await clear.evaluate((element) => { const { left, right } = element.getBoundingClientRect(); return { left, right }; });
		const read = await box.evaluate((element) => {
			const insideLeft = element.getBoundingClientRect().left + element.clientLeft;
			return {
				textEnds: insideLeft + element.clientWidth - parseFloat(getComputedStyle(element).paddingRight),
				scrollBarStarts: insideLeft + element.clientWidth,
				scrolls: element.scrollHeight > element.clientHeight,
				sideways: element.scrollWidth - element.clientWidth,
			};
		});
		assert(read.textEnds <= clearEdges.left, `${where}: with ${what} the text ends at ${read.textEnds}, past Clear at ${clearEdges.left}`);
		assert(read.scrolls, `${where}: ${what} should fill the box until it scrolls`);
		assert(clearEdges.right + 4 <= read.scrollBarStarts, `${where}: with ${what} Clear ends at ${clearEdges.right}, against the scroll bar at ${read.scrollBarStarts}`);
		assert(read.sideways <= 0, `${where}: ${what} runs ${read.sideways} px past the box`);
	}
	// The thinner scroll bar must leave the corner's handle working.
	await assertCornerDrags(page, where, box);
	await box.fill(before);
}

/** The new look's box: taller with more lines, and back with fewer; what it held is put back. */
async function assertGrowsWithWords(where: string, box: Locator): Promise<void> {
	await waitUntil(() => box.isEnabled(), `${where}: the instructions have loaded`);
	const before = await box.inputValue();
	const height = () => box.evaluate((element) => element.getBoundingClientRect().height);
	const rest = await height();
	await box.fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the instructions.`).join("\n"));
	await waitUntil(async () => await height() >= rest + 60, `${where}: twelve lines make the box taller than ${rest} px`);
	await box.fill(before);
	await waitUntil(async () => Math.abs(await height() - rest) <= 1, `${where}: the box goes back to ${rest} px with its words back`);
}

// Dragging the box's corner makes it taller. The box stays disabled, and so
// takes no drag, until its instructions have loaded.
async function assertCornerDrags(page: Page, where: string, box: Locator): Promise<void> {
	await waitUntil(() => box.isEnabled(), `${where}: the instructions have loaded`);
	const corner = await box.boundingBox();
	assert(corner, `${where}: the box has a place on the page`);
	await page.mouse.move(corner.x + corner.width - 3, corner.y + corner.height - 3);
	await page.mouse.down();
	await page.mouse.move(corner.x + corner.width - 3, corner.y + corner.height + 37, { steps: 4 });
	await page.mouse.up();
	const taller = await box.evaluate((element) => element.getBoundingClientRect().height);
	assert(taller >= corner.height + 30, `${where}: dragging the corner left the box at ${taller} px, from ${corner.height}`);
}

async function assertDangerWords(page: Page, where: string): Promise<void> {
	const read = (element: Element) => (window as any).__contrast(element) as number;
	// The red word on Archive or delete, chosen and not.
	const danger = page.locator(".settings-dialog-nav-item.danger");
	await page.mouse.move(0, 0);
	const idle = await danger.evaluate(read);
	assert(idle >= 4.5, `${where}: "Archive or delete" is ${idle.toFixed(2)}:1`);
	await goToPane(page, "Archive or delete");
	await page.mouse.move(0, 0);
	const chosen = await danger.evaluate(read);
	assert(chosen >= 4.5, `${where}: "Archive or delete" on its chosen row is ${chosen.toFixed(2)}:1`);
	await goToPane(page, "Scheduled");
	await page.locator(".room-task-open").first().click({ timeout: 10000 });
	const remove = page.locator(".sched-dialog").getByRole("button", { name: "Delete", exact: true });
	await remove.waitFor({ timeout: 10000 });
	const onBox = await remove.evaluate(read);
	assert(onBox >= 4.5, `${where}: "Delete" in a task's window is ${onBox.toFixed(2)}:1`);
	await page.locator(".sched-dialog").getByRole("button", { name: "Cancel", exact: true }).click();
}

async function chooseTheme(page: Page, theme: "Light" | "Dark" | "System"): Promise<void> {
	await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: theme }).click();
}

async function chatColumnWidth(page: Page): Promise<number> {
	return page.locator(".bubble-row").first().evaluate((element) => Math.round(element.getBoundingClientRect().width));
}

/** Each room made, by name. */
const roomIds = new Map<string, string>();

// In the room with its socket ready: a message sent any sooner goes nowhere.
async function enterRoom(page: Page, room: string): Promise<void> {
	const socketReady = new Promise<void>((resolve) => {
		page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => { if (String(payload).includes('"type":"ready"')) resolve(); }));
	});
	await page.evaluate(() => { location.hash = "#/rooms"; });
	await page.locator(".persistent-agent-card").filter({ hasText: room }).locator(".door-link").first().click();
	await page.locator("textarea").first().waitFor({ timeout: 15000 });
	await socketReady;
}

async function send(page: Page, text: string): Promise<void> {
	await page.locator("textarea").first().fill(text);
	await sendFromBox(page);
}

// So the Conversation pane has a row to show.
async function startConversation(browser: Browser, room: string): Promise<void> {
	const context = await lookContext(browser, "old", { viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	await signIn(page);
	await enterRoom(page, room);
	await send(page, "Open a conversation.");
	await page.getByText("Answer from the model.").first().waitFor({ timeout: 45000 });
	await context.close();
}

// The old look's own boxes, lines and reds are read in that look only; the
// steps a person takes run in both.
async function checkEveryPane(browser: Browser, look: Look): Promise<void> {
	const oldLook = look === "old";
	for (const [device, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
		for (const colorScheme of ["light", "dark"] as const) {
			const context = await lookContext(browser, look, { viewport, colorScheme, hasTouch: device === "phone" });
			const page = await context.newPage();
			await page.route("**/background-runs*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(RECENT_RUNS) }));
			await signIn(page);
			await installColourTools(page);
			const where = `${look} look, ${device} ${colorScheme}`;
			await openSettings(page);
			await assertWindowLook(page, look, `${where} Settings`);
			same(await navLabels(page), [...SETTINGS_ORDER[look]], `${where}: the order of Settings`);
			if (device === "desktop") same(await activePane(page), APPEARANCE_PAGE[look], `${where}: Settings opens on ${APPEARANCE_PAGE[look]}`);
			if (oldLook) await assertLook(page, `${where} Settings`, [...SETTINGS_ORDER.old], ["Instructions"]);
			await goToPane(page, "Instructions");
			// Clear's place in the box's corner is the old look's; the new one sets it under the box, and the box
			// has no handle: it grows with its words (field-sizing, 45-settings-look-room-pages.css).
			if (oldLook) await assertTextWrapsBeforeClear(page, `${where} Settings`, ".settings-overlay .settings-dialog-pane");
			else await assertGrowsWithWords(`${where} Settings`, page.locator(".settings-overlay .settings-dialog-pane .room-instructions-textarea:visible"));
			// A connector that cannot be reached, found by the page's own check, is drawn in its failed look too.
			await goToPane(page, "Connectors");
			await page.locator(".connector-dot-err").first().waitFor({ timeout: 15000 });
			if (oldLook) await assertLook(page, `${where} Settings`, ["Connectors"], []);
			await assertRowsInsideBox(page, `${where} Connectors`);
			if (device === "desktop") await assertConnectorsByKeyboard(page, `${where} Connectors`);
			else await assertPhoneConnectorParts(page, `${where} Connectors`, look);
			await assertAddFormQuiet(page, `${where} Connectors`, look);
			if (device === "phone") await page.locator(".settings-dialog-back").click();
			await closeDialog(page);

			await openRoomCardSettings(page, "Look Room");
			await assertWindowLook(page, look, `${where} Room settings`);
			same(await navLabels(page), ROOM_ORDER, `${where}: the order of Room settings`);
			if (device === "desktop") same(await activePane(page), "General", `${where}: Room settings opens on General`);
			if (oldLook) await assertLook(page, `${where} Room settings`, ROOM_ORDER, []);
			await goToPane(page, "General");
			if (oldLook) await assertTextWrapsBeforeClear(page, `${where} Room settings`, ".room-settings-section:not([hidden])");
			else await assertGrowsWithWords(`${where} Room settings`, page.locator(".room-settings-section:not([hidden]) .room-instructions-textarea:visible"));
			if (oldLook) {
				if (colorScheme === "dark") await assertDangerWords(page, where);
				else {
					await goToPane(page, "Archive or delete");
					same(await page.locator(".settings-dialog-nav-item.danger").evaluate((element) => (window as any).__colour(element)), "180,35,35", `${where}: light keeps its red`);
				}
			}
			await context.close();
			console.log(oldLook
				? `  ok  ${where}: boxes without lines on every pane, the order, the reds`
				: `  ok  ${where}: the order and the pane each window opens on, ${device === "desktop" ? "Instructions' corner drags, Connectors by keyboard" : "Connectors by touch"}, the add form`);
		}
	}
}

async function checkPanesLessDevices(browser: Browser, look: Look): Promise<void> {
	for (const [who, answer] of [
		["a remote device", { remote: true, capability: "read-only" }],
		["a shared server", { remote: false, capability: "full", sharedServer: true, person: { id: "smoke-person", name: "Smoke Person", admin: false }, signOut: null }],
	] as const) {
		const context = await lookContext(browser, look, { viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		await page.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(answer) }));
		await signIn(page);
		await openSettings(page);
		await assertWindowLook(page, look, `${look} look, ${who}`);
		same(await navLabels(page), SETTINGS_ORDER[look].slice(0, -2), `${look} look, ${who}: Settings keeps its order without Phone access and Profiles`);
		const asked: string[] = [];
		page.on("request", (request) => { if (request.method() !== "GET") asked.push(`${request.method()} ${request.url()}`); });
		await goToPane(page, APPEARANCE_PAGE[look]);
		await page.getByRole("group", { name: "Chat width" }).getByRole("button", { name: "Wide" }).click();
		await chooseTheme(page, "Dark");
		await waitUntil(() => page.evaluate(() => document.documentElement.dataset.theme === "dark"), `${look} look, ${who}: Dark applies`);
		same(asked, [], `${look} look, ${who}: Appearance writes nothing to the server`);
		await context.close();
		console.log(`  ok  ${look} look, ${who}: the list keeps its order, Appearance works and asks the server nothing`);
	}
}

async function checkAppearance(browser: Browser, look: Look): Promise<void> {
	const room = ROOMS[look].width;
	const at = (what: string) => `${look} look: ${what}`;
	const context = await lookContext(browser, look, { viewport: { width: 1440, height: 900 }, colorScheme: "light" });
	const page = await context.newPage();
	await signIn(page);
	await enterRoom(page, room);
	await send(page, "First question.");
	await page.getByText("Answer from the model.").first().waitFor({ timeout: 45000 });
	same(await chatColumnWidth(page), 768, at("Standard is the default column"));

	await page.keyboard.press(process.platform === "darwin" ? "Meta+Comma" : "Control+Comma");
	await page.waitForSelector(".settings-overlay", { timeout: 10000 });
	await assertWindowLook(page, look, at("Settings by its keys"));
	await goToPane(page, APPEARANCE_PAGE[look]);
	const widths = page.getByRole("group", { name: "Chat width" });
	const chosen = (group: typeof widths) => group.locator('[aria-pressed="true"]').allInnerTexts();
	// General's first part is Appearance, where the theme is three pictures with no label.
	same(await page.locator(look === "old" ? ".settings-overlay .settings-row-label:visible" : ".settings-overlay .settings-part:first-of-type .settings-row-label:visible").allInnerTexts(), look === "old" ? ["Theme", "Chat width"] : ["Chat width"], at("Appearance holds Theme and Chat width"));
	same(await chosen(widths), ["Standard"], at("Standard is chosen by default"));

	// The theme is the gear menu's one choice: changed here, the menu reads it, and back.
	const themes = page.getByRole("group", { name: "Theme" });
	same((await themes.getByRole("button").allInnerTexts()).map((text) => text.trim()), [look === "old" ? "System" : "Like this device", "Light", "Dark"], at("the theme's choices"));
	await chooseTheme(page, "Dark");
	await waitUntil(() => page.evaluate(() => document.documentElement.dataset.theme === "dark"), at("Dark applies at once"));
	await widths.getByRole("button", { name: "Wide" }).click();
	same(await chosen(widths), ["Wide"], at("Wide is chosen"));
	await closeDialog(page);
	same(await chatColumnWidth(page), 960, at("Wide widens the room's column"));
	same(await page.locator(".bubble:not(.user)").first().evaluate((element) => getComputedStyle(element).maxWidth), "972px", at("the answer keeps its step past the rail"));
	same(await page.locator(".composer-layout").first().evaluate((element) => Math.round(element.getBoundingClientRect().width)), 1008, at("the message box widens with the column"));

	await page.reload();
	await page.locator("textarea").first().waitFor({ timeout: 15000 });
	await page.locator(".bubble-row").first().waitFor({ timeout: 15000 });
	same(await chatColumnWidth(page), 960, at("Wide survives a reload"));

	await stopSmokeServer(server);
	await startServer();
	await signIn(page);
	await enterRoom(page, room);
	await page.locator(".bubble-row").first().waitFor({ timeout: 15000 });
	same(await chatColumnWidth(page), 960, at("Wide survives a server restart"));
	await page.keyboard.press(process.platform === "darwin" ? "Meta+Comma" : "Control+Comma");
	await page.waitForSelector(".settings-overlay", { timeout: 10000 });
	await goToPane(page, APPEARANCE_PAGE[look]);
	same(await chosen(page.getByRole("group", { name: "Chat width" })), ["Wide"], at("the pane still reads Wide after a restart"));
	same(await chosen(page.getByRole("group", { name: "Theme" })), ["Dark"], at("the theme comes back too"));

	// Standard goes back to today's column.
	await page.getByRole("group", { name: "Chat width" }).getByRole("button", { name: "Standard" }).click();
	await closeDialog(page);
	same(await chatColumnWidth(page), 768, at("Standard is the 768 px column again"));
	await context.close();

	const phone = await lookContext(browser, look, { viewport: { width: 390, height: 844 }, hasTouch: true });
	const phonePage = await phone.newPage();
	await signIn(phonePage);
	await openSettings(phonePage);
	await assertWindowLook(phonePage, look, at("a phone's Settings"));
	await goToPane(phonePage, APPEARANCE_PAGE[look]);
	same(await phonePage.locator(look === "old" ? ".settings-overlay .settings-row-label:visible" : ".settings-overlay .settings-part:first-of-type .settings-row-label:visible").allInnerTexts(), look === "old" ? ["Theme"] : [], at("a phone's Appearance holds Theme alone"));
	assert(await phonePage.getByRole("group", { name: "Theme" }).isVisible(), at("a phone offers the theme"));
	const themeHeight = await phonePage.getByRole("button", { name: "Dark", exact: true }).evaluate((element) => element.getBoundingClientRect().height);
	assert(themeHeight >= 38, at(`a phone's theme choice is ${themeHeight} px tall, too small for a finger`));
	assert((await phonePage.getByRole("group", { name: "Chat width" }).count()) === 0, at("a phone is not offered Chat width"));
	await phone.close();
	console.log(`  ok  ${look} look, Appearance: the theme, Wide at 960 px through a reload and a restart, Theme alone on a phone`);
}

// The gear menu's Theme row: three icons on the label's line, each named by
// its word, and each press sets the theme it names (System follows the
// device, in both directions). On a phone each is a finger's 44 px and the
// row stays inside the menu.
async function checkMenuThemeRow(browser: Browser, look: Look): Promise<void> {
	for (const [width, options] of [
		["1280", { viewport: { width: 1280, height: 900 } }],
		["390", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
	] as const) {
		const where = `${look} look, ${width}`;
		const context = await lookContext(browser, look, { ...options, colorScheme: "light" });
		const page = await context.newPage();
		await signIn(page);
		const menu = page.locator(".sidebar-config-menu");
		const themes = menu.getByRole("group", { name: "Theme" });
		const openMenu = async () => {
			if (await menu.count()) return;
			await clickSidebarGear(page);
			await themes.waitFor({ timeout: 5000 });
		};
		await openMenu();
		same(await menu.locator(".menu-row-label").allInnerTexts(), ["Theme"], `${where}: the menu's row is called Theme`);
		const buttons = themes.getByRole("button");
		same(await buttons.evaluateAll((all) => all.map((one) => `${one.getAttribute("aria-label")}:${(one.textContent ?? "").trim()}:${one.querySelector("svg") ? "icon" : "none"}`)), ["System::icon", "Light::icon", "Dark::icon"], `${where}: three icons, named System, Light and Dark`);
		const line = await page.evaluate(() => {
			const label = document.querySelector(".sidebar-config-menu .menu-row-label")!.getBoundingClientRect();
			const group = document.querySelector(".sidebar-config-menu .menu-theme-seg")!.getBoundingClientRect();
			const box = document.querySelector(".sidebar-config-menu")!.getBoundingClientRect();
			return { shared: label.top < group.bottom && group.top < label.bottom, inside: group.left >= box.left && group.right <= box.right };
		});
		assert(line.shared && line.inside, `${where}: the icons share Theme's line inside the menu, got ${JSON.stringify(line)}`);
		if (width === "390") {
			// Measured once the menu's short scale-in has run.
			const sizes = () => buttons.evaluateAll((all) => all.map((one) => { const box = one.getBoundingClientRect(); return Math.min(box.width, box.height); }));
			await waitUntil(async () => (await sizes()).every((size) => size >= 43.5), `${where}: each theme icon is a finger's 44 px`, 5000).catch(async () => assert(false, `${where}: each theme icon is a finger's 44 px, got ${(await sizes()).join(", ")}`));
		}
		const press = async (name: string, device: "light" | "dark", theme: string) => {
			await page.emulateMedia({ colorScheme: device });
			await openMenu();
			await themes.getByRole("button", { name, exact: true }).click();
			await waitUntil(() => page.evaluate((want) => document.documentElement.dataset.theme === want, theme), `${where}: ${name} on a ${device} device`, 5000).catch(() => {});
			same(await page.evaluate(() => document.documentElement.dataset.theme), theme, `${where}: ${name} on a ${device} device gives the ${theme} theme`);
			await openMenu();
			same(await themes.locator('[aria-pressed="true"]').evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))), [name], `${where}: ${name} is the one chosen`);
			await checkMenuRowSpacing(page, `${where}, ${name} chosen, ${theme} theme`, width === "390");
		};
		await press("Dark", "light", "dark");
		await press("System", "light", "light");
		await press("System", "dark", "dark");
		await press("Light", "dark", "light");
		await context.close();
	}
	console.log(`  ok  ${look} look, the gear menu's Theme row: three icons on its line, each sets its theme, a finger's size on a phone, and with a mouse as tall as Settings and Help`);
}

// The menu's Settings and Help stand one under the other, and Theme below them,
// set apart by no more than a rule. With a mouse
// the Theme row is no taller than the others and each icon stays at least
// 24 px in both directions; on a phone every row is a finger's 44 px.
async function checkMenuRowSpacing(page: Page, where: string, finger: boolean): Promise<void> {
	const rows = await page.evaluate(() => {
		const menu = document.querySelector(".sidebar-config-menu")!;
		const items = [...menu.querySelectorAll(".menu-item")];
		return {
			rows: [menu.querySelector(".menu-row"), ...["Settings", "Help"].map((words) => items.find((item) => (item.textContent ?? "").trim().startsWith(words)))].map((row) => { const box = row!.getBoundingClientRect(); return { middle: (box.top + box.bottom) / 2, height: box.height }; }),
			icons: [...menu.querySelectorAll(".menu-theme-seg button")].map((button) => { const box = button.getBoundingClientRect(); return Math.min(box.width, box.height); }),
		};
	});
	const [theme, settings, help] = rows.rows.map((row) => row.middle);
	const [row, apart] = [help - settings, theme - help];
	assert(row > 0 && apart > row && apart - row <= 16, `${where}: Settings, Help and then Theme, set apart by a rule, their middles at ${[theme, settings, help].map((at) => at.toFixed(1)).join(", ")}`);
	assert(rows.icons.length === 3 && rows.icons.every((size) => size >= (finger ? 43.5 : 24)), `${where}: each theme icon is at least ${finger ? 44 : 24} px, got ${rows.icons.join(", ")}`);
	if (finger) assert(rows.rows.every((row) => row.height >= 43.5), `${where}: Theme, Settings and Help are each a finger's 44 px tall, got ${rows.rows.map((row) => row.height).join(", ")}`);
}

async function dialogWords(page: Page) {
	const dialog = page.getByRole("alertdialog");
	await dialog.waitFor({ timeout: 5000 });
	return { text: (await dialog.innerText()).replace(/\s+/g, " ").trim(), red: await dialog.locator(".rs-btn-danger").innerText() };
}
function isPreview(body: string | null): boolean {
	try { return JSON.parse(body ?? "").preview === true; } catch { return false; }
}
const FORGET_WORDS = (body: string) => ({ text: `${DELETE_CONVERSATION_TITLE} ${body} Cancel ${DELETE_CONVERSATION}`, red: DELETE_CONVERSATION });

async function checkForget(browser: Browser, look: Look): Promise<void> {
	const rooms = ROOMS[look];
	const at = (what: string) => `${look} look: ${what}`;
	const context = await lookContext(browser, look, { viewport: { width: 1280, height: 900 } });
	await keepARoute(context);
	const page = await context.newPage();
	const mementos: string[] = [];
	// The deletes sent: the question's own count of what stays (a preview) deletes nothing, so it is not one.
	page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/memento") && !isPreview(request.postData())) mementos.push(request.postData() ?? ""); });
	await signIn(page);

	// In the room, idle: the ⋯ menu's question and the pane's are the same words.
	await enterRoom(page, rooms.forget);
	await send(page, "Keep this for now.");
	await page.getByText("Answer from the model.").first().waitFor({ timeout: 45000 });
	await chooseDeleteConversation(page);
	same(await dialogWords(page), FORGET_WORDS(QUIET_BODY), at("the ⋯ menu's question"));
	await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
	await page.locator('button[aria-label="Room settings"]').first().click();
	await page.waitForSelector(".rs-shell", { timeout: 10000 });
	await assertWindowLook(page, look, at("Room settings from the room"));
	await goToPane(page, "Archive or delete");
	const forgetRow = page.locator(".room-session-section").getByRole("button", { name: DELETE_CONVERSATION, exact: true });
	await forgetRow.click();
	same(await dialogWords(page), FORGET_WORDS(QUIET_BODY), at("the pane's question, idle"));
	assert((await page.locator(".room-session-section").getByText("Forget conversation").count()) === 0, at("the inline confirmation is gone"));
	await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
	await page.getByRole("alertdialog").waitFor({ state: "detached", timeout: 5000 });
	assert(await forgetRow.isVisible(), at("Cancel leaves the pane as it was"));
	same(mementos.length, 0, at("a cancelled question deletes nothing"));
	await closeDialog(page);

	// With an answer running, both add its line.
	await send(page, HOLD);
	await page.getByText("Still writing").first().waitFor({ timeout: 15000 });
	await chooseDeleteConversation(page);
	same(await dialogWords(page), FORGET_WORDS(RUNNING_BODY), at("the ⋯ menu's question while an answer runs"));
	await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
	await page.locator('button[aria-label="Room settings"]').first().click();
	await page.waitForSelector(".rs-shell", { timeout: 10000 });
	await goToPane(page, "Archive or delete");
	await forgetRow.click();
	same(await dialogWords(page), FORGET_WORDS(RUNNING_BODY), at("the pane's question while an answer runs"));

	// Delete from the pane, refused once as when a learn saved a summary that stays since the question: the question
	// comes again with a new count, and its yes carries the key of what that count read.
	let refusedOnce = false;
	await page.route("**/memento", (route) => {
		if (refusedOnce || isPreview(route.request().postData())) return route.continue();
		refusedOnce = true;
		return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Something changed since you chose Delete conversation. Choose it again to see what stays.", code: "forget_question_changed" }) });
	});
	const askedAgain = page.waitForResponse((response) => response.url().endsWith("/memento") && isPreview(response.request().postData()));
	await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
	const counted = (await (await askedAgain).json()) as { questionKey?: unknown };
	same(await dialogWords(page), FORGET_WORDS(RUNNING_BODY), at("the pane's question, asked again after the refusal"));
	assert(typeof counted.questionKey === "string", at("the desktop's count carries the key of what it read"));
	// The yes: one more request, and the room closes as it did.
	await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
	await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
	await page.unroute("**/memento");
	same(mementos.length, 2, at("each yes sends one request"));
	assert(JSON.parse(mementos[1]).conversationId, at("the request names the conversation"));
	same(JSON.parse(mementos[1]).clears, counted.questionKey, at("the yes carries the key of the count it was asked with"));
	releaseHeld?.();
	releaseHeld = null;

	// From the gear on its door, the same question, and the pane says it is done: while an answer still runs there
	// the door's own read of the room carries the running line, then, the answer over, the quiet question.
	const doorRoom = roomIds.get(rooms.homeForget)!;
	await enterRoom(page, rooms.homeForget);
	await send(page, "A conversation to delete from its door.");
	await page.getByText("Answer from the model.").first().waitFor({ timeout: 45000 });
	await send(page, HOLD);
	await page.getByText("Still writing").first().waitFor({ timeout: 15000 });
	await page.getByRole("button", { name: "All rooms", exact: true }).first().click();
	await page.locator(".persistent-agent-card").filter({ hasText: rooms.homeForget }).getByRole("button", { name: "Room settings", exact: true }).waitFor({ timeout: 15000 });
	await openRoomCardSettings(page, rooms.homeForget);
	await assertWindowLook(page, look, at("Room settings from a door"));
	await goToPane(page, "Archive or delete");
	const forget = page.locator(".room-session-section").getByRole("button", { name: DELETE_CONVERSATION, exact: true });
	if (look === "old") {
		await page.locator(".room-session-section").getByText("(in use)").waitFor({ timeout: 15000 });
		await forget.click();
	} else {
		// The new look marks no conversation in use: its question is the sign, asked again until the door's read has the answer running.
		const running = JSON.stringify(FORGET_WORDS(RUNNING_BODY));
		await waitUntil(async () => {
			await forget.click();
			if (JSON.stringify(await dialogWords(page)) === running) return true;
			await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
			await page.getByRole("alertdialog").waitFor({ state: "detached", timeout: 5000 });
			return false;
		}, at("the question from a door knows an answer runs"), 15000);
	}
	same(await dialogWords(page), FORGET_WORDS(RUNNING_BODY), at("the question from a door while an answer runs"));
	await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
	await closeDialog(page);
	// Set again by the model when the held answer began, which the compiler can't see after the reset above.
	(releaseHeld as (() => void) | null)?.();
	releaseHeld = null;
	await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${doorRoom}/status`)).json() as any).activeThread?.inFlight !== true, at("the held answer is over"));
	await page.reload();
	await page.locator(".persistent-agent-card").filter({ hasText: rooms.homeForget }).getByRole("button", { name: "Room settings", exact: true }).waitFor({ timeout: 15000 });
	await openRoomCardSettings(page, rooms.homeForget);
	await goToPane(page, "Archive or delete");
	await page.locator(".room-session-section").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
	same(await dialogWords(page), FORGET_WORDS(QUIET_BODY), at("the question from a door"));
	await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
	await page.getByText(CONVERSATION_DELETED_LINE).waitFor({ timeout: 10000 });
	same(mementos.length, 3, at("a delete from a door sends one request"));
	await context.close();
	console.log(`  ok  ${look} look, Delete conversation: one question from the ⋯ menu and the pane, its running line, one request a yes, asked again when what it counted changed; from a door, the pane says it is done`);
}

async function checkSetWorkspaceLink(browser: Browser, look: Look): Promise<void> {
	const context = await lookContext(browser, look, { viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	await signIn(page);
	await enterRoom(page, "Look Room");
	// A computer whose folder window can't open, as the route answers for one: Choose folder lands on Files and folders, where a path can be typed.
	await page.route("**/api/system/choose-folder", (route) => route.fulfill({ status: 501, contentType: "application/json", body: JSON.stringify({ error: "No folder window here.", code: "unsupported_platform", supported: false, cancelled: false }) }));
	await page.getByRole("button", { name: CHOOSE_FOLDER }).click();
	await page.waitForSelector(".rs-shell", { timeout: 10000 });
	await assertWindowLook(page, look, `${look} look, Choose folder`);
	same(await activePane(page), "Files and folders", `${look} look: Choose folder with no folder window opens Room settings at Files and folders`);
	await closeDialog(page);
	await context.close();
	console.log(`  ok  ${look} look: Choose folder with no folder window lands on Files and folders`);
}

try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const providerPort = (provider.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } },
	}), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const makeRoom = (displayName: string): string => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-claude", model: "claude-fake" } });
		roomIds.set(displayName, agentId);
		return agentId;
	};
	const lookRoom = makeRoom("Look Room");
	for (const look of LOOKS) for (const name of Object.values(ROOMS[look])) makeRoom(name);
	// A connector from Claude Desktop: its row's tag is the longest a row carries.
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ imports: ["claude-desktop"], mcpServers: {} }));
	const desktopDir = path.join(tempHome, "Library", "Application Support", "Claude");
	fs.mkdirSync(desktopDir, { recursive: true });
	fs.writeFileSync(path.join(desktopDir, "claude_desktop_config.json"), JSON.stringify({ mcpServers: { "google-drive": { command: "npx", args: ["-y", "@modelcontextprotocol/server-gdrive"] } } }));

	await startServer();
	const seed = async (method: "POST" | "PUT", route: string, body: unknown): Promise<void> => {
		const answer = await authedFetch(`${baseUrl}${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `seeding ${route}: ${answer.status} ${await answer.text()}`);
	};
	const room = `/api/persistent-agents/${encodeURIComponent(lookRoom)}`;
	await seed("POST", `${room}/memory/entries`, { topic: "General", kind: "fact", text: "Reports go out on Fridays.", newTopic: true });
	await seed("POST", `${room}/memory/entries`, { topic: "Clients", kind: "fact", text: "Acme prefers short summaries.", newTopic: true });
	await seed("POST", `${room}/schedules`, SCHEDULE);
	// Two of each, so the place a line between rows would sit is on screen.
	for (const id of ["cite-sources", "plain-words"]) {
		await seed("POST", "/api/skills", { id, displayName: id, description: "A synthetic skill.", instructions: "Answer plainly." });
		await seed("PUT", `${room}/skill-settings`, { action: "enable", name: id });
	}
	for (const name of ["notes-server", "tickets-server"]) {
		await seed("POST", "/api/mcp/servers", { name, url: "http://127.0.0.1:9/mcp" });
		await seed("PUT", `${room}/mcp-connectors`, { action: "grant", name });
	}

	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		await startConversation(browser, "Look Room");
		for (const look of LOOKS) {
			await checkEveryPane(browser, look);
			await checkPanesLessDevices(browser, look);
			await checkSetWorkspaceLink(browser, look);
			await checkAppearance(browser, look);
		}
		for (const look of LOOKS) await checkMenuThemeRow(browser, look);
		for (const look of LOOKS) await checkForget(browser, look);
	} finally {
		await browser.close();
	}
	console.log("settings look ui smoke passed");
} finally {
	await stopSmokeServer(server);
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
