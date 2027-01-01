// A chat that gets too long in the middle of an answer is shortened, and the
// answer goes on: the provider refuses the third of five steps as too long for
// what the model reads at once. Whatever becomes of the person's page meanwhile
// (it stays, closes before, during or after the shortening, is loaded again, or
// another window opens the room), the answer is one answer with one end: every
// step is asked for and runs once, stands in the conversation once, each call is
// counted once, and nothing says it was not answered. Stop during the shortening
// ends it for good. Where going on fails, the answer says that it stopped and
// the room isn't marked as done. A scheduled run, which has no page, goes on the
// same way.
//
// Run: node scripts/run-smokes.mjs answer-past-shortening-ui   (from the repo root)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, roomShown } from "./smoke-open-app.js";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const waitUntil = waitEvery(50);
const STEPS = ["Step one is done.", "Step two is done.", "Step three is done.", "Step four is done.", "Step five was the last."];
const TOO_LONG = "This model's maximum context length is 200000 tokens. Please reduce the length of the messages.";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-answer-past-shortening-"));
const home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: path.resolve(import.meta.dirname, "..", "..", "..") });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
const json = async (pathname: string, body?: unknown): Promise<any> => {
	const response = await authedFetch(`${baseUrl}${pathname}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const answer = await response.json();
	assert(response.ok, `${pathname}: ${response.status} ${JSON.stringify(answer).slice(0, 300)}`);
	return answer;
};

/** The room's next answer takes the five steps; its third request is refused as too long, and with `goesOn` false the one after the shortening too. */
function fiveSteps(goesOn = true): { asked: () => number; holdAt: (request: number) => { reached: () => boolean; release: () => void }; holdShortening: () => { reached: () => boolean; release: () => void } } {
	gateway.legs = STEPS.slice(0, 4).map((_, index) => [{ name: "memory_recall", arguments: { query: `thing ${index + 1}` } }]);
	gateway.legWords = STEPS.slice(0, 4);
	gateway.words = [STEPS[4]!];
	let asked = 0;
	const before = gateway.asked;
	let hold: { at: number; answers: Promise<void> } | undefined;
	gateway.refuses = () => {
		asked += 1;
		if (hold && asked + 1 === hold.at) gateway.answers = hold.answers;
		return asked === 3 || (!goesOn && asked === 4) ? TOO_LONG : undefined;
	};
	return {
		asked: () => gateway.asked - before,
		holdAt: (request) => {
			let release = () => {};
			hold = { at: request, answers: new Promise<void>((resolve) => { release = resolve; }) };
			return { reached: () => gateway.asked - before >= request, release };
		},
		holdShortening: () => {
			const summaries = gateway.summariesAsked;
			let release = () => {};
			gateway.others = new Promise<void>((resolve) => { release = resolve; });
			return { reached: () => gateway.summariesAsked > summaries, release };
		},
	};
}

/** The room's rows in Usage, one for each call of the model that was counted. */
const usageRows = (roomId: string): any[] => {
	const files = (fs.readdirSync(appDir, { recursive: true, encoding: "utf-8" }) as string[]).filter((name) => /usage[^/\\]*\.jsonl$/.test(name));
	return files.flatMap((name) => fs.readFileSync(path.join(appDir, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))).filter((row) => row.agent === roomId);
};

let server: ReturnType<typeof startSmokeServer> | undefined;
const browser = await chromium.launch();
let failed: unknown;
try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	// A small kept window, so a short conversation has something to shorten.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 5 } }), { mode: 0o600 });
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((response) => response.ok).catch(() => false), "the server is ready", 60_000);

	const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
	const openPage = async (roomId: string): Promise<Page> => {
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		await roomShown(page);
		return page;
	};
	const status = (roomId: string) => json(`/api/persistent-agents/${roomId}/status`);
	const idle = (roomId: string) => waitUntil(async () => (await status(roomId)).activeThread?.inFlight !== true, "the answer has ended", 30_000);
	const newRoom = async (name: string): Promise<{ roomId: string; page: Page }> => {
		const roomId = String((await json("/api/persistent-agents", { displayName: name, userName: "Robin", preferredUserAddress: "Robin" })).agent.id);
		const page = await openPage(roomId);
		Object.assign(gateway, { legs: [], legWords: [], words: [], refuses: undefined, answers: Promise.resolve(), others: Promise.resolve() });
		const asked = gateway.asked;
		await page.locator("textarea").first().fill("Hello.");
		await sendFromBox(page);
		await waitUntil(() => gateway.asked > asked, "the first message is asked");
		await page.locator(".messages").getByText("Done.", { exact: true }).waitFor({ timeout: 20_000 });
		await idle(roomId);
		return { roomId, page };
	};
	/** The room's one chat as it keeps it: the closed parts, then the open one. */
	const itemsOf = async (roomId: string): Promise<any[]> => {
		const threadId = (await status(roomId)).activeThread.threadId;
		const runtime = path.join(agentsRoot, roomId, "runtime"), closed = path.join(runtime, "segments", threadId);
		const files = [...(fs.existsSync(closed) ? fs.readdirSync(closed).filter((name) => /^\d+\.json$/.test(name)).sort().map((name) => path.join(closed, name)) : []), path.join(runtime, "threads", `${threadId}.json`)];
		return files.flatMap((file) => JSON.parse(fs.readFileSync(file, "utf8")).items ?? []);
	};
	const settled = async (roomId: string, asked: () => number) => {
		await waitUntil(async () => asked() >= 6 && (await status(roomId)).activeThread?.inFlight !== true, "all five steps are asked for and the answer has ended", 30_000);
		// Longer than the runtime takes to ask again on its own.
		await new Promise((resolve) => setTimeout(resolve, 700));
	};
	const wholeOnce = async (label: string, roomId: string, asked: () => number, rowsBefore: number) => {
		assert(asked() === 6, `${label}: the model is asked six times, one of them refused, got ${asked()}`);
		const items = await itemsOf(roomId);
		const said = items.filter((item) => item.kind === "assistant").map((item) => String(item.text ?? "")).join("\n");
		for (const step of STEPS) assert(said.split(step).length === 2, `${label}: ${JSON.stringify(step)} stands in the conversation once, got ${said.split(step).length - 1}: ${JSON.stringify(items.map((item) => `${item.kind} ${String(item.text ?? item.name ?? "").slice(0, 50)}`))}`);
		const steps = items.filter((item) => item.kind === "tool" && item.name === "memory_recall");
		assert(steps.length === 4 && steps.every((step) => step.status === "done"), `${label}: each step ran once, got ${JSON.stringify(steps.map((step) => [step.args, step.status]))}`);
		assert(!items.some((item) => item.kind === "system" && item.level === "error"), `${label}: nothing says that it was not answered, got ${JSON.stringify(items.filter((item) => item.kind === "system"))}`);
		const rows = usageRows(roomId).slice(rowsBefore).filter((row) => row.kind === "chat");
		assert(rows.length === 5, `${label}: each answered call is counted once, got ${JSON.stringify(rows)}`);
	};
	const showsTheEnd = async (label: string, page: Page) => {
		await page.locator(".messages").getByText(STEPS[4]!).waitFor({ timeout: 20_000 });
		await page.locator(".stop-btn").waitFor({ state: "detached", timeout: 20_000 });
		assert(await page.locator(".messages").getByText(STEPS[4]!).count() === 1, `${label}: the page shows the end once`);
		assert(await page.locator(".messages .failure-line").count() === 0, `${label}: the page shows no failure`);
	};

	/** The page is gone for the server too: an answer that ends before it notices still counts as seen. */
	const leave = async (page: Page) => {
		const left = () => output.join("").split("ws client disconnected").length;
		const before = left();
		await page.close();
		await waitUntil(() => left() > before, "the server sees that the page has gone", 20_000);
	};

	const cases: Array<[string, (page: Page, steps: ReturnType<typeof fiveSteps>, send: () => Promise<void>, roomId: string) => Promise<Page | undefined>]> = [
		["the page stays", async (page, _steps, send) => { await send(); return page; }],
		["the page closes before the shortening", async (page, steps, send) => {
			const second = steps.holdAt(2);
			await send();
			await waitUntil(second.reached, "the second step is asked for");
			await leave(page);
			second.release();
			return undefined;
		}],
		["the page closes during the shortening", async (page, steps, send) => {
			const shortening = steps.holdShortening();
			await send();
			await waitUntil(shortening.reached, "the chat is being shortened", 20_000);
			await page.getByText("Shortening the conversation so far").first().waitFor();
			assert(await page.locator(".stop-btn").count() === 1 && await page.locator(".messages .failure-line").count() === 0, "while the chat is shortened the page keeps Stop and shows no failure");
			await leave(page);
			shortening.release();
			return undefined;
		}],
		["the page closes once the answer goes on", async (page, steps, send) => {
			const fourth = steps.holdAt(5);
			await send();
			await waitUntil(fourth.reached, "the fourth step is asked for", 20_000);
			await leave(page);
			fourth.release();
			return undefined;
		}],
		["the page is loaded again during the shortening", async (page, steps, send) => {
			const shortening = steps.holdShortening();
			await send();
			await waitUntil(shortening.reached, "the chat is being shortened", 20_000);
			await page.reload();
			await roomShown(page);
			await page.locator(".stop-btn").waitFor({ timeout: 20_000 });
			shortening.release();
			return page;
		}],
		["another window opens the room once the answer goes on", async (_page, steps, send, roomId) => {
			const fourth = steps.holdAt(5);
			await send();
			await waitUntil(fourth.reached, "the fourth step is asked for", 20_000);
			const other = await openPage(roomId);
			await other.locator(".stop-btn").waitFor({ timeout: 20_000 });
			fourth.release();
			return other;
		}],
	];
	const wanted = process.env.ONLY;
	for (const [label, act] of cases) {
		if (wanted && !label.includes(wanted)) continue;
		const { roomId, page } = await newRoom(`Room ${cases.findIndex(([name]) => name === label) + 1}`);
		const rowsBefore = usageRows(roomId).length;
		const steps = fiveSteps();
		const watching = await act(page, steps, async () => {
			await page.locator("textarea").first().fill("Do the five steps.");
			await sendFromBox(page);
		}, roomId);
		await settled(roomId, steps.asked);
		if (watching) await showsTheEnd(label, watching);
		else {
			const unseen = (await status(roomId)).unseenLandedAnswer;
			assert(unseen?.terminalReason === "completed", `${label}: the room says that a finished answer waits, got ${JSON.stringify(unseen)}`);
		}
		await wholeOnce(label, roomId, steps.asked, rowsBefore);
		const again = await openPage(roomId);
		await showsTheEnd(`${label}, opened again`, again);
		await wholeOnce(`${label}, opened again`, roomId, steps.asked, rowsBefore);
		for (const open of context.pages()) await open.close();
		console.log(`ok - ${label}: one answer with all five steps`);
	}

	if (!wanted || wanted === "lines") {
		const { roomId, page } = await newRoom("Room lines");
		const summaries = gateway.summariesAsked, read = gateway.readTokens;
		for (const words of ["The first part.", "The second part.", "The third part."]) {
			// The third one reads more than fits, so the chat is shortened: with so short an answer, that message is the first one kept.
			if (words.includes("third")) gateway.readTokens = 190_000;
			gateway.words = [words.split(" ")[1]!];
			await page.locator("textarea").first().fill(words);
			await sendFromBox(page);
			await page.locator(".messages").getByText(words.split(" ")[1]!, { exact: true }).waitFor({ timeout: 20_000 });
			await idle(roomId);
		}
		await waitUntil(() => gateway.summariesAsked > summaries, "the chat is shortened", 20_000);
		gateway.readTokens = read;
		await page.locator(".stop-btn").waitFor({ state: "detached", timeout: 20_000 });
		gateway.words = ["Read: the last."];
		await page.locator("textarea").first().fill("And the last.");
		await sendFromBox(page);
		await page.locator(".messages").getByText("Read: the last.").waitFor({ timeout: 20_000 });
		const lines = await page.locator(".messages .chat-day").count();
		assert(lines === 1, `a shortened chat of one sitting has one line with its time, got ${lines}`);
		await page.close();
		console.log("ok - a shortened chat gets no line with the time in its middle");
	}

	if (!wanted || wanted === "stop") {
		const { roomId, page } = await newRoom("Room stop");
		const steps = fiveSteps();
		const shortening = steps.holdShortening();
		await page.locator("textarea").first().fill("Do the five steps.");
		await sendFromBox(page);
		await waitUntil(shortening.reached, "the chat is being shortened", 20_000);
		await page.locator(".stop-btn").click();
		await page.locator(".stop-btn").waitFor({ state: "detached", timeout: 20_000 });
		await idle(roomId);
		shortening.release();
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		assert(steps.asked() === 3, `Stop during the shortening: the model is not asked again, got ${steps.asked()}`);
		const items = await itemsOf(roomId);
		assert(!items.some((item) => STEPS.slice(2).some((step) => String(item.text ?? "").includes(step))), "Stop during the shortening: no further step");
		assert(await page.locator(".messages .failure-line").count() === 0, "Stop during the shortening: the page says it was stopped, not that it failed");
		// The room takes the next message.
		Object.assign(gateway, { legs: [], legWords: [], words: ["Here again."], refuses: undefined, others: Promise.resolve() });
		await page.locator("textarea").first().fill("Are you there?");
		await sendFromBox(page);
		await page.locator(".messages").getByText("Here again.").waitFor({ timeout: 20_000 });
		await page.close();
		console.log("ok - Stop during the shortening ends the answer for good");
	}

	for (const watched of [true, false]) {
		const label = `going on fails, ${watched ? "the page stays" : "the page is closed"}`;
		if (wanted && !label.includes(wanted)) continue;
		const { roomId, page } = await newRoom(`Room fails ${watched ? "seen" : "unseen"}`);
		const steps = fiveSteps(false);
		const shortening = steps.holdShortening();
		await page.locator("textarea").first().fill("Do the five steps.");
		await sendFromBox(page);
		await waitUntil(shortening.reached, "the chat is being shortened", 20_000);
		if (!watched) await page.close();
		shortening.release();
		await waitUntil(() => steps.asked() >= 4, "the model is asked again");
		await idle(roomId);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert(steps.asked() === 4, `${label}: a chat still too long is not asked a third time, got ${steps.asked()}`);
		if (watched) {
			await page.locator(".messages .failure-line").waitFor({ timeout: 10_000 });
			assert(await page.locator(".stop-btn").count() === 0, `${label}: the page is free again`);
		} else {
			const unseen = (await status(roomId)).unseenLandedAnswer;
			assert(unseen?.terminalReason === "failed", `${label}: the room doesn't say it is done, got ${JSON.stringify(unseen)}`);
		}
		const items = await itemsOf(roomId);
		assert(items.some((item) => item.kind === "system" && item.level === "error"), `${label}: the conversation says that the answer stopped, got ${JSON.stringify(items.map((item) => [item.kind, item.level, String(item.text ?? "").slice(0, 60)]))}`);
		if (watched) await page.close();
		console.log(`ok - ${label}: it says so`);
	}

	if (!wanted || wanted === "scheduled") {
		const { roomId, page } = await newRoom("Room scheduled");
		const threadId = (await status(roomId)).activeThread.threadId;
		await page.close();
		await waitUntil(async () => !(await status(roomId)).activeLock, "the room is free", 20_000);
		const rowsBefore = usageRows(roomId).length;
		const steps = fiveSteps();
		const { executePersistentRoomBackgroundPrompt } = await import("../src/persistent-room-background-execution.js");
		const ran = await executePersistentRoomBackgroundPrompt({ roomId, target: { kind: "resume-thread", threadId, model: { provider: "openai-compatible", model: "room-model" } }, prompt: "Do the five steps.", executionId: "past-shortening", agentDir } as any);
		assert(STEPS.every((step) => ran.assistantText.split(step).length === 2), `a scheduled run: its answer holds all five steps, got ${JSON.stringify(ran.assistantText)}`);
		assert(steps.asked() === 6, `a scheduled run: six requests, got ${steps.asked()}`);
		const said = (await itemsOf(roomId)).filter((item) => item.kind === "assistant").map((item) => String(item.text ?? "")).join("\n");
		assert(said.split(STEPS[4]!).length === 2, `a scheduled run: its end stands in the conversation once: ${JSON.stringify(said)}`);
		assert(usageRows(roomId).slice(rowsBefore).filter((row) => row.kind === "scheduled").length === 5, `a scheduled run: each answered call is counted once, got ${JSON.stringify(usageRows(roomId).slice(rowsBefore))}`);
		console.log("ok - a scheduled run goes on after the shortening");
	}
	console.log("answer-past-shortening-ui smoke passed");
} catch (error) {
	failed = error;
	throw error;
} finally {
	if (failed) console.error(output.join("").slice(-3000));
	await closeBrowser(browser);
	await stopSmokeServer(server);
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
