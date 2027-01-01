/**
 * Which of the AIs a person connected can make pictures, and what each asks for one.
 *
 * An OpenAI, Google or OpenRouter key can, and a gateway that offers a model for it. A Claude plan or key has none, Copilot
 * has none, and OpenAI's sign-in with a ChatGPT plan leaves pictures out, so a room on one of those makes them with another
 * account, or says that it can't. Prices are the providers' own, in dollars, for one million tokens.
 */
import type { ModelRegistry } from "@exxeta/exxperts-runtime";
import { fetchGatewayJson, normalizeGatewayBaseUrl } from "../openai-compatible-gateway-detect.js";
import { readOpenAiCompatibleGateways } from "../openai-compatible-gateways.js";
import type { PictureShape } from "./picture-words.js";

export type PictureRegistry = Pick<ModelRegistry, "getAll" | "getApiKeyForProvider" | "getProviderAuthStatus">;

/** What the provider takes for one million tokens. `text` in, `image` in, `thought`: words and thinking out, `drawn`: the picture itself. */
export interface TokenPrices { text: number; image: number; thought: number; drawn: number }

export interface PictureMaker {
	/** The account that pays, by the name the rest of the app knows it under. */
	provider: string;
	/** How it is asked. */
	speaks: "openai" | "google" | "openrouter";
	/** Its name, as a person reads it. */
	name: string;
	/** The model for a picture; `finest` for one that was asked for large. */
	model: string;
	finest?: string;
	baseUrl: string;
	prices?: TokenPrices;
	/** What one picture costs, where that is known before it is made. */
	each?: { usual: number; large: number; /** Each picture that goes along. */ sent: number };
	/** Takes how finely to draw. Left out, some draw at their finest, at four times the price. */
	graded?: true;
}

export interface PictureWish { prompt: string; shape?: PictureShape; large: boolean; pictures: number }

const OPENAI_PRICES: TokenPrices = { text: 5, image: 8, thought: 30, drawn: 30 };
const GOOGLE_PRICES: TokenPrices = { text: 1.5, image: 1.5, thought: 7.5, drawn: 30 };
/** The same model at Google and at OpenRouter, which passes its price on. */
const NANO_BANANA = { usual: 0.0336, large: 0.0504, sent: 0.001 };

const KEYED: Readonly<Record<string, Omit<PictureMaker, "provider" | "baseUrl"> & { at: string }>> = {
	openai: { speaks: "openai", name: "OpenAI", model: "gpt-image-2.6-flare", finest: "gpt-image-2.6-sunburst", at: "https://api.openai.com/v1", prices: OPENAI_PRICES, each: { usual: 0.044, large: 0.107, sent: 0.01 }, graded: true },
	google: { speaks: "google", name: "Google", model: "gemini-nano-banana-3", at: "https://generativelanguage.googleapis.com/v1beta", prices: GOOGLE_PRICES, each: NANO_BANANA },
	openrouter: { speaks: "openrouter", name: "OpenRouter", model: "google/gemini-nano-banana-3", at: "https://openrouter.ai/api/v1", each: NANO_BANANA },
};

/** What a picture will cost, as far as anybody can say before it is made. */
export const priceAhead = (maker: PictureMaker, wish: Pick<PictureWish, "large" | "pictures">): number | null =>
	maker.each ? (wish.large ? maker.each.large : maker.each.usual) + wish.pictures * maker.each.sent : null;

/** A gateway's names for models that draw, best first: a key that may not read what each is for sees only names. */
const DRAWS = [/gpt-image/i, /nano-banana|gemini.*image/i, /flux.*kontext|image-edit/i, /imagen|seedream|flux|recraft|ideogram|dall-e|stable-(?:image|diffusion)|sd3/i, /image/i];
const rank = (id: string): number => { const at = DRAWS.findIndex((name) => name.test(id)); return at < 0 ? DRAWS.length : at; };
const version = (id: string): number => Number(/gpt-image-(\d+(?:\.\d+)?)/i.exec(id)?.[1] ?? 0);
/** The newest first among OpenAI's, since a gateway goes on listing models that have ended. */
const better = (a: string, b: string): number => rank(a) - rank(b) || version(b) - version(a);
/** Models that look at pictures carry the word too. */
const LOOKS_ONLY = /embed|rerank|moderat|vision|caption|image-?to-?text/i;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const rowsOf = (payload: unknown): Record<string, unknown>[] => (isObject(payload) && Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : []).filter(isObject);
const price = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);

/** OpenAI's models for pictures, at whoever runs them. */
const GRADED = /gpt-image/i;
/** What one of them draws with, at most: a picture of the usual grade, a fine one, and what a picture that goes along comes to. */
const GRADED_TOKENS = { usual: 1_600, large: 6_300, sent: 1_250 };

/** The model a gateway draws with, from what it says each is for, else from the names alone. `ended`: it is listed, and isn't there. */
export function gatewayPictureModel(info: unknown, listed: unknown, ended: (model: string) => boolean = () => false): Pick<PictureMaker, "model" | "prices" | "each" | "graded"> | null {
	const said = rowsOf(info).flatMap((row) => {
		const about = isObject(row.model_info) ? row.model_info : {}, id = typeof row.model_name === "string" ? row.model_name.trim() : "";
		// A company may give it a name of its own.
		const behind = isObject(row.litellm_params) && typeof row.litellm_params.model === "string" ? row.litellm_params.model : "";
		return id && about.mode === "image_generation" && !ended(id) ? [{ id, about, graded: GRADED.test(id) || GRADED.test(behind) }] : [];
	}).sort((a, b) => better(a.id, b.id));
	const [best] = said;
	if (best) {
		const each = price(best.about.output_cost_per_image);
		const drawn = price(best.about.output_cost_per_image_token) ?? price(best.about.output_cost_per_token);
		const text = price(best.about.input_cost_per_token);
		const million = (perToken: number) => perToken * 1_000_000;
		const image = price(best.about.input_cost_per_image_token) ?? text;
		const byTokens = best.graded && drawn ? { usual: GRADED_TOKENS.usual * drawn, large: GRADED_TOKENS.large * drawn, sent: GRADED_TOKENS.sent * (image ?? 0) } : undefined;
		return {
			model: best.id,
			...(best.graded ? { graded: true as const } : {}),
			...(each ? { each: { usual: each, large: each, sent: 0 } } : byTokens ? { each: byTokens } : {}),
			...(drawn && text ? { prices: { text: million(text), image: million(image ?? text), thought: million(price(best.about.output_cost_per_token) ?? drawn), drawn: million(drawn) } } : {}),
		};
	}
	if (rowsOf(info).some((row) => isObject(row.model_info) && typeof row.model_info.mode === "string")) return null;
	const names = rowsOf(listed).flatMap((row) => (typeof row.id === "string" && rank(row.id) < DRAWS.length && !LOOKS_ONLY.test(row.id) && !ended(row.id.trim()) ? [row.id.trim()] : [])).sort(better);
	return names[0] ? { model: names[0], ...(GRADED.test(names[0]) ? { graded: true } : {}) } : null;
}

const GATEWAY_ANSWERS_MS = 6_000;
/** What a gateway offers changes rarely, and each picture would ask twice. */
const KEPT_MS = 10 * 60_000;
const offered = new Map<string, { at: number; found: ReturnType<typeof gatewayPictureModel> }>();
/** Not longer: the key may get the right to it, or the model come back. */
const ENDED_MS = 60 * 60_000;
/** One that sends links goes on sending them, and each one is paid for. */
const LINKS_MS = 24 * ENDED_MS;
const endedUntil = new Map<string, number>();
const addressOf = (maker: Pick<PictureMaker, "provider" | "baseUrl">): string => `${maker.provider} ${maker.baseUrl}`;

/** A gateway lists a model that isn't there, or that sends no picture itself: the next picture goes to its next one, or to another account, and nobody is asked for a price in vain. */
export function pictureModelEnded(maker: PictureMaker, sendsLinks = false): void {
	if (KEYED[maker.provider]) return;
	endedUntil.set(`${addressOf(maker)} ${maker.model}`, Date.now() + (sendsLinks ? LINKS_MS : ENDED_MS));
	offered.delete(addressOf(maker));
}

async function gatewayMaker(gateway: { providerId: string; label: string; baseUrl: string }, registry: PictureRegistry, signal?: AbortSignal): Promise<PictureMaker | null> {
	const baseUrl = normalizeGatewayBaseUrl(gateway.baseUrl), kept = addressOf({ provider: gateway.providerId, baseUrl });
	const known = offered.get(kept);
	let found = known && Date.now() - known.at < KEPT_MS ? known.found : undefined;
	if (found === undefined) {
		const key = await registry.getApiKeyForProvider(gateway.providerId);
		if (!key) return null;
		const ask = { timeoutMs: GATEWAY_ANSWERS_MS, ...(signal ? { signal } : {}) };
		const [info, listed] = await Promise.all([fetchGatewayJson(`${baseUrl}/model/info`, key, ask), fetchGatewayJson(`${baseUrl}/models`, key, ask)]);
		// Not answering is no answer: asked again the next time.
		if (!info.ok && !listed.ok) return null;
		found = gatewayPictureModel(info.ok ? info.payload : null, listed.ok ? listed.payload : null, (model) => Date.now() < (endedUntil.get(`${kept} ${model}`) ?? 0));
		offered.set(kept, { at: Date.now(), found });
	}
	return found ? { provider: gateway.providerId, speaks: "openai", name: gateway.label, baseUrl, ...found } : null;
}

const baseUrlOf = (provider: string, registry: PictureRegistry): string | undefined => registry.getAll().find((model) => model.provider === provider)?.baseUrl;

/** The accounts that can make a picture, the room's own first. A gateway is asked what it has only once its turn comes. */
export async function* pictureMakers(own: string, registry: PictureRegistry, signal?: AbortSignal): AsyncGenerator<PictureMaker> {
	const gateways = readOpenAiCompatibleGateways().gateways.map(({ providerId, label, baseUrl }) => ({ providerId, label, baseUrl: baseUrl ?? baseUrlOf(providerId, registry) }));
	const all = [...Object.keys(KEYED), ...gateways.map(({ providerId }) => providerId)];
	for (const provider of all.includes(own) ? [own, ...all.filter((each) => each !== own)] : all) {
		if (!registry.getProviderAuthStatus(provider).configured) continue;
		const keyed = KEYED[provider];
		if (keyed) {
			const { at, ...how } = keyed;
			yield { provider, baseUrl: (baseUrlOf(provider, registry) ?? at).replace(/\/+$/, ""), ...how };
			continue;
		}
		const gateway = gateways.find(({ providerId }) => providerId === provider);
		const maker = gateway?.baseUrl ? await gatewayMaker({ ...gateway, baseUrl: gateway.baseUrl }, registry, signal) : null;
		if (maker) yield maker;
	}
}

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The account for a picture: the one the person named, else the first that can. `others` are named where theirs can't. */
export async function pictureMakerFor(options: { own: string; registry: PictureRegistry; named?: string; signal?: AbortSignal }): Promise<{ maker: PictureMaker } | { others: string[] }> {
	const wanted = plain(options.named ?? ""), others: string[] = [];
	// A gateway may carry a company's name in its own: who says "OpenAI" means their account there, where they have one.
	const own = Object.hasOwn(KEYED, wanted) && options.registry.getProviderAuthStatus(wanted).configured ? wanted : options.own;
	for await (const maker of pictureMakers(own, options.registry, options.signal)) {
		if (!wanted || [maker.name, ...(KEYED[maker.provider] ? [maker.provider] : [])].some((name) => plain(name).includes(wanted) || wanted.includes(plain(name)))) return { maker };
		others.push(maker.name);
	}
	return { others };
}
