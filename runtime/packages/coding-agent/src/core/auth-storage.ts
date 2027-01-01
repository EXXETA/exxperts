/**
 * Credential storage for API keys and OAuth tokens.
 * Handles loading, saving, and refreshing credentials from auth.json.
 *
 * Uses file locking to prevent race conditions when multiple pi instances
 * try to refresh tokens simultaneously.
 */

import {
	findEnvKeys,
	getEnvApiKey,
	type OAuthCredentials,
	type OAuthLoginCallbacks,
	type OAuthProviderId,
} from "@exxeta/exxperts-ai";
import { CLAUDE_CODE_BILLED_CREDENTIAL, CLAUDE_CODE_CREDENTIAL } from "@exxeta/exxperts-ai/claude-code-credential";
import { asCopilotProgramKey } from "@exxeta/exxperts-ai/copilot-program-key";
import { getOAuthApiKey, getOAuthProvider, getOAuthProviders } from "@exxeta/exxperts-ai/oauth";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import lockfile from "proper-lockfile";
import { getAgentDir } from "../config.js";
import { acquireLockSyncWithRetry, ownedLockFs } from "./owned-lock.js";
import { resolveConfigValue } from "./resolve-config-value.js";
import { writeFileAtomic } from "./safe-write.js";

export type ApiKeyCredential = {
	type: "api_key";
	key: string;
};

export type OAuthCredential = {
	type: "oauth";
} & OAuthCredentials;

/** The person's own Claude Code answers, with its own sign-in: a choice, not a secret. */
export type ClaudeCodeCredential = {
	type: "claude_code";
	/** Claude Code was signed in with a key or a cloud account when chosen, so messages are billed one by one. */
	billed?: true;
};

/** GitHub's own Copilot program answers, with its own sign-in: a choice, not a secret. */
export type CopilotProgramCredential = {
	type: "copilot_program";
	/** The GitHub account that signed in. */
	login: string;
};

export type AuthCredential = ApiKeyCredential | OAuthCredential | ClaudeCodeCredential | CopilotProgramCredential;

/** Stands in auth.json where a Claude sign-in's tokens were, so its owner can be told what changed. */
const RETIRED_SIGN_IN = { type: "retired_sign_in" } as const;
/** A Claude plan signs in to Anthropic's own programs only, so a sign-in this app once made is not used and not kept. */
const RETIRED_SIGN_IN_PROVIDER = "anthropic";

function isClaudeSignInFromBefore(provider: string, credential: unknown): boolean {
	return provider === RETIRED_SIGN_IN_PROVIDER && (credential as { type?: unknown } | null)?.type === "oauth";
}

export type AuthStorageData = Record<string, AuthCredential>;

export type AuthStatus = {
	configured: boolean;
	source?: "stored" | "runtime" | "environment" | "fallback" | "models_json_key" | "models_json_command";
	label?: string;
};

type LockResult<T> = {
	result: T;
	next?: string;
};

export interface AuthStorageBackend {
	withLock<T>(fn: (current: string | undefined) => LockResult<T>): T;
	withLockAsync<T>(fn: (current: string | undefined) => Promise<LockResult<T>>): Promise<T>;
	/** The file as it stands, for a reader that can make no lock. */
	readUnlocked?(): string | undefined;
	/** One renewal at a time, across processes: a refresh token works once. The file itself stays free, so a slow provider keeps nobody from their keys. */
	withRenewalLock?<T>(fn: () => Promise<T>): Promise<T>;
}

/**
 * How auth.json's text is read and written when the process's start says so:
 * open turns the text on disk into the file's JSON, seal turns the JSON into
 * the text that goes on disk, given the text it replaces. Without it, the JSON
 * is the text. closed names the providers whose credentials open left out
 * because they can't be opened now: they are kept, and seal keeps them.
 * openAgain asks once more for what opens them and says why when it stays shut.
 */
export type StoredTextCodec = {
	readonly open: (stored: string) => string;
	readonly seal: (text: string, stored?: string) => string;
	readonly closed?: (stored: string) => readonly string[];
	readonly openAgain?: () => Promise<Error | undefined>;
};
let storedTextCodec: StoredTextCodec | undefined;

function storageText(data: AuthStorageData, stored?: string): string {
	const text = JSON.stringify(data, null, 2);
	return storedTextCodec ? storedTextCodec.seal(text, stored) : text;
}

/** The stored text without a provider: one signed out of while its credential was closed isn't kept by seal. */
function withoutProvider(stored: string | undefined, provider: string): string | undefined {
	if (!stored || !storedTextCodec) return stored;
	const { [provider]: _gone, ...rest } = JSON.parse(stored) as Record<string, unknown>;
	return JSON.stringify(rest);
}

// The file's real path when it exists, so an auth.json that is a link is written through it and stays a link.
function realPathOf(file: string): string {
	try {
		return realpathSync(file);
	} catch {
		return file;
	}
}

export class FileAuthStorageBackend implements AuthStorageBackend {
	constructor(private authPath: string = join(getAgentDir(), "auth.json")) {}

	private ensureParentDir(): void {
		const dir = dirname(this.authPath);
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
		}
	}

	private ensureFileExists(): void {
		if (!existsSync(this.authPath)) {
			writeFileSync(this.authPath, "{}", "utf-8");
			chmodSync(this.authPath, 0o600);
		}
	}

	withLock<T>(fn: (current: string | undefined) => LockResult<T>): T {
		this.ensureParentDir();
		this.ensureFileExists();

		let release: (() => void) | undefined;
		try {
			release = acquireLockSyncWithRetry(this.authPath);
			const current = existsSync(this.authPath) ? readFileSync(this.authPath, "utf-8") : undefined;
			const { result, next } = fn(current);
			if (next !== undefined) writeFileAtomic(realPathOf(this.authPath), next);
			return result;
		} finally {
			if (release) {
				release();
			}
		}
	}

	readUnlocked(): string | undefined {
		return existsSync(this.authPath) ? readFileSync(this.authPath, "utf-8") : undefined;
	}

	withLockAsync<T>(fn: (current: string | undefined) => Promise<LockResult<T>>): Promise<T> {
		return this.locked(realPathOf(this.authPath), async (throwIfCompromised) => {
			const current = existsSync(this.authPath) ? readFileSync(this.authPath, "utf-8") : undefined;
			const { result, next } = await fn(current);
			throwIfCompromised();
			if (next !== undefined) writeFileAtomic(realPathOf(this.authPath), next);
			throwIfCompromised();
			return result;
		});
	}

	withRenewalLock<T>(fn: () => Promise<T>): Promise<T> {
		return this.locked(`${realPathOf(this.authPath)}.renewal`, fn);
	}

	/** `name` is what the lock stands for, not always a file: proper-lockfile keeps one lock for each. */
	private async locked<T>(name: string, fn: (throwIfCompromised: () => void) => Promise<T>): Promise<T> {
		this.ensureParentDir();
		this.ensureFileExists();

		let release: (() => Promise<void>) | undefined;
		let lockCompromised = false;
		let lockCompromisedError: Error | undefined;
		const throwIfCompromised = () => {
			if (lockCompromised) {
				throw lockCompromisedError ?? new Error("Auth storage lock was compromised");
			}
		};

		try {
			release = await lockfile.lock(name, {
				realpath: false,
				retries: {
					retries: 10,
					factor: 2,
					minTimeout: 100,
					maxTimeout: 10000,
					randomize: true,
				},
				stale: 30000,
				// A refresh crosses the network, and a sync reader's stale time is ten seconds.
				update: 5000,
				fs: ownedLockFs,
				onCompromised: (err) => {
					lockCompromised = true;
					lockCompromisedError = err;
				},
			});

			throwIfCompromised();
			return await fn(throwIfCompromised);
		} finally {
			if (release) {
				try {
					await release();
				} catch {
					// Ignore unlock errors when lock is compromised.
				}
			}
		}
	}
}

export class InMemoryAuthStorageBackend implements AuthStorageBackend {
	private value: string | undefined;

	withLock<T>(fn: (current: string | undefined) => LockResult<T>): T {
		const { result, next } = fn(this.value);
		if (next !== undefined) {
			this.value = next;
		}
		return result;
	}

	async withLockAsync<T>(fn: (current: string | undefined) => Promise<LockResult<T>>): Promise<T> {
		const { result, next } = await fn(this.value);
		if (next !== undefined) {
			this.value = next;
		}
		return result;
	}
}

// A key the process's start provides for one provider, held in memory only and
// never written: every instance asks it first, for that provider alone, so a
// reader made anywhere gets it without a stored copy. Set at most once.
let processKey: { readonly providerId: string; readonly key: string } | undefined;

/**
 * A credential change not saved, so it is never dropped in silence: at "read",
 * auth.json could not be read (not JSON, or a value its stored text codec
 * could not open) and is never written over; at "write", its lock or its write
 * failed, leaving the file as it was. cause is the failure's own error; its
 * message may quote the file, so it is not for showing.
 */
export class AuthStorageNotSavedError extends Error {
	constructor(
		readonly stage: "read" | "write",
		cause: unknown,
	) {
		super(`auth.json could not be ${stage === "read" ? "read" : "written"}, so the credential change was not saved`, { cause });
		this.name = "AuthStorageNotSavedError";
	}
}

/**
 * Credential storage backed by a JSON file.
 */
export class AuthStorage {
	private data: AuthStorageData = {};
	private closedProviders: ReadonlySet<string> = new Set();
	private runtimeOverrides: Map<string, string> = new Map();
	private fallbackResolver?: (provider: string) => string | undefined;
	private loadError: Error | null = null;
	private errors: Error[] = [];

	private constructor(private storage: AuthStorageBackend) {
		this.reload();
	}

	static create(authPath?: string): AuthStorage {
		return new AuthStorage(new FileAuthStorageBackend(authPath ?? join(getAgentDir(), "auth.json")));
	}

	static fromStorage(storage: AuthStorageBackend): AuthStorage {
		return new AuthStorage(storage);
	}

	static inMemory(data: AuthStorageData = {}): AuthStorage {
		const storage = new InMemoryAuthStorageBackend();
		storage.withLock(() => ({ result: undefined, next: storageText(data) }));
		return AuthStorage.fromStorage(storage);
	}

	/**
	 * Set the process's key for one provider, once, before any reader asks:
	 * getApiKey, hasAuth and getAuthStatus of every instance answer it first for
	 * that provider, and for no other. A second call throws.
	 */
	static setProcessKey(providerId: string, key: string): void {
		if (processKey) throw new Error("the process key is already set");
		if (!providerId || !key) throw new Error("the process key needs a provider id and a key");
		processKey = Object.freeze({ providerId, key });
	}

	/** Set how auth.json's text is opened and sealed, once, before any reader asks. A second call throws. */
	static setStoredTextCodec(codec: StoredTextCodec): void {
		if (storedTextCodec) throw new Error("the stored text codec is already set");
		storedTextCodec = codec;
	}

	/**
	 * Set a runtime API key override (not persisted to disk).
	 * Used for CLI --api-key flag.
	 */
	setRuntimeApiKey(provider: string, apiKey: string): void {
		this.runtimeOverrides.set(provider, apiKey);
	}

	/**
	 * Remove a runtime API key override.
	 */
	removeRuntimeApiKey(provider: string): void {
		this.runtimeOverrides.delete(provider);
	}

	/**
	 * Set a fallback resolver for API keys not found in auth.json or env vars.
	 * Used for custom provider keys from models.json.
	 */
	setFallbackResolver(resolver: (provider: string) => string | undefined): void {
		this.fallbackResolver = resolver;
	}

	private recordError(error: unknown): void {
		const normalizedError = error instanceof Error ? error : new Error(String(error));
		this.errors.push(normalizedError);
	}

	private parseStorageData(content: string | undefined): AuthStorageData {
		if (!content) {
			return {};
		}
		const data = JSON.parse(storedTextCodec ? storedTextCodec.open(content) : content) as AuthStorageData;
		if (isClaudeSignInFromBefore(RETIRED_SIGN_IN_PROVIDER, data?.[RETIRED_SIGN_IN_PROVIDER])) {
			data[RETIRED_SIGN_IN_PROVIDER] = RETIRED_SIGN_IN as unknown as AuthCredential;
		}
		return data;
	}

	/** What is saved for a provider and can still be used. */
	private stored(provider: string): AuthCredential | undefined {
		const credential = this.data[provider];
		return (credential?.type as string | undefined) === RETIRED_SIGN_IN.type ? undefined : credential;
	}

	/**
	 * Whether this provider had a sign-in that the app no longer uses, and nothing was chosen since.
	 * Until then it has no key at all: one lying in the environment would bill what ran on a plan.
	 */
	signInRetired(provider: string): boolean {
		return (this.data[provider]?.type as string | undefined) === RETIRED_SIGN_IN.type;
	}

	/**
	 * Takes the tokens of a sign-in that is no longer used out of auth.json. Reading
	 * already ignores them; this is for the ones still on disk. Says whether there were any.
	 */
	forgetRetiredSignIn(): boolean {
		return this.storage.withLock((current) => {
			if (!current) return { result: false };
			const raw = JSON.parse(storedTextCodec ? storedTextCodec.open(current) : current) as Record<string, unknown>;
			if (!isClaudeSignInFromBefore(RETIRED_SIGN_IN_PROVIDER, raw?.[RETIRED_SIGN_IN_PROVIDER])) return { result: false };
			return { result: true, next: storageText(this.parseStorageData(current), current) };
		});
	}

	/**
	 * Writes auth.json again as its stored text codec writes it now, unless that
	 * is how it lies there already. Says whether it was written.
	 */
	storeAnew(): boolean {
		return this.storage.withLock((current) => {
			if (!current) return { result: false };
			const next = storageText(this.parseStorageData(current), current);
			const same = JSON.stringify(JSON.parse(next)) === JSON.stringify(JSON.parse(current));
			return same ? { result: false } : { result: true, next };
		});
	}

	/** Whether a credential of this provider is stored but can't be opened now: it isn't gone, and nothing should treat it as signed out. */
	isClosed(provider: string): boolean {
		return this.closedProviders.has(provider);
	}

	/**
	 * Reload credentials from storage.
	 */
	reload(): void {
		let content: string | undefined;
		try {
			try {
				this.storage.withLock((current) => {
					content = current;
					return { result: undefined };
				});
			} catch (error) {
				// A full disk has no room for the lock, and the file is there all the same. Every write replaces it whole, so
				// it reads whole without one: the keys in it are not gone.
				const code = (error as NodeJS.ErrnoException).code;
				if (!this.storage.readUnlocked || (code !== "ENOSPC" && code !== "EDQUOT")) throw error;
				content = this.storage.readUnlocked();
			}
			this.data = this.parseStorageData(content);
			this.closedProviders = new Set(content ? storedTextCodec?.closed?.(content) : []);
			this.loadError = null;
		} catch (error) {
			this.loadError = error as Error;
			this.recordError(error);
		}
	}

	private persistProviderChange(provider: string, credential: AuthCredential | undefined): void {
		if (this.loadError) throw new AuthStorageNotSavedError("read", this.loadError);

		try {
			this.storage.withLock((current) => {
				let currentData: AuthStorageData;
				try {
					currentData = this.parseStorageData(current);
				} catch (error) {
					throw new AuthStorageNotSavedError("read", error);
				}
				const merged: AuthStorageData = { ...currentData };
				if (credential) {
					merged[provider] = credential;
				} else {
					delete merged[provider];
				}
				return { result: undefined, next: storageText(merged, credential ? current : withoutProvider(current, provider)) };
			});
		} catch (error) {
			this.recordError(error);
			throw error instanceof AuthStorageNotSavedError ? error : new AuthStorageNotSavedError("write", error);
		}
	}

	/**
	 * Get credential for a provider.
	 */
	get(provider: string): AuthCredential | undefined {
		return this.stored(provider);
	}

	/**
	 * Set credential for a provider. Throws AuthStorageNotSavedError, changing
	 * nothing, when auth.json cannot be read or written.
	 */
	set(provider: string, credential: AuthCredential): void {
		this.persistProviderChange(provider, credential);
		this.data[provider] = credential;
	}

	/**
	 * Remove credential for a provider. Throws AuthStorageNotSavedError,
	 * changing nothing, when auth.json cannot be read or written.
	 */
	remove(provider: string): void {
		this.persistProviderChange(provider, undefined);
		delete this.data[provider];
	}

	/**
	 * List all providers with credentials.
	 */
	list(): string[] {
		return Object.keys(this.data).filter((provider) => this.stored(provider));
	}

	/**
	 * Check if credentials exist for a provider in auth.json.
	 */
	has(provider: string): boolean {
		return this.stored(provider) !== undefined;
	}

	/**
	 * Check if any form of auth is configured for a provider.
	 * Unlike getApiKey(), this doesn't refresh OAuth tokens.
	 */
	hasAuth(provider: string): boolean {
		if (processKey?.providerId === provider) return true;
		if (this.runtimeOverrides.has(provider)) return true;
		if (this.stored(provider) || this.isClosed(provider)) return true;
		if (this.signInRetired(provider)) return false;
		if (getEnvApiKey(provider)) return true;
		if (this.fallbackResolver?.(provider)) return true;
		return false;
	}

	/**
	 * Return auth status without exposing credential values or refreshing tokens.
	 */
	getAuthStatus(provider: string): AuthStatus {
		if (processKey?.providerId === provider) {
			return { configured: true, source: "runtime", label: "set by the server" };
		}

		if (this.stored(provider) || this.isClosed(provider)) {
			return { configured: true, source: "stored" };
		}

		if (this.runtimeOverrides.has(provider)) {
			return { configured: true, source: "runtime", label: "--api-key" };
		}

		if (this.signInRetired(provider)) return { configured: false };

		const envKeys = findEnvKeys(provider);
		if (envKeys?.[0]) {
			return { configured: true, source: "environment", label: envKeys[0] };
		}

		if (this.fallbackResolver?.(provider)) {
			return { configured: true, source: "fallback", label: "custom provider config" };
		}

		return { configured: false };
	}

	/**
	 * Get all credentials (for passing to getOAuthApiKey).
	 */
	getAll(): AuthStorageData {
		return { ...this.data };
	}

	drainErrors(): Error[] {
		const drained = [...this.errors];
		this.errors = [];
		return drained;
	}

	/**
	 * Login to an OAuth provider.
	 */
	async login(providerId: OAuthProviderId, callbacks: OAuthLoginCallbacks): Promise<void> {
		const provider = getOAuthProvider(providerId);
		if (!provider) {
			throw new Error(`Unknown OAuth provider: ${providerId}`);
		}

		const credentials = await provider.login(callbacks);
		this.set(providerId, { type: "oauth", ...credentials });
	}

	/**
	 * Logout from a provider.
	 */
	logout(provider: string): void {
		this.remove(provider);
	}

	/**
	 * Refresh OAuth token with backend locking to prevent race conditions.
	 * Multiple pi instances may try to refresh simultaneously when tokens expire.
	 */
	private async refreshOAuthTokenWithLock(
		providerId: OAuthProviderId,
	): Promise<{ apiKey: string; newCredentials: OAuthCredentials } | null> {
		const provider = getOAuthProvider(providerId);
		if (!provider) {
			return null;
		}

		// Another program can have locked it anew with a key of its own, which this one hasn't asked for yet.
		const opened = async (current: string | undefined): Promise<AuthStorageData> => {
			const data = this.parseStorageData(current);
			if (!current || data[providerId] || !storedTextCodec?.closed?.(current).includes(providerId)) return data;
			const why = await storedTextCodec.openAgain?.();
			if (why) throw why;
			return this.parseStorageData(current);
		};

		const renew = async (): Promise<{ apiKey: string; newCredentials: OAuthCredentials } | null> => {
			this.data = await opened(this.storage.withLock((current) => ({ result: current })));
			this.loadError = null;
			const cred = this.data[providerId];
			if (cred?.type !== "oauth") return null;
			// Another process renewed it while this one waited its turn.
			if (Date.now() < cred.expires) return { apiKey: provider.getApiKey(cred), newCredentials: cred };

			const refreshed = await getOAuthApiKey(providerId, { [providerId]: cred });
			if (!refreshed) return null;

			return this.storage.withLockAsync(async (current) => {
				const now = await opened(current);
				const stored = now[providerId];
				// Signed out, or signed in anew, while the provider answered: that is what the person wants now.
				if (stored?.type !== "oauth" || stored.refresh !== cred.refresh) {
					this.data = now;
					return { result: stored?.type === "oauth" && Date.now() < stored.expires ? { apiKey: provider.getApiKey(stored), newCredentials: stored } : null };
				}
				const merged: AuthStorageData = { ...now, [providerId]: { type: "oauth", ...refreshed.newCredentials } };
				this.data = merged;
				this.loadError = null;
				return { result: refreshed, next: storageText(merged, current) };
			});
		};

		return this.storage.withRenewalLock ? this.storage.withRenewalLock(renew) : renew();
	}

	/**
	 * Get API key for a provider.
	 * Priority:
	 * 0. The process key, for its one provider (setProcessKey)
	 * 1. Runtime override (CLI --api-key)
	 * 2. API key from auth.json
	 * 3. OAuth token from auth.json (auto-refreshed with locking)
	 * 4. Environment variable
	 * 5. Fallback resolver (models.json custom providers)
	 */
	async getApiKey(providerId: string, options?: { includeFallback?: boolean }): Promise<string | undefined> {
		if (processKey?.providerId === providerId) {
			return processKey.key;
		}

		// Runtime override takes highest priority
		const runtimeKey = this.runtimeOverrides.get(providerId);
		if (runtimeKey) {
			return runtimeKey;
		}

		// Here, before any other source: a key lying in the environment would bill what the person's own sign-in pays for.
		if (this.isClosed(providerId)) {
			const why = await storedTextCodec?.openAgain?.();
			this.reload();
			if (this.isClosed(providerId)) throw why ?? new Error(`The saved sign-in for ${providerId} can't be opened`);
		}

		const cred = this.stored(providerId);

		// A shared server serves no subscription: a sign-in gives no key and is never
		// refreshed, and these two providers are subscriptions whatever the entry's type.
		if (process.env.EXXPERTS_SHARED_SERVER === "1" && cred && (cred.type === "oauth" || cred.type === "claude_code" || cred.type === "copilot_program" || providerId === "openai-codex" || providerId === "github-copilot")) {
			return undefined;
		}

		if (cred?.type === "api_key") {
			return resolveConfigValue(cred.key);
		}

		if (cred?.type === "claude_code") {
			return cred.billed ? CLAUDE_CODE_BILLED_CREDENTIAL : CLAUDE_CODE_CREDENTIAL;
		}

		if (cred?.type === "copilot_program") {
			return asCopilotProgramKey(join(getAgentDir(), "copilot"));
		}

		if (cred?.type === "oauth") {
			const provider = getOAuthProvider(providerId);
			if (!provider) {
				// Unknown OAuth provider, can't get API key
				return undefined;
			}

			// Check if token needs refresh
			const needsRefresh = Date.now() >= cred.expires;

			if (needsRefresh) {
				// Use locked refresh to prevent race conditions
				try {
					const result = await this.refreshOAuthTokenWithLock(providerId);
					if (result) {
						return result.apiKey;
					}
				} catch (error) {
					this.recordError(error);
					// Refresh failed - re-read file to check if another instance succeeded
					this.reload();
					const updatedCred = this.data[providerId];

					if (updatedCred?.type === "oauth" && Date.now() < updatedCred.expires) {
						// Another instance refreshed successfully, use those credentials
						return provider.getApiKey(updatedCred);
					}

					// Refresh truly failed - return undefined so model discovery skips this provider
					// User can /login to re-authenticate (credentials preserved for retry)
					return undefined;
				}
			} else {
				// Token not expired, use current access token
				return provider.getApiKey(cred);
			}
		}

		if (this.signInRetired(providerId)) return undefined;

		// Fall back to environment variable
		const envKey = getEnvApiKey(providerId);
		if (envKey) return envKey;

		// Fall back to custom resolver (e.g., models.json custom providers)
		if (options?.includeFallback !== false) {
			return this.fallbackResolver?.(providerId) ?? undefined;
		}

		return undefined;
	}

	/**
	 * Get all registered OAuth providers
	 */
	getOAuthProviders() {
		return getOAuthProviders();
	}
}
