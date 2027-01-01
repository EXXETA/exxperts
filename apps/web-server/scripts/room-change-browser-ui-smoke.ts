// A change of rooms with a browser open beside the chat is one step too: the chat has its width and the page its picture
// from the first picture of the new room on. Every picture drawn from the press on is looked at, the page's own colours too.
//
// Run: node scripts/run-smokes.mjs room-change-browser-ui   (from the repo root)
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { writeSegmentedConversation } from "./smoke-segments.js";
import { keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room change browser ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50), STILL_MS = 1_200;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-change-")), home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, gateway = modelGateway();
const output: string[] = [];
const site = http.createServer((request, response) => {
	const colour = request.url!.slice(1);
	response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>All in ${colour}</title><body style="margin:0;background:${colour}"><h1>All in ${colour}</h1>${"<p>The bench by the gate is painted once more.</p>".repeat(60)}`);
});

type Look = Record<string, string>;
type Film = Array<{ at: number; look: Look }>;
const camera = () => {
	const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().height > 0;
	const words = (el: Element) => (el instanceof HTMLElement ? el.innerText : "").replace(/\s+/g, " ").trim();
	const place = (el: Element) => { const { left, top, width, height } = el.getBoundingClientRect(); return [left, top, width, height].map(Math.round).join(" "); };
	const small = document.createElement("canvas"), onto = small.getContext("2d", { willReadFrequently: true })!;
	[small.width, small.height] = [4, 4];
	const colour = (of: HTMLCanvasElement) => { onto.clearRect(0, 0, 4, 4); if (of.width) onto.drawImage(of, 0, 0, 4, 4); return [...onto.getImageData(1, 1, 1, 1).data].map((value) => Math.round(value / 24)).join("."); };
	const look = (): Look => {
		const page = document.querySelector(".page-left") ?? [...document.querySelectorAll(".workbench")].find(shown);
		if (!page) return {};
		const over = page.querySelector(".panel-picture"), covered = (el: Element) => !!over && !over.contains(el) && !!over.parentElement?.contains(el) && el !== over.parentElement;
		const all = (what: string) => [...page.querySelectorAll(what)].filter((el) => shown(el) && !covered(el));
		const list = all(".messages").at(-1), view = list?.getBoundingClientRect();
		return {
			name: all(".topbar .title").map((el) => `${words(el)} ${place(el)}`).join(", "),
			buttons: all(".topbar-actions button").map((el) => `${el.getAttribute("aria-label") ?? words(el)} ${place(el)}`).join(", "),
			panel: all(".attachments-panel").map((el) => `${place(el)} ${words(over && el.contains(over) ? over : el)}`).join(" | "),
			"panel's buttons": all(".attachments-panel button, .attachments-panel input").map((el) => `${el.getAttribute("aria-label") ?? words(el)} ${place(el)} ${getComputedStyle(el).opacity}`).join(", "),
			// The whole panel turned grey or faded in is a flash as well.
			page: all(".browser-stage, .browser-picture, .browser-panel canvas").map((el) => `${el.className} ${place(el)} ${el instanceof HTMLCanvasElement ? colour(el) : ""}`).join(" | "),
			waits: all(".browser-waits, .browser-spinner, .browser-progress[data-on], .browser-cut").map((el) => el.className).join(", "),
			messages: list ? [...list.querySelectorAll("p, .bubble.user")].filter((el) => { const at = el.getBoundingClientRect(); return shown(el) && at.bottom > view!.top && at.top < view!.bottom; }).map((el) => `${place(el)} ${words(el).slice(0, 30)}`).join(" | ") : "",
			box: all(".composer-box, .composer-box button").map(place).join(", "),
			"under the box": all(".composer-under-row button").map((el) => `${(el.textContent ?? "").trim()} ${place(el)}`).join(", "),
		};
	};
	const film: Film = [];
	let on = 0, from = 0, movedAt = 0, last = "";
	const start = () => {
		film.length = 0;
		const mine = on = on + 1;
		from = movedAt = performance.now();
		const next = () => {
			if (on !== mine) return;
			const drawn = new MessageChannel();
			drawn.port1.onmessage = () => { const now = look(), said = JSON.stringify(now); if (said !== last) movedAt = performance.now(); last = said; film.push({ at: Math.round(performance.now() - from), look: now }); requestAnimationFrame(next); };
			drawn.port2.postMessage(null);
		};
		requestAnimationFrame(next);
	};
	Object.assign(window, { oneStep: { start, still: () => performance.now() - movedAt, end: () => { on += 1; return film; } } });
};
/** The words from a little before the first that is not the same. */
const differs = (one = "", other = ""): string => { let at = 0; while (at < one.length && one[at] === other[at]) at++; return one.slice(Math.max(0, at - 40), at + 80); };

const failures: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined, failed: unknown;
const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	const sites = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js"), { setOneChat } = await import("../src/one-chat-switch.js");
	const rooms: Record<string, string> = {};
	for (const name of ["Garden", "Kitchen", "Attic"]) {
		const agentId = rooms[name] = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
		setOneChat(agentId, true);
		const live = Array.from({ length: 12 }, (_, n) => ({ user: `${name} question ${n}?`, answer: Array.from({ length: 4 }, (_, part) => `${name} ${n}.${part}: ${"the bench by the gate is painted once more ".repeat(5)}`).join("\n\n") }));
		await writeSegmentedConversation({ agentId, threadId: `c_the_${name.toLowerCase()}`, cwd: root, segments: [], live });
	}
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((response) => response.ok).catch(() => false), "the server is ready", 60_000);

	const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
	await context.addInitScript("globalThis.__name ??= (given) => given;");
	await context.addInitScript(camera);
	const page = await context.newPage();
	const row = (name: string) => page.locator(`.sidebar [data-room="${rooms[name]}"] a`).first();
	const start = () => page.evaluate(() => (window as unknown as { oneStep: { start(): void } }).oneStep.start());
	const end = () => page.evaluate(() => (window as unknown as { oneStep: { end(): Film } }).oneStep.end());
	const rests = (name: string) => page.waitForFunction(({ name, still }) => [...document.querySelectorAll(".workbench:not(.room-frame) .topbar .title")].some((title) => title.textContent === name)
		&& !document.querySelector(".page-left, .panel-picture") && (window as unknown as { oneStep: { still(): number } }).oneStep.still() > still, { name, still: STILL_MS }, { timeout: 20_000 });
	const goTo = async (name: string) => { await start(); await row(name).click(); await rests(name); return end(); };
	const change = async (what: string, name: string) => {
		const film = await goTo(name), before = film[0]!.look, after = film.at(-1)!.look;
		const same = (one: Look, other: Look) => Object.keys({ ...one, ...other }).filter((part) => one[part] !== other[part]);
		const first = film.findIndex(({ look }) => same(look, after).length === 0);
		const wrong = film.filter(({ look }, at) => same(look, after).length > 0 && (at > first || same(look, before).length > 0));
		console.log(`  ${wrong.length ? "FAIL" : "ok  "} ${what}: ${film.length} pictures, the new room after ${film[first]!.at} ms`);
		if (!wrong.length) return;
		failures.push(what);
		let last = "";
		for (const { at, look } of wrong) {
			const said = same(look, after).map((part) => `${part}: "${differs(look[part], after[part])}" and then "${differs(after[part], look[part])}"`).join("\n         ");
			if (said !== last) console.log(`       ${at} ms  ${said}`);
			last = said;
		}
	};

	await openAppHome(page, baseUrl);
	for (const [name, colour] of [["Garden", "seagreen"], ["Kitchen", "tomato"]] as const) {
		await goTo(name);
		await openRoomPanel(page, "Browser");
		await page.locator(".browser-address").fill(`${sites}/${colour}`);
		await page.locator(".browser-address").press("Enter");
		await page.getByRole("img", { name: `The page now: All in ${colour}` }).waitFor({ timeout: 30_000 });
		await page.waitForTimeout(1_500);
	}
	await goTo("Attic");
	const allRooms = async () => { await start(); await page.locator(".sidebar .sidebar-home-btn").click(); await page.locator(".landing").waitFor(); await page.waitForTimeout(600); await end(); };
	const all = async (how: string) => {
		await change(`${how}, back to a room with a page open`, "Garden");
		await change(`${how}, from one page to another`, "Kitchen");
		await change(`${how}, from a page to a room without one`, "Attic");
		await allRooms();
		await change(`${how}, from All rooms to a page`, "Garden");
	};
	await all("a list of rooms beside it");
	await page.keyboard.press("Control+b");
	await page.waitForTimeout(700);
	for (const name of ["Garden", "Kitchen", "Attic"]) await goTo(name);
	await all("the list folded");
	await page.setViewportSize({ width: 1720, height: 1_050 });
	await page.waitForTimeout(700);
	for (const name of ["Garden", "Kitchen", "Attic"]) await goTo(name);
	await all("a large window");
} catch (error) {
	failed = error;
	console.log(output.join("").slice(-1500));
} finally {
	await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.server.close();
	site.close();
	fs.rmSync(root, { recursive: true, force: true });
}
if (failed) throw failed;
if (failures.length) throw new Error(`more than one step: ${failures.join("; ")}`);
console.log("room change browser ui smoke passed");
