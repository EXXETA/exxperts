/**
 * The HTTP status and the provider's own error type of a failed call, read
 * from the error its client threw. A failed message carries them beside its
 * words, so a reader can tell what happened even when the words name nothing
 * it knows.
 *
 * Each client keeps them in its own place: the Anthropic and OpenAI clients
 * as `status` with the body under `error`, Google's as `status` with the body
 * as its message, Mistral's as `statusCode` with the body as text, the AWS
 * client under `$metadata` with the type as the error's name. A fetch-based
 * provider throws an error shaped like the OpenAI client's.
 */
export interface ProviderErrorFields {
	errorStatus?: number;
	errorType?: string;
	/** How long the provider asks to wait before the next request, from its headers. */
	errorRetryAfterMs?: number;
}

/** A type or code as a provider writes it ("rate_limit_error", "ThrottlingException"); never a sentence. */
const ERROR_TYPE = /^[A-Za-z][\w.-]{0,63}$/;

function errorTypeOf(value: unknown): string | undefined {
	// A Python gateway writes an empty type as "None".
	return typeof value === "string" && ERROR_TYPE.test(value) && !/^(?:none|null|undefined)$/i.test(value) ? value : undefined;
}

function statusOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isInteger(value) && value >= 400 && value <= 599 ? value : undefined;
}

function parsed(text: unknown): unknown {
	if (typeof text !== "string" || !text.trim().startsWith("{")) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** The type in a body: Anthropic's `{error: {type}}`, OpenAI's `{code, type}` (the code is the finer one), Google's `{error: {status}}`. */
function bodyType(body: unknown): string | undefined {
	if (!body || typeof body !== "object") return undefined;
	const record = body as Record<string, unknown>;
	const inner = record.error && typeof record.error === "object" ? (record.error as Record<string, unknown>) : undefined;
	if (inner) return errorTypeOf(inner.type) ?? errorTypeOf(inner.code) ?? errorTypeOf(inner.status);
	return errorTypeOf(record.code) ?? (record.type === "error" ? undefined : errorTypeOf(record.type));
}

/** An account that has used up what it may ask for: Anthropic's words, which name no wait and no per-minute figure. Asked again within the minute it is refused again. */
const ACCOUNT_LIMIT = /\bexceed your (?:account|plan|subscription)['’]?s? (?:rate|usage) limit\b(?!\s+of\s+\d)/i;

/** Whether a refusal says that the account's own limit is reached, and not that the provider is busy or a minute is full. */
export function accountLimitReached(words: string): boolean {
	return ACCOUNT_LIMIT.test(words);
}

/** The wait a server asks for, read as the model libraries read it (`retryRequest` in their clients); NaN when it asks for none. */
export function askedDelayMs(headers: Headers): number {
	const milliseconds = Number.parseFloat(headers.get("retry-after-ms") ?? "");
	if (milliseconds) return milliseconds;
	const retryAfter = headers.get("retry-after") ?? "";
	const seconds = Number.parseFloat(retryAfter);
	return Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
}

/** A wait above this is worth naming: the person can do something else meanwhile. */
const LONG_WAIT_MS = 60_000;

/**
 * A failed call's words, with the wait its headers ask for where that is long and the words don't name one ("Try again
 * in ~95 min."), so whoever reads them knows when the limit ends.
 */
export function failedCallWords(error: unknown): string {
	const words = error instanceof Error ? error.message : JSON.stringify(error);
	const wait = providerErrorFields(error).errorRetryAfterMs;
	if (wait === undefined || wait <= LONG_WAIT_MS || /\b(?:try again|retry) (?:in|after)\b/i.test(words)) return words;
	return `${words}${/[.!?]$/.test(words) ? "" : "."} Try again in ~${Math.ceil(wait / 60_000)} min.`;
}

/** The type of a call that was given up because nothing came for minutes, before its answer began or in the middle of it. */
export const SENT_NOTHING = "sent_nothing";
const SILENCE_CODES: ReadonlySet<unknown> = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** Whether a request ended because the other side said nothing for minutes. Node's fetch keeps that in the error's cause, the libraries put theirs around it. */
export function endedInSilence(error: unknown): boolean {
	for (let each = error, depth = 0; each && typeof each === "object" && depth < 5; each = (each as { cause?: unknown }).cause, depth++) {
		if (SILENCE_CODES.has((each as { code?: unknown }).code)) return true;
	}
	return false;
}

export function providerErrorFields(error: unknown): ProviderErrorFields {
	if (!error || typeof error !== "object") return {};
	if (endedInSilence(error)) return { errorType: SENT_NOTHING };
	const thrown = error as Record<string, unknown>;
	const metadata = thrown.$metadata && typeof thrown.$metadata === "object" ? (thrown.$metadata as Record<string, unknown>) : undefined;
	const errorStatus = statusOf(thrown.status) ?? statusOf(thrown.statusCode) ?? statusOf(metadata?.httpStatusCode);
	const errorType = metadata
		? errorTypeOf(thrown.name)
		: (bodyType(thrown.error) ?? bodyType(parsed(thrown.body)) ?? bodyType(parsed(thrown.message)));
	const asked = errorStatus !== undefined && thrown.headers instanceof Headers ? askedDelayMs(thrown.headers) : Number.NaN;
	return { ...(errorStatus !== undefined ? { errorStatus } : {}), ...(errorType ? { errorType } : {}), ...(asked > 0 ? { errorRetryAfterMs: Math.round(asked) } : {}) };
}
