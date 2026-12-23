// Ask your rooms in the browser: the chat is kept until Clear chat, across
// leaving Home, a reload and a restart, and an answer says which rooms it
// couldn't read yet.
//
// A1  back from a room: the chat left open is open again at its end, its questions, answers and draft there, all rooms
//     are asked again, and a follow-up works
// A2  a question left while it is answered (by leaving, or by a reload) finds its answer, after one model call, in the
//     chat, which is open again
// A3  after a restart the chat is back; a question the restart cut says so at the
//     open page's next read, without waiting out the two-minute limit, and shows once
// A4  Clear chat empties the chat, the draft and the picks, and an answer held past it lands nowhere
// A4b a question asked in a second window shows in the first without moving its reader further up; a second window
//     drops a cleared chat within one poll, and at once when shown again; its
//     question sent before it knew, or held past Clear chat, saves nothing, calls no model, and is back in the box
//     within one poll; a read answered after Clear chat, here or in the other window, puts nothing back;
//     a question whose request never arrives stays on screen, cut, and in an empty box, in the order it
//     was asked, on screen and in what the model is sent
// A4c a chat over 1 MiB takes a follow-up in a small request, and the model gets the same last six messages
// A5  with Home's open items failing the chat shows and asking works
// A6  a picked room archived leaves the picks; the last one gone with two rooms left, Ask waits for a pick
// A7  a chat that can't be read: Home says nothing of it, and Ask there opens the chat, which says so and greys Ask,
//     sending nothing; Clear chat starts it over; so it does for a full chat,
//     and when clearing fails it says so in view, each time, also after she scrolled away while it was on its way
// A8  rooms picked while the kept chat is still being read stay picked: only they are asked
// A9  the box takes 2,000 characters at most and says how many are left near the end, and such a question reaches the
//     model and the kept chat whole; a question sent from the box leaves it empty at once and shows in the chat, while
//     it is asked too; the same words typed again while its answer comes stay there, also when its stream is cut, and so
//     do the same words typed again over the question a cut put back
//     [control: far from the end there is no count]
// A10 Clear chat pressed while a question is out, held on its way: a cut puts the question back in the empty box (typed
//     with a space after it too), and once the chat is cleared the box is empty again; the same words she types again
//     after the press stay
// A11 Stop takes Send's place while a question is answered, and keeps it while she types: pressed, or Esc in the box,
//     the answer stops where it is, the chat keeps it with the line that says so, her words stay in the box, and a
//     follow-up carries it; the stop route refuses a malformed id, and while an answer runs an id no question has
//     stops nothing: that answer comes in full
//     [control: with no question out there is no Stop]
// A12 with the chat scrolled, the box sits on the window's bottom edge with a solid background and the chat ends above
//     it, in both themes; a short chat's box sits on that edge too, in a short window and a tall one
// A13 a paste longer than the box takes says the end didn't fit, also into a full box, until her next edit, also
//     after leaving Home and coming back
//     [control: a paste that fits says nothing]
// A14 Stop pressed before the question reaches the server stops it once it does, and no answer comes, also when Clear
//     chat is pressed meanwhile; stopped, and then the answer's stream broken before its end, the chat shows the
//     stopped answer, with no cut line and an empty box, and a follow-up carries it: in a kept chat whose reads fail
//     meanwhile and then bring it from before the stopped answer was saved, shown once throughout, and in a chat the
//     page keeps alone
// A15 Ask again on a question a cut put back empties the box, and the question stands at the top as after any
//     question; a question sent while Clear chat is on its way has no Stop, and is asked once the chat is cleared,
//     standing at its top
// A16 Clear chat leaves the chat open with Home's ideas in it, and an idea asks there; ← Home shuts the chat, and it
//     stays shut after a reload
//     [control: a chat left open opens again after a reload]
// B1  an answer's note names a room with a message not remembered, and no empty, closed, file-only or
//     consult-only conversation, nor a room outside the picks
// B2  after a real Remember the next answer no longer names the room
// B3  one room has the line; twelve show three names and "and 9 more rooms"
// B4  a room an answer came from opens on its open conversation, moved on in another window too; a room
//     deleted meanwhile lands on All rooms with its line, and once the page has read its room list again the answer no
//     longer offers it
// B6  on the desktop an answer has no such line, where a room's conversation would have one on a shared server:
//     there is no Remember to choose there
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
import { keepARoute } from "./smoke-keep-route.js";
import { ASK_CHAT_FULL_LINE, ASK_CHAT_UNREADABLE_LINE, ASK_CLEAR_FAILED_LINE, ASK_PICK_A_ROOM, askCharsLeftLine, askPasteCutLine } from "../../web-ui/src/memory-surface-copy.js";
import { STOPPED_LINE } from "../../web-ui/src/turn-failure-line.js";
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
		const text = raw.includes("Checkpoint Compression Constitution") ? PAGE : memory ? `AWORD-${[...last.matchAll(/QWORD-(\w+)/g)].pop()?.[1] ?? "none"} from memory.${last.includes("SOURCE") ? " [[1]]" : ""}` : "Answer from claude-fake.";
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
		await keepARoute(ctx);
		let page = await ctx.newPage();
		const open = (target: Page) => target.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		const toHome = async (target: Page) => {
			await target.locator(".product-nav").getByRole("button", { name: "Home", exact: true }).click();
			await target.locator(".home-view").waitFor();
		};
		const toAllRooms = (target: Page) => target.locator(".product-nav").getByRole("button", { name: "All rooms", exact: true }).click();
		const box = (target: Page) => target.locator(".memory-ask-box textarea");
		const askButton = (target: Page) => target.locator(".memory-ask-box .send-btn");
		// Send alone: while an answer comes, Stop holds its place, a .send-btn too, and the box takes no question.
		const sendOnly = (target: Page) => target.locator(".memory-ask-box .send-btn:not(.stop-btn)");
		const newQuestion = (target: Page) => target.getByRole("button", { name: "Clear chat", exact: true });
		const questions = (target: Page) => target.locator(".memory-chat-turn .bubble.user").allInnerTexts();
		const answers = (target: Page) => target.locator(".memory-chat-turn .bubble:not(.user)");
		const cuts = (target: Page) => target.locator(".memory-chat-line").filter({ hasText: "No answer came." }).filter({ has: target.getByRole("button", { name: "Ask again" }) });
		const lineWith = (target: Page, words: string) => target.locator(".memory-chat-line").filter({ hasText: words });
		const picksButton = (target: Page) => target.getByRole("button", { name: /^Rooms to ask: / });
		const picked = (target: Page) => picksButton(target).innerText();
		const pick = async (target: Page, ...names: string[]) => {
			await picksButton(target).click();
			for (const name of names) await target.getByRole("menu", { name: "Rooms to ask" }).getByRole(name === "All rooms" ? "menuitemradio" : "menuitemcheckbox", { name, exact: true }).click();
			if (!names.includes("All rooms")) await target.keyboard.press("Escape");
		};
		/** The note under the last answer, and the rooms it names. */
		const note = async (target: Page) => (await target.locator(".memory-chat-turn").last().locator(".memory-chat-line").allInnerTexts()).join(" ");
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
			await waitUntil(async () => await sendOnly(target).count() === 1 && await sendOnly(target).isEnabled(), `"${question}" can be sent`, DRAWN_MS);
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
		/** The request has ended at the page. The browser may count an answer it read to the end as finished or as failed. */
		const ended = (target: Page, request: Request) => {
			const is = { predicate: (r: Request) => r === request, timeout: ANSWERED_MS };
			return Promise.any([target.waitForEvent("requestfinished", is), target.waitForEvent("requestfailed", is)]);
		};
		/** The answer's first words for this word are drawn: its stream has reached the page. */
		const firstWordsDrawn = (target: Page, word: string) => answers(target).filter({ hasText: new RegExp(`AWORD-${word}\\b`) }).waitFor({ timeout: DRAWN_MS });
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
			const before = await target.getByText("Answer from claude-fake.").count();
			await target.locator("textarea").first().fill(text);
			await sendFromBox(target);
			await waitUntil(async () => (await target.getByText("Answer from claude-fake.").count()) > before, "the room's answer");
			await waitUntil(() => savedInBrief(text), "the room's answer is saved");
		};

		await open(page);
		await enterRoom(page, "Client Brief");
		await say(page, "We moved the launch to May.");

		// B3 one room.
		await toHome(page);
		await ask(page, "One room QWORD-b3?");
		assert(await note(page) === "Answers can't use the latest conversation in Client Brief yet, because it isn't remembered.", `B3 one room has the line: ${await note(page)}`);
		assert(await picksButton(page).count() === 0, "B3 one room has no picker");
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
		await toHome(page);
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
		await page.locator(".memory-chat-from").getByRole("button", { name: "Client Brief" }).click();
		await page.getByText("We moved the launch to May.").waitFor({ timeout: 15_000 });
		ok("B4 a room an answer came from opens on its open conversation");
		// A short window, so the chat runs past the fold.
		await page.setViewportSize({ width: 1280, height: 500 });
		await toHome(page);
		assert(await box(page).inputValue() === "draft QWORD-draft", "A1 the draft is back");
		assert(await picked(page) === "All rooms", "A1 Home asks all rooms again");
		/** The question stands at the top of the chat's view, with the room kept under it for what comes. */
		const turnPlace = (target: Page, words: string) => target.locator(".memory-chat-turn").filter({ hasText: words }).last().evaluate((turn) => {
			const list = turn.closest(".memory-chat-thread")!.getBoundingClientRect();
			const asked = turn.querySelector(".bubble.user")!.getBoundingClientRect();
			return { reserved: turn.classList.contains("reserved"), top: Math.round(asked.top - list.top), height: Math.round(turn.getBoundingClientRect().height), view: Math.round(list.height) };
		}, undefined, { timeout: 1_000 }).catch(() => null);
		const standsAtTop = async (target: Page, words: string) => {
			const at = await turnPlace(target, words);
			return !!at && at.reserved && at.top >= -1 && at.top < 80 && at.height >= at.view * 0.8;
		};
		// In the window, and inside the chat's own scroll for what is in it.
		const inView = (target: Page, what: ReturnType<Page["locator"]>) => what.evaluate((el) => {
			const r = el.getBoundingClientRect();
			const frame = el.closest(".memory-chat-thread")?.getBoundingClientRect();
			return r.top >= Math.max(0, frame?.top ?? 0) - 1 && r.bottom <= Math.min(window.innerHeight, frame?.bottom ?? window.innerHeight) + 1;
		});
		// The chat left open is open again, at its end.
		await waitUntil(async () => JSON.stringify(await questions(page)) === JSON.stringify(["What is planned QWORD-a1?", "And QWORD-a1b SOURCE?"]) && await answers(page).count() === 2, "A1 back from a room, the chat is open again with both questions and answers");
		await waitUntil(async () => await inView(page, box(page)) && await inView(page, answers(page).last()), "A1 the chat is open again at its end, the box in view under it");
		await ask(page, "One more QWORD-a1c?");
		assert(JSON.stringify(await questions(page)) === JSON.stringify(["What is planned QWORD-a1?", "And QWORD-a1b SOURCE?", "One more QWORD-a1c?"]) && await answers(page).count() === 3, `A1 both questions and answers are back, above the follow-up: ${await questions(page)}`);
		await waitUntil(async () => await inView(page, box(page)) && await inView(page, page.locator(".memory-chat-turn").last().locator(".memory-chat-line")), "A1 after the follow-up the chat is at its end, the box in view under it");
		await page.setViewportSize({ width: 1280, height: 900 });
		ok("A1 back from a room: questions, answers and draft are there, and a follow-up works");

		// A2 leaving while it answers.
		let calls = memoryAsks.length;
		await ask(page, "Hold on QWORD-HOLDa2?", false);
		await waitUntil(() => held.length === 1, "A2 the model holds the question");
		await toAllRooms(page);
		release();
		await waitUntil(() => keptChat().exchanges.some((e) => e.question.includes("HOLDa2") && e.state === "answered"), "A2 the server keeps the answer", ANSWERED_MS);
		const backRead = nextChatRead(page, "A2 back on Home");
		await toHome(page);
		await backRead;
		assert(memoryAsks.length === calls + 1, `A2 one model call, got ${memoryAsks.length - calls}`);
		// The chat left open is open again, the answer found in it.
		await answers(page).filter({ hasText: "AWORD-HOLDa2" }).waitFor({ timeout: DRAWN_MS });
		await askAfterHold(page, "Back again QWORD-a2c?");
		calls = memoryAsks.length;
		await ask(page, "Hold on QWORD-HOLDb2?", false);
		await waitUntil(() => held.length === 1, "A2 the model holds the second question");
		const reloadRead = nextChatRead(page, "A2 after the reload");
		await page.reload();
		await toHome(page);
		await reloadRead;
		// The chat opens again after the reload, where the one left is still being answered.
		await page.locator(".memory-chat-turn").filter({ hasText: "Hold on QWORD-HOLDb2?" }).locator(".memory-chat-line.is-asking").waitFor({ timeout: DRAWN_MS });
		const heldMeanwhile = held.length;
		await ask(page, "Meanwhile QWORD-a2d?", false);
		// The mark is in the chat it carries, so the model holds it too.
		await waitUntil(() => held.length > heldMeanwhile, "[setup] A2 the question asked meanwhile is held");
		release();
		await answers(page).filter({ hasText: "AWORD-a2d" }).waitFor({ timeout: DRAWN_MS });
		await waitUntil(() => keptChat().exchanges.some((e) => e.question.includes("HOLDb2") && e.state === "answered"), "A2 the server keeps the answer after the reload", ANSWERED_MS);
		await drawnAfterRead(page, "HOLDb2", nextChatRead(page, "A2 the answer after the reload"));
		assert(memoryAsks.length === calls + 2, `A2 after a reload one model call, and one for the question asked meanwhile, got ${memoryAsks.length - calls}`);
		ok("A2 a question left while it is answered, by leaving or by a reload, finds its answer after one model call");

		// A4 Clear chat.
		const heldAsk = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/memory/ask"), { timeout: DRAWN_MS });
		await ask(page, "Hold on QWORD-HOLD4?", false);
		await waitUntil(() => held.length === 1, "A4 the model holds the question");
		await pick(page, "Client Brief");
		await box(page).fill("draft4");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "A4 the chat empties");
		// Its answer has begun to come back already: the wait is for its end.
		const late = ended(page, await heldAsk);
		release();
		await late;
		// The check itself: the late answer is in the page, and nothing may draw it in this half second.
		await page.waitForTimeout(500);
		assert((await questions(page)).length === 0 && await page.getByText("AWORD-HOLD4").count() === 0, "A4 the held answer lands nowhere on screen");
		assert(keptChat().exchanges.length === 0 && !fs.readFileSync(chatFile, "utf-8").includes("HOLD4"), "A4 nor on disk");
		assert(await box(page).inputValue() === "" && await picked(page) === "All rooms", "A4 the draft and the picks are cleared");
		ok("A4 Clear chat empties the chat, the draft and the picks, and a held answer lands nowhere");

		// A16 an empty chat offers Home's ideas, and the chat open or shut across a reload.
		const back = page.getByRole("button", { name: "← Home", exact: true });
		const chatIdeas = page.locator(".memory-chat .memory-ask-ideas");
		await chatIdeas.waitFor({ timeout: DRAWN_MS });
		assert(await back.isVisible(), "A16 Clear chat leaves the chat open");
		const idea = "What is still open this week?";
		const ideaAsked = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/memory/ask", { timeout: DRAWN_MS });
		await chatIdeas.getByRole("button", { name: idea, exact: true }).click();
		assert((await ideaAsked).postDataJSON()?.question === idea, "A16 an idea in the empty chat asks it");
		await answers(page).filter({ hasText: "AWORD-none" }).waitFor({ timeout: DRAWN_MS });
		assert(JSON.stringify(await questions(page)) === JSON.stringify([idea]) && await chatIdeas.count() === 0, "A16 the idea's question shows in the chat, and the ideas go");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A16 the chat is cleared again");
		await chatIdeas.waitFor({ timeout: DRAWN_MS });
		const openRead = nextChatRead(page, "A16 the open chat after a reload");
		await page.reload();
		await toHome(page);
		await openRead;
		await chatIdeas.waitFor({ timeout: DRAWN_MS });
		assert(await back.isVisible() && await page.locator(".memory-ask-home").count() === 0, "[control] A16 a chat left open opens again after a reload");
		await back.click();
		await page.locator(".memory-ask-home").waitFor({ timeout: DRAWN_MS });
		const shutRead = nextChatRead(page, "A16 Home after a reload");
		await page.reload();
		await toHome(page);
		await shutRead;
		assert(await page.locator(".memory-ask-home").isVisible() && await back.count() === 0, "A16 back on Home, the chat stays shut after a reload");
		ok("A16 Clear chat leaves the chat open with Home's ideas, an idea asks there, and ← Home shuts it, also after a reload");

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
		await toHome(page);
		await a3Read;
		await askAfterHold(page, "After the reload QWORD-a3c?");
		await answers(page).filter({ hasText: /\bAWORD-a3 from memory\./ }).waitFor({ timeout: DRAWN_MS });
		assert(await cuts(page).count() === 1, "A3 the cut question says so");
		ok("A3 after a restart the chat is back, and the cut question says so");

		// A4b stale windows and late requests.
		const other = await ctx.newPage();
		const otherRead = nextChatRead(other, "A4b the other window opens Home");
		await open(other);
		await toHome(other);
		await otherRead;
		// This window's reader further up the chat stays where she is while the other window's question shows here.
		await page.setViewportSize({ width: 1280, height: 420 });
		const thread = page.locator(".memory-chat-thread");
		await waitUntil(() => thread.evaluate((el) => el.scrollHeight > el.clientHeight + 100), "[setup] A4b this window's chat is taller than its space");
		await thread.evaluate((el) => { el.scrollTop = 0; });
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		const heldOther = held.length;
		const fromOther = "From the other window QWORD-a4o?";
		await ask(other, fromOther, false);
		await waitUntil(() => held.length > heldOther, "[setup] A4b the other window's question is held, the mark being in the chat it carries");
		await waitUntil(async () => (await questions(page)).includes(fromOther), "[setup] A4b the other window's question shows in this one", DRAWN_MS);
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		const stayed = await thread.evaluate((el) => el.scrollTop);
		release();
		await answers(other).filter({ hasText: "AWORD-a4o" }).waitFor({ timeout: DRAWN_MS });
		assert(stayed <= 1, `A4b the other window's question leaves this window's reader where she is, got scrolled to ${stayed}`);
		await page.setViewportSize({ width: 1280, height: 900 });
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
		const lateDone = ended(other, heldRoute!.request());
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
		await toHome(page);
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

		// A7 a chat that can't be read, then a full one. Back on Home first: a chat left open opens again after a reload.
		await page.getByRole("button", { name: "← Home", exact: true }).click();
		fs.writeFileSync(chatFile, "not a chat");
		const brokenRead = nextChatRead(page, "A7 the chat that can't be read");
		await page.reload();
		await toHome(page);
		await brokenRead;
		// Home says nothing of it; Ask opens the chat, which says so with its way out, and sends nothing.
		let askedMeanwhile = 0;
		const countAsks = (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask") askedMeanwhile += 1; };
		page.on("request", countAsks);
		const callsBefore = memoryAsks.length;
		assert(!(await page.locator(".memory-ask-home").innerText()).includes("couldn't be loaded"), "A7 Home itself says nothing of the chat that can't be read");
		await box(page).fill("Into a broken chat QWORD-a7?");
		await askButton(page).click();
		await lineWith(page, ASK_CHAT_UNREADABLE_LINE).waitFor({ timeout: DRAWN_MS });
		assert(askedMeanwhile === 0 && memoryAsks.length === callsBefore, `A7 Ask from Home opens the chat and sends nothing, got ${askedMeanwhile} requests`);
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
		await toHome(page);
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
		// And again when it fails a second time: the failure itself brings the line into view, wherever she went meanwhile.
		await page.unroute("**/api/memory/ask/chat");
		let failSecond: (() => void) | undefined;
		await page.route("**/api/memory/ask/chat", (route) => {
			if (route.request().method() !== "DELETE") return route.fallback();
			failSecond = () => void route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
		});
		await newQuestion(page).click();
		await waitUntil(() => failSecond !== undefined, "[setup] A7 the second Clear chat is held on its way");
		await page.locator(".memory-chat-thread").evaluate((el) => el.scrollTo(0, 0));
		await waitUntil(async () => !(await inView(page, lineWith(page, ASK_CLEAR_FAILED_LINE))), "[setup] A7 at the top, the line is out of view");
		failSecond!();
		await waitUntil(() => inView(page, lineWith(page, ASK_CLEAR_FAILED_LINE)), "A7 a clear that fails again says so in view again");
		assert((await questions(page)).length === 200, "A7 the chat stays when clearing fails");
		await page.unroute("**/api/memory/ask/chat");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0 && (await lineWith(page, ASK_CHAT_FULL_LINE).count()) === 0, "A7 Clear chat starts a full chat over");
		ok("A7 a chat that can't be read says so in the chat Ask opens from Home, sending nothing, greys Ask, and Clear chat starts it over, as it does a full chat");

		// A5 Home's open items failing.
		await page.route("**/api/home", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
		await ask(page, "Before the failure QWORD-a5?");
		// On Home's own page, where the open items show.
		await page.getByRole("button", { name: "← Home", exact: true }).click();
		await page.reload();
		await toHome(page);
		await page.getByText("Your open items can't be shown right now.").waitFor({ timeout: DRAWN_MS });
		await ask(page, "During it QWORD-a5b?");
		await answers(page).filter({ hasText: /\bAWORD-a5 from memory\./ }).waitFor({ timeout: DRAWN_MS });
		await page.unroute("**/api/home");
		ok("A5 with Home's open items failing the chat shows and asking works");

		// A8 the kept chat read late, on Home's own page, where its ideas wait for the read.
		await page.getByRole("button", { name: "← Home", exact: true }).click();
		// Opening Home reads the chat more than once: every read is held, so none lands before the picks.
		const heldChat: Route[] = [];
		let holding = true;
		await page.route("**/api/memory/ask/chat*", (route) => { if (!holding) return route.continue(); heldChat.push(route); });
		await page.reload();
		await toHome(page);
		await waitUntil(() => heldChat.length > 0, "A8 the kept chat's read is held");
		await pick(page, "Client Brief", "Pricing Notes");
		holding = false;
		console.log(`  ..  A8 chat reads held while picking: ${heldChat.length}`);
		for (const route of heldChat.splice(0)) await route.continue();
		await page.unroute("**/api/memory/ask/chat*");
		// The kept chat read: Home's ideas, for a chat with no question yet, go.
		await page.locator(".memory-ask-ideas").waitFor({ state: "detached", timeout: ANSWERED_MS });
		assert(await picked(page) === "2 rooms", `A8 the rooms picked meanwhile stay picked: ${await picked(page)}`);
		const asked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/memory/ask"));
		await ask(page, "Only these QWORD-a8?");
		assert(JSON.stringify([...(await asked).postDataJSON().rooms].sort()) === JSON.stringify([brief, pricing].sort()), "A8 only they are asked");
		ok("A8 rooms picked while the kept chat is being read stay picked");

		// A9 the longest question, and a box that empties as its question goes.
		const count = page.locator(".ask-count");
		await box(page).fill("Short QWORD-a9s?");
		assert(await count.count() === 0, "[control] A9 far from the end there is no count");
		await box(page).fill(`Long QWORD-a9 ${"x".repeat(ASK_QUESTION_CHARS)}`);
		const longest = await box(page).inputValue();
		assert(longest.length === ASK_QUESTION_CHARS, `A9 the box takes ${ASK_QUESTION_CHARS} characters at most, got ${longest.length}`);
		assert(await count.innerText() === askCharsLeftLine(0), `A9 the box says none are left: ${await count.textContent()}`);
		await box(page).press("Backspace");
		assert(await count.innerText() === askCharsLeftLine(1), `A9 the count follows the box: ${await count.textContent()}`);
		await box(page).press("x");
		const sentLong = memoryAsks.length;
		await answerDrawn(page, longest, () => box(page).press("Enter"));
		assert(memoryAsks.slice(sentLong).some((body) => body.includes(longest)), "A9 the model gets the longest question whole");
		assert(keptChat().exchanges.some((e) => e.question === longest), "A9 the kept chat holds the longest question whole");
		assert(await box(page).inputValue() === "", "A9 the box is empty once the longest question is sent");
		const heldQuestion = "Held QWORD-a9h HOLD?";
		const heldBefore = held.length;
		await box(page).fill(heldQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > heldBefore, "[control] A9 the model holds the question", ANSWERED_MS);
		assert(await box(page).inputValue() === "", `A9 while it is asked, the box is empty: ${JSON.stringify(await box(page).inputValue())}`);
		assert((await questions(page)).includes(heldQuestion), "A9 while it is asked, the question shows in the chat");
		release();
		await answers(page).filter({ hasText: "AWORD-a9h" }).waitFor({ timeout: ANSWERED_MS });
		assert(await box(page).inputValue() === "", "A9 once answered, the box is still empty");
		// The held question leaves the chat, so no later question carries it to the model.
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared");
		// The same words typed again while the answer comes are a new draft: the rest of the answer leaves them in the box.
		const splitQuestion = "Again QWORD-a9s SPLIT?";
		const splitBefore = held.length;
		await box(page).fill(splitQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > splitBefore, "[control] A9 the model has sent the answer's first words and holds the rest", ANSWERED_MS);
		await firstWordsDrawn(page, "a9s");
		assert(await box(page).inputValue() === "", "[control] A9 the box is empty while the answer comes");
		await box(page).fill(splitQuestion);
		release();
		await answers(page).filter({ hasText: "AWORD-a9s from memory." }).waitFor({ timeout: ANSWERED_MS });
		// The page has taken the answer's end once no answer is drawn as still being written.
		await waitUntil(async () => keptChat().exchanges.some((e) => e.question === splitQuestion && e.state === "answered") && await page.locator(".assistant-markdown[data-streaming]").count() === 0 && await answers(page).filter({ hasText: "AWORD-a9s from memory." }).count() > 0, "[setup] A9 the split answer has ended on the page", ANSWERED_MS);
		assert(await box(page).inputValue() === splitQuestion, `A9 the same words typed again after the answer began stay in the box, got ${JSON.stringify(await box(page).inputValue())}`);
		await box(page).fill("");
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A9 the chat is cleared again");
		// The same words typed again while the answer comes, and then the answer's stream cut on its way to the page: the
		// chat read on the cut finds the question kept, and the new draft stays in the box. The page's fetch hands the next
		// question's answer through a stream the smoke can break.
		type Cuttable = { cutNextAsk?: boolean; cutAsk?: () => void };
		await page.evaluate(() => {
			const w = window as unknown as Cuttable;
			const real = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				const res = await real(input, init);
				if (!w.cutNextAsk || init?.method !== "POST" || !String(input).endsWith("/api/memory/ask") || !res.body) return res;
				w.cutNextAsk = false;
				const reader = res.body.getReader();
				// No named function in here: the page has no helper tsx would wrap one in.
				const cutting = new Promise<never>((_, reject) => { w.cutAsk = () => reject(new TypeError("The stream was cut.")); });
				const body = new ReadableStream<Uint8Array>({ async pull(controller) {
					const read = await Promise.race([reader.read(), cutting]);
					if (read.done) controller.close();
					else controller.enqueue(read.value);
				} });
				return new Response(body, { status: res.status, headers: res.headers });
			};
			w.cutNextAsk = true;
		});
		const cutQuestion = "Cut QWORD-a9c SPLIT?";
		const cutBefore = held.length;
		await box(page).fill(cutQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > cutBefore, "[control] A9 the model has sent the cut answer's first words and holds the rest", ANSWERED_MS);
		await firstWordsDrawn(page, "a9c");
		assert(await box(page).inputValue() === "", "[control] A9 the box is empty while the cut answer comes");
		await box(page).fill(cutQuestion);
		// The chat reads wait until the cut question is drawn with Ask again; let go, they take the kept question in its place.
		const heldReads: Route[] = [];
		await page.route("**/api/memory/ask/chat*", (route) => { heldReads.push(route); });
		const askAgain = page.getByRole("button", { name: "Ask again", exact: true });
		assert(await page.evaluate(() => typeof (window as unknown as Cuttable).cutAsk === "function"), "[setup] A9 the answer's stream on its way can be cut");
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
		await firstWordsDrawn(page, "a9d");
		assert(await box(page).inputValue() === "", "[control] A9 the box is empty while the second cut answer comes");
		const heldAgain: Route[] = [];
		await page.route("**/api/memory/ask/chat*", (route) => { heldAgain.push(route); });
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
		ok("A9 the box takes 2,000 characters and says how many are left; a question sent leaves the box empty while it is asked, and the same words typed again while its answer comes stay there, also when its stream is cut, and over the question a cut put back");

		// A10 Clear chat pressed while a question is out, its DELETE held, then the answer's first words come. Then a cut puts
		// the question back in the empty box, the page's own doing, or she types the question again herself.
		// What the box holds once the chat is cleared is returned.
		const clearWhileOut = async (row: string, typed: string, then: "cut" | "she types it again"): Promise<string> => {
			await ask(page, `Before QWORD-${row}b?`);
			const before = held.length;
			if (then === "cut") await page.evaluate(() => { (window as unknown as Cuttable).cutNextAsk = true; });
			await box(page).fill(typed);
			await box(page).press("Enter");
			await waitUntil(() => held.length > before, `[control] ${row} the model holds the question before its first words`, ANSWERED_MS);
			assert(await box(page).inputValue() === "", `[control] ${row} the box is empty while the question is out, got ${JSON.stringify(await box(page).inputValue())}`);
			let clearHeld: Route | null = null;
			await page.route("**/api/memory/ask/chat", (route) => { if (route.request().method() === "DELETE" && !clearHeld) clearHeld = route; else void route.fallback(); });
			await newQuestion(page).click();
			await waitUntil(() => clearHeld !== null, `[setup] ${row} Clear chat is held on its way`);
			// The held question is let go: its first words go out and the rest is held again.
			release();
			await waitUntil(() => held.length > 0, `[control] ${row} the model has sent the first words and holds the rest`, ANSWERED_MS);
			await firstWordsDrawn(page, /QWORD-(\w+)/.exec(typed)![1]!);
			assert(await box(page).inputValue() === "", `[control] ${row} the box stays empty as the answer's first words come`);
			if (then === "cut") {
				assert(await page.evaluate(() => typeof (window as unknown as Cuttable).cutAsk === "function"), `[setup] ${row} the answer's stream on its way can be cut`);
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
		ok("A10 Clear chat pressed while a question is out leaves the box empty once it has cleared the chat, also after a cut put the question back, with or without a space after it; the same words she types again after the press stay");

		// A11 Stop, by its button and by Esc, and what the chat keeps of a stopped answer.
		const stopButton = page.locator(".memory-ask-box").getByRole("button", { name: "Stop", exact: true });
		assert(await stopButton.count() === 0, "[control] A11 with no question out there is no Stop");
		const stopped = lineWith(page, STOPPED_LINE);
		const stopQuestion = "Stop QWORD-a11 SPLIT?";
		const stopBefore = held.length;
		await box(page).fill(stopQuestion);
		await box(page).press("Enter");
		await waitUntil(() => held.length > stopBefore, "[setup] A11 the model has sent the answer's first words and holds the rest", ANSWERED_MS);
		await firstWordsDrawn(page, "a11");
		// Nothing can be asked until the answer ends, so Stop keeps its place while she types.
		await box(page).fill("A thought for later");
		assert(await stopButton.count() === 1 && await stopButton.isEnabled(), "A11 Stop stays while she types");
		await stopButton.click();
		await stopped.waitFor({ timeout: ANSWERED_MS });
		await waitUntil(() => keptChat().exchanges.some((e) => e.question === stopQuestion && e.state === "stopped" && e.answer === "AWORD-a11"), "A11 the chat keeps the stopped answer as far as it came", ANSWERED_MS);
		assert(await answers(page).filter({ hasText: /AWORD-a11\b/ }).count() === 1, "A11 the stopped answer shows as far as it came");
		assert(await box(page).inputValue() === "A thought for later" && await stopButton.count() === 0 && await askButton(page).count() === 1, "A11 once stopped, her words stay in the box and Send is back");
		await box(page).fill("");
		// The stopped answer's rest has no one to go to now; the follow-up carries SPLIT too, so it is held and let go.
		release();
		const followFrom = memoryAsks.length;
		await askAfterHold(page, "After stop QWORD-a11f?");
		assert(memoryAsks.slice(followFrom).some((body) => /AWORD-a11(?!\w)/.test(body)), "A11 a follow-up carries the stopped answer to the model");
		const escBefore = held.length;
		// Sent once Send is back: the follow-up's first words were drawn before its release, and its last ones may still be
		// on their way.
		await ask(page, "Esc QWORD-a11e?", false);
		await waitUntil(() => held.length > escBefore, "[setup] A11 the model has sent the next answer's first words and holds the rest", ANSWERED_MS);
		await firstWordsDrawn(page, "a11e");
		await box(page).press("Escape");
		await waitUntil(async () => await stopped.count() === 2, "A11 Esc in the box stops the answer too", ANSWERED_MS);
		release();
		// The stop route, asked by the same window while an answer runs, with ids that aren't that answer's.
		const runsOn = "Runs on QWORD-a11r?";
		const runsBefore = held.length;
		await box(page).fill(runsOn);
		await box(page).press("Enter");
		await waitUntil(() => held.length > runsBefore, "[setup] A11 an answer runs, its first words sent", ANSWERED_MS);
		await firstWordsDrawn(page, "a11r");
		const stopRoute = (askId: unknown) => authedFetch(`${baseUrl}/api/memory/ask/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ askId }) });
		assert((await stopRoute("../x")).status === 400, "A11 the stop route refuses a malformed id");
		const noSuch = await stopRoute("no-such-question-a11");
		assert(noSuch.ok && (await noSuch.json() as { stopped?: boolean }).stopped === false, "A11 an id no question has stops nothing");
		release();
		await waitUntil(() => keptChat().exchanges.some((e) => e.question === runsOn && e.state === "answered" && e.answer?.startsWith("AWORD-a11r from memory.")), "A11 the answer running meanwhile comes in full", ANSWERED_MS);
		assert(await stopped.count() === 2, "A11 the answer running meanwhile is not stopped on screen");
		ok("A11 Stop, which stays while she types, and Esc stop the answer where it is, the chat keeps it with its line, and a follow-up carries it; an id that isn't the running answer's stops nothing");

		// A12 the box under a scrolled chat: on the window's bottom edge, nothing of the chat under or behind it.
		await page.setViewportSize({ width: 1280, height: 420 });
		const list = page.locator(".memory-chat-thread");
		await waitUntil(() => list.evaluate((el) => el.scrollHeight > el.clientHeight + 200), "[setup] A12 the chat is taller than its space");
		await list.evaluate((el) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) / 2));
		const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? null);
		for (const shown of ["light", "dark"]) {
			const edge = await page.evaluate((name) => {
				document.documentElement.dataset.theme = name;
				const b = document.querySelector(".memory-chat .memory-ask-box")!;
				const chat = document.querySelector(".memory-chat-thread")!.getBoundingClientRect();
				return { top: b.getBoundingClientRect().top, bottom: b.getBoundingClientRect().bottom, height: innerHeight, chatBottom: chat.bottom, background: getComputedStyle(b).backgroundColor };
			}, shown);
			assert(Math.abs(edge.bottom - edge.height) <= 1, `A12 the box sits on the window's bottom edge (${shown}): ${edge.bottom} of ${edge.height}`);
			assert(edge.chatBottom <= edge.top + 1, `A12 the chat ends above the box (${shown}): ${edge.chatBottom}, the box from ${edge.top}`);
			assert(/^rgb\(/.test(edge.background) || /^rgba\(.*,\s*1\)$/.test(edge.background), `A12 the box has a solid background (${shown}): ${edge.background}`);
		}
		await page.evaluate((name) => { if (name === null) delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = name; }, theme);
		await page.setViewportSize({ width: 1280, height: 900 });
		// A short chat: the page's padding above it changes with the window's height, and the box stays on the edge.
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A12 the chat is cleared");
		await ask(page, "Short QWORD-a12s?");
		for (const height of [720, 900]) {
			await page.setViewportSize({ width: 1280, height });
			const edge = await page.evaluate(() => ({ bottom: document.querySelector(".memory-chat .memory-ask-box")!.getBoundingClientRect().bottom, height: innerHeight }));
			assert(Math.abs(edge.bottom - edge.height) <= 1, `A12 a short chat's box sits on the window's bottom edge at ${height} high: ${edge.bottom} of ${edge.height}`);
		}
		ok("A12 the box sits on the window's bottom edge under a scrolled chat, which ends above it, in both themes, and a short chat's box too");

		// A13 a paste longer than the box takes.
		await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
		const cutLine = page.locator(".ask-cut-line");
		const paste = async (words: string) => {
			await page.evaluate((w) => navigator.clipboard.writeText(w), words);
			await box(page).focus();
			await page.keyboard.press("ControlOrMeta+v");
		};
		await box(page).fill("");
		await paste("A short paste QWORD-a13s");
		await waitUntil(async () => await box(page).inputValue() === "A short paste QWORD-a13s", "[setup] A13 the short paste is in the box");
		assert(await cutLine.innerText() === "", "[control] A13 a paste that fits says nothing");
		await box(page).fill("");
		await paste(`Paste QWORD-a13 ${"y".repeat(ASK_QUESTION_CHARS)}`);
		await waitUntil(async () => (await box(page).inputValue()).length === ASK_QUESTION_CHARS, "[setup] A13 the box took what fits");
		assert(await cutLine.innerText() === askPasteCutLine(ASK_QUESTION_CHARS), `A13 a paste cut by the box says so: ${await cutLine.textContent()}`);
		// Away from Home and back: the box keeps the words, and the line stays with them.
		await page.evaluate(() => { location.hash = "#/rooms"; });
		await page.locator(".home-view").waitFor({ state: "detached" });
		await toHome(page);
		await waitUntil(async () => (await box(page).inputValue()).length === ASK_QUESTION_CHARS, "[setup] A13 back on Home, the box keeps the words");
		assert(await cutLine.innerText() === askPasteCutLine(ASK_QUESTION_CHARS), `A13 back on Home, the line is still there: ${await cutLine.textContent()}`);
		await box(page).press("Backspace");
		await waitUntil(async () => await cutLine.innerText() === "", "A13 her next edit takes the line away");
		await box(page).press("x");
		await paste("more");
		await waitUntil(async () => await cutLine.innerText() === askPasteCutLine(ASK_QUESTION_CHARS), "A13 a paste into a full box says so too");
		// Back on Home the chat left open is open again, with Clear chat in it.
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A13 the chat is cleared");
		ok("A13 a paste longer than the box takes says the end didn't fit, also into a full box, until her next edit");

		// A14 Stop pressed while the question is still on its way to the server: the page sends it once the answer has begun
		// to come back, when the server has the question.
		let early: Route | undefined;
		await page.route("**/api/memory/ask", (route) => { early = route; });
		await box(page).fill("Early QWORD-a14 HOLD?");
		await box(page).press("Enter");
		await waitUntil(() => early !== undefined, "[setup] A14 the question is held before it reaches the server");
		await stopButton.click();
		const earlyStop = page.waitForResponse((r) => r.url().endsWith("/api/memory/ask/stop"));
		await early!.continue();
		assert((await (await earlyStop).json() as { stopped?: boolean }).stopped === true, "A14 Stop goes once the server has the question, and stops it");
		await stopped.waitFor({ timeout: ANSWERED_MS });
		// Only now, so the route never goes while the Stop the page sends at once is on its way; the context's kept route
		// guards every other removal.
		await page.unroute("**/api/memory/ask");
		await waitUntil(() => keptChat().exchanges.some((e) => e.question === "Early QWORD-a14 HOLD?" && e.state === "stopped"), "A14 the chat keeps it as stopped", ANSWERED_MS);
		assert(await answers(page).count() === 0, "A14 no answer came");
		release();
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A14 the chat is cleared");
		// The page's fetch of the next question, held in the page: "start" holds the answer's beginning from the page until the
		// smoke lets it go; "rest" hands its lines through until the first words and breaks the rest when the smoke says.
		type Holding = { installed?: boolean; holdNextAsk?: "start" | "rest"; letStart?: () => void; breakAsk?: () => void };
		const holdNextAsk = (how: "start" | "rest") => page.evaluate((how) => {
			const w = window as unknown as Holding;
			if (!w.installed) {
				w.installed = true;
				const real = window.fetch.bind(window);
				window.fetch = async (input, init) => {
					const res = await real(input, init);
					const holding = w.holdNextAsk;
					if (!holding || init?.method !== "POST" || !String(input).endsWith("/api/memory/ask") || !res.body) return res;
					w.holdNextAsk = undefined;
					if (holding === "start") { await new Promise<void>((resolve) => { w.letStart = resolve; }); return res; }
					const reader = res.body.getReader();
					const broken = new Promise<void>((resolve) => { w.breakAsk = () => resolve(); });
					let delivered = false;
					const body = new ReadableStream<Uint8Array>({ async pull(controller) {
						if (delivered) { await broken; controller.error(new TypeError("The stream was cut.")); return; }
						const read = await reader.read();
						if (read.done) controller.close();
						// The empty first line comes at once; the first words come after it.
						else { delivered = new TextDecoder().decode(read.value).trim() !== ""; controller.enqueue(read.value); }
					} });
					return new Response(body, { status: res.status, headers: res.headers });
				};
			}
			w.letStart = undefined;
			w.breakAsk = undefined;
			w.holdNextAsk = how;
		}, how);
		// Stop pressed before the page hears the answer has begun, then Clear chat: the Stop still goes once it hears.
		await ask(page, "Before it QWORD-a14e?");
		await holdNextAsk("start");
		const droppedBefore = held.length;
		await box(page).fill("Dropped QWORD-a14d HOLD?");
		await box(page).press("Enter");
		await waitUntil(() => held.length > droppedBefore, "[setup] A14 the server has the question and the model holds it", ANSWERED_MS);
		await stopButton.click();
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A14 Clear chat drops the question on screen");
		const droppedStop = page.waitForResponse((r) => r.url().endsWith("/api/memory/ask/stop"));
		assert(await page.evaluate(() => typeof (window as unknown as Holding).letStart === "function"), "[setup] A14 the answer's beginning is held in the page");
		await page.evaluate(() => (window as unknown as Holding).letStart?.());
		assert((await (await droppedStop).json() as { stopped?: boolean }).stopped === true, "A14 a Stop pressed before Clear chat still stops the question once its answer begins");
		release();
		/** Asks, stops once its first words are drawn, and breaks its stream before its end reaches the page. */
		const stopThenBreak = async (question: string, word: string) => {
			await holdNextAsk("rest");
			const before = held.length;
			await box(page).fill(question);
			await box(page).press("Enter");
			await waitUntil(() => held.length > before, `[setup] A14 the model has sent the first words of ${word}`, ANSWERED_MS);
			await firstWordsDrawn(page, word);
			const stopAnswer = page.waitForResponse((r) => r.url().endsWith("/api/memory/ask/stop"));
			await stopButton.click();
			assert((await (await stopAnswer).json() as { stopped?: boolean }).stopped === true, `[setup] A14 the server stopped ${word}`);
			assert(await page.evaluate(() => typeof (window as unknown as Holding).breakAsk === "function"), `[setup] A14 the stream of ${word} can be broken`);
			await page.evaluate(() => (window as unknown as Holding).breakAsk?.());
			await waitUntil(async () => await stopped.count() === 1 && await answers(page).filter({ hasText: new RegExp(`AWORD-${word}\\b`) }).count() === 1, `A14 ${word} stopped and then broken: the chat shows the answer as far as it came, stopped`, ANSWERED_MS);
			assert(await cuts(page).count() === 0 && await box(page).inputValue() === "", `A14 ${word} stopped and then broken: there is no cut line and the box is empty`);
			release();
		};
		/** A follow-up asked now carries the stopped answer to the model. */
		const followUpCarries = async (question: string, word: string) => {
			const from = memoryAsks.length;
			await askAfterHold(page, question);
			assert(memoryAsks.slice(from).some((body) => new RegExp(`AWORD-${word}(?!\\w)`).test(body)), `A14 a follow-up carries the stopped answer of ${word} to the model`);
		};
		// In a kept chat whose reads fail meanwhile, and then bring the chat as it was before the stopped answer was saved.
		const reads = "**/api/memory/ask/chat*";
		const broken = "Break QWORD-a14b SPLIT?";
		await page.route(reads, (route) => (route.request().method() === "GET" ? route.abort() : route.fallback()));
		await stopThenBreak(broken, "a14b");
		await waitUntil(() => keptChat().exchanges.some((e) => e.question === broken && e.state === "stopped"), "[setup] A14 the kept chat has the stopped answer", ANSWERED_MS);
		const onDisk = keptChat();
		const beforeSave = { ...onDisk, version: onDisk.version - 1, exchanges: onDisk.exchanges.map((e) => (e.question === broken ? { id: e.id, question: e.question, askedAt: e.askedAt, state: "asking" } : e)) };
		let earlyReads = 0;
		await page.unroute(reads);
		await page.route(reads, (route) => { if (route.request().method() !== "GET") return route.fallback(); earlyReads++; return route.fulfill({ json: { kept: true, chat: beforeSave } }); });
		// Two such reads: the page has taken the first by the time the second is asked for.
		await waitUntil(() => earlyReads >= 2, "[setup] A14 two reads bring the chat from before the stopped answer was saved", ANSWERED_MS);
		assert(await stopped.count() === 1 && await answers(page).filter({ hasText: /AWORD-a14b\b/ }).count() === 1 && (await questions(page)).filter((q) => q === broken).length === 1, "A14 a read from before the stopped answer was saved leaves it on screen, once");
		await followUpCarries("After the break QWORD-a14c?", "a14b");
		await page.unroute(reads);
		await waitUntil(async () => (await questions(page)).filter((q) => q === broken).length === 1 && await stopped.count() === 1, "A14 with the chat as the server keeps it, the stopped question shows once", ANSWERED_MS);
		await newQuestion(page).click();
		await waitUntil(async () => (await questions(page)).length === 0, "[setup] A14 the chat is cleared again");
		// In a chat the page keeps alone: the server says it keeps none.
		await page.route(reads, (route) => (route.request().method() === "GET" ? route.fulfill({ json: { kept: false } }) : route.fallback()));
		await page.reload();
		await toHome(page);
		await stopThenBreak("Alone QWORD-a14p SPLIT?", "a14p");
		await followUpCarries("After that QWORD-a14q?", "a14p");
		await page.unroute(reads);
		await page.reload();
		await toHome(page);
		ok("A14 Stop pressed before the question reaches the server stops it once it does, also after Clear chat; stopped and then broken, the chat keeps the stopped answer and a follow-up carries it, with the chat's reads failing and in a chat the page keeps alone");

		// A15 Ask again on a question a cut put back in the box.
		await page.route("**/api/memory/ask", (route) => route.abort());
		await ask(page, "Again QWORD-a15?", false);
		await waitUntil(async () => await box(page).inputValue() === "Again QWORD-a15?" && await cuts(page).count() === 1, "[setup] A15 the cut question is back in the box");
		await page.unroute("**/api/memory/ask");
		await answerDrawn(page, "Again QWORD-a15?", () => cuts(page).getByRole("button", { name: "Ask again", exact: true }).click());
		await waitUntil(() => standsAtTop(page, "Again QWORD-a15?"), "A15 asked again and answered, the question stands at the top of the chat with the room kept under it", 5_000).catch(async (error) => {
			throw new Error(`${(error as Error).message}: ${JSON.stringify(await turnPlace(page, "Again QWORD-a15?"))}`);
		});
		assert(await box(page).inputValue() === "", `A15 Ask again empties the box that held the question, got ${JSON.stringify(await box(page).inputValue())}`);
		// A question typed before Clear chat was pressed and sent while it is on its way: nothing runs yet, so there is no Stop.
		let clearHeld: Route | undefined;
		await page.route("**/api/memory/ask/chat", (route) => { if (route.request().method() === "DELETE" && !clearHeld) clearHeld = route; else void route.fallback(); });
		await box(page).fill("Waiting QWORD-a15w?");
		await newQuestion(page).click();
		await waitUntil(() => clearHeld !== undefined, "[setup] A15 Clear chat is held on its way");
		await box(page).press("Enter");
		await waitUntil(async () => (await questions(page)).includes("Waiting QWORD-a15w?"), "[setup] A15 the question waits for Clear chat");
		assert(await stopButton.count() === 0, "A15 a question waiting for Clear chat has no Stop");
		await box(page).press("Escape");
		await clearHeld!.continue();
		// The route goes once the question it let out is answered, so never while that request is on its way; the context's
		// kept route guards every other removal.
		await answers(page).filter({ hasText: "AWORD-a15w" }).waitFor({ timeout: ANSWERED_MS });
		await page.unroute("**/api/memory/ask/chat");
		assert(keptChat().exchanges.length === 1 && keptChat().exchanges[0]!.question === "Waiting QWORD-a15w?", "A15 Esc leaves it be, and once the chat is cleared it is asked there");
		await waitUntil(() => standsAtTop(page, "Waiting QWORD-a15w?"), "A15 in the cleared chat the question stands at the top, with room kept under it as after any question", 5_000).catch(async (error) => {
			throw new Error(`${(error as Error).message}: ${JSON.stringify(await turnPlace(page, "Waiting QWORD-a15w?"))}`);
		});
		ok("A15 Ask again empties the box that held the question; a question waiting for Clear chat has no Stop, and is asked once the chat is cleared");

		// B3 twelve rooms.
		const extras = Array.from({ length: 9 }, (_, i) => { const id = create(`Extra ${i + 1}`); conversation(id, said(`Extra talk ${i + 1}.`)); return id; });
		await pick(page, "All rooms");
		await ask(page, "Twelve QWORD-b3b?");
		assert((await note(page)).includes("and 9 more rooms yet") && (await namedRooms(page)).length === 4, `B3 twelve rooms: ${await note(page)}`);
		ok("B3 twelve rooms show three names and \"and 9 more rooms\"");
		const archive = async (id: string) => assert((await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(id)}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${id}` }) })).ok, `archived ${id}`);
		for (const id of extras) await archive(id);

		// A6 rooms that go, archived where this page doesn't see it, with Home open on its own.
		await page.reload();
		await toHome(page);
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
		const roomPage = await ctx.newPage();
		await open(roomPage);
		await enterRoom(roomPage, "Client Brief");
		await say(roomPage, "Fresh talk after Remember.");
		await roomPage.close();
		await pick(page, "Client Brief");
		await ask(page, "Where from QWORD-b4 SOURCE?");
		assert((await namedRooms(page)).includes("Client Brief"), "B4 the new conversation is named");
		const from = (name: string) => page.locator(".memory-chat-turn").last().locator(".memory-chat-from").getByRole("button", { name });
		await from("Client Brief").click();
		await page.getByText("Fresh talk after Remember.").waitFor({ timeout: 15_000 });
		assert(await page.getByText("We moved the launch to May.").count() === 0, "B4 it opens the conversation the room is on now");
		// A room deleted meanwhile: the list the page holds still names it.
		const gone = create("Gone Soon");
		conversation(gone, said("Soon gone."));
		await page.reload();
		await toHome(page);
		// The chat left open is open again, where a question to one picked room is asked as to many: Home's own box
		// would write into that room.
		await back.waitFor({ timeout: DRAWN_MS });
		await pick(page, "Gone Soon");
		await ask(page, "And from QWORD-b4b SOURCE?");
		// The page reads its room list again on its own (a message from the server, the window's focus, a status poll), and
		// an answer offers only the rooms on it: the list's reads wait until the click has landed, then all go on. The route
		// stays until the context closes, passing reads on.
		let listReads: Route[] | null = [];
		await page.route("**/api/persistent-agents", (route) => { if (listReads && route.request().method() === "GET") listReads.push(route); else void route.fallback(); });
		try {
			await archive(gone);
			await from("Gone Soon").click();
		} finally {
			const held = listReads ?? [];
			listReads = null;
			await Promise.allSettled(held.map((route) => route.fallback()));
		}
		const allRoomsShown = async () => await page.locator(".product-nav").getByRole("button", { name: "All rooms", exact: true }).getAttribute("aria-current") === "page";
		await waitUntil(async () => await page.getByText("This room is no longer available.", { exact: false }).isVisible() && await allRoomsShown(), "B4 the click on the gone room lands on All rooms, with its line", 15_000);
		// Once the page has read its list again, here as the window gets focus back, the answer stays without the room.
		await toHome(page);
		await back.waitFor({ timeout: DRAWN_MS });
		const listRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/persistent-agents");
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await listRead;
		const lastAnswer = page.locator(".memory-chat-turn").last().locator(".bubble:not(.user)").filter({ hasText: "AWORD-b4b" });
		await waitUntil(async () => await lastAnswer.count() === 1 && await from("Gone Soon").count() === 0, "B4 once the page has read its list again, the answer stays and no longer offers the room", DRAWN_MS);
		ok("B4 an answer's room opens where it moved on in another window, a room deleted meanwhile lands on All rooms with its line, and once the page has read its list again the answer no longer offers it");
		await ctx.close();

		// B6 the desktop: Client Brief's conversation still holds a message Remember hasn't added,
		// and the answer has no line asking for a Remember the desktop doesn't have.
		await stopSmokeServer(server);
		await startServer(false);
		const overview = await (await authedFetch(`${baseUrl}/api/memory/overview`)).json() as { rooms: Array<{ displayName: string; conversationNotRemembered: boolean }> };
		assert(overview.rooms.some((room) => room.displayName === "Client Brief" && room.conversationNotRemembered), "B6 the room's conversation has a message not remembered, as on the shared server");
		const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const desktop = await desktopCtx.newPage();
		await open(desktop);
		await toHome(desktop);
		await ask(desktop, "On the desktop QWORD-b6?");
		assert(await note(desktop) === "", `B6 the desktop's answer has no line asking for Remember: ${await note(desktop)}`);
		ok("B6 the desktop's answer has no line asking for a Remember it doesn't have");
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
