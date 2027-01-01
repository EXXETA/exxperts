/**
 * What a gateway is willing to say about its own models.
 *
 * The plain OpenAI /models list is only a list of names: nothing in it says
 * whether a model can look at an image or how much context it has. Some
 * gateways do publish that, in three shapes we know:
 *   - LiteLLM answers GET <baseUrl>/model/info with per-model supports_vision
 *     and token limits,
 *   - LiteLLM ALSO enriches its ordinary /models rows with max_input_tokens
 *     and max_output_tokens,
 *   - OpenRouter puts architecture/modality and context_length straight into
 *     the /models rows.
 *
 * The second of those exists because the first is not always reachable. A
 * restricted LiteLLM virtual key is commonly scoped to the llm_api_routes
 * group, and /model/info is not in it: the gateway answers 403 and tells you
 * so. That is a correctly configured company gateway, not a broken one, and it
 * was already declaring the window on the row we had in our hands. Reading it
 * there is the difference between a million-token model arriving as a million
 * tokens and arriving as the 128k default.
 *
 * Precedence follows how specific the source is: /model/info describes the
 * deployment and wins outright; within a /models row, OpenRouter's own fields
 * come first and max_input_tokens after. Nothing infers vision from the
 * LiteLLM row shape, which carries no such field, so an unprobeable gateway
 * leaves the image question to the person, which is where it belongs.
 *
 * Every probe is best effort. A gateway that says nothing, times out, or
 * answers 403 or 404 is not an error and not a lesser gateway: the form simply
 * opens on the defaults and the person fills it in. Detection pre-fills the
 * form; the person saving it is the authority.
 */

const PROBE_TIMEOUT_MS = 10_000;
// A model list is a few hundred kilobytes at the very worst. The cap is not
// about typical gateways, it is about not letting an endpoint that answers with
// an endless stream fill this process's memory while we wait for the timeout.
const PROBE_MAX_BYTES = 5 * 1024 * 1024;

import { withoutKey } from "@exxeta/exxperts-ai";
import { GATEWAY_EFFORT_INTENSITIES, type GatewayEffortIntensity, type GatewayModelCost, type GatewayThinkingLevel, type GatewayThinkingLevels } from "./openai-compatible-gateways.js";

export type GatewayModelDetection = {
	id: string;
	/** Present only when the gateway actually said so. */
	vision?: boolean;
	/** Present only when the gateway actually said so. */
	webSearch?: boolean;
	/** Present only when the gateway actually said so. */
	reasoning?: boolean;
	/** Present only when the gateway published a window. */
	contextWindow?: number;
	/** Present only when the gateway published a per-request output cap. */
	maxTokens?: number;
	/** The gateway's declared mode (chat, embedding, image_generation, ...), lowercased. Present only when declared. */
	mode?: string;
	/** Per-rung effort declarations; a rung appears only when the gateway answered it with a boolean. */
	thinkingLevels?: GatewayThinkingLevels;
	/** Present only when the gateway named the hardest thinking the deployment lets through. */
	effortCeiling?: GatewayEffortIntensity;
	/** Present only when the gateway said whether the model picks its own effort. */
	adaptiveThinking?: boolean;
	/** Present only when the gateway said whether the deployment honors prompt-cache markers. */
	promptCaching?: boolean;
	/** Present, and true, only when the model's name or the one behind it says that it is a Claude model. */
	claude?: true;
	/** Present only when the gateway published an input and an output price, in USD per million tokens. */
	cost?: GatewayModelCost;
};

export type GatewayDiscovery = {
	models: GatewayModelDetection[];
};

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isClaude = (name: unknown): boolean => typeof name === "string" && /claude/i.test(name);

function positiveInteger(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	const rounded = Math.floor(value);
	return rounded > 0 ? rounded : undefined;
}

/**
 * A per-token price as gateways publish it: LiteLLM sends numbers, OpenRouter
 * sends decimal strings, and both send a negative number where the price is
 * dynamic or unknown. Only a finite non-negative value is a price; zero is one,
 * because a free deployment is a real thing a gateway can declare.
 */
function perTokenPrice(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Per token to per million tokens, the runtime's unit, rounded to six decimals
 * so 2e-7 lands as 0.2 and not as 0.19999999999999998 in a file somebody will
 * read.
 */
function perMillionTokens(perToken: number): number {
	return Math.round(perToken * 1_000_000 * 1_000_000) / 1_000_000;
}

/**
 * A price block from the four per-token figures, or nothing. Input and output
 * both have to be there: a turn is priced on both, and a block that priced one
 * side would make the ledger show half a bill as the whole bill. A missing
 * cache price falls back to the input price, which prices a cached token like
 * a fresh one: no invented saving, and no invented surcharge either.
 */
function costFromPerTokenPrices(prices: { input: unknown; output: unknown; cacheRead: unknown; cacheWrite: unknown }): GatewayModelCost | undefined {
	const input = perTokenPrice(prices.input);
	const output = perTokenPrice(prices.output);
	if (input === undefined || output === undefined) return undefined;
	const cacheRead = perTokenPrice(prices.cacheRead) ?? input;
	const cacheWrite = perTokenPrice(prices.cacheWrite) ?? input;
	return { input: perMillionTokens(input), output: perMillionTokens(output), cacheRead: perMillionTokens(cacheRead), cacheWrite: perMillionTokens(cacheWrite) };
}

/**
 * LiteLLM modes that name a model no chat completion can run on. A room locked
 * to one of these has zero working turns, which is why the discover step keeps
 * them out of the approvable list. Absent and unknown modes stay
 * chat-compatible: dropping a model over a word we do not know would hide
 * models that work.
 */
export const NON_CHAT_GATEWAY_MODES = ["embedding", "image_generation", "audio_transcription", "audio_speech", "rerank", "moderation"] as const;

export function isNonChatGatewayMode(mode: string | null | undefined): boolean {
	return typeof mode === "string" && (NON_CHAT_GATEWAY_MODES as readonly string[]).includes(mode);
}

/** Read the body with a hard ceiling, giving up the moment the cap is passed. */
export async function readCappedText(response: Response, maxBytes = PROBE_MAX_BYTES): Promise<string> {
	if (!response.body) return await response.text();
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			size += value.byteLength;
			if (size > maxBytes) throw new Error(`response is larger than ${Math.round(maxBytes / (1024 * 1024))}MB`);
			chunks.push(value);
		}
	} finally {
		try {
			await reader.cancel();
		} catch {
			// The stream is already finished or already torn down.
		}
	}
	return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf-8");
}

// The statuses a browser would follow. Only these carry the request somewhere
// else; a 304, the other common 3xx, is a stale-cache answer to a request that
// never asked for one, and is reported as the plain status it is.
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type ProbeFailure = { ok: false; status?: number; message: string; timedOut: boolean; redirected?: boolean; reason?: string; /** It answered, but not in JSON. */ otherAnswer?: boolean; /** Its certificate is not trusted here. */ untrusted?: boolean };

const REFUSAL_REASON_MAX_CHARS = 300;

/**
 * What a refusing gateway says for itself, as one short line a person can
 * read: the message of an OpenAI- or LiteLLM-style error ("Budget has been
 * exceeded! …"), a FastAPI detail, or plain text. JSON with none of those,
 * JSON that does not parse, or a page of HTML says nothing a person can use,
 * so there is no reason. A gateway that echoes the key gets it masked, by
 * the rule a turn's error follows.
 */
function refusalReason(raw: string, key: string): string | undefined {
	const text = raw.replace(/^﻿/, "").trim();
	let said: unknown = text;
	try {
		const parsed = JSON.parse(text) as { error?: unknown; detail?: unknown; message?: unknown } | null;
		const error = parsed?.error as { message?: unknown } | string | undefined;
		// A plain error string is often only the status phrase beside the real
		// message ("Unprocessable Entity"), so it comes last.
		said = (typeof error === "object" ? error?.message : undefined) ?? parsed?.detail ?? parsed?.message ?? (typeof error === "string" ? error : undefined);
		if (Array.isArray(said)) said = said.map((item) => (item as { msg?: unknown })?.msg).filter((msg) => typeof msg === "string").join("; ");
	} catch {
		if (/^[[{]/.test(text)) return undefined;
	}
	if (typeof said !== "string") return undefined;
	let line = said.replace(/\s+/g, " ").trim();
	line = withoutKey(line, key, "…");
	if (!line || /<\/?[a-z!][^>]*>/i.test(line)) return undefined;
	// LiteLLM's budget refusal carries a member id and costs to many places:
	// said plainly, the two amounts rounded (draft).
	const budget = /budget has been exceeded!.*?current cost:\s*([\d.]+)[,;]?\s*max budget:\s*([\d.]+)/i.exec(line);
	if (budget) return `this key's budget is used up (${Number(budget[1]).toFixed(2)} of ${Number(budget[2]).toFixed(2)}).`;
	const chars = [...line];
	return chars.length > REFUSAL_REASON_MAX_CHARS ? `${chars.slice(0, REFUSAL_REASON_MAX_CHARS - 1).join("")}…` : line;
}

export async function fetchGatewayJson(url: string, key: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ ok: true; payload: unknown } | ProbeFailure> {
	const abort = new AbortController();
	const timeout = setTimeout(() => abort.abort(), options.timeoutMs ?? PROBE_TIMEOUT_MS);
	const stop = () => abort.abort();
	options.signal?.addEventListener("abort", stop, { once: true });
	if (options.signal?.aborted) abort.abort();
	try {
		// The bearer goes to the address the person typed and nowhere else. A
		// followed redirect would carry it to whatever the first hop points at,
		// which may be another origin entirely; so redirects are not followed,
		// and a gateway that answers with one is reported as such so the person
		// can enter the address it actually lives at.
		const response = await fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: abort.signal, redirect: "manual" });
		if (REDIRECT_STATUSES.has(response.status)) {
			return { ok: false, status: response.status, message: "redirected to another address", timedOut: false, redirected: true };
		}
		if (!response.ok) {
			const reason = refusalReason(await readCappedText(response).catch(() => ""), key);
			return { ok: false, status: response.status, message: `answered ${response.status}`, timedOut: false, reason };
		}
		return { ok: true, payload: JSON.parse(await readCappedText(response)) as unknown };
	} catch (error) {
		const code = String(((error as Error).cause as { code?: unknown } | undefined)?.code ?? "");
		return { ok: false, message: abort.signal.aborted ? "timed out" : (error as Error).message, timedOut: abort.signal.aborted, ...(error instanceof SyntaxError ? { otherAnswer: true } : {}), ...(/CERT|SIGNATURE|SELF_SIGNED/.test(code) ? { untrusted: true } : {}) };
	} finally {
		clearTimeout(timeout);
		options.signal?.removeEventListener("abort", stop);
	}
}

/** A /models payload's rows: OpenAI's `data` list, or a bare list; null for anything else. */
function modelRowsOf(payload: unknown): unknown[] | null {
	return isObject(payload) && Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : null;
}

/**
 * The ids a saved gateway lists, read from /models alone, for a quick look
 * after one of its calls failed: the ids, or the status it answered instead
 * (none when it never answered, or answered something that is no list). The
 * gateway's own words are never kept.
 */
export async function listGatewayModelIds(baseUrl: string, key: string, options: { timeoutMs: number; signal?: AbortSignal }): Promise<{ ids: ReadonlySet<string> } | { status?: number }> {
	const listed = await fetchGatewayJson(`${normalizeGatewayBaseUrl(baseUrl)}/models`, key, options);
	if (!listed.ok) return listed.status === undefined ? {} : { status: listed.status };
	const rows = modelRowsOf(listed.payload);
	if (!rows) return {};
	return { ids: new Set(rows.flatMap((row) => (isObject(row) && typeof row.id === "string" && row.id.trim() ? [row.id.trim()] : []))) };
}

/**
 * The gateway root the probes hang paths off. A base URL that arrived with a
 * query string or a fragment would otherwise produce "…/v1?x=1/models", which
 * is not a URL anybody's gateway serves, and the failure would read as the
 * gateway's fault rather than the input's.
 */
export function normalizeGatewayBaseUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim();
	try {
		const parsed = new URL(trimmed);
		parsed.search = "";
		parsed.hash = "";
		return parsed.toString().replace(/\/+$/, "");
	} catch {
		return trimmed.replace(/[?#].*$/, "").replace(/\/+$/, "");
	}
}

/** Whether two addresses are one AI's: people leave the "/v1" at the end off, or add it, and it answers at both. */
export function sameGatewayAddress(a: string, b: string): boolean {
	const bare = (address: string) => normalizeGatewayBaseUrl(address).replace(/\/v1$/, "");
	return bare(a) === bare(b);
}

/**
 * What an ordinary /models row is willing to say for itself.
 *
 * Two dialects share this one payload. OpenRouter's is the richer of them:
 * older payloads spell the modality as a single "text+image->text" string,
 * newer ones as an input_modalities array, and both carry a context_length.
 * LiteLLM's is plainer, a max_input_tokens beside the id and nothing about
 * images, and it is the only thing a key that cannot reach /model/info will
 * ever get to see.
 *
 * OpenRouter's context_length comes first because a gateway that speaks that
 * dialect is describing the model itself; max_input_tokens answers only when
 * it has not already been answered. Vision is never inferred here from the
 * LiteLLM shape, which does not carry it: silence about images stays silence,
 * and so does silence about web search, which only /model/info ever mentions.
 *
 * Reasoning is the one fact the OpenRouter row does answer for itself, in its
 * supported_parameters list: a model that accepts a reasoning parameter is a
 * model the room's effort dial can reach. A row without that list says nothing
 * about reasoning, which is not the same as saying no.
 *
 * The price is the OpenRouter row's other answer, in its pricing block. It is
 * what the Usage page bills a turn at, so it is read with the same discipline as
 * everything else here: published or unknown, never guessed.
 */
function detectionFromModelsRow(row: Record<string, unknown>): { vision?: boolean; reasoning?: boolean; contextWindow?: number; maxTokens?: number; cost?: GatewayModelCost } {
	const detection: { vision?: boolean; reasoning?: boolean; contextWindow?: number; maxTokens?: number; cost?: GatewayModelCost } = {};
	const architecture = isObject(row.architecture) ? row.architecture : undefined;
	if (architecture) {
		const inputModalities = architecture.input_modalities;
		if (Array.isArray(inputModalities)) {
			detection.vision = inputModalities.some((value) => value === "image");
		} else if (typeof architecture.modality === "string") {
			detection.vision = architecture.modality.split("->")[0].split("+").includes("image");
		}
	}
	const supportedParameters = row.supported_parameters;
	if (Array.isArray(supportedParameters)) {
		detection.reasoning = supportedParameters.some((value) => value === "reasoning" || value === "include_reasoning");
	}
	const contextWindow = positiveInteger(row.context_length)
		?? positiveInteger(isObject(row.top_provider) ? row.top_provider.context_length : undefined)
		?? positiveInteger(row.max_input_tokens);
	if (contextWindow) detection.contextWindow = contextWindow;
	// The per-request output cap, the same two dialects again: OpenRouter's
	// top_provider speaks for the deployment that will actually answer, and
	// LiteLLM enriches its rows with max_output_tokens for the keys that cannot
	// reach /model/info. Discarding it is what ran every gateway model on the
	// registry's 16384 default.
	const maxTokens = positiveInteger(isObject(row.top_provider) ? row.top_provider.max_completion_tokens : undefined)
		?? positiveInteger(row.max_output_tokens);
	if (maxTokens) detection.maxTokens = maxTokens;
	// OpenRouter's pricing block, per-token decimals as strings. The LiteLLM
	// row shape carries no price at all, so a key that cannot reach /model/info
	// leaves the price unknown, which the Usage page then says out loud.
	const pricing = isObject(row.pricing) ? row.pricing : undefined;
	if (pricing) {
		const cost = costFromPerTokenPrices({ input: pricing.prompt, output: pricing.completion, cacheRead: pricing.input_cache_read, cacheWrite: pricing.input_cache_write });
		if (cost) detection.cost = cost;
	}
	return detection;
}

/**
 * LiteLLM's per-rung effort flags, one boolean question per level of the
 * thinking dial. Our "off" is LiteLLM's "none". Every key here was seen live
 * on a real LiteLLM /model/info answer except the medium and high pair, which
 * follow the same supports_<level>_reasoning_effort naming and are read so a
 * gateway that does answer them is heard; a gateway that leaves them null is
 * simply not answering, like every other level.
 */
const LITELLM_EFFORT_FLAGS: ReadonlyArray<readonly [string, GatewayThinkingLevel]> = [
	["supports_none_reasoning_effort", "off"],
	["supports_minimal_reasoning_effort", "minimal"],
	["supports_low_reasoning_effort", "low"],
	["supports_medium_reasoning_effort", "medium"],
	["supports_high_reasoning_effort", "high"],
	["supports_xhigh_reasoning_effort", "xhigh"],
	["supports_max_reasoning_effort", "max"],
];

/**
 * LiteLLM's richer endpoint, keyed by the model name the /models list also
 * uses. max_input_tokens is the context window; max_tokens is LiteLLM's older
 * name for the same number, used only when the newer key is absent.
 *
 * The per-level effort flags are typed nullable on LiteLLM's side and are null
 * on most deployments; only a real boolean is a declaration. This endpoint is
 * the only place these levels are ever declared: OpenRouter's /models rows say
 * whether a model takes a reasoning parameter at all (supported_parameters),
 * but nothing per level, so nothing per level is invented for them.
 */
function detectionsFromLiteLlmModelInfo(payload: unknown): Map<string, Omit<GatewayModelDetection, "id">> {
	const byModel = new Map<string, Omit<GatewayModelDetection, "id">>();
	const rows = isObject(payload) && Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : [];
	for (const row of rows) {
		if (!isObject(row)) continue;
		const modelName = typeof row.model_name === "string" ? row.model_name.trim() : "";
		if (!modelName) continue;
		const info = isObject(row.model_info) ? row.model_info : {};
		const detection: Omit<GatewayModelDetection, "id"> = {};
		if (typeof info.supports_vision === "boolean") detection.vision = info.supports_vision;
		if (typeof info.supports_web_search === "boolean") detection.webSearch = info.supports_web_search;
		if (typeof info.supports_reasoning === "boolean") detection.reasoning = info.supports_reasoning;
		const contextWindow = positiveInteger(info.max_input_tokens) ?? positiveInteger(info.max_tokens);
		if (contextWindow) detection.contextWindow = contextWindow;
		const maxTokens = positiveInteger(info.max_output_tokens);
		if (maxTokens) detection.maxTokens = maxTokens;
		// The declared mode, lowercased so the known non-chat values match however
		// a deployment cases them. Absent stays absent: an undeclared model is not
		// dropped over silence.
		if (typeof info.mode === "string" && info.mode.trim()) detection.mode = info.mode.trim().toLowerCase();
		const levels: GatewayThinkingLevels = {};
		for (const [flag, level] of LITELLM_EFFORT_FLAGS) {
			const value = info[flag];
			if (typeof value === "boolean") levels[level] = value;
		}
		if (Object.keys(levels).length > 0) detection.thinkingLevels = levels;
		// The deployment's own cap, seen live contradicting the flags on the same
		// row (supports_max true beside an xhigh ceiling). Recorded so the ladder
		// can be capped by it; only a known intensity is a cap.
		if (typeof info.bedrock_output_config_effort_ceiling === "string" && (GATEWAY_EFFORT_INTENSITIES as readonly string[]).includes(info.bedrock_output_config_effort_ceiling)) {
			detection.effortCeiling = info.bedrock_output_config_effort_ceiling as GatewayEffortIntensity;
		}
		if (typeof info.supports_adaptive_thinking === "boolean") detection.adaptiveThinking = info.supports_adaptive_thinking;
		// Whether the deployment honors prompt-cache markers. Typed nullable on
		// LiteLLM's side like the effort flags, and null on most rows; only a real
		// boolean is a declaration. The /models row shapes never carry it.
		if (typeof info.supports_prompt_caching === "boolean") detection.promptCaching = info.supports_prompt_caching;
		// A company often gives a model a name of its own. The name behind it says
		// whose it is, and with that whether its prompts need cache marks.
		const route = isObject(row.litellm_params) ? row.litellm_params.model : undefined;
		if ([modelName, info.key, info.base_model, route].some(isClaude)) detection.claude = true;
		// The deployment's price, per token. Seen live on every row of a company
		// gateway; a row that publishes none leaves the price unknown, and the
		// catalog then writes none, so the ledger never multiplies by a guess.
		const cost = costFromPerTokenPrices({ input: info.input_cost_per_token, output: info.output_cost_per_token, cacheRead: info.cache_read_input_token_cost, cacheWrite: info.cache_creation_input_token_cost });
		if (cost) detection.cost = cost;
		if (Object.keys(detection).length > 0) byModel.set(modelName, detection);
	}
	return byModel;
}

export class GatewayDiscoveryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "GatewayDiscoveryError";
	}
}

export const GATEWAY_KEY_REFUSED = "The key was refused. Check it with whoever gave it to you.";
const notAnAi = (root: string) => `What answered at ${root} isn't an AI exxperts can use. Check the address.`;

/**
 * The model list a gateway routes, with whatever capability facts it publishes.
 * The /models call is the one that may fail out loud, because without it there
 * is nothing to approve; the capability probe never fails the request.
 */
export async function discoverGatewayModels(baseUrl: string, key: string): Promise<GatewayDiscovery> {
	const root = normalizeGatewayBaseUrl(baseUrl);
	const listed = await fetchGatewayJson(`${root}/models`, key);
	if (!listed.ok) {
		if (listed.redirected) throw new GatewayDiscoveryError(`${root}/models redirected to another address; enter the gateway's final URL.`);
		if (listed.status === 401 || listed.status === 403) throw new GatewayDiscoveryError(GATEWAY_KEY_REFUSED);
		if (listed.status !== undefined) {
			// A 404 is most often a wrong address, and the address is what helps.
			throw new GatewayDiscoveryError(listed.reason && listed.status !== 404
				? `The gateway refused: ${listed.reason}`
				: `The gateway answered ${listed.status} for ${root}/models.`);
		}
		if (listed.otherAnswer) throw new GatewayDiscoveryError(notAnAi(root));
		if (listed.untrusted) throw new GatewayDiscoveryError(`${root} answered with a certificate this computer doesn't trust, so nothing was sent.`);
		throw new GatewayDiscoveryError(`${listed.timedOut ? "No answer in time from" : "Nothing answered at"} ${root}. Check the address, and that the AI there is running.`);
	}
	const payload = listed.payload;
	const rows = modelRowsOf(payload);
	if (!rows) throw new GatewayDiscoveryError(notAnAi(root));

	const detections = new Map<string, GatewayModelDetection>();
	for (const row of rows) {
		if (!isObject(row)) continue;
		const id = typeof row.id === "string" ? row.id.trim() : "";
		if (!id || detections.has(id)) continue;
		detections.set(id, { id, ...detectionFromModelsRow(row), ...(isClaude(id) ? { claude: true } : {}) });
	}
	if (detections.size === 0) throw new GatewayDiscoveryError("The gateway lists no models for this key.");

	const info = await fetchGatewayJson(`${root}/model/info`, key);
	if (info.ok) {
		// LiteLLM is the more specific source: it answers about the deployment
		// behind the alias, not about a catalog entry, so it overrides.
		for (const [modelName, detection] of detectionsFromLiteLlmModelInfo(info.payload)) {
			const existing = detections.get(modelName);
			if (!existing) continue;
			if (detection.vision !== undefined) existing.vision = detection.vision;
			if (detection.webSearch !== undefined) existing.webSearch = detection.webSearch;
			if (detection.reasoning !== undefined) existing.reasoning = detection.reasoning;
			if (detection.contextWindow !== undefined) existing.contextWindow = detection.contextWindow;
			if (detection.maxTokens !== undefined) existing.maxTokens = detection.maxTokens;
			if (detection.mode !== undefined) existing.mode = detection.mode;
			if (detection.thinkingLevels !== undefined) existing.thinkingLevels = detection.thinkingLevels;
			if (detection.effortCeiling !== undefined) existing.effortCeiling = detection.effortCeiling;
			if (detection.adaptiveThinking !== undefined) existing.adaptiveThinking = detection.adaptiveThinking;
			if (detection.promptCaching !== undefined) existing.promptCaching = detection.promptCaching;
			if (detection.claude) existing.claude = true;
			if (detection.cost !== undefined) existing.cost = detection.cost;
		}
	}

	return { models: [...detections.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}
