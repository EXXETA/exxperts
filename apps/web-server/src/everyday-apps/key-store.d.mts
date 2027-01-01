// The types of key-store.mjs beside it; the two change together.

/** Where a secret is kept. Small JSON that may be saved with the app's settings; it holds no readable secret. */
export type SecretRef =
	| { in: "macos-keychain"; id: string }
	| { in: "secret-service"; id: string }
	| { in: "windows-user"; sealed: string };

/** How a key store's tool ended. */
export interface ToolAnswer {
	code?: number | null;
	out?: string;
	/** The tool isn't on this computer. */
	missing?: boolean;
	/** It was stopped because it took too long. */
	late?: boolean;
}

export type RunTool = (file: string, args: string[], options: { input?: string; env: Record<string, string | undefined>; timeoutMs: number }) => Promise<ToolAnswer>;

export interface KeyStoreOptions {
	env?: Record<string, string | undefined>;
	platform?: string;
	run?: RunTool;
	/** Never open a window of the system's own: a key store that is locked or doesn't say counts as none. On a Mac a locked or missing one always does. */
	quiet?: boolean;
	/** Stands in for the account's home, where a Mac has its Keychain, in tests. */
	home?: string;
}

/** The variable a mail or calendar program gets its settings in. */
export declare const SETTINGS_VARIABLE: string;

/** Its text is a sentence for the person and never holds the secret. */
export declare class KeyStoreError extends Error {
	/** It is locked or silent now, so the same question can be answered later. */
	readonly canWait: boolean;
}

/** null: no key store works here, so the caller has to keep the secret itself. Ids are 1 to 80 of a-z, 0-9 and -. */
export declare function keepSecret(id: string, secret: string, options?: KeyStoreOptions): Promise<SecretRef | null>;
/** Throws a KeyStoreError when the key store doesn't give the secret. */
export declare function openSecret(ref: SecretRef, options?: KeyStoreOptions & { timeoutMs?: number }): Promise<string>;
/** Never throws. False: the secret may still be in the key store. One that was gone already counts as taken out. */
export declare function forgetSecret(ref: SecretRef, options?: KeyStoreOptions): Promise<boolean>;
/** Replaces `secret` in EXXPERTS_APP_SETTINGS with what it points to. Throws a KeyStoreError when that can't be opened. */
export declare function openSettingsSecret(env?: Record<string, string | undefined>): Promise<void>;
