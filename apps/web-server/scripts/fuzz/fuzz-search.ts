// The searches an AI does through its own provider, read from damaged streams: events left out, sent twice, out of order,
// with fields missing or of another kind, JSON cut in the middle, the connection gone. Every provider's way of saying it.
//
//   npx tsx scripts/fuzz/fuzz-search.ts [seed] [seconds]
//
// What counts as a find: an answer that never ends, an error thrown past the answer, an answer whose parts are not words,
// and one that can't be sent back as the chat's earlier answer with the next question.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { streamSimple } from "@exxeta/exxperts-ai";
import { oddValue, seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "20"] = process.argv.slice(2);
const random = seeded(`${seed}/search`);
// The SDKs print every damaged event they were sent.
console.error = console.warn = () => {};
const finds = new Map<string, string>(), ends: Record<string, number> = {};
const find = (what: string, detail: string) => { if (!finds.has(what)) finds.set(what, detail); };
let doing = "";
process.on("unhandledRejection", (error) => find(`thrown past the answer: ${String((error as Error)?.message ?? error).slice(0, 120)}`, `${(error as Error)?.stack}\n${doing}`));
process.on("uncaughtException", (error) => find(`thrown past the answer: ${error.message.slice(0, 120)}`, `${error.stack}\n${doing}`));

type Sent = Record<string, any>;
const url = "https://news.example/a", title = "A page";
const anthropic = (): Sent[] => [
	{ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "m", stop_reason: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "I look it up. " } },
	{ type: "content_block_stop", index: 0 },
	{ type: "content_block_start", index: 1, content_block: { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} } },
	{ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"query\":" } },
	{ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "\"news today\"}" } },
	{ type: "content_block_stop", index: 1 },
	{ type: "content_block_start", index: 2, content_block: { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: random.chance(0.2) ? { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } : [{ type: "web_search_result", url, title, encrypted_content: "abc", page_age: null }] } },
	{ type: "content_block_stop", index: 2 },
	{ type: "content_block_start", index: 3, content_block: { type: "text", text: "", citations: [] } },
	{ type: "content_block_delta", index: 3, delta: { type: "citations_delta", citation: { type: "web_search_result_location", url, title, encrypted_index: "x", cited_text: "It rained." } } },
	{ type: "content_block_delta", index: 3, delta: { type: "text_delta", text: "It rained." } },
	{ type: "content_block_stop", index: 3 },
	{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20, server_tool_use: { web_search_requests: 1 } } },
	{ type: "message_stop" },
];
const responses = (): Sent[] => {
	const search = { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", query: "news today", sources: [{ type: "url", url }] } };
	const cited = { type: "url_citation", url, title, start_index: 0, end_index: 9 };
	const message = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "It rained.", annotations: [cited] }] };
	return [
		{ type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
		{ type: "response.output_item.added", output_index: 0, item: { ...search, status: "in_progress", action: undefined } },
		{ type: "response.web_search_call.searching", output_index: 0, item_id: "ws_1" },
		{ type: "response.web_search_call.completed", output_index: 0, item_id: "ws_1" },
		{ type: "response.output_item.done", output_index: 0, item: search },
		{ type: "response.output_item.added", output_index: 1, item: { ...message, status: "in_progress", content: [] } },
		{ type: "response.content_part.added", output_index: 1, content_index: 0, item_id: "msg_1", part: { type: "output_text", text: "", annotations: [] } },
		{ type: "response.output_text.delta", output_index: 1, content_index: 0, item_id: "msg_1", delta: "It rained." },
		{ type: "response.output_text.annotation.added", output_index: 1, content_index: 0, annotation_index: 0, item_id: "msg_1", annotation: cited },
		{ type: "response.output_text.done", output_index: 1, content_index: 0, item_id: "msg_1", text: "It rained." },
		{ type: "response.output_item.done", output_index: 1, item: message },
		{ type: "response.completed", response: { id: "resp_1", status: "completed", output: [search, message], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
	];
};
const completions = (): Sent[] => {
	const chunk = (delta: Sent, more: Sent = {}) => ({ id: "c1", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: null }], ...more });
	return [
		chunk({ role: "assistant", content: "" }), chunk({ content: "It " }), chunk({ content: "rained." }),
		chunk({ annotations: [{ type: "url_citation", url_citation: { url, title, start_index: 0, end_index: 9 } }] }),
		{ ...chunk({}), choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
	];
};

/** One field somewhere in the event gone, or of another kind. */
function damaged(event: Sent): Sent {
	const copy = structuredClone(event);
	const places: Array<[Sent, string]> = [];
	const walk = (at: Sent) => { for (const key of Object.keys(at)) { places.push([at, key]); if (at[key] && typeof at[key] === "object") walk(at[key]); } };
	walk(copy);
	if (!places.length) return copy;
	const [at, key] = random.pick(places);
	if (random.chance(0.4)) delete at[key];
	else at[key] = random.chance(0.4) ? null : oddValue(random);
	return copy;
}

let next: { events: Sent[]; named: boolean; cut: boolean; whole?: true } = { events: [], named: false, cut: false };
const gateway = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		const { events, named, cut, whole } = next;
		res.writeHead(200, { "content-type": "text/event-stream" });
		for (const event of events) {
			const text = JSON.stringify(event);
			res.write(`${named ? `event: ${JSON.stringify(event.type ?? "").replace(/[\s"]/g, "")}\n` : ""}data: ${!whole && random.chance(0.01) ? text.slice(0, random.int(text.length)) : text}\n\n`);
		}
		if (cut) return void setTimeout(() => res.destroy(), 5);
		if (!named) res.write("data: [DONE]\n\n");
		res.end();
	});
});
await new Promise<void>((ready) => gateway.listen(0, "127.0.0.1", ready));
const base = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
const ways = [
	{ api: "anthropic-messages", provider: "anthropic", baseUrl: base, events: anthropic, named: true },
	{ api: "openai-responses", provider: "openai", baseUrl: `${base}/v1`, events: responses, named: true },
	{ api: "openai-completions", provider: "openai-compatible", baseUrl: `${base}/v1`, events: completions, named: false },
] as const;
const model = (way: (typeof ways)[number]) => ({ id: "m", name: "M", api: way.api, provider: way.provider, baseUrl: way.baseUrl, reasoning: false, input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100_000, maxTokens: 1_000 });

const until = Date.now() + Number(seconds) * 1_000;
let count = 0;
/** One question with a damaged answer, and the next one after it. */
async function once(): Promise<void> {
	count++;
	const way = random.pick(ways);
	let events = way.events();
	for (let changes = random.int(4); changes > 0; changes--) {
		const at = random.int(events.length);
		const change = random.pick(["leave out", "twice", "swap", "damage", "damage", "damage", "end here"]);
		if (change === "leave out") events.splice(at, 1);
		else if (change === "twice") events.splice(at, 0, structuredClone(events[at]!));
		else if (change === "swap") events.push(...events.splice(at, 1));
		else if (change === "damage" && events[at]) events[at] = damaged(events[at]!);
		else events = events.slice(0, at);
		if (!events.length) break;
	}
	next = { events, named: way.named, cut: random.chance(0.1) };
	doing = `${way.api}\n${events.map((event) => JSON.stringify(event)?.slice(0, 400)).join("\n")}`;
	const user = (content: string) => ({ role: "user", content, timestamp: 1 });
	const ask = async (messages: unknown[]) => {
		const stop = new AbortController();
		const stream = streamSimple(model(way) as never, { systemPrompt: "x", messages } as never, { apiKey: "k", maxRetries: 0, signal: stop.signal } as never);
		let last: any;
		const read = (async () => { for await (const event of stream) last = event; return "ended"; })();
		const how = await Promise.race([read, new Promise<string>((late) => setTimeout(() => late("late"), 8_000))]);
		if (how === "late") { stop.abort(); find(`${way.api}: an answer that never ends`, doing); }
		return last;
	};
	let last: any;
	try { last = await ask([user("What is new?")]); } catch (error) { find(`${way.api}: reading it throws ${String((error as Error).message).slice(0, 100)}`, `${(error as Error).stack}\n${doing}`); return; }
	const answer = last?.message ?? last?.error;
	const end = `${way.api} ${last?.type === "error" ? "failed" : last?.type}`;
	ends[end] = (ends[end] ?? 0) + 1;
	if (!answer) { find(`${way.api}: it ended with no answer and no error`, `${JSON.stringify(last)?.slice(0, 500)}\n${doing}`); return; }
	for (const part of answer.content ?? []) if ((part.type === "text" && typeof part.text !== "string") || (part.type === "thinking" && typeof part.thinking !== "string") || (part.type === "toolCall" && (typeof part.name !== "string" || typeof part.id !== "string"))) find(`${way.api}: a part of the answer is no words`, `${JSON.stringify(part).slice(0, 400)}\n${doing}`);
	for (const [name, tokens] of Object.entries(answer.usage ?? {})) if (typeof tokens === "number" && !Number.isFinite(tokens)) find(`${way.api}: ${name} is no number`, doing);
	if (last.type !== "done") return;
	next = { events: way.events(), named: way.named, cut: false, whole: true };
	doing = `the next question after\n${doing}`;
	const kept = JSON.parse(JSON.stringify(answer));
	try {
		const after = await ask([user("What is new?"), kept, user("And then?")]);
		if (after?.type !== "done") find(`${way.api}: the next question fails after it: ${String(after?.error?.errorMessage).slice(0, 120)}`, `${JSON.stringify(kept).slice(0, 900)}\n${doing}`);
	} catch (error) { find(`${way.api}: the next question throws ${String((error as Error).message).slice(0, 100)}`, `${(error as Error).stack}\n${doing}`); }
}
// An error of its own is told too: caught as one thrown past an answer, it would leave this waiting for ever.
while (Date.now() < until) await once().catch((error) => find(`the check itself fails: ${String((error as Error)?.message ?? error).slice(0, 120)}`, `${(error as Error)?.stack}\n${doing}`));
console.log(`seed ${seed}: ${count} answers, ${finds.size} finds`, JSON.stringify(ends));
for (const [what, detail] of finds) console.log(`FIND ${what}\n   ${detail.split("\n").slice(0, 26).join("\n   ").slice(0, 3_500)}`);
gateway.closeAllConnections();
process.exit(finds.size ? 1 : 0);
