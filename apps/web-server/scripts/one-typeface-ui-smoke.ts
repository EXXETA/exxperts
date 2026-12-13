// One typeface in the app: every word on every screen is in Sen, the body's
// face, except Home's headline, which stays in the display face (Bandeins
// Strange). The logo is a picture, not words, so it needs no face.
// Styles: the display face is named only in its two @font-face blocks and in
// the --exx-font-display token, and the token is used by Home's headline rule
// alone. Pages: at 1280 px with a mouse and at 390 px with touch, What's new,
// All rooms with the sidebar, the new-room window, Room settings with every
// pane, Home, Scheduled, Usage, Help, Settings with every pane, a room with an
// answer that holds headings, its menu, a work card's ask, its files and a
// file in the viewer: the computed font-family of every element that shows
// words (its own text, a field's value or placeholder, or a ::before or
// ::after with words) does not start with the display face; Home's headline
// does; and each title and head the display face drew (HEADINGS) keeps one of
// Sen's bold weights, 600 to 800.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { routePageSocket } from "./page-socket.js";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { clickInSidebar, clickSidebarGear, closeSidebarDrawer, openRoomSettings } from "./smoke-open-app.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function same(actual: unknown, expected: unknown, what: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
const ok = (what: string) => console.log(`  ok  ${what}`);

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const stylesDir = path.join(repoRoot, "apps", "web-ui", "src", "styles");

// Every screen is swept before the row fails, so one run names every place the display face shows.
const wrong: string[] = [];

// Home's headline: the one place on the page the display face stays.
const HEADLINE_FILE = "43-home.css";
const HEADLINE_SELECTOR = ".landing.home-view .landing-hero h1";

/** Each place a style file names the display face or its token, as "file: rule's selector". */
function displayFaceInStyles(files: { name: string; css: string }[]): string[] {
	const found: string[] = [];
	for (const { name, css } of files) {
		const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
		// Each innermost block with the selector before it; @font-face's own blocks are named as such.
		for (const block of bare.matchAll(/([^{};]*)\{([^{}]*)\}/g)) {
			const [selector, body] = [block[1]!.trim().replace(/\s+/g, " "), block[2]!];
			if (selector === "@font-face") {
				if (/bandeins/i.test(body)) found.push(`${name}: @font-face ${/bandeins strange variable/i.test(body) ? "variable" : "static"}`);
				continue;
			}
			for (const declaration of body.split(";")) {
				if (!/bandeins|--exx-font-display/i.test(declaration)) continue;
				found.push(declaration.split(":")[0]!.trim() === "--exx-font-display" ? `${name}: the token` : `${name}: ${selector}`);
			}
		}
	}
	return found;
}

function checkStyles(): void {
	const files = fs.readdirSync(stylesDir).filter((name) => name.endsWith(".css")).sort().map((name) => ({ name, css: fs.readFileSync(path.join(stylesDir, name), "utf8") }));
	const named = displayFaceInStyles(files);
	const expected = ["01-base.css: @font-face static", "01-base.css: @font-face variable", "01-base.css: the token", `${HEADLINE_FILE}: ${HEADLINE_SELECTOR}`];
	if (JSON.stringify(named) !== JSON.stringify(expected)) wrong.push(`the styles name the display face at ${JSON.stringify(named)}, expected ${JSON.stringify(expected)}`);
	// The check itself: a family line in a rule and a font shorthand through the token are both found.
	same(displayFaceInStyles([{ name: "99-probe.css", css: '.a h2 { font-family: "Bandeins Strange", "Sen", sans-serif; }\n.b { font: 600 16px/24px var(--exx-font-display); }\n.c { font-family: var(--exx-font-sans); }' }]), ["99-probe.css: .a h2", "99-probe.css: .b"], "the style check finds a family line and a shorthand");
	ok("styles: read where the display face is named, and the check finds a family line and a shorthand");
}

checkStyles();
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("one typeface ui smoke: the page half skipped (Chromium not installed)");
		process.exit(0);
	}
}

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-one-typeface-")));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const ROOM = "Harbour Room";
const OTHER_ROOMS = ["Client Notes", "Travel Plans"];
const ANSWER = ["# Harbour plan", "", "## This week", "", "### Monday", "", "#### Tides", "", "High water at six.", ""].join("\n");
const SETTINGS_PANES = ["General", "AI models", "Instructions", "Skills", "Connectors", "Phone access", "Profiles"];
const ROOM_PANES = ["General", "Files and folders", "Skills", "Connectors", "Memory", "Scheduled", "Archive or delete"];
const DEVICES = [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]] as const;

// A model that answers every message with the same Markdown, its headings included.
const provider = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		const sse = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
		sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ANSWER } });
		sse("content_block_stop", { type: "content_block_stop", index: 0 });
		sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse("message_stop", { type: "message_stop" });
		res.end();
	});
});

// The titles and heads the display face drew: in Sen each keeps one of its bold weights, 600 to 800.
const HEADINGS = [
	".topbar .title", ".empty h2", ".landing h1", ".md :is(h1, h2, h3, h4)", ".bubble :is(h1, h2, h3)",
	".settings-dialog-title", ".pane-head h2", ".room-settings-title-row h2", ".room-settings-head h2", ".help-head h2",
	".whats-new-title", ".whats-new-release-version", ".att-title", ".mermaid-viewer-head h2", ".dashboard h2", ".standalone-title",
	".creator-head h2", ".agent-details-head h2", ".maintain-confirm-card h2", ".maintain-action-title", ".recent-block .recent-title",
	".settings-group-kicker", ".room-connector-group-title", ".usage-page .usage-figure",
].join(", ");

/** Every element on the page that shows words in the display face, as "tag.class: words"; how many showed words; and each heading drawn lighter or heavier than Sen's bold. */
async function displayFaceWords(page: Page): Promise<{ found: string[]; read: number; light: string[] }> {
	// No named functions inside: the smoke's compiler would wrap them in a helper the page lacks.
	return page.evaluate((headings) => {
		const display = /^["']?bandeins/i;
		const found: string[] = [];
		const light: string[] = [];
		let read = 0;
		for (const element of document.querySelectorAll("body *")) {
			if (element.getClientRects().length === 0) continue;
			const style = getComputedStyle(element);
			const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "").join("").trim();
			const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? (element.value || element.placeholder).trim() : "";
			const words = own || field;
			const name = `${element.tagName.toLowerCase()}${[...element.classList].map((one) => `.${one}`).join("")}`;
			if (words) {
				read++;
				if (display.test(style.fontFamily.trim())) found.push(`${name}: ${words.slice(0, 40)}`);
				if (element.matches(headings) && (Number(style.fontWeight) < 600 || Number(style.fontWeight) > 800)) light.push(`${name} ${style.fontWeight}: ${words.slice(0, 40)}`);
			}
			for (const pseudo of ["::before", "::after"]) {
				const drawn = getComputedStyle(element, pseudo);
				if (!/^["'].*\S.*["']$/.test(drawn.content)) continue;
				read++;
				if (display.test(drawn.fontFamily.trim())) found.push(`${name}${pseudo}: ${drawn.content.slice(0, 40)}`);
			}
		}
		return { found, read, light };
	}, HEADINGS);
}

const headline = (page: Page) => page.locator(HEADLINE_SELECTOR);
let screens = 0;
/** The screen as it is now has no words in the display face but Home's headline. */
async function sweep(page: Page, where: string): Promise<void> {
	const { found, read, light } = await displayFaceWords(page);
	const kept = (await headline(page).count()) ? `h1: ${(await headline(page).innerText()).trim().slice(0, 40)}` : null;
	assert(read > 0, `${where}: the sweep read words on the page`);
	for (const one of found.filter((one) => one !== kept)) wrong.push(`${where}: ${one}`);
	for (const one of light) wrong.push(`${where}: a heading outside Sen's bold weights, ${one}`);
	screens++;
}

const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 1280) <= 760;
const navItem = (page: Page, label: string) => page.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${label}$`) }).first();
async function goToPane(page: Page, label: string): Promise<void> {
	if (isPhone(page) && await page.locator(".settings-dialog-back").isVisible()) await page.locator(".settings-dialog-back").click();
	await navItem(page, label).click();
	await waitUntil(async () => (await page.locator(".settings-dialog-nav-item.active").first().innerText()).trim() === label, `the pane ${label} is open`);
	let last = "";
	await waitUntil(async () => {
		const now = await page.locator(".settings-dialog-pane").first().innerText();
		const steady = now === last && !/Loading…|Reading…/.test(now);
		last = now;
		return steady;
	}, `the pane ${label} has settled`);
}
async function closeDialog(page: Page): Promise<void> {
	if (isPhone(page) && await page.locator(".settings-dialog-back").isVisible()) await page.locator(".settings-dialog-back").click();
	await page.locator(".settings-dialog-close").first().click();
	await page.locator(".settings-dialog").first().waitFor({ state: "detached", timeout: 5000 });
}
const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);

let server: ChildProcessWithoutNullStreams | null = null;
let roomId = "";

async function walk(browser: Browser): Promise<void> {
	const [major, minor] = (JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version as string).split(".").map(Number);
	for (const [device, viewport] of DEVICES) {
		const context = await browser.newContext({ reducedMotion: "reduce", viewport, colorScheme: "light", hasTouch: device === "phone", isMobile: device === "phone" });
		try {
			const page = await context.newPage();
			const socket = await routePageSocket(page);
			const where = device;
			// What's new opens on a sign-in after an update: the record says the last minor line was seen.
			fs.writeFileSync(path.join(appDir, "whats-new.json"), JSON.stringify({ acknowledgedVersion: `${major}.${Math.max(minor! - 1, 0)}.0` }), { mode: 0o600 });
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			const whatsNew = page.locator(".whats-new-dialog");
			await whatsNew.locator(".whats-new-release-version").first().waitFor({ timeout: 15000 });
			await sweep(page, `${where} What's new`);
			await page.locator(".whats-new-close").click();
			await whatsNew.waitFor({ state: "detached", timeout: 5000 });

			await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).waitFor({ timeout: 15000 });
			await sweep(page, `${where} All rooms`);
			if (isPhone(page)) {
				await page.getByRole("button", { name: "Show sidebar" }).first().click();
				await page.locator(".rooms-sidebar .rooms-sidebar-name").first().waitFor({ timeout: 5000 });
				await sweep(page, `${where} the sidebar`);
				await closeSidebarDrawer(page);
			}

			await page.locator(".home-new-room").click();
			await page.locator(".create-room-overlay .create-room-actions").waitFor({ timeout: 5000 });
			await sweep(page, `${where} New room`);
			await page.locator(".create-room-actions").getByRole("button", { name: "Cancel" }).click();
			await page.locator(".create-room-overlay").waitFor({ state: "detached", timeout: 5000 });

			await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: ROOM }));
			await page.waitForSelector(".rs-shell", { timeout: 10000 });
			for (const pane of ROOM_PANES) {
				await goToPane(page, pane);
				await sweep(page, `${where} Room settings, ${pane}`);
			}
			await closeDialog(page);

			await go(page, "#/");
			await headline(page).waitFor({ timeout: 15000 });
			const face = await headline(page).evaluate((element) => getComputedStyle(element).fontFamily.split(",")[0]!.trim().replace(/^["']|["']$/g, ""));
			same(face, "Bandeins Strange Variable", `${where}: Home's headline is in the display face`);
			await page.getByRole("heading", { name: "Open items" }).waitFor({ timeout: 15000 });
			await sweep(page, `${where} Home`);

			await go(page, "#/scheduled");
			await page.getByText("Weekly summary").first().waitFor({ timeout: 15000 });
			await sweep(page, `${where} Scheduled`);

			await clickSidebarGear(page);
			await page.locator(".sidebar-config-menu").waitFor({ timeout: 5000 });
			await sweep(page, `${where} the gear's menu`);
			const help = page.getByRole("menuitem", { name: "Help" });
			if (isPhone(page)) await help.click();
			else await help.hover();
			await page.getByRole("menuitem", { name: "How it works" }).click();
			await page.locator(".help-head").waitFor({ timeout: 5000 });
			await sweep(page, `${where} Help`);
			await page.locator(".help-head").getByRole("button", { name: "Close" }).click();
			await page.locator(".help-head").waitFor({ state: "detached", timeout: 5000 });
			await clickSidebarGear(page);
			await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
			await page.waitForSelector(".settings-overlay", { timeout: 10000 });
			for (const pane of SETTINGS_PANES) {
				await goToPane(page, pane);
				await sweep(page, `${where} Settings, ${pane}`);
			}
			await closeDialog(page);
			await closeSidebarDrawer(page);

			// A room: an answer with headings, the room's menu, a work card's ask, Files and a file in the viewer.
			await go(page, `#/room/${encodeURIComponent(roomId)}`);
			await page.locator(".topbar .attachments-entry").waitFor({ timeout: 30000 });
			await page.locator("textarea").first().fill(`Plan the week (${device}).`);
			await sendFromBox(page);
			const answer = page.locator(".md h4", { hasText: "Tides" }).last();
			await answer.waitFor({ timeout: 30000 });
			await page.locator(".send-btn").first().waitFor({ timeout: 30000 });
			await sweep(page, `${where} a room with an answer that holds headings`);
			const more = page.getByRole("button", { name: "More for this room", exact: true });
			await more.click();
			await page.getByRole("menu", { name: "More for this room", exact: true }).waitFor({ timeout: 5000 });
			await sweep(page, `${where} the room's menu`);
			await page.keyboard.press("Escape");
			await waitUntil(() => socket.readies() > 0, `${where}: the room's connection is ready`, 10000);
			socket.send({ type: "ui_request", kind: "confirm", id: `face-ask-${device}`, title: "Run this command?", message: "echo tides" });
			const ask = page.locator(".wk-ask").last();
			await ask.locator(".wk-btn.primary").waitFor({ timeout: 5000 });
			await sweep(page, `${where} a work card's ask`);
			await ask.locator(".wk-btn:not(.primary)").click();
			await ask.locator(".wk-btn.primary").waitFor({ state: "detached", timeout: 10000 });
			await page.locator(".attachments-entry").click();
			const notes = page.locator(".attachments-panel .att-row").filter({ hasText: "tide-notes.md" });
			await notes.waitFor({ timeout: 10000 });
			await sweep(page, `${where} Files`);
			await notes.locator(".att-row-open").click();
			const viewer = page.locator("aside.artifact-viewer");
			await viewer.getByRole("button", { name: "More for this file" }).waitFor({ timeout: 10000 });
			await sweep(page, `${where} a file in the viewer`);
			// Usage once the room has answered, so it has figures to show.
			await go(page, "#/dashboard");
			await page.locator(".usage-page .usage-figure").first().waitFor({ timeout: 15000 });
			await sweep(page, `${where} Usage`);
			if (!isPhone(page)) {
				await clickInSidebar(page, page.locator(".product-nav").getByRole("button", { name: "Home", exact: true }));
				await headline(page).waitFor({ timeout: 15000 });
				await sweep(page, `${where} Home with the sidebar's rooms`);
			}
			ok(`${where}: walked every screen`);
		} finally {
			await closeContext(context);
		}
	}
}

let browser: Browser | null = null;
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
	for (const name of [ROOM, ...OTHER_ROOMS]) {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: { provider: "fake-claude", model: "claude-fake" } });
		if (name === ROOM) roomId = id;
	}

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 100 });
	const seed = async (route: string, body: unknown): Promise<void> => {
		const answer = await authedFetch(`${baseUrl}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `seeding ${route}: ${answer.status} ${await answer.text()}`);
	};
	const room = `/api/persistent-agents/${encodeURIComponent(roomId)}`;
	await seed(`${room}/schedules`, { name: "Weekly summary", type: "once", schedule: "+30m", prompt: "Write the weekly summary.", enabled: true });
	await seed(`${room}/memory/entries`, { kind: "item", text: "Send the weekly summary to the team." });
	await seed(`${room}/files`, { filename: "tide-notes.md", contentBase64: Buffer.from("# Tide notes\n\n## Monday\n\nHigh water at six.\n").toString("base64") });

	browser = await chromium.launch();
	await walk(browser);
	assert(screens >= 40, `the walk swept every screen at both widths, got ${screens}`);
	same(wrong, [], "the display face beside Home's headline");
	ok("styles and pages: no words in the display face but Home's headline");
	console.log(`one typeface ui smoke passed (${screens} screens)`);
} finally {
	if (browser) await closeBrowser(browser);
	await stopSmokeServer(server);
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
