/**
 * A Claude plan or key that leaves out the model a new setup starts with: a company's admin hasn't switched it on, or
 * nothing may be kept there and the model needs it for a while. The first message says so in one sentence and one press
 * goes on with the model before it. No account: a stand-in for Claude Code and for Anthropic's API.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { claudeCodeStandIn } from "./claude-code-stand-in.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { openAppHome } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("model left out ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);

const LEFT_OUT = "claude-opus-5-6", KEY = "sk-ant-api03-synthetic";
/** How Anthropic and Claude Code say it, by the pages of each. */
const REFUSALS: Array<[status: number, type: string, message: string]> = [
	[400, "invalid_request_error", "In order to access this model, your organization or workspace must have data retention enabled."],
	[403, "permission_error", "Model claude-opus-5-6 is restricted by your organization's settings."],
	[404, "not_found_error", "There's an issue with the selected model (claude-opus-5-6). It may not exist or you may not have access to it. Run --model to pick a different model."],
	[404, "not_found_error", "model: claude-opus-5-6"],
];
let refusal = REFUSALS[0]!;
const answeredBy: string[] = [];
const service = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ type: "model", id: "claude-opus-5-5" }], has_more: false })); }
		const model = String((JSON.parse(raw || "{}") as { model?: string }).model);
		if (model.includes("opus-5-6")) { res.writeHead(refusal[0], { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: refusal[1], message: refusal[2] } })); }
		answeredBy.push(model);
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: "m", type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "The calm one leaves at 9:32." } });
		send("content_block_stop", { index: 0 });
		send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		send("message_stop", {});
		res.end();
	});
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-model-left-out-"));
const claudeCode = claudeCodeStandIn(temp, { endpoint });
const world = await openPhoneWorld({ env: { EXXPERTS_CLAUDE_CODE: claudeCode.file, TZ: "UTC" } });
const browser = await chromium.launch();
try {
	const agentDir = path.join(world.home, ".exxperts", "agent"), models = path.join(agentDir, "models.json");
	const saved = JSON.parse(fs.readFileSync(models, "utf8"));
	saved.providers["anthropic-api-key"] = { baseUrl: endpoint };
	fs.writeFileSync(models, JSON.stringify(saved));
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { baseDelayMs: 50, provider: { maxRetries: 0 } } }));
	await world.restart();
	const must = async (pathname: string, json: unknown, method = "POST") => {
		const answer = await world.json(pathname, { method, json });
		assert(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(answer.body)}`);
		return answer.body;
	};
	await must("/api/auth/login", { provider: "anthropic" });
	await must("/api/auth/api-key", { provider: "anthropic-api-key", key: KEY });
	await must("/api/persistent-agent-ai-profiles/custom", { providerId: "anthropic-api-key", label: "Claude API key", roomModels: [LEFT_OUT, "claude-haiku-5-5", "claude-opus-5-5"], learnModel: "claude-haiku-5-5", reviewMemoryModel: LEFT_OUT }, "PUT");
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC", locale: "en-GB", serviceWorkers: "block" })).newPage();
	page.on("pageerror", (error) => { throw error; });
	await openAppHome(page, world.baseUrl);
	for (const [at, provider] of ["anthropic", "anthropic", "anthropic", "anthropic-api-key"].entries()) {
		refusal = REFUSALS[at]!;
		const id = await world.room(`Trip ${at + 1}`);
		// The first room's is the default too, as in a new setup.
		if (at === 0) await must("/api/ai/defaults", { conversation: { provider, model: LEFT_OUT }, memory: { provider, model: LEFT_OUT } }, "PUT");
		await must(`/api/persistent-agents/${id}/models`, { conversation: { provider, model: LEFT_OUT } }, "PUT");
		await page.evaluate((hash) => { window.location.hash = hash; }, `#/room/${id}`);
		const box = page.locator(".composer-box textarea").first();
		await box.waitFor();
		await waitUntil(async () => { await box.fill("Which train is the calm one?"); return await page.locator(".composer-box button[type=submit], .composer-box .send-btn, .composer-box [aria-label=Send]").first().isEnabled().catch(() => true); }, "the room takes a message");
		await box.press("Enter");
		const says = page.locator(".failure-line:not(.is-folded), .room-model-notice").first();
		await says.waitFor({ timeout: 20_000 }).catch(async (error: unknown) => { if (process.env.MODEL_SHOTS) await page.screenshot({ path: path.join(process.env.MODEL_SHOTS, "failed.png") }); throw error; });
		const other = says.getByRole("button", { name: /^Use .*Opus 5\.5/ });
		await other.waitFor({ timeout: 10_000 }).catch(async () => assert.fail(`${refusal[2]}\n→ ${await says.innerText()}`));
		const words = await says.innerText();
		console.log(`  ${JSON.stringify(words)}`);
		assert.match(words, /Opus 5\.6 (?:isn't available on your (?:Claude|Anthropic) account|on Claude API key, is no longer offered)/, "the room says what is wrong, in one sentence");
		if (process.env.MODEL_SHOTS) await page.screenshot({ path: path.join(process.env.MODEL_SHOTS, `left-out-${at + 1}.png`) });
		const before = answeredBy.length;
		await other.click();
		await page.locator(".messages").getByText("The calm one leaves at 9:32.").first().waitFor({ timeout: 20_000 });
		assert.match(answeredBy[before] ?? "", /opus-5-5/, "the one its button named answers the same message");
		if (at === 0) await waitUntil(async () => { const { defaults } = await must("/api/ai/defaults", undefined, "GET") as any; return [defaults.conversation, defaults.memory].every((each) => each.effective?.model === "claude-opus-5-5"); }, "the next new room starts with it too");
		row(`${provider}: “${refusal[2].slice(0, 60)}…” is one sentence and one press`);
	}
	console.log("model left out ui smoke passed");
} finally {
	await browser.close();
	await world.close();
	service.closeAllConnections();
	service.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
