// How much of an AI plan is used (plan-use.ts), against a real spawned server with stand-ins for Claude Code and
// GitHub's Copilot program:
//
// - Claude's five hours and week are read behind an answer in a room, kept over a restart, and an answer without them changes nothing;
// - GitHub is asked for Copilot's month, once and not at every look; where it doesn't say, nothing stands there;
// - readings are kept over time and start anew with the limit; a limit whose time is over isn't told as still used;
// - a plan that only says that its limit is reached is believed until its next answer;
// - a Claude Code that was chosen with a key and is on a plan by now counts as a plan, also at a reached spending limit;
// - signing out forgets it; a shared server has none; a phone with a room hidden from it learns nothing.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import WebSocket from "ws";
import { claudeCodeStandIn, ON_PLAN, WITH_A_KEY } from "./claude-code-stand-in.js";
import { copilotProgramStandIn } from "./copilot-program-stand-in.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

function same(actual: unknown, expected: unknown, what: string): void {
	if (!isDeepStrictEqual(actual, expected)) throw new Error(`${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
const waitUntil = waitEvery(50);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-plan-use-"));
const home = path.join(root, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const authFile = path.join(agentDir, "auth.json");
fs.writeFileSync(authFile, JSON.stringify({ anthropic: { type: "claude_code" }, "github-copilot": { type: "copilot_program", login: "alex-example" } }), { mode: 0o600 });
fs.writeFileSync(path.join(home, ".exxperts", "app", "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "anthropic" }), { mode: 0o600 });

const endpoint = http.createServer((req, res) => {
	req.resume().on("end", () => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "A plain answer." } });
		send("content_block_stop", { index: 0 });
		send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		send("message_stop", {});
		res.end();
	});
});

const claude = claudeCodeStandIn(path.join(root, "claude"));
const month = new Date(Date.now() + 9 * 86_400_000).toISOString();
const copilot = copilotProgramStandIn(root, { page: "yes", keychain: true, spent: false, models: ["claude-sonnet-5.5"], answer: "Yes.", quota: { usedRequests: 270, entitlementRequests: 300, resetDate: month } });
fs.mkdirSync(path.join(agentDir, "copilot", "home"), { recursive: true });
fs.writeFileSync(path.join(agentDir, "copilot", "home", "account"), "");
const servers: ChildProcessWithoutNullStreams[] = [];
const output: string[] = [];

async function start(): Promise<string> {
	const port = await freePort();
	const env = { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".."), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CLAUDE_CODE: claude.file, EXXPERTS_COPILOT_PROGRAM: copilot.folder };
	const server = startSmokeServer({ env: smokeHomeEnv(home, env) as NodeJS.ProcessEnv });
	servers.push(server);
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready");
	return `http://127.0.0.1:${port}`;
}

async function say(baseUrl: string, room: string, conversation: string): Promise<void> {
	await authedFetch(`${baseUrl}/api/persistent-agents/${room}/threads/${conversation}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "home", items: [] }) });
	const frames: any[] = [];
	const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${room}&conversationId=${conversation}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
	try {
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room is ready");
		socket.send(JSON.stringify({ type: "prompt", text: "Hello" }));
		await waitUntil(() => frames.some((frame) => frame.type === "error" || frame.event?.type === "agent_end"), "the turn ended");
	} finally {
		socket.close();
	}
}

try {
	// What is kept over time, without a server.
	const own = await import("../src/plan-use.js");
	const HOUR = 3_600_000, now = Date.now(), week = now + 100 * HOUR;
	own.notePlanUse("anthropic", { main: { used: .2, startsAt: week - 168 * HOUR, resetsAt: week }, short: { used: .5, startsAt: now - 4 * HOUR, resetsAt: now + HOUR } }, now - 5 * HOUR);
	own.notePlanUse("anthropic", { main: { used: .3, startsAt: week - 168 * HOUR, resetsAt: week + 900 } }, now - 2 * HOUR);
	own.notePlanUse("anthropic", { main: { used: .31, startsAt: week - 168 * HOUR, resetsAt: week } }, now - 2 * HOUR + 60_000);
	own.notePlanUse("anthropic", { main: { used: .32, startsAt: week - 168 * HOUR, resetsAt: week } }, now - 2 * HOUR + 120_000);
	same(own.planUses(now).anthropic, { at: now - 2 * HOUR + 120_000, readings: [[now - 5 * HOUR, .2], [now - 2 * HOUR, .3], [now - 2 * HOUR + 120_000, .32]], main: { used: .32, startsAt: week - 168 * HOUR, resetsAt: week }, short: { used: .5, startsAt: now - 4 * HOUR, resetsAt: now + HOUR } }, "readings over time");
	same(own.planUses(week + 1).anthropic, { at: now - 2 * HOUR + 120_000, readings: [] }, "a limit whose time is over isn't told");
	own.notePlanUse("anthropic", { main: { used: .01, startsAt: week, resetsAt: week + 168 * HOUR } }, week + HOUR);
	same(own.planUses(week + 2 * HOUR).anthropic?.readings, [[week + HOUR, .01]], "a new week starts a new line");
	const fiveHours = { used: .6, startsAt: week + HOUR, resetsAt: week + 6 * HOUR };
	own.notePlanUse("anthropic", { short: fiveHours }, week + 2 * HOUR);
	const both = own.planUses(week + 3 * HOUR).anthropic;
	same([both?.main?.used, both?.short, both?.readings.length], [.01, fiveHours, 1], "told of the five hours alone, the week stands");
	const signedIn = fs.readFileSync(authFile, "utf8");
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(signedIn), anthropic: { type: "claude_code", billed: true } }));
	same(own.planUses(week + 3 * HOUR).anthropic, undefined, "a Claude Code that bills every message is no plan");
	fs.writeFileSync(authFile, signedIn);
	own.forgetPlanUse("anthropic");
	own.forgetPlanUse("openai-codex");
	same(own.planUses().anthropic, { readings: [] }, "forgotten, and still connected");
	// A plan that says no more than that its limit is reached.
	const { appendUsage } = await import("../src/usage-log.js");
	const { logProviderCallFailed } = await import("../src/usage-recording.js");
	await import("../src/plan-use-routes.js");
	const chatgpt = () => own.planUses()["openai-codex"];
	same(chatgpt(), undefined, "a plan that isn't connected isn't told");
	const refused = () => logProviderCallFailed({ provider: "openai-codex" }, Object.assign(new Error("You have hit your ChatGPT usage limit."), { status: 429 }));
	refused();
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(authFile, "utf8")), "openai-codex": { type: "oauth", access: "a", refresh: "r", expires: now + HOUR, clientId: "made-up" } }));
	same(chatgpt(), { readings: [] }, "connected, and nothing said");
	logProviderCallFailed({ provider: "openai-codex" }, new Error("fetch failed"));
	same(chatgpt(), { readings: [] }, "another failure is no limit");
	refused();
	same(typeof chatgpt()?.reachedAt, "number", "the limit is reached");
	appendUsage({ ts: now, agent: "r", persona: "p", provider: "openai-codex", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0 });
	same(chatgpt(), { readings: [] }, "an answer came, so it isn't any more");
	fs.rmSync(path.join(home, ".exxperts", "app", "usage.jsonl"));
	fs.rmSync(path.join(agentDir, "plan-use.json"));

	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const reset = Math.floor(now / 1000) + 9000;
	claude.set({ endpoint: `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`, planUse: { five_hour: { utilization: .34, resetsAt: reset }, seven_day: { utilization: .48, resetsAt: reset + 200_000 } } });
	const agents = await import("../src/persistent-agents.js");
	const room = agents.createPersistentAgentFromScaffoldInput({ displayName: "Plan Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	let baseUrl = await start();
	const plans = async () => ((await (await authedFetch(`${baseUrl}/api/usage/plans`)).json()) as any).plans;

	same((await plans()).anthropic, { readings: [] }, "nothing is said before Claude has said it");
	await waitUntil(async () => !!(await plans())["github-copilot"].main, "GitHub said it");
	same((await plans())["github-copilot"].main, { used: .9, startsAt: new Date(month).setUTCMonth(new Date(month).getUTCMonth() - 1), resetsAt: Date.parse(month) }, "Copilot's month");
	await plans();
	same(copilot.notes("quota").length, 1, "GitHub is not asked at every look");

	await say(baseUrl, room, "conv_one");
	await waitUntil(async () => !!(await plans()).anthropic.main, "Claude said it");
	const said = (await plans()).anthropic;
	same([said.main, said.short, said.readings.length], [{ used: .48, startsAt: (reset + 200_000 - 7 * 86_400) * 1000, resetsAt: (reset + 200_000) * 1000 }, { used: .34, startsAt: (reset - 5 * 3600) * 1000, resetsAt: reset * 1000 }, 1], "Claude's week and five hours");
	claude.set({ planUse: undefined });
	await say(baseUrl, room, "conv_two");
	same((await plans()).anthropic, said, "an answer that says nothing of it changes nothing");
	console.log("  ok  Claude's limits are read behind an answer, Copilot's when the page is looked at");

	// GitHub doesn't say, after a restart.
	await stopSmokeServer(servers.pop()!);
	copilot.says({ quota: undefined });
	baseUrl = await start();
	same([(await plans()).anthropic, (await plans())["github-copilot"].main.used], [said, .9], "kept over a restart");
	await waitUntil(() => copilot.notes("quota").length === 2, "GitHub is asked anew");
	same((await plans())["github-copilot"].main.used, .9, "what GitHub said last stays");
	const out = await authedFetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "github-copilot" }) });
	same([out.ok, Object.keys(await plans()).includes("github-copilot"), Object.keys(JSON.parse(fs.readFileSync(path.join(agentDir, "plan-use.json"), "utf8")))], [true, false, ["anthropic"]], "signing out forgets it");
	const claudeWay = async () => ((await (await authedFetch(`${baseUrl}/api/web-chat/model-status`)).json()) as any).providers.find((provider: any) => provider.id === "anthropic").billed;
	const onPlan = fs.readFileSync(authFile, "utf8");
	same(await claudeWay(), undefined, "a Claude Code on a plan");
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(onPlan), anthropic: { type: "claude_code", billed: true } }));
	same([await claudeWay(), (await plans()).anthropic], [true, undefined], "one that bills every message is told so to the lists of AIs, and has no plan on Usage");
	console.log("  ok  kept over a restart, forgotten with the sign-in");

	// "Use it anyway" was said of a key, and Claude Code is signed in to a plan since.
	const usageFile = path.join(home, ".exxperts", "app", "usage.jsonl"), stored = () => JSON.parse(fs.readFileSync(authFile, "utf8")).anthropic;
	const paidAs = () => fs.readFileSync(usageFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((row) => row.provider === "anthropic").map((row) => row.authType);
	const before = paidAs().length;
	await say(baseUrl, room, "conv_three");
	await waitUntil(() => paidAs().length > before, "the answer is in the usage log");
	same([paidAs().slice(before), stored(), await claudeWay()], [["oauth"], { type: "claude_code" }, undefined], "its first answer on the plan is no money, and no list says that it bills");
	const limits = await import("../src/spending-limit.js");
	appendUsage({ ts: Date.now(), agent: room, persona: "p", provider: "anthropic", authType: "api_key", model: "claude-opus-5-5", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 10 });
	limits.setSpendingLimit(null, 5);
	process.env.EXXPERTS_CLAUDE_CODE = claude.file;
	const anyway = { type: "claude_code", billed: true };
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(onPlan), anthropic: anyway }));
	same([await limits.spendingStop(room, "anthropic"), stored()], [null, { type: "claude_code" }], "a reached limit doesn't stop a plan");
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(onPlan), anthropic: anyway }));
	claude.set({ status: WITH_A_KEY });
	same([(await limits.spendingStop(room, "anthropic"))?.why, stored()], ["reached", anyway], "nor does it let a key go on");
	limits.setSpendingLimit(null, null);
	claude.set({ status: ON_PLAN });
	fs.writeFileSync(authFile, onPlan);
	console.log("  ok  a Claude Code that is on a plan by now counts as one, though it was chosen with a key");

	// The route itself, with a phone's requests marked as the remote door marks them.
	const { app } = await import("../src/server-app.js");
	const { remoteRoomExposure } = await import("../src/request-checks.js");
	app.addHook("onRequest", async (req) => { if (req.headers["x-smoke-phone"]) (req as any).exxRemoteDevice = { id: "phone" }; });
	await import("../src/plan-use-routes.js");
	own.notePlanUse("anthropic", { main: { used: .48, startsAt: week - 168 * HOUR, resetsAt: week } });
	const onPhone = async () => Object.keys((await app.inject({ url: "/api/usage/plans", headers: { ...SMOKE_AUTH_HEADERS, "x-smoke-phone": "1" } })).json().plans);
	same((await onPhone()).includes("anthropic"), true, "a phone that sees every room reads it");
	remoteRoomExposure.setExposed(room, false);
	same(await onPhone(), [], "a phone with a hidden room learns nothing");
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	same((await app.inject({ url: "/api/usage/plans", headers: SMOKE_AUTH_HEADERS })).statusCode, 404, "a shared server has none");
	console.log("  ok  a phone with a hidden room learns nothing, and a shared server has none");
	console.log("plan use smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	for (const server of servers) await stopSmokeServer(server).catch(() => {});
	endpoint.closeAllConnections();
	endpoint.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(0);
