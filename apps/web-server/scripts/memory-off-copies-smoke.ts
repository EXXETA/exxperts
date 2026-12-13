// A message sent with Memory off keeps Memory off in every copy the room or the
// page makes of it: held, handed back, not sent, queued again, over a reload.
// Off is sticky: where two copies of one message meet, off wins, and only the
// person's own new send goes with the switch as it is then. Each row ends with
// the room's own note of the message as it reached the assistant.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page, type BrowserContext } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, keptPort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { MEMORY_PAUSED, MEMORY_SWITCH_LABEL, MEMORY_SWITCH_OFF_LABEL } from "../../web-ui/src/memory-surface-copy.js";

const waitUntil = waitEvery(100);
// The switch under the message box reads one of these: on, on but paused, or off.
const SWITCH_ON: string[] = [MEMORY_SWITCH_LABEL, MEMORY_PAUSED];
const SWITCH_SHOWN = [...SWITCH_ON, MEMORY_SWITCH_OFF_LABEL];

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory off copies smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-memory-off-copies-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

/** Every file of the rooms with its words; one that goes while they are read is left out. */
const roomFiles = (): Array<{ file: string; text: string }> => fs.readdirSync(agentsRoot, { recursive: true }).map(String).flatMap((file) => {
	try {
		return [{ file, text: fs.readFileSync(path.join(agentsRoot, file), "utf8") }];
	} catch (error) {
		if (["ENOENT", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return [];
		throw error;
	}
});
const heldFiles = () => roomFiles().filter(({ file }) => file.includes("held-messages") && file.endsWith(".json"));

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;
const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};
// Each row that fails is named here, and the rows after it still run.
const red: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Memory Off Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	// A small kept window, so a short conversation has something to shorten.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 5 } }), { mode: 0o600 });

	// Where two copies of one message meet, Memory off wins and stays: the held list, two held copies joined, and the page's
	// list against the room's at a new connection.
	{
		const { holdMessages, readKnownHeld, withLinksOf } = await import("../src/held-messages-store.js");
		const { reduceOutgoing } = await import("../../web-ui/src/outgoing-messages.js");
		// A room of its own, which no page opens.
		const storeRoom = agents.createPersistentAgentFromScaffoldInput({ displayName: "Held Copies Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const rows: Array<[string, () => void]> = [
			["the held list: a repeat that says Memory off marks the copy held already, and a later repeat never unmarks it", () => {
				holdMessages(storeRoom, "meet", [{ id: "m-meet", text: "Held twice.", memoryOff: false }]);
				holdMessages(storeRoom, "meet", [{ id: "m-meet", text: "Held twice.", memoryOff: true }]);
				holdMessages(storeRoom, "meet", [{ id: "m-meet", text: "Held twice.", memoryOff: false }]);
				const held = readKnownHeld(storeRoom, "meet");
				assert(held.length === 1 && held[0]!.memoryOff === true, `got ${JSON.stringify(held)}`);
			}],
			["two held copies joined: off from either", () => {
				assert(withLinksOf({ id: "a", text: "x", memoryOff: false }, { id: "b", text: "x", memoryOff: true }).memoryOff === true, "off from the copy it takes the links of");
				assert(withLinksOf({ id: "a", text: "x", memoryOff: true }, { id: "b", text: "x", memoryOff: false }).memoryOff === true, "off of its own");
			}],
			["the page's list against the room's at a new connection: off from either", () => {
				const after = reduceOutgoing([{ id: "m-page", text: "Kept here.", state: "held", memoryOff: false }], { type: "reconcile", waiting: [], held: [{ id: "m-page", text: "Kept here.", memoryOff: true }], taken: [] });
				assert(after.length === 1 && after[0]!.memoryOff === true, `got ${JSON.stringify(after)}`);
			}],
		];
		for (const [name, check] of rows) {
			try {
				check();
				console.log(`  ok  ${name}`);
			} catch (error) {
				red.push(`${name}: ${(error as Error).message}`);
				console.log(`  RED ${name}: ${(error as Error).message}`);
			}
		}
	}

	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_INTROSPECTION: "1" }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const lockTakenAt = async () => Number(((await requestJson("/api/persistent-agents")).body as Array<{ id: string; activeLock?: { acquiredAt?: number } | null }>).find((room) => room.id === agentId)?.activeLock?.acquiredAt ?? 0);

	const browser = await chromium.launch();
	try {
		const ctx: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		// The id each code word last went under as a message of its own.
		const sentUnder = new Map<string, string>();
		const WORDS = ["ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO", "FOX", "GOLF"];
		/** What the page sent and heard, and the frames a row keeps from the room. */
		type Watched = { page: Page; sent: string[]; heard: string[]; dropHolds: boolean; dropPromptOf: string | null; dropped: string[] };
		const openRoom = async (page: Page) => {
			const before = await lockTakenAt();
			await page.goto(`${baseUrl}/#/room/${agentId}`);
			await page.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
			await waitUntil(async () => (await lockTakenAt()) > before, "the window's connection is ready");
		};
		const watchedPage = async (): Promise<Watched> => {
			const page = await ctx.newPage();
			const watched: Watched = { page, sent: [], heard: [], dropHolds: false, dropPromptOf: null, dropped: [] };
			await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
				const toServer = ws.connectToServer();
				toServer.onMessage((message) => {
					watched.heard.push(String(message));
					ws.send(message);
				});
				ws.onMessage((message) => {
					const text = String(message);
					watched.sent.push(text);
					if (text.includes('"type":"prompt"')) for (const word of WORDS) if (text.includes(word)) sentUnder.set(word, String(JSON.parse(text).id));
					// A hold the room never hears, or a message lost with its connection before the room read it.
					if (watched.dropHolds && text.includes('"type":"hold"')) return void watched.dropped.push(text);
					if (watched.dropPromptOf && text.includes('"type":"prompt"') && text.includes(watched.dropPromptOf)) {
						watched.dropped.push(text);
						watched.dropPromptOf = null;
						void ws.close().catch(() => {});
						return;
					}
					toServer.send(message);
				});
				toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
				ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
			});
			await openAppHome(page, baseUrl);
			await openRoom(page);
			return watched;
		};
		const say = async (page: Page, text: string) => {
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
		};
		const queued = (page: Page, text: string) => page.locator(".bubble-row.user.queued", { hasText: text });
		/** The room's Memory switch under this page's box, set as the person sets it. */
		const setMemory = async (page: Page, on: boolean) => {
			const label = page.locator(".composer-under-row .memory-switch-label");
			const shown = async () => (await label.innerText()).trim();
			await waitUntil(async () => SWITCH_SHOWN.includes(await shown()), "the room's Memory switch shows");
			if ((await shown() === MEMORY_SWITCH_OFF_LABEL) === on) await page.locator(".composer-under-row .memory-switch-toggle").click({ timeout: 30_000 });
			await waitUntil(async () => (on ? SWITCH_ON : [MEMORY_SWITCH_OFF_LABEL]).includes(await shown()), `Memory is ${on ? "on" : "off"}`);
		};
		/** Whether the room noted the message it last sent under this word as sent with Memory off. */
		const keptOff = (word: string) => roomFiles().filter(({ file }) => file.endsWith(".memory-at-send.json")).flatMap(({ text }) => JSON.parse(text).messages as Array<[string, boolean]>).find(([id]) => id === sentUnder.get(word))?.[1];
		const answeredOnce = async (text: string) => {
			await waitUntil(() => gateway.said.some((said) => said.includes(text)) && (gateway.said.at(-1) ?? "").includes(text), `"${text}" reaches the assistant`, 30_000);
			await waitForTurnSettled(requestJson, agentId, `"${text}" is answered`);
		};
		const goesOff = async (word: string) => {
			await answeredOnce(`The code word is ${word}.`);
			const off = keptOff(word);
			assert(off === true, `the room noted ${word} as sent with Memory off, got ${JSON.stringify(off)}`);
		};
		// Starts a shortening after an answer and holds it open until the returned call.
		const shorten = async (page: Page, text: string): Promise<() => void> => {
			let release = () => {};
			gateway.others = new Promise<void>((resolve) => { release = resolve; });
			gateway.readTokens = 195_000;
			const summaries = gateway.othersAsked;
			await say(page, text);
			await waitUntil(() => gateway.othersAsked > summaries, `the summary after "${text}" is asked for`, 60_000);
			gateway.readTokens = 150;
			await waitForTurnSettled(requestJson, agentId, `the answer to "${text}" has ended`);
			return () => { release(); gateway.others = Promise.resolve(); };
		};
		// Holds the room's next answers until the returned call.
		const holdAnswers = (): (() => void) => {
			let go = () => {};
			gateway.answers = new Promise<void>((resolve) => { go = resolve; });
			return () => { go(); gateway.answers = Promise.resolve(); };
		};
		let releases: Array<() => void> = [];
		let pages: Page[] = [];
		const row = async (name: string, body: () => Promise<void>) => {
			try {
				await body();
				console.log(`  ok  ${name}`);
			} catch (error) {
				red.push(`${name}: ${(error as Error).message}`);
				console.log(`  RED ${name}: ${(error as Error).message}`);
			} finally {
				for (const release of releases.splice(0)) release();
				gateway.failNext = false;
				for (const page of pages.splice(0)) await page.close().catch(() => {});
				await waitForTurnSettled(requestJson, agentId, `the room is idle after "${name}"`).catch(() => {});
			}
		};

		// A first answer, so the chat has something to shorten.
		{
			const first = await watchedPage();
			await say(first.page, "Hello.");
			await waitUntil(() => gateway.asked === 1, "the first message is answered");
			await waitForTurnSettled(requestJson, agentId, "the first answer has ended");
			await first.page.close();
		}

		await row("a held message sent on with Memory off while the chat is shortened keeps Memory off over a second reload", async () => {
			const p = await watchedPage();
			const o = await watchedPage();
			pages = [p.page, o.page];
			await setMemory(p.page, true);
			const release = await shorten(o.page, "Read it before ALPHA.");
			releases.push(release);
			await say(p.page, "The code word is ALPHA.");
			await queued(p.page, "The code word is ALPHA.").waitFor();
			await waitUntil(() => heldFiles().some(({ text }) => text.includes("ALPHA")), "ALPHA waits on disk");
			await p.page.reload();
			await queued(p.page, "The code word is ALPHA.").waitFor({ timeout: 30_000 });
			await setMemory(p.page, false);
			const holdsBefore = p.sent.length;
			await queued(p.page, "The code word is ALPHA.").getByRole("button", { name: "Send now" }).click({ timeout: 30_000 });
			await waitUntil(() => p.sent.slice(holdsBefore).some((text) => text.includes('"type":"hold"') && text.includes("ALPHA") && text.includes('"memoryOff":true')), "the page asks the room to keep ALPHA with Memory off");
			await setMemory(p.page, true);
			await p.page.reload();
			await queued(p.page, "The code word is ALPHA.").waitFor({ timeout: 30_000 });
			release();
			await queued(p.page, "The code word is ALPHA.").getByRole("button", { name: "Send now" }).click({ timeout: 30_000 });
			await goesOff("ALPHA");
		});

		// A message sent into a running answer with Memory off, held by Stop before the answer took it.
		const heldByStop = async (word: string, roomAlone: boolean) => {
			const p = await watchedPage();
			pages = [p.page];
			await setMemory(p.page, false);
			const go = holdAnswers();
			releases.push(go);
			const asked = gateway.asked;
			await say(p.page, `Start the long answer before ${word.toLowerCase()}.`);
			await waitUntil(() => gateway.asked > asked, "the long answer has begun");
			await say(p.page, `The code word is ${word}.`);
			await waitUntil(() => p.heard.some((text) => text.includes('"steer_waiting"')), `${word} waits for the running answer`);
			// The page's own hold of it never reaches the room: the room's copy alone keeps it.
			p.dropHolds = roomAlone;
			await p.page.locator(".composer-box .stop-btn").click();
			await queued(p.page, `The code word is ${word}.`).waitFor();
			await waitUntil(() => heldFiles().some(({ text }) => text.includes(word)), `${word} is held on disk`);
			if (roomAlone) await waitUntil(() => p.dropped.some((text) => text.includes(word)), `the page's hold of ${word} is kept from the room`);
			go();
			await waitForTurnSettled(requestJson, agentId, "the stopped answer has ended");
			p.dropHolds = false;
			await setMemory(p.page, true);
			await p.page.reload();
			await queued(p.page, `The code word is ${word}.`).getByRole("button", { name: "Send now" }).click({ timeout: 30_000 });
			await goesOff(word);
		};
		await row("a message Stop holds before the answer took it keeps Memory off over a reload", () => heldByStop("BRAVO", false));
		await row("a message Stop holds keeps Memory off in the room's own copy, with no hold from its page", () => heldByStop("CHARLIE", true));

		await row("a message refused while another window's answer runs keeps Memory off for its Try again", async () => {
			const p = await watchedPage();
			const o = await watchedPage();
			pages = [p.page, o.page];
			await setMemory(p.page, false);
			const go = holdAnswers();
			releases.push(go);
			const asked = gateway.asked;
			await say(o.page, "The other window's long answer.");
			await waitUntil(() => gateway.asked > asked, "the other window's answer has begun");
			await say(p.page, "The code word is DELTA.");
			await waitUntil(() => p.heard.some((text) => text.includes('"turn_running"') && text.includes(sentUnder.get("DELTA") ?? "-")), "the room refuses DELTA while the other answer runs");
			await queued(p.page, "The code word is DELTA.").getByRole("button", { name: "Try again" }).waitFor({ timeout: 30_000 });
			go();
			await waitForTurnSettled(requestJson, agentId, "the other window's answer has ended");
			await setMemory(p.page, true);
			await queued(p.page, "The code word is DELTA.").getByRole("button", { name: "Try again" }).click({ timeout: 30_000 });
			await goesOff("DELTA");
		});

		await row("a message lost with its connection before the room read it keeps Memory off for its Try again", async () => {
			const p = await watchedPage();
			pages = [p.page];
			await setMemory(p.page, false);
			p.dropPromptOf = "ECHO";
			await say(p.page, "The code word is ECHO.");
			await waitUntil(() => p.dropped.some((text) => text.includes("ECHO")), "ECHO is lost with its connection");
			await queued(p.page, "The code word is ECHO.").getByRole("button", { name: "Try again" }).waitFor({ timeout: 30_000 });
			await setMemory(p.page, true);
			await queued(p.page, "The code word is ECHO.").getByRole("button", { name: "Try again" }).click({ timeout: 30_000 });
			await goesOff("ECHO");
		});

		await row("a message whose answer failed while nobody was in the room keeps Memory off for its Try again", async () => {
			const p = await watchedPage();
			pages = [p.page];
			await setMemory(p.page, false);
			const go = holdAnswers();
			releases.push(go);
			const asked = gateway.asked;
			await say(p.page, "The code word is FOX.");
			await waitUntil(() => gateway.asked > asked, "FOX is asked");
			await p.page.goto(`${baseUrl}/#/`);
			gateway.failNext = "The model couldn't answer FOX.";
			go();
			await waitForTurnSettled(requestJson, agentId, "the failed answer has ended");
			await waitUntil(() => heldFiles().some(({ text }) => text.includes("FOX")), "FOX is held for its sender");
			await openRoom(p.page);
			await setMemory(p.page, true);
			await queued(p.page, "The code word is FOX.").getByRole("button", { name: "Try again" }).click({ timeout: 30_000 });
			await goesOff("FOX");
		});
		await row("a message queued into a running answer keeps Memory off over a reload, when Send now makes it the next message", async () => {
			const p = await watchedPage();
			pages = [p.page];
			await setMemory(p.page, false);
			// Another window, opened with Memory off, turns it on while the room is idle: this one shows off until it reads
			// the switch again.
			const o = await watchedPage();
			pages.push(o.page);
			await setMemory(o.page, true);
			const go = holdAnswers();
			releases.push(go);
			const asked = gateway.asked;
			await say(p.page, "Start the long answer before golf.");
			await waitUntil(() => gateway.asked > asked, "the long answer has begun");
			await say(p.page, "The code word is GOLF.");
			await waitUntil(() => p.heard.some((text) => text.includes('"steer_waiting"')), "GOLF waits for the running answer");
			await p.page.reload();
			await queued(p.page, "The code word is GOLF.").waitFor({ timeout: 30_000 });
			await waitUntil(async () => SWITCH_ON.includes((await p.page.locator(".composer-under-row .memory-switch-label").innerText()).trim()), "the reloaded window shows Memory on");
			const heardBefore = p.heard.length;
			await queued(p.page, "The code word is GOLF.").getByRole("button", { name: "Send now" }).click({ timeout: 30_000 });
			await waitUntil(() => p.heard.slice(heardBefore).some((text) => text.includes('"steer_returned"') && text.includes("GOLF")), "the answer hands GOLF back to go next");
			go();
			await goesOff("GOLF");
		});
		await ctx.close();
	} finally {
		await browser.close();
	}
	assert(red.length === 0, `rows red:\n${red.join("\n")}`);
	console.log("memory-off-copies smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-5000));
	throw error;
} finally {
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
