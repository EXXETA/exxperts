// Dictating and talking in the page: the real server, page and microphone path
// (a fake device, the audio worklet under the page's security header) against
// a synthetic gateway. The two models are stood in for, as no test machine
// has them: the script says what the microphone's stream "heard", and every
// sentence to be spoken gets a short silent clip.
//
// Dictation puts words in the box at the caret and sends nothing by itself;
// a conversation sends each turn as the person's own words, marked spoken only
// for the model, and speaks the answer; talking over it stops it, nodding along
// or its own echo doesn't; the first press gets the missing models and begins
// by itself; and a phone or a shared server has none of it.
//
// Run: npm run smokes -- voice-ui
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page, type WebSocketRoute } from "playwright";
import { closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { openAppHome, allRoomsLink, openRoomPanel, openRoomSettings } from "./smoke-open-app.js";
import { TALK_KEY, TALK_MODIFIER } from "./smoke-mac-keys.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("voice ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-voice-ui-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const { NOT_SPOKEN_HINT, SPOKEN_CONVERSATION_HINT } = await import("../src/spoken-message.js");
const { wavFromFloat32 } = await import("../src/voice.js");

const MODEL = { provider: "fake-gpt", model: "gpt-fake" };
const ROOM = "Voice Room";
/** Another one, to look into while a call is on. */
const OTHER = "Other Room";

/** What the gateway was sent as the newest user message, one entry per call. */
const asked: string[] = [];
type Answer = { pieces: string[]; holds: boolean; /** Calls this tool instead of ending. */ tool?: { name: string; args: unknown }; /** Writes nothing until this is over. */ after?: Promise<unknown>; /** Nor its second piece until the first of these is, and so on. */ between?: Promise<unknown>[] };
/** The gateway answers in these pieces; with `holds`, it stays open after them until the page stops it. */
let answer: Answer = { pieces: [], holds: false };
/** Answers for the next calls, before `answer` counts again: a job of several steps. */
let steps: Answer[] = [];
/** What a call that ended was summed up from, one entry per call, and the line that comes back. */
const summed: string[] = [];
let title = "NONE";

const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}");
		const wordsOf = (content: unknown): string => (typeof content === "string" ? content : ((content ?? []) as { text?: string }[]).map((part) => part.text ?? "").join(""));
		// The app's own room-state message travels as the user's too, behind the person's.
		const typed = (body.messages ?? []).filter((message: { role?: string }) => message.role === "user").map((message: { content?: unknown }) => wordsOf(message.content)).filter((words: string) => !words.startsWith("# Room state"));
		const isCall = (typed.at(-1) ?? "").startsWith("---\n");
		(isCall ? summed : asked).push(typed.at(-1) ?? "");
		const sse = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		const { pieces, holds: open, tool, after, between }: Answer = isCall ? { pieces: [title], holds: false } : steps.shift() ?? answer;
		await after;
		if (res.destroyed) return;
		for (const [at, piece] of pieces.entries()) {
			if (at > 0) await between?.[at - 1];
			sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: piece }, finish_reason: null }] });
		}
		if (open) return;
		if (tool) sse({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${asked.length}`, type: "function", function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }, finish_reason: null }] });
		sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];
const failures: string[] = [];
let passes = 0;

type VoicePage = {
	page: Page;
	/** The sentences the page asked to be spoken. */
	spoken: string[];
	/** The microphone's stream heard this. */
	hears(event: { type: "speech" | "partial" | "soon" | "turn" | "own"; text?: string; heard?: string; open?: true }): void;
	/** What a finished dictation heard. */
	dictated(words: string): void;
	/** Sound frames the stream got, and what else the page told it. */
	frames(): number;
	told: string[];
	/** Microphone streams open now. */
	open(): number;
	/** Text frames the page sent the room. */
	sent: string[];
	/** The models' downloads the page asked for and stopped. */
	downloads: string[];
};

async function openRoom(options: { shared?: boolean; missing?: boolean; trouble?: "slow" | null; clipSeconds?: number } = {}): Promise<VoicePage> {
	const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["microphone"] });
	const spoken: string[] = [];
	const sent: string[] = [];
	const told: string[] = [];
	const downloads: string[] = [];
	let words = "";
	let frames = 0;
	const streams = new Set<WebSocketRoute>();
	await context.routeWebSocket(/\/ws\/voice/, (ws) => {
		streams.add(ws);
		ws.onMessage((message) => {
			if (typeof message !== "string") { frames += 1; return; }
			told.push(message);
			if (JSON.parse(message).type === "finish") ws.send(JSON.stringify({ type: "final", text: words }));
		});
		ws.onClose(() => { streams.delete(ws); });
		ws.send(JSON.stringify({ type: "ready" }));
	});
	const arrived = new Map<string, number>();
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch();
		const payload = await response.json();
		// Where models are fetched, the computer is one that can have the better listening too.
		if (options.missing && !payload.models.some((model: { id: string }) => model.id === "parakeet-ultra")) payload.models.push({ id: "parakeet-ultra", name: "Parakeet Ultra", blurb: "", kind: "speech-in-better", languages: 25, bytes: 744_172_144 });
		const models = payload.models.map((model: { id: string; bytes: number }) => {
			const asks = arrived.get(model.id);
			// A download here takes four looks, stopped ones none.
			if (asks !== undefined) arrived.set(model.id, asks + 1);
			const installed = !options.missing || (asks ?? 0) >= 4;
			return { ...model, installed, trouble: options.trouble, download: { phase: installed ? "ready" : asks === undefined ? "idle" : "downloading", receivedBytes: installed ? model.bytes : model.bytes * ((asks ?? 0) / 5), totalBytes: model.bytes, unpackedBytes: 0, message: null, running: asks !== undefined && !installed } };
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
	if (options.shared) {
		await context.route("**/api/remote/client-context", async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), sharedServer: true } });
		});
	}
	const clip = wavFromFloat32(new Float32Array(Math.round(16_000 * (options.clipSeconds ?? 0.05))), 16_000);
	await context.route("**/api/voice/tts", async (route) => {
		spoken.push(route.request().postDataJSON().text);
		await route.fulfill({ contentType: "audio/wav", body: clip });
		// As the server does: how the sentence sounds to the listener.
		const { text } = route.request().postDataJSON();
		for (const ws of streams) ws.send(JSON.stringify({ type: "own", text, heard: text }));
	});
	const page = await context.newPage();
	page.on("websocket", (ws) => ws.on("framesent", (frame) => { if (typeof frame.payload === "string" && !ws.url().includes("/ws/voice")) sent.push(frame.payload); }));
	await watchRoomReady(page);
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
	await page.locator("textarea").first().waitFor({ timeout: 15000 });
	await roomReady(page);
	return { page, spoken, sent, told, downloads, hears: (event) => { for (const ws of streams) ws.send(JSON.stringify(event)); }, dictated: (next) => { words = next; }, frames: () => frames, open: () => streams.size };
}

const box = (page: Page) => page.locator("textarea").first();
const dictate = (page: Page) => page.locator(".composer").getByRole("button", { name: "Dictate", exact: true });
const talk = (page: Page) => page.getByRole("button", { name: "Call this room" });
const panelIs = (page: Page, status: string) => page.locator(`.voice-panel.is-${status}`).waitFor({ timeout: 15000 });
const holds = (page: Page, words: string) => waitUntil(async () => (await box(page).inputValue()) === words, `the box holds ${JSON.stringify(words)}`).catch(async (error: Error) => { throw new Error(`${error.message}, not ${JSON.stringify(await box(page).inputValue())}`); });
const aborts = (voice: VoicePage) => voice.sent.filter((frame) => JSON.parse(frame).type === "abort").length;

/** Dictation is on and sound goes out. */
async function listening(voice: VoicePage): Promise<void> {
	await voice.page.getByRole("group", { name: "Dictation" }).getByText("Listening").waitFor({ timeout: 15000 });
	const before = voice.frames();
	await waitUntil(() => voice.frames() > before, "the microphone's sound goes out");
}

/** What both said in the call that is on, as the words over its strip show it. */
async function wordsOf(page: Page): Promise<string[]> {
	if ((await page.locator(".call-words").count()) === 0) await page.getByRole("button", { name: "Words" }).click();
	return (await page.locator(".call-words > :not(.call-words-none)").allInnerTexts()).map((text) => text.trim());
}
/** The person's messages in the conversation: those in the chat, and those of the call that is on. */
const minesOf = async (page: Page) => { await wordsOf(page); return [...await page.locator(".messages .bubble-col.user").allInnerTexts(), ...await page.locator(".call-words p.is-mine:not(.is-coming)").allInnerTexts()]; };
const working = (page: Page) => page.locator(".call-word", { hasText: "Working" }).waitFor({ timeout: 15000 });

/** One turn of a conversation, as the server tells it. */
function say(voice: VoicePage, words: string): void {
	voice.hears({ type: "speech" });
	voice.hears({ type: "partial", text: words });
	voice.hears({ type: "turn", text: words });
}

async function row(label: string, options: Parameters<typeof openRoom>[0], check: (voice: VoicePage) => Promise<void>): Promise<void> {
	// One row on its own, while it is worked on.
	if (process.env.ROW && !label.includes(process.env.ROW)) return;
	let voice: VoicePage | undefined;
	try {
		voice = await openRoom(options);
		await check(voice);
		passes += 1;
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(error as Error).message}`);
		if (voice && process.env.CALL_SHOT) await voice.page.screenshot({ path: `${process.env.CALL_SHOT}/failed-${failures.length}.png` });
	} finally {
		if (voice) await closeContext(voice.page.context());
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
	for (const displayName of [ROOM, OTHER]) roomModels.writeRoomModels(agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId, { conversation: MODEL });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 25_000);
	browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });

	await row("dictation writes at the caret, to correct before it is sent, and Enter sends it as typed", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["Noted."], holds: false };
		await box(page).fill("Dear Anna,");
		await dictate(page).click();
		await listening(voice);
		voice.hears({ type: "partial", text: "the numbers." });
		await holds(page, "Dear Anna, the numbers");
		const [words, sound, whole] = await Promise.all([box(page), page.getByRole("group", { name: "Dictation" }), page.locator(".composer-box").first()].map(async (part) => (await part.boundingBox())!));
		assert(words!.x - whole!.x < 24 && sound!.y >= words!.y + words!.height - 1, `while it listens the words begin at the box's left edge, the wave under them: ${JSON.stringify({ words, sound, whole })}`);
		if (process.env.VOICE_SHOTS) await page.locator(".composer-box").first().screenshot({ path: `${process.env.VOICE_SHOTS}/dictating.png` });
		voice.dictated("the numbers are ready.");
		await page.getByRole("button", { name: "Done" }).click();
		await holds(page, "Dear Anna, the numbers are ready.");
		await dictate(page).waitFor();
		assert(voice.open() === 0, "the microphone is closed again");
		assert(asked.length === 0 && voice.spoken.length === 0, "nothing was sent or spoken");
		assert(await box(page).evaluate((el) => el === document.activeElement), "and the box has the keys");

		await dictate(page).click();
		await listening(voice);
		voice.hears({ type: "partial", text: "never mind" });
		await holds(page, "Dear Anna, the numbers are ready. Never mind");
		await page.keyboard.press("Escape");
		await holds(page, "Dear Anna, the numbers are ready.");

		await box(page).selectText();
		await dictate(page).click();
		await listening(voice);
		await page.keyboard.press("Escape");
		await dictate(page).waitFor();
		await holds(page, "Dear Anna, the numbers are ready.");
		await page.keyboard.press("End");

		await dictate(page).click();
		await listening(voice);
		voice.hears({ type: "partial", text: "bye" });
		await holds(page, "Dear Anna, the numbers are ready. Bye");
		await page.keyboard.type("!");
		voice.hears({ type: "partial", text: "bye. See you on Friday" });
		await holds(page, "Dear Anna, the numbers are ready. Bye! See you on Friday");
		await box(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(15, 22));
		await page.keyboard.type("figures");
		voice.hears({ type: "partial", text: "bye. See you on Friday at noon" });
		await holds(page, "Dear Anna, the figures are ready. Bye! See you on Friday at noon");
		assert(await box(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart) === 22, "the person's cursor stays with their correction");
		await page.keyboard.press("Escape");
		await holds(page, "Dear Anna, the figures are ready.");
		await page.locator(".room-toast", { hasText: "Dictation removed" }).getByRole("button", { name: "Undo" }).click();
		await holds(page, "Dear Anna, the figures are ready. Bye! See you on Friday at noon");
		await dictate(page).click();
		await listening(voice);
		voice.hears({ type: "partial", text: "gone" });
		await holds(page, "Dear Anna, the figures are ready. Bye! See you on Friday at noon gone");
		await box(page).fill("");
		await dictate(page).waitFor();

		await box(page).fill("");
		await page.keyboard.down(TALK_MODIFIER);
		await page.keyboard.down("Space");
		await listening(voice);
		await page.waitForTimeout(400);
		voice.dictated("Held to talk.");
		await page.keyboard.up("Space");
		await page.keyboard.up(TALK_MODIFIER);
		await holds(page, "Held to talk.");
		await dictate(page).waitFor();

		await dictate(page).click();
		await listening(voice);
		voice.dictated("And sent.");
		await page.keyboard.press("Enter");
		await waitUntil(() => asked.length === 1, "Enter sends the finished words");
		assert(asked[0] === "Held to talk. And sent.", `as if typed, got ${JSON.stringify(asked[0])}`);
		await page.getByText("Noted.").first().waitFor({ timeout: 15000 });
		assert(voice.spoken.length === 0, "a dictated message is answered in text");
	});

	await row("a conversation sends each turn as the person's own words, speaks the answer and leaves the chat alone; a typed message is answered in text", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["The budget is **5", ",000 euros**. It was approved ", "on Monday."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		const inChat = await page.locator(".messages .bubble-row").count();
		assert(await box(page).isVisible(), "the message box stays under the call");
		await page.getByRole("button", { name: "Words" }).click();
		voice.hears({ type: "speech" });
		voice.hears({ type: "partial", text: "What is our" });
		await page.locator(".call-words .is-coming", { hasText: "What is our" }).waitFor();
		voice.hears({ type: "turn", text: "What is our budget?" });
		await page.locator(".call-words").getByText("It was approved on Monday.").waitFor({ timeout: 15000 });
		assert(asked.at(-1) === `${SPOKEN_CONVERSATION_HINT}\n\nWhat is our budget?`, `the model is told the message was spoken, in front of it, got ${JSON.stringify(asked.at(-1))}`);
		await waitUntil(() => voice.spoken.length >= 2, "both sentences are spoken");
		assert(JSON.stringify(voice.spoken) === JSON.stringify(["The budget is 5,000 euros.", "It was approved on Monday."]), `the answer is spoken by sentence, without its marks, got ${JSON.stringify(voice.spoken)}`);
		const both = await wordsOf(page);
		assert(JSON.stringify(both) === JSON.stringify(["What is our budget?", "The budget is 5,000 euros. It was approved on Monday."]), `the words of the call are what both said, got ${JSON.stringify(both)}`);
		assert((await page.locator(".messages .bubble-row").count()) === inChat, "and none of them is in the chat");
		await panelIs(page, "listening");
		assert(voice.open() === 1, "and it listens again by itself");

		await page.getByRole("button", { name: "Mute" }).click();
		const before = voice.frames();
		await page.waitForTimeout(400);
		assert(voice.frames() - before <= 1, "muted, no sound leaves the page");
		await page.getByRole("button", { name: "Hang up" }).click();
		await box(page).waitFor();
		await waitUntil(() => voice.open() === 0, "End closes the microphone");

		await box(page).fill("And in writing?");
		await sendFromBox(page);
		await waitUntil(() => (asked.at(-1) ?? "").endsWith("And in writing?"), "the typed message reaches the model");
		await waitUntil(async () => (await page.locator(".messages").getByText("It was approved on Monday.").count()) === 1, "the typed message is answered in the chat");
		assert(asked.at(-1) === `${NOT_SPOKEN_HINT}\n\nAnd in writing?`, `a typed message is not marked spoken, and the first after a call says so, got ${JSON.stringify(asked.at(-1))}`);
		assert(voice.spoken.length === 2, `a typed message's answer is not spoken, got ${JSON.stringify(voice.spoken)}`);
		// A known gap, not checked here: a page loaded again before this save loses the length of the call.
		const saved = () => (fs.readdirSync(agentsRoot, { recursive: true }) as string[]).some((file) => file.endsWith(".json") && /"seconds":/.test(fs.readFileSync(path.join(agentsRoot, file), "utf8")));
		await waitUntil(saved, "the end of the call is saved");
		await page.reload();
		await page.getByRole("button", { name: /^Call, \d+:\d\d, What is our budget\?/ }).click({ timeout: 15000 });
		await page.locator(".call-said .bubble-col.user", { hasText: "What is our budget?" }).waitFor();
		assert((await page.getByText("SPOKEN CONVERSATION").count()) === 0, "nor does the saved conversation show the note after a reload");
	});

	await row("talking over the answer stops it; nodding along and its own echo don't", { clipSeconds: 20 }, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["This is a very long answer. It goes on"], holds: true };
		await talk(page).click();
		await panelIs(page, "listening");
		say(voice, "Tell me everything.");
		await panelIs(page, "speaking");
		say(voice, "Mhm.");
		say(voice, "a very long answer");
		await page.waitForTimeout(300);
		assert(aborts(voice) === 0 && (await page.locator(".voice-panel.is-speaking").count()) === 1, "it speaks on");
		answer = { pieces: ["Short then."], holds: false };
		voice.hears({ type: "speech" });
		voice.hears({ type: "partial", text: "Shorter please" });
		await panelIs(page, "hearing");
		assert(aborts(voice) === 1, "the running answer was stopped, once");
		voice.hears({ type: "turn", text: "Shorter please." });
		await waitUntil(() => voice.spoken.includes("Short then."), "its answer is spoken");
		assert(asked.at(-1)!.endsWith("Shorter please.") && asked.at(-1)!.includes("[SPOKEN CONVERSATION]"), `the second message is the person's next one, got ${JSON.stringify(asked.at(-1))}`);
	});

	await row("its own voice, a hum and a half sentence before Mute start nothing", { clipSeconds: 20 }, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["Shall I send 4,500 to account 12-345?"], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		say(voice, "Draft the offer.");
		await panelIs(page, "speaking");
		const calls = asked.length;
		voice.hears({ type: "own", text: "Shall I send 4,500 to account 12-345?", heard: "shall I sent four thousand five hundred two account twelve three forty five" });
		for (const words of ["sent four thousand five hundred two account twelve", "M.", "Mhm.", "Okay."]) say(voice, words);
		await page.waitForTimeout(400);
		assert(asked.length === calls && (await page.locator(".voice-panel.is-speaking").count()) === 1, `none of it is an answer, got ${JSON.stringify(asked.slice(calls))}`);
		// An answer that claims nothing: "Sent." with no step behind it is sent back to the room (said-done.ts).
		answer = { pieces: ["I will leave it as it is."], holds: false };
		say(voice, "Yes, please.");
		await waitUntil(() => (asked.at(-1) ?? "").endsWith("Yes, please."), "a yes to the last question is one");
		await panelIs(page, "speaking");
		await page.keyboard.press("Escape");
		await panelIs(page, "listening");
		say(voice, "Mhm.");
		voice.hears({ type: "speech" });
		voice.hears({ type: "partial", text: "The layoffs are on Monday" });
		await panelIs(page, "hearing");
		await page.getByRole("button", { name: "Mute" }).click();
		voice.hears({ type: "turn", text: "The layoffs are on Monday, don't tell the", open: true });
		await page.waitForTimeout(500);
		assert(asked.length === calls + 1, `what was half said before Mute stays here, got ${JSON.stringify(asked.slice(calls + 1))}`);
		say(voice, "Somebody else's words.");
		await page.waitForTimeout(300);
		assert(asked.length === calls + 1, "nothing is heard while muted");
	});

	await row("a name that stands only in the room's notes is heard as it is written there", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["It is open."], holds: false };
		await page.route("**/memory/entries", async (route) => {
			const read = await (await route.fetch()).json();
			await route.fulfill({ json: { ...read, topics: [...read.topics, { section: "context", title: "Work", entries: [{ id: "n1", text: "The user works at Norella in Zurich.", created: "2026-01-01" }] }] } });
		});
		const read = page.waitForResponse("**/memory/entries");
		await talk(page).click();
		await panelIs(page, "listening");
		await read;
		say(voice, "Open norela.com for me.");
		await waitUntil(() => (asked.at(-1) ?? "").endsWith("Open Norella.com for me."), "the name is put right");
	});

	await row("Mute right after a sentence loses none of it", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["The deposit is half of it."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		const calls = asked.length;
		voice.hears({ type: "speech" });
		voice.hears({ type: "partial", text: "How much is" });
		await panelIs(page, "hearing");
		await page.getByRole("button", { name: "Mute" }).click();
		voice.hears({ type: "partial", text: "How much is the deposit?" });
		voice.hears({ type: "turn", text: "How much is the deposit?" });
		await waitUntil(() => asked.length === calls + 1 && asked.at(-1)!.endsWith("How much is the deposit?"), "the whole sentence is sent");
		await panelIs(page, "speaking");
		await page.getByRole("button", { name: "Unmute" }).waitFor();
		say(voice, "Somebody else's words.");
		await page.waitForTimeout(400);
		assert(asked.length === calls + 1, "and nothing said after it");
	});

	await row("a job goes on while the person talks: a question about it is answered, the rest waits its turn, and stop ends it", {}, async (voice) => {
		const { page } = voice;
		let finish = () => {};
		const job = (): void => { steps = [{ pieces: [], holds: false, tool: { name: "artifact_list", args: {} } }, { pieces: ["The report is ready."], holds: false, after: new Promise<void>((resolve) => { finish = resolve; }) }]; };
		answer = { pieces: ["Quinta Verde has forty rooms."], holds: false };
		await box(page).fill("Tell me about Quinta Verde.");
		await sendFromBox(page);
		await page.getByText("has forty rooms.").first().waitFor({ timeout: 15000 });
		// Right after an answer the call button takes no press: it came where Stop stood.
		await talk(page).waitFor();
		await page.waitForTimeout(1100);
		await talk(page).click();
		await panelIs(page, "listening");
		job();
		say(voice, "Write the report.");
		await working(page);
		await waitUntil(() => voice.spoken.length === 1, "it says what it does");
		await panelIs(page, "thinking");
		const calls = asked.length;
		say(voice, "Are you still there?");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("Yes, I'm here")), "it says how it goes");
		await panelIs(page, "thinking");
		say(voice, "And a table for Quintaverd.");
		await page.locator(".call-next", { hasText: "And a table for Quinta Verde." }).waitFor();
		assert(aborts(voice) === 0 && asked.length === calls, "the job goes on, and nothing was sent into it");
		answer = { pieces: ["Here is the table."], holds: false };
		finish();
		await waitUntil(() => voice.spoken.includes("Here is the table."), "what was said meanwhile is answered after it");
		assert(voice.spoken.indexOf("The report is ready.") < voice.spoken.indexOf("Here is the table.") && asked.at(-1)!.endsWith("And a table for Quinta Verde."), `the report first, then the rest, got ${JSON.stringify(voice.spoken)}`);
		await panelIs(page, "listening");
		job();
		say(voice, "Write it again.");
		await working(page);
		say(voice, "Stop.");
		await panelIs(page, "listening");
		assert(aborts(voice) === 1, "stop ends the job");
		finish();
	});

	await row("a pause in the middle of a sentence leaves one message", {}, async (voice) => {
		const { page } = voice;
		let finish = () => {};
		steps = [{ pieces: ["Half."], holds: false, after: new Promise<void>((resolve) => { finish = resolve; }) }];
		answer = { pieces: ["Ten minutes on foot."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		const before = (await minesOf(page)).length;
		say(voice, "How far is the hotel?");
		await panelIs(page, "thinking");
		await waitUntil(() => asked.at(-1)!.endsWith("How far is the hotel?"), "the first half went");
		say(voice, "From the station?");
		await waitUntil(() => voice.spoken.includes("Ten minutes on foot."), "the whole is answered");
		finish();
		assert(asked.at(-1)!.endsWith("How far is the hotel from the station?"), `the model gets one question, got ${JSON.stringify(asked.at(-1))}`);
		const bubbles = await minesOf(page);
		assert(bubbles.length === before + 1 && bubbles.at(-1)!.includes("How far is the hotel from the station?"), `and the conversation holds one, got ${JSON.stringify(bubbles.slice(before))}`);
		assert(!voice.spoken.includes("Half."), "the half is never answered aloud");
	});

	await row("the room begins before a turn is over, silently: the same words are one message, more of them replace it", { clipSeconds: 1 }, async (voice) => {
		const { page } = voice;
		const soon = (words: string) => { voice.hears({ type: "speech" }); voice.hears({ type: "partial", text: words }); voice.hears({ type: "soon", text: words }); };
		const bubbles = () => minesOf(page);
		answer = { pieces: ["It holds forty."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		const before = (await bubbles()).length;
		let calls = asked.length;
		soon("I need the big room.");
		await waitUntil(() => asked.length === calls + 1, "the room has it before the turn is over");
		await waitUntil(() => voice.spoken.includes("It holds forty."), "the answer is made ready");
		await page.waitForTimeout(500);
		assert((await page.locator(".voice-panel.is-speaking").count()) === 0, "and nothing of it is heard yet");
		voice.hears({ type: "turn", text: "I need the big room." });
		await panelIs(page, "speaking");
		await panelIs(page, "listening");
		assert(asked.length === calls + 1 && (await bubbles()).length === before + 1, "it went once");

		// Right behind its own voice what it hears may be that voice, and waits for the end of the turn.
		await page.waitForTimeout(1500);
		steps = [{ pieces: ["Half an answer."], holds: false, after: new Promise<void>((resolve) => { setTimeout(resolve, 2500); }) }];
		calls = asked.length;
		soon("I need a table for tonight.");
		await waitUntil(() => asked.length === calls + 1, "the first half went");
		await page.waitForTimeout(300);
		answer = { pieces: ["A table for four, then."], holds: false };
		voice.hears({ type: "partial", text: "I need a table for tonight. For four people." });
		voice.hears({ type: "turn", text: "I need a table for tonight. For four people." });
		await waitUntil(() => voice.spoken.includes("A table for four, then."), "the whole is answered");
		assert(asked.at(-1)!.endsWith("I need a table for tonight. For four people.") && !voice.spoken.includes("Half an answer."), `the room gets it in one piece, got ${JSON.stringify(asked.at(-1))} and ${JSON.stringify(voice.spoken)}`);
		const now = await bubbles();
		assert(now.length === before + 2 && now.at(-1)!.includes("For four people."), `and the conversation holds it once, got ${JSON.stringify(now.slice(before))}`);
		await panelIs(page, "listening");

		calls = asked.length;
		for (const words of ["Stop.", "Hang up the call.", "How is it going?", "Hold on a second please."]) voice.hears({ type: "soon", text: words });
		await page.waitForTimeout(400);
		assert(asked.length === calls, "what may be meant for the app itself waits for the end of the turn");

		await page.waitForTimeout(1500);
		answer = { pieces: ["Never heard."], holds: true };
		soon("I need the garden as well.");
		await waitUntil(() => asked.length === calls + 1, "this one went too");
		await page.keyboard.press("Escape");
		voice.hears({ type: "turn", text: "I need the garden as well." });
		await page.waitForTimeout(500);
		assert(asked.length === calls + 1 && (await page.locator(".voice-panel.is-listening").count()) === 1, `stopped, it doesn't come again with the end of the turn, got ${asked.length - calls} messages`);
	});

	await row("a goodbye the page misheard still ends the call when the room answers with one", {}, async (voice) => {
		const { page } = voice;
		await talk(page).click();
		await panelIs(page, "listening");
		answer = { pieces: ["Au revoir."], holds: false };
		say(voice, "How do I say goodbye in French?");
		await waitUntil(() => voice.spoken.includes("Au revoir."), "a question about it is answered");
		await panelIs(page, "listening");
		answer = { pieces: ["Bye, talk to you soon!"], holds: false };
		say(voice, "Please hang the cold up now.");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("Bye")), "the room's goodbye is said");
		await page.locator(".voice-panel").waitFor({ state: "detached", timeout: 15000 });
		assert(voice.open() === 0, "and the microphone is closed");
	});

	await row("a question on the screen is said, a spoken no refuses it, a yes doesn't count, and other words wait", {}, async (voice) => {
		const { page } = voice;
		const allow = page.getByRole("button", { name: "Allow this time" });
		await talk(page).click();
		await panelIs(page, "listening");
		const ask = async (): Promise<void> => {
			// Twice: a page that needs a yes is first told to ask for all of them, and this answer has only the one.
			const opensIt: Answer = { pieces: [], holds: false, tool: { name: "fetch_url", args: { url: "https://prices.example/list" } } };
			steps = [opensIt, opensIt];
			say(voice, "Compare the prices.");
			await allow.waitFor({ timeout: 15000 });
			await waitUntil(() => voice.spoken.some((line) => line.startsWith("I'd like to open")), "the question is said");
			await panelIs(page, "asking");
		};
		answer = { pieces: ["I left that page alone."], holds: false };
		await ask();
		assert(voice.spoken.some((line) => line.startsWith("I'd like to open prices dot example.")), `it says which site, got ${JSON.stringify(voice.spoken)}`);
		const sent = voice.sent.length;
		say(voice, "Yes, go ahead.");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("A yes only counts on the screen")), "a yes is turned down in words");
		await panelIs(page, "asking");
		say(voice, "Which sites do you want to open?");
		await waitUntil(() => voice.spoken.filter((line) => line.startsWith("I'd like to open")).length === 2, "asked, it says it again");
		assert(await allow.isVisible() && voice.sent.length === sent, `the question stays, and nothing was answered, got ${JSON.stringify(voice.sent.slice(sent))}`);
		await panelIs(page, "asking");
		say(voice, "Book the cheapest one.");
		await page.locator(".call-next", { hasText: "Book the cheapest one." }).waitFor();
		await panelIs(page, "asking");
		say(voice, "No, don't.");
		await allow.waitFor({ state: "detached" });
		await waitUntil(() => asked.at(-1)!.endsWith("Book the cheapest one."), "then what was said meanwhile goes");
		const answers = voice.sent.slice(sent).map((frame) => JSON.parse(frame)).filter((frame) => frame.type === "ui_response");
		assert(answers.length === 1 && answers[0].value === "decline", `the no is the button's own, got ${JSON.stringify(answers)}`);
		assert(voice.spoken.includes("Okay, I won't.") && aborts(voice) === 0, "it says so, and the answer goes on");
		await panelIs(page, "listening");
		// The key printed on the answer, also with the files beside the chat; not in the question's first second.
		await openRoomPanel(page, "Files");
		await box(page).focus();
		const before = voice.sent.length;
		const allowed = () => voice.sent.slice(before).map((frame) => JSON.parse(frame)).filter((frame) => frame.type === "ui_response");
		const opensOther: Answer = { pieces: [], holds: false, tool: { name: "fetch_url", args: { url: "https://prices.example/other" } } };
		steps = [opensOther, opensOther];
		say(voice, "Compare the prices.");
		await allow.waitFor({ timeout: 15000 });
		await page.keyboard.press("ControlOrMeta+Enter");
		assert(allowed().length === 0, "a press meant for something else gives no yes");
		await page.locator('.ask-panel [data-awake="1"]').waitFor();
		await page.keyboard.press("ControlOrMeta+Enter");
		await allow.waitFor({ state: "detached" });
		assert(allowed().length === 1 && allowed()[0].value === "once", `the key gives the yes, got ${JSON.stringify(allowed())}`);
		await panelIs(page, "listening");
		// The page saves the answered question a moment later: gone before that, the room would still seem to wait.
		await page.waitForTimeout(1500);
	});

	await row("a job's permission in a call: the keys printed on it answer it, and never hang up", {}, async (voice) => {
		const { page } = voice;
		const roomId = "voice-room";
		let card = 1;
		const did: { card: string; answer: { value?: unknown; notNow?: true } }[] = [];
		const job = () => ({ id: "report", roomId, name: "Venue report", steps: [], createdAt: Date.now(), seen: false, ...(card ? { state: "needs_you", card: { id: `page-${card}`, kind: "site", title: "Open a page on prices.example?", address: "https://prices.example/", askedAt: 1 } } : { state: "working" }) });
		await page.route("**/api/room-jobs", (route) => route.fulfill({ json: { jobs: [job()], rooms: [{ id: roomId, displayName: ROOM }] } }));
		await page.route("**/jobs/report", (route) => { did.push(route.request().postDataJSON()); card = 0; return route.fulfill({ json: { job: job() } }); });
		const shows = async (next: number) => {
			card = next;
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await page.locator('.ask-panel [data-awake="1"]').waitFor({ timeout: 15000 });
		};
		answer = { pieces: ["Noted."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		await shows(1);
		await panelIs(page, "asking");
		// Something is said meanwhile, so the whole room is drawn again under the question.
		say(voice, "What does the train cost?");
		await waitUntil(() => voice.spoken.includes("Noted."), "the room answers");
		await panelIs(page, "asking");
		await page.keyboard.press("ControlOrMeta+Enter");
		await waitUntil(() => did.length === 1, "the yes goes to the job");
		assert(did[0].answer.value === "once" && did[0].card === "page-1", `as the button's own, got ${JSON.stringify(did[0])}`);
		await page.locator(".ask-panel").waitFor({ state: "detached" });
		await shows(2);
		await page.keyboard.press("Escape");
		await waitUntil(() => did.length === 2, "the no goes to the job");
		assert(did[1].answer.notNow === true && (await page.locator(".voice-panel").count()) === 1, "and the call goes on");
	});

	await row("a report that is ready in a call is not read by listening: it stays under what the call left in the chat, and out of sight a line leads to it, also after the call", {}, async (voice) => {
		const { page } = voice;
		const roomId = "voice-room", did: string[] = [], createdAt = Date.now();
		let ended: number | undefined, seen = false;
		const job = () => ({ id: "report", roomId, name: "Venue report", steps: [], createdAt, seen, ...(ended ? { state: "done", endedAt: ended, result: "Casa do Rio fits best." } : { state: "working" }) });
		await page.route("**/api/room-jobs", (route) => route.fulfill({ json: { jobs: [job()], rooms: [{ id: roomId, displayName: ROOM }] } }));
		await page.route("**/jobs/report", (route) => { const { do: what } = route.request().postDataJSON() as { do: string }; did.push(what); seen ||= what === "seen"; return route.fulfill({ json: { job: job() } }); });
		const turn = async (words: string, reply: string) => {
			answer = { pieces: [reply], holds: false };
			say(voice, words);
			// Said sooner, the next words would go on with these, as one message.
			await waitUntil(() => voice.spoken.some((words) => words.includes(reply.split(".")[0]!)), "it is spoken");
			await panelIs(page, "listening");
		};
		await talk(page).click();
		await panelIs(page, "listening");
		await turn("Where are we going?", "To Lisbon.");
		ended = Date.now();
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		const card = page.locator(".job-in-chat"), pointer = page.locator(".job-pointer");
		await card.getByText("Casa do Rio fits best.").waitFor({ timeout: 15000 });
		await page.waitForTimeout(1600);
		assert(!did.includes("seen"), "a report on the screen isn't read while the person talks");
		for (const n of [1, 2, 3]) await turn(`What is day ${n} like?`, `Day ${n}.\n\n${Array.from({ length: 30 }, (_, line) => `- Stop ${line + 1} of the day`).join("\n")}`);
		await waitUntil(() => card.evaluate((at) => at.getBoundingClientRect().bottom <= document.querySelector(".voice-panel")!.getBoundingClientRect().top), "the report stands at the chat's end, over the call");
		await page.locator(".messages").hover();
		await page.mouse.wheel(0, -3000);
		await pointer.getByText("The report “Venue report” is ready").waitFor({ timeout: 10000 });
		if (process.env.CALL_SHOT) await page.screenshot({ path: `${process.env.CALL_SHOT}/8-in-a-call.png` });
		await page.locator(".voice-panel").getByRole("button", { name: "Hang up" }).click();
		await page.locator(".voice-panel").waitFor({ state: "detached" });
		await page.waitForTimeout(1200);
		if (process.env.CALL_SHOT) await page.screenshot({ path: `${process.env.CALL_SHOT}/8-after-the-call.png` });
		assert(await pointer.isVisible(), "and the line is still there after the call");
		await pointer.getByRole("button", { name: "Show" }).click();
		await waitUntil(() => did.includes("seen"), "shown, it is read");
		await pointer.waitFor({ state: "detached" });
	});

	await row("a call whose connection hangs says so, also with an AI on this computer, and goes on when it is back", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["Noted."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		await page.context().setOffline(true);
		await page.locator(".voice-panel", { hasText: "No connection" }).waitFor({ timeout: 6000 });
		const calls = asked.length;
		say(voice, "Are you there with the prices?");
		await page.waitForTimeout(400);
		assert(asked.length === calls, "what is said waits");
		await page.context().setOffline(false);
		await waitUntil(() => !!asked.at(-1)?.endsWith("Are you there with the prices?"), "and goes when it is back");
		await page.locator(".voice-panel", { hasText: "No connection" }).waitFor({ state: "detached" });
	});

	await row("a call takes more time by a press, and keeps it", {}, async (voice) => {
		const { page } = voice;
		await talk(page).click();
		await panelIs(page, "listening");
		const saved: unknown[] = [];
		page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/api/voice/settings")) saved.push(request.postDataJSON()); });
		await page.getByRole("button", { name: "Voice", exact: true }).click();
		const more = page.getByRole("switch", { name: "More time when I pause" });
		await more.click();
		await waitUntil(() => saved.length === 1, "it is saved");
		assert(voice.told.includes(JSON.stringify({ type: "moreTime", on: true })) && JSON.stringify(saved) === '[{"pauses":"patient"}]', `the listener and Settings know, got ${JSON.stringify(saved)}`);
		assert(await more.isChecked(), "and the switch says so");
		await more.click();
		await waitUntil(() => JSON.stringify(saved.at(-1)) === '{"pauses":"normal"}', "and that it is over");
		const speed = page.getByRole("combobox", { name: "Speed" });
		await speed.selectOption({ index: 0 });
		await waitUntil(() => typeof (saved.at(-1) as { speed?: number }).speed === "number", "how fast it speaks is chosen here too");
		await page.keyboard.press("Escape");
		await page.locator(".call-settings").waitFor({ state: "detached" });
		assert((await page.locator(".voice-panel.is-listening").count()) === 1, "Escape puts that away, and the call goes on");
	});

	await row("settings over the room pause it; the message box takes what is typed, and its answer is spoken", {}, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["Noted."], holds: false };
		await talk(page).click();
		await panelIs(page, "listening");
		await page.getByRole("button", { name: "Mute" }).click();
		await page.keyboard.press("Space");
		assert((await page.getByRole("button", { name: "Unmute" }).count()) === 1, "a space after Mute doesn't turn it on again");
		await holds(page, " ");
		await box(page).fill("");
		await page.getByRole("button", { name: "Unmute" }).click();
		await page.getByRole("button", { name: "Voice", exact: true }).click();
		await page.getByRole("button", { name: "All voice settings" }).click();
		await page.locator(".settings-voice").waitFor();
		const calls = asked.length;
		await page.waitForTimeout(200);
		const before = voice.frames();
		say(voice, "Not for you.");
		await page.waitForTimeout(500);
		assert(voice.frames() - before <= 1 && asked.length === calls, "nothing is heard under the settings");
		await page.locator(".settings-overlay").getByRole("button", { name: /close/i }).first().click();
		await waitUntil(() => voice.frames() > before + 3, "and it listens again after them");
		await box(page).click();
		await page.keyboard.type("Paris it is");
		await page.keyboard.press("Escape");
		assert((await page.locator(".voice-panel").count()) === 1, "with words in the box Escape doesn't hang up");
		await holds(page, "Paris it is");
		await sendFromBox(page);
		await waitUntil(() => voice.spoken.includes("Noted."), "a typed message is answered aloud too");
		assert(asked.at(-1) === "Paris it is", `and goes as typed, got ${JSON.stringify(asked.at(-1))}`);
		await panelIs(page, "listening");
	});

	await row("Escape stops the answer first and then ends the conversation; the door stops it too", { clipSeconds: 20 }, async (voice) => {
		const { page } = voice;
		answer = { pieces: ["One sentence. Another sentence. A third"], holds: true };
		await talk(page).click();
		await panelIs(page, "listening");
		for (const [at, stop] of [() => page.keyboard.press("Escape"), () => page.getByRole("button", { name: "Stop the answer" }).click()].entries()) {
			say(voice, "Tell me a story.");
			await panelIs(page, "speaking");
			// A press right after Send became Stop was meant for Send, and is let go (voice-composer.tsx).
			await page.waitForTimeout(500);
			await stop();
			await panelIs(page, "listening");
			assert(aborts(voice) === at + 1, "the answer stops once");
		}
		await page.keyboard.press("Escape");
		await talk(page).waitFor();
		await waitUntil(() => voice.open() === 0, "and the microphone is closed");
	});

	await row("a call is one line in the chat, with what came of it, also after a reload, and an empty one none; what waits can be taken back", {}, async (voice) => {
		const { page } = voice;
		const lines = page.locator(".call-entry"), last = lines.last();
		// The calls of the rows before are in this chat, and come with it.
		await page.waitForTimeout(1000);
		const before = await lines.count();
		await talk(page).click();
		await panelIs(page, "listening");
		await waitUntil(async () => (await page.title()).startsWith("On a call"), "the window's title says that a call is on");
		await page.locator('.rooms-sidebar-row.is-current [data-words="On a call"]').waitFor();
		assert((await page.getByRole("timer").innerText()).startsWith("0:0"), "its length is counted");
		await page.getByRole("button", { name: "Hang up" }).click();
		await talk(page).waitFor();
		await waitUntil(async () => !(await page.title()).startsWith("On a call"), "the title says no more of it");
		assert((await lines.count()) === before, "a call in which nothing was said leaves no line");

		await talk(page).click();
		await panelIs(page, "listening");
		answer = { pieces: ["Two things are open: the hall and the music."], holds: false };
		say(voice, "What is still open for the summer party?");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("Two things")), "it is answered aloud");
		await panelIs(page, "listening");
		let finish = (): void => {};
		steps = [{ pieces: [], holds: false, tool: { name: "artifact_list", args: {} } }];
		answer = { pieces: ["The hall is free on Friday, and the band has said yes. The report with all the prices is ready for you."], holds: false, after: new Promise<void>((resolve) => { finish = resolve; }) };
		say(voice, "Please write the report.");
		await working(page);
		const calls = asked.length;
		say(voice, "And a table for Friday.");
		await page.locator(".call-next", { hasText: "And a table for Friday." }).waitFor();
		await page.getByRole("button", { name: "Take it back" }).click();
		await page.locator(".call-next").waitFor({ state: "detached" });
		title = "Hall and band free, report ready";
		// Hung up while the room still writes: nobody hears the answer any more, so the chat shows it.
		await page.getByRole("button", { name: "Hang up" }).click();
		await talk(page).or(page.locator(".stop-btn")).first().waitFor();
		finish();
		const inChat = page.locator(".messages").getByText(/ready for you\.$/);
		await inChat.last().waitFor();
		const named = last.getByRole("button", { name: title });
		await named.waitFor();
		assert((await lines.count()) === before + 1 && /^Call · \d+:\d\d$/.test((await last.innerText()).trim()), `the call is one line, with its length alone, got ${JSON.stringify(await last.innerText())}`);
		assert(asked.length <= calls + 2 && !asked.slice(calls).some((text) => text.includes("table for Friday")), `what was taken back is never sent, got ${JSON.stringify(asked.slice(calls))}`);
		const from = summed.at(-1)!;
		assert(from.includes("Person: What is still open for the summer party?") && from.includes("Assistant: Two things are open") && !from.includes("SPOKEN"), `it is summed up from what both said, got ${JSON.stringify(from)}`);
		assert((await page.locator(".messages .bubble-col.user", { hasText: "Please write the report." }).count()) === 0, "what was said isn't in the chat");
		await page.waitForTimeout(1500);
		await page.reload();
		await named.waitFor({ timeout: 15000 });
		assert(await inChat.last().isVisible(), "and that is how the conversation is kept");
		await last.getByRole("button").first().click();
		for (const words of [title, "What is still open for the summer party?", "Two things are open: the hall and the music.", "Please write the report."]) await last.locator(".call-said").getByText(words).waitFor();
		await last.getByRole("button").first().click();
		await last.locator(".call-said").waitFor({ state: "detached" });
	});

	await row("nothing opens by itself in a call: what is to be read comes into the chat and stays, Words opens what was said, and the call's line stands under it all", {}, async (voice) => {
		const { page } = voice;
		const chat = page.locator(".messages");
		await talk(page).click();
		await panelIs(page, "listening");
		const words = page.getByRole("button", { name: "Words", exact: true }), window = page.locator(".call-words"), jonas = chat.getByRole("cell", { name: "Jonas" });
		const said = chat.getByText(/Can you make me a table|Here is who does what|It costs 400 francs/);
		let list = (): void => {};
		steps = [{ pieces: [], holds: false, tool: { name: "artifact_list", args: {} }, after: new Promise<void>((resolve) => { list = resolve; }) }];
		answer = { pieces: ["Here is who does what.\n\n| What | Who |\n|---|---|\n| Drinks | Jonas |\n"], holds: false };
		say(voice, "Can you make me a table of who does what?");
		list();
		await jonas.waitFor({ timeout: 15000 });
		await waitUntil(() => voice.spoken.includes("Here is who does what."), "the sentence before the table is spoken");
		await panelIs(page, "listening");
		answer = { pieces: ["It costs 400 francs ([the hall's page](https://hall.example/prices))."], holds: false };
		say(voice, "What does the hall cost?");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("It costs 400 francs")), "a short answer is spoken");
		await panelIs(page, "listening");
		assert((await window.count()) === 0 && (await said.count()) === 0, "nothing opens by itself, and what was said isn't in the chat, also with a link to where it is from");
		await words.click();
		for (const line of ["Can you make me a table of who does what?", "Here is who does what.", "What does the hall cost?"]) await window.getByText(line).waitFor();
		await window.getByRole("link", { name: "the hall's page" }).waitFor();
		assert((await window.getByRole("cell").count()) === 0, "one press opens what both said, without the table that stands in the chat");
		await words.click();
		await window.waitFor({ state: "detached" });
		answer = { pieces: ["Mara it is."], holds: false };
		await box(page).fill("Mara brings the cake");
		await box(page).press("Enter");
		await waitUntil(() => voice.spoken.includes("Mara it is."), "a typed message is answered aloud");
		await chat.locator(".bubble-col.user", { hasText: "Mara brings the cake" }).waitFor();
		await chat.getByText("Mara it is.").waitFor();
		await page.getByRole("button", { name: "Hang up" }).click();
		await talk(page).waitFor();
		const line = page.locator(".call-entry").last(), top = async (one: Locator) => (await one.boundingBox())!.y;
		await line.waitFor();
		await waitUntil(async () => (await jonas.count()) === 1 && (await top(jonas)) < (await top(chat.getByText("Mara it is."))) && (await top(chat.getByText("Mara it is."))) < (await top(line)), "the table stays where it came, and the call's line stands under everything");
		await line.getByRole("button").first().click();
		await line.getByText("Here is who does what.").waitFor();
		assert((await line.getByRole("cell").count()) === 0 && (await jonas.count()) === 1, "it opens to what was said");
		await line.getByRole("button").first().click();
	});

	const sign = (page: Page, status = "") => page.locator(`.call-elsewhere${status && `.is-${status}`}`);
	const goTo = async (page: Page, room: string) => { await page.locator(".rooms-sidebar-row", { hasText: room }).first().click(); await page.locator(".rooms-sidebar-row.is-current", { hasText: room }).waitFor(); };
	/** What an open room's connection sent as answers to its questions. */
	const noes = (voice: VoicePage) => voice.sent.map((frame) => JSON.parse(frame)).filter((frame) => frame.type === "ui_response");

	await row("a call goes on in another room and on every page, with a sign that leads back; hung up there, its line stands in its own room", {}, async (voice) => {
		const { page } = voice;
		const lines = page.locator(".call-entry");
		await page.waitForTimeout(1000);
		const before = await lines.count();
		await talk(page).click();
		await panelIs(page, "listening");
		await goTo(page, OTHER);
		await sign(page, "listening").waitFor();
		assert((await page.locator(".voice-panel").count()) === 0 && (await talk(page).count()) === 0, "the other room shows no call of its own, and offers none");
		assert((await page.title()) === `On a call: ${ROOM} - exxperts`, `the window's title names the call's room, got ${await page.title()}`);
		await page.locator(".rooms-sidebar-row", { hasText: ROOM }).locator('[data-words="On a call"]').waitFor();
		answer = { pieces: ["The hall is free. ", "The band said yes."], holds: false };
		say(voice, "Is the hall free on Friday?");
		await waitUntil(() => voice.spoken.includes("The band said yes."), "it is answered aloud");
		assert(asked.at(-1)!.endsWith("Is the hall free on Friday?"), "the call's room was asked");
		assert((await page.locator(".messages").getByText("The band said yes.").count()) === 0, "and nothing of it is in the open room");
		await box(page).fill("Only for this room");
		answer = { pieces: ["Read here."], holds: false };
		await sendFromBox(page);
		await page.locator(".messages").getByText("Read here.").waitFor({ timeout: 15000 });
		await page.waitForTimeout(300);
		assert(!voice.spoken.includes("Read here."), `the open room's own answer isn't said in the call, got ${JSON.stringify(voice.spoken)}`);

		await allRoomsLink(page).click();
		await page.locator(".persistent-agent-card").first().waitFor();
		await sign(page, "listening").waitFor();
		assert(voice.open() === 1, "the one microphone stays open");
		await page.keyboard.press("Escape");
		assert((await sign(page).count()) === 1, "Escape on another page doesn't hang up");
		title = "Hall free, band said yes";
		answer = { pieces: ["The caterer needs the number by Friday."], holds: false };
		say(voice, "And the caterer?");
		await waitUntil(() => voice.spoken.includes("The caterer needs the number by Friday."), "so it goes on there");
		await sign(page, "listening").waitFor();
		await sign(page).getByRole("button", { name: "Hang up" }).click();
		await sign(page).waitFor({ state: "detached" });
		await waitUntil(() => voice.open() === 0, "hung up there, the microphone is closed");
		await goTo(page, ROOM);
		await lines.last().getByRole("button", { name: title }).waitFor({ timeout: 15000 });
		// The oldest turns of a long chat are drawn a moment after it opens.
		await page.waitForFunction((many) => document.querySelectorAll(".call-entry").length >= many, before + 1);
		assert((await lines.count()) === before + 1, `one line, with what came of it, got ${await lines.count() - before}`);
		assert((await page.locator(".messages .bubble-col.user", { hasText: "And the caterer?" }).count()) === 0, "and what was said stays behind it");
		await lines.last().getByRole("button").first().click();
		for (const words of ["Is the hall free on Friday?", "The band said yes.", "And the caterer?"]) await lines.last().locator(".call-said").getByText(words).waitFor();
	});

	await row("an answer is said once and to its end over a way out and back, and a question is refused by voice from another room", {}, async (voice) => {
		const { page } = voice;
		await talk(page).click();
		await panelIs(page, "listening");
		let second = (): void => {}, third = (): void => {};
		const waits = [new Promise<void>((resolve) => { second = resolve; }), new Promise<void>((resolve) => { third = resolve; })];
		answer = { pieces: ["First part. ", "Second part. ", "Third part."], holds: false, between: waits };
		say(voice, "Tell me all of it.");
		await waitUntil(() => voice.spoken.includes("First part."), "it begins");
		await goTo(page, OTHER);
		await sign(page).waitFor();
		await page.waitForTimeout(800);
		second();
		await waitUntil(() => voice.spoken.includes("Second part."), "it goes on in the other room");
		await sign(page).getByRole("button", { name: `Back to the call with ${ROOM}` }).click();
		await page.locator(".voice-panel").waitFor();
		assert((await sign(page).count()) === 0, "in its room the call has its strip again");
		await page.waitForTimeout(800);
		third();
		await waitUntil(() => voice.spoken.includes("Third part."), "and to its end back in its room");
		await panelIs(page, "listening");
		assert(JSON.stringify(voice.spoken) === JSON.stringify(["First part.", "Second part.", "Third part."]), `each part once, got ${JSON.stringify(voice.spoken)}`);

		await goTo(page, OTHER);
		await sign(page, "listening").waitFor();
		const opensIt: Answer = { pieces: [], holds: false, tool: { name: "fetch_url", args: { url: "https://prices.example/list" } } };
		steps = [opensIt, opensIt];
		answer = { pieces: ["I left that page alone."], holds: false };
		say(voice, "Compare the prices.");
		await sign(page, "asking").locator(".call-word", { hasText: "Waiting for your OK" }).waitFor({ timeout: 15000 });
		await page.locator(".rooms-sidebar-row", { hasText: ROOM }).locator('[data-words="Waits for you"]').waitFor({ timeout: 3000 });
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("I'd like to open")), "the question is said");
		assert((await page.getByRole("button", { name: "Allow this time" }).count()) === 0, "the yes stays in its room");
		say(voice, "Yes, go ahead.");
		await waitUntil(() => voice.spoken.some((line) => line.startsWith("A yes only counts on the screen")), "a yes by voice is turned down here too");
		assert(noes(voice).length === 0, "and answers nothing");
		say(voice, "No, don't.");
		await waitUntil(() => voice.spoken.includes("I left that page alone."), "a no is taken");
		assert(noes(voice).length === 1 && noes(voice)[0].value === "decline", `it is the button's own, got ${JSON.stringify(noes(voice))}`);

		steps = [opensIt, opensIt];
		say(voice, "Compare the prices.");
		await sign(page, "asking").waitFor({ timeout: 15000 });
		await sign(page).getByRole("button", { name: `Back to the call with ${ROOM}` }).click();
		await panelIs(page, "asking");
		await page.getByRole("button", { name: "Not now" }).or(page.getByRole("button", { name: "Don't allow" })).first().click();
		await panelIs(page, "listening");
		await page.getByRole("button", { name: "Hang up" }).click();
		await talk(page).waitFor();
		await page.waitForTimeout(1500);
	});

	await row("a call whose room can't be reached any more ends and says so; one with a room that is archived ends with it", {}, async (voice) => {
		const { page } = voice;
		let newest: WebSocketRoute | undefined;
		await page.routeWebSocket(/\/ws\?.*persistentAgentId=other-room/, (ws) => { ws.connectToServer(); newest = ws; });
		await page.reload();
		await roomReady(page);
		await goTo(page, OTHER);
		await talk(page).click();
		await panelIs(page, "listening");
		await goTo(page, ROOM);
		await sign(page, "listening").waitFor();
		// Another window takes the room.
		await page.waitForTimeout(500);
		newest!.send(JSON.stringify({ type: "error", code: "room_displaced", message: "This room is now open in another window." }));
		await sign(page).waitFor({ state: "detached" });
		await page.locator(".room-toast", { hasText: `The call with ${OTHER} ended.` }).waitFor();
		await waitUntil(() => voice.open() === 0, "the microphone is closed");
		await talk(page).waitFor();

		await goTo(page, OTHER);
		await talk(page).click();
		await panelIs(page, "listening");
		await goTo(page, ROOM);
		await sign(page, "listening").waitFor();
		await page.locator(".rooms-sidebar-row", { hasText: OTHER }).hover();
		await page.getByRole("button", { name: `More for ${OTHER}` }).click();
		await page.getByRole("menuitem", { name: "Room settings" }).click();
		await page.locator(".settings-dialog-nav-item").filter({ hasText: "Archive or delete" }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Archive", exact: true }).click();
		await sign(page).waitFor({ state: "detached" });
		await page.locator(".rooms-sidebar-row", { hasText: OTHER }).waitFor({ state: "detached" });
		await waitUntil(() => voice.open() === 0, "the room is put away, and the microphone is closed");
	});

	const computer: { missing: true; trouble: "slow" | null } = { missing: true, trouble: null };
	await row("the first press gets the models that are missing, shows how far it is, and opens the microphone only at one more press", computer, async (voice) => {
		const { page } = voice;
		await dictate(page).click();
		await page.getByRole("progressbar").waitFor({ timeout: 15000 });
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await waitUntil(() => voice.downloads.length === 2, "Cancel stops the download");
		assert(JSON.stringify(voice.downloads) === JSON.stringify(["POST fast-conformer", "DELETE fast-conformer"]), `dictation gets only the listening model, got ${JSON.stringify(voice.downloads)}`);
		assert(voice.open() === 0, "and nothing listens");
		// A minute after the press, the person may be talking to someone else: with everything there, one more press opens the microphone.
		const stillOff = async (what: string) => {
			await page.waitForTimeout(1000);
			assert(voice.open() === 0 && voice.frames() === 0 && voice.sent.length === 0, `${what} is ready, and nothing listens yet`);
		};
		await dictate(page).click();
		const write = page.getByRole("button", { name: "Start dictating" });
		await write.waitFor({ timeout: 15000 });
		await stillOff("dictation");
		await write.click();
		await waitUntil(() => voice.open() === 1, "the press on Start dictating opens the microphone");
		await page.keyboard.press("Escape");
		await waitUntil(() => voice.open() === 0, "and Escape closes it");
		await talk(page).click();
		await page.locator(".voice-panel.is-setup").getByRole("progressbar").waitFor({ timeout: 15000 });
		const start = page.locator(".voice-panel").getByRole("button", { name: "Start the call" });
		await start.waitFor({ timeout: 15000 });
		await stillOff("a call");
		await start.click();
		await panelIs(page, "listening");
		assert(voice.downloads.slice(2).join() === "POST fast-conformer,POST supertonic-3", `each gets what it lacks, got ${JSON.stringify(voice.downloads)}`);
		assert((await page.locator(".settings-overlay").count()) === 0, "without a trip to Settings");
		await page.keyboard.press("Escape");

		await page.keyboard.press("ControlOrMeta+,");
		await page.locator(".settings-overlay").getByText("Voice", { exact: true }).click();
		const pane = page.locator(".settings-voice");
		// The voices have a page of their own; a press there chooses and is heard, and the row says who it is.
		await pane.getByRole("button", { name: /^Voice\b/ }).click();
		const spokenBefore = voice.spoken.length;
		await pane.getByText("Oscar", { exact: true }).click();
		await waitUntil(() => voice.spoken.length === spokenBefore + 1 && voice.spoken.at(-1)!.includes("Oscar"), "a voice says who it is when it is pressed");
		assert(await pane.getByRole("radio", { name: /^Oscar/ }).isChecked(), "and is the one chosen");
		await pane.getByRole("button", { name: "Back to Voice" }).click();
		const oscar = pane.getByRole("button", { name: /^Voice\b.*Oscar/ });
		await oscar.waitFor();
		assert(await oscar.evaluate((row) => row === document.activeElement), "the keys come back to the row");
		await oscar.click();
		await page.locator(".settings-overlay").getByRole("button", { name: "Voice", exact: true }).click();
		await oscar.waitFor();
		await pane.getByRole("button", { name: /dictation key/i }).click();
		await page.keyboard.press("Control+Shift+KeyV");
		await pane.getByRole("button", { name: `Change the dictation key, now ${process.platform === "darwin" ? "⌃ ⇧ V" : "Ctrl+Shift+V"}` }).waitFor({ timeout: 15000 });
		assert(JSON.parse(fs.readFileSync(path.join(appDir, "voice.json"), "utf8")).talkKey === "Ctrl+Shift+KeyV", "a new dictation key is saved");
		assert(voice.open() === 0, "and recording it starts nothing");

		// The better listening is there for who asks for it here, and says when it isn't the one that listens.
		const better = pane.locator(".settings-row").filter({ hasText: "Understands you better" });
		await better.getByText("Gets fewer words wrong, 744 MB").waitFor();
		await better.getByRole("button", { name: "Download the files for “Understands you better”" }).click();
		await better.getByText(/^Downloading, \d+ MB of 744 MB\.$/).waitFor({ timeout: 15000 });
		await better.getByRole("button", { name: "Cancel the download, Understands you better" }).click();
		await better.getByText("Gets fewer words wrong, 744 MB").waitFor({ timeout: 15000 });
		await better.getByRole("button", { name: "Download the files for “Understands you better”" }).click();
		await better.getByText("Downloaded, 744 MB").waitFor({ timeout: 15000 });
		assert(voice.downloads.slice(4).join() === "POST parakeet-ultra,DELETE parakeet-ultra,POST parakeet-ultra", `only these presses fetched it, got ${JSON.stringify(voice.downloads)}`);
		computer.trouble = "slow";
		await page.locator(".settings-overlay").getByText("General", { exact: true }).click();
		await page.locator(".settings-overlay").getByText("Voice", { exact: true }).click();
		await better.getByText("Too slow on this computer, so “Understands you” listens, 744 MB").waitFor({ timeout: 15000 });
		fs.rmSync(path.join(appDir, "voice.json"));
	});

	await row("a call that is ready is put away with Escape, and then takes one press", { missing: true }, async (voice) => {
		const { page } = voice;
		await talk(page).click();
		await page.locator(".voice-panel").getByRole("button", { name: "Start the call" }).waitFor({ timeout: 15000 });
		await page.keyboard.press("Escape");
		await talk(page).waitFor();
		assert(voice.open() === 0 && voice.downloads.every((ask) => ask.startsWith("POST")), `nothing listened, and what came down stays, got ${JSON.stringify(voice.downloads)}`);
		await talk(page).click();
		await panelIs(page, "listening");
	});

	await row("the first call waits while the computer asks about the microphone, says so after a no, and goes on after a yes", { missing: true }, async (voice) => {
		const { page } = voice;
		// The computer's own question stands outside the page: until it is answered, the microphone neither opens nor fails.
		await page.evaluate(() => {
			const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
			navigator.mediaDevices.getUserMedia = async (wanted) => {
				if (!await new Promise<boolean>((answer) => { Object.assign(window, { answersComputer: answer }); })) throw new DOMException("Permission denied", "NotAllowedError");
				navigator.mediaDevices.getUserMedia = open;
				return open(wanted);
			};
		});
		const answers = (yes: boolean) => page.evaluate((says) => (window as unknown as { answersComputer(yes: boolean): void }).answersComputer(says), yes);
		const strip = page.locator(".voice-panel");
		await talk(page).click();
		await strip.getByRole("button", { name: "Start the call" }).click({ timeout: 15000 });
		await strip.getByText("Calling…").waitFor();
		await page.waitForTimeout(1500);
		await panelIs(page, "starting");
		await answers(false);
		await page.getByText("exxperts isn't allowed to use your microphone.").waitFor({ timeout: 15000 });
		await page.getByText("Allow it in the settings of your browser or your computer.").waitFor();
		await strip.waitFor({ state: "detached" });
		await waitUntil(() => voice.open() === 0, "after a no there is no call");
		await page.getByRole("button", { name: "Try again" }).click();
		await panelIs(page, "starting");
		await answers(true);
		await panelIs(page, "listening");
		await waitUntil(() => voice.frames() > 0, "after a yes the call hears, without another press");
	});

	await row("without a microphone it says so before it downloads anything", { missing: true }, async (voice) => {
		const { page } = voice;
		await page.evaluate(() => { navigator.mediaDevices.enumerateDevices = async () => [{ kind: "audiooutput", deviceId: "a", groupId: "a", label: "" } as MediaDeviceInfo]; });
		for (const button of [dictate(page), talk(page)]) {
			await button.click();
			await page.getByText("No microphone was found.").waitFor({ timeout: 15000 });
			await page.getByText("Connect one, or turn it on.").waitFor();
			await page.getByRole("button", { name: "Dismiss" }).first().click();
		}
		assert(voice.downloads.length === 0, `nothing was fetched for it, got ${JSON.stringify(voice.downloads)}`);
	});

	await row("the box that asks all rooms and the instructions for them have a microphone, and nothing is asked by it", {}, async (voice) => {
		const { page } = voice;
		const bar = page.locator(".voice-field-bar");
		const speak = async (where: Locator, field: Locator, end: "Done" | "Cancel dictation") => {
			const before = await field.inputValue();
			await where.getByRole("button", { name: "Dictate" }).click();
			await bar.getByText("Listening").waitFor({ timeout: 15000 });
			voice.hears({ type: "partial", text: "What is still open" });
			await waitUntil(async () => (await field.inputValue()).endsWith("What is still open"), "the words land in the field");
			voice.dictated("What is still open?");
			await bar.getByRole("button", { name: end }).click();
			await bar.waitFor({ state: "detached" });
			await waitUntil(async () => (await field.inputValue()) === (end === "Done" ? "What is still open?" : before), `${end} does what it says`);
			assert(voice.open() === 0, "and the microphone is closed");
			await where.getByRole("button", { name: "Dictate" }).waitFor();
		};
		const asks = await openAskAll(page);
		const calls = asked.length;
		await speak(asks, asks.locator("textarea"), "Cancel dictation");
		await speak(asks, asks.locator("textarea"), "Done");
		assert(asked.length === calls, "what was said waits for Ask");
		await closeAskAll(page);
		await page.keyboard.press("ControlOrMeta+,");
		await page.locator('.settings-overlay [data-opens="instructions"]').click();
		const box = page.locator(".settings-overlay .instructions-box");
		await speak(box, box.locator("textarea"), "Cancel dictation");
	});

	await row("the key dictates where the cursor is: never into the room behind a window, and Enter there submits nothing", {}, async (voice) => {
		const { page } = voice;
		const window = page.getByRole("dialog", { name: "Create room" });
		const job = window.locator("textarea");
		const bar = page.locator(".voice-field-bar");
		await box(page).fill("Dear client,");
		await page.getByRole("button", { name: "New room" }).first().click();
		const sent = voice.sent.length;
		await window.getByRole("button", { name: "Dictate" }).click();
		await bar.getByText("Listening").waitFor({ timeout: 15000 });
		voice.hears({ type: "partial", text: "Plan a birthday party" });
		await waitUntil(async () => (await job.inputValue()) === "Plan a birthday party", "the words land in the window's field");
		voice.dictated("Plan a birthday party for my sister.");
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await job.inputValue()) === "Plan a birthday party for my sister.", "Enter ends the dictation");
		await bar.waitFor({ state: "detached" });
		assert(voice.open() === 0 && await window.isVisible(), "the microphone is closed, and Enter created no room");
		assert(await job.evaluate((el) => el === document.activeElement), "the field keeps the keys");

		await page.keyboard.press(TALK_KEY);
		await bar.getByText("Listening").waitFor({ timeout: 15000 });
		voice.hears({ type: "partial", text: "and a cake" });
		await waitUntil(async () => (await job.inputValue()).endsWith("And a cake"), "the next words come behind them");
		await page.keyboard.press("Escape");
		await bar.waitFor({ state: "detached" });
		assert((await job.inputValue()) === "Plan a birthday party for my sister." && await window.isVisible(), "Escape takes the words back and leaves the window open");

		const name = window.getByLabel("Room name");
		await name.click();
		await page.keyboard.press(TALK_KEY);
		await bar.getByText("Listening").waitFor({ timeout: 15000 });
		voice.hears({ type: "partial", text: "Party\nroom" });
		await waitUntil(async () => (await name.inputValue()) === "Party room", "a one-line field gets one line");
		await name.press("Shift+Home");

		await page.keyboard.press(TALK_KEY);
		await bar.waitFor({ state: "detached" });
		await window.getByRole("button", { name: "Cancel" }).focus();
		await page.keyboard.press(TALK_KEY);
		await page.waitForTimeout(300);
		assert(voice.open() === 0 && (await bar.count()) === 0, "with no field under the cursor the key does nothing");
		await name.click();
		await name.evaluate((el: HTMLInputElement) => { el.type = "password"; });
		await page.keyboard.press(TALK_KEY);
		await page.waitForTimeout(300);
		assert(voice.open() === 0, "a secret is never dictated");
		await name.evaluate((el: HTMLInputElement) => { el.type = "text"; });
		for (const called of ["Passwort", "API-Schlüssel", "Clé d'accès", "Contraseña"]) {
			await name.evaluate((el: HTMLInputElement, words) => { el.placeholder = words; }, called);
			await page.keyboard.press(TALK_KEY);
			await page.waitForTimeout(200);
			assert(voice.open() === 0, `nor in a field called ${called}`);
		}
		await name.evaluate((el: HTMLInputElement) => { el.placeholder = "Conclave"; });
		await page.keyboard.press(TALK_KEY);
		await bar.getByText("Listening").waitFor({ timeout: 15000 });
		await waitUntil(() => voice.open() === 1, "it listens");
		await window.getByRole("button", { name: "Cancel" }).click();
		await window.waitFor({ state: "detached" });
		await waitUntil(() => voice.open() === 0, "with its field gone the microphone closes");
		await bar.waitFor({ state: "detached" });
		assert((await box(page).inputValue()) === "Dear client," && voice.sent.slice(sent).every((frame) => JSON.parse(frame).type !== "prompt"), "nothing reached the room behind");
	});

	await row("in every window the bar's own buttons end a dictation, with the mouse too, and the bar covers nothing", {}, async (voice) => {
		const { page } = voice;
		const bar = page.locator(".voice-field-bar");
		const words = "Lead with your recommendation and show me where it came from.";
		// Where the mouse would press, whatever lies there.
		const press = async (name: string) => { const at = (await bar.locator(`button[aria-label="${name}"]`).boundingBox())!; await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2); };
		const endsBy = async (field: Locator, name: string, left: string) => {
			voice.dictated(words);
			voice.hears({ type: "partial", text: words });
			await waitUntil(async () => (await field.inputValue()).startsWith("Lead with"), "the words land in the field");
			await press(name);
			await bar.waitFor({ state: "detached" });
			await waitUntil(() => voice.open() === 0, `${name} closes the microphone`);
			assert((await field.inputValue()) === left && await field.evaluate((el) => el === document.activeElement), `${name} leaves ${JSON.stringify(left)}, and the field keeps the keys`);
		};
		const listen = async (window: Locator) => { await window.getByRole("button", { name: "Dictate" }).click(); await bar.getByText("Listening").waitFor({ timeout: 15000 }); };
		const placed = async (part: Locator) => (await part.boundingBox())!;

		// A tall field holds the bar itself.
		await page.goto(`${baseUrl}/#/rooms`);
		await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: ROOM }));
		const settings = page.locator('[aria-modal="true"]');
		const instructions = settings.getByLabel("Room instructions", { exact: true });
		await listen(settings);
		const [inside, field] = [await placed(bar), await placed(instructions)];
		assert(inside.y > field.y && inside.y + inside.height <= field.y + field.height, "the bar stands in the field, over nothing else");
		await endsBy(instructions, "Cancel dictation", "");
		await page.locator(".voice-field-toasts").getByRole("button", { name: "Undo" }).click();
		await waitUntil(async () => (await instructions.inputValue()).startsWith("Lead with"), "and its notice in the window brings the words back");
		await instructions.fill("");
		await listen(settings);
		await endsBy(instructions, "Done", words);
		assert(await instructions.evaluate((el: HTMLTextAreaElement) => el.style.paddingBottom) === "" && await settings.isVisible(), "the field is as before, and the window stays open");
		await instructions.fill("");
		await page.keyboard.press("Escape");

		// In the window for a new room too, which keeps its size.
		await page.getByRole("button", { name: "New room" }).first().click();
		const create = page.getByRole("dialog", { name: "Create room" });
		const name = create.getByLabel("Room name");
		await page.waitForTimeout(300);
		const tall = (await placed(create)).height;
		await listen(create);
		const [within, job] = [await placed(bar), await placed(create.locator("textarea"))];
		assert(within.y > job.y && within.y + within.height <= job.y + job.height && job.y + job.height <= (await placed(name)).y, "the bar stands in the field for the first job, over nothing else");
		assert(Math.abs((await placed(create)).height - tall) <= 1, "the window keeps its size");
		await endsBy(create.locator("textarea"), "Cancel dictation", "");
		await listen(create);
		await endsBy(create.locator("textarea"), "Done", words);
		await waitUntil(async () => (await placed(create)).height <= tall + 1, "and keeps it after");
		await create.getByRole("button", { name: "Cancel" }).click();
	});

	await row("a window over the room pauses the conversation, and ends a dictation in the box with its words kept", {}, async (voice) => {
		const { page } = voice;
		await dictate(page).click();
		await listening(voice);
		voice.dictated("To the client.");
		await page.getByRole("button", { name: "New room" }).first().click();
		await waitUntil(() => voice.open() === 0, "the box behind the window isn't dictated into any more");
		await page.getByRole("dialog", { name: "Create room" }).getByRole("button", { name: "Cancel" }).click();
		await holds(page, "To the client.");
		await box(page).fill("");
		await talk(page).click();
		await panelIs(page, "listening");
		await page.getByRole("button", { name: "New room" }).first().click();
		await page.locator(".voice-panel.is-covered").waitFor();
		const calls = asked.length;
		say(voice, "Not for this room.");
		await page.locator("dialog, [role=dialog]").getByRole("button", { name: "Cancel" }).click();
		await page.locator(".voice-panel:not(.is-covered)").waitFor();
		assert(asked.length === calls, "nothing said meanwhile went to the room");
		await page.keyboard.press("Escape");
		await talk(page).waitFor().catch(async () => { throw new Error(`Escape didn't end the call: ${JSON.stringify(await page.evaluate(() => [document.activeElement?.outerHTML.slice(0, 200), document.querySelector(".voice-panel")?.className, document.querySelectorAll("dialog[open], [role=dialog]").length]))}`); });
	});

	// A paired phone's microphone has its own checks, with a real pairing: phone-voice-ui-smoke.ts.
	await row("a shared server has no microphone, no talk button and no talk key", { shared: true }, async (voice) => {
		const { page } = voice;
		await page.keyboard.press(TALK_KEY);
		await page.waitForTimeout(300);
		assert((await dictate(page).count()) === 0 && (await talk(page).count()) === 0 && voice.open() === 0, "none of it is there");
	});

	if (failures.length > 0) throw new Error(`${failures.length} of ${failures.length + passes} rows failed`);
	console.log(`voice-ui-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`voice-ui-smoke FAILED: ${(error as Error).message}`);
	console.error(serverOutput.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
