/**
 * Models a service names that the catalogue doesn't know yet. What the service
 * says about each is kept as a few plain facts, and a model is made of them
 * whose requests hold only what those facts allow: a rule nobody stated is
 * left out of the request, so a first message never fails on a guess.
 */
import { getModels, setServiceModels, undatedModelId, unknownModelCost } from "../models.js";
import type { Api, KnownProvider, LongPromptPrice, Model, ModelThinkingLevel, ThinkingLevelMap, TokenPrices } from "../types.js";

export interface ServiceModelFacts {
	id: string;
	name: string;
	image: boolean;
	contextWindow: number;
	maxTokens: number;
	/** What each level is called there, null for one it doesn't take. Absent where it doesn't think, or nobody says how. */
	thinking?: ThinkingLevelMap;
	/** It thinks by effort (Anthropic's own API). */
	adaptive?: true;
	/** Dollars per million tokens. Absent where the service names none. */
	price?: TokenPrices & { longPrompt?: LongPromptPrice };
}

/** One answer of a service: every name it gave, and what it said about the models the catalogue lacks. */
export interface ServiceModelList {
	names: string[];
	models: ServiceModelFacts[];
	/** The last day of those the service will take away, as "2026-12-28". */
	ends?: Record<string, string>;
}

const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const LEVELS: readonly ModelThinkingLevel[] = ["off", ...EFFORTS];
const THINKING_WORDS = new Set<unknown>([null, "none", "between_tools", ...EFFORTS]);
const MOST_NAMES = 3000;
const MOST_MODELS = 300;
/** Where a service names no size: what every current model holds, and no more than a call asks for anyway. */
const USUAL_CONTEXT = 128_000;
const USUAL_CLAUDE_CONTEXT = 200_000;
const USUAL_ANSWER = 32_000;

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isDay = (value: unknown): value is string => typeof value === "string" && /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value);
const isId = (value: unknown): value is string => typeof value === "string" && /^~?[a-z0-9][\w.:/@+-]{0,159}$/i.test(value);
const size = (value: unknown): number | undefined => (typeof value === "number" && Number.isSafeInteger(value) && value >= 1024 && value <= 100_000_000 ? value : undefined);

function nameOf(value: unknown, id: string): string {
	const words = typeof value === "string" ? value.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim() : "";
	return words && words.length <= 80 ? words : id;
}

/** $ per token, as OpenRouter writes prices, per million. Undefined for one that isn't there or can't be a price. */
function perMillion(value: unknown): number | undefined {
	const price = typeof value === "string" && value.trim() ? Number(value) * 1_000_000 : Number.NaN;
	return Number.isFinite(price) && price >= 0 && price <= 100_000 ? Number(price.toPrecision(12)) : undefined;
}

function pricesOf(value: unknown): TokenPrices | undefined {
	const pricing = object(value);
	const input = perMillion(pricing.prompt);
	const output = perMillion(pricing.completion);
	if (input === undefined || output === undefined) return undefined;
	return { input, output, cacheRead: perMillion(pricing.input_cache_read) ?? 0, cacheWrite: perMillion(pricing.input_cache_write) ?? 0 };
}

/** The dearer price of a long prompt. An override that hangs on anything else, such as the hour, is not one. */
function longPromptOf(value: unknown): LongPromptPrice | undefined {
	return list(value)
		.flatMap((one) => {
			const { min_prompt_tokens: from, ...rest } = object(one);
			const price = pricesOf(rest);
			return price && typeof from === "number" && from > 0 && !Object.keys(rest).some((key) => key.startsWith("utc_")) ? [{ ...price, over: from - 1 }] : [];
		})
		.sort((a, b) => a.over - b.over)[0];
}

/** OpenRouter's `reasoning`, which its list for one key may leave out: then only what every thinking model takes is offered. */
function openRouterThinking(value: unknown): ThinkingLevelMap | undefined {
	const { mandatory, supported_efforts: efforts } = object(value);
	const canStop = mandatory === false && (!Array.isArray(efforts) || efforts.includes("none"));
	const map: ThinkingLevelMap = { ...(canStop ? {} : { off: null }), minimal: null };
	if (Array.isArray(efforts)) for (const effort of EFFORTS) map[effort] = efforts.includes(effort) ? effort : null;
	return !Array.isArray(efforts) || EFFORTS.some((effort) => map[effort]) ? map : undefined;
}

/**
 * Why a room could never use a model, as far as the list says it: a batch has
 * no chat to answer in, and a room's every message brings tools along. What the
 * list leaves out is no reason.
 */
function openRouterRefuses(model: Json, today: string): boolean {
	const lacks = (value: unknown, word: string): boolean => Array.isArray(value) && !value.includes(word);
	return (
		String(model.id).endsWith(":batch") || lacks(model.endpoints, "/api/v1/chat/completions") || lacks(model.supported_parameters, "tools") ||
		lacks(object(model.architecture).output_modalities, "text") || (isDay(model.expiration_date) && model.expiration_date <= today)
	);
}

function openRouterFacts(model: Json): ServiceModelFacts | undefined {
	const takes = list(model.supported_parameters);
	// A router's price of -1 is none.
	if (!isId(model.id) || !takes.includes("tools")) return undefined;
	const price = pricesOf(model.pricing);
	if (!price) return undefined;
	const longPrompt = longPromptOf(object(model.pricing).overrides);
	const contextWindow = size(model.context_length) ?? USUAL_CONTEXT;
	const thinking = takes.includes("reasoning") ? openRouterThinking(model.reasoning) : undefined;
	return {
		id: model.id,
		name: nameOf(model.name, model.id),
		image: list(object(model.architecture).input_modalities).includes("image"),
		contextWindow,
		maxTokens: Math.min(size(object(model.top_provider).max_completion_tokens) ?? USUAL_ANSWER, contextWindow),
		...(thinking ? { thinking } : {}),
		price: { ...price, ...(longPrompt ? { longPrompt } : {}) },
	};
}

/** What Anthropic says about thinking. Said only half, nothing about it is sent, and the model thinks as it does by itself. */
function anthropicThinking(capabilities: Json): Pick<ServiceModelFacts, "thinking" | "adaptive"> {
	const takes = (value: unknown): boolean => object(value).supported === true;
	const types = object(object(capabilities.thinking).types);
	if (!takes(capabilities.thinking)) return {};
	if (!takes(types.adaptive)) return takes(types.enabled) ? { thinking: {} } : {};
	const effort = object(capabilities.effort);
	const map: ThinkingLevelMap = takes(types.disabled) ? {} : { off: takes(types.between_tools) ? "between_tools" : null };
	for (const level of EFFORTS) map[level] = takes(effort) && takes(effort[level]) ? level : null;
	return EFFORTS.some((level) => map[level]) ? { thinking: map, adaptive: true } : {};
}

function anthropicFacts(model: Json): ServiceModelFacts | undefined {
	if (!isId(model.id) || (typeof model.lifecycle === "string" && model.lifecycle !== "active")) return undefined;
	const capabilities = object(model.capabilities);
	const contextWindow = size(model.max_input_tokens) ?? USUAL_CLAUDE_CONTEXT;
	return {
		id: model.id,
		name: nameOf(model.display_name, model.id),
		image: object(capabilities.image_input).supported === true,
		contextWindow,
		maxTokens: Math.min(size(model.max_tokens) ?? USUAL_ANSWER, contextWindow),
		...anthropicThinking(capabilities),
	};
}

interface Service {
	facts(model: Json): ServiceModelFacts | undefined;
	/** Leaves a model out of the list, one the catalogue knows as well. */
	refuses?(model: Json, today: string): boolean;
	ends?(model: Json): unknown;
}
const SERVICES: Record<string, Service> = {
	openrouter: { facts: openRouterFacts, refuses: openRouterRefuses, ends: (model) => model.expiration_date },
	"anthropic-api-key": { facts: anthropicFacts },
};

const catalogue = new Map<string, readonly Model<Api>[]>();
/** The rows this version brings itself, read before any service's own join them. */
function knownModels(provider: string): readonly Model<Api>[] {
	let known = catalogue.get(provider);
	if (!known) catalogue.set(provider, (known = getModels(provider as KnownProvider) as Model<Api>[]));
	return known;
}

/**
 * Reads a service's list of models, as its API answers with it. Undefined for
 * an answer that can't be one: not a list, or a list with none of the models
 * the catalogue knows there, which says more about the answer than about them.
 */
export function readServiceModels(provider: string, models: unknown, today: string = new Date().toISOString().slice(0, 10)): ServiceModelList | undefined {
	const service = SERVICES[provider];
	if (!service || !Array.isArray(models)) return undefined;
	const known = new Set(knownModels(provider).map((model) => undatedModelId(model.id)));
	const names = new Set<string>();
	const seen = new Set(known);
	const found: ServiceModelFacts[] = [];
	const ends: Record<string, string> = {};
	for (const model of models.map(object)) {
		if (!isId(model.id) || names.size >= MOST_NAMES || service.refuses?.(model, today)) continue;
		const own = [model.id, model.canonical_slug].filter(isId);
		for (const name of own) names.add(name);
		const day = service.ends?.(model);
		if (isDay(day)) ends[model.id] = day;
		if (found.length >= MOST_MODELS || own.some((name) => seen.has(undatedModelId(name)))) continue;
		const one = service.facts(model);
		if (!one) continue;
		found.push(one);
		seen.add(undatedModelId(one.id));
	}
	return [...names].some((name) => known.has(undatedModelId(name))) ? { names: [...names], models: found, ...(Object.keys(ends).length ? { ends } : {}) } : undefined;
}

const isPrices = (value: unknown): boolean => ["input", "output", "cacheRead", "cacheWrite"].every((part) => { const price = object(value)[part]; return typeof price === "number" && Number.isFinite(price) && price >= 0; });

function isFacts(value: unknown): value is ServiceModelFacts {
	const { id, name, image, contextWindow, maxTokens, thinking, adaptive, price } = object(value);
	return (
		isId(id) && typeof name === "string" && nameOf(name, id) === name && typeof image === "boolean" && size(contextWindow) !== undefined && size(maxTokens) !== undefined &&
		(thinking === undefined || Object.entries(object(thinking)).every(([level, word]) => LEVELS.includes(level as ModelThinkingLevel) && THINKING_WORDS.has(word))) &&
		(adaptive === undefined || (adaptive === true && thinking !== undefined)) &&
		(price === undefined || (isPrices(price) && (object(price).longPrompt === undefined || (isPrices(object(price).longPrompt) && typeof object(object(price).longPrompt).over === "number"))))
	);
}

/** A list as it was kept, or undefined for one that isn't whole. */
export function keptServiceModels(value: unknown): ServiceModelList | undefined {
	const { names, models, ends } = object(value);
	if (!Array.isArray(names) || names.length === 0 || !names.every(isId) || !Array.isArray(models) || !models.every(isFacts)) return undefined;
	const days = Object.entries(object(ends));
	if (!days.every(([id, day]) => isId(id) && isDay(day))) return undefined;
	return { names, models, ...(days.length ? { ends: Object.fromEntries(days) as Record<string, string> } : {}) };
}

function modelOf(provider: string, facts: ServiceModelFacts, beside: Model<Api>): Model<Api> {
	return {
		id: facts.id,
		name: facts.name,
		api: beside.api,
		provider,
		baseUrl: beside.baseUrl,
		reasoning: facts.thinking !== undefined,
		...(facts.thinking ? { thinkingLevelMap: { ...facts.thinking } } : {}),
		...(facts.adaptive ? { compat: { adaptiveThinking: true } } : {}),
		input: facts.image ? ["text", "image"] : ["text"],
		cost: facts.price ?? unknownModelCost(provider, facts.id) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: facts.contextWindow,
		maxTokens: facts.maxTokens,
	} as Model<Api>;
}

/** Puts a service's own models behind the catalogue's, in place of what it named before; without a list there are none. */
export function useServiceModels(provider: string, told: ServiceModelList | undefined): void {
	const known = knownModels(provider);
	if (!SERVICES[provider] || !known[0]) return;
	const ids = new Set(known.map((model) => undatedModelId(model.id)));
	setServiceModels(provider, (told?.models ?? []).filter((facts) => !ids.has(undatedModelId(facts.id))).map((facts) => modelOf(provider, facts, known[0]!)));
}
