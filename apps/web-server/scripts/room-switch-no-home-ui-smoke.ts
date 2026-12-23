// Switching rooms, in the browser against a real spawned server on this
// computer, with a synthetic model. The page records what it shows at every
// animation frame and every change of the page, from the click to the next
// room's box; a switch fails on any record that shows All rooms (its heading
// or its room grid), or a box saying "Waiting for the connection…" or
// "Offline", in the room being left or the one opening.
//
// - A sidebar row from one room to another, at desktop and phone width; Back
//   and Forward between two rooms; the row of a room that waits for the person, by its dot; a room made from inside a
//   room; a room whose leave runs after a Remember that filled it; three rows
//   clicked in a row, which end in the last one with no error.
// - Opening a room from All rooms, Home and Usage shows no All rooms frame
//   once the room's frame has shown.
// - All rooms itself, from the sidebar and the top bar, shows All rooms.
// - The leave still ends before the next room opens: nothing of the next room
//   is asked of the server while the leave's save waits, and the box and the
//   room's lock are saved as before. A leave the server refuses keeps the room.
// - A room that can't open (no model can run it, its first save refused, gone
//   from the list) ends on All rooms as before, with its sentence, and nothing
//   of its opening left on screen.
// - Words typed in a next room's frame show once in the box of the room they
//   were typed for, and in no other room's, whichever way it opens: the pass,
//   All rooms then its address, a refused leave, back to the room being left,
//   on again before its leave ends, the same room pressed twice. Forgotten
//   from the room's card, they go with its conversation; deleted, with the
//   room, and a new room of its name opens with an empty box. Typed for a
//   full room while its leave waits, they are in its frame at the next press.
//
// The full rooms' rows run on a shared server: a desktop room has no Remember
// to fill it.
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
import { chromium, type Browser, type Locator, type Page, type Route } from "playwright";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { DELETE_CONVERSATION, DELETE_CONVERSATION_TITLE } from "../../web-ui/src/forget-clears-words.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { keepARoute } from "./smoke-keep-route.js";
import { NOT_NOW } from "../src/room-box/card-text.js";
import { INPUT_NEEDED_DOT } from "../../web-ui/src/turn-running-words.js";

const waitUntil = waitEvery(100, 30_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room switch no home ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-switch-ui-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// The room modules this script reads for the full room's memory work on this home.
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "openai-compatible", model: "room-model" };
// A model one room is given, and that the AI setup then loses.
const SPARE = { provider: MODEL.provider, model: "spare-model" };
// A newest message with this word is answered only when the smoke lets it go.
const HOLD_WORD = "hold-this-answer";
// A newest message with this word makes the model ask to open a site, so a card waits. It is answered Not now: nothing is fetched.
const ASK_WORD = "open-the-asked-site";
// What Remember gets from the model: a memory page.
const PAGE = "TITLE:\nThe plan\n\nSESSION_ARC:\nWe planned.\n\nBODY:\n- The plan holds.\n\nPARKED:\nNone\n";

const ALDER = "Alder Notes";
const BIRCH = "Birch Plans";
const CEDAR = "Cedar Drafts";
const DUNE = "Dune Ledger";
const FIR = "Fir Spare";
const GALE = "Gale Gone";
const HAZEL = "Hazel Refused";
const IRIS = "Iris Full";
const KESTREL = "Kestrel Full";
const MADE = "Juniper Made";
const LARCH = "Larch Full";

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const held: (() => void)[] = [];
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		const remember = body.includes("Checkpoint Compression Constitution");
		/** The newest message with this word has had no answer yet. */
		const unanswered = (word: string) => {
			const at = messages.map((message) => message?.role === "user" && JSON.stringify(message?.content ?? "").includes(word)).lastIndexOf(true);
			return !remember && at >= 0 && !messages.slice(at + 1).some((message) => message?.role === "assistant");
		};
		const holds = unanswered(HOLD_WORD);
		const asks = unanswered(ASK_WORD) && (parsed.tools ?? []).length > 0;
		const base = { id: "cmpl_switch", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		const answer = () => {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			if (asks) {
				res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_site", type: "function", function: { name: "fetch_url", arguments: JSON.stringify({ url: "https://room-switch.example.com/page" }) } }] }, finish_reason: null }] }));
				res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
				res.end("data: [DONE]\n\n");
				return;
			}
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: remember ? PAGE : "Done." }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 4, total_tokens: 154 } }));
			res.end("data: [DONE]\n\n");
		};
		if (holds) held.push(answer);
		else answer();
	});
});

/** The AI setup's models: the room model, and the spare one while `spare`. */
function writeModels(gatewayPort: number, spare: boolean): void {
	const models = [{ id: MODEL.model, name: "Room Model" }, ...(spare ? [{ id: SPARE.model, name: "Spare Model" }] : [])];
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: models.map((model) => ({ ...model, contextWindow: 200000, maxTokens: 4096 })) } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appRoot, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: models.map((model) => ({ modelId: model.id, label: model.name })), maintenanceModel: MODEL.model }, null, 2), { mode: 0o600 });
}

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
/** A step between rows: a failure is reported and the run goes on, so the rows after it still say what they find. */
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
	try {
		await run();
	} catch (error) {
		console.log(`  (step "${name}" failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
	}
}

const SHORT = 10_000;

// What the page shows, recorded at every animation frame (`frame`) and every change of the page while `on`, each at
// its time; `movedAt` is when the person last pressed or went Back or Forward. Only what is drawn counts: a room
// being left stays in the page, undisplayed, behind the next room's frame. A string: the script's loader names
// functions with a helper the page lacks.
const RECORDER = `(() => {
	const s = { on: false, shots: [], movedAt: null };
	window.__switchShots = s;
	const drawn = (element) => !!element && element.getClientRects().length > 0;
	const look = (frame) => {
		if (!s.on || !document.body) return;
		const text = document.body.innerText || "";
		const allRooms = drawn(document.querySelector(".landing-grid")) || [...document.querySelectorAll("h1")].some((h) => drawn(h) && h.textContent.trim() === "All rooms");
		const waiting = [...document.querySelectorAll('textarea[placeholder^="Waiting for the connection"]')].some(drawn) || text.includes("Waiting for the connection");
		const offline = /\\bOffline\\b/.test(text);
		const title = [...document.querySelectorAll(".topbar .title")].find(drawn);
		const sign = [...document.querySelectorAll(".room-frame .spinner")].some(drawn);
		s.shots.push({ allRooms, waiting, offline, sign, title: title ? title.textContent : null, hash: location.hash || "#/", at: performance.now(), movedAt: s.movedAt, frame });
	};
	const moved = () => { if (s.on) s.movedAt = performance.now(); };
	window.addEventListener("pointerdown", moved, true);
	window.addEventListener("popstate", moved, true);
	new MutationObserver(() => look(false)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
	const tick = () => { look(true); requestAnimationFrame(tick); };
	requestAnimationFrame(tick);
})();`;
type Shot = { allRooms: boolean; waiting: boolean; offline: boolean; sign: boolean; title: string | null; hash: string; at: number; movedAt: number | null; frame: boolean };
/** A room's frame shows its working sign from half a second after the press (in-room-chat.tsx), never sooner. */
const FRAME_SIGN_AFTER_MS = 500;

/** What the page showed from `act` until `arrived` holds, and two frames after. */
async function recordSwitch(page: Page, act: () => Promise<unknown>, arrived: () => Promise<unknown>): Promise<Shot[]> {
	await page.evaluate(() => { const s = (window as any).__switchShots; s.shots = []; s.movedAt = null; s.on = true; });
	await act();
	await arrived();
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	return page.evaluate(() => { const s = (window as any).__switchShots; s.on = false; return s.shots as Shot[]; });
}

/** What a switch must never show: All rooms, a box waiting for its connection, or the frame's working sign within half a
 *  second of the press. Null when none of it showed. */
function shownOnTheWay(shots: Shot[], { allRoomsBefore = false } = {}): RowResult {
	if (shots.length === 0) return "nothing was recorded";
	// From All rooms, the page is All rooms until the room's frame shows: only a return to it counts.
	const from = allRoomsBefore ? shots.findIndex((shot) => !shot.allRooms) : 0;
	if (from < 0) return "All rooms never gave way to the room";
	const later = shots.slice(from);
	const problems = [
		[later.filter((shot) => shot.allRooms).length, "All rooms"],
		[shots.filter((shot) => shot.waiting).length, '"Waiting for the connection…"'],
		[shots.filter((shot) => shot.offline).length, '"Offline"'],
		[shots.filter((shot) => shot.sign && shot.at - (shot.movedAt ?? shots[0]!.at) < FRAME_SIGN_AFTER_MS).length, "the working sign before half a second"],
	] as const;
	const seen = problems.filter(([count]) => count > 0).map(([count, what]) => `${what} in ${count} of ${shots.length} records`);
	return seen.length ? seen.join(", ") : null;
}

const side = (page: Page) => page.locator("aside.rooms-sidebar");
const rowOf = (page: Page, room: string) => side(page).locator("a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${room}$`) }) });
const pageLink = (page: Page, name: "All rooms" | "Home" | "Usage") => side(page).getByRole("navigation", { name: "Pages" }).getByRole("button", { name, exact: true });
const location = (page: Page) => new URL(page.url()).hash || "#/";
const allRoomsHeading = (page: Page) => page.getByRole("heading", { name: "All rooms", exact: true });
/** A row clicked as a person reaches it: at phone width the sidebar is a closed drawer, opened first. */
async function clickRow(page: Page, room: string): Promise<void> {
	const target = rowOf(page, room);
	await target.waitFor({ state: "attached", timeout: SHORT });
	if (!(await target.isVisible())) await page.getByRole("button", { name: "Show sidebar" }).first().click();
	await target.click();
}

/** What leaving a room for All rooms showed: the room, then All rooms at its address, and no other room's top bar. */
function leftForAllRooms(page: Page, shots: Shot[]): RowResult {
	if (location(page) !== "#/rooms") return `the address is ${location(page)}`;
	if (!shots[shots.length - 1]?.allRooms) return "the last record is not All rooms";
	const room = shots[0]?.title;
	const other = shots.filter((shot) => shot.title !== null && shot.title !== room);
	return other.length ? `another room's top bar showed on the way: ${JSON.stringify([...new Set(other.map((shot) => shot.title))])}` : null;
}
// The moves to All rooms, desktop and phone: what they showed, for the row on the room's box.
const toAllRooms: { desktop?: Shot[]; phone?: Shot[] } = {};

const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	writeModels(gatewayPort, true);
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-switch" } });
	write(path.join(agentDir, "settings.json"), { retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } } });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	let baseUrl = "";
	/** The server on this home, on a new port; `shared` makes it a shared server. */
	const startServer = async (shared: boolean) => {
		const port = await freePort();
		baseUrl = `http://127.0.0.1:${port}`;
		const env = { ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn", PORT: String(port) };
		const child = startSmokeServer({ env: smokeHomeEnv(home, env) as NodeJS.ProcessEnv }, { shared });
		servers.push(child);
		child.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		child.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
		return child;
	};
	const desktopServer = await startServer(false);
	const api = async (pathname: string, init?: { method: string; body?: unknown }) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) } : {});
		return { status: response.status, body: (await response.json().catch(() => null)) as any };
	};
	const ids: Record<string, string> = {};
	const makeRoom = async (displayName: string, model = MODEL) => {
		const created = await api("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
		const id = String(created.body?.agent?.id ?? "");
		if (created.status !== 201 || !id) throw new Error(`${displayName} was not made: ${created.status}`);
		const picked = await api(`/api/persistent-agents/${id}/models`, { method: "PUT", body: { conversation: model } });
		if (picked.status !== 200) throw new Error(`${displayName} did not take the model: ${picked.status}`);
		ids[displayName] = id;
	};
	for (const room of [ALDER, BIRCH, CEDAR, DUNE, GALE, HAZEL, IRIS, KESTREL, LARCH]) await makeRoom(room);
	await makeRoom(FIR, SPARE);
	const status = async (room: string) => (await api(`/api/persistent-agents/${ids[room]}/status`)).body;
	/** The room's own screen: its address, and its own box, not the box of the room before it. */
	const inRoom = async (page: Page, room: string) => {
		await waitUntil(() => location(page) === `#/room/${ids[room]}`, `the address is ${room}'s`, SHORT);
		await page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${room}"]`).waitFor({ timeout: SHORT });
	};
	/** A switch from where the page is: what it showed on the way, checked; null when the switch holds. */
	const switchShows = async (page: Page, to: string, act: () => Promise<unknown>, options?: { allRoomsBefore?: boolean }): Promise<RowResult> => {
		try {
			const shots = await recordSwitch(page, act, () => inRoom(page, to));
			return shownOnTheWay(shots, options);
		} catch (error) {
			const where = `the page is at ${location(page)}, its top bar ${JSON.stringify(await page.locator(".topbar .title").allInnerTexts())}, its alerts ${JSON.stringify(await page.locator('[role="alert"]').allInnerTexts())}`;
			throw new Error(`${error instanceof Error ? error.message.split("\n")[0] : String(error)}; ${where}`);
		}
	};

	const browser: Browser = await chromium.launch();
	try {
		const openDesktopPage = async (): Promise<Page> => {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await keepARoute(context);
			await context.addInitScript(RECORDER);
			const opened = await context.newPage();
			// The page's own connection is open before the first click: a room opened before it says it waits for it.
			let pageConnected = false;
			const devtools = await context.newCDPSession(opened);
			devtools.on("Network.webSocketHandshakeResponseReceived", () => { pageConnected = true; });
			await devtools.send("Network.enable");
			await openAppHome(opened, baseUrl);
			await waitUntil(() => pageConnected, "the page's connection is open", SHORT);
			return opened;
		};
		// The desktop server's page, then the shared server's.
		let page = await openDesktopPage();
		const backInto = async (room: string) => {
			await clickRow(page, room);
			await inRoom(page, room);
		};
		/** The room on a model no AI setup offers: its door can't open, and its gear still reaches Room settings from All rooms. */
		const withoutModel = async (room: string, door: Locator) => {
			(await import("../src/room-models.js")).writeRoomModels(ids[room]!, { conversation: { provider: "gone-provider", model: "gone-model" } });
			// The page reads its rooms again when its window takes the focus.
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await door.and(page.locator(".cant-open")).waitFor({ timeout: SHORT });
		};

		await row("from All rooms, a row opens its room with no All rooms once the room shows", async () =>
			switchShows(page, ALDER, () => clickRow(page, ALDER), { allRoomsBefore: true }));
		await row("desktop: a sidebar row goes from one room to the next in place", async () =>
			switchShows(page, BIRCH, () => clickRow(page, BIRCH)));
		await row("the next room's name is at the top from the moment the room left is gone", async () => {
			const shots = await recordSwitch(page, () => clickRow(page, CEDAR), () => inRoom(page, CEDAR));
			const first = shots.findIndex((shot) => shot.title !== BIRCH);
			if (first < 0) return "the room left never went";
			const other = shots.slice(first).filter((shot) => shot.title !== CEDAR);
			return other.length ? `after ${BIRCH} went, ${other.length} records showed ${JSON.stringify([...new Set(other.map((shot) => shot.title))])} at the top` : null;
		});
		await row("Back goes to the room before in place", async () => switchShows(page, BIRCH, () => page.goBack()));
		await row("Forward goes to the room after in place", async () => switchShows(page, CEDAR, () => page.goForward()));

		// --- The leave ends before the next room opens, and saves what it saved.
		const DRAFT = "Cedar's unsent line.";
		// A conversation with a message in it, which the leave saves.
		await step("Cedar holds a conversation", async () => {
			await page.locator("textarea").first().fill("Note the plan.");
			await sendFromBox(page);
			await page.getByText("Done.", { exact: true }).first().waitFor({ timeout: 20_000 });
			await page.locator(".send-btn").first().waitFor({ timeout: SHORT });
		});
		let slowLeave: Shot[] | undefined;
		let framedWhileLeaving: { titles: string[]; boxes: number; signs: number; leftMarks: string[]; hiddenTakesFocus: boolean[]; typedInFrame: string; hiddenBox: string } | undefined;
		let openedTakesFocus: boolean[] | undefined;
		// Typed from the press on, at once and while the leave saves: the next room's box takes all of it.
		const TYPED_AT_ONCE = "Dune, ";
		const TYPED_WHILE_SAVING = "the keys typed while Cedar saves.";
		let typedLands: { opened: string; afterRefresh: string } | undefined;
		await row("the leave ends before anything of the next room is asked", async () => {
			const threadSave = /\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/;
			let heldLeave: Route | undefined;
			const towardNext: string[] = [];
			const watchNext = (request: { url(): string; method(): string }) => {
				if (request.url().includes(ids[DUNE]!)) towardNext.push(`${request.method()} ${new URL(request.url()).pathname}`);
			};
			await page.route(threadSave, (route) => {
				if (!heldLeave && route.request().url().includes(ids[CEDAR]!) && route.request().postData()?.includes('"state":"standby"')) heldLeave = route;
				else void route.continue();
			});
			try {
				await page.locator("textarea").first().fill(DRAFT);
				await page.evaluate(() => { const s = (window as any).__switchShots; s.shots = []; s.on = true; });
				// Every request from the click on counts, those sent with the leave's save too.
				page.on("request", watchNext);
				await clickRow(page, DUNE);
				// Keys as a person types them, to whatever holds the focus: right after the press, and while the leave saves.
				await page.keyboard.type(TYPED_AT_ONCE);
				await waitUntil(() => !!heldLeave, "the leave's save reaches the server", SHORT);
				await page.keyboard.type(TYPED_WHILE_SAVING);
				// The page gets time to go on if it would, until the frame shows its working sign: nothing of the next room
				// may be asked until the leave ends.
				await page.locator(".room-frame .spinner").filter({ visible: true }).waitFor({ timeout: SHORT });
				const askedEarly = [...towardNext];
				framedWhileLeaving = { titles: await page.locator(".topbar .title").filter({ visible: true }).allInnerTexts(), boxes: await page.locator("textarea").filter({ visible: true }).count(), signs: await page.locator(".topbar .spinner").filter({ visible: true }).count(), leftMarks: await rowOf(page, CEDAR).locator(".rooms-sidebar-mark").evaluateAll((marks) => marks.map((mark) => mark.getAttribute("aria-label") ?? mark.textContent ?? "")), hiddenTakesFocus: await page.locator(".workbench:not(.room-frame)").evaluateAll((benches) => benches.map((bench) => !(bench as HTMLElement).inert)), typedInFrame: (await page.locator(".room-frame textarea").evaluateAll((boxes) => boxes.map((box) => (box as HTMLTextAreaElement).value))).join("|"), hiddenBox: (await page.locator(".workbench:not(.room-frame) textarea").evaluateAll((boxes) => boxes.map((box) => (box as HTMLTextAreaElement).value))).join("|") };
				await heldLeave!.continue();
				await inRoom(page, DUNE);
				openedTakesFocus = await page.locator(".workbench:not(.room-frame)").evaluateAll((benches) => benches.map((bench) => !(bench as HTMLElement).inert));
				// Once the room is connected (its box asks it), a status refresh: the page reads its rooms again on focus.
				const duneBox = page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${DUNE}"]`);
				const opened = await duneBox.inputValue();
				const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents" && response.request().method() === "GET", { timeout: SHORT });
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await listed;
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				typedLands = { opened, afterRefresh: await duneBox.inputValue() };
				await duneBox.fill("");
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				slowLeave = await page.evaluate(() => { const s = (window as any).__switchShots; s.on = false; return s.shots as Shot[]; });
				if (askedEarly.length) return `asked while the leave waited: ${askedEarly.join(", ")}`;
				return towardNext.length === 0 ? "the next room was never asked for" : null;
			} finally {
				page.off("request", watchNext);
				await page.unroute(threadSave);
			}
		});
		await row("a slow leave shows no All rooms, and the room left says nothing of its connection while it saves", async () =>
			slowLeave ? shownOnTheWay(slowLeave) : "the slow leave did not run");
		await row("while the leave saves, the next room's frame shows: its name at the top, its one box, and past half a second the working sign", async () => {
			if (!framedWhileLeaving) return "the slow leave did not run";
			const { titles, boxes, signs } = framedWhileLeaving;
			return titles.join() === DUNE && boxes === 1 && signs === 1 ? null : `the top bar read ${JSON.stringify(titles)}, with ${boxes} boxes and ${signs} working signs drawn`;
		});
		await row("keys typed from the press on land in the box shown, never in the hidden room left's", async () => {
			if (!framedWhileLeaving) return "the slow leave did not run";
			const { typedInFrame, hiddenBox } = framedWhileLeaving;
			if (hiddenBox !== DRAFT) return `the hidden room left's box holds ${JSON.stringify(hiddenBox)}`;
			return typedInFrame === TYPED_AT_ONCE + TYPED_WHILE_SAVING ? null : `the box shown holds ${JSON.stringify(typedInFrame)}`;
		});
		await row("the keys typed from the press are in the next room's box once it opens, and still after its first refresh", async () => {
			if (!typedLands) return "the slow leave did not run";
			const want = TYPED_AT_ONCE + TYPED_WHILE_SAVING;
			if (typedLands.opened !== want) return `the opened room's box holds ${JSON.stringify(typedLands.opened)}`;
			return typedLands.afterRefresh === want ? null : `after a refresh the box holds ${JSON.stringify(typedLands.afterRefresh)}`;
		});
		await row("while the leave saves, the room left's row in the sidebar says nothing of it", async () => {
			if (!framedWhileLeaving) return "the slow leave did not run";
			return framedWhileLeaving.leftMarks.length ? `the room left's row showed ${JSON.stringify(framedWhileLeaving.leftMarks)}` : null;
		});
		// Hidden is not enough where a browser keeps focus on a hidden element: the room left takes none, in any browser.
		await row("while the leave saves, nothing in the hidden room left can hold focus or take a key, and the next room's can once open", async () => {
			if (!framedWhileLeaving || !openedTakesFocus) return "the slow leave did not run";
			const { hiddenTakesFocus } = framedWhileLeaving;
			if (hiddenTakesFocus.length !== 1 || hiddenTakesFocus[0]) return `the hidden room's workbench, focusable: ${JSON.stringify(hiddenTakesFocus)}`;
			return openedTakesFocus.length === 1 && openedTakesFocus[0] ? null : `the opened room's workbench, focusable: ${JSON.stringify(openedTakesFocus)}`;
		});
		await row("the room left is saved as before: its conversation waits, its lock is let go, and its box comes back", async () => {
			const left = await status(CEDAR);
			if (left?.runtime?.state !== "standby") return `the room left is ${left?.runtime?.state}`;
			if (left?.activeLock) return `the room left still has a lock: ${JSON.stringify(left.activeLock)}`;
			await backInto(CEDAR);
			const box = await page.locator("textarea").first().inputValue();
			await page.locator("textarea").first().fill("");
			return box === DRAFT ? null : `the box holds ${JSON.stringify(box)}`;
		});
		await row("words typed, then a switch at once: they wait in the room's own box, a half-composed accent too", async () => {
			const cedarBox = page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${CEDAR}"]`);
			await cedarBox.click();
			await cedarBox.pressSequentially("Un caf");
			// The accent still being composed, as an input method shows it, when the row is pressed.
			await (await page.context().newCDPSession(page)).send("Input.imeSetComposition", { text: "é", selectionStart: 1, selectionEnd: 1 });
			const shown = await cedarBox.inputValue();
			await clickRow(page, BIRCH);
			await inRoom(page, BIRCH);
			await backInto(CEDAR);
			const back = await cedarBox.inputValue();
			await cedarBox.fill("");
			if (shown !== "Un café") return `[setup] the box showed ${JSON.stringify(shown)} as the row was pressed`;
			return back === "Un café" ? null : `back in ${CEDAR}, its box holds ${JSON.stringify(back)}`;
		});
		await row("All rooms chosen while the leave saves never shows the room left again, then shows All rooms", async () => {
			const threadSave = /\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/;
			let heldLeave: Route | undefined;
			await page.route(threadSave, (route) => {
				if (!heldLeave && route.request().url().includes(ids[CEDAR]!) && route.request().postData()?.includes('"state":"standby"')) heldLeave = route;
				else void route.continue();
			});
			try {
				await clickRow(page, DUNE);
				await waitUntil(() => !!heldLeave, "the leave's save reaches the server", SHORT);
				// Every record from the press on All rooms, through the held save, until All rooms shows.
				const shots = await recordSwitch(page, async () => {
					await pageLink(page, "All rooms").click();
					await waitUntil(async () => (await page.evaluate(() => { const s = (window as any).__switchShots; return s.movedAt === null ? 0 : s.shots.filter((shot: Shot) => shot.frame && shot.at >= s.movedAt).length; })) >= 10, "ten frames drawn after the press, the save still held", SHORT);
					await heldLeave!.continue();
				}, () => allRoomsHeading(page).waitFor({ timeout: SHORT }));
				const roomLeft = shots.filter((shot) => shot.title === CEDAR);
				if (roomLeft.length) return `the room left showed again in ${roomLeft.length} of ${shots.length} records`;
				return shots[shots.length - 1]?.allRooms ? null : "the last record is not All rooms";
			} finally {
				await page.unroute(threadSave);
			}
		});
		await row("Esc pressed on the next room's frame, or in the hidden room left's box, stops nothing of its answer", async () => {
			const threadSave = /\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/;
			const sent: string[] = [];
			// The room's socket is made as it opens, so the listener goes on before.
			const watch = (socket: { on(event: "framesent", listener: (frame: { payload: string | Buffer }) => void): unknown }) => socket.on("framesent", (frame) => sent.push(String(frame.payload)));
			page.on("websocket", watch);
			let heldSave: Route | undefined;
			try {
				await backInto(BIRCH);
				await page.locator("textarea").first().fill(`Keep going. ${HOLD_WORD}`);
				await sendFromBox(page);
				await waitUntil(() => held.length > 0, "the answer reaches the model", SHORT);
				// Leaving while it answers saves the conversation before the connection closes: that save is held.
				await page.route(threadSave, (route) => {
					if (!heldSave && route.request().url().includes(ids[BIRCH]!) && route.request().method() === "PUT") heldSave = route;
					else void route.continue();
				});
				await clickRow(page, DUNE);
				await waitUntil(() => !!heldSave, "the leave's save reaches the server", SHORT);
				await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
				const before = sent.length;
				await page.keyboard.press("Escape");
				// A browser may keep the hidden box focused, where Chromium lets it go: Esc sent to the box itself.
				await page.evaluate(() => document.querySelector(".composer-box textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
				await heldSave!.continue();
				await inRoom(page, DUNE);
				const pressed = sent.slice(before);
				const stops = pressed.filter((frame) => frame.includes('"type":"abort"'));
				return stops.length ? `Esc on the frame stopped the room left's answer: ${stops.join(", ")}` : null;
			} finally {
				page.off("websocket", watch);
				await page.unroute(threadSave);
				for (const answer of held.splice(0)) answer();
			}
		});

		// --- The row of a waiting room: Birch asks to open a site while the person is in another room. The app shows no card
		// for it, only the dot on Birch's row, so the row is the way there.
		await step("Birch asks while the person is elsewhere", async () => {
			await backInto(BIRCH);
			await page.locator("textarea").first().fill(`Please read the page. ${ASK_WORD}`);
			await sendFromBox(page);
			await page.locator(".ask-panel").waitFor({ timeout: 20_000 });
			await backInto(ALDER);
		});
		await row("the row of a room that waits for the person, its dot on it, goes to its room in place", async () => {
			const open = rowOf(page, BIRCH).filter({ has: page.getByRole("img", { name: INPUT_NEEDED_DOT, exact: true }) });
			await open.waitFor({ timeout: 30_000 });
			// While its question waits, the room's box hint doesn't name the room, so the row waits for the question.
			const shots = await recordSwitch(page, () => open.click(), async () => {
				await waitUntil(() => location(page) === `#/room/${ids[BIRCH]}`, `the address is ${BIRCH}'s`, SHORT);
				await page.locator(".workbench:not(.room-frame) .ask-panel").waitFor({ timeout: SHORT });
			});
			return shownOnTheWay(shots);
		});
		await step("Birch's question is answered Not now", async () => {
			const panel = page.locator(".ask-panel");
			await panel.locator('.rs-btn-primary[data-awake="1"]:not([aria-disabled="true"])').waitFor({ timeout: 15_000 });
			await panel.getByRole("button", { name: new RegExp(`^${NOT_NOW}`) }).click();
			await panel.waitFor({ state: "detached", timeout: 15_000 });
			await waitUntil(async () => (await status(BIRCH))?.activeThread?.inFlight !== true, "Birch's answer has ended", SHORT);
		});

		// --- A room made from inside a room.
		await row("a room made from inside a room opens in place", async () => {
			await side(page).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await dialog.getByRole("textbox", { name: "Room name" }).fill(MADE);
			await dialog.getByRole("textbox", { name: "Your name" }).fill("Synthetic User");
			const shots = await recordSwitch(page, () => dialog.getByRole("button", { name: "Create room", exact: true }).click(), async () => {
				await page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${MADE}"]`).waitFor({ timeout: SHORT });
				await waitUntil(() => location(page).startsWith("#/room/") && !location(page).includes(ids[BIRCH]!), "the address is the new room's", SHORT);
			});
			return shownOnTheWay(shots);
		});

		await row("three rows clicked in a row end in the last one, with no error", async () => {
			const shots = await recordSwitch(page, async () => {
				await clickRow(page, ALDER);
				await clickRow(page, CEDAR);
				await clickRow(page, DUNE);
			}, () => inRoom(page, DUNE));
			const shown = shownOnTheWay(shots);
			if (shown) return shown;
			await page.waitForTimeout(500);
			const alerts = await page.locator('[role="alert"]').allInnerTexts();
			if (alerts.length) return `an error shows: ${alerts.join(" | ")}`;
			return location(page) === `#/room/${ids[DUNE]}` ? null : `the address is ${location(page)}`;
		});

		// --- Rooms that can't open end on All rooms with their sentence.
		/** From a room, a row to `room`, which can't open: All rooms with `sentence`, and nothing of the room's opening left. */
		const endsOnAllRooms = async (room: string, sentence: string | null, click = () => clickRow(page, room)): Promise<RowResult> => {
			await click();
			await allRoomsHeading(page).waitFor({ timeout: SHORT });
			if (sentence !== null) await page.locator(".home-resume-error").filter({ hasText: sentence }).waitFor({ timeout: SHORT });
			await page.waitForTimeout(500);
			if (!(await allRoomsHeading(page).isVisible())) return "All rooms went away again";
			const frames = await page.locator(".topbar .title").count();
			if (frames) return `a room's top bar is left on screen: ${await page.locator(".topbar .title").first().innerText()}`;
			const shownSentence = await page.locator(".home-resume-error").allInnerTexts();
			if (sentence === null) return shownSentence.length ? `a sentence shows: ${shownSentence.join(" | ")}` : null;
			return shownSentence.length === 1 && shownSentence[0] === sentence ? null : `the sentences are ${JSON.stringify(shownSentence)}`;
		};
		await row("a room no model can run ends on All rooms with its sentence", async () => {
			writeModels(gatewayPort, false);
			const refusal = (await status(FIR))?.models?.conversation?.refusal;
			if (typeof refusal !== "string" || !refusal) return `the server gives no refusal: ${JSON.stringify(refusal)}`;
			return endsOnAllRooms(FIR, refusal);
		});
		await row("a room whose first save is refused ends on All rooms with the refusal", async () => {
			await backInto(ALDER);
			const refusal = "The smoke refuses this conversation.";
			const save = new RegExp(`/api/persistent-agents/${ids[HAZEL]}/threads/[^/]+$`);
			await page.route(save, (route) => route.request().method() === "PUT" ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: refusal }) }) : route.continue());
			try {
				return await endsOnAllRooms(HAZEL, refusal);
			} finally {
				await page.unroute(save);
			}
		});
		await row("a room gone from the list ends on All rooms", async () => {
			// The row clicks a room the page still lists after it went. A list read answered after the archive, such as a
			// refresh the move before sets off or the one the window's focus asks for below, would take its row away
			// first: reads pass until the archive, every one answered before it, and then wait until the click is in.
			const roomList = (url: URL) => url.pathname === "/api/persistent-agents";
			const held: Route[] = [];
			let hold = false;
			let passing = 0;
			await page.route(roomList, async (route) => {
				if (route.request().method() !== "GET") return route.continue();
				if (hold) return void held.push(route);
				passing += 1;
				try {
					await route.fulfill({ response: await route.fetch() });
				} finally {
					passing -= 1;
				}
			});
			const release = async () => {
				for (const route of held.splice(0)) await route.continue();
				await page.unroute(roomList);
			};
			try {
				await backInto(ALDER);
				hold = true;
				await waitUntil(() => passing === 0, "the room list reads before the archive are answered", SHORT);
				const archived = await api(`/api/persistent-agents/${ids[GALE]}/archive`, { method: "POST", body: { confirmation: `DELETE ${ids[GALE]}` } });
				if (archived.status !== 200) return `the room was not archived: ${archived.status}`;
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await waitUntil(() => held.length > 0, "the page asks for its room list again", SHORT);
				return await endsOnAllRooms(GALE, null, async () => {
					try {
						await clickRow(page, GALE);
					} finally {
						await release();
					}
				});
			} finally {
				await release();
			}
		});

		// --- All rooms itself.
		await row("All rooms from a room, by the sidebar, shows All rooms", async () => {
			await backInto(ALDER);
			toAllRooms.desktop = await recordSwitch(page, () => pageLink(page, "All rooms").click(), () => allRoomsHeading(page).waitFor({ timeout: SHORT }));
			return leftForAllRooms(page, toAllRooms.desktop);
		});
		await row("from Home and Usage, a row opens its room with no All rooms on the way", async () => {
			for (const [pageName, room] of [["Home", CEDAR], ["Usage", DUNE]] as const) {
				await pageLink(page, pageName).click();
				await waitUntil(() => location(page) === (pageName === "Home" ? "#/" : "#/dashboard"), `${pageName} is open`, SHORT);
				const shown = await switchShows(page, room, () => clickRow(page, room));
				if (shown) return `from ${pageName}: ${shown}`;
			}
			return null;
		});

		const CEDAR_WORDS = "Cedar's words, kept through a failed save.";
		await row("a leave whose save fails still goes on, and the room left comes back with its words", async () => {
			// Cedar holds a conversation, so its leave saves it.
			await backInto(CEDAR);
			const cedarBox = page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${CEDAR}"]`);
			await cedarBox.fill(CEDAR_WORDS);
			const threadSave = new RegExp(`/api/persistent-agents/${ids[CEDAR]}/threads/[^/]+$`);
			let failed = 0;
			await page.route(threadSave, (route) => {
				if (route.request().method() !== "PUT") return route.continue();
				failed += 1;
				return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The smoke fails this save." }) });
			});
			try {
				await backInto(ALDER);
			} finally {
				await page.unroute(threadSave);
			}
			if (failed === 0) return "[setup] the leave's save never reached the server";
			await backInto(CEDAR);
			const back = await cedarBox.inputValue();
			await cedarBox.fill("");
			return back === CEDAR_WORDS ? null : `back in ${CEDAR}, its box holds ${JSON.stringify(back)}`;
		});
		// The room left's save, held from the click on, for the rows below that move again before it ends.
		const holdCedarLeave = async () => {
			const threadSave = /\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/;
			let held: Route | undefined;
			await page.route(threadSave, (route) => {
				if (!held && route.request().url().includes(ids[CEDAR]!) && route.request().postData()?.includes('"state":"standby"')) held = route;
				else void route.continue();
			});
			return {
				reached: () => waitUntil(() => !!held, "the leave's save reaches the server", SHORT),
				release: async () => {
					await held?.continue();
					await page.unroute(threadSave);
				},
			};
		};
		const frameShows = (room: string) => waitUntil(async () => (await page.locator(".room-frame .title").filter({ visible: true }).allInnerTexts()).join() === room, `${room}'s frame shows`, SHORT);
		const boxOf = (room: string) => page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${room}"]`);
		const allRoomsNow = () => pageLink(page, "All rooms").click();
		const toAddress = (room: string) => page.evaluate((hash) => { window.location.hash = hash; }, `#/room/${ids[room]}`);
		// Every way words typed in a frame reach a room, each typed for one room: they show once, in that room's box (after
		// the words it already held, where `want` says), and in no other room's box. Each starts in Cedar, whose leave
		// saves its conversation, and holds that save from the click on where the path moves again before it ends.
		const DUNE_PARKED = "Dune's parked words, ";
		type WordPath = { path: string; room: string; typed: string; want?: string; go: () => Promise<string | null> };
		const wordPaths: WordPath[] = [
			{
				path: "the pass: the room it goes to",
				room: DUNE,
				typed: "Typed on the pass to Dune.",
				go: async () => {
					await backInto(CEDAR);
					const leave = await holdCedarLeave();
					try {
						await clickRow(page, DUNE);
						await leave.reached();
						await page.keyboard.type("Typed on the pass to Dune.");
					} finally {
						await leave.release();
					}
					await inRoom(page, DUNE);
					return null;
				},
			},
			{
				path: "All rooms chosen during the pass, then the room's address",
				room: DUNE,
				typed: "Typed for Dune before All rooms.",
				go: async () => {
					await backInto(CEDAR);
					const leave = await holdCedarLeave();
					try {
						await clickRow(page, DUNE);
						await leave.reached();
						await page.keyboard.type("Typed for Dune before All rooms.");
						await allRoomsNow();
					} finally {
						await leave.release();
					}
					await allRoomsHeading(page).waitFor({ timeout: SHORT });
					await toAddress(DUNE);
					await inRoom(page, DUNE);
					return null;
				},
			},
			{
				path: "back to the room being left: that room",
				room: CEDAR,
				typed: "Typed in Cedar's frame on the way back.",
				go: async () => {
					await backInto(CEDAR);
					const leave = await holdCedarLeave();
					try {
						await clickRow(page, DUNE);
						await leave.reached();
						await clickRow(page, CEDAR);
						await frameShows(CEDAR);
						await page.keyboard.type("Typed in Cedar's frame on the way back.");
					} finally {
						await leave.release();
					}
					await inRoom(page, CEDAR);
					return null;
				},
			},
			{
				path: "back to the room being left, then on to another before its leave ends: the room being left",
				room: CEDAR,
				typed: "Typed in Cedar's frame before going on to Dune.",
				go: async () => {
					await backInto(CEDAR);
					const leave = await holdCedarLeave();
					try {
						await clickRow(page, DUNE);
						await leave.reached();
						await clickRow(page, CEDAR);
						await frameShows(CEDAR);
						await page.keyboard.type("Typed in Cedar's frame before going on to Dune.");
						await clickRow(page, DUNE);
						await frameShows(DUNE);
					} finally {
						await leave.release();
					}
					await inRoom(page, DUNE);
					return null;
				},
			},
			{
				path: "the same room pressed twice: that room, after its parked words",
				room: DUNE,
				typed: "first press, second press.",
				want: `${DUNE_PARKED}first press, second press.`,
				go: async () => {
					await backInto(DUNE);
					await boxOf(DUNE).fill(DUNE_PARKED);
					await backInto(CEDAR);
					const leave = await holdCedarLeave();
					try {
						await clickRow(page, DUNE);
						await leave.reached();
						await frameShows(DUNE);
						await page.keyboard.type("first press, ");
						await clickRow(page, DUNE);
						await page.keyboard.type("second press.");
					} finally {
						await leave.release();
					}
					await inRoom(page, DUNE);
					return null;
				},
			},
		];
		// The rooms the paths go through, and two they never reach.
		const WORD_ROOMS = [ALDER, BIRCH, CEDAR, DUNE];
		const wordsLandOnce = (way: WordPath) =>
			row(`words typed in a frame, ${way.path}: once in its box, in no other room's`, async () => {
				const setup = await way.go();
				if (setup) return setup;
				const held: Record<string, string> = {};
				for (const room of WORD_ROOMS) {
					if ((await page.locator(".topbar .title").allInnerTexts()).join() !== room || (await page.locator(".room-frame").count()) > 0) await backInto(room);
					await waitUntil(async () => (await page.locator(".room-frame").count()) === 0, "the frame has gone", SHORT);
					held[room] = await boxOf(room).inputValue();
					if (room === way.room) await boxOf(room).fill("");
				}
				const elsewhere = WORD_ROOMS.filter((room) => room !== way.room && held[room]!.includes(way.typed));
				if (elsewhere.length) return `${elsewhere.join(", ")} hold them: ${JSON.stringify(elsewhere.map((room) => held[room]))}`;
				const want = way.want ?? way.typed;
				return held[way.room] === want ? null : `${way.room}'s box holds ${JSON.stringify(held[way.room])}`;
			});
		for (const way of wordPaths) await wordsLandOnce(way);
		await row("words typed in a frame for a room the move never reached go with its conversation when it is forgotten from its card", async () => {
			const FORGOTTEN = "Typed for Birch, then forgotten.";
			// Birch holds a conversation, so its card offers Forget.
			await backInto(BIRCH);
			await boxOf(BIRCH).fill("Birch's question.");
			await sendFromBox(page);
			await page.getByText("Done.", { exact: true }).first().waitFor({ timeout: 20_000 });
			await backInto(CEDAR);
			const leave = await holdCedarLeave();
			try {
				await clickRow(page, BIRCH);
				await leave.reached();
				await page.keyboard.type(FORGOTTEN);
				await allRoomsNow();
			} finally {
				await leave.release();
			}
			await allRoomsHeading(page).waitFor({ timeout: SHORT });
			const birchCard = page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: BIRCH, exact: true }) });
			// From the gear of a door that can't open: the room's model goes first, and comes back after.
			await withoutModel(BIRCH, birchCard);
			await birchCard.getByRole("button", { name: "Room settings" }).click();
			const settings = page.locator(".settings-dialog");
			await settings.getByRole("button", { name: "Archive or delete" }).click();
			await settings.getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			await waitUntil(async () => (await page.getByText(DELETE_CONVERSATION_TITLE).count()) === 0, "the question has gone", SHORT);
			await settings.getByRole("button", { name: "Close" }).first().click();
			await waitUntil(async () => (await page.getByRole("dialog").count()) === 0, "the room's settings have closed", SHORT);
			const back = await api(`/api/persistent-agents/${ids[BIRCH]}/models`, { method: "PUT", body: { conversation: MODEL } });
			if (back.status !== 200) return `[setup] ${BIRCH} did not take its model back: ${back.status}`;
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await waitUntil(async () => (await birchCard.and(page.locator(".cant-open")).count()) === 0, `${BIRCH}'s door opens again`, SHORT);
			await backInto(BIRCH);
			const box = await boxOf(BIRCH).inputValue();
			await boxOf(BIRCH).fill("");
			return box.includes(FORGOTTEN) ? `${BIRCH}'s fresh conversation's box holds them: ${JSON.stringify(box)}` : null;
		});
		await row("words typed in a frame for a room the move never reached go with the room when it is deleted, and a new room of its name opens with an empty box", async () => {
			const DELETED = "Typed for Dune, then deleted.";
			await backInto(CEDAR);
			const leave = await holdCedarLeave();
			try {
				await clickRow(page, DUNE);
				await leave.reached();
				await page.keyboard.type(DELETED);
				await allRoomsNow();
			} finally {
				await leave.release();
			}
			await allRoomsHeading(page).waitFor({ timeout: SHORT });
			const duneCard = page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: DUNE, exact: true }) });
			await withoutModel(DUNE, duneCard);
			await duneCard.getByRole("button", { name: "Room settings" }).click();
			await page.getByRole("button", { name: "Archive or delete" }).click();
			await page.locator(".settings-dialog").getByRole("button", { name: "Delete", exact: true }).click();
			await page.getByRole("alertdialog", { name: `Delete ${DUNE}?` }).getByRole("button", { name: "Delete room", exact: true }).click();
			await duneCard.waitFor({ state: "detached", timeout: 20_000 });
			const was = ids[DUNE];
			await makeRoom(DUNE);
			if (ids[DUNE] !== was) return `[setup] the new room's id is ${ids[DUNE]}, not the deleted room's ${was}`;
			// The page reads its rooms again when its window takes the focus.
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await duneCard.waitFor({ timeout: SHORT });
			await backInto(DUNE);
			const box = await boxOf(DUNE).inputValue();
			return box.includes(DELETED) ? `the new ${DUNE}'s box holds them: ${JSON.stringify(box)}` : null;
		});
		await closeContext(page.context());

		// --- Phone width: the sidebar is a drawer.
		const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		await phone.addInitScript(RECORDER);
		const phonePage = await phone.newPage();
		await openAppHome(phonePage, baseUrl);
		await step("phone: into a room", async () => {
			await clickRow(phonePage, ALDER);
			await inRoom(phonePage, ALDER);
		});
		await row("phone: a row in the drawer goes from one room to the next in place", async () =>
			switchShows(phonePage, CEDAR, () => clickRow(phonePage, CEDAR)));
		await row("phone: Back and Forward go between the two rooms in place", async () => {
			const back = await switchShows(phonePage, ALDER, () => phonePage.goBack());
			if (back) return `Back: ${back}`;
			const forward = await switchShows(phonePage, CEDAR, () => phonePage.goForward());
			return forward ? `Forward: ${forward}` : null;
		});
		await row("phone: All rooms from a room, by the top bar, shows All rooms", async () => {
			toAllRooms.phone = await recordSwitch(phonePage, () => phonePage.locator(".topbar .topbar-home-btn").click(), () => allRoomsHeading(phonePage).waitFor({ timeout: SHORT }));
			return leftForAllRooms(phonePage, toAllRooms.phone);
		});
		await row("the room left for All rooms says nothing of its connection on its way out either", async () => {
			if (!toAllRooms.desktop || !toAllRooms.phone) return "the moves to All rooms did not run";
			const said = Object.entries(toAllRooms).map(([what, shots]) => [what, shots.filter((shot) => shot.waiting || shot.offline).length] as const).filter(([, count]) => count > 0);
			return said.length ? said.map(([what, count]) => `${what}: in ${count} records`).join(", ") : null;
		});
		await closeContext(phone);

		// --- On a shared server, where a room still has Remember: the rooms it filled.
		await stopSmokeServer(desktopServer);
		await startServer(true);
		page = await openDesktopPage();
		// --- A room whose Remember filled it: its leave runs the full room's way. Its page holds the screen, so Back leaves it.
		/** `room` holds 19 remembered conversations and a Remember fills it: its full room's page shows. */
		const fillRoom = async (room: string) => {
			const agents = await import("../src/persistent-agents.js");
			const instance = agents.createPersistentAgentInstance(ids[room]!);
			const l1bPath = instance.l1bCurrentPath(instance.readAgentJson());
			const scaffold = fs.readFileSync(l1bPath, "utf-8");
			const recent = /^##\s+Recent Context\s*$/m.exec(scaffold)!;
			const entries = Array.from({ length: 19 }, (_, i) => `### RC-${String(i + 1).padStart(4, "0")} | CLOSED | 2026-09-18 | Earlier ${i + 1}\n\n**Session arc:** Session ${i + 1}.\n\n**Body:**\n- Point ${i + 1}.\n\n**Parked:**\nNone\n`).join("\n");
			fs.writeFileSync(l1bPath, `${scaffold.slice(0, recent.index + recent[0].length)}\n\n${entries}\n${scaffold.slice(recent.index + recent[0].length)}`, "utf-8");
			(await import("../src/persistent-room-maintenance-settings.js")).writePersistentRoomMaintenanceSettings(ids[room]!, { quickCheckpointAutoApply: true });
			await backInto(room);
			await page.locator("textarea").first().fill("The caterer is confirmed.");
			await sendFromBox(page);
			await page.getByText("Done.", { exact: true }).first().waitFor({ timeout: 20_000 });
			await page.getByRole("button", { name: "Remember", exact: true }).click({ timeout: 20_000 });
			await page.getByText(/now holds 20 conversations, as many as it can/).first().waitFor({ timeout: 30_000 });
		};
		await row("a full room's leave goes to the room before in place, its frame shown within a frame of Back while the leave waits", async () => {
			await backInto(DUNE);
			await fillRoom(KESTREL);
			const discard = new RegExp(`/api/persistent-agents/${ids[KESTREL]}/runtime/discard-empty-prepared-boundary$`);
			let heldDiscard: Route | undefined;
			await page.route(discard, (route) => { heldDiscard = route; });
			try {
				await page.evaluate(() => { const s = (window as any).__switchShots; s.shots = []; s.movedAt = null; s.on = true; });
				await page.goBack();
				await waitUntil(() => !!heldDiscard, "the full room's leave reaches the server", SHORT);
				const { shots: held, movedAt } = await page.evaluate(() => { const s = (window as any).__switchShots; return { shots: s.shots as Shot[], movedAt: s.movedAt as number | null }; });
				if (movedAt === null) return "Back was not recorded";
				// The frame that follows Back's own: by then the next room's name is at the top.
				const second = held.filter((shot) => shot.frame && shot.at >= movedAt)[1];
				if (!second) return "no second frame was recorded while the leave waited";
				if (second.title !== DUNE) return `the second frame after Back shows ${JSON.stringify(second.title)} at the top`;
				const atEnd = held[held.length - 1];
				if (atEnd?.title !== DUNE) return `while the leave waits the top bar reads ${JSON.stringify(atEnd?.title)}`;
				await heldDiscard!.continue();
				await inRoom(page, DUNE);
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				const shots = await page.evaluate(() => { const s = (window as any).__switchShots; s.on = false; return s.shots as Shot[]; });
				return shownOnTheWay(shots);
			} finally {
				await page.unroute(discard);
			}
		});
		const TYPED_FOR_DUNE = "Typed on the way to Dune.";
		let refusedRan = false;
		await row("a leave the server refuses keeps the full room on screen, with nothing of the next room left", async () => {
			await fillRoom(IRIS);
			const discard = new RegExp(`/api/persistent-agents/${ids[IRIS]}/runtime/discard-empty-prepared-boundary$`);
			let refused = 0;
			let heldRefusal: Route | undefined;
			await page.route(discard, (route) => {
				refused += 1;
				heldRefusal = route;
			});
			try {
				await page.goBack();
				await waitUntil(() => refused > 0, "the leave asks the server", SHORT);
				// Keys typed in the frame of the room Back went to, while the leave waits for its answer.
				await page.keyboard.type(TYPED_FOR_DUNE);
				await heldRefusal!.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The smoke refuses this." }) });
				// The screen stayed, so the address goes back to the room's.
				await waitUntil(() => location(page) === `#/room/${ids[IRIS]}`, "the address is the full room's again", SHORT);
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				const titles = await page.locator(".topbar .title").allInnerTexts();
				if (titles.length !== 1 || titles[0] !== IRIS) return `the top bar reads ${JSON.stringify(titles)}`;
				const fullPage = await page.getByText(/now holds 20 conversations, as many as it can/).count();
				if (!fullPage) return "the full room's page is gone";
				// The room kept is the one the frame covered: it takes clicks and keys again.
				const keptInert = await page.locator(".workbench:not(.room-frame)").evaluateAll((benches) => benches.map((bench) => (bench as HTMLElement).inert));
				if (keptInert.length !== 1 || keptInert[0]) return `the room kept's workbench, inert: ${JSON.stringify(keptInert)}`;
				const keptBox = await page.locator(".workbench:not(.room-frame) textarea").first().inputValue();
				if (keptBox.includes(TYPED_FOR_DUNE)) return `the room kept's box holds what was typed for ${DUNE}: ${JSON.stringify(keptBox)}`;
				refusedRan = true;
				return null;
			} finally {
				await page.unroute(discard);
			}
		});
		await wordsLandOnce({
			path: "a leave refused: the room it never reached",
			room: DUNE,
			typed: TYPED_FOR_DUNE,
			go: async () => {
				if (!refusedRan) return "[setup] the refused leave did not run";
				// The full room's own way on.
				await page.getByRole("dialog").getByRole("button", { name: "Back to rooms", exact: true }).click();
				await allRoomsHeading(page).waitFor({ timeout: SHORT });
				return null;
			},
		});
		await row("a full room's leave: words typed in its frame on the way back while that leave waits are still in its frame's box at the next press", async () => {
			const RETURN_WORDS = "Typed for Larch while its leave waited.";
			await backInto(ALDER);
			await fillRoom(LARCH);
			const discard = new RegExp(`/api/persistent-agents/${ids[LARCH]}/runtime/discard-empty-prepared-boundary$`);
			let held: Route | undefined;
			await page.route(discard, (route) => {
				held = route;
			});
			try {
				await page.goBack();
				await waitUntil(() => !!held, "the full room's leave asks the server", SHORT);
				await page.goForward();
				await frameShows(LARCH);
				await page.keyboard.type(RETURN_WORDS);
				await held!.continue();
			} finally {
				await page.unroute(discard);
			}
			// Full, the room can't open: All rooms says so, and the words wait for it.
			await page.getByRole("alert").filter({ hasText: `${LARCH} holds 20 remembered conversations` }).waitFor({ timeout: SHORT });
			// The next press on it from inside a room shows its frame, its box holding them.
			await backInto(CEDAR);
			const leave = await holdCedarLeave();
			let shown = "";
			try {
				await clickRow(page, LARCH);
				await leave.reached();
				await frameShows(LARCH);
				shown = await page.locator(".room-frame textarea").filter({ visible: true }).inputValue();
			} finally {
				await leave.release();
			}
			await allRoomsHeading(page).waitFor({ timeout: SHORT });
			return shown === RETURN_WORDS ? null : `${LARCH}'s frame's box holds ${JSON.stringify(shown)}`;
		});
		await closeContext(page.context());
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`room switch no home ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("room switch no home ui smoke: ok");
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
