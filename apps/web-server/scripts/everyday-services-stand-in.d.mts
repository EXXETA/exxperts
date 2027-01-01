// The types of everyday-services-stand-in.mjs beside it; the two change together.

export interface ServicesStandIn {
	notionUrl: string;
	linearUrl: string;
	/** Every tool call that came through, in order. */
	calls: Array<{ app: "notion" | "linear"; tool: string; args: Record<string, unknown> }>;
	/** What the next sign-in ends with: the person's no, or nothing for a yes. */
	signIn: { refuse: boolean };
	/** The names under which exxperts registered itself. */
	registered: string[];
	/** A key the services gave out, which nothing may show. */
	key: string;
	close(): Promise<void>;
}

export declare function startServicesStandIn(): Promise<ServicesStandIn>;
/** Puts a browser that follows a sign-in's page to its end into a folder, for the PATH. */
export declare function putStandInBrowser(folder: string): void;
/** Puts a Linux key store's tools into a folder, for the PATH. What comes back tells which secrets it holds. */
export declare function putStandInKeyStore(folder: string): () => string[];
