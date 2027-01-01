// An AI that behaves badly on purpose: an OpenAI-compatible gateway whose streams break off, stall, repeat themselves or
// send nonsense, by a seed. With `share` at 0 it answers every time, in words.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ODD_TEXTS, oddValue, seeded, type Random } from "./fuzz-random.js";

export interface FuzzModel {
	port: number;
	/** How many of its answers go wrong, 0 to 1. */
	share: number;
	/** What each answer did, oldest first. */
	did: string[];
	/** The requests it got, as sent. */
	asked: string[];
	close(): void;
}

interface Asked { model?: string; stream?: boolean; tools?: Array<{ function?: { name?: string; parameters?: { properties?: Record<string, { type?: string; enum?: unknown[] }> } } }>; messages?: Array<{ role: string; content: unknown }> }

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Arguments for a tool: its own names, filled with what fits or with nonsense. */
function callFor(random: Random, asked: Asked): { name: string; args: string } {
	const tool = random.pick(asked.tools ?? [])?.function;
	const args = Object.fromEntries(Object.entries(tool?.parameters?.properties ?? {}).filter(() => random.chance(0.75)).map(([name, about]) => [name, random.chance(0.4) ? oddValue(random) : about.enum ? random.pick(about.enum) : about.type === "number" || about.type === "integer" ? random.int(5) : about.type === "boolean" ? random.chance(0.5) : about.type === "array" ? [] : about.type === "object" ? {} : random.pick(["notes", "kitchen", "https://example.com/", "ls", "/tmp", "a.md", "2026-12-30", ...ODD_TEXTS])]));
	// No AI writes more than this in one call.
	for (const [name, value] of Object.entries(args)) if ((JSON.stringify(value)?.length ?? 0) > 60_000) args[name] = "x".repeat(60_000);
	const text = JSON.stringify(args);
	return { name: random.chance(0.08) ? random.pick(["", "no_such_tool", "__proto__"]) : tool?.name ?? "x", args: random.chance(0.12) ? text.slice(0, random.int(text.length)) : text };
}

type Say = { raw(text: string): void; chunk(delta: unknown, finish?: unknown, extra?: object): void; end(): void; drop(): void; head(status: number, type: string): void };
type Way = [name: string, run: (say: Say, random: Random, asked: Asked) => void | Promise<void>];

const callChunks = (say: Say, random: Random, asked: Asked, calls: number, rename = false) => {
	for (let index = 0; index < calls; index += 1) {
		const { name, args } = callFor(random, asked);
		say.chunk({ role: "assistant", content: index ? undefined : "Looking.", tool_calls: [{ index, id: rename ? "same" : `call_${random.int(1e9)}`, type: "function", function: { name, arguments: "" } }] });
		for (let at = 0; at < args.length; at += 400) say.chunk({ tool_calls: [{ index, function: { arguments: args.slice(at, at + 400) } }] });
	}
};
const DONE = "data: [DONE]\n\n";
const USED = { usage: { prompt_tokens: 900, completion_tokens: 20, total_tokens: 920 } };

const WAYS: Way[] = [
	["calls", (say, random, asked) => { say.head(200, "text/event-stream"); callChunks(say, random, asked, 1 + random.int(3)); say.chunk({}, "tool_calls", USED); say.raw(DONE); say.end(); }],
	["calls", (say, random, asked) => { say.head(200, "text/event-stream"); callChunks(say, random, asked, 1); say.chunk({}, "tool_calls", USED); say.raw(DONE); say.end(); }],
	["many calls, one id", (say, random, asked) => { say.head(200, "text/event-stream"); callChunks(say, random, asked, 12, true); say.chunk({}, "tool_calls", USED); say.raw(DONE); say.end(); }],
	["calls cut in the middle", (say, random, asked) => { say.head(200, "text/event-stream"); callChunks(say, random, asked, 1); say.drop(); }],
	["calls that end as words", (say, random, asked) => { say.head(200, "text/event-stream"); callChunks(say, random, asked, 1); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
	["words cut in the middle", async (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "The first half of" }); await wait(30); say.drop(); }],
	["words that end without an end", (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "No end mark" }); say.end(); }],
	["an empty stream", (say) => { say.head(200, "text/event-stream"); say.end(); }],
	["an end with no words", (say) => { say.head(200, "text/event-stream"); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
	["lines that are no JSON", (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "Good, " }); say.raw("data: {\"choices\":[{\"del\n\n"); say.raw("data: <html>\n\n"); say.end(); }],
	["odd chunks", (say, random) => { say.head(200, "text/event-stream"); for (let left = 6; left > 0; left -= 1) say.raw(`data: ${JSON.stringify(random.pick<unknown>([null, [], {}, { choices: null }, { choices: [] }, { choices: [null] }, { choices: [{ delta: null }] }, { choices: [{ delta: { content: 5 } }] }, { choices: [{ delta: { tool_calls: [{}] } }] }, { choices: [{ delta: { tool_calls: [null] } }] }, { choices: [{ delta: { content: { a: 1 } } }] }]))}\n\n`); say.chunk({ content: "after" }, "stop"); say.raw(DONE); say.end(); }],
	["odd usage", (say, random) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "Counted oddly." }, "stop", { usage: random.pick<unknown>([{ prompt_tokens: -5, completion_tokens: "x", total_tokens: null }, { prompt_tokens: 1e18, completion_tokens: 1e18 }, null, "x", { cost: "NaN", prompt_tokens: 1.5 }]) }); say.raw(DONE); say.end(); }],
	["an unknown end", (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "Ended oddly." }, "exploded"); say.raw(DONE); say.end(); }],
	["the length limit", (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "Cut by the limit" }, "length", USED); say.raw(DONE); say.end(); }],
	["a filter", (say) => { say.head(200, "text/event-stream"); say.chunk({ role: "assistant", content: "" }, "content_filter"); say.raw(DONE); say.end(); }],
	["a web page", (say) => { say.head(200, "text/html"); say.raw("<!doctype html><title>Sign in</title>"); say.end(); }],
	["an error page", (say, random) => { say.head(random.pick([500, 502, 400, 404]), "text/html"); say.raw("<html>Bad gateway</html>"); say.end(); }],
	["an error", (say, random) => { say.head(random.pick([401, 403, 413, 422, 402]), "application/json"); say.raw(random.pick(["{}", "{\"error\":null}", "{\"error\":{\"message\":{\"a\":1}}}", "{\"error\":\"no\"}", ""])); say.end(); }],
	["odd words", (say, random) => { say.head(200, "text/event-stream"); for (let left = 4; left > 0; left -= 1) say.chunk({ role: "assistant", content: random.pick(ODD_TEXTS) }); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
	["a very long answer", (say) => { say.head(200, "text/event-stream"); for (let left = 40; left > 0; left -= 1) say.chunk({ role: "assistant", content: `${"| a | b ".repeat(2_000)}|\n` }); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
	["thousands of small chunks", (say) => { say.head(200, "text/event-stream"); for (let left = 5_000; left > 0; left -= 1) say.chunk({ content: "x " }); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
	["words after the end", (say) => { say.head(200, "text/event-stream"); say.chunk({ content: "One." }, "stop", USED); say.raw(DONE); say.chunk({ content: "Two." }, "stop"); say.raw(DONE); say.end(); }],
	["characters cut in half", (say) => { say.head(200, "text/event-stream"); say.raw("data: {\"id\":\"x\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"\\ud83d\"},\"finish_reason\":null}]}\r\n\r\n"); say.chunk({ content: "\udc4d done" }, "stop", USED); say.raw(DONE); say.end(); }],
	["no answer for a while, then gone", async (say) => { await wait(1_500); say.drop(); }],
	["thinking that never ends in words", (say) => { say.head(200, "text/event-stream"); for (let left = 30; left > 0; left -= 1) say.chunk({ reasoning_content: "hmm " }); say.chunk({}, "stop", USED); say.raw(DONE); say.end(); }],
];

export async function startFuzzModel(seed: string, share = 0.7): Promise<FuzzModel> {
	const random = seeded(`${seed}/model`);
	const model: FuzzModel = { port: 0, share, did: [], asked: [], close: () => { server.closeAllConnections(); server.close(); } };
	const server = http.createServer((req, res) => {
		const parts: Buffer[] = [];
		req.on("data", (part: Buffer) => parts.push(part));
		req.on("end", async () => {
			const body = Buffer.concat(parts).toString("utf8");
			if (req.method !== "POST") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "room-model" }] }));
			model.asked.push(body);
			let asked: Asked = {};
			try { asked = JSON.parse(body) as Asked; } catch {}
			res.on("error", () => {});
			const say: Say = {
				head: (status, type) => { res.writeHead(status, { "content-type": type }); },
				raw: (text) => { if (!res.destroyed) res.write(text); },
				chunk: (delta, finish = null, extra = {}) => say.raw(`data: ${JSON.stringify({ id: "cmpl_fuzz", object: "chat.completion.chunk", created: 1, model: asked.model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`),
				end: () => { res.end(); },
				drop: () => { res.destroy(); },
			};
			// After a few rounds of tools the answer comes in words, or a turn would never end.
			const results = (asked.messages ?? []).slice((asked.messages ?? []).map(({ role }) => role).lastIndexOf("user") + 1).length;
			const mine = random.fork(String(model.asked.length));
			if (results > 8 || !mine.chance(model.share)) {
				model.did.push("words");
				say.head(200, "text/event-stream");
				say.chunk({ role: "assistant", content: (asked.tools?.length ?? 0) > 0 ? "All is well." : "```json\n{\"ops\": [], \"notes\": []}\n```" });
				say.chunk({}, "stop", USED);
				say.raw(DONE);
				return say.end();
			}
			const ways = (asked.tools?.length ?? 0) > 0 ? WAYS : WAYS.filter(([name]) => !name.includes("call"));
			const [name, run] = mine.pick(ways);
			model.did.push(name);
			await run(say, mine, asked);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	model.port = (server.address() as AddressInfo).port;
	return model;
}
