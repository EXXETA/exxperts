// The types of google-calls.mjs beside it, as far as the app itself uses it; the two change together.
import type { ConnectFailure } from "./everyday-connect.js";

export declare class GoogleTrouble extends Error {
	why: ConnectFailure;
	/** A sentence of ours for the person. */
	detail: string;
}
export declare function askForKey(places: { token: string }, form: Record<string, string>, signal?: AbortSignal): Promise<{ access_token: string; expires_in?: number; refresh_token?: string; id_token?: string; scope?: string }>;
