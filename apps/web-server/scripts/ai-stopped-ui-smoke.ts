// The AI a room is on stops working, in the running app, with a made-up Claude plan, a made-up key and a second AI (nothing
// leaves this computer):
//
// - a plan at its limit: one sentence, when it ends, and one press sends the message by itself then, also from another page. No: taken
//   back, it stays the person's to send, and no other AI is asked before its button is pressed;
// - the other AI answers after its press; once the limit is over the chat offers the way back to its own;
// - a key that was refused: Replace key opens the key's field, and once a good one is saved Settings is gone and the message goes;
// - without internet a plan's room says that and blames no AI, and the message goes once it is back;
// - a message that found no AI stays in sight after a task ran in the room, and the task says when it runs again by itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { claudeCodeStandIn } from "./claude-code-stand-in.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { openAppHome } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("ai stopped ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);

const FIRST_KEY = "sk-ant-api03-synthetic-first", NEXT_KEY = "sk-ant-api03-synthetic-next";
let goodKey = FIRST_KEY;
let limited = true;
/** The page's clock is put forward past each limit, so the next one ends later still. */
let endsInHours = 2;
const claudeSaid: string[] = [];
const service = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const refuse = (status: number, type: string, message: string) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type, message } })); };
		const { model } = JSON.parse(raw || "{}") as { model?: string };
		const onKey = model?.includes("haiku");
		if (onKey && req.headers["x-api-key"] !== goodKey) return refuse(401, "authentication_error", "invalid x-api-key");
		if (!onKey && limited) {
			const ends = new Date(Date.now() + endsInHours * 3600_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).toLowerCase().replace(/\s/g, "");
			return refuse(429, "rate_limit_error", `You've hit your session limit · resets ${ends} (UTC)`);
		}
		// A new key is tried by asking for the list of models: no message.
		if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return void res.end(JSON.stringify({ data: [] })); }
		claudeSaid.push(String(model));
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
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ai-stopped-"));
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
	await must("/api/auth/api-key", { provider: "anthropic-api-key", key: FIRST_KEY });
	await must("/api/persistent-agent-ai-profiles/custom", { providerId: "anthropic-api-key", label: "Claude API key", roomModels: ["claude-haiku-5-5"], learnModel: "claude-haiku-5-5", reviewMemoryModel: "claude-haiku-5-5" }, "PUT");
	const roomOn = async (name: string, provider: string, model: string) => {
		const id = await world.room(name);
		await must(`/api/persistent-agents/${id}/models`, { conversation: { provider, model } }, "PUT");
		return id;
	};
	const rooms = { trip: await roomOn("Lisbon trip", "anthropic", "claude-opus-5-5"), move: await roomOn("House move", "anthropic", "claude-opus-5-5"), garden: await roomOn("Garden", "anthropic-api-key", "claude-haiku-5-5"), choir: await roomOn("Choir", "anthropic", "claude-opus-5-5") };

	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC", locale: "en-GB", serviceWorkers: "block" })).newPage();
	page.on("pageerror", (error) => { throw error; });
	await page.clock.install();
	await openAppHome(page, world.baseUrl);
	const open = async (id: string) => { await page.evaluate((hash) => { window.location.hash = hash; }, `#/room/${id}`); await page.locator(".composer-box textarea").first().waitFor(); };
	const ask = async (id: string, words: string) => {
		await open(id);
		const box = page.locator(".composer-box textarea").first();
		await waitUntil(async () => { await box.fill(words); return await page.locator(".composer-box button[type=submit], .composer-box .send-btn, .composer-box [aria-label=Send]").first().isEnabled().catch(() => true); }, "the room takes a message");
		await box.press("Enter");
	};
	const line = page.locator(".failure-line:not(.is-folded)"), waiting = page.locator(".bubble-queued-caption"), button = (within: Page | typeof line, name: string | RegExp) => within.getByRole("button", { name });
	const answered = (words: string) => page.locator(".messages").getByText(words).first().waitFor({ timeout: 20_000 });

	// A plan at its limit, and the message sent by itself from another page.
	await ask(rooms.trip, "Which train is the calm one?");
	await line.getByText("Claude Opus 5.5 has reached your plan's usage limit.").waitFor({ timeout: 20_000 });
	// The line comes a moment before the page hears that the message is kept, which its way on needs.
	await button(line, /^Send (?:tomorrow )?at /).waitFor({ timeout: 20_000 });
	assert.match(await line.innerText(), /It resets (?:tomorrow )?at \d\d:\d\d\.\n/, "the line says when, and nothing of Settings");
	await button(line, /^Send (?:tomorrow )?at \d\d:\d\d$/).click();
	await waiting.getByText(/^Goes out (?:tomorrow )?at \d\d:\d\d if exxperts is open$/).waitFor();
	await page.evaluate(() => { window.location.hash = "#/rooms"; });
	await page.locator(".composer-box textarea").first().waitFor({ state: "detached" }).catch(() => {});
	limited = false;
	await page.clock.fastForward("02:03:00");
	await waitUntil(() => claudeSaid.length === 1, "the message went out by itself, once the limit had ended");
	await open(rooms.trip);
	await answered("The calm one leaves at 9:32.");
	assert.equal(await waiting.count(), 0, "nothing waits any more");
	assert.deepEqual([claudeSaid.map((model) => model.includes("opus")), world.asked.length], [[true], 0], "and only its own AI answered");
	row("a message waits for the plan's limit to end and goes by itself, from another page too");

	// No: taken back it stays. Then the other AI, by its press only, and the way back.
	limited = true;
	endsInHours = 4;
	await ask(rooms.move, "Which van is big enough?");
	await button(line, /^Send (?:at|tomorrow)/).click();
	await button(line, "Don't send it by itself").click();
	await waiting.getByText("Not sent").waitFor();
	limited = false;
	await page.clock.fastForward("02:03:00");
	await page.waitForTimeout(1_000);
	assert.deepEqual([claudeSaid.length, world.asked.length, await waiting.count()], [1, 0, 1], "a message taken back is not sent, by any AI");
	limited = true;
	endsInHours = 6;
	await waiting.getByRole("button", { name: "Try again" }).click();
	const other = button(line, /^Use .+ for now$/);
	await other.waitFor({ timeout: 20_000 });
	await line.getByText(/runs on a key, which can cost money\./).waitFor();
	await other.click();
	await waitUntil(() => claudeSaid.length === 2, "the other AI is asked once it is chosen");
	assert.match(claudeSaid[1]!, /haiku/, "the one its button named");
	await answered("The calm one leaves at 9:32.");
	const back = page.locator(".back-to-own-ai");
	assert.equal(await back.count(), 0, "no way back is offered while the limit lasts");
	limited = false;
	await page.clock.fastForward("02:03:00");
	await back.getByText("Claude Opus 5.5 can answer again.").waitFor({ timeout: 10_000 });
	await back.getByRole("button", { name: "Go back to Claude Opus 5.5" }).click();
	await waitUntil(async () => (await back.count()) === 0, "the offer goes once taken");
	await ask(rooms.move, "And the smaller one?");
	await waitUntil(() => claudeSaid.length === 3, "the chat goes on");
	assert.match(claudeSaid[2]!, /opus/, "on its own AI again");
	row("another AI answers only after its press, and the chat finds back to its own");

	// A refused key: one press to the field, and the message goes once a good key is there.
	goodKey = NEXT_KEY;
	await ask(rooms.garden, "When do I plant garlic?");
	const notice = page.locator(".workbench:not(.room-frame) .room-model-notice");
	await notice.getByText("Anthropic did not accept the saved key.").waitFor({ timeout: 20_000 });
	await button(notice as typeof line, "Replace key").click();
	const field = page.locator(".ai-profile-key-form input").first();
	await field.fill(NEXT_KEY);
	await field.press("Enter");
	// The room's notes may be taken right behind it, with the same key.
	await waitUntil(() => claudeSaid.length >= 4, "the message goes with the new key").catch(async (error: Error) => { throw new Error(`${error.message}; ${claudeSaid.length} so far, the page says: ${(await page.locator("body").innerText()).slice(-1_500)}`); });
	await answered("The calm one leaves at 9:32.");
	assert.deepEqual([await field.count(), await notice.count(), await waiting.count()], [0, 0, 0], "Settings, the notice and the waiting message are gone");
	row("Replace key opens the field, and the message goes once the key is good");

	// No internet on a plan: Claude Code's own words for it blame nobody but the connection, and the message goes once it is back.
	claudeCode.set({ endpoint: "http://127.0.0.1:9" });
	await page.evaluate('Object.defineProperty(navigator, "onLine", { get: () => window.backOnline === true, configurable: true }); 1');
	await ask(rooms.trip, "And the way home?");
	await line.getByText("This computer is offline.").waitFor({ timeout: 20_000 });
	assert.doesNotMatch(await line.innerText(), /could not answer|another model|Use /, "no AI is blamed, and none is offered: it is as far away");
	await button(line, "Send once I'm online").click();
	await waiting.getByText("Goes out once you're back online").waitFor();
	claudeCode.set({ endpoint });
	await page.evaluate('window.backOnline = true; window.dispatchEvent(new Event("online")); 1');
	await waitUntil(() => claudeSaid.length === 5, "the message goes once the internet is back");
	await waitUntil(async () => (await waiting.count()) === 0, "and waits no more");
	row("without internet a plan's room says so, and the message goes once it is back");

	// A first message without an AI, then a task in the same room.
	limited = true;
	endsInHours = 8;
	await ask(rooms.choir, "Which song comes first?");
	await waiting.getByText("Not sent").waitFor({ timeout: 20_000 });
	await page.evaluate(() => { window.location.hash = "#/rooms"; });
	await page.waitForTimeout(500);
	await must(`/api/persistent-agents/${rooms.choir}/schedules`, { name: "Night check", type: "once", schedule: new Date(Date.now() + 1_500).toISOString(), prompt: "Look for sheet music.", timeZone: "UTC" });
	await page.waitForTimeout(1_600);
	const runs = async () => { await world.json("/api/scheduled-tasks"); return (await world.json(`/api/persistent-agents/${rooms.choir}/background-runs`)).body?.runs ?? []; };
	await waitUntil(async () => (await runs())[0]?.status === "failed", "the task ran and met the limit", 40_000);
	await page.goto(`${world.baseUrl}/#/scheduled`);
	const task = page.locator(".task-row").filter({ hasText: "Night check" });
	await task.getByText(/reached your plan's usage limit\. Runs again by itself (?:at|tomorrow at) \d\d:\d\d\./).waitFor({ timeout: 20_000 });
	assert.doesNotMatch(await task.innerText(), /Settings/, "Scheduled sends nobody to Settings");
	await open(rooms.choir);
	await page.locator(".bubble.user.queued").getByText("Which song comes first?").waitFor({ timeout: 20_000 });
	row("a message that found no AI stays in sight after a task, and the task says when it runs again");
	console.log("ai stopped ui smoke passed");
} finally {
	await browser.close();
	await world.close();
	service.closeAllConnections();
	service.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
