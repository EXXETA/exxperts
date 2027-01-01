// How a chat turn ends when the model brings no answer, in the browser. One
// synthetic Anthropic endpoint answers a room on a Claude API key, scripted by
// the newest user message:
//
// - a spent quota is not retried by the runtime: one call, then the usage-limit line;
// - an HTML page sent with status 200 (a company proxy's sign-in page) is an
//   empty answer: asked for once more, then its own line, and no usage row;
// - an answer empty only the first time is asked for once more without a word:
//   the page never shows a line or a note, before or after the room opens again;
// - a turn that ran a tool and then failed is not asked again on its own: its
//   line says the message is still above, and Try again has the model go on
//   from the tool's result, the message and the tool's call once each,
//   leaving the box as it is;
// - a daily quota spent after a tool, in words the runtime would ask again,
//   ends the turn failed, and the spent model is not asked for the answer;
// - a conversation too long for the model ends in one line: with nothing
//   earlier to summarize, no summary is asked for and the overflow line stays,
//   naming the model, then where the message is, then the way on; in a
//   room with nothing in memory yet it names the message, not memory;
//   with earlier turns, one summary is asked for, and in a desktop room (one chat, where the room's own
//   shortening takes the runtime's cut) a message still too long after it ends in the model's own line.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { MESSAGE_NOT_SENT } from "../../web-ui/src/turn-failure-line.js";
import { failureLines, linesSince, markLines, storedFailureCauses } from "./smoke-failure-lines.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { LEARN_TASK } from "./smoke-learn-model.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { openAppHome } from "./smoke-open-app.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room turn outcomes smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-turn-outcomes-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const KEY_PROVIDER = "anthropic-api-key";
const ON_KEY = { provider: KEY_PROVIDER, model: "claude-haiku-5-5" };
const MODEL_NAME = "Claude Haiku 5.5";

/** The newest user words, skipping a message that only carries tool results, and whether the request answers a tool. */
function lastUserWords(body: any): { words: string; afterTool: boolean } {
	const messages = Array.isArray(body?.messages) ? body.messages : [];
	const textOf = (message: any) => typeof message?.content === "string" ? message.content : Array.isArray(message?.content) ? message.content.map((part: any) => (part?.type === "text" ? String(part.text ?? "") : "")).join("") : "";
	const last = messages.at(-1);
	const afterTool = Array.isArray(last?.content) && last.content.some((part: any) => part?.type === "tool_result");
	const words = [...messages].reverse().find((message: any) => message?.role === "user" && textOf(message).trim());
	return { words: words ? textOf(words) : "", afterTool };
}

const calls: string[] = [];
// The learns' calls (a desktop room starts with Memory on): each one's whole body, to see what it read.
const learnBodies: string[] = [];
// Each request's shape: whether it answers a tool, how often it carries each user text, and how many tool calls it holds.
const requests: { afterTool: boolean; userTexts: string[]; toolCalls: number }[] = [];
// While a scene says so, the summary call is refused for a rate limit.
let summaryBusy = false;
// Once a scene's daily quota is spent, every call is refused for it until the scene ends.
let dailyQuotaSpent = false;

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const { words, afterTool } = lastUserWords(body);
		calls.push(words);
		if (raw.includes(LEARN_TASK)) learnBodies.push(raw);
		const messages: any[] = Array.isArray(body?.messages) ? body.messages : [];
		requests.push({
			afterTool,
			userTexts: messages.filter((message) => message?.role === "user").map((message) => (typeof message.content === "string" ? message.content : Array.isArray(message.content) ? message.content.map((part: any) => (part?.type === "text" ? String(part.text ?? "") : "")).join("") : "")).filter((text) => text.trim()),
			toolCalls: messages.flatMap((message) => (Array.isArray(message?.content) ? message.content : [])).filter((part: any) => part?.type === "tool_use").length,
		});
		// A summary request quotes the earlier messages; it is answered as a summary, never scripted by them. So is a turn prefix's summary.
		const asked = /<conversation>|^# Conversation\b/i.test(words) ? "" : words;
		const json = (status: number, payload: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(payload)); };
		if (summaryBusy && !asked) return json(429, { type: "error", error: { type: "rate_limit_error", message: "Number of request tokens has exceeded your per-minute rate limit." } });
		// Google's per-minute limit, once: no wait named, and the next try gets through.
		if (/per-minute quota/i.test(asked) && calls.filter((call) => /per-minute quota/i.test(call)).length === 1) return json(429, { error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED" } });
		if (/spent quota/i.test(asked)) return json(429, { error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" } });
		if (/empty page/i.test(asked) || (/nothing at first/i.test(asked) && calls.filter((call) => /nothing at first/i.test(call)).length === 1)) { res.writeHead(200, { "content-type": "text/html" }); res.end("<html><head><title>Sign in</title></head><body>Sign in to continue</body></html>"); return; }
		if (/too long/i.test(asked) && !(/^Too long once/.test(asked) && calls.filter((words) => words.startsWith("Too long once")).length > 1)) return json(400, { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 210000 tokens > 200000 maximum" } });
		// A daily quota spent after a tool: a 429 the runtime would ask again, in words that say the quota is spent.
		if ((/daily quota/i.test(asked) && afterTool) || dailyQuotaSpent) { dailyQuotaSpent = true; return json(429, { error: { code: 429, message: "Resource has been exhausted: you have used the daily free allocation for this model (check quota).", status: "RESOURCE_EXHAUSTED" } }); }
		if (/use a tool/i.test(asked) && afterTool) return json(400, { type: "error", error: { type: "invalid_request_error", message: "messages.3.content: text content blocks must be non-empty" } });
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: "msg_smoke", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		if (/use a tool/i.test(asked)) {
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_smoke", name: "no_such_tool", input: {} } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } });
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 10 } });
		} else {
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "A short summary." } });
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		}
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [KEY_PROVIDER]: { baseUrl: endpointUrl } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [KEY_PROVIDER]: { type: "api_key", key: "synthetic-anthropic-key" } }, null, 2), { mode: 0o600 });
	// Short waits between the runtime's own retries, and no SDK retries under them, so each runtime attempt is one request.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } }, compaction: { keepRecentTokens: 5 } }, null, 2), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Outcome Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	const approved = await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/custom`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId: KEY_PROVIDER, label: "Claude API key", roomModels: [ON_KEY.model], learnModel: ON_KEY.model }) });
	assert(approved.ok, `the key's models are approved, got ${approved.status} ${await approved.text()}`);
	const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: ON_KEY }) });
	assert(picked.ok, `the room picks the key's model, got ${picked.status} ${await picked.text()}`);

	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Outcome Room" }).getByRole("link").first().click();

		const errorTexts = () => failureLines(page);
		// The server ends a turn before it hands its failed message back to the box, and in a one-chat room the step back
		// takes longer: a row that expects the message below waits for its newest line to say so.
		const handedBack = () => waitUntil(async () => ((await errorTexts()).at(-1) ?? "").includes(MESSAGE_NOT_SENT), "the failed message is handed back", 10000).catch(() => {});
		const newest = page.locator(".failure-line:not(.is-folded)");
		const composer = page.locator("textarea").first();
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		const settled = () => waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json())?.activeThread?.inFlight === false, "the turn settled", 30000);
		// Sent means it reached the endpoint: a failed message shows below, not sent, afterwards.
		const send = async (text: string) => {
			const seen = calls.filter((words) => words.includes(text)).length;
			await composer.fill(text);
			await sendFromBox(page);
			await waitUntil(() => calls.filter((words) => words.includes(text)).length > seen, `"${text}" was sent`, 15000);
		};
		const callsFor = (pattern: RegExp) => calls.filter((words) => pattern.test(words)).length;
		// The page's newest failure line is the stored chat's newest, and the room opened again shows the same: never a held
		// message's line again, said already in a part of the chat that closed.
		const storedAsShown = async (what: string) => {
			const shownCause = async () => (await page.locator(".failure-line .failure-cause").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim()).at(-1);
			const stored = () => storedFailureCauses(baseUrl, agentId);
			const shown = await shownCause();
			await waitUntil(async () => (await stored()).at(-1) === shown, what, 10000).catch(() => {});
			const before = await stored();
			assert(before.at(-1) === shown, `${what}: the stored chat's newest line is the one the page shows, got stored ${JSON.stringify(before)} and shown ${JSON.stringify(shown)}`);
			await page.reload();
			await page.waitForLoadState("networkidle");
			const card = page.locator(".persistent-agent-card").filter({ hasText: "Outcome Room" }).getByRole("link").first();
			if (await card.count()) await card.click();
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
			await waitUntil(async () => (await shownCause()) === shown, what, 10000).catch(() => {});
			assert((await shownCause()) === shown && JSON.stringify(await stored()) === JSON.stringify(before), `${what}: the room opened again shows the same newest line and stores no more, got ${JSON.stringify(await shownCause())}, stored ${JSON.stringify(await stored())}, before ${JSON.stringify(before)}`);
		};
		// A failed message no answer began is held for its sender: once below, not sent, never in the box; its line says so.
		const notSentOnce = async (text: string) => waitUntil(async () => (await page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".bubble.user.queued", { hasText: text }) }).count()) === 1 && (await page.locator(".bubble-row.user:not(.queued)", { hasText: text }).count()) === 0 && (await composer.inputValue()) === "", `"${text}" shows once below, not sent, its bubble gone and the box empty, got box ${JSON.stringify(await composer.inputValue())}`, 15000);
		// Once the server has settled the turn, the page shows its end: Stop gives way to Send.
		const pageTurnEnded = () => waitUntil(async () => (await page.locator(".stop-btn").count()) === 0 && (await page.locator(':is(button[title="Send"], .voice-talk-btn)').count()) > 0, "the page shows the turn ended", 15000);

		// Too long in a fresh conversation: nothing earlier to summarize, so no summary call, and the overflow line is the turn's one line.
		await markLines(page);
		await send("Too long already, sorry.");
		await waitUntil(async () => (await linesSince(page)).length > 0, "the fresh overflow shows a line", 30000);
		await settled();
		await pageTurnEnded();
		await handedBack();
		const freshLines = (await linesSince(page));
		assert(freshLines.length === 1 && freshLines[0] === `${MODEL_NAME} can't read this conversation at once. ${MESSAGE_NOT_SENT} Continue on a model that can read more at once.`, `one overflow line for the fresh turn in a room with nothing in memory: the model and the conversation, then the way on, got ${JSON.stringify(freshLines)}`);
		assert((await newest.locator(".failure-actions .rs-btn").allInnerTexts()).join("|") === "Choose another model", `with nothing in memory yet, the overflow line offers another model and no Review, got ${JSON.stringify(await newest.locator(".failure-actions .rs-btn").allInnerTexts())}`);
		await notSentOnce("Too long already, sorry.");
		assert(callsFor(/<conversation>/i) === 0, `no summary is asked for when nothing precedes the message, got ${callsFor(/<conversation>/i)}`);
		console.log("  ok  a fresh conversation too long for the model asks for no summary and ends in one line");

		// A spent quota: one call, no runtime retries.
		await markLines(page);
		await send("A spent quota, sorry.");
		await waitUntil(async () => (await linesSince(page)).length > 0, "the spent quota shows a line");
		await settled();
		await pageTurnEnded();
		await handedBack();
		assert(callsFor(/spent quota/i) === 1, `a spent quota is asked once, got ${callsFor(/spent quota/i)} calls`);
		assert((await errorTexts()).at(-1) === `${MODEL_NAME} has reached its usage limit or run out of credit. ${MESSAGE_NOT_SENT}`, `the usage-limit line stays, got ${JSON.stringify((await errorTexts()).at(-1))}`);
		assert((await page.getByText(/Trying again…|Retrying…/).count()) === 0, "no retry note is left");
		console.log("  ok  a spent quota is asked once, then the usage-limit line");

		// A per-minute limit that says "quota" and names no wait: the runtime asks again, and the answer comes.
		await markLines(page);
		await send("A per-minute quota, please.");
		// The assert below says what happened when the second call never comes.
		await waitUntil(() => callsFor(/per-minute quota/i) >= 2, "the per-minute quota is asked again", 30000).catch(() => {});
		await settled();
		await pageTurnEnded();
		assert(callsFor(/per-minute quota/i) >= 2, `a per-minute quota is asked again, got ${callsFor(/per-minute quota/i)} calls and the line ${JSON.stringify((await errorTexts()).at(-1))}`);
		assert((await linesSince(page)).length === 0, `no failure line after the retry got through, got ${JSON.stringify((await linesSince(page)))}`);
		console.log("  ok  a per-minute limit that says quota is asked again, and answers");

		// An HTML page with status 200: an empty answer, its own line, and no usage row.
		const usageFile = path.join(tempHome, ".exxperts", "app", "usage.jsonl");
		const usageRows = () => (fs.existsSync(usageFile) ? fs.readFileSync(usageFile, "utf8").split("\n").filter(Boolean).length : 0);
		const rowsBefore = usageRows();
		await markLines(page);
		await send("An empty page, please.");
		await waitUntil(async () => (await linesSince(page)).length > 0, "the empty answer shows a line");
		await settled();
		await handedBack();
		assert((await errorTexts()).at(-1) === `${MODEL_NAME} sent back an empty answer. ${MESSAGE_NOT_SENT} Try again; if it repeats, choose another model.`, `an empty answer says so, got ${JSON.stringify((await errorTexts()).at(-1))}`);
		await notSentOnce("An empty page, please.");
		// A message handed back got no answer: no learn starts at its turn's end, and no learn reads it.
		assert(!learnBodies.some((body) => body.includes("An empty page, please.")), "no learn reads a message handed back to the box");
		assert(usageRows() === rowsBefore, `an empty answer writes no usage row, got ${usageRows() - rowsBefore} new`);
		assert(callsFor(/empty page/i) === 2, `an empty answer is asked for once more and no more, got ${callsFor(/empty page/i)} calls`);
		console.log("  ok  an HTML page sent as an answer is asked for once more, then reads as an empty answer, with no usage row");

		// Empty only the first time: the second answer takes its place, and nothing was ever said about the first.
		await markLines(page);
		await page.evaluate(() => {
			// Counted over the whole page, as the chat may be drawn anew with the lines of earlier answers in it.
			const said = /empty answer|trying again|try again/gi;
			const before = document.body.textContent?.match(said)?.length ?? 0;
			(window as any).saidMeanwhile = 0;
			new MutationObserver(() => { (window as any).saidMeanwhile = Math.max((window as any).saidMeanwhile, (document.body.textContent?.match(said)?.length ?? 0) - before); }).observe(document.body, { childList: true, subtree: true, characterData: true });
		});
		await send("Nothing at first, please.");
		await waitUntil(async () => (await page.locator(".messages .assistant-markdown").last().innerText()).includes("A short summary."), "the second answer shows", 15000);
		await settled();
		await pageTurnEnded();
		const meanwhile = await page.evaluate(() => (window as any).saidMeanwhile as number);
		assert(callsFor(/nothing at first/i) === 2, `it is asked twice, got ${callsFor(/nothing at first/i)} calls`);
		assert(meanwhile === 0 && (await linesSince(page)).length === 0, `nothing is said about the empty one, got ${meanwhile} lines`);
		assert(usageRows() === rowsBefore + 1, `only the answer that came is counted, got ${usageRows() - rowsBefore} new rows`);
		console.log("  ok  an answer empty only the first time is asked for once more without a word");

		// A tool, then a failure: the room does not ask the failing model again on its own.
		await markLines(page);
		await send("Use a tool, then fail.");
		await waitUntil(async () => (await linesSince(page)).length > 0, "the failed tool turn shows a line");
		await settled();
		await pageTurnEnded();
		assert(callsFor(/INTERNAL_TOOL_SUMMARY_REQUEST/) === 0, `no summary request after a failed tool turn, got ${callsFor(/INTERNAL_TOOL_SUMMARY_REQUEST/)}`);
		assert((await linesSince(page)).length === 1, `one line for the failed tool turn, got ${JSON.stringify((await linesSince(page)))}`);
		// The message was not handed back: it stays above, and the line says so, as when something was typed meanwhile.
		assert((await errorTexts()).at(-1) === `${MODEL_NAME} could not answer this message. Your message is still above. Try again; if it repeats, choose another model.`, `the failed tool turn's line says the message is still above, got ${JSON.stringify((await errorTexts()).at(-1))}`);
		// Try again has the model go on from the tool's result: the message reaches it once, the tool is not asked for again, and the box is left as it is.
		await composer.fill("A draft written meanwhile.");
		const toolRequestsBefore = requests.length;
		await newest.getByRole("button", { name: "Try again" }).click();
		await waitUntil(() => requests.length > toolRequestsBefore, "Try again asks the model again");
		await settled();
		const askedAgain = requests.slice(toolRequestsBefore);
		const once = askedAgain.every((request) => request.afterTool && request.toolCalls === 1 && request.userTexts.filter((text) => text === "Use a tool, then fail.").length === 1);
		assert(once, `Try again goes on from the tool's result, with the message and the tool's call once each, got ${JSON.stringify(askedAgain)}`);
		assert((await page.locator(".bubble-row.user", { hasText: "Use a tool, then fail." }).count()) === 1, "the message is not shown twice");
		assert((await composer.inputValue()) === "A draft written meanwhile.", `Try again leaves the box as it is, got ${JSON.stringify(await composer.inputValue())}`);
		console.log("  ok  a turn that ran a tool and then failed is not asked again; its message is still above, and Try again goes on from the tool's result, never asking for it twice");

		// A tool, then a spent daily quota: the turn ends failed, and the spent model is not asked for the missing answer.
		await markLines(page);
		await send("Use a tool, then a daily quota.");
		await waitUntil(async () => (await linesSince(page)).length > 0, "the daily quota after a tool shows a line");
		await settled();
		await pageTurnEnded();
		dailyQuotaSpent = false;
		assert(callsFor(/INTERNAL_TOOL_SUMMARY_REQUEST/) === 0, `the spent model is not asked for the missing answer, got ${callsFor(/INTERNAL_TOOL_SUMMARY_REQUEST/)} requests and the lines ${JSON.stringify((await linesSince(page)))}`);
		assert((await linesSince(page)).length === 1 && (await errorTexts()).at(-1)!.startsWith(`${MODEL_NAME} has reached its usage limit`), `one usage-limit line for the turn, got ${JSON.stringify((await linesSince(page)))}`);
		console.log("  ok  a daily quota spent after a tool ends the turn failed, and the spent model is not asked again");

		// Too long after earlier turns, and the summary call refused for a rate limit: asked for once, the app shortens the chat
		// itself (summary-writers.ts), and the message is asked again and answered.
		// The AI answers first: one at its limit, as the day's quota left it, isn't asked for a summary.
		await send("An ordinary question between.");
		await waitUntil(() => callsFor(/^An ordinary question between/) === 1, "the question between is asked");
		await settled();
		await pageTurnEnded();
		// The two lines above are kept first, as anybody's are who types: a part of the chat closed before that lacks them.
		await waitUntil(async () => (await storedFailureCauses(baseUrl, agentId)).at(-1)?.startsWith(`${MODEL_NAME} has reached its usage limit`) === true, "the daily quota's line is kept");
		await markLines(page);
		summaryBusy = true;
		const summariesBefore = callsFor(/<conversation>/i);
		await send("Too long once, and the summary is busy.");
		await waitUntil(() => callsFor(/^Too long once/) >= 2, "the message is asked again after the shortening", 30000);
		await settled();
		await pageTurnEnded();
		summaryBusy = false;
		assert(callsFor(/<conversation>/i) - summariesBefore === 1, `the busy summary is asked for once, got ${callsFor(/<conversation>/i) - summariesBefore}`);
		assert((await linesSince(page)).length === 0 && (await composer.inputValue()) === "", `the message is answered, with no line and nothing handed back, got ${JSON.stringify(await linesSince(page))}`);
		// The first attempt's line, folded, would say "Not answered" beside the answer.
		const answeredTurn = page.locator(".transcript-turn").filter({ hasText: "Too long once, and the summary is busy." });
		await answeredTurn.getByText("A short summary.").waitFor();
		assert(await answeredTurn.locator(".failure-line").count() === 0, "a message answered after the shortening keeps no line of its first attempt");
		console.log("  ok  a summary call refused for a rate limit is asked for once: the app shortens the chat, and the message is answered");

		// Too long after earlier turns: one summary is asked for, and the message is asked again past the turn's end. When that
		// try is too long as well, the turn's line, the model's own or the room's could-not-shorten one, gives way to the room's
		// could-not-shorten one: the turn ends in that one line, stored as shown.
		await markLines(page);
		const summariesBeforeTooLong = callsFor(/<conversation>/i);
		await send("This conversation is too long, sorry.");
		// A usual failure row: the cause, then where the message is, then the rest; the button takes the place of where its way on is.
		const overWindow = `${MODEL_NAME} can't read this conversation at once. Your message is still above. Continue on a model that can read more at once.`;
		const couldNotShorten = `The room couldn't shorten this chat enough for ${MODEL_NAME}, and no model here reads more at once, so this chat can't go on. Your message is still above.`;
		const honest = (line: string | undefined) => line === overWindow || line === couldNotShorten;
		await waitUntil(async () => (await linesSince(page)).some(honest), `the overflow line shows, got ${JSON.stringify((await linesSince(page)))}`, 30000);
		await settled();
		await pageTurnEnded();
		const overflowLines = (await linesSince(page));
		assert(overflowLines.length === 1 && honest(overflowLines[0]), `one line for the turn, its own words, got ${JSON.stringify(overflowLines)}`);
		const wayOn = overflowLines[0] === overWindow ? "Choose another model" : "";
		assert((await newest.locator(".failure-actions .rs-btn").allInnerTexts()).join("|") === wayOn, `the line offers ${JSON.stringify(wayOn)}, got ${JSON.stringify(await newest.locator(".failure-actions .rs-btn").allInnerTexts())}`);
		assert(callsFor(/<conversation>/i) - summariesBeforeTooLong === 1, `one summary is asked for, got ${callsFor(/<conversation>/i) - summariesBeforeTooLong}`);
		// The runtime asks it again once the conversation is shorter, past the turn's end: it stays above, not back in the box.
		await waitUntil(() => callsFor(/^This conversation is too long/) >= 2, "the runtime asks the message again after the shortening", 30000);
		assert((await composer.inputValue()) === "" && callsFor(/^This conversation is too long/) === 2, `the message stays for the runtime's second try, got box ${JSON.stringify(await composer.inputValue())} and ${callsFor(/^This conversation is too long/)} tries`);
		// That try is too long as well: the turn's one line is the room's, with no way on, and the stored chat holds it alone.
		await waitUntil(async () => JSON.stringify((await linesSince(page))) === JSON.stringify([couldNotShorten]), `the turn ends in the room's one line, got ${JSON.stringify((await linesSince(page)))}`, 30000);
		await settled();
		assert((await newest.locator(".failure-actions .rs-btn").count()) === 0, `the room's line offers no way on, got ${JSON.stringify(await newest.locator(".failure-actions .rs-btn").allInnerTexts())}`);
		await storedAsShown("after the room's line ended the too-long turn");
		console.log("  ok  a conversation too long for the model ends in one line, the room's own words, stored as shown");
		// Whatever learned later in the chat, none of it read the message handed back.
		assert(!learnBodies.some((body) => body.includes("An empty page, please.")), "no learn ever read the message handed back to the box");
	} finally {
		await browser.close();
	}
	console.log("room-turn-outcomes smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	console.error("calls:", JSON.stringify(calls.map((words) => words.slice(0, 80))));
	throw error;
} finally {
	try { (endpoint as any).closeAllConnections?.(); } catch {}
	try { endpoint.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
