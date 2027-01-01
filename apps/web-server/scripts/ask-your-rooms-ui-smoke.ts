// Asking all rooms, in its window from the search: the chat is kept until Clear chat, across
// closing it, a reload and a restart, and an answer says which rooms it
// couldn't read yet.
//
// A1  back from a room: questions, answers and draft are there, all rooms are asked again, the chat opens at its end,
//     and a follow-up works
// A2  a question left while it is answered (by leaving, or by a reload) finds its answer, after one model call
// A3  after a restart the chat is back; a question the restart cut says so at the
//     open page's next read, without waiting out the two-minute limit, and shows once
// A4  Clear chat empties the chat, the draft and the picks, and an answer held past it lands nowhere
// A4b a second window drops a cleared chat within one poll, and at once when shown again; its
//     question sent before it knew, or held past Clear chat, saves nothing, calls no model, and is back in the box
//     within one poll; a read answered after Clear chat, here or in the other window, puts nothing back;
//     a question whose request never arrives stays on screen, cut, and in an empty box, in the order it
//     was asked, on screen and in what the model is sent
// A4c a chat over 1 MiB takes a follow-up in a small request, and the model gets the same last six messages
// A6  a picked room archived leaves the picks; the last one gone with two rooms left, Ask waits for a pick
// A7  a chat that can't be read: the window says so and greys Ask, sending nothing; Clear chat starts it over; so it does for a full chat,
//     and when clearing fails it says so in view
// A8  rooms picked while the kept chat is still being read stay picked: only they are asked
// A9  the box takes 2,000 characters at most and says how many are left near the end, and such a question reaches the
//     model and the kept chat whole; the box empties as soon as a question is asked, before any answer comes;
//     the same words typed again once its answer began stay in the box, also when its stream is cut, and so do
//     the same words typed again over the question a cut put back
//     [control: far from the end there is no count]
// A10 Clear chat pressed while a question is out, held on its way: a cut puts the question back in the box (typed with a space after it too), and once the chat is cleared the box
//     is empty too; the same words she types again after the press stay
// B1  an answer's note names a room with a message not remembered, and no empty, closed, file-only or
//     consult-only conversation, nor a room outside the picks
// B2  after a real Remember the next answer no longer names the room
// B3  one room has the line; twelve show three names and "and 9 more rooms"
// B4  a room an answer came from opens on its open conversation, moved on in another window too; a room
//     deleted meanwhile lands on All rooms with its line
// B6  on the desktop an answer has no such line, where a room's conversation would have one on a shared server:
//     there is no Remember to choose there
// B7  the box says what it reads before it is asked; an answer that came from no room says what was looked in, opens
//     the finder with the question's own words, or as the answer spells them, says how many messages and files have them, and offers one room; while rooms are read the button is Stop, which ends
//     the question on the server too
//
// Browser smoke: a real server, a synthetic provider, Chromium. The server is shared, where Remember stays, up to
// B6, which starts it again as the desktop.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Frame, type Page, type Request, type Route } from "playwright";
import { rememberPartsOfPage } from "../src/memory-typed-text.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { authedFetch, freePort, killSmokeServer, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { ASK_CHAT_FULL_LINE, ASK_CHAT_UNREADABLE_LINE, ASK_CLEAR_FAILED_LINE, ASK_LOOKED_IN, ASK_PICK_A_ROOM, ASK_READS, askCharsLeftLine } from "../../web-ui/src/memory-surface-copy.js";
import { ASK_QUESTION_CHARS } from "../src/ask-chat.js";

const waitUntil = waitEvery(150);
// Each answer or line waits on what it needs: first the page's own request answered, within
// ANSWERED_MS (the synthetic model's answer, or a poll of up to 8 s, on a machine under heavy
// load), then the page drawing what came, within DRAWN_MS.
const ANSWERED_MS = 60_000;
const DRAWN_MS = 10_000;

async function within<T>(promise: Promise<T>, ms: number, failure: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(failure)), ms); })]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Resolves once a GET of `pathname` that the page sends from now on is answered,
 * so it read what the server holds now; a read sent earlier may have read
 * before. Once a new document starts loading (a reload; a change of address
 * within the page is no load) only that document's reads count. Call it
 * before whatever makes the page read; a failure it ends in is thrown where
 * it is awaited.
 */
function nextRead(target: Page, pathname: string, label: string): Promise<void> {
	const sent = new Set<Request>();
	let loading = false;
	const read = new Promise<void>((resolve, reject) => {
		const onRequest = (r: Request) => {
			if (r.isNavigationRequest() && r.frame() === target.mainFrame()) { sent.clear(); loading = true; return; }
			if (!loading && r.method() === "GET" && new URL(r.url()).pathname === pathname) sent.add(r);
		};
		const onFinished = (r: Request) => { if (sent.has(r)) { stop(); resolve(); } };
		const onNavigated = (f: Frame) => { if (f === target.mainFrame()) loading = false; };
		const stop = () => { clearTimeout(timer); target.off("request", onRequest); target.off("requestfinished", onFinished); target.off("framenavigated", onNavigated); };
		const timer = setTimeout(() => { stop(); reject(new Error(`${label}: the page sent no read of ${pathname} that was answered within ${ANSWERED_MS / 1000} s`)); }, ANSWERED_MS);
		timer.unref();
		target.on("request", onRequest);
		target.on("requestfinished", onFinished);
		target.on("framenavigated", onNavigated);
	});
	read.catch(() => {});
	return read;
}
const nextChatRead = (target: Page, label: string) => nextRead(target, "/api/memory/ask/chat", label);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("ask your rooms ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-your-rooms-ui-"));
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
const PAGE = "TITLE:\nThe launch plan\n\nSESSION_ARC:\nWe planned the launch.\n\nBODY:\n- The launch moves to May.\n\nPARKED:\nNone\n";

// The model: a memory question holding "QWORD-x" is answered "AWORD-x", one holding "SOURCE" names the
// first room it was given, one holding "HOLD" waits for the smoke, and one holding "SPLIT" sends its first words and
// waits for the smoke for the rest; Remember gets its page; a room's chat gets one line. Each memory question's body is kept.
const memoryAsks: string[] = [];
const held: Array<() => void> = [];
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const memory = raw.includes("questions across their rooms");
		if (memory) memoryAsks.push(raw);
		const last = JSON.stringify(body.messages?.[body.messages.length - 1] ?? "");
		const text = raw.includes("Checkpoint Compression Constitution") ? PAGE : memory ? `AWORD-${[...last.matchAll(/QWORD-(\w+)/g)].pop()?.[1] ?? "none"} from memory.${last.includes("dishwaser") ? " The notes have no dishwasher detergent." : ""}${last.slice(last.lastIndexOf("QWORD-")).includes("SOURCE") ? " [[1]]" : ""}` : "Answer from claude-fake.";
		const sse = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
		const answer = () => {
			if (res.writableEnded || res.destroyed) return;
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			sse("message_start", { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
			sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			const split = memory && last.includes("SPLIT") ? text.indexOf(" ") : -1;
			sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: split > 0 ? text.slice(0, split) : text } });
			if (split > 0) {
				held.push(() => end(text.slice(split)));
				return;
			}
			end("");
		};
		const end = (rest: string) => {
			if (res.writableEnded || res.destroyed) return;
			if (rest) sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: rest } });
			sse("content_block_stop", { type: "content_block_stop", index: 0 });
			sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
			sse("message_stop", { type: "message_stop" });
			res.end();
		};
		if (memory && last.includes("HOLD")) held.push(answer);
		else answer();
	});
});
const release = () => { for (const go of held.splice(0)) go(); };

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
async function startServer(shared = true): Promise<void> {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, SMOKE_ASK_CHAT_FOLDER: path.dirname(chatFile) }) as NodeJS.ProcessEnv,
	}, { shared });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);
}

const ok = (row: string) => console.log(`  ok   ${row}`);
type Chat = { chatId: string; version: number; rooms: "all" | string[]; exchanges: Array<{ id: string; question: string; askedAt: number; state: string; answer?: string; provider?: string }> };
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
	const threads = await import("../src/persistent-agent-threads.js");
	roomModels.writeAiDefaults({ conversation: CLAUDE, memory: CLAUDE });
	const create = (displayName: string) => {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: CLAUDE, memory: CLAUDE });
		return id;
	};
	// A room's open conversation, written as a page saves one, with these items.
	const conversation = (id: string, items: unknown[], closed = false) => {
		const threadId = `pi_${id.replace(/[^A-Za-z0-9]/g, "_")}`;
		threads.writePersistentAgentThread(id, threadId, { state: "standby", origin: "home", model: CLAUDE, items } as any);
		threads.writePersistentAgentRuntimeState(id, { state: "standby", activeThreadId: threadId, model: CLAUDE } as any);
		if (closed) threads.closePersistentAgentThreadForCheckpoint(id, threadId, `cp_${threadId}`);
	};
	const said = (text: string) => [{ kind: "user", id: `u${Math.random().toString(36).slice(2, 10)}`, text, ts: Date.now() }, { kind: "assistant", id: `a${Math.random().toString(36).slice(2, 10)}`, text: "Noted.", ts: Date.now() }];

	const brief = create("Client Brief");
	const l1b = path.join(agentsRoot, brief, "L1b", "current.md");
	fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Deep Memory\s*$/m, "## Deep Memory\n\n- The launch is in March."), "utf-8");

	await startServer();
	// What's new never opens over the page: the smoke's rooms make this look like a machine in use.
	assert((await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST" })).ok, "What's new is marked seen");
	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		let page = await ctx.newPage();
		const open = (target: Page) => target.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		const box = (target: Page) => target.locator(".memory-ask-box textarea");
		const askButton = (target: Page) => target.locator(".memory-ask-box .send-btn:not(.stop-btn)");
		const newQuestion = (target: Page) => target.getByRole("button", { name: "Clear chat", exact: true });
		const questions = (target: Page) => target.locator(".memory-chat-turn .bubble.user").allInnerTexts();
		const answers = (target: Page) => target.locator(".memory-chat-turn .bubble:not(.user)");
		const cuts = (target: Page) => target.locator(".memory-chat-line").filter({ hasText: "No answer came." }).filter({ has: target.getByRole("button", { name: "Ask again" }) });
		const lineWith = (target: Page, words: string) => target.locator(".memory-chat-line").filter({ hasText: words });
		const picksButton = (target: Page) => target.getByRole("button", { name: /^Goes to: / });
		const picked = (target: Page) => picksButton(target).locator("> span").last().innerText();
		const pick = async (target: Page, ...names: string[]) => {
			await picksButton(target).click();
			for (const name of names) await target.getByRole("menu", { name: "Goes to" }).getByRole(name === "All rooms" ? "menuitemradio" : "menuitemcheckbox", { name, exact: true }).click();
			if (!names.includes("All rooms")) await target.keyboard.press("Escape");
		};
		/** The note under the last answer, and the rooms it names. */
		const note = async (target: Page) => (await target.locator(".memory-chat-turn").last().locator(":scope > .memory-chat-line").allInnerTexts()).join(" ");
		const namedRooms = async (target: Page) => (/latest conversations? in (.*) yet, because/.exec(await note(target))?.[1] ?? "").split(/, | and /).filter(Boolean).sort();
		// `send` makes the page ask `question`: the ask is sent at once, answered within ANSWERED_MS, and its answer drawn within DRAWN_MS of that.
		const answerDrawn = async (target: Page, question: string, send: () => Promise<void>) => {
			const word = /QWORD-(\w+)/.exec(question)?.[1];
			const sent = target.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/memory/ask" && r.postDataJSON()?.question === question, { timeout: DRAWN_MS });
			sent.catch(() => {});
			await send();
			const request = await sent.catch(() => { throw new Error(`the page sent no ask for "${question}"`); });
			const response = await within(request.response(), ANSWERED_MS, `the page's ask for "${question}" got no answer within ${ANSWERED_MS / 1000} s`);
			assert(response, `the page's ask for "${question}" failed: ${request.failure()?.errorText}`);
			const body = await within(response.text().catch(() => ""), ANSWERED_MS, `the answer to "${question}" did not end within ${ANSWERED_MS / 1000} s`);
			const reason = /"reason":"([^"]*)"/.exec(body)?.[1];
			await answers(target).filter({ hasText: `AWORD-${word}` }).waitFor({ timeout: DRAWN_MS }).catch(() => {
				throw new Error(`AWORD-${word} was not drawn within ${DRAWN_MS / 1000} s of the page's ask being answered (${response.status()}${reason ? `, ${reason}` : ""})`);
			});
		};
		const ask = async (target: Page, question: string, answered = true) => {
			await box(target).fill(question);
			await waitUntil(() => askButton(target).isEnabled(), `"${question}" can be sent`, DRAWN_MS);
			if (answered) await answerDrawn(target, question, () => box(target).press("Enter"));
			else await box(target).press("Enter");
		};
		/** A question asked after one marked HOLD in the same chat: the mark is in what it carries, so the model holds it too until released. */
		const askAfterHold = async (target: Page, question: string) => {
			const had = held.length;
			await ask(target, question, false);
			await waitUntil(() => held.length > had, `[setup] "${question}" is held, the mark being in the chat it carries`);
			release();
			await answers(target).filter({ hasText: `AWORD-${/QWORD-(\w+)/.exec(question)![1]}` }).waitFor({ timeout: DRAWN_MS });
		};
		// An answer the server holds, drawn after the page's next read of the chat.
		const drawnAfterRead = async (target: Page, word: string, read: Promise<void>) => {
			await read;
			await answers(target).filter({ hasText: `AWORD-${word}` }).waitFor({ timeout: DRAWN_MS });
		};
		const enterRoom = async (target: Page, name: string) => {
			const card = target.locator(".persistent-agent-card").filter({ hasText: name });
			await card.getByRole("link").click();
			await waitUntil(async () => (await target.locator("textarea").first().isEditable().catch(() => false)) && !(await card.count()), `${name} is open, its box ready`);
		};
		// Whether a saved conversation of Client Brief holds this message with the room's answer after it.
		const savedInBrief = (text: string) => {
			const holds = (dir: string): boolean => fs.readdirSync(dir, { withFileTypes: true }).some((entry) => {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) return holds(full);
				if (!entry.name.endsWith(".json")) return false;
				const body = fs.readFileSync(full, "utf-8");
				const at = body.indexOf(text);
				return at >= 0 && body.indexOf("Answer from claude-fake.", at) > at;
			});
			return holds(path.join(agentsRoot, brief));
		};
		const say = async (target: Page, text: string) => {
			const before = await target.getByRole("main").getByText("Answer from claude-fake.").count();
			await target.locator("textarea").first().fill(text);
			await sendFromBox(target);
			await waitUntil(async () => (await target.getByRole("main").getByText("Answer from claude-fake.").count()) > before, "the room's answer");
			await waitUntil(() => savedInBrief(text), "the room's answer is saved");
		};

		await open(page);
		await enterRoom(page, "Client Brief");
		await say(page, "We moved the launch to May.");

		// B3 one room.
		await openAskAll(page);
		await ask(page, "One room QWORD-b3?");
		assert(await note(page) === "Answers can't use the latest conversation in Client Brief yet, because it isn't remembered.", `B3 one room has the line: ${await note(page)}`);
		await picksButton(page).click();
		assert((await page.getByRole("menu", { name: "Goes to" }).getByRole("menuitemcheckbox").locator("> span:last-of-type").allInnerTexts()).join().startsWith("Client Brief"), "B3 with one room there is it to choose, and no answers side by side");
		await page.keyboard.press("Escape");
		ok("B3 one room has the line");

		// B1 the right rooms.
		const pricing = create("Pricing Notes");
		conversation(pricing, said("Prices go up in June."));
		const empty = create("Empty Room");
		conversation(empty, []);
		const closed = create("Closed Room");
		conversation(closed, said("This one was remembered."), true);
		const fileOnly = create("File Only");
		conversation(fileOnly, [{ kind: "user", id: "ufile", text: "", ts: Date.now(), attachments: [{ name: "brief.pdf", bytes: 10, extension: "pdf" }] }]);
		const consultOnly = create("Consult Only");
		conversation(consultOnly, [{ kind: "consult", id: "cconsult", targetRoomId: brief, targetDisplayName: "Client Brief", question: "When?", answer: "March.", l1bFingerprint: "sha256:00", consultedAt: Date.now(), transferred: true }]);
		const outside = create("Outside Picks");
		conversation(outside, said("Hiring starts soon."));
		await newQuestion(page).click();
		await page.reload();
		await openAskAll(page);
		await ask(page, "All of them QWORD-b1?");
		assert(JSON.stringify(await namedRooms(page)) === JSON.stringify(["Client Brief", "Outside Picks", "Pricing Notes"]), `B1 all rooms: the three with a message not remembered: ${await note(page)}`);
		await pick(page, "Client Brief", "Pricing Notes");
		assert(await picked(page) === "2 rooms", "B1 two rooms picked");
		await ask(page, "Two of them QWORD-b1b?");
		assert(JSON.stringify(await namedRooms(page)) === JSON.stringify(["Client Brief", "Pricing Notes"]), `B1 a room outside the picks isn't named: ${await note(page)}`);
		ok("B1 an answer names only rooms with a message not remembered, inside the picks");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "B1 the chat is cleared");

		// A1 back from a room.
		await ask(page, "What is planned QWORD-a1?");
		await pick(page, "Client Brief");
		await ask(page, "And QWORD-a1b SOURCE?");
		assert(memoryAsks[memoryAsks.length - 1]!.includes("You: What is planned QWORD-a1?"), "A1 the follow-up carries the first question");
		await box(page).fill("draft QWORD-draft");
		// B4: a room an answer came from opens on its open conversation.
		await page.locator(".memory-chat-turn").last().getByRole("link", { name: "From Client Brief" }).click();
		await page.getByText("We moved the launch to May.").waitFor({ timeout: 15_000 });
		ok("B4 a room an answer came from opens on its open conversation");
		// A short window, so the chat runs past the fold.
		await page.setViewportSize({ width: 1280, height: 500 });
		await openAskAll(page);
		assert(await box(page).inputValue() === "draft QWORD-draft", "A1 the draft is back");
		assert(await picked(page) === "All rooms", "A1 opened again it asks all rooms");
		// The next question stands under the earlier ones.
		await ask(page, "One more QWORD-a1c?");
		assert(JSON.stringify(await questions(page)) === JSON.stringify(["What is planned QWORD-a1?", "And QWORD-a1b SOURCE?", "One more QWORD-a1c?"]) && await answers(page).count() === 3, `A1 both questions and answers are back, above the follow-up: ${await questions(page)}`);
		const inView = (target: Page, what: ReturnType<Page["locator"]>) => what.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
		await waitUntil(async () => await inView(page, box(page)) && await inView(page, page.locator(".memory-chat-turn").last().locator(":scope > .memory-chat-line")), "A1 the chat opens at its end, the box in view under it");
		await page.setViewportSize({ width: 1280, height: 900 });
		ok("A1 back from a room: questions, answers and draft are there, and a follow-up works");

		// A2 leaving while it answers.
		let calls = memoryAsks.length;
		await ask(page, "Hold on QWORD-HOLDa2?", false);
		await waitUntil(() => held.length === 1, "A2 the model holds the question");
		await closeAskAll(page);
		release();
		await waitUntil(() => keptChat().exchanges.some((e) => e.question.includes("HOLDa2") && e.state === "answered"), "A2 the server keeps the answer", ANSWERED_MS);
		const backRead = nextChatRead(page, "A2 back in the chat");
		await openAskAll(page);
		await backRead;
		assert(memoryAsks.length === calls + 1, `A2 one model call, got ${memoryAsks.length - calls}`);
		await askAfterHold(page, "Back again QWORD-a2c?");
		await answers(page).filter({ hasText: "AWORD-HOLDa2" }).waitFor({ timeout: DRAWN_MS });
		calls = memoryAsks.length;
		await ask(page, "Hold on QWORD-HOLDb2?", false);
		await waitUntil(() => held.length === 1, "A2 the model holds the second question");
		const reloadRead = nextChatRead(page, "A2 after the reload");
		await page.reload();
		await openAskAll(page);
		await reloadRead;
		// A question asked meanwhile stands under the one that is still being answered.
		const heldMeanwhile = held.length;
		await ask(page, "Meanwhile QWORD-a2d?", false);
		await page.locator(".memory-chat-turn").filter({ hasText: "Hold on QWORD-HOLDb2?" }).locator(".memory-chat-line.is-asking").waitFor({ timeout: DRAWN_MS });
		// The mark is in the chat it carries, so the model holds it too.
		await waitUntil(() => held.length > heldMeanwhile, "[setup] A2 the question asked meanwhile is held");
		release();
		await answers(page).filter({ hasText: "AWORD-a2d" }).waitFor({ timeout: DRAWN_MS });
		await waitUntil(() => keptChat().exchanges.some((e) => e.question.includes("HOLDb2") && e.state === "answered"), "A2 the server keeps the answer after the reload", ANSWERED_MS);
		await drawnAfterRead(page, "HOLDb2", nextChatRead(page, "A2 the answer after the reload"));
		assert(memoryAsks.length === calls + 2, `A2 after a reload one model call, and one for the question asked meanwhile, got ${memoryAsks.length - calls}`);
		ok("A2 a question left while it is answered, by leaving or by a reload, finds its answer after one model call");

		// A4 Clear chat.
		await ask(page, "Hold on QWORD-HOLD4?", false);
		await waitUntil(() => held.length === 1, "A4 the model holds the question");
		await pick(page, "Client Brief");
		await box(page).fill("draft4");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "A4 the chat empties");
		const late = page.waitForResponse((r) => r.url().endsWith("/api/memory/ask"), { timeout: ANSWERED_MS });
		release();
		await late;
		// The check itself: the late answer is in the page, and nothing may draw it in this half second.
		await page.waitForTimeout(500);
		assert((await questions(page)).length === 0 && await page.getByText("AWORD-HOLD4").count() === 0, "A4 the held answer lands nowhere on screen");
		assert(keptChat().exchanges.length === 0 && !fs.readFileSync(chatFile, "utf-8").includes("HOLD4"), "A4 nor on disk");
		assert(await box(page).inputValue() === "" && await picked(page) === "All rooms", "A4 the draft and the picks are cleared");
		ok("A4 Clear chat empties the chat, the draft and the picks, and a held answer lands nowhere");

		// A3 after a restart.
		await ask(page, "Before the restart QWORD-a3?");
		await ask(page, "Cut by it QWORD-HOLD3?", false);
		await waitUntil(() => keptChat().exchanges.some((e) => e.question.includes("HOLD3") && e.state === "asking"), "A3 the cut question is kept as asking");
		await killSmokeServer(server);
		held.splice(0);
		const cutVersion = keptChat().version;
		await startServer();
		// The open page's next read finds the question cut, long before the two-minute limit, and the cut is written with a new version.
		await nextChatRead(page, "A3 the open page's read after the restart");
		await waitUntil(() => keptChat().version > cutVersion && keptChat().exchanges.some((e) => e.question.includes("HOLD3") && e.state === "cut"), "A3 the cut is written, with a new version", DRAWN_MS);
		// The page takes it: the question shows once, cut.
		await waitUntil(async () => (await cuts(page).count()) === 1 && (await box(page).inputValue()) === "", "A3 the cut question has its line, and the box is empty", DRAWN_MS);
		assert((await questions(page)).filter((asked) => asked.includes("HOLD3")).length === 1 && (await lineWith(page, "back in the box").count()) === 0, "A3 the cut question shows once, and no line says it is in the box");
		const a3Read = nextChatRead(page, "A3 after the reload");
		await page.reload();
		await openAskAll(page);
		await a3Read;
		await askAfterHold(page, "After the reload QWORD-a3c?");
		await answers(page).filter({ hasText: /\bAWORD-a3 from memory\./ }).waitFor({ timeout: DRAWN_MS });
		assert(await cuts(page).count() === 1, "A3 the cut question says so");
		ok("A3 after a restart the chat is back, and the cut question says so");

		// A4b stale windows and late requests.
		const other = await ctx.newPage();
		const otherRead = nextChatRead(other, "A4b the other window opens the chat");
		await open(other);
		await openAskAll(other);
		await otherRead;
		await askAfterHold(other, "From the other window QWORD-a4o?");
		await answers(other).filter({ hasText: /\bAWORD-a3 from memory\./ }).waitFor({ timeout: DRAWN_MS });
		await newQuestion(page).click();
		const dropped = Date.now();
		await waitUntil(async () => (await questions(other)).length === 0, "A4b the other window drops the chat within one poll", 12_000);
		assert(Date.now() - dropped < 11_000, "A4b within one poll");
		// A question asked before this window has its own Clear chat back is asked in the old chat.
		await waitUntil(async () => (await questions(page)).length === 0, "A4b this window shows the new chat");
		await ask(page, "Fresh QWORD-b1?");
		await drawnAfterRead(other, "b1", nextChatRead(other, "A4b the other window reads the answer"));
		await newQuestion(page).click();
		await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitUntil(async () => (await questions(other)).length === 0, "A4b at once when the window is shown again", 3_000);
		await waitUntil(async () => (await questions(page)).length === 0, "A4b this window shows the new chat again");
		// A window that hasn't read the cleared chat yet: its reads are held back.
		await ask(page, "Again QWORD-b2?");
		await drawnAfterRead(other, "b2", nextChatRead(other, "A4b the other window reads the second answer"));
		// Two reads out of order around Clear chat in another window: the older one, answered last, puts nothing back.
		const beforeOther = keptChat();
		let heldOld: (() => Promise<void>) | undefined;
		await page.route("**/api/memory/ask/chat*", async (route) => {
			if (route.request().method() !== "GET" || heldOld) return route.continue();
			heldOld = () => route.fulfill({ json: { kept: true, chat: beforeOther } });
		});
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitUntil(() => heldOld !== undefined, "A4b an older read is held");
		await newQuestion(other).click();
		await waitUntil(async () => (await questions(other)).length === 0, "A4b Clear chat in the other window");
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitUntil(async () => (await questions(page)).length === 0, "A4b the first window takes the new chat");
		await heldOld!();
		// The check itself: the older read's chat is in the page, and nothing may draw it in this half second.
		await page.waitForTimeout(500);
		assert((await questions(page)).length === 0, "A4b the older read, answered last, puts nothing back");
		await page.unroute("**/api/memory/ask/chat*");
		await ask(page, "Once more QWORD-b5?");
		await drawnAfterRead(other, "b5", nextChatRead(other, "A4b the other window reads the answer once more"));
		await other.route("**/api/memory/ask/chat*", (route) => route.abort());
		// A read sent before Clear chat and answered after it puts nothing back.
		const oldChat = keptChat();
		let heldRead: (() => Promise<void>) | undefined;
		await page.route("**/api/memory/ask/chat*", async (route) => {
			if (route.request().method() !== "GET" || heldRead) return route.continue();
			heldRead = () => route.fulfill({ json: { kept: true, chat: oldChat } });
		});
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitUntil(() => heldRead !== undefined, "A4b a read of the old chat is held");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "A4b Clear chat empties the first window");
		await heldRead!();
		// The check itself: the old chat's read is in the page, and nothing may draw it in this half second.
		await page.waitForTimeout(500);
		assert((await questions(page)).length === 0, "A4b a read answered after Clear chat puts nothing back");
		await page.unroute("**/api/memory/ask/chat*");
		calls = memoryAsks.length;
		await ask(other, "Stale QWORD-stale?", false);
		await waitUntil(async () => (await box(other).inputValue()) === "Stale QWORD-stale?" && !(await askButton(other).isDisabled()), "A4b the stale question is back in the box");
		assert((await questions(other)).length === 0 && memoryAsks.length === calls && !fs.readFileSync(chatFile, "utf-8").includes("QWORD-stale"), "A4b it saved nothing and called no model, and the window shows the kept chat");
		await other.unroute("**/api/memory/ask/chat*");
		await box(other).fill("");
		let heldRoute: Route | undefined;
		await other.route("**/api/memory/ask", (route) => { heldRoute = route; });
		await ask(other, "Late QWORD-late?", false);
		await waitUntil(() => heldRoute !== undefined, "A4b the request is held");
		await ask(page, "Meanwhile QWORD-b3?");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "A4b Clear chat in the first window");
		// The window with its question out follows Clear chat within one poll, the question back in the box.
		await waitUntil(async () => (await box(other).inputValue()) === "Late QWORD-late?" && !(await askButton(other).isDisabled()), "A4b the late question is back in the box", 12_000);
		const lateDone = other.waitForResponse((r) => r.url().endsWith("/api/memory/ask"));
		await heldRoute!.continue();
		await lateDone;
		assert(memoryAsks.length === calls + 1 && !fs.readFileSync(chatFile, "utf-8").includes("QWORD-late"), "A4b the late request saved nothing and called no model");
		await other.unroute("**/api/memory/ask");
		await other.close();
		// A question whose request never arrives stays on screen, cut, and is back in an empty box; a draft typed meanwhile is kept.
		await page.route("**/api/memory/ask", (route) => route.abort());
		await ask(page, "Lost QWORD-lost?", false);
		await waitUntil(async () => (await box(page).inputValue()) === "Lost QWORD-lost?" && !(await askButton(page).isDisabled()), "A4b a question whose request never arrived is back in the box");
		await page.unroute("**/api/memory/ask");
		let lostRoute: Route | undefined;
		await page.route("**/api/memory/ask", (route) => { lostRoute = route; });
		await ask(page, "Lost again QWORD-lost2?", false);
		await waitUntil(() => lostRoute !== undefined, "A4b the second request is held");
		await box(page).fill("Typed meanwhile");
		await lostRoute!.abort();
		await waitUntil(async () => (await cuts(page).count()) === 2, "A4b the lost question stays on screen, cut");
		assert(await box(page).inputValue() === "Typed meanwhile", "A4b the draft typed meanwhile is kept");
		assert(JSON.stringify(await questions(page)) === JSON.stringify(["Lost QWORD-lost?", "Lost again QWORD-lost2?"]), `A4b both lost questions show: ${JSON.stringify(await questions(page))}`);
		await page.unroute("**/api/memory/ask");
		// Later questions come after them, on screen and in what the model is sent; a lost repeat of an answered question stays.
		await ask(page, "After QWORD-after?");
		await page.route("**/api/memory/ask", (route) => route.abort());
		await ask(page, "After QWORD-after?", false);
		await waitUntil(async () => (await cuts(page).count()) === 3, "A4b the lost repeat shows, cut");
		await page.unroute("**/api/memory/ask");
		await ask(page, "Then QWORD-then?");
		const order = ["Lost QWORD-lost?", "Lost again QWORD-lost2?", "After QWORD-after?", "After QWORD-after?", "Then QWORD-then?"];
		assert(JSON.stringify(await questions(page)) === JSON.stringify(order), `A4b the questions keep the order they were asked in: ${JSON.stringify(await questions(page))}`);
		const sent = memoryAsks[memoryAsks.length - 1]!;
		const at = (q: string, from = 0) => sent.indexOf(`You: ${q}`, from);
		assert(at("Lost QWORD-lost?") >= 0 && at("Lost QWORD-lost?") < at("After QWORD-after?") && at("After QWORD-after?", at("After QWORD-after?") + 1) > at("After QWORD-after?"), "A4b the model gets them in that order");
		// Ask again sends a cut question once more, and leaves another draft in the box.
		await box(page).fill("Another draft");
		await answerDrawn(page, "Lost QWORD-lost?", () => cuts(page).first().getByRole("button", { name: "Ask again" }).click());
		assert(await box(page).inputValue() === "Another draft", "A4b Ask again leaves another draft in the box");
		await box(page).fill("");
		ok("A4b a second window follows Clear chat, and its stale or late question saves nothing and comes back");

		// A4c long chats.
		const longAnswer = (i: number) => `${"x".repeat(7_990)}-answer-${i}`;
		const long: Chat = { chatId: "long", version: 1, rooms: "all", exchanges: Array.from({ length: 150 }, (_, i) => ({ id: `l${i}`, question: `Long question ${i}`, askedAt: 1, state: "answered", answer: longAnswer(i), provider: "fake-claude" })) };
		fs.writeFileSync(chatFile, JSON.stringify({ schemaVersion: 1, ...long, exchanges: long.exchanges.map((e) => ({ ...e, sources: [] })) }));
		assert(fs.statSync(chatFile).size > 1024 * 1024, "A4c the kept chat is over 1 MiB");
		const longRead = nextChatRead(page, "A4c the long chat");
		await page.reload();
		await openAskAll(page);
		await longRead;
		let sentBytes = 0;
		page.on("request", (request) => { if (request.url().endsWith("/api/memory/ask")) sentBytes = request.postData()?.length ?? 0; });
		await ask(page, "After all that QWORD-long?");
		// 150 long answers to draw: twice the usual limit.
		await waitUntil(async () => (await questions(page)).length === 151, "A4c the long chat shows, the follow-up under it", 2 * DRAWN_MS);
		assert(sentBytes > 0 && sentBytes < 64 * 1024, `A4c the request stays small: ${sentBytes} bytes`);
		const lastSix = [147, 148, 149].flatMap((i) => [`You: Long question ${i}`, `Assistant: ${longAnswer(i).slice(0, 1500)}`]);
		const trigger = `Conversation so far:\n\n${lastSix.join("\n\n")}\n\nYou: After all that QWORD-long?`;
		assert(memoryAsks[memoryAsks.length - 1]!.includes(JSON.stringify(trigger).slice(1, -1)), "A4c the model gets the same last six messages");
		ok("A4c a chat over 1 MiB takes a follow-up in a small request, and the model gets the same last six messages");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "the long chat is cleared");

		// A7 a chat that can't be read, then a full one.
		fs.writeFileSync(chatFile, "not a chat");
		const brokenRead = nextChatRead(page, "A7 the chat that can't be read");
		await page.reload();
		await openAskAll(page);
		await brokenRead;
		// The window says so with its way out, and sends nothing.
		let askedMeanwhile = 0;
		const countAsks = (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask") askedMeanwhile += 1; };
		page.on("request", countAsks);
		const callsBefore = memoryAsks.length;
		await lineWith(page, ASK_CHAT_UNREADABLE_LINE).waitFor({ timeout: DRAWN_MS });
		await box(page).fill("Into a broken chat QWORD-a7?");
		await box(page).press("Enter");
		assert(askedMeanwhile === 0 && memoryAsks.length === callsBefore, `A7 Enter sends nothing, got ${askedMeanwhile} requests`);
		page.off("request", countAsks);
		assert(await askButton(page).isDisabled(), "A7 Send is greyed while the chat can't be read");
		await newQuestion(page).click();
		await waitUntil(async () => (await lineWith(page, ASK_CHAT_UNREADABLE_LINE).count()) === 0 && fs.readFileSync(chatFile, "utf-8").startsWith("{") && keptChat().exchanges.length === 0, "A7 Clear chat starts over");
		await box(page).fill("Into a new chat");
		assert(await askButton(page).isEnabled(), "A7 and Ask works again");
		await box(page).fill("");
		const full: Chat = { chatId: "full", version: 1, rooms: "all", exchanges: Array.from({ length: 200 }, (_, i) => ({ id: `f${i}`, question: `Full question ${i}`, askedAt: 1, state: "answered", answer: `Full answer ${i}.`, provider: "fake-claude" })) };
		fs.writeFileSync(chatFile, JSON.stringify({ schemaVersion: 1, ...full, exchanges: full.exchanges.map((e) => ({ ...e, sources: [] })) }));
		const fullRead = nextChatRead(page, "A7 the full chat");
		await page.reload();
		await openAskAll(page);
		await fullRead;
		await ask(page, "One more QWORD-a7b?", false);
		await lineWith(page, ASK_CHAT_FULL_LINE).waitFor({ timeout: DRAWN_MS });
		// 200 questions to draw: twice the usual limit.
		await waitUntil(async () => (await questions(page)).length === 200, "A7 the full chat shows", 2 * DRAWN_MS);
		await page.locator(".memory-chat-thread").evaluate((el) => el.scrollTo(0, 0));
		// Clearing fails once: the line says so, in view from wherever Clear chat was pressed.
		await page.route("**/api/memory/ask/chat", (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.fallback()));
		await newQuestion(page).click();
		await lineWith(page, ASK_CLEAR_FAILED_LINE).waitFor({ timeout: 10_000 });
		await waitUntil(() => inView(page, lineWith(page, ASK_CLEAR_FAILED_LINE)), "A7 a clear that fails says so in view");
		assert((await questions(page)).length === 200, "A7 the chat stays when clearing fails");
		await page.unroute("**/api/memory/ask/chat");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0 && (await lineWith(page, ASK_CHAT_FULL_LINE).count()) === 0, "A7 Clear chat starts a full chat over");
		ok("A7 a chat that can't be read says so, sending nothing, greys Ask, and Clear chat starts it over, as it does a full chat");

		// A8 the kept chat read late.
		await ask(page, "Before the late read QWORD-a5?");
		// Every read of the chat is held, so none lands before the picks.
		const heldChat: Route[] = [];
		let holding = true;
		await page.route("**/api/memory/ask/chat*", (route) => { if (!holding) return route.continue(); heldChat.push(route); });
		await page.reload();
		await openAskAll(page);
		await waitUntil(() => heldChat.length > 0, "A8 the kept chat's read is held");
		await pick(page, "Client Brief", "Pricing Notes");
		holding = false;
		console.log(`  ..  A8 chat reads held while picking: ${heldChat.length}`);
		for (const route of heldChat.splice(0)) await route.continue();
		await page.unroute("**/api/memory/ask/chat*");
		await page.locator(".memory-chat-turn").first().waitFor({ timeout: ANSWERED_MS });
		assert(await picked(page) === "2 rooms", `A8 the rooms picked meanwhile stay picked: ${await picked(page)}`);
		const asked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/memory/ask"));
		await ask(page, "Only these QWORD-a8?");
		assert(JSON.stringify([...(await asked).postDataJSON().rooms].sort()) === JSON.stringify([brief, pricing].sort()), "A8 only they are asked");
		ok("A8 rooms picked while the kept chat is being read stay picked");

		// A9 the longest question, and the box empty from the moment a question is asked.
		const count = page.locator(".ask-count");
		await box(page).fill("Short QWORD-a9s?");
		assert(await count.count() === 0, "[control] A9 far from the end there is no count");
		const send = page.getByRole("button", { name: "Ask", exact: true }), longest = `Long QWORD-a9 ${"x".repeat(ASK_QUESTION_CHARS)}`.slice(0, ASK_QUESTION_CHARS);
		// Pasted, a longer one stays whole in the box and isn't sent, so no end is lost without a word.
		await box(page).fill(`${longest}end`);
		assert(await box(page).inputValue() === `${longest}end`, "A9 the box cuts nothing off");
		assert(await count.innerText() === askCharsLeftLine(-3), `A9 the box says how many are too many: ${await count.textContent()}`);
		assert(await send.isDisabled(), "A9 a question that is too long can't be sent");
		await box(page).press("Enter");
		assert(await box(page).inputValue() === `${longest}end`, "A9 nor by Enter");
		for (const _ of "end") await box(page).press("Backspace");
		assert(await count.innerText() === askCharsLeftLine(0) && await send.isEnabled(), `A9 the count follows the box: ${await count.textContent()}`);
		const sentLong = memoryAsks.length;
		await answerDrawn(page, longest, () => box(page).press("Enter"));
		assert(memoryAsks.slice(sentLong).some((body) => body.includes(longest)), "A9 the model gets the longest question whole");
		assert(keptChat().exchanges.some((e) => e.question === longest), "A9 the kept chat holds the longest question whole");
		await waitUntil(async () => await box(page).inputValue() === "", "A9 once answered, the box is empty", DRAWN_MS);
		const heldQuestion = "Held QWORD-a9h HOLD?";
		const heldBefore = held.length;
		await box(page).fill(heldQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > heldBefore, "[control] A9 the model holds the question", ANSWERED_MS);
		assert(await box(page).inputValue() === "", `A9 while it is asked, the question stands in the chat and not in the box: ${JSON.stringify(await box(page).inputValue())}`);
		release();
		await answers(page).filter({ hasText: "AWORD-a9h" }).waitFor({ timeout: ANSWERED_MS });
		await waitUntil(async () => await box(page).inputValue() === "", "A9 once answered, the box is empty", DRAWN_MS);
		// The held question leaves the chat, so no later question carries it to the model.
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared");
		// The same words typed again once the answer has begun are a new draft: the rest of the answer leaves them in the box.
		const splitQuestion = "Again QWORD-a9s SPLIT?";
		const splitBefore = held.length;
		await box(page).fill(splitQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > splitBefore, "[control] A9 the model has sent the answer's first words and holds the rest", ANSWERED_MS);
		await waitUntil(async () => await box(page).inputValue() === "", "[control] A9 the answer's first words empty the box", DRAWN_MS);
		await box(page).fill(splitQuestion);
		release();
		await answers(page).filter({ hasText: "AWORD-a9s from memory." }).waitFor({ timeout: ANSWERED_MS });
		// The page has taken the answer's end once no answer is drawn as still being written.
		await waitUntil(async () => keptChat().exchanges.some((e) => e.question === splitQuestion && e.state === "answered") && await page.locator(".assistant-markdown[data-streaming]").count() === 0 && await answers(page).filter({ hasText: "AWORD-a9s from memory." }).count() > 0, "[setup] A9 the split answer has ended on the page", ANSWERED_MS);
		assert(await box(page).inputValue() === splitQuestion, `A9 the same words typed again after the answer began stay in the box, got ${JSON.stringify(await box(page).inputValue())}`);
		await box(page).fill("");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared again");
		// The same words typed again once the answer has begun, and then the answer's stream cut on its way to the page: the
		// chat read on the cut finds the question kept, and the new draft stays in the box. The page's fetch hands the next
		// question's answer through a stream the smoke can break.
		type Cuttable = { cutNextAsk?: boolean; cutAsk?: () => void };
		await page.evaluate(() => {
			const w = window as unknown as Cuttable;
			const real = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				const res = await real(input, init);
				if (!w.cutNextAsk || init?.method !== "POST" || !String(input).endsWith("/api/memory/ask") || !res.body) return res;
				const reader = res.body.getReader();
				// No named function in here: the page has no helper tsx would wrap one in.
				const cutting = new Promise<never>((_, reject) => { w.cutAsk = () => reject(new TypeError("The stream was cut.")); });
				w.cutNextAsk = false;
				const body = new ReadableStream<Uint8Array>({ async pull(controller) {
					const read = await Promise.race([reader.read(), cutting]);
					if (read.done) controller.close();
					else controller.enqueue(read.value);
				} });
				return new Response(body, { status: res.status, headers: res.headers });
			};
			w.cutNextAsk = true;
		});
		// The box empties as the question is asked, so only this says that the answer has begun: the cut before leaves its own
		// `cutAsk` behind, and a cut too early would be of that one.
		const canBeCut = (row: string) => waitUntil(() => page.evaluate(() => { const w = window as unknown as Cuttable; return !w.cutNextAsk && typeof w.cutAsk === "function"; }), `[setup] ${row} the answer's stream on its way can be cut`, ANSWERED_MS);
		const cutQuestion = "Cut QWORD-a9c SPLIT?";
		const cutBefore = held.length;
		await box(page).fill(cutQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > cutBefore, "[control] A9 the model has sent the cut answer's first words and holds the rest", ANSWERED_MS);
		await waitUntil(async () => await box(page).inputValue() === "", "[control] A9 the cut answer's first words empty the box", DRAWN_MS);
		await box(page).fill(cutQuestion);
		// The chat reads wait until the cut question is drawn with Ask again; let go, they take the kept question in its place.
		const heldReads: Route[] = [];
		await page.route("**/api/memory/ask/chat*", (route) => { heldReads.push(route); });
		const askAgain = page.getByRole("button", { name: "Ask again", exact: true });
		await canBeCut("A9");
		await page.evaluate(() => (window as unknown as Cuttable).cutAsk?.());
		await askAgain.waitFor({ timeout: DRAWN_MS });
		await waitUntil(() => heldReads.length > 0, "[setup] A9 the chat is read on the cut");
		for (const route of heldReads.splice(0)) await route.continue();
		await page.unroute("**/api/memory/ask/chat*");
		await waitUntil(async () => await askAgain.count() === 0, "[setup] A9 the chat read on the cut has taken the kept question", DRAWN_MS);
		assert(await box(page).inputValue() === cutQuestion, `A9 the same words typed again after the answer began stay in the box when its stream is cut, got ${JSON.stringify(await box(page).inputValue())}`);
		release();
		await answers(page).filter({ hasText: "AWORD-a9c from memory." }).waitFor({ timeout: ANSWERED_MS });
		await box(page).fill("");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared after the cut");
		// Cut with the box empty, the question is back in it; she clears it and types the same words again before the chat
		// read on the cut lands: they are hers now, and stay.
		await page.evaluate(() => { (window as unknown as Cuttable).cutNextAsk = true; });
		const againQuestion = "Cut again QWORD-a9d SPLIT?";
		const againBefore = held.length;
		await box(page).fill(againQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > againBefore, "[control] A9 the model has sent the second cut answer's first words and holds the rest", ANSWERED_MS);
		await waitUntil(async () => await box(page).inputValue() === "", "[control] A9 the second cut answer's first words empty the box", DRAWN_MS);
		const heldAgain: Route[] = [];
		await page.route("**/api/memory/ask/chat*", (route) => { heldAgain.push(route); });
		await canBeCut("A9");
		await page.evaluate(() => (window as unknown as Cuttable).cutAsk?.());
		await askAgain.waitFor({ timeout: DRAWN_MS });
		assert(await box(page).inputValue() === againQuestion, `[control] A9 a cut with the box empty puts the question back in it, got ${JSON.stringify(await box(page).inputValue())}`);
		await box(page).fill("");
		await box(page).fill(againQuestion);
		await waitUntil(() => heldAgain.length > 0, "[setup] A9 the chat is read on the second cut");
		for (const route of heldAgain.splice(0)) await route.continue();
		await page.unroute("**/api/memory/ask/chat*");
		await waitUntil(async () => await askAgain.count() === 0, "[setup] A9 the chat read on the second cut has taken the kept question", DRAWN_MS);
		assert(await box(page).inputValue() === againQuestion, `A9 the same words typed again over the question a cut put back stay in the box, got ${JSON.stringify(await box(page).inputValue())}`);
		release();
		await answers(page).filter({ hasText: "AWORD-a9d from memory." }).waitFor({ timeout: ANSWERED_MS });
		await box(page).fill("");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared after the second cut");
		ok("A9 the box takes 2,000 characters and says how many are left; the box empties as soon as a question is asked, and the same words typed again once its answer began stay there, also when its stream is cut, and over the question a cut put back");

		// A10 Clear chat pressed while a question is out, its DELETE held. Then a cut puts the question back, the page's own doing, or she types the question again herself.
		// What the box holds once the chat is cleared is returned.
		const clearWhileOut = async (row: string, typed: string, then: "cut" | "she types it again"): Promise<string> => {
			await ask(page, `Before QWORD-${row}b?`);
			const before = held.length;
			if (then === "cut") await page.evaluate(() => { (window as unknown as Cuttable).cutNextAsk = true; });
			await box(page).fill(typed);
			await box(page).press("Enter");
			await waitUntil(() => held.length > before, `[control] ${row} the model holds the question before its first words`, ANSWERED_MS);
			assert(await box(page).inputValue() === "", `[control] ${row} the question out has left the box, got ${JSON.stringify(await box(page).inputValue())}`);
			let clearHeld: Route | null = null;
			await page.route("**/api/memory/ask/chat", (route) => { if (route.request().method() === "DELETE" && !clearHeld) clearHeld = route; else void route.fallback(); });
			await newQuestion(page).click();
			await waitUntil(() => clearHeld !== null, `[setup] ${row} Clear chat is held on its way`);
			// The held question is let go: its first words go out and the rest is held again.
			release();
			await waitUntil(() => held.length > 0, `[control] ${row} the model has sent the first words and holds the rest`, ANSWERED_MS);
			await waitUntil(async () => await box(page).inputValue() === "", `[control] ${row} the box is still empty after the answer's first words`, DRAWN_MS);
			if (then === "cut") {
				await canBeCut(row);
				await page.evaluate(() => (window as unknown as Cuttable).cutAsk?.());
				await waitUntil(async () => await box(page).inputValue() === typed.trim(), `[control] ${row} the cut puts the question back in the box`, DRAWN_MS);
			} else await box(page).fill(typed);
			await clearHeld!.continue();
			await page.unroute("**/api/memory/ask/chat");
			await waitUntil(async () => (await questions(page)).length === 0 && keptChat().exchanges.length === 0, `[setup] ${row} the chat is cleared`, ANSWERED_MS);
			const left = await box(page).inputValue();
			release();
			await box(page).fill("");
			return left;
		};
		const putBack = await clearWhileOut("a10", "Out QWORD-a10o HOLD SPLIT?", "cut");
		assert(putBack === "", `A10 once Clear chat has cleared the chat, the question the page put back is gone from the box, got ${JSON.stringify(putBack)}`);
		const retyped = "Out QWORD-a10r HOLD SPLIT?";
		const hers = await clearWhileOut("a10r", retyped, "she types it again");
		assert(hers === retyped, `A10 the same words she typed again after Clear chat was pressed stay in the box once it has cleared the chat, got ${JSON.stringify(hers)}`);
		// Sent from a box that held a space after it, the question comes back without it: it goes all the same.
		const spaced = await clearWhileOut("a10s", "Out QWORD-a10s HOLD SPLIT? ", "cut");
		assert(spaced === "", `A10 a question typed with a space after it, put back by the page, is gone from the box once Clear chat has cleared the chat, got ${JSON.stringify(spaced)}`);
		ok("A10 Clear chat pressed while a question is out leaves the box empty, also after a cut put the question back, with or without a space after it; the same words she types again after the press stay");

		// B3 twelve rooms.
		const extras = Array.from({ length: 9 }, (_, i) => { const id = create(`Extra ${i + 1}`); conversation(id, said(`Extra talk ${i + 1}.`)); return id; });
		await pick(page, "All rooms");
		await ask(page, "Twelve QWORD-b3b?");
		assert((await note(page)).includes("and 9 more rooms yet") && (await namedRooms(page)).length === 4, `B3 twelve rooms: ${await note(page)}`);
		ok("B3 twelve rooms show three names and \"and 9 more rooms\"");
		const archive = async (id: string) => assert((await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(id)}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${id}` }) })).ok, `archived ${id}`);
		for (const id of extras) await archive(id);

		// A6 rooms that go, archived where this page doesn't see it.
		await page.reload();
		await openAskAll(page);
		await pick(page, "Pricing Notes", "Outside Picks");
		await archive(outside);
		await waitUntil(async () => await picked(page) === "Pricing Notes", "A6 the archived room leaves the picks", ANSWERED_MS);
		await archive(pricing);
		await waitUntil(async () => await picked(page) === "Pick a room", "A6 the last picked room goes, and it does not turn into All rooms", ANSWERED_MS);
		assert(await box(page).getAttribute("placeholder") === ASK_PICK_A_ROOM, "A6 the box says what to do");
		await box(page).fill("A draft QWORD-a6?");
		assert(await askButton(page).isDisabled(), "A6 Ask waits for a pick");
		await pick(page, "All rooms");
		assert(await askButton(page).isEnabled(), "A6 with a pick it asks again");
		await box(page).fill("");
		ok("A6 picked rooms that go leave the picks, and Ask waits for a pick");

		// B2 a real Remember takes the room off the line within one poll. The desktop has no Remember button, so it
		// goes through Remember's own routes, the read and the save the dialog makes.
		const briefConversation = String(JSON.parse(fs.readFileSync(path.join(agentsRoot, brief, "runtime", "state.json"), "utf-8")).activeThreadId);
		const rememberRoute = async (step: "propose" | "approve", body: unknown) => {
			const response = await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(brief)}/checkpoint/${step}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			return { status: response.status, body: await response.json() as any };
		};
		const proposed = await rememberRoute("propose", { conversationId: briefConversation, density: "standard" });
		assert(proposed.status === 200, `B2 Remember reads the conversation, got ${proposed.status}`);
		const parts = rememberPartsOfPage(String(proposed.body.proposedRecentContext));
		assert(parts, "B2 the page splits into its parts");
		const saved = await rememberRoute("approve", { conversationId: briefConversation, density: proposed.body.density, proposal: proposed.body, approvedFields: parts.parts });
		assert(saved.status === 200, `B2 Remember saves, got ${saved.status}`);
		await ask(page, "After Remember QWORD-b2?");
		assert(!(await namedRooms(page)).includes("Client Brief"), `B2 the next answer doesn't name the room: ${await note(page)}`);
		ok("B2 after a real Remember the next answer no longer names the room");

		// B4 a conversation moved on in another window.
		// This window leaves the room, which is one window's at a time.
		await open(page);
		await page.reload();
		const roomPage = await ctx.newPage();
		await open(roomPage);
		await enterRoom(roomPage, "Client Brief");
		await say(roomPage, "Fresh talk after Remember.");
		await roomPage.close();
		await openAskAll(page);
		await pick(page, "Client Brief");
		await ask(page, "Where from QWORD-b4 SOURCE?");
		assert((await namedRooms(page)).includes("Client Brief"), "B4 the new conversation is named");
		const from = (name: string) => page.locator(".memory-chat-turn").last().getByRole("link", { name: `From ${name}` });
		await from("Client Brief").click();
		await page.getByText("Fresh talk after Remember.").waitFor({ timeout: 15_000 });
		assert(await page.getByText("We moved the launch to May.").count() === 0, "B4 it opens the conversation the room is on now");
		// A room archived meanwhile: the list the page holds still names it.
		const gone = create("Gone Soon");
		conversation(gone, said("Soon gone."));
		await page.reload();
		await openAskAll(page);
		await pick(page, "Gone Soon");
		await ask(page, "And from QWORD-b4b SOURCE?");
		await archive(gone);
		await from("Gone Soon").click();
		await page.getByText("The room this link leads to is archived. You find it under All rooms.").waitFor({ timeout: 15_000 });
		ok("B4 an answer's room opens where it moved on in another window, and a room archived meanwhile lands on All rooms with its line");
		await ctx.close();

		// B6 the desktop: Client Brief's conversation still holds a message Remember hasn't added,
		// and the answer has no line asking for a Remember the desktop doesn't have.
		await stopSmokeServer(server);
		await startServer(false);
		const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const desktop = await desktopCtx.newPage();
		await open(desktop);
		await openAskAll(desktop);
		await ask(desktop, "On the desktop QWORD-b6?");
		assert(await note(desktop) === "", `B6 the desktop's answer has no line asking for Remember: ${await note(desktop)}`);
		ok("B6 the desktop's answer has no line asking for a Remember it doesn't have");

		await desktop.locator(".ask-go-on").getByText(ASK_LOOKED_IN).waitFor({ timeout: DRAWN_MS });
		await ask(desktop, "Which venue should we take QWORD-b7?");
		await desktop.locator(".ask-go-on").last().getByRole("button", { name: "Search messages and files" }).click();
		assert(await desktop.getByRole("combobox", { name: "Find" }).inputValue() === "venue QWORD-b7", `B7 the finder opens with the question's words, got ${await desktop.getByRole("combobox", { name: "Find" }).inputValue()}`);
		await desktop.keyboard.press("Escape");
		await answers(desktop).filter({ hasText: "AWORD-b7" }).waitFor();
		assert(await desktop.locator(".finder").count() === 0, "B7 Escape in the finder goes back to the answer");
		// The word misspelt in the question is looked for as the answer spells it, and what holds it is counted without a press.
		conversation(create("Kitchen"), [{ kind: "user", id: "k1", text: "Which dishwasher detergent is best?", ts: Date.now() }, { kind: "assistant", id: "k2", text: "Take a dishwasher detergent without phosphate.", ts: Date.now() }]);
		await ask(desktop, "Which dishwaser detergent did we pick QWORD-7?");
		await desktop.locator(".ask-go-on").last().getByText("2 messages or files have “dishwasher detergent”").waitFor({ timeout: DRAWN_MS });
		await desktop.locator(".ask-go-on").last().getByRole("button", { name: "Show", exact: true }).click();
		assert(await desktop.getByRole("combobox", { name: "Find" }).inputValue() === "dishwasher detergent", "B7 the finder opens with the word spelt right");
		await desktop.keyboard.press("Escape");
		await desktop.locator(".ask-go-on").last().getByRole("button", { name: "Ask one room" }).click();
		assert(await desktop.getByRole("menu", { name: "Ask one room" }).getByRole("menuitem", { name: "Client Brief" }).count() === 1, "B7 each room can be asked by itself");
		await desktop.keyboard.press("Escape");
		await ask(desktop, "Where from QWORD-b7s SOURCE?");
		assert(await desktop.locator(".memory-chat-turn").last().locator(".ask-go-on").count() === 0, "[control] B7 an answer that names its room has no such line");
		await ask(desktop, "Write a short speech for my brother's wedding QWORD-b7w SOURCE");
		const anew = desktop.locator(".memory-chat-turn").last().locator(".ask-app");
		await anew.getByRole("button", { name: "New room", exact: true }).click();
		assert(await desktop.getByRole("dialog").getByText("Write a short speech for my brother's wedding").count() + await desktop.getByRole("dialog").locator("textarea").evaluateAll((boxes) => boxes.filter((box) => (box as HTMLTextAreaElement).value.startsWith("Write a short speech")).length) > 0, "B7 words that begin something new lead to a room of their own, and go along");
		await desktop.keyboard.press("Escape");
		await openAskAll(desktop);
		await ask(desktop, "And of this QWORD-b7p SPLIT?", false);
		await desktop.locator(".memory-chat-turn").last().getByText("AWORD-b7p").waitFor({ timeout: DRAWN_MS });
		await desktop.locator(".memory-ask-box").getByRole("button", { name: "Stop" }).click();
		await askButton(desktop).waitFor({ timeout: DRAWN_MS });
		const cutShort = desktop.locator(".memory-chat-turn").last();
		await cutShort.locator(".memory-chat-line").filter({ hasText: "Stopped." }).waitFor({ timeout: DRAWN_MS });
		assert(await cutShort.getByText("AWORD-b7p").count() === 1 && await cutShort.locator(".ask-go-on").count() === 0, "B7 what was already written stays, with the word Stopped and no line that says nothing was found");
		const before = held.length;
		await ask(desktop, "Take long QWORD-b7h HOLD?", false);
		await waitUntil(() => held.length > before, "[setup] B7 the model holds the question");
		await desktop.locator(".memory-ask-box").getByRole("button", { name: "Stop" }).click();
		await cutShort.locator(".memory-chat-line").filter({ hasText: "Stopped." }).waitFor({ timeout: DRAWN_MS });
		assert(keptChat().exchanges.at(-1)?.state === "failed", "B7 the server ended it, and keeps that it was stopped");
		await askButton(desktop).waitFor({ timeout: DRAWN_MS });
		assert((await desktop.locator(".memory-ask-box").innerText()).includes(ASK_READS), "B7 the box says what it reads");
		ok("B7 the box says what it reads, an answer from no room says where it looked and the ways on, and Stop ends a question and keeps what was written");
		await desktopCtx.close();
	} finally {
		await browser.close();
	}
	console.log("ask-your-rooms-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	release();
	await stopSmokeServer(server);
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
