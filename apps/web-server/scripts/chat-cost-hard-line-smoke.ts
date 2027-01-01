// HARD LINE, money: what chats cost. The measured days together cost less than with today's five-minute cache and old
// tool results swapped for a note every few messages; a normal day, a research day and a day of coffee breaks each cost
// less; and on those three days most of what is sent is read from the cache.
//
// A real server, a room over its socket, and Anthropic's own address answered by a stand-in on this machine that keeps
// a prompt cache as the provider documents it and reports what it read and wrote. The server's clock is moved on
// between messages. Each request is priced twice at the published prices: as it was sent, and as it would have been.
// The days:
// - a normal day, whose chat is asked for the hour once a pause has shown it pays; a research day, with a large result
//   in nearly every turn; a day of coffee breaks;
// - a room asked one question every few hours, and work without a pause: neither is asked for the hour;
// - talk alone; one large result followed by long talk with no pause, and the same after a break;
// - a chat kept for the hour whose Memory is then switched off, and a room whose Memory is off from the start: neither
//   is asked for the hour with Memory off, and the second costs what it cost before;
// - talk around large results, and the same with the room left and opened again now and then, which costs no more;
// - talk with the room's tools changed after each break; one continuous chat whose older parts are set aside;
// - a schedule's run in a room open on a shared server, which is never asked for the hour.
// A table gives each day before and now, and the most its chat was above before at any moment.
// What the app records for these calls is what the provider bills, hour-long writes at their own price, and no words.
//
// Offline: nothing leaves the machine.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { agedToolResultNote } from "../../../pi-package/extensions/tool-result-aging/index.js";

const waitUntil = waitEvery(25);
const MODEL = "claude-opus-5-5";
// Dollars per million tokens, from the provider's price page.
const PRICE = { input: 4, output: 20, read: 0.2, write5m: 5, write1h: 8 };
const ANSWER_TOKENS = 300;
// How many messages of talk build a chat before its breaks.
const TALK = 40;
const MINUTE = 60_000;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// --- The provider's prompt cache, as it is documented ------------------------------------------------------------------

interface Block {
	text: string;
	mark?: "5m" | "1h";
}
interface Bill {
	input: number;
	read: number;
	write5m: number;
	write1h: number;
}
const tokens = (text: string) => Math.ceil(text.length / 4);
const dollars = (bill: Bill) => (bill.input * PRICE.input + bill.read * PRICE.read + bill.write5m * PRICE.write5m + bill.write1h * PRICE.write1h) / 1e6;

/** The prompt in the order the provider reads it: tools, system, messages. */
function blocksOf(body: any): Block[] {
	const block = (owner: string, part: any): Block => {
		const { cache_control: mark, ...rest } = part;
		return { text: owner + JSON.stringify(rest), ...(mark ? { mark: mark.ttl === "1h" ? "1h" : "5m" } : {}) };
	};
	return [
		...(body.tools ?? []).map((tool: any) => block("tool", tool)),
		...(Array.isArray(body.system) ? body.system : []).map((part: any) => block("system", part)),
		...body.messages.flatMap((message: any) => (typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content).map((part: any) => block(message.role, part))),
	];
}

/** A cache of prompt starts, each alive for its life from the start of the request that last wrote or read it. */
class PromptCache {
	private readonly starts = new Map<string, { life: number; used: number }>();
	bill(blocks: Block[], at: number): Bill {
		const bill: Bill = { input: 0, read: 0, write5m: 0, write1h: 0 };
		const prefixes = blocks.reduce<string[]>((all, block) => [...all, `${all.at(-1) ?? ""}${block.text.length}:${hash(block.text)};`], []);
		const alive = (n: number) => {
			const start = this.starts.get(prefixes[n]!);
			return start !== undefined && at - start.used < start.life;
		};
		const marks = blocks.flatMap((block, n) => (block.mark ? [n] : []));
		let hit = -1;
		for (let n = marks.at(-1) ?? -1; n >= 0 && hit < 0; n -= 1) if (alive(n)) hit = n;
		for (let n = 0; n <= hit; n += 1) if (alive(n)) this.starts.get(prefixes[n]!)!.used = at;
		blocks.forEach((block, n) => {
			const count = tokens(block.text);
			const mark = marks.find((marked) => marked >= n);
			if (n <= hit) bill.read += count;
			else if (mark === undefined) bill.input += count;
			else if (blocks[mark]!.mark === "1h") bill.write1h += count;
			else bill.write5m += count;
		});
		for (const n of marks) if (n > hit) this.starts.set(prefixes[n]!, { life: blocks[n]!.mark === "1h" ? 60 * MINUTE : 5 * MINUTE, used: at });
		return bill;
	}
}
function hash(text: string): number {
	let value = 0;
	for (let n = 0; n < text.length; n += 1) value = (Math.imul(value, 31) + text.charCodeAt(n)) | 0;
	return value;
}

// --- The days, and what each request would have been before ------------------------------------------------------------

interface Day {
	name: string;
	/**
	 * Each message: the minutes since the one before, whether it reads the file, whether a schedule sends it, whether
	 * Memory is switched off first, whether the room's tools are changed first, whether the chat is so long by then that
	 * its turn's end sets the older part aside, how many of its first requests the provider fails, and whether the room was
	 * left and opened again first.
	 */
	messages: Array<{ after: number; reads: boolean; scheduled?: boolean; memoryOff?: boolean; toolsChanged?: boolean; partClosed?: boolean; fails?: number; reopened?: boolean }>;
	fileTokens: number;
	/** The room is one continuous chat, whose older parts are set aside as it grows. */
	oneChat?: boolean;
}

/** Bursts of `burst` messages a minute and a half apart, then the pauses in turn. `reads` of ten messages read the file. */
function day(name: string, count: number, burst: number, pauses: number[], reads: number, fileTokens: number): Day {
	return { name, fileTokens, messages: Array.from({ length: count }, (_, n) => ({ after: n % burst ? 1.5 : pauses[(n / burst) % pauses.length]!, reads: (n * 7) % 10 < reads })) };
}

/** The note the app sends in place of an old result of the file read, as long as the app's: every time it names is as long. */
function noteFor(result: any): string {
	const blocks: any[] = Array.isArray(result.content) ? result.content : [{ text: String(result.content ?? "") }];
	return agedToolResultNote({ toolName: "read_file", chars: blocks.reduce((sum, block) => sum + String(block.text ?? "").length, 0), imageCount: 0, timestamp: 0 });
}

/** One room's day as it goes:the turn under way, the results first seen whole, and the two ledgers. */
class Ledger {
	turn = 0;
	readonly sent = new PromptCache();
	readonly before = new PromptCache();
	cost = 0;
	costBefore = 0;
	/** The most the chat had cost above before, after any of its calls. */
	worst = 0;
	hours = 0;
	calls = 0;
	/** The tokens of all prompts sent, and those read from the cache. */
	sentTokens = 0;
	readTokens = 0;
	/** The calls for the hour made by a schedule's run, and once Memory was switched off. */
	hoursInRuns = 0;
	hoursWithMemoryOff = 0;
	private readonly results = new Map<string, { turn: number; part: any }>();

	/** Prices one request both ways; the bill as sent is what the stand-in reports. */
	take(body: any, at: number): Bill {
		const bill = this.sent.bill(blocksOf(body), at);
		const answer = (ANSWER_TOKENS * PRICE.output) / 1e6;
		this.cost += dollars(bill) + answer;
		this.costBefore += dollars(this.before.bill(blocksOf(this.asBefore(body)), at)) + answer;
		this.worst = Math.max(this.worst, this.cost - this.costBefore);
		this.calls += 1;
		this.sentTokens += bill.input + bill.read + bill.write5m + bill.write1h;
		this.readTokens += bill.read;
		if (blocksOf(body).some((block) => block.mark === "1h")) this.hours += 1;
		return bill;
	}

	/** The same request with the five-minute cache, and each old large result a note from the turn the steps of four reach it. */
	private asBefore(body: any): any {
		const boundary = Math.max(0, Math.floor((this.turn - 6) / 4) * 4);
		const part = (original: any) => {
			const { cache_control: mark, ...rest } = original;
			const marked = mark ? { cache_control: { type: "ephemeral" } } : {};
			if (rest.type !== "tool_result") return { ...rest, ...marked };
			const id = String(rest.tool_use_id);
			if (!this.results.has(id)) this.results.set(id, { turn: this.turn, part: rest });
			const seen = this.results.get(id)!;
			const old = seen.turn <= boundary && JSON.stringify(seen.part.content).length > 2_100;
			return { ...seen.part, ...(old ? { content: [{ type: "text", text: noteFor(seen.part) }] } : {}), ...marked };
		};
		return {
			...body,
			tools: (body.tools ?? []).map(part),
			system: Array.isArray(body.system) ? body.system.map(part) : body.system,
			messages: body.messages.map((message: any) => ({ ...message, content: typeof message.content === "string" ? message.content : message.content.map(part) })),
		};
	}
}

// --- The stand-in for Anthropic's address, and a server whose clock moves --------------------------------------------------

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chat-cost-"));
const tempHome = path.join(tempRoot, "home");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentDir, appDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const clockFile = path.join(tempRoot, "clock");
let ahead = 0;
const setAhead = (ms: number) => fs.writeFileSync(clockFile, String((ahead = ms)));
setAhead(0);

let ledger = new Ledger();
// How many of the next chat requests the stand-in fails.
let failing = 0;
const endpoint = http.createServer((req, res) => {
	const parts: Buffer[] = [];
	req.on("data", (chunk: Buffer) => parts.push(chunk));
	req.on("end", () => {
		const body = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
		const tools: string[] = (body.tools ?? []).map((tool: any) => String(tool.name));
		// A learn's call is no chat call: refused as a model not offered, so it waits and nothing is learned.
		if (tools.length === 0) {
			res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "this stand-in answers no learn" } }));
			return;
		}
		// The provider failing on its own side, unbilled: the client asks again, then the session does.
		if (failing > 0) {
			failing -= 1;
			res.writeHead(503, { "content-type": "application/json", "retry-after-ms": "10" }).end(JSON.stringify({ type: "error", error: { type: "api_error", message: "this stand-in is busy" } }));
			return;
		}
		const bill = ledger.take(body, Date.now() + ahead);
		const last = body.messages.at(-1);
		const resultsBack = Array.isArray(last.content) && last.content.some((part: any) => part.type === "tool_result");
		const reads = !resultsBack && JSON.stringify(body.messages.slice(-2)).includes("Read notes.txt now");
		const event = (type: string, payload: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		event("message_start", { message: { id: `msg_${ledger.calls}`, type: "message", role: "assistant", model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: bill.input, output_tokens: 1, cache_read_input_tokens: bill.read, cache_creation_input_tokens: bill.write5m + bill.write1h, cache_creation: { ephemeral_5m_input_tokens: bill.write5m, ephemeral_1h_input_tokens: bill.write1h } } } });
		event("content_block_start", { index: 0, content_block: reads ? { type: "tool_use", id: `toolu_${ledger.turn}_${ledger.calls}`, name: "read_file", input: {} } : { type: "text", text: "" } });
		event("content_block_delta", { index: 0, delta: reads ? { type: "input_json_delta", partial_json: JSON.stringify({ name: "notes.txt" }) } : { type: "text_delta", text: "That is in the notes. ".repeat(60) } });
		event("content_block_stop", { index: 0 });
		event("message_delta", { delta: { stop_reason: reads ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: ANSWER_TOKENS } });
		event("message_stop", {});
		res.end();
	});
});

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const json = async (pathname: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> => {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
};
const WebSocketImpl: any = (await import("ws")).default;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | undefined;
const days: Array<{ name: string; ledger: Ledger }> = [];
const usageFile = path.join(appDir, "usage.jsonl");
const recorded = () => (fs.existsSync(usageFile) ? fs.readFileSync(usageFile, "utf8").split("\n").filter(Boolean) : []);

async function live(plan: Day): Promise<Ledger> {
	ledger = new Ledger();
	const recordedBefore = recorded().length;
	const created = await json("/api/persistent-agents", "POST", { displayName: plan.name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const id = String(created.body?.agent?.id ?? "");
	assert(created.status === 201 && id, `the room is made, got ${created.status} ${JSON.stringify(created.body)}`);
	const line = "The contract with Nordwind renews in May and is signed by both sides.\n";
	const attached = await json(`/api/persistent-agents/${id}/files`, "POST", { filename: "notes.txt", contentBase64: Buffer.from(line.repeat(Math.ceil((plan.fileTokens * 4) / line.length))).toString("base64") });
	assert(attached.body?.name === "notes.txt", `the file is attached, got ${attached.status} ${JSON.stringify(attached.body)}`);
	const runtimeDir = path.join(appDir, "personalized-agents", id, "runtime");
	// As the update writes it (one-chat-switch.ts): no route turns it on.
	if (plan.oneChat) fs.writeFileSync(path.join(runtimeDir, "one-chat.json"), JSON.stringify({ schemaVersion: 1, on: true, changedAt: new Date(Date.now() + ahead).toISOString() }));
	const conversation = "conv_day_0001";
	const partsClosed = () => (fs.existsSync(path.join(runtimeDir, "segments", conversation)) ? fs.readdirSync(path.join(runtimeDir, "segments", conversation)).length : 0);
	const folder = path.join(tempHome, "Documents", id);
	let bash = false;
	const thread = await json(`/api/persistent-agents/${id}/threads/${conversation}`, "PUT", { state: "active", origin: "launcher", model: { provider: "anthropic-api-key", model: MODEL }, items: [] });
	assert(thread.status === 200, `the conversation is made, got ${thread.status} ${JSON.stringify(thread.body)}`);
	const frames: any[] = [];
	const open = () => {
		const opened = new WebSocketImpl(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${id}&conversationId=${conversation}&modelProvider=anthropic-api-key&model=${MODEL}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		opened.on("message", (data: unknown) => { frames.push(JSON.parse(String(data))); });
		opened.on("error", () => {});
		return opened;
	};
	let socket = open();
	let memoryOff = false;
	try {
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), `${plan.name} is ready`);
		for (const message of plan.messages) {
			setAhead(ahead + message.after * MINUTE);
			ledger.turn += 1;
			if (message.reopened) {
				const left = frames.length;
				await new Promise<void>((resolve) => { socket.once("close", () => resolve()); socket.close(); });
				socket = open();
				await waitUntil(() => frames.slice(left).some((frame) => frame.type === "ready"), `${plan.name} is ready again at message ${ledger.turn}`);
			}
			const from = frames.length;
			const hoursBefore = ledger.hours;
			if (message.memoryOff) {
				memoryOff = true;
				const switched = await json(`/api/persistent-agents/${id}/memory-switch`, "PUT", { on: false });
				assert(switched.status === 200 && switched.body?.on === false, `Memory is switched off, got ${switched.status} ${JSON.stringify(switched.body)}`);
			}
			if (message.toolsChanged) {
				// A folder given, then commands switched on and off: each one changes the tools every request begins with.
				fs.mkdirSync(folder, { recursive: true });
				bash = !bash;
				const saved = await json(`/api/persistent-agents/${id}/workspace-default`, "PUT", { root: folder, workspaceAccessMode: "localFiles", bashEnabled: bash });
				assert(saved.status === 200, `the room's tools are changed, got ${saved.status} ${JSON.stringify(saved.body)}`);
			}
			const partsBefore = partsClosed();
			if (message.partClosed) {
				// Earlier screen items, more than one part holds, so this turn's end sets the older part aside.
				const record = await json(`/api/persistent-agents/${id}/threads/${conversation}`);
				const items: any[] = record.body?.thread?.items ?? [];
				const padding = Array.from({ length: 1_600 }, (_, n) => ({ kind: n % 2 ? "assistant" : "user", id: `${conversation}-pad-${ledger.turn}-${n}`, text: `earlier ${n}` }));
				const padded = await json(`/api/persistent-agents/${id}/threads/${conversation}`, "PUT", { state: "active", origin: "launcher", model: { provider: "anthropic-api-key", model: MODEL }, items: [...padding, ...items] });
				assert(padded.status === 200, `the record is padded, got ${padded.status}`);
			}
			failing = message.fails ?? 0;
			const text = message.reads ? `${ledger.turn}: Read notes.txt now and answer.` : `${ledger.turn}: And what follows from that?`;
			if (message.scheduled) {
				// After the clock's jump the room counts as closed until its lock is renewed.
				const lock = path.join(appDir, ".room-locks", `${id}.json`);
				await waitUntil(() => Date.now() + ahead - Number(JSON.parse(fs.readFileSync(lock, "utf8")).lastSeen) < MINUTE, `${plan.name}: the open room's lock is renewed`, 45_000);
				const made = await json(`/api/persistent-agents/${id}/schedules`, "POST", { name: "A look", type: "once", schedule: "+1s", prompt: text, enabled: true });
				assert(made.status === 201, `the schedule is made, got ${made.status} ${JSON.stringify(made.body)}`);
			} else socket.send(JSON.stringify({ type: "prompt", text }));
			await waitUntil(() => frames.slice(from).some((frame) => frame.event?.type === "agent_end"), `${plan.name}, message ${ledger.turn}`, message.scheduled ? 60_000 : undefined).catch(async (error) => {
				throw message.scheduled ? new Error(`${(error as Error).message}; its runs: ${JSON.stringify((await json(`/api/persistent-agents/${id}/background-runs`)).body)}`) : error;
			});
			await waitForTurnSettled(json, id, `${plan.name}, message ${ledger.turn} settles`);
			if (message.partClosed) await waitUntil(() => partsClosed() > partsBefore, `${plan.name}: the older part is set aside at message ${ledger.turn}`);
			if (message.scheduled) ledger.hoursInRuns += ledger.hours - hoursBefore;
			if (memoryOff) ledger.hoursWithMemoryOff += ledger.hours - hoursBefore;
		}
	} finally {
		socket.close();
	}
	const read = plan.messages.filter((message) => message.reads).length;
	assert(ledger.calls === plan.messages.length + read, `${plan.name}: every message is answered, and ${read} read the file: ${ledger.calls} calls`);
	assert(failing === 0, `${plan.name}: every failure the stand-in held was asked again, ${failing} left`);
	const rows = () => recorded().slice(recordedBefore);
	const cost = () => rows().reduce((sum, row) => sum + JSON.parse(row).cost, 0);
	await waitUntil(() => Math.abs(cost() - ledger.cost) < 0.001, `${plan.name}: the recorded cost is the bill of $${ledger.cost.toFixed(3)}`).catch((error) => { throw new Error(`${(error as Error).message}, got $${cost().toFixed(3)}`); });
	assert(!/follows from that|Nordwind|notes\.txt/.test(rows().join("\n")), `${plan.name}: the records hold counts, never the chat's words`);
	days.push({ name: plan.name, ledger });
	return ledger;
}

/** The share of what was sent that was read from the cache. */
const cached = (each: Ledger) => each.readTokens / each.sentTokens;

/** Each day before and now, the most its chat was above before at any moment, and the share read from the cache. */
function table(): string {
	const percent = (now: number, before: number) => `${now > before ? "+" : ""}${((now / before - 1) * 100).toFixed(1)}%`;
	const rows = days.map(({ name, ledger: each }) => `| ${name} | $${each.costBefore.toFixed(3)} | $${each.cost.toFixed(3)} | ${percent(each.cost, each.costBefore)} | $${Math.max(0, each.worst).toFixed(3)} | ${Math.round(cached(each) * 100)}% | ${each.hours} of ${each.calls} |`);
	const before = days.reduce((sum, each) => sum + each.ledger.costBefore, 0);
	const now = days.reduce((sum, each) => sum + each.ledger.cost, 0);
	return ["| Day | Before | Now | Change | Worst above before | Read from the cache | Calls for the hour |", "| --- | --- | --- | --- | --- | --- | --- |", ...rows, `| All days | $${before.toFixed(3)} | $${now.toFixed(3)} | ${percent(now, before)} | | | |`].join("\n");
}

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const standIn = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "anthropic-api-key": { type: "api_key", key: "synthetic-key" } }), { mode: 0o600 });
	// The server's own clock, ahead by what the smoke says, and Anthropic's address answered here.
	const preload = path.join(tempRoot, "preload.mjs");
	fs.writeFileSync(preload, `import fs from "node:fs";
const RealDate = Date;
const now = () => RealDate.now() + (Number(fs.readFileSync(${JSON.stringify(clockFile)}, "utf8")) || 0);
globalThis.Date = class extends RealDate {
	constructor(...args) { super(...(args.length ? args : [now()])); }
	static now() { return now(); }
};
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
	const url = String(input?.url ?? input);
	return url.startsWith("https://api.anthropic.com") ? realFetch(url.replace("https://api.anthropic.com", ${JSON.stringify(standIn)}), init) : realFetch(input, init);
};
`);
	const start = async (shared: boolean) => {
		server = startSmokeServer({
			env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, LOG_LEVEL: "warn", NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" }) as NodeJS.ProcessEnv,
		}, { shared });
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitForServer(server, baseUrl, 60_000);
	};
	await start(false);
	const offered = await json("/api/persistent-agent-ai-profiles/custom", "PUT", { providerId: "anthropic-api-key", label: "Claude API key", roomModels: [MODEL], learnModel: MODEL });
	assert(offered.status === 200, `the key's model is offered, got ${offered.status} ${JSON.stringify(offered.body)}`);

	const talkFor = (count: number) => Array.from({ length: count }, () => ({ after: 1.5, reads: false }));
	const normal = await live(day("A normal day", 40, 5, [20, 35, 12, 45, 25, 300, 15, 40], 4, 3_000));
	const research = await live(day("A research day", 30, 5, [20, 35, 12, 45, 25, 300], 9, 8_000));
	const rare = await live(day("One question every few hours", 12, 1, [130, 200, 90], 4, 3_000));
	const steady = await live(day("Work without a pause", 24, 24, [300], 4, 3_000));
	await live(day("Talk alone", 40, 5, [20, 35, 12, 45, 25, 300, 15, 40], 0, 3_000));
	const coffee = await live(day("Coffee breaks", 20, 1, [20, 35, 12, 45, 25], 4, 3_000));
	// One large result, then talk with no pause.
	await live({ name: "One read, then talk without a pause", fileTokens: 8_000, messages: [{ after: 1.5, reads: true }, ...Array.from({ length: 149 }, () => ({ after: 1, reads: false }))] });
	// The same after a break, so the cache is kept for the hour when the talk begins.
	await live({ name: "One read, a break, then talk without a pause", fileTokens: 8_000, messages: [{ after: 1.5, reads: true }, { after: 1.5, reads: false }, { after: 20, reads: false }, ...Array.from({ length: 149 }, () => ({ after: 1, reads: false }))] });
	// Talk with large results, kept for the hour after a break; the second time the room is left and opened again now and then.
	// Both begin at nine in the morning: every request holds the day's date, so a room opened again past midnight does write its chat anew.
	const atNine = () => { const nine = new Date(Date.now() + ahead); nine.setDate(nine.getDate() + 1); nine.setHours(9, 0, 0, 0); setAhead(nine.getTime() - Date.now()); };
	const readsOf = (count: number) => Array.from({ length: count }, () => ({ after: 1.5, reads: true }));
	const kept = (name: string, reopened: boolean): Day => ({ name, fileTokens: 8_000, messages: [...readsOf(2), ...talkFor(4), { after: 12, reads: false }, ...readsOf(4), ...Array.from({ length: 10 }, (_, n) => ({ after: 1, reads: false, reopened: reopened && n % 3 === 0 }))] });
	atNine();
	const stayed = await live(kept("Reads, a break, more reads, then talk", false));
	atNine();
	const reopened = await live(kept("The same, the room opened again and again", true));
	// A chat kept for the hour, then Memory switched off: the start of every request changes, so all of it is written
	// again. The provider fails the first requests after the switch, so the one that is answered is a retry.
	const read = { after: 1.5, reads: true };
	const switched = await live({ name: "Memory switched off in a chat kept for the hour", fileTokens: 3_000, messages: [read, read, read, read, read, { after: 20, reads: false }, { after: 1.5, reads: false, memoryOff: true, fails: 3 }, { after: 1.5, reads: false }] });
	// Talk, then after each break the room's tools changed: every request after one begins anew, so all of it is written.
	await live({ name: "Tools changed after each break", fileTokens: 3_000, messages: [...talkFor(TALK), { after: 20, reads: false }, { after: 1.5, reads: false }, ...Array.from({ length: 3 }, () => ({ after: 20, reads: false, toolsChanged: true }))] });
	// One continuous chat: the turn after a break sets its older part aside, and the breaks after it outlast the hour.
	await live({ name: "A part set aside after a break", fileTokens: 3_000, oneChat: true, messages: [...talkFor(TALK), ...Array.from({ length: 4 }, (_, n) => [{ after: 20, reads: false, partClosed: n < 3 }, { after: 70, reads: false }, { after: 1.5, reads: false }]).flat()] });
	// A normal day in a room whose Memory was switched off before it began: today's cache, and today's cost.
	const normalShape = day("A room with Memory off", 40, 5, [20, 35, 12, 45, 25, 300, 15, 40], 4, 3_000);
	const off = await live({ ...normalShape, messages: normalShape.messages.map((message, n) => (n === 0 ? { ...message, memoryOff: true } : message)) });
	// On the desktop a run has a session of its own; on a shared server it answers through the open room's.
	await stopSmokeServer(server);
	await start(true);
	const open = day("A schedule in an open room", 24, 3, [20, 35, 12, 45], 4, 3_000);
	const scheduled = await live({ ...open, messages: [...open.messages, { after: 10, reads: false, scheduled: true }] });
	console.log(table());

	const before = days.reduce((sum, each) => sum + each.ledger.costBefore, 0);
	const now = days.reduce((sum, each) => sum + each.ledger.cost, 0);
	assert(now < before, `the measured days together cost less than before: $${before.toFixed(3)} before, $${now.toFixed(3)} now`);
	for (const usual of [normal, research, coffee]) {
		const name = days.find((each) => each.ledger === usual)!.name;
		assert(usual.cost < usual.costBefore, `${name} costs less than before: $${usual.costBefore.toFixed(3)} before, $${usual.cost.toFixed(3)} now`);
		assert(cached(usual) > 0.5, `${name}: most of what is sent is read from the cache, got ${Math.round(cached(usual) * 100)}%`);
	}
	assert(reopened.cost <= stayed.cost * 1.01, `leaving a room and opening it again writes nothing of its chat again: $${stayed.cost.toFixed(3)} without, $${reopened.cost.toFixed(3)} with`);
	assert(normal.hours > 0, "a normal day's chat is asked for the hour");
	assert(rare.hours === 0 && steady.hours === 0, `a room asked now and then, and work without a pause, are never asked for the hour: ${rare.hours} and ${steady.hours} calls`);
	assert(switched.hours > 0 && switched.hoursWithMemoryOff === 0, `a chat kept for the hour is asked for it no more once Memory is off: ${switched.hours} calls for the hour, ${switched.hoursWithMemoryOff} with Memory off`);
	// It sends what today's app sends; "before" is this smoke's own pricing of that, which matches it to a few tenths of a cent.
	assert(off.hours === 0 && Math.abs(off.cost - off.costBefore) <= 0.005, `a room with Memory off is never asked for the hour and costs what it did: ${off.hours} calls for the hour, $${off.costBefore.toFixed(4)} before, $${off.cost.toFixed(4)} now`);
	assert(scheduled.hours > 0 && scheduled.hoursInRuns === 0, `on a shared server, where Memory isn't offered, the open room's chat is asked for the hour, and a schedule's run through it never is: ${scheduled.hours} calls for the hour, ${scheduled.hoursInRuns} in the run`);
	console.log("chat cost hard line smoke passed");
} catch (error) {
	console.error(output.join("").slice(-6_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	endpoint.closeAllConnections();
	endpoint.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
