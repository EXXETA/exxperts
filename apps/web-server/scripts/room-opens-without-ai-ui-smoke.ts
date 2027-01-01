// Rooms with no AI connected, in a real browser against a real spawned server:
//
// - a room nobody has talked in yet opens by its door and by its address, for
//   its files, memory and browser, with one notice above the message box that
//   says no AI is connected and opens AI models;
// - typed words stay in the box, and nothing is sent;
// - it opens again from Home and after a reload, on the same conversation;
// - once an AI is connected, the waiting room takes it by itself and answers, also a message written while its
//   connection is still made anew: that one stands above the box until the room is ready, and goes once.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { copilotProgramStandIn } from "./copilot-program-stand-in.js";
import { openAddMenu } from "./memory-panel-smoke-parts.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

if (!fs.existsSync(chromium.executablePath() || "")) {
	console.log("room-opens-without-ai-ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

function same(actual: unknown, expected: unknown, message: string): void {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}, got ${JSON.stringify(actual)}`);
}

const ANSWER = "Here is the plan.";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-no-ai-"));
const home = path.join(root, "home");
const agentDir = path.join(home, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
const copilot = copilotProgramStandIn(root, { page: "yes", keychain: true, spent: false, models: ["claude-sonnet-5.5"], answer: ANSWER });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;
const send = async (method: string, route: string, body?: object) => {
	const response = await authedFetch(`${baseUrl}${route}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	const answer = await response.json() as any;
	if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(answer)}`);
	return answer;
};

try {
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"), EXXPERTS_COPILOT_PROGRAM: copilot.folder });
	for (const key of Object.keys(env)) if (/_API_KEY$|_OAUTH_TOKEN$|^AWS_|^GH_|^GITHUB_|^COPILOT_/.test(key)) delete env[key];
	// Every room has its own folder here, also where the runner turns those off.
	delete env.EXXPERTS_OWN_FOLDERS;
	server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });
	const made = await send("POST", "/api/persistent-agents", { displayName: "Lisbon trip", userName: "Alex Example", description: "Three days in Lisbon" });
	const room = made.agent?.id ?? made.id ?? made.status?.id;

	const activeThread = async () => (await send("GET", "/api/persistent-agents") as any[]).find(({ id }) => id === room).runtime.activeThreadId as string;

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.FIRST_RUN_DARK ? "dark" : "light" });
		context.setDefaultTimeout(10_000);
		const page = await context.newPage();
		// How long the server takes to answer a room's new connection, and what the page sent on each.
		let answersAfterMs = 0;
		const sentOn: string[][] = [];
		await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const sent: string[] = [], early: (string | Buffer)[] = [];
			sentOn.push(sent);
			let toServer: ReturnType<typeof ws.connectToServer> | null = null, gone = false;
			ws.onMessage((message) => { sent.push(String(message)); if (toServer) toServer.send(message); else early.push(message); });
			ws.onClose((code, reason) => { gone = true; void toServer?.close({ code, reason }); });
			const connect = () => {
				if (gone) return;
				toServer = ws.connectToServer();
				toServer.onMessage((message) => ws.send(message));
				toServer.onClose((code, reason) => { void ws.close({ code, reason }); });
				for (const message of early) toServer.send(message);
			};
			if (answersAfterMs && ws.url().includes("persistentAgentId=")) setTimeout(connect, answersAfterMs); else connect();
		});
		const shot = async (name: string) => {
			if (!process.env.FIRST_RUN_SHOTS) return;
			for (const [size, width, height] of [["desktop", 1280, 900], ["phone", 390, 844]] as const) {
				await page.setViewportSize({ width, height });
				await page.waitForTimeout(250);
				await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `no-ai-${name}-${size}-${process.env.FIRST_RUN_DARK ? "dark" : "light"}.png`) });
			}
			await page.setViewportSize({ width: 1280, height: 900 });
		};
		const notice = page.getByText("No AI is connected, so this room can't answer.");
		const box = page.locator(".composer-box textarea").first();
		await openAppHome(page, baseUrl);
		await page.getByRole("button", { name: /Lisbon trip/ }).or(page.getByRole("link", { name: /Lisbon trip/ })).first().click();
		await notice.waitFor();
		await shot("room");
		same([await notice.count(), await page.locator(".home-resume-error").count()], [1, 0], "one notice, in the room");
		same(await page.getByRole("button", { name: /^Model/ }).count(), 0, "no model to choose");
		await openRoomPanel(page, "Files");
		same((await page.locator(".att-head").getByRole("tab").allInnerTexts()).map((tab) => tab.trim()), ["Memory", "Files", "Browser"], "the panel holds what the room has");
		await page.locator(".attachments-panel").getByText("No files yet", { exact: true }).waitFor();
		await shot("panel");
		for (const tab of ["Memory", "Browser", "Files"]) {
			await page.getByRole("tab", { name: tab }).click();
			await page.getByRole("tab", { name: tab, selected: true }).waitFor();
		}
		await page.setViewportSize({ width: 390, height: 844 });
		// On a phone the places stand in one row under the room's bar, each by its name, and each opens.
		for (const tab of ["Memory", "Browser", "Files"]) {
			await page.locator(".room-places").getByRole("tab", { name: tab, exact: true }).click();
			await page.locator(".room-places").getByRole("tab", { name: tab, exact: true, selected: true }).waitFor();
			same(await page.locator(".room-places").getByRole("tab", { name: tab, exact: true }).innerText(), tab, `the phone names ${tab}`);
		}
		await page.setViewportSize({ width: 1280, height: 900 });
		same(await notice.count(), 1, "looking around leaves the notice where it is");
		await box.fill("Plan three days in Lisbon");
		await box.press("Enter");
		same(await box.inputValue(), "Plan three days in Lisbon", "typed words stay in the box");
		await openAddMenu(page);
		same([await page.getByText(/\bnone\b/i).count(), await page.getByText(/Paused until/).count()], [0, 0], "no stand-in model's name on the page, and Learning isn't paused by one");
		await page.keyboard.press("Escape");
		const thread = (await activeThread());

		await page.goto("about:blank");
		await page.goto(`${baseUrl}/#/room/${encodeURIComponent(room)}`);
		await notice.waitFor();
		same((await activeThread()), thread, "its address opens the same conversation");

		// A new room's first job waits in its box: the room opens too, and nothing typed is lost.
		await page.getByRole("button", { name: "New room" }).first().click();
		await page.locator(".create-room-form textarea").fill("Find a flat near the practice");
		await page.locator(".create-room-form").getByRole("button", { name: "Create room" }).click();
		await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".composer-box textarea")?.value === "Find a flat near the practice");
		await notice.waitFor();
		await page.goto("about:blank");
		await page.goto(`${baseUrl}/#/room/${encodeURIComponent(room)}`);
		await notice.waitFor();

		await page.getByRole("button", { name: "Connect AI" }).click();
		await page.getByRole("dialog").getByRole("heading", { name: "AI models" }).waitFor();
		answersAfterMs = 3_000;
		await send("POST", "/api/auth/login", { provider: "github-copilot" });
		for (let i = 0; (await send("GET", "/api/auth/login/status")).pending; i++) {
			if (i > 100) throw new Error("the sign-in never ended");
			await page.waitForTimeout(50);
		}
		await send("PUT", "/api/persistent-agent-ai-profiles/custom", { providerId: "github-copilot", roomModels: ["claude-sonnet-5.5"], learnModel: "claude-sonnet-5.5" });
		await page.keyboard.press("Escape");
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await notice.waitFor({ state: "detached" });
		await box.fill("Plan three days in Lisbon");
		await page.locator(".composer-box").getByRole("button", { name: "Send", exact: true }).click();
		await page.locator(".held-bubbles").getByText("Plan three days in Lisbon").waitFor();
		await page.getByRole("main").getByText(ANSWER).first().waitFor({ timeout: 20_000 });
		same([await page.locator(".bubble.user", { hasText: "Plan three days in Lisbon" }).count(), await page.locator(".held-bubbles .bubble-row").count(), await page.getByText("Not sent").count()], [1, 0, 0], "it stands in the chat once, and nothing says it wasn't sent");
		same(sentOn.flat().filter((message) => message.includes('"type":"prompt"') && message.includes("Plan three days in Lisbon")).length, 1, "the page sent it once");
		same(copilot.notes("request")[0]!.model, "claude-sonnet-5.5", "the waiting room answers on the AI connected since");
	} finally {
		await browser.close();
	}
	console.log("room-opens-without-ai-ui smoke: ok");
} catch (error) {
	console.error(output.join("").split("\n").filter((line) => /"level":[45]0/.test(line)).slice(-5).join("\n").slice(0, 2500));
	throw error;
} finally {
	if (server) await stopSmokeServer(server);
	fs.rmSync(root, { recursive: true, force: true });
}
