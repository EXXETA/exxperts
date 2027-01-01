// A promise that fails with nobody waiting for it ends no room's work: the server writes it to its log and goes on. An
// error thrown where nobody catches it still ends it, with its stack in the log first. And in a smoke either one ends the
// server, so a fault of that kind fails the check that meets it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-stray-failure-"));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function withServer(name: string, extra: Record<string, string>, run: (one: { plant(kind: string): Promise<void>; ended(): Promise<boolean>; answers(): Promise<boolean>; log(): string }) => Promise<void>): Promise<void> {
	const home = path.join(root, name), file = path.join(root, `${name}.plant`);
	const agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, LOG_LEVEL: "warn", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, STRAY_FAILURE_FILE: file, ...extra });
	const server = startSmokeServer({ env: env as NodeJS.ProcessEnv }, { imports: [pathToFileURL(path.join(import.meta.dirname, "stray-failure-preload.mjs")).href] });
	let log = "";
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });
	const gone = new Promise<true>((resolve) => server.once("exit", () => resolve(true)));
	try {
		await waitForServer(server, baseUrl, 60_000);
		await run({
			plant: async (kind) => { fs.writeFileSync(`${file}.new`, kind); fs.renameSync(`${file}.new`, file); for (let tries = 0; fs.existsSync(file) && tries < 200; tries += 1) await wait(50); await wait(300); },
			ended: () => Promise.race([gone, wait(10_000).then(() => false)]),
			answers: async () => (await authedFetch(`${baseUrl}/api/persistent-agents`)).status === 200,
			log: () => log,
		});
	} finally {
		await stopSmokeServer(server);
	}
}

try {
	await Promise.all([
		withServer("app", { EXXPERTS_STRAY_FAILURES: "" }, async ({ plant, ended, answers, log }) => {
			await plant("reject");
			await plant("reject with nothing");
			assert.ok(await answers(), `the app goes on after a failure nobody caught\n${log().slice(-2_000)}`);
			assert.match(log(), /planted rejection.*stray-failure-preload\.mjs.*the app goes on/, "with its stack in the log");
			assert.match(log(), /not an Error: undefined/, "also one that says nothing");
			await plant("throw");
			assert.ok(await ended(), "an error nobody caught still ends the server");
			assert.match(log(), /planted error.*stray-failure-preload\.mjs.*the server ends/, "with its stack in the log first");
		}),
		withServer("smoke", {}, async ({ plant, ended, log }) => {
			await plant("reject");
			assert.ok(await ended(), `in a smoke a failure nobody caught ends the server, so the smoke fails\n${log().slice(-2_000)}`);
		}),
	]);
	console.log("stray failure smoke: PASS");
} finally {
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
