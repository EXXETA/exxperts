// A time on screen reads in the person's own clock: 12-hour where their
// browser's locale says so, 24-hour where it does not, and in the desktop app
// by the region the computer is set to, whatever its display language. Two lines show it, both
// worded on the page from the time the server sends as data: a sign-in plan's
// reset in a saved chat line, and the Memory model's wait while Memorize's
// first read waits on a model nothing listens for. Offline: the provider's
// address is a closed port.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome, openAllRooms } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { englishOf } from "../../web-ui/src/person-locale.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("clock format smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-clock-format-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "fake-claude", model: "claude-fake", label: "Claude Fake" };
// Each locale's own clock: 12-hour with AM or PM, or two-digit 24-hour.
const CLOCKS = [
	{ locale: "en-US", clock: /^\d{1,2}:\d\d\s[AP]M$/ },
	{ locale: "en-GB", clock: /^\d\d:\d\d$/ },
	// The desktop app on an English Windows set to Switzerland, and to the United States.
	{ locale: "en-US", region: "de-CH", clock: /^\d\d:\d\d$/ },
	// Browsers in other languages: the words stay English.
	{ locale: "de-DE", clock: /^\d\d:\d\d$/ },
	{ locale: "fr-FR", clock: /^\d\d:\d\d$/ },
	{ locale: "en-GB", region: "en-US", clock: /^\d{1,2}:\d\d\s[AP]M$/ },
].map((each: { locale: string; region?: string; clock: RegExp }) => ({ ...each, name: each.region ? `${each.locale} in ${each.region}` : each.locale }));
// The words of a day and of "ago" are the page's, whatever language the browser is in; the order and the clock are its region's.
for (const [browser, day, time] of [["de-DE", "4 Dec 2026", "16:48"], ["fr", "4 Dec 2026", "16:48"], ["es-ES", "4 Dec 2026", "16:48"], ["it-IT", "4 Dec 2026", "16:48"], ["pt-BR", "4 Dec 2026", "16:48"], ["ru", "4 Dec 2026", "16:48"]] as const) {
	const at = new Date(2026, 11, 4, 16, 48), locale = englishOf(browser);
	assert(at.toLocaleDateString(locale, { dateStyle: "medium" }) === day && at.toLocaleTimeString(locale, { timeStyle: "short" }) === time, `${browser}: got ${at.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}`);
}
assert(new Date(2026, 11, 3).toLocaleDateString(englishOf("pt-BR")) === "03/12/2026", "a day in figures has the browser's own order");
assert(englishOf("en-US") === undefined && englishOf("not a language") === "en-GB", "an English browser's own choice stays, and one that names no language breaks nothing");
let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	// A room with a remembered conversation and an unsorted note, so Memorize has something to read.
	const createRoom = (name: string) => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: MODEL, memory: MODEL });
		const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
		let text = fs.readFileSync(l1bPath, "utf-8");
		const active = /^##\s+Active Items\s*$/m.exec(text)!;
		text = `${text.slice(0, active.index)}### Unsorted\n\n<!-- e: id=m-0101 kind=fact saved=2026-09-01 -->\n- Invoices go out on the first working day.\n\n\n${text.slice(active.index)}`;
		const at = /^##\s+Recent Context\s*$/m.exec(text)!;
		const page = ["### RC-0001 | CLOSED | 2026-09-11 | First plan", "", "**Session arc:** First plan was settled.", "", "**Body:**", "- First plan is the durable point.", "", "**Parked:**", "None", ""].join("\n");
		fs.writeFileSync(l1bPath, `${text.slice(0, at.index + at[0].length)}\n\n${page}\n`, "utf-8");
		return agentId;
	};
	const rooms = Object.fromEntries(CLOCKS.map(({ name }) => [name, { name: `Clock Room ${name}.`, id: createRoom(`Clock Room ${name}.`) }]));

	// A shared server, the one place Memorize stays (the desktop learns from the chat).
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CLOCK: "browser", EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	}, { shared: true });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	const ready = Date.now() + 25_000;
	while (!(await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok).catch(() => false))) {
		assert(server.exitCode == null, `server exited before startup with code ${server.exitCode}`);
		assert(Date.now() < ready, "server did not become ready");
		await new Promise((resolve) => setTimeout(resolve, 150));
	}

	// A plan's limit reached earlier, saved with its reset three days on: the line is worded again for the moment it is read.
	const resetsAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
	const quotaLine = {
		kind: "system",
		id: "s1",
		level: "error",
		text: "Claude Fake has reached your plan's usage limit. Nothing was lost. It resets at 03:00: try again then, or choose another model.",
		failure: "quota",
		provider: MODEL.provider,
		quotaWay: { kind: "sign-in", provider: "Fake Claude", resetsAt },
	};
	for (const { name } of CLOCKS) {
		const seeded = await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[name]!.id}/threads/c_clock_0001`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "standby", origin: "home", items: [{ kind: "user", id: "u1", text: "Earlier question." }, quotaLine] }) });
		assert(seeded.ok, `${name}: the conversation is saved, got ${seeded.status} ${await seeded.text()}`);
	}

	const browser = await chromium.launch();
	try {
		for (const { name, locale, region, clock } of CLOCKS) {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale, ...(region ? { userAgent: `${await browser.newPage().then((page) => page.evaluate(() => navigator.userAgent).finally(() => page.close()))} ExxpertsRegion/${region}` } : {}) });
			const page = await context.newPage();
			await openAppHome(page, baseUrl);
			const room = rooms[name]!;

			// The plan's reset, in the saved chat line.
			await page.locator(".persistent-agent-card").filter({ hasText: room.name }).getByRole("link").click();
			await page.getByText("Earlier question.").first().waitFor({ timeout: 15_000 });
			const line = page.locator(".failure-line", { hasText: "It resets" });
			await line.waitFor({ timeout: 10_000 });
			const said = (await line.innerText()).replace(/\s+/g, " ").trim();
			const reset = /It resets (?:at|tomorrow at|on .+? at) (.+?): try again then/.exec(said)?.[1];
			assert(reset !== undefined && clock.test(reset), `${name}: the plan's reset reads in the locale's clock, got ${JSON.stringify(said)}`);
			assert(/on [^.]*\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b[^.]* at/.test(said), `${name}: its day is in the page's English, got ${JSON.stringify(said)}`);
			console.log(`  ok  ${name}: a plan's reset reads "${reset}"`);

			// The Memory model's wait, on Memorize's first read.
			await openAllRooms(page, baseUrl);
			await page.locator(".persistent-agent-card").filter({ hasText: room.name }).getByRole("button", { name: "Maintain", exact: true }).click();
			await page.locator(".maintain-action").filter({ hasText: "Memorize" }).first().click();
			const wait = page.getByText(/^Can't reach the Memory model right now\. Trying again at .+\.$/);
			await wait.waitFor({ timeout: 12_000 });
			const next = /Trying again at (.+)\.$/.exec((await wait.innerText()).trim())?.[1];
			assert(next !== undefined && clock.test(next), `${name}: the wait's next try reads in the locale's clock, got ${JSON.stringify(next)}`);
			console.log(`  ok  ${name}: the Memory model's wait reads "${next}"`);
			await context.close();
		}
	} finally {
		await browser.close();
	}
	console.log("clock format smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
