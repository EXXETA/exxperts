// A room still writing an answer past its replay limit, in the browser
// against a real spawned server whose limit is lowered, with one synthetic
// Anthropic endpoint whose answer the smoke releases part by part.
//
// A page steps back into an answer of several steps whose record restarted at
// its newest message (follow=1), on the desktop and on a shared server:
// - the newest message shows, live, with the line saying the earlier steps
//   show once it is done above it, and no notice;
// - Stop is offered, the command's card shows, and Stop ends the answer;
// - the page saves nothing while it follows, then shows the landing, and the
//   conversation file holds each step once and no line about it;
// - so too through a dropped connection, a Stop the dropping connection lost
//   (a tab closed then saves nothing either), a retry wait Stop ends, a Try
//   again's answer come back to in a fresh tab, and a shared server's next
//   answer that starts before the landing is read (its frames sent to the page:
//   this server keeps no waiting line), whose question stays after the landing.
//
// The answer passes the limit where the page can't step in, so the server
// refuses it (`room_cooking`): an older page (its connect address without
// follow=1, as an older bundle's), once on a fresh open (the person left the
// room and comes back) and once on a reconnect (the connection dropped), and
// a page on a conversation the room has left:
//
// - the notice says the room is still answering, and nothing is added to the
//   conversation about it;
// - while the room answers no Reconnect shows (no banner, no button, no hint
//   naming it) and the pill does not say Offline, also a while later;
// - once the answer lands, the room opens again by itself and shows it;
// - the conversation file then holds the answer once and no line about the
//   refusal;
// - a server that dies while the notice shows loses nothing the page showed:
//   back, the room opens again with the answer as far as the page had it;
// - a page that opened a conversation the room has since left opens the
//   room's conversation once its answer lands, keeping what is typed in the
//   box meanwhile, and leaves alone a room the person has gone to meanwhile.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Page, type Request, type WebSocketRoute } from "playwright";
import { askForget, authedFetch, killSmokeServer, putRunWithoutAsking, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { allRoomsLink } from "./smoke-open-app.js";
import { EARLIER_STEPS_LATER_SENTENCE, ROOM_STILL_ANSWERING_SENTENCE } from "../../web-ui/src/turn-running-words.js";
import { shownLanding } from "../../web-ui/src/room-thread-items.js";
import type { ChatItem } from "../../web-ui/src/types.js";
import { PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE } from "../src/room-approval-titles.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room still answering ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-still-answering-ui-"));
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
// Far below the answer the smoke releases, so a page coming back to it is refused.
const REPLAY_LIMIT_BYTES = 8 * 1024;
const PARTS = 120;
const SERVER_SENTENCE = "finishing a response in the background";
const CONNECTION_LOST = "Connection lost";
const line = (n: number) => `Line ${n}: the answer keeps growing while the person is away.\n\n`;
// An answer of several steps: each step's words, about half the replay limit, then a tool call (a read of a file
// that isn't there, and for the last step a command, which asks first). The record passes the limit in the first
// step and restarts at each later one. The first and the last step hold after half their words until stepGoesOn().
const STEPS = "[steps]";
// With it, the last step ends in an overload the room tries again after RETRY_WAIT_MS.
const RETRY = "[retry]";
const RETRY_WAIT_MS = 15_000;
// With it, the first attempt at the steps fails as no retry helps, so the room offers Try again.
const FAILS_FIRST = "[fails-first]";
const failedFirst = new Set<string>();
// The next answer's question: a colleague's message that waited in a shared server's line.
const NEXT_QUESTION = "And after that, one more thing.";
const STEP_COUNT = 3;
const AFTER_STEPS = "All three steps are done.";
const stepWords = (step: number) => `Step ${step} begins.\n\n${Array.from({ length: 100 }, (_, i) => `Step ${step}, line ${i + 1}: the room works through it.\n\n`).join("")}`;
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { type?: string; text?: unknown }) => (part?.type === "text" ? String(part.text ?? "") : "")).join("\n") : "");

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
		const messages: { role?: string; content?: unknown }[] = body.messages ?? [];
		// The steps answer the newest message a person wrote (a tool's result is no message), when it asks for them.
		const asked = messages.map((m) => m.role === "user" && textOf(m.content).trim() !== "").lastIndexOf(true);
		const question = asked >= 0 ? textOf(messages[asked].content) : "";
		if (question.includes(STEPS)) {
			const step = messages.slice(asked + 1).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((part: { type?: string }) => part?.type === "tool_result").length + 1;
			if (question.includes(FAILS_FIRST) && step === 1 && !failedFirst.has(question)) {
				failedFirst.add(question);
				sse(res, "error", { type: "error", error: { type: "invalid_request_error", message: "Synthetic failure" } });
				res.end();
				return;
			}
			answerStep(res, question.includes(RETRY), step);
			return;
		}
		const lastUser = JSON.stringify(messages.filter((m) => m.role === "user").at(-1) ?? "");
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
/** The step held after half its words, and the rest of it. */
let heldStep: { step: number; rest: () => void } | null = null;
function answerStep(res: http.ServerResponse, overloads: boolean, step: number): void {
	if (step > STEP_COUNT) {
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: AFTER_STEPS } });
		end(res);
		return;
	}
	const words = stepWords(step);
	const half = Math.floor(words.length / 2);
	sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: words.slice(0, half) } });
	const rest = () => {
		if (res.destroyed || res.writableEnded) return;
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: words.slice(half) } });
		if (overloads && step === STEP_COUNT) {
			sse(res, "error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } });
			res.end();
			return;
		}
		sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
		const call = step < STEP_COUNT ? { name: "read_file", input: { name: `missing-step-${step}.txt` } } : { name: "bash", input: { command: `echo ran > ran-step-${step}` } };
		sse(res, "content_block_start", { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: `toolu_step_${step}_${Date.now()}`, name: call.name, input: {} } });
		sse(res, "content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) } });
		sse(res, "content_block_stop", { type: "content_block_stop", index: 1 });
		sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 400 } });
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	};
	if (step === 1 || step === STEP_COUNT) heldStep = { step, rest };
	else rest();
}
const stepGoesOn = () => {
	const held = heldStep!;
	heldStep = null;
	held.rest();
};
/** The server died mid-answer: its stream is cut here, and nothing more is sent on it. */
const cutOpenAnswer = () => {
	try { open?.res.destroy(); } catch {}
	open = null;
};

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

// The landing of an answer followed in part, while a next answer runs: another window's save of that next answer, read
// with the landing, can be older than what this window shows of it, and this window's copy stays. Its neighbours: the
// followed answer's steps this window never held come from the landing, and landed parts, its own and the next answer's,
// are the saved ones.
for (const landing of ["whole", "keyed"] as const) {
	await row(`the ${landing} landing keeps what this window shows of the next answer over an older saved copy`, async () => {
		const followedIds = landing === "whole" ? { ask: "u1", step1: "detached-1", step3: "a3" } : { ask: "k1", step1: "k1-a1", step3: "k1-a3" };
		const saved = [
			{ kind: "user", id: followedIds.ask, text: "Work through it." },
			{ kind: "assistant", id: followedIds.step1, text: "Step 1, whole.", landed: true },
			{ kind: "assistant", id: followedIds.step3, text: "Step 3, whole.", landed: true },
			{ kind: "user", id: "k2", text: NEXT_QUESTION },
			{ kind: "assistant", id: "k2-a1", text: "Next, half" },
			{ kind: "assistant", id: "k2-a2", text: "Next, landed whole", landed: true },
		] as ChatItem[];
		const heldBeforeNext = new Set([followedIds.ask, followedIds.step3]);
		const shown = [
			{ kind: "user", id: followedIds.ask, text: "Work through it." },
			{ kind: "assistant", id: followedIds.step3, text: "Step 3, as followed" },
			{ kind: "user", id: "k2", text: NEXT_QUESTION },
			{ kind: "assistant", id: "k2-a1", text: "Next, whole and newer" },
			{ kind: "assistant", id: "k2-a2", text: "Next, landed sho" },
		] as ChatItem[];
		const items = shownLanding(saved, shown, new Set(), landing, landing === "whole" ? null : "k1", heldBeforeNext) as { id: string; text?: string }[];
		const expected = [
			[followedIds.ask, "Work through it."],
			[followedIds.step1, "Step 1, whole."],
			[followedIds.step3, "Step 3, whole."],
			["k2", NEXT_QUESTION],
			["k2-a1", "Next, whole and newer"],
			["k2-a2", "Next, landed whole"],
		];
		const got = items.map((item) => [item.id, item.text]);
		return JSON.stringify(got) === JSON.stringify(expected) ? null : `shows ${JSON.stringify(got)}`;
	});
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [KEY_PROVIDER]: { baseUrl: endpointUrl } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [KEY_PROVIDER]: { type: "api_key", key: "synthetic-anthropic-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { baseDelayMs: RETRY_WAIT_MS, provider: { maxRetries: 0 } } }, null, 2), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const FOLLOW_ROOMS = ["Desktop Follow Room", "Shared Follow Room", "Dropped Follow Room", "Retry Follow Room", "Next Follow Room", "Try Again Follow Room", "Stop Drop Follow Room"] as const;
	type FollowRoom = (typeof FOLLOW_ROOMS)[number];
	const ROOMS = [...FOLLOW_ROOMS, "Away Room", "Drop Room", "Crash Room", "Stale Room", "Moved Room", "Closed Room", "Forget Room"] as const;
	const rooms = Object.fromEntries(ROOMS.map((displayName) => [displayName, agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId]));
	const startServer = async () => {
		const started = startSmokeServer({
			env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_REATTACH_REPLAY_CAP_BYTES: String(REPLAY_LIMIT_BYTES) }) as NodeJS.ProcessEnv,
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
	// The rooms that follow an answer of steps run commands, and ask first.
	const stepsFolder = path.join(tempHome, "steps-folder");
	fs.mkdirSync(stepsFolder, { recursive: true, mode: 0o700 });
	for (const roomName of FOLLOW_ROOMS) {
		const folder = await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[roomName]}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: stepsFolder, displayLabel: "Steps", workspaceAccessMode: "localFiles", bashEnabled: true }) });
		assert(folder.ok, `${roomName} runs commands, got ${folder.status} ${await folder.text()}`);
		assert((await putRunWithoutAsking(`${baseUrl}/api/persistent-agents/${rooms[roomName]}/bash-settings`, false)).ok, `${roomName}'s commands ask first`);
	}
	const requestJson = async (pathname: string) => {
		const response = await authedFetch(`${baseUrl}${pathname}`);
		return { status: response.status, body: await response.json().catch(() => null) };
	};
	/** The room's conversation as the server keeps it. */
	const savedItems = async (agentId: string): Promise<{ kind?: string; text?: string }[]> => {
		const status = (await requestJson(`/api/persistent-agents/${agentId}/status`)).body;
		const threadId = String(status?.activeThread?.threadId ?? "");
		const thread = (await requestJson(`/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).body;
		return thread?.thread?.items ?? thread?.items ?? [];
	};

	const browser = await chromium.launch();
	try {
		/** A page in one room, its room connection run through a route the smoke can drop. */
		interface RoomPage {
			page: Page;
			readies: () => number;
			/** How many frames from the server carried this text. */
			received: (text: string) => number;
			drop: () => void;
			/** The next frame the page sends never reaches the server: the connection drops as it goes. */
			dropAtNextSend: () => void;
			/** Sends the page a frame on its room connection, as if from the server. */
			sendToPage: (frame: unknown) => void;
			/** While held, a new room connection waits before it reaches the server; letting go connects the held ones. */
			holdSockets: (hold: boolean) => void;
			socketsHeld: () => number;
			/** How many saves of the conversation the page sent after its newest ready the server took. */
			savesSinceReady: () => number;
			/** How many saves of the conversation the page sent, answered or not. */
			savesSent: () => number;
			/** The page's reads of this conversation wait until let go. */
			holdThreadRead: (conversationId: string) => void;
			threadReadsHeld: () => number;
			releaseThreadReads: () => void;
			/** How many reads of this conversation the page sent have ended, answered or not. */
			threadReadsEnded: (conversationId: string) => number;
			/** While held, the page's reads of the room list wait; letting go sends them on. */
			holdRoomList: (hold: boolean) => void;
		}
		/**
		 * `sharedServer`: the page's probe says it runs on a shared server, so one ordinary server serves both.
		 * `olderPage`: its room connections leave follow=1 out of their address, as an older bundle's do.
		 */
		const enter = async (room: string, { sharedServer = false, olderPage = false } = {}): Promise<RoomPage> => {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			if (olderPage) {
				await context.addInitScript(() => {
					const Native = window.WebSocket;
					window.WebSocket = class extends Native {
						constructor(url: string | URL, protocols?: string | string[]) {
							const address = new URL(String(url));
							address.searchParams.delete("follow");
							super(address.toString(), protocols);
						}
					};
				});
			}
			if (sharedServer) await context.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "synthetic-member", name: "Synthetic User", admin: false }, signOut: null, publicPages: null }) }));
			const page = await context.newPage();
			let readies = 0;
			const frames: string[] = [];
			const live: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
			let socketsOnHold = false;
			let dropAtNextSend = false;
			const heldSockets: (() => void)[] = [];
			const isThreadSave = (request: Request) => request.method() === "PUT" && /^\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/.test(new URL(request.url()).pathname);
			let savesSentSinceReady = new Set<Request>();
			let savesSinceReady = 0;
			let savesSent = 0;
			page.on("request", (request) => {
				if (!isThreadSave(request)) return;
				savesSentSinceReady.add(request);
				savesSent += 1;
			});
			page.on("requestfinished", (request) => {
				if (!savesSentSinceReady.has(request)) return;
				void request.response().then((response) => { if (response?.ok() && savesSentSinceReady.has(request)) savesSinceReady += 1; }).catch(() => {});
			});
			const readsEnded = new Map<string, number>();
			const countRead = (request: Request) => {
				const conversation = /\/threads\/([^/]+)$/.exec(new URL(request.url()).pathname)?.[1];
				if (request.method() === "GET" && conversation) readsEnded.set(decodeURIComponent(conversation), (readsEnded.get(decodeURIComponent(conversation)) ?? 0) + 1);
			};
			page.on("requestfinished", countRead);
			page.on("requestfailed", countRead);
			let roomListOnHold = false;
			const heldListReads: (() => void)[] = [];
			await page.route(/\/api\/persistent-agents$/, (route) => {
				if (!roomListOnHold || route.request().method() !== "GET") return route.fallback();
				heldListReads.push(() => void route.fallback().catch(() => {}));
			});
			let heldConversation: string | null = null;
			const heldReads: (() => void)[] = [];
			await page.route(/\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/, (route) => {
				if (heldConversation && route.request().method() === "GET" && route.request().url().endsWith(`/threads/${encodeURIComponent(heldConversation)}`)) {
					heldReads.push(() => void route.fallback().catch(() => {}));
					return;
				}
				return route.fallback();
			});
			await page.routeWebSocket(/\/ws\?/, (ws) => {
				if (socketsOnHold) heldSockets.push(() => connect(ws));
				else connect(ws);
			});
			const connect = (ws: WebSocketRoute) => {
				const upstream = ws.connectToServer();
				live.push({ page: ws, server: upstream });
				ws.onMessage((message) => {
					if (!dropAtNextSend) return upstream.send(message);
					dropAtNextSend = false;
					dropAll();
				});
				upstream.onMessage((message) => {
					const text = String(message);
					if (text.includes('"type":"ready"')) {
						readies += 1;
						savesSentSinceReady = new Set();
						savesSinceReady = 0;
					}
					frames.push(text);
					try { ws.send(message); } catch {}
				});
				upstream.onClose((code, reason) => ws.close({ code, reason }));
				ws.onClose(() => upstream.close());
			};
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.waitForLoadState("networkidle");
			const dropAll = () => {
				for (const pair of live.splice(0)) {
					void pair.page.close({ code: 4000, reason: "dropped" }).catch(() => {});
					void pair.server.close().catch(() => {});
				}
			};
			const dismiss = page.locator(".whats-new-close");
			if (await dismiss.count()) await dismiss.click();
			await openCard(page, room);
			await waitUntil(() => readies > 0, "the room's connection is ready");
			return {
				page,
				readies: () => readies,
				received: (text) => frames.filter((frame) => frame.includes(text)).length,
				drop: dropAll,
				dropAtNextSend: () => { dropAtNextSend = true; },
				sendToPage: (frame) => live.at(-1)?.page.send(JSON.stringify(frame)),
				holdSockets: (hold) => {
					socketsOnHold = hold;
					if (!hold) for (const next of heldSockets.splice(0)) next();
				},
				socketsHeld: () => heldSockets.length,
				savesSinceReady: () => savesSinceReady,
				savesSent: () => savesSent,
				holdThreadRead: (conversationId) => { heldConversation = conversationId; },
				threadReadsHeld: () => heldReads.length,
				releaseThreadReads: () => {
					heldConversation = null;
					for (const next of heldReads.splice(0)) next();
				},
				threadReadsEnded: (conversationId) => readsEnded.get(conversationId) ?? 0,
				holdRoomList: (hold) => {
					roomListOnHold = hold;
					if (!hold) for (const next of heldListReads.splice(0)) next();
				},
			};
		};
		async function openCard(page: Page, room: string): Promise<void> {
			await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
			await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		}
		const toRooms = async (page: Page) => {
			const back = page.getByRole("button", { name: "Back to rooms" });
			if (await back.count()) await back.first().click();
			else await allRoomsLink(page).click();
			await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15_000 });
		};
		/** Sends a gated question and releases an answer past the replay limit, all of it received by the page. */
		const answerPastTheLimit = async (room: RoomPage, question: string) => {
			await room.page.locator("textarea").first().fill(`${question} ${GATED}`);
			await sendFromBox(room.page);
			await waitUntil(() => open !== null, "the gated answer has begun");
			release(1);
			await waitUntil(async () => (await room.page.locator(".messages .assistant-markdown").filter({ hasText: "Line 1:" }).count()) > 0, "the answer has begun on screen");
			const last = release(PARTS - 1);
			await waitUntil(() => room.received(`Line ${last}:`) > 0, "the page has received the answer so far");
		};
		/** What the page says about the connection while the room still answers, or null when all of it is as it should be. */
		const stillAnsweringShown = async (page: Page): Promise<RowResult> => {
			if ((await page.getByText(ROOM_STILL_ANSWERING_SENTENCE).count()) !== 1) return `the notice "${ROOM_STILL_ANSWERING_SENTENCE}" does not show once`;
			if ((await page.getByText(SERVER_SENTENCE).count()) > 0) return "the server's sentence shows as a line in the conversation";
			if ((await page.getByText(CONNECTION_LOST).count()) > 0) return "it says the connection was lost";
			if ((await page.getByRole("button", { name: "Reconnect" }).count()) > 0) return "a Reconnect button shows";
			const hint = (await page.locator("textarea").first().getAttribute("placeholder")) ?? "";
			if (/Reconnect/.test(hint)) return `the box's hint names Reconnect: "${hint}"`;
			if ((await page.locator(".composer-context-pill").filter({ hasText: "Offline" }).count()) > 0) return "the pill says Offline";
			return (await page.locator(".composer-context-pill").filter({ hasText: "Working" }).count()) === 1 ? null : "the pill does not say Working";
		};
		/** The rows once the room's answer has landed: it opens again by itself, and the file holds the answer once and no line about the refusal. */
		const afterTheLanding = async (room: RoomPage, roomName: string, whileOpening?: () => Promise<void>) => {
			const readiesBefore = room.readies();
			modelDone();
			await waitForTurnSettled(requestJson, rooms[roomName], "the room's answer has landed");
			if (whileOpening) await whileOpening();
			await row(`${roomName}: once the answer lands the room opens again by itself and shows it`, async () => {
				await waitUntil(() => room.readies() > readiesBefore, "the room's connection is ready again", 30_000);
				await waitUntil(async () => (await room.page.locator(".messages .assistant-markdown").filter({ hasText: `Line ${PARTS}:` }).count()) > 0, "the whole answer is on screen", 15_000);
				if ((await room.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).count()) > 0) return "the notice stays after the answer landed";
				if ((await room.page.getByText(SERVER_SENTENCE).count()) > 0) return "the server's sentence shows under the answer";
				const answers = await room.page.locator(".messages .assistant-markdown").filter({ hasText: "Line 1:" }).count();
				return answers === 1 ? null : `the answer shows ${answers} times`;
			});
			await row(`${roomName}: the conversation file holds the answer once and no line about the refusal`, async () => {
				// The page saves what it shows once it is open again: what it keeps is what is on disk after that save.
				await waitUntil(() => room.savesSinceReady() > 0, "the page has saved the conversation it opened again", 15_000);
				const items = await savedItems(rooms[roomName]);
				const answers = items.filter((item) => item.kind === "assistant" && String(item.text ?? "").includes("Line 1:"));
				if (answers.length !== 1) return `the answer is saved ${answers.length} times`;
				if (!String(answers[0].text).includes(`Line ${PARTS}:`)) return "the saved answer is not whole";
				const about = items.filter((item) => [SERVER_SENTENCE, ROOM_STILL_ANSWERING_SENTENCE, CONNECTION_LOST, "Response interrupted"].some((words) => String(item.text ?? "").includes(words)));
				return about.length === 0 ? null : `the file holds a line about it: ${JSON.stringify(about.map((item) => item.text))}`;
			});
		};

		/**
		 * The person leaves the room while it works through an answer of several steps, and comes back during the last
		 * step: past the limit, the page follows the answer from that step's message on. `drop`: the connection drops
		 * while it follows. `retry`: the last step ends in an overload, and Stop ends the room's wait to try again.
		 * `next`: on a shared server, a message that waited in the room's line starts the next answer before the page has
		 * read the landing. `tryAgain`: the steps are a Try again's, the person comes back in a fresh tab, and allows the
		 * command, so the answer ends by itself. `stopAsItDrops`:
		 * Stop goes out as the connection fails, so the server never takes it.
		 */
		const followRows = async (roomName: FollowRoom, { sharedServer = false, drop = false, retry = false, next = false, tryAgain = false, stopAsItDrops = false } = {}) => {
			let room = await enter(roomName, { sharedServer });
			let { page } = room;
			const shown = (text: string) => page.locator(".messages").getByText(text, { exact: false }).count();
			await page.locator("textarea").first().fill(`Work through it step by step. ${STEPS}${retry ? ` ${RETRY}` : ""}${tryAgain ? ` ${FAILS_FIRST}` : ""}`);
			await sendFromBox(page);
			if (tryAgain) {
				const again = page.locator(".messages").getByRole("button", { name: "Try again" });
				await again.first().waitFor({ timeout: 15_000 });
				await waitForTurnSettled(requestJson, rooms[roomName], "the failed attempt has ended");
				await again.first().click();
			}
			await waitUntil(() => heldStep?.step === 1, "the first step is half written");
			await waitUntil(async () => (await shown("Step 1, line 1:")) > 0, "the first step shows");
			await toRooms(page);
			// A fresh tab knows nothing of the answer it comes back to.
			if (tryAgain) await closeContext(page.context());
			stepGoesOn();
			await waitUntil(() => heldStep?.step === STEP_COUNT, "the last step is half written", 20_000);
			const followedBefore = tryAgain ? 0 : room.received('"fromMessage":true');
			if (tryAgain) ({ page } = room = await enter(roomName, { sharedServer }));
			else await openCard(page, roomName);
			/** The newest message shows from its start, under the line, with nothing of the earlier steps, or what is wrong. */
			const followShown = async (): Promise<RowResult> => {
				await page.getByText(EARLIER_STEPS_LATER_SENTENCE).first().waitFor({ timeout: 10_000 });
				await waitUntil(async () => (await shown("Step 3, line 1:")) > 0, "the last step's words show");
				if ((await page.getByText(EARLIER_STEPS_LATER_SENTENCE).count()) !== 1) return "the line does not show once";
				if ((await shown("Step 1, line 1:")) > 0 || (await shown("Step 2, line 1:")) > 0) return "an earlier step's words show";
				if ((await page.getByText(ROOM_STILL_ANSWERING_SENTENCE).count()) > 0) return "the still-answering notice shows";
				const lineBox = await page.getByText(EARLIER_STEPS_LATER_SENTENCE).boundingBox();
				const stepBox = await page.locator(".messages").getByText("Step 3 begins.").first().boundingBox();
				return lineBox && stepBox && lineBox.y < stepBox.y ? null : `the line is not above the newest message (${JSON.stringify({ lineBox, stepBox })})`;
			};
			await row(`${roomName}: stepped back in past the limit, the newest message shows with the line above it, and no notice`, async () => {
				await waitUntil(() => room.received('"fromMessage":true') > followedBefore, "the page steps in, the record starting at a message");
				return followShown();
			});
			// From here until the landing shows, the page saves nothing.
			const savesWhileFollowing = room.savesSent();
			if (drop) {
				const readies = room.readies();
				const followedOnce = room.received('"fromMessage":true');
				room.drop();
				await row(`${roomName}: after the connection drops, it follows again with the line above the newest message`, async () => {
					await waitUntil(() => room.readies() > readies && room.received('"fromMessage":true') > followedOnce, "the page steps in again", 30_000);
					return followShown();
				});
			}
			await row(`${roomName}: Stop is offered while it follows`, async () => {
				const stop = page.locator(".stop-btn");
				return (await stop.count()) === 1 && (await stop.isEnabled()) ? null : "no Stop that can be pressed";
			});
			if (stopAsItDrops) {
				const conversation = String((await requestJson(`/api/persistent-agents/${rooms[roomName]}/status`)).body?.activeThread?.threadId ?? "");
				const readsBefore = room.threadReadsEnded(conversation);
				const followedOnce = room.received('"fromMessage":true');
				room.holdSockets(true);
				room.dropAtNextSend();
				await page.locator(".stop-btn").click();
				await row(`${roomName}: Stop lost as the connection drops keeps the line, and a closing tab saves nothing`, async () => {
					await waitUntil(() => room.threadReadsEnded(conversation) > readsBefore, "the page has read the conversation again", 15_000);
					// The tab closes before its new connection is ready, as a person closing it then does.
					await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
					await page.waitForTimeout(500);
					const saves = room.savesSent() - savesWhileFollowing;
					if (saves > 0) return `the page sent ${saves} save(s) of the conversation`;
					return (await page.getByText(EARLIER_STEPS_LATER_SENTENCE).count()) === 1 ? null : "the line went before the answer was whole";
				});
				room.holdSockets(false);
				await row(`${roomName}: back, the room still answers and it follows again`, async () => {
					await waitUntil(() => room.received('"fromMessage":true') > followedOnce, "the page steps in again", 30_000);
					return followShown();
				});
			}
			const retriesBefore = room.received('"auto_retry_start"');
			stepGoesOn();
			if (retry) {
				await row(`${roomName}: the rest of the newest message shows live, then the room waits to try again`, async () => {
					await waitUntil(async () => (await shown("Step 3, line 100:")) > 0, "the rest of the last step shows", 15_000);
					await waitUntil(() => room.received('"auto_retry_start"') > retriesBefore, "the room waits to try again", 15_000);
					return null;
				});
			} else {
				await row(`${roomName}: the rest of the newest message shows live, then the command's card`, async () => {
					await waitUntil(async () => (await shown("Step 3, line 100:")) > 0, "the rest of the last step shows", 15_000);
					await waitUntil(async () => (await page.getByText(PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE).count()) > 0, "the command's card shows", 15_000);
					return null;
				});
			}
			await row(`${roomName}: nothing is saved while it follows`, async () => {
				// The page saves half a second after what it shows last changed; nothing changes while the card or the
				// wait to try again stands, so three of those windows leave a save the time to go. Its allowed neighbour:
				// the page saves once the landing shows (below).
				await page.waitForTimeout(1_500);
				const saves = room.savesSent() - savesWhileFollowing;
				return saves === 0 ? null : `the page sent ${saves} save(s) of the conversation`;
			});
			const conversation = String((await requestJson(`/api/persistent-agents/${rooms[roomName]}/status`)).body?.activeThread?.threadId ?? "");
			if (next) room.holdThreadRead(conversation);
			// Allowed, the command runs and the answer goes on to its end; else Stop ends it.
			if (tryAgain) await page.getByRole("button", { name: /^Run once/ }).first().click();
			else await page.locator(".stop-btn").click();
			if (next) {
				// Only a shared server keeps a waiting line, which this smoke's ordinary server doesn't: its next answer's start
				// is sent to the page in that server's shape for a line turn (room-socket.ts: the question keyed, its words and
				// files), once the page's read of the landing is out, then its end with no parts. The landing's merge with a
				// running next answer is checked on its own above (shownLanding).
				await waitUntil(() => room.threadReadsHeld() > 0, "the page reads the conversation for the landing", 15_000);
				const nextTurn = `next_${Date.now()}`;
				room.sendToPage({ type: "turn_reattach", turnId: nextTurn, conversationId: conversation, settled: false, startsAnswer: true, promptId: `${nextTurn}_key`, promptFiles: [], userText: NEXT_QUESTION, now: Date.now(), waiting: [] });
				room.sendToPage({ type: "turn_reattach_replay_done", turnId: nextTurn });
				await row(`${roomName}: the next answer starts before the landing is read, and shows its question`, async () => {
					await waitUntil(async () => (await shown(NEXT_QUESTION)) > 0, "the next question shows", 15_000);
					return null;
				});
				room.sendToPage({ type: "event", event: { type: "agent_end", messages: [] } });
				room.releaseThreadReads();
			}
			await waitForTurnSettled(requestJson, rooms[roomName], "the answer has ended");
			// An attempt the room was to try again is no answer: its words are not landed, as a live page drops them too.
			const landedSteps = retry ? STEP_COUNT - 1 : STEP_COUNT;
			await row(`${roomName}: once the answer has ended the landing shows, the line goes, and the page saves again`, async () => {
				// The first step's words, which the page following never held, are the landing's. Each step's words stay in
				// sight, and all its steps are one line.
				const turnCard = page.locator(".messages .wk-turn");
				await waitUntil(async () => {
					if ((await page.getByText(EARLIER_STEPS_LATER_SENTENCE).count()) > 0) return false;
					return (await shown("Step 1 begins.")) > 0;
				}, "the line goes and the landing shows", 15_000);
				const cards = await turnCard.count();
				if (cards !== 1) return `the answer's steps fold into ${cards} cards`;
				for (let step = 1; step <= landedSteps; step++) {
					const times = await shown(`Step ${step} begins.`);
					if (times !== 1) return `step ${step} shows ${times} times`;
				}
				if (tryAgain && (await shown(AFTER_STEPS)) !== 1) return `the answer's last words show ${await shown(AFTER_STEPS)} times`;
				if (next && (await shown(NEXT_QUESTION)) !== 1) return `the next question shows ${await shown(NEXT_QUESTION)} times`;
				if ((await page.locator(".stop-btn").count()) > 0) return "Stop still shows";
				await waitUntil(() => room.savesSent() > savesWhileFollowing, "the page saves the conversation it shows", 15_000);
				return null;
			});
			await row(`${roomName}: the conversation file holds each step once and no line about following it`, async () => {
				// The page's save once the landing shows is the write most able to double a step: the file is read after it.
				await waitUntil(() => room.savesSinceReady() > 0, "the page's save after the landing is in", 15_000);
				const items = await savedItems(rooms[roomName]);
				for (let step = 1; step <= landedSteps; step++) {
					const saved = items.filter((item) => item.kind === "assistant" && String(item.text ?? "").includes(`Step ${step} begins.`));
					if (saved.length !== 1) return `step ${step} is saved ${saved.length} times`;
				}
				if (next) {
					const asked = items.filter((item) => item.kind === "user" && String(item.text ?? "").includes(NEXT_QUESTION));
					if (asked.length !== 1) return `the next question is saved ${asked.length} times`;
				}
				const about = items.filter((item) => [SERVER_SENTENCE, ROOM_STILL_ANSWERING_SENTENCE, EARLIER_STEPS_LATER_SENTENCE, CONNECTION_LOST].some((words) => String(item.text ?? "").includes(words)));
				if (about.length) return `the file holds a line about it: ${JSON.stringify(about.map((item) => item.text))}`;
				const ran = fs.existsSync(path.join(stepsFolder, `ran-step-${STEP_COUNT}`));
				fs.rmSync(path.join(stepsFolder, `ran-step-${STEP_COUNT}`), { force: true });
				if (tryAgain) return ran ? null : "the allowed command did not run";
				return ran ? "the stopped command ran" : null;
			});
			await closeContext(page.context());
		};
		await followRows("Desktop Follow Room");
		await followRows("Shared Follow Room", { sharedServer: true });
		await followRows("Dropped Follow Room", { drop: true });
		await followRows("Retry Follow Room", { retry: true });
		await followRows("Next Follow Room", { next: true, sharedServer: true });
		await followRows("Try Again Follow Room", { tryAgain: true });
		await followRows("Stop Drop Follow Room", { stopAsItDrops: true });

		// A fresh open: the person leaves the room while it answers, the answer passes the limit, and they come back.
		const away = await enter("Away Room", { olderPage: true });
		await answerPastTheLimit(away, "Away question");
		await toRooms(away.page);
		release(5);
		const refusedBefore = away.received('"room_cooking"');
		await openCard(away.page, "Away Room");
		await waitUntil(() => away.received('"room_cooking"') > refusedBefore, "the server refuses the page that comes back");
		await row("Away Room: just opened while it answers, the notice says so and nothing offers Reconnect", async () => {
			await away.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).first().waitFor({ timeout: 5_000 }).catch(() => {});
			return stillAnsweringShown(away.page);
		});
		// Past one of the page's 5 s status reads, and the ladder's first retries.
		await away.page.waitForTimeout(7_000);
		await row("Away Room: a while later, still the notice and no Reconnect", () => stillAnsweringShown(away.page));
		await afterTheLanding(away, "Away Room");
		await closeContext(away.page.context());

		// A reconnect: the connection drops while the room answers past the limit.
		const drop = await enter("Drop Room", { olderPage: true });
		await answerPastTheLimit(drop, "Drop question");
		const dropRefusedBefore = drop.received('"room_cooking"');
		drop.drop();
		await waitUntil(() => drop.received('"room_cooking"') > dropRefusedBefore, "the server refuses the page's reconnect");
		await row("Drop Room: on the reconnect, the notice says the room still answers and nothing offers Reconnect", async () => {
			await drop.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).first().waitFor({ timeout: 5_000 }).catch(() => {});
			return stillAnsweringShown(drop.page);
		});
		await drop.page.waitForTimeout(7_000);
		await row("Drop Room: a while later, still the notice and no Reconnect", () => stillAnsweringShown(drop.page));
		await afterTheLanding(drop, "Drop Room");
		await closeContext(drop.page.context());

		// The server dies while the notice shows, and comes back: the turn died with it.
		const crash = await enter("Crash Room", { olderPage: true });
		await answerPastTheLimit(crash, "Crash question");
		const crashRefusedBefore = crash.received('"room_cooking"');
		crash.drop();
		await waitUntil(() => crash.received('"room_cooking"') > crashRefusedBefore, "the server refuses the page's reconnect");
		await crash.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).first().waitFor({ timeout: 10_000 });
		await waitUntil(async () => (await crash.page.locator(".messages .assistant-markdown").filter({ hasText: `Line ${PARTS}:` }).count()) > 0, "all the page received is on screen");
		const crashReadies = crash.readies();
		await killSmokeServer(server);
		cutOpenAnswer();
		await startServer();
		await row("Crash Room: back after the server died while the notice showed, the room opens again with the answer as far as the page had it", async () => {
			await waitUntil(() => crash.readies() > crashReadies, "the room's connection is ready again", 60_000);
			if ((await crash.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).count()) > 0) return "the notice stays";
			if ((await crash.page.locator(".messages .assistant-markdown").filter({ hasText: `Line ${PARTS}:` }).count()) === 0) return "the end of the answer the page showed is gone from the screen";
			// The server lost the answer's end with the turn: only the page's save brings it back, so the file holding it is that save,
			// whichever of the page's saves carried it.
			const crashAnswers = async () => (await savedItems(rooms["Crash Room"])).filter((item) => item.kind === "assistant" && String(item.text ?? "").includes("Line 1:"));
			await waitUntil(async () => (await crashAnswers()).some((item) => String(item.text).includes(`Line ${PARTS}:`)), "the page has saved the end of the answer it showed", 15_000);
			const answers = await crashAnswers();
			return answers.length === 1 ? null : `the answer is saved ${answers.length} times`;
		});
		await closeContext(crash.page.context());

		/**
		 * A page opens the room's conversation, the room leaves it before the page's connection is in, and another
		 * page's answer runs past the limit in the room's new conversation: the first page is refused on the old one.
		 */
		const onTheConversationLeft = async (roomName: string) => {
			const stale = await enter(roomName);
			// Something said in it: an empty conversation goes as the room is left.
			await stale.page.locator("textarea").first().fill("Hello there");
			await sendFromBox(stale.page);
			await stale.page.locator(".messages .assistant-markdown").filter({ hasText: "OK." }).first().waitFor({ timeout: 20_000 });
			await waitUntil(async () => (await stale.page.locator(".stop-btn").count()) === 0, "the short answer has ended");
			await toRooms(stale.page);
			// All rooms shows before the leave has ended: the room names its conversation once it has.
			let oldConversation = "";
			await waitUntil(async () => (oldConversation = String((await requestJson(`/api/persistent-agents/${rooms[roomName]}/status`)).body?.activeThread?.threadId ?? "")) !== "", "the room left names its conversation", 15_000);
			stale.holdSockets(true);
			await openCard(stale.page, roomName);
			// Its box shows before it has read which conversation the room is on: left sooner, it would open the new one.
			await waitUntil(() => stale.socketsHeld() > 0, "the page asks to connect to the conversation the room is still on", 15_000);
			const forgot = await (await askForget(`${baseUrl}/api/persistent-agents/${rooms[roomName]}/memento`, oldConversation))();
			assert(forgot.ok, `the room leaves its conversation, got ${forgot.status}`);
			const other = await enter(roomName);
			await answerPastTheLimit(other, `${roomName} question`);
			await toRooms(other.page);
			await closeContext(other.page.context());
			release(5);
			const refusedBefore = stale.received('"room_cooking"');
			stale.holdSockets(false);
			await waitUntil(() => stale.received('"room_cooking"') > refusedBefore, "the server refuses the page on the conversation the room left");
			await stale.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).first().waitFor({ timeout: 10_000 }).catch(() => {});
			const newConversation = String((await requestJson(`/api/persistent-agents/${rooms[roomName]}/status`)).body?.activeThread?.threadId ?? "");
			assert(newConversation && newConversation !== oldConversation, "the room is on a new conversation");
			return { stale, newConversation };
		};
		const boxText = (page: Page) => page.locator("textarea").first().inputValue();

		// It opens the room's own conversation once the answer lands, with what was typed while that opening read it.
		const staleRoom = await onTheConversationLeft("Stale Room");
		const stale = staleRoom.stale;
		await row("Stale Room: on the conversation the room left, the notice says the room still answers and nothing offers Reconnect", () => stillAnsweringShown(stale.page));
		const TYPED_WHILE_OPENING = "Typed while the room opens.";
		stale.holdThreadRead(staleRoom.newConversation);
		await afterTheLanding(stale, "Stale Room", async () => {
			await waitUntil(() => stale.threadReadsHeld() > 0, "the page reads the room's own conversation to open it");
			await stale.page.locator("textarea").first().fill(TYPED_WHILE_OPENING);
			stale.releaseThreadReads();
		});
		await row("Stale Room: what was typed while the room opened again stays in the box", async () => {
			const box = await boxText(stale.page);
			return box === TYPED_WHILE_OPENING ? null : `the box holds ${JSON.stringify(box)}`;
		});
		await closeContext(stale.page.context());

		// The person goes to another room while that opening reads: the other room stays, with what they typed in it.
		const movedRoom = await onTheConversationLeft("Moved Room");
		const moved = movedRoom.stale;
		moved.holdThreadRead(movedRoom.newConversation);
		modelDone();
		await waitForTurnSettled(requestJson, rooms["Moved Room"], "the room's answer has landed");
		await waitUntil(() => moved.threadReadsHeld() > 0, "the page reads the room's own conversation to open it");
		await toRooms(moved.page);
		await openCard(moved.page, "Drop Room");
		const TYPED_ELSEWHERE = "Typed in another room.";
		await moved.page.locator("textarea").first().fill(TYPED_ELSEWHERE);
		const movedReadsEnded = moved.threadReadsEnded(movedRoom.newConversation);
		moved.releaseThreadReads();
		await row("Moved Room: a room the person went to while it opened again stays open, with what they typed", async () => {
			// The held read has its answer, and the page has had two frames to act on it: the opening it ends goes no further.
			await waitUntil(() => moved.threadReadsEnded(movedRoom.newConversation) > movedReadsEnded, "the held read has ended");
			await moved.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			if ((await moved.page.locator(".topbar").filter({ hasText: "Moved Room" }).count()) > 0) return "the page went back to the room it left";
			if ((await moved.page.locator(".topbar").filter({ hasText: "Drop Room" }).count()) === 0) return "the room the person went to is not open";
			const box = await boxText(moved.page);
			return box === TYPED_ELSEWHERE ? null : `the box holds ${JSON.stringify(box)}`;
		});
		await closeContext(moved.page.context());

		// Another window forgets the chat while this page still reads it to open the room: the room opens on the chat it has now.
		const closed = await enter("Closed Room");
		await closed.page.locator("textarea").first().fill("Hello there");
		await sendFromBox(closed.page);
		await closed.page.locator(".messages .assistant-markdown").filter({ hasText: "OK." }).first().waitFor({ timeout: 20_000 });
		await waitUntil(async () => (await closed.page.locator(".stop-btn").count()) === 0, "the short answer has ended");
		await toRooms(closed.page);
		let closedConversation = "";
		await waitUntil(async () => (closedConversation = String((await requestJson(`/api/persistent-agents/${rooms["Closed Room"]}/status`)).body?.activeThread?.threadId ?? "")) !== "", "the room left names its conversation", 15_000);
		closed.holdThreadRead(closedConversation);
		const closedReadies = closed.readies();
		await openCard(closed.page, "Closed Room");
		await waitUntil(() => closed.threadReadsHeld() > 0, "the page reads the conversation to open the room");
		const closedByOther = await (await askForget(`${baseUrl}/api/persistent-agents/${rooms["Closed Room"]}/memento`, closedConversation))();
		assert(closedByOther.ok, `another window forgets the conversation, got ${closedByOther.status}`);
		closed.releaseThreadReads();
		await row("Closed Room: a room whose chat another window forgot while it opened opens on its new one, with no sentence about it", async () => {
			await waitUntil(() => closed.readies() > closedReadies, "the room is open and connected", 30_000);
			if ((await closed.page.locator(".topbar").filter({ hasText: "Closed Room" }).count()) === 0) return "the room is not open";
			if ((await closed.page.getByText("non-resumable").count()) > 0) return "the page shows the server's sentence";
			return (await closed.page.locator(".messages").getByText("Hello there").count()) === 0 ? null : "the forgotten chat still shows";
		});
		await closeContext(closed.page.context());

		// On a shared server another page forgets the conversation once its answer lands, before this page's next status
		// read: what was typed in it goes with it, as on the page that pressed Forget, and the room opens on its new one.
		const forget = await enter("Forget Room", { sharedServer: true, olderPage: true });
		await answerPastTheLimit(forget, "Forget question");
		const forgetRefusedBefore = forget.received('"room_cooking"');
		forget.drop();
		await waitUntil(() => forget.received('"room_cooking"') > forgetRefusedBefore, "the server refuses the page's reconnect");
		await forget.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).first().waitFor({ timeout: 10_000 });
		await forget.page.locator("textarea").first().fill("Typed in the conversation another page forgets.");
		forget.holdRoomList(true);
		const forgetReadies = forget.readies();
		modelDone();
		await waitForTurnSettled(requestJson, rooms["Forget Room"], "the room's answer has landed");
		const forgottenConversation = String((await requestJson(`/api/persistent-agents/${rooms["Forget Room"]}/status`)).body?.activeThread?.threadId ?? "");
		const forgotByOther = await (await askForget(`${baseUrl}/api/persistent-agents/${rooms["Forget Room"]}/memento`, forgottenConversation))();
		assert(forgotByOther.ok, `another page forgets the conversation, got ${forgotByOther.status}`);
		forget.holdRoomList(false);
		await row("Forget Room: on a shared server, the conversation another page forgot opens on the new one with an empty box", async () => {
			await waitUntil(() => forget.readies() > forgetReadies, "the room's connection is ready again", 30_000);
			if ((await forget.page.getByText(ROOM_STILL_ANSWERING_SENTENCE).count()) > 0) return "the notice stays";
			const box = await boxText(forget.page);
			return box === "" ? null : `the box holds ${JSON.stringify(box)}`;
		});
		await closeContext(forget.page.context());
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`room-still-answering ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("room-still-answering ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (endpoint as any).closeAllConnections?.(); } catch {}
	try { endpoint.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
