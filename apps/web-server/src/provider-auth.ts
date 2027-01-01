/**
 * In-app provider sign-in: drives the runtime OAuth flows (the same ones the
 * CLI /login runs) from the web UI, and Claude Code's own sign-in for a Claude plan. One login may be in flight at a time; the
 * start call returns the browser URL, the login completes through the
 * provider's local callback server, and credentials land in the shared local
 * auth store. The UI polls /api/auth/login/status plus the profile status
 * until the provider reports configured.
 */
import { ANTHROPIC_API_KEY_PROVIDER, AuthStorage, AuthStorageNotSavedError, isApiKeyLoginProvider, ModelRegistry } from "@exxeta/exxperts-runtime";
import { normalizeDomain } from "@exxeta/exxperts-ai/oauth";
import { anthropicKeyNeedsWorkspace } from "./model-not-offered.js";
import { CLAUDE_CODE_COMING, CLAUDE_CODE_PAGE_OPEN, CLAUDE_PLAN_PROVIDER, claudeCodeConnection, claudeCodeSignIn, type ClaudeCodeFetching, type ClaudeCodeSetup, fetchClaudeCode, fetchingFor } from "./claude-code-connect.js";
import { CHATGPT_PROVIDER, chatGPTSignIn } from "./chatgpt-connect.js";
import { copilotSignIn, type CopilotStep, leaveCopilot } from "./copilot-connect.js";
import { COPILOT_NOT_FETCHED, COPILOT_NOT_FOR_THIS_COMPUTER, COPILOT_NOT_KEPT, COPILOT_NOT_SIGNED_IN, COPILOT_NOT_STARTED } from "@exxeta/exxperts-ai/copilot-program";
import { OPENROUTER_PROVIDER, openRouterSignIn } from "./openrouter-connect.js";
import { isSharedServer } from "./server-hooks.js";

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
/** For a program of a few hundred megabytes over a slow connection. */
const FETCH_TIMEOUT_MS = 20 * 60 * 1000;
const URL_WAIT_TIMEOUT_MS = 15 * 1000;

export class ProviderAuthError extends Error {
	statusCode: number;
	constructor(message: string, statusCode = 400) {
		super(message);
		this.statusCode = statusCode;
	}
}

/** Why auth.json's change was not saved, for the operator's line; never the failure's own message, which may quote the file. */
export type AuthFileNotSavedKind = "not-json" | "not-readable" | "value-does-not-open" | "not-written";

/** A sign-in change refused because auth.json cannot be read or written: the person's sentence, and why for the operator's line. */
export class AuthFileNotSavedError extends ProviderAuthError {
	readonly kind: AuthFileNotSavedKind;
	constructor(notSaved: AuthStorageNotSavedError) {
		super(AUTH_FILE_NOT_SAVED, 503);
		const cause = notSaved.cause;
		this.kind =
			notSaved.stage === "write"
				? "not-written"
				: cause instanceof SyntaxError
					? "not-json"
					: typeof (cause as NodeJS.ErrnoException | undefined)?.code === "string"
						? "not-readable"
						: "value-does-not-open";
	}
}

/** The operator's line for a change refused with AuthFileNotSavedError, as pino's fields and message: why, never the failure's own message, which may quote the file. */
export function authFileNotSavedLine(provider: string, error: unknown): [{ code: string; provider: string; kind: AuthFileNotSavedKind }, string] | null {
	return error instanceof AuthFileNotSavedError ? [{ code: AUTH_FILE_UNREADABLE_CODE, provider, kind: error.kind }, "auth.json cannot be read or written, so the change was refused"] : null;
}

/** One change of the stored credentials, refused with AuthFileNotSavedError when auth.json cannot be read or written. */
export function changeCredentials(change: (storage: AuthStorage) => void, storage: AuthStorage = AuthStorage.create()): void {
	try {
		change(storage);
	} catch (error) {
		if (error instanceof AuthStorageNotSavedError) throw new AuthFileNotSavedError(error);
		throw error;
	}
}

type PendingLogin = {
	provider: string;
	/** Copilot's company GitHub, null for github.com and for every other provider. */
	companyDomain: string | null;
	url: string | null;
	/** Copilot through GitHub's own program: how far it is, and what answers its question about a plain file. */
	copilot?: CopilotStep;
	answerKeepInFile?: (yes: boolean) => void;
	/** Claude Code itself is on its way, before its sign-in. */
	fetching?: ClaudeCodeFetching;
	/** It ended with something for the person to press, in place of an error. */
	setup?: ClaudeCodeSetup;
	/** Begun by startOnPage or startCopilot, and not by the runtime's own sign-in for the same provider. */
	onPage?: true;
	instructions: string | null;
	abort: AbortController;
	timeout: ReturnType<typeof setTimeout>;
	error: string | null;
	done: boolean;
};

let pending: PendingLogin | null = null;

/**
 * GitHub Copilot can sign in at a company's own GitHub (an address like
 * yourcompany.ghe.com) instead of github.com: the runtime asks for it with an
 * optional prompt, which the address answers. The words below are the page's
 * lines for that sign-in's failures; github.com keeps the runtime's own.
 */
export const COPILOT_PROVIDER_ID = "github-copilot";
const GITHUB_COM_HOSTS = new Set(["github.com", "www.github.com"]);
export const COMPANY_ADDRESS_REFUSED = "This isn't a web address. Type it like yourcompany.ghe.com, or leave it empty for github.com.";
/** GitHub hosts every company with Copilot and an address of its own there. Any other place could be somebody's copy of GitHub's page. */
export const COPILOT_NEEDS_GITHUB = "GitHub's Copilot program signs in at github.com or an address ending in .ghe.com.";
/** Why a sign-in at a company's GitHub failed, as far as the runtime's error tells. */
type CompanySignInFailure = "not-started" | "refused" | "unfinished";
export const COMPANY_SIGN_IN_FAILED: Record<CompanySignInFailure, (address: string) => string> = {
	"not-started": (address) => `Can't start a GitHub sign-in at ${address}. Check the address, then try again.`,
	refused: (address) => `GitHub at ${address} turned this sign-in away. If your account there should have Copilot, ask your GitHub admin.`,
	unfinished: (address) => `Signing in at ${address} didn't finish. Try again.`,
};

/** The line under the Copilot model list when it shows only the account's own models. */
export const COPILOT_ACCOUNT_MODELS_NOTE = "Showing the models your Copilot account can use.";
/** The same line when GitHub didn't say which those are. */
export const COPILOT_ACCOUNT_MODELS_UNREAD_NOTE = "GitHub didn't say which models your account has, so some of these may not answer.";

/**
 * Before the runtime hands back the code page, nothing tells a wrong address
 * from one whose GitHub turns this sign-in away: nothing answered there, or not
 * as GitHub does, so the person checks the address. After it, an HTTP refusal
 * (the runtime's HTTP errors start with the status) comes from that GitHub,
 * either while the person signs in or from the Copilot token request once they
 * have; nothing tells the two apart, and the second, an account without
 * Copilot there, is its admin's to fix. Anything else is a sign-in that did not
 * finish (declined on GitHub's page, the code expired, the network).
 */
function companySignInFailure(error: unknown, codeShown: boolean): CompanySignInFailure {
	if (!codeShown) return "not-started";
	const status = /^(\d{3}) /.exec(error instanceof Error ? error.message : "")?.[1];
	return status === "401" || status === "403" || status === "404" ? "refused" : "unfinished";
}

/** The company address a Copilot sign-in asks at, or null for github.com; other providers take none. */
function companyGitHubDomain(providerId: string, companyAddress: string | undefined): string | null {
	if (providerId !== COPILOT_PROVIDER_ID || !companyAddress?.trim()) return null;
	const domain = normalizeDomain(companyAddress);
	if (!domain) throw new ProviderAuthError(COMPANY_ADDRESS_REFUSED, 400);
	// github.com typed out is the empty field: as a company domain the runtime would store it and use another API address for it.
	return GITHUB_COM_HOSTS.has(domain) ? null : domain;
}

/** The providers a person signs in to with a plan. Claude's sign-in is Claude Code's, so the runtime's own list doesn't hold it. */
export function knownOAuthProviderIds(): string[] {
	return [CLAUDE_PLAN_PROVIDER, ...AuthStorage.inMemory().getOAuthProviders().map((provider) => provider.id)];
}

export function providerLoginState(): { pending: boolean; provider?: string; url?: string | null; instructions?: string | null; copilot?: CopilotStep; fetching?: ClaudeCodeFetching; setup?: ClaudeCodeSetup; error?: string | null } {
	if (!pending) return { pending: false };
	if (pending.done) return { pending: false, provider: pending.provider, error: pending.error, ...(pending.setup ? { setup: pending.setup } : {}) };
	return { pending: true, provider: pending.provider, url: pending.url, instructions: pending.instructions, ...(pending.copilot ? { copilot: pending.copilot } : {}), ...(pending.fetching ? { fetching: pending.fetching } : {}) };
}

/** A sign-in of this app's own making, begun: it ends by itself after the deadline. */
function openPending(provider: string, instructions: string | null): { entry: PendingLogin; abort: AbortController } {
	const abort = new AbortController();
	const entry: PendingLogin = {
		provider,
		companyDomain: null,
		url: null,
		instructions,
		abort,
		timeout: setTimeout(() => {
			abort.abort();
			if (!entry.done) {
				entry.done = true;
				if (provider === CLAUDE_PLAN_PROVIDER) entry.setup = { need: "sign-in" };
				else entry.error = "Sign-in timed out. Try again.";
			}
		}, LOGIN_TIMEOUT_MS),
		error: null,
		done: false,
	};
	pending = entry;
	return { entry, abort };
}

/** How a start went: a page to open, a page Claude Code opened itself (no url), nothing left to do, or something the person does first. */
export type ProviderLoginStart = { url: string | null; copilot?: CopilotStep; instructions?: string | null; connected?: true; setup?: ClaudeCodeSetup; fetching?: ClaudeCodeFetching };

/**
 * Connects a Claude plan. With Claude Code signed in, that is one step and no
 * page opens. Signed out, it opens its own page, and this waits as for any
 * other sign-in. Missing or too old, it is fetched first when the person's
 * press said so (`fetch`), and the sign-in follows by itself.
 */
export async function startClaudePlan(
	ask: { billedIsFine?: boolean; signInAgain?: boolean; fetch?: boolean },
	onSignedIn?: () => void,
	onNotSaved?: (error: AuthFileNotSavedError) => void,
): Promise<ProviderLoginStart> {
	// The plan is one person's, and so is the computer their Claude Code is on.
	if (isSharedServer()) throw new ProviderAuthError(`Unknown OAuth provider: ${CLAUDE_PLAN_PROVIDER}`, 400);
	if (pending && !pending.done) {
		if (pending.provider === CLAUDE_PLAN_PROVIDER) return { url: null, instructions: pending.instructions, ...(pending.fetching ? { fetching: pending.fetching } : {}) };
		throw new ProviderAuthError("Another sign-in is already in progress. Cancel it first.", 409);
	}
	const now = await claudeCodeConnection(ask.billedIsFine === true);
	const fetching = ask.fetch && "setup" in now ? fetchingFor(now.setup) : undefined;
	if ("setup" in now && !fetching && !(ask.signInAgain && now.setup.need === "billed")) return { url: null, setup: now.setup };
	if ("connected" in now && !ask.signInAgain) {
		changeCredentials((storage) => storage.set(CLAUDE_PLAN_PROVIDER, now.connected));
		onSignedIn?.();
		return { url: null, connected: true };
	}
	if (pending && !pending.done) throw new ProviderAuthError("Another sign-in is already in progress. Cancel it first.", 409);

	const { entry, abort } = openPending(CLAUDE_PLAN_PROVIDER, fetching ? CLAUDE_CODE_COMING : CLAUDE_CODE_PAGE_OPEN);
	const signIn = async () => {
		if (!fetching) return claudeCodeSignIn(abort.signal);
		entry.fetching = fetching;
		// The sign-in's deadline starts with its page. A download has its own.
		const waits = setInterval(() => entry.timeout.refresh(), 60_000);
		const fetched = await fetchClaudeCode(fetching, AbortSignal.any([abort.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])).finally(() => clearInterval(waits));
		if (entry.done || !("signedOut" in fetched)) return fetched;
		entry.fetching = undefined;
		entry.instructions = CLAUDE_CODE_PAGE_OPEN;
		entry.timeout.refresh();
		return claudeCodeSignIn(abort.signal);
	};
	void signIn()
		.then((after) => {
			if (entry.done || pending !== entry) return;
			if (!("connected" in after)) {
				entry.done = true;
				entry.setup = "setup" in after ? after.setup : { need: "sign-in" };
				return;
			}
			changeCredentials((storage) => storage.set(CLAUDE_PLAN_PROVIDER, after.connected));
			entry.done = true;
			onSignedIn?.();
		})
		.catch((error: unknown) => {
			if (entry.done) return;
			entry.done = true;
			if (error instanceof AuthFileNotSavedError) onNotSaved?.(error);
			entry.error = (error as Error).message;
		})
		.finally(() => clearTimeout(entry.timeout));
	return { url: null, instructions: entry.instructions, ...(fetching ? { fetching } : {}) };
}

/** A sign-in through a company's own page that comes back to this computer: `begin` opens the way back, `save` keeps what came. */
async function startOnPage<Answer>(
	provider: string,
	begin: (signal: AbortSignal) => Promise<{ url: string; answer: Promise<Answer> }>,
	save: (answer: Answer) => void,
	onSignedIn?: () => void,
	onNotSaved?: (error: AuthFileNotSavedError) => void,
): Promise<ProviderLoginStart> {
	if (isSharedServer()) throw new ProviderAuthError(`Unknown OAuth provider: ${provider}`, 400);
	if (pending && !pending.done) {
		if (pending.provider === provider && pending.onPage && pending.url) return { url: pending.url };
		if (pending.provider !== provider) throw new ProviderAuthError("Another sign-in is already in progress. Cancel it first.", 409);
		cancelProviderLogin();
	}
	const { entry, abort } = openPending(provider, null);
	entry.onPage = true;
	const end = (error: unknown) => {
		clearTimeout(entry.timeout);
		if (entry.done) return;
		entry.done = true;
		if (error instanceof AuthFileNotSavedError) onNotSaved?.(error);
		entry.error = (error as Error).message;
	};
	try {
		const signIn = await begin(abort.signal);
		entry.url = signIn.url;
		void signIn.answer.then((answer) => {
			clearTimeout(entry.timeout);
			if (entry.done || pending !== entry) return;
			save(answer);
			entry.done = true;
			onSignedIn?.();
		}).catch(end);
		return { url: signIn.url };
	} catch (error) {
		end(error);
		throw error;
	}
}

/**
 * Connects OpenRouter through its own page, which makes a key for this app. The
 * key is saved like a pasted one, and the person can delete it at OpenRouter.
 */
export function startOpenRouter(onSignedIn?: () => void, onNotSaved?: (error: AuthFileNotSavedError) => void): Promise<ProviderLoginStart> {
	return startOnPage(OPENROUTER_PROVIDER, async (signal) => {
		const { url, key } = await openRouterSignIn(signal);
		return { url, answer: key };
	}, (key) => saveProviderApiKey(OPENROUTER_PROVIDER, key), onSignedIn, onNotSaved);
}

/** Connects a ChatGPT plan through OpenAI's sign-in for apps. */
export function startChatGPT(onSignedIn?: () => void, onNotSaved?: (error: AuthFileNotSavedError) => void): Promise<ProviderLoginStart> {
	return startOnPage(CHATGPT_PROVIDER, async (signal) => {
		const { url, credentials } = await chatGPTSignIn(signal);
		return { url, answer: credentials };
	}, (credentials) => changeCredentials((storage) => storage.set(CHATGPT_PROVIDER, { type: "oauth", ...credentials })), onSignedIn, onNotSaved);
}

/** The lines written for a person. Anything else that ends the sign-in is the program's own wording and gets the plain one. */
const COPILOT_LINES = new Set([COPILOT_NOT_FETCHED, COPILOT_NOT_FOR_THIS_COMPUTER, COPILOT_NOT_KEPT, COPILOT_NOT_STARTED]);

/**
 * Connects a Copilot plan through GitHub's own program, which is fetched first
 * if it isn't here. It answers at once: the download and the sign-in go on, and
 * the login state says how far they are.
 */
export function startCopilot(companyAddress: string | undefined, onSignedIn?: () => void, onNotSaved?: (error: AuthFileNotSavedError) => void): ProviderLoginStart {
	if (isSharedServer()) throw new ProviderAuthError(`Unknown OAuth provider: ${COPILOT_PROVIDER_ID}`, 400);
	const companyDomain = companyGitHubDomain(COPILOT_PROVIDER_ID, companyAddress);
	if (companyDomain && !/^[a-z0-9-]+\.ghe\.com$/.test(companyDomain)) throw new ProviderAuthError(COPILOT_NEEDS_GITHUB, 400);
	if (pending && !pending.done) {
		if (pending.provider !== COPILOT_PROVIDER_ID) throw new ProviderAuthError("Another sign-in is already in progress. Cancel it first.", 409);
		if (pending.copilot && pending.companyDomain === companyDomain) return { url: null, copilot: pending.copilot };
		cancelProviderLogin();
	}
	const { entry, abort } = openPending(COPILOT_PROVIDER_ID, null);
	entry.onPage = true;
	entry.companyDomain = companyDomain;
	entry.copilot = { step: "starting" };
	void copilotSignIn(companyDomain, abort.signal, (step) => {
		entry.copilot = step;
		// The deadline is for what waits, not for a download that moves.
		if (!entry.done) entry.timeout.refresh();
	}, () => new Promise((resolve) => { entry.answerKeepInFile = resolve; }))
		.then(({ login }) => {
			if (entry.done || pending !== entry) return;
			changeCredentials((storage) => storage.set(COPILOT_PROVIDER_ID, { type: "copilot_program", login }));
			entry.done = true;
			onSignedIn?.();
		})
		.catch((error: unknown) => {
			if (entry.done) return;
			entry.done = true;
			if (error instanceof AuthFileNotSavedError) onNotSaved?.(error);
			entry.error = COPILOT_LINES.has((error as Error).message) || error instanceof AuthFileNotSavedError ? (error as Error).message : COPILOT_NOT_SIGNED_IN;
		})
		.finally(() => clearTimeout(entry.timeout));
	return { url: null, copilot: entry.copilot };
}

/** The person's answer to whether GitHub's program may keep the sign-in in a plain file. A no is the sign-in's Cancel. */
export function keepCopilotInFile(): ProviderLoginStart {
	if (!pending || pending.done || pending.copilot?.step !== "may-keep-in-file" || !pending.answerKeepInFile) throw new ProviderAuthError("This sign-in has ended. Start again.", 409);
	pending.copilot = { step: "starting" };
	pending.answerKeepInFile(true);
	return { url: null, copilot: pending.copilot };
}

/** `onSignedIn` runs once the new credentials are stored. `companyAddress` is Copilot's company GitHub, empty for github.com. */
export async function startProviderLogin(
	providerId: string,
	companyAddress: string | undefined,
	onSignedIn?: () => void,
	onNotSaved?: (error: AuthFileNotSavedError) => void,
): Promise<{ url: string; instructions?: string | null }> {
	// Every sign-in here is one person's plan, which a shared server never uses.
	if (isSharedServer() || providerId === CLAUDE_PLAN_PROVIDER || !knownOAuthProviderIds().includes(providerId)) {
		throw new ProviderAuthError(`Unknown OAuth provider: ${providerId}`, 400);
	}
	// Taken up from GitHub's own program, the earlier way asks at the same company.
	const companyDomain = companyGitHubDomain(providerId, companyAddress ?? (pending && !pending.done && pending.copilot ? pending.companyDomain ?? undefined : undefined));
	if (pending && !pending.done) {
		const sameProvider = pending.provider === providerId;
		// Re-requesting the same sign-in is a retry from the UI: hand back the URL.
		if (sameProvider && pending.companyDomain === companyDomain && pending.url && !pending.onPage) return { url: pending.url, instructions: pending.instructions };
		// Copilot at another address, and Copilot or ChatGPT the other way, are new sign-ins: the one in flight gives way.
		if (sameProvider && (pending.companyDomain !== companyDomain || pending.onPage)) cancelProviderLogin();
		else throw new ProviderAuthError("Another sign-in is already in progress. Cancel it first.", 409);
	}

	const abort = new AbortController();
	const entry: PendingLogin = {
		provider: providerId,
		companyDomain,
		url: null,
		instructions: null,
		abort,
		timeout: setTimeout(() => {
			// The runtime flow does not observe the abort signal; settle here.
			abort.abort();
			if (!entry.done) {
				entry.done = true;
				entry.error = "Sign-in timed out. Try again.";
			}
		}, LOGIN_TIMEOUT_MS),
		error: null,
		done: false,
	};
	pending = entry;

	let resolveUrl!: (url: string) => void;
	let rejectUrl!: (error: Error) => void;
	const urlReady = new Promise<string>((resolve, reject) => {
		resolveUrl = resolve;
		rejectUrl = reject;
	});
	// An address that takes the request and never answers would otherwise hold
	// this sign-in, and refuse every retry, until the login deadline.
	const urlTimeout = setTimeout(() => {
		if (!entry.done) {
			abort.abort();
			entry.done = true;
			entry.error = companyDomain ? COMPANY_SIGN_IN_FAILED["not-started"](companyDomain) : "The sign-in flow did not produce a login URL in time.";
			clearTimeout(entry.timeout);
		}
		rejectUrl(new Error(entry.error ?? "Sign-in was cancelled."));
	}, URL_WAIT_TIMEOUT_MS);

	// The flow signs in to a store of its own; only a sign-in still current when it
	// ends reaches the shared one. One cancelled, settled past a deadline or replaced
	// by another address ends unseen rather than overwriting what came after it.
	const signedIn = AuthStorage.inMemory();
	signedIn
		.login(providerId, {
			onAuth: (info) => {
				entry.url = info.url;
				// Device-code flows (GitHub Copilot) deliver a user code here that
				// the person must type on the provider's page — surface it.
				entry.instructions = info.instructions ?? null;
				resolveUrl(info.url);
			},
			// Optional prompts take their default, except Copilot's GitHub
			// Enterprise domain, which the company address answers; there is no
			// interactive input in the web flow, so a required prompt ends the
			// flow with the reason instead of hanging.
			onPrompt: async (prompt) => {
				if (prompt.allowEmpty) return companyDomain ?? "";
				throw new Error(`Sign-in needs input that is not available here (${prompt.message}).`);
			},
			// The flows race the callback server against this promise and tear
			// the server down when it rejects — the only cancellation hook they
			// honor (the abort signal itself is ignored, and Anthropic's
			// callback port is fixed, so an orphaned server blocks retries).
			onManualCodeInput: () =>
				new Promise<string>((_, reject) => {
					const rejectCancelled = () => reject(new Error("Sign-in was cancelled."));
					if (abort.signal.aborted) return rejectCancelled();
					abort.signal.addEventListener("abort", rejectCancelled, { once: true });
				}),
			signal: abort.signal,
		})
		.then(() => {
			const credentials = signedIn.get(providerId);
			if (entry.done || pending !== entry || !credentials) return;
			const before = AuthStorage.create().get(providerId)?.type;
			changeCredentials((storage) => storage.set(providerId, credentials));
			if (before === "copilot_program") leaveCopilot();
			entry.done = true;
			onSignedIn?.();
		})
		.catch((error: unknown) => {
			// A sign-in already settled (cancelled, or past a deadline) keeps its line.
			if (!entry.done) {
				entry.done = true;
				if (error instanceof AuthFileNotSavedError) onNotSaved?.(error);
				entry.error = abort.signal.aborted
					? "Sign-in was cancelled."
					: error instanceof AuthFileNotSavedError
						? error.message
						: companyDomain
						? COMPANY_SIGN_IN_FAILED[companySignInFailure(error, entry.url !== null)](companyDomain)
						: (error as Error).message;
			}
			rejectUrl(new Error(entry.error ?? "Sign-in was cancelled."));
		})
		.finally(() => {
			clearTimeout(entry.timeout);
		});

	try {
		const url = await urlReady;
		return { url, instructions: entry.instructions };
	} finally {
		clearTimeout(urlTimeout);
	}
}

export function cancelProviderLogin(): { cancelled: boolean } {
	if (!pending || pending.done) return { cancelled: false };
	// The runtime login flow does not observe the abort signal, so settle the
	// tracked state here; a late completion then stores nothing.
	pending.abort.abort();
	pending.done = true;
	pending.error = "Sign-in was cancelled.";
	clearTimeout(pending.timeout);
	return { cancelled: true };
}

export function knownApiKeyProviderIds(): string[] {
	const authStorage = AuthStorage.create();
	const registry = ModelRegistry.create(authStorage);
	const oauthProviderIds = new Set(authStorage.getOAuthProviders().map((provider) => provider.id));
	const providerIds = new Set(registry.getAll().map((model) => model.provider));
	return [...providerIds].filter((providerId) => isApiKeyLoginProvider(providerId, oauthProviderIds)).sort();
}

// No real key comes near this; a key over 1 MiB would stop a shared server's next start as an unreadable file.
const API_KEY_MAX_BYTES = 8 * 1024;

/**
 * Why the save refuses a trimmed key, or null. A line break or other control
 * character reaches an error sentence through a header's error, so neither the
 * save nor the check below takes such a key. A key holding "sk-ant-oat" is a
 * sign-in token of Claude's own programs, which a plan may be used through and
 * this app may not. A saved key that starts with "!" is run as a command, which
 * is for people who write auth.json by hand, never for one pasted or sent here.
 */
export function apiKeyRefusal(providerId: string, trimmedKey: string): string | null {
	if (Buffer.byteLength(trimmedKey) > API_KEY_MAX_BYTES || /[\p{Cc}\u2028\u2029]/u.test(trimmedKey)) {
		return "This doesn't look like an API key: it's too long or holds a line break or other hidden character. Copy the key again and paste only the key.";
	}
	if (trimmedKey.startsWith("!")) return "This doesn't look like an API key: no key starts with an exclamation mark. Copy the key again and paste only the key.";
	if ((providerId === ANTHROPIC_API_KEY_PROVIDER || providerId === "anthropic") && trimmedKey.includes("sk-ant-oat")) {
		return "This looks like a Claude sign-in token, not an API key. Create an API key at console.anthropic.com.";
	}
	return null;
}

export function saveProviderApiKey(providerId: string, key: string): void {
	const trimmedKey = key.trim();
	if (!trimmedKey) throw new ProviderAuthError("API key is required.", 400);
	if (!knownApiKeyProviderIds().includes(providerId)) {
		throw new ProviderAuthError(`Provider does not support API-key sign-in: ${providerId}`, 400);
	}
	const refusal = apiKeyRefusal(providerId, trimmedKey);
	if (refusal) throw new ProviderAuthError(refusal, 400);
	changeCredentials((storage) => storage.set(providerId, { type: "api_key", key: trimmedKey }));
}

/** The sentence when auth.json cannot be read or written, so a sign-in, a key or a sign-out is refused rather than lost. */
export const AUTH_FILE_NOT_SAVED = "This change wasn't saved, because the saved keys and sign-ins can't be read or written right now.";
/** The code of the operator's line for that refusal. */
export const AUTH_FILE_UNREADABLE_CODE = "auth_file_unreadable";

/** Plain words for a key checked at save: the company refused it, it is outside any workspace, or it could not be checked. */
export const ANTHROPIC_KEY_REFUSED = "Anthropic did not accept this key. Check it at console.anthropic.com.";
export const ANTHROPIC_KEY_NO_WORKSPACE = "This key isn't tied to a workspace. In the Anthropic Console, create a key inside a workspace, then add it here.";
export const keyRefusedLine = (company: string, place: string): string => `${company} did not accept this key. Check it at ${place}, and that it is a key from ${company}.`;
export const keyUncheckedLine = (company: string): string => `The key is saved. It couldn't be checked with ${company} just now, so your first message will show whether it works.`;
const KEY_CHECK_TIMEOUT_MS = 10_000;

/** One free question that only a good key gets answered: where it is asked, how the key travels, and which answers mean the key is no good. */
type KeyCheck = { company: string; path: string; headers: (key: string) => Record<string, string>; refused: (status: number, words: string) => string | null };
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
/** Only a 401: a key kept to certain uses may be good for answers and still be refused a list, with a 403. */
const refusedBy401 = (company: string, place: string) => (status: number) => (status === 401 ? keyRefusedLine(company, place) : null);
const KEY_CHECKS: Record<string, KeyCheck> = {
	[ANTHROPIC_API_KEY_PROVIDER]: {
		company: "Anthropic",
		path: "/v1/models?limit=1",
		headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
		refused: (status, words) => (status === 401 || status === 403 ? ANTHROPIC_KEY_REFUSED : status === 400 && anthropicKeyNeedsWorkspace(words) ? ANTHROPIC_KEY_NO_WORKSPACE : null),
	},
	openai: { company: "OpenAI", path: "/v1/models", headers: bearer, refused: refusedBy401("OpenAI", "platform.openai.com") },
	mistral: { company: "Mistral", path: "/v1/models", headers: bearer, refused: refusedBy401("Mistral", "console.mistral.ai") },
	google: {
		company: "Google",
		path: "/v1beta/models?pageSize=1",
		headers: (key) => ({ "x-goog-api-key": key }),
		refused: (status, words) => (status === 401 || (status === 400 && /API_KEY_INVALID|API key not valid/i.test(words)) ? keyRefusedLine("Google", "aistudio.google.com") : null),
	},
	// Its model list answers anyone, so the key is asked about itself.
	openrouter: { company: "OpenRouter", path: "/v1/key", headers: bearer, refused: refusedBy401("OpenRouter", "openrouter.ai") },
};

/** Whether a key, as the runtime reads it, may go into a request: not one the save refuses, nor the name of a variable that holds nothing. */
export function keyCanBeSent(providerId: string, sent: string | undefined, stored?: string): sent is string {
	return !!sent && !apiKeyRefusal(providerId, sent) && !(sent === stored && !isSharedServer() && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(sent));
}

/**
 * A question to the company that costs nothing. It goes to the address the
 * provider's models are asked at, so a key goes nowhere it would not go
 * anyway, with the key in its header alone, and follows no redirect. Null
 * where there is no such address.
 */
export function askWithKey(providerId: string, sent: string, path: string, timeoutMs = KEY_CHECK_TIMEOUT_MS): Promise<Response> | null {
	const check = KEY_CHECKS[providerId];
	const configured = ModelRegistry.create(AuthStorage.inMemory()).getAll().find((model) => model.provider === providerId)?.baseUrl;
	if (!check || !configured) return null;
	const baseUrl = configured.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "");
	return fetch(`${baseUrl}${path}`, { headers: check.headers(sent), redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
}

/**
 * Asks the company about a key before it is saved, with one call that costs
 * nothing. A key it refuses is refused here with its own words, since every
 * call with it fails; an answer that says neither yes nor no, or none at all,
 * saves the key with a notice that it could not be checked. Returns that
 * notice, or null. A provider with no such question, and a key the save itself
 * refuses, are not asked. A key may be saved as the name of a variable that
 * holds it, so what is asked about is what the runtime will send; a name that
 * holds nothing is saved with the notice. The key goes only into the request's
 * header: never into a message or the log. A check that fails hands its status
 * and the company's words to `onFailed`, for the log's codes.
 */
export async function checkProviderApiKey(providerId: string, key: string, onFailed?: (failure: unknown) => void): Promise<string | null> {
	const trimmedKey = key.trim();
	const check = KEY_CHECKS[providerId];
	if (!check || !trimmedKey || apiKeyRefusal(providerId, trimmedKey)) return null;
	// The runtime's own reading, so both send the same.
	const sent = await AuthStorage.inMemory({ [providerId]: { type: "api_key", key: trimmedKey } }).getApiKey(providerId, { includeFallback: false });
	if (!keyCanBeSent(providerId, sent, trimmedKey)) return keyUncheckedLine(check.company);
	let response: Response;
	try {
		const asked = askWithKey(providerId, sent, check.path);
		if (!asked) return null;
		response = await asked;
	} catch (error) {
		onFailed?.(error);
		return keyUncheckedLine(check.company);
	}
	if (response.ok) return null;
	const words = await response.text().catch(() => "");
	onFailed?.(new Error(`${response.status} ${words}`));
	const refused = check.refused(response.status, words);
	if (refused) throw new ProviderAuthError(refused, 400);
	return keyUncheckedLine(check.company);
}

export function logoutProvider(providerId: string): void {
	const authStorage = AuthStorage.create();
	// Sign-out covers both OAuth credentials and stored API keys.
	if (!knownOAuthProviderIds().includes(providerId) && !authStorage.hasAuth(providerId)) {
		throw new ProviderAuthError(`Unknown provider: ${providerId}`, 400);
	}
	const through = authStorage.get(providerId)?.type;
	changeCredentials((storage) => storage.logout(providerId), authStorage);
	if (through === "copilot_program") leaveCopilot();
}
