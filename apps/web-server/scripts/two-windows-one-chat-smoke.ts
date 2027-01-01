// A room open in two windows is one chat: what either window sends is in what
// the assistant is asked next, whichever window asks, also after a
// reload and a restart of the server. Each window shows what the other sent,
// or edited, once its answer has ended. A window
// opened while the other one's answer runs does too, also in a room that was
// empty before.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, keptPort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("two windows one chat smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-two-windows-one-chat-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;

async function startServer(): Promise<void> {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
}

const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const makeRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const agentId = makeRoom("One Chat Room");
	const blankId = makeRoom("Blank Room");
	await startServer();
	const lockTakenAt = async (id: string) => Number(((await requestJson("/api/persistent-agents")).body as Array<{ id: string; activeLock?: { acquiredAt?: number } | null }>).find((room) => room.id === id)?.activeLock?.acquiredAt ?? 0);

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const openRoom = async (page: Page, id = agentId) => {
			const before = await lockTakenAt(id);
			await page.goto(`${baseUrl}/#/room/${id}`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			await waitUntil(async () => (await lockTakenAt(id)) > before, "the window's connection is ready");
		};
		// Sends a message and answers what the model was asked with: the whole chat as the assistant knows it.
		const ask = async (page: Page, text: string): Promise<string> => {
			const asked = gateway.asked;
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
			await waitUntil(() => gateway.asked > asked, `the model is asked "${text}"`);
			await waitForTurnSettled(requestJson, agentId, `the answer to "${text}" has ended`);
			return gateway.said.at(-1) ?? "";
		};
		const shows = (page: Page, text: string) => page.locator(".bubble-row.user:not(.queued)", { hasText: text });

		const a = await ctx.newPage();
		await openAppHome(a, baseUrl);
		await openRoom(a);
		await ask(a, "Hello from the first window.");
		const b = await ctx.newPage();
		await openRoom(b);
		await shows(b, "Hello from the first window.").first().waitFor({ timeout: 15_000 });

		await ask(a, "The meeting room code is 48213.");
		const second = await ask(b, "The second window says hello.");
		assert(second.includes("48213"), "the assistant knows what the first window sent when the second one writes");
		assert(second.includes("Hello from the first window."), "the assistant still knows what came before both");
		await shows(b, "48213").first().waitFor({ timeout: 10_000 }).catch(() => { throw new Error("the second window shows what the first sent"); });

		const third = await ask(a, "Back in the first window.");
		assert(third.includes("48213") && third.includes("The second window says hello."), "the assistant knows what the second window sent when the first one writes again");
		await shows(a, "The second window says hello.").first().waitFor({ timeout: 10_000 }).catch(() => { throw new Error("the first window shows what the second sent"); });
		// The person's messages as the page shows them, in order; each one once.
		const sentInOrder = ["Hello from the first window.", "The meeting room code is 48213.", "The second window says hello.", "Back in the first window."];
		const inOrder = async (page: Page, expected: string[], when: string) => {
			let seen: string[] = [];
			await waitUntil(async () => {
				seen = (await page.locator(".bubble-row.user:not(.queued) .bubble").allInnerTexts()).map((text) => text.trim());
				return JSON.stringify(seen) === JSON.stringify(expected);
			}, `the messages show once and in order ${when}`, 10_000).catch((error: Error) => { throw new Error(`${error.message}, got ${JSON.stringify(seen)}`, { cause: error }); });
		};
		await inOrder(a, sentInOrder, "in the first window");
		await inOrder(b, sentInOrder, "in the second window");

		await a.reload();
		await a.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		await inOrder(a, sentInOrder, "after a reload");
		const reloaded = await ask(a, "What is the meeting room code?");
		for (const text of ["48213", "The second window says hello.", "Back in the first window."]) assert(reloaded.includes(text), `after a reload the assistant knows "${text}"`);

		await stopSmokeServer(server);
		await startServer();
		await b.reload();
		await b.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		const restarted = await ask(b, "And after a restart?");
		for (const text of ["48213", "The second window says hello.", "Back in the first window.", "What is the meeting room code?"]) assert(restarted.includes(text), `after a restart the assistant knows "${text}"`);

		// A message edited in one window, with its answer, is gone from the other too.
		// The first window dials back by itself, up to 5 s apart, and reads what it missed: later on a busy machine.
		await shows(a, "And after a restart?").first().waitFor({ timeout: 30_000 });
		const asked = gateway.asked;
		const newest = b.locator(".bubble-row.user").last();
		await newest.hover();
		await newest.getByRole("button", { name: "Edit", exact: true }).click();
		await b.locator("textarea.bubble-edit-box").fill("And after a restart, edited?");
		await b.locator(".bubble-edit-actions").getByRole("button", { name: "Send" }).click();
		await waitUntil(() => gateway.asked > asked, "the edited message is asked");
		await waitForTurnSettled(requestJson, agentId, "the edited message is answered");
		await inOrder(a, [...sentInOrder, "What is the meeting room code?", "And after a restart, edited?"], "in the first window after an edit in the second");
		await inOrder(b, [...sentInOrder, "What is the meeting room code?", "And after a restart, edited?"], "in the second window after its edit");

		// A window opened while the other window's answer runs shows both once it has ended.
		for (const id of [agentId, blankId]) {
			const asker = await ctx.newPage();
			await openRoom(asker, id);
			let end = () => {};
			gateway.answers = new Promise<void>((resolve) => { end = resolve; });
			gateway.words = ["The answer the other window waited for."];
			const asked = gateway.asked;
			const question = `Asked while ${id} opens elsewhere.`;
			await asker.locator("textarea").first().fill(question);
			await sendFromBox(asker);
			await waitUntil(() => gateway.asked > asked, "the first window's question is being answered");
			const late = await ctx.newPage();
			await openRoom(late, id);
			end();
			gateway.answers = Promise.resolve();
			await waitForTurnSettled(requestJson, id, `the answer in ${id} has ended`);
			await shows(late, question).first().waitFor({ timeout: 10_000 }).catch(async (error) => { throw new Error(`${id}: the window opened meanwhile shows the question; it reads: ${(await late.locator("main").innerText()).slice(-300)}`, { cause: error }); });
			await late.getByText("The answer the other window waited for.").first().waitFor({ timeout: 10_000 }).catch(async (error) => { throw new Error(`${id}: the window opened meanwhile shows the answer; it reads: ${(await late.locator("main").innerText()).slice(-300)}`, { cause: error }); });
			await late.close();
			await asker.close();
		}

		// Two waiting messages go together from a window that hasn't heard yet that one of them went from another: the
		// assistant gets that one once, and the window and the saved chat show the message as it went.
		{
			const behind = await ctx.newPage();
			const heard: string[] = [];
			let tell = (_frame: unknown): void => {};
			await behind.routeWebSocket(/\/ws\?/, (ws) => {
				const server = ws.connectToServer();
				tell = (frame) => server.send(JSON.stringify(frame));
				server.onMessage((frame) => { heard.push(String(frame)); ws.send(frame); });
				ws.onMessage((frame) => {
					const sent = JSON.parse(String(frame));
					server.send(sent.type === "prompt" && sent.text.includes("\n\n") ? JSON.stringify({ ...sent, sendsOn: ["u_wait_1", "u_wait_2"] }) : frame);
				});
			});
			await openRoom(behind);
			await waitUntil(() => heard.some((frame) => frame.startsWith('{"type":"ready"')), "the window behind is connected");
			tell({ type: "hold", messages: [{ id: "u_wait_1", text: "The garage code is 7315." }, { id: "u_wait_2", text: "The cellar code is 9264." }] });
			await waitUntil(() => heard.some((frame) => frame.startsWith('{"type":"held_changed"') && frame.includes("9264")), "both messages wait");
			const before = gateway.asked;
			tell({ type: "prompt", id: "u_wait_1", text: "The garage code is 7315.", sendOn: true });
			await waitUntil(() => gateway.asked > before, "the first one goes");
			await waitForTurnSettled(requestJson, agentId, "the first one is answered");
			const together = await ask(behind, "The garage code is 7315.\n\nThe cellar code is 9264.");
			assert(together.split("7315").length === 2 && together.includes("9264"), "the assistant gets the first one once");
			const newest = async (when: string) => waitUntil(async () => (await behind.locator(".bubble-row.user:not(.queued) .bubble").allInnerTexts()).at(-1)?.trim() === "The cellar code is 9264.", `the message shows as it went ${when}`, 10_000);
			await newest("at once");
			await behind.waitForTimeout(1_500);
			await behind.reload();
			await behind.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			await newest("after a reload");
			assert(await shows(behind, "7315").count() === 1, "the first one stands in the chat once");
			await behind.close();
		}
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("two-windows-one-chat smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-5000));
	throw error;
} finally {
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
