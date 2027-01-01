export declare const GOOGLE_CLIENT: { clientId: string; clientSecret: string };
export declare const GOOGLE_ACCOUNT: string;
type Call = { service: string; tool: string; args: Record<string, any> };
export interface GoogleStandIn {
	url: string;
	signIn: { refuse: boolean; leaveOut: string[]; email: string };
	revoked: boolean;
	down: boolean;
	/** Services that don't answer, while the others do. */
	shut: string[];
	/** Tools that don't answer. */
	silent: string[];
	fails: Record<string, string>;
	/** Services this account may not use, as a company's admin decides it. */
	closed: string[];
	/** What becomes of the answer to a change that was made: the line breaks, half of it comes, or a server on the way says this. */
	lose: "line" | "half" | number | null;
	day: { events: unknown[]; threads: unknown[] } | null;
	calls: Call[];
	done: Call[];
	asked: string[];
	answers: unknown[];
	signIns: Array<Record<string, string>>;
	keysGiven: number;
	wrong: string[];
	/** The beginnings of every key, none of which may show up anywhere. */
	secrets: string[];
	close(): Promise<void>;
}
export declare function startGoogleStandIn(): Promise<GoogleStandIn>;
