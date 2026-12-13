// Home, New room: Create room enters the new room on its conversation model
// with the cursor in the composer. The create answer carries the room's model
// rows the way GET .../status does; Home enters only when the conversation
// row has a model that can run, so without them the new card just waited.
// The dialog asks for the room's name and the person's, nothing else: the room
// it makes has the default working style, and a room in another keeps its own.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("create room opens smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-create-opens-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

/** The working style a room's constitution on disk names, or null without one. */
function styleOf(displayName: string): string | null {
	const constitution = path.join(agentsRoot, displayName.toLowerCase().replaceAll(" ", "-"), "L1a.md");
	return /<!-- exxeta:persistent-agent:l1a-mode-begin id=(\S+) -->/.exec(fs.readFileSync(constitution, "utf-8"))?.[1] ?? null;
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	// One signed-in synthetic provider; nothing here sends a message to it.
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"fake-claude": { name: "Fake Claude", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] },
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	// The create answer: the status carries the model rows, conversation set.
	const createdRes = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Api Room", userName: "Synthetic User" }) });
	assert(createdRes.status === 201, `create answers 201, got ${createdRes.status}`);
	const created = await createdRes.json() as { status?: { models?: { conversation?: { effective?: { provider?: string; model?: string } }; memory?: unknown } } };
	const effective = created.status?.models?.conversation?.effective;
	assert(effective?.provider === "fake-claude" && effective.model === "claude-fake", `the create answer carries the conversation model, got ${JSON.stringify(created.status?.models)}`);
	assert(created.status?.models?.memory, "the create answer carries the memory row too");

	// A room made in another working style, before the dialog made any.
	const mentorRes = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Mentor Room", userName: "Synthetic User", mode: "learning" }) });
	assert(mentorRes.status === 201, `create answers 201, got ${mentorRes.status}`);
	assert(styleOf("Mentor Room") === "learning", `the existing room is in its own style, got ${styleOf("Mentor Room")}`);

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		await openAppHome(page, baseUrl);

		await page.locator(".home-new-room").click();
		const form = page.locator(".create-room-overlay .create-room-form");
		await form.waitFor({ timeout: 10000 });
		await form.locator(".create-room-field").filter({ hasText: "Room name" }).locator("input").fill("Browser Room");
		await form.locator(".create-room-field").filter({ hasText: "Your name" }).locator("input").fill("Synthetic User");
		const asked = await form.locator(".create-room-field > strong").allInnerTexts();
		assert(JSON.stringify(asked) === JSON.stringify(["Room name", "Your name"]) && await form.getByRole("radio").count() === 0, `the dialog asks for the room's name and the person's, nothing else, got ${JSON.stringify(asked)} and ${await form.getByRole("radio").count()} choices`);
		await form.getByRole("button", { name: "Create room" }).click();

		// The room opens: its composer is there and holds the cursor.
		const composer = page.locator(".composer-box textarea").first();
		await composer.waitFor({ timeout: 15000 });
		await waitUntil(() => composer.evaluate((el) => document.activeElement === el), "the composer holds the cursor", 10_000);
		assert(await page.locator(".create-room-overlay").count() === 0, "the create dialog is closed");
		assert(await page.getByText("Browser Room").count() > 0, "the open room is the new one");
		assert(styleOf("Browser Room") === "default", `a room made in the dialog has the default style, got ${styleOf("Browser Room")}`);
		assert(styleOf("Mentor Room") === "learning", `the existing room keeps its style, got ${styleOf("Mentor Room")}`);
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("create-room-opens smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
