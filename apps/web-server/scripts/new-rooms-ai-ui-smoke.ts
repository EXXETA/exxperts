// Settings, AI models, "New rooms start with": another AI there is for new rooms. The rooms that are there keep the one
// they have, whether they followed the old one or not, in a chat under way or in one nobody has written in, and no word
// of theirs goes to another company by it. One press after the change gives all rooms the new one, Undo takes that back,
// and a room that can't change now says why. A room's own AI is on no page of Settings, nor in Room settings: it is
// chosen under the message box. An account that is removed asks what the rooms on it use instead, and they do.
//
// Run: npm run smokes -- new-rooms-ai-ui-smoke        PICTURES=<folder> keeps pictures.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("new rooms ai ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const pictures = process.env.PICTURES;
const same = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const ok = (words: string) => console.log(`  ok  ${words}`);

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-new-rooms-ai-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentDir = path.join(tempHome, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const asked: string[] = [];
let hold: Promise<void> = Promise.resolve();
const providers = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const model = String(JSON.parse(raw || "{}").model);
		asked.push(model);
		await hold;
		res.writeHead(200, { "content-type": "text/event-stream" });
		const base = { id: `c${asked.length}`, object: "chat.completion.chunk", created: 1, model };
		for (const payload of [{ ...base, choices: [{ index: 0, delta: { role: "assistant", content: `Answer from ${model}.` }, finish_reason: null }] }, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }]) res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
const at = `http://127.0.0.1:${(providers.address() as AddressInfo).port}/v1`;
const model = (id: string, name: string) => ({ id, name, input: ["text"], contextWindow: 200000, maxTokens: 16000 });
const AIS = { northwind: { name: "Northwind", models: [model("atlas", "Atlas"), model("atlas-mini", "Atlas Mini")] }, acme: { name: "Acme", models: [model("reader", "Reader")] } };
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: Object.fromEntries(Object.entries(AIS).map(([id, ai]) => [id, { ...ai, baseUrl: at, api: "openai-completions" }])) }), { mode: 0o600 });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify(Object.fromEntries(Object.keys(AIS).map((id) => [id, { type: "api_key", key: `synthetic-${id}` }]))), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: Object.entries(AIS).map(([id, ai]) => ({ id: `custom-${id}`, providerId: id, label: ai.name, roomModels: ai.models.map((one) => one.id), learnModel: ai.models[0]!.id, reviewMemoryModel: ai.models[0]!.id })) }), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-northwind" }), { mode: 0o600 });
const agents = await import("../src/persistent-agents.js");
const LISBON = "Lisbon trip", GARDEN = "Garden", RECIPES = "Recipes";
const idOf = new Map([LISBON, GARDEN, RECIPES].map((displayName) => [displayName, agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId as string]));

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
const browser = await chromium.launch();
try {
	await waitForServer(server, baseUrl, 60_000);
	const api = async (pathname: string, method = "GET", body?: unknown): Promise<any> => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await response.text();
		if (!response.ok) throw new Error(`${method} ${pathname}: ${response.status} ${text.slice(0, 300)}`);
		return JSON.parse(text);
	};
	/** What each room answers with: its open chat's AI, or the one its first message gets. */
	const uses = async () => Object.fromEntries((await api("/api/persistent-agents") as any[]).map((room) => [room.displayName, `${room.messageBox?.model?.model ?? room.models.conversation.effective?.model}`]).sort());
	const linesOf = async (room: string) => {
		const id = idOf.get(room)!, thread = (await api(`/api/persistent-agents/${id}/status`)).runtime.activeThreadId;
		return ((await api(`/api/persistent-agents/${id}/threads/${thread}`)).thread.items as any[]).filter((item) => /^Continued on /.test(String(item.text))).map((item) => item.text);
	};
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: pictures ? 2 : 1, colorScheme: "dark" })).newPage();
	const shot = async (name: string) => { if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(pictures, `${name}.png`) }); } };
	await watchRoomReady(page);
	await openAppHome(page, baseUrl);
	const enter = async (room: string) => { await page.goto(`${baseUrl}/#/room/${idOf.get(room)}`); await roomReady(page); };
	const say = async (words: string, answer: string) => {
		await page.locator("textarea").first().fill(words);
		await sendFromBox(page);
		await page.getByRole("main").getByText(answer).last().waitFor({ timeout: 20_000 });
		await waitUntil(async () => (await api("/api/persistent-agents") as any[]).every((room) => !room.activeThread?.inFlight), "the answer is through");
	};
	await enter(RECIPES);
	await say("A soup for tonight?", "Answer from atlas.");
	await enter(LISBON);
	await say("Three days in Lisbon.", "Answer from atlas.");
	same(await uses(), { Garden: "atlas", "Lisbon trip": "atlas", Recipes: "atlas" }, "[setup] all rooms follow the AI that was there first");

	const openAiModels = async (from: Page) => {
		await openSettingsFromSidebar(from);
		await from.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		await from.locator(".ai-defaults-group .room-model-pick").waitFor();
	};
	const group = page.locator(".ai-defaults-group");
	const startWith = async (name: string) => {
		// The whole row opens the list, not only the name at its end.
		const row = (await group.locator(".room-model-row").boundingBox())!;
		await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
		await page.locator(".room-model-menu .room-model-option").filter({ hasText: name }).first().click();
		await waitUntil(async () => (await group.locator(".room-model-pick").innerText()).includes(name), `new rooms start with ${name}`);
	};
	await openAiModels(page);
	same(await page.locator(".settings-dialog").getByText(LISBON).count(), 0, "Settings names no single room");
	await shot("1-ai-models");
	const before = asked.length;
	await startWith("Reader");
	await group.locator(".ai-in-all-rooms").waitFor();
	same(await uses(), { Garden: "atlas", "Lisbon trip": "atlas", Recipes: "atlas" }, "the rooms that are there keep their AI");
	const made = (await api("/api/persistent-agents", "POST", { displayName: "Taxes", userName: "Robin", preferredUserAddress: "Robin" })).agent.id;
	same((await uses()).Taxes, "reader", "a new room starts with the new one");
	idOf.set("Taxes", made);
	same(asked.slice(before), [], "nothing was sent to either AI by the change");
	ok("another AI for new rooms leaves the rooms that are there on theirs, written in or not");

	same((await group.locator(".ai-in-all-rooms p").allInnerTexts()).map((words) => words.replace(/\s+/g, " ")), ["The rooms you have keep their AI. Use it in all rooms too", "If you do, what was said in them goes to Acme."], "one line offers it for all rooms, and says where their words then go");
	await shot("2-changed");
	await group.getByRole("button", { name: "Use it in all rooms too" }).click();
	await group.getByText("All your rooms now use Reader.").waitFor();
	await shot("3-in-all-rooms");
	same(await uses(), { Garden: "reader", "Lisbon trip": "reader", Recipes: "reader", Taxes: "reader" }, "pressed, all rooms have it");
	same([await linesOf(LISBON), await linesOf(RECIPES)], [["Continued on Reader"], ["Continued on Reader"]], "a chat under way says so once");
	same(asked.slice(before), [], "the press sends nothing by itself");
	await group.getByRole("button", { name: "Undo" }).click();
	await group.getByText("Your rooms have their AI back. New rooms start with Reader.").waitFor();
	same(await uses(), { Garden: "atlas", "Lisbon trip": "atlas", Recipes: "atlas", Taxes: "reader" }, "Undo gives each room back the one it had");
	ok("one press gives it to all rooms, and Undo takes that back");

	// A room that answers just now stays, and says why; the others change.
	let release = () => {};
	hold = new Promise<void>((resolve) => { release = resolve; });
	const other = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
	await watchRoomReady(other);
	await openAppHome(other, baseUrl);
	await other.goto(`${baseUrl}/#/room/${idOf.get(RECIPES)}`);
	await roomReady(other);
	const count = asked.length;
	await other.locator("textarea").first().fill("And a dessert?");
	await sendFromBox(other);
	await waitUntil(() => asked.length > count, "Recipes is answering");
	await group.getByRole("button", { name: "Use it in all rooms too" }).click();
	await group.getByText(`${RECIPES}:`).waitFor();
	same((await group.locator(".ai-in-all-rooms p").first().innerText()).replace(/\s+/g, " "), "Lisbon trip and Garden now use Reader too. Undo".replace("Lisbon trip and Garden", (await group.locator(".ai-in-all-rooms p").first().innerText()).startsWith("Garden") ? "Garden and Lisbon trip" : "Lisbon trip and Garden"), "the rooms that changed are named");
	await shot("4-one-stays");
	const now = await uses();
	same([now[RECIPES], now[LISBON], now[GARDEN]], ["atlas", "reader", "reader"], "the room that answers keeps its AI");
	release();
	hold = Promise.resolve();
	await other.close();
	ok("a room that is answering stays on its AI and says why");

	// The room under Settings goes on with its new AI, with nothing loaded again.
	await page.keyboard.press("Escape");
	await waitUntil(async () => /Reader/.test(await page.locator(".model-pick-trigger").first().innerText()), "the row under the room's message box names its new AI");
	await say("And one day in Sintra?", "Answer from reader.");
	ok("the room that stood under Settings answers with its new AI");

	// A room's AI has one place.
	await page.keyboard.press("ControlOrMeta+Shift+Comma");
	await page.locator(".settings-dialog").getByRole("button", { name: "Instructions" }).or(page.locator(".settings-dialog .room-settings-section").first()).first().waitFor();
	same(await page.locator(".settings-dialog .room-model-row").count(), 0, "Room settings has no second place for the room's AI, nor for who takes its notes");
	await shot("5-room-settings");
	ok("a room's AI is chosen under its message box only");

	// An account the rooms use is removed: the question names them, and each goes on with the AI picked there.
	await page.keyboard.press("Escape");
	await page.locator(".settings-dialog").waitFor({ state: "detached" });
	await openAiModels(page);
	await page.getByRole("button", { name: "Manage Acme", exact: true }).click();
	same((await page.locator(".ai-profile-menu [role=menuitem]").allInnerTexts()).filter((item) => item.startsWith("Remove")), ["Remove account…"], "one way to remove an account that is only its key");
	await page.getByRole("menuitem", { name: "Remove account…", exact: true }).click();
	const asks = await page.locator(".rooms-next-line").innerText();
	const [who, rest] = asks.split(/ and (?=new rooms use it)/);
	same([who!.split(", ").sort(), rest], [[GARDEN, LISBON, "Taxes"], "new rooms use it. What should they use instead?"], "the question names who uses it");
	await shot("6-remove");
	await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
	await page.locator(".ai-profile-menu").waitFor({ state: "detached" });
	same(await uses(), { Garden: "atlas", "Lisbon trip": "atlas", Recipes: "atlas", Taxes: "atlas" }, "every room that used it goes on with the one picked in the question, a chat under way too");
	same((await api("/api/ai/defaults")).defaults.conversation.effective.model, "atlas", "and so do new rooms");
	ok("an account the rooms use is removed: they go on with the AI picked in the question");

	// Nobody picked an AI for asking all rooms, so that goes along with the one for new rooms.
	await page.keyboard.press("Escape");
	await page.locator(".settings-dialog").waitFor({ state: "detached" });
	const asksWith = async (is: RegExp, what: string) => { await openAskAll(page); await waitUntil(async () => is.test(await page.locator(".memory-ask-box .model-pick-trigger").innerText()), what); await closeAskAll(page); };
	await asksWith(/^Atlas(?! Mini)/, "asking all rooms starts with the AI for new rooms");
	await openAiModels(page);
	await startWith("Atlas Mini");
	await waitUntil(async () => (await api("/api/ai/defaults")).defaults.conversation.effective.model === "atlas-mini", "new rooms start with it");
	await page.keyboard.press("Escape");
	await page.locator(".settings-dialog").waitFor({ state: "detached" });
	await asksWith(/^Atlas Mini/, "and goes on with the new one");
	same((await api("/api/memory/ask/model")).model, { provider: "northwind", model: "atlas-mini" }, "and that one answers there");
	ok("asking all rooms goes along with the AI for new rooms");
	console.log("new rooms ai ui smoke passed");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	providers.close();
}
process.exit(0);
