// The newest message and its answer are always on the page. A long chat draws its oldest turns only as the reader
// comes near them (draw-turns.ts), and while they wait the chat can go on in a new part, by this window or another:
// then the messages that waited have moved, and nothing that comes after may wait in their place.
//
// Run: node scripts/run-smokes.mjs chat-goes-on-ui   (from the repo root)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, roomShown } from "./smoke-open-app.js";
import { writeSegmentedConversation } from "./smoke-segments.js";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const TURNS = 60;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chat-goes-on-"));
const home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

const failures: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;
let failed: unknown;
const browser = await chromium.launch();
try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	// A small kept window, so a chat of short messages has something to shorten.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 5 } }), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const { setOneChat } = await import("../src/one-chat-switch.js");
	const longRoom = async (name: string): Promise<string> => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
		setOneChat(agentId, true);
		const live = Array.from({ length: TURNS }, (_, n) => ({ user: `${name} question ${n}?`, answer: `Answer ${n}. ${"It stands in the plan. ".repeat(20)}` }));
		await writeSegmentedConversation({ agentId, threadId: `c_${name.toLowerCase().replace(/\W/g, "")}`, cwd: root, segments: [], live });
		return agentId;
	};
	const rooms = { shortened: await longRoom("Shortened"), other: await longRoom("Otherwindow"), sending: await longRoom("Sending") };
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((response) => response.ok).catch(() => false), "the server is ready", 60_000);

	const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
	const turns = (page: Page) => page.locator(".messages:not(.kept-messages) .transcript-turn").count();
	/** The room open, with its oldest turns still waiting and the drawing at rest. */
	const open = async (roomId: string): Promise<Page> => {
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		await roomShown(page);
		let before = -1;
		await waitUntil(async () => { const now = await turns(page); const rests = now === before && now > 0; before = now; if (!rests) await page.waitForTimeout(500); return rests; }, "the drawing rests");
		if (before >= TURNS) throw new Error(`the oldest turns wait as the room opens, ${before} of ${TURNS} are drawn`);
		return page;
	};
	const asks = async (page: Page, roomId: string, text: string, answer: string) => {
		gateway.words = [answer];
		await page.locator("textarea").first().fill(text);
		await sendFromBox(page);
		await waitUntil(() => (gateway.said.at(-1) ?? "").includes(text), `"${text}" is asked`);
		await waitForTurnSettled(requestJson, roomId, `"${text}" is answered`);
	};
	const shows = async (what: string, page: Page, ...texts: string[]) => {
		for (const text of texts) {
			const seen = await page.locator(".messages").getByText(text, { exact: true }).last().waitFor({ timeout: 5_000 }).then(() => true, () => false);
			console.log(`  ${seen ? "ok  " : "FAIL"} ${what}: "${text}" is on the page`);
			if (!seen) failures.push(`${what}: ${text}`);
		}
	};
	/** Asks for something, and has the chat shortened after its answer: the chat goes on in a new part. */
	const goesOn = async (page: Page, roomId: string, text: string, answer: string) => {
		gateway.readTokens = 195_000;
		const summaries = gateway.summariesAsked;
		await asks(page, roomId, text, answer);
		await waitUntil(() => gateway.summariesAsked > summaries, "the chat is shortened", 30_000);
		gateway.readTokens = 150;
		await waitUntil(() => fs.existsSync(path.join(agentsRoot, roomId, "runtime", "segments")), "the chat goes on in a new part", 30_000);
		await page.waitForTimeout(1_000);
	};

	{
		const page = await open(rooms.shortened);
		await goesOn(page, rooms.shortened, "What is new?", "The first new answer.");
		await shows("a new part", page, "What is new?", "The first new answer.");
		await asks(page, rooms.shortened, "And after that?", "The second new answer.");
		await shows("a new part", page, "What is new?", "The first new answer.", "And after that?", "The second new answer.");
		// Looked for by its words, one of the first messages comes on the page, and the newest stay.
		await page.keyboard.press("ControlOrMeta+k");
		await page.keyboard.type("Shortened question 3?");
		await page.getByRole("option").filter({ hasText: "Shortened question 3?" }).first().click();
		await shows("a jump from the search", page, "Shortened question 3?", "And after that?", "The second new answer.");
		await page.close();
	}
	{
		const here = await open(rooms.other), there = await context.newPage();
		await there.goto(`${baseUrl}/#/room/${rooms.other}`);
		await roomShown(there);
		await goesOn(there, rooms.other, "What is new?", "The first new answer.");
		await shows("the window it was asked in", there, "What is new?", "The first new answer.");
		await here.bringToFront();
		await shows("the other window", here, "What is new?", "The first new answer.");
		await asks(there, rooms.other, "And after that?", "The second new answer.");
		await shows("the other window", here, "What is new?", "The first new answer.", "And after that?", "The second new answer.");
		await here.close();
		await there.close();
	}
	// The part closes while a message just sent is still on its way to its place: it goes there, and stays.
	// Who scrolls up meanwhile is not taken down again.
	for (const [wait, up] of [[0, false], [120, false], [1_500, false], [0, true]] as const) {
		const page = await context.newPage();
		await page.goto(`${baseUrl}/#/room/${rooms.sending}`);
		await roomShown(page);
		let moves = () => {};
		const moved = new Promise<void>((resolve) => { moves = resolve; });
		await page.route("**/earlier?before=*", async (route) => { await moved; await route.continue(); });
		await goesOn(page, rooms.sending, `What is new after ${wait}${up ? " more" : ""}?`, "The first new answer.");
		let answers = () => {};
		gateway.answers = new Promise<void>((resolve) => { answers = resolve; });
		gateway.words = ["The second new answer."];
		const text = `And after ${wait}${up ? " more" : ""}?`;
		await page.locator("textarea").first().fill(text);
		await page.evaluate((text) => {
			const tops: number[] = [], began = performance.now();
			(window as any).tops = tops;
			const film = { look() {
				const message = [...document.querySelectorAll(".messages:not(.kept-messages) .bubble.user")].filter((each) => each.textContent?.includes(text)).at(-1);
				if (message) tops.push(Math.round(message.getBoundingClientRect().top));
				if (performance.now() - began < 4_000) requestAnimationFrame(film.look);
			} };
			film.look();
		}, text);
		await sendFromBox(page);
		await page.waitForTimeout(wait);
		if (up) {
			await page.mouse.move(640, 300);
			await page.mouse.wheel(0, -40);
			await page.evaluate(() => { (window as any).tops.length = 0; });
		}
		moves();
		await page.waitForTimeout(2_000);
		answers();
		gateway.answers = Promise.resolve();
		await page.waitForTimeout(2_500);
		const tops = await page.evaluate(() => (window as any).tops as number[]);
		const oneWay = tops.length > 60 && tops.every((top, at) => at === 0 || (up ? top >= tops[at - 1]! - 1 : top <= tops[at - 1]! + 1));
		const straight = oneWay && (up || tops.at(-1)! < 270);
		console.log(`  ${straight ? "ok  " : "FAIL"} a part that closes ${wait} ms after a message is sent${up ? ", and the person scrolled up," : ""} moves nothing: ${tops.filter((top, at) => top !== tops[at - 1]).join(" ")}`);
		if (!straight) failures.push(`the message sent ${wait} ms before a part closes${up ? ", scrolled up" : ""}`);
		await page.close();
	}
} catch (error) {
	failed = error;
	console.log(output.join("").slice(-1500));
} finally {
	await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
if (failed) throw failed;
if (failures.length) throw new Error(`out of sight: ${failures.join("; ")}`);
console.log("chat goes on ui smoke passed");
