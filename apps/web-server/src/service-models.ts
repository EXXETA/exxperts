/**
 * Which AIs a key can use, asked of its own service: once after the start, once
 * a day, after the key changes, and as the list to tick them from opens. The
 * app's own list knows only what was out when this version was made. The last
 * answer is kept, so a service that doesn't answer takes nothing away.
 *
 * Only the key goes out, to the address its models are asked at anyway. Not on
 * a shared server, where the admin's list says what may cost money.
 */
import { readServiceModels } from "@exxeta/exxperts-ai";
import { ANTHROPIC_API_KEY_PROVIDER, AuthStorage, keepServiceModels, serviceModelsOf } from "@exxeta/exxperts-runtime";
import { readCappedText } from "./openai-compatible-gateway-detect.js";
import { OPENROUTER_PROVIDER } from "./openrouter-connect.js";
import { askWithKey, keyCanBeSent } from "./provider-auth.js";
import { isSharedServer } from "./server-hooks.js";
import { logProviderCallFailed } from "./usage-recording.js";

/** OpenRouter's list as this account's own settings leave it; Anthropic's holds what the key may use. */
const LISTS: Record<string, string> = {
	[OPENROUTER_PROVIDER]: "/v1/models/user",
	[ANTHROPIC_API_KEY_PROVIDER]: "/v1/models?limit=1000",
};
const MOST_PAGES = 5;
const ASK_AGAIN_AFTER_MS = 24 * 60 * 60_000;
const TRY_AGAIN_AFTER_MS = 10 * 60_000;
const ANSWER_WITHIN_MS = 20_000;
/** The person is waiting for the list: after this it opens with what is known. */
const WINDOW_WAITS_MS = 3_000;

type Asking = { answer: Promise<void>; at: number };
const asking = new Map<string, Asking>();
/** Whose key changed since its service last answered: what is kept was said about another one. */
const changed = new Set<string>();

const isOld = (provider: string): boolean => changed.has(provider) || Math.abs(Date.now() - (serviceModelsOf(provider)?.at ?? 0)) > ASK_AGAIN_AFTER_MS;

async function keyOf(provider: string): Promise<string | undefined> {
	const storage = AuthStorage.create();
	const saved = storage.get(provider);
	const stored = saved?.type === "api_key" ? saved.key : undefined;
	// A key that a command fetches may ask the person for a password: that is for their own messages, not for a look of ours.
	if (stored?.startsWith("!")) return undefined;
	const key = await storage.getApiKey(provider);
	return keyCanBeSent(provider, key, stored) ? key : undefined;
}

async function readList(provider: string, key: string): Promise<unknown[]> {
	const models: unknown[] = [];
	let after = "";
	for (let page = 0; page < MOST_PAGES; page++) {
		const response = await askWithKey(provider, key, `${LISTS[provider]}${after && `&after_id=${encodeURIComponent(after)}`}`, ANSWER_WITHIN_MS);
		if (!response) return models;
		if (!response.ok) throw new Error(`${response.status} ${(await readCappedText(response)).slice(0, 2000)}`);
		const answer = JSON.parse(await readCappedText(response)) as { data?: unknown; has_more?: unknown; last_id?: unknown } | null;
		if (Array.isArray(answer?.data)) models.push(...answer.data);
		if (answer?.has_more !== true) return models;
		if (typeof answer.last_id !== "string" || answer.last_id === after) break;
		after = answer.last_id;
	}
	// Half a list would take away the models of the other half.
	throw new Error("the list has no end");
}

async function ask(provider: string, stillAsked: () => boolean): Promise<void> {
	const key = await keyOf(provider);
	if (!key) return;
	const list = readServiceModels(provider, await readList(provider, key));
	if (!list) throw new Error("the service's answer names no known model");
	if (!stillAsked()) return;
	changed.delete(provider);
	keepServiceModels(provider, list);
}

/** Asks where the last answer is a day old, and at most every ten minutes where none comes. Never fails: what was known stays. */
function askWhenOld(provider: string): Promise<void> {
	if (!LISTS[provider] || isSharedServer() || !isOld(provider)) return Promise.resolve();
	const before = asking.get(provider);
	if (before && Math.abs(Date.now() - before.at) < TRY_AGAIN_AFTER_MS) return before.answer;
	const mine: Asking = { at: Date.now(), answer: Promise.resolve() };
	asking.set(provider, mine);
	mine.answer = ask(provider, () => asking.get(provider) === mine).catch((error) => logProviderCallFailed({ callKind: "model-list", provider }, error));
	return mine.answer;
}

/** For the list to tick models from: what the service offers now, or after a moment what is known. */
export async function freshServiceModels(provider: string): Promise<void> {
	let late: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([askWhenOld(provider), new Promise<void>((done) => { late = setTimeout(done, WINDOW_WAITS_MS); })]);
	clearTimeout(late);
}

/** A key was saved or replaced: another account may be offered something else. The list before holds until its service has answered. */
export function askServiceModelsAnew(provider: string): void {
	if (!LISTS[provider]) return;
	asking.delete(provider);
	changed.add(provider);
	void askWhenOld(provider);
}

/** The key is gone, and with it what its service said. */
export function forgetServiceModels(provider: string): void {
	if (!LISTS[provider]) return;
	asking.delete(provider);
	changed.delete(provider);
	keepServiceModels(provider, undefined);
}

/** The clock: shortly after the start, then every hour, for a computer that sleeps through a day. Each service is asked once a day. */
export function startServiceModelLooks({ firstAfterMs = 8_000, everyMs = 60 * 60_000 } = {}): { stop(): void } {
	const look = () => { for (const provider of Object.keys(LISTS)) void askWhenOld(provider); };
	const first = setTimeout(look, firstAfterMs);
	const each = setInterval(look, everyMs);
	first.unref();
	each.unref();
	return { stop: () => { clearTimeout(first); clearInterval(each); } };
}
