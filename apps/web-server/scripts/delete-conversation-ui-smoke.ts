// Delete conversation on the desktop, in the browser, at desktop and phone width:
// - W1 the room's ⋯ menu offers "Delete conversation" and nothing says Forget; its question names what goes and what
//   stays; Cancel deletes nothing; Room settings' row has the same name, and its line; the yes takes the messages off
//   the screen and opens the room's new conversation;
// - W2 a phone paired to the desktop, at phone width: the same name and question, and the yes;
// - W3 a shared server keeps its "Forget" and its question, with no "Delete conversation" [control];
// - R1 the yes whose answer is lost on the way back: the page follows the room to its new conversation, shows none of
//   the deleted words and saves nothing into the deleted conversation;
// - R2 a delete from elsewhere (another window, or the phone) while this page holds the room: the same;
// - R3 the page following a delete from elsewhere is slow, and the person goes into another room and types meanwhile:
//   that room and the words typed stay, and the deleted room's late answer opens nothing over them;
// - R5 two windows on one room, the older one left open, the newer one deletes: the older one follows too, with none of
//   the deleted words, and saves nothing into the deleted conversation.
// - R6 the same with the older window answering: its answer stops, and it goes on in the room's new conversation.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { chooseDeleteConversation, chooseForget, openAppHome, roomMenuItems, openSettingsHere } from "./smoke-open-app.js";
import { CONVERSATION_NOT_DELETED, CONVERSATION_DELETED_KEPT, CONVERSATION_DELETED_NOTICE, DELETE_CONVERSATION, DELETE_CONVERSATION_ROW_LINE, DELETE_CONVERSATION_TITLE, FORGET_CONVERSATION_BODY, deleteConversationBody } from "../../web-ui/src/forget-clears-words.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("delete conversation ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-delete-conversation-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const ANSWER = "Answer from claude-fake.";

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

// A message carrying it is answered only when the smoke lets it go: its answer is still running meanwhile.
const HOLD = "[HOLD]";
type HeldAnswer = { stopped: boolean };
const heldAnswers: HeldAnswer[] = [];
let letHeldGo: () => void = () => {};
const heldLetGo = new Promise<void>((resolve) => { letHeldGo = resolve; });

// A synthetic model that speaks the Anthropic stream and answers every message at once, but one carrying HOLD.
let calls = 0;
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}");
		calls += 1;
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: `msg_${calls}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		if (JSON.stringify((body.messages ?? []).at(-1) ?? "").includes(HOLD)) {
			const held: HeldAnswer = { stopped: false };
			heldAnswers.push(held);
			res.on("close", () => { if (!res.writableEnded) held.stopped = true; });
			await heldLetGo;
			if (held.stopped) return;
		}
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ANSWER } });
		sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
		sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

const ROOMS = { words: "Words Room", phone: "Phone Room", shared: "Shared Room", lost: "Lost Room", elsewhere: "Elsewhere Room", late: "Late Room", next: "Next Room", two: "Two Windows Room", answering: "Answering Room" } as const;
const roomIds = new Map<string, string>();

function isPreview(body: string | null): boolean {
	try { return JSON.parse(body ?? "").preview === true; } catch { return false; }
}

async function activeConversation(roomId: string): Promise<string | null> {
	const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/status`)).json() as { runtime?: { activeThreadId?: string | null } };
	return status.runtime?.activeThreadId ?? null;
}

// The words of the question on screen, and its red button.
async function questionWords(page: Page): Promise<{ text: string; red: string }> {
	const dialog = page.getByRole("alertdialog");
	await dialog.waitFor({ timeout: 15000 });
	const text = (await dialog.innerText()).replace(/\s+/g, " ").trim();
	const red = (await dialog.locator("button.danger, button.rs-btn-danger, button[data-danger]").allInnerTexts()).map((label) => label.trim()).join(" ");
	return { text, red };
}

type Device = "computer" | "phone" | "shared";

// A page on the room, signed in as each kind of device: a phone paired to the desktop and a shared server are told so by
// the page's own question of who it is, as the server of each answers it.
type Save = { conversation: string; body: string; landed: boolean };

async function openRoom(browser: Browser, room: string, device: Device): Promise<{ page: Page; close: () => Promise<void>; deletes: string[]; saves: Save[] }> {
	const options: BrowserContextOptions = device === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } };
	const context = await browser.newContext(options);
	if (device !== "computer") {
		const body = JSON.stringify(device === "phone" ? { remote: true, capability: "full", sharedServer: false } : { remote: false, capability: "full", sharedServer: true });
		await context.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body }));
	}
	const page = await context.newPage();
	// Each delete the page sends (a question's own count, a preview, deletes nothing), and each save, with the
	// conversation it names and whether it landed.
	const deletes: string[] = [];
	const saves: Save[] = [];
	const saveOf = new Map<unknown, Save>();
	page.on("request", (request) => {
		if (request.method() === "POST" && request.url().endsWith("/memento") && !isPreview(request.postData())) deletes.push(request.postData() ?? "");
		const named = request.method() === "PUT" ? /\/threads\/([^/?]+)$/.exec(new URL(request.url()).pathname) : null;
		if (!named) return;
		const save = { conversation: decodeURIComponent(named[1]), body: request.postData() ?? "", landed: false };
		saves.push(save);
		saveOf.set(request, save);
	});
	page.on("requestfinished", async (request) => {
		const save = saveOf.get(request);
		if (save && ((await request.response().catch(() => null))?.ok() ?? false)) save.landed = true;
	});
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").first().click();
	await page.locator("textarea").first().waitFor({ timeout: 15000 });
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
	return { page, close: () => context.close(), deletes, saves };
}

// A message and its answer, on screen and saved by the page, so the conversation holds words to delete and no save of
// them is still on its way.
async function talk(page: Page, roomId: string, saves: Save[], words: string): Promise<string> {
	await page.locator("textarea").first().fill(words);
	await sendFromBox(page);
	await page.locator(".messages").getByText(ANSWER).first().waitFor({ timeout: 30000 });
	const conversation = await activeConversation(roomId);
	assert(conversation, `${words}: the room has a conversation`);
	await waitUntil(() => saves.some((save) => save.conversation === conversation && save.landed && save.body.includes(words) && save.body.includes(ANSWER)), `${words}: the page saved the answer`, 15000);
	await waitUntil(() => saves.every((save) => save.landed), `${words}: no save is on its way`, 15000);
	return conversation;
}

// After a delete: the room is on a new conversation, the page shows it with none of the deleted words, and no save
// the page sent from `savesFrom` on names the deleted conversation.
async function onNewConversation(page: Page, roomId: string, deleted: string, words: string, saves: Save[], savesFrom: number, at: string): Promise<void> {
	await waitUntil(async () => { const now = await activeConversation(roomId); return !!now && now !== deleted; }, `${at}: the room is on a new conversation`, 15000);
	await waitUntil(async () => (await page.getByText(words).count()) === 0 && (await page.locator(".messages").getByText(ANSWER).count()) === 0, `${at}: the deleted words leave the screen`, 20000);
	// Also the room's own line in the sidebar, which holds its last answer; another room's may hold the same words. Said at the end, so the rows after it are still tried.
	await waitUntil(async () => (await page.locator(`.rooms-sidebar [data-room="${roomId}"]`).getByText(ANSWER).count()) === 0, `${at}: the deleted answer leaves the room's line in the sidebar`, 20000).catch((error: Error) => { leftInSidebar.push(error.message); });
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
	const fresh = await activeConversation(roomId);
	// The page goes on in the new conversation: a message there is answered and saved there.
	await talk(page, roomId, saves, `${at}: after the delete.`);
	same(await activeConversation(roomId), fresh, `${at}: the message after the delete goes to the room's new conversation`);
	const intoDeleted = saves.slice(savesFrom).filter((save) => save.conversation === deleted);
	same(intoDeleted.length, 0, `${at}: saves into the deleted conversation (${JSON.stringify(intoDeleted.map((save) => ({ landed: save.landed, body: save.body.slice(0, 300) })))})`);
	assert((await page.getByText(CONVERSATION_NOT_DELETED).count()) === 0, `${at}: no line says it couldn't be deleted`);
}

const leftInSidebar: string[] = [];

async function row(name: string, run: () => Promise<void>): Promise<void> {
	await run();
	console.log(`  ok  ${name}`);
}

try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const providerPort = (provider.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } },
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	for (const name of Object.values(ROOMS)) {
		const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(roomId, { conversation: { provider: "fake-claude", model: "claude-fake" } });
		roomIds.set(name, roomId);
	}

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const QUESTION = { text: `${DELETE_CONVERSATION_TITLE} ${deleteConversationBody()} Cancel ${DELETE_CONVERSATION}`, red: DELETE_CONVERSATION };
	const browser = await chromium.launch();
	try {
		for (const device of ["computer", "phone"] as const) {
			const room = device === "computer" ? ROOMS.words : ROOMS.phone;
			const name = device === "computer" ? "W1 at desktop width" : "W2 a paired phone at phone width";
			await row(`${name}: the ⋯ menu's "Delete conversation", its question, Cancel deletes nothing, the yes leaves the room on a new conversation`, async () => {
				const roomId = roomIds.get(room)!;
				const { page, close, deletes, saves } = await openRoom(browser, room, device);
				const words = `${name}: words to delete.`;
				const deleted = await talk(page, roomId, saves, words);
				const items = await roomMenuItems(page);
				assert(items.includes(DELETE_CONVERSATION), `${name}: the ⋯ menu offers ${DELETE_CONVERSATION}, got ${JSON.stringify(items)}`);
				same(items.filter((item) => /forget/i.test(item)), [], `${name}: ⋯ menu items naming Forget`);
				await chooseDeleteConversation(page);
				same(await questionWords(page), QUESTION, `${name}: the question`);
				await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
				await page.getByRole("alertdialog").waitFor({ state: "detached", timeout: 5000 });
				same(deletes.length, 0, `${name}: deletes a Cancel sent`);
				assert((await page.getByText(words).count()) > 0, `${name}: Cancel leaves the words on screen`);
				same(await activeConversation(roomId), deleted, `${name}: Cancel leaves the room on its conversation`);
				const from = saves.length;
				await chooseDeleteConversation(page);
				await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
				await onNewConversation(page, roomId, deleted, words, saves, from, name);
				same(deletes.length, 1, `${name}: deletes the yes sent`);
				await close();
			});
		}

		await row(`W1 Room settings: the row reads "${DELETE_CONVERSATION}" with its line, its button asks the same question, and no word says Forget`, async () => {
			const roomId = roomIds.get(ROOMS.words)!;
			const { page, close, deletes, saves } = await openRoom(browser, ROOMS.words, "computer");
			const deleted = await talk(page, roomId, saves, "Words for Room settings.");
			await openSettingsHere(page);
			await page.waitForSelector(".rs-shell", { timeout: 10000 });
			await page.locator(".settings-dialog").getByText("Archive or delete", { exact: true }).first().click();
			const pane = page.locator(".room-session-section");
			await pane.getByText(DELETE_CONVERSATION_ROW_LINE, { exact: true }).waitFor({ timeout: 10000 });
			const paneWords = (await pane.innerText()).replace(/\s+/g, " ");
			assert(paneWords.includes(DELETE_CONVERSATION), `the row names ${DELETE_CONVERSATION}: ${JSON.stringify(paneWords)}`);
			assert(!/forget/i.test(paneWords), `the row names Forget: ${JSON.stringify(paneWords)}`);
			await pane.getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			same(await questionWords(page), QUESTION, "the row's question");
			await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
			same(deletes.length, 0, "deletes a Cancel from the row sent");
			assert(await pane.isVisible(), "Cancel leaves Room settings open");
			// The yes stays in the room, as the menu's does, and says that it worked and what stays.
			const from = saves.length;
			await pane.getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await page.getByText(CONVERSATION_DELETED_NOTICE).waitFor({ timeout: 10000 });
			await page.getByText(CONVERSATION_DELETED_KEPT, { exact: true }).waitFor({ timeout: 5000 });
			await page.locator(".settings-dialog").waitFor({ state: "detached", timeout: 5000 });
			await onNewConversation(page, roomId, deleted, "Words for Room settings.", saves, from, "from Room settings");
			same(deletes.length, 1, "deletes the yes from the row sent");
			await close();
		});

		await row(`W3 a shared server keeps "Forget" and its question, and offers no "${DELETE_CONVERSATION}" [control]`, async () => {
			const roomId = roomIds.get(ROOMS.shared)!;
			const { page, close, deletes, saves } = await openRoom(browser, ROOMS.shared, "shared");
			await talk(page, roomId, saves, "Words on a shared server.");
			const items = await roomMenuItems(page);
			assert(items.includes("Forget"), `the ⋯ menu offers Forget, got ${JSON.stringify(items)}`);
			assert(!items.includes(DELETE_CONVERSATION), `the ⋯ menu offers ${DELETE_CONVERSATION}: ${JSON.stringify(items)}`);
			await chooseForget(page);
			const asked = await questionWords(page);
			assert(asked.text.startsWith(`Forget this conversation and start fresh? ${FORGET_CONVERSATION_BODY}`) && asked.text.endsWith("Cancel Forget") && asked.red === "Forget", `the shared server's question: ${JSON.stringify(asked)}`);
			await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
			same(deletes.length, 0, "deletes a Cancel sent");
			await close();
		});

		await row("R1 the yes whose answer is lost: the page follows the room to its new conversation, with none of the deleted words, and saves nothing into the deleted one", async () => {
			const roomId = roomIds.get(ROOMS.lost)!;
			const { page, close, saves } = await openRoom(browser, ROOMS.lost, "computer");
			const words = "Words whose delete answer is lost.";
			const deleted = await talk(page, roomId, saves, words);
			// The server deletes; its answer never reaches the page.
			await page.route("**/memento", async (route) => {
				if (isPreview(route.request().postData())) return route.continue();
				const answer = await route.fetch();
				assert(answer.ok(), `the delete went through on the server: ${answer.status()}`);
				await route.abort("connectionreset");
			});
			const from = saves.length;
			await chooseDeleteConversation(page);
			await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await onNewConversation(page, roomId, deleted, words, saves, from, "R1");
			await page.unroute("**/memento");
			await close();
		});

		await row("R5 two windows on one room: the newer one deletes, and the older one, left open, follows the room to its new conversation with none of the deleted words", async () => {
			const roomId = roomIds.get(ROOMS.two)!;
			const older = await openRoom(browser, ROOMS.two, "computer");
			const words = "Words both windows show.";
			const deleted = await talk(older.page, roomId, older.saves, words);
			const newer = await openRoom(browser, ROOMS.two, "computer");
			await newer.page.getByText(words).first().waitFor({ timeout: 15000 });
			const from = older.saves.length;
			await chooseDeleteConversation(newer.page);
			await newer.page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await waitUntil(async () => (await newer.page.getByText(words).count()) === 0, "R5: the deleted words leave the newer window", 20000);
			await newer.close();
			await onNewConversation(older.page, roomId, deleted, words, older.saves, from, "R5");
			await older.close();
		});

		await row("R6 two windows on one room, the older one answering: the newer one deletes, the older one's answer stops, and it goes on in the room's new conversation", async () => {
			const roomId = roomIds.get(ROOMS.answering)!;
			const older = await openRoom(browser, ROOMS.answering, "computer");
			const words = "Words said before the long answer.";
			const deleted = await talk(older.page, roomId, older.saves, words);
			const newer = await openRoom(browser, ROOMS.answering, "computer");
			await newer.page.getByText(words).first().waitFor({ timeout: 15000 });
			await older.page.locator("textarea").first().fill(`A long question. ${HOLD}`);
			await sendFromBox(older.page);
			await waitUntil(() => heldAnswers.length === 1, "R6: the older window's answer is running", 15000);
			// The page's own save of the long question lands before the delete, so a save after it is one the delete let through.
			await waitUntil(() => older.saves.some((save) => save.conversation === deleted && save.landed && save.body.includes(HOLD)) && older.saves.every((save) => save.landed), "R6: the long question is saved", 15000);
			const from = older.saves.length;
			await chooseDeleteConversation(newer.page);
			await newer.page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await waitUntil(async () => (await newer.page.getByText(words).count()) === 0, "R6: the deleted words leave the newer window", 20000);
			await newer.close();
			await waitUntil(() => heldAnswers[0]!.stopped, "R6: the older window's answer is stopped", 15000);
			await onNewConversation(older.page, roomId, deleted, words, older.saves, from, "R6");
			await older.close();
		});

		await row("R2 a delete from elsewhere while this page holds the room: the page follows the room to its new conversation, with none of the deleted words, and saves nothing into the deleted one", async () => {
			const roomId = roomIds.get(ROOMS.elsewhere)!;
			const { page, close, saves } = await openRoom(browser, ROOMS.elsewhere, "computer");
			const words = "Words deleted from another window.";
			const deleted = await talk(page, roomId, saves, words);
			const from = saves.length;
			// Another window's yes, as its page sends it: the question's count, then the delete with that count's key.
			const memento = `${baseUrl}/api/persistent-agents/${roomId}/memento`;
			const post = (body: unknown) => authedFetch(memento, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			const counted = await (await post({ conversationId: deleted, preview: true })).json() as { questionKey?: string };
			const done = await post({ conversationId: deleted, clears: counted.questionKey });
			assert(done.ok, `the other window's delete: ${done.status} ${await done.text()}`);
			await onNewConversation(page, roomId, deleted, words, saves, from, "R2");
			await close();
		});

		await row("R3 a delete from elsewhere followed late: the person, gone into another room and typing, stays there with the words typed", async () => {
			const roomId = roomIds.get(ROOMS.late)!;
			const { page, close, saves } = await openRoom(browser, ROOMS.late, "computer");
			const deleted = await talk(page, roomId, saves, "Words deleted while the page was slow.");
			// The page's read of the room's new conversation is held until the person is in the other room.
			let release: () => void = () => {};
			let held = false;
			const inFlight = new Set<unknown>();
			page.on("request", (request) => { if (!request.url().includes("/ws")) inFlight.add(request); });
			page.on("requestfinished", (request) => inFlight.delete(request));
			page.on("requestfailed", (request) => inFlight.delete(request));
			await page.route(new RegExp(`/api/persistent-agents/${roomId}/threads/[^/?]+$`), async (route) => {
				if (held || route.request().method() !== "GET" || route.request().url().endsWith(`/${deleted}`)) return route.continue();
				held = true;
				await new Promise<void>((resolve) => { release = resolve; });
				return route.continue();
			});
			const memento = `${baseUrl}/api/persistent-agents/${roomId}/memento`;
			const post = (body: unknown) => authedFetch(memento, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			const counted = await (await post({ conversationId: deleted, preview: true })).json() as { questionKey?: string };
			assert((await post({ conversationId: deleted, clears: counted.questionKey })).ok, "the other window's delete goes");
			await waitUntil(() => held, "the page reads the room's new conversation", 20000);
			await page.locator("aside.rooms-sidebar a.rooms-sidebar-row").filter({ hasText: ROOMS.next }).first().click();
			await page.locator(".topbar").getByText(ROOMS.next, { exact: true }).first().waitFor({ timeout: 15000 });
			const typed = "Words typed in the next room.";
			const box = page.locator("textarea").first();
			await box.fill(typed);
			release();
			// The held read's answer and whatever it would open have had their time: no request of the page in flight for a
			// second.
			let quietSince = Date.now();
			await waitUntil(() => {
				if (inFlight.size > 0) quietSince = Date.now();
				return Date.now() - quietSince >= 1000;
			}, "R3: the page is quiet", 20000);
			same(await page.locator(".topbar").getByText(ROOMS.next, { exact: true }).count() > 0, true, "R3: the page is still in the room the person went into");
			same(await page.locator(".topbar").getByText(ROOMS.late, { exact: true }).count(), 0, "R3: the deleted room did not open over it");
			same(await box.inputValue(), typed, "R3: the words typed stay in the box");
			await close();
		});
	} finally {
		await browser.close();
	}
	assert(leftInSidebar.length === 0, `deleted words stand in the sidebar: ${leftInSidebar.join("; ")}`);
	console.log("delete-conversation-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").split("\n").filter((line) => !line.includes("token=")).join("\n").slice(-6000));
	throw error;
} finally {
	letHeldGo();
	try { (provider as any).closeAllConnections?.(); } catch {}
	try { provider.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
