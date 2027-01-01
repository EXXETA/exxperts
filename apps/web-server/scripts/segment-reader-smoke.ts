// The chat's earlier messages on a home a later release wrote (room-segments.ts),
// written through the fixture writer (smoke-segments.ts):
//
// - the earlier route answers the newest closed segment first, then each older
//   one, and skips and counts one that can't be read;
// - a paired phone reads it as it reads the chat; with the shared-server switch
//   on, it refuses;
// - in the browser, at desktop and phone width, the chat shows every message
//   once, in chat order, the oldest part only once the reader scrolls to the
//   top; a part that can't be read leaves the rest showing, and so does one
//   the page can't draw, with the chat still working; a reply asked before
//   the reader left the chat and opened it again skips no part;
// - after a save from the page, the live conversation holds no closed
//   segment's item.
//
// The browser rows run against a spawned server with one synthetic
// OpenAI-compatible model.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Request } from "playwright";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer } from "./smoke-server-process.js";
import { closeBrowser } from "./smoke-close-context.js";
import { sendFromBox } from "./smoke-wait.js";
import { type SegmentTurn, writeSegmentedConversation } from "./smoke-segments.js";
import { allRoomsLink } from "./smoke-open-app.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-segment-reader-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const cwd = path.join(tempRoot, "cwd");
for (const dir of [agentsRoot, agentDir, appRoot, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(appRoot, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(appRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });

const agents = await import("../src/persistent-agents.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
await import("../src/room-runtime-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
const earlier = async (roomId: string, threadId: string, before?: number) => {
	const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${roomId}/threads/${threadId}/earlier${before === undefined ? "" : `?before=${before}`}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
};
const idsOf = (items: readonly { id?: unknown }[]) => JSON.stringify(items.map((item) => String(item.id)));

/** Turns numbered across the whole chat, so the order on screen can be read off the numbers. */
let numbered = 0;
const turns = (count: number): SegmentTurn[] => Array.from({ length: count }, () => {
	numbered += 1;
	const n = String(numbered).padStart(3, "0");
	return { user: `Message m${n} about the plan.`, answer: `Answer for m${n}: the plan holds, with enough words to take a line or two on the screen at any width.` };
});

// A chat of three parts: two closed segments and the live one.
const chatRoom = newRoom("Segment Room");
const chatThread = "c_segments_0001";
const chatTurns = [turns(10), turns(10), turns(3)] as const;
const chat = await writeSegmentedConversation({ agentId: chatRoom, threadId: chatThread, cwd, segments: [chatTurns[0], chatTurns[1]], live: chatTurns[2] });
const chatOrder = chatTurns.flat().map((turn) => /m\d{3}/.exec(turn.user)![0]);

// Three closed parts, the middle one unreadable.
const brokenRoom = newRoom("Broken Room");
const brokenThread = "c_broken_0001";
const brokenTurns = [turns(4), turns(4), turns(4), turns(2)] as const;
const broken = await writeSegmentedConversation({ agentId: brokenRoom, threadId: brokenThread, cwd, segments: [brokenTurns[0], brokenTurns[1], brokenTurns[2]], live: brokenTurns[3] });
fs.writeFileSync(broken.segmentFiles[1]!, "{ not json");
const brokenFirst = /m\d{3}/.exec(brokenTurns[0][0]!.user)![0];
// What the middle part showed: the part before's kept tail and its own turns, but its own kept tail, which the next part shows.
const brokenLost = [brokenTurns[0].at(-1)!, ...brokenTurns[1].slice(0, -1)].map((turn) => /m\d{3}/.exec(turn.user)![0]);

// Five closed parts under a live part long enough that, opened at the bottom, the page asks for nothing earlier.
const reopenRoom = newRoom("Reopen Room");
const reopenThread = "c_reopen_0001";
const reopenTurns = [turns(3), turns(3), turns(3), turns(3), turns(3), turns(24)] as const;
await writeSegmentedConversation({ agentId: reopenRoom, threadId: reopenThread, cwd, segments: reopenTurns.slice(0, 5), live: reopenTurns[5] });
const reopenOrder = reopenTurns.flat().map((turn) => /m\d{3}/.exec(turn.user)![0]);

await row("the earlier route answers the newest closed part first, then each older one", async () => {
	const newest = await earlier(chatRoom, chatThread);
	assert(newest.status === 200 && newest.body?.segment?.seq === 2 && newest.body.more === true, `the newest part first, with more to come, got ${newest.status} ${JSON.stringify(newest.body).slice(0, 200)}`);
	assert(idsOf(newest.body.segment.items) === idsOf(chat.closed[1]!), "its items, as they were closed");
	const older = await earlier(chatRoom, chatThread, 2);
	assert(older.body?.segment?.seq === 1 && older.body.more === false && idsOf(older.body.segment.items) === idsOf(chat.closed[0]!), `then the older part, the last, got ${JSON.stringify(older.body).slice(0, 200)}`);
	const none = await earlier(chatRoom, chatThread, 1);
	assert(none.status === 200 && none.body?.segment === null && none.body.more === false, `nothing before the first, got ${JSON.stringify(none.body)}`);
	const live = await app.inject({ method: "GET", url: `/api/persistent-agents/${chatRoom}/threads/${chatThread}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
	assert(idsOf(JSON.parse(live.body).thread.items) === idsOf(chat.live), "the conversation itself holds the live part alone, as main reads it");
});

await row("a closed part that can't be read is skipped and counted, and the rest still answer", async () => {
	const newest = await earlier(brokenRoom, brokenThread);
	assert(newest.body?.segment?.seq === 3 && newest.body.unreadable === 0, `the newest part, got ${JSON.stringify(newest.body).slice(0, 200)}`);
	const past = await earlier(brokenRoom, brokenThread, 3);
	assert(past.body?.segment?.seq === 1 && past.body.unreadable === 1 && past.body.more === false, `the part before the unreadable one, which is counted, got ${JSON.stringify(past.body).slice(0, 200)}`);
	// A part that reads as JSON but holds something that is not a message is skipped the same way.
	const third = JSON.parse(fs.readFileSync(broken.segmentFiles[2]!, "utf-8"));
	fs.writeFileSync(broken.segmentFiles[2]!, JSON.stringify({ ...third, items: [...third.items, null] }));
	try {
		const skipped = await earlier(brokenRoom, brokenThread);
		assert(skipped.body?.segment?.seq === 1 && skipped.body.unreadable === 2, `a part with an item that is not a message is skipped and counted, got ${JSON.stringify(skipped.body).slice(0, 200)}`);
	} finally {
		fs.writeFileSync(broken.segmentFiles[2]!, JSON.stringify(third));
	}
});

await row("a paired phone reads earlier messages as it reads the chat", () => {
	const chatClass = classifyRemoteRoute("GET", "/api/persistent-agents/:id/threads/:threadId");
	assert(chatClass === "read" && classifyRemoteRoute("GET", "/api/persistent-agents/:id/threads/:threadId/earlier") === chatClass, "the earlier route is a read, as the chat's is");
});

// --- In the browser.
const calls: string[] = [];
const sseChunk = (chunk: unknown) => `data: ${JSON.stringify(chunk)}\n\n`;
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		calls.push(body);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: `cmpl_${calls.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model" };
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Answered after the earlier parts." }, finish_reason: null }] }));
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 12, total_tokens: 162 } }));
		res.write("data: [DONE]\n\n");
		res.end();
	});
});
let serverProcess: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let port = 0;
async function waitUntil(predicate: () => Promise<boolean> | boolean, label: string, timeoutMs = 30_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!(await predicate())) {
		assert(Date.now() < deadline, `timed out waiting until ${label}`);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
/** The turn numbers on screen, in the order shown, each message once. */
const shownOrder = async (page: Page) => (await page.locator(".messages .bubble-row.user").allInnerTexts()).map((text) => /m\d{3}/.exec(text)?.[0] ?? text.trim());
/** Scrolls to the top until the turn shows, as a reader does. */
const scrollUpTo = async (page: Page, turn: string) => {
	await waitUntil(async () => {
		await page.locator(".messages").evaluate((el) => { el.scrollTop = 0; });
		return (await page.locator(".messages .bubble-row.user").filter({ hasText: turn }).count()) > 0;
	}, `${turn} shows after scrolling up`);
};

const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
if (!executable || !fs.existsSync(executable)) console.log("segment reader smoke: browser rows skipped (Chromium not installed)");
else try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-segments" } }, null, 2), { mode: 0o600 });
	port = await freePort();
	const env = { ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv;
	delete env.EXXPERTS_SERVER_BUNDLE;
	serverProcess = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env });
	serverProcess.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	serverProcess.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server is up", 60_000);
	const seen = await authedFetch(`http://127.0.0.1:${port}/api/whats-new/seen`, { method: "POST" });
	assert(seen.ok, `What's new is marked seen, got ${seen.status}`);

	const browser: Browser = await chromium.launch();
	try {
		const enter = async (room: string, phone: boolean): Promise<Page> => {
			const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 900 } });
			const page = await context.newPage();
			await page.goto(`http://127.0.0.1:${port}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
			await page.locator(".send-btn, button[title='Send']").first().waitFor({ timeout: 20_000 });
			await page.locator(".messages .bubble-row.user").first().waitFor({ timeout: 20_000 });
			return page;
		};
		for (const phone of [false, true]) {
			await row(`${phone ? "on a phone" : "on a computer"}, the chat shows every message once, in chat order, the oldest part once the reader scrolls to the top`, async () => {
				const page = await enter("Segment Room", phone);
				try {
					const last = chatOrder.at(-1)!;
					await page.locator(".messages .bubble-row.user").filter({ hasText: last }).waitFor({ timeout: 10_000 });
					// The newest part may load at once where the live part does not fill the view; the oldest waits for the reader.
					assert(!(await shownOrder(page)).includes(chatOrder[0]!), `the oldest part waits until the reader scrolls up, got ${JSON.stringify(await shownOrder(page))}`);
					await scrollUpTo(page, chatOrder[0]!);
					const order = await shownOrder(page);
					assert(JSON.stringify(order) === JSON.stringify(chatOrder), `every message once, in chat order, got ${JSON.stringify(order)}`);
				} finally {
					await page.context().close();
				}
			});
		}
		await row("a reply asked before the reader left and reopened the chat skips no part: every message once, in chat order", async () => {
			const page = await enter("Reopen Room", false);
			let releaseHeld!: () => void;
			const heldGate = new Promise<void>((resolve) => { releaseHeld = resolve; });
			let releaseReopened!: () => void;
			const reopenedGate = new Promise<void>((resolve) => { releaseReopened = resolve; });
			let held: Request | null = null;
			let reopened = false;
			try {
				await page.route((url) => url.pathname.endsWith(`/threads/${reopenThread}/earlier`), async (route) => {
					const request = route.request();
					if (!held && new URL(request.url()).searchParams.get("before") === "3") {
						held = request;
						await heldGate;
					} else if (reopened) await reopenedGate;
					await route.continue();
				});
				// Parts 5, 4 and 3 come in as the reader scrolls up; the ask for part 2 is held.
				await waitUntil(async () => {
					await page.locator(".messages").evaluate((el) => { el.scrollTop = 0; });
					return held !== null;
				}, "the ask for part 2 is made");
				await allRoomsLink(page).click();
				await page.locator(".persistent-agent-card").filter({ hasText: "Reopen Room" }).waitFor({ timeout: 15_000 });
				// The reopened chat's own asks wait until the held reply is in, so it lands first, whatever the page asks.
				reopened = true;
				await page.locator(".persistent-agent-card").filter({ hasText: "Reopen Room" }).getByRole("link").click();
				await page.locator(".messages .bubble-row.user").filter({ hasText: reopenOrder.at(-1)! }).waitFor({ timeout: 20_000 });
				const heldReply = page.waitForResponse((response) => response.request() === held);
				releaseHeld();
				await heldReply;
				releaseReopened();
				await scrollUpTo(page, reopenOrder[0]!);
				const order = await shownOrder(page);
				assert(JSON.stringify(order) === JSON.stringify(reopenOrder), `every message once, in chat order, got ${JSON.stringify(order)}`);
			} finally {
				releaseHeld();
				releaseReopened();
				await page.context().close();
			}
		});
		await row("after a save from the page, the live conversation holds no closed part's item", async () => {
			const page = await enter("Segment Room", false);
			try {
				await scrollUpTo(page, chatOrder[0]!);
				await page.locator("textarea").first().fill("One more message after scrolling up.");
				await sendFromBox(page);
				await page.locator(".messages").getByText("Answered after the earlier parts.").waitFor({ timeout: 30_000 });
				const closedIds = new Set(chat.closed.flat().map((item) => item.id));
				const closedTexts = chat.closed.flat().map((item) => item.text);
				const record = () => JSON.parse(fs.readFileSync(path.join(agentsRoot, chatRoom, "runtime", "threads", `${chatThread}.json`), "utf-8"));
				await waitUntil(() => JSON.stringify(record().items).includes("One more message after scrolling up."), "the page's save lands");
				// The page saves again once the answer is shown: read after that one too, with the room idle.
				await waitUntil(() => JSON.stringify(record().items).includes("Answered after the earlier parts."), "the answer is saved");
				await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0 && (await page.locator(".send-btn, button[title='Send']").count()) > 0, "the room is idle");
				const items: { id?: unknown; text?: unknown }[] = record().items;
				assert(items.every((item) => !closedIds.has(String(item.id))), `no closed item by id, got ${idsOf(items)}`);
				assert(closedTexts.every((text) => !JSON.stringify(items).includes(text)), "no closed item's words");
			} finally {
				await page.context().close();
			}
		});
		await row("a closed part that can't be read leaves the rest showing", async () => {
			const page = await enter("Broken Room", false);
			try {
				await scrollUpTo(page, brokenFirst);
				const order = await shownOrder(page);
				const expected = brokenTurns.flat().map((turn) => /m\d{3}/.exec(turn.user)![0]).filter((turn) => !brokenLost.includes(turn));
				assert(JSON.stringify(order) === JSON.stringify(expected), `every readable part, in chat order, got ${JSON.stringify(order)}`);
			} finally {
				await page.context().close();
			}
		});
		// A later release's part with an item in a shape this page can't draw.
		for (const [what, bad] of [["an answer with no text", { kind: "assistant", id: "no-text" }], ["a task with no files", { kind: "task", id: "no-files", taskId: "t1", template: "brief" }], ["a closed question with a message that is not text", { kind: "approval", id: "bad-question", uiKind: "confirm", message: 1, closed: { reason: "answered" } }]] as const) {
			await row(`a closed part the page can't draw (${what}) is left out, and the rest and the chat still show`, async () => {
				const third = JSON.parse(fs.readFileSync(broken.segmentFiles[2]!, "utf-8"));
				fs.writeFileSync(broken.segmentFiles[2]!, JSON.stringify({ ...third, items: [...third.items, bad] }));
				const page = await enter("Broken Room", false);
				try {
					await scrollUpTo(page, brokenFirst);
					const lost = new Set([...brokenLost, ...broken.closed[2]!.map((item) => /m\d{3}/.exec(item.text)?.[0])]);
					const expected = brokenTurns.flat().map((turn) => /m\d{3}/.exec(turn.user)![0]).filter((turn) => !lost.has(turn));
					// The chat's numbered messages; one an earlier row sent stays in the live part.
					const order = (await shownOrder(page)).filter((turn) => /^m\d{3}$/.test(turn));
					assert(JSON.stringify(order) === JSON.stringify(expected), `every part the page can draw, in chat order, got ${JSON.stringify(order)}`);
					const said = `Still here after ${what}.`;
					await page.locator("textarea").first().fill(said);
					await sendFromBox(page);
					await page.locator(".messages").getByText(said).first().waitFor({ timeout: 30_000 });
					await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0 && (await page.locator(".send-btn, button[title='Send']").count()) > 0, "the room is idle");
				} finally {
					await page.context().close();
					fs.writeFileSync(broken.segmentFiles[2]!, JSON.stringify(third));
				}
			});
		}
	} finally {
		await closeBrowser(browser);
	}
} catch (error) {
	failures.push(`browser setup: ${error instanceof Error ? error.message : String(error)}`);
	console.log(`  FAIL  browser setup: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
} finally {
	try { gateway.close(); } catch {}
	await stopSmokeServer(serverProcess);
}

// Last: the switch can't be turned off again in this process.
await row("with the shared-server switch on, the earlier route refuses", async () => {
	registerServerHooks({});
	const refused = await earlier(chatRoom, chatThread);
	assert(refused.status === 404 && !JSON.stringify(refused.body).includes("m0"), `the route refuses, got ${refused.status} ${JSON.stringify(refused.body).slice(0, 200)}`);
});

if (failures.length) console.log(serverOutput.join("").split("\n").filter((line) => !line.includes("token=") && !line.includes('"level":30')).slice(-30).join("\n"));
fs.rmSync(tempRoot, { recursive: true, force: true });
if (failures.length) {
	console.log(`segment reader smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("segment reader smoke: ok");
