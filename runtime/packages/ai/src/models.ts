import { MODELS } from "./models.generated.js";
import type { Api, KnownProvider, LongPromptPrice, Model, ModelThinkingLevel, TokenPrices, Usage } from "./types.js";

const modelRegistry: Map<string, Map<string, Model<Api>>> = new Map();

// Initialize registry from MODELS on module load
for (const [provider, models] of Object.entries(MODELS)) {
	const providerModels = new Map<string, Model<Api>>();
	for (const [id, model] of Object.entries(models)) {
		providerModels.set(id, model as Model<Api>);
	}
	modelRegistry.set(provider, providerModels);
}

/**
 * An Anthropic API key is its own provider beside the Claude sign-in, because
 * the credential store holds one credential per provider: a key saved under
 * "anthropic" would replace the sign-in. Its models are the Anthropic list
 * itself, prices included, so a new Claude model reaches both from one source.
 */
export const ANTHROPIC_API_KEY_PROVIDER = "anthropic-api-key";

/** The providers that call Anthropic's own API directly: the sign-in and the key. */
export function isDirectAnthropicProvider(provider: string): boolean {
	return provider === "anthropic" || provider === ANTHROPIC_API_KEY_PROVIDER;
}

const anthropicModels = modelRegistry.get("anthropic");
if (anthropicModels) {
	const keyModels = new Map<string, Model<Api>>();
	for (const [id, model] of anthropicModels) keyModels.set(id, { ...model, provider: ANTHROPIC_API_KEY_PROVIDER });
	modelRegistry.set(ANTHROPIC_API_KEY_PROVIDER, keyModels);
}

/** The ids a service itself named, which this catalogue doesn't hold (utils/service-models.ts). */
const serviceModels = new Map<string, string[]>();

/** Puts these behind a provider's own rows, in place of the ones put there before. A row of the catalogue is never replaced. */
export function setServiceModels(provider: string, models: readonly Model<Api>[]): void {
	const rows = modelRegistry.get(provider);
	if (!rows) return;
	for (const id of serviceModels.get(provider) ?? []) rows.delete(id);
	const added = models.filter((model) => !rows.has(model.id));
	for (const model of added) rows.set(model.id, model);
	serviceModels.set(
		provider,
		added.map((model) => model.id),
	);
}

/** A model's name without the day in it, which only some lists give: "claude-haiku-5-5-20261007", "openai/gpt-6-luna-2026-05-01". */
export const undatedModelId = (id: string): string => id.toLowerCase().replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})(?=$|:)/, "");

/** Whether this version lists the model itself, rather than its service alone or somebody by hand. */
export function isCatalogueModel(provider: string, modelId: string): boolean {
	return (modelRegistry.get(provider)?.has(modelId) ?? false) && !isServiceModel(provider, modelId);
}

/** Whether this model is only known from its service. */
export function isServiceModel(provider: string, modelId: string): boolean {
	return serviceModels.get(provider)?.includes(modelId) ?? false;
}

type ModelApi<
	TProvider extends KnownProvider,
	TModelId extends keyof (typeof MODELS)[TProvider],
> = (typeof MODELS)[TProvider][TModelId] extends { api: infer TApi } ? (TApi extends Api ? TApi : never) : never;

export function getModel<TProvider extends KnownProvider, TModelId extends keyof (typeof MODELS)[TProvider]>(
	provider: TProvider,
	modelId: TModelId,
): Model<ModelApi<TProvider, TModelId>> {
	const providerModels = modelRegistry.get(provider);
	return providerModels?.get(modelId as string) as Model<ModelApi<TProvider, TModelId>>;
}

export function getProviders(): KnownProvider[] {
	return Array.from(modelRegistry.keys()) as KnownProvider[];
}

export function getModels<TProvider extends KnownProvider>(
	provider: TProvider,
): Model<ModelApi<TProvider, keyof (typeof MODELS)[TProvider]>>[] {
	const models = modelRegistry.get(provider);
	return models ? (Array.from(models.values()) as Model<ModelApi<TProvider, keyof (typeof MODELS)[TProvider]>>[]) : [];
}

/**
 * Anthropic bills a one-hour cache write at twice the input price; the
 * catalogue's `cacheWrite` is the five-minute rate (1.25x). Only Claude-format
 * responses report one-hour writes, so the rule needs no provider check.
 */
const ONE_HOUR_CACHE_WRITE_INPUT_MULTIPLIER = 2;

type Cost = Model<Api>["cost"];
const NO_PRICE: TokenPrices = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** What the provider charges at one moment: an announced price once its day has come, and its peak hours. */
export function priceAt(cost: Cost, at: number): TokenPrices & { longPrompt?: LongPromptPrice } {
	let now: TokenPrices & { longPrompt?: LongPromptPrice } = cost;
	for (const later of cost.from ?? []) if (at >= Date.parse(later.at)) now = later;
	const peak = cost.weekdayPeak && isWeekdayPeak(cost.weekdayPeak.hours, at) ? cost.weekdayPeak.times : 1;
	const times = (price: TokenPrices): TokenPrices => ({
		input: price.input * peak,
		output: price.output * peak,
		cacheRead: price.cacheRead * peak,
		cacheWrite: price.cacheWrite * peak,
	});
	return { ...times(now), ...(now.longPrompt ? { longPrompt: { ...times(now.longPrompt), over: now.longPrompt.over } } : {}) };
}

function isWeekdayPeak(hours: ReadonlyArray<readonly [number, number]>, at: number): boolean {
	const time = new Date(at);
	const day = time.getUTCDay();
	const hour = time.getUTCHours();
	return day >= 1 && day <= 5 && hours.some(([from, to]) => hour >= from && hour < to);
}

/** The prices one request pays, chosen by its prompt (input, cache reads and cache writes) and by when it was made. */
export function requestPrice(cost: Cost, promptTokens: number, at: number = Date.now()): TokenPrices {
	const { longPrompt, ...price } = priceAt(cost, at);
	if (!longPrompt || promptTokens <= longPrompt.over) return price;
	const { over: _over, ...long } = longPrompt;
	return long;
}

const CLAUDE_FAMILIES = ["Haiku", "Sonnet", "Opus", "Fable"] as const;
const PRICE_PARTS = ["input", "output", "cacheRead", "cacheWrite"] as const;

/**
 * The price a Claude model counts at while nobody has said its own: Anthropic
 * lists its models without prices. Each part is the dearest that any model of
 * its family has, on long prompts and on announced days too, and of all Claude
 * models where the name fits no family. It is a guess, so it names what it was
 * taken from, and calculateCost never turns it into a cost that is kept. A
 * known model under its dated name has its own price, and nothing is guessed.
 */
export function unknownModelCost(provider: string, modelId: string): Cost | undefined {
	if (provider !== ANTHROPIC_API_KEY_PROVIDER || !/^claude-/i.test(modelId)) return undefined;
	const rows = [...(modelRegistry.get(provider)?.values() ?? [])].filter((model) => !model.cost.likeDearest);
	const same = rows.find((model) => undatedModelId(model.id) === undatedModelId(modelId));
	if (same) return same.cost;
	const family = CLAUDE_FAMILIES.find((name) => new RegExp(`\\b${name}\\b`, "i").test(modelId));
	const like = family ? rows.filter((model) => new RegExp(`\\b${family}\\b`, "i").test(model.id)) : rows;
	const prices = like.flatMap(({ cost }) => [cost, ...(cost.from ?? [])].flatMap((price) => [price, ...(price.longPrompt ? [price.longPrompt] : [])]));
	if (prices.length === 0) return undefined;
	const dearest = Object.fromEntries(PRICE_PARTS.map((part) => [part, Math.max(...prices.map((price) => price[part]))])) as unknown as TokenPrices;
	return { ...dearest, likeDearest: family ? `Claude ${family}` : "Claude model" };
}

/**
 * Takes only the price, so a stored usage row can be repriced with the same rule.
 * `usage` is one request's: its prompt and its time choose the price (requestPrice).
 */
export function calculateCost(model: { cost: Cost }, usage: Usage, at: number = Date.now()): Usage["cost"] {
	// A guessed price is worked out each time it is shown, so the right one comes by itself once it is known.
	const price = model.cost.likeDearest ? NO_PRICE : requestPrice(model.cost, usage.input + usage.cacheRead + usage.cacheWrite, at);
	const oneHourWrites = Math.min(usage.cacheWrite1h ?? 0, usage.cacheWrite);
	// A cache price of nothing means none is on file, never that the tokens are
	// free: they are input all the same, at its full price.
	const readPrice = price.cacheRead || price.input;
	const writePrice = price.cacheWrite || price.input;
	usage.cost.input = (price.input / 1000000) * usage.input;
	usage.cost.output = (price.output / 1000000) * usage.output;
	usage.cost.cacheRead = (readPrice / 1000000) * usage.cacheRead;
	usage.cost.cacheWrite =
		(writePrice / 1000000) * (usage.cacheWrite - oneHourWrites) +
		((price.input * ONE_HOUR_CACHE_WRITE_INPUT_MULTIPLIER) / 1000000) * oneHourWrites;
	usage.cost.total = usage.cost.input + usage.cost.output + usage.cost.cacheRead + usage.cost.cacheWrite;
	return usage.cost;
}

/** Multiplies a worked-out cost by what a tier or a region adds to every price. */
export function scaleCost(cost: Usage["cost"], times: number): void {
	if (times === 1) return;
	cost.input *= times;
	cost.output *= times;
	cost.cacheRead *= times;
	cost.cacheWrite *= times;
	cost.total = cost.input + cost.output + cost.cacheRead + cost.cacheWrite;
}

/**
 * What the provider says a response cost, in dollars, from the `cost` beside
 * its token counts; undefined where it says nothing that can be trusted.
 *
 * OpenRouter's is always the real bill, nothing for a free model included. With
 * the person's own provider key it is only OpenRouter's fee, and what the
 * provider charges stands beside it. A gateway answers 0 for a model it has no
 * price for, so only a sum above nothing counts there. xAI gives what it
 * billed in ticks, ten billion to the dollar (docs.grok.com/developers/cost-tracking).
 */
export function toldCost(baseUrl: string, reported: unknown): number | undefined {
	const ticks = (reported as { cost_in_usd_ticks?: unknown } | null | undefined)?.cost_in_usd_ticks;
	if (typeof ticks === "number" && Number.isFinite(ticks) && ticks > 0) return ticks / 1e10;
	const usage = reported as { cost?: unknown; is_byok?: unknown; cost_details?: { upstream_inference_cost?: unknown } | null } | null | undefined;
	const cost = usage?.cost;
	if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return undefined;
	if (!/^https:\/\/([^/]+\.)?openrouter\.ai(\/|$)/.test(baseUrl)) return cost > 0 ? cost : undefined;
	if (usage?.is_byok !== true) return cost;
	const upstream = usage.cost_details?.upstream_inference_cost;
	return typeof upstream === "number" && Number.isFinite(upstream) && upstream >= 0 ? cost + upstream : undefined;
}

/**
 * Takes the provider's own figure for an answer over ours. The split beside the
 * total keeps our proportions, so the parts still add up to it.
 */
export function takeToldCost(usage: Usage, dollars: number): void {
	if (dollars === 0) {
		usage.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
		usage.costTold = true;
		return;
	}
	const worked = usage.cost.total;
	if (worked > 0) {
		scaleCost(usage.cost, dollars / worked);
	} else {
		usage.cost.input = dollars;
	}
	usage.cost.total = dollars;
	usage.costTold = true;
}

const EXTENDED_THINKING_LEVELS: ModelThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * Tiers above "high" exist only where a model says so. They are not a general
 * capability: asking for one on a model that never mapped it would send an
 * effort value the provider does not accept.
 */
const EXPLICIT_ONLY_THINKING_LEVELS: ModelThinkingLevel[] = ["xhigh", "max"];

export function getSupportedThinkingLevels<TApi extends Api>(model: Model<TApi>): ModelThinkingLevel[] {
	if (!model.reasoning) return ["off"];

	return EXTENDED_THINKING_LEVELS.filter((level) => {
		const mapped = model.thinkingLevelMap?.[level];
		if (mapped === null) return false;
		if (EXPLICIT_ONLY_THINKING_LEVELS.includes(level)) return mapped !== undefined;
		return true;
	});
}

/**
 * Reduce a level to one this model can actually do.
 *
 * A level the model cannot reach settles DOWNWARD first, onto the nearest rung
 * below it, and only climbs when there is nothing below. Asking for more
 * thinking than a model offers must not buy more than was asked for: on a
 * model whose ladder skips a tier, walking up would silently promote a request
 * to the most expensive rung the model has, which is somebody's money.
 *
 * "off" is the exception in both directions. It is a request to STOP, so it is
 * never something a lower rung can satisfy, and a model that cannot stop
 * thinking answers it with its cheapest thinking rung. Equally, no other
 * request may fall all the way to "off": asking for less thinking is never
 * asking for none.
 */
export function clampThinkingLevel<TApi extends Api>(
	model: Model<TApi>,
	level: ModelThinkingLevel,
): ModelThinkingLevel {
	const availableLevels = getSupportedThinkingLevels(model);
	if (availableLevels.includes(level)) return level;

	const requestedIndex = EXTENDED_THINKING_LEVELS.indexOf(level);
	if (requestedIndex === -1) return availableLevels[0] ?? "off";

	const candidates = level === "off" ? availableLevels : availableLevels.filter((candidate) => candidate !== "off");
	if (candidates.length === 0) return availableLevels[0] ?? "off";

	if (level !== "off") {
		for (let i = requestedIndex - 1; i >= 0; i--) {
			const candidate = EXTENDED_THINKING_LEVELS[i];
			if (candidates.includes(candidate)) return candidate;
		}
	}
	for (let i = requestedIndex + 1; i < EXTENDED_THINKING_LEVELS.length; i++) {
		const candidate = EXTENDED_THINKING_LEVELS[i];
		if (candidates.includes(candidate)) return candidate;
	}
	return candidates[0];
}

/**
 * Whether a model negotiated a tier above "high" as a real effort value.
 *
 * This is the honest test for adaptive thinking: a model that names an effort
 * for its top tier is a model that takes efforts. Anything else falls to
 * budget-based thinking, where every tier above "medium" spends the same
 * budget and the top tiers would be indistinguishable from "high".
 */
export function hasExplicitTopTierEffort<TApi extends Api>(model: Model<TApi>): boolean {
	return EXPLICIT_ONLY_THINKING_LEVELS.some((level) => typeof model.thinkingLevelMap?.[level] === "string");
}

/**
 * One rung of a model's reasoning dial as a person should see it.
 *
 * `level` is the internal token every API in this repo speaks. `label` is the
 * name the PROVIDER uses for the effort that token actually produces, which is
 * what makes the dial honest: a Claude model has no "minimal", it has "low"
 * twice over, and showing both would be two rungs that do the same thing.
 */
export interface ThinkingLevelRung {
	level: ModelThinkingLevel;
	label: string;
}

/**
 * The effort name a model produces for a level when nothing maps it.
 *
 * This mirrors the fallback each adapter applies when `thinkingLevelMap` has no
 * entry (see mapThinkingLevelToEffort in the Anthropic and Bedrock adapters,
 * and getThinkingLevel in the Google ones). It is deliberately a mirror rather
 * than a call into the adapters: this module is imported by them, and the
 * display ladder must resolve without any provider being registered.
 *
 * The Google case covers that family's GENERAL mapping only, which is a plain
 * upper-casing. Gemini 3 Pro and Gemma 4 additionally fold pairs of levels onto
 * one name, and this mirror does not reproduce that, because the predicates
 * selecting those models live in the Google adapter and copying them here is
 * the hand-maintained table this design exists to avoid. It is safe only
 * because the registry pins the folded-away levels to null for exactly those
 * models, so they never reach a ladder at all. An entry that stopped pinning
 * them would show two rungs under wrong names, so the pinning and this comment
 * belong together.
 */
function defaultEffortName(model: Model<Api>, level: ModelThinkingLevel): string {
	if (level === "off") return "off";
	switch (model.api) {
		case "anthropic-messages":
		case "bedrock-converse-stream":
			// Anthropic effort has no rung below "low", so "minimal" lands on it.
			return level === "minimal" ? "low" : level;
		case "google-generative-ai":
		case "google-vertex":
			// Google names its levels in upper case.
			return level.toUpperCase();
		default:
			// OpenAI-family and everything else pass the token through unchanged.
			return level;
	}
}

/**
 * The effort a model actually produces for a level: what it mapped, or the
 * name its adapter falls back to. This is the value two levels have to share
 * for them to be one rung of the dial.
 */
export function thinkingEffortName<TApi extends Api>(model: Model<TApi>, level: ModelThinkingLevel): string {
	const mapped = model.thinkingLevelMap?.[level];
	// Anthropic's off maps to a thinking type (between_tools), not an effort,
	// so the rung keeps the name every other Claude off rung has.
	if (typeof mapped !== "string" || (level === "off" && model.api === "anthropic-messages")) {
		return defaultEffortName(model as Model<Api>, level);
	}
	return mapped;
}

/**
 * A model's reasoning dial as it should be displayed: one rung per DISTINCT
 * effort the model can actually produce, in ascending order.
 *
 * Levels that collapse onto the same provider effort are folded into a single
 * rung, keeping the token whose own name matches that effort (so Anthropic's
 * "minimal" and "low" become one rung called "low", labelled and selected as
 * "low"). Where no token matches, the lowest one wins, since folding upward
 * would silently promise more thinking than the rung delivers.
 */
export function getThinkingLevelLadder<TApi extends Api>(model: Model<TApi>): ThinkingLevelRung[] {
	const rungs: ThinkingLevelRung[] = [];
	for (const level of getSupportedThinkingLevels(model)) {
		const label = thinkingEffortName(model, level);
		const existing = rungs.find((rung) => rung.label === label);
		if (!existing) {
			rungs.push({ level, label });
			continue;
		}
		// A later token may be the canonical name for this effort; the earlier
		// one only holds the rung until the matching name shows up.
		if (existing.level !== existing.label && level === label) existing.level = level;
	}
	return rungs;
}

/**
 * The rung of the dial a level should be SHOWN on.
 *
 * A stored level may not be a rung of its own: it may have been folded into
 * another, and the fold is often IMPLICIT, decided by the adapter's fallback
 * rather than by any map entry. Matching on the effort each produces is what
 * catches that, and it is why this cannot be done by looking the level up in
 * the map. Anything still unresolved settles onto the nearest rung BELOW it,
 * never onto the bottom of the dial by accident: a room thinking at "low" that
 * displayed "off" would invite the user to confirm a setting nobody chose, and
 * genuinely stop the thinking.
 */
export function resolveThinkingLevelRung<TApi extends Api>(
	model: Model<TApi>,
	level: ModelThinkingLevel,
): ThinkingLevelRung | undefined {
	const ladder = getThinkingLevelLadder(model);
	if (ladder.length === 0) return undefined;

	const exact = ladder.find((rung) => rung.level === level);
	if (exact) return exact;

	const effort = thinkingEffortName(model, level);
	const folded = ladder.find((rung) => rung.label === effort);
	if (folded) return folded;

	const requestedIndex = EXTENDED_THINKING_LEVELS.indexOf(level);
	for (let i = requestedIndex - 1; i >= 0; i--) {
		const lower = ladder.find((rung) => rung.level === EXTENDED_THINKING_LEVELS[i]);
		if (lower) return lower;
	}
	// Nothing below it exists, so the lowest rung IS the nearest one.
	return ladder[0];
}

/**
 * Check if two models are equal by comparing both their id and provider.
 * Returns false if either model is null or undefined.
 */
export function modelsAreEqual<TApi extends Api>(
	a: Model<TApi> | null | undefined,
	b: Model<TApi> | null | undefined,
): boolean {
	if (!a || !b) return false;
	return a.id === b.id && a.provider === b.provider;
}
