// A room chat's scrolling where chat-follow-smoke.ts does not look, in the browser against a real spawned server and
// one synthetic Anthropic endpoint whose answer the smoke releases part by part, so each step lands at a known point of
// the answer:
//
// - halfway up a chat while its answer grows, the view stays on the same line;
// - PageUp, ArrowUp and Home, pressed outside the box, each stop following while the answer grows;
// - scrolled up, the jump button goes once the reader scrolls to the end themselves, and the view follows again;
// - the jump button takes the view to the newest line, and the answer is then followed as it grows;
// - scrolled up when the answer ends, the jump button reads "↓ Latest";
// - on a phone, a finger dragging the chat down mid-answer stops following;
// - on a phone, the page measures the keyboard: with the box focused, the box rides up by the part of the screen the
//   keyboard covers, and back down when it closes;
// - on a phone at the newest line, the keyboard adds its height to the foot of the chat, so the newest line rises with
//   the box;
// - on a phone, a reader further up the chat is not moved when the keyboard opens.
//
// The keyboard is what the page reads of it: the visible part of the screen gets shorter while the box has the focus.
// Every row runs and reports, so a run against an older page shows each one that fails.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { roomReady, sendFromBox, watchRoomReady } from "./smoke-wait.js";
import { jumpWords } from "../../web-ui/src/outgoing-messages.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room chat scroll smoke skipped (Chromium not installed)");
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

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-chat-scroll-"));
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
const line = (n: number) => `Line ${n}: the answer keeps growing, so the view has to follow it down the page.\n\n`;
// A question with this mark gets short lines, so each part adds a little height and the page reveals it quickly.
const SHORT = "[short lines]";
const shortLine = (n: number) => `Line ${n}: it grows.\n\n`;
/** The keyboard's height on the phone, in px. */
const KEYBOARD = 300;
/** How far up a reader may be and still be taken along by the keyboard (FOLLOW_DISTANCE_PX in phone-viewport.ts). */
const KEYBOARD_TAKES_ALONG = 160;

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

// The open gated answer: the smoke sends its parts with pump() and ends it with finish().
let open: { res: http.ServerResponse; sent: number; short: boolean } | null = null;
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
			open = { res, sent: 0, short: lastUser.includes(SHORT) };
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
	const ROOMS = ["Desk Room", "Phone Room"] as const;
	const rooms = Object.fromEntries(ROOMS.map((displayName) => [displayName, agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId]));
	const env = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
	delete env.EXXPERTS_SERVER_BUNDLE;
	// The spawned process is the server itself, not npx and tsx's CLI relaying to it.
	server = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), {
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);
	const approved = await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/custom`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId: KEY_PROVIDER, label: "Claude API key", roomModels: [ON_KEY.model], learnModel: ON_KEY.model }) });
	assert(approved.ok, `the key's model is approved, got ${approved.status}`);
	for (const agentId of Object.values(rooms)) {
		const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: ON_KEY }) });
		assert(picked.ok, `the room picks the key's model, got ${picked.status}`);
	}
	// Seen once here, What's new never covers a room page, so no page load waits to find out whether it comes.
	const whatsNewSeen = await authedFetch(`${baseUrl}/api/whats-new/seen`, { method: "POST" });
	assert(whatsNewSeen.ok, `What's new is marked seen, got ${whatsNewSeen.status}`);

	const browser: Browser = await chromium.launch();
	try {
		const roomOf = new Map<Page, string>();
		const enter = async (room: (typeof ROOMS)[number], phone: boolean): Promise<Page> => {
			const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
			const page = await context.newPage();
			roomOf.set(page, rooms[room]);
			await watchRoomReady(page);
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
			await page.locator('button[title="Send"]').first().waitFor({ timeout: 15000 });
			await roomReady(page);
			return page;
		};
		const messages = (page: Page) => page.locator(".messages");
		const distance = (page: Page) => messages(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
		const scrollTop = (page: Page) => messages(page).evaluate((el) => el.scrollTop);
		const jump = (page: Page) => page.locator(".jump-to-latest");
		const send = async (page: Page, text: string) => {
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
			await waitUntil(async () => (await page.locator(".bubble-row.user").filter({ hasText: text }).count()) > 0, `"${text}" is sent`);
			await waitUntil(() => open !== null, "the gated answer has begun");
		};
		// In the newest turn: an earlier answer has the same lines.
		const lineShown = (page: Page, n: number) => page.locator(".messages .transcript-turn").last().locator(".assistant-markdown").filter({ hasText: `Line ${n}:` }).count().then((count) => count > 0);
		/** The line at the top of the chat's view, and how far below the view's top edge it sits. */
		const topLine = (page: Page) => messages(page).evaluate((el) => {
			const edge = el.getBoundingClientRect().top;
			for (const block of el.querySelectorAll(".bubble.user, .assistant-markdown p")) {
				const top = block.getBoundingClientRect().top;
				if (top >= edge) return { words: (block.textContent ?? "").slice(0, 60), at: Math.round(top - edge) };
			}
			return null;
		});
		/** Sends the next parts of the open answer and waits until the last is on screen and the view has caught up with it. */
		const pump = async (page: Page, parts: number) => {
			const answer = open!;
			for (let i = 0; i < parts; i++) {
				answer.sent += 1;
				sse(answer.res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: (answer.short ? shortLine : line)(answer.sent) } });
			}
			await waitUntil(() => lineShown(page, answer.sent), `line ${answer.sent} is on screen`, 90_000);
			await page.waitForTimeout(250);
		};
		const finish = async (page: Page) => {
			end(open!.res);
			open = null;
			await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the turn has ended");
			const requestJson = async (pathname: string) => {
				const res = await authedFetch(`${baseUrl}${pathname}`);
				return { status: res.status, body: await res.json().catch(() => null) };
			};
			await waitForTurnSettled(requestJson, roomOf.get(page)!, "the room has settled its turn");
		};
		const wheel = async (page: Page, deltaY: number) => {
			const box = (await messages(page).boundingBox())!;
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.mouse.wheel(0, deltaY);
		};
		/** Scrolls to the very end with the wheel, as a reader does. */
		const wheelToEnd = async (page: Page) => wheel(page, (await distance(page)) + 50);
		/**
		 * Moves the chat as a drag of the scroll bar does: writes the page did not make, with no wheel, finger or key
		 * behind them (headless Chromium hides scroll bars), one frame each.
		 */
		const dragTo = async (page: Page, where: "top" | "end") => {
			await messages(page).evaluate((el, to) => { el.scrollTop = to === "top" ? 0 : el.scrollHeight; }, where);
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
		};
		/** Following: the chat grows by the answer's next parts, and the view moves down with it to the end. */
		const following = async (page: Page) => {
			const [top, height] = await messages(page).evaluate((el) => [el.scrollTop, el.scrollHeight]);
			await pump(page, 4);
			const [topNow, heightNow] = await messages(page).evaluate((el) => [el.scrollTop, el.scrollHeight]);
			return heightNow > height && topNow > top && (await distance(page)) <= 2;
		};
		/** The answer outgrows the space kept under a question just sent, so each part makes the chat taller. */
		const outgrow = async (page: Page) => {
			const height = () => messages(page).evaluate((el) => el.scrollHeight);
			for (let tries = 0, grew = 0; tries < 20; tries++) {
				const before = await height();
				await pump(page, 5);
				if ((await height()) > before && ++grew === 2) return;
			}
			throw new Error("[setup] the answer never outgrew the space kept under its question");
		};

		// --- On the desktop -------------------------------------------------------------------------------------
		const desk = await enter("Desk Room", false);
		// A chat with history first, so the view has somewhere to go up to.
		await send(desk, `Warm-up question ${GATED} ${SHORT}`);
		await pump(desk, 12);
		await finish(desk);
		await send(desk, `Scroll question ${GATED} ${SHORT}`);
		await outgrow(desk);
		await wheelToEnd(desk);
		await desk.waitForTimeout(400);

		await row("halfway up a chat while its answer grows, the view stays on the same line [control: at the end it follows]", async () => {
			if (!await following(desk)) return `[control] at the end the view does not follow the answer, ${await distance(desk)} px from the end`;
			await wheel(desk, -300);
			await desk.waitForTimeout(400);
			const before = await scrollTop(desk);
			const lineBefore = await topLine(desk);
			if (!lineBefore || (await distance(desk)) < 200) return `[setup] the wheel left the view ${await distance(desk)} px from the end, its top line ${JSON.stringify(lineBefore)}`;
			await pump(desk, 8);
			const after = await scrollTop(desk);
			const lineAfter = await topLine(desk);
			if (Math.abs(after - before) > 1) return `the view moved from ${before} to ${after} while the answer grew below it`;
			return lineAfter?.words === lineBefore.words && Math.abs(lineAfter.at - lineBefore.at) <= 1 ? null : `the line at the top of the view went from ${JSON.stringify(lineBefore)} to ${JSON.stringify(lineAfter)}`;
		});

		await row("scrolled up, the jump button goes once the reader scrolls to the end, and the view follows again", async () => {
			if (await jump(desk).count() !== 1) return "[setup] scrolled up mid-answer, there is no jump button";
			await wheelToEnd(desk);
			await desk.waitForTimeout(400);
			const gone = await waitUntil(async () => await jump(desk).count() === 0, "the jump button goes", 5_000).then(() => true, () => false);
			if (!gone) return "at the end the jump button still shows";
			return await following(desk) ? null : `back at the end the view does not follow the answer, ${await distance(desk)} px from the end`;
		});

		await row("PageUp, ArrowUp and Home, pressed outside the box, each stop following while the answer grows", async () => {
			for (const key of ["PageUp", "ArrowUp", "Home"]) {
				if (!await following(desk)) return `[setup] before ${key} the view does not follow the answer, ${await distance(desk)} px from the end`;
				await desk.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
				await desk.keyboard.press(key);
				await desk.waitForTimeout(400);
				await pump(desk, 6);
				if ((await distance(desk)) <= 24) return `after ${key} the view still follows the answer, ${await distance(desk)} px from the end`;
				if (await jump(desk).count() !== 1) return `after ${key} there is no jump button`;
				await wheelToEnd(desk);
				await desk.waitForTimeout(400);
			}
			return null;
		});

		await row("the jump button takes the view to the newest line, and the answer is then followed as it grows", async () => {
			if (!await following(desk)) return `[setup] the view does not follow the answer, ${await distance(desk)} px from the end`;
			await wheel(desk, -300);
			await desk.waitForTimeout(400);
			await pump(desk, 4);
			if (await jump(desk).count() !== 1) return "[setup] scrolled up mid-answer, there is no jump button";
			await jump(desk).click();
			const reached = await waitUntil(async () => (await distance(desk)) <= 2, "the view reaches the newest line", 5_000).then(() => true, () => false);
			if (!reached) return `the jump button left the view ${await distance(desk)} px from the end`;
			await pump(desk, 8);
			if ((await distance(desk)) > 2) return `after the jump the view does not follow the answer, ${await distance(desk)} px from the end`;
			return await jump(desk).count() === 0 ? null : "after the jump the jump button still shows";
		});

		// This row's own job is which words show when, so it names them.
		await row(`scrolled up when the answer ends, the jump button reads "↓ Latest" [control: "↓ New text" while it grows]`, async () => {
			if (jumpWords(0, false) !== "↓ Latest" || jumpWords(0, true) !== "↓ New text") return `the jump button's words are ${JSON.stringify(jumpWords(0, true))} while the answer grows and ${JSON.stringify(jumpWords(0, false))} once it ended`;
			await wheel(desk, -300);
			await desk.waitForTimeout(400);
			await pump(desk, 4);
			if (await jump(desk).count() !== 1 || await jump(desk).innerText() !== jumpWords(0, true)) return `[control] while the answer grows the jump button reads ${JSON.stringify(await jump(desk).allInnerTexts())}`;
			await finish(desk);
			const latest = await waitUntil(async () => await jump(desk).count() === 1 && await jump(desk).innerText() === jumpWords(0, false), "the jump button reads Latest", 5_000).then(() => true, () => false);
			return latest ? null : `once the answer ended the jump button reads ${JSON.stringify(await jump(desk).allInnerTexts())}`;
		});

		// --- On a phone -----------------------------------------------------------------------------------------
		const phone = await enter("Phone Room", true);
		// A long chat first, so a reader can be well up it.
		await send(phone, `Phone warm-up ${GATED}`);
		await pump(phone, 30);
		await finish(phone);
		const box = phone.locator(".composer textarea").first();
		const lift = () => phone.evaluate(() => document.documentElement.style.getPropertyValue("--phone-keyboard-lift"));
		const boxShift = () => phone.locator(".composer").first().evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);
		/** The keyboard opens to `px` high, or closes at 0: the visible part of the screen is that much shorter. */
		// A string, so the bundler adds no helper names the page does not have.
		const keyboard = (px: number) => phone.evaluate(`(() => {
			Object.defineProperty(window.visualViewport, "height", { configurable: true, get() { return window.innerHeight - ${px}; } });
			window.visualViewport.dispatchEvent(new Event("resize"));
		})()`);
		const closeKeyboard = async () => {
			await keyboard(0);
			await waitUntil(async () => (await lift()) === "" && (await boxShift()) === 0, "the keyboard has closed", 5_000);
		};

		await row("on a phone, a finger dragging the chat down mid-answer stops following", async () => {
			await send(phone, `Phone question ${GATED} ${SHORT}`);
			await outgrow(phone);
			await dragTo(phone, "end");
			if (!await following(phone)) return `[setup] at the end the view does not follow the answer, ${await distance(phone)} px from the end`;
			const area = (await messages(phone).boundingBox())!;
			const x = Math.round(area.x + area.width / 2), from = Math.round(area.y + area.height / 3);
			const cdp = await phone.context().newCDPSession(phone);
			const startTop = await scrollTop(phone);
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
			for (const step of [40, 80, 120, 160]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + step }] });
			// The finger stays on the glass while the answer grows: what the chat did with the drag shows before the finger lifts.
			for (let held = 0; held < 8; held++) {
				await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + 160 }] });
				await phone.waitForTimeout(50);
			}
			const draggedTop = await scrollTop(phone);
			if (draggedTop > startTop - 80) {
				await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await cdp.detach();
				await finish(phone);
				return `the finger's drag of 160 px moved the chat from ${startTop} to ${draggedTop}`;
			}
			await pump(phone, 6);
			const left = await distance(phone);
			const shown = await jump(phone).count() === 1;
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await cdp.detach();
			await finish(phone);
			if (left <= 24) return `after the finger drag the view still follows the answer, ${left} px from the end`;
			return shown ? null : "after the finger drag there is no jump button";
		});

		await row("on a phone, the page measures the keyboard: with the box focused the box rides up by the part of the screen it covers, and back down when it closes", async () => {
			await box.focus();
			if ((await lift()) !== "" || (await boxShift()) !== 0) return `[control] before the keyboard the box is lifted: ${JSON.stringify({ lift: await lift(), shift: await boxShift() })}`;
			await keyboard(KEYBOARD);
			const up = await waitUntil(async () => (await lift()) === `${KEYBOARD}px` && (await boxShift()) === -KEYBOARD, "the box rides up", 5_000).then(() => true, () => false);
			if (!up) return `with the keyboard open: ${JSON.stringify({ lift: await lift(), shift: await boxShift() })}`;
			const down = await closeKeyboard().then(() => true, () => false);
			return down ? null : `with the keyboard closed: ${JSON.stringify({ lift: await lift(), shift: await boxShift() })}`;
		});

		await row("on a phone at the newest line, the keyboard adds its height to the foot of the chat, so the newest line rises with the box", async () => {
			await box.blur();
			await dragTo(phone, "end");
			if ((await distance(phone)) > 2) return `[setup] the view is not at the end, ${await distance(phone)} px from it`;
			const foot = () => messages(phone).evaluate((el) => getComputedStyle(el).paddingBottom);
			const footBefore = await foot();
			await box.focus();
			await keyboard(KEYBOARD);
			const settled = await waitUntil(async () => (await boxShift()) === -KEYBOARD && (await distance(phone)) <= 2, "the box is up and the view at the end", 5_000).then(() => true, () => false);
			const seen = await phone.evaluate(() => {
				const newest = [...document.querySelectorAll(".messages .assistant-markdown > *")].pop()!.getBoundingClientRect();
				return { newestBottom: newest.bottom, boxTop: document.querySelector(".composer")!.getBoundingClientRect().top };
			});
			const footNow = await foot();
			await closeKeyboard();
			if (!settled) return `with the keyboard open the view is ${await distance(phone)} px from the end`;
			if (Number.parseFloat(footNow) - Number.parseFloat(footBefore) !== KEYBOARD) return `the chat's foot went from ${footBefore} to ${footNow}`;
			return seen.newestBottom <= seen.boxTop + 0.5 ? null : `the newest line ends ${seen.newestBottom - seen.boxTop} px under the box's top`;
		});

		await row("on a phone, a reader further up the chat is not moved when the keyboard opens", async () => {
			await box.blur();
			// The box gives up its focus and the room settles at the end before the reader goes up.
			await phone.waitForTimeout(600);
			await dragTo(phone, "top");
			const up = await waitUntil(async () => await jump(phone).count() === 1 && (await scrollTop(phone)) <= 1, "the reader is at the top", 5_000).then(() => true, () => false);
			if (!up) return `[setup] the reader is not at the top of the chat: ${await scrollTop(phone)} px down, ${await jump(phone).count()} jump button`;
			if ((await distance(phone)) <= KEYBOARD_TAKES_ALONG + KEYBOARD) return `[setup] the chat is too short to be well up it, ${await distance(phone)} px from the end`;
			const before = await scrollTop(phone);
			await box.focus();
			await keyboard(KEYBOARD);
			await waitUntil(async () => (await boxShift()) === -KEYBOARD, "the box is up", 5_000);
			await phone.waitForTimeout(400);
			const after = await scrollTop(phone);
			await closeKeyboard();
			return Math.abs(after - before) <= 1 ? null : `the keyboard moved the reader from ${before} to ${after}`;
		});
	} finally {
		await browser.close();
	}
	if (failures.length) throw new Error(`room chat scroll smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("room chat scroll smoke passed");
} catch (error) {
	if (serverOutput.length) console.error(serverOutput.join("").split("\n").filter((one) => !one.includes("token=")).slice(-40).join("\n"));
	throw error;
} finally {
	try { endpoint.closeAllConnections(); } catch {}
	try { endpoint.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
