// Ask your rooms in the browser: a question sent while Clear chat is still on
// its way waits for it, then goes to the new chat; nothing typed is lost.
//
// N1  Clear chat cleared on the server, its answer held back: a question sent meanwhile shows as sent and
//     leaves the box, a read of the new chat meanwhile leaves it waiting, then it lands in the new
//     chat, with the rooms it was sent with, and gets its answer
// N2  Clear chat held before it reaches the server and pressed again once the question is sent: the same,
//     and a draft typed meanwhile stays in the box
// N3  Clear chat fails while a question waits: the question is back in the box, ahead of a draft typed
//     meanwhile, with the failure line; the chat stays as it was and no model is called; sent again, it goes to that chat
// N4  Clear chat that never comes back: within its limit the waiting question is back in the box with the
//     failure line, and Clear chat pressed again clears the chat
// N5  a room picked while Clear chat is on its way stays picked (one picked before it is pressed goes: ask-your-rooms-ui-smoke.ts A4)
//
// A question sent before Clear chat was pressed keeps going to its own chat: ask-your-rooms-ui-smoke.ts A4.
//
// Browser smoke: a real server, a synthetic provider, Chromium.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Route } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { openAskAll } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { ASK_CLEAR_FAILED_LINE } from "../../web-ui/src/memory-surface-copy.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("ask after new chat ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-after-new-chat-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
const chatFile = path.join(appDir, "ask-your-rooms", "chat.json");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const CLAUDE = { provider: "fake-claude", model: "claude-fake" };

// The model: a memory question holding "QWORD-x" is answered "AWORD-x"; each memory question is counted.
let memoryAsks = 0;
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const memory = raw.includes("questions across their rooms");
		if (memory) memoryAsks++;
		const last = JSON.stringify(body.messages?.[body.messages.length - 1] ?? "");
		const text = memory ? `AWORD-${[...last.matchAll(/QWORD-(\w+)/g)].pop()?.[1] ?? "none"} from memory.` : "Answer from claude-fake.";
		const sse = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse("message_start", { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
		sse("content_block_stop", { type: "content_block_stop", index: 0 });
		sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
		sse("message_stop", { type: "message_stop" });
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
const ok = (row: string) => console.log(`  ok   ${row}`);
type Chat = { chatId: string; version: number; rooms: "all" | string[]; exchanges: Array<{ id: string; question: string; state: string; answer?: string }> };
const keptChat = (): Chat => JSON.parse(fs.readFileSync(chatFile, "utf-8"));

try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const providerPort = (provider.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	roomModels.writeAiDefaults({ conversation: CLAUDE, memory: CLAUDE });
	const create = (displayName: string) => {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: CLAUDE, memory: CLAUDE });
		return id;
	};
	create("Client Brief");
	const pricing = create("Pricing Notes");

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		// Clear chat's request goes the way each step sets, through one route set before the page opens and kept to
		// the end: a request the page sends while a route is being removed can be lost on its way (Playwright pauses
		// every request while any route is set), and the question a step waits on is sent at just that moment.
		let newChatWay: ((route: Route) => Promise<void>) | null = null;
		await page.route("**/api/memory/ask/chat", (route: Route) => (route.request().method() === "DELETE" && newChatWay ? newChatWay(route) : route.continue()));
		await openAppHome(page, baseUrl);
		await openAskAll(page);

		const box = page.locator(".memory-ask-box textarea");
		const clearChat = page.getByRole("button", { name: "Clear chat", exact: true });
		const questions = () => page.locator(".memory-chat-turn .bubble.user").allInnerTexts();
		const answered = (word: string) => page.locator(".memory-chat-turn .bubble:not(.user)").filter({ hasText: `AWORD-${word} from memory.` });
		const picks = page.getByRole("button", { name: /^Goes to: / });
		/** The words of the button that name the rooms picked: what it is about ("Ask") stands before them. */
		const picked = () => picks.locator("span").last().innerText();
		const pick = async (name: string) => {
			await picks.click();
			await page.getByRole("menu", { name: "Goes to" }).getByRole("menuitemcheckbox", { name, exact: true }).click();
			await page.keyboard.press("Escape");
		};
		const send = async (question: string) => { await box.fill(question); await box.press("Enter"); };
		// What the person has in front of them, and what the server keeps, for a failure's message.
		const seen = async () => JSON.stringify({ questions: await questions(), box: await box.inputValue(), kept: keptChat() });
		const expect = async (holds: () => Promise<boolean>, label: string) => {
			try { await waitUntil(holds, label, 15_000); } catch { throw new Error(`timed out waiting until ${label}; seen: ${await seen()}`); }
		};
		// Clear chat's request, held: before it reaches the server, or answered by it and held on its way back.
		const holdNewChat = async (at: "before-server" | "on-the-way-back") => {
			const letGo: Array<() => Promise<void>> = [];
			newChatWay = async (route) => {
				if (at === "before-server") { letGo.push(() => route.continue()); return; }
				const response = await route.fetch();
				letGo.push(() => route.fulfill({ response }));
			};
			return async () => {
				await waitUntil(() => letGo.length > 0, "Clear chat's request is held");
				return async () => { newChatWay = null; for (const go of letGo.splice(0)) await go(); };
			};
		};
		// A chat with one answered question.
		const startChat = async (word: string) => {
			// Ask takes a question once the kept chat is read: until then its button is off and Enter does nothing.
			await box.fill(`First QWORD-${word}?`);
			await page.locator(".memory-ask-box .send-btn:enabled").waitFor({ timeout: 15_000 });
			await box.press("Enter");
			await answered(word).waitFor({ timeout: 20_000 });
			return keptChat();
		};
		// The question just sent shows as sent: in the chat, its answer awaited.
		const shownAsSent = async (question: string) => (await questions()).includes(question) && await page.locator(".memory-chat-line").filter({ hasText: "Reading your rooms" }).count() === 1;

		await picks.waitFor({ timeout: 15_000 });
		// The kept model is read before the rows begin, so each question below carries the model the person sees.
		// Its name stands on the box only once there are words in it.
		await box.fill("What next?");
		await page.getByRole("button", { name: "Model: Claude Fake", exact: true }).waitFor({ timeout: 15_000 });
		await box.fill("");

		// N1 Clear chat cleared on the server, its answer held back.
		const before1 = await startChat("n1a");
		await pick("Pricing Notes");
		const held1 = await holdNewChat("on-the-way-back");
		await clearChat.click();
		const release1 = await held1();
		await waitUntil(() => keptChat().chatId !== before1.chatId, "N1 the server has cleared the chat");
		const asks1 = memoryAsks;
		await send("Right after Clear chat QWORD-n1b?");
		await expect(() => shownAsSent("Right after Clear chat QWORD-n1b?"), "N1 the question shows as sent while Clear chat is on its way");
		assert(await box.inputValue() === "", `N1 the question leaves the box while it waits; seen: ${await seen()}`);
		// The page reads the chat when the window is shown again: that read finds the new chat before Clear chat's answer does.
		const read = page.waitForResponse((r) => r.url().includes("/api/memory/ask/chat?") && r.request().method() === "GET");
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await (await read).finished();
		// The page has read the body and dealt with it: two frames after the body is in.
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		assert(await shownAsSent("Right after Clear chat QWORD-n1b?") && await box.inputValue() === "", `N1 a read of the new chat leaves the question waiting; seen: ${await seen()}`);
		await release1();
		await expect(async () => (await answered("n1b").count()) === 1, "N1 the question gets its answer in the new chat");
		await expect(async () => await box.inputValue() === "", "N1 once answered, the box is empty");
		assert(JSON.stringify(await questions()) === JSON.stringify(["Right after Clear chat QWORD-n1b?"]), `N1 the new chat shows that question alone; seen: ${await seen()}`);
		const after1 = keptChat();
		assert(after1.chatId !== before1.chatId && after1.exchanges.length === 1 && after1.exchanges[0].question === "Right after Clear chat QWORD-n1b?" && after1.exchanges[0].state === "answered", `N1 the new chat keeps the question and its answer; seen: ${await seen()}`);
		assert(JSON.stringify(after1.rooms) === JSON.stringify([pricing]) && await picked() === "Pricing Notes", `N1 it asked the rooms picked when it was sent, and they show; seen: ${await seen()}`);
		assert(memoryAsks === asks1 + 1, `N1 one model call, got ${memoryAsks - asks1}`);
		ok("N1 a question sent while Clear chat's answer is on its way lands in the new chat and gets its answer");

		// N2 Clear chat held before it reaches the server; a draft typed meanwhile.
		const before2 = await startChat("n2a");
		const held2 = await holdNewChat("before-server");
		await clearChat.click();
		const release2 = await held2();
		const asks2 = memoryAsks;
		await send("Straight after QWORD-n2b?");
		await expect(() => shownAsSent("Straight after QWORD-n2b?"), "N2 the question shows as sent while Clear chat is on its way");
		await clearChat.click();
		await box.fill("A thought for later");
		await release2();
		await expect(async () => (await answered("n2b").count()) === 1, "N2 the question gets its answer in the new chat");
		assert(JSON.stringify(await questions()) === JSON.stringify(["Straight after QWORD-n2b?"]), `N2 the new chat shows that question alone; seen: ${await seen()}`);
		const after2 = keptChat();
		assert(after2.chatId !== before2.chatId && after2.exchanges.length === 1 && after2.exchanges[0].state === "answered", `N2 the new chat keeps the question and its answer; seen: ${await seen()}`);
		assert(memoryAsks === asks2 + 1, `N2 one model call, got ${memoryAsks - asks2}`);
		assert(await box.inputValue() === "A thought for later", `N2 the draft typed while Clear chat was on its way stays; seen: ${await seen()}`);
		await box.fill("");
		ok("N2 a question sent before Clear chat reaches the server lands in the new chat, pressed again or not, and a draft typed meanwhile stays");

		// N3 Clear chat fails while a question waits.
		const before3 = keptChat();
		let failNewChat: (() => void) | undefined;
		const failing = new Promise<void>((resolve) => { failNewChat = resolve; });
		newChatWay = async (route) => { await failing; await route.abort(); };
		await clearChat.click();
		const asks3 = memoryAsks;
		await send("Lost or not QWORD-n3?");
		await expect(() => shownAsSent("Lost or not QWORD-n3?"), "N3 the question shows as sent while Clear chat is on its way");
		await box.fill("and this");
		failNewChat!();
		await expect(async () => await box.inputValue() === "Lost or not QWORD-n3? and this", "N3 the question is back in the box, ahead of the draft typed meanwhile");
		await page.getByText(ASK_CLEAR_FAILED_LINE).waitFor({ timeout: 5_000 });
		assert(JSON.stringify(await questions()) === JSON.stringify(["Straight after QWORD-n2b?"]) && await answered("n2b").count() === 1, `N3 the chat stays as it was; seen: ${await seen()}`);
		assert(JSON.stringify(keptChat()) === JSON.stringify(before3) && memoryAsks === asks3, `N3 nothing is kept and no model is called; seen: ${await seen()}`);
		newChatWay = null;
		await send("Lost or not QWORD-n3?");
		await expect(async () => (await answered("n3").count()) === 1, "N3 sent again, the question is answered in the chat on screen");
		assert(keptChat().chatId === before3.chatId && JSON.stringify(await questions()) === JSON.stringify(["Straight after QWORD-n2b?", "Lost or not QWORD-n3?"]), `N3 in that chat; seen: ${await seen()}`);
		ok("N3 Clear chat failing while a question waits puts the question back in the box, ahead of a draft, with its line, and the chat stays");

		// N4 Clear chat that never comes back.
		newChatWay = () => new Promise<void>(() => {});
		await clearChat.click();
		const asks4 = memoryAsks;
		await send("Stuck or not QWORD-n4?");
		await expect(() => shownAsSent("Stuck or not QWORD-n4?"), "N4 the question shows as sent while Clear chat is on its way");
		await waitUntil(async () => await box.inputValue() === "Stuck or not QWORD-n4?" && await page.getByText(ASK_CLEAR_FAILED_LINE).count() === 1, "N4 the question is back in the box with the failure line, within Clear chat's limit", 25_000);
		assert(memoryAsks === asks4 && (await questions()).length === 2, `N4 no model is called and the chat stays; seen: ${await seen()}`);
		newChatWay = null;
		await clearChat.click();
		await expect(async () => (await questions()).length === 0 && await page.getByText(ASK_CLEAR_FAILED_LINE).count() === 0, "N4 Clear chat pressed again clears the chat");
		ok("N4 Clear chat that never comes back lets the waiting question back into the box, and pressed again it clears");

		// N5 a room picked while Clear chat is on its way.
		await send("Picks QWORD-n5?");
		await answered("n5").waitFor({ timeout: 20_000 });
		const held5 = await holdNewChat("on-the-way-back");
		await clearChat.click();
		const release5 = await held5();
		await pick("Client Brief");
		await release5();
		await expect(async () => (await questions()).length === 0, "N5 Clear chat clears the chat");
		assert(await picked() === "Client Brief", `N5 the room picked meanwhile stays picked; seen: ${await seen()}`);
		ok("N5 a room picked while Clear chat is on its way stays picked");
	} finally {
		await closeBrowser(browser);
	}
	console.log("ask-after-new-chat-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	await stopSmokeServer(server);
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
