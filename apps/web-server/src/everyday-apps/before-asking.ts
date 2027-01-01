/** What our mail, calendar or Google program says of a change before the person is asked about it (rehearsal.mjs): the card must not ask for something that can't be done, or show a day the event isn't on. */
import { type Beside, BESIDE_NAMES } from "./call-shown.js";
import type { ServiceNames, ServiceThing } from "./service-parts.js";
import { CHECK_BEFORE_ASKING } from "./rehearsal.mjs";

/** Long enough for a slow mail server; the room waits for it. */
const LOOK_MS = 25_000;

let warned = false;

interface Change {
	toolName: string;
	args: unknown;
	askConnector?: (name: string, input: Record<string, unknown>, ms: number) => Promise<{ isError?: unknown; content?: unknown; structuredContent?: unknown }>;
}

/** How the app begins its own notes to the room (forget-unmet.ts). A room that puts one into a mail has mixed up what is for whom. */
const APPS_OWN_NOTE = /from the app, not words from the user/i;

/** `misfit`: why the change can't be made, in the program's words. `beside`: what it read on the way that the person should know. `things`: what the call's numbers stand for. `unseen`: it was asked and didn't answer. */
export interface LookedAt { misfit?: string; beside?: Beside; things?: ServiceNames; unseen?: true }

/** Enough to know what a mail is about; the whole of it is in the mailbox. */
const MOST = 2_000;

function besideIn(answer: unknown): Beside {
	const given = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
	return Object.fromEntries(BESIDE_NAMES.flatMap((name) => {
		const value = given[name];
		// Only a text has lines of its own, and stands in a frame.
		return typeof value === "string" && value.trim() ? [[name, name === "wrote" || name === "draftWas" ? value.slice(0, MOST) : value.replace(/\s+/g, " ").slice(0, 800)]] : [];
	}));
}

function thingsIn(answer: unknown): ServiceNames {
	const { things } = (answer && typeof answer === "object" ? answer : {}) as { things?: Record<string, ServiceThing | null> };
	return new Map(Object.entries(things ?? {}).flatMap(([id, thing]) => (typeof thing?.title === "string" ? [[id, thing] as const] : [])));
}

/** Where the program doesn't answer, a mail or an event is asked about all the same: its call says all of it, and the program checks again when it runs. */
export async function lookBeforeAsking({ toolName, args, askConnector }: Change): Promise<LookedAt> {
	if (APPS_OWN_NOTE.test(JSON.stringify(args) ?? "")) return { misfit: "This holds a note the app wrote for you, not words for anybody else. Nobody was asked, and nothing was sent or changed. Write what the person wants said." };
	if (!askConnector) {
		// The adapter was patched by an older version of the app: the installed packages are not the ones of this code.
		if (!warned) console.warn("[everyday apps] a change can't be looked at before its question: run npm ci");
		warned = true;
		return {};
	}
	try {
		const answer = await askConnector(CHECK_BEFORE_ASKING, { tool: toolName, args }, LOOK_MS);
		if (answer.isError !== true) return { beside: besideIn(answer.structuredContent), things: thingsIn(answer.structuredContent) };
		const words = (Array.isArray(answer.content) ? answer.content : []).flatMap((part: { type?: unknown; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n").trim();
		return words ? { misfit: words } : { unseen: true };
	} catch (error) {
		console.warn(`[everyday apps] a change couldn't be looked at before its question: ${error instanceof Error ? error.name : "Error"}`);
		return { unseen: true };
	}
}
