// "Notes by" (src/notes-by-routes.ts, notes-by-row.tsx): the person picks which connected AI takes the notes. Here with a
// gateway and a Claude key connected, and the room's chat on the gateway.
//
// G1  the gateway's own large model takes the notes, and Settings, AI models says so; the small one behind it is only
//     suggested, by its name, and takes them once the person presses
// G2  a model of the other AI is asked about first, with a line that the chat then goes there too; "Not now" changes
//     nothing, and without the person's word the server refuses it; after it the learn's call goes there and the chat
//     stays, and the row keeps saying where it goes
// G3  the other AI fails: the chat's own model takes the same notes at once
// G4  one room picks its own; with that AI gone the room does as all rooms do, and says so; an AI removed is forgotten
//     for all rooms; rooms on Claude were never touched by the pick for the gateway
// G5  names: which small models are found behind a gateway, and which are none
//
// Browser smoke: a real server, both AIs answered on this computer, Chromium. Nothing leaves the machine.
// Run: tsx this file; NOTES_BY_SHOTS=<folder> keeps pictures
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { factsReply, LEARN_TASK, promptTextOf, writeLearnModelSettings } from "./smoke-learn-model.js";
import { openRoomSettings, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("notes by ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const row = (text: string) => console.log(`  ok  ${text}`);
const waitUntil = waitEvery(100, 30_000);
const shots = process.env.NOTES_BY_SHOTS;
const GATEWAY = "openai-compatible", CLAUDE = "anthropic-api-key", ANSWER = "Noted, the courier is booked for Friday.";
const BIG = "company/gpt-6.2-sol", SMALL = "company/gpt-6-luna", HAIKU = "claude-haiku-5-5", WEAK = "company/ministral-3b";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "notes-by-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");

const asked: Array<{ model: string; prompt: string; learn: boolean }> = [];
let claudeDown = false;
const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const claude = !String(req.url).endsWith("/chat/completions");
		const prompt = [...(claude ? (Array.isArray(body.system) ? body.system.map((part: { text?: string }) => part.text ?? "") : [body.system ?? ""]) : []), promptTextOf(raw)].join("\n");
		const learn = prompt.includes(LEARN_TASK);
		asked.push({ model: String(body.model), prompt, learn });
		const text = learn ? factsReply(prompt) : body.tools?.length ? ANSWER : '```json\n{"ops": []}\n```';
		if (claude && claudeDown) {
			res.writeHead(401, { "content-type": "application/json" });
			return void res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
		}
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (!claude) {
			const chunk = (choice: object) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, finish_reason: null, ...choice }] })}\n\n`);
			chunk({ delta: { role: "assistant", content: text } });
			chunk({ delta: {}, finish_reason: "stop" });
			return void res.end("data: [DONE]\n\n");
		}
		const event = (type: string, payload: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
		event("message_start", { message: { id: `msg_${asked.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		event("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
		event("content_block_stop", { index: 0 });
		event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		event("message_stop", {});
		res.end();
	});
});
await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
const local = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
writeLearnModelSettings({ agentDir, appDir, url: `${local}/v1`, models: [{ id: BIG, contextWindow: 200_000 }, { id: SMALL, contextWindow: 200_000 }, { id: WEAK, contextWindow: 200_000 }, { id: "company/tiny", contextWindow: 8_000 }] });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [GATEWAY]: { type: "api_key", key: "synthetic-gateway" }, [CLAUDE]: { type: "api_key", key: "synthetic-claude" } }), { mode: 0o600 });
const preload = path.join(home, "preload.mjs");
fs.writeFileSync(preload, `const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
	const url = String(input?.url ?? input);
	return url.startsWith("https://api.anthropic.com") ? realFetch(url.replace("https://api.anthropic.com", "${local}"), init) : realFetch(input, init);
};
`);
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${pathToFileURL(preload).href}`].filter(Boolean).join(" ") }) });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));
const ask = async (method: string, url: string, body?: unknown) => {
	const response = await authedFetch(`${baseUrl}${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as any };
};
const api = async (method: string, url: string, body?: unknown) => {
	const answer = await ask(method, url, body);
	assert(answer.status < 300, `${method} ${url}: ${answer.status} ${JSON.stringify(answer.body)}`);
	return answer.body;
};

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, baseUrl, 60_000);
	await api("PUT", "/api/persistent-agent-ai-profiles/custom", { providerId: CLAUDE, label: "Claude API key", roomModels: ["claude-opus-5-5", HAIKU], learnModel: "claude-opus-5-5" });
	await api("PUT", "/api/ai/defaults", { conversation: { provider: GATEWAY, model: BIG } });
	const room = (await api("POST", "/api/persistent-agents", { displayName: "Harbor", userName: "Anna" })).agent.id;
	const memory = path.join(appDir, "personalized-agents", room, "L1b", "current.md");
	const rows = async (): Promise<Record<string, any>> => Object.fromEntries((await api("GET", "/api/notes-by")).rows.map((each: { beside: string }) => [each.beside, each]));
	const roomUrl = `/api/persistent-agents/${room}/memory/learn-model`;
	const roomRow = async () => (await api("GET", roomUrl)).notesBy;

	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const news = page.locator(".whats-new-close");
	await news.waitFor({ timeout: 3_000 }).then(() => news.click(), () => undefined);
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		for (const [size, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1440, height: 900 }]] as const) for (const colorScheme of ["dark", "light"] as const) {
			await page!.setViewportSize(viewport);
			await page!.emulateMedia({ colorScheme });
			await page!.waitForTimeout(400);
			await page!.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
		}
		await page!.waitForTimeout(300);
	};
	const closed = async () => {
		await page!.keyboard.press("Escape");
		await page!.locator(".settings-dialog").waitFor({ state: "detached" });
	};
	/** Says it, has the room learn at once, and gives the learn's calls once its note stands. */
	const learned = async (fact: string) => {
		const from = asked.length;
		await page!.locator(".rooms-sidebar-row").filter({ hasText: "Harbor" }).click();
		const box = page!.getByPlaceholder("Ask Harbor");
		await box.waitFor();
		await page!.waitForTimeout(1_000);
		const before = await page!.getByRole("main").getByText(ANSWER).count();
		await box.fill(`FACT ${fact}.`);
		await box.press("Enter");
		await waitUntil(async () => (await page!.getByRole("main").getByText(ANSWER).count()) > before && (await page!.getByRole("button", { name: /^Stop/ }).count()) === 0, "the answer ends");
		await waitUntil(async () => fs.readFileSync(memory, "utf8").includes(fact) || !(await api("POST", `/api/persistent-agents/${room}/memory/learning`)), `"${fact}" is noted`);
		const calls = asked.slice(from);
		assert(calls.some((call) => !call.learn && call.model === BIG && call.prompt.includes(fact)), "the chat stays on its own model");
		return calls.filter((call) => call.learn).map((call) => call.model).join(", ");
	};
	const openModels = async () => {
		await openSettingsFromSidebar(page!);
		await page!.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		await page!.locator('[data-opens="notes-by"]').click();
		await group.waitFor();
	};
	const group = page.locator(".settings-notes-by");
	const ofGateway = group.locator(".notes-by-row").filter({ hasText: /rooms on Synthetic Gateway/i });

	assert(await learned("the gate opens at six") === BIG, "the gateway's own model takes the notes until the person picks");
	await openModels();
	await group.getByRole("button", { name: "Rooms on Claude API key: Claude Haiku 5.5" }).waitFor();
	await group.getByRole("button", { name: "Rooms on Synthetic Gateway: Each room's own AI" }).click();
	const suggested = page.locator(".room-model-menu").getByRole("option", { name: /Most likely costs less, but may miss or misread more/ });
	await suggested.waitFor();
	await shot("suggested");
	await suggested.click();
	await ofGateway.getByText(/takes the notes\. We haven't tested it for this, so it may miss or misread more\./).waitFor();
	await closed();
	assert(await learned("the courier comes on Friday") === SMALL, "pressed, the small model behind the gateway takes them");
	assert((await rows())[CLAUDE].pick === null, "and nothing was picked for the rooms on Claude");
	row("G1 a page of its own says who takes the notes in the rooms of each account, and a small model behind a gateway is suggested by its name and takes them only once the person picks it");

	await openModels();
	const pickHaiku = async () => {
		await ofGateway.getByRole("button", { name: /^Rooms on Synthetic Gateway:/ }).click();
		const menu = page!.locator(".room-model-menu");
		assert(await menu.getByRole("option", { name: /tiny/i }).getAttribute("aria-disabled") === "true", "a model that reads too little at once can't be picked");
		await menu.getByRole("option", { name: /Claude Haiku 5\.5/ }).click();
		await ofGateway.getByText("With Claude Haiku 5.5, what is said in rooms on Synthetic Gateway then goes to Claude too.").waitFor();
	};
	await pickHaiku();
	await shot("elsewhere");
	await ofGateway.getByRole("button", { name: "Not now" }).click();
	assert((await rows())[GATEWAY].pick.model === SMALL, "not now: nothing changed");
	const unsaid = await ask("PUT", "/api/notes-by", { beside: GATEWAY, pick: { provider: CLAUDE, model: HAIKU } });
	assert(unsaid.status === 409 && unsaid.body.code === "notes_by_elsewhere" && (await rows())[GATEWAY].pick.model === SMALL, "the server takes no other AI without the person's word");
	assert((await ask("PUT", roomUrl, { pick: { provider: CLAUDE, model: HAIKU }, alsoTo: GATEWAY })).status === 409, "nor for one room, where the word names another AI");
	await pickHaiku();
	await ofGateway.getByRole("button", { name: "Use it" }).click();
	await ofGateway.getByText("Claude Haiku 5.5 takes the notes. What is said in these rooms goes to Claude too.").waitFor();
	await shot("picked-elsewhere");
	await closed();
	assert(await learned("the crane is serviced in March") === HAIKU, "the learn's call goes there, the chat stays");
	row("G2 another AI takes the notes only once the person read that the chat goes there too, and the row keeps saying so");

	claudeDown = true;
	assert(await learned("the ferry leaves at noon") === `${HAIKU}, ${BIG}`, "the other AI fails: the chat's own model takes the same notes at once");
	claudeDown = false;
	assert((await rows())[GATEWAY].gone.model === HAIKU, "and the page says that it can't take them now");
	row("G3 where the other AI can't be reached the chat's own model takes the notes");

	// Who takes the notes is one choice for all rooms: the row stands in a room's settings only where an older version gave it its own.
	const at = page!;
	const openHarbor = async () => {
		await openRoomSettings(at.locator(".persistent-agent-card").filter({ hasText: "Harbor" }).first());
		await at.locator(".settings-dialog-nav button").filter({ hasText: "Memory" }).first().click();
		await at.getByText("Note sensitive topics without being asked", { exact: true }).waitFor();
	};
	const own = page.getByRole("button", { name: /^Notes by:/ });
	await openHarbor();
	await page.waitForTimeout(500);
	assert(await own.count() === 0, "a room that does as all rooms do has no row for who takes its notes");
	await closed();
	await api("PUT", `/api/persistent-agents/${room}/memory/learn-model`, { pick: "chat" });
	await openHarbor();
	await own.click();
	await page.locator(".room-model-menu").getByRole("option", { name: /luna/i }).click();
	await page.getByText(/takes the notes\. We haven't tested it/).waitFor();
	await shot("one-room");
	assert((await roomRow()).pick.model === SMALL && (await rows())[GATEWAY].pick.model === HAIKU, "one room's pick is its own");
	await closed();
	assert(await learned("the harbor office is closed on Monday") === SMALL, "and holds for it");
	// As a room looks that was brought from a computer with another AI.
	fs.writeFileSync(path.join(appDir, "personalized-agents", room, "runtime", "learn-model.json"), JSON.stringify({ schemaVersion: 2, by: { provider: "elsewhere", model: "small-one" }, beside: GATEWAY }));
	assert((await roomRow()).gone.model === "small-one" && (await roomRow()).now === null, "of an AI that isn't connected here the page says that it can't take the notes");
	await api("PUT", "/api/notes-by", { beside: GATEWAY, pick: { provider: GATEWAY, model: SMALL } });
	assert((await roomRow()).now.model === SMALL && await learned("the buoys are painted in May") === SMALL, "and the room does as all rooms do");
	await api("PUT", "/api/ai/defaults", { conversation: { provider: GATEWAY, model: WEAK } });
	const small = (await api("POST", "/api/persistent-agents", { displayName: "Pier", userName: "Anna" })).agent.id;
	const smallUrl = `/api/persistent-agents/${small}/memory/learn-model`;
	await api("PUT", smallUrl, { pick: "chat" });
	const ofSmall = (await api("GET", smallUrl)).notesBy;
	assert(ofSmall.room.weak === true && (await roomRow()).room.weak === undefined, `a room's own AI that is too small for notes is known as such, got ${JSON.stringify(ofSmall)}`);
	await page.reload();
	await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: "Pier" }).first());
	await page.locator(".settings-dialog-nav button").filter({ hasText: "Memory" }).first().click();
	await page.getByText(/this room's own AI, takes the notes\. It is very small: .*Choose a larger one for the notes\./).waitFor();
	await shot("too-small");
	await closed();
	await api("PUT", "/api/ai/defaults", { conversation: { provider: GATEWAY, model: BIG } });
	fs.writeFileSync(path.join(appDir, "personalized-agents", room, "runtime", "learn-model.json"), JSON.stringify({ schemaVersion: 2, by: { provider: GATEWAY, model: BIG }, beside: CLAUDE }));
	assert((await roomRow()).pick === null, "a pick made while the chat ran on another AI doesn't hold here");
	await api("PUT", "/api/notes-by", { beside: GATEWAY, pick: { provider: CLAUDE, model: HAIKU }, alsoTo: CLAUDE });
	await api("PUT", "/api/notes-by", { beside: CLAUDE, pick: { provider: CLAUDE, model: HAIKU } });
	assert((await rows())[CLAUDE].pick === null, "the model the app takes by itself is no pick");
	const profile = (await api("GET", "/api/persistent-agent-ai-profile")).profiles.find((each: any) => each.provider.id === CLAUDE);
	await api("DELETE", `/api/persistent-agent-ai-profiles/custom/${encodeURIComponent(profile.id)}`);
	assert((await rows())[GATEWAY].pick === null && !(await rows())[CLAUDE], "an AI the person removed is forgotten for all rooms");
	row("G4 a room picks its own, follows all rooms where its AI is gone, and an AI removed is forgotten");

	const { isSmallModel, smallModelSuggested, testedForNotes, tooWeakForNotes } = await import("../src/memory-learn-small-model.js");
	const catalog = { availability: () => ({ ok: true }), registry: { find: () => ({ contextWindow: 128_000 }) } } as any;
	const found = (...models: string[]) => smallModelSuggested("gw", models.map((model) => ({ provider: "gw", model })), catalog)?.model ?? null;
	for (const [models, right] of [
		[["gpt-6.2-sol", "eu.anthropic.claude-haiku-5-5-20260901-v1:0"], "eu.anthropic.claude-haiku-5-5-20260901-v1:0"],
		[["openai/gpt-5.4-mini", "openai/gpt-6-luna", "openai/gpt-6-luna-pro"], "openai/gpt-6-luna"],
		[["google/gemini-3.5-flash", "google/gemini-3.8-flash", "google/gemini-3.1-flash-lite-image"], "google/gemini-3.8-flash"],
		[["mistral-large-latest", "mistral-small-latest", "voxtral-small-latest"], "mistral-small-latest"],
		[["azure/our-gpt4", "deepseek-v4.1-flash", "deepseek-v4.1-pro"], "deepseek-v4.1-flash"],
		[["claude-opus-5-5", "claude-sonnet-5-5"], null],
		[["gemini-2.5-pro", "minimax-m3", "text-embedding-3-small", "gpt-audio-mini", "devstral-small-2507x"], null],
	] as const) assert(found(...models) === right, `of ${models.join(", ")} it suggests ${right}, got ${found(...models)}`);
	for (const [model, small, tested] of [["bedrock/us.anthropic.claude-haiku-5-5", true, true], ["anthropic/claude-haiku-5.5:batch", true, true], ["openai/gpt-6-luna", true, false], ["openai/gpt-6-luna-pro", false, false], ["claude-sonnet-5.5", false, true], ["claude-haiku-4-5", false, false]] as const) {
		assert(isSmallModel({ provider: "gw", model }) === small && testedForNotes({ provider: "gw", model }) === tested, `${model} is known as it is`);
	}
	for (const model of ["mistral/ministral-3b-latest", "llama3.2:3b", "qwen3-4b-instruct", "gemma-3n-e2b", "llama-3.2-1b", "qwen2.5-1.5b", "qwen3:0.6b"]) assert(tooWeakForNotes({ provider: "gw", model }), `${model} is too small to take notes`);
	for (const model of ["ministral-8b", "gpt-oss-20b", "llama-3.3-70b", "qwen3-14b", "gpt-6-luna", "claude-haiku-5-5", "qwen3-30b-a3b", "phi-4", "gemma-4-31b", "gemma-3-12b", "llama-3-8b"]) assert(!tooWeakForNotes({ provider: "gw", model }), `${model} is not called too small`);
	row("G5 small models are found behind a gateway by their names, and pictures, sound, code and larger ones are not");
	console.log("notes by ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/notes-by-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	endpoint.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
