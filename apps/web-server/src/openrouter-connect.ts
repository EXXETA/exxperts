/**
 * Connecting OpenRouter without copying a key: its own page asks the person,
 * makes a key for this app and hands it back to this computer. It is the way
 * OpenRouter offers every app and needs no registration, and an account there
 * can use the free models without a card.
 */
import { randomUUID } from "node:crypto";
import { generatePKCE, openLoopback } from "@exxeta/exxperts-ai/oauth";

export const OPENROUTER_PROVIDER = "openrouter";
const PAGE = "https://openrouter.ai/auth";
const KEYS = "https://openrouter.ai/api/v1/auth/keys";
const EXCHANGE_TIMEOUT_MS = 20_000;
export const OPENROUTER_NOT_CONNECTED = "OpenRouter didn't connect. Try again.";

/** Opens the way back and gives the page to open. `key` rejects when the person says no, and when `signal` stops it. */
export async function openRouterSignIn(signal: AbortSignal): Promise<{ url: string; key: Promise<string> }> {
	const { verifier, challenge } = await generatePKCE();
	const state = randomUUID();
	const back = await openLoopback({ host: "localhost", path: "/openrouter", state, service: "OpenRouter", noLacksState: true, signal });
	const url = new URL(PAGE);
	url.search = new URLSearchParams({ callback_url: back.redirectUri, code_challenge: challenge, code_challenge_method: "S256", state, key_label: "exxperts" }).toString();
	const key = (async () => {
		try {
			const code = (await back.answer).get("code");
			const response = await fetch(KEYS, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
				signal: AbortSignal.any([signal, AbortSignal.timeout(EXCHANGE_TIMEOUT_MS)]),
			}).catch(() => null);
			const made = response?.ok ? ((await response.json().catch(() => null)) as { key?: unknown } | null)?.key : null;
			// A saved key may also name a command to run or a variable to read, so only a key of OpenRouter's own shape is taken from an answer.
			// Its own words may quote the code, so they are not shown.
			if (typeof made !== "string" || !/^sk-or-[\w-]+$/.test(made)) throw new Error(OPENROUTER_NOT_CONNECTED);
			return made;
		} finally {
			back.close();
		}
	})();
	return { url: url.toString(), key };
}
