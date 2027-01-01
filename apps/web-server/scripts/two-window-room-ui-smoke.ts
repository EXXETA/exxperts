// Two windows on one room, in the browser: once one window moves the room to
// a new conversation, the other never shows the engine's refusal. A message
// sent there shows once below, not sent, with a plain line and Reload, never
// back in the box, the same when a third window moves it on; Reload joins the room's
// new conversation (it does not retire it under the window that shows it),
// where the message still shows not sent and its Try again sends it. Words
// cleared from the box stay cleared when Reload opens the room's next conversation.
// A window on All rooms whose room list has not come yet opens the room its address
// is set to, while another window holds the room, unless a Back came first.
// A window loaded on a room's address with What's new due shows it over the room once the room is open.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("two window room ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-two-window-ui-"));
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
const requests: Array<{ model: string }> = [];

function sse(res: http.ServerResponse, event: string | null, payload: unknown): void {
	res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(payload)}\n\n`);
}

// Two synthetic providers: one speaks the Anthropic stream, one the OpenAI one.
const providers = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		requests.push({ model: String(body.model) });
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const text = `Answer from ${body.model}.`;
		if (String(req.url ?? "").includes("/messages")) {
			sse(res, "message_start", { type: "message_start", message: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
			sse(res, "message_stop", { type: "message_stop" });
			res.end();
			return;
		}
		const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		sse(res, null, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] });
		sse(res, null, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
const MOVED = "This room went on in another window. Reload to continue there.";

try {
	await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
	const providerPort = (providers.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] },
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Two Window Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(agentId, { conversation: CLAUDE });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	// When the room's lock was last taken: a window whose connection is ready holds it.
	const lockTakenAt = async () => Number(((await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()) as Array<{ id: string; activeLock?: { acquiredAt?: number } | null }>).find((room) => room.id === agentId)?.activeLock?.acquiredAt ?? 0);
	const lockTakenSince = (before: number, label: string) => waitUntil(async () => (await lockTakenAt()) > before, label);
	const activeThread = async () => String(((await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json()) as { runtime?: { activeThreadId?: string } }).runtime?.activeThreadId ?? "");
	// Another window starts the room's next conversation, as a page's save of a fresh one does.
	const moveRoomOn = async (label: string): Promise<string> => {
		const before = await activeThread();
		const next = `moved_${Date.now().toString(36)}`;
		const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${next}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "launcher", items: [] }) });
		assert(saved.ok, `another window's fresh conversation is saved, got ${saved.status}`);
		await waitUntil(async () => { const now = await activeThread(); return now === next && now !== before; }, label);
		return next;
	};

	// A window's own last save of what it shows, some 500 ms after its chat last changed ("unknown"), with the finished
	// answer in it. It makes that conversation the room's open one, so the room moves on only after it; the server lands
	// the answer on disk by itself, so the words there don't say it is done. Ask for it before the act it follows.
	const lastSaveOf = (page: Page, words: string) => page.waitForResponse((response) => {
		if (response.request().method() !== "PUT" || !response.url().includes("/threads/")) return false;
		const save = response.request().postDataJSON() as { origin?: string; items?: Array<{ kind?: string; text?: string; streaming?: boolean }> } | null;
		return save?.origin === "unknown" && JSON.stringify(save.items).includes(words) && save.items?.at(-1)?.kind === "assistant" && !save.items.at(-1)!.streaming;
	}, { timeout: 30000 });

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const a = await ctx.newPage();
		await openAppHome(a, baseUrl);
		await a.locator(".persistent-agent-card").filter({ hasText: "Two Window Room" }).getByRole("link").click();
		const composerA = a.locator("textarea").first();
		await a.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		await lockTakenSince(0, "window A's connection is ready");
		const savedFirst = lastSaveOf(a, "First question.");
		await composerA.fill("First question.");
		await sendFromBox(a);
		await a.getByRole("main").getByText("Answer from claude-fake.").first().waitFor({ timeout: 20000 });
		const first = await activeThread();
		// Window B reads the conversation from disk: wait until the first exchange is saved there.
		await waitUntil(async () => JSON.stringify(await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${first}`)).json()).includes("Answer from claude-fake."), "the first exchange is saved");
		await savedFirst;

		// Another window moves the room on: its save of a fresh conversation is the room's open one now. A delete is not
		// the way here, as every window follows a delete (delete-conversation-ui-smoke.ts).
		const moved = await moveRoomOn("the room is on a new conversation");

		// Window A still shows the old conversation: a message sent there shows once below, not sent, with the plain line; the box stays empty.
		const typed = "Typed in the old window.";
		await composerA.fill(typed);
		await sendFromBox(a);
		await a.getByText(MOVED).first().waitFor({ timeout: 10000 }).catch(async (error) => { throw new Error(`the plain line did not show; the room reads: ${(await a.locator("main").innerText()).slice(-300)}`, { cause: error }); });
		const pageText = await a.locator("body").innerText();
		assert(!/activeThread|persistent-agent/.test(pageText), `no engine words in the room, got ${pageText.slice(-400)}`);
		const notSentA = a.locator("[data-queued-id][data-not-sent]").filter({ has: a.locator(".bubble.user.queued", { hasText: typed }) });
		await waitUntil(async () => (await notSentA.count()) === 1, "the message shows once below, not sent", 10000);
		assert(await composerA.inputValue() === "", `the message is never put back in the box, got ${JSON.stringify(await composerA.inputValue())}`);
		const shownAsSent = await a.locator(".bubble-row.user:not(.queued)", { hasText: typed }).count();
		assert(shownAsSent === 0, `the message is not shown as sent, got ${shownAsSent}`);
		assert(await a.getByRole("button", { name: "Reload" }).count() === 1, "the line offers Reload");

		// The new conversation's file holds the message as sent too, as a window leaves it that saved it and lost the room
		// before the refusal took it out again: sent again below, it stands there once.
		const typedId = String(await notSentA.getAttribute("data-queued-id"));
		const asSent = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${moved}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "launcher", items: [{ kind: "user", id: typedId, text: typed, ts: Date.now() }] }) });
		assert(asSent.ok, `the message is saved as sent, got ${asSent.status}`);

		// Reload joins the room's new conversation, where the message still shows not sent, and its Try again sends it there.
		const beforeReload = await lockTakenAt();
		await a.getByRole("button", { name: "Reload" }).click();
		await waitUntil(async () => (await a.getByText(MOVED).count()) === 0, "the line goes after Reload");
		await a.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		await lockTakenSince(beforeReload, "window A's connection is ready after Reload");
		assert(await activeThread() === moved, "Reload does not retire the conversation the other window shows");
		await waitUntil(async () => (await notSentA.count()) === 1, "the message still shows once, not sent, after Reload", 10000);
		assert(await a.locator("textarea").first().inputValue() === "", `the box stays empty after Reload, got ${JSON.stringify(await a.locator("textarea").first().inputValue())}`);
		// The conversation it left stays, above the new one; the Try again below proves the window is on the new one.
		await notSentA.getByRole("button", { name: "Try again" }).click();
		await a.getByRole("main").getByText("Answer from claude-fake.").first().waitFor({ timeout: 20000 });
		await waitUntil(async () => (await notSentA.count()) === 0 && (await a.locator(".bubble-row.user:not(.queued)", { hasText: typed }).count()) === 1, "the message sent again shows once, as sent");
		assert(await activeThread() === moved, "the message went out in the room's new conversation");

		// Another window moves the room on again: a message in window A gets the same line (the desktop has no Remember).
		await waitUntil(async () => JSON.stringify(await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${moved}`)).json()).includes("Answer from claude-fake."), "window A's message and its answer are saved");
		const savedItems = ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${moved}`)).json()) as { thread?: { items?: Array<{ id?: string }> } }).thread?.items ?? [];
		assert(savedItems.filter((item) => item.id === typedId).length === 1, `the message is saved once, got ${JSON.stringify(savedItems).slice(0, 400)}`);
		// Words typed in window A, left behind, back on return, then cleared: the box is empty when the room moves on.
		const leftBehind = "Typed, then left for All rooms.";
		await a.locator("textarea").first().fill(leftBehind);
		await a.locator(".sidebar-home-btn").click();
		const beforeReturn = await lockTakenAt();
		const savedOnReturn = lastSaveOf(a, typed);
		await a.locator(".persistent-agent-card").filter({ hasText: "Two Window Room" }).getByRole("link").click();
		await waitUntil(async () => (await a.locator("textarea").first().inputValue()) === leftBehind, "the words left behind are back in the box");
		await lockTakenSince(beforeReturn, "window A's connection is ready after its return");
		await a.locator("textarea").first().fill("");
		await savedOnReturn;
		await moveRoomOn("the room is on a third conversation");
		await a.waitForTimeout(1000);
		assert(await a.getByText(MOVED).count() === 0, "window A has not been told yet");
		await a.locator("textarea").first().fill("Typed after the third window.");
		await sendFromBox(a);
		await a.getByText(MOVED).first().waitFor({ timeout: 10000 }).catch(async (error) => { throw new Error(`the plain line did not show again; the room reads: ${(await a.locator("main").innerText()).slice(-400)}`, { cause: error }); });

		// Reload opens the room's new conversation with the box as it was: empty, the cleared words not back.
		const beforeRejoin = await lockTakenAt();
		await a.getByRole("button", { name: "Reload" }).click();
		await waitUntil(async () => (await a.getByText(MOVED).count()) === 0, "the line goes after the second Reload");
		await lockTakenSince(beforeRejoin, "window A's connection is ready after the second Reload");
		await a.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		const boxAfterReload = await a.locator("textarea").first().inputValue();
		assert(boxAfterReload === "", `Reload brings back words cleared from the box, got ${JSON.stringify(boxAfterReload)}`);

		// Window D is on All rooms, its room list held back, when its address is set to the room window A holds: it waits for the
		// list, and a Back meanwhile ends the wait on All rooms. Set again, once the list comes the room opens there, as on a
		// page loaded on that address.
		const d = await ctx.newPage();
		let releaseList = () => {};
		const listHeld = new Promise<void>((resolve) => { releaseList = resolve; });
		await d.route("**/api/persistent-agents", async (route) => { await listHeld; await route.continue(); });
		await openAppHome(d, baseUrl);
		assert(await d.locator(".persistent-agent-card").count() === 0, "window D's room list has not come yet");
		const opening = d.locator(".app-opening-room");
		await d.evaluate((id) => { window.location.hash = `#/room/${id}`; }, agentId);
		await opening.waitFor({ timeout: 10000 });
		await d.goBack();
		// Within the opening screen's own 5 s, after which it shows All rooms anyway.
		await d.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: 4000 }).catch((error) => { throw new Error("a Back while the address waits for the room list ends the wait on All rooms", { cause: error }); });
		assert(await opening.count() === 0 && await d.locator(".persistent-agent-card").count() === 0, "window D is on All rooms, its room list still held");
		const beforeD = await lockTakenAt();
		await d.evaluate((id) => { window.location.hash = `#/room/${id}`; }, agentId);
		await opening.waitFor({ timeout: 10000 });
		releaseList();
		await d.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 }).catch(async (error) => { throw new Error(`window D did not open the room; it reads: ${(await d.locator("body").innerText()).slice(0, 300)}`, { cause: error }); });
		await lockTakenSince(beforeD, "window D's connection is ready");
		assert(await d.evaluate(() => window.location.hash) === `#/room/${agentId}`, "window D's address is the room's");

		// Window E is loaded on the room's address with What's new due: the window shows over the room once it is open,
		// never over the opening screen, and its x takes it away.
		const e = await ctx.newPage();
		await e.route("**/api/whats-new", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ version: "0.14.1", show: true, sections: { major: [], minor: [{ version: "0.14.1", date: "2026-10-02", entries: ["Desktop: the first patch."] }] } }) }));
		await e.route("**/api/whats-new/seen", (route) => route.fulfill({ contentType: "application/json", body: "{\"ok\":true}" }));
		// Whether the window ever stood over the opening screen, watched from the page's first moment.
		await e.addInitScript(() => {
			new MutationObserver(() => {
				if (document.querySelector(".app-opening-room") && document.querySelector(".whats-new-dialog")) (window as { overOpening?: boolean }).overOpening = true;
			}).observe(document, { childList: true, subtree: true });
		});
		await e.goto(`${baseUrl}/#/room/${agentId}`);
		const whatsNew = e.locator(".whats-new-dialog");
		await e.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		assert(!(await e.evaluate(() => (window as { overOpening?: boolean }).overOpening)), "What's new never shows over the opening screen");
		await whatsNew.waitFor({ timeout: 10000 }).catch(async (error) => { throw new Error(`What's new did not show over the room opened from its address; it reads: ${(await e.locator("body").innerText()).slice(0, 300)}`, { cause: error }); });
		await whatsNew.getByRole("button", { name: "Close" }).click();
		await whatsNew.waitFor({ state: "detached", timeout: 5000 });
		assert(await e.locator(':is(button[title="Send"], .voice-talk-btn)').count() === 1, "the room stays open behind it");

		// A new room, open and empty in windows F and G. F leaves it, which takes its empty conversation away, and opens it
		// again on a fresh one. G, still on the old one, sends: the room stays on F's conversation, where Reload brings G too.
		// Taken back to G's, the room would have two chats that take turns, each with a part of the messages.
		const emptyId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Empty Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(emptyId, { conversation: CLAUDE });
		const openNow = async () => String(((await (await authedFetch(`${baseUrl}/api/persistent-agents/${emptyId}/status`)).json()) as { runtime?: { activeThreadId?: string | null } }).runtime?.activeThreadId ?? "");
		const send = ':is(button[title="Send"], .voice-talk-btn)';
		const f = await ctx.newPage(), g = await ctx.newPage();
		for (const page of [f, g]) {
			await page.goto(`${baseUrl}/#/room/${emptyId}`);
			await page.locator(send).first().waitFor({ timeout: 15000 });
			await page.waitForTimeout(1000);
		}
		const old = await openNow();
		await f.locator(".sidebar-home-btn").click();
		await waitUntil(async () => await openNow() === "", "leaving the empty room takes its conversation away");
		await f.evaluate((id) => { window.location.hash = `#/room/${id}`; }, emptyId);
		await waitUntil(async () => !["", old].includes(await openNow()), "window F opens the room on a fresh conversation");
		const fresh = await openNow();
		await f.locator(send).first().waitFor({ timeout: 15000 });
		const openHere = g.getByRole("button", { name: "Open here" });
		if (await openHere.count()) await openHere.click();
		await g.locator("textarea").first().fill("Asked in the window left behind.");
		await sendFromBox(g);
		await g.getByText(MOVED).first().waitFor({ timeout: 10000 });
		await g.waitForTimeout(1500);
		assert(await openNow() === fresh, "a window on a conversation the room left does not take the room back to it");
		await g.getByRole("button", { name: "Reload" }).click();
		await g.locator("[data-queued-id][data-not-sent]", { hasText: "Asked in the window left behind." }).waitFor({ timeout: 15000 }).catch(async (error) => { throw new Error(`window G's message waits in the room's conversation; it reads: ${(await g.locator("main").innerText()).slice(-400)}`, { cause: error }); });
		assert(await openNow() === fresh, "Reload opens the conversation the room is on");
		// A page whose list is older than the room's move opens it as it is now, whichever conversation it asks for first.
		const late = await authedFetch(`${baseUrl}/api/persistent-agents/${emptyId}/threads/${old}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "launcher", follows: true, items: [] }) });
		assert(late.status === 409 && ((await late.json()) as { code?: string }).code === "conversation_moved" && await openNow() === fresh, "an opening that comes late is told that the room went on");
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("two-window-room-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
