// The message box's model and effort pick, in the browser against a real
// spawned server and two synthetic providers:
// - the panel's keys, run as a Mac and as Windows: Enter opens on the slider,
//   arrows move it, Tab reaches the model's name, Enter shows the models,
//   arrows, Home and End move through them, Escape steps back, then closes and
//   gives focus back to the control;
// - an effort pick goes out marked explicit and becomes the room's default;
// - a model picked while the room answers shows at once and applies to the
//   next answer; a message sent right as the answer ends is answered by it;
// - two switches with no message between leave one "Continued on" line,
//   also after a reload;
// - on the desktop, where the room is one continuous chat, a model the chat
//   has outgrown reads like any other row, with no word or hover text about
//   the chat's length;
// - on a shared server, where Remember stays: a model this conversation is
//   too long for opens the window; Remember and switch runs Remember, and the
//   new conversation runs on the picked model with its one "Continued on"
//   line; in a room this save would fill, the window offers Remember only; a
//   model picked in the chat is the room's model from then on: a Remember and
//   switch cancelled takes only its own switch with it, and Remember run again
//   starts the new conversation on the chat's pick.
// - the level's name under the dial draws in the app's own face, 19px, light and
//   dark, at desktop width and in the phone's sheet; it says the chosen level
//   after a click, an arrow key and a drag, and while a pick waits;
// - with the server's answers held back, two quick dial moves never show the
//   earlier level again; the last answer still applies, also on a new socket;
// - the dial's ring is lit up to the level in the colours a person sees, deeper
//   towards Max, each level at its own place, on ladders of two to six rungs,
//   light and dark;
// - the needle swings on a key or a click and settles after a drag, about half
//   a second, follows a drag with no lag, and stands at rest on opening; a page
//   that asks for reduced motion gets no motion at all;
// - on a shared server, the context ring's number reaches 4.5:1 in each state it shows (each zone,
//   unknown, waiting), and so does this computer's Offline in its place, dark
//   and light, under the box and in the phone's box;
// - a gateway model saved with a dash in its name reads whole in the context
//   popup.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page, type Request as PageRequest, type WebSocketRoute } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";
import { keepARoute } from "./smoke-keep-route.js";
import { RECONNECT_QUIETLY_CLOSE_CODE } from "../src/server-hooks.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

let passes = 0;
function pass(label: string): void {
	passes += 1;
	console.log(`  ok  ${label}`);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("model pick page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-model-pick-page-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const CLAUDE = { provider: "fake-claude", model: "claude-fake" };
const GPT = { provider: "fake-gpt", model: "gpt-fake" };
const MID = { provider: "fake-gpt", model: "mid-fake" };
// A gateway model's name as its owner saved it, with a dash in it.
const GATEWAY_MODEL_NAME = "Finance \u2014 EU";
const COMPRESSION_MARK = "Checkpoint Compression Constitution";
const requests: Array<{ model: string; raw: string; asked: string }> = [];
// The text of the last user message a request carries: what that answer answers.
function lastUserText(body: any): string {
	const messages = Array.isArray(body?.messages) ? body.messages : [];
	const last = [...messages].reverse().find((message: any) => message?.role === "user");
	const content = last?.content;
	return typeof content === "string" ? content : Array.isArray(content) ? content.map((part: any) => String(part?.text ?? "")).join("") : "";
}
// While set, an answer waits for its release before it ends.
let gate: { release: () => void; opened: Promise<void> } | null = null;
function holdAnswers(): () => void {
	let release = () => {};
	const opened = new Promise<void>((resolve) => { release = resolve; });
	gate = { release, opened };
	return () => { gate = null; release(); };
}

// While set, a Remember read waits for its release; while refused, every Remember read is.
let rememberGate: { release: () => void; opened: Promise<void> } | null = null;
function holdRemember(): () => void {
	let release = () => {};
	const opened = new Promise<void>((resolve) => { release = resolve; });
	rememberGate = { release, opened };
	return () => { rememberGate = null; release(); };
}
let refuseRemember = false;

function sse(res: http.ServerResponse, event: string | null, payload: unknown): void {
	res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(payload)}\n\n`);
}

// Two synthetic providers: one speaks the Anthropic stream, one the OpenAI one.
const providers = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}");
		requests.push({ model: String(body.model), raw, asked: lastUserText(body) });
		const remembering = raw.includes(COMPRESSION_MARK);
		const text = remembering ? "TITLE:\nPicked a model\n\nSESSION_ARC:\nTalked, then picked a model.\n\nBODY:\n- Picked.\n\nPARKED:\nNone\n" : `Answer from ${body.model}.`;
		const held = remembering ? null : gate;
		if (remembering && rememberGate) await rememberGate.opened;
		if (remembering && refuseRemember) {
			res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Synthetic refusal of this read.", type: "invalid_request_error" } }));
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		if (String(req.url ?? "").includes("/messages")) {
			sse(res, "message_start", { type: "message_start", message: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
			if (held) await held.opened;
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
			sse(res, "message_stop", { type: "message_stop" });
			res.end();
			return;
		}
		const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		sse(res, null, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] });
		if (held) await held.opened;
		sse(res, null, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

const modelsFile = path.join(agentDir, "models.json");
function writeModels(providerPort: number, midWindow: number): void {
	fs.writeFileSync(modelsFile, JSON.stringify({
		providers: {
			"fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", reasoning: true, input: ["text"], contextWindow: 200000, maxTokens: 32000 }] },
			"fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: "openai-completions", models: [
				{ id: "gpt-fake", name: "GPT Fake", reasoning: true, input: ["text"], contextWindow: 200000, maxTokens: 16000 },
				{ id: "mid-fake", name: "Mid Fake", input: ["text"], contextWindow: midWindow, maxTokens: 4000 },
			] },
		},
	}, null, 2), { mode: 0o600 });
}

async function api(pathname: string, init: { method?: string; body?: string } = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: init.body ? { "content-type": "application/json" } : {} });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

// What's new opens on Home only after its own reads, so it can land over the
// card a row is about to click: every page entering a room has seen this
// version's, as a person who closed it once has.
let whatsNewVersion = "";
const seenWhatsNew = new WeakSet<Page>();

/** Opens a room from Home, the way a person does, and waits for its socket. */
async function enterRoom(page: Page, name: string): Promise<void> {
	if (!seenWhatsNew.has(page)) {
		seenWhatsNew.add(page);
		await page.addInitScript((version) => {
			try { localStorage.setItem("exxperts.whats-new-seen", version); } catch {}
		}, whatsNewVersion);
	}
	await watchRoomReady(page);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
	await page.locator('button[title="Send"]').first().waitFor({ timeout: 15000 });
	// The control names the model, and the room's ready frame is in, so the effort is the socket's.
	await page.locator(".model-pick-trigger").first().waitFor({ timeout: 15000 });
	await roomReady(page);
}

/** The page as a shared server's: only there the message box keeps its context meter. */
async function asSharedServer(page: Page): Promise<void> {
	await page.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true }) }));
}

async function sendAndWait(page: Page, text: string, answer: string): Promise<void> {
	const composer = page.locator("textarea").first();
	await composer.fill(text);
	await sendFromBox(page);
	await page.getByText(answer).last().waitFor({ timeout: 20000 });
	await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the answer has ended");
}

/** The model panel open on the models view. */
async function openModels(page: Page): Promise<void> {
	const panel = page.locator(".model-pick-panel");
	if (!(await panel.count())) await page.locator(".model-pick-trigger").first().click();
	await panel.waitFor({ timeout: 10000 });
	const rows = panel.locator(".model-pick-row");
	const toModels = panel.locator(".model-pick-effort-model");
	// A one-rung model has no effort view, and the room can say so after the panel opened: the button then goes for good, so a press is short and tried again.
	await waitUntil(async () => {
		if (await rows.count()) return true;
		await toModels.click({ timeout: 1000 }).catch(() => {});
		return false;
	}, "the panel shows the models", 30_000);
}

/** The mid model's row, once the read this open asked for has marked it: the last read's rows stand until that read lands. */
async function midRowMarked(page: Page) {
	const row = page.locator(".model-pick-panel .model-pick-row").filter({ hasText: "Mid Fake" });
	await row.getByText("New conversation", { exact: true }).waitFor({ timeout: 10000 });
	return row;
}

async function pick(page: Page, name: string): Promise<void> {
	await openModels(page);
	await page.locator(".model-pick-panel .model-pick-row").filter({ hasText: name }).click();
	if (await page.locator(".model-pick-panel").count()) await page.keyboard.press("Escape");
	if (await page.locator(".model-pick-panel").count()) await page.keyboard.press("Escape");
}

const triggerName = (page: Page) => page.locator(".model-pick-trigger-name").first().innerText();
const continuedLines = (page: Page) => page.locator(".messages").getByText(/^Continued on /);
const focused = (page: Page) => page.evaluate(() => {
	const el = document.activeElement as HTMLElement | null;
	return { className: el?.className ?? "", role: el?.getAttribute("role") ?? "", text: el?.innerText ?? "", valueNow: el?.getAttribute("aria-valuenow") ?? "" };
});

/** A computed CSS colour (rgb(), rgba() or color(srgb ...)) as [r, g, b] on 0 to 255 and its alpha. */
function cssColour(value: string): { rgb: number[]; alpha: number } {
	const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(value);
	if (srgb) return { rgb: srgb.slice(1, 4).map((part) => Number(part) * 255), alpha: srgb[4] == null ? 1 : Number(srgb[4]) };
	const rgb = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(value);
	assert(rgb, `a colour the smoke can read, got ${value}`);
	return { rgb: rgb.slice(1, 4).map(Number), alpha: rgb[4] == null ? 1 : Number(rgb[4]) };
}

/** Paints colours over each other, the last one at the bottom, as the page shows them. */
function painted(layers: string[]): number[] {
	return layers.map(cssColour).reduceRight((under, { rgb, alpha }) => rgb.map((value, i) => value * alpha + under[i] * (1 - alpha)), [255, 255, 255]);
}

/** WCAG contrast of two colours given as [r, g, b]. */
function contrast(a: number[], b: number[]): number {
	const luminance = (colour: number[]) => {
		const [r, g, bl] = colour.map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (high + 0.05) / (low + 0.05);
}

/** The context pill's text against what it sits on: its own fill, then each box around it down to the first solid one. */
async function pillContrast(page: Page, selector: string): Promise<number> {
	const { text, layers } = await page.locator(selector).first().evaluate((pill) => {
		const label = pill.querySelector(".composer-context-pill-label") ?? pill;
		const found: string[] = [];
		for (let el: Element | null = pill; el; el = el.parentElement) {
			const background = getComputedStyle(el).backgroundColor;
			found.push(background);
			if (/^rgb\(/.test(background) || / \/ 1\)$|^color\(srgb [^/]+\)$/.test(background)) break;
		}
		return { text: getComputedStyle(label).color, layers: found };
	});
	const under = painted(layers);
	return contrast(painted([text, ...layers]), under);
}

/** The level's name as drawn, beside the same words in the app's own face and in the one a missing font falls back to. */
function levelNameDrawn(page: Page) {
	return page.locator(".model-pick-effort-title").evaluate(async (name) => {
		const { fontSize, fontWeight, letterSpacing } = getComputedStyle(name);
		const widths: number[] = [];
		for (const family of ["Sen", "sans-serif"]) {
			if (family === "Sen") await document.fonts.load(`${fontWeight} ${fontSize} Sen`);
			const probe = document.createElement("span");
			probe.textContent = name.textContent;
			probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${fontWeight} ${fontSize} ${family};letter-spacing:${letterSpacing}`;
			document.body.append(probe);
			widths.push(probe.getBoundingClientRect().width);
			probe.remove();
		}
		await document.fonts.ready;
		return { fontSize, fontWeight, width: name.getBoundingClientRect().width, own: widths[0]!, fallback: widths[1]! };
	});
}

/** Waits for the slider to stand on `rung`, counted from 1, then holds the name under the dial to the level it says; returns that name. */
async function assertRung(page: Page, rung: number, moment: string): Promise<string> {
	const slider = page.locator(".model-pick-panel [role=slider], .model-pick-sheet [role=slider]").first();
	await waitUntil(async () => (await slider.getAttribute("aria-valuenow")) === String(rung), `${moment}: the slider stands on rung ${rung}`);
	const level = String(await slider.getAttribute("aria-valuetext"));
	const shown = (await page.locator(".model-pick-effort-title").innerText()).trim();
	assert(shown === level, `${moment}: the dial names ${level}, got ${shown}`);
	return level;
}

/** Where a person presses for each rung, from the first up: the long ticks of the ring. */
async function rungSpots(page: Page): Promise<Array<{ x: number; y: number }>> {
	return page.locator(".effort-ring-tick").evaluateAll((ticks) => {
		const widest = Math.max(...ticks.map((tick) => parseFloat(tick.getAttribute("stroke-width")!)));
		return ticks.filter((tick) => parseFloat(tick.getAttribute("stroke-width")!) === widest).map((tick) => {
			const box = tick.getBoundingClientRect();
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		});
	});
}

/** The needle's angle as drawn, 0 straight up; `at` first holds the dial's running motion at that time. */
function needle(page: Page, at?: number) {
	return page.locator(".effort-dial").evaluate((dial, time) => {
		const [motion] = dial.getAnimations();
		if (motion && time !== undefined) {
			motion.pause();
			motion.currentTime = time;
		}
		// Drawn pointing straight up, then turned.
		const turned = (dial.querySelector(".effort-dial-hand") as SVGGElement).getScreenCTM()!;
		const angle = (Math.atan2(turned.b, turned.a) * 180) / Math.PI;
		return { angle, running: dial.getAnimations().length, ms: motion ? Number(motion.effect?.getComputedTiming().endTime) : 0 };
	}, at);
}

/** Where each level stands on the dial, 0 to 1, whatever else the model offers. */
const PLACES: Record<string, number> = { Off: 0, Minimal: 0.1, Low: 0.2, Medium: 0.4, High: 0.6, "Extra high": 0.8, Max: 1 };

/** Where the needle rests on the slider's level: the arc runs 90 degrees to each side. */
async function restAngle(page: Page): Promise<number> {
	return -90 + 180 * PLACES[String(await page.locator("[role=slider]").first().getAttribute("aria-valuetext"))]!;
}

const afterTwoFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const dialMotionLog = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).dialMotion);

/** Walks the motion the dial just started, held at its start by the page's listener so any machine's speed sees the same curve, then lets it end. */
async function walkDialMotion(page: Page, moment: string): Promise<{ ms: number; angles: number[] }> {
	await waitUntil(async () => (await needle(page)).running > 0, `${moment}: the dial moves`);
	const { ms } = await needle(page);
	const angles: number[] = [];
	for (let at = 0; at <= ms; at += 10) angles.push((await needle(page, at)).angle);
	await page.locator(".effort-dial").evaluate((dial) => { for (const motion of dial.getAnimations()) motion.finish(); });
	await waitUntil(async () => (await needle(page)).running === 0, `${moment}: the motion ends`);
	return { ms, angles };
}

/**
 * The ring's colours as a person sees them, read from a real picture of the page, at these shares of the arc (each one
 * a tick's), beside the colours they should be: the ring's own up to `at`, the idle one past it, fainter past `top`.
 */
async function ringPixels(page: Page, shares: number[], at: number, top: number): Promise<Array<{ share: number; seen: number[]; wanted: number[] }>> {
	const dial = page.locator(".effort-dial");
	const spots = await dial.evaluate((element, wanted) => {
		const ticks = [...element.querySelectorAll(".effort-ring-tick")];
		return wanted.map((share) => {
			const box = ticks[Math.round(share * (ticks.length - 1))]!.getBoundingClientRect();
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		});
	}, shares);
	const wanted = await dial.evaluate((element, { shares, at, top }) => {
		const canvas = new OffscreenCanvas(1, 1).getContext("2d")!;
		const probe = element.appendChild(document.createElement("span"));
		const panel = getComputedStyle(element.closest(".model-pick-panel")!).backgroundColor;
		const [lit, idle] = [`color-mix(in oklab, var(--ring-high) ${at * 100}%, var(--ring-low))`, "var(--ring-idle)"].map((value) => { probe.style.color = value; return getComputedStyle(probe).color; });
		probe.remove();
		return shares.map((share) => {
			canvas.globalAlpha = 1;
			canvas.fillStyle = panel;
			canvas.fillRect(0, 0, 1, 1);
			canvas.globalAlpha = share > top ? 0.28 : 1;
			canvas.fillStyle = share <= at ? lit : idle;
			canvas.fillRect(0, 0, 1, 1);
			return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
		});
	}, { shares, at, top });
	const picture = (await page.screenshot()).toString("base64");
	const reader = await page.context().newPage();
	const seen = await reader.evaluate(async ({ picture, spots, width }) => {
		const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
		canvas.drawImage(bitmap, 0, 0);
		const scale = bitmap.width / width;
		return spots.map(({ x, y }) => [...canvas.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)]);
	}, { picture, spots, width: page.viewportSize()!.width });
	await reader.close();
	return shares.map((share, i) => ({ share, seen: seen[i]!, wanted: wanted[i]! }));
}

const closeTo = (a: number[], b: number[]) => a.every((value, i) => Math.abs(value - b[i]!) <= 6);

function setRecentContextEntries(agents: any, agentId: string, count: number): void {
	const instance = agents.createPersistentAgentInstance(agentId);
	const l1bPath = instance.l1bCurrentPath(instance.readAgentJson());
	const base = fs.readFileSync(l1bPath, "utf-8");
	const match = /^##\s+Recent Context\s*$/m.exec(base);
	assert(match?.index != null, "the scaffold's memory has a Recent Context section");
	const start = match.index + match[0].length;
	const entries = Array.from({ length: count }, (_, i) => `### RC-${String(i + 1).padStart(4, "0")} | OPEN | 2026-09-18 | Waiting conversation ${i + 1}\n\n**Session arc:** Session ${i + 1} was talked through.\n\n**Body:**\n- Point ${i + 1}.\n\n**Parked:**\nNone\n`).join("\n");
	fs.writeFileSync(l1bPath, `${base.slice(0, start)}\n\n${entries}\n`, "utf-8");
}

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
	const providerPort = (providers.address() as AddressInfo).port;
	writeModels(providerPort, 200000);
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" }, "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
		{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake", "mid-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const newRoom = (displayName: string) => {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: CLAUDE, memory: GPT });
		return id;
	};
	newRoom("Keys Room");
	const pickId = newRoom("Pick Room");
	const fullId = newRoom("Full Room");
	const lostId = newRoom("Lost Room");
	const clampId = newRoom("Clamp Room");
	const cancelId = newRoom("Cancel Room");
	const pinId = newRoom("Pin Room");
	const gatewayId = newRoom("Gateway Room");
	newRoom("Dial Room");
	newRoom("Late Answer Room");
	newRoom("Spring Room");
	setRecentContextEntries(agents, fullId, 19);

	const serverEnv = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
	delete serverEnv.EXXPERTS_SERVER_BUNDLE;
	// The spawned process is the server itself: through npx and tsx's CLI a stop
	// is relayed, and the relay kills a server that does not answer it at once.
	// Shared: the entry that registers the hooks, none filled, before the server's own.
	const startServer = async (shared: boolean) => {
		const args = serverLaunchArgs(repoRoot, { tsxLoader: true, env: serverEnv });
		if (shared) args.splice(args.length - 1, 0, "--import", pathToFileURL(path.join(scriptDir, "kill-at-write-shared-server.ts")).href);
		server = spawn(process.execPath, args, {
			...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
			cwd: webServerDir,
			env: serverEnv,
		});
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	};
	await startServer(false);
	whatsNewVersion = String((await api("/api/whats-new")).body?.version ?? "");
	assert(whatsNewVersion, "the server names its version for What's new");
	browser = await chromium.launch();
	// A saved gateway whose owner named its model with a dash in it, and a room on that model.
	const gateway = await api("/api/persistent-agent-ai-profiles/gateways", { method: "POST", body: JSON.stringify({ label: "Finance gateway", baseUrl: `http://127.0.0.1:${providerPort}/v1`, key: "synthetic-gateway-key", roomModels: [{ modelId: "fin-eu", label: GATEWAY_MODEL_NAME, vision: false, webSearch: false, reasoning: false }], maintenanceModel: "fin-eu" }) });
	assert(gateway.status === 200 && gateway.body?.gateway?.providerId, `the gateway is set up, got ${gateway.status} ${JSON.stringify(gateway.body)}`);
	const gatewayPicked = await api(`/api/persistent-agents/${gatewayId}/models`, { method: "PUT", body: JSON.stringify({ conversation: { provider: gateway.body.gateway.providerId, model: "fin-eu" } }) });
	assert(gatewayPicked.status === 200, `the gateway room picks the gateway's model, got ${gatewayPicked.status} ${JSON.stringify(gatewayPicked.body)}`);

	// --- A gateway model's saved name, dash and all, in the context popup ---------------
	{
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		await asSharedServer(page);
		await enterRoom(page, "Gateway Room");
		await page.locator("button.composer-context-pill").first().click();
		const shownName = (await page.locator(".composer-context-popover-row strong").first().innerText()).trim();
		assert(shownName === GATEWAY_MODEL_NAME, `the context popup names the model as saved, got ${JSON.stringify(shownName)}`);
		await ctx.close();
		// Gone again, so the model lists the checks below read are the two providers' alone.
		const removed = await api(`/api/persistent-agent-ai-profiles/gateways/${gateway.body.gateway.id}`, { method: "DELETE" });
		assert(removed.status === 200, `the gateway is removed, got ${removed.status} ${JSON.stringify(removed.body)}`);
		pass(`a gateway model saved as ${JSON.stringify(GATEWAY_MODEL_NAME)} reads so in the context popup`);
	}

	// --- The panel's keys, as a Mac and as Windows -----------------------------------------
	const platforms = [
		{ name: "Mac", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", platform: "MacIntel" },
		{ name: "Windows", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", platform: "Win32" },
	];
	for (const platform of platforms) {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: platform.userAgent });
		await ctx.addInitScript((value) => { Object.defineProperty(navigator, "platform", { get: () => value }); }, platform.platform);
		const page = await ctx.newPage();
		await enterRoom(page, "Keys Room");
		const trigger = page.locator(".model-pick-trigger").first();
		await waitUntil(async () => (await page.locator(".model-pick-trigger .model-pick-trigger-level").count()) === 1, "the control names the effort");
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.locator(".model-pick-panel").waitFor({ timeout: 10000 });
		await waitUntil(async () => (await focused(page)).role === "slider", "Enter opens the panel with focus on the slider");
		// A press on the level's name under the dial's hub, either half of it, holds the level shown.
		const slider = page.locator(".model-pick-panel [role=slider]");
		const levelShown = await slider.getAttribute("aria-valuetext");
		const title = await page.locator(".model-pick-effort-title").boundingBox();
		assert(title, "the level's name shows under the hub");
		for (const at of [0.25, 0.75]) {
			await page.mouse.move(title.x + title.width * at, title.y + title.height / 2);
			await page.mouse.down();
			const pressed = await slider.getAttribute("aria-valuetext");
			await page.mouse.up();
			assert(pressed === levelShown, `a press on the level's name holds ${levelShown}, got ${pressed}`);
		}
		await waitUntil(async () => (await focused(page)).role === "slider", "the slider keeps the focus");
		const before = Number((await focused(page)).valueNow);
		await page.keyboard.press(before > 1 ? "ArrowLeft" : "ArrowRight");
		await waitUntil(async () => Number((await focused(page)).valueNow) !== before, "an arrow moves the slider");
		await page.keyboard.press("Tab");
		assert((await focused(page)).className.includes("model-pick-effort-model"), `Tab moves to the model's name, got ${JSON.stringify(await focused(page))}`);
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await focused(page)).role === "option", "Enter on the name shows the models, focus on the one in use");
		assert((await focused(page)).text.includes("Claude Fake"), `focus lands on the model in use, got ${JSON.stringify(await focused(page))}`);
		await page.keyboard.press("End");
		assert((await focused(page)).text.includes("Mid Fake"), `End moves to the last model, got ${JSON.stringify(await focused(page))}`);
		await page.keyboard.press("Home");
		assert((await focused(page)).text.includes("Claude Fake"), `Home moves to the first, got ${JSON.stringify(await focused(page))}`);
		await page.keyboard.press("ArrowDown");
		assert((await focused(page)).text.includes("GPT Fake"), `ArrowDown moves to the next, got ${JSON.stringify(await focused(page))}`);
		await page.keyboard.press("Escape");
		await waitUntil(async () => (await page.locator(".model-pick-effort-title").count()) === 1, "Escape steps back to the effort view");
		await page.keyboard.press("Escape");
		await waitUntil(async () => (await page.locator(".model-pick-panel").count()) === 0, "a second Escape closes the panel");
		assert((await focused(page)).className.includes("model-pick-trigger"), `closing gives focus back to the control, got ${JSON.stringify(await focused(page))}`);
		await ctx.close();
		pass(`the panel's keys as ${platform.name}: Enter, arrows, Tab, Home, End, Escape back then closed, focus back on the control`);
	}

	// --- The phone's sheet keeps the keys through Try again ----------------------------------
	{
		const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const phonePage = await phoneCtx.newPage();
		let refuseOptions = true;
		await phonePage.route(/\/model-options$/, (route) => (refuseOptions ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The models could not be read." }) }) : route.continue()));
		await enterRoom(phonePage, "Keys Room");
		await phonePage.locator(".model-pick-in-header .model-pick-trigger").click();
		const sheet = phonePage.locator(".model-pick-sheet");
		await sheet.waitFor({ timeout: 10000 });
		const toModels = sheet.locator(".model-pick-effort-model");
		if (await toModels.count()) await toModels.click();
		const retry = sheet.getByRole("button", { name: "Try again" });
		await retry.waitFor({ timeout: 10000 });
		await retry.focus();
		refuseOptions = false;
		await phonePage.keyboard.press("Enter");
		await sheet.locator(".model-pick-row").first().waitFor({ timeout: 10000 });
		await waitUntil(() => phonePage.evaluate(() => Boolean(document.activeElement?.closest(".model-pick-sheet"))), "focus stays in the sheet through Try again");
		await waitUntil(async () => (await focused(phonePage)).role === "option", "once the models are read, focus is on one of them");
		await phoneCtx.close();
		pass("on the phone, Try again by keyboard keeps focus in the sheet and lands on the models");
	}

	// --- The dial's name: as drawn, and always the chosen level's ---------------------------
	{
		const widths = [
			{ name: "at desktop width", viewport: { width: 1440, height: 900 }, phone: false, size: "19px" },
			{ name: "in the phone's sheet", viewport: { width: 390, height: 844 }, phone: true, size: "19px" },
		];
		for (const theme of ["light", "dark"]) for (const width of widths) {
			const nameCtx = await browser.newContext({ viewport: width.viewport, ...(width.phone ? { isMobile: true, hasTouch: true } : {}) });
			await nameCtx.addInitScript((appearance) => { localStorage.setItem("exxperts.appearance", appearance); }, theme);
			const namePage = await nameCtx.newPage();
			await enterRoom(namePage, "Dial Room");
			await namePage.locator(width.phone ? ".model-pick-in-header .model-pick-trigger" : ".model-pick-trigger").first().click();
			await namePage.locator(`${width.phone ? ".model-pick-sheet " : ""}.model-pick-effort-title`).waitFor({ timeout: 10000 });
			const shown = await levelNameDrawn(namePage);
			assert(shown.fontSize === width.size && shown.fontWeight === "600", `the level's name ${width.name} in ${theme} is ${width.size} at 600, got ${JSON.stringify(shown)}`);
			assert(Math.abs(shown.own - shown.fallback) > 0.1, `the two faces set this name apart, got ${JSON.stringify(shown)}`);
			await waitUntil(async () => Math.abs((await levelNameDrawn(namePage)).width - shown.own) < 0.1, `the level's name ${width.name} in ${theme} draws in the app's own face`);
			await assertRung(namePage, Number(await namePage.locator("[role=slider]").first().getAttribute("aria-valuenow")), `on opening ${width.name} in ${theme}`);
			await nameCtx.close();
		}
		pass("the level's name draws at 600 in the app's own face, 19px, at desktop width and in the phone's sheet, light and dark");

		const dialCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const dialPage = await dialCtx.newPage();
		await enterRoom(dialPage, "Dial Room");
		await dialPage.locator(".model-pick-trigger").first().click();
		const dialSlider = dialPage.locator(".model-pick-panel [role=slider]");
		await dialSlider.waitFor({ timeout: 10000 });
		const rungs = await rungSpots(dialPage);
		assert(rungs.length >= 3 && String(rungs.length) === (await dialSlider.getAttribute("aria-valuemax")), `the dial has a long tick for each rung, got ${rungs.length}`);
		const last = rungs.length;
		await dialPage.mouse.click(rungs[last - 1]!.x, rungs[last - 1]!.y);
		await assertRung(dialPage, last, "after a click");
		await dialSlider.focus();
		await dialPage.keyboard.press("ArrowLeft");
		await assertRung(dialPage, last - 1, "after an arrow key");
		await dialPage.mouse.move(rungs[0]!.x, rungs[0]!.y);
		await dialPage.mouse.down();
		await assertRung(dialPage, 1, "on a press");
		await dialPage.mouse.move(rungs[1]!.x, rungs[1]!.y);
		await assertRung(dialPage, 2, "in the middle of a drag");
		await dialPage.mouse.up();
		const second = await assertRung(dialPage, 2, "after a drag");
		await dialPage.keyboard.press("Escape");
		await waitUntil(async () => (await dialPage.locator(".model-pick-panel").count()) === 0, "the panel closes");
		pass("the dial names the chosen level after a click, an arrow key and a drag");

		const releaseDial = holdAnswers();
		const dialComposer = dialPage.locator("textarea").first();
		await dialComposer.fill("A question held while a pick waits.");
		await sendFromBox(dialPage);
		await dialPage.locator(".stop-btn").waitFor({ timeout: 15000 });
		await pick(dialPage, "GPT Fake");
		await dialPage.locator(".model-pick-trigger").first().click();
		await dialSlider.waitFor({ timeout: 10000 });
		// The held model's options arrive after the panel opens and carry the room's level, the one the drag picked.
		await waitUntil(async () => (await dialSlider.getAttribute("aria-valuetext")) === second, `while a pick waits the slider says ${second}`);
		assert((await dialPage.locator(".model-pick-effort-title").innerText()).trim() === second, `while a pick waits the dial names ${second}`);
		releaseDial();
		await dialPage.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
		await dialCtx.close();
		pass("while a pick waits, the dial still names the chosen level");
	}

	// --- A dial answer that comes late: only the answer to the newest pick moves the dial ------
	{
		const lateCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const latePage = await lateCtx.newPage();
		// Every answer to a dial move waits here, with the socket it came on, until the row lets it through.
		const heldAnswers: Array<{ socket: WebSocketRoute; frame: any }> = [];
		const sockets: WebSocketRoute[] = [];
		// The next socket waits here until the row lets it reach the server.
		let holdNextSocket: Promise<void> | null = null;
		let heldSockets = 0;
		await latePage.routeWebSocket(/\/ws\?/, async (ws) => {
			if (holdNextSocket) {
				const hold = holdNextSocket;
				holdNextSocket = null;
				heldSockets += 1;
				await hold;
			}
			const room = ws.connectToServer();
			sockets.push(ws);
			room.onMessage((message) => {
				const frame = typeof message === "string" ? JSON.parse(message) : null;
				if (frame?.type === "effort") heldAnswers.push({ socket: ws, frame });
				else ws.send(message);
			});
			ws.onMessage((message) => room.send(message));
		});
		await asSharedServer(latePage);
		await enterRoom(latePage, "Late Answer Room");
		await latePage.locator(".model-pick-trigger").first().click();
		const lateSlider = latePage.locator(".model-pick-panel [role=slider]");
		await lateSlider.waitFor({ timeout: 10000 });
		const lateRungs = await rungSpots(latePage);
		assert(lateRungs.length >= 3, `the dial has rungs to move over, got ${lateRungs.length}`);
		const moveTo = (rung: number) => latePage.mouse.click(lateRungs[rung - 1]!.x, lateRungs[rung - 1]!.y);
		// Every level the dial shows, in order, each one as it is drawn.
		const watchDial = () => lateSlider.evaluate((slider) => {
			const seen: number[] = [];
			(window as any).dialLevels = seen;
			new MutationObserver(() => { seen.push(Number(slider.getAttribute("aria-valuenow"))); }).observe(slider, { attributes: true, attributeFilter: ["aria-valuenow"] });
		});
		const dialLevels = () => latePage.evaluate(() => (window as any).dialLevels as number[]);
		const answersOwed = (count: number) => waitUntil(() => heldAnswers.length === count, `the server has answered ${count} dial moves`);
		// Lets the oldest answer through, saying `settled` when given. A reading of the
		// context ring goes right behind it, so a ring showing it means the answer is drawn.
		let ringReading = 40;
		const letAnswerThrough = async (settled?: number) => {
			const held = heldAnswers.shift();
			assert(held, "an answer is held");
			held.socket.send(JSON.stringify(settled ? { ...held.frame, level: held.frame.ladder[settled - 1].level } : held.frame));
			ringReading += 1;
			held.socket.send(JSON.stringify({ type: "usage_turn", contextHealth: { zone: "green", tokens: ringReading * 1000, checkpointTokens: 100000, checkpointPercent: ringReading } }));
			await latePage.locator(".composer-context-pill-label").filter({ hasText: `${ringReading}%` }).first().waitFor({ state: "attached", timeout: 10000 });
		};

		const [earlier, later, other] = [lateRungs.length, lateRungs.length - 1, 1];
		await watchDial();
		await moveTo(earlier);
		await latePage.waitForFunction((rung) => (window as any).dialLevels.includes(rung), earlier);
		await moveTo(later);
		await answersOwed(2);
		await assertRung(latePage, later, "with both answers held");
		await letAnswerThrough();
		const afterOlder = Number(await lateSlider.getAttribute("aria-valuenow"));
		assert(afterOlder === later, `the older answer leaves the dial on ${later}, it shows ${afterOlder}`);
		await letAnswerThrough();
		await assertRung(latePage, later, "after the last answer");
		const shown = await dialLevels();
		assert(shown.lastIndexOf(earlier) < shown.indexOf(later) && shown[shown.length - 1] === later, `the dial never goes back to ${earlier} once it shows ${later}, showed ${JSON.stringify(shown)}`);
		pass("two quick dial moves with the answers held back: the earlier level never shows again, and the dial ends on the last");

		await moveTo(earlier);
		await moveTo(later);
		await answersOwed(2);
		await letAnswerThrough();
		await letAnswerThrough(other);
		await assertRung(latePage, other, "after the server settled on another level");
		pass("the last answer still applies: a level the server settles on differently from the pick shows");

		// A socket that goes with an answer owed: that answer never comes, and the new socket's still count.
		await moveTo(later);
		await answersOwed(1);
		const socketsBefore = sockets.length;
		heldAnswers.length = 0;
		let releaseRetry: () => void = () => {};
		holdNextSocket = new Promise<void>((resolve) => { releaseRetry = resolve; });
		await sockets[sockets.length - 1]!.close({ code: 4000, reason: "down" });
		await waitUntil(() => heldSockets > 0, "the page tries for a new socket");
		// The connection was lost: while the room tries again, the dial takes no pick.
		await waitUntil(async () => (await lateSlider.count()) === 0 || (await lateSlider.getAttribute("aria-disabled")) === "true", "the dial is dimmed while the room is down");
		releaseRetry();
		await waitUntil(() => sockets.length > socketsBefore, "the page opens a new socket");
		await latePage.locator("button.composer-context-pill").first().waitFor({ timeout: 15000 });
		if (!(await lateSlider.count())) await latePage.locator(".model-pick-trigger").first().click();
		await lateSlider.waitFor({ timeout: 10000 });
		await assertRung(latePage, later, "on the new socket, as its ready frame says");
		await moveTo(earlier);
		await answersOwed(1);
		await letAnswerThrough(other);
		await assertRung(latePage, other, "after an answer on the new socket");
		pass("after a socket goes with an answer owed, the dial follows the new socket's answers");

		// A level picked while the socket is down goes out when it is back, and its answer counts like any other.
		// The server asks the page to come back quietly and its next socket is held: the dial still takes a pick
		// then, as nothing says the room is offline (after a lost connection it is dimmed, as above).
		const socketsUp = sockets.length;
		const heldBefore = heldSockets;
		let releaseSocket: () => void = () => {};
		holdNextSocket = new Promise<void>((resolve) => { releaseSocket = resolve; });
		await sockets[sockets.length - 1]!.close({ code: RECONNECT_QUIETLY_CLOSE_CODE, reason: "sign_in_recheck" });
		await waitUntil(() => heldSockets > heldBefore, "the page tries for a new socket");
		await moveTo(later);
		releaseSocket();
		await waitUntil(() => sockets.length > socketsUp, "the socket is back");
		await answersOwed(1);
		await moveTo(earlier);
		await answersOwed(2);
		await letAnswerThrough();
		const afterSentOnReturn = Number(await lateSlider.getAttribute("aria-valuenow"));
		assert(afterSentOnReturn === earlier, `the answer to the level sent on return leaves the dial on ${earlier}, it shows ${afterSentOnReturn}`);
		await letAnswerThrough();
		await assertRung(latePage, earlier, "after the last answer on return");
		pass("a level picked while the socket was down: its answer does not put back a newer move");
		await lateCtx.close();
	}

	// --- The dial's arc and needle: the colours on screen, then the motion ------------------
	{
		const shares = [0.3, 0.5, 0.9];
		const cases = [
			{ name: "Low on five rungs", rungs: ["Low", "Medium", "High", "Extra high", "Max"], at: 0 },
			{ name: "Max on five rungs", rungs: ["Low", "Medium", "High", "Extra high", "Max"], at: 4 },
			{ name: "the top of two rungs", rungs: ["Low", "High"], at: 1 },
			{ name: "the bottom of two rungs", rungs: ["Low", "High"], at: 0 },
			{ name: "the third of six rungs", rungs: ["Minimal", "Low", "Medium", "High", "Extra high", "Max"], at: 2 },
		];
		for (const theme of ["light", "dark"]) for (const { name, rungs, at } of cases) {
			const arcCtx = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 });
			await arcCtx.addInitScript((appearance) => { localStorage.setItem("exxperts.appearance", appearance); }, theme);
			const arcPage = await arcCtx.newPage();
			const ladder = rungs.map((label) => ({ level: label.toLowerCase().replace(" ", ""), label }));
			await arcPage.routeWebSocket(/\/ws\?/, (ws) => {
				const room = ws.connectToServer();
				room.onMessage((message) => {
					const frame = typeof message === "string" ? JSON.parse(message) : null;
					if (!frame?.effort) return ws.send(message);
					frame.effort = { ...frame.effort, level: ladder[at]!.level, ladder };
					ws.send(JSON.stringify(frame));
				});
				ws.onMessage((message) => room.send(message));
			});
			await enterRoom(arcPage, "Spring Room");
			await arcPage.locator(".model-pick-trigger").first().click();
			await arcPage.locator(".model-pick-panel [role=slider]").waitFor({ timeout: 10000 });
			assert((await assertRung(arcPage, at + 1, `${name} in ${theme}`)) === rungs[at], `${name} in ${theme}: the dial names ${rungs[at]}`);
			await waitUntil(async () => (await needle(arcPage)).running === 0, "the dial is at rest");
			for (const { share, seen, wanted } of await ringPixels(arcPage, shares, PLACES[rungs[at]!]!, PLACES[rungs[rungs.length - 1]!]!)) {
				assert(closeTo(seen, wanted), `${name} in ${theme}: the ring at ${share} shows ${seen}, wanted ${wanted}`);
			}
			await arcCtx.close();
		}
		pass("the ring is lit up to the level, deeper towards Max, and faint past the model's last one, on two to six rungs, light and dark");

		// Records each motion the dial starts and holds it there; on a reduced-motion page the record stays empty.
		const recordDialMotion = () => {
			(window as any).dialMotion = [];
			for (const kind of ["transitionrun", "animationstart"]) document.addEventListener(kind, (event) => {
				const dial = event.target as Element;
				if (!dial.classList?.contains("effort-dial")) return;
				(window as any).dialMotion.push(kind);
				for (const motion of dial.getAnimations()) motion.pause();
			}, true);
		};
		const atRest = async (page: Page, moment: string) => {
			const { angle, running } = await needle(page);
			const rest = await restAngle(page);
			assert(running === 0 && Math.abs(angle - rest) < 0.5, `${moment}: the needle rests at ${rest}, got ${angle} with ${running} running`);
		};

		const springCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 });
		await springCtx.addInitScript(recordDialMotion);
		const springPage = await springCtx.newPage();
		await enterRoom(springPage, "Spring Room");
		await springPage.locator(".model-pick-trigger").first().click();
		const springSlider = springPage.locator(".model-pick-panel [role=slider]");
		await springSlider.waitFor({ timeout: 10000 });
		await afterTwoFrames(springPage);
		await atRest(springPage, "on opening");
		assert((await dialMotionLog(springPage)).length === 0, `the panel opens with the needle at rest, got ${await dialMotionLog(springPage)}`);

		// A swing passes its rung, comes back and ends on it.
		const swung = async (moment: string, from: number) => {
			const { ms, angles } = await walkDialMotion(springPage, moment);
			const rest = await restAngle(springPage);
			const up = Math.sign(rest - from);
			const past = Math.max(...angles.map((angle) => (angle - rest) * up));
			assert(ms > 0 && ms < 550, `${moment}: the swing takes about half a second, got ${ms}`);
			assert(Math.abs(angles[0]! - from) < 1, `${moment}: the swing starts where the needle stood, ${from}, got ${angles[0]}`);
			assert(past > 0.3, `${moment}: the needle swings past its rung, got ${past} degrees`);
			await atRest(springPage, `${moment}, at the end`);
			return past;
		};
		await springSlider.focus();
		if ((await springSlider.getAttribute("aria-valuenow")) !== "1") {
			await springPage.keyboard.press("Home");
			await walkDialMotion(springPage, "going to the first rung");
		}
		const firstRest = await restAngle(springPage);
		await springPage.keyboard.press("ArrowRight");
		await swung("after an arrow key", firstRest);
		const spots = await rungSpots(springPage);
		const fromSecond = await restAngle(springPage);
		await springPage.mouse.click(spots[spots.length - 1]!.x, spots[spots.length - 1]!.y);
		const pastEnd = await swung("after a click on the last rung", fromSecond);
		assert(pastEnd < 5, `at the arc's end the swing stops a hair past it, got ${pastEnd} degrees past`);
		const fromLast = await restAngle(springPage);
		await springPage.keyboard.press("Home");
		await swung("after the Home key from the last rung", fromLast);
		await springPage.keyboard.press("End");
		await waitUntil(async () => (await needle(springPage)).running > 0, "the End key starts a swing");
		// Held at a moment the needle is past the last rung, the ring just under that rung is lit.
		const { ms: endMs } = await needle(springPage);
		let pastAt = -1;
		for (let at = 0; at <= endMs && pastAt < 0; at += 10) if ((await needle(springPage, at)).angle > fromLast + 0.3) pastAt = at;
		assert(pastAt >= 0, "after the End key the needle swings past the last rung");
		const top = (fromLast + 90) / 180;
		const [pastTop] = await ringPixels(springPage, [top * 0.9], top, top);
		assert(closeTo(pastTop!.seen, pastTop!.wanted), `while the swing is past the top the ring stays lit, got ${pastTop!.seen}, wanted ${pastTop!.wanted}`);
		await walkDialMotion(springPage, "after the End key");

		// A drag: the press swings, each rung crossed is on the pointer at once, the release
		// settles the way the drag was going, here upwards from below the level it had.
		const [firstSpot, secondSpot, thirdSpot] = spots as [typeof spots[0], typeof spots[0], typeof spots[0]];
		await springPage.mouse.move(firstSpot.x, firstSpot.y);
		await springPage.mouse.down();
		await springPage.mouse.move(secondSpot.x, secondSpot.y);
		await waitUntil(async () => (await springSlider.getAttribute("aria-valuenow")) === "2", "the drag reaches the second rung");
		await atRest(springPage, "in the middle of a drag, on the second rung");
		await springPage.mouse.move(thirdSpot.x, thirdSpot.y);
		await waitUntil(async () => (await springSlider.getAttribute("aria-valuenow")) === "3", "the drag reaches the third rung");
		await atRest(springPage, "in the middle of a drag, on the third rung");
		await afterTwoFrames(springPage);
		await atRest(springPage, "still in the drag, two frames on");
		const movesInDrag = (await dialMotionLog(springPage)).length;
		await springPage.mouse.up();
		const settle = await walkDialMotion(springPage, "at the end of a drag");
		const rung = await restAngle(springPage);
		// The way it first leaves the rung: a settle also swings back a little the other way.
		const firstLeaves = (angles: number[], from: number) => (angles.find((angle) => Math.abs(angle - from) > 0.5) ?? from) - from;
		assert(settle.ms > 0 && settle.ms < 500, `the settle takes under half a second, got ${settle.ms}`);
		assert(firstLeaves(settle.angles, rung) > 0 && Math.abs(settle.angles[0]! - rung) < 0.5, `the drag ended rising: the needle leaves its rung upwards and comes back, got ${settle.angles.slice(0, 12)}`);
		await atRest(springPage, "after the settle");
		// The motion's event comes with a frame, which on a slow machine is after the motion has been walked to its end.
		await waitUntil(async () => (await dialMotionLog(springPage)).length > movesInDrag, "the release's motion is on the record");
		await afterTwoFrames(springPage);
		assert((await dialMotionLog(springPage)).length === movesInDrag + 1, `the release starts one motion, got ${await dialMotionLog(springPage)}`);
		await springPage.mouse.move(thirdSpot.x, thirdSpot.y);
		await springPage.mouse.down();
		await springPage.mouse.move(secondSpot.x, secondSpot.y);
		await waitUntil(async () => (await springSlider.getAttribute("aria-valuenow")) === "2", "a falling drag reaches the second rung");
		await springPage.mouse.up();
		const fall = await walkDialMotion(springPage, "at the end of a falling drag");
		const lower = await restAngle(springPage);
		assert(firstLeaves(fall.angles, lower) < 0, `the drag ended falling: the needle leaves its rung downwards, got ${fall.angles.slice(0, 12)}`);
		await springCtx.close();
		pass("the needle stands at rest on opening, swings under half a second on a key or a click, stays with a drag and settles at its end");

		const stillCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
		await stillCtx.addInitScript(recordDialMotion);
		const stillPage = await stillCtx.newPage();
		await enterRoom(stillPage, "Spring Room");
		await stillPage.locator(".model-pick-trigger").first().click();
		const stillSlider = stillPage.locator(".model-pick-panel [role=slider]");
		await stillSlider.waitFor({ timeout: 10000 });
		const stands = async (moment: string, valueNow: string) => {
			await waitUntil(async () => (await stillSlider.getAttribute("aria-valuenow")) === valueNow, `${moment}: the slider says rung ${valueNow}`);
			await atRest(stillPage, moment);
			await afterTwoFrames(stillPage);
			await atRest(stillPage, `${moment}, two frames on`);
			assert((await dialMotionLog(stillPage)).length === 0, `${moment}: no motion on a reduced-motion page, got ${await dialMotionLog(stillPage)}`);
		};
		await stillSlider.focus();
		await stillPage.keyboard.press("Home");
		await stands("after the Home key", "1");
		await stillPage.keyboard.press("ArrowRight");
		await stands("after an arrow key", "2");
		const stillSpots = await rungSpots(stillPage);
		const stillLast = stillSpots[stillSpots.length - 1]!;
		await stillPage.mouse.click(stillLast.x, stillLast.y);
		await stands("after a click", String(stillSpots.length));
		const [stillFirst, stillSecond] = stillSpots as [typeof stillLast, typeof stillLast];
		await stillPage.mouse.move(stillFirst.x, stillFirst.y);
		await stillPage.mouse.down();
		await stands("on a press", "1");
		await stillPage.mouse.move(stillSecond.x, stillSecond.y);
		await stands("in a drag", "2");
		await stillPage.mouse.up();
		await stands("after a drag", "2");
		await stillCtx.close();
		pass("a page that asks for reduced motion jumps straight to rest, on a key, a click and a drag");
	}

	// --- The ring's number is readable in every state, theme and width ----------------------
	// Each state comes from the room's own frames: the ready frame's reading is set to the
	// zone's, held back for the empty ring, and the socket is cut for offline.
	{
		const zones = [{ zone: "green", percent: 12 }, { zone: "yellow", percent: 85 }, { zone: "red", percent: 97 }, { zone: "unknown", percent: null }];
		const widths = [{ name: "under the box", viewport: { width: 1280, height: 900 }, phone: false }, { name: "in the phone's box", viewport: { width: 390, height: 844 }, phone: true }];
		const readings: Array<{ where: string; ratio: number }> = [];
		for (const theme of ["dark", "light"]) for (const width of widths) {
			const ringCtx = await browser.newContext({ viewport: width.viewport, ...(width.phone ? { isMobile: true, hasTouch: true } : {}) });
			await keepARoute(ringCtx);
			await ringCtx.addInitScript(({ appearance, version }) => {
				localStorage.setItem("exxperts.appearance", appearance);
				localStorage.setItem("exxperts.whats-new-seen", version);
			}, { appearance: theme, version: whatsNewVersion });
			const ringPage = await ringCtx.newPage();
			await asSharedServer(ringPage);
			await ringPage.clock.install();
			let reading: { zone: string; percent: number | null } | "held" = zones[0];
			let cut = false;
			const live: WebSocketRoute[] = [];
			await ringPage.routeWebSocket(/\/ws\?/, (ws) => {
				if (cut) {
					void ws.close({ code: 4000, reason: "down" }).catch(() => {});
					return;
				}
				const room = ws.connectToServer();
				live.push(ws, room);
				room.onMessage((message) => {
					const frame = typeof message === "string" ? JSON.parse(message) : null;
					if (frame?.type !== "ready") return ws.send(message);
					if (reading === "held") return;
					const { zone, percent } = reading;
					const checkpointTokens = frame.contextHealth?.checkpointTokens ?? 100000;
					frame.contextHealth = { ...frame.contextHealth, checkpointTokens, tokens: percent == null ? null : Math.round((checkpointTokens * percent) / 100), checkpointPercent: percent, zone };
					ws.send(JSON.stringify(frame));
				});
				ws.onMessage((message) => room.send(message));
			});
			const where = width.phone ? ".composer-box" : ".composer-under-row";
			const measure = async (state: string, selector: string) => {
				await ringPage.locator(`${where} ${selector}`).first().waitFor({ timeout: 15000 });
				const ratio = await pillContrast(ringPage, `${where} ${selector}`);
				readings.push({ where: `${theme} ${width.name} ${state}`, ratio });
			};
			const open = async () => {
				await ringPage.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
				await ringPage.locator(".persistent-agent-card").filter({ hasText: "Keys Room" }).getByRole("link").click();
			};
			reading = "held";
			await open();
			await measure("waiting", ".composer-context-waiting.unknown");
			for (const zone of zones) {
				reading = zone;
				await open();
				await measure(zone.zone, `.composer-context-pill.${zone.zone}:not(.composer-context-waiting)`);
				if (!width.phone) {
					await ringPage.locator(`${where} .composer-context-pill`).first().hover();
					await measure(`${zone.zone} on hover`, `.composer-context-pill.${zone.zone}:hover`);
					await ringPage.mouse.move(0, 0);
				}
			}
			// The socket drops: the empty ring while it reconnects, then the word Offline once it gives up.
			cut = true;
			for (const ws of live.splice(0)) void ws.close({ code: 4000, reason: "down" }).catch(() => {});
			await measure("reconnecting", ".composer-context-waiting.unknown");
			// A shared server's room never gives up: the word Offline is this computer's, which shows it in the meter's place.
			await ringPage.unroute("**/api/remote/client-context");
			await open();
			await ringPage.locator(".composer-box textarea").first().waitFor({ timeout: 15000 });
			await ringPage.clock.fastForward(10 * 60_000);
			const offlineLabel = ringPage.locator(`${where} .composer-context-waiting.offline .composer-context-pill-label`).first();
			await waitUntil(async () => (await offlineLabel.innerText().catch(() => "")) === "Offline", `${theme} ${width.name}: the pill says Offline once reconnecting gives up`, 20000);
			await measure("offline", ".composer-context-waiting.offline");
			if (!width.phone) {
				await ringPage.locator(`${where} .composer-context-waiting.offline`).first().hover();
				await measure("offline on hover", ".composer-context-waiting.offline:hover");
				await ringPage.mouse.move(0, 0);
			}
			await ringCtx.close();
		}
		const shown = (list: typeof readings) => list.map(({ where, ratio }) => `${where}: ${ratio.toFixed(2)}:1`).join("; ");
		const low = readings.filter(({ ratio }) => ratio < 4.5);
		assert(low.length === 0, `the ring's number reaches 4.5:1 in every state, got ${shown(low)}`);
		pass(`the ring's number reaches 4.5:1 in every state, theme and width (${shown(readings)})`);
	}

	const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await ctx.newPage();
	let refuseOptions = false;
	await page.route(/\/model-options$/, (route) => (refuseOptions ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The models could not be read." }) }) : route.continue()));
	const effortFrames: Array<{ level?: string; explicit?: boolean }> = [];
	page.on("websocket", (ws) => ws.on("framesent", (frame) => {
		try { const msg = JSON.parse(String(frame.payload)); if (msg?.type === "effort") effortFrames.push(msg); } catch {}
	}));
	await enterRoom(page, "Pick Room");
	await sendAndWait(page, "First question on Claude.", "Answer from claude-fake.");
	assert((await triggerName(page)) === "Claude Fake", `the control names the model in use, got ${await triggerName(page)}`);

	// --- An effort pick goes out explicit and becomes the room's default -------------------
	await page.locator(".model-pick-trigger").first().click();
	const slider = page.locator(".model-pick-panel [role=slider]");
	await slider.waitFor({ timeout: 10000 });
	await slider.focus();
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowRight");
	const picked = await slider.getAttribute("aria-valuetext");
	await waitUntil(() => effortFrames.length >= 1, "the pick goes out on the room's socket");
	assert(effortFrames.every((frame) => frame.explicit === true), `every effort the page sends is marked explicit, got ${JSON.stringify(effortFrames)}`);
	const lastLevel = effortFrames[effortFrames.length - 1]!.level;
	await waitUntil(async () => (await api(`/api/persistent-agents/${pickId}/models`)).body?.effort === lastLevel, `the room's default becomes ${lastLevel}`);
	await page.keyboard.press("Escape");
	pass(`an effort pick (${picked}) goes out explicit and becomes the room's default for new conversations`);

	// --- A pick while the room answers applies to the next answer --------------------------
	const release = holdAnswers();
	const composer = page.locator("textarea").first();
	await composer.fill("Second question, held on Claude.");
	await sendFromBox(page);
	await page.locator(".stop-btn").waitFor({ timeout: 15000 });
	await pick(page, "GPT Fake");
	assert((await triggerName(page)) === "GPT Fake", `the control shows the pick at once, got ${await triggerName(page)}`);
	assert((await continuedLines(page).count()) === 0, "the switch waits for the answer to end");
	// A message typed meanwhile, sent the moment the answer ends.
	await composer.fill("Third question, sent as the answer ends.");
	release();
	await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the held answer ended");
	await composer.press("Enter");
	await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
	// The page held the message until the switch landed: it goes now if it stayed in the box.
	if ((await composer.inputValue()).trim()) {
		await sendFromBox(page);
	}
	await page.getByText("Answer from gpt-fake.").waitFor({ timeout: 20000 });
	const held = requests.filter((request) => request.asked.includes("Second question, held"));
	const third = requests.filter((request) => request.asked.includes("Third question, sent as the answer ends"));
	assert(held.length > 0 && held.every((request) => request.model === CLAUDE.model), `the held answer ran on Claude, got ${JSON.stringify(held.map((r) => r.model))}`);
	pass("a pick while the room answers shows at once and applies to the next answer");
	assert(third.length > 0 && third.every((request) => request.model === GPT.model), `the message sent as the answer ended is answered by GPT, got ${JSON.stringify(third.map((r) => r.model))}`);
	pass("a message sent right as the answer ends is answered by the picked model");
	await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the answer on GPT ended");

	// --- Two switches with no message between: one line, also after a reload ---------------
	await pick(page, "Claude Fake");
	await page.getByText("Continued on Claude Fake", { exact: true }).waitFor({ timeout: 15000 });
	await pick(page, "GPT Fake");
	await waitUntil(async () => (await page.getByText("Continued on Claude Fake", { exact: true }).count()) === 0 && (await continuedLines(page).count()) === 2, "the second switch takes the first one's line");
	const savedLines = async () => {
		const status = (await api(`/api/persistent-agents/${pickId}/status`)).body;
		const thread = (await api(`/api/persistent-agents/${pickId}/threads/${status.runtime.activeThreadId}`)).body.thread;
		return (thread?.items ?? []).map((item: any) => String(item.text ?? "")).filter((text: string) => /^Continued on /.test(text));
	};
	await waitUntil(async () => {
		const lines = await savedLines();
		return lines.length === 2 && lines.every((text: string) => text === "Continued on GPT Fake");
	}, "the saved conversation holds the second switch's line in place of the first");
	await enterRoom(page, "Pick Room");
	await page.getByText("Answer from gpt-fake.").waitFor({ timeout: 15000 });
	const afterReload = await continuedLines(page).allInnerTexts();
	assert(afterReload.length === 2 && afterReload.every((text) => text === "Continued on GPT Fake"), `after a reload the two switches leave one line beside the earlier one, got ${JSON.stringify(afterReload)}`);
	pass("two switches with no message between leave one line, also after a reload");

	// --- A switch written whose answer is lost: the page takes what is stored ----------------
	{
		const lostCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const lostPage = await lostCtx.newPage();
		// The server writes the switch; its answer and its socket frame never reach the page.
		let loseSwitch = false;
		let failReads = 0;
		let failedReads = 0;
		await lostPage.routeWebSocket(/\/ws\?/, (ws) => {
			const room = ws.connectToServer();
			room.onMessage((message) => {
				if (loseSwitch && typeof message === "string" && message.includes('"type":"model_switched"')) return;
				ws.send(message);
			});
			ws.onMessage((message) => room.send(message));
		});
		await lostPage.route(/\/switch-model$/, async (route) => {
			if (!loseSwitch) return route.continue();
			await route.fetch();
			await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The switch's answer was lost." }) });
		});
		await lostPage.route(new RegExp(`/api/persistent-agents/${lostId}/threads/[^/?]+$`), async (route) => {
			if (route.request().method() !== "GET" || failedReads >= failReads) return route.continue();
			failedReads += 1;
			await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Unavailable." }) });
		});
		const storedLost = async () => {
			const status = (await api(`/api/persistent-agents/${lostId}/status`)).body;
			return (await api(`/api/persistent-agents/${lostId}/threads/${status.runtime.activeThreadId}`)).body.thread;
		};
		const lostSend = lostPage.locator('button[title="Send"]').first();
		await enterRoom(lostPage, "Lost Room");
		await sendAndWait(lostPage, "First question in the lost room.", "Answer from claude-fake.");
		await pick(lostPage, "GPT Fake");
		await lostPage.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
		loseSwitch = true;
		await pick(lostPage, "Claude Fake");
		await lostPage.getByText("The switch's answer was lost.").waitFor({ timeout: 15000 });
		await waitUntil(async () => (await triggerName(lostPage)) === "Claude Fake", "the page shows the model the conversation is stored on");
		await waitUntil(async () => (await continuedLines(lostPage).allInnerTexts()).join("|") === "Continued on Claude Fake", "the page shows the stored line in place of the one it replaced");
		loseSwitch = false;
		const lostComposer = lostPage.locator("textarea").first();
		await lostComposer.fill("Second question after the lost answer.");
		await sendFromBox(lostPage);
		await waitUntil(async () => {
			const thread = await storedLost();
			return (thread?.items ?? []).some((item: any) => item.kind === "user" && String(item.text).includes("Second question after the lost answer.")) && (await lostPage.locator(".stop-btn").count()) === 0;
		}, "the next message is saved");
		await waitUntil(async () => {
			const lines = ((await storedLost())?.items ?? []).map((item: any) => String(item.text ?? "")).filter((text: string) => /^Continued on /.test(text));
			return lines.join("|") === "Continued on Claude Fake";
		}, "the page's next save keeps the stored line and never brings back the one it replaced");
		pass("a switch whose answer is lost: the page shows the stored model and line, and its next save keeps them");

		loseSwitch = true;
		failReads = 3;
		failedReads = 0;
		await lostComposer.fill("Third question, typed while the outcome is unknown.");
		await pick(lostPage, "GPT Fake");
		await waitUntil(() => failedReads >= 1, "the page asks for the stored conversation");
		assert(await lostSend.isDisabled(), "Send waits while the page cannot tell which model the conversation is on");
		await waitUntil(() => failedReads >= 3, "the page asks again while the read fails");
		assert(await lostSend.isDisabled(), "Send still waits after failed reads");
		await waitUntil(async () => (await triggerName(lostPage)) === "GPT Fake" && !(await lostSend.isDisabled()), "once a read lands, the stored model shows and Send is back");
		await waitUntil(async () => (await continuedLines(lostPage).allInnerTexts()).at(-1) === "Continued on GPT Fake", "the page shows the line the switch wrote");
		const keptLines = ((await storedLost())?.items ?? []).map((item: any) => String(item.text ?? "")).filter((text: string) => /^Continued on /.test(text));
		assert(keptLines.at(-1) === "Continued on GPT Fake", `no save while the reads failed took the switch's line away, got ${JSON.stringify(keptLines)}`);
		loseSwitch = false;
		pass("a lost switch answer whose reads fail holds Send until a read lands, then shows the stored model");

		// Leaving while the reads still fail: the page's last save on the way out keeps the switch's line too.
		loseSwitch = true;
		failReads = 1000;
		failedReads = 0;
		await pick(lostPage, "Claude Fake");
		await waitUntil(() => failedReads >= 1, "the page asks for the stored conversation");
		await lostPage.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await lostPage.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
		failReads = 0;
		loseSwitch = false;
		// The room list's row carries the lock; once it is free the page's way out, its last save included, is over.
		await waitUntil(async () => {
			const listed = (await api("/api/persistent-agents")).body;
			const row = (Array.isArray(listed) ? listed : listed?.agents ?? []).find((room: any) => room.id === lostId);
			return Boolean(row) && !row.activeLock;
		}, "the room is free again");
		const leftLines = ((await storedLost())?.items ?? []).map((item: any) => String(item.text ?? "")).filter((text: string) => /^Continued on /.test(text));
		assert(leftLines.at(-1) === "Continued on Claude Fake", `no save on the way out took the switch's line away, got ${JSON.stringify(leftLines)}`);
		await lostCtx.close();
		pass("leaving while the reads fail: the save on the way out keeps the switch's line");
	}

	// --- Picking the model an empty conversation shows keeps it there ------------------------
	{
		const pinCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const pinPage = await pinCtx.newPage();
		await enterRoom(pinPage, "Pin Room");
		await openModels(pinPage);
		const pinned = pinPage.waitForResponse((response) => response.url().endsWith("/switch-model") && response.request().method() === "POST");
		await pinPage.locator(".model-pick-panel .model-pick-row").filter({ hasText: "Claude Fake" }).click();
		assert((await pinned).status() === 200, "the pick of the model shown goes to the room");
		for (let i = 0; i < 2; i++) if (await pinPage.locator(".model-pick-panel").count()) await pinPage.keyboard.press("Escape");
		const repick = await api(`/api/persistent-agents/${pinId}/models`, { method: "PUT", body: JSON.stringify({ conversation: GPT }) });
		assert(repick.status === 200, `the room's default changes, got ${repick.status}`);
		const before = requests.length;
		await pinPage.locator("textarea").first().fill("The first question, after the room's default moved.");
		await sendFromBox(pinPage);
		// A conversation's first message carries the room's state after it, so the request is matched on its whole body.
		await waitUntil(() => requests.slice(before).some((request) => request.raw.includes("after the room's default moved")), "the first question reaches a model");
		const asked = requests.slice(before).filter((request) => request.raw.includes("after the room's default moved"));
		assert(asked.every((request) => request.model === CLAUDE.model), `the empty conversation keeps the model picked for it, got ${JSON.stringify(asked.map((request) => request.model))}`);
		await waitUntil(async () => (await pinPage.locator(".stop-btn").count()) === 0, "the answer ended");
		await pinCtx.close();
		pass("picking the model an empty conversation shows keeps it there when the room's default moves");
	}

	// --- A press on the rung shown is a pick, even where it stands for another level -------
	{
		const put = await api(`/api/persistent-agents/${clampId}/models`, { method: "PUT", body: JSON.stringify({ effort: "minimal" }) });
		assert(put.status === 200 && put.body?.effort === "minimal", `the room's default is set to minimal, got ${put.status} ${JSON.stringify(put.body)}`);
		const clampCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const clampPage = await clampCtx.newPage();
		await enterRoom(clampPage, "Clamp Room");
		await clampPage.locator(".model-pick-trigger").first().click();
		const clampSlider = clampPage.locator(".model-pick-panel [role=slider]");
		await clampSlider.waitFor({ timeout: 10000 });
		assert(/^low$/i.test(String(await clampSlider.getAttribute("aria-valuetext"))), `minimal shows on Claude's Low rung, got ${await clampSlider.getAttribute("aria-valuetext")}`);
		// The rung the dial stands on, whichever it is on this model's ladder.
		const lowSpot = (await rungSpots(clampPage))[Number(await clampSlider.getAttribute("aria-valuenow")) - 1]!;
		await clampPage.mouse.click(lowSpot.x, lowSpot.y);
		await waitUntil(async () => (await api(`/api/persistent-agents/${clampId}/models`)).body?.effort === "low", "a press on the Low rung shown picks Low: the room's default becomes low");
		await clampCtx.close();
		pass("a press on the rung shown picks it, also where it stood for another stored level");
	}

	// --- Too long for a model: the window, Remember and the new conversation on it ---------
	const optionsOf = async (agentId: string) => {
		const status = (await api(`/api/persistent-agents/${agentId}/status`)).body;
		const read = await api(`/api/persistent-agents/${agentId}/threads/${status.runtime.activeThreadId}/model-options`);
		assert(read.status === 200, `the panel's read answers, got ${read.status} ${JSON.stringify(read.body)}`);
		return read.body.models.find((row: any) => row.model === MID.model) as { fits: boolean; freshFits: boolean };
	};
	// The smallest window a new conversation of this room fits, by the panel's own read, with room for the entry the save adds.
	const fitMidToFreshConversation = async (agentId: string) => {
		let low = 1_000;
		let high = 200_000;
		writeModels(providerPort, low);
		assert(!(await optionsOf(agentId)).freshFits, "the search starts below what a new conversation needs");
		while (high - low > 100) {
			const middle = Math.floor((low + high) / 2);
			writeModels(providerPort, middle);
			if ((await optionsOf(agentId)).freshFits) high = middle; else low = middle;
		}
		writeModels(providerPort, high + 1500);
	};
	// Long messages until this conversation no longer fits the mid model.
	const outgrowMid = async (agentId: string) => {
		for (let round = 0; round < 8 && (await optionsOf(agentId)).fits; round++) {
			const answers = await page.locator(".messages").getByText(/^Answer from /).count();
			const composer = page.locator("textarea").first();
			await composer.fill(`Long message ${round}: ${"words to read ".repeat(4000)}`);
			await sendFromBox(page);
			await waitUntil(async () => (await page.locator(".messages").getByText(/^Answer from /).count()) > answers && (await page.locator(".stop-btn").count()) === 0, `the long message ${round} is answered`);
		}
		const mid = await optionsOf(agentId);
		assert(!mid.fits && mid.freshFits, `this conversation is too long for the mid model while a new one fits, got ${JSON.stringify(mid)}`);
	};
	await fitMidToFreshConversation(pickId);
	await outgrowMid(pickId);
	// On the desktop the room is one continuous chat, which the switch shortens first: the outgrown model reads like any other.
	await openModels(page);
	const outgrownRow = page.locator(".model-pick-panel .model-pick-row").filter({ hasText: "Mid Fake" });
	await waitUntil(async () => (await optionsOf(pickId)).fits === false && (await outgrownRow.count()) === 1, "the list shows the outgrown model");
	assert((await outgrownRow.getAttribute("aria-disabled")) === null && (await outgrownRow.getAttribute("title")) === null && (await outgrownRow.locator(".model-pick-row-hint").count()) === 0, `the outgrown model's row reads like any other, got ${await outgrownRow.getAttribute("aria-disabled")} ${JSON.stringify(await outgrownRow.getAttribute("title"))} ${JSON.stringify(await outgrownRow.innerText())}`);
	assert(!/too long/i.test(await page.locator(".model-pick-panel").innerText()), "the list never says the chat is too long");
	await page.keyboard.press("Escape");
	if (await page.locator(".model-pick-panel").count()) await page.keyboard.press("Escape");
	pass("on the desktop a model the chat is too long for reads like any other row, with no word or hover text about the chat's length");

	// --- On a shared server, where Remember stays: the window, Remember and the new conversation on it ---
	await stopSmokeServer(server);
	await startServer(true);
	await enterRoom(page, "Pick Room");
	assert((await api("/api/remote/client-context")).body?.sharedServer === true, "the server now runs as a shared server");
	await openModels(page);
	await (await midRowMarked(page)).click();
	const switchWindow = page.getByRole("dialog", { name: "Switch to Mid Fake?" });
	await switchWindow.waitFor({ timeout: 10000 });
	assert((await switchWindow.getByRole("heading").innerText()) === "Switch to Mid Fake?", `a window that can switch asks it, got ${await switchWindow.getByRole("heading").innerText()}`);
	assert((await switchWindow.innerText()).includes("This conversation is too long for Mid Fake. Remember it first, then continue in a new conversation on Mid Fake."), `the window says why, got ${await switchWindow.innerText()}`);
	await switchWindow.getByRole("button", { name: "Remember and switch" }).click();
	const save = page.getByRole("button", { name: "Save to memory" });
	const keepChatting = page.getByRole("button", { name: "Keep chatting" });
	await waitUntil(async () => (await save.count()) > 0 || (await keepChatting.count()) > 0, "Remember shows its review", 40_000);
	if (await save.count()) await save.click();
	await keepChatting.waitFor({ timeout: 30000 });
	await keepChatting.click();
	await waitUntil(async () => (await triggerName(page)) === "Mid Fake", "the new conversation runs on the picked model");
	const freshLines = await continuedLines(page).allInnerTexts();
	assert(freshLines.length === 1 && freshLines[0] === "Continued on Mid Fake", `the new conversation's one line says where it continued, got ${JSON.stringify(freshLines)}`);
	const freshStatus = (await api(`/api/persistent-agents/${pickId}/status`)).body;
	const fresh = (await api(`/api/persistent-agents/${pickId}/threads/${freshStatus.runtime.activeThreadId}`)).body.thread;
	assert(fresh.model.model === MID.model && fresh.items.filter((item: any) => /^Continued on /.test(String(item.text))).length === 1, `the saved new conversation is on the mid model with one line, got ${JSON.stringify({ model: fresh.model, items: fresh.items })}`);
	await sendAndWait(page, "First question in the new conversation.", "Answer from mid-fake.");
	pass("on a shared server, too long for a model: the window, Remember and switch, and the new conversation runs on it with one Continued on line");

	// --- A room this save would fill offers Remember only ---------------------------------
	writeModels(providerPort, 200000);
	await enterRoom(page, "Full Room");
	await pick(page, "GPT Fake");
	await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
	await fitMidToFreshConversation(fullId);
	await outgrowMid(fullId);
	await openModels(page);
	await (await midRowMarked(page)).click();
	const fullWindow = page.getByRole("dialog", { name: "Mid Fake needs a new conversation" });
	await fullWindow.waitFor({ timeout: 10000 });
	assert((await fullWindow.getByRole("heading").innerText()) === "Mid Fake needs a new conversation", `a window that cannot switch asks no switch question, got ${await fullWindow.getByRole("heading").innerText()}`);
	assert((await fullWindow.getByRole("button", { name: "Remember and switch" }).count()) === 0 && (await fullWindow.getByRole("button", { name: "Remember", exact: true }).count()) === 1 && (await fullWindow.getByRole("button", { name: "Cancel" }).count()) === 1, `a room this save fills offers Cancel and Remember only, got ${await fullWindow.innerText()}`);
	assert((await fullWindow.innerText()).includes("This save fills Full Room: it will hold 20 conversations, as many as it can."), `the window says Remember's own sentence, got ${await fullWindow.innerText()}`);
	await fullWindow.getByRole("button", { name: "Cancel" }).click();
	await waitUntil(async () => (await fullWindow.count()) === 0, "Cancel closes the window");
	assert((await triggerName(page)) === "GPT Fake", `Cancel switches nothing, got ${await triggerName(page)}`);
	pass("a room this save would fill offers Remember only, and Cancel switches nothing");

	// --- Remember and switch, cancelled, then cut by a reload --------------------------------
	writeModels(providerPort, 200000);
	await enterRoom(page, "Cancel Room");
	await pick(page, "GPT Fake");
	await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
	const cancelRoomModel = async () => (await api(`/api/persistent-agents/${cancelId}/models`)).body.models.conversation.stored?.model;
	assert((await cancelRoomModel()) === GPT.model, `the pick in the chat is the room's conversation model, got ${await cancelRoomModel()}`);
	const startRememberAndSwitch = async () => {
		await fitMidToFreshConversation(cancelId);
		await outgrowMid(cancelId);
		await openModels(page);
		await (await midRowMarked(page)).click();
		const ask = page.getByRole("dialog", { name: "Switch to Mid Fake?" });
		await ask.waitFor({ timeout: 10000 });
		await ask.getByRole("button", { name: "Remember and switch" }).click();
	};
	const generateButton = page.getByRole("button", { name: /^(Generate again|Generate memory proposal|Try again)$/ });
	const saveAndKeepChatting = async () => {
		const saveButton = page.getByRole("button", { name: "Save to memory" });
		const keep = page.getByRole("button", { name: "Keep chatting" });
		await waitUntil(async () => (await saveButton.count()) > 0 || (await keep.count()) > 0, "Remember shows its review", 40_000);
		if (await saveButton.count()) await saveButton.click();
		await keep.waitFor({ timeout: 30000 });
		await keep.click();
	};
	let releaseRemember = holdRemember();
	await startRememberAndSwitch();
	const cancelRead = page.getByRole("button", { name: "Cancel", exact: true });
	// A cancel slow to reach the server: Generate again sends no start before it
	// lands, or the start would join the read that cancel then stops; and a
	// second Cancel ends that wait at once.
	let startsSent = 0;
	const countStarts = (request: PageRequest) => { if (/\/checkpoint\/propose$/.test(request.url())) startsSent += 1; };
	let letSlowCancelGo = () => {};
	const slowCancelHeld = new Promise<void>((resolve) => { letSlowCancelGo = resolve; });
	await page.route(/\/checkpoint\/cancel$/, async (route) => { await slowCancelHeld; await route.continue(); }, { times: 1 });
	await cancelRead.waitFor({ timeout: 15000 });
	await cancelRead.click();
	page.on("request", countStarts);
	await generateButton.waitFor({ timeout: 15000 });
	await generateButton.click();
	await cancelRead.waitFor({ timeout: 15000 });
	await cancelRead.click();
	await generateButton.waitFor({ timeout: 15000 });
	page.off("request", countStarts);
	assert(startsSent === 0, `Generate again sends no start while the page's cancel is on its way, got ${startsSent}`);
	const slowCancelAnswered = page.waitForResponse((response) => /\/checkpoint\/cancel$/.test(response.url()));
	letSlowCancelGo();
	await slowCancelAnswered;
	pass("Remember cancelled with the cancel slow to arrive: Generate again starts nothing before it lands, and Cancel ends that wait at once");
	// Reading again, the cancelled read still held: Cancel, then Generate again at once.
	await generateButton.click();
	await cancelRead.waitFor({ timeout: 15000 });
	await cancelRead.click();
	releaseRemember();
	await generateButton.waitFor({ timeout: 15000 });
	await generateButton.click();
	const cancelledFrom = (await api(`/api/persistent-agents/${cancelId}/status`)).body.runtime.activeThreadId;
	// The new conversation's read fails: the long one's fits must not stand in for it.
	refuseOptions = true;
	await saveAndKeepChatting();
	await waitUntil(async () => (await api(`/api/persistent-agents/${cancelId}/status`)).body.runtime.activeThreadId !== cancelledFrom, "the new conversation is open");
	const afterCancel = (await api(`/api/persistent-agents/${cancelId}/status`)).body.runtime.activeThreadId;
	const afterCancelModel = (await api(`/api/persistent-agents/${cancelId}/threads/${afterCancel}`)).body.thread?.model?.model;
	assert(afterCancelModel === GPT.model && (await cancelRoomModel()) === GPT.model, `a cancelled Remember and switch takes its switch with it: the new conversation starts on the room's model, the chat's earlier pick GPT Fake, got ${afterCancelModel}, the room on ${await cancelRoomModel()}`);
	await waitUntil(async () => (await triggerName(page)) === "GPT Fake", "the control names the room's model");
	pass("Remember and switch, cancelled: Remember run again starts the new conversation on the room's model, the chat's earlier pick");
	await page.locator(".model-pick-trigger").first().click();
	const staleWait = page.locator(".model-pick-panel");
	await staleWait.waitFor({ timeout: 10000 });
	if (await staleWait.locator(".model-pick-effort-model").count()) await staleWait.locator(".model-pick-effort-model").click();
	await staleWait.getByRole("button", { name: "Try again" }).first().waitFor({ timeout: 10000 });
	assert((await staleWait.getByText("New conversation", { exact: true }).count()) === 0, `a failed read in the new conversation never shows the long one's fits, got ${await staleWait.innerText()}`);
	refuseOptions = false;
	await page.keyboard.press("Escape");
	if (await staleWait.count()) await page.keyboard.press("Escape");
	pass("a failed read after Remember shows no fits of the conversation before");

	releaseRemember = holdRemember();
	await startRememberAndSwitch();
	await page.getByRole("button", { name: "Cancel", exact: true }).waitFor({ timeout: 15000 });
	await enterRoom(page, "Cancel Room");
	refuseRemember = true;
	releaseRemember();
	await generateButton.waitFor({ timeout: 60000 });
	refuseRemember = false;
	await generateButton.click();
	await saveAndKeepChatting();
	await waitUntil(async () => (await triggerName(page)) === "Mid Fake", "after a reload and a failed read, Remember run again still continues on the picked model");
	pass("Remember and switch, cut by a reload and a failed read: Remember run again continues on the picked model");

	// The read fails while nobody is in the room: entering shows it, and Remember run again keeps the switch.
	writeModels(providerPort, 200000);
	await pick(page, "GPT Fake");
	await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 15000 });
	releaseRemember = holdRemember();
	await startRememberAndSwitch();
	await page.getByRole("button", { name: "Cancel", exact: true }).waitFor({ timeout: 15000 });
	const awayFrom = (await api(`/api/persistent-agents/${cancelId}/status`)).body.runtime.activeThreadId;
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
	refuseRemember = true;
	releaseRemember();
	await waitUntil(async () => (await api(`/api/persistent-agents/${cancelId}/checkpoint/progress?conversationId=${awayFrom}`)).body?.state === "failed", "the read fails while nobody is in the room", 60_000);
	refuseRemember = false;
	await enterRoom(page, "Cancel Room");
	await generateButton.waitFor({ timeout: 20000 });
	await generateButton.click();
	await saveAndKeepChatting();
	await waitUntil(async () => (await triggerName(page)) === "Mid Fake", "Remember run again after a failure nobody saw still continues on the picked model");
	pass("Remember and switch whose read failed while nobody was in the room: entering shows it, and run again continues on the picked model");

	await ctx.close();
	console.log(`model-pick-page smoke: ${passes} checks passed`);
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { await browser?.close(); } catch {}
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
