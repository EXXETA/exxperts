// Going back to a room is instant, in the browser against a real spawned
// server on this computer, with a synthetic model. While every answer of the
// server is held back:
//
// - the room's last messages are painted within a few frames of the press, at
//   the place the person left them, with nothing to press in them, and they
//   stay at that place once the room has opened;
// - a message deleted here, or in another window, is not among them, and stays
//   away once the room has opened;
// - a conversation deleted in another window leaves nothing to show;
// - the words waiting in the room's box show in its frame, and are in its box
//   once it has opened.
//
// Keys typed straight through the opening of a room all land in its box.
//
// An answer still running as the person leaves lands in its room: it is there,
// once, when they go back.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Page, type Route } from "playwright";
import { DELETE_CONVERSATION, DELETE_CONVERSATION_TITLE } from "../../web-ui/src/forget-clears-words.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { fromMore } from "./smoke-message-menu.js";
import { chooseDeleteConversation, openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 20_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room switch instant ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-instant-ui-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const MODEL = { provider: "openai-compatible", model: "room-model" };
const ALDER = "Alder Notes";
const BIRCH = "Birch Plans";
const CEDAR = "Cedar Drafts";
// More turns than a room draws at once, so its first ones are drawn a moment later.
const TURNS = 11;
const saidIn = (room: string, turn: number) => `${room.split(" ")[0]} question ${turn}.`;
/** How many frames a room's last messages may take from the press: one to draw them, and room for a busy computer. */
const FRAMES = 4;
/** How far a message may stand from where it was. */
const NEAR_PX = 2;
// A message with this word is answered only once the smoke lets it go.
const HOLD_WORD = "hold-this-answer";
const HELD_ANSWER = "The answer that ran on its own.";
// And this one with a table too wide for a phone and some code, which find their last height only once they are drawn.
const WIDE_WORD = "compare-them";
const WIDE_ANSWER = "| Venue | Price | Seats | Projector | Lunch | From the station |\n| --- | --- | --- | --- | --- | --- |\n| **Casa do Rio** | €1,450 | 14 | Yes | No | 6 minutes |\n| **Quinta Verde** | €1,900 | 20 | Yes | Included | 35 minutes by taxi |\n\n```python\ndef per_person(total: float, people: int, vat: float = 0.23) -> float:\n    return round(total * (1 + vat) / people, 2)\n```\n\n";

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const held: (() => void)[] = [];
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const messages: any[] = JSON.parse(body || "{}").messages ?? [];
		// The room's state follows the person's message when it changed; it is no message of theirs.
		const newest = messages.filter((message) => message?.role === "user").map((message) => JSON.stringify(message.content ?? "")).filter((content) => !content.includes("# Room state")).at(-1) ?? "";
		const holds = newest.includes(HOLD_WORD);
		const base = { id: "cmpl_instant", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		const words = holds ? HELD_ANSWER : (newest.includes(WIDE_WORD) ? WIDE_ANSWER : "") + Array.from({ length: 6 }, (_, at) => `Line ${at + 1} of the answer, long enough to take its place in the chat.`).join("\n\n");
		const answer = () => {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: words }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 60, total_tokens: 210 } }));
			res.end("data: [DONE]\n\n");
		};
		if (holds) held.push(answer);
		else answer();
	});
});

/** A row's outcome: null when it holds, else what went wrong. */
type RowResult = string | null;
const failures: string[] = [];
async function row(name: string, run: () => Promise<RowResult>): Promise<void> {
	let failed: RowResult;
	try {
		failed = await run();
	} catch (error) {
		failed = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" / ") : String(error);
	}
	if (failed === null) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: ${failed}`);
		failures.push(name);
	}
}

// Counts the frames from a press until the next room's frame has messages in it. A string: the script's loader names
// functions with a helper the page lacks.
const RECORDER = `(() => {
	const s = window.__instant = { frames: null, waiting: false };
	window.addEventListener("click", () => { s.frames = null; s.waiting = true; let count = 0;
		const look = () => { count += 1; const turn = document.querySelector(".room-frame [data-turn]");
			if (turn && turn.getClientRects().length) { s.frames = count; s.waiting = false; } else if (count < 600) requestAnimationFrame(look); };
		requestAnimationFrame(look); }, true);
})();`;

const FRAME = ".room-frame";
const ROOM = ".workbench:not(.room-frame)";
const SHORT = 10_000;
const rowOf = (page: Page, room: string) => page.locator("aside.rooms-sidebar a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${room}$`) }) });
const wordsIn = (page: Page, where: string) => page.locator(`${where} .messages`).innerText();
/** The message at the top of what the person sees, and how far it is from the box's top. */
/** Where the chat stands: by the turn at its top, or by `at`, so one place reads the same where a turn's last pixels lie on the edge. */
const placeIn = (page: Page, where: string, at?: string) => page.evaluate(({ selector, at }) => {
	const box = document.querySelector<HTMLElement>(`${selector} .messages`)!;
	const top = box.getBoundingClientRect().top;
	const turn = [...box.querySelectorAll<HTMLElement>("[data-turn]")].find((one) => (at ? one.dataset.turn === at : one.getBoundingClientRect().bottom > top));
	return { turn: turn?.dataset.turn ?? "", from: turn ? turn.getBoundingClientRect().top - top : 0, toEnd: box.scrollHeight - box.scrollTop - box.clientHeight };
}, { selector: where, at });
const twoFrames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];
try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: MODEL.model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: "Room Model" }], maintenanceModel: MODEL.model });
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-instant" } });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn", PORT: String(port) }) as NodeJS.ProcessEnv });
	servers.push(server);
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const requestJson = async (pathname: string, init?: { method: string; body?: unknown }) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) } : {});
		return { status: response.status, body: (await response.json().catch(() => null)) as any };
	};
	const ids: Record<string, string> = {};
	for (const displayName of [ALDER, BIRCH, CEDAR]) {
		const created = await requestJson("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
		ids[displayName] = String(created.body?.agent?.id ?? "");
		if (created.status !== 201 || !ids[displayName]) throw new Error(`${displayName} was not made: ${created.status}`);
	}

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
		await context.addInitScript(RECORDER);
		const open = async () => {
			const opened = await context.newPage();
			await openAppHome(opened, baseUrl, rowOf(opened, ALDER));
			return opened;
		};
		const page = await open();
		const inRoom = async (where: Page, room: string) => {
			await waitUntil(() => new URL(where.url()).hash === `#/room/${ids[room]}`, `the address is ${room}'s`, SHORT);
			await where.locator(`${ROOM} .composer textarea[placeholder*="${room}"]`).waitFor({ timeout: SHORT });
		};
		const enter = async (where: Page, room: string) => {
			await rowOf(where, room).click();
			await inRoom(where, room);
		};
		const say = async (room: string, words: string) => {
			const answered = await page.locator(`${ROOM} .messages`).getByText("Line 6 of the answer").count();
			await page.locator(`${ROOM} .composer textarea`).fill(words);
			await sendFromBox(page);
			await waitUntil(async () => (await page.locator(`${ROOM} .messages`).getByText("Line 6 of the answer").count()) > answered, `"${words}" is answered`);
			await waitForTurnSettled(requestJson, ids[room]!, `"${words}" has settled`);
		};
		await enter(page, CEDAR);
		await say(CEDAR, saidIn(CEDAR, 1));
		await enter(page, BIRCH);
		for (const turn of [1, 2]) await say(BIRCH, saidIn(BIRCH, turn));
		await enter(page, ALDER);
		for (let turn = 1; turn <= TURNS; turn++) await say(ALDER, saidIn(ALDER, turn));

		/** Every request about rooms waits until `letGo`: what shows until then is what the page held. */
		const holdServer = async () => {
			const waiting: Route[] = [];
			let holding = true;
			const hold = (route: Route) => { if (holding) waiting.push(route); else void route.continue(); };
			await page.route("**/api/persistent-agents**", hold);
			await page.route("**/api/persistent-agents/**", hold);
			return {
				letGo: async () => {
					holding = false;
					for (const route of waiting.splice(0)) await route.continue().catch(() => undefined);
					await page.unroute("**/api/persistent-agents**", hold);
					await page.unroute("**/api/persistent-agents/**", hold);
				},
			};
		};
		/** Goes to `room` with the server's answers held; `look` reads the frame, then the room opens. */
		const backTo = async <T>(room: string, look: () => Promise<T>): Promise<T> => {
			const server = await holdServer();
			try {
				await rowOf(page, room).click();
				await page.locator(`${FRAME} .topbar .title`, { hasText: room }).waitFor({ timeout: SHORT });
				await twoFrames(page);
				return await look();
			} finally {
				await server.letGo();
				await inRoom(page, room);
				await twoFrames(page);
			}
		};

		await enter(page, BIRCH);
		await row("the room's last messages are painted within a few frames of the press, before the server answers", async () => {
			const seen = await backTo(ALDER, async () => ({ words: await wordsIn(page, FRAME), place: await placeIn(page, FRAME), frames: await page.evaluate(() => (window as any).__instant.frames as number | null) }));
			if (!seen.words.includes(saidIn(ALDER, TURNS))) return `the frame reads ${JSON.stringify(seen.words.slice(-200))}`;
			if (seen.place.toEnd > NEAR_PX) return `it stands ${seen.place.toEnd}px above the newest message`;
			return seen.frames !== null && seen.frames <= FRAMES ? null : `they took ${seen.frames} frames`;
		});
		await row("nothing in them can be pressed or take the keys", async () => {
			await enter(page, BIRCH);
			const loose = await backTo(ALDER, () => page.locator(`${FRAME} .messages`).evaluate((box) => [...box.querySelectorAll("button, a, input")].filter((one) => !one.closest("[inert]")).length));
			return loose === 0 ? null : `${loose} controls answer`;
		});
		await row("they stand where the person left them, and stay there once the room has opened", async () => {
			await waitUntil(async () => (await page.locator(`${ROOM} [data-turn]`).count()) === TURNS, "every turn is drawn");
			await page.locator(`${ROOM} .messages`).hover();
			await page.locator(`${ROOM} .messages`).evaluate((box) => { box.scrollTop = box.scrollHeight * 0.45; });
			await twoFrames(page);
			const left = await placeIn(page, ROOM);
			await enter(page, BIRCH);
			const inFrame = await backTo(ALDER, () => placeIn(page, FRAME, left.turn));
			const opened = await placeIn(page, ROOM, left.turn);
			// The turns drawn a moment later come in above, and the words the person reads stay.
			await waitUntil(async () => (await page.locator(`${ROOM} [data-turn]`).count()) === TURNS, "every turn is drawn again");
			await twoFrames(page);
			const settled = await placeIn(page, ROOM, left.turn);
			for (const [when, place] of [["in the frame", inFrame], ["as the room opens", opened], ["once every turn is drawn", settled]] as const) {
				if (place.turn !== left.turn || Math.abs(place.from - left.from) > NEAR_PX) return `${when}: ${JSON.stringify(place)}, left at ${JSON.stringify(left)}`;
			}
			return null;
		});

		const mine = (where: Page, words: string) => where.locator(`${ROOM} .bubble-row.user`).filter({ hasText: words });
		const deleteIn = async (where: Page, words: string) => {
			await fromMore(mine(where, words).first(), "Delete…");
			await where.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
			await where.locator(`${ROOM} .messages`).getByText(words, { exact: true }).waitFor({ state: "detached", timeout: SHORT });
		};
		await row("a room that answered meanwhile opens at that answer, though the person had scrolled up in it", async () => {
			await page.locator(`${ROOM} .composer textarea`).fill(`Go on by yourself, ${HOLD_WORD}.`);
			await page.keyboard.press("Enter");
			await waitUntil(() => held.length > 0, "the AI has the message");
			await page.locator(`${ROOM} .messages`).hover();
			await page.mouse.wheel(0, -900);
			await page.waitForTimeout(400);
			await enter(page, BIRCH);
			for (const answer of held.splice(0)) answer();
			await waitUntil(async () => (await requestJson(`/api/persistent-agents/${ids[ALDER]}/status`)).body?.unseenLandedAnswer, "the answer is there and unread");
			await page.locator(".rooms-sidebar-row.is-unseen").waitFor({ timeout: SHORT });
			await enter(page, ALDER);
			await page.locator(`${ROOM} .messages`).getByText(HELD_ANSWER, { exact: true }).waitFor({ timeout: SHORT });
			await page.waitForTimeout(500);
			const { toEnd } = await placeIn(page, ROOM);
			// As it was for the rows after this one.
			await deleteIn(page, `Go on by yourself, ${HOLD_WORD}.`);
			return toEnd <= NEAR_PX ? null : `it stands ${toEnd}px above the answer`;
		});

		const letGoOf = (room: string) => waitUntil(async () => !(await requestJson(`/api/persistent-agents/${ids[room]}/status`)).body?.activeLock, `the other window has let ${room} go`);
		await row("a message deleted here does not come back, before the room opens or after", async () => {
			const gone = saidIn(ALDER, TURNS);
			await deleteIn(page, gone);
			await enter(page, BIRCH);
			const framed = await backTo(ALDER, () => wordsIn(page, FRAME));
			if (framed.includes(gone)) return "it is in the frame";
			if (!framed.includes(saidIn(ALDER, TURNS - 1))) return `the frame reads ${JSON.stringify(framed.slice(-200))}`;
			return (await wordsIn(page, ROOM)).includes(gone) ? "it is in the room" : null;
		});
		await row("a message deleted in another window does not come back either", async () => {
			const gone = saidIn(ALDER, TURNS - 1);
			await enter(page, BIRCH);
			const other = await open();
			await enter(other, ALDER);
			await deleteIn(other, gone);
			await other.close();
			await letGoOf(ALDER);
			const framed = await backTo(ALDER, () => page.locator(FRAME).innerText());
			if (framed.includes(gone)) return "it is in the frame";
			return (await wordsIn(page, ROOM)).includes(gone) ? "it is in the room" : null;
		});
		await row("words left in a room's box show in its frame, and are in its box once it opens", async () => {
			const draft = "Half a thought about the oak.";
			await page.locator(`${ROOM} .composer textarea`).fill(draft);
			await enter(page, BIRCH);
			const framed = await backTo(ALDER, () => page.locator(`${FRAME} .composer textarea`).inputValue());
			if (framed !== draft) return `the frame's box holds ${JSON.stringify(framed)}`;
			const box = await page.locator(`${ROOM} .composer textarea`).inputValue();
			await page.locator(`${ROOM} .composer textarea`).fill("");
			return box === draft ? null : `the room's box holds ${JSON.stringify(box)}`;
		});
		await row("keys typed straight through the opening of a room all land in its box, in order", async () => {
			const typed = "The oak by the gate wants pruning before the first frost, and the hedge after it.";
			for (let round = 0; round < 12; round++) {
				const room = round % 2 ? ALDER : BIRCH;
				if (round % 4 > 1) {
					await page.evaluate(() => { location.hash = "#/rooms"; });
					await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: SHORT });
				}
				await rowOf(page, room).click();
				await page.keyboard.type(typed, { delay: 2 + (round % 5) * 2 });
				await inRoom(page, room);
				await twoFrames(page);
				const got = await page.locator(`${ROOM} .composer textarea`).inputValue();
				await page.locator(`${ROOM} .composer textarea`).fill("");
				if (got !== typed) return `round ${round + 1}: the box holds ${JSON.stringify(got)}`;
			}
			return null;
		});
		await row("an answer still running as the person leaves is in its room once, when they go back", async () => {
			await page.locator(`${ROOM} .composer textarea`).fill(`Please ${HOLD_WORD}.`);
			await sendFromBox(page);
			await waitUntil(() => held.length === 1, "the model is asked");
			await enter(page, BIRCH);
			held.splice(0).forEach((answer) => answer());
			await waitForTurnSettled(requestJson, ids[ALDER]!, "the answer has landed");
			await enter(page, ALDER);
			await page.locator(`${ROOM} .messages`).getByText(HELD_ANSWER).first().waitFor({ timeout: SHORT });
			await twoFrames(page);
			const counts = { asked: await page.locator(`${ROOM} .messages`).getByText(HOLD_WORD).count(), answered: await page.locator(`${ROOM} .messages`).getByText(HELD_ANSWER).count() };
			if (counts.asked !== 1 || counts.answered !== 1) return JSON.stringify(counts);
			// And in its copy too, at the next press.
			await enter(page, BIRCH);
			return (await backTo(ALDER, () => wordsIn(page, FRAME))).includes(HELD_ANSWER) ? null : "the next press shows the room without it";
		});
		await row("a conversation deleted in another window leaves nothing to show", async () => {
			await enter(page, CEDAR);
			await enter(page, BIRCH);
			const other = await open();
			await enter(other, CEDAR);
			await chooseDeleteConversation(other);
			await other.getByRole("alertdialog", { name: DELETE_CONVERSATION_TITLE }).getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await other.locator(`${ROOM} .messages`).getByText(saidIn(CEDAR, 1)).waitFor({ state: "detached", timeout: SHORT });
			await other.close();
			await letGoOf(CEDAR);
			const framed = await backTo(CEDAR, () => page.locator(FRAME).innerText());
			if (framed.includes(saidIn(CEDAR, 1))) return "it is in the frame";
			return (await page.locator(ROOM).innerText()).includes(saidIn(CEDAR, 1)) ? "it is in the room" : null;
		});
		await row("on a phone a place pressed while its room still opens is marked at once, and shown when the room is there", async () => {
			await page.setViewportSize({ width: 390, height: 844 });
			await page.evaluate(() => { location.hash = "#/rooms"; });
			const link = page.getByRole("link", { name: `Open ${ALDER}`, exact: true }).filter({ visible: true }).first();
			await link.waitFor({ timeout: SHORT });
			const server = await holdServer();
			let marked: string | null = null;
			try {
				await link.click();
				const files = page.locator(`${FRAME} .room-places`).getByRole("tab", { name: "Files", exact: true });
				await files.click({ timeout: SHORT });
				marked = await files.getAttribute("aria-selected");
			} finally {
				await server.letGo();
			}
			if (marked !== "true") return "the press leaves no mark";
			await page.locator(".attachments-panel").waitFor({ timeout: SHORT });
			const chosen = await page.locator(".room-places [aria-selected=true]").innerText();
			return chosen === "Files" ? null : `the room opens on ${chosen}`;
		});
		await row("on a phone a room not opened since the page loaded stands at its newest message, with a wide table above it", async () => {
			await page.setViewportSize({ width: 1280, height: 800 });
			await enter(page, BIRCH);
			await say(BIRCH, WIDE_WORD);
			await say(BIRCH, saidIn(BIRCH, 3));
			await page.setViewportSize({ width: 390, height: 664 });
			await page.evaluate(() => { location.hash = "#/rooms"; });
			await page.reload();
			await page.getByRole("link", { name: `Open ${BIRCH}`, exact: true }).filter({ visible: true }).first().click({ timeout: SHORT });
			await page.locator(`${ROOM} .composer textarea:enabled`).waitFor({ timeout: SHORT });
			await twoFrames(page);
			const { toEnd } = await placeIn(page, ROOM);
			return toEnd <= NEAR_PX ? null : `it stands ${toEnd}px above it`;
		});
		await closeContext(context);
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`room switch instant ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("room switch instant ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	for (const answer of held.splice(0)) answer();
	try { (gateway as any).closeAllConnections?.(); } catch {}
	try { gateway.close(); } catch {}
	for (const server of servers) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
