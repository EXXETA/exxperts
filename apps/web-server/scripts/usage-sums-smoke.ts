// The Usage page's sums (usage-sums.ts, GET /api/usage/sums), beside the log they are made from:
// - an answer counts once, however many calls it took; looking after memory counts none;
// - money only where an account is paid per use, at the price stored with the answer, else today's, else none;
// - asked with what it has, the page gets new sums only when there are some, a room's new name or a new price included;
// - an answer the start-up import finds in a room's chat counts once too;
// - a start reads on from the kept file, and makes the sums again from the log when that file is damaged or the
//   log isn't the one it read;
// - a log that can't be read is an error, never empty sums; a shared server has no such page.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { UsageRow } from "../src/usage-log.js";

function same(actual: unknown, expected: unknown, what: string): void {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-usage-sums-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(appDir, "personalized-agents");
process.env.EXXETA_HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const logFile = path.join(appDir, "usage.jsonl");
const sumsFile = path.join(appDir, "usage-sums.json");

type Answer = { at: string; rooms: { id: string; name: string | null }[]; sources: { provider?: string }[]; sums: [number, number, number, number, number, number | null, string | null, string, number?, number?][] };

try {
	const { appendUsage } = await import("../src/usage-log.js");
	const { registerUsageApi } = await import("../src/usage-api.js");
	const { registerServerHooks } = await import("../src/server-hooks.js");
	const { importHistoricalSessionUsage } = await import("../src/usage-import.js");
	const handlers = new Map<string, (req: unknown, reply?: unknown) => Promise<any>>();
	const names = new Map([["sales", "Sales"]]);
	const prices = new Map([["gateway-foo foo-large", { input: 2, output: 10, cacheRead: 0, cacheWrite: 0 }]]);
	registerUsageApi({ get: (route: string, handler: (req: unknown, reply?: unknown) => Promise<any>) => handlers.set(route, handler) } as any, {
		findModel: (provider, modelId) => (prices.has(`${provider} ${modelId}`) ? { cost: prices.get(`${provider} ${modelId}`)! } : undefined) as any,
		liveAgents: () => names,
		roomNames: async () => ({ live: new Map(), archived: new Map() }),
		providerDisplayName: () => undefined,
	});
	const ask = (seen = ""): Promise<Answer> => handlers.get("/api/usage/sums")!({ query: { seen } });
	/** Each sum by its room, what answered, and what for where that is no chat: answers, tokens, money and where its price is from. */
	const told = ({ rooms, sources, sums }: Answer) => Object.fromEntries(sums.map(([, room, source, answers, tokens, cost, pricedAt, kind, ...rest]) => [`${rooms[room]!.id} ${sources[source]!.provider}${kind === "chat" ? "" : ` ${kind}`}`, cost === null ? [answers, tokens] : [answers, tokens, cost, pricedAt, ...rest]]));

	const at = new Date(2026, 2, 2, 9, 5).getTime();
	const call = (over: Partial<UsageRow>) => appendUsage({ ts: at, agent: "sales", persona: "business", model: "gpt-6", provider: "openai-codex", authType: "oauth", kind: "chat", input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: 0.5, ...over });
	// One answer of three calls, two of them steps; then one of a single call.
	call({ tools: ["read"] });
	call({ tools: ["read", "grep"] });
	call({ tools: ["read", "grep"] });
	call({});
	call({ kind: "upkeep" });
	call({ provider: "anthropic", authType: "api_key", model: "claude-opus-5-5", cost: 0.25 });
	call({ provider: "gateway-foo", authType: "api_key", model: "foo-large", input: 1_000_000, output: 0, cost: 0 });
	call({ provider: "gateway-gone", authType: "api_key", model: "bar", cost: 0 });
	const first = await ask();
	same(told(first), {
		"sales openai-codex": [2, 440],
		"sales openai-codex upkeep": [0, 110],
		"sales anthropic": [1, 110, 0.25, "turn", 0, 0],
		"sales gateway-foo": [1, 1_000_000, 2, "today", 0, 0],
		"sales gateway-gone": [1, 110, 0, "none", 0, 0],
	}, "answers, tokens and money");
	same([first.rooms, new Set(first.sums.map(([hour]) => hour)).size, first.sums[0]![0]], [[{ id: "sales", name: "Sales" }], 1, new Date(2026, 2, 2, 9).getTime()], "the room's name, and one hour's sums");
	same(await ask(first.at), { at: first.at }, "asked with what it has: nothing new");
	// A gateway that publishes its price, and a room renamed, write nothing to the log: the page hears of them all the same.
	prices.set("gateway-gone bar", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
	const priced = await ask(first.at);
	same(told(priced)["sales gateway-gone"], [1, 110, 100, "today", 0, 0], "a price found later");
	names.set("sales", "Sales and Marketing");
	same((await ask(priced.at)).rooms, [{ id: "sales", name: "Sales and Marketing" }], "a room's new name");
	prices.delete("gateway-gone bar");
	names.set("sales", "Sales");
	console.log("  ok  an answer counts once, upkeep none; money only where it is paid per use; nothing new is said in a word, and a new price or name is");

	// Later in the day, in another room.
	call({ ts: at + 3_600_000, agent: "archive" });
	const second = await ask(first.at);
	same([second.sums.length, second.sums.at(-1)!.slice(0, 1), told(second)["archive openai-codex"], second.rooms[1]], [6, [new Date(2026, 2, 2, 10).getTime()], [1, 110], { id: "archive", name: null }], "a new answer, in its own hour and room");

	// A cost the gateway told itself, one of zero too, and an answer cut before it was counted: the page can tell them from the rest.
	const paid = { ts: at + 3_600_000, agent: "legal", provider: "gateway-foo", authType: "api_key", model: "foo-large" } as const;
	call({ ...paid, cost: 0.75, told: true });
	call({ ...paid, cost: 0, told: true });
	call({ ...paid, cost: 0.2, estimated: true });
	same(told(await ask())["legal gateway-foo"], [3, 330, 0.95, "turn", 0.75, 0.2], "told and estimated dollars, and a told zero never priced again");
	const sheet: string[] = [];
	await handlers.get("/api/usage/export.csv")!({ query: {} }, { header() { return this; }, type() { return this; }, send(body: string) { sheet.push(body); return this; } }).then((body) => { if (typeof body === "string") sheet.push(body); });
	same(sheet[0]!.split("\n").filter((line) => line.includes(",legal,")).map((line) => line.split(",").slice(-3, -1)), [["0.75", "provider"], ["0", "provider"], ["0.2", "estimate"]], "the spreadsheet says where each cost is from");
	console.log("  ok  a provider's own figure and an estimate are told apart from tokens at the price on file");

	// Enough of the log for the sums to be kept, then a start of its own: a copy of the module, with nothing in memory.
	const padding = JSON.stringify({ ts: at, agent: "sales", persona: "business", model: "gpt-6", modelLabel: "m".repeat(1000), provider: "openai-codex", authType: "oauth", kind: "chat", input: 1, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
	fs.appendFileSync(logFile, `${padding}\n`.repeat(9_000));
	const whole = told(await ask());
	same([whole["sales openai-codex"], fs.existsSync(sumsFile)], [[9_000, 9_000], true], "the long log's sums, kept in their file");
	let starts = 0;
	const started = async () => {
		const { usageSums } = await import(`../src/usage-sums.ts?start=${++starts}`) as typeof import("../src/usage-sums.js");
		const { sums, rooms, sources } = await usageSums();
		return sums.map((sum) => [rooms[sum.room], sources[sum.source]!.provider, sum.hour, sum.answers, sum.tokens]);
	};
	const kept = fs.readFileSync(sumsFile, "utf-8");
	const before = await started();
	same(before.reduce((sum, one) => sum + (one[3] as number), 0), 9_009, "a start reads the kept sums");
	call({ ts: at + 3_600_000, agent: "archive" });
	same((await started()).reduce((sum, one) => sum + (one[3] as number), 0), 9_010, "and what the log has new, once");
	fs.writeFileSync(sumsFile, kept.slice(0, kept.length / 2));
	same((await started()).reduce((sum, one) => sum + (one[3] as number), 0), 9_010, "a damaged file: the sums are made again from the log");
	const lost = JSON.parse(kept);
	lost.sums[0].answers = null;
	fs.writeFileSync(sumsFile, JSON.stringify(lost));
	same((await started()).reduce((sum, one) => sum + (one[3] as number), 0), 9_010, "so are sums that are no numbers");
	fs.writeFileSync(sumsFile, kept);
	fs.writeFileSync(logFile, `${JSON.stringify({ ...JSON.parse(padding), modelLabel: undefined })}\n`);
	same((await started()).map((one) => one[3]), [1], "another log in its place: its own sums alone");
	console.log("  ok  a start reads on from the kept sums, and makes them again when their file or the log is another");

	// An answer the log missed, found in the room's chat at a start: a call that runs a tool, then the one that answers.
	const sessions = path.join(process.env.EXXETA_PERSISTENT_AGENTS_ROOT!, "found", "runtime", "pi-sessions");
	fs.mkdirSync(sessions, { recursive: true });
	const iso = (ms: number) => new Date(at + ms).toISOString();
	const usage = (input: number) => ({ input, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } });
	fs.writeFileSync(path.join(sessions, "c_found.jsonl"), [
		{ type: "session", version: 3, id: "s1", timestamp: iso(0), cwd: "/tmp" },
		{ type: "model_change", id: "m1", parentId: null, timestamp: iso(0), provider: "anthropic", modelId: "claude-opus-5-5" },
		{ id: "u1", parentId: "m1", timestamp: iso(1000), message: { role: "user", content: [{ type: "text", text: "What is in the folder?" }] } },
		{ id: "a1", parentId: "u1", timestamp: iso(2000), message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "t1", name: "ls", arguments: {} }], usage: usage(301) } },
		{ id: "r1", parentId: "a1", timestamp: iso(3000), message: { role: "toolResult", toolCallId: "t1", toolName: "ls", content: [{ type: "text", text: "notes.md" }] } },
		{ id: "a2", parentId: "r1", timestamp: iso(4000), message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "One file, notes.md." }], usage: usage(302) } },
	].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
	same(importHistoricalSessionUsage(process.env.EXXETA_PERSISTENT_AGENTS_ROOT!, () => {})?.rows, 2, "both calls are found");
	same(told(await ask())["found anthropic"]?.slice(0, 2), [1, 623], "they are one answer");
	console.log("  ok  an answer found in a room's chat at a start counts once");

	fs.rmSync(logFile);
	fs.mkdirSync(logFile);
	const said = { status: 200, body: undefined as any };
	const reply = { code(status: number) { said.status = status; return this; }, send(body: unknown) { said.body = body; return this; } };
	const req = { query: {}, log: { error() {}, warn() {} } };
	await handlers.get("/api/usage/sums")!(req, reply);
	same([said.status, said.body?.code], [500, "usage_unreadable"], "a log that can't be read");
	fs.rmdirSync(logFile);

	registerServerHooks({});
	await handlers.get("/api/usage/sums")!(req, reply);
	same([said.status, said.body?.code], [404, "usage_sums_off"], "a shared server");
	console.log("  ok  a log that can't be read is an error, and a shared server answers no sums");
	console.log("usage-sums smoke: ok");
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
