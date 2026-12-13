// Entering a room on a server slow to answer its connection: the room looks
// connected while that connection is still opening, as the leading chat tools
// do. None of the words a lost connection shows (Offline, Reconnecting…,
// Connection lost, Connected again.) appears between the click and the room's
// ready, nor after it, and the entry opens one room connection. Both ways in
// are covered: a room with no conversation yet (a new one is saved first) and
// one whose conversation is resumed. The neighbour: the same held connection
// that then fails for real does show a lost connection's words, so the room
// never stays dressed as connected after a failure, nor while it tries again.
// The page's room connections pass through a route that holds each one for
// HOLD_MS before reaching the server, as a busy server's slow upgrade does,
// and each save of a conversation for SAVE_HOLD_MS. An opening the server
// refuses leaves Home connected, as it was.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-entry-connecting-"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const ROOM = "Slow Door Room";
// A room with no conversation yet, for the opening the server refuses.
const REFUSED_ROOM = "Refused Door Room";
// The server's answer to that opening's save, which the page shows on Home.
const REFUSAL = "The conversation could not be saved.";
// A room with no conversation yet, for a message typed while its connection opens.
const TYPING_ROOM = "Typing Door Room";
const LOST_WORDS = ["Offline", "Reconnecting…", "Connection lost", "Connected again."];
// Well past any fixed cover a page might keep over a socket being replaced.
const HOLD_MS = 2000;
// After the room's ready: long enough for a late word to be drawn.
const SETTLE_MS = 1000;
// A busy server is slow to save the conversation an entry opens too: longer than Home's connection takes to close.
const SAVE_HOLD_MS = 1000;

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room entry connecting smoke skipped (Chromium not installed)");
		fs.rmSync(tempHome, { recursive: true, force: true });
		process.exit(0);
	}
}

// A signed-in provider, so the room has a model and can be entered.
const agentDir = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-codex": { type: "api_key", key: "sk-smoke" } }), { mode: 0o600 });

async function until(condition: () => boolean | Promise<boolean>, message: string, timeoutMs = 20_000): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		if (await condition()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(message);
}

type Door = "pass" | "fail";
type SaveDoor = "slow" | "refuse";
type Watched = {
	context: BrowserContext;
	page: Page;
	/** Room connections the page opened so far. */
	roomSockets: () => number;
	/** Ready frames the room's connections passed to the page. */
	roomReady: () => number;
	/** The words of each message the page sent through a room connection. */
	prompts: () => string[];
	/** What a held room connection does once its hold ends: reach the server, or close as a refused upgrade does. */
	setDoor: (door: Door) => void;
	/** What a conversation's save does: answer after SAVE_HOLD_MS, or be refused as a server error. */
	setSaveDoor: (door: SaveDoor) => void;
	/** Saves refused so far. */
	refusedSaves: () => number;
	/** Whether Home's newest live connection is open. */
	homeOpen: () => boolean;
	/** The lost connection's words the page showed since the last clear, in the order first seen. */
	seen: () => Promise<string[]>;
	clearSeen: () => Promise<void>;
	/** How often the lost connection's words went away again after showing. */
	lostWordsGone: () => Promise<number>;
};

async function openWatched(browser: Browser): Promise<Watched> {
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	let door: Door = "pass";
	let saveDoor: SaveDoor = "slow";
	let refusedSaves = 0;
	// Home's newest connection: one from before the sign-in's own navigation never reports its end.
	let home = { open: false };
	let roomSockets = 0;
	let roomReady = 0;
	const prompts: string[] = [];
	// Every change on the page: which of the lost connection's words it now shows. A string, so the
	// TypeScript runner adds no helper the page lacks.
	await context.addInitScript(`(() => {
		const words = ${JSON.stringify(LOST_WORDS)};
		const seen = [];
		window.seenWords = seen;
		// How often the words went away again once shown: a retry dressed as connected.
		window.lostWords = { shown: false, gone: 0 };
		new MutationObserver(() => {
			const text = document.body ? document.body.innerText : "";
			for (const word of words) if (text.includes(word) && !seen.includes(word)) seen.push(word);
			const any = words.some((word) => text.includes(word));
			if (any) window.lostWords.shown = true;
			else if (window.lostWords.shown) { window.lostWords.gone += 1; window.lostWords.shown = false; }
		}).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
	})()`);
	await context.routeWebSocket(/\/ws(\?|$)/, async (ws) => {
		if (!ws.url().includes("persistentAgentId=")) {
			const toServer = ws.connectToServer();
			toServer.onMessage((message) => ws.send(message));
			const thisHome = { open: true };
			home = thisHome;
			ws.onClose((code, reason) => {
				thisHome.open = false;
				void toServer.close({ code, reason }).catch(() => {});
			});
			return;
		}
		roomSockets += 1;
		// The page's socket stays connecting until the route reaches the server.
		await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
		if (door === "fail") {
			await ws.close({ code: 1006 }).catch(() => {});
			return;
		}
		const toServer = ws.connectToServer();
		toServer.onMessage((message) => {
			try { if (JSON.parse(String(message))?.type === "ready") roomReady += 1; } catch {}
			ws.send(message);
		});
		ws.onMessage((message) => {
			try {
				const frame = JSON.parse(String(message));
				if (frame?.type === "prompt") prompts.push(String(frame.shown?.text ?? frame.text));
			} catch {}
			toServer.send(message);
		});
	});
	await context.route(/\/api\/persistent-agents\/[^/]+\/threads\/[^/?]+$/, async (route) => {
		if (route.request().method() !== "PUT") return route.continue();
		if (saveDoor === "refuse") {
			refusedSaves += 1;
			return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: REFUSAL }) });
		}
		await new Promise((resolve) => setTimeout(resolve, SAVE_HOLD_MS));
		return route.continue();
	});
	const page = await context.newPage();
	page.on("pageerror", (error) => console.error(`[page] ${error.message}`));
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.waitForLoadState("networkidle");
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
	await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).waitFor({ timeout: 15_000 });
	return {
		context,
		page,
		roomSockets: () => roomSockets,
		roomReady: () => roomReady,
		prompts: () => [...prompts],
		setDoor: (next) => { door = next; },
		setSaveDoor: (next) => { saveDoor = next; },
		refusedSaves: () => refusedSaves,
		homeOpen: () => home.open,
		seen: () => page.evaluate(() => [...(window as unknown as { seenWords: string[] }).seenWords]),
		clearSeen: () => page.evaluate(() => { (window as unknown as { seenWords: string[] }).seenWords.length = 0; }),
		lostWordsGone: () => page.evaluate(() => (window as unknown as { lostWords: { gone: number } }).lostWords.gone),
	};
}

async function clickEnter(watched: Watched, room = ROOM): Promise<void> {
	await watched.page.locator(".persistent-agent-card").filter({ hasText: room }).locator(".door-link").first().click();
}

/** Into the room from Home through a held connection: its words from the click to its ready, and the room connections it opened. */
async function enterHeld(watched: Watched, label: string): Promise<{ words: string[]; sockets: number; waitedMs: number }> {
	await watched.clearSeen();
	const socketsBefore = watched.roomSockets();
	const readyBefore = watched.roomReady();
	const clickedAt = Date.now();
	await clickEnter(watched);
	await watched.page.locator(".topbar-actions").getByRole("button", { name: "Room settings", exact: true }).waitFor({ timeout: 15_000 });
	await until(() => watched.roomReady() > readyBefore, `${label}: the room's connection said ready`);
	const waitedMs = Date.now() - clickedAt;
	await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
	return { words: await watched.seen(), sockets: watched.roomSockets() - socketsBefore, waitedMs };
}

const failures: string[] = [];
async function row(name: string, run: () => Promise<string | null>): Promise<void> {
	let failed: string | null;
	try {
		failed = await run();
	} catch (error) {
		failed = (error as Error).message;
	}
	if (failed) {
		failures.push(`${name}: ${failed}`);
		console.log(`  FAIL ${name}: ${failed}`);
	} else console.log(`  ok  ${name}`);
}

let server: ChildProcessWithoutNullStreams | null = null;
try {
	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: { ...smokeHomeEnv(tempHome), PORT: String(port), ...SMOKE_SERVER_AUTH_ENV },
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 200 });
	const created = await authedFetch(`${baseUrl}/api/persistent-agents`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
	});
	const createdText = await created.text();
	assert(created.ok, `room create: ${created.status} ${createdText}`);
	const roomId = String((JSON.parse(createdText) as { agent?: { id?: string } }).agent?.id ?? "");
	assert(roomId, "the room was made with an id");
	const second = await authedFetch(`${baseUrl}/api/persistent-agents`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ displayName: REFUSED_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
	});
	assert(second.ok, `second room create: ${second.status}`);
	const third = await authedFetch(`${baseUrl}/api/persistent-agents`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ displayName: TYPING_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
	});
	assert(third.ok, `third room create: ${third.status}`);

	const browser = await chromium.launch();
	try {
		const watched = await openWatched(browser);
		try {
			await row(`a new conversation through a connection held ${HOLD_MS} ms: no lost connection's words, one room connection`, async () => {
				const entry = await enterHeld(watched, "new conversation");
				if (entry.waitedMs < HOLD_MS) return `the room was ready ${entry.waitedMs} ms after the click, inside the hold, so the row proves nothing`;
				if (entry.words.length > 0) return `the page showed ${entry.words.map((w) => `"${w}"`).join(", ")} while its connection was opening`;
				if (entry.sockets !== 1) return `entering opened ${entry.sockets} room connections`;
				return null;
			});
			await watched.page.goBack();
			await watched.page.locator(".persistent-agent-card").filter({ hasText: ROOM }).waitFor({ timeout: 15_000 });
			// The empty conversation went with the leave: a saved one with a question in it waits to be resumed.
			const seeded = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/threads/c_entry_0001`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "standby", origin: "home", items: [{ kind: "user", id: "u1", text: "Earlier question." }, { kind: "assistant", id: "a1", text: "Earlier answer." }] }) });
			assert(seeded.ok, `the conversation is saved, got ${seeded.status} ${await seeded.text()}`);
			await watched.page.reload();
			await watched.page.locator(".persistent-agent-card").filter({ hasText: ROOM }).waitFor({ timeout: 15_000 });
			await row(`its conversation resumed through a connection held ${HOLD_MS} ms: no lost connection's words, one room connection`, async () => {
				const entry = await enterHeld(watched, "resumed conversation");
				if ((await watched.page.getByText("Earlier answer.").count()) === 0) return "the room opened without its saved conversation, so it was not a resume";
				if (entry.waitedMs < HOLD_MS) return `the room was ready ${entry.waitedMs} ms after the click, inside the hold, so the row proves nothing`;
				if (entry.words.length > 0) return `the page showed ${entry.words.map((w) => `"${w}"`).join(", ")} while its connection was opening`;
				if (entry.sockets !== 1) return `entering opened ${entry.sockets} room connections`;
				return null;
			});
		} finally {
			await watched.context.close();
		}

		const refused = await openWatched(browser);
		try {
			await row("an opening the server refuses leaves Home connected", async () => {
				await until(() => refused.homeOpen(), "Home's live connection opened");
				refused.setSaveDoor("refuse");
				await clickEnter(refused, REFUSED_ROOM);
				await until(() => refused.refusedSaves() > 0, "the opening's save was refused");
				// The page has handled the refusal once Home shows it.
				await refused.page.getByText(REFUSAL).first().waitFor({ timeout: 10_000 });
				if (!refused.homeOpen()) return "Home was left without its live connection after the refused opening";
				if (refused.roomSockets() > 0) return `the refused opening opened ${refused.roomSockets()} room connection(s)`;
				return null;
			});
		} finally {
			await refused.context.close();
		}

		const typing = await openWatched(browser);
		try {
			await row("a message typed while the room's connection opens stays in the box with Send off, and goes once the connection is ready", async () => {
				const words = "Typed while it opens.";
				await clickEnter(typing, TYPING_ROOM);
				const box = typing.page.locator("textarea").first();
				await box.waitFor({ timeout: 15_000 });
				await box.fill(words);
				await box.press("Enter");
				const send = typing.page.locator("button.send-btn").first();
				const sendOff = await send.isDisabled();
				await new Promise((resolve) => setTimeout(resolve, 300));
				if (typing.roomReady() > 0) return "the room's connection was ready before the message was typed, so the row proves nothing";
				if (!sendOff) return "Send was on while the room's connection was still opening";
				if (typing.prompts().length > 0) return "the message went out before the room's connection was ready";
				if ((await box.inputValue()) !== words) return "the typed message left the box while the room's connection was opening";
				await until(() => typing.roomReady() > 0, "the room's connection said ready");
				await until(async () => !(await send.isDisabled()), "Send came on once the room's connection was ready");
				await send.click();
				await until(() => typing.prompts().includes(words), "the message went out once Send was pressed");
				if ((await box.inputValue()) !== "") return "the box still held the message after it was sent";
				return null;
			});
		} finally {
			await typing.context.close();
		}

		const failing = await openWatched(browser);
		try {
			await row(`a connection held ${HOLD_MS} ms that then fails: the page says the connection is lost, and keeps saying it through the next tries`, async () => {
				failing.setDoor("fail");
				await failing.clearSeen();
				const clickedAt = Date.now();
				await clickEnter(failing);
				await until(async () => (await failing.seen()).length > 0, "the page showed a lost connection's words after its connection failed", 15_000).catch(() => {});
				const words = await failing.seen();
				if (words.length === 0) return "no lost connection's words within 15 s of a failed connection";
				const shownAfterMs = Date.now() - clickedAt;
				if (shownAfterMs < HOLD_MS) return `a lost connection's word showed ${shownAfterMs} ms after the click, before the connection failed`;
				console.log(`      shown: ${words.join(", ")}`);
				// Two more tries, each held and failing as the first: the room is still down, so the words stay.
				const tries = failing.roomSockets();
				await until(() => failing.roomSockets() >= tries + 2, "two more tries", 30_000);
				await new Promise((resolve) => setTimeout(resolve, HOLD_MS + 500));
				const gone = await failing.lostWordsGone();
				if (gone > 0) return `the lost connection's words went away ${gone} time(s) while the room was still down`;
				return null;
			});
		} finally {
			await failing.context.close();
		}
	} finally {
		await browser.close();
	}

	if (failures.length > 0) {
		console.error(`room-entry-connecting smoke: ${failures.length} row(s) failed`);
		process.exitCode = 1;
	} else console.log("room-entry-connecting smoke: ok");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
