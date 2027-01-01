// A scheduled task whose words an AI wrote, made from a card in the chat, in a room that opens public websites without
// asking. A real server and a scripted model.
//
// - its words aren't the person's: a word of them for a new site opens nothing, and the run goes on;
// - a task the person wrote opens it as before, and an address without such a word opens for both.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { longJobsModel } from "./long-jobs-model.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
delete process.env.EXXPERTS_LINUX_BOX;
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");
const tempHome = path.join(fs.mkdtempSync(path.join(process.platform === "linux" ? "/var/tmp" : os.tmpdir(), "exxperts-words-by-ai-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

// One conversation holds both runs, so each has a word of its own.
const STREET = { Typed: "Rosenweg", Card: "Zwingliweg" };
const told = new Map<string, string[]>();
const model = longJobsModel({
	"chat": ({ told: prompt, results }) => {
		const who = /Card|Typed/.exec(prompt)?.[0];
		if (!who) return { words: "Hello." };
		told.set(who, results);
		if (results.length === 0) return { calls: [{ name: "fetch_url", arguments: { url: "https://one.invalid/" } }] };
		if (results.length === 1) return { calls: [{ name: "fetch_url", arguments: { url: `https://two.invalid/?q=${STREET[who as "Card" | "Typed"]}` } }] };
		return { words: `${who} done.` };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await keptPort(), room = `http://127.0.0.1:${port}/api/persistent-agents/${roomId}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const send = async (where: string, body: unknown, method = "POST") => {
	const response = await authedFetch(`${room}${where}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const said = await response.json() as any;
	assert.ok(response.ok, `${where}: ${response.status} ${JSON.stringify(said)}`);
	return said;
};
try {
	await waitUntil(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const { protection } = await (await authedFetch(`${room}/bash-settings`)).json() as { protection: { state: string } };
	if (protection.state !== "on") {
		console.log("scheduled words by ai smoke skipped (nothing protects a room's commands on this computer)");
	} else {
		const folder = path.join(tempHome, "Trips");
		fs.mkdirSync(folder);
		await send("/workspace-default", { root: folder, workspaceAccessMode: "localFiles", bashEnabled: true }, "PUT");
		await send("/bash-settings", { autoApprove: true, protection: { state: "on" } }, "PUT");
		for (const [who, more] of [["Typed", {}], ["Card", { requestId: "offer-call-1" }]] as const) {
			const made = await send("/schedules", { name: `${who} task`, type: "cron", schedule: "0 0 7 * * *", prompt: `${who}: look for a café near ${STREET[who]}.`, enabled: true, ...more });
			await send(`/schedules/${(made.job ?? made).id}/run`, {});
			await waitUntil(() => told.get(who)?.length === 2, `the task “${who}” was told of both pages (${JSON.stringify(told.get(who))})`, 60_000);
		}
		const NOT_OPENED = /nobody|not opened|wasn't opened|declined/i;
		assert.doesNotMatch(told.get("Typed")!.join("\n"), NOT_OPENED);
		assert.doesNotMatch(told.get("Card")![0]!, NOT_OPENED);
		assert.match(told.get("Card")![1]!, NOT_OPENED);
		console.log("scheduled words by ai smoke passed: a word of a task an AI wrote goes to no new site unasked, one the person wrote does");
	}
} catch (error) {
	console.error(JSON.stringify([...told], null, 1));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
