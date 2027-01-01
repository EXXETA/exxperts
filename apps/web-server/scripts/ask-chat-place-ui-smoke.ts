// The window that asks all rooms, and where its questions stand while they are answered, and after.
//
// AC1 what is typed in the search is asked at once; the question stands in the window while it is answered, which can be
//     closed and opened again anywhere, and after a reload; what had the keys has them again once it is closed
// AC2 the newest question stays where it stands while its answers come, side by side too, and nothing shows under the box
// AC3 a day before today stands over its questions
// AC4 Clear chat starts over with the examples, and its Undo brings the chat back until something new is asked; no file
//     holds it meanwhile
//
// Browser smoke: a real server, a made-up model, Chromium.
// Run: npm run smokes -- ask-chat-place-ui   (or tsx this file; ASK_SHOTS=<folder> keeps pictures)

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { askWhom, closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";

const waitUntil = waitEvery(100);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const same = (got: unknown, want: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}`);
const ok = (id: string, what: string) => console.log(`  ok  ${id}: ${what}`);

if (!fs.existsSync(chromium.executablePath())) {
	console.log("ask chat place ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-chat-place-"));
const appDir = path.join(tempHome, ".exxperts", "app"), agentDir = path.join(tempHome, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true });
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

// The model: every answer waits while `holding`, and is long enough to run past the window.
let holding = false;
const held: Array<() => void> = [];
const letGo = () => { holding = false; for (const answer of held.splice(0)) answer(); };
const model = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		if (!String(req.url).endsWith("/chat/completions")) return void res.writeHead(404).end();
		const answer = () => {
			const chunk = (choice: object, more = {}) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, ...choice }], ...more })}\n\n`);
			res.writeHead(200, { "content-type": "text/event-stream" });
			chunk({ delta: { role: "assistant", content: `Two things are open this week.\n\n${Array.from({ length: 14 }, (_, i) => `${i + 1}. The offsite needs a venue by Friday, and Anna waits for the budget.`).join("\n")}` }, finish_reason: null });
			chunk({ delta: {}, finish_reason: "stop" }, { usage: { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 } });
			res.end("data: [DONE]\n\n");
		};
		if (holding) held.push(answer); else answer();
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 }); };
write(path.join(agentDir, "models.json"), { providers: { fake: { name: "Fake", baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "fake", name: "Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } });
write(path.join(agentDir, "auth.json"), { fake: { type: "api_key", key: "synthetic-ask-chat" } });
write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake", providerId: "fake", label: "Fake", roomModels: ["fake"], learnModel: "fake", reviewMemoryModel: "fake" }] });
write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake" });

const agents = await import("../src/persistent-agents.js");
const threads = await import("../src/persistent-agent-threads.js");
const lastUsed = await import("../src/persistent-room-last-used.js");
const MODEL = { provider: "fake", model: "fake" };
const HOUR = 3_600_000;
/** A room whose chat ends with these words, used that long ago. */
const room = (displayName: string, question: string, answer: string, hoursAgo: number): string => {
	const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const at = Date.now() - hoursAgo * HOUR, thread = `pi_${id}`;
	threads.writePersistentAgentThread(id, thread, { state: "standby", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: question, ts: at }, { kind: "assistant", id: "a1", text: answer, ts: at + 1 }] } as any);
	threads.writePersistentAgentRuntimeState(id, { state: "standby", activeThreadId: thread, model: MODEL } as any);
	lastUsed.recordPersistentRoomLastUsed(id, "server", {}, new Date(at));
	return id;
};
room("Lisbon offsite", "Which venue is best for thirty people?", "Casa do Rio fits thirty people and is free from 12 to 14 May.", 3);
room("Cooking", "What can I make with leeks?", "A leek and potato soup, forty minutes, with what you have at home.", 20);
room("House move", "What do I have to cancel?", "Cancel the internet by 31 January and the power by 15 February.", 24 * 40);

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
const api = async (method: string, target: string, body?: unknown): Promise<any> => {
	const response = await authedFetch(`${baseUrl}${target}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const text = await response.text();
	assert(response.ok, `${method} ${target}: ${response.status} ${text.slice(0, 200)}`);
	return text ? JSON.parse(text) : null;
};
const shots = process.env.ASK_SHOTS;
/** The page as it stands, in light and dark, at a desk and on a phone. */
async function shot(page: Page, name: string) {
	if (!shots) return;
	fs.mkdirSync(shots, { recursive: true });
	const was = page.viewportSize()!;
	for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) for (const colorScheme of ["light", "dark"] as const) {
		await page.setViewportSize(viewport);
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(500);
		await page.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
	}
	await page.setViewportSize(was);
	await page.emulateMedia({ colorScheme: "light" });
	await page.waitForTimeout(300);
}
const box = (page: Page) => page.getByRole("textbox", { name: "Ask your rooms" });

try {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 60_000);
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(shots ? { deviceScaleFactor: 2 } : {}) })).newPage();
		page.on("pageerror", (error) => serverOutput.push(`page error: ${error.message}`));

		await openAppHome(page, baseUrl);

		// AC1
		const question = "What is still open this week?", turn = page.locator(".memory-chat-turn");
		holding = true;
		await page.keyboard.press("ControlOrMeta+k");
		await page.getByRole("combobox", { name: "Find" }).fill(question);
		await page.locator(".finder").getByText(`Ask all rooms: ${question}`).click();
		await turn.locator(".bubble.user", { hasText: question }).waitFor();
		same(await box(page).inputValue(), "", "AC1 the box is empty as soon as the question stands in the chat");
		assert(await box(page).evaluate((area) => document.activeElement === area), "AC1 and has the keys for the next one");
		await waitUntil(() => held.length > 0, "AC1 [control] the model holds its answer");
		await closeAskAll(page);
		await page.getByRole("link", { name: /^Cooking/ }).first().click();
		const roomBox = page.locator(".composer textarea");
		await roomBox.click();
		await openAskAll(page);
		same([await turn.locator(".bubble.user").innerText(), await turn.locator(".is-asking").innerText()], [question, "Reading your rooms"], "AC1 over a room, while it is answered");
		letGo();
		await turn.getByText("Two things are open this week.").waitFor({ timeout: 20_000 });
		await closeAskAll(page);
		assert(await roomBox.evaluate((area) => document.activeElement === area), "AC1 the room's box has the keys again once it is closed");
		await page.reload();
		await openAskAll(page);
		await turn.getByText("Two things are open this week.").waitFor({ timeout: 20_000 });
		await shot(page, "asked");
		ok("AC1", "typed in the search it is asked at once, and its question and answer are there over every page, after a reload too");

		// AC2: the newest question's place on the screen, before its answers, while they come and once they are whole.
		// Measured in one step: the row is drawn anew as its answer lands, and a found one may be gone before it is measured.
		const newest = () => page.waitForFunction(() => document.querySelector(".memory-chat-turn.is-newest .bubble.user")?.getBoundingClientRect().y).then((at) => at.jsonValue()).then((y) => Math.round(y!));
		const askAndWatch = async (words: string, first: string) => {
			holding = true;
			await box(page).fill(words);
			await box(page).press("Enter");
			await page.locator(".memory-chat-turn.is-newest .bubble.user", { hasText: words }).waitFor();
			await page.waitForTimeout(300);
			const places = [await newest()];
			await waitUntil(() => held.length > 0, `AC2 [control] ${words}: the model holds`);
			letGo();
			await page.locator(first).first().waitFor({ timeout: 20_000 });
			places.push(await newest());
			await waitUntil(async () => await page.locator(".is-asking, .is-comparing, [data-streaming]").count() === 0 && (await api("GET", "/api/memory/ask/chat")).chat.exchanges.at(-1)?.state === "answered", `AC2 ${words}: the answer is whole`, 30_000);
			await page.waitForTimeout(300);
			places.push(await newest());
			assert(places[0]! < 200 && places.every((at) => Math.abs(at - places[0]!) <= 2), `AC2 ${words}: the question stays near the top, got ${places}`);
		};
		await askAndWatch("And what about next week?", ".is-newest .assistant-markdown, .is-newest .bubble.assistant");
		await askWhom(page, "An answer from each room");
		await askAndWatch("Which room has the nearest deadline?", ".is-newest .round-table-words");
		// Half way through the answers, on a phone, where they are longer than the window.
		await page.setViewportSize({ width: 390, height: 844 });
		await page.locator(".memory-chat-thread").evaluate((view) => { view.scrollTop = view.scrollHeight / 2; });
		const under = await page.evaluate(() => {
			const box = document.querySelector(".memory-chat .memory-ask-box")!.getBoundingClientRect();
			let shows = 0;
			for (let y = box.top + 2; y < innerHeight; y += 6) if (document.elementFromPoint(box.left + box.width / 2, y)?.closest(".round-table, .bubble, .assistant-markdown")) shows += 1;
			return shows;
		});
		same(under, 0, "AC2 nothing of an answer shows in or under the box");
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.reload();
		await openAskAll(page);
		await page.locator(".is-newest .round-table-foot").waitFor({ timeout: 10_000 });
		const [bubble, head] = await Promise.all([page.locator(".is-newest .bubble.user").boundingBox(), page.locator(".ask-bar").boundingBox()]);
		assert(bubble!.y >= head!.y + head!.height, `AC2 the question stands whole below the chat's head, got ${bubble!.y} under ${head!.y + head!.height}`);
		await shot(page, "side-by-side");
		const [page2, foot] = await Promise.all([page.locator(".memory-chat").boundingBox(), page.locator(".memory-chat .memory-ask-box").boundingBox()]);
		assert(page2!.y + page2!.height - foot!.y - foot!.height <= 2, `AC2 the box stands at the foot of the chat, got ${foot!.y + foot!.height} of ${page2!.y + page2!.height}`);
		ok("AC2", "the newest question keeps its place while one answer or several come, and nothing shows under the box");

		// AC3: the first question as if it was asked yesterday.
		const chat = await api("GET", "/api/memory/ask/chat");
		same(await page.locator(".memory-chat-day").count(), 0, "AC3 [control] a chat of today alone has no day over it");
		await page.route(/\/api\/memory\/ask\/chat/, (route) => route.fulfill({ json: { ...chat, chat: { ...chat.chat, exchanges: chat.chat.exchanges.map((one: { askedAt: number }, at: number) => (at === 0 ? { ...one, askedAt: one.askedAt - 24 * HOUR } : one)) } } }));
		await page.reload();
		await openAskAll(page);
		same(await page.locator(".memory-chat-day").allInnerTexts(), ["Yesterday", "Today"], "AC3 the days");
		await page.unroute(/\/api\/memory\/ask\/chat/);
		ok("AC3", "yesterday's questions stand under their day");

		// AC4
		const kept = async () => (await api("GET", "/api/memory/ask/chat")).chat.exchanges.map((one: { question: string }) => one.question), before = await kept();
		const clear = page.locator(".ask-bar").getByRole("button", { name: "Clear chat" }), undo = page.locator(".ask-empty").getByRole("button", { name: "Undo" });
		await clear.click();
		await undo.waitFor({ timeout: 10_000 });
		await page.locator(".memory-ask-ideas").waitFor();
		same([await turn.count(), await kept()], [0, []], "AC4 Clear chat starts over, here and on the server");
		same(fs.readdirSync(appDir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && fs.readFileSync(path.join(one.parentPath, one.name), "utf-8").includes(question)).map((one) => one.name), [], "AC4 no file holds a cleared question while Undo stands");
		await shot(page, "cleared");
		await undo.click();
		await turn.first().waitFor({ timeout: 10_000 });
		same([await undo.count(), await kept()], [0, before], "AC4 Undo brings the chat back, here and on the server");
		await clear.click();
		await undo.waitFor({ timeout: 10_000 });
		// Asked meanwhile in another window: that chat stays, and the line says that it is too late.
		const now = (await api("GET", "/api/memory/ask/chat")).chat;
		await api("POST", "/api/memory/ask", { question: "Asked elsewhere?", rooms: "all", history: [], chatId: now.chatId });
		same((await authedFetch(`${baseUrl}/api/memory/ask/chat/undo-clear`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chatId: now.chatId }) })).status, 409, "AC4 Undo is refused once something was asked");
		same(await kept(), ["Asked elsewhere?"], "AC4 and the new question stays");
		ok("AC4", "Clear chat starts over with the examples, and its Undo keeps no copy on disk and never overwrites a newer question");

		const faults = serverOutput.filter((line) => line.startsWith("page error"));
		same(faults, [], "no page error");
		console.log("ask chat place ui smoke passed");
	} finally {
		await browser.close();
	}
} catch (error) {
	console.error(serverOutput.slice(-12).join(""));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.closeAllConnections();
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
