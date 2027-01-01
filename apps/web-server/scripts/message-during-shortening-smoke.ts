// A message sent while a long chat is being shortened waits, as one sent while
// the room answers does: it goes as soon as the shortening ends, in order, and
// nothing says it was not sent.
// After a shortening, deleting a message from before it takes its answer's
// thinking off the open page too, with no reload.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Page } from "playwright";
import { AgentSession } from "@exxeta/exxperts-runtime";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, keptPort } from "./smoke-server-process.js";
import { smokeServerArgs, startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { chooseDeleteConversation, chooseForget, openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { SHORTENING_REFUSED_FILES } from "../../web-ui/src/outgoing-messages.js";
import { DELETE_CONVERSATION } from "../../web-ui/src/forget-clears-words.js";
import { learningShown, pressLearning } from "./memory-panel-smoke-parts.js";
import { fromMore } from "./smoke-message-menu.js";
import { ROOM_STATE_HEADING } from "../src/room-state-message.js";
import { HELD_FULL_WORDS, HELD_SENT_ELSEWHERE_CODE, MAX_HELD_MESSAGES } from "../src/held-message-limits.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("message during shortening smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-message-during-shortening-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
/** Every file of the rooms with its words; one that goes while they are read is left out. */
const roomFiles = (): Array<{ file: string; text: string }> => fs.readdirSync(agentsRoot, { recursive: true }).map(String).flatMap((file) => {
	try {
		return [{ file, text: fs.readFileSync(path.join(agentsRoot, file), "utf8") }];
	} catch (error) {
		if (["ENOENT", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return [];
		throw error;
	}
});
const heldFiles = () => roomFiles().filter(({ file }) => file.includes("held-messages") && file.endsWith(".json"));
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;

const scripts = path.dirname(fileURLToPath(import.meta.url));

const killArm = path.join(tempRoot, "kill-armed");

// `killAfterHeld`: once `killArm` exists, the server dies just before its first write after a held message changed; a
// number n: just before the nth held list lands instead (kill-after-held-preload.mjs KILL_HELD_COMMIT). `shared`
// "tabs": a shared server where a person's second tab joins the room their first one opened.
// `awaySilence`: how long an answer nobody watches may send nothing before the room stops it.
async function startServer(shared: boolean | "tabs" = false, killAfterHeld: boolean | number = false, awaySilence?: number): Promise<void> {
	// A page may ask the room to hold its messages a moment before it takes them (testPromptStartDelayMs); on a shared server the
	// first tab's ask holds every tab's.
	const env = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_INTROSPECTION: "1", ...(killAfterHeld ? { KILL_ROOT: tempHome, KILL_ARM: killArm, ...(typeof killAfterHeld === "number" ? { KILL_HELD_COMMIT: String(killAfterHeld) } : {}) } : {}), ...(awaySilence ? { EXXETA_DETACHED_TURN_SILENCE_MS: String(awaySilence) } : {}) }) as NodeJS.ProcessEnv;
	const load = (file: string) => [pathToFileURL(path.join(scripts, file)).href];
	const extras = shared === "tabs" ? { imports: load("team-room-shared-server.ts") } : shared ? { shared } : killAfterHeld ? { nodeOnlyImports: load("kill-after-held-preload.mjs") } : undefined;
	server = !extras ? startSmokeServer({ env })
		: spawn(process.execPath, smokeServerArgs(path.resolve(scripts, "..", "..", ".."), env, extras), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: path.resolve(scripts, ".."), env }) as ReturnType<typeof startSmokeServer>;
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
}

const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Long Chat Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	// A small kept window, so a short conversation has something to shorten.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 5 } }), { mode: 0o600 });

	// A shortening that never ends: past the limit it is stopped, and a message waits until it can write no more. The runtime's
	// own session code, with no model; the clock jumps in place of the four minutes.
	{
		const { summaryBegins, summaryUnderWay } = await import("../src/room-session-end.js");
		const stuck = Object.create(AgentSession.prototype) as any;
		const stop = new AbortController();
		stuck.sessionManager = { getSessionId: () => "stuck-shortening" };
		stuck._autoCompactionAbortController = stop;
		summaryBegins(stuck);
		const realNow = Date.now;
		Date.now = () => realNow() + 4 * 60_000;
		let ended = false;
		void summaryUnderWay("stuck-shortening")!.then(() => { ended = true; });
		try {
			await waitUntil(() => ended || stop.signal.aborted, "the stuck shortening is stopped past the limit", 10_000);
			assert(stop.signal.aborted, "the shortening was stopped past the limit, not left running");
			// Long after the stop too: a shortening begun meanwhile would let the stopped one write after all.
			Date.now = () => realNow() + 60 * 60_000;
			await new Promise((resolve) => setTimeout(resolve, 1000));
			assert(!ended, "the message goes on waiting until the stopped shortening has ended");
		} finally {
			Date.now = realNow;
		}
		stuck._autoCompactionAbortController = undefined;
		await waitUntil(() => ended, "the message goes once the stopped shortening has ended", 10_000);
	}

	await startServer();
	const lockTakenAt = async () => Number(((await requestJson("/api/persistent-agents")).body as Array<{ id: string; activeLock?: { acquiredAt?: number } | null }>).find((room) => room.id === agentId)?.activeLock?.acquiredAt ?? 0);

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const openRoom = async (page: Page) => {
			const before = await lockTakenAt();
			await page.goto(`${baseUrl}/#/room/${agentId}`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			await waitUntil(async () => (await lockTakenAt()) > before, "the window's connection is ready");
			// The server has the connection a moment before the page hears that it is open, and a message sent on it by hand then is refused.
			await waitUntil(() => page.evaluate(() => (window as any).__socket?.readyState === WebSocket.OPEN), "the window knows that its connection is open");
		};
		const shows = (page: Page, text: string) => page.locator(".bubble-row.user:not(.queued)", { hasText: text });

		await ctx.addInitScript(() => {
			const page = window as any;
			page.__refused = 0;
			page.WebSocket = class extends WebSocket {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(page.__promptDelay ? `${url}${String(url).includes("?") ? "&" : "?"}testPromptStartDelayMs=${page.__promptDelay}` : url, protocols);
					page.__socket = this;
					this.addEventListener("message", (event) => { if (/"type":"ready"/.test(String(event.data))) page.__ready = true; });
					this.addEventListener("message", (event) => { if (/^\{"type":"ready"/.test(String(event.data))) page.__readyFor = JSON.parse(String(event.data)).conversationId; });
					this.addEventListener("message", (event) => { if (/"id":"u-many-\d+".*"next":true/.test(String(event.data))) page.__refused += 1; });
				}
			};
		});
		const a = await ctx.newPage();
		let shortenings = 0;
		a.on("websocket", (ws) => ws.on("framereceived", (frame) => {
			if (String(frame.payload).includes('"type":"compaction_start"')) shortenings += 1;
		}));
		await openAppHome(a, baseUrl);
		await openRoom(a);
		const say = async (page: Page, text: string) => {
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
		};
		const send = (text: string) => say(a, text);
		const notSent = async () => (await a.getByText("send your message in a moment").count()) + (await a.getByText("Not sent", { exact: true }).count());
		await send("Hello.");
		await waitUntil(() => gateway.asked === 1, "the first message is answered");
		await waitForTurnSettled(requestJson, agentId, "the first answer has ended");

		// What a message says while the chat is shortened, held until `release`: two sent, in order, after the next answer.
		const duringShortening = async (label: string, start: () => Promise<void>, askedAgain = false) => {
			let release = () => {};
			gateway.others = new Promise<void>((resolve) => { release = resolve; });
			const summaries = gateway.summariesAsked;
			const before = shortenings;
			gateway.readTokens = 195_000;
			await start();
			await a.getByText("Shortening the conversation so far").first().waitFor({ timeout: 20_000 });
			await waitUntil(() => gateway.summariesAsked > summaries, `${label}: the summary is asked for`);
			gateway.readTokens = 150;
			const asked = gateway.asked;
			const first = `${label}, sent while it shortens.`;
			const second = `${label}, and one more.`;
			await send(first);
			await send(second);
			// Longer than the room waits for an answer that just ended to wind down.
			await a.waitForTimeout(2500);
			assert(await notSent() === 0, `${label}: nothing says a message sent during the shortening was not sent`);
			if (label === "After an answer") assert(await a.getByRole("button", { name: "Send now" }).count() === 0, `${label}: no Send now, which could do nothing yet`);
			assert(gateway.asked === asked, `${label}: the messages wait while the chat is shortened`);
			// The request that was too long is asked again after the shortening: a model takes its time over it.
			let answerAgain = () => {};
			if (askedAgain) gateway.answers = new Promise<void>((resolve) => { answerAgain = resolve; });
			release();
			if (askedAgain) {
				await waitUntil(() => gateway.asked > asked, `${label}: the request is asked again`);
				await a.waitForTimeout(2500);
				assert(await notSent() === 0, `${label}: nothing says a message was not sent while the request is asked again`);
				assert(gateway.asked === asked + 1, `${label}: the messages wait for the answer asked again`);
				// It is the same answer still: the page keeps Stop, so it sends no message of its own beside it.
				assert(await a.locator(".stop-btn").count() === 1, `${label}: the answer still runs while the request is asked again`);
				gateway.answers = Promise.resolve();
				answerAgain();
			}
			await waitUntil(() => (gateway.said.at(-1) ?? "").includes(second), `${label}: the waiting messages are sent once the shortening ends`);
			await waitForTurnSettled(requestJson, agentId, `${label}: the waiting messages are answered`);
			const said = gateway.said.at(-1) ?? "";
			assert(said.includes(first) && said.indexOf(first) < said.indexOf(second), `${label}: both reach the assistant, in order`);
			await waitUntil(async () => (await shows(a, first).count()) === 1 && (await shows(a, second).count()) === 1, `${label}: both show as sent, once`);
			assert(await notSent() === 0, `${label}: nothing says they were not sent`);
			assert(shortenings === before + 1, `${label}: the chat is shortened once, got ${shortenings - before}`);
		};
		await duringShortening("After an answer", () => send("Read everything again."));
		// An answer that says nothing after its step is asked again, and the chat is shortened before that.
		await duringShortening("Before an answer asked again", async () => {
			gateway.legs = [[{ name: "memory_recall", arguments: { query: "code" } }]];
			gateway.words = [""];
			await send("Search, then say nothing.");
		});
		// A request too long for the model is shortened inside its own answer: a message sent meanwhile waits for it too.
		gateway.readTokens = 150;
		gateway.failNext = "prompt is too long: 250000 tokens > 200000 maximum";
		await duringShortening("After a request too long", () => send("Read this very long thing."), true);

		// A Stop pressed as the answer ended, so the server hears it while that shortening runs: nothing is asked of the model any more.
		let end = () => {};
		gateway.others = new Promise<void>((resolve) => { end = resolve; });
		gateway.legs = [[{ name: "memory_recall", arguments: { query: "code" } }]];
		gateway.words = [""];
		gateway.readTokens = 195_000;
		const summariesBefore = gateway.summariesAsked;
		await send("Search once more, then say nothing.");
		await waitUntil(() => gateway.summariesAsked > summariesBefore, "the summary before the repeat is asked for");
		gateway.readTokens = 150;
		const askedBefore = gateway.asked;
		await a.evaluate(() => (window as any).__socket.send(JSON.stringify({ type: "abort" })));
		end();
		gateway.others = Promise.resolve();
		await waitForTurnSettled(requestJson, agentId, "the stopped answer has ended");
		await a.waitForTimeout(3000);
		assert(!gateway.said.slice(askedBefore).some((said) => said.lastIndexOf("[INTERNAL_") > said.lastIndexOf("Search once more")), "after Stop the model is not asked for the missing answer");

		// Starts a shortening after an answer and holds it open until the returned call.
		const shorten = async (page: Page, text: string): Promise<() => void> => {
			let release = () => {};
			gateway.others = new Promise<void>((resolve) => { release = resolve; });
			gateway.readTokens = 195_000;
			// The summary alone counts: a server just started also asks which models the gateway has. Taken for the summary, that
			// set the size back before the answer had told it, and nothing was shortened.
			const summaries = gateway.summariesAsked;
			await say(page, text);
			await waitUntil(() => gateway.summariesAsked > summaries, `the summary after "${text}" is asked for`, 60_000);
			gateway.readTokens = 150;
			await waitForTurnSettled(requestJson, agentId, `the answer to "${text}" has ended`);
			return () => { release(); gateway.others = Promise.resolve(); };
		};
		const queued = (page: Page, text: string | RegExp) => page.locator(".bubble-row.user.queued", { hasText: text });
		const answeredOnce = async (text: string) => {
			await waitUntil(() => (gateway.said.at(-1) ?? "").includes(text), `"${text}" reaches the assistant`, 30_000);
			await waitForTurnSettled(requestJson, agentId, `"${text}" is answered`);
			assert((gateway.said.at(-1) ?? "").split(text).length === 2, `"${text}" is in the chat the assistant reads once`);
		};

		// At phone width too.
		await a.setViewportSize({ width: 390, height: 844 });
		await duringShortening("On a phone", () => send("Read everything on the phone."));
		await a.setViewportSize({ width: 1280, height: 900 });

		// A message sent the moment the shortening has ended is taken: the room no longer counts the summary as being written.
		const freed = await shorten(a, "Shorten, then take the next one at once.");
		await a.evaluate(() => {
			const page = window as any;
			page.__handedBack = false;
			// Once: the later rows' shortenings end on this page too.
			let sent = false;
			page.__socket.addEventListener("message", (event: MessageEvent) => {
				const data = String(event.data);
				if (!sent && data.includes('"type":"compaction_end"')) {
					sent = true;
					page.__socket.send(JSON.stringify({ type: "prompt", id: "u-right-after", text: "Right after the shortening." }));
				}
				if (data.includes('"id":"u-right-after"') && data.includes('"next":true')) page.__handedBack = true;
			});
		});
		freed();
		const handedBack = () => a.evaluate(() => Boolean((window as any).__handedBack));
		await waitUntil(async () => (gateway.said.at(-1) ?? "").includes("Right after the shortening.") || await handedBack(), "the message sent as the shortening ends is taken or handed back", 30_000);
		assert(!(await handedBack()), "a message sent as the shortening ends is not handed back");
		await answeredOnce("Right after the shortening.");

		// A message that waited for the shortening can be edited once it is answered, as any newest one: the shortening cut only
		// what came before it.
		let release = await shorten(a, "Read it for the edit.");
		await send("Edit me later.");
		await queued(a, "Edit me later.").waitFor();
		release();
		await answeredOnce("Edit me later.");
		const edited = shows(a, "Edit me later.");
		await waitUntil(async () => (await edited.getByRole("button", { name: "Edit", exact: true }).count()) === 1, "a message that waited for a shortening can be edited once answered", 10_000);
		// The chat still follows its newest answer: a hover meanwhile stops it halfway, with the button under the box.
		await waitUntil(() => a.evaluate(() => { const chat = document.querySelector(".messages")!; return chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 2; }), "the chat stands at its end", 10_000);
		// On a busy computer it can move once more under the resting mouse, which then lies beside the message: a person points at it again.
		await waitUntil(async () => {
			await edited.hover();
			return edited.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 2_000 }).then(() => true, () => false);
		}, "the pencil of a message under the mouse can be pressed", 20_000);
		await a.getByLabel("Edit your message").fill("Edited after the shortening.");
		await a.getByLabel("Edit your message").press("Enter");
		await answeredOnce("Edited after the shortening.");

		// Sent in a second window, which did not start the shortening: it waits there too, and goes once, after it.
		const b = await ctx.newPage();
		await openAppHome(b, baseUrl);
		await openRoom(b);
		release = await shorten(a, "Read it with two windows open.");
		const askedWithTwo = gateway.asked;
		await say(b, "Sent in the second window.");
		await queued(b, "Sent in the second window.").waitFor();
		await b.waitForTimeout(2500);
		assert(gateway.asked === askedWithTwo, "a message sent in a second window waits for the shortening");
		assert(await b.getByText("Not sent").count() === 0, "nothing in the second window says it was not sent");
		release();
		await answeredOnce("Sent in the second window.");
		await b.close();

		// Reloaded while its message waits: it is there, queued, and Send now sends it once the shortening has ended.
		release = await shorten(a, "Read it before the reload.");
		await send("Waits when the page goes.");
		await queued(a, "Waits when the page goes.").waitFor();
		await a.reload();
		await a.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		await queued(a, "Waits when the page goes.").waitFor();
		assert(await notSent() === 0, "a message waiting at a reload reads as one that failed");
		const askedAtReload = gateway.asked;
		await queued(a, "Waits when the page goes.").getByRole("button", { name: "Send now" }).click();
		await a.waitForTimeout(2500);
		assert(gateway.asked === askedAtReload, "Send now waits for the shortening too");
		release();
		await answeredOnce("Waits when the page goes.");
		await waitUntil(async () => (await shows(a, "Waits when the page goes.").count()) === 1 && (await queued(a, "Waits when the page goes.").count()) === 0, "it shows once, sent");

		// While it waits, the person can take a message back: removed, it never goes; edited, its new words do.
		release = await shorten(a, "Read it before the take-back.");
		await send("Remove me while I wait.");
		await queued(a, "Remove me while I wait.").hover();
		await queued(a, "Remove me while I wait.").getByRole("button", { name: "Remove", exact: true }).click();
		await send("The wrong words.");
		await queued(a, "The wrong words.").hover();
		await queued(a, "The wrong words.").getByRole("button", { name: "Edit", exact: true }).click();
		await waitUntil(async () => (await a.locator("textarea").first().inputValue()) === "The wrong words.", "Edit puts a waiting message's words in the box", 10_000);
		await send("The right words.");
		await queued(a, "The right words.").waitFor();
		release();
		await answeredOnce("The right words.");
		assert(!gateway.said.at(-1)!.includes("Remove me while I wait.") && !gateway.said.at(-1)!.includes("The wrong words."), "what was taken back while it waited never reaches the assistant");

		// Its page reopened while the chat is shortened after its answer, as the room's only page, and a message sent the moment
		// it is back: it goes by itself once the room takes messages, answered once, with nothing pressed.
		{
			const words = "Sent the moment the page is back.";
			release = await shorten(a, "Read it before the page comes back.");
			let readyTakes: unknown = "not heard";
			let reopening = true;
			a.on("websocket", (ws) => ws.on("framereceived", (frame) => {
				const text = String(frame.payload);
				if (reopening && /"type":"ready"/.test(text)) {
					readyTakes = JSON.parse(text).takesMessages;
					reopening = false;
				}
			}));
			await a.reload();
			await waitUntil(() => a.evaluate(() => (window as any).__ready === true), "the reopened page has heard how the room stands", 30_000);
			await a.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			const askedAtReopen = gateway.asked;
			await send(words);
			await waitUntil(async () => gateway.asked > askedAtReopen || (await queued(a, words).count()) === 1, "the message sent at once is taken or waits", 30_000);
			const waited = gateway.asked === askedAtReopen;
			console.log(`  reopened during the shortening: ready said takesMessages ${JSON.stringify(readyTakes)}; the message ${waited ? "waited on the page" : "went at once"}`);
			release();
			await answeredOnce(words);
			await waitUntil(async () => (await shows(a, words).count()) === 1 && (await queued(a, words).count()) === 0, "the message sent at once shows once, sent");
			assert(await notSent() === 0, "nothing says the message sent at once was not sent");
			assert(gateway.said.slice(askedAtReopen).filter((said) => said.split(words).length === 2).length >= 1 && gateway.said.slice(askedAtReopen).every((said) => said.split(words).length <= 2), "the message sent at once reaches the assistant once in each request");
		}

		// A message whose answer thought first, then a shortening that closes a part of the chat with the page open: the
		// message moves to the earlier part with its thinking beside it. Deleted from there, no reload, nothing of that
		// answer's thinking is left.
		{
			const words = "Think about PG8301.";
			[gateway.thoughts, gateway.thoughtPauseMs] = [["Weighing PG8301 quietly"], 4_000];
			await send(words);
			// Opened while it thinks: a thought that is over has no line of its own.
			await a.locator('.wk-thought .wk-head[aria-expanded="false"]').click();
			await answeredOnce(words);
			gateway.thoughtPauseMs = 0;
			await a.getByText("Weighing PG8301 quietly").waitFor();
			const moved = a.waitForResponse((response) => response.url().includes("/earlier?before="), { timeout: 60_000 });
			release = await shorten(a, "Read it before the part closes.");
			release();
			await moved;
			await waitForTurnSettled(requestJson, agentId, "the shortening has ended");
			const closed = a.locator('.wk-head[aria-expanded="false"], .wk-open[aria-expanded="false"]');
			const openThoughts = async () => {
				for (let n = 0; (await closed.count()) > 0; n += 1) {
					assert(n < 20, "a thought does not open");
					await closed.first().click();
				}
				return a.locator("body").innerText();
			};
			assert((await openThoughts()).includes("Weighing PG8301 quietly"), "the answer's thinking moved with it to the part that closed");
			const mineHere = a.locator(".bubble-row.user", { hasText: words });
			await fromMore(mineHere, "Delete…");
			await a.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
			await mineHere.waitFor({ state: "detached" });
			assert(!(await openThoughts()).includes("PG8301"), "nothing of the deleted answer's thinking is left after the part closed");
		}

		// A message not sent, with a file: Try again during a shortening leaves it as it is, and after it the file goes too.
		await a.locator(".composer-attach-input").first().setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Monday.\n") });
		await a.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15_000 });
		gateway.failNext = true;
		await send("What do the notes say?");
		const refused = a.locator("[data-not-sent]", { hasText: "What do the notes say?" });
		await refused.waitFor({ timeout: 20_000 });
		release = await shorten(a, "Read it before the file goes.");
		await refused.getByRole("button", { name: "Try again" }).click();
		await a.getByText(SHORTENING_REFUSED_FILES, { exact: true }).waitFor({ timeout: 10_000 });
		assert(await refused.locator(".user-attachment-chip", { hasText: "notes.txt" }).count() === 1, "a message with a file stays not sent, with its file, while the chat is shortened");
		release();
		await waitUntil(async () => {
			if (await refused.count() === 0) return true;
			await refused.getByRole("button", { name: "Try again" }).click({ timeout: 1000 }).catch(() => {});
			return false;
		}, "its Try again sends it once the shortening has ended", 30_000);
		await answeredOnce("What do the notes say?");
		assert(gateway.said.at(-1)!.includes("[FILE ATTACHED: notes.txt"), "its file goes with it");
		assert(await a.getByText(SHORTENING_REFUSED_FILES, { exact: true }).count() === 0, "the box no longer says files wait");

		// Deleted by its own page while a message waits: it goes with the conversation, as one queued during an answer does.
		// The desktop's menu says Delete conversation, a shared server's Forget.
		const waitThenForget = async (page: Page, words: string, shared = false): Promise<void> => {
			const yes = shared ? "Forget" : DELETE_CONVERSATION;
			const drop = await shorten(page, "Read everything before it is forgotten.");
			await say(page, words);
			await queued(page, words).waitFor();
			const conversationId = (await requestJson(`/api/persistent-agents/${agentId}/status`)).body.activeThread?.threadId;
			await (shared ? chooseForget : chooseDeleteConversation)(page);
			// Asked to hold the words again and again while the Forget runs, as a page does whose frames come late: none may stay.
			if (shared) await page.evaluate((text) => {
				const socket = (window as any).__socket as WebSocket;
				const timer = setInterval(() => socket.readyState === 1 ? socket.send(JSON.stringify({ type: "hold", messages: [{ id: "u-late", text }] })) : clearInterval(timer), 1);
			}, words);
			await page.getByRole("alertdialog").getByRole("button", { name: yes, exact: true }).click();
			await waitUntil(async () => (await requestJson(`/api/persistent-agents/${agentId}/status`)).body.activeThread?.threadId !== conversationId, "the conversation is forgotten", 30_000);
			drop();
			await waitForTurnSettled(requestJson, agentId, "the room is idle after the Forget");
			// The new conversation needs something to shorten; once it has answered, nothing of the old one is still on its way.
			// A press while the page still goes over to it leaves the words in the box.
			await page.locator(".empty-chat").waitFor({ timeout: 30_000 });
			const newConversationId = (await requestJson(`/api/persistent-agents/${agentId}/status`)).body.activeThread?.threadId;
			await waitUntil(() => page.evaluate((id) => (window as any).__readyFor === id, newConversationId), "the page is on the new conversation", 30_000);
			await say(page, "A new start.");
			await answeredOnce("A new start.");
			const holding = roomFiles().filter(({ text }) => text.includes(words));
			assert(holding.length === 0, `the message waiting when its page forgot the conversation is gone: ${holding.map(({ file }) => file).join(", ")}`);
			assert(await page.locator(".bubble-row.user", { hasText: words }).count() === 0, "nor is it on the page");
		};
		await waitThenForget(a, "Deleted while it waits.");

		// The server is killed while a message waits, its page gone: after the restart it is there, queued, never as sent.
		release = await shorten(a, "Read it before the kill.");
		await send("The code word is OSPREY.");
		await queued(a, "The code word is OSPREY.").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("OSPREY")), "the waiting message is on disk");
		await a.close();
		const gone = new Promise((resolve) => server!.once("exit", resolve));
		server!.kill("SIGKILL");
		await gone;
		release();
		await startServer();
		const c = await ctx.newPage();
		await openAppHome(c, baseUrl);
		await openRoom(c);
		await queued(c, "The code word is OSPREY.").waitFor({ timeout: 30_000 });
		assert(await shows(c, "The code word is OSPREY.").count() === 0, "a message that waited when the server was killed does not show as sent");
		await queued(c, "The code word is OSPREY.").getByRole("button", { name: "Send now" }).click();
		await answeredOnce("The code word is OSPREY.");
		await c.close();

		// The server is killed once the shortening has ended, while the message that waited is on its way and not yet taken: after
		// the restart it is still there, and goes once.
		const slow = await ctx.newPage();
		await slow.addInitScript(() => { (window as any).__promptDelay = 4000; });
		let sentAt = 0;
		slow.on("websocket", (ws) => ws.on("framesent", (frame) => {
			if (String(frame.payload).includes('"type":"prompt"') && String(frame.payload).includes("HERON")) sentAt = Date.now();
		}));
		await openAppHome(slow, baseUrl);
		await openRoom(slow);
		release = await shorten(slow, "Read it before the slow send.");
		await say(slow, "The code word is HERON.");
		await queued(slow, "The code word is HERON.").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("HERON")), "the waiting message is on disk");
		release();
		await waitUntil(() => sentAt > 0, "the waiting message is sent once the shortening has ended", 30_000);
		// Well inside the room's hold of it.
		await slow.waitForTimeout(1500);
		await slow.close();
		const killed = new Promise((resolve) => server!.once("exit", resolve));
		server!.kill("SIGKILL");
		await killed;
		await startServer();
		const back = await ctx.newPage();
		await openAppHome(back, baseUrl);
		await openRoom(back);
		await waitUntil(async () => (await queued(back, "The code word is HERON.").count()) === 1, "a message on its way when the server was killed is still there after the restart", 30_000);
		await queued(back, "The code word is HERON.").getByRole("button", { name: "Send now" }).click();
		await answeredOnce("The code word is HERON.");
		await back.close();

		// Killed as the room takes it, just after its held copy goes: its words are already kept with the answer, and after the
		// restart it is there once.
		await stopSmokeServer(server);
		await startServer(false, true);
		const cut = await ctx.newPage();
		await openAppHome(cut, baseUrl);
		await openRoom(cut);
		release = await shorten(cut, "Read it before the cut.");
		await say(cut, "The code word is PLOVER.");
		await queued(cut, "The code word is PLOVER.").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("PLOVER")), "the waiting message is on disk");
		let cutDown = false;
		server!.once("exit", () => { cutDown = true; });
		fs.writeFileSync(killArm, "");
		release();
		await waitUntil(() => cutDown, "the server is killed as the waiting message is taken", 30_000);
		fs.rmSync(killArm);
		await cut.close();
		await startServer(false, false, 3000);
		const afterCut = await ctx.newPage();
		await openAppHome(afterCut, baseUrl);
		await openRoom(afterCut);
		const plover = afterCut.locator(".bubble-row.user", { hasText: "The code word is PLOVER." });
		await waitUntil(async () => (await plover.count()) > 0, "a message taken as the server was killed is still there after the restart", 30_000);
		assert(await plover.count() === 1, "a message taken as the server was killed shows once after the restart");
		if (await queued(afterCut, "The code word is PLOVER.").count()) {
			await queued(afterCut, "The code word is PLOVER.").getByRole("button", { name: "Send now" }).click();
			await answeredOnce("The code word is PLOVER.");
		}
		await afterCut.close();

		// An Edit of a held message while the chat is shortened: its new words are held before the words they replace go. The
		// server is killed just before the second held list lands after the Send (where the old words had gone and the new
		// ones were not yet held), or at once after the first one; after the restart one of the two is there.
		await stopSmokeServer(server);
		await startServer(false, 2);
		const editing = await ctx.newPage();
		await openAppHome(editing, baseUrl);
		await openRoom(editing);
		release = await shorten(editing, "Read it before the edit.");
		await say(editing, "The words before the edit, SWIFT.");
		await queued(editing, "SWIFT").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("SWIFT")), "the waiting message is on disk");
		await editing.reload();
		await queued(editing, "SWIFT").hover({ timeout: 30_000 });
		await queued(editing, "SWIFT").getByRole("button", { name: "Edit", exact: true }).click();
		await waitUntil(async () => (await editing.locator("textarea").first().inputValue()).includes("SWIFT"), "Edit puts the held message's words in the box", 10_000);
		let editDown = false;
		const editServer = server!;
		editServer.once("exit", () => { editDown = true; });
		fs.writeFileSync(killArm, "");
		await say(editing, "The edited words, TERN.");
		await waitUntil(() => editDown || heldFiles().some(({ text }) => text.includes("TERN")), "the edit is held, or the server is killed as it goes", 30_000);
		if (!editDown) {
			process.kill(editServer.pid!, "SIGKILL");
			await waitUntil(() => editDown, "the server is killed after the edit is held", 30_000);
		}
		fs.rmSync(killArm);
		release();
		await editing.close();
		await startServer(false);
		const afterEdit = await ctx.newPage();
		await openAppHome(afterEdit, baseUrl);
		await openRoom(afterEdit);
		const either = queued(afterEdit, /SWIFT|TERN/);
		await waitUntil(async () => (await either.count()) > 0, "an edit of a held message, killed as it was sent, keeps its old words or its new ones after the restart", 30_000);
		while (await either.count()) {
			await either.first().hover();
			await either.first().getByRole("button", { name: "Remove", exact: true }).click();
		}
		// The shortening the kill cut off runs again before the next answer: it ends here, not in a later row.
		await say(afterEdit, "After the edit.");
		await answeredOnce("After the edit.");
		await afterEdit.close();

		// A message that waited for a shortening is sent in place of its held copy as the page hears that the room takes
		// messages again, and the room, still shortening, hands it back to wait: the held copy goes only with the message's
		// words held again in the same write. The server is killed just before the second held list lands after the send
		// (where the held copy had gone and the page had not held the words again), or once the page has them back as
		// waiting; after the restart they are there, once.
		await stopSmokeServer(server);
		await startServer(false, 2);
		const lark = await ctx.newPage();
		let roomSaysItTakes = () => {};
		let larkHandedBack = false;
		await lark.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			roomSaysItTakes = () => ws.send(JSON.stringify({ type: "room_takes_messages", now: true }));
			toServer.onMessage((message) => {
				if (String(message).includes('"turn_running"') && String(message).includes('"next":true')) larkHandedBack = true;
				ws.send(message);
			});
			ws.onMessage((message) => toServer.send(message));
			toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
			ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
		});
		await openAppHome(lark, baseUrl);
		await openRoom(lark);
		release = await shorten(lark, "Read it before the hand-back.");
		await say(lark, "The code word is LARK.");
		await queued(lark, "LARK").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("LARK")), "the waiting message is on disk");
		let larkDown = false;
		const larkServer = server!;
		larkServer.once("exit", () => { larkDown = true; });
		fs.writeFileSync(killArm, "");
		roomSaysItTakes();
		await waitUntil(async () => larkDown || (larkHandedBack && (await queued(lark, "LARK").count()) === 1 && heldFiles().some(({ text }) => text.includes("LARK"))), "the handed-back message waits again, or the server is killed as it goes", 30_000);
		if (!larkDown) {
			process.kill(larkServer.pid!, "SIGKILL");
			await waitUntil(() => larkDown, "the server is killed after the message waits again", 30_000);
		}
		assert(larkHandedBack, "the room, still shortening, handed the message back to wait");
		fs.rmSync(killArm);
		release();
		await lark.close();
		await startServer(false);
		const afterLark = await ctx.newPage();
		await openAppHome(afterLark, baseUrl);
		await openRoom(afterLark);
		const larkWords = afterLark.locator(".bubble-row.user", { hasText: "The code word is LARK." });
		await waitUntil(async () => (await larkWords.count()) > 0, "a message handed back to wait, killed before the page held it again, is still there after the restart", 30_000);
		assert(await larkWords.count() === 1, `a message handed back to wait shows once after the restart, got ${await larkWords.count()}`);
		await larkWords.hover();
		await larkWords.getByRole("button", { name: "Remove", exact: true }).click();
		await say(afterLark, "After the hand-back.");
		await answeredOnce("After the hand-back.");
		assert(!gateway.said.at(-1)!.includes("LARK"), "the removed message never reaches the assistant");
		await afterLark.close();
		await stopSmokeServer(server);
		await startServer(false, false, 3000);

		// Two windows on the desktop: a message queued with Memory on in one, then sent on with Memory off from its held copy
		// in the other, which turns Memory on again and closes. The first window's own copy goes once the shortening ends, in
		// place of the held one: Memory off still holds, so its words are never learned.
		const first = await ctx.newPage();
		const pipitSentUnder: string[] = [];
		await first.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			toServer.onMessage((message) => ws.send(message));
			ws.onMessage((message) => {
				const text = String(message);
				if (text.includes('"type":"prompt"') && text.includes("PIPIT")) pipitSentUnder.push(String(JSON.parse(text).id));
				toServer.send(message);
			});
			toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
			ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
		});
		await openAppHome(first, baseUrl);
		await openRoom(first);
		const setMemory = async (page: Page, off: boolean) => {
			await openRoomPanel(page, "Memory");
			await waitUntil(async () => (await learningShown(page)) !== null, "the room's Learning switch shows");
			if ((await learningShown(page)) === off) await pressLearning(page);
			await waitUntil(async () => (await learningShown(page)) === !off, `Memory is ${off ? "off" : "on"} in the window`);
		};
		await setMemory(first, false);
		release = await shorten(first, "Read it before the second window sends it on.");
		await say(first, "The code word is PIPIT.");
		await queued(first, "PIPIT").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("PIPIT")), "the waiting message is on disk");
		const second = await ctx.newPage();
		await openAppHome(second, baseUrl);
		await openRoom(second);
		await queued(second, "PIPIT").waitFor({ timeout: 30_000 });
		await setMemory(second, true);
		await queued(second, "PIPIT").hover();
		await queued(second, "PIPIT").getByRole("button", { name: "Send now" }).click();
		const heldPipit = () => heldFiles().flatMap(({ text }) => (JSON.parse(text).messages ?? []) as Array<{ text: string; memoryOff?: boolean }>).find((message) => message.text.includes("PIPIT"));
		await waitUntil(() => heldPipit()?.memoryOff === true, "sent on with Memory off, its held copy is marked off", 30_000);
		await setMemory(second, false);
		await second.close();
		release();
		await answeredOnce("The code word is PIPIT.");
		const pipitOff = roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).find(([id]) => id === pipitSentUnder.at(-1))?.[1];
		assert(pipitOff === true, `a held copy marked Memory off keeps the message off when another window sends its own copy in its place, got ${JSON.stringify(pipitOff)}`);
		await first.close();
		await stopSmokeServer(server);
		await startServer(false, false, 3000);

		// The same, with the first window's copy already on its way: the room holds it as it arrives (as a one-chat room's
		// shortening before a message does), and meanwhile the second window marks the held copy Memory off, as its page holds
		// it when the room can't take a message yet, and closes. The copy goes with the mark its held one has as it goes.
		const delayed = await ctx.newPage();
		await delayed.addInitScript(() => { (window as any).__promptDelay = 6000; });
		const ploverSentUnder: string[] = [];
		await delayed.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			toServer.onMessage((message) => ws.send(message));
			ws.onMessage((message) => {
				const text = String(message);
				if (text.includes('"type":"prompt"') && text.includes("PLOVER")) ploverSentUnder.push(String(JSON.parse(text).id));
				toServer.send(message);
			});
			toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
			ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
		});
		await openAppHome(delayed, baseUrl);
		await openRoom(delayed);
		await setMemory(delayed, false);
		release = await shorten(delayed, "Read it before the other window marks it off.");
		await say(delayed, "The code word is PLOVER.");
		await queued(delayed, "PLOVER").waitFor({ timeout: 30_000 });
		const heldPlover = () => heldFiles().flatMap(({ text }) => (JSON.parse(text).messages ?? []) as Array<{ id: string; text: string; memoryOff?: boolean }>).find((message) => message.text.includes("PLOVER"));
		await waitUntil(() => heldPlover()?.memoryOff === false, "the waiting message is on disk with Memory on");
		const marking = await ctx.newPage();
		await openAppHome(marking, baseUrl);
		await openRoom(marking);
		await queued(marking, "PLOVER").waitFor({ timeout: 30_000 });
		const refusedSends = ploverSentUnder.length;
		release();
		await waitUntil(() => ploverSentUnder.length > refusedSends, "the first window sends its copy once the shortening ends", 30_000);
		const { id: ploverId, text: ploverText } = heldPlover()!;
		await marking.evaluate(({ id, text }) => (window as any).__socket.send(JSON.stringify({ type: "hold", messages: [{ id, text, memoryOff: true }] })), { id: ploverId, text: ploverText });
		await waitUntil(() => heldPlover()?.memoryOff === true, "the held copy is marked off while the first window's copy is held", 4000);
		await marking.close();
		await answeredOnce("The code word is PLOVER.");
		const ploverOff = roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).find(([id]) => id === ploverSentUnder.at(-1))?.[1];
		assert(ploverOff === true, `a held copy marked Memory off while the copy sent in its place is held keeps the message off, got ${JSON.stringify(ploverOff)}`);
		await delayed.close();
		await stopSmokeServer(server);
		await startServer(false, false, 3000);

		// Two windows send the same held message on. The first one's send is held as it arrives (as a one-chat room's shortening
		// before a message holds it); meanwhile the second one sends it with Memory off, its answer ends and Memory is on again.
		// The first one's then finds it gone and sends nothing: the assistant reads it once, and its words are never learned.
		const petrelDelay = 10_000;
		const early = await ctx.newPage();
		await early.addInitScript((delay) => { (window as any).__promptDelay = delay; }, petrelDelay);
		const earlyFrames: Array<{ at: number; text: string }> = [];
		early.on("websocket", (ws) => ws.on("framereceived", (frame) => { earlyFrames.push({ at: Date.now(), text: String(frame.payload) }); }));
		const late = await ctx.newPage();
		await openAppHome(late, baseUrl);
		await openRoom(late);
		await late.evaluate(() => (window as any).__socket.send(JSON.stringify({ type: "hold", messages: [{ id: "u_petrel", text: "The code word is PETREL.", memoryOff: false }] })));
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("PETREL")), "the held message is on disk");
		// Loaded again, as a page that held a message only through its connection does not list it yet.
		const lockBeforeReload = await lockTakenAt();
		await late.reload();
		await late.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		await waitUntil(async () => (await lockTakenAt()) > lockBeforeReload, "the reloaded window's connection is ready");
		await openAppHome(early, baseUrl);
		await openRoom(early);
		await setMemory(early, false);
		await queued(early, "PETREL").waitFor({ timeout: 30_000 });
		await queued(late, "PETREL").waitFor({ timeout: 30_000 });
		await queued(early, "PETREL").hover();
		const earlySentAt = Date.now();
		await queued(early, "PETREL").getByRole("button", { name: "Send now" }).click();
		await setMemory(late, true);
		await queued(late, "PETREL").hover();
		await queued(late, "PETREL").getByRole("button", { name: "Send now" }).click();
		await answeredOnce("The code word is PETREL.");
		await setMemory(late, false);
		const askedOnce = gateway.asked;
		assert(Date.now() < earlySentAt + petrelDelay, "the second window's send has ended while the first one's still waits");
		await waitUntil(() => gateway.asked > askedOnce || earlyFrames.some(({ at, text }) => at > earlySentAt + petrelDelay && text.includes('"type":"held_changed"')), "the first window's send is taken or refused", 30_000);
		await waitForTurnSettled(requestJson, agentId, "the room is idle after the first window's send");
		assert(gateway.asked === askedOnce, "a held message another window sent while this window's send of it waited is not sent a second time");
		const petrelOff = roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).filter(([id]) => id === "u_petrel").map(([, off]) => off);
		assert(JSON.stringify(petrelOff) === "[true]", `the held message goes once, with Memory off, got ${JSON.stringify(petrelOff)}`);
		await early.close();
		await late.close();

		// As many messages as a person may have waiting, all queued during a shortening: they go together once it ends.
		const many = await ctx.newPage();
		await openAppHome(many, baseUrl);
		await openRoom(many);
		release = await shorten(many, "Read it before the fifty.");
		for (let n = 0; n < MAX_HELD_MESSAGES; n += 1) {
			await say(many, `Queued ${n}.`);
			await queued(many, `Queued ${n}.`).waitFor();
		}
		await waitUntil(() => heldFiles().some(({ text }) => text.includes(`Queued ${MAX_HELD_MESSAGES - 1}.`)), "the last of them is on disk");
		release();
		await answeredOnce(`Queued ${MAX_HELD_MESSAGES - 1}.`);
		assert(gateway.said.at(-1)!.includes("Queued 0."), "the first of them reaches the assistant with the last");
		assert(await many.getByText("Not sent", { exact: true }).count() === 0 && await many.getByText(HELD_FULL_WORDS).count() === 0, "nothing says one of them was not sent");
		// The room can answer all fifty before the page has heard that they went: until then they read "Not sent yet", and not after.
		await waitUntil(async () => await many.getByText("Not sent").count() === 0, "none of them still reads as not sent once they went", 5000);
		await many.close();
		await stopSmokeServer(server);
		await startServer(false, false, 3000);

		// Sent with Memory off, and handed back to wait: it keeps Memory off though the person turns Memory on while it waits, so
		// what it says is never learned. The page hears nothing from the room until its message is handed back, as over a slow
		// connection, so it sends the message and does not queue it.
		const offAtSend = await ctx.newPage();
		let muted = false;
		// The id each code word last went under.
		const sentUnder = new Map<string, string>();
		const mutedFrames: Array<{ deliver: () => void; text: string }> = [];
		await offAtSend.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			toServer.onMessage((message) => {
				if (!muted) return ws.send(message);
				mutedFrames.push({ deliver: () => ws.send(message), text: String(message) });
			});
			ws.onMessage((message) => {
				const text = String(message);
				for (const word of ["KESTREL", "FINCH", "WAGTAIL"]) if (text.includes('"type":"prompt"') && text.includes(word)) sentUnder.set(word, String(JSON.parse(text).id));
				toServer.send(message);
			});
			toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
			ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
		});
		await openAppHome(offAtSend, baseUrl);
		await openRoom(offAtSend);
		await openRoomPanel(offAtSend, "Memory");
		const memoryShown = () => learningShown(offAtSend);
		await waitUntil(async () => (await memoryShown()) !== null, "the room's Memory switch shows");
		if ((await memoryShown()) !== false) await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === false, "Memory is off in the room");
		const other = await ctx.newPage();
		await openAppHome(other, baseUrl);
		await openRoom(other);
		muted = true;
		release = await shorten(other, "Read it before Memory goes on.");
		await say(offAtSend, "The code word is KESTREL.");
		await waitUntil(() => mutedFrames.some(({ text }) => text.includes('"turn_running"') && text.includes('"next":true')), "the room tells the page its message waits");
		muted = false;
		for (const { deliver } of mutedFrames.splice(0)) deliver();
		await queued(offAtSend, "The code word is KESTREL.").waitFor();
		await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === true, "Memory is on again");
		const firstKestrel = sentUnder.get("KESTREL");
		release();
		await answeredOnce("The code word is KESTREL.");
		assert(sentUnder.get("KESTREL") !== firstKestrel, "the message that waited is sent again once the shortening has ended");
		/** Whether the room keeps a message out of learning, by the id it was sent under, as it noted it then. */
		const keptOff = (word: string) => roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).find(([id]) => id === sentUnder.get(word))?.[1];
		const sentOff = keptOff("KESTREL");
		assert(sentOff === true, `a message sent with Memory off keeps it off though Memory went on while it waited, got ${JSON.stringify(sentOff)}`);
		// With Memory on, Try again under a message an away limit stopped sends it again whole, and the room hands it back to
		// wait. The message was sent with Memory off, which the room alone knows: the Try again waits as off.
		await other.close();
		await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === false, "Memory is off for the message an away limit stops");
		let answerFinch = () => {};
		gateway.answers = new Promise<void>((resolve) => { answerFinch = resolve; });
		const askedBeforeFinch = gateway.asked;
		await say(offAtSend, "The code word is FINCH.");
		await waitUntil(() => gateway.asked > askedBeforeFinch, "the model is asked about FINCH");
		await offAtSend.goto(`${baseUrl}/#/rooms`);
		const conversationId = (await requestJson(`/api/persistent-agents/${agentId}/status`)).body.activeThread?.threadId;
		await waitUntil(async () => ((await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`)).body.thread.items as Array<{ failure?: string }>).some((item) => String(item.failure ?? "").startsWith("away-")), "the answer is stopped while nobody is in the room", 30_000);
		answerFinch();
		gateway.answers = Promise.resolve();
		await waitForTurnSettled(requestJson, agentId, "the stopped answer has ended");
		await openRoom(offAtSend);
		await openRoomPanel(offAtSend, "Memory");
		await waitUntil(async () => (await memoryShown()) === false, "the room's Memory switch shows off again");
		await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === true, "Memory is on for the Try again");
		const another = await ctx.newPage();
		await openAppHome(another, baseUrl);
		await openRoom(another);
		muted = true;
		release = await shorten(another, "Read it before the Try again.");
		await offAtSend.getByRole("button", { name: "Try again" }).last().click();
		await waitUntil(() => mutedFrames.some(({ text }) => text.includes('"turn_running"') && text.includes('"next":true')), "the room tells the page the Try again waits");
		muted = false;
		for (const { deliver } of mutedFrames.splice(0)) deliver();
		await queued(offAtSend, "The code word is FINCH.").waitFor();
		const tryAgainId = sentUnder.get("FINCH");
		release();
		await waitUntil(() => sentUnder.get("FINCH") !== tryAgainId, "the Try again that waited is sent once the shortening has ended", 30_000);
		// The room may still read as idle just after the page sends it: wait for the room to note it before the turn can settle.
		await waitUntil(() => keptOff("FINCH") !== undefined, "the room notes the Try again that waited as it is sent", 30_000);
		await waitForTurnSettled(requestJson, agentId, "the Try again that waited is answered");
		const finchOff = keptOff("FINCH");
		assert(finchOff === true, `a Try again handed back to wait keeps Memory off for a message sent with it off, got ${JSON.stringify(finchOff)}`);
		// Queued with Memory off while another window shortens, then Memory on and the page reloaded: the message comes back
		// queued and still goes with Memory off.
		await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === false, "Memory is off for the message that waits over a reload");
		release = await shorten(another, "Read it before the reload.");
		await say(offAtSend, "The code word is WAGTAIL.");
		await queued(offAtSend, "The code word is WAGTAIL.").waitFor();
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("WAGTAIL")), "the message that waits over a reload is on disk");
		await pressLearning(offAtSend);
		await waitUntil(async () => (await memoryShown()) === true, "Memory is on while the message waits");
		await offAtSend.reload();
		await queued(offAtSend, "The code word is WAGTAIL.").waitFor({ timeout: 30_000 });
		await openRoomPanel(offAtSend, "Memory");
		await waitUntil(async () => (await memoryShown()) === true, "Memory shows on after the reload");
		release();
		await queued(offAtSend, "The code word is WAGTAIL.").getByRole("button", { name: "Send now" }).click({ timeout: 30_000 });
		await answeredOnce("The code word is WAGTAIL.");
		const wagtailOff = keptOff("WAGTAIL");
		assert(wagtailOff === true, `a message queued with Memory off keeps it off over a reload, got ${JSON.stringify(wagtailOff)}`);
		await offAtSend.close();
		await another.close();
		await stopSmokeServer(server);
		await startServer(false, false, 3000);

		// The same, with the first window's queued messages going together once a shortening ends, under a new id in place of
		// their held copies: the room holds that send as it arrives, and meanwhile the second window sends one of them on with
		// Memory off. That one leaves the first window's send: it reaches the assistant once, and the rest still go. With
		// nothing left, the first window's send asks the assistant nothing. Either way the first window sends its next message
		// as before (`after`). `typed`: the first window's page queues and sends them itself; otherwise its connection sends the
		// frames the page sends, so they surely go together.
		const sentOnMeanwhile = async (words: string[], sentElsewhere: string, after: string, typed: boolean) => {
			const batchDelay = 10_000;
			const batching = await ctx.newPage();
			await batching.addInitScript((delay) => { (window as any).__promptDelay = delay; }, batchDelay);
			const batchSends: Array<{ at: number; text: string }> = [];
			const batchFrames: Array<{ at: number; text: string }> = [];
			batching.on("websocket", (ws) => {
				ws.on("framesent", (frame) => { if (String(frame.payload).includes('"type":"prompt"') && String(frame.payload).includes(sentElsewhere)) batchSends.push({ at: Date.now(), text: String(JSON.parse(String(frame.payload)).text) }); });
				ws.on("framereceived", (frame) => { batchFrames.push({ at: Date.now(), text: String(frame.payload) }); });
			});
			await openAppHome(batching, baseUrl);
			await openRoom(batching);
			await setMemory(batching, false);
			release = await shorten(batching, "Read it before a queued message goes from another window.");
			const listed = words.map((text, n) => ({ id: `u_together_${n}`, text }));
			if (typed) {
				for (const text of words) {
					await say(batching, text);
					await queued(batching, text).waitFor({ timeout: 30_000 });
				}
			} else await batching.evaluate((messages) => (window as any).__socket.send(JSON.stringify({ type: "hold", messages })), listed);
			await waitUntil(() => words.every((text) => heldFiles().some((file) => file.text.includes(text))), "the queued messages are on disk");
			const other = await ctx.newPage();
			let sentElsewhereId = "";
			other.on("websocket", (ws) => ws.on("framesent", (frame) => { if (String(frame.payload).includes('"type":"prompt"') && String(frame.payload).includes(sentElsewhere)) sentElsewhereId = JSON.parse(String(frame.payload)).id; }));
			await openAppHome(other, baseUrl);
			await openRoom(other);
			await queued(other, sentElsewhere).waitFor({ timeout: 30_000 });
			await setMemory(other, true);
			const refusedSends = batchSends.length;
			release();
			// Sent once the shortening has been let go: the room holds it as it arrives, longer than the shortening takes to end.
			if (!typed) await batching.evaluate(({ messages, text }) => (window as any).__socket.send(JSON.stringify({ type: "prompt", id: "u_together", text, shown: { text, files: [] }, sendsOn: messages.map((message: { id: string }) => message.id) })), { messages: listed, text: words.join("\n\n") });
			await waitUntil(() => batchSends.length > refusedSends, "the first window sends its queued messages once the shortening ends", 30_000);
			const { at: batchSentAt, text: batchText } = batchSends.at(-1)!;
			assert(words.every((text) => batchText.includes(text)), `${sentElsewhere}: the first window's queued messages go together, got ${JSON.stringify(batchText)}`);
			await queued(other, sentElsewhere).hover();
			await queued(other, sentElsewhere).getByRole("button", { name: "Send now" }).click();
			await answeredOnce(sentElsewhere);
			await setMemory(other, false);
			const askedOnce = gateway.asked;
			assert(Date.now() < batchSentAt + batchDelay, `${sentElsewhere}: the second window's send has ended while the first one's still waits`);
			const left = words.filter((text) => !text.includes(sentElsewhere));
			if (left.length) await answeredOnce(left.at(-1)!);
			// Its send taken or refused, the first window shows Send again, not Stop, with its box empty.
			await waitUntil(async () => Date.now() > batchSentAt + batchDelay && await batching.locator(".send-btn.stop-btn").count() === 0 && await batching.locator(':is(button[title="Send"], .voice-talk-btn)').first().isVisible(), `${sentElsewhere}: the first window's send has ended`, 30_000);
			await waitForTurnSettled(requestJson, agentId, `${sentElsewhere}: the room is idle after the first window's send`);
			// The asks since, by the newest message each was asked about: the shortening's own ask-again may come among them.
			// The room's state, which the app sends after the words of a message, is no message of the person's.
			const askedAbout = (text: string) => gateway.said.slice(askedOnce).filter((said) => JSON.stringify((JSON.parse(said) as Array<{ role: string }>).filter((one) => one.role === "user" && !JSON.stringify(one).includes(ROOM_STATE_HEADING)).at(-1) ?? "").includes(text)).length;
			const askedForIt = askedAbout(sentElsewhere);
			const askedForLeft = left.length ? askedAbout(left[0]!) : 0;
			await say(batching, after);
			await answeredOnce(after);
			const said = gateway.said.at(-1) ?? "";
			assert(said.split(sentElsewhere).length === 2, `${sentElsewhere}: a queued message another window sent while the first window's send of it waited reaches the assistant once`);
			assert(askedForIt === 0 && askedForLeft === (left.length ? 1 : 0), `${sentElsewhere}: the first window's send goes only with what is left of it, got ${askedForIt} asks about it and ${askedForLeft} about the rest`);
			for (const text of left) assert(said.split(text).length === 2, `${sentElsewhere}: "${text}", still queued, reaches the assistant once`);
			await waitUntil(async () => await shows(batching, sentElsewhere).count() === 1, `${sentElsewhere}: the first window shows it once`);
			assert(await batching.getByText("Not sent").count() === 0, `${sentElsewhere}: nothing in the first window says a message was not sent`);
			// Under its held copy's own id, or a new one where that window hadn't heard yet that the shortening was over.
			const offOnce = roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).filter(([id]) => id === sentElsewhereId).map(([, off]) => off);
			assert(JSON.stringify(offOnce) === "[true]", `${sentElsewhere}: sent on elsewhere, it goes once, with Memory off, got ${JSON.stringify(offOnce)}`);
			await batching.close();
			await other.close();
		};
		await sentOnMeanwhile(["The code word is SKUA."], "SKUA", "Sent after the first time.", true);
		await stopSmokeServer(server);
		await startServer(false, false, 3000);
		await sentOnMeanwhile(["The code word is AUK.", "The code word is MURRE."], "AUK", "Sent after the second time.", false);

		// Queued messages a page still lists after a send or a Remove took them, sent in place of them (`sendsOn`) as the page
		// sends them: the server knows which it gave up, and those words never go again. The frames are the page's own: a
		// window never told the other one sent its queued message, a reloaded page that still lists the one it sent, a late batch
		// after a Remove.
		await stopSmokeServer(server);
		await startServer(false, false, 3000);
		{
			const late = await ctx.newPage();
			const lateFrames: string[] = [];
			late.on("websocket", (ws) => ws.on("framereceived", (frame) => { lateFrames.push(String(frame.payload)); }));
			await openAppHome(late, baseUrl);
			await openRoom(late);
			const sendTogether = (id: string, messages: Array<{ id: string; text: string }>) => late.evaluate(({ id, messages }) => {
				const text = messages.map((message) => message.text).join("\n\n");
				(window as any).__socket.send(JSON.stringify({ type: "prompt", id, text, shown: { text, files: [] }, sendsOn: messages.map((message) => message.id) }));
			}, { id, messages });
			const askedSince = (from: number, text: string) => gateway.said.slice(from).filter((said) => said.slice(said.lastIndexOf('"role":"user"')).includes(text)).length;
			// Sent on from another window with Memory off before this window's batch even reaches the room.
			const puffin = { id: "u_late_0", text: "The code word is PUFFIN." };
			const gannet = { id: "u_late_1", text: "The code word is GANNET." };
			await late.evaluate((messages) => (window as any).__socket.send(JSON.stringify({ type: "hold", messages })), [puffin, gannet]);
			await waitUntil(() => [puffin, gannet].every(({ text }) => heldFiles().some((file) => file.text.includes(text))), "PUFFIN: the queued messages are on disk");
			const other = await ctx.newPage();
			await openAppHome(other, baseUrl);
			await openRoom(other);
			await queued(other, "PUFFIN").waitFor({ timeout: 30_000 });
			await setMemory(other, true);
			await queued(other, "PUFFIN").hover();
			await queued(other, "PUFFIN").getByRole("button", { name: "Send now" }).click();
			await answeredOnce(puffin.text);
			await setMemory(other, false);
			await other.close();
			const beforeBatch = gateway.said.length;
			await sendTogether("u_late", [puffin, gannet]);
			await answeredOnce(gannet.text);
			assert(askedSince(beforeBatch, "PUFFIN") === 0, "PUFFIN: a queued message another window sent before this window's batch arrived is not sent again with it");
			const puffinOff = roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).filter(([id]) => id === puffin.id).map(([, off]) => off);
			assert(JSON.stringify(puffinOff) === "[true]", `PUFFIN: sent from the other window, it goes once, with Memory off, got ${JSON.stringify(puffinOff)}`);
			// The same page sends GANNET in place of its held copy again, as a page reloaded before its send took it would.
			const beforeRepeat = gateway.said.length;
			const framesBefore = lateFrames.length;
			await sendTogether("u_late_again", [gannet]);
			await waitUntil(() => lateFrames.slice(framesBefore).some((frame) => frame.includes(`"code":"${HELD_SENT_ELSEWHERE_CODE}"`) && frame.includes('"id":"u_late_again"')), "GANNET: a send of a queued message its own earlier send took is refused");
			await waitForTurnSettled(requestJson, agentId, "GANNET: the room is idle after the repeat");
			assert(gateway.said.length === beforeRepeat, "GANNET: a queued message sent once is not sent again from a page that still lists it");
			// Removed, then sent together with another by a page that still lists it: only the other goes.
			const shag = { id: "u_gone_0", text: "The code word is SHAG." };
			const eider = { id: "u_gone_1", text: "The code word is EIDER." };
			await late.evaluate((messages) => (window as any).__socket.send(JSON.stringify({ type: "hold", messages })), [shag, eider]);
			await waitUntil(() => [shag, eider].every(({ text }) => heldFiles().some((file) => file.text.includes(text))), "SHAG: the queued messages are on disk");
			await late.evaluate((id) => (window as any).__socket.send(JSON.stringify({ type: "held_drop", id })), shag.id);
			await waitUntil(() => !heldFiles().some((file) => file.text.includes("SHAG")), "SHAG: the removed message leaves the disk");
			await sendTogether("u_gone", [shag, eider]);
			await answeredOnce(eider.text);
			assert(!gateway.said.some((said) => said.includes("SHAG")), "SHAG: a queued message removed before a late batch never reaches the assistant");
			await late.close();
		}

		// A shared server: the same Forget, and many messages sent at once during a shortening are never stored past the limit.
		await stopSmokeServer(server);
		await startServer(true);
		await ctx.addCookies([{ name: "smoke_person", value: "ann", url: baseUrl }]);
		const d = await ctx.newPage();
		await openAppHome(d, baseUrl);
		await openRoom(d);
		await waitThenForget(d, "Forgotten on a shared server.", true);
		// Reloaded as the room's only page: what it sends after that still goes once the shortening has ended.
		release = await shorten(d, "Read it before the shared reload.");
		await d.reload();
		await waitUntil(() => d.evaluate(() => (window as any).__ready === true), "the reloaded page has heard how the room stands", 30_000);
		await d.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await say(d, "Sent after the shared reload.");
		await queued(d, "Sent after the shared reload.").waitFor();
		release();
		await answeredOnce("Sent after the shared reload.");
		// A queued message its writer removes leaves nothing on disk that names them: once they leave the room, nothing of
		// theirs is kept.
		{
			const writersOnDisk = () => {
				const named: unknown[] = [];
				const walk = (value: unknown): void => {
					if (Array.isArray(value)) value.forEach(walk);
					else if (value && typeof value === "object") {
						if ("author" in value) named.push((value as { author: unknown }).author);
						Object.values(value).forEach(walk);
					}
				};
				for (const { text } of heldFiles()) walk(JSON.parse(text));
				return named;
			};
			await d.evaluate((messages) => (window as any).__socket.send(JSON.stringify({ type: "hold", messages })), [{ id: "u_named", text: "The code word is SKERRY." }]);
			await waitUntil(() => heldFiles().some(({ text }) => text.includes("SKERRY")), "SKERRY: the queued message is on disk");
			await d.evaluate(() => (window as any).__socket.send(JSON.stringify({ type: "held_drop", id: "u_named" })));
			await waitUntil(() => !heldFiles().some(({ text }) => text.includes("SKERRY")), "SKERRY: the removed message leaves the disk");
			assert(writersOnDisk().length === 0, `SKERRY: a removed queued message leaves nothing on disk that names its writer, got ${JSON.stringify(writersOnDisk())}`);
		}
		// Two long messages that wait are together longer than one message may be: they go one after the other, and nothing is lost.
		release = await shorten(d, "Read it before the long ones.");
		for (const which of ["First", "Second"]) {
			await say(d, `${which} long message. ${"word ".repeat(12_000)}`);
			await queued(d, `${which} long message.`).waitFor();
		}
		release();
		await answeredOnce("Second long message.");
		assert(gateway.said.at(-1)!.split("First long message.").length === 2, "the first long message reached the assistant, once");
		assert(await d.locator("[data-not-sent]").count() === 0, "nothing says a long message was not sent");
		release = await shorten(d, "Read it all on the shared server.");
		await d.evaluate(() => { for (let n = 0; n < 60; n += 1) (window as any).__socket.send(JSON.stringify({ type: "prompt", id: `u-many-${n}`, text: `Many ${n}.`, shown: { text: `Many ${n}.`, files: [] } })); });
		await waitUntil(() => d.evaluate(() => (window as any).__refused === 60), "each of them is handed back at once", 20_000);
		await d.close();
		await new Promise((resolve) => setTimeout(resolve, 3000));
		const stored = new Set<string>();
		for (const { text } of heldFiles()) for (const found of text.matchAll(/"u-many-\d+"/g)) stored.add(found[0]);
		assert(stored.size === 0, `the room keeps none of the messages it handed back, got ${stored.size}`);
		release();
		// One connection carries every tab of a shared room. A message sent in place of a held one, from a tab closed before the
		// room refuses it, leaves that held one as it was, though the same person's answer in another tab began meanwhile.
		await stopSmokeServer(server);
		await startServer("tabs");
		const asker = await ctx.newPage();
		await asker.addInitScript(() => { (window as any).__promptDelay = 3000; });
		const leaver = await ctx.newPage();
		for (const tab of [asker, leaver]) {
			await openAppHome(tab, baseUrl);
			await tab.goto(`${baseUrl}/#/room/${agentId}`);
			// Home can show its card a moment before the room opens on its own, so Resume is pressed only while it is still there.
			const resume = tab.locator(".persistent-agent-card").filter({ hasText: "Long Chat Room" }).getByRole("button", { name: /^(Resume|Enter)$/ }).first();
			const sendButton = tab.locator(':is(button[title="Send"], .voice-talk-btn)').first();
			await waitUntil(async () => {
				if (await sendButton.isVisible()) return true;
				if (await resume.isVisible()) await resume.click({ timeout: 2_000 }).catch(() => {});
				return false;
			}, `the ${tab === asker ? "asking" : "leaving"} tab shows the room`, 30_000);
			await waitUntil(() => tab.evaluate(() => (window as any).__ready === true), `the ${tab === asker ? "asking" : "leaving"} tab has heard how the room stands`, 30_000);
		}
		let answer = () => {};
		gateway.answers = new Promise<void>((resolve) => { answer = resolve; });
		const askedBeforeTabs = gateway.asked;
		await say(asker, "Asked in the tab that stays.");
		const leaverSentAt = Date.now();
		await leaver.evaluate(() => {
			const socket = (window as any).__socket as WebSocket;
			socket.send(JSON.stringify({ type: "hold", messages: [{ id: "u-held-wren", text: "The code word is WREN." }] }));
			socket.send(JSON.stringify({ type: "prompt", id: "u-sent-wren", text: "The code word is WREN.", shown: { text: "The code word is WREN.", files: [] }, sendsOn: ["u-held-wren"] }));
		});
		await waitUntil(() => heldFiles().some(({ text }) => text.includes("WREN")), "the held message is on disk");
		await leaver.close();
		await waitUntil(() => gateway.asked === askedBeforeTabs + 1, "the other tab's answer begins", 30_000);
		// Past the room's hold of the closed tab's message, which then meets the running answer and is refused.
		await waitUntil(() => Date.now() > leaverSentAt + 4500, "the closed tab's message has met the running answer", 10_000);
		assert(heldFiles().some(({ text }) => text.includes("WREN")), "a message refused to a closed tab keeps what it was sent in place of");
		answer();
		gateway.answers = Promise.resolve();
		await waitForTurnSettled(requestJson, agentId, "the other tab's answer has ended");
		assert(!gateway.said.some((said) => said.includes("WREN")), "the refused message never reached the assistant");
		await asker.close();
		// A Try again pressed while the chat is shortened waits for it. A person removed meanwhile is refused after the wait, and
		// the model is asked nothing; nobody removed, it is answered. The answer looks something up, then fails: its message
		// stays in the conversation, and the Try again asks for the rest. More is kept than above, so the shortening leaves that answer whole.
		fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 200 } }), { mode: 0o600 });
		await stopSmokeServer(server);
		await startServer(true);
		const e = await ctx.newPage();
		await openAppHome(e, baseUrl);
		await openRoom(e);
		const removed = path.join(tempHome, "removed-ann");
		for (const isRemoved of [false, true]) {
			await say(e, `Something to shorten, ${isRemoved}. ${"word ".repeat(500)}`);
			await answeredOnce(`Something to shorten, ${isRemoved}.`);
			const summaries = gateway.summariesAsked;
			gateway.others = new Promise<void>((resolve) => { release = resolve; });
			gateway.legs = [[{ name: "memory_recall", arguments: { query: "code" } }]];
			gateway.callTokens = 195_000;
			let first = () => {};
			let second = () => {};
			gateway.answers = new Promise<void>((resolve) => { first = resolve; });
			const askedFirst = gateway.asked;
			await say(e, `Look it up, then fail, ${isRemoved}.`);
			await waitUntil(() => gateway.asked === askedFirst + 1, "the model is asked");
			gateway.answers = new Promise<void>((resolve) => { second = resolve; });
			first();
			await waitUntil(() => gateway.asked === askedFirst + 2, "the model is asked again after the look-up");
			gateway.failNext = true;
			gateway.answers = Promise.resolve();
			second();
			await waitUntil(() => gateway.summariesAsked > summaries, "the chat is shortened after the failed answer", 30_000);
			gateway.callTokens = 100;
			await waitForTurnSettled(requestJson, agentId, "the failed answer has ended");
			const asked = gateway.asked;
			if (isRemoved) fs.writeFileSync(removed, "");
			await e.getByRole("button", { name: "Try again" }).last().click();
			const noted = () => fs.existsSync(removed) ? fs.readFileSync(removed, "utf8") : "";
			if (isRemoved) await waitUntil(() => noted().includes("continue taken in"), "the Try again waits in the room");
			release();
			gateway.others = Promise.resolve();
			await waitUntil(() => gateway.asked > asked || noted().includes("continue refused"), "the Try again is answered or refused", 30_000);
			assert(gateway.asked === asked + (isRemoved ? 0 : 1), isRemoved ? "a person removed while their Try again waited asks the model nothing" : "a Try again that waited is answered");
			fs.rmSync(removed, { force: true });
			await waitForTurnSettled(requestJson, agentId, "the room is idle after the Try again");
		}
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("message-during-shortening smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-5000));
	throw error;
} finally {
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
