// Learning in the + of the message box, its only place in a room, never says on or off from a
// guess: a flip whose answer is lost after the server saved it reads the
// switch again and shows what the server holds, its chat line as stored, and
// so does a page whose room
// connection drops and comes back after the switch moved elsewhere; while it
// still says off though the room learns, what is sent is never read by
// learning or search; a flip in one room never keeps another room's switch
// from being read; a room just opened says what the room list said until its
// own read, and a flip made then shows what it set; paused, it looks neither on nor off, on a
// phone too, and says what to do; under the message box nothing says so a second time; signed out, only the line above the box
// offers Sign in. A room's door and Room settings name nothing the
// desktop no longer has. A real server on the desktop, pages in Chromium, a
// synthetic gateway.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page, type WebSocketRoute } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, keptPort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { useScratchHome } from "./size-limit-setup.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { closeRoomPanel, openAllRooms, openAppHome, openRoomPanel, openSettingsHere } from "./smoke-open-app.js";
import { learningItem, learningShown, memoryPanel, openAddMenu, pressLearning } from "./memory-panel-smoke-parts.js";

const waitUntil = waitEvery(100, 15_000);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory switch page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-memory-switch-page-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(tempHome);

const MODEL = { provider: "fake-gpt", model: "gpt-fake" };
const ROOM = "Switch Room";
const OTHER = "Other Room";

const gateway = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		const base = { id: "cmpl", object: "chat.completion.chunk", created: 1, model: MODEL.model };
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Noted." }, finish_reason: null }] })}\n\n`);
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];
const failures: string[] = [];
let passes = 0;

async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		passes += 1;
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(error as Error).message}`);
	}
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: MODEL.model, name: "GPT Fake", input: ["text"], contextWindow: 200_000, maxTokens: 8192, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } });
	write(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-gpt" } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: [MODEL.model], learnModel: MODEL.model, reviewMemoryModel: MODEL.model }] });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js");
	const { readSessionPathMessages } = await import("../src/session-path-reader.js");
	const { SessionManager } = await import("@exxeta/exxperts-runtime");
	const roomModels = await import("../src/room-models.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(agentId, { conversation: MODEL });
	const otherId = agents.createPersistentAgentFromScaffoldInput({ displayName: OTHER, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(otherId, { conversation: MODEL });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 25_000);
	browser = await chromium.launch();

	const switchUrlOf = (id: string) => `${baseUrl}/api/persistent-agents/${encodeURIComponent(id)}/memory-switch`;
	const switchUrl = switchUrlOf(agentId);
	const serverOn = async (id = agentId) => ((await (await authedFetch(switchUrlOf(id))).json()) as { on: boolean }).on;

	// The room's connection, held so a row can drop it as a lost network would.
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const roomSockets: WebSocketRoute[] = [];
	await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
		if (ws.url().includes("persistentAgentId=")) roomSockets.push(ws);
		const toServer = ws.connectToServer();
		toServer.onMessage((message) => ws.send(message));
		ws.onMessage((message) => toServer.send(message));
		toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
		ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
	});
	const page: Page = await context.newPage();
	await openAppHome(page, baseUrl);
	const enter = async () => {
		await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
		await page.locator("textarea").first().waitFor({ timeout: 15000 });
		// It stands closed in a room that knows nothing yet.
		await openRoomPanel(page, "Memory");
	};
	await enter();
	/** Learning is read in the + alone: under the box stands nothing of it, off or paused. */
	const nothingUnderTheBox = async (at: Page) => {
		const row = at.locator(".composer-under-row");
		assert(await row.locator(".composer-under-left > *, .composer-under-right > *").evaluateAll((parts) => parts.every((part) => part.matches(".works-in, .composer-under-controls") || (!part.textContent && !part.querySelector("button, svg")))), "under the box stands nothing but where the room works, its AI and when it asks");
		assert(!/learn|memory|remember|note/i.test(await row.innerText()), `under the box stands nothing of what it learns: ${await row.innerText()}`);
	};
	const says = (on: boolean) => async () => (await learningShown(page)) === on;
	/** Its words on one line, and none of them past the edge of the panel. */
	const inOneLine = (words: Locator) => words.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const lines = [...range.getClientRects()], panel = element.closest(".memory-panel")!.getBoundingClientRect();
		return new Set(lines.map((line) => Math.round(line.top))).size === 1 && lines.every((line) => line.left >= panel.left && line.right <= panel.right);
	});
	/** Paused, the menu's row has the reason under its name, and its switch the warning's amber. */
	const pausedLooks = async (at: Page, reason: string) => {
		await openAddMenu(at);
		const item = learningItem(at);
		assert((await item.locator("small").innerText()).trim() === reason, `the switch says "${reason}", got "${await item.innerText()}"`);
		const { track, warning } = await item.evaluate(async (row) => {
			const toggle = row.querySelector(".workspaces-tool-switch")!, probe = document.createElement("span");
			// The track eases between colours: read it once it has settled.
			await Promise.all(toggle.getAnimations().map((animation) => animation.finished));
			probe.style.color = "var(--warning)";
			document.body.append(probe);
			const read = { track: getComputedStyle(toggle).backgroundColor, warning: getComputedStyle(probe).color };
			probe.remove();
			return read;
		});
		assert(track === warning, `the paused track is ${track}, the warning ${warning}`);
		await at.keyboard.press("Escape");
	};
	const startOn = await serverOn();
	await waitUntil(says(startOn), `the switch first reads what the server holds (${startOn ? "on" : "off"})`);

	await row("a flip whose answer is lost after the server saved it: the switch reads again and shows what the server holds, and the chat its line as stored, one a flip wrote or one a flip took away", async () => {
		const { MEMORY_OFF_LINE, MEMORY_ON_AGAIN_LINE, MEMORY_ON_LINE } = await import("../../web-ui/src/memory-surface-copy.js");
		const texts = [MEMORY_OFF_LINE, MEMORY_ON_LINE, MEMORY_ON_AGAIN_LINE];
		const stored = () => {
			const conversationId = agents.getPersistentAgentRuntimeState(agentId).activeThreadId!;
			const items = agents.getPersistentAgentThread(agentId, conversationId)!.items as Array<{ kind?: string; id?: string; text?: string }>;
			return JSON.stringify(texts.map((text) => items.filter((item) => item.kind === "system" && String(item.id ?? "").startsWith("memory_switch_") && item.text === text).length));
		};
		const shown = async () => JSON.stringify(await Promise.all(texts.map((text) => page.locator(".messages").getByText(text, { exact: true }).count())));
		// The PUT reaches the server and is saved there; its answer never reaches the page.
		await page.route(/\/memory-switch$/, async (route) => {
			if (route.request().method() !== "PUT") return route.fallback();
			await route.fetch();
			await route.abort("connectionreset");
		});
		try {
			// The first flip writes a line; the second, with nothing said between, takes it away.
			for (const flip of ["writes", "takes away"]) {
				const before = await serverOn();
				const linesBefore = stored();
				await pressLearning(page);
				await waitUntil(async () => (await serverOn()) === !before, "the server saved the flip");
				await waitUntil(says(!before), `the switch shows ${!before ? "on" : "off"}, as the server holds, not the guess from before the flip`);
				assert(stored() !== linesBefore, `the flip ${flip} a line in the stored chat, got ${stored()}`);
				await waitUntil(async () => (await shown()) === stored(), `a lost flip that ${flip} a line: the chat shows the switch lines as stored, ${stored()} (shows ${await shown()})`);
			}
		} finally {
			await page.unroute(/\/memory-switch$/);
		}
	});

	await row("the switch moved elsewhere while the page's room connection was down: once it reconnects the switch shows what the server holds", async () => {
		// A page opened afresh, so this row reads nothing row 1 left.
		roomSockets.splice(0);
		await openAllRooms(page, baseUrl);
		await enter();
		const now = await serverOn();
		await waitUntil(says(now), `the switch starts on the server's state`);
		await waitUntil(() => roomSockets.length > 0, "the page has its room connection");
		const put = await authedFetch(switchUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: !now }) });
		assert(put.ok && (await serverOn()) === !now, `the switch moved from elsewhere, got ${put.status}`);
		const dropped = roomSockets.length;
		for (const ws of roomSockets.splice(0)) await ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
		await waitUntil(() => roomSockets.length > 0, "the page connects to the room again");
		assert(dropped > 0, "the page had a room connection to drop");
		await waitUntil(says(!now), `after the reconnect the switch shows ${!now ? "on" : "off"}`);
	});

	await row("a read of the switch that was on its way when a flip landed: its old answer, arriving after the flip, never undoes what the page shows", async () => {
		roomSockets.splice(0);
		await openAllRooms(page, baseUrl);
		await enter();
		const now = await serverOn();
		await waitUntil(says(now), `the switch starts on the server's state`);
		await waitUntil(() => roomSockets.length > 0, "the page has its room connection");
		// The next read goes to the server at once, and its answer (the state before the flip) is held back.
		let held: { fulfil: () => Promise<void> } | null = null;
		await page.route(/\/memory-switch$/, async (route) => {
			if (route.request().method() !== "GET" || held) return route.fallback();
			const response = await route.fetch();
			held = { fulfil: () => route.fulfill({ response }) };
		});
		try {
			for (const ws of roomSockets.splice(0)) await ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
			await waitUntil(() => held !== null, "the page reads the switch again after its reconnect");
			await pressLearning(page);
			await waitUntil(async () => (await serverOn()) === !now && await says(!now)(), "the flip lands and the page shows it");
			const landed = page.waitForResponse((response) => /\/memory-switch$/.test(response.url()) && response.request().method() === "GET");
			await held!.fulfil();
			await landed;
			// Two frames, so whatever the old answer would do is drawn.
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			assert(await says(!now)(), `the old read must not undo the flip`);
		} finally {
			await page.unroute(/\/memory-switch$/);
		}
	});

	await row("a flip whose answer comes after she went to another room: that room's own read still shows what the server holds, and its switch moves", async () => {
		roomSockets.splice(0);
		await openAllRooms(page, baseUrl);
		await enter();
		const now = await serverOn();
		await waitUntil(says(now), `the switch starts on the server's state`);
		const otherOn = await serverOn(otherId);
		// This room's flip reaches the server; its answer is held. The other room's first read is held too.
		let flipHeld: { fulfil: () => Promise<void> } | null = null;
		let otherHeld: { fulfil: () => Promise<void> } | null = null;
		const own = new RegExp(`/${encodeURIComponent(agentId)}/memory-switch$`);
		const other = new RegExp(`/${encodeURIComponent(otherId)}/memory-switch$`);
		await page.route(own, async (route) => {
			if (route.request().method() !== "PUT" || flipHeld) return route.fallback();
			const response = await route.fetch();
			flipHeld = { fulfil: () => route.fulfill({ response }) };
		});
		await page.route(other, async (route) => {
			if (route.request().method() !== "GET" || otherHeld) return route.fallback();
			const response = await route.fetch();
			otherHeld = { fulfil: () => route.fulfill({ response }) };
		});
		try {
			await page.evaluate(() => { (window as unknown as { samePage?: boolean }).samePage = true; });
			await pressLearning(page);
			await waitUntil(async () => flipHeld !== null && (await serverOn()) === !now, "the flip reached the server, its answer held");
			await page.locator("a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${OTHER}$`) }) }).click();
			await waitUntil(() => otherHeld !== null, "the other room reads its switch");
			await flipHeld!.fulfil();
			// Two frames, so whatever the flip's answer does is drawn before the other room's read lands.
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			await otherHeld!.fulfil();
			assert(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage === true), "the page went to the other room without loading again");
			await openRoomPanel(page, "Memory");
			await waitUntil(says(otherOn), `the other room's switch shows ${otherOn ? "on" : "off"}, as the server holds`);
			await openAddMenu(page);
			assert(await learningItem(page).isEnabled(), "the other room's switch can move");
			await page.keyboard.press("Escape");
		} finally {
			await page.unroute(own);
			await page.unroute(other);
		}
	});

	await row("a room just opened: the switch already says what the server holds, before its own read is answered, on and off alike", async () => {
		for (const on of [true, false]) {
			const put = await authedFetch(switchUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) });
			assert(put.ok, `the switch is set before the row, got ${put.status}`);
			let answer!: () => void;
			const later = new Promise<void>((resolve) => { answer = resolve; });
			let asked = false;
			await page.route(/\/memory-switch$/, async (route) => { asked = true; await later; await route.fallback(); });
			try {
				await openAllRooms(page, baseUrl);
				await enter();
				await waitUntil(() => asked, "the room reads its switch");
				await waitUntil(says(on), `the switch says ${on ? "on" : "off"} with its read unanswered`);
			} finally {
				answer();
				await page.unroute(/\/memory-switch$/);
			}
		}
	});

	await row("a room just opened, its switch's own read unanswered: a flip made then shows what it set at once", async () => {
		for (const on of [true, false]) {
			const put = await authedFetch(switchUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) });
			assert(put.ok, `the switch is set before the row, got ${put.status}`);
			let answer!: () => void;
			const later = new Promise<void>((resolve) => { answer = resolve; });
			let asked = false;
			// Every read of the switch waits; the flip itself goes through.
			await page.route(/\/memory-switch$/, async (route) => {
				if (route.request().method() !== "GET") return route.fallback();
				asked = true;
				await later;
				await route.fallback();
			});
			try {
				await openAllRooms(page, baseUrl);
				await enter();
				await waitUntil(() => asked, "the room reads its switch");
				await waitUntil(says(on), `the switch says ${on ? "on" : "off"} from the room list`);
				await pressLearning(page);
				await waitUntil(async () => (await serverOn()) === !on, "the server saved the flip");
				await waitUntil(says(!on), `the switch shows the flip, ${!on ? "on" : "off"}, with its reads unanswered`);
			} finally {
				answer();
				await page.unroute(/\/memory-switch$/);
			}
		}
	});

	/** The room's switch set on the server, and the page opened afresh on it. */
	// The page's reads of the switch still on their way: one the server answers after a row's own move would undo it.
	// Counted from a row's start, as an earlier row may hold one of its own unanswered for good.
	const switchReads = new Set<import("playwright").Request>();
	const isSwitchRead = (request: import("playwright").Request) => request.method() === "GET" && /\/memory-switch$/.test(request.url());
	page.on("request", (request) => { if (isSwitchRead(request)) switchReads.add(request); });
	page.on("requestfinished", (request) => { switchReads.delete(request); });
	page.on("requestfailed", (request) => { switchReads.delete(request); });
	const startFrom = async (on: boolean) => {
		switchReads.clear();
		const put = await authedFetch(switchUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) });
		assert(put.ok, `the switch is set before the row, got ${put.status}`);
		roomSockets.splice(0);
		await openAllRooms(page, baseUrl);
		await page.waitForLoadState("networkidle");
		// The room's own read, not only what the room list said: a change from elsewhere comes after it.
		const read = page.waitForResponse((response) => /\/memory-switch$/.test(response.url()) && response.request().method() === "GET");
		await enter();
		await read;
		await waitUntil(says(on), `the switch starts ${on ? "on" : "off"}`);
		await waitUntil(() => roomSockets.length > 0, "the page has its room connection");
		await waitUntil(() => switchReads.size === 0, "the page's reads of the switch are answered");
	};
	const twoFrames = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

	await row("off clicked twice, then on, with the first answer arriving last: the switch comes to say what the server holds", async () => {
		await startFrom(true);
		let held: { fulfil: () => Promise<void> } | null = null;
		await page.route(/\/memory-switch$/, async (route) => {
			if (route.request().method() !== "PUT" || held) return route.fallback();
			const response = await route.fetch();
			held = { fulfil: () => route.fulfill({ response }) };
		});
		try {
			await pressLearning(page);
			await waitUntil(async () => held !== null && !(await serverOn()), "the first flip is saved, its answer held");
			await pressLearning(page, 2000).catch(() => {});
			await waitUntil(says(false), "the switch shows off", 3000).catch(() => {});
			await pressLearning(page, 2000).catch(() => {});
			await waitUntil(serverOn, "the room learns again", 3000).catch(() => {});
			const landed = page.waitForResponse((response) => /\/memory-switch$/.test(response.url()) && response.request().method() === "PUT");
			await held!.fulfil();
			await landed;
			await twoFrames();
			const on = await serverOn();
			await waitUntil(says(on), "the switch settles on the server's state", 5000).catch(() => {});
			assert(await says(on)(), `the server holds ${on ? "on" : "off"}`);
		} finally {
			await page.unroute(/\/memory-switch$/);
		}
	});

	await row("Memory turned on elsewhere while the connection was down, the page still saying off: what is sent then is never read by learning or search, and what is sent once it says on is", async () => {
		await startFrom(false);
		const conversationId = agents.getPersistentAgentRuntimeState(agentId).activeThreadId!;
		/** What learning and search read of the open conversation. */
		const read = () => {
			const file = path.join(agentsRoot, agentId, (agents.getPersistentAgentThread(agentId, conversationId)!.runtime as { sessionFileRelPath: string }).sessionFileRelPath);
			return fs.existsSync(file) ? JSON.stringify(readSessionPathMessages(SessionManager.open(file, path.dirname(file)))) : "";
		};
		const send = async (text: string) => {
			const answers = await page.getByText("Noted.", { exact: true }).count();
			await page.locator("textarea").first().fill(text);
			await page.keyboard.press("Enter");
			await waitUntil(async () => (await page.getByText("Noted.", { exact: true }).count()) > answers, `"${text}" is answered`);
			await waitForTurnSettled(async (pathname) => { const response = await authedFetch(`${baseUrl}${pathname}`); return { status: response.status, body: await response.json() }; }, agentId, `"${text}" settles`);
		};
		let failed = 0;
		// The room list says how Memory stands too, so it is lost with the switch's own read.
		await page.route(/\/(memory-switch|persistent-agents)$/, async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			if (route.request().url().endsWith("/memory-switch")) failed += 1;
			await route.abort("connectionreset");
		});
		try {
			// Turned on once the page can no longer read it: a read before that would rightly say on.
			for (const ws of roomSockets.splice(0)) await ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
			const put = await authedFetch(switchUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: true }) });
			assert(put.ok && (await serverOn()), `Memory is turned on from elsewhere, got ${put.status}`);
			await waitUntil(() => roomSockets.length > 0 && failed > 0, "the page reconnects, and its read of the switch fails");
			assert((await learningShown(page)) === false, `the page still says off`);
			await send("CODE-SAID-OFF-2201");
		} finally {
			await page.unroute(/\/(memory-switch|persistent-agents)$/);
		}
		await waitUntil(says(true), "the switch reads again by itself and says on");
		assert(!read().includes("CODE-SAID-OFF-2201"), "what was sent under \"Memory off\" is read");
		await send("CODE-SAID-ON-2202");
		assert(read().includes("CODE-SAID-ON-2202") && !read().includes("CODE-SAID-OFF-2201"), "only what was sent once it said on is read");
	});

	await row("paused, the switch reads neither as working nor as off: its track is the warning's amber and its line says what to do, on a phone too", async () => {
		const pausedAnswer = async (route: import("playwright").Route) => {
			if (route.request().method() !== "GET") return route.fallback();
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agentId, on: true, paused: "choose-model" }) });
		};
		await page.route(/\/memory-switch$/, pausedAnswer);
		try {
			await openAllRooms(page, baseUrl);
			await enter();
			await waitUntil(says(true), "the switch reads on");
			await pausedLooks(page, "Paused until you choose another model.");
			await nothingUnderTheBox(page);
		} finally {
			await page.unroute(/\/memory-switch$/);
		}
		// A room is open in one place at a time: this page leaves it before the phone opens it.
		await openAllRooms(page, baseUrl);
		await page.waitForLoadState("networkidle");
		const phone = await browser!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		try {
			const small = await phone.newPage();
			await small.route(/\/memory-switch$/, pausedAnswer);
			await openAppHome(small, baseUrl);
			await small.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			await small.locator("textarea").first().waitFor({ timeout: 15000 });
			await waitUntil(async () => (await learningShown(small)) === true, "the phone has read the switch");
			await pausedLooks(small, "Paused until you choose another model.");
		} finally {
			await closeContext(phone);
		}
	});

	await row("paused for a sign-in: the switch says so; a paired phone, where AI setup can't sign in, says that it happens on the computer", async () => {
		const { MEMORY_SIGN_IN_ON_THE_COMPUTER } = await import("../../web-ui/src/memory-surface-copy.js");
		const signInAnswer = async (route: import("playwright").Route) => {
			if (route.request().method() !== "GET") return route.fallback();
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agentId, on: true, learnModel: null, paused: "sign-in" }) });
		};
		await page.route(/\/memory-switch$/, signInAnswer);
		try {
			await openAllRooms(page, baseUrl);
			await enter();
			await waitUntil(says(true), "the switch reads on");
			await pausedLooks(page, "Paused until you sign in.");
			await nothingUnderTheBox(page);
		} finally {
			await page.unroute(/\/memory-switch$/);
		}
		await openAllRooms(page, baseUrl);
		await page.waitForLoadState("networkidle");
		const phone = await browser!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		try {
			const small = await phone.newPage();
			await small.route(/\/memory-switch$/, signInAnswer);
			// A phone paired with full rights: AI setup reads only there.
			await small.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false, person: null }) }));
			await openAppHome(small, baseUrl);
			await small.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			await small.locator("textarea").first().waitFor({ timeout: 15000 });
			await waitUntil(async () => (await learningShown(small)) === true, "the phone has read the switch");
			await pausedLooks(small, MEMORY_SIGN_IN_ON_THE_COMPUTER);
		} finally {
			await closeContext(phone);
		}
	});

	await row("signed out, with the line above the box saying to sign in: the switch says what it waits for and offers no Sign in of its own", async () => {
		const signedOut = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
		try {
			// The room's connection refused as the server refuses a signed-out model, on a provider this server lists as not ready.
			await signedOut.routeWebSocket(/\/ws(\?|$)/, (ws) => {
				if (ws.url().includes("persistentAgentId=")) {
					ws.send(JSON.stringify({ type: "error", code: "provider_signed_out", message: "signed out", provider: "anthropic", held: [] }));
					void ws.close({ code: 1000, reason: "signed out" }).catch(() => {});
					return;
				}
				const toServer = ws.connectToServer();
				toServer.onMessage((message) => ws.send(message));
				ws.onMessage((message) => toServer.send(message));
				toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
				ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
			});
			const out = await signedOut.newPage();
			await out.route(/\/memory-switch$/, async (route) => {
				if (route.request().method() !== "GET") return route.fallback();
				await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agentId, on: true, learnModel: null, paused: "sign-in" }) });
			});
			await openAppHome(out, baseUrl);
			await out.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			const notice = out.locator(".workbench:not(.room-frame) .room-model-notice");
			await notice.waitFor({ timeout: 15_000 });
			assert(await notice.getByRole("button", { name: "Sign in", exact: true }).count() === 1, `the line above the box offers Sign in, got "${(await notice.innerText()).trim()}"`);
			await pausedLooks(out, "Paused until you sign in.");
			assert(await out.getByRole("button", { name: "Sign in", exact: true }).count() === 1, "Sign in shows once, on the line above the box");
		} finally {
			await closeContext(signedOut);
		}
	});

	await row("a room with conversations waiting, its status saying so, and its memory above its budget: its door and Room settings name neither Memorize, Maintain nor Review, and its Memory tab says in one line what to do", async () => {
		const gone = /memorize|maintain|review/i;
		await page.route(/\/memory\/entries(\?|$)/, async (route) => {
			const answer = await route.fetch();
			const body = await answer.json();
			await route.fulfill({ response: answer, json: { ...body, budget: { ...body.budget, reviewTargetTokens: 999_000, liveTokens: 999_000, overBudget: true } } });
		});
		// The room's own status says pages wait for Memorize too, as a room from before can.
		const statusReads = /\/api\/persistent-agents(\/[^/?]+\/status)?(\?|$)/;
		await page.route(statusReads, async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			const answer = await route.fetch();
			const body = await answer.json();
			const waits = (room: { status?: string }) => (room?.status === "ready" ? { ...room, status: "needs_absorb" } : room);
			await route.fulfill({ response: answer, json: Array.isArray(body) ? body.map(waits) : waits(body) });
		});
		try {
			await openAllRooms(page, baseUrl);
			const door = page.locator(".persistent-agent-card").filter({ hasText: OTHER });
			await door.waitFor({ timeout: 15_000 });
			assert(!gone.test(await door.innerText()), `its door names none of them, got ${JSON.stringify(await door.innerText())}`);

			await page.locator(".persistent-agent-card").filter({ hasText: OTHER }).getByRole("link").click();
			await page.locator("textarea").first().waitFor({ timeout: 15_000 });
			await openRoomPanel(page, "Memory");
			const full = memoryPanel(page).locator(".memory-foot").getByRole("button", { name: "Memory is full: forget notes or raise its limit", exact: true });
			await full.waitFor({ timeout: 15_000 });
			assert(await inOneLine(full), "the line fits the panel, whole");
			await full.click();
			await page.locator(".room-settings-section:not([hidden]) .memory-budget-over").waitFor({ timeout: 10_000 });
			await page.keyboard.press("Escape");
			await page.locator(".settings-dialog-nav-item").first().waitFor({ state: "detached", timeout: 10_000 });
			await openSettingsHere(page);
			const title = page.locator(".settings-dialog-title-row").first();
			await title.waitFor({ timeout: 10_000 });
			const badges = await page.locator(".room-settings-status").allInnerTexts();
			assert(badges.length === 0 && !gone.test(await title.innerText()), `Room settings names no Memorize beside the room's name, got ${JSON.stringify(badges)} "${await title.innerText()}"`);
			await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Memory$/ }).first().click();
			const over = page.locator(".room-settings-section:not([hidden]) .memory-budget-over");
			await over.waitFor({ timeout: 10_000 });
			const line = await over.innerText();
			assert(/Above its budget\./.test(line) && !gone.test(line), `Room settings says it is above its budget and names none of them, got "${line}"`);
		} finally {
			await page.unroute(/\/memory\/entries(\?|$)/);
			await page.unroute(statusReads);
		}
	});

	await row("the switch is called Learning: on and off it says what that means, on a phone too, and stands nowhere else in the room; the Memory tab, Room settings' Memory page and Memory size keep Memory", async () => {
		const copy = await import("../../web-ui/src/memory-surface-copy.js");
		await openAllRooms(page, baseUrl);
		await enter();
		// The words themselves are this row's job: the labels are pinned as a person reads them.
		const readsHere = async (at: Page, on: boolean) => {
			await waitUntil(async () => (await learningShown(at)) === on, `the menu says ${on ? "on" : "off"}`);
			await openAddMenu(at);
			const title = await learningItem(at).getAttribute("title");
			assert(title === (on ? copy.MEMORY_SWITCH_ON_MEANS : copy.MEMORY_SWITCH_OFF_MEANS), `${on ? "on" : "off"}: the menu says what it means, got "${title}"`);
			assert((await learningItem(at).innerText()).trim() === "Learning", "its name is all it shows");
			await at.keyboard.press("Escape");
			await nothingUnderTheBox(at);
		};
		const flip = async (at: Page, on: boolean) => {
			await pressLearning(at);
			await waitUntil(async () => (await serverOn()) === on, `the server holds ${on ? "on" : "off"}`);
			await readsHere(at, on);
		};
		if (!(await serverOn())) await flip(page, true);
		await readsHere(page, true);
		await flip(page, false);
		await page.locator(".messages").getByText(copy.MEMORY_OFF_LINE, { exact: true }).waitFor({ timeout: 10_000 });
		// The memory beside the chat has no switch, on or off.
		assert(await memoryPanel(page).getByRole("switch").count() === 0 && !/Learning/.test(await memoryPanel(page).innerText()), "the room's memory says nothing of the switch");
		await memoryPanel(page).getByRole("button", { name: "More for memory", exact: true }).click();
		assert(await memoryPanel(page).getByRole("menuitemcheckbox").count() === 0, "nor does its menu");
		await page.keyboard.press("Escape");
		await openAddMenu(page);
		await learningItem(page).click();
		await waitUntil(async () => (await learningItem(page).getAttribute("aria-checked")) === "true", "the menu stays open as its switch moves");
		await page.keyboard.press("Escape");
		await readsHere(page, true);

		// What the room keeps is still Memory: its tab beside the chat, and Room settings' page.
		await closeRoomPanel(page);
		await openRoomPanel(page, "Memory");
		await page.locator(".att-head").getByRole("tab", { name: copy.MEMORY_TAB_LABEL }).waitFor({ timeout: 10_000 });
		assert(copy.MEMORY_TAB_LABEL === "Memory" && copy.ROOM_SETTINGS_MEMORY_PAGE_LABEL === "Memory", "the tab and Room settings' page are called Memory");
		await openSettingsHere(page);
		await page.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${copy.ROOM_SETTINGS_MEMORY_PAGE_LABEL}$`) }).first().click();
		await page.locator(".room-settings-section:not([hidden]) .settings-row-label").first().waitFor({ timeout: 10_000 });
		// Its size stands there only once it matters: nearly full, or chosen by the person.
		assert((await page.locator(".room-settings-section:not([hidden]) .settings-row-label").filter({ hasText: /^Memory (size|budget)$/ }).count()) === 0, "a small memory at its usual size says nothing of a size");
		await page.keyboard.press("Escape");
		await page.locator(".settings-dialog-nav-item").first().waitFor({ state: "detached", timeout: 10_000 });

		// A room is open in one place at a time: this page leaves it before the phone opens it.
		await openAllRooms(page, baseUrl);
		await page.waitForLoadState("networkidle");
		const phone = await browser!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		try {
			const small = await phone.newPage();
			await openAppHome(small, baseUrl);
			await small.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
			await small.locator("textarea").first().waitFor({ timeout: 15000 });
			await readsHere(small, true);
			await flip(small, false);
			await flip(small, true);
		} finally {
			await closeContext(phone);
		}
		await enter();
		await waitUntil(says(true), "back on the computer the switch reads on");
	});

	await closeContext(context);
	if (failures.length > 0) throw new Error(`${failures.length} of 10 rows failed`);
	console.log(`memory-switch-page-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`memory-switch-page-smoke FAILED: ${(error as Error).message}`);
	console.error(serverOutput.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
