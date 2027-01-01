/** What the rooms' Linux computer says of itself (linux-store.ts), for the server and the page alike: shapes only, so the page reads no server code. */

/** Why it couldn't be made ready: no internet, a site that refused, a file that isn't the one it should be, a full disk, or a computer that would not start. */
export type LinuxMiss = "offline" | "blocked" | "checksum" | "space" | "start";

export type LinuxDownload =
	/** Not offered here. */
	| { state: "none" }
	| { state: "absent"; downloadBytes: number; failed?: LinuxMiss }
	| { state: "getting"; have: number; downloadBytes: number }
	| { state: "setting-up" }
	| { state: "here" };
