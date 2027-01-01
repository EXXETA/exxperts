/**
 * The optional parts of a request a gateway refused. A gateway may pass a
 * request on only when its AI knows every field: LiteLLM as it is installed
 * answers a Claude model's request that says `store` with an error, whatever
 * `store` says. The request then goes out once more without that part, and
 * the next ones leave it out from the start.
 */
import type { Api, Model } from "../types.js";

/**
 * What a request works without. `cache_control` stands for every cache mark in
 * it. Without `web_search_options` the room still has its own web_search.
 */
const OPTIONAL = ["store", "user", "prompt_cache_key", "prompt_cache_retention", "web_search_options", "cache_control"] as const;
export type OptionalField = (typeof OPTIONAL)[number];

const refused = new Map<string, Set<OptionalField>>();
const keyOf = (model: Model<Api>) => `${model.baseUrl} ${model.id}`;

const REFUSES = /not support|unsupported|unknown|unrecogni[sz]ed|unexpected|not permitted|not allowed|extra (?:input|field|parameter)|cannot find field|invalid/i;
/** Bedrock's own name for a mark, and the words of a model that takes none. */
const NAMED: Record<OptionalField, RegExp> = {
	store: /\bstore\b/,
	// The word is also a message's role, so it counts only where a field is spoken of.
	user: /(?:\bparam(?:eter)?s?\b|\bfields?\b|\bargument|unknown name|"body",)[^.]{0,80}["'`]user["'`]/i,
	prompt_cache_key: /\bprompt_cache_key\b/,
	prompt_cache_retention: /\bprompt_cache_retention\b/,
	web_search_options: /\bweb_search_options\b/,
	cache_control: /\bcache_?control\b|\bcache_?point\b|\bprompt caching\b/i,
};

function has(params: object, field: OptionalField): boolean {
	return field === "cache_control" ? JSON.stringify(params).includes('"cache_control":') : (params as Record<string, unknown>)[field] !== undefined;
}

function without<T>(value: T): T {
	if (Array.isArray(value)) return value.map(without) as T;
	if (!value || typeof value !== "object") return value;
	const { cache_control: _mark, ...rest } = value as Record<string, unknown>;
	return rest as T;
}

function leaveOut<T extends object>(params: T, field: OptionalField): T {
	if (field !== "cache_control") {
		const { [field]: _refused, ...rest } = params as Record<string, unknown>;
		return rest as T;
	}
	const { messages, tools } = params as { messages?: Array<Record<string, unknown>>; tools?: unknown[] };
	return {
		...params,
		...(messages ? { messages: messages.map((message) => ({ ...without(message), ...(Array.isArray(message.content) ? { content: without(message.content) } : {}) })) } : {}),
		...(tools ? { tools: without(tools) } : {}),
	};
}

/** The request without what this model's gateway refused before. */
export function withoutRefusedFields<T extends object>(params: T, model: Model<Api>): T {
	return [...(refused.get(keyOf(model)) ?? [])].reduce((kept, field) => leaveOut(kept, field), params);
}

/** The request to ask with instead, or undefined where the failure names no optional part of it. */
export function withoutFieldRefusedIn<T extends object>(error: unknown, params: T, model: Model<Api>): T | undefined {
	const { status, message, param, error: body, unreadBody } = (error ?? {}) as { status?: unknown; message?: unknown; param?: unknown; error?: unknown; unreadBody?: unknown };
	// A deployment behind Bedrock answers a mark it doesn't know with a 500.
	if (status !== 400 && status !== 422 && status !== 500) return undefined;
	const words = `${typeof message === "string" ? message : ""} ${typeof param === "string" ? `param '${param}'` : ""} ${JSON.stringify(unreadBody ?? body ?? "")}`;
	if (!REFUSES.test(words)) return undefined;
	const named = OPTIONAL.filter((field) => (status !== 500 || field === "cache_control") && NAMED[field].test(words) && has(params, field));
	if (named.length === 0) return undefined;
	refused.set(keyOf(model), new Set([...(refused.get(keyOf(model)) ?? []), ...named]));
	return named.reduce((kept, field) => leaveOut(kept, field), params);
}

/** For tests. */
export function forgetRefusedFields(): void {
	refused.clear();
}
