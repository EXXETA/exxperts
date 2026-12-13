// The guide, "How exxperts works", in the browser against a real spawned server.
// It never opens by itself, also for a person with no rooms. Opened from the
// gear's Help, the desktop has one line for each thing a person can do and a
// shared server has its steps, a member's and an admin's, neither sent to what
// a shared server does not offer. The focus starts inside, the keyboard
// scrolls it, and the X, Esc and a click outside close it, at desktop and
// phone width. It also stands for every window's closing: closed at once, with
// only its picture fading.
// Run: npm run smokes -- help-guide   (or tsx this file)
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright";
import { SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { GOOD_TO_KNOW, SHARED_FIRST_STEP } from "../../web-ui/src/help-copy.js";

const waitUntil = waitEvery(150);

// What a person sees is checked to the end of the run; every miss is listed at once.
const misses: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) misses.push(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("help guide ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-help-guide-"));
const tempHome = path.join(tempRoot, "home");
const appState = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appState, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
// A provider key in the shell that runs the smoke would connect an AI.
const PROVIDER_CREDENTIAL = /_API_KEY$|_OAUTH_TOKEN$|^(COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN|HF_TOKEN|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GCLOUD_PROJECT|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_PROFILE|AWS_BEARER_TOKEN_BEDROCK)$/;

const DESKTOP: BrowserContextOptions = { reducedMotion: "reduce" as const, viewport: { width: 1440, height: 900 } };
const PHONE: BrowserContextOptions = { reducedMotion: "reduce" as const, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const guide = (page: Page) => page.getByRole("dialog", { name: "How exxperts works" });

async function openApp(context: BrowserContext): Promise<Page> {
	const page = await context.newPage();
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
	return page;
}

/** The page a person without a room lands on is drawn and its reads have settled: whatever was going to open has opened. */
async function homeSettled(page: Page): Promise<void> {
	await page.locator(".landing").first().waitFor({ timeout: 15000 });
	await page.waitForLoadState("networkidle");
	await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** By the gear's Help, as a person opens it. */
async function openGuide(page: Page): Promise<void> {
	const phone = (page.viewportSize()?.width ?? 0) <= 760;
	if (phone) await page.getByRole("button", { name: "Show sidebar" }).tap();
	const gear = page.locator("button.sidebar-config-gear");
	const help = page.getByRole("menuitem", { name: /^Help/ });
	if (phone) {
		await gear.tap();
		await help.tap();
	} else {
		await gear.click();
		await help.hover();
	}
	const row = page.getByRole("menuitem", { name: "How it works" });
	await (phone ? row.tap() : row.click());
	await guide(page).waitFor({ timeout: 5000 });
}

async function asSharedServer(context: BrowserContext, role: "member" | "admin"): Promise<void> {
	const body = JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: `${role}-1`, name: role, admin: role === "admin" } });
	await context.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body }));
}

const texts = async (page: Page, selector: string): Promise<string[]> => (await page.locator(`.help-body ${selector}`).allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
const same = (got: unknown, want: unknown, name: string) => check(JSON.stringify(got) === JSON.stringify(want), `${name}, got ${JSON.stringify(got)}`);

const LINES = [
	"A room for each project or topic Talk, add files and work things through.",
	"It remembers The room makes notes of what matters. Open Memory at the top of the room to see, change or delete them.",
	"Ask all your rooms at once On Home, the answer comes from what your rooms remember.",
	"It works while you're away Plan something in Room settings, Scheduled, like a news summary every morning.",
	"Your choice of AI Sign in or add a key in Settings, AI models.",
];
const SHARED_STEPS = [
	"Make a room. One room per project or topic. Press + next to Rooms, give it a name and start talking: ask questions, share files, work things through.",
	"Remember what matters. When a conversation is worth keeping, press Remember. You see what the room will keep before anything is saved, unless you switched that preview off in Room settings, Memory. Forget closes a conversation without keeping it.",
	"Come back any time. A room rests fully saved. Press Resume to continue where you left off.",
	"Keep the memory tidy. When conversations pile up, press Maintain on the room's card. Memorize turns them into notes, and Review tidies the notes. Nothing changes without your approval, unless you let Memorize apply by itself in Room settings, Memory.",
];

/** The window fits its width and the guide never scrolls sideways. */
async function checkFits(page: Page, what: string): Promise<void> {
	check(await page.locator(".help-body").evaluate((body) => body.scrollWidth <= body.clientWidth), `${what}: the guide does not scroll sideways`);
	const window = (await page.locator(".help-modal").boundingBox())!;
	check(window.x >= 8 && window.x + window.width <= page.viewportSize()!.width - 8, `${what}: the window stands inside the screen, got ${JSON.stringify(window)}`);
}

try {
	const serverEnv = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
	for (const key of Object.keys(serverEnv)) if (PROVIDER_CREDENTIAL.test(key)) delete serverEnv[key];
	server = startSmokeServer({
		env: serverEnv as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser: Browser = await chromium.launch();
	try {
		// 1. A person with no rooms: nothing opens by itself. From the gear, the desktop's lines, read and scrolled by keyboard.
		{
			const context = await browser.newContext(DESKTOP);
			const page = await openApp(context);
			await homeSettled(page);
			check(!(await guide(page).count()), "a first run opens no guide by itself");
			await openGuide(page);
			same(await texts(page, ".help-guide li"), LINES, "desktop: one line for each thing a person can do");
			check((await page.locator(".help-guide li > svg").count()) === LINES.length, "desktop: each line has its sign");
			await checkFits(page, "desktop");
			const edges = await page.evaluate(() => [".help-head h2", ".help-guide svg"].map((selector) => document.querySelector(selector)!.getBoundingClientRect().left));
			check(Math.abs(edges[0] - edges[1]) <= 2, `desktop: the title starts on the lines' edge, got ${JSON.stringify(edges)}`);
			check(await page.evaluate(() => document.querySelector(".help-modal")?.contains(document.activeElement)), "the focus is inside the guide, for a screen reader and the arrow keys");
			// A short window, so the guide is longer than it shows and has somewhere to scroll.
			await page.setViewportSize({ width: 1440, height: 260 });
			await waitUntil(() => page.locator(".help-body").evaluate((body) => body.scrollHeight > body.clientHeight), "the guide is longer than the window shows", 3000);
			await page.keyboard.press("PageDown");
			await waitUntil(async () => (await page.locator(".help-body").evaluate((body) => body.scrollTop)) > 0, "PageDown scrolls the guide", 3000).catch(() => check(false, "the keyboard scrolls the guide with no click first"));
			await page.setViewportSize(DESKTOP.viewport!);

			await page.locator(".help-guide li").first().click();
			check((await guide(page).count()) === 1, "a click inside the guide leaves it open");
			await guide(page).getByRole("button", { name: "Close" }).click();
			await guide(page).waitFor({ state: "detached" });
			await openGuide(page);
			await page.keyboard.press("Escape");
			await guide(page).waitFor({ state: "detached" });
			await openGuide(page);
			await page.mouse.click(20, 450);
			await guide(page).waitFor({ state: "detached" });

			// Words marked from inside to outside are no click outside.
			await openGuide(page);
			const line = (await page.locator(".help-guide li").first().boundingBox())!;
			await page.mouse.move(line.x + 60, line.y + 10);
			await page.mouse.down();
			await page.mouse.move(20, 450, { steps: 4 });
			await page.mouse.up();
			check((await guide(page).count()) === 1, "marking words and letting go outside leaves the guide open");

			// Closed is closed at once: what still fades is a picture, dead to clicks, and then it goes.
			await page.emulateMedia({ reducedMotion: "no-preference" });
			await page.evaluate(() => document.documentElement.style.setProperty("--move-small", "1500ms"));
			await guide(page).getByRole("button", { name: "Close" }).click();
			await page.locator(".help-overlay.is-closing").waitFor({ timeout: 1000 }).catch(() => check(false, "a closed window fades"));
			check(!(await guide(page).count()), "a fading window is no dialog any more");
			await page.locator("button.sidebar-config-gear").click({ timeout: 1000 }).catch(() => check(false, "the page under a fading window takes clicks at once"));
			await page.locator(".help-overlay").waitFor({ state: "detached", timeout: 5000 }).catch(() => check(false, "a faded window leaves the page"));
			await page.keyboard.press("Escape");
			await page.emulateMedia({ reducedMotion: "reduce" });
			await openGuide(page);
			await guide(page).getByRole("button", { name: "Close" }).click();
			await guide(page).waitFor({ state: "detached" });
			check(!(await page.locator(".help-overlay").count()), "with less motion wanted, a closed window is gone at once");
			await context.close();
		}

		// 2. On a phone, dark: the same lines, and Close takes a 44 px tap at its size and edges.
		{
			const context = await browser.newContext({ ...PHONE, colorScheme: "dark" });
			const page = await openApp(context);
			await homeSettled(page);
			await openGuide(page);
			same(await texts(page, ".help-guide li"), LINES, "phone: the same lines");
			await checkFits(page, "phone");
			const closeTap = await guide(page).getByRole("button", { name: "Close" }).evaluate((button) => {
				const box = button.getBoundingClientRect();
				const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
				return [box.width >= 44 && box.height >= 44, ...[[-21, 0], [21, 0], [0, -21], [0, 21]].map(([dx, dy]) => button.contains(document.elementFromPoint(x + dx, y + dy)))];
			});
			check(closeTap.every(Boolean), `phone: Close takes a 44 px tap, its size and edges ${JSON.stringify(closeTap)}`);
			await guide(page).getByRole("button", { name: "Close" }).tap();
			await guide(page).waitFor({ state: "detached" });
			await context.close();
		}

		// 3. A shared server's steps: its own first one for a member and an admin, and none about money.
		for (const [role, firstStep] of [
			["member", `${SHARED_FIRST_STEP.member.lead} ${SHARED_FIRST_STEP.member.body}`],
			["admin", `${SHARED_FIRST_STEP.admin.lead} ${SHARED_FIRST_STEP.admin.body}`],
		] as const) {
			const context = await browser.newContext(DESKTOP);
			await asSharedServer(context, role);
			const page = await openApp(context);
			await homeSettled(page);
			await openGuide(page);
			same(await texts(page, ".help-lede"), ["Your rooms remember your work, and you decide what they keep."], `${role}: the opening line`);
			same(await texts(page, ".help-flow li"), ["Talk in a room", "Remember keeps what matters", "Memorize turns it into notes", "Review tidies the notes"], `${role}: the flow strip`);
			same(await texts(page, "h3"), ["Set up once", "Every conversation", "Now and then", "Good to know"], `${role}: the groups by when`);
			same(await texts(page, ".help-step-number"), ["1", "2", "3", "4", "5"], `${role}: the steps are numbered straight through the groups`);
			same(await texts(page, ".help-steps p"), [firstStep, ...SHARED_STEPS], `${role}: the steps`);
			same(await texts(page, ".help-tiles li"), GOOD_TO_KNOW, `${role}: the Good to know tiles`);
			const flowTops = await page.locator(".help-flow li").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
			check(new Set(flowTops).size === 1, `${role}: the flow is one row, got ${JSON.stringify(flowTops)}`);
			await page.locator(".help-body").evaluate((body) => { body.scrollTop = body.scrollHeight; });
			check(await page.locator(".help-tiles li").last().evaluate((tile) => tile.getBoundingClientRect().bottom <= tile.closest(".help-body")!.getBoundingClientRect().bottom), `${role}: the guide scrolls to its last tile`);
			await checkFits(page, role);
			await context.close();
		}

		// 4. The same steps on a shared server's phone: one sequence, one column.
		{
			const context = await browser.newContext(PHONE);
			await asSharedServer(context, "member");
			const page = await openApp(context);
			await homeSettled(page);
			await openGuide(page);
			const flowTops = await page.locator(".help-flow li").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
			check(new Set(flowTops).size === 4, `a shared server's phone: the flow runs top to bottom, got ${JSON.stringify(flowTops)}`);
			const tileLefts = await page.locator(".help-tiles li").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().left)));
			check(new Set(tileLefts).size === 1, `a shared server's phone: the tiles are one column, got ${JSON.stringify(tileLefts)}`);
			await checkFits(page, "a shared server's phone");
			await context.close();
		}
	} finally {
		await browser.close();
	}

	if (misses.length > 0) throw new Error(`help-guide-ui smoke:\n- ${misses.join("\n- ")}`);
	console.log("help-guide-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
