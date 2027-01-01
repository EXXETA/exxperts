// A room's AI searches with its own company's search, asked with the search words alone (src/company-search.ts).
//
// What each company is sent is read from the real request, which a stand-in answers: no account, nothing leaves the
// computer. Who searches for which AI under each setting, what Usage counts, and what happens when a company doesn't
// search come from the same code the rooms run.
//
// Run: node scripts/run-smokes.mjs company-search
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeCodeStandIn, SIGNED_OUT } from "./claude-code-stand-in.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-company-search-"));
process.env.HOME = process.env.USERPROFILE = home;
process.env.EXXPERTS_STATE_HOME = path.join(home, "state");
delete process.env.EXXETA_SEARCH_PROVIDER;
delete process.env.EXXETA_SEARCH_BASE_URL;
const claude = claudeCodeStandIn(path.join(home, "claude"), { search: { said: "The tram runs every 10 minutes.", pages: [{ title: "Trams", url: "https://example.com/tram" }] } });
process.env.EXXPERTS_CLAUDE_CODE = claude.file;

const { getModel } = await import("@exxeta/exxperts-ai");
const { CLAUDE_CODE_BILLED_CREDENTIAL, CLAUDE_CODE_CREDENTIAL } = await import("@exxeta/exxperts-ai/claude-code-credential");
const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
const { createWebSearchExtension } = await import("../../../pi-package/extensions/web-search/index.js");
const { aiSearchPrint, createNativeProviderSearchExtension, resolveNativeProviderSearchDecision } = await import("../../../pi-package/extensions/web-search/native-provider-search.js");
const { companySearchFor } = await import("../src/company-search.js");
const { searchEnginesAhead } = await import("../src/carried-question.js");

const QUERY = "tram 28 timetable";
const settings = (saved: object | null): void => {
	const file = productAppStatePath("web-search.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	if (saved) fs.writeFileSync(file, JSON.stringify(saved));
	else fs.rmSync(file, { force: true });
};
const model = (provider: string, id: string, more: object = {}): any => ({ ...(getModel(provider as never, id as never) as object), ...more });
const MODELS = {
	chatgpt: model("openai-codex", "gpt-6-luna"),
	plan: model("anthropic", "claude-opus-5-5"),
	key: model("anthropic", "claude-opus-5-5", { provider: "anthropic-api-key" }),
	openai: model("openai", "gpt-6.2-sol"),
	openrouter: model("openrouter", "anthropic/claude-haiku-5.5"),
	free: { ...model("openrouter", "anthropic/claude-haiku-5.5"), id: "some/model:free" },
	gateway: { ...model("openrouter", "anthropic/claude-haiku-5.5"), provider: "gateway-acme", id: "house-model", baseUrl: "https://gateway.test/v1", compat: { supportsWebSearch: true } },
	unticked: { ...model("openrouter", "anthropic/claude-haiku-5.5"), provider: "gateway-acme", id: "house-model", baseUrl: "https://gateway.test/v1", compat: {} },
	copilot: model("github-copilot", "claude-haiku-5.5"),
	google: { ...model("openai", "gpt-6.2-sol"), provider: "google" },
};
type Name = keyof typeof MODELS;

/** What went out, and what comes back: a list of answers, the last one for all that follow. */
const sent: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
let answers: Array<() => Response> = [];
const sse = (events: object[], end = "") => () => new Response(events.map((event: any) => `${event.type ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`).join("") + end, { headers: { "content-type": "text/event-stream" } });
const refusal = (status: number) => () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", code: "model_not_found", message: "no such model" } }), { status, headers: { "content-type": "application/json" } });
const DDG = `<div class="result results_links"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fown">Own</a><a class="result__snippet" href="#">Found by itself</a></div>`;
const duck: string[] = [];
globalThis.fetch = (async (input: any, init?: RequestInit) => {
	const request = new Request(input, init);
	if (request.url.startsWith("https://html.duckduckgo.com/")) {
		duck.push(new URL(request.url).searchParams.get("q")!);
		return new Response(DDG, { headers: { "content-type": "text/html" } });
	}
	sent.push({ url: request.url, headers: Object.fromEntries(request.headers), body: JSON.parse(await request.text()) });
	return (answers.length > 1 ? answers.shift()! : answers[0]!)();
}) as typeof fetch;

const PAGE = { title: "Trams", url: "https://example.com/tram" };
const anthropicAnswer = (ok = true) => sse([
	{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
	...[
		[{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }, { type: "input_json_delta", partial_json: JSON.stringify({ query: QUERY }) }],
		[{ type: "web_search_tool_result", tool_use_id: "s1", content: ok ? [{ type: "web_search_result", ...PAGE, encrypted_content: "x", page_age: null }] : { type: "web_search_tool_result_error", error_code: "unavailable" } }],
		[{ type: "text", text: "" }, { type: "text_delta", text: "It runs every " }],
		[{ type: "text", text: "" }, { type: "text_delta", text: "10 minutes" }, ...(ok ? [{ type: "citations_delta", citation: { type: "web_search_result_location", ...PAGE, encrypted_index: "x", cited_text: "x" } }] : [])],
		[{ type: "text", text: "" }, { type: "text_delta", text: " until midnight." }],
	].flatMap(([content_block, ...deltas], index) => [{ type: "content_block_start", index, content_block }, ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })), { type: "content_block_stop", index }]),
	{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 100 } },
	{ type: "message_stop" },
]);
const openaiText = "It runs every 10 minutes.";
const openaiAnswer = () => {
	const call = (id: string, action: object) => ({ type: "web_search_call", id, status: "completed", action });
	const message = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: openaiText, annotations: [{ type: "url_citation", ...PAGE, start_index: 0, end_index: openaiText.length }] }] };
	// One search, then two looks into pages, which cost nothing.
	const items = [call("w1", { type: "search", query: QUERY }), call("w2", { type: "open_page", url: PAGE.url }), call("w3", { type: "find_in_page", url: PAGE.url, pattern: "28" }), message];
	return sse([
		{ type: "response.created", response: { id: "r" } },
		...items.flatMap((item: any, output_index) => [
			{ type: "response.output_item.added", output_index, item: { ...item, status: "in_progress", ...(item.content ? { content: [] } : { action: undefined }) } },
			...(item.content ? [{ type: "response.content_part.added", output_index, item_id: item.id, content_index: 0, part: { type: "output_text", text: "", annotations: [] } }, { type: "response.output_text.delta", output_index, item_id: item.id, content_index: 0, delta: openaiText }] : []),
			{ type: "response.output_item.done", output_index, item },
		]),
		{ type: "response.completed", response: { id: "r", status: "completed", output: items, usage: { input_tokens: 1000, output_tokens: 100, total_tokens: 1100, input_tokens_details: { cached_tokens: 0 } } } },
	]);
};
const completionsAnswer = (pages: object[]) => sse([
	{ id: "c", object: "chat.completion.chunk", model: "x", choices: [{ index: 0, delta: { role: "assistant", content: openaiText, annotations: pages.map((url_citation) => ({ type: "url_citation", url_citation })) }, finish_reason: null }] },
	{ id: "c", object: "chat.completion.chunk", model: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
	{ id: "c", object: "chat.completion.chunk", model: "x", choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, cost: 0.0123 } },
], "data: [DONE]\n\n");

const spent: Array<{ model: string; cost: number; told?: true; input?: number }> = [];
const searchOf = (name: Name, apiKey = "a-made-up-key") => companySearchFor({
	model: MODELS[name],
	registry: { find: (provider, id) => (provider === "anthropic" ? model("anthropic", id) : provider === "anthropic-api-key" ? model("anthropic", id, { provider }) : provider === "openai" ? model("openai", id) : provider === "openai-codex" ? model("openai-codex", id) : undefined), getApiKeyAndHeaders: async () => ({ ok: true, apiKey }) },
	spent: (usage, by) => spent.push({ model: by.id, cost: usage.cost ?? 0, input: usage.input, ...(usage.told ? { told: usage.told } : {}) }),
});
const ask = async (name: Name, answer: Array<() => Response>, apiKey?: string) => {
	sent.length = spent.length = 0;
	answers = answer;
	return searchOf(name, apiKey)!.search(QUERY, undefined);
};
/** The person's words in a request, whichever way that company takes them: the search words and nothing beside. */
const nothingElse = (body: any): void => {
	const turns = (body.messages ?? body.input).filter((turn: any) => turn.role === "user");
	assert.equal(turns.length, 1);
	assert.deepEqual([turns[0].content].flat().map((part: any) => part.text ?? part), [QUERY]);
	assert.equal((body.messages ?? body.input).filter((turn: any) => turn.role === "assistant").length, 0);
	for (const mark of ["user", "metadata", "session_id", "prompt_cache_key", "safety_identifier", "previous_response_id"]) assert.equal(body[mark], undefined, `${mark} would tie the search to the chat`);
	assert.ok(!JSON.stringify(body).includes(home));
};

try {
	// ---- who searches, under each setting ----
	const who = (saved: object | null): Record<string, string | undefined> => {
		settings(saved);
		return Object.fromEntries((Object.keys(MODELS) as Name[]).map((name) => [name, searchOf(name)?.sentTo]).filter(([, company]) => company));
	};
	const every = { chatgpt: "chatgpt", plan: "claude", key: "claude", openai: "openai", openrouter: "openrouter", gateway: "gateway" };
	assert.deepEqual(who(null), every, "out of the box every AI that has a search uses it, and the rest don't");
	assert.deepEqual(who({ provider: "duckduckgo", providerSearch: true }), every);
	assert.deepEqual(who({ provider: "searxng", baseUrl: "http://localhost:1" }), { chatgpt: "chatgpt" }, "who chose their own search before finds no other AI searching past it");
	assert.deepEqual(who({ provider: "disabled" }), { chatgpt: "chatgpt" }, "nor who had it off");
	for (const provider of ["duckduckgo", "searxng", "disabled"]) assert.deepEqual(who({ provider, providerSearch: false }), {}, `${provider}: no AI searches by itself`);
	process.env.EXXETA_SEARCH_PROVIDER = "duckduckgo";
	assert.deepEqual(who(null), { chatgpt: "chatgpt" }, "a search named for this computer holds for every AI but ChatGPT, as it always did");
	delete process.env.EXXETA_SEARCH_PROVIDER;

	// A ticked gateway model searches inside its answer too, unless AIs may not.
	const leaves = (name: Name): any => {
		let handler: any;
		createNativeProviderSearchExtension(resolveNativeProviderSearchDecision(MODELS[name].provider), MODELS[name], () => false)({ on: (_event, given) => { handler = given; } });
		return handler?.({ payload: { web_search_options: {}, tools: [] } }, { sessionManager: { getBranch: () => [] } });
	};
	settings({ providerSearch: false });
	const off = aiSearchPrint();
	assert.deepEqual(leaves("gateway"), { tools: [] }, "with it off, a ticked model isn't asked to search either");
	settings(null);
	assert.equal(leaves("gateway"), undefined, "with it on, its request stays as it is");
	assert.notEqual(aiSearchPrint(), off, "a room open meanwhile is built again");

	// ---- a Claude key ----
	let found = await ask("key", [anthropicAnswer()]);
	assert.deepEqual(found, { said: "It runs every 10 minutes [1] until midnight.", pages: [{ ...PAGE, snippet: "" }] });
	assert.equal(sent.length, 1);
	assert.equal(sent[0]!.body.model, "claude-haiku-5-5");
	assert.deepEqual(sent[0]!.body.tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]);
	nothingElse(sent[0]!.body);
	const haiku = model("anthropic", "claude-haiku-5-5").cost;
	assert.equal(spent[0]!.model, "claude-haiku-5-5");
	assert.ok(Math.abs(spent[0]!.cost - (0.01 + (1000 * haiku.input + 100 * haiku.output) / 1e6)) < 1e-9, `one search and its tokens, got ${spent[0]!.cost}`);
	await assert.rejects(ask("key", [anthropicAnswer(false)]), /Claude didn't search/, "an answer after a search that failed is said from memory");
	assert.ok(spent[0]!.cost < 0.01, "and that search isn't charged");

	// ---- an OpenAI key ----
	found = await ask("openai", [openaiAnswer()]);
	assert.deepEqual(found, { said: `${openaiText} [1]`, pages: [{ ...PAGE, snippet: "" }] });
	assert.equal(sent[0]!.body.model, "gpt-6-luna");
	assert.deepEqual(sent[0]!.body.tools, [{ type: "web_search" }]);
	assert.equal(sent[0]!.body.store, false);
	nothingElse(sent[0]!.body);
	const luna = model("openai", "gpt-6-luna").cost;
	assert.ok(Math.abs(spent[0]!.cost - (0.01 + (1000 * luna.input + 100 * luna.output) / 1e6)) < 1e-9, `a look into a page costs no search, got ${spent[0]!.cost}`);
	await ask("openai", [refusal(404), openaiAnswer()]);
	assert.deepEqual(sent.map(({ body }) => body.model), ["gpt-6-luna", "gpt-6.2-sol"], "an account without the small model searches with the room's own");

	// ---- a ChatGPT plan, played further in: its requests go over a socket of their own ----
	const LINKED = "It runs every 10 minutes. ([example.com](https://example.com/tram)) Until midnight.";
	const plan: string[] = [], refuses = new Set<string>();
	const chatgptOptions: Parameters<typeof companySearchFor>[0] = {
		model: MODELS.chatgpt,
		registry: { find: (provider, id) => model(provider, id), getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "made-up" }) },
		spent: (_usage, by) => plan.push(by.id),
		ask: ((by: any, context: any) => {
			assert.deepEqual(context.messages.map((each: any) => each.content), [QUERY]);
			const no = refuses.has(by.id);
			const events = no ? [] : [{ type: "server_tool_start", id: "s", name: "web_search", partial: { content: [] } }, { type: "server_tool_end", id: "s", ok: true, partial: { content: [] } }];
			return { async *[Symbol.asyncIterator]() { yield* events; }, result: async () => ({ content: no ? [] : [{ type: "text", text: LINKED, citations: [{ ...PAGE, start: LINKED.indexOf("(["), end: LINKED.indexOf(" Until") }] }], usage: { input: 1000, output: 100, totalTokens: 1100, cost: { total: 0.01 } }, stopReason: no ? "error" : "stop" }) };
		}) as never,
	};
	const chatgpt = companySearchFor(chatgptOptions)!;
	assert.deepEqual(await chatgpt.search(QUERY, undefined), { said: "It runs every 10 minutes. [1] Until midnight.", pages: [{ ...PAGE, snippet: "" }] }, "a link in the text is said once, by its number");
	assert.deepEqual(plan.splice(0), ["gpt-6.1-terra"], "Usage names the model that searched");
	refuses.add("gpt-6.1-terra");
	await chatgpt.search(QUERY, undefined);
	assert.deepEqual(plan.splice(0), ["gpt-6.1-terra", MODELS.chatgpt.id]);
	// What the first try cost reached the limit: its cost is on the list before that is asked, and the second isn't sent.
	const LIMIT = "Your monthly limit of $5.00 is reached.";
	const limited = companySearchFor({ ...chatgptOptions, spent: async (_usage, by) => { await new Promise((later) => setTimeout(later, 20)); plan.push(by.id); }, refuses: async () => (plan.length > 0 ? LIMIT : null) })!;
	await assert.rejects(limited.search(QUERY, undefined), (error: Error) => error.message === LIMIT, "no second model is asked past the limit");
	assert.deepEqual(plan.splice(0), ["gpt-6.1-terra"]);

	// ---- OpenRouter, and a gateway's ticked model ----
	found = await ask("openrouter", [completionsAnswer([PAGE])]);
	assert.equal(found.pages[0]!.url, PAGE.url);
	assert.deepEqual(sent[0]!.body.tools, [{ type: "openrouter:web_search", parameters: { max_results: 5 } }]);
	nothingElse(sent[0]!.body);
	assert.deepEqual(spent, [{ model: MODELS.openrouter.id, cost: 0.0123, input: 1000, told: true }], "its own bill, the search included");
	found = await ask("gateway", [completionsAnswer([PAGE])]);
	assert.deepEqual(sent[0]!.body.web_search_options, {});
	assert.ok(sent[0]!.url.startsWith("https://gateway.test/"));
	nothingElse(sent[0]!.body);
	await assert.rejects(ask("gateway", [completionsAnswer([])]), /your gateway didn't search/, "no page, no search");

	// ---- a Claude plan ----
	found = await ask("plan", [], CLAUDE_CODE_CREDENTIAL);
	assert.deepEqual(found, { said: "The tram runs every 10 minutes.", pages: [{ ...PAGE, snippet: "" }] });
	assert.deepEqual(claude.searches(), [QUERY]);
	assert.equal(sent.length, 0, "the plan is asked through Claude Code alone");
	assert.equal(spent[0]!.model, "claude-haiku-5-5");
	const onPlan = spent[0]!.cost;
	await ask("plan", [], CLAUDE_CODE_BILLED_CREDENTIAL);
	assert.ok(Math.abs(spent[0]!.cost - onPlan - 0.01) < 1e-9, "a Claude Code that is billed pays for the search, a plan doesn't");

	// ---- where the company doesn't answer, the person's own search gets the same words ----
	let tool: any;
	const web = (name: Name, key?: string) => { createWebSearchExtension(searchOf(name, key))({ registerTool: (given: any) => { tool = given; }, getActiveTools: () => [] } as any); return tool.execute("t", { query: QUERY }, undefined); };
	let result = await web("plan", CLAUDE_CODE_CREDENTIAL);
	assert.match(result.content[0].text, /^What Claude's search found, in its own words/);
	assert.deepEqual([result.details.sentTo, duck], [["claude"], []]);
	claude.set({ status: SIGNED_OUT, search: undefined });
	result = await web("plan", CLAUDE_CODE_CREDENTIAL);
	assert.deepEqual([result.details.sentTo, result.details.count, duck], [["claude", "duckduckgo"], 1, [QUERY]]);
	answers = [refusal(400)];
	result = await web("key");
	assert.ok(!JSON.stringify(result).includes("no such model"), "a company's own words about a failure stay out of the chat");

	// ---- at the monthly limit nothing is sent to what costs money ----
	const AT_LIMIT = "Your monthly limit of $5.00 is reached.";
	createWebSearchExtension({ ...searchOf("key")!, refuses: async () => AT_LIMIT })({ registerTool: (given: any) => { tool = given; }, getActiveTools: () => [] } as any);
	sent.length = duck.length = 0;
	answers = [anthropicAnswer()];
	result = await tool.execute("t", { query: QUERY }, undefined);
	assert.deepEqual([sent.length, result.details.sentTo, duck], [0, ["duckduckgo"], [QUERY]], "the free search is asked in its place");
	settings({ provider: "disabled", providerSearch: true });
	result = await tool.execute("t", { query: QUERY }, undefined).catch((error: Error) => ({ content: [{ text: error.message }] }));
	assert.ok(sent.length === 0 && result.content[0].text.includes(AT_LIMIT), `with no free search the reason is told: ${result.content[0].text}`);
	settings(null);

	// ---- the question names who gets the words ----
	assert.equal(searchEnginesAhead("duckduckgo", "claude"), "Claude or DuckDuckGo");
	assert.equal(searchEnginesAhead("duckduckgo", "gateway"), "your gateway or DuckDuckGo");
	assert.equal(searchEnginesAhead("searxng", "chatgpt"), "ChatGPT, SearXNG or DuckDuckGo");
	assert.equal(searchEnginesAhead("duckduckgo"), "DuckDuckGo");
	console.log("company-search-smoke: OK");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
