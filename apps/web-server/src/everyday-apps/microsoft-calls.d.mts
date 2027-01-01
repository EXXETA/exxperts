// The types of microsoft-calls.mjs beside it, as far as the app itself uses it; the two change together.
import type { ConnectFailure } from "./everyday-connect.js";
import type { MicrosoftPart } from "./microsoft-tools.mjs";

export declare class MicrosoftTrouble extends Error {
	why: ConnectFailure;
	/** A sentence of ours for the person. */
	detail: string;
}
export interface MicrosoftKeys { access_token: string; expires_in?: number; refresh_token?: string; id_token?: string; scope?: string }
export declare function askForKey(places: { token: string }, form: Record<string, string>, signal?: AbortSignal): Promise<MicrosoftKeys>;
export declare const askedRights: (parts: readonly MicrosoftPart[], may: "read" | "write") => string[];
export declare function partsGiven(parts: readonly MicrosoftPart[], may: "read" | "write", scope: unknown): MicrosoftPart[];
export declare const itHasToAgree: (error: unknown, words: unknown) => boolean;
export declare const notTheApp: (error: unknown, words: unknown) => boolean;
export declare const NOT_KNOWN: string;
