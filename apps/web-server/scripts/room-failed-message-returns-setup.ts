// The setup both parts of the room-failed-message-returns smoke share: one
// synthetic Anthropic endpoint on a Claude API key, the server, a room on the
// key's model, and a page in that room whose socket a scene can hold, answer
// or cut. Each part opens its own with openFailureRoom() and closes it at the end.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { failureLines, storedFailureCauses } from "./smoke-failure-lines.js";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, killSmokeServer, freePort } from "./smoke-server-process.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser } from "./smoke-close-context.js";
import { MESSAGE_NOT_SENT } from "../../web-ui/src/turn-failure-line.js";
import { ATTACHED_WORDS_HEAD } from "../src/files-asked.js";
import { ROOM_STATE_HEADING } from "../src/room-state-message.js";
import { openAllRooms } from "./smoke-open-app.js";

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room failed message returns smoke skipped (Chromium not installed)");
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

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-failed-message-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const KEY_PROVIDER = "anthropic-api-key";
export const ON_KEY = { provider: KEY_PROVIDER, model: "claude-haiku-5-5" };
export const SECOND = { provider: KEY_PROVIDER, model: "claude-sonnet-5-5" };
export const MODEL_NAME = "Claude Haiku 5.5";
export const TURN_RUNNING_LINE = "The last answer is still finishing; send your message in a moment.";
const CREDIT_WORDS = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

// What the endpoint does with a message, by the words of the newest user message.
const attempts = new Map<string, number>();
// Messages a scene has since let the endpoint answer.
export const answerNow = new Set<string>();
// Messages the endpoint refuses as a bad request, once, in the next request that holds them.
export const badRequestOnce = new Set<string>();
function scripted(lastUserText: string): { status: number; body: unknown } | "drop" | "text" | "cut" | "tool-cut" | "slow" {
	const seen = (attempts.get(lastUserText) ?? 0) + 1;
	attempts.set(lastUserText, seen);
	if ([...answerNow].some((text) => lastUserText.includes(text))) return "text";
	if (/credit/i.test(lastUserText)) return { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: CREDIT_WORDS }, request_id: "req_smoke_credit" } };
	if (/odd request/i.test(lastUserText)) return { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "messages.0.content: text content blocks must be non-empty" }, request_id: "req_smoke_odd" } };
	if (/always busy/i.test(lastUserText)) return { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" }, request_id: "req_smoke_busy" } };
	if (/server error once/i.test(lastUserText) && seen === 1) return { status: 500, body: { type: "error", error: { type: "api_error", message: "Internal server error" }, request_id: "req_smoke_server" } };
	if (/dropped once/i.test(lastUserText) && seen === 1) return "drop";
	if (/not on account/i.test(lastUserText)) return { status: 404, body: { type: "error", error: { type: "not_found_error", message: "The model `claude-haiku-5-5` does not exist or you do not have access to it." }, request_id: "req_smoke_account" } };
	if (/no longer offered/i.test(lastUserText)) return { status: 404, body: { type: "error", error: { type: "not_found_error", message: "model: claude-haiku-5-5" }, request_id: "req_smoke_offered" } };
	if (/key refused/i.test(lastUserText)) return { status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" }, request_id: "req_smoke_key" } };
	if (/cut off midway/i.test(lastUserText)) return "cut";
	if (/cut off in a step/i.test(lastUserText)) return "tool-cut";
	if (/slow answer/i.test(lastUserText)) return "slow";
	return "text";
}

const lastUserText = (body: any): string => allUserTexts(body).at(-1) ?? "";

// Every user message each request carried, in order.
export const requestUserTexts: string[][] = [];
function allUserTexts(body: any): string[] {
	const messages = Array.isArray(body?.messages) ? body.messages : [];
	return messages.filter((message: any) => message?.role === "user").map((message: any) => (typeof message.content === "string" ? message.content : Array.isArray(message.content) ? message.content.map((part: any) => (typeof part?.text === "string" ? part.text : "")).join("") : ""))
		// A small attached file's words come as a message of the app's own (src/attached-words.ts).
		.filter((text: string) => !text.startsWith(ATTACHED_WORDS_HEAD));
}

// Every request as it was sent.
export const requestBodies: any[] = [];
// A message saying "declined after a step" or "declined at once": the key's first model runs a step, then its safety check
// declines (or declines at once), naming its category beside an explanation that quotes the person. As Anthropic says of the
// real one, it also declines whatever is asked next while the conversation still holds that message. Any other model answers.
function declines(body: any): "step" | "decline" | undefined {
	const texts = allUserTexts(body);
	const asked = [...texts].reverse().find((text) => text.trim() && !text.startsWith(ROOM_STATE_HEADING)) ?? "";
	if (body.model !== ON_KEY.model || [...answerNow].some((text) => asked.includes(text))) return undefined;
	if (/declined at once/i.test(asked)) return "decline";
	if (!/declined after a step/i.test(asked)) return texts.some((text) => /declined (?:after a step|at once)/i.test(text) && ![...answerNow].some((known) => text.includes(known))) ? "decline" : undefined;
	const newest = [...(body.messages ?? [])].reverse().find((message: any) => Array.isArray(message?.content) && message.content.some((part: any) => part?.type === "tool_result" || (typeof part?.text === "string" && part.text.includes(asked))));
	return newest?.content.some((part: any) => part?.type === "tool_result") ? "decline" : "step";
}

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

// A message sent before stepping out is answered once the scene has left the
// room: the scene holds the endpoint's answers to it and lets them go when the
// server answers with nobody in the room.
let heldAnswers: Promise<void> | undefined;
let letGo = () => {};
const holdAnswers = () => { heldAnswers = new Promise<void>((resolve) => { letGo = () => { heldAnswers = undefined; resolve(); }; }); };

const endpoint = http.createServer((req, res) => {
	// The app also reads which models the key has: that is no question, and never counts as one.
	if (req.method !== "POST") { res.writeHead(404).end(); return; }
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}");
		requestUserTexts.push(allUserTexts(body));
		requestBodies.push(body);
		const once = [...badRequestOnce].find((text) => allUserTexts(body).some((asked) => asked.includes(text)));
		if (once) {
			badRequestOnce.delete(once);
			res.writeHead(400, { "content-type": "application/json" });
			res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "messages.0.content: text content blocks must be non-empty" }, request_id: "req_smoke_bad_once" }));
			return;
		}
		const declined = declines(body);
		if (declined) {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			sse(res, "message_start", { type: "message_start", message: { id: `msg_smoke_${requestBodies.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			if (declined === "step") {
				sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_smoke_${requestBodies.length}`, name: "read", input: {} } });
				sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ path: "STEP-NOTES.md" }) } });
				sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
				sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 20 } });
			} else {
				sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "refusal", stop_sequence: null, stop_details: { type: "refusal", category: "cyber", explanation: "EXPLANATION quoting the person." } }, usage: { output_tokens: 0 } });
			}
			sse(res, "message_stop", { type: "message_stop" });
			res.end();
			return;
		}
		const answer = scripted(lastUserText(body));
		if (heldAnswers && /while I step out/i.test(lastUserText(body))) {
			await heldAnswers;
			if (res.destroyed) return;
		}
		if (answer === "drop") { req.socket.destroy(); return; }
		// Cut off while it streams a step's call, so the attempt keeps a call that never ran.
		if (answer === "tool-cut") {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			sse(res, "message_start", { type: "message_start", message: { id: "msg_smoke_step", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_smoke_${requestUserTexts.length}`, name: "read", input: {} } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"path\": \"notes" } });
			setTimeout(() => req.socket.destroy(), 100);
			return;
		}
		if (answer === "cut" || answer === "slow") {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			sse(res, "message_start", { type: "message_start", message: { id: "msg_smoke_part", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "A partial answer that stops" } });
			if (answer === "cut") { setTimeout(() => req.socket.destroy(), 100); return; }
			const later = setTimeout(() => {
				sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
				sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
				sse(res, "message_stop", { type: "message_stop" });
				res.end();
			}, 8000);
			req.on("close", () => clearTimeout(later));
			return;
		}
		if (answer !== "text") {
			res.writeHead(answer.status, { "content-type": "application/json" });
			res.end(JSON.stringify(answer.body));
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: "msg_smoke", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `Answer from ${body.model}.` } });
		sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
		sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	});
});

export const waitUntil = waitEvery(150);

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

export async function openFailureRoom() {
	try {
		await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
		const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
		fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [KEY_PROVIDER]: { baseUrl: endpointUrl } } }, null, 2), { mode: 0o600 });
		fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [KEY_PROVIDER]: { type: "api_key", key: "synthetic-anthropic-key" } }, null, 2), { mode: 0o600 });
		// The runtime waits 2, 4 and 8 seconds between its own retries by default. A
		// room reads its waits when it is opened: most scenes only wait a retry out,
		// so the room is opened with short waits; a scene that acts while the runtime
		// waits to try again opens it with waits of 1, 2 and 4 seconds first. No SDK
		// retries under them, so each runtime attempt is one request.
		const retryWaits = (baseDelayMs: number) => fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { baseDelayMs, provider: { maxRetries: 0 } } }, null, 2), { mode: 0o600 });
		retryWaits(50);
		const agents = await import("../src/persistent-agents.js");
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Failure Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const startServer = async () => {
			const env = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
			delete env.EXXPERTS_SERVER_BUNDLE;
			// The spawned process is the server itself, so a stop's signal reaches it alone, not through npx and tsx's CLI.
			server = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), {
				...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
				cwd: webServerDir,
				env,
			});
			server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
			server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
			await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);
		};
		await startServer();
		// The key's models approved and the room on one of them, as Connect AI and Room settings do.
		const approved = await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/custom`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId: KEY_PROVIDER, label: "Claude API key", roomModels: [ON_KEY.model, SECOND.model], learnModel: ON_KEY.model }) });
		assert(approved.ok, `the key's models are approved, got ${approved.status} ${await approved.text()}`);
		const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: ON_KEY }) });
		assert(picked.ok, `the room picks the key's model, got ${picked.status} ${await picked.text()}`);
		// Seen once here, What's new never covers the page, so no page load waits to find out whether it comes.
		const whatsNewSeen = await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST" });
		assert(whatsNewSeen.ok, `What's new is marked seen, got ${whatsNewSeen.status}`);

		browser = await chromium.launch();
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		// The room's socket, passed through; a message whose text says so is refused the way the server refuses one sent while an answer runs.
		// The page's end of the room's socket, so a scene can send it a frame of its own.
		let pageSocket: { send(message: string): void } | undefined;
		// A scene can hold the server's frames after the next end of an attempt, so the moment before its retry announces itself lasts until it has looked.
		// `letGoThrough` lets them go up to the first of that type, and holds on.
		const gap = { armed: false, holding: false, end: undefined as any, letGo: () => {}, letGoThrough: (_type: string): boolean => false };
		// A scene can answer the next Try again that continues a turn itself, never reaching the server: with a frame, or by dropping the
		// connection; the server's ready frames are counted, so a scene knows when the connection is back. `passed`: the ones that went to it.
		const continueAnswer = { next: undefined as object | "drop" | undefined, readies: 0, passed: 0 };
		// Each such message is refused once: sent again, it goes through.
		const refusedWhileRunning = new Set<string>();
		await page.routeWebSocket(/\/ws\?/, (ws) => {
			pageSocket = ws;
			const upstream = ws.connectToServer();
			ws.onMessage((message) => {
				// Keyed by the message's words: each send carries an id of its own. Only a new message is refused: the page's
				// `hold` of the refused one, which names the same words, goes to the server.
				let words = String(message);
				let id: unknown;
				let type: unknown;
				try { const frame = JSON.parse(words); id = frame?.id; type = frame?.type; words = String(frame?.text ?? words); } catch {}
				if (type === "prompt" && words.includes("Refused while running") && !refusedWhileRunning.has(words)) {
					refusedWhileRunning.add(words);
					// As the server refuses a message: by its id.
					ws.send(JSON.stringify({ type: "error", code: "turn_running", message: "persistent-agent activeThread is still running", ...(typeof id === "string" ? { id } : {}) }));
					return;
				}
				if (continueAnswer.next && String(message).includes('"type":"continue"')) {
					const answer = continueAnswer.next;
					continueAnswer.next = undefined;
					if (answer === "drop") { void upstream.close(); void ws.close(); }
					else ws.send(JSON.stringify(answer));
					return;
				}
				if (type === "continue") continueAnswer.passed++;
				upstream.send(message);
			});
			const held: Array<string | Buffer> = [];
			upstream.onMessage((message) => {
				if (gap.holding) { held.push(message); return; }
				ws.send(message);
				if (String(message).includes('"type":"ready"')) continueAnswer.readies++;
				if (gap.armed && String(message).includes('"type":"agent_end"')) {
					gap.armed = false;
					gap.holding = true;
					try { gap.end = JSON.parse(String(message)).event; } catch {}
					gap.letGo = () => { gap.holding = false; while (held.length) ws.send(held.shift()!); };
					gap.letGoThrough = (type) => {
						const at = held.findIndex((frame) => String(frame).includes(`"type":"${type}"`));
						for (const frame of held.splice(0, at + 1)) ws.send(frame);
						return at >= 0;
					};
				}
			});
		});
		// Opens the room in a fresh load of the page: resolves once its connection is ready and the page has drawn what the ready said.
		const open = async () => {
			const readies = continueAnswer.readies;
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.locator(".persistent-agent-card").filter({ hasText: "Failure Room" }).getByRole("link").click();
			await page.locator(':is(button[title="Send"], .voice-talk-btn), .stop-btn').first().waitFor({ timeout: 15000 });
			await waitUntil(() => continueAnswer.readies > readies, "the room's connection is ready");
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		};
		await open();

		const composer = page.locator("textarea").first();
		const errorTexts = () => failureLines(page);
		const causes = () => storedFailureCauses(baseUrl, agentId);
		// The newest answer comes after the newest failure line.
		const answerBelowNewestLine = () => page.evaluate(() => {
			const line = [...document.querySelectorAll(".failure-line")].at(-1);
			const answer = [...document.querySelectorAll(".bubble-row:not(.user)")].filter((row) => row.textContent?.includes("Answer from claude-haiku-5-5.")).at(-1);
			return !!line && !!answer && (line.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
		});
		// The conversation's own bubbles with these words: a message below the answer, held or not sent, is not one.
		const bubbles = (text: string) => page.locator(".bubble-row.user:not(.queued)", { hasText: text }).count();
		const status = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json());
		const settled = () => waitUntil(async () => (await status())?.activeThread?.inFlight === false, "the turn settled", 30000);
		// Leaves the room for Home, and lets the held answer go once the server answers with nobody in the room.
		const stepOut = async () => {
			await openAllRooms(page, baseUrl);
			await waitUntil(async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()) as any[]).find((room) => room.id === agentId)?.answeringDetached === true, "the room answers with nobody in it");
			letGo();
		};
		// Sends, and waits until the message reached the model (a refused one never does).
		const send = async (text: string, reaches = true) => {
			const before = requestUserTexts.length;
			await composer.fill(text);
			await sendFromBox(page);
			if (reaches) await waitUntil(() => requestUserTexts.slice(before).some((texts) => texts.some((typed) => typed.includes(text))), `"${text}" reached the model`);
		};
		// The newest line shows its button in place of where it is; the conversation keeps every word.
		const returnedSaved = `${MODEL_NAME} could not answer this message. ${MESSAGE_NOT_SENT} Try again; if it repeats, choose another model.`;
		const stillBusyReturned = `${MODEL_NAME} is still busy after several tries. ${MESSAGE_NOT_SENT} Try again later.`;
		const retryNotes = () => page.getByText(/Trying again…|Retrying…/).count();
		// Sends a message the model answers, and waits for that answer and the turn's end.
		const ask = async (text: string) => {
			const answers = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
			await send(text);
			await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answers, `"${text}" is answered`);
			await settled();
		};
		// The messages above the box with these words that show as not sent (each marked `data-not-sent`).
		const notSent = (text: string) => page.locator("[data-queued-id][data-not-sent]").evaluateAll((rows, words) => rows.filter((row) => (row.querySelector(".bubble.user.queued")?.textContent ?? "").trim() === words).length, text);
		// A message the room did not take: once, not sent, above the box with Try again; its bubble gone; never put back in the box.
		const notSentOnce = async (text: string, label: string) => {
			await waitUntil(async () => (await notSent(text)) === 1, `${label}: the message shows once, not sent, got ${await notSent(text)}`, 15000);
			assert((await bubbles(text)) === 0, `${label}: its bubble is gone`);
			assert(!(await composer.inputValue()).includes(text), `${label}: its words are never put back in the box, got ${JSON.stringify(await composer.inputValue())}`);
		};
		// Try again on the not-sent message with these words.
		const tryAgainOn = (text: string) => page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".bubble.user.queued", { hasText: text }) }).getByRole("button", { name: "Try again" }).click();
		// Remove on it.
		const removeNotSent = async (text: string) => {
			const row = page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".bubble.user.queued", { hasText: text }) });
			// On the bubble itself, where a person goes: the row's empty left half can lie under the pointer without showing the tools.
			// The notice above the box may still come or go and move it, and the tools show only once the pointer is back on it.
			await waitUntil(async () => {
				await row.locator(".bubble.user.queued").hover();
				return await row.getByRole("button", { name: "Remove" }).click({ timeout: 1000 }).then(() => true, () => false);
			}, `"${text}" is removed`, 10000);
		};

		return {
			page, ctx, composer, agentId, agentDir, agentsRoot, tempRoot, tempHome, repoRoot, port, baseUrl,
			retryWaits, startServer, killServer: () => killSmokeServer(server), stopServer: () => stopSmokeServer(server),
			sendToPage: (frame: string) => pageSocket?.send(frame), gap, continueAnswer, holdAnswers, open, stepOut,
			errorTexts, causes, answerBelowNewestLine, bubbles, status, settled, send, ask, notSent, notSentOnce, tryAgainOn, removeNotSent, retryNotes,
			returnedSaved, stillBusyReturned,
		};
	} catch (error) {
		await closeFailureRoom(error);
		throw error;
	}
}

/** Stops the browser, the endpoint and the server; with an error, prints the server's last output first. */
export async function closeFailureRoom(error?: unknown): Promise<void> {
	if (error) console.error(serverOutput.join("").slice(-6000));
	try { if (browser) await closeBrowser(browser); } catch {}
	browser = undefined;
	try { (endpoint as any).closeAllConnections?.(); } catch {}
	try { endpoint.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
