import type { MadeFile } from "./room-folder-shapes.js";
import type { LinuxMiss } from "./room-linux/linux-shapes.js";

/**
 * What the route of what a room ran answers (room-computer-routes.ts), for the
 * server and the page alike: shapes only, so the page reads no server code.
 */

export type RunOutcome = "running" | "done" | "failed" | "stopped";
/** What held a command: the room's protection, nothing, or nothing because the person let this one run outside. */
export type RunHeld = "room" | "nothing" | "outside";

export interface RoomRun {
	id: string;
	conversationId: string;
	command: string;
	/** The command is longer than is kept. */
	commandCut?: true;
	/** What it is for, as the room told the person when it ran it. */
	doing?: string;
	startedAt: number;
	endedAt?: number;
	outcome: RunOutcome;
	exitCode?: number;
	/** It ran into its time limit, in seconds. */
	timeLimit?: number;
	/** The app closed while it ran, so nobody saw its end. */
	cutOff?: true;
	/** The end of what it printed. */
	output: string;
	/** More was printed before it. */
	outputCut?: true;
	held: RunHeld;
	made?: MadeFile[];
}

export interface RoomComputer {
	/** The server's clock, which the runs' times are by. */
	now: number;
	/** The folder commands work in: the room's own, which the app made for it, or the one the person chose. */
	folder: { state: "open"; own: boolean; name: string; path: string; canChange: boolean } | { state: "none" } | { state: "moved"; name: string } | { state: "refused" };
	commands: "on" | "off";
	/** The person is asked before what it does: each program, or where it runs none each new website. */
	asksFirst: boolean;
	protection: { state: "on" } | { state: "off"; cause?: "computer" | "folder" | "unknown" };
	/** The computer all this happens on, the person's own. */
	on: "mac" | "windows" | "other";
	/** A Linux computer of the room's own, inside this one: its commands run there, it could have one, one is on its way, or it has one but not with this folder, and why. */
	linux?:
		| { is: "used" }
		/** `downloadBytes` is 0 where it is here already, for another room. */
		| { is: "offered"; downloadBytes: number }
		/** On its way. Until it is here, commands run on this computer. */
		| { is: "getting"; have: number; downloadBytes: number }
		| { is: "setting-up" }
		| { is: "failed"; why: LinuxMiss }
		/** It has one, but its folder can't be used there, so it works on this computer. */
		| { is: "not-here"; why: string }
		/** It could have one with another folder. */
		| { is: "cannot"; why: string };
	/** Windows' protection: a command can list the names in the folders above those it may use, without opening what is there. */
	namesSeen?: true;
	/** A new site: the person is asked, a public one opens at once, or nothing holds commands back. */
	internet: "asks" | "free" | "open";
	/** What the person let the room use besides: each can be taken back. */
	allowed: { folders: Array<{ name: string; path: string; access: "read" | "write"; /** Where the room's files were kept before a folder was chosen. */ own?: true }>; sites: Array<{ host: string; port: number }> };
	runs: RoomRun[];
}
