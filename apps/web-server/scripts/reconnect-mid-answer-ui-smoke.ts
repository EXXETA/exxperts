// A room's connection lost and back while an answer runs, in the browser
// against a real spawned server on this computer and a stand-in model whose
// answer the smoke lets go part by part. What a person sees is pinned as it is
// today, so a rework of how the page holds its connection, its turn and its
// chat cannot change it unseen:
//
// RC1 the connection drops while the room answers: the box says it waits for
//     the connection, the answer so far stays, and words typed meanwhile stay
//     in the box
// RC2 back by itself while the answer still runs: the part written while away
//     shows, the message and each part once, the catching up ends (no
//     "Reconnecting…", the box's hint says the room answers), and the words
//     typed while away are still in the box
// RC3 let go, the answer ends once; the words typed while away go when sent and
//     are answered; after a reload the conversation holds each message and
//     each part of the answer once
// RC4 the server stops while the room answers and starts again: back by itself,
//     the words typed while it was gone are in the box, the message and the
//     part of the answer shown before show once, and the room answers the
//     words when they are sent
// RC5 the line saying the stop cut the answer shows once, is stored once, and
//     shows once after a reload, though the page drew its own copy of it while
//     the server was gone and the server took a save of that copy once the
//     page was back by itself (the server starts again only once the page
//     shows its copy; a reload before the page is back, as in
//     server-stop-page-open-smoke.ts, never has one)
// RC6 the words sent after the restart reach the model with the note that its
//     answer was cut in front of them, the note holding the words it had written
// RC7 an answer fails after its first words, Try again asks the model again,
//     and the server stops before that answer writes anything: the words sent
//     after the restart reach the model with no note quoting the failed
//     attempt's words as the cut answer
// RC8 that stop's line shows once and is stored once, though the page drew
//     its own copy and the server took a save of it
// RC9 the same Try again meets an error the runtime asks again after a wait,
//     the page comes back while it waits, and the server stops before any
//     words: the room was watched, so only the page's own line says the cut,
//     right under the failed attempt's words. The words sent after the
//     restart reach the model with no note quoting those words
//
// The reconnect's own ladder, replays that come slow, twice or cut, and a room
// another window takes: chat-reconnect-smoke.ts; a server killed mid-answer:
// reconnect-tail-smoke.ts; a careful stop: server-stop-page-open-smoke.ts.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
//
// Run: npm run smokes -- --exact reconnect-mid-answer-ui-smoke.ts
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Page, type WebSocketRoute } from "playwright";
import { ANSWER_CUT_OFF_CLOSE, ANSWER_CUT_OFF_OPEN } from "../src/cut-answer-note.js";
import { ROOM_STATE_HEADING } from "../src/room-state-message.js";
import { isServerItemId } from "../src/thread-items-by-id.js";
import { STOP_CUT_ANSWER_FIRST, STOP_CUT_ANSWER_SENTENCE } from "../src/turn-ended-by.js";
import { useScratchHome } from "./size-limit-setup.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { closeBrowser } from "./smoke-close-context.js";

const waitUntil = waitEvery(100, 30_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("reconnect mid answer ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-reconnect-mid-answer-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(home);

const MODEL = { provider: "openai-compatible", model: "room-model" };
const DROP = "Drop Room";
const RESTART = "Restart Room";
const AGAIN = "Again Room";
const RETRY = "Retry Room";

// A room's newest message holding `HOLD:<tag>` is answered with its first part at once; each letGo of the tag writes
// the next part, and the last one ends the answer. One holding `FAILONCE:<tag>` is answered with its first part and then
// an error the first time, and held with no words after that (a Try again). `RETRYCUT:<tag>` is the same, but for an
// error the runtime asks again after a wait the second time. Any other message is answered "Done." at once.
const partsOf = (tag: string) => [`${tag.toUpperCase()}-ONE is the first part.`, `${tag.toUpperCase()}-TWO came while away.`, `${tag.toUpperCase()}-THREE ends it.`];
const held = new Map<string, { res: http.ServerResponse; next: number }>();
/** How often each `FAILONCE` tag was asked, and the answers held with no words. */
const failOnceAsks = new Map<string, number>();
const silent: http.ServerResponse[] = [];
/** Every request of a room to the model, as sent. */
const roomAsks: string[] = [];
const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const base = { id: "cmpl_reconnect_mid", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
const say = (res: http.ServerResponse, text: string) => res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }));
const end = (res: http.ServerResponse) => {
	res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 8, total_tokens: 158 } }));
	res.end("data: [DONE]\n\n");
};
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) return void res.writeHead(404).end();
		const parsed = JSON.parse(body || "{}");
		const messages: { role?: string; content?: unknown }[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		// Only the room's own requests carry its tools; a title or a summary is answered in words and never held.
		const forRoom = (parsed.tools ?? []).length > 0;
		if (forRoom) roomAsks.push(body);
		// The person's newest message, past the room's state the app puts after it: an answer cut short leaves no reply to it.
		const newest = messages.filter((message) => message?.role === "user").map((message) => JSON.stringify(message?.content ?? "")).filter((words) => !words.includes(ROOM_STATE_HEADING)).at(-1) ?? "";
		const tag = forRoom ? /HOLD:([a-z0-9]+)/.exec(newest)?.[1] : undefined;
		const failing = forRoom ? /(FAILONCE|RETRYCUT):([a-z0-9]+)/.exec(newest) : null;
		const failOnce = failing?.[2];
		const asked = failOnce ? (failOnceAsks.get(failOnce) ?? 0) + 1 : 0;
		if (failOnce) failOnceAsks.set(failOnce, asked);
		if (failing?.[1] === "RETRYCUT" && asked === 2) return void res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Service unavailable", type: "server_error" } }));
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		if (failOnce) {
			if (asked > 1) return void silent.push(res);
			say(res, `${partsOf(failOnce)[0]} `);
			// The error comes once the page has drawn the words, so its line goes under them, the newest, with Try again.
			setTimeout(() => {
				res.write(sse({ error: { message: "the request is odd", type: "invalid_request_error" } }));
				res.end();
			}, 1500);
			return;
		}
		if (!tag) {
			say(res, "Done.");
			end(res);
			return;
		}
		say(res, `${partsOf(tag)[0]} `);
		held.set(tag, { res, next: 1 });
	});
});
/** Writes the tag's next part; the last part ends its answer. */
const letGo = (tag: string) => {
	const answer = held.get(tag);
	if (!answer || answer.res.destroyed) return void held.delete(tag);
	const parts = partsOf(tag);
	say(answer.res, `${parts[answer.next]} `);
	answer.next += 1;
	if (answer.next < parts.length) return;
	held.delete(tag);
	end(answer.res);
};

/** A row's outcome: null when it holds, else what went wrong. */
type RowResult = string | null;
const failures: string[] = [];
const outcome = async (run: () => Promise<RowResult>): Promise<RowResult> => {
	try {
		return await run();
	} catch (error) {
		return error instanceof Error ? error.message.split("\n").slice(0, 4).join(" / ") : String(error);
	}
};
async function row(id: string, name: string, run: () => Promise<RowResult>): Promise<void> {
	const failed = await outcome(run);
	if (failed === null) console.log(`  ok  ${id} ${name}`);
	else {
		console.log(`  FAIL  ${id} ${name}: ${failed}`);
		failures.push(id);
	}
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: MODEL.model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-reconnect-mid-answer" } });
	// The first try after a lost answer comes at once: a retry of the model call would hold a row for its wait.
	write(path.join(agentDir, "settings.json"), { retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } } });
	write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: "Room Model" }], maintenanceModel: MODEL.model });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
	const { writeRoomModels } = await import("../src/room-models.js");
	const ids: Record<string, string> = {};
	for (const displayName of [DROP, RESTART, AGAIN, RETRY]) {
		ids[displayName] = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		writeRoomModels(ids[displayName]!, { conversation: MODEL });
	}

	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	// Started again on the same home and port by RC4, RC7 and RC9, as a restart of the app would.
	const startServer = async () => {
		server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: "warn", PORT: String(port) }) as NodeJS.ProcessEnv });
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	};
	await startServer();
	const requestJson = async (pathname: string) => {
		const response = await authedFetch(`${baseUrl}${pathname}`);
		return { status: response.status, body: await response.json().catch(() => null) };
	};

	const browser = await chromium.launch();
	rows: try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page: Page = await context.newPage();
		// The page's live connections run through here: `drop` closes them, and while `down` a new one is closed at once.
		let down = false;
		const live: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
		await page.routeWebSocket(/\/ws\?/, (ws) => {
			if (down) return void ws.close({ code: 4000, reason: "down" }).catch(() => {});
			const upstream = ws.connectToServer();
			live.push({ page: ws, server: upstream });
			ws.onMessage((message) => upstream.send(message));
			upstream.onMessage((message) => { try { ws.send(message); } catch {} });
			upstream.onClose((code, reason) => void ws.close({ code, reason }).catch(() => {}));
			ws.onClose(() => void upstream.close().catch(() => {}));
		});
		const drop = () => {
			down = true;
			for (const pair of live.splice(0)) {
				void pair.page.close({ code: 4000, reason: "dropped" }).catch(() => {});
				void pair.server.close().catch(() => {});
			}
		};
		await openAppHome(page, baseUrl);

		const room = ".workbench:not(.room-frame)";
		// A room being left stays in the page, undisplayed: only what is drawn counts.
		const box = page.locator(`${room} .composer textarea`).filter({ visible: true });
		const hint = () => box.getAttribute("placeholder");
		const reconnecting = page.locator(".connection-banner, .turn-status-line");
		/** The room is without its connection: Send says so at once, the line over the box only once it lasts. */
		const waits = async () => (await page.locator(`${room} button[title="Waiting for the connection"]`).filter({ visible: true }).count()) === 1;
		const enter = async (name: string) => {
			await page.locator("aside.rooms-sidebar a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${name}$`) }) }).click();
			await waitUntil(async () => new URL(page.url()).hash === `#/room/${ids[name]}` && (await page.locator(".room-frame").filter({ visible: true }).count()) === 0 && (await box.count()) === 1, `${name} is open`);
		};
		/** What the open room's chat shows, as drawn. */
		const chat = () => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${room} .messages`)})].filter((el) => el.getClientRects().length > 0).map((el) => el.innerText).join("\\n")`) as Promise<string>;
		const times = (text: string, part: string) => text.split(part).length - 1;
		/** How often each of these shows in the chat, or null when each shows once. */
		const onceEach = async (parts: string[]): Promise<RowResult> => {
			const shown = await chat();
			const counts = parts.map((part) => times(shown, part));
			return counts.every((count) => count === 1) ? null : `${parts.map((part, i) => `${JSON.stringify(part.slice(0, 24))} ${counts[i]}×`).join(", ")} in ${JSON.stringify(shown)}`;
		};
		const send = async (words: string) => {
			await box.fill(words);
			await sendFromBox(page);
			await waitUntil(async () => times(await chat(), words) === 1, `"${words}" shows in the chat`);
		};
		const answering = (words: string | null) => words !== null && words.startsWith("Add something…");

		// --- The connection drops while the room answers, and comes back by itself.
		const ASKS = "Tell me about the river. HOLD:river";
		const TYPED = "Words typed while the connection was down.";
		const [one, two, three] = partsOf("river");
		await enter(DROP);
		await send(ASKS);
		await waitUntil(async () => (await chat()).includes(one!), "the answer has begun");
		drop();
		await row("RC1", "the connection drops while the room answers: the box waits for the connection, the answer so far stays, and words typed meanwhile stay", async () => {
			await waitUntil(waits, "Send waits for the connection");
			await box.fill(TYPED);
			// The answer goes on at the model while the page is away.
			letGo("river");
			const shown = await chat();
			if (times(shown, one!) !== 1 || times(shown, ASKS) !== 1) return `the message and the answer so far show ${times(shown, ASKS)} and ${times(shown, one!)} times`;
			return (await box.inputValue()) === TYPED ? null : `the box holds ${JSON.stringify(await box.inputValue())}`;
		});
		down = false;
		await row("RC2", "back by itself while the answer runs: what came while away shows, each part and the message once, the catching up ends, and the words typed while away stay", async () => {
			await waitUntil(async () => (await chat()).includes(two!) && answering(await hint()) && (await reconnecting.count()) === 0, "the room is back, caught up, the answer still running").catch(async (error) => {
				throw new Error(`${error.message}: hint ${JSON.stringify(await hint())}, reconnecting ${await reconnecting.count()}, chat ${JSON.stringify(await chat())}`);
			});
			const twice = await onceEach([ASKS, one!, two!]);
			if (twice) return twice;
			if (!held.has("river")) return "the answer is no longer running";
			return (await box.inputValue()) === TYPED ? null : `the box holds ${JSON.stringify(await box.inputValue())}`;
		});
		await row("RC3", "let go, the answer ends once; the words typed while away go and are answered; after a reload each message and part shows once", async () => {
			letGo("river");
			await waitUntil(async () => (await chat()).includes(three!) && !answering(await hint()), "the answer ends");
			await waitForTurnSettled(requestJson, ids[DROP]!, "the river answer settles");
			const ended = await onceEach([ASKS, one!, two!, three!]);
			if (ended) return ended;
			await sendFromBox(page);
			await waitUntil(async () => times(await chat(), TYPED) === 1 && (await chat()).includes("Done."), "the words typed while away are answered");
			await waitForTurnSettled(requestJson, ids[DROP]!, "the answer to the typed words settles");
			await page.reload();
			await waitUntil(async () => (await box.count()) === 1 && (await chat()).includes("Done."), "the room is back after the reload");
			return onceEach([ASKS, one!, two!, three!, TYPED, "Done."]);
		});

		// --- The server stops while the room answers, and starts again.
		const RESTART_ASKS = "Tell me about the lake. HOLD:lake";
		const RESTART_TYPED = "Words typed while the server was gone.";
		const [lakeOne] = partsOf("lake");
		// The line saying the stop cut the answer, by its first sentence, in whichever form it takes (a line of the page's,
		// the server's failure line, folded once something follows it, or the answer's last line): each item showing it counts once.
		const shown = () => page.evaluate(`(() => {
			const sentence = ${JSON.stringify(STOP_CUT_ANSWER_FIRST)};
			const rows = [...document.querySelectorAll(${JSON.stringify(`${room} .messages .bubble-row, ${room} .messages .system-line, ${room} .messages .failure-line`)})];
			const showing = rows.filter((row) => row.innerText.replace(/\\s+/g, " ").includes(sentence));
			return showing.filter((row) => !showing.some((other) => other !== row && other.contains(row))).length;
		})()`) as Promise<number>;
		// The page's saves the server took that hold its own copy of the line, under an id of its own, by room.
		const copiesSaved = new Map<string, number>();
		page.on("response", (response) => {
			const request = response.request();
			const name = [RESTART, AGAIN, RETRY].find((one) => request.url().includes(`/api/persistent-agents/${ids[one]}/threads/`));
			if (!name || request.method() !== "PUT" || !response.ok()) return;
			const items: { kind?: string; id?: string; text?: string }[] = JSON.parse(request.postData() ?? "{}")?.items ?? [];
			if (items.some((item) => item.kind === "system" && item.text === STOP_CUT_ANSWER_SENTENCE && !isServerItemId(String(item.id ?? "")))) copiesSaved.set(name, (copiesSaved.get(name) ?? 0) + 1);
		});
		/** How often the room's conversation, as stored, holds the line, in either form. */
		const linesStored = async (name: string) => {
			const conversation = String((await requestJson(`/api/persistent-agents/${ids[name]}/status`)).body?.activeThread?.threadId ?? "");
			const stored: { kind?: string; text?: string }[] = (await requestJson(`/api/persistent-agents/${ids[name]}/threads/${conversation}`)).body?.thread?.items ?? [];
			return stored.filter((item) => (item.kind === "system" && item.text === STOP_CUT_ANSWER_SENTENCE) || (item.kind === "assistant" && String(item.text ?? "").trimEnd().endsWith(`_${STOP_CUT_ANSWER_SENTENCE}_`))).length;
		};
		/** The person's message holding `words` in the model's last request to hold them, as one text, or null. */
		const askedWith = (words: string): string | null => {
			for (const body of [...roomAsks].reverse()) {
				const messages: { role?: string; content?: unknown }[] = JSON.parse(body).messages ?? [];
				const texts = messages.filter((message) => message.role === "user").map((message) => typeof message.content === "string" ? message.content : Array.isArray(message.content) ? message.content.map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : "")).join("") : "");
				const found = texts.find((text) => text.includes(words));
				if (found !== undefined) return found;
			}
			return null;
		};
		/** The note in front of the person's words, as the model reads it, or null when there is none. */
		const noteBefore = (message: string, words: string): string | null => {
			const open = message.indexOf(ANSWER_CUT_OFF_OPEN);
			const close = message.indexOf(ANSWER_CUT_OFF_CLOSE, open);
			return open >= 0 && close > open && close < message.indexOf(words) ? message.slice(open, close + ANSWER_CUT_OFF_CLOSE.length) : null;
		};
		await enter(RESTART);
		await send(RESTART_ASKS);
		await waitUntil(async () => (await chat()).includes(lakeOne!), "the lake answer has begun");
		await stopSmokeServer(server);
		held.delete("lake");
		await waitUntil(waits, "Send waits for the connection");
		await box.fill(RESTART_TYPED);
		// The server starts again only once the page shows its own line, a line of its own under the answer.
		const ownLine = page.locator(`${room} .messages .system-line`).filter({ hasText: STOP_CUT_ANSWER_FIRST });
		const drewItsOwn = await waitUntil(async () => (await ownLine.count()) === 1 && (await shown()) === 1, "the page shows its own line while the server is gone", 10_000).then(() => true, () => false);
		await startServer();
		await row("RC4", "the server stops mid-answer and starts again: back by itself, the words typed meanwhile in the box, the message and the part shown before once, and the words answered when sent", async () => {
			await waitUntil(async () => (await hint()) === `Ask ${RESTART}…`, "the room is back, its answer ended").catch(async (error) => {
				throw new Error(`${error.message}: hint ${JSON.stringify(await hint())}, chat ${JSON.stringify(await chat())}`);
			});
			const kept = await box.inputValue();
			if (kept !== RESTART_TYPED) return `the box holds ${JSON.stringify(kept)}`;
			const twice = await onceEach([RESTART_ASKS, lakeOne!]);
			if (twice) return twice;
			await sendFromBox(page);
			await waitUntil(async () => times(await chat(), RESTART_TYPED) === 1 && (await chat()).includes("Done."), "the words typed while the server was gone are answered");
			return onceEach([RESTART_ASKS, lakeOne!, RESTART_TYPED]);
		});
		if (process.platform === "win32") {
			console.log("  skipped RC5 to RC9: needs macOS or Linux, where the check can stop its server; on Windows it can only kill it, and a killed one says nothing of its stop");
			break rows;
		}
		await row("RC5", "the line saying the stop cut the answer shows once, is stored once, and shows once after a reload, though the page saved its own copy", async () => {
			// Without the page's own copy, drawn and then saved, the row would have nothing to show twice.
			if (!drewItsOwn) return "the page drew no line of its own while the server was gone";
			if (!copiesSaved.get(RESTART)) return "the server took no save of the page's copy of the line under its own id";
			await waitUntil(async () => (await shown()) > 0, "the line shows", 5_000).catch(() => {});
			const count = await shown();
			if (count !== 1) return `it shows ${count} times`;
			const lines = await linesStored(RESTART);
			if (lines !== 1) return `the conversation holds it ${lines} times`;
			await page.reload();
			await waitUntil(async () => (await box.count()) === 1 && (await chat()).includes(RESTART_TYPED) && (await shown()) > 0, "the room is back after the reload");
			const kept = await shown();
			return kept === 1 ? null : `it shows ${kept} times after a reload`;
		});
		await row("RC6", "the words sent after the restart reach the model with the note that its answer was cut in front of them, holding its words", async () => {
			const asked = askedWith(RESTART_TYPED);
			if (asked === null) return "the model was never asked the words typed while the server was gone";
			const note = noteBefore(asked, RESTART_TYPED);
			if (note === null) return `the model was asked them with no note in front that its answer was cut: ${JSON.stringify(asked.slice(0, 400))}`;
			return note.includes(lakeOne!) ? null : `the note does not hold the words the answer had written: ${JSON.stringify(note)}`;
		});

		// --- An answer fails after its first words; Try again asks again, and the server stops before that answer writes any.
		const AGAIN_ASKS = "Tell me about the hill. FAILONCE:hill";
		const AGAIN_TYPED = "Words sent after the second try was cut.";
		const [hillOne] = partsOf("hill");
		const tryAgain = page.locator(`${room} .messages`).filter({ visible: true }).getByRole("button", { name: "Try again", exact: true });
		await enter(AGAIN);
		await send(AGAIN_ASKS);
		// What the rows stand on: the failed words shown, Try again pressed and the model asked again, the page's own line drawn.
		const ready: string[] = [];
		await waitUntil(async () => (await chat()).includes(hillOne!) && (await tryAgain.count()) > 0, "the answer fails after its first words, with Try again").then(async () => {
			await tryAgain.last().click();
			await waitUntil(async () => failOnceAsks.get("hill") === 2 && answering(await hint()), "Try again asks the model again");
		}).catch(async (error: Error) => void ready.push(`${error.message}: asked ${failOnceAsks.get("hill") ?? 0} times, chat ${JSON.stringify(await chat())}`));
		await stopSmokeServer(server);
		for (const res of silent.splice(0)) if (!res.destroyed) res.destroy();
		await waitUntil(waits, "Send waits for the connection").catch((error: Error) => void ready.push(error.message));
		await waitUntil(async () => (await ownLine.count()) === 1, "the page shows its own line while the server is gone", 10_000).catch(() => void ready.push("the page drew no line of its own while the server was gone"));
		await startServer();
		await waitUntil(async () => (await hint()) === `Ask ${AGAIN}…`, "the room is back").catch(async (error: Error) => void ready.push(`${error.message}: hint ${JSON.stringify(await hint())}`));
		await send(AGAIN_TYPED).catch((error: Error) => void ready.push(error.message));
		await waitUntil(async () => (await chat()).includes("Done.") && !answering(await hint()), "the words sent after the restart are answered").catch((error: Error) => void ready.push(error.message));
		await row("RC7", "an answer fails after its first words, its Try again is cut before any: the next words reach the model with no note quoting the failed attempt's words", async () => {
			if (ready.length) return ready.join("; ");
			const asked = askedWith(AGAIN_TYPED);
			if (asked === null) return "the model was never asked the words sent after the restart";
			const note = noteBefore(asked, AGAIN_TYPED);
			return note?.includes(hillOne!) ? `the model was told the failed attempt's words as the answer the stop cut: ${JSON.stringify(note)}` : null;
		});
		await row("RC8", "that stop's line shows once and is stored once, though the server took a save of the page's own copy", async () => {
			if (ready.length) return ready.join("; ");
			if (!copiesSaved.get(AGAIN)) return "the server took no save of the page's copy of the line under its own id";
			await waitForTurnSettled(requestJson, ids[AGAIN]!, "the answer to the words sent after the restart settles");
			const count = await shown();
			if (count !== 1) return `it shows ${count} times`;
			const lines = await linesStored(AGAIN);
			return lines === 1 ? null : `the conversation holds it ${lines} times`;
		});

		// --- The same Try again meets an error asked again after a wait; the page comes back while it waits; the server stops.
		const RETRY_ASKS = "Tell me about the cave. RETRYCUT:cave";
		const RETRY_TYPED = "Words sent after the retry was cut.";
		const [caveOne] = partsOf("cave");
		await enter(RETRY);
		await send(RETRY_ASKS);
		// What the row stands on: the failed words shown, Try again pressed, its error asked again, the page back while that
		// runs, its own line drawn, and no line of the server's stored for the cut.
		const reached: string[] = [];
		await waitUntil(async () => (await chat()).includes(caveOne!) && (await tryAgain.count()) > 0, "the answer fails after its first words, with Try again").then(async () => {
			await tryAgain.last().click();
			await waitUntil(async () => failOnceAsks.get("cave") === 3, "the runtime asks again after the wait");
			drop();
			await waitUntil(waits, "the page has lost its connection");
			down = false;
			await waitUntil(async () => answering(await hint()) && !(await waits()) && (await reconnecting.count()) === 0, "the page is back while the retry runs");
		}).catch(async (error: Error) => void reached.push(`${error.message}: asked ${failOnceAsks.get("cave") ?? 0} times, hint ${JSON.stringify(await hint())}, chat ${JSON.stringify(await chat())}`));
		await stopSmokeServer(server);
		for (const res of silent.splice(0)) if (!res.destroyed) res.destroy();
		await waitUntil(waits, "Send waits for the connection").catch((error: Error) => void reached.push(error.message));
		await waitUntil(async () => (await ownLine.count()) === 1, "the page shows its own line while the server is gone", 10_000).catch(() => void reached.push("the page drew no line of its own while the server was gone"));
		await startServer();
		await waitUntil(async () => (await hint()) === `Ask ${RETRY}…`, "the room is back").catch(async (error: Error) => void reached.push(`${error.message}: hint ${JSON.stringify(await hint())}`));
		await waitUntil(async () => (copiesSaved.get(RETRY) ?? 0) > 0, "the server takes a save of the page's line", 10_000).catch((error: Error) => void reached.push(error.message));
		{
			const conversation = String((await requestJson(`/api/persistent-agents/${ids[RETRY]}/status`)).body?.activeThread?.threadId ?? "");
			const stored: { kind?: string; id?: string; text?: string }[] = (await requestJson(`/api/persistent-agents/${ids[RETRY]}/threads/${conversation}`)).body?.thread?.items ?? [];
			const lines = stored.filter((item) => item.kind === "system" && item.text === STOP_CUT_ANSWER_SENTENCE);
			const last = stored.filter((item) => item.kind !== "system").at(-1);
			if (lines.length !== 1 || isServerItemId(String(lines[0]!.id ?? "")) || last?.kind !== "assistant" || !String(last.text ?? "").includes(caveOne!)) reached.push(`the stored conversation is not the page's line alone under the failed words: ${JSON.stringify(stored.map((item) => [item.kind, item.id, String(item.text ?? "").slice(0, 40)]))}`);
		}
		await send(RETRY_TYPED).catch((error: Error) => void reached.push(error.message));
		await waitUntil(async () => (await chat()).includes("Done.") && !answering(await hint()), "the words sent after the restart are answered").catch((error: Error) => void reached.push(error.message));
		await row("RC9", "a Try again asked again after a wait, the page back meanwhile, cut before any words: the next words reach the model with no note quoting the failed attempt's words", async () => {
			if (reached.length) return reached.join("; ");
			const asked = askedWith(RETRY_TYPED);
			if (asked === null) return "the model was never asked the words sent after the restart";
			const note = noteBefore(asked, RETRY_TYPED);
			return note?.includes(caveOne!) ? `the model was told the failed attempt's words as the answer the stop cut: ${JSON.stringify(note)}` : null;
		});
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`reconnect mid answer ui smoke: ${failures.length} row(s) failed: ${failures.join(", ")}`);
	console.log("reconnect mid answer ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	console.error(error instanceof Error ? error.stack || error.message : error);
	process.exitCode = 1;
} finally {
	for (const answer of held.values()) if (!answer.res.destroyed) end(answer.res);
	held.clear();
	for (const res of silent.splice(0)) if (!res.destroyed) res.destroy();
	try { gateway.closeAllConnections(); } catch {}
	try { gateway.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
