// A room's door on a real All rooms: its memory line's words and its buttons.
// Two rooms, one fresh and one with three remembered conversations waiting.
// On the desktop the room learns from the chat, so its door has no memory
// line and no Maintain; where they stay (the page told it is on a shared
// server), the memory line says "nothing to memorize" and "3 to memorize",
// the bar is named "Conversations to memorize: N of <limit>", and Maintain is
// the button family's small size, Sen Medium 13px, 28px tall on a desktop and
// 44px at phone width, a finger's target. A long name wraps inside its door.
// A full room on a phone, 20 conversations waiting and a name of three lines,
// keeps Maintain on its door, where a tap opens Maintain: the room itself
// opens no new conversation until it is memorized.
// New room's dialog has its buttons in Sen too, not the display face. The
// one-line form, drawn when the status has no hard cap, is never sent by this
// server; its words are checked by taking the hard cap out of the status
// answers the page reads; that and the shared server's client context are the
// stubs in this smoke.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("home card look smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-home-card-look-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "fake-claude", model: "claude-fake" };
// No message is ever sent, so the provider's address is never called.
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
	providers: { "fake-claude": { name: "Fake Claude", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } },
}, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
	{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
] }, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

const agents = await import("../src/persistent-agents.js");
const roomModels = await import("../src/room-models.js");
const conversationPage = (id: string, title: string) => [`### ${id} | CLOSED | 2026-09-09 | ${title}`, "", `**Session arc:** ${title}.`, "", "**Body:**", `- ${title}.`, "", "**Parked:**", "None", ""].join("\n");
function createRoom(name: string, pages: string[]): void {
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(agentId, { conversation: MODEL, memory: MODEL });
	if (pages.length === 0) return;
	const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
	const text = fs.readFileSync(l1bPath, "utf-8");
	const recent = /^##\s+Recent Context\s*$/m.exec(text);
	assert(recent, "the scaffold has a Recent Context section");
	fs.writeFileSync(l1bPath, `${text.slice(0, recent.index + recent[0].length)}\n\n${pages.join("\n")}\n`, "utf-8");
}
createRoom("Fresh Room", []);
createRoom("Client Notes", [conversationPage("RC-0001", "The kickoff call"), conversationPage("RC-0002", "The budget review"), conversationPage("RC-0003", "The venue plan")]);

type ButtonLook = { text: string; fontFamily: string; fontSize: string; fontWeight: string; height: number; fitsOneLine: boolean };
/** What a button shows: its computed face, size and weight, its height, and whether its words fit on one line. */
async function buttonLook(page: Page, selector: string): Promise<ButtonLook> {
	return page.locator(selector).first().evaluate((el) => {
		const style = getComputedStyle(el);
		const box = el.getBoundingClientRect();
		const range = document.createRange();
		range.selectNodeContents(el);
		const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
		return { text: (el.textContent ?? "").trim(), fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, height: Math.round(box.height * 10) / 10, fitsOneLine: lines === 1 && el.scrollWidth <= el.clientWidth };
	});
}
const firstFace = (fontFamily: string) => fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");

const card = (name: string) => `.persistent-agent-card:has(h2:text-is("${name}"))`;
// A desktop has the family's small 28px; at phone width a finger needs 44.
const buttonHeight = (width: number) => (width === 390 ? 44 : 28);

/** A signed-in All rooms; `beforeLoad` runs on the page first, so a route it adds sees the page's first requests. */
async function openHome(browser: Browser, width: number, colorScheme: "light" | "dark", beforeLoad?: (page: Page) => Promise<unknown>) {
	const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width, height: 900 }, colorScheme });
	const page = await context.newPage();
	await beforeLoad?.(page);
	await markWhatsNewSeen(baseUrl);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	return { context, page };
}
/** The page told it is on a shared server, where Remember, Memorize and Maintain stay; the rest of the answer is the server's own. */
async function asSharedServer(page: Page): Promise<void> {
	await page.route(/\/api\/remote\/client-context$/, async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), sharedServer: true } });
	});
}
/** A door drawn, then the fonts its drawing asked for. A door's insides wait for the browser's next drawing after it is
 *  put in (content-visibility: auto), and until then a door sized by them has no height, while the part inside already
 *  has a box: so the wait is for the part to be drawn, not only there. */
async function waitForDrawn(part: Locator, what: string): Promise<void> {
	await part.waitFor({ timeout: 20_000 });
	await waitUntil(() => part.evaluate((element) => element.checkVisibility({ contentVisibilityAuto: true })), `${what} is drawn`);
}
/** Both doors drawn: their memory line where it shows (a shared server), else their link. */
async function waitForCards(page: Page, shared = false): Promise<void> {
	for (const name of ["Fresh Room", "Client Notes"]) await waitForDrawn(page.locator(shared ? `${card(name)} .door-memory .memory-meter-checkpoint` : `${card(name)} .door-link`).first(), `${name}'s door`);
	await page.evaluate(() => document.fonts.ready);
}

// A long name, to wrap: set on the page's own heading and put back after.
const LONG_NAME = "The quarterly planning room for the northern region's client contracts";
/** A long name wraps inside its door: every line of it within the door's box. */
async function checkLongName(page: Page, where: string): Promise<void> {
	const read = await page.evaluate((long) => {
		const heading = document.querySelector(".persistent-agent-card h2")!;
		const before = heading.textContent;
		heading.textContent = long;
		const range = document.createRange();
		range.selectNodeContents(heading);
		const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
		const door = heading.closest(".persistent-agent-card")!.getBoundingClientRect();
		const out = { lines: new Set(lines.map((rect) => Math.round(rect.top))).size, inside: lines.every((rect) => rect.left >= door.left && rect.right <= door.right + 0.5 && rect.bottom <= door.bottom), sideways: document.documentElement.scrollWidth - window.innerWidth };
		heading.textContent = before;
		return out;
	}, LONG_NAME);
	assert(read.lines > 1 && read.inside && read.sideways <= 0, `${where}: a long name wraps inside its door, got ${JSON.stringify(read)}`);
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let browser: Browser | undefined;
try {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);

	browser = await chromium.launch();

	// The memory line's words, in the bar form, and the bar's name.
	{
		const { context, page } = await openHome(browser, 1440, "light", asSharedServer);
		await waitForCards(page, true);
		const labelOf = (name: string) => page.locator(`${card(name)} .memory-meter-label`).textContent().then((text) => (text ?? "").trim());
		const barNameOf = (name: string) => page.locator(`${card(name)} .memory-meter-track`).getAttribute("aria-label");
		const fresh = await labelOf("Fresh Room");
		assert(fresh === "nothing to memorize", `a fresh room's memory line says "nothing to memorize", got ${JSON.stringify(fresh)}`);
		const three = await labelOf("Client Notes");
		assert(three === "3 to memorize", `a room with three waiting says "3 to memorize", got ${JSON.stringify(three)}`);
		const limit = await page.locator(`${card("Client Notes")} .memory-meter-track`).getAttribute("aria-valuemax");
		assert(limit && Number(limit) > 3, `the bar has a limit above the count, got ${JSON.stringify(limit)}`);
		const barName = await barNameOf("Client Notes");
		assert(barName === `Conversations to memorize: 3 of ${limit}`, `the bar is named for what it counts, got ${JSON.stringify(barName)}`);
		const freshBarName = await barNameOf("Fresh Room");
		assert(freshBarName === `Conversations to memorize: 0 of ${limit}`, `the fresh room's bar says 0, got ${JSON.stringify(freshBarName)}`);
		await closeContext(context);
		console.log("ok the bar form says \"nothing to memorize\" and \"3 to memorize\", and the bar's name follows");
	}

	// The one-line form: the same words, then the memory's age.
	{
		const dropHardCap = (value: unknown): void => {
			if (!value || typeof value !== "object") return;
			const memory = (value as { memoryStatus?: Record<string, unknown> }).memoryStatus;
			if (memory && typeof memory === "object") delete memory.recentContextHardCap;
			for (const child of Object.values(value)) dropHardCap(child);
		};
		const { context, page } = await openHome(browser, 1440, "light", async (page) => {
			await asSharedServer(page);
			await page.route(/\/api\/persistent-agents(\/|\?|$)/, async (route) => {
				const response = await route.fetch();
				if (route.request().method() !== "GET" || !(response.headers()["content-type"] ?? "").includes("json")) return route.fulfill({ response });
				const body = await response.json();
				dropHardCap(body);
				await route.fulfill({ response, json: body });
			});
		});
		await waitForCards(page, true);
		const lineOf = (name: string) => page.locator(`${card(name)} .door-memory > .memory-meter-checkpoint`).textContent().then((text) => (text ?? "").trim());
		assert(await page.locator(".memory-meter-track").count() === 0, "with no hard cap in the status, no card draws the bar");
		const fresh = await lineOf("Fresh Room");
		assert(fresh === "nothing to memorize · no memories saved yet", `a fresh room's one line, got ${JSON.stringify(fresh)}`);
		const three = await lineOf("Client Notes");
		assert(/^3 to memorize · (no memories saved yet|memory saved .+)$/.test(three), `a room with three waiting, one line, got ${JSON.stringify(three)}`);
		await closeContext(context);
		console.log("ok the one-line form starts with the same words");
	}

	// The doors at desktop and phone width, light and dark.
	for (const width of [1440, 390]) {
		for (const colorScheme of ["light", "dark"] as const) {
			const where = `${width}px ${colorScheme}`;
			const { context, page } = await openHome(browser, width, colorScheme);
			await waitForCards(page);
			// A face that matches, loaded: fonts.check alone answers yes when none matches.
			const faces = await page.evaluate(() => [...document.fonts].filter((face) => face.family.replace(/["']/g, "") === "Sen").map((face) => `${face.weight}:${face.status}`));
			assert(faces.includes("500:loaded"), `${where}: Sen Medium is loaded, the faces are ${faces.join(", ")}`);
			assert(await page.locator(".persistent-agent-card .inline-action").count() === 0 && await page.locator(".persistent-agent-card .door-memory").count() === 0, `${where}: on the desktop no door offers Maintain or shows a memory line`);
			await checkLongName(page, where);
			// New room's dialog: its two buttons are the family's regular size, in Sen, not the display face.
			await page.locator(".home-new-room").click();
			for (const [kind, text] of [["landing-action", "Create room"], ["inline-action", "Cancel"]] as const) {
				const look = await buttonLook(page, `.create-room-overlay .create-room-actions .${kind}`);
				assert(look.text === text && firstFace(look.fontFamily) === "Sen" && look.fontWeight === "500" && look.height === (width === 390 ? 44 : 32), `${where}: Create room's ${text} is Sen Medium at the regular size, got ${JSON.stringify(look)}`);
			}
			await closeContext(context);
		}
	}
	console.log("ok on the desktop a door has no Maintain and no memory line, a long name wraps inside it, and New room's buttons are Sen at the regular size");
	// Where Maintain stays, it is the family's small button.
	for (const width of [1440, 390]) {
		const where = `${width}px light, shared server`;
		const { context, page } = await openHome(browser, width, "light", asSharedServer);
		await waitForCards(page, true);
		const look = await buttonLook(page, `${card("Client Notes")} .door-memory .inline-action`);
		assert(look.text === "Maintain" && firstFace(look.fontFamily) === "Sen" && look.fontSize === "13px" && look.fontWeight === "500", `${where}: Maintain is Sen Medium 13px, got ${JSON.stringify(look)}`);
		assert(look.height === buttonHeight(width) && look.fitsOneLine, `${where}: Maintain is ${buttonHeight(width)}px tall on one line, got ${JSON.stringify(look)}`);
		await checkLongName(page, where);
		await closeContext(context);
	}
	console.log("ok Maintain, where it stays, is Sen Medium 13px, 28px tall on a desktop and 44px at phone width");

	// A full room on a phone: Client Notes, its name long enough for three lines, holds as many conversations as it can.
	{
		const makeFull = (value: unknown): void => {
			if (!value || typeof value !== "object") return;
			const room = value as Record<string, any>;
			if (room.displayName === "Client Notes" && room.memoryStatus) {
				room.displayName = LONG_NAME;
				room.status = "needs_absorb";
				room.recentContext = { ...room.recentContext, fullEntries: 20, blockCap: 20 };
				room.memoryStatus = { ...room.memoryStatus, recentContextCount: 20, recentContextLevel: "hard_cap" };
				return;
			}
			for (const child of Object.values(room)) makeFull(child);
		};
		const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await asSharedServer(page);
		await page.route(/\/api\/persistent-agents(\/|\?|$)/, async (route) => {
			const response = await route.fetch();
			if (route.request().method() !== "GET" || !(response.headers()["content-type"] ?? "").includes("json")) return route.fulfill({ response });
			const body = await response.json();
			makeFull(body);
			await route.fulfill({ response, json: body });
		});
		await markWhatsNewSeen(baseUrl);
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		const full = page.locator(".persistent-agent-card").filter({ has: page.locator(".persistent-agent-full-line") });
		await waitForDrawn(full.locator(".door-memory .inline-action"), "the full room's door");
		await page.evaluate(() => document.fonts.ready);
		const seen = await full.evaluate((door) => {
			const box = door.getBoundingClientRect();
			const button = door.querySelector(".door-memory .inline-action")!.getBoundingClientRect();
			const heading = door.querySelector("h2")!;
			const range = document.createRange();
			range.selectNodeContents(heading);
			const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
			const atCenter = document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2);
			return { lines, door: { top: box.top, bottom: box.bottom }, button: { top: button.top, bottom: button.bottom }, onTop: atCenter?.closest("button")?.textContent?.trim() ?? atCenter?.tagName ?? null };
		});
		assert(seen.lines >= 3, `[control] the full room's name fills its three lines, got ${JSON.stringify(seen)}`);
		assert(seen.button.bottom <= seen.door.bottom && seen.onTop === "Maintain", `a full room's Maintain stays on its door at phone width, got ${JSON.stringify(seen)}`);
		const door = full.locator(".door-link");
		assert(await door.getAttribute("aria-disabled") === "true" && await door.getAttribute("href") === null, `a full room's door opens no conversation, got ${await door.getAttribute("aria-disabled")} ${await door.getAttribute("href")}`);
		await full.locator(".door-memory .inline-action").tap();
		await page.locator('[aria-label="Memory maintenance chooser"]').waitFor({ timeout: 15_000 });
		await closeContext(context);
		console.log("ok a full room with a name of three lines keeps Maintain on its door at phone width, its door opens no conversation, and a tap opens Maintain");
	}

	console.log("home-card-look smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	if (browser) await closeBrowser(browser);
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
