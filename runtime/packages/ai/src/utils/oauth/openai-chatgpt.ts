/**
 * Sign in with ChatGPT for apps on a person's own computer, OpenAI's official
 * way to use a ChatGPT plan in another app: no registration and no secret. Each
 * sign-in is given a client id of its own, and its token goes to
 * api.openai.com, never to ChatGPT's own backend.
 * https://developers.openai.com/siwc/token-sharing-open-source
 *
 * Follows Pi's openai-chatgpt.ts (MIT, see NOTICE), with this app's loopback page.
 *
 * NOTE: This module uses Node.js http and is only intended for CLI and server use.
 */
import { isPlainToken } from "../chatgpt-direct-key.js";
import { openLoopback, SignInDeclinedError } from "./loopback.js";
import { generatePKCE } from "./pkce.js";
import type { OAuthCredentials } from "./types.js";

const DYNAMIC_CLIENT_ID = "dynamic_agent_client";
const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const RESOURCE = "https://api.openai.com/v1";
/** The port OpenAI's own example registers. Another one is taken when a program such as Codex holds it. */
const USUAL_PORT = 1455;
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
/** Renewed this long before it ends, so no call starts with a token about to. */
const EXPIRY_MARGIN_MS = 3 * 60_000;
const TOKEN_TIMEOUT_MS = 20_000;

export const CHATGPT_NOT_CONNECTED = "ChatGPT didn't connect. Try again.";
export const CHATGPT_PLAN_NOT_SHARED = "ChatGPT signed you in, but didn't allow exxperts to use your plan. Try again, and allow plan usage on its page.";

/** A sign-in made this way, told from an earlier one by the client id OpenAI gave it. */
export function isChatGPTDirect(credentials: { [key: string]: unknown } | undefined): boolean {
	return typeof credentials?.clientId === "string" && credentials.clientId !== "";
}

type Tokens = { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; id_token?: unknown; scope?: unknown };

async function askForTokens(body: Record<string, string>, signal?: AbortSignal): Promise<Tokens> {
	const timeout = AbortSignal.timeout(TOKEN_TIMEOUT_MS);
	const response = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(body),
		redirect: "error",
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	if (!response.ok) {
		// Only the short code: the rest may repeat what was sent.
		const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
		const named = typeof answer?.error === "string" ? answer.error : (answer?.error as { code?: unknown } | undefined)?.code;
		throw new Error(`OpenAI refused the ChatGPT sign-in (${response.status}${typeof named === "string" && /^[\w.-]{1,60}$/.test(named) ? ` ${named}` : ""})`);
	}
	const tokens: unknown = await response.json().catch(() => null);
	return tokens && typeof tokens === "object" ? (tokens as Tokens) : {};
}

/** `before` is the sign-in being renewed: what the answer leaves out stays as it was. */
function credentialsOf(tokens: Tokens, clientId: string, before?: OAuthCredentials): OAuthCredentials {
	const { access_token: access, refresh_token: refresh = before?.refresh, expires_in: seconds, scope } = tokens;
	if (!isPlainToken(access) || !isPlainToken(refresh) || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) throw new Error(CHATGPT_NOT_CONNECTED);
	// Left out, the scope is the one asked for (RFC 6749, 5.1).
	const scopes = typeof scope === "string" ? scope.split(/\s+/).filter(Boolean) : ((before?.scopes as string[] | undefined) ?? SCOPE.split(" "));
	if (!scopes.includes(PLAN_SCOPE)) throw new Error(CHATGPT_PLAN_NOT_SHARED);
	return { access, refresh, expires: Date.now() + seconds * 1000 - EXPIRY_MARGIN_MS, clientId, scopes };
}

/**
 * Whether the identity that came along was made for this very sign-in. It
 * arrives from OpenAI itself over TLS, and nothing in it is used or kept, so its
 * signature is not checked.
 */
function belongsHere(idToken: unknown, clientId: string, nonce: string): boolean {
	try {
		const claims = JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8")) as { aud?: unknown; nonce?: unknown; exp?: unknown };
		return (Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(clientId) && claims.nonce === nonce && typeof claims.exp === "number" && claims.exp * 1000 > Date.now() - 5 * 60_000;
	} catch {
		return false;
	}
}

/**
 * Opens the way back and gives the page to open. `hostId` is this
 * installation's own UUID, the same at every sign-in. `credentials` rejects when
 * the person says no, and when `signal` stops it.
 */
export async function signInWithChatGPT(options: { appName: string; hostId: string; signal: AbortSignal }): Promise<{ url: string; credentials: Promise<OAuthCredentials> }> {
	const { verifier, challenge } = await generatePKCE();
	const state = crypto.randomUUID(), nonce = crypto.randomUUID();
	const back = await openLoopback({ host: "127.0.0.1", path: "/auth/callback", port: USUAL_PORT, state, service: "ChatGPT", signal: options.signal });
	const url = new URL(AUTHORIZE_URL);
	url.search = new URLSearchParams({
		client_id: DYNAMIC_CLIENT_ID,
		agent_name_hint: options.appName,
		ext_agent_host_id: `urn:uuid:${options.hostId}`,
		response_type: "code",
		redirect_uri: back.redirectUri,
		resource: RESOURCE,
		scope: SCOPE,
		state,
		nonce,
		code_challenge: challenge,
		code_challenge_method: "S256",
	}).toString();
	const credentials = (async () => {
		try {
			const answer = await back.answer;
			const clientId = answer.get("client_id")?.trim() ?? "";
			// The id every sign-in begins with is no id to go on with.
			if (!clientId || clientId === DYNAMIC_CLIENT_ID) throw new Error(CHATGPT_NOT_CONNECTED);
			const tokens = await askForTokens({ grant_type: "authorization_code", client_id: clientId, code: answer.get("code") ?? "", code_verifier: verifier, redirect_uri: back.redirectUri, resource: RESOURCE }, options.signal);
			if (!belongsHere(tokens.id_token, clientId, nonce)) throw new Error(CHATGPT_NOT_CONNECTED);
			return credentialsOf(tokens, clientId);
		} catch (error) {
			if (options.signal.aborted || error instanceof SignInDeclinedError || (error instanceof Error && error.message === CHATGPT_PLAN_NOT_SHARED)) throw error;
			throw new Error(CHATGPT_NOT_CONNECTED, { cause: error });
		} finally {
			back.close();
		}
	})();
	return { url: url.toString(), credentials };
}

/** The refresh token usually changes with every use, so the answer is saved before anything else asks. */
export async function refreshChatGPTDirect(credentials: OAuthCredentials): Promise<OAuthCredentials> {
	const clientId = String(credentials.clientId);
	return credentialsOf(await askForTokens({ grant_type: "refresh_token", client_id: clientId, refresh_token: credentials.refresh, resource: RESOURCE }), clientId, credentials);
}
