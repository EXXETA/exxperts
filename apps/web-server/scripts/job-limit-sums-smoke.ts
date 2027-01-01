// A research job's limit in money (room-jobs/job-limit.ts), over hundreds of made-up jobs: cheap and dear AIs, long and short
// pages, thinking or not, a provider that keeps what it read, for an hour too, or doesn't, pauses in which it forgets, and
// conversations that are shortened midway, some of them for nothing. Whatever comes, no job passes its limit, and each still
// gets its report. Pure: no server, no request.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Context, SimpleStreamOptions } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";
import type { CallUsage } from "../src/call-usage.js";
import type { RoomJob } from "../src/room-jobs/jobs-store.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-sums-"));
const agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentDir, path.join(home, ".exxperts", "app")]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir });
const PRICES = [
	{ input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
	{ input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
	{ input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
	// Keeps what it read without charging for it.
	{ input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0 },
];
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Made up", baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", models: PRICES.map((cost, at) => ({ id: `ai-${at}`, name: `AI ${at}`, contextWindow: 1_000_000, maxTokens: 32_000, cost })) } } }));
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic" } }));
const { createJobMeter, limitsFor } = await import("../src/room-jobs/job-limit.js");

/** The same jobs on every run. */
let state = Number(process.env.JOB_SUMS_SEED ?? 7);
const chance = (): number => {
	state = (state + 0x6d2b79f5) | 0;
	let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
	mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
	return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
};
const oneOf = <Each>(all: readonly Each[]): Each => all[Math.floor(chance() * all.length)]!;
const THINKS = { low: 2_048, medium: 8_192, high: 16_384 };

const JOBS = Number(process.env.JOB_SUMS ?? 400);
const shares: number[] = [];
let shortened = 0;
for (let run = 0; run < JOBS; run++) {
	const at = Math.floor(chance() * PRICES.length), price = PRICES[at]!, model = { provider: "openai-compatible", model: `ai-${at}` };
	const level = oneOf([undefined, "low", "medium", "high"] as const);
	const limit = oneOf(limitsFor(model, level).slice(0, 5));
	assert.ok("dollars" in limit, "paid by use, it is held to a sum");
	const keeps = oneOf(["no", "short", "short", "hour"] as const), charsPerToken = 3.1 + chance();
	let now = 1e12, cost = 0, kept = { tokens: 0, at: 0 }, asked = false;
	const meter = createJobMeter({ id: "job", roomId: "room", model, limit, steps: [] } as unknown as RoomJob, { searchesInside: chance() < 0.3, keep: (used) => { cost = used.cost; }, now: () => now });
	const messages: unknown[] = [{ role: "user", content: "x".repeat(chance() * 20_000) }];
	// Stands in for the provider: it writes up to all it may, and thinks on top of that.
	const agent = { streamFn: (_model: unknown, context: Context, options: SimpleStreamOptions) => {
		asked = true;
		const read = Math.ceil(JSON.stringify([context.systemPrompt, context.messages]).length / charsPerToken);
		const cached = keeps !== "no" && now - kept.at < (keeps === "hour" ? 3_600_000 : 300_000) ? Math.min(kept.tokens, read) : 0, fresh = read - cached;
		const output = Math.floor((options.maxTokens ?? 32_000) * (chance() < 0.3 ? 1 : chance())) + Math.floor((options.reasoning ? THINKS[options.reasoning as keyof typeof THINKS] : 0) * chance());
		const writes = keeps !== "no" && price.cacheWrite > 0, hour = writes && keeps === "hour" && price.cacheWrite === 1.25 * price.input;
		const perFresh = hour ? 2 * price.input : writes ? price.cacheWrite : price.input;
		const usage = { input: writes ? 0 : fresh, cacheRead: cached, cacheWrite: writes ? fresh : 0, ...(hour ? { cacheWrite1h: fresh } : {}), output, totalTokens: read + output, cost: (fresh * perFresh + cached * price.cacheRead + output * price.output) / 1e6 } as CallUsage;
		kept = { tokens: read, at: now };
		meter.spend(usage);
		messages.push({ role: "assistant", content: [{ type: "text", text: "y".repeat(Math.min(output * 3, 400_000)) }] });
	} };
	meter.hold({ agent } as unknown as AgentSession);
	const ask = (): boolean => {
		asked = false;
		void (agent.streamFn as (...given: unknown[]) => unknown)({ maxTokens: 32_000, api: "openai-completions", provider: model.provider, id: model.model }, { systemPrompt: "s".repeat(40_000), messages: [...messages], tools: [] }, { reasoning: level });
		return asked;
	};
	let steps = 0, shortenings = 0;
	/** By an AI that may be a cheaper one. A summary that failed is paid too, and leaves the conversation as it was. */
	const shorten = () => {
		const by = { provider: model.provider, model: `ai-${chance() < 0.5 ? 0 : at}` }, its = PRICES[Number(by.model.slice(3))]!;
		const reads = JSON.stringify(messages).length / 3, writes = 18_000;
		if (!meter.mayShorten(by, { reads, writes })) return;
		shortenings += 1;
		const input = Math.floor(reads * chance()), output = Math.floor(writes * chance());
		meter.spend({ input, output, cost: (input * its.input + output * its.output) / 1e6 } as CallUsage, by);
		if (chance() < 0.2) return;
		messages.splice(0, messages.length - 1, { role: "user", content: "k".repeat(30_000) });
		meter.shortened();
	};
	while (steps < 400 && ask()) {
		steps += 1;
		// Now and then the next step comes so late that the provider has forgotten what it read.
		now += chance() < 0.05 ? 600_000 : 20_000;
		for (let page = Math.ceil(chance() * 3); page > 0; page--) messages.push({ role: "toolResult", toolName: "fetch_url", content: [{ type: "text", text: "z".repeat(chance() * chance() * 60_000) }] });
		if (chance() < 0.1) shorten();
	}
	const what = JSON.stringify({ shortenings, run, price, limit, level, keeps, steps, cost });
	assert.ok(steps > 0, `it could begin: ${what}`);
	assert.ok(meter.reached, `research that never ends is ended: ${what}`);
	meter.writeNow();
	messages.push({ role: "user", content: "Write it now." });
	assert.ok(ask(), `there is something left for the report: ${what}`);
	assert.ok(cost <= limit.dollars, `it stays inside its limit: ${what}`);
	shares.push(cost / limit.dollars);
	shortened += shortenings;
}
shares.sort((a, b) => a - b);
const usual = shares[Math.floor(shares.length / 2)]!;
assert.ok(usual > 0.75, `and it uses what it was given: ${usual}`);
console.log(`✓ ${JOBS} made-up jobs, shortened ${shortened} times, stayed inside their limits, each with a report; half of them used more than ${Math.round(100 * usual)}% of it`);
console.log("job limit sums smoke passed");
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
