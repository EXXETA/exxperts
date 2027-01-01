// Try again pressed the moment a room opens, on a stopped answer to a message with a file, before the page has listed
// the room's files:
//   T1 the file is gone: nothing goes to the model, and the box says that the message can't be sent again as it was
//   T2 the file is there: the message goes again with it, once, also when Try again is pressed twice
//   T3 the list of files can't be read: nothing goes without the file, and the box says so
// Run: npx tsx apps/web-server/scripts/try-again-files-ui-smoke.ts
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Route } from "playwright";
import { NOT_SENT_AGAIN } from "../../web-ui/src/turn-failure-line.js";
import { closeBrowser } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 20_000);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-try-again-files-"));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

// The model begins an answer that never ends by itself while `hangs`, and answers in a word otherwise.
const asked: string[] = [];
let hangs = true;
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}") as { messages?: unknown[]; tools?: unknown[] };
		const forRoom = (body.tools ?? []).length > 0;
		if (forRoom) asked.push(JSON.stringify(body.messages ?? []));
		res.writeHead(200, { "content-type": "text/event-stream" });
		const frame = (delta: object, finish_reason: string | null, more = {}) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "room-model", choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`);
		frame({ content: "The report begins with a table." }, null);
		if (forRoom && hangs) return;
		frame({}, "stop", { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
		res.end("data: [DONE]\n\n");
	});
});

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof startSmokeServer> | undefined;
const api = async (route: string, body?: unknown, method = "POST") => {
	const answer = await authedFetch(`${baseUrl}${route}`, body === undefined ? { method: method === "DELETE" ? "DELETE" : "GET" } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const text = await answer.text();
	return { status: answer.status, body: text ? JSON.parse(text) : null };
};
const browser = await chromium.launch();
try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const settings = modelGateway();
	settings.server.address = () => gateway.address() as AddressInfo;
	settings.writeSettings(agentDir, appDir);
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, 60_000);

	/** A room whose last answer, to a message with a file, was stopped; its page is closed. */
	async function stoppedRoom(name: string): Promise<string> {
		const made = await api("/api/persistent-agents", { displayName: name, userName: "Alex", preferredUserAddress: "Alex" });
		const room = String(made.body.agent.agentId);
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${room}`);
		await page.locator(".composer textarea").first().waitFor();
		await page.locator(".composer input.composer-attach-input").first().setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("figures\n") });
		await page.locator(".composer").getByText("report.txt").first().waitFor();
		hangs = true;
		const before = asked.length;
		await waitUntil(async () => (await page.locator('button[title="Send"]').first().isEnabled().catch(() => false)), "the file is ready");
		await page.locator(".composer textarea").first().fill("Sum up the report.");
		await sendFromBox(page);
		await waitUntil(() => asked.length > before, "the message reached the model");
		assert(asked.at(-1)!.includes("report.txt"), "control: the message names its file");
		await page.getByText("The report begins with a table.").first().waitFor();
		await page.locator(".stop-btn").first().click();
		await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the answer has ended on the page");
		await waitForTurnSettled(async (route: string) => api(route), room, "the turn has ended on the server");
		await page.locator(".answer-stop-line").getByRole("button", { name: "Try again" }).waitFor();
		// The page saves the stopped line a moment later: a reload that shows it says that it is saved.
		await waitUntil(async () => {
			await page.reload();
			return page.locator(".answer-stop-line").getByRole("button", { name: "Try again" }).waitFor({ timeout: 2_000 }).then(() => true, () => false);
		}, "the stopped answer is saved");
		await context.close();
		hangs = false;
		return room;
	}

	/** The room opened again with its files' list held back, Try again pressed (`presses` times), then the list let through or refused. */
	async function pressAsItOpens(room: string, presses: number, list: "goes through" | "refused"): Promise<{ words: string; sent: string[] }> {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		const held: Route[] = [];
		let open = false;
		await page.route((url) => url.pathname === `/api/persistent-agents/${room}/files`, (route) => {
			if (!open) return void held.push(route);
			return list === "refused" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.continue();
		});
		await page.goto(`${baseUrl}/#/room/${room}`);
		const again = page.locator(".answer-stop-line").getByRole("button", { name: "Try again" });
		await waitUntil(() => again.isEnabled({ timeout: 500 }).catch(() => false), "Try again can be pressed");
		assert(held.length > 0, "control: the list of files has not come yet");
		const before = asked.length;
		for (let press = 0; press < presses; press += 1) await again.click({ force: true, timeout: 5_000 }).catch(() => {});
		await page.waitForTimeout(400);
		open = true;
		for (const route of held.splice(0)) await (list === "refused" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.continue());
		const told = page.getByText(NOT_SENT_AGAIN, { exact: true });
		await waitUntil(async () => asked.length > before || (await told.count()) > 0, "the press came to something");
		await page.waitForTimeout(600);
		const words = (await told.count()) > 0 ? NOT_SENT_AGAIN : "";
		await waitForTurnSettled(async (route: string) => api(route), room, "the turn has ended on the server");
		await context.close();
		return { words, sent: asked.slice(before) };
	}

	{
		const room = await stoppedRoom("File gone");
		const file = path.join(agentsRoot, room);
		const removed = fs.readdirSync(file, { recursive: true }).map(String).filter((name) => path.basename(name) === "report.txt");
		assert(removed.length > 0, "control: the file is in the room");
		for (const name of removed) fs.rmSync(path.join(file, name));
		const { words, sent } = await pressAsItOpens(room, 1, "goes through");
		assert(sent.length === 0, `T1: nothing goes to the model without its file, got ${sent.length} request(s)`);
		assert(words === NOT_SENT_AGAIN, "T1: the person is told");
		console.log("T1 ok: a message whose file is gone doesn't go without it");
	}
	{
		const room = await stoppedRoom("File there");
		const { words, sent } = await pressAsItOpens(room, 2, "goes through");
		assert(words === "" && sent.length === 1 && sent[0]!.split("report.txt").length >= 3, `T2: it goes once more with its file, got ${sent.length} request(s) and ${JSON.stringify(words)}`);
		console.log("T2 ok: a message whose file is there goes with it, once");
	}
	{
		const room = await stoppedRoom("List refused");
		const { words, sent } = await pressAsItOpens(room, 1, "refused");
		assert(sent.length === 0 && words === NOT_SENT_AGAIN, `T3: got ${sent.length} request(s) and ${JSON.stringify(words)}`);
		console.log("T3 ok: with no list to look at, nothing goes and the person is told");
	}
	console.log("try again files ui smoke passed");
} finally {
	await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	gateway.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
