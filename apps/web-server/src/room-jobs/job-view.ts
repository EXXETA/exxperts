import type { ShownPart } from "../everyday-apps/call-shown.js";
import type { FileStep } from "../room-folder-shapes.js";
import type { OutsideDeed } from "../said-done.js";
import type { JobFileKind } from "./job-file.js";
import type { JobLimit } from "./job-plan-words.js";

// Only types: the web app reads this file too, and must not pull the server's code into its check.

/** `left_out`: the job says it did without this step. `unsaid`: the job is done and never said whether it did (steps-at-end.ts); only shown, never kept. */
export interface RoomJobStep { text: string; state: "done" | "now" | "next" | "left_out" | "unsaid" }

export interface RoomJobQuestion {
	text: string;
	why?: string;
	/** Answers to pick from; the person may always write their own. */
	options?: string[];
	askedAt: number;
}

/** Something a job was told after it began. */
export interface RoomJobSaid {
	words: string;
	at: number;
	/** Its question, when these words answer one. */
	question?: string;
	/** Written to the room, which passed them on: they stand in its chat already. */
	inRoom?: true;
	/** Its result as it was, when these words asked for a change to it. */
	before?: string;
}

/** The step a job is on, as the chat's own work card would show it. */
export interface RoomJobDoing { name: string; args: unknown }

/** One search of a job: its words as they were sent, and who got them. */
export interface JobSearch { query: string; by: string }
/** A job keeps its newest ones, and the page says so once there may have been more. */
export const SEARCHES_KEPT = 100;

/** A file a job made or changed for the person. */
export interface JobFileMade {
	path: string;
	/** It holds the result before the change last asked for. */
	earlier?: true;
	/** Written with the file tools, at this place in the room's folder: a new file, or one that was there. */
	wrote?: "new" | "changed";
	/** One of the room's own files, by its name there. */
	roomFile?: string;
}

/**
 * Long jobs as the pages show them: in the room and on All rooms, and on Scheduled what its tasks left. One shape for all three, with a scheduled run
 * that is answering now among them, so what works is in one list.
 */
export interface RoomJobView {
	id: string;
	roomId: string;
	conversationId?: string;
	name: string;
	/** `needs_you` whenever something waits for the person: the job's question, or `card`. */
	state: "waiting" | "working" | "needs_you" | "done" | "failed" | "stopped";
	steps: RoomJobStep[];
	doing?: RoomJobDoing;
	question?: RoomJobQuestion;
	/** A yes the job needs for one step, as the ask panel's cards are sent. */
	card?: Record<string, unknown> & { id: string };
	/** The whole addresses of the other pages it waits for too, which a yes for the room may cover. Only where this person may give one. */
	alsoPages?: string[];
	/** What the person wrote that it came of. */
	asked?: string;
	said?: RoomJobSaid[];
	/** What it went on without, after the person's no: a site's name, or a connector's action. */
	refused?: string[];
	/** The ones among them that are sites, which it can still be told to open. */
	refusedSites?: string[];
	/** Pages a check for robots kept from it, for the person to open themselves. */
	robotPages?: string[];
	/** The last time it went on by itself after this computer slept, or after exxperts was closed. */
	wentOn?: { why: "slept" | "closed"; from: number; to: number; at: number };
	/** Kept while it works on a change, until there is a new one. */
	result?: string;
	/** The file this result was saved as, while the room still has it. */
	savedAs?: string;
	/** What it searched the web for, the app's own record. */
	searches?: JobSearch[];
	/** The person let it open every public page it finds. */
	opensPages?: true;
	/** The kind of file it was asked for, while nobody has made it of the result yet. */
	fileLeft?: JobFileKind;
	/** Its result speaks of a file as made, and there is none. */
	noFile?: true;
	/** Its result says that something was sent, booked or put into a calendar, and no step did it. */
	notDone?: OutsideDeed;
	/** The files the person has of it. One it made with commands goes from here once it isn't at its place any more. */
	made?: JobFileMade[];
	/** What each of its steps did to the room's files, for the list of all its changes. */
	fileSteps?: FileStep[];
	/** Names of files it made that couldn't be put into the room's folder. */
	notHandedOver?: string[];
	/** Nothing of it has run: its plan was put aside, and can be asked for again. */
	unstarted?: true;
	/** Its report ends where this limit was reached. */
	limitReached?: JobLimit;
	problem?: string;
	createdAt: number;
	startedAt?: number;
	endedAt?: number;
	seen: boolean;
	/** One step a scheduled task left for the person (held-step.ts); `card` asks for it. What went, or would have, stays readable. */
	held?: { /** Written by the person on its card in the chat, which went without a yes (chat-words.ts). */ from?: "chat"; title: string; sent: string; parts?: ShownPart[]; connector: string; newAccount?: true; changed?: true };
	/** A scheduled run, which only has Stop here. */
	scheduled?: true;
}
