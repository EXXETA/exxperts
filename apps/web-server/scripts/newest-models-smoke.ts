// The models a catalogue refresh brought, as the app reads them, and the
// hand-kept rows and rules it must not lose:
//
// - GPT-6.3 Astra on the OpenAI key, ChatGPT and Copilot: its name, prices,
//   window, output, pictures and the effort levels the picker shows, which are
//   the five OpenAI lists (low to max) and never off;
// - what Usage charges a request on GPT-6.3 Astra, GPT-6.2 Astra and GPT-6.2 Sol
//   at 272,000 input tokens and just over, cached ones counted: over it, the
//   whole request at OpenAI's long-context prices, output and cache reads
//   included; the ChatGPT rows and Azure's keep one price;
// - ChatGPT lists GPT-6.3 Astra second, and no pick for a job of its own moved;
// - Opus 5.6 and Sonnet 5.6 on the Claude sign-in and the Claude key: names,
//   prices, window, output, pictures and efforts, and Opus 5.6 as the default;
// - the hand-kept rows: Haiku 5.5's price over 100,000 prompt tokens, the two
//   OpenCode Go Qwen rows on the path rooms use, and the ChatGPT windows.
import { calculateCost, getModel, getModels, getThinkingLevelLadder, type Usage } from "@exxeta/exxperts-ai";
import { getAbsorbModelLock, getConsultModelLock, getPersistentRoomModelLocks, getStructuralReviewModelLock } from "../src/persistent-agent-ai-profiles.js";
import { DEFAULT_MOVES } from "../src/room-models.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function pass(label: string): void {
	console.log(`  ok  ${label}`);
}

function row(provider: string, id: string) {
	const model = getModels(provider as any).find((candidate) => candidate.id === id);
	assert(model, `${provider}/${id} is in the catalogue`);
	return model;
}

function usage(input: number, cacheRead: number, output: number): Usage {
	return { input, output, cacheRead, cacheWrite: 0, totalTokens: input + cacheRead + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

/** Dollars for one request, rounded to the cent's thousandth so float noise cannot fail a row. */
function charged(model: ReturnType<typeof row>, input: number, cacheRead: number, output: number): number {
	return Math.round(calculateCost(model, usage(input, cacheRead, output)).total * 1e5) / 1e5;
}

// --- GPT-6.3 Astra on each way in --------------------------------------------

const ASTRA_LEVELS = "low,medium,high,xhigh,max";
for (const [provider, window] of [["openai", 1_050_000], ["github-copilot", 1_050_000], ["openai-codex", 272_000]] as const) {
	const astra = row(provider, "gpt-6.3-astra");
	assert(astra.name === "GPT-6.3 Astra", `${provider}: named as OpenAI names it, got ${astra.name}`);
	assert(astra.cost.input === 8 && astra.cost.output === 40 && astra.cost.cacheRead === 0.4, `${provider}: $8 in, $40 out, $0.40 cached, got ${JSON.stringify(astra.cost)}`);
	assert(astra.contextWindow === window && astra.maxTokens === 128_000, `${provider}: a ${window} window and 128,000 out, got ${astra.contextWindow} and ${astra.maxTokens}`);
	assert(astra.input.includes("image"), `${provider}: takes pictures`);
	const ladder = getThinkingLevelLadder(astra).map((rung) => rung.level).join();
	assert(ladder === ASTRA_LEVELS, `${provider}: the picker offers ${ASTRA_LEVELS}, got ${ladder}`);
	// Its neighbour GPT-6.2 Astra has the same ladder, so the levels come from the family, not from this row alone.
	assert(getThinkingLevelLadder(row(provider, "gpt-6.2-astra")).map((rung) => rung.level).join() === ASTRA_LEVELS, `${provider}: GPT-6.2 Astra offers the same levels`);
	pass(`${provider}: GPT-6.3 Astra, $8 in and $40 out, a ${window} window, pictures, efforts low to max and no off`);
}
// --- Opus 5.6 and Sonnet 5.6, with a sign-in and with a key -------------------

for (const provider of ["anthropic", "anthropic-api-key"]) {
	for (const [id, name, cost] of [
		["claude-opus-5-6", "Claude Opus 5.6", { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
		["claude-sonnet-5-6", "Claude Sonnet 5.6", { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
	] as const) {
		const model = row(provider, id);
		assert(model.name === name, `${provider}/${id}: named ${name}, got ${model.name}`);
		assert(JSON.stringify(model.cost) === JSON.stringify(cost), `${provider}/${id}: costs ${JSON.stringify(cost)}, got ${JSON.stringify(model.cost)}`);
		assert(model.contextWindow === 1_000_000 && model.maxTokens === 128_000, `${provider}/${id}: a 1,000,000 window and 128,000 out, got ${model.contextWindow} and ${model.maxTokens}`);
		assert(model.input.includes("text") && model.input.includes("image"), `${provider}/${id}: takes pictures`);
		const ladder = getThinkingLevelLadder(model).map((rung) => rung.level).join();
		assert(ladder === "low,medium,high,xhigh,max", `${provider}/${id}: the picker offers low to max and never off, got ${ladder}`);
	}
	pass(`${provider}: Opus 5.6 and Sonnet 5.6 with their names, prices, window, output and efforts`);
}
// --- Usage at OpenAI's long-context prices -----------------------------------

const LONG_CONTEXT: Array<{ id: string; short: [number, number, number]; long: [number, number, number] }> = [
	{ id: "gpt-6.3-astra", short: [8, 0.4, 40], long: [16, 0.8, 60] },
	{ id: "gpt-6.2-astra", short: [8, 0.4, 40], long: [16, 0.8, 60] },
	{ id: "gpt-6.2-sol", short: [2, 0.1, 10], long: [4, 0.2, 15] },
];
// 200,000 fresh and 72,000 cached is 272,000 input tokens: the short price. One more fresh token is over it.
const price = (perMillion: [number, number, number], input: number, cached: number, output: number) =>
	Math.round(((perMillion[0] * input + perMillion[1] * cached + perMillion[2] * output) / 1e6) * 1e5) / 1e5;
for (const provider of ["openai", "github-copilot"]) {
	for (const { id, short, long } of LONG_CONTEXT) {
		const model = row(provider, id);
		const at = charged(model, 200_000, 72_000, 10_000);
		assert(at === price(short, 200_000, 72_000, 10_000), `${provider}/${id}: 272,000 input tokens pay the short prices, ${price(short, 200_000, 72_000, 10_000)}, got ${at}`);
		const over = charged(model, 200_001, 72_000, 10_000);
		assert(over === price(long, 200_001, 72_000, 10_000), `${provider}/${id}: 272,001 input tokens pay the long prices on the whole request, ${price(long, 200_001, 72_000, 10_000)}, got ${over}`);
		// Cached tokens count toward the line: a request that is mostly cached is over it too.
		const cachedOver = charged(model, 1, 272_000, 1_000);
		assert(cachedOver === price(long, 1, 272_000, 1_000), `${provider}/${id}: a mostly cached request over 272,000 pays the long prices, got ${cachedOver}`);
	}
	pass(`${provider}: GPT-6.3 Astra, GPT-6.2 Astra and GPT-6.2 Sol cost the long-context prices on the whole request over 272,000 input tokens, and the short ones at it`);
}
for (const id of ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"]) {
	const chatgpt = row("openai-codex", id);
	assert(!chatgpt.cost.longPrompt, `openai-codex/${id}: a ChatGPT row has one price`);
	const azure = getModels("azure-openai-responses").find((model) => model.id === id);
	assert(!azure?.cost.longPrompt, `azure-openai-responses/${id}: Azure's row has no OpenAI long-context price`);
}
pass("ChatGPT's rows and Azure's keep one price");

// --- The lists and the picks -------------------------------------------------

const chatgpt = getPersistentRoomModelLocks("chatgpt-codex").map((lock) => lock.model);
assert(chatgpt.slice(0, 3).join() === "gpt-6.2-sol,gpt-6.3-astra,gpt-6.2-astra", `ChatGPT lists GPT-6.2 Sol, then GPT-6.3 Astra, then GPT-6.2 Astra, got ${chatgpt.join()}`);
for (const lock of [getAbsorbModelLock("chatgpt-codex"), getStructuralReviewModelLock("chatgpt-codex"), getConsultModelLock("chatgpt-codex")]) {
	assert(lock.provider === "openai-codex" && lock.model === "gpt-6.2-sol", `ChatGPT's Memorize, Review and Ask your rooms stay on GPT-6.2 Sol, got ${lock.model}`);
}
for (const lock of [getPersistentRoomModelLocks("anthropic")[0], getAbsorbModelLock("anthropic"), getStructuralReviewModelLock("anthropic")]) {
	assert(lock.model === "claude-opus-5-6", `Claude's default, Memorize and Review are on Opus 5.6, got ${lock.model}`);
}
assert(JSON.stringify(DEFAULT_MOVES) === JSON.stringify({
	conversation: [{ from: { provider: "openai-codex", model: "gpt-6-sol" }, to: { provider: "openai-codex", model: "gpt-6.1-sol" } }],
	memory: [{ from: { provider: "openai-codex", model: "gpt-6-sol" }, to: { provider: "openai-codex", model: "gpt-6.1-sol" } }],
}), "no new default move: a stored default stays where it is");
pass("ChatGPT lists GPT-6.3 Astra second and its picks stay on GPT-6.2 Sol; Claude's are on Opus 5.6; no stored default moves");

// --- Hand-kept rows ----------------------------------------------------------

const haiku = getModel("anthropic", "claude-haiku-5-5");
assert(JSON.stringify(haiku.cost.longPrompt) === JSON.stringify({ over: 100000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }), `Haiku 5.5 keeps its price over 100,000 prompt tokens, got ${JSON.stringify(haiku.cost.longPrompt)}`);
for (const id of ["qwen3.7-plus", "qwen3.8-max"]) {
	const qwen = row("opencode-go", id);
	assert(qwen.api === "openai-completions" && qwen.baseUrl === "https://opencode.ai/zen/go/v1", `opencode-go/${id} keeps the chat completions path, got ${qwen.api} ${qwen.baseUrl}`);
}
for (const [id, window] of [["gpt-6.2-sol", 500_000], ["gpt-6.1-sol", 500_000], ["gpt-6.2-astra", 272_000], ["gpt-6-sol", 272_000]] as const) {
	assert(row("openai-codex", id).contextWindow === window, `openai-codex/${id} keeps its ${window} window`);
}
pass("Haiku 5.5's long-prompt price, the two OpenCode Go Qwen rows and the ChatGPT windows are kept");

console.log("newest-models smoke: all checks passed");
