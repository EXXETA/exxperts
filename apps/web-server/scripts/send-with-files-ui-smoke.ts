// A message sent with its files not in yet, or with files while the room answers, in the browser against a real spawned
// server on this computer, with a synthetic model:
//
// - Send and Enter are kept: a line says what the message waits for, a second Enter changes nothing, and it goes by
//   itself, once, with its file;
// - "Don't send" and other words take the press back;
// - where a file can't be added the message stays in the box and a line says why;
// - files stay in the box of the room they were put in while the person looks into another.
//
// Every row runs and reports, so a run against an older page shows each one that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, devices, type Page, type Route } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 20_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("send with files ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-send-with-files-ui-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const MODEL = { provider: "openai-compatible", model: "room-model" };
const ROOMS = ["Alder Notes", "Birch Plans"] as const;
type RoomName = (typeof ROOMS)[number];
// A message with this word is answered only once the smoke lets it go.
const HOLD_WORD = "hold-this-answer";
const HELD_ANSWER = "The answer that ran on its own.";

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
		const base = { id: "cmpl_files", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		const words = holds ? HELD_ANSWER : "The answer.";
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

const ROOM = ".workbench:not(.room-frame)";
const SHORT = 10_000;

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
	for (const displayName of ROOMS) {
		const created = await requestJson("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
		ids[displayName] = String(created.body?.agent?.id ?? "");
		if (created.status !== 201 || !ids[displayName]) throw new Error(`${displayName} was not made: ${created.status}`);
	}
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);

		/** Uploads wait from here until `letGo`, or fail with `refuse`. */
		const holdUploads = async (where: Page) => {
			const waiting: Route[] = [];
			const at = /\/api\/persistent-agents\/[^/]+\/files$/;
			let holding = true;
			await where.route(at, (route) => { if (holding && route.request().method() === "POST") waiting.push(route); else void route.continue(); });
			const all = async (each: (route: Route) => Promise<void>) => {
				await waitUntil(() => waiting.length > 0, "the upload has begun", SHORT);
				holding = false;
				for (const route of waiting.splice(0)) await each(route);
				await where.unroute(at);
			};
			return { letGo: () => all((route) => route.continue()), refuse: () => all((route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "The disk is full." }) })) };
		};
		const parts = (where: Page) => ({
			box: where.locator(`${ROOM} .composer textarea`).first(),
			line: where.locator(`${ROOM} .composer-edit-line`),
			chips: where.locator(`${ROOM} .composer-staged-card`),
			asked: (words: string) => where.locator(`${ROOM} .messages [data-turn]`).filter({ hasText: words }),
			attach: (name: string) => where.locator(`${ROOM} input.composer-attach-input`).first().setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`What ${name} says.\n`) }),
		});
		const here = parts(page);
		const open = async (room: RoomName) => {
			await page.keyboard.press("ControlOrMeta+k");
			await page.keyboard.type(room);
			await page.keyboard.press("Enter");
			await waitUntil(() => new URL(page.url()).hash === `#/room/${ids[room]}`, `the address is ${room}'s`, SHORT);
			await page.locator(`${ROOM} .topbar .title`, { hasText: room }).waitFor({ timeout: SHORT });
		};
		const lineSays = (says: string) => waitUntil(async () => (await here.line.allInnerTexts()).join(" ").includes(says), `the line over the box says "${says}"`, 4_000);
		const settled = async () => { await page.locator(`${ROOM} .stop-btn`).waitFor({ state: "detached", timeout: SHORT }); await here.box.fill(""); };
		/** The message is in the chat once, with its file, and the box is empty. */
		const went = async (words: string, file: string) => {
			await here.asked(words).first().waitFor({ timeout: SHORT });
			await waitUntil(async () => (await here.box.inputValue()) === "" && (await here.chips.count()) === 0, "the box is empty", 4_000);
			await page.waitForTimeout(300);
			const shown = page.locator(`${ROOM} .messages .message.user, ${ROOM} .messages .bubble-user, ${ROOM} .messages [data-item]`).filter({ hasText: words });
			const text = await here.asked(words).first().innerText();
			if (!text.includes(file.replace(/\.txt$/, ""))) return `the message shows no ${file}: ${JSON.stringify(text.slice(0, 200))}`;
			return (await here.asked(words).count()) === 1 && (await shown.count()) >= 1 ? null : `it is there ${await here.asked(words).count()} times`;
		};
		await page.locator("aside.rooms-sidebar").getByText("Alder Notes", { exact: true }).waitFor({ timeout: SHORT });
		await open("Alder Notes");

		await row("Enter with a file on its way in is kept, a second one changes nothing, and it goes once the file is in", async () => {
			const uploads = await holdUploads(page);
			await here.attach("lease.txt");
			await here.chips.first().waitFor({ timeout: SHORT });
			await here.box.fill("What does the lease say?");
			await here.box.press("Enter");
			await lineSays("Goes out as soon as the file is in.");
			await here.box.press("Enter");
			await page.waitForTimeout(300);
			await lineSays("Goes out as soon as the file is in.");
			if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-waits.png` });
			if (await here.asked("What does the lease say?").count()) return "it went without its file";
			await uploads.letGo();
			const wrong = await went("What does the lease say?", "lease.txt");
			await settled();
			return wrong;
		});
		await row("the Send button does the same for a file with no words", async () => {
			const uploads = await holdUploads(page);
			await here.attach("photo-list.txt");
			await here.chips.first().waitFor({ timeout: SHORT });
			await page.locator(`${ROOM} .composer`).getByRole("button", { name: "Send", exact: true }).click();
			await lineSays("Goes out as soon as the file is in.");
			await uploads.letGo();
			const wrong = await went("photo-list", "photo-list.txt");
			await settled();
			return wrong;
		});
		await row("Don't send, and other words, take it back; the message then goes only when it is sent", async () => {
			for (const back of ["press", "type"] as const) {
				const uploads = await holdUploads(page);
				await here.attach(`${back}.txt`);
				await here.box.fill(`Read this ${back}`);
				await here.box.press("Enter");
				await lineSays("Goes out as soon as");
				if (back === "press") await page.locator(ROOM).getByRole("button", { name: "Don't send", exact: true }).click();
				else await page.keyboard.type(" please");
				await waitUntil(async () => (await here.line.count()) === 0, "the line is gone", 4_000);
				await uploads.letGo();
				await page.locator(`${ROOM} .composer-staged-card:not(.uploading)`).waitFor({ timeout: SHORT });
				await page.waitForTimeout(500);
				if (await here.asked(`Read this ${back}`).count()) return `it went after ${back}`;
				if (!(await here.box.evaluate((area) => document.activeElement === area))) return `the box lost the keys after ${back}`;
				await here.box.press("Enter");
				const wrong = await went(`Read this ${back}`, `${back}.txt`);
				await settled();
				if (wrong) return wrong;
			}
			return null;
		});
		await row("a file that can't be added leaves the message in the box, with a line that says so", async () => {
			const uploads = await holdUploads(page);
			await here.attach("broken.txt");
			await here.box.fill("What about this one?");
			await here.box.press("Enter");
			await lineSays("Goes out as soon as");
			await uploads.refuse();
			await lineSays("Not sent, because a file wasn't added.");
			if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-failed.png` });
			const kept = await here.box.inputValue();
			if (await here.asked("What about this one?").count()) return "it went without its file";
			await here.box.fill("");
			return kept === "What about this one?" && (await here.line.count()) === 0 ? null : `the box holds ${JSON.stringify(kept)}`;
		});
		await row("a message with a file, sent while the room answers, goes when the answer ends", async () => {
			await here.box.fill(HOLD_WORD);
			await here.box.press("Enter");
			await waitUntil(() => held.length > 0, "the answer is on its way", SHORT);
			await here.attach("second.txt");
			await page.locator(`${ROOM} .composer-staged-card:not(.uploading)`).waitFor({ timeout: SHORT });
			await here.box.fill("And what about the second?");
			await here.box.press("Enter");
			await lineSays("Goes out as soon as the answer ends.");
			if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-answer.png` });
			for (const answer of held.splice(0)) answer();
			await page.locator(`${ROOM} .messages`).getByText(HELD_ANSWER).waitFor({ timeout: SHORT });
			const wrong = await went("And what about the second?", "second.txt");
			await settled();
			return wrong;
		});
		await row("Stop holds a message with a file that waited for the answer, as it holds one of words alone", async () => {
			await here.box.fill(HOLD_WORD);
			await here.box.press("Enter");
			await waitUntil(() => held.length > 0, "the answer is on its way", SHORT);
			await here.attach("quiet.txt");
			await page.locator(`${ROOM} .composer-staged-card:not(.uploading)`).waitFor({ timeout: SHORT });
			await here.box.fill("After the stop");
			await here.box.press("Enter");
			await lineSays("Goes out as soon as the answer ends.");
			await here.box.press("Escape");
			await lineSays("Not sent. Your message is still here.");
			await page.waitForTimeout(1_500);
			held.splice(0);
			if (await here.asked("After the stop").count()) return "it went at the Stop";
			await here.box.press("Enter");
			const wrong = await went("After the stop", "quiet.txt");
			await settled();
			return wrong;
		});
		await row("a look into another room keeps the file and the words, also when the file comes in meanwhile", async () => {
			const uploads = await holdUploads(page);
			await here.attach("away.txt");
			await here.box.fill("Look at this later");
			await open("Birch Plans");
			if (await here.chips.count()) return "the file came along to the other room";
			await uploads.letGo();
			await page.waitForTimeout(600);
			await open("Alder Notes");
			await page.locator(`${ROOM} .composer-staged-card:not(.uploading)`, { hasText: "away" }).waitFor({ timeout: SHORT });
			if ((await here.box.inputValue()) !== "Look at this later") return `the box holds ${JSON.stringify(await here.box.inputValue())}`;
			await here.box.press("Enter");
			const wrong = await went("Look at this later", "away.txt");
			await settled();
			return wrong;
		});
		await row("a message that waits for the answer when its room is left stands there unsent, and the box says so", async () => {
			for (const by of ["another room", "All rooms"] as const) {
				await here.box.fill(HOLD_WORD);
				await here.box.press("Enter");
				await waitUntil(() => held.length > 0, "the answer is on its way", SHORT);
				await here.attach("left.txt");
				await page.locator(`${ROOM} .composer-staged-card:not(.uploading)`).waitFor({ timeout: SHORT });
				await here.box.fill(`Left for ${by}`);
				await here.box.press("Enter");
				await lineSays("Goes out as soon as the answer ends.");
				if (by === "All rooms") await page.goto(`${baseUrl}/#/rooms`);
				else await open("Birch Plans");
				await page.waitForTimeout(500);
				for (const answer of held.splice(0)) answer();
				await page.waitForTimeout(1_500);
				await open("Alder Notes");
				await lineSays("Not sent. Your message is still here.");
				if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-left.png` });
				if (await here.asked(`Left for ${by}`).count()) return "it went, and the line says it did not";
				await here.box.press("Enter");
				const wrong = await went(`Left for ${by}`, "left.txt");
				await settled();
				if (wrong) return `${by}: ${wrong}`;
				if (await here.line.count()) return "the line stays";
			}
			return null;
		});
		await row("on a phone a tap on Send is kept the same way", async () => {
			const phone = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
			const there = await phone.newPage();
			await openAppHome(there, baseUrl, there.locator("main, .landing").first());
			await there.goto(`${baseUrl}/#/room/${ids["Birch Plans"]}`);
			const its = parts(there);
			await its.box.waitFor({ timeout: SHORT });
			const uploads = await holdUploads(there);
			await its.attach("a-rather-long-name-of-a-file-from-the-scanner-2026.txt");
			await its.chips.first().waitFor({ timeout: SHORT });
			await its.box.fill("Sum this up");
			await there.locator(`${ROOM} .composer`).getByRole("button", { name: "Send", exact: true }).tap();
			await its.line.getByText("Goes out as soon as").waitFor({ timeout: 4_000 });
			if (process.env.SHOT) await there.screenshot({ path: `${process.env.SHOT}-phone.png` });
			const sideways = await there.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
			await uploads.letGo();
			await its.asked("Sum this up").first().waitFor({ timeout: SHORT });
			await closeContext(phone);
			return sideways ? "the page scrolls sideways" : null;
		});
		await closeContext(context);
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`send with files ui smoke: ${failures.length} row(s) failed`);
	console.log("send with files ui smoke: ok");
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
