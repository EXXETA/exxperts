/**
 * One picture from the company that makes it, in a request of its own: the words for the picture and the pictures that go
 * along, and nothing else, no chat, no note, no name of the room. Asked once, since each try is paid for.
 */
import { withoutKey } from "@exxeta/exxperts-ai";
import type { CallUsage } from "../call-usage.js";
import { readCappedText } from "../openai-compatible-gateway-detect.js";
import { type PictureMaker, priceAhead, type PictureWish, type TokenPrices } from "./makers.js";
import type { NotMade } from "./picture-words.js";
import type { PictureToSend } from "./to-send.js";

/** A large one can take two minutes. */
const LONGEST_MS = 240_000;
/** The largest picture comes to about 30 MB as text. */
const MOST_BYTES = 96 * 1024 * 1024;
/** The providers name what they refuse in different places, and a gateway passes any of them on. */
const REFUSED = /moderation_blocked|content.?policy|safety system|content.?filter|flagged|prohibited/i;
const SAID_MOST = 300;

export interface Made { bytes: Buffer; extension: "png" | "jpg" | "webp"; model: string; /** Nothing where nobody said what it used. */ usage?: CallUsage }

/** No picture came. `usage`: what it cost all the same. `said`: the provider's own words, for the room alone. */
export class PictureNotMade extends Error {
	constructor(readonly why: NotMade, readonly more: { usage?: CallUsage; said?: string } = {}) {
		super(why);
	}
}

const isObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** What a picture is, by its first bytes: only these are saved, whatever the answer calls them. */
export function pictureKind(bytes: Buffer): Made["extension"] | null {
	if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47) return "png";
	if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
	return bytes.length > 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "webp" : null;
}

/** How wide and high to ask for. A changed picture keeps its own proportions, as near as the provider takes them. */
export function sizeFor(ratio: number, large: boolean): string {
	const long = ratio > 0.95 && ratio < 1.05 ? (large ? 2048 : 1024) : large ? 2304 : 1536;
	const held = Math.min(3, Math.max(1 / 3, ratio)), side = (length: number) => Math.round(length / 16) * 16;
	return held >= 1 ? `${long}x${side(long / held)}` : `${side(long * held)}x${long}`;
}
/** A gateway may pass the picture on to a model that knows only these. */
const knownSize = (ratio: number): string => (ratio > 1.2 ? "1536x1024" : ratio < 0.84 ? "1024x1536" : "1024x1024");
const NAMED_RATIOS: ReadonlyArray<readonly [string, number]> = [["1:1", 1], ["5:4", 5 / 4], ["4:5", 4 / 5], ["4:3", 4 / 3], ["3:4", 3 / 4], ["3:2", 3 / 2], ["2:3", 2 / 3], ["16:9", 16 / 9], ["9:16", 9 / 16], ["21:9", 21 / 9]];
/** The nearest of the proportions that go by a name. */
export const namedRatio = (ratio: number): string => NAMED_RATIOS.reduce((best, each) => (Math.abs(Math.log(each[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? each : best))[0];

/** Whether the line broke before anything went out. What isn't surely so may be made, and charged. */
function neverSent(error: unknown): boolean {
	const cause = (error as { cause?: { errors?: unknown } })?.cause, each = Array.isArray(cause?.errors) ? cause.errors : [cause];
	return each.length > 0 && each.every((one) => {
		const { syscall, code, message } = (one ?? {}) as { syscall?: unknown; code?: unknown; message?: unknown };
		return syscall === "connect" || syscall === "getaddrinfo" || /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_ABORTED|EPROTO|ERR_INVALID_URL)$|CERT|^ERR_(?:TLS|SSL)|^UNABLE_TO/.test(String(code ?? "")) || /before secure TLS/.test(String(message ?? ""));
	});
}

interface Answer { status: number; ok: boolean; headers: Headers; body: Record<string, any>; text: string }

async function send(url: string, init: RequestInit, signal: AbortSignal): Promise<Answer> {
	// Followed, a redirect would carry the key to wherever it points.
	const response = await fetch(url, { method: "POST", redirect: "manual", signal, ...init });
	const text = await readCappedText(response, MOST_BYTES);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		body = null;
	}
	return { status: response.status, ok: response.ok, headers: response.headers, body: isObject(body) ? body : Array.isArray(body) && isObject(body[0]) ? body[0] : {}, text };
}

/** Why an answer that isn't a picture came. */
export function whyRefused(status: number, body: Record<string, any>): NotMade {
	const error = isObject(body.error) ? body.error : {}, whole = JSON.stringify(body).slice(0, 4_000);
	const codes = [error.code, error.type, error.status, error.provider_specific_fields?.code, error.metadata?.error_type].map(String).join(" ");
	if (REFUSED.test(whole)) return "refused";
	if (/must be verified|verify organization/i.test(whole)) return "unverified";
	if (status === 402 || /insufficient_quota|billing_hard_limit|budget.?(?:has been )?exceeded|credit|enable billing|billing.*(?:disabled|not active)/i.test(`${codes} ${error.message ?? ""}`)) return "credit";
	if (status === 404 || /model_not_found|invalid model name|(?:model|deployment)\b.{0,80}(?:does not exist|not found|deprecated|retired|no longer)/i.test(whole)) return "gone";
	// Google answers a key it doesn't know with 400.
	if (status === 401 || /API_KEY_INVALID|API key not valid/i.test(whole)) return "key";
	// A key without billing has none of these at all, where a real limit is one that comes back.
	if (status === 429) return /limit: 0\b/.test(whole) ? "credit" : "busy";
	return status === 408 || status === 504 ? "late" : status === 503 || status === 529 ? "busy" : "failed";
}

const spent = (tokens: { text: number; image: number; thought: number; drawn: number }, prices: TokenPrices | undefined): CallUsage => {
	const cost = prices ? (tokens.text * prices.text + tokens.image * prices.image + tokens.thought * prices.thought + tokens.drawn * prices.drawn) / 1_000_000 : 0;
	const input = tokens.text + tokens.image, output = tokens.thought + tokens.drawn;
	return { input, output, totalTokens: input + output, cost };
};

/** What a gateway says it charged. */
const toldCost = (headers: Headers): number | null => {
	const told = Number(headers.get("x-litellm-response-cost") ?? Number.NaN);
	return Number.isFinite(told) && told > 0 ? told : null;
};

const dataOf = (picture: PictureToSend): string => picture.bytes.toString("base64");

export async function askMaker(maker: PictureMaker, key: string, wish: PictureWish, pictures: readonly PictureToSend[], ratio: number, stopped?: AbortSignal): Promise<Made> {
	const signal = AbortSignal.any([AbortSignal.timeout(LONGEST_MS), ...(stopped ? [stopped] : [])]);
	const model = wish.large && maker.finest ? maker.finest : maker.model;
	const json = { "content-type": "application/json" }, bearer = { authorization: `Bearer ${key}` };
	// Cut off, it was asked for all the same, and is most likely charged.
	const ahead = priceAhead(maker, wish);
	const cut: CallUsage | undefined = ahead === null ? undefined : { cost: ahead, estimated: true };
	let answer: Answer;
	try {
		if (maker.speaks === "google") {
			const parts = [...pictures.map((picture) => ({ inline_data: { mime_type: picture.mimeType, data: dataOf(picture) } })), { text: wish.prompt }];
			answer = await send(`${maker.baseUrl}/models/${model}:generateContent`, { headers: { ...json, "x-goog-api-key": key }, body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: namedRatio(ratio), imageSize: wish.large ? "2K" : "1K" } } }) }, signal);
		} else if (maker.speaks === "openrouter") {
			const input_references = pictures.map((picture) => ({ type: "image_url", image_url: { url: `data:${picture.mimeType};base64,${dataOf(picture)}` } }));
			answer = await send(`${maker.baseUrl}/images`, { headers: { ...json, ...bearer }, body: JSON.stringify({ model, prompt: wish.prompt, aspect_ratio: namedRatio(ratio), resolution: wish.large ? "2K" : "1K", ...(input_references.length > 0 ? { input_references } : {}) }) }, signal);
		} else {
			// What a gateway's model takes beside the words differs, so it gets only what it is known to take.
			const own = maker.finest !== undefined;
			const asked = { model, prompt: wish.prompt, n: "1", size: own ? sizeFor(ratio, wish.large) : knownSize(ratio), ...(maker.graded ? { quality: wish.large ? "high" : "medium" } : {}) };
			if (pictures.length === 0) answer = await send(`${maker.baseUrl}/images/generations`, { headers: { ...json, ...bearer }, body: JSON.stringify({ ...asked, n: 1 }) }, signal);
			else {
				const form = new FormData();
				for (const [name, value] of Object.entries(asked)) form.append(name, value);
				for (const picture of pictures) form.append(own && pictures.length > 1 ? "image[]" : "image", new Blob([new Uint8Array(picture.bytes)], { type: picture.mimeType }), picture.mimeType === "image/png" ? "picture.png" : "picture.jpg");
				answer = await send(`${maker.baseUrl}/images/edits`, { headers: bearer, body: form }, signal);
			}
		}
	} catch (error) {
		if (stopped?.aborted) throw new PictureNotMade("late", cut ? { usage: cut } : {});
		if (signal.aborted) throw new PictureNotMade("late", cut ? { usage: cut } : {});
		const said = String((error as Error)?.message ?? "").slice(0, SAID_MOST);
		throw neverSent(error) ? new PictureNotMade("down", { said }) : new PictureNotMade("cut", { said, ...(cut ? { usage: cut } : {}) });
	}
	const { body } = answer;
	const said = (): string | undefined => {
		const message = isObject(body.error) ? body.error.message : typeof body.error === "string" ? body.error : undefined;
		return typeof message === "string" && message.trim() ? withoutKey(message.replace(/\s+/g, " ").trim(), key, "…").slice(0, SAID_MOST) : undefined;
	};
	if (!answer.ok) {
		const words = said(), why = whyRefused(answer.status, body);
		throw new PictureNotMade(why, { ...(words ? { said: words } : {}), ...(why === "late" && cut ? { usage: cut } : {}) });
	}

	if (maker.speaks === "google") {
		const { usageMetadata: used = {}, candidates, promptFeedback } = body;
		const [candidate] = Array.isArray(candidates) ? candidates : [];
		const drawn = (Array.isArray(used.candidatesTokensDetails) ? used.candidatesTokensDetails : []).filter((part: any) => part?.modality === "IMAGE").reduce((sum: number, part: any) => sum + count(part.tokenCount), 0);
		const usage = spent({ text: count(used.promptTokenCount), image: 0, thought: count(used.thoughtsTokenCount) + Math.max(0, count(used.candidatesTokenCount) - drawn), drawn }, maker.prices);
		const part = (Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []).find((each: any) => !each?.thought && typeof (each?.inlineData ?? each?.inline_data)?.data === "string");
		if (!part) {
			const reason = String(promptFeedback?.blockReason ?? candidate?.finishReason ?? "");
			throw new PictureNotMade(/SAFETY|PROHIBITED|BLOCK|RECITATION|SPII/i.test(reason) ? "refused" : "empty", { usage });
		}
		// Counted without saying how much of it was the picture, the words' price would be far too low.
		return finished((part.inlineData ?? part.inline_data).data, model, drawn > 0 ? usage : cut ?? usage);
	}

	const [picture] = Array.isArray(body.data) ? body.data : [];
	const used = isObject(body.usage) ? body.usage : {};
	const told = maker.speaks === "openrouter" ? count(used.cost) || null : toldCost(answer.headers);
	const input = count(used.input_tokens) || count(used.prompt_tokens), output = count(used.output_tokens) || count(used.completion_tokens);
	const image = Math.min(input, count(used.input_tokens_details?.image_tokens));
	const byTokens = spent({ text: input - image, image, thought: 0, drawn: output }, maker.prices);
	const usage: CallUsage = told !== null ? { ...byTokens, cost: told, told: true } : maker.prices && output > 0 ? byTokens : cut ? { ...byTokens, ...cut }
		// Nothing told and no price known: the words stand for it, so that Usage names it as one without a price and never leaves it out.
		: input + output > 0 ? byTokens : { ...spent({ text: Math.ceil(wish.prompt.length / 4), image: 0, thought: 0, drawn: 0 }, undefined), estimated: true };
	// A link isn't followed: it may point anywhere.
	if (typeof picture?.b64_json !== "string") throw new PictureNotMade(/^https?:/i.test(String(picture?.url ?? "")) ? "link" : "empty", { usage });
	return finished(picture.b64_json, model, usage);
}

function finished(base64: string, model: string, usage: CallUsage): Made {
	const bytes = Buffer.from(base64, "base64"), extension = pictureKind(bytes);
	if (!extension) throw new PictureNotMade("empty", { usage });
	return { bytes, extension, model, usage };
}
