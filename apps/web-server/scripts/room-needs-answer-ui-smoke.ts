// A room whose question waits for the person, in the browser against a real
// spawned server, with one synthetic model whose answer asks to open a site,
// so a card waits and no room box starts. The card is always answered Not now,
// so nothing is fetched.
//
// On this computer, with two windows open:
// - the room's card on Rooms says "Waits for you" in place of Working, and
//   Resume steps back in to the card;
// - inside another room the sidebar's row for the room carries the orange dot named "Needs your input";
// - inside another room nothing lies over the chat where the list of rooms stands
//   beside it, open or folded: its row says it, and a screen reader hears which room
//   asks what. In a window too narrow for the list one note names the room and what
//   it asks, and takes no focus; Open goes to the card, and it answers nothing
//   itself; closed, or gone on its own after a while, it does not come back for that
//   question;
//   each window raises one system notification per wait under one tag for the
//   room, whatever number of reads follows: the room's own window as the card
//   comes, with the card's question as on main, any other window naming only
//   the room; a new wait raises them again;
// - the other window's All rooms, its pointer resting on what waits, says within seconds that the card was answered in the
//   room, and the row there turns into Answered in its place;
// - the mark goes once the card is answered, once the answer is stopped, and
//   once exxperts restarts, with no notice showing after the restart.
// On a shared server, the person whose answer asks sees "Waits for you", and
// another person in the room sees Working alone, with no notice and no
// notification.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { withoutNotOpenedYet } from "./not-opened-yet.js";
import { stateOf } from "./smoke-all-rooms.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { smokeServerArgs, startSmokeServer } from "./smoke-server-start.js";
import { allRoomsLink, openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { NOT_NOW, pageCardQuestion, roomNeedsAnswer } from "../src/room-box/card-text.js";
import { OPEN_TO_ANSWER_LINE, YOUR_TURN_MARK } from "../../web-ui/src/turn-running-words.js";

const waitUntil = waitEvery(100, 30_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room needs answer ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
// The test entry that makes a server shared, its person named by the `smoke_person` cookie.
const teamEntry = pathToFileURL(path.join(scriptDir, "team-room-shared-server.ts")).href;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-needs-answer-ui-")));

const MODEL = { provider: "openai-compatible", model: "room-model" };
// A message with this word makes the model ask to open a site, and with the longer one a second site once the first is
// answered; any other request is answered in words.
const ASK_WORD = "open-the-asked-site";
const ASK_TWICE_WORD = `${ASK_WORD}-and-another`;
const askedSite = (n: number) => `https://needs-answer-${n}.example.com/page`;
const LENA = "smoke-person-a";
const BEN = "smoke-person-b";

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = withoutNotOpenedYet(Array.isArray(parsed.messages) ? parsed.messages : []);
		// The person's newest asking message, and how often the model has spoken since.
		const asking = messages.map((message) => message?.role === "user" && JSON.stringify(message?.content ?? "").includes(ASK_WORD)).lastIndexOf(true);
		const spoken = asking < 0 ? 0 : messages.slice(asking + 1).filter((message) => message?.role === "assistant").length;
		const twice = asking >= 0 && JSON.stringify(messages[asking]?.content ?? "").includes(ASK_TWICE_WORD);
		const asks = asking >= 0 && (parsed.tools ?? []).length > 0 && (spoken === 0 || (twice && spoken === 1));
		const base = { id: "cmpl_needs_answer", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		if (asks) {
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_site_${Date.now()}`, type: "function", function: { name: "fetch_url", arguments: JSON.stringify({ url: askedSite(spoken + 1) }) } }] }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		} else {
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Done." }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 4, total_tokens: 154 } }));
		}
		res.end("data: [DONE]\n\n");
	});
});

/** A home whose AI setup is the synthetic gateway. */
function prepareHome(name: string, gatewayPort: number): { home: string; env: Record<string, string> } {
	const home = path.join(tempRoot, name);
	const agentDir = path.join(home, ".exxperts", "agent");
	const appRoot = path.join(home, ".exxperts", "app");
	const agentsRoot = path.join(appRoot, "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: MODEL.model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-needs-answer" } });
	write(path.join(agentDir, "settings.json"), { retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } } });
	write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: "Room Model" }], maintenanceModel: MODEL.model });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	return { home, env: { ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" } };
}

/** A server on `port` over `home`; `shared` loads the test entry that makes it a shared server. */
function startServer(home: string, env: Record<string, string>, port: number, shared: boolean, output: string[]): ChildProcessWithoutNullStreams {
	const fullEnv = smokeHomeEnv(home, { ...env, PORT: String(port) }) as NodeJS.ProcessEnv;
	let child: ChildProcessWithoutNullStreams;
	if (shared) {
		const args = smokeServerArgs(repoRoot, fullEnv, { imports: [teamEntry] });
		child = spawn(process.execPath, args, { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env: fullEnv }) as ChildProcessWithoutNullStreams;
	} else {
		child = startSmokeServer({ env: fullEnv });
	}
	child.stdout.on("data", (chunk) => output.push(String(chunk)));
	child.stderr.on("data", (chunk) => output.push(String(chunk)));
	return child;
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

/** The desktop app's notifications, as a window in the background would raise them: by title, line and tag. */
const NOTIFICATION_STAND_IN = `(() => {
	window.__notified = [];
	window.Notification = class { static permission = "granted"; onclick = null; constructor(title, options) { window.__notified.push({ title, body: (options && options.body) || "", tag: (options && options.tag) || "" }); } };
	// In the background unless a step brings it to the front.
	window.__focused = false;
	document.hasFocus = () => window.__focused === true;
	const desktop = () => document.documentElement && document.documentElement.classList.add("desktop-app");
	desktop();
	document.addEventListener("readystatechange", desktop);
})();`;

interface Window {
	page: Page;
	/** How many reads of the room list this window has had answered. */
	listReads: () => number;
	/** While held, this window's reads of the room list wait; letting go sends them on. */
	holdListReads: (hold: boolean) => void;
	listReadsHeld: () => number;
}

async function openWindow(context: BrowserContext, baseUrl: string): Promise<Window> {
	const page = await context.newPage();
	let reads = 0;
	const isListRead = (method: string, url: string) => method === "GET" && new URL(url).pathname === "/api/persistent-agents";
	page.on("requestfinished", (request) => {
		if (isListRead(request.method(), request.url())) reads += 1;
	});
	let holding = false;
	const held: (() => void)[] = [];
	await page.route(/\/api\/persistent-agents$/, (route) => {
		if (!holding || !isListRead(route.request().method(), route.request().url())) return route.fallback();
		held.push(() => void route.fallback().catch(() => {}));
	});
	await openAppHome(page, baseUrl);
	return {
		page,
		listReads: () => reads,
		holdListReads: (hold) => {
			holding = hold;
			if (!hold) for (const next of held.splice(0)) next();
		},
		listReadsHeld: () => held.length,
	};
}

const cardOf = (page: Page, room: string) => page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: room, exact: true }) });
// What its door says it is doing: the words under its name.
const badgesOf = (page: Page, room: string) => stateOf(cardOf(page, room));
const notified = (page: Page) => page.evaluate(() => (window as any).__notified as { title: string; body: string; tag: string }[]);
/** The note that the room asks something: its words are a live region, so a screen reader hears them too. */
const noticeOf = (page: Page, room: string) => page.locator(".room-asks-note").filter({ has: page.locator('p[role="status"]', { hasText: `${room} asks:` }) }).filter({ visible: true });
/** The same words where they are only heard, or seen too. */
const heardOf = (page: Page, room: string) => page.locator('.room-asks-note p[role="status"]', { hasText: `${room} asks:` });
/** Too narrow for the list of rooms, or as wide as before. */
const narrow = (page: Page) => page.setViewportSize({ width: 700, height: 900 });
const wide = (page: Page) => page.setViewportSize({ width: 1440, height: 900 });
const askPanel = (page: Page) => page.locator(".ask-panel");

async function toRooms(page: Page): Promise<void> {
	const back = page.getByRole("button", { name: "Back to rooms" });
	if (await back.count()) await back.first().click();
	else await allRoomsLink(page).click();
	await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15_000 });
}
async function enter(page: Page, room: string): Promise<void> {
	await cardOf(page, room).getByRole("link").click();
	await page.locator("textarea").first().waitFor({ timeout: 15_000 });
}
/** Sends the message whose answer asks to open a site (`twice`: then a second one), and waits for its card. */
async function ask(page: Page, twice = false): Promise<void> {
	await page.locator("textarea").first().fill(`Please read the page. ${twice ? ASK_TWICE_WORD : ASK_WORD}`);
	await sendFromBox(page);
	await askPanel(page).waitFor({ timeout: 20_000 });
}
/** Answers the card Not now once it takes a press; `next` is the site the answer asks next, whose card then shows. */
async function notNow(page: Page, next?: string): Promise<void> {
	await askPanel(page).locator('.rs-btn-primary[data-awake="1"]:not([aria-disabled="true"])').waitFor({ timeout: 15_000 });
	await askPanel(page).getByRole("button", { name: new RegExp(`^${NOT_NOW}`) }).click();
	if (next) await askPanel(page).filter({ hasText: new URL(next).host }).waitFor({ timeout: 15_000 });
	else await askPanel(page).waitFor({ state: "detached", timeout: 15_000 });
}
/** The window has had two more room-list reads answered than now: what it shows has met them. */
async function twoMoreReads(window: Window): Promise<void> {
	for (let read = 0; read < 2; read++) {
		const from = window.listReads();
		// The app reads the rooms again when the person comes back to the window.
		await window.page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
		await waitUntil(() => window.listReads() > from, "another read of the room list");
	}
}
/** Null when the room's card shows the mark alone, else what it shows. */
async function showsMark(page: Page, room: string): Promise<RowResult> {
	await waitUntil(async () => (await badgesOf(page, room)).includes(YOUR_TURN_MARK), `${room}'s card shows the mark`).catch(() => undefined);
	const badges = await badgesOf(page, room);
	if (JSON.stringify(badges) !== JSON.stringify([YOUR_TURN_MARK])) return `the card's badges read ${JSON.stringify(badges)}`;
	return null;
}
/** Null once the room's card has no mark, else what it still shows. */
async function markGone(page: Page, room: string): Promise<RowResult> {
	await waitUntil(async () => !(await badgesOf(page, room)).includes(YOUR_TURN_MARK), `${room}'s mark goes`).catch(() => undefined);
	const badges = await badgesOf(page, room);
	return badges.includes(YOUR_TURN_MARK) ? `the card still reads ${JSON.stringify(badges)}` : null;
}

const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const browser: Browser = await chromium.launch();
	try {
		/** A server and its rooms, each on the synthetic model. */
		const serve = async (name: string, shared: boolean, rooms: string[]) => {
			const { home, env } = prepareHome(name, gatewayPort);
			const port = await freePort();
			const baseUrl = `http://127.0.0.1:${port}`;
			const start = async () => {
				const child = startServer(home, env, port, shared, serverOutput);
				servers.push(child);
				await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), `${name}'s server is ready`, 60_000);
				return child;
			};
			let child = await start();
			const ids: Record<string, string> = {};
			for (const displayName of rooms) {
				const created = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
				const id = String(((await created.json().catch(() => null)) as any)?.agent?.id ?? "");
				if (created.status !== 201 || !id) throw new Error(`${displayName} was not made: ${created.status}`);
				const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${id}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: MODEL }) });
				if (!picked.ok) throw new Error(`${displayName} did not take the model: ${picked.status}`);
				ids[displayName] = id;
			}
			const requestJson = async (pathname: string) => {
				const response = await authedFetch(`${baseUrl}${pathname}`);
				return { status: response.status, body: await response.json().catch(() => null) };
			};
			return {
				baseUrl,
				ids,
				settled: (room: string) => waitForTurnSettled(requestJson, ids[room]!, `${room}'s answer has settled`),
				/** Stops the server as a quit does and starts it again on the same folder and port, the pages left open. */
				restart: async () => {
					await stopSmokeServer(child);
					child = await start();
				},
			};
		};

		// --- On this computer, two windows.
		const WAITING = "Waiting Room";
		const SECOND = "Second Room";
		const OTHER = "Other Room";
		const desk = await serve("desktop", false, [WAITING, SECOND, OTHER]);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.addInitScript(NOTIFICATION_STAND_IN);
		const tagOf = (room: string) => `needs-answer:${desk.ids[room]}`;
		/** The window's notifications from the `from`th on. */
		const notifiedSince = async (window: Window, from: number) => (await notified(window.page)).slice(from);
		const a = await openWindow(context, desk.baseUrl);
		await enter(a.page, WAITING);
		// This answer asks twice: the second question comes once the first is answered.
		await ask(a.page, true);
		await toRooms(a.page);
		const b = await openWindow(context, desk.baseUrl);

		await row("the room's card says it waits for an answer in place of Working, in both windows", async () => {
			return (await showsMark(a.page, WAITING)) ?? (await showsMark(b.page, WAITING));
		});
		await row("another room's card shows no mark", async () => {
			const badges = await badgesOf(a.page, OTHER);
			return badges.includes(YOUR_TURN_MARK) ? `it reads ${JSON.stringify(badges)}` : null;
		});
		await enter(a.page, OTHER);
		// Read at once: the notice leaves on its own a few seconds after it shows.
		const wanted = `${WAITING} asks: ${pageCardQuestion(new URL(askedSite(1)).host)}`;
		await row("beside the list of rooms, open or folded, nothing lies over the chat, and a screen reader hears which room asks what", async () => {
			await heardOf(a.page, WAITING).waitFor({ state: "attached", timeout: 15_000 });
			const over = async () => {
				const { width, height } = (await heardOf(a.page, WAITING).boundingBox()) ?? { width: 0, height: 0 };
				return width > 1 || height > 1 || (await a.page.locator(".room-asks-note :is(button, svg)").count()) > 0;
			};
			const heard = ((await heardOf(a.page, WAITING).textContent()) ?? "").trim();
			if (heard !== wanted) return `a screen reader hears ${JSON.stringify(heard)}`;
			if (await over()) return "it lies over the chat";
			await a.page.getByRole("button", { name: "Hide sidebar" }).click();
			const folded = await over();
			await a.page.getByRole("button", { name: /^Show sidebar/ }).click();
			return folded ? "it lies over the chat beside the folded list" : null;
		});
		await row("in a window too narrow for the list one note names the room and what it asks, and leaves the keys in the box", async () => {
			await a.page.locator(".composer-box textarea").first().focus();
			await narrow(a.page);
			await noticeOf(a.page, WAITING).waitFor({ timeout: 15_000 });
			const count = await noticeOf(a.page, WAITING).count();
			if (count !== 1) return `${count} notes`;
			const said = (await noticeOf(a.page, WAITING).locator("p").innerText()).trim();
			if (said !== wanted) return `it reads ${JSON.stringify(said)}, not ${JSON.stringify(wanted)}`;
			const buttons = await noticeOf(a.page, WAITING).getByRole("button").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
			if (JSON.stringify(buttons) !== JSON.stringify([`Open ${WAITING}`, "Close"])) return `its buttons are ${JSON.stringify(buttons)}`;
			const covers = await a.page.evaluate(() => {
				const note = document.querySelector(".room-asks-note.is-shown")!.getBoundingClientRect();
				return [...document.querySelectorAll(".topbar :is(button, a)")].map((one) => ({ is: one.textContent || one.getAttribute("aria-label"), at: one.getBoundingClientRect() }))
					.filter(({ at }) => at.width > 0 && at.left < note.right && at.right > note.left && at.top < note.bottom && at.bottom > note.top).map(({ is }) => is);
			});
			if (covers.length > 0) return `it covers ${covers.join(", ")}`;
			return (await a.page.evaluate(() => document.activeElement?.tagName)) === "TEXTAREA" ? null : "the keys left the message box";
		});
		await wide(a.page);
		await row("inside another room, the waiting room's row in the sidebar says that it waits, and the open room's row doesn't", async () => {
			const markOf = (room: string) => a.page.locator("aside.rooms-sidebar a.rooms-sidebar-row").filter({ has: a.page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${room}$`) }) }).locator(".rooms-sidebar-line").evaluateAll((lines) => lines.map((line) => (line as HTMLElement).dataset.words ?? ""));
			await waitUntil(async () => JSON.stringify(await markOf(WAITING)) === JSON.stringify(["Waits for you"]), "the waiting room's row is marked").catch(() => undefined);
			const marks = { waiting: await markOf(WAITING), open: await markOf(OTHER) };
			// The open room's row holds the first words of its last answer, where it has one, and no wait.
			return JSON.stringify(marks.waiting) === JSON.stringify(["Waits for you"]) && !/waits/i.test(marks.open.join(" ")) && marks.open.length <= 1 ? null : `the rows read ${JSON.stringify(marks)}`;
		});
		await row("its row in the sidebar steps back in to the card, saying all along that it waits, and the notice goes", async () => {
			// A page that never had the room open knows from the list alone that it waits.
			await a.page.reload();
			await a.page.locator("aside.rooms-sidebar a.rooms-sidebar-row", { hasText: WAITING }).locator("[data-words='Waits for you']").waitFor();
			await a.page.waitForTimeout(1_000);
			// Its chat is read a moment later, as on a busy computer. What the row says in every picture the browser draws until then:
			const CHAT_READ = "**/api/persistent-agents/*/threads/*";
			await a.page.route(CHAT_READ, (route) => setTimeout(() => void route.continue(), 400));
			await a.page.evaluate((name) => {
				const said: string[] = (window as unknown as { rowSaid: string[] }).rowSaid = [];
				const film = { look() {
					const line = [...document.querySelectorAll("aside.rooms-sidebar a.rooms-sidebar-row")].find((one) => one.querySelector(".rooms-sidebar-name")?.textContent === name)?.querySelector<HTMLElement>(".rooms-sidebar-line")?.dataset.words ?? "";
					if (said.at(-1) !== line) said.push(line);
					requestAnimationFrame(film.look);
				} };
				film.look();
			}, WAITING);
			await a.page.locator("aside.rooms-sidebar a.rooms-sidebar-row").filter({ has: a.page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${WAITING}$`) }) }).click();
			await askPanel(a.page).waitFor({ timeout: 20_000 });
			await a.page.waitForTimeout(500);
			await a.page.unroute(CHAT_READ);
			const said = await a.page.evaluate(() => (window as unknown as { rowSaid: string[] }).rowSaid);
			if (said.length !== 1) return `its row read ${JSON.stringify(said)}`;
			return (await heardOf(a.page, WAITING).count()) === 0 ? null : "the notice stays in the room";
		});
		await row("each window raises one notification for the wait, under the room's tag and in fixed words", async () => {
			await twoMoreReads(b);
			const [fromA, fromB] = [await notified(a.page), await notified(b.page)];
			const titled = [...fromA, ...fromB].every((note) => note.title === roomNeedsAnswer(WAITING) && note.tag === tagOf(WAITING));
			// A question can name words from the person's files: none of it stands on the screen outside the app.
			return fromA.length === 1 && fromB.length === 1 && titled && fromA[0]!.body === OPEN_TO_ANSWER_LINE && fromB[0]!.body === OPEN_TO_ANSWER_LINE ? null : `the windows raised ${JSON.stringify({ a: fromA, b: fromB })}`;
		});
		// The first card answered in the room, the second comes there; the person leaves with it waiting.
		const aBeforeSecond = (await notified(a.page)).length;
		await notNow(a.page, askedSite(2));
		await toRooms(a.page);
		await enter(a.page, OTHER);
		await narrow(a.page);
		await row("a second question in the same answer gets its own notice once the person has left, and its own notification", async () => {
			await noticeOf(a.page, WAITING).waitFor({ timeout: 15_000 }).catch(() => undefined);
			const notices = await noticeOf(a.page, WAITING).count();
			const shown = await notifiedSince(a, aBeforeSecond);
			return notices === 1 && shown.length === 1 && shown[0]!.tag === tagOf(WAITING) ? null : `${notices} notices, and the window raised ${JSON.stringify(shown)}`;
		});
		await row("the notice leaves on its own while the room still waits, and later reads do not bring it back", async () => {
			await waitUntil(async () => (await noticeOf(a.page, WAITING).count()) === 0, "the notice leaves", 15_000).catch(() => undefined);
			if ((await noticeOf(a.page, WAITING).count()) !== 0) return "the notice stays";
			await twoMoreReads(a);
			const notices = await noticeOf(a.page, WAITING).count();
			return notices === 0 ? null : `${notices} notices came back`;
		});
		await wide(a.page);
		await toRooms(a.page);
		await toRooms(b.page);
		const asked = cardOf(b.page, WAITING);
		await asked.getByText(YOUR_TURN_MARK).waitFor({ timeout: 15_000 });
		await cardOf(a.page, WAITING).getByRole("link").click();
		await askPanel(a.page).waitFor({ timeout: 20_000 });
		await asked.hover();
		await notNow(a.page);
		await row("the other window's All rooms follows an answer given in the room within seconds, its pointer still on the door", async () => {
			await waitUntil(async () => !(await badgesOf(b.page, WAITING)).includes(YOUR_TURN_MARK), "the door follows", 3_000);
			return null;
		});
		await toRooms(b.page);
		await desk.settled(WAITING);
		await toRooms(a.page);
		await row("once the card is answered, the mark goes in both windows", async () => (await markGone(a.page, WAITING)) ?? (await markGone(b.page, WAITING)));

		// A new wait raises its own notification; Resume steps back in, and Stop ends it.
		const [aBefore, bBefore] = [(await notified(a.page)).length, (await notified(b.page)).length];
		await enter(a.page, WAITING);
		await ask(a.page);
		await toRooms(a.page);
		// The other window, idle on Rooms since the last answer ended, reads the rooms again when the person comes back to it.
		await b.page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await row("a new wait shows the mark again and raises one more notification in each window", async () => {
			const marked = (await showsMark(a.page, WAITING)) ?? (await showsMark(b.page, WAITING));
			if (marked) return marked;
			await twoMoreReads(a);
			await twoMoreReads(b);
			const [fromA, fromB] = [await notifiedSince(a, aBefore), await notifiedSince(b, bBefore)];
			return fromA.length === 1 && fromB.length === 1 && [...fromA, ...fromB].every((note) => note.tag === tagOf(WAITING)) ? null : `the windows raised ${JSON.stringify({ a: fromA, b: fromB })}`;
		});
		await row("Resume steps back in to the waiting card", async () => {
			await cardOf(a.page, WAITING).getByRole("link").click();
			await askPanel(a.page).waitFor({ timeout: 20_000 });
			return null;
		});
		// The other window, in another room: the note leads to the card, and a closed one stays closed.
		await enter(b.page, OTHER);
		await narrow(b.page);
		await row("the note closes, and later reads do not bring it back", async () => {
			await noticeOf(b.page, WAITING).waitFor({ timeout: 15_000 });
			await noticeOf(b.page, WAITING).getByRole("button", { name: "Close" }).click();
			if ((await noticeOf(b.page, WAITING).count()) !== 0) return "it stays";
			await twoMoreReads(b);
			return (await noticeOf(b.page, WAITING).count()) === 0 ? null : "it came back";
		});
		await wide(b.page);
		await toRooms(b.page);
		await a.page.locator(".composer-box .stop-btn").click();
		await askPanel(a.page).waitFor({ state: "detached", timeout: 15_000 });
		await desk.settled(WAITING);
		await toRooms(a.page);
		await row("once the answer is stopped, the mark goes in both windows", async () => (await markGone(a.page, WAITING)) ?? (await markGone(b.page, WAITING)));

		// Another wait, then exxperts restarts.
		await enter(a.page, WAITING);
		await ask(a.page);
		await toRooms(a.page);
		await enter(a.page, OTHER);
		await narrow(a.page);
		await noticeOf(a.page, WAITING).waitFor({ timeout: 15_000 });
		await showsMark(b.page, WAITING);
		await desk.restart();
		await row("once exxperts restarts, the mark goes, and no notice shows", async () => {
			const gone = await markGone(b.page, WAITING);
			if (gone) return gone;
			await waitUntil(async () => (await noticeOf(a.page, WAITING).count()) === 0, "the notice goes").catch(() => undefined);
			return (await noticeOf(a.page, WAITING).count()) === 0 ? null : "a notice shows after the restart";
		});
		await wide(a.page);
		await toRooms(a.page);

		// A question that came while the window was in front: once the person has left the room and the window has gone to the background, its notification comes.
		const aBeforeFront = (await notified(a.page)).length;
		await a.page.evaluate(() => { (window as any).__focused = true; });
		await enter(a.page, WAITING);
		await ask(a.page);
		await toRooms(a.page);
		await a.page.evaluate(() => { (window as any).__focused = false; });
		await enter(a.page, OTHER);
		await narrow(a.page);
		await row("Open on the note goes to the room, its card still waiting for the answer", async () => {
			await noticeOf(a.page, WAITING).getByRole("button", { name: `Open ${WAITING}` }).click({ timeout: 15_000 });
			await askPanel(a.page).waitFor({ timeout: 20_000 });
			return (await noticeOf(a.page, WAITING).count()) === 0 ? null : "the note stays in the room";
		});
		await wide(a.page);
		await toRooms(a.page);
		await row("a question seen with the window in front notifies once the window has gone to the background", async () => {
			await twoMoreReads(a);
			const shown = await notifiedSince(a, aBeforeFront);
			return shown.length === 1 && shown[0]!.body === OPEN_TO_ANSWER_LINE && shown[0]!.tag === tagOf(WAITING) ? null : `the window raised ${JSON.stringify(shown)}`;
		});
		await cardOf(a.page, WAITING).getByRole("link").click();
		await notNow(a.page);
		await desk.settled(WAITING);
		await toRooms(a.page);

		// Two rooms wait when a window first reads them: each gets its notice in turn.
		for (const room of [WAITING, SECOND]) {
			await enter(a.page, room);
			await ask(a.page);
			await toRooms(a.page);
		}
		const c = await openWindow(context, desk.baseUrl);
		await enter(c.page, OTHER);
		await narrow(c.page);
		const anyNotice = noticeOf(c.page, WAITING).or(noticeOf(c.page, SECOND));
		await anyNotice.first().waitFor({ timeout: 15_000 });
		const firstTold = (await noticeOf(c.page, WAITING).count()) === 1 ? WAITING : SECOND;
		const secondTold = firstTold === WAITING ? SECOND : WAITING;
		await cardOf(a.page, firstTold).getByRole("link").click();
		await notNow(a.page);
		await desk.settled(firstTold);
		await toRooms(a.page);
		await row("two rooms waiting at once: once the first room's wait ends, the other room's notice shows", async () => {
			await noticeOf(c.page, secondTold).waitFor({ timeout: 20_000 }).catch(() => undefined);
			return (await noticeOf(c.page, secondTold).count()) === 1 ? null : `the window shows ${JSON.stringify(await anyNotice.allInnerTexts())}`;
		});
		await wide(c.page);
		await toRooms(c.page);
		await cardOf(a.page, secondTold).getByRole("link").click();
		await notNow(a.page);
		await desk.settled(secondTold);
		await toRooms(a.page);

		// A read of the rooms that began on Rooms ends after Resume opened the waiting room.
		const late = await openWindow(context, desk.baseUrl);
		await enter(a.page, WAITING);
		await ask(a.page);
		await toRooms(a.page);
		late.holdListReads(true);
		await late.page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await waitUntil(() => late.listReadsHeld() > 0, "the window's read of the rooms is held");
		await enter(late.page, WAITING);
		await askPanel(late.page).waitFor({ timeout: 20_000 });
		const readsBefore = late.listReads();
		late.holdListReads(false);
		await row("a read begun on Rooms that ends after Resume raises no notice inside the room", async () => {
			await waitUntil(() => late.listReads() > readsBefore, "the held read has ended");
			await late.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			const notices = await heardOf(late.page, WAITING).count();
			return notices === 0 ? null : "the room's own notice shows inside it";
		});
		await notNow(late.page);
		await desk.settled(WAITING);
		await closeContext(context);

		// --- On a shared server: Lena's answer asks; Ben is in the room too.
		const TEAM = "Team Room";
		const BENS = "Ben Room";
		const team = await serve("shared", true, [TEAM, BENS]);
		// A shared server starts with reading web pages off.
		const pagesOn = await authedFetch(`${team.baseUrl}/api/settings/web-search`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ webPages: true }) });
		if (!pagesOn.ok) throw new Error(`web pages could not be turned on: ${pagesOn.status}`);
		const personContext = async (person: string) => {
			const personal = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await personal.addCookies([{ name: "smoke_person", value: person, url: team.baseUrl }]);
			await personal.addInitScript(NOTIFICATION_STAND_IN);
			return personal;
		};
		const lenaContext = await personContext(LENA);
		const benContext = await personContext(BEN);
		const lena = await openWindow(lenaContext, team.baseUrl);
		const ben = await openWindow(benContext, team.baseUrl);
		await enter(lena.page, TEAM);
		await ask(lena.page);
		await toRooms(lena.page);
		await row("shared server: the person whose answer asks sees that it waits for their answer in place of Working", () => showsMark(lena.page, TEAM));
		// Ben's window, open on Rooms since before the answer began, reads the rooms again when he comes back to it.
		await ben.page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await row("shared server: another person sees Working alone", async () => {
			await waitUntil(async () => (await badgesOf(ben.page, TEAM)).includes("Working"), "Ben's card says Working").catch(() => undefined);
			await twoMoreReads(ben);
			const badges = await badgesOf(ben.page, TEAM);
			return JSON.stringify(badges) === JSON.stringify(["Working"]) ? null : `Ben's card reads ${JSON.stringify(badges)}`;
		});
		await row("shared server: another person gets no notice and no notification", async () => {
			await enter(ben.page, BENS);
			await twoMoreReads(ben);
			const notices = await heardOf(ben.page, TEAM).count();
			const shown = await notified(ben.page);
			return notices === 0 && shown.length === 0 ? null : `Ben has ${notices} notices and ${JSON.stringify(shown)}`;
		});
		await enter(lena.page, TEAM).catch(() => undefined);
		await notNow(lena.page).catch(() => undefined);
		await closeContext(lenaContext);
		await closeContext(benContext);
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`room-needs-answer ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("room-needs-answer ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (gateway as any).closeAllConnections?.(); } catch {}
	try { gateway.close(); } catch {}
	for (const server of servers) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
