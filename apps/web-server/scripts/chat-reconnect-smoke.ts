// A dropped connection and another window, in the browser against a real
// spawned server and one synthetic Anthropic endpoint whose answer the smoke
// releases part by part. The page's room connection runs through a route the
// smoke can drop, hold down and make repeat frames on:
//
// - at a drop the answer keeps revealing what already arrived, at the reading
//   pace, then pauses; the loss is said once, by the line over the message
//   box; no Stop shows and the header doesn't say that the room works, but one
//   line under the answer says that it can't be seen;
// - after a short blip the text written while away comes at the reading pace;
// - a slow replay never takes the answer off the screen, nor turns it into
//   an older, shorter saved copy, and one still on its way when the person
//   opens another room leaves that room alone;
// - when the loss lasts the same line says so, nothing calls the answer cut
//   off, and both lines are gone once the full answer arrives, also when it was
//   lost before any text, the answer landed meanwhile or replayed after "Try now";
// - a replayed frame that comes twice never shows its text twice;
// - an answer the server lost (it died mid-answer and came back) says once
//   that it stopped before it finished, as a clean stop does;
// - a window another took the room from keeps what it showed, offers no Stop,
//   and "Open here" takes the room back.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, type Page, type WebSocketRoute } from "playwright";
import { authedFetch, killSmokeServer, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { sendFromBox } from "./smoke-wait.js";
import { allRoomsLink } from "./smoke-open-app.js";
import { STOP_CUT_ANSWER_SENTENCE } from "../src/turn-ended-by.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("chat reconnect smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chat-reconnect-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const KEY_PROVIDER = "anthropic-api-key";
const ON_KEY = { provider: KEY_PROVIDER, model: "claude-haiku-5-5" };
const GATED = "[gated]";
const CONNECTION_LOST = "Response interrupted: the connection was lost.";
/** The line over the message box once the loss lasts, and the one for what ran when it came. */
const LASTS = "No connection. If it stays, restart exxperts.";
const UNSEEN = "Can't see whether this is still running.";
const line = (n: number) => `Line ${n}: the answer keeps growing while the connection comes and goes.\n\n`;

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

// The open gated answer: the smoke sends its parts with release() and ends it with modelDone().
let open: { res: http.ServerResponse; sent: number } | null = null;
const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: "msg_smoke", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		const lastUser = JSON.stringify((body.messages ?? []).filter((m: { role?: string }) => m.role === "user").at(-1) ?? "");
		if (lastUser.includes(GATED)) {
			open = { res, sent: 0 };
			return;
		}
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK." } });
		end(res);
	});
});
function end(res: http.ServerResponse): void {
	sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
	sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 400 } });
	sse(res, "message_stop", { type: "message_stop" });
	res.end();
}
const release = (parts: number) => {
	const answer = open!;
	for (let i = 0; i < parts; i++) {
		answer.sent += 1;
		sse(answer.res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: line(answer.sent) } });
	}
	return answer.sent;
};
const modelDone = () => {
	end(open!.res);
	open = null;
};
/** The server died mid-answer: its stream is cut here, and nothing more is sent on it. */
const cutOpenAnswer = () => {
	try { open?.res.destroy(); } catch {}
	open = null;
};

async function waitUntil(predicate: () => Promise<boolean> | boolean, label: string, timeoutMs = 25_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`timed out waiting until ${label}`);
}

/** A row's outcome: null when it holds, else what went wrong. */
type RowResult = string | null;
const failures: string[] = [];
async function row(name: string, run: () => Promise<RowResult>): Promise<void> {
	let failed: RowResult;
	try {
		failed = await run();
	} catch (error) {
		failed = error instanceof Error ? error.message : String(error);
	}
	if (failed === null) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: ${failed}`);
		failures.push(name);
	}
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [KEY_PROVIDER]: { baseUrl: endpointUrl } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [KEY_PROVIDER]: { type: "api_key", key: "synthetic-anthropic-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } } }, null, 2), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const ROOMS = ["Drop Room", "Blip Room", "Slow Room", "Home Room", "Away Room", "Window Room", "Crash Room", "Late Room", "Later Room", "Cut Room", "Gen Room", "Landed Room", "Retry Read Room", "Think Room", "Think Replay Room", "Older Copy Room"] as const;
	const rooms = Object.fromEntries(ROOMS.map((displayName) => [displayName, agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId]));
	const startServer = async () => {
		// The test probe shows the smoke what the server holds for a replay (replayBytes).
		const env = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_INTROSPECTION: "1" }) as NodeJS.ProcessEnv;
		delete env.EXXPERTS_SERVER_BUNDLE;
		// The spawned process is the server itself: through npx and tsx's CLI a stop's
		// signal is relayed, and tsx's relay SIGKILLs a server that does not answer it
		// within 30 ms, which can cut the line the stop writes.
		const started = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), {
			...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
			cwd: webServerDir,
			env,
		});
		started.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		started.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		server = started;
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);
	};
	await startServer();
	const approved = await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/custom`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId: KEY_PROVIDER, label: "Claude API key", roomModels: [ON_KEY.model], learnModel: ON_KEY.model }) });
	assert(approved.ok, `the key's model is approved, got ${approved.status}`);
	for (const agentId of Object.values(rooms)) {
		const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: ON_KEY }) });
		assert(picked.ok, `the room picks the key's model, got ${picked.status}`);
	}
	// Seen once here, What's new never covers a room page, so no page load waits to find out whether it comes.
	const whatsNewSeen = await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST" });
	assert(whatsNewSeen.ok, `What's new is marked seen, got ${whatsNewSeen.status}`);

	const browser = await chromium.launch();
	try {
		/** A page in one room, its room connection run through a route the smoke controls. */
		interface RoomPage {
			page: Page;
			readies: () => number;
			/** Whether a frame from the server carried this text. */
			received: (text: string) => boolean;
			/** The network drops; while `down`, every new connection and request fails at once. */
			drop: () => void;
			setDown: (down: boolean) => void;
			/** Every turn frame (one with a seq) is passed on twice. */
			setRepeat: (repeat: boolean) => void;
			/** After a turn_reattach frame, the frames that follow wait this long, as on a slow link (0: none); with `withStart`, that frame waits too. */
			setSlowReplay: (ms: number, withStart?: boolean) => void;
			/** While held, the page's room list request (the rooms' status) waits; letting go answers the held ones. */
			holdRoomList: (hold: boolean) => void;
			/** While held, a new room connection waits before it reaches the server; letting go connects the held ones. */
			holdSockets: (hold: boolean) => void;
			socketsHeld: () => number;
			/** The page's next conversation read waits until releaseThreadRead(). */
			holdNextThreadRead: () => void;
			threadReadsHeld: () => number;
			releaseThreadRead: () => void;
			/** The page's next conversation read fails once, as on a brief network fault. */
			failNextThreadRead: () => void;
			/** While set, the page's saves of the conversation fail, so the saved copy stays as it was. */
			failThreadSaves: (fail: boolean) => void;
			/** Whether a turn_reattach frame reached the page. */
			reattached: () => boolean;
			/** Hands the page this frame from the server, then closes the connection, as the server does when it is displaced. */
			sendAndClose: (frame: unknown) => void;
		}
		const enter = async (room: string): Promise<RoomPage> => {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			// The page's clock can be moved on, so a reconnect gives up without the smoke waiting minutes.
			await context.addInitScript(() => {
				const real = Date.now.bind(Date);
				let ahead = 0;
				Date.now = () => real() + ahead;
				(window as any).__moveClockOn = (ms: number) => { ahead += ms; };
			});
			const page = await context.newPage();
			let readies = 0;
			let frames = "";
			let down = false;
			let repeat = false;
			let slowReplayMs = 0;
			let slowReplayWithStart = false;
			let reattachedAt = 0;
			let heldLists: (() => void)[] | null = null;
			let socketsOnHold = false;
			const heldSockets: (() => void)[] = [];
			let threadReadHolds = 0;
			let threadReadFailures = 0;
			let threadSavesFail = false;
			const heldThreadReads: (() => void)[] = [];
			const live: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
			await page.route(/\/api\//, (route) => {
				if (down) return route.abort("internetdisconnected");
				if (threadSavesFail && route.request().method() === "PUT" && /^\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/.test(new URL(route.request().url()).pathname)) return route.abort("failed");
				if (threadReadFailures > 0 && route.request().method() === "GET" && /^\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/.test(new URL(route.request().url()).pathname)) {
					threadReadFailures -= 1;
					return route.abort("failed");
				}
				if (threadReadHolds > 0 && route.request().method() === "GET" && /^\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/.test(new URL(route.request().url()).pathname)) {
					threadReadHolds -= 1;
					heldThreadReads.push(() => void route.fallback().catch(() => {}));
					return;
				}
				if (heldLists && route.request().method() === "GET" && new URL(route.request().url()).pathname === "/api/persistent-agents") {
					heldLists.push(() => void route.fallback().catch(() => {}));
					return;
				}
				return route.fallback();
			});
			await page.routeWebSocket(/\/ws\?/, (ws) => {
				if (down) {
					void ws.close({ code: 4000, reason: "down" }).catch(() => {});
					return;
				}
				if (socketsOnHold) {
					heldSockets.push(() => connect(ws));
					return;
				}
				connect(ws);
			});
			const connect = (ws: WebSocketRoute) => {
				const upstream = ws.connectToServer();
				const pair = { page: ws, server: upstream };
				live.push(pair);
				ws.onMessage((message) => upstream.send(message));
				// Frames held for a slow replay, passed on in order once the hold ends.
				let held: (() => void)[] | null = null;
				upstream.onMessage((message) => {
					const text = String(message);
					if (text.includes('"type":"ready"')) readies += 1;
					frames += text;
					const pass = () => {
						try {
							ws.send(message);
							if (repeat && /"seq":\d+/.test(text)) ws.send(message);
						} catch {}
					};
					if (held) {
						held.push(pass);
						return;
					}
					if (!(text.includes('"type":"turn_reattach"') && slowReplayMs > 0 && slowReplayWithStart)) pass();
					if (text.includes('"type":"turn_reattach"') && slowReplayMs > 0) {
						reattachedAt = Date.now();
						const queue: (() => void)[] = slowReplayWithStart ? [pass] : [];
						held = queue;
						setTimeout(() => {
							held = null;
							for (const next of queue) next();
						}, slowReplayMs);
					}
				});
				upstream.onClose((code, reason) => ws.close({ code, reason }));
				ws.onClose(() => upstream.close());
			};
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
			await waitUntil(() => readies > 0, "the room's connection is ready");
			return {
				page,
				readies: () => readies,
				received: (text) => frames.includes(text),
				drop: () => {
					for (const pair of live.splice(0)) {
						void pair.page.close({ code: 4000, reason: "dropped" }).catch(() => {});
						void pair.server.close().catch(() => {});
					}
				},
				setDown: (value) => { down = value; },
				setRepeat: (value) => { repeat = value; },
				setSlowReplay: (ms, withStart = false) => {
					slowReplayMs = ms;
					slowReplayWithStart = withStart;
				},
				holdSockets: (hold) => {
					socketsOnHold = hold;
					if (!hold) for (const next of heldSockets.splice(0)) next();
				},
				socketsHeld: () => heldSockets.length,
				holdNextThreadRead: () => { threadReadHolds += 1; },
				threadReadsHeld: () => heldThreadReads.length,
				releaseThreadRead: () => { for (const next of heldThreadReads.splice(0)) next(); },
				failNextThreadRead: () => { threadReadFailures += 1; },
				failThreadSaves: (fail) => { threadSavesFail = fail; },
				holdRoomList: (hold) => {
					if (hold) heldLists ??= [];
					else {
						const waiting = heldLists ?? [];
						heldLists = null;
						for (const next of waiting) next();
					}
				},
				reattached: () => reattachedAt > 0,
				sendAndClose: (frame) => {
					for (const pair of live.splice(0)) {
						pair.page.send(JSON.stringify(frame));
						void pair.page.close().catch(() => {});
						void pair.server.close().catch(() => {});
					}
				},
			};
		};
		const send = async (page: Page, text: string) => {
			const composer = page.locator("textarea").first();
			await composer.fill(text);
			await sendFromBox(page);
			await waitUntil(async () => (await page.locator(".bubble-row.user").filter({ hasText: text }).count()) > 0, `"${text}" is sent`);
			await waitUntil(() => open !== null, "the gated answer has begun");
		};
		/** The open answer's text as on screen. */
		const answerText = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".messages .assistant-markdown")].map((el) => el.textContent ?? "").filter((text) => text.includes("Line 1:")).pop() ?? "");
		const lineShown = async (page: Page, n: number) => (await answerText(page)).includes(`Line ${n}:`);
		const shownCount = (page: Page, text: string) => page.getByText(text).count();
		/** Every place on the page that says it is reconnecting, as drawn. A string, so the bundler adds no helper names the page does not have. */
		const reconnectingPlaces = (page: Page) => page.evaluate(`[...document.querySelectorAll("body *")].filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && /Reconnecting/.test(node.textContent || "")) && el.checkVisibility()).map((el) => (el.className || el.tagName) + ": " + (el.textContent || "").trim())`) as Promise<string[]>;
		/** The bytes of the room's running turn the server keeps for a replay, as its test probe counts them. */
		const replayBytes = async (room: string) => Number((await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[room]}/reattach-buffer-stats`)).json())?.bytes ?? 0);
		/** The lines after line `from`, up to line `to`, as the model wrote them. */
		const linesText = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => line(from + i + 1)).join("");
		/**
		 * Drops the room's connection and keeps the network down while `write` has the model write on, until the page
		 * shows it is reconnecting and the server holds at least the bytes of what was written for the replay. The
		 * caller lifts the outage; the page's first try comes a second after the drop.
		 */
		const dropWhile = async (target: RoomPage, room: string, write: () => unknown = () => {}): Promise<number> => {
			const heldBefore = await replayBytes(room);
			const sentBefore = open?.sent ?? 0;
			target.setDown(true);
			target.drop();
			write();
			const sent = open?.sent ?? sentBefore;
			await waitUntil(async () => (await reconnectingPlaces(target.page)).length > 0, `${room} shows it is reconnecting`);
			// Each frame carries its words as JSON text, so the buffer grows by at least that much: a floor, since frames
			// also add their envelope. A last line still held back for a moment lands well before the page's first try,
			// a second after the drop.
			const written = JSON.stringify(linesText(sentBefore, sent)).length - 2;
			await waitUntil(async () => (await replayBytes(room)) >= heldBefore + written, `the server holds what was written in ${room} while away`);
			return sent;
		};
		/** The room's saved conversation, as the server reads it. */
		const savedItems = async (room: string): Promise<{ kind?: string; text?: string }[]> => {
			const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[room]}/status`)).json().catch(() => null);
			const threadId = status?.activeThread?.threadId;
			if (!threadId) return [];
			const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[room]}/threads/${encodeURIComponent(threadId)}`)).json().catch(() => null);
			return thread?.thread?.items ?? thread?.items ?? [];
		};

		const drop = await enter("Drop Room");
		const { page } = drop;
		await send(page, `Drop question ${GATED}`);
		release(1);
		await waitUntil(() => lineShown(page, 1), "the answer has begun on screen");
		const received = release(45);
		await waitUntil(() => drop.received(`Line ${received}:`), "the page has received the answer so far");
		await waitUntil(() => lineShown(page, 3), "the reveal is under way");
		drop.setDown(true);
		drop.drop();
		const atDrop = (await answerText(page)).length;
		const allAtDrop = await lineShown(page, received);
		await page.waitForTimeout(600);
		const soonAfter = (await answerText(page)).length;
		await row("at a drop the answer keeps revealing what already arrived, at the reading pace, then pauses", async () => {
			if (allAtDrop) return "everything received was on screen at once at the drop";
			if (soonAfter <= atDrop) return `the reveal stopped at the drop (${atDrop} then ${soonAfter} characters)`;
			// All of it: its last line's words to the end.
			await waitUntil(async () => (await answerText(page)).split("comes and goes.").length - 1 === received, "what arrived before the drop is all on screen", 30_000);
			const reached = (await answerText(page)).length;
			await page.waitForTimeout(1000);
			const later = (await answerText(page)).length;
			return later === reached ? null : `the answer kept changing after what arrived was shown (${reached} then ${later})`;
		});
		await row("nothing is said in the answer while the room reconnects", async () => {
			const said = await shownCount(page, CONNECTION_LOST);
			return said === 0 ? null : `"${CONNECTION_LOST}" shows while the room reconnects`;
		});
		await row("exactly one \"Reconnecting…\" shows, over the message box", async () => {
			await page.locator(".connection-banner").waitFor({ timeout: 10_000 });
			const places = await reconnectingPlaces(page);
			if (places.length !== 1) return `it shows in ${places.length} places: ${JSON.stringify(places)}`;
			return (await page.locator(".connection-banner").filter({ hasText: "Reconnecting…" }).count()) === 1 ? null : `the one place is not the line over the box: ${places[0]}`;
		});
		await row("while it reconnects nothing says that the room works, and one line says that it can't be seen", async () => {
			if ((await page.locator(".stop-btn").count()) > 0) return "Stop still shows";
			if ((await page.locator(".topbar .title-row > .room-now.is-works").count()) > 0) return "the header still says that the room works";
			return (await page.locator(".turn-status-line").allInnerTexts()).join() === UNSEEN ? null : "the line for what ran is missing";
		});
		// Reconnecting gives up: the page's clock is moved past the time it keeps trying.
		await page.evaluate(() => (window as any).__moveClockOn(10 * 60_000));
		await row("when the loss lasts, the line over the box says so and nothing calls the answer cut off", async () => {
			await page.locator(".connection-banner").getByText(LASTS).waitFor({ timeout: 20_000 });
			if (!(await lineShown(page, received))) return "what arrived is not all on screen";
			if ((await shownCount(page, CONNECTION_LOST)) > 0) return "the answer is called cut off, which nobody can know";
			return (await page.locator(".turn-status-line").allInnerTexts()).join() === UNSEEN ? null : "the line for what ran is gone";
		});
		// More of the answer is written while the page is away; then the network is back, frames come twice, and the person reconnects.
		const written = release(5);
		drop.setDown(false);
		drop.setRepeat(true);
		const readiesBefore = drop.readies();
		await page.getByRole("button", { name: "Try now" }).first().click();
		await waitUntil(() => drop.readies() > readiesBefore, "the room reconnects");
		await row("the line is gone once the full answer arrives", async () => {
			await waitUntil(() => lineShown(page, written), "the full answer so far is on screen");
			await page.waitForTimeout(500);
			if ((await shownCount(page, CONNECTION_LOST)) === 0) return null;
			const where = await page.getByText(CONNECTION_LOST).evaluateAll((els) => els.map((el) => `${el.parentElement?.className}/${el.className}`));
			return `the connection-lost line stays under the full answer, in ${JSON.stringify(where)}`;
		});
		const live = release(3);
		await row("a replayed frame that comes twice never shows its text twice", async () => {
			// Read while the answer is still written: its end replaces the text with the model's whole message.
			await waitUntil(() => lineShown(page, live), "the replay and the live lines are on screen");
			await page.waitForTimeout(500);
			const text = await page.locator(".messages").innerText();
			const twice = Array.from({ length: live }, (_, i) => i + 1).filter((n) => text.split(`Line ${n}:`).length - 1 !== 1);
			return twice.length === 0 ? null : `lines shown other than once: ${twice.join(", ")}`;
		});
		modelDone();
		// Settling waits between rows report through the next row, so a run on an older page reaches every row.
		await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the turn has ended").catch(() => {});

		// A short blip: the room reconnects by itself while the answer goes on at the model.
		const blip = await enter("Blip Room");
		await send(blip.page, `Blip question ${GATED}`);
		const before = release(8);
		await waitUntil(async () => (await answerText(blip.page)).split("comes and goes.").length - 1 === before, "the answer so far is all on screen");
		const shownBefore = (await answerText(blip.page)).length;
		const away = await dropWhile(blip, "Blip Room", () => release(40));
		const readiesBeforeBlip = blip.readies();
		blip.setDown(false);
		await row("after a short blip the text written while away comes at the reading pace, and the answer never jumps back", async () => {
			await waitUntil(() => blip.readies() > readiesBeforeBlip, "the room reconnects by itself", 30_000);
			await waitUntil(() => lineShown(blip.page, before + 1), "the replay has begun");
			const afterReplay = (await answerText(blip.page)).length;
			if (afterReplay < shownBefore) return `the answer went back from ${shownBefore} to ${afterReplay} characters`;
			if (await lineShown(blip.page, away)) return "the text written while away was drawn at once";
			await waitUntil(() => lineShown(blip.page, away), "the rest comes at the pace", 30_000);
			return (await blip.page.getByText("Response interrupted").count()) === 0 ? null : "the answer is called interrupted";
		});
		modelDone();
		await waitUntil(async () => (await blip.page.locator(".stop-btn").count()) === 0, "the blip room's turn has ended").catch(() => {});

		// A slow link: the replay's frames come well over a second after its start.
		const slow = await enter("Slow Room");
		await send(slow.page, `Slow question ${GATED}`);
		const slowBefore = release(8);
		await waitUntil(async () => (await answerText(slow.page)).split("comes and goes.").length - 1 === slowBefore, "the answer so far is all on screen");
		await slow.page.evaluate(`(() => {
			const answerLength = () => [...document.querySelectorAll(".messages .assistant-markdown")].map((el) => el.textContent || "").filter((text) => text.includes("Line 1:")).reduce((most, text) => Math.max(most, text.length), 0);
			window.__answerBefore = answerLength();
			window.__answerShortest = window.__answerBefore;
			new MutationObserver(() => { window.__answerShortest = Math.min(window.__answerShortest, answerLength()); }).observe(document.querySelector(".messages"), { childList: true, subtree: true, characterData: true });
		})()`);
		const slowAway = await dropWhile(slow, "Slow Room", () => release(6));
		slow.setSlowReplay(2500);
		slow.setDown(false);
		await row("a replay slower than a second never takes the answer off the screen", async () => {
			await waitUntil(() => lineShown(slow.page, slowAway), "the replay and the rest are on screen", 40_000);
			const { before: had, shortest } = await slow.page.evaluate(() => ({ before: (window as any).__answerBefore as number, shortest: (window as any).__answerShortest as number }));
			return shortest >= had ? null : `the answer went from ${had} to ${shortest} characters on screen while the replay was on its way`;
		});
		modelDone();
		await waitUntil(async () => (await slow.page.locator(".stop-btn").count()) === 0, "the slow room's turn has ended").catch(() => {});
		await slow.page.context().close();

		// The saved copy is older than the screen (the page's last saves did not reach the server) when the link drops.
		const older = await enter("Older Copy Room");
		await send(older.page, `Older copy question ${GATED}`);
		const savedPart = release(4);
		await waitUntil(async () => (await answerText(older.page)).split("comes and goes.").length - 1 === savedPart, "the first part is all on screen");
		// The page's save of the first part has reached the server.
		const savedLines = async () => {
			const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Older Copy Room"]}/status`)).json().catch(() => null);
			const threadId = status?.activeThread?.threadId;
			if (!threadId) return 0;
			const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Older Copy Room"]}/threads/${encodeURIComponent(threadId)}`)).json().catch(() => null);
			return JSON.stringify(thread?.thread?.items ?? []).split("comes and goes.").length - 1;
		};
		await waitUntil(async () => (await savedLines()) >= savedPart, "the saved copy holds the first part");
		older.failThreadSaves(true);
		const olderShown = release(8);
		await waitUntil(async () => (await answerText(older.page)).split("comes and goes.").length - 1 === olderShown, "the rest so far is all on screen");
		await older.page.evaluate(`(() => {
			const answerLength = () => [...document.querySelectorAll(".messages .assistant-markdown")].map((el) => el.textContent || "").filter((text) => text.includes("Line 1:")).reduce((most, text) => Math.max(most, text.length), 0);
			window.__answerBefore = answerLength();
			window.__answerShortest = window.__answerBefore;
			new MutationObserver(() => { window.__answerShortest = Math.min(window.__answerShortest, answerLength()); }).observe(document.querySelector(".messages"), { childList: true, subtree: true, characterData: true });
		})()`);
		const olderAway = await dropWhile(older, "Older Copy Room", () => release(2));
		older.failThreadSaves(false);
		older.setSlowReplay(2500);
		older.setDown(false);
		await row("a reconnect whose saved copy is older than the screen keeps the answer shown until its replay comes", async () => {
			await waitUntil(() => lineShown(older.page, olderAway), "the replay and the rest are on screen", 40_000);
			const { before: had, shortest } = await older.page.evaluate(() => ({ before: (window as any).__answerBefore as number, shortest: (window as any).__answerShortest as number }));
			return shortest >= had ? null : `the answer went from ${had} to ${shortest} characters on screen before its replay came`;
		});
		modelDone();
		await waitUntil(async () => (await older.page.locator(".stop-btn").count()) === 0, "the older copy room's turn has ended").catch(() => {});
		await older.page.context().close();

		// The connection drops again while a replay is on its way: the half that came is never drawn, the next connection's replay is.
		const cut = await enter("Cut Room");
		await send(cut.page, `Cut question ${GATED}`);
		const cutBefore = release(8);
		await waitUntil(async () => (await answerText(cut.page)).split("comes and goes.").length - 1 === cutBefore, "the cut room's answer so far is all on screen");
		await cut.page.evaluate(`(() => {
			const answerLength = () => [...document.querySelectorAll(".messages .assistant-markdown")].map((el) => el.textContent || "").filter((text) => text.includes("Line 1:")).reduce((most, text) => Math.max(most, text.length), 0);
			window.__answerBefore = answerLength();
			window.__answerShortest = window.__answerBefore;
			new MutationObserver(() => { window.__answerShortest = Math.min(window.__answerShortest, answerLength()); }).observe(document.querySelector(".messages"), { childList: true, subtree: true, characterData: true });
		})()`);
		await dropWhile(cut, "Cut Room", () => release(4));
		cut.setSlowReplay(4000);
		cut.setDown(false);
		await row("a replay cut off by another drop never takes the answer off the screen", async () => {
			await waitUntil(() => cut.reattached(), "the cut room's replay has begun", 30_000);
			await dropWhile(cut, "Cut Room");
			cut.setSlowReplay(0);
			cut.setDown(false);
			const cutAll = release(2);
			await waitUntil(() => lineShown(cut.page, cutAll), "the next replay and the rest are on screen", 40_000);
			const { before: had, shortest } = await cut.page.evaluate(() => ({ before: (window as any).__answerBefore as number, shortest: (window as any).__answerShortest as number }));
			return shortest >= had ? null : `the answer went from ${had} to ${shortest} characters on screen when the replay was cut off`;
		});
		modelDone();
		await waitUntil(async () => (await cut.page.locator(".stop-btn").count()) === 0, "the cut room's turn has ended").catch(() => {});
		await cut.page.context().close();

		// A replay still on its way when the person goes to another room belongs to the room they left.
		const moving = await enter("Home Room");
		const mp = moving.page;
		await mp.locator("textarea").first().fill("A plain question.");
		await sendFromBox(mp);
		await mp.locator(".messages .assistant-markdown").filter({ hasText: "OK." }).first().waitFor({ timeout: 25_000 });
		await waitUntil(async () => (await mp.locator(".stop-btn").count()) === 0, "the plain answer's turn has ended");
		// The answer is in the saved conversation before the person leaves, as the row's last read expects it to stay.
		await waitUntil(async () => (await savedItems("Home Room")).some((item) => item.kind === "assistant" && item.text === "OK."), "the plain answer is saved");
		const toRooms = async () => {
			const back = mp.getByRole("button", { name: "Back to rooms" });
			if (await back.count()) await back.first().click();
			else await allRoomsLink(mp).click();
			await mp.locator(".persistent-agent-card").first().waitFor({ timeout: 15_000 });
		};
		const openCard = async (room: string) => {
			await mp.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
			await mp.locator("textarea").first().waitFor({ timeout: 15_000 });
		};
		await toRooms();
		const readiesBeforeAway = moving.readies();
		await openCard("Away Room");
		await waitUntil(() => moving.readies() > readiesBeforeAway, "the away room's connection is ready");
		await send(mp, `Away question ${GATED}`);
		const awayShown = release(3);
		await waitUntil(() => lineShown(mp, awayShown), "the away room's answer is on screen");
		await dropWhile(moving, "Away Room", () => release(2));
		moving.setSlowReplay(4000);
		moving.setDown(false);
		await row("a replay still on its way when the person opens another room leaves that room's conversation alone", async () => {
			await waitUntil(() => moving.reattached(), "the away room's replay has begun", 30_000);
			await toRooms();
			await openCard("Home Room");
			// Past the end of the away room's held replay, so frames it would have brought have had their time.
			await mp.waitForTimeout(6000);
			if ((await mp.locator(".messages .assistant-markdown").filter({ hasText: "OK." }).count()) === 0) return "the other room's answer is gone from the screen";
			const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Home Room"]}/status`)).json();
			const threadId = String(status?.activeThread?.threadId ?? "");
			const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Home Room"]}/threads/${encodeURIComponent(threadId)}`)).json();
			const items: { kind?: string; text?: string }[] = thread?.thread?.items ?? thread?.items ?? [];
			return items.some((item) => item.kind === "assistant" && item.text === "OK.") ? null : `the other room's saved conversation lost its answer: ${JSON.stringify(items.map((item) => item.kind))}`;
		});
		modelDone();
		await mp.context().close();

		// The turn ends while its replay is still on its way, and the room's status, asked at the reconnect, comes back after that end.
		const late = await enter("Late Room");
		await send(late.page, `Late question ${GATED}`);
		await dropWhile(late, "Late Room");
		late.setSlowReplay(6000);
		late.holdRoomList(true);
		late.setDown(false);
		await row("a turn that ends while its replay is on its way gets no connection-lost line", async () => {
			await waitUntil(() => late.reattached(), "the late room's replay has begun", 30_000);
			const lateShown = release(3);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Late Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the turn");
			late.holdRoomList(false);
			await waitUntil(() => lineShown(late.page, lateShown), "the whole answer is on screen", 30_000);
			await waitUntil(async () => (await late.page.locator(".stop-btn").count()) === 0, "the late room's turn has ended");
			return (await shownCount(late.page, CONNECTION_LOST)) === 0 ? null : "the finished answer says the connection was lost";
		});
		await late.page.context().close();

		// The same, with the replay's first frame late too: the status comes back before the page knows a replay is coming.
		const later = await enter("Later Room");
		await send(later.page, `Later question ${GATED}`);
		await dropWhile(later, "Later Room");
		later.setSlowReplay(6000, true);
		later.holdRoomList(true);
		later.setDown(false);
		await row("a turn that ends before its replay's first frame arrives gets no connection-lost line", async () => {
			await waitUntil(() => later.reattached(), "the later room's replay has been sent", 30_000);
			const laterShown = release(3);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Later Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the turn");
			later.holdRoomList(false);
			await waitUntil(() => lineShown(later.page, laterShown), "the whole answer is on screen", 30_000);
			await waitUntil(async () => (await later.page.locator(".stop-btn").count()) === 0, "the later room's turn has ended");
			return (await shownCount(later.page, CONNECTION_LOST)) === 0 ? null : "the finished answer says the connection was lost";
		});
		await later.page.context().close();

		// The turn lands after the reconnect read the conversation and before the new connection binds: no replay comes, the landing is the answer.
		const landed = await enter("Landed Room");
		await send(landed.page, `Landed question ${GATED}`);
		const landedShown = release(2);
		await waitUntil(() => lineShown(landed.page, landedShown), "the landed room's answer is on screen");
		const landedAll = await dropWhile(landed, "Landed Room", () => release(4));
		landed.holdSockets(true);
		landed.setDown(false);
		await row("a turn that lands while the page reconnects shows its whole answer, finished", async () => {
			await waitUntil(() => landed.socketsHeld() > 0, "the landed room's new connection waits", 30_000);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Landed Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the turn");
			landed.holdSockets(false);
			await waitUntil(async () => (await landed.page.locator(".stop-btn").count()) === 0, "the landed room's turn has ended", 30_000);
			await landed.page.waitForTimeout(1500);
			if ((await shownCount(landed.page, CONNECTION_LOST)) > 0) return "the landed answer says the connection was lost";
			return (await lineShown(landed.page, landedAll)) ? null : `the answer on screen stops before line ${landedAll}, though the whole answer landed`;
		});
		await landed.page.context().close();

		// The one conversation read after a reconnect with no replay fails once: that says nothing about the turn, so it is read again.
		const retryRead = await enter("Retry Read Room");
		await send(retryRead.page, `Retry read question ${GATED}`);
		const retryReadShown = release(2);
		await waitUntil(() => lineShown(retryRead.page, retryReadShown), "the retry read room's answer is on screen");
		const retryReadAll = await dropWhile(retryRead, "Retry Read Room", () => release(4));
		retryRead.holdSockets(true);
		retryRead.setDown(false);
		await row("a failed read after a reconnect is tried again, and the landed answer shows whole", async () => {
			await waitUntil(() => retryRead.socketsHeld() > 0, "the retry read room's new connection waits", 30_000);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Retry Read Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the turn");
			retryRead.failNextThreadRead();
			retryRead.holdSockets(false);
			await waitUntil(async () => (await lineShown(retryRead.page, retryReadAll)) || (await shownCount(retryRead.page, CONNECTION_LOST)) > 0, "the answer is whole or called lost", 30_000);
			if ((await shownCount(retryRead.page, CONNECTION_LOST)) > 0) return "one failed read made the landed answer say the connection was lost";
			await waitUntil(async () => (await retryRead.page.locator(".stop-btn").count()) === 0, "the retry read room's turn has ended", 30_000);
			return null;
		});
		await retryRead.page.context().close();

		// Reconnecting gives up before any text has come (the answer still thinking): the line stands alone, then the answer comes back whole.
		const givesUpThinking = async (room: string) => {
			const thinking = await enter(room);
			await send(thinking.page, `${room} question ${GATED}`);
			await thinking.page.waitForTimeout(500);
			thinking.setDown(true);
			thinking.drop();
			await thinking.page.evaluate(() => (window as any).__moveClockOn(10 * 60_000));
			await thinking.page.locator(".connection-banner").getByText(LASTS).waitFor({ timeout: 20_000 });
			return thinking;
		};
		const think = await givesUpThinking("Think Room");
		await row("gave up while it thought, the answer landed meanwhile: after \"Try now\" the line is gone beside the whole answer", async () => {
			const all = release(3);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Think Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the turn");
			think.setDown(false);
			await think.page.getByRole("button", { name: "Try now" }).first().click();
			await waitUntil(() => lineShown(think.page, all), "the whole answer is on screen", 30_000);
			await think.page.waitForTimeout(800);
			return (await shownCount(think.page, CONNECTION_LOST)) + (await think.page.locator(".connection-banner, .turn-status-line").count()) === 0 ? null : "the connection-lost line stays beside the whole answer";
		});
		await think.page.context().close();
		const thinkReplay = await givesUpThinking("Think Replay Room");
		await row("gave up while it thought, the answer still being written: after \"Try now\" its replay ends whole, and the line is gone", async () => {
			release(2);
			thinkReplay.setDown(false);
			const readiesBefore = thinkReplay.readies();
			await thinkReplay.page.getByRole("button", { name: "Try now" }).first().click();
			await waitUntil(() => thinkReplay.readies() > readiesBefore, "the room reconnects");
			const all = release(2);
			modelDone();
			await waitUntil(() => lineShown(thinkReplay.page, all), "the whole answer is on screen", 30_000);
			await waitUntil(async () => (await thinkReplay.page.locator(".stop-btn").count()) === 0, "the turn has ended on the page", 30_000);
			await thinkReplay.page.waitForTimeout(800);
			return (await shownCount(thinkReplay.page, CONNECTION_LOST)) + (await thinkReplay.page.locator(".connection-banner, .turn-status-line").count()) === 0 ? null : "the connection-lost line stays beside the whole answer";
		});
		await thinkReplay.page.context().close();

		// A check begun after one reconnect belongs to that wait: it never ends a later answer's wait.
		const gen = await enter("Gen Room");
		await send(gen.page, `Gen question ${GATED}`);
		const genShown = release(2);
		await waitUntil(() => lineShown(gen.page, genShown), "the gen room's answer is on screen");
		await dropWhile(gen, "Gen Room", () => release(2));
		gen.holdSockets(true);
		gen.setDown(false);
		await row("a check from an earlier reconnect never cuts off a later answer", async () => {
			await waitUntil(() => gen.socketsHeld() > 0, "the page's new connection waits", 30_000);
			modelDone();
			await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${rooms["Gen Room"]}/status`)).json())?.activeThread?.inFlight === false, "the server has settled the first turn");
			gen.holdNextThreadRead();
			gen.holdSockets(false);
			await waitUntil(() => gen.threadReadsHeld() > 0, "the first reconnect's check is reading the conversation", 30_000);
			await dropWhile(gen, "Gen Room");
			gen.setDown(false);
			await waitUntil(async () => (await gen.page.locator(".stop-btn, .turn-status-line").count()) === 0, "the landed answer is in and the room takes a message", 30_000);
			await send(gen.page, `Gen second question ${GATED}`);
			const secondShown = release(1);
			await waitUntil(async () => (await gen.page.getByText(`Line ${secondShown}:`).count()) > 1, "the second answer has begun on screen");
			await dropWhile(gen, "Gen Room");
			gen.releaseThreadRead();
			await gen.page.waitForTimeout(2000);
			const lost = await shownCount(gen.page, CONNECTION_LOST);
			// Stop, or once the loss is said the line for what ran.
			const runs = await gen.page.locator(".stop-btn, .turn-status-line").count();
			if (lost > 0) return "the later answer says the connection was lost";
			return runs > 0 ? null : "the later answer's turn was ended while its connection was still coming back";
		});
		gen.setDown(false);
		modelDone();
		await waitUntil(async () => (await gen.page.locator(".stop-btn").count()) === 0, "the gen room's turn has ended").catch(() => {});
		await gen.page.context().close();

		// Another window takes the room mid-answer: the server tells this one with the frame it sends then.
		const first = await enter("Window Room");
		await send(first.page, `Window question ${GATED}`);
		release(2);
		await waitUntil(() => lineShown(first.page, 2), "the answer is on screen in the first window");
		first.sendAndClose({ type: "error", code: "room_displaced", message: "This room is now open in another window." });
		await row("a window another took the room from keeps what it showed, offers no Stop, and says where the room is", async () => {
			await first.page.getByText("Answering in another window.").first().waitFor({ timeout: 15_000 });
			if (!(await lineShown(first.page, 2))) return "the answer it showed is gone";
			if ((await shownCount(first.page, CONNECTION_LOST)) > 0 || (await first.page.getByText("Response interrupted").count()) > 0) return "the answer is called interrupted";
			if ((await first.page.locator(".stop-btn").count()) > 0) return "Stop shows in the window that lost the room";
			const places = await reconnectingPlaces(first.page);
			return places.length === 0 ? null : `it says it is reconnecting: ${JSON.stringify(places)}`;
		});
		await row("Open here takes the room back", async () => {
			const before = first.readies();
			await first.page.getByRole("button", { name: "Open here" }).click();
			await waitUntil(() => first.readies() > before, "the first window's room connection is ready again");
			if ((await first.page.getByText("Answering in another window.").count()) > 0) return "the line stays after Open here";
			const back = release(1);
			await waitUntil(() => lineShown(first.page, back), "the answer goes on in the window that took the room back");
			return (await first.page.locator(".stop-btn").count()) === 1 ? null : "no Stop in the window that took the room back";
		});
		modelDone();
		await waitUntil(async () => (await first.page.locator(".stop-btn").count()) === 0, "the window room's turn has ended").catch(() => {});
		await first.page.context().close();

		// The server dies mid-answer (no stop runs, as in a crash) and comes back: the turn died with it.
		const crash = await enter("Crash Room");
		await send(crash.page, `Crash question ${GATED}`);
		const crashed = release(3);
		await waitUntil(async () => (await answerText(crash.page)).split("comes and goes.").length - 1 === crashed, "the answer so far is all on screen");
		await killSmokeServer(server);
		cutOpenAnswer();
		await waitUntil(async () => (await reconnectingPlaces(crash.page)).length > 0, "the crash room shows it is reconnecting");
		const readiesBeforeCrash = crash.readies();
		await startServer();
		await row("an answer the server lost while the page reconnected says once that it stopped before it finished", async () => {
			await waitUntil(() => crash.readies() > readiesBeforeCrash, "the room reconnects to the restarted server", 60_000);
			// Its two sentences are drawn apart: counted in the conversation's words.
			const stopLinesShown = () => crash.page.evaluate((sentence) => (document.querySelector(".messages")?.textContent ?? "").replace(/\s+/g, "").split(sentence.replace(/\s+/g, "")).length - 1, STOP_CUT_ANSWER_SENTENCE);
			await waitUntil(async () => (await stopLinesShown()) > 0, "the stop line shows", 15_000).catch(() => {});
			const stopped = await stopLinesShown();
			if (stopped !== 1) return stopped === 0 ? "the half-written answer ends with no line, so it looks finished" : `the line shows ${stopped} times`;
			if ((await shownCount(crash.page, CONNECTION_LOST)) > 0) return "the answer also says the connection was lost";
			if (!(await lineShown(crash.page, crashed))) return "the answer it had is gone";
			return (await crash.page.locator(".turn-status-line").count()) === 0 && (await crash.page.locator(".stop-btn").count()) === 0 ? null : "the room still waits on the lost turn";
		});
	} finally {
		await browser.close();
	}
	if (failures.length) throw new Error(`chat-reconnect smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("chat-reconnect smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (endpoint as any).closeAllConnections?.(); } catch {}
	try { endpoint.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
