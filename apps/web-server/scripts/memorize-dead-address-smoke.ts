// Memorize against a Memory model nothing listens for, through the real
// server and its real calls: the fold and the one-time sort each say the wait
// at once ("can't reach", not "busy"), ask the probe after the first wait, and
// stop on the notice then, never after the six minutes a busy model gets. The
// server's patience waits are shortened to PATIENCE_WAIT_MS here; that the first
// one is about 15 s is model-call-causes-smoke's, on a fake clock.
// The calls a screen waits on as one request (Memorize's and Review's first
// reads) publish the same wait on the room's status route while they wait.
// Maintain stays only on a shared server, so the address is the server's own:
// the notice sends the person to their admin. Offline: the provider's address is
// a closed port.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { unreachedCause, unreachedWayOn } from "../../web-ui/src/turn-failure-line.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-memorize-dead-address-"));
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
// Long enough that the page's status ask still lands inside it on a loaded machine.
const PATIENCE_WAIT_MS = 5_000;
let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

async function api(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method: init.method ?? "GET", signal: AbortSignal.timeout(5_000), ...(init.body !== undefined ? { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } } : {}) });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const page = (id: string, title: string) => [`### ${id} | CLOSED | 2026-09-11 | ${title}`, "", `**Session arc:** ${title} was settled.`, "", "**Body:**", `- ${title} is the durable point.`, "", "**Parked:**", "None", ""].join("\n");
	const unsorted = ["### Unsorted", "", "<!-- e: id=m-0101 kind=fact saved=2026-09-01 -->", "- Invoices go out on the first working day.", "", ""].join("\n");
	const createRoom = (name: string, withUnsorted: boolean) => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: MODEL, memory: MODEL });
		const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
		let text = fs.readFileSync(l1bPath, "utf-8");
		if (withUnsorted) {
			const active = /^##\s+Active Items\s*$/m.exec(text)!;
			text = `${text.slice(0, active.index)}${unsorted}${text.slice(active.index)}`;
		}
		const at = /^##\s+Recent Context\s*$/m.exec(text)!;
		fs.writeFileSync(l1bPath, `${text.slice(0, at.index + at[0].length)}\n\n${page("RC-0001", "First plan")}\n`, "utf-8");
		return agentId;
	};
	const rooms = { fold: createRoom("Fold Room", false), sort: createRoom("Sort Room", true) };
	const readRooms = { absorb: createRoom("Memorize Read Room", true), review: createRoom("Review Read Room", true) };
	const screenRoom = createRoom("Screen Room", true);

	// A shared server, the one place Maintain stays (the desktop learns from the chat).
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_PATIENCE_WAIT_MS: String(PATIENCE_WAIT_MS) }) as NodeJS.ProcessEnv,
	}, { shared: true });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	const ready = Date.now() + 25_000;
	while (!(await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok).catch(() => false))) {
		assert(server.exitCode == null, `server exited before startup with code ${server.exitCode}`);
		assert(Date.now() < ready, "server did not become ready");
		await new Promise((resolve) => setTimeout(resolve, 150));
	}

	await Promise.all(Object.entries(rooms).map(async ([kind, agentId]) => {
		const startedAt = Date.now();
		const proposed = await api(`/api/persistent-agents/${agentId}/absorb/propose`, { method: "POST", body: { assessmentMarkdown: "## What these sessions leave behind\n\n- One plan." } });
		assert(proposed.status === 202, `${kind}: Memorize starts, got ${proposed.status}: ${JSON.stringify(proposed.body)}`);
		const runUrl = `/api/persistent-agents/${agentId}/absorb/runs/${proposed.body.runId}`;
		let sawUnreached = false;
		let sawBusy = false;
		for (;;) {
			const polled = await api(runUrl);
			assert(polled.status === 200, `${kind}: the run can be watched, got ${polled.status}`);
			const run = polled.body;
			if (run.wait?.cause === "unreached") sawUnreached = true;
			if (run.wait?.cause === "busy") sawBusy = true;
			if (run.stop) {
				const seconds = (Date.now() - startedAt) / 1000;
				assert(run.stop.kind === "outage" && run.stop.cause === "not-answering", `${kind}: the run stops on the notice, got ${JSON.stringify(run.stop)}`);
				// The address is the server's own, so the notice sends the person to their admin.
				assert(run.stop.unreached === "local-connection", `${kind}: the stop says the model at the server's own address could not be reached, got ${JSON.stringify(run.stop)}`);
				assert(sawUnreached && !sawBusy, `${kind}: the wait was said as can't reach, never as busy (unreached ${sawUnreached}, busy ${sawBusy})`);
				assert(seconds >= PATIENCE_WAIT_MS / 1000 && seconds < 45, `${kind}: the notice comes after the first wait (${PATIENCE_WAIT_MS / 1000} s here), got ${seconds} s`);
				console.log(`  ok  ${kind}: a dead address says the wait at once and reaches the notice in ${Math.round(seconds)} s`);
				return;
			}
			assert(Date.now() - startedAt < 60_000, `${kind}: no notice within a minute (unreached ${sawUnreached}, busy ${sawBusy}, state ${run.state})`);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}));
	// The first reads: the request stays open through the wait, and the room's status says the wait meanwhile.
	await Promise.all(Object.entries(readRooms).map(async ([kind, agentId]) => {
		const startedAt = Date.now();
		const read = authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/${kind}/assess`, { method: "POST", body: "{}", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(60_000) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
		let seen: any = null;
		let answered: { status: number; body: any } | null = null;
		void read.then((result) => { answered = result; });
		while (!answered && Date.now() - startedAt < 55_000) {
			const status = await api(`/api/persistent-agents/${agentId}/${kind}/status`);
			if (status.body?.wait) seen = status.body.wait;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		const result = await read;
		assert(seen?.cause === "unreached" && typeof seen.nextTryAt === "string", `${kind}: the first read's wait shows on the room's status, got ${JSON.stringify(seen)}`);
		// Both reads end in the notice, so the screen offers its ways out instead of a missing first read.
		const ended = result.status === 503 && result.body?.code === "model_unreachable";
		assert(ended && Date.now() - startedAt >= PATIENCE_WAIT_MS, `${kind}: the first read ends after the wait, got ${result.status} ${JSON.stringify(result.body).slice(0, 300)}`);
		const notice = `Claude Fake ${unreachedCause("local-connection", true)}. Nothing was lost. ${unreachedWayOn("local-connection", true)}`;
		assert(result.body?.error === notice, `${kind}: the Memory model notice sends the person to their admin, got ${JSON.stringify(result.body?.error)}`);
		const after = await api(`/api/persistent-agents/${agentId}/${kind}/status`);
		assert(!after.body?.wait, `${kind}: the wait is gone once the read ended, got ${JSON.stringify(after.body?.wait)}`);
		console.log(`  ok  ${kind}: the first read's wait is said on the room's status while the request is open`);
	}));
	// On screen: Memorize's first read says the wait while its one request is open.
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("  skip the screen check (Chromium not installed)");
	} else {
		const browser = await chromium.launch();
		try {
			const ui = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
			await ui.clock.install();
			await openAppHome(ui, baseUrl);
			await ui.locator(".persistent-agent-card").filter({ hasText: "Screen Room" }).getByRole("button", { name: "Maintain", exact: true }).click();
			await ui.locator(".maintain-action").filter({ hasText: "Memorize" }).first().click();
			// The page asks the room's status every 3 s on its own clock: once the
			// server waits, the clock moves on to that ask, inside the shortened wait.
			const waitsBy = Date.now() + 12_000;
			while (!(await api(`/api/persistent-agents/${screenRoom}/absorb/status`)).body?.wait) {
				assert(Date.now() < waitsBy, "Memorize's first read waits on the server within 12 s");
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			await ui.clock.runFor(3_000);
			await ui.getByText(/^Can't reach the Memory model right now\. Trying again at .+\.$/).waitFor({ timeout: 12_000 });
			console.log("  ok  Memorize's first read says the wait on screen while it waits");
		} finally {
			await browser.close();
		}
	}
	console.log("memorize dead address smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
