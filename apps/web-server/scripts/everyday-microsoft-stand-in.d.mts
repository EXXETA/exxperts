export declare const MICROSOFT_APP: string;
export declare const COMPANY: string;
export declare const PRIVATE_TENANT: string;
export declare const PRIVATE_ACCOUNT: string;
export declare const WORK_ACCOUNT: string;
export interface MicrosoftStandIn {
	url: string;
	address: string;
	signIn: { refuse: boolean; itFirst: boolean; leaveOut: string[]; kind: "private" | "work"; oid: string; name?: string };
	revoked: boolean;
	down: boolean;
	/** So many requests are told to wait. */
	busy: number;
	shut: string[];
	calls: Array<{ method: string; path: string; query: Record<string, string> }>;
	done: Array<{ method: string; path: string; body?: any }>;
	signIns: Array<Record<string, string>>;
	renewed: number;
	/** What the program did against Microsoft's rules. */
	wrong: string[];
	messages: any[];
	events: any[];
	items: any[];
	chats: any[];
	teams: any[];
	folders: any[];
	shared: any[];
	/** The beginnings of every key, none of which may show up anywhere. */
	secrets: string[];
	lastingKey(rights: readonly string[]): string;
	close(): Promise<void>;
}
export declare function startMicrosoftStandIn(kind?: "private" | "work"): Promise<MicrosoftStandIn>;
