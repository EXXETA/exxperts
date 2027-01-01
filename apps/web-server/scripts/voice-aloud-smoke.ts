// Read aloud in an answer's menu, in the page: the real server and page against a
// synthetic gateway, with the speaking model stood in for as in
// voice-ui-smoke.ts, since no test machine has it: every line asked for gets a
// short silent clip, and what the page plays is counted where it is played.
//
// A press reads the answer from its start, a line at a time, and names a table
// or code instead of reading it; the next press, Escape, a sent message,
// dictation, a conversation, Settings and leaving the room end it; one answer
// reads at a time; the first press gets the voice; what fails is said, and Try
// again goes on where it broke off; and a phone or a shared server has none.
//
// Run: npm run smokes -- voice-aloud
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { fromMore, inMore } from "./smoke-message-menu.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";
import { openAppHome } from "./smoke-open-app.js";

const waitUntil = waitEvery(50, 15_000);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("voice aloud smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-voice-aloud-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const { wavFromFloat32 } = await import("../src/voice.js");

const MODEL = { provider: "fake-gpt", model: "gpt-fake" };
const ROOM = "Voice Room";

/** What the gateway answers next. */
let answer = "";

const gateway = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		const sse = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: answer }, finish_reason: null }] });
		sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];
const failures: string[] = [];
let passes = 0;

type AloudPage = {
	page: Page;
	/** The lines the page asked to be spoken, and how. */
	asked: { text: string; language?: string; conversation?: string; first?: boolean }[];
	/** The speech route fails from now on, or works again. */
	fails(on: boolean): void;
	/** The model's downloads the page asked for and stopped. */
	downloads: string[];
};

async function openRoom(options: { away?: "phone" | "shared"; missing?: boolean; clipSeconds?: number } = {}): Promise<AloudPage> {
	const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["microphone"] });
	const asked: AloudPage["asked"] = [];
	const downloads: string[] = [];
	let failing = false;
	await context.addInitScript({ content: `(() => {
		window.sounding = 0;
		window.most = 0;
		const start = AudioBufferSourceNode.prototype.start;
		AudioBufferSourceNode.prototype.start = function (...at) {
			window.most = Math.max(window.most, ++window.sounding);
			this.addEventListener("ended", () => { window.sounding--; });
			return start.apply(this, at);
		};
	})()` });
	await context.routeWebSocket(/\/ws\/voice/, (ws) => { ws.onMessage(() => {}); ws.send(JSON.stringify({ type: "ready" })); });
	const arrived = new Map<string, number>();
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch();
		const payload = await response.json();
		const models = payload.models.map((model: { id: string; bytes: number }) => {
			const asks = arrived.get(model.id);
			// A download here takes four looks, stopped ones none.
			if (asks !== undefined) arrived.set(model.id, asks + 1);
			const installed = !options.missing || (asks ?? 0) >= 4;
			return { ...model, installed, download: { phase: installed ? "ready" : asks === undefined ? "idle" : "downloading", receivedBytes: installed ? model.bytes : model.bytes * ((asks ?? 0) / 5), totalBytes: model.bytes, unpackedBytes: 0, message: null, running: asks !== undefined && !installed } };
		});
		await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models } });
	});
	await context.route("**/api/voice/models/*/download", async (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-2)!;
		downloads.push(`${route.request().method()} ${id}`);
		if (route.request().method() === "POST") arrived.set(id, 0);
		else arrived.delete(id);
		await route.fulfill({ json: {} });
	});
	if (options.away) {
		await context.route("**/api/remote/client-context", async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), ...(options.away === "phone" ? { remote: true } : { sharedServer: true }) } });
		});
	}
	const clip = wavFromFloat32(new Float32Array(Math.round(16_000 * (options.clipSeconds ?? 0.05))), 16_000);
	await context.route("**/api/voice/tts", async (route) => {
		if (failing) { await route.fulfill({ status: 500, json: { error: "onnx: bad tensor" } }); return; }
		asked.push(route.request().postDataJSON());
		await route.fulfill({ contentType: "audio/wav", body: clip });
	});
	const page = await context.newPage();
	await watchRoomReady(page);
	await openAppHome(page, baseUrl);
	await enter(page);
	return { page, asked, downloads, fails: (on) => { failing = on; } };
}

async function enter(page: Page): Promise<void> {
	await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
	await box(page).waitFor({ timeout: 15000 });
	await roomReady(page);
}

const box = (page: Page) => page.locator("textarea").first();
/** The answers that are whole. */
const answers = (page: Page) => page.locator(".messages .bubble-row.with-marks:not(.user)");
/** Whether the newest can be read. */
const readable = async (page: Page) => (await inMore(answers(page).last())).includes("Read aloud");
const read = (page: Page, at = -1) => fromMore(answers(page).nth(at), "Read aloud");
const stop = (page: Page) => page.getByRole("button", { name: "Stop reading", exact: true });
const sounding = (page: Page) => page.evaluate(() => (window as unknown as { sounding: number }).sounding);
const lines = (aloud: AloudPage) => aloud.asked.map((line) => line.text);

/** Sends a message and waits until its answer is whole, which is when it can be read. */
async function ask(page: Page, words: string, says: string): Promise<void> {
	answer = says;
	const before = await answers(page).count();
	await box(page).fill(words);
	await sendFromBox(page);
	await waitUntil(async () => (await answers(page).count()) === before + 1, `the answer to ${JSON.stringify(words)} is there`);
	assert(await readable(page), "and can be read");
}

/** Has the newest answer read and waits for its sound. */
async function start(page: Page): Promise<void> {
	await read(page);
	await waitUntil(async () => (await sounding(page)) === 1, "it is heard");
	assert((await stop(page).count()) === 1, "and can be stopped");
}

async function silent(page: Page, why: string): Promise<void> {
	await waitUntil(async () => (await sounding(page)) === 0 && (await stop(page).count()) === 0, why);
}

async function row(label: string, options: Parameters<typeof openRoom>[0], check: (aloud: AloudPage) => Promise<void>): Promise<void> {
	let aloud: AloudPage | undefined;
	try {
		aloud = await openRoom(options);
		await check(aloud);
		passes += 1;
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(error as Error).message}`);
	} finally {
		if (aloud) await closeContext(aloud.page.context());
	}
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 200_000, maxTokens: 16_000, cost: { input: 10, output: 10, cacheRead: 10, cacheWrite: 10 } }] } } });
	write(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-gpt" } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	roomModels.writeRoomModels(agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId, { conversation: MODEL });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 25_000);
	browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });

	const REPORT = "## Der Stand\n\nDas Budget ist **genehmigt**. Die Zahlen:\n\n| Posten | Betrag |\n|---|---|\n| Miete | 900 |\n\n- Anna rufen\n- Rechnung senden\n\n```ts\nconst geheim = 1;\n```\n\nDas ist alles.";
	const LONG = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i + 1} of the answer.`).join(" ");

	await row("a press reads the answer from its start, line by line, and names a table and code in its language", {}, async (aloud) => {
		const { page, asked } = aloud;
		await ask(page, "Wie steht es?", REPORT);
		await page.waitForTimeout(300);
		assert(asked.length === 0, "nothing is read before the press");
		assert(!(await inMore(page.locator(".bubble-row.user.with-marks").last())).includes("Read aloud"), "a message of one's own can't be read");
		await box(page).focus();
		const more = answers(page).last().getByRole("button", { name: "More", exact: true });
		await more.focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		await waitUntil(async () => more.evaluate((el) => el === document.activeElement && getComputedStyle(el.closest(".message-actions")!).opacity === "1"), "the keyboard finds the menu beside Copy, in sight");
		await page.keyboard.press("Enter");
		const item = page.getByRole("menuitem", { name: "Read aloud", exact: true });
		for (let step = 0; step < 6 && !(await item.evaluate((el) => el === document.activeElement)); step++) await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await stop(page).waitFor();
		assert(await more.evaluate((el) => el === document.activeElement), "and is back on it as the menu closes");
		await waitUntil(async () => (await stop(page).count()) === 0, "it ends by itself");
		const wanted = ["Der Stand", "Das Budget ist genehmigt.", "Die Zahlen:", "Hier steht eine Tabelle.", "Anna rufen", "Rechnung senden", "Hier steht Code.", "Das ist alles."];
		assert(JSON.stringify(lines(aloud)) === JSON.stringify(wanted), `the lines, got ${JSON.stringify(lines(aloud))}`);
		assert(asked.every((line) => line.language === "auto" && line.conversation === "de") && asked[0].first === true, `in the answer's language, the first the fast way, got ${JSON.stringify(asked[0])}`);
		assert(await readable(page), "and can be read again");
	});

	await row("a press, Escape, a message, dictation, Settings and leaving the room stop it; one answer reads at a time", { clipSeconds: 20 }, async (aloud) => {
		const { page, asked } = aloud;
		await ask(page, "One?", LONG);
		await start(page);
		await page.waitForTimeout(500);
		assert(asked.length <= 3, `the sound is made as it is needed, not for the whole answer, got ${asked.length} lines`);
		await stop(page).click();
		await silent(page, "a second press stops it");
		await start(page);
		await page.keyboard.press("Escape");
		await silent(page, "Escape stops it");
		await ask(page, "Two?", "A short second answer.");
		// The room keeps the answers of the rows before.
		const before = await answers(page).count();
		await read(page, before - 2);
		await waitUntil(async () => (await sounding(page)) === 1, "the first answer reads");
		await read(page);
		await waitUntil(() => lines(aloud).at(-1) === "A short second answer.", "the second reads");
		await waitUntil(async () => (await sounding(page)) === 1, "alone");
		assert((await stop(page).count()) === 1 && (await inMore(answers(page).last())).includes("Stop reading") && (await inMore(answers(page).nth(before - 2))).includes("Read aloud"), "the first can be read again");
		answer = "Third.";
		await box(page).fill("Three?");
		await sendFromBox(page);
		await silent(page, "a message stops it");
		await waitUntil(async () => (await answers(page).count()) === before + 1, "the third answer is there");
		await start(page);
		await page.locator(".composer").getByRole("button", { name: "Dictate", exact: true }).click();
		await waitUntil(async () => (await sounding(page)) === 0, "dictation stops it, or it would be written down");
		assert(!(await readable(page)) && (await stop(page).count()) === 0, "and nothing can be read into it");
		await page.keyboard.press("Escape");
		await waitUntil(() => readable(page), "afterwards it can");
		await start(page);
		await page.keyboard.press("ControlOrMeta+,");
		await page.locator(".settings-overlay").waitFor();
		await silent(page, "Settings stop it, where voices are tried out");
		await page.keyboard.press("Escape");
		await page.locator(".settings-overlay").waitFor({ state: "detached" });
		await start(page);
		await page.getByRole("link", { name: "All rooms" }).or(page.getByRole("button", { name: "All rooms", exact: true })).first().click();
		await waitUntil(async () => (await sounding(page)) === 0, "leaving the room stops it");
		await enter(page);
		assert((await stop(page).count()) === 0, "and it doesn't go on by itself");
		assert((await page.evaluate(() => (window as unknown as { most: number }).most)) <= 2, "two never sound but for the end of a fade");
	});

	await row("a conversation stops it and hides the button until it is over", { clipSeconds: 20 }, async (aloud) => {
		const { page } = aloud;
		await ask(page, "One?", LONG);
		await start(page);
		await page.getByRole("button", { name: "Call this room" }).click();
		await silent(page, "the conversation has the voice");
		await page.locator(".voice-panel.is-listening").waitFor({ timeout: 15000 });
		assert(!(await readable(page)), "nothing else can speak");
		assert((await page.getByRole("button", { name: "Copy message" }).count()) > 0, "Copy stays");
		await page.getByRole("button", { name: "Hang up" }).click();
		await waitUntil(() => readable(page), "afterwards it can");
	});

	await row("what fails is said in plain words, and Try again goes on from there", {}, async (aloud) => {
		const { page } = aloud;
		await ask(page, "One?", "The first sentence is fine. The second one fails. The third is the end.");
		aloud.fails(true);
		await read(page);
		const toast = page.locator(".room-toast.error");
		await toast.waitFor();
		const words = await toast.innerText();
		assert(words.includes("This answer could not be read aloud.") && !words.includes("onnx"), `the words are for people, got ${JSON.stringify(words)}`);
		await silent(page, "the button is back");
		aloud.fails(false);
		await toast.getByRole("button", { name: "Try again" }).click();
		await waitUntil(() => aloud.asked.length === 3, "it reads after all");
		assert((await toast.count()) === 0, "and the notice is gone");
		await silent(page, "to the end");
		await page.route("**/api/voice/tts", async (route) => {
			if (route.request().postDataJSON().text.startsWith("The second")) await route.fulfill({ status: 500, json: {} });
			else await route.fallback();
		});
		aloud.asked.length = 0;
		await read(page);
		await toast.waitFor();
		await page.unroute("**/api/voice/tts");
		aloud.asked.length = 0;
		await toast.getByRole("button", { name: "Try again" }).click();
		await waitUntil(() => aloud.asked.length === 2, "the rest is read");
		assert(lines(aloud)[0] === "The second one fails.", `from the sentence that failed, got ${JSON.stringify(lines(aloud))}`);
	});

	await row("the first press gets the voice and shows how far it is; a press in between stops that", { missing: true }, async (aloud) => {
		const { page, downloads } = aloud;
		await ask(page, "One?", "Now you hear me.");
		assert(downloads.length === 0, "nothing is fetched before the press");
		await read(page);
		await page.getByText("Getting the voice, just this once").waitFor();
		await stop(page).click();
		await waitUntil(() => downloads.length === 2, "the download stops");
		assert(aloud.asked.length === 0, "and nothing is read");
		await read(page);
		await page.getByText(/^(?:[2-9]|\d\d)%$/).waitFor();
		await waitUntil(() => aloud.asked.length === 1, "it reads by itself once the voice is there");
		assert(downloads.join() === "POST supertonic-3,DELETE supertonic-3,POST supertonic-3", `only the speaking model is fetched, got ${downloads.join()}`);
	});

	// A paired phone has it too: phone-voice-ui-smoke.ts.
	await row("a shared server has no such button", { away: "shared" }, async ({ page }) => {
		answer = "Written only.";
		const before = await page.getByText("Written only.").count();
		await box(page).fill("One?");
		await sendFromBox(page);
		await waitUntil(async () => (await page.getByText("Written only.").count()) > before, "the answer is there");
		await page.getByRole("button", { name: "Copy message" }).last().waitFor({ state: "attached" });
		await page.waitForTimeout(300);
		assert(!(await readable(page)), "nor in its menu");
	});

	if (failures.length > 0) throw new Error(`${failures.length} of ${failures.length + passes} rows failed`);
	console.log(`voice-aloud-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`voice-aloud-smoke FAILED: ${(error as Error).message}`);
	console.error(serverOutput.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
