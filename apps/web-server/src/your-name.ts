import fs from "node:fs";
import path from "node:path";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { createPersistentAgentInstance, isPersistentAgentArchived, writeFileAtomic } from "./persistent-agent-store.js";
import type { PersonNames } from "./name-in-notes.js";
import { calledBy, nameAsSaid } from "./person-name.js";
import { trimHumanText } from "./room-name.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * The name the person chose in Settings, one for every room.
 *
 * A room writes the name it was made with into its own text, and its memory
 * repeats it. Rewriting all of that would touch every room, also those at work
 * or archived, so the name lives here once and each message tells the room
 * (buildPersistentAgentCurrentIdentitySection). With no file, a room's own
 * text holds and nothing is added to any message.
 */
const FILE_NAME = "your-name.json";
const MAX_NAME_LENGTH = 60;

export type YourName = { name: string; calledBy: string };
/** How many of the names chosen before are kept: a note may still say the person is called one of them. */
const EARLIER_NAMES = 10;

export const yourNamePath = (): string => productAppStatePath(FILE_NAME);

/**
 * A name as it may stand in a room's text, or nothing. The marks that would
 * end the bold around it or start a heading are no part of a name.
 */
function nameFrom(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const name = trimHumanText(value).normalize("NFC");
	return name.length <= MAX_NAME_LENGTH && /\p{L}/u.test(name) && !/[*#<>`_[\]\p{Cc}]/u.test(name) ? name : null;
}

export function readYourName(): YourName | null {
	try {
		const name = nameFrom((JSON.parse(fs.readFileSync(yourNamePath(), "utf8")) as { name?: unknown }).name);
		return name ? { name, calledBy: calledBy(name) } : null;
	} catch {
		// Never chosen, or unreadable: the rooms keep the name they were made with.
		return null;
	}
}

/** The names chosen before the one that holds, newest first. */
function earlierNames(): string[] {
	try {
		const was = (JSON.parse(fs.readFileSync(yourNamePath(), "utf8")) as { was?: unknown }).was;
		return (Array.isArray(was) ? was : []).flatMap((each) => nameFrom(each) ?? []).slice(0, EARLIER_NAMES);
	} catch {
		return [];
	}
}

export function saveYourName(value: unknown): YourName {
	const typed = typeof value === "string" ? trimHumanText(value) : "";
	const refuse = (line: string): never => { throw Object.assign(new Error(line), { statusCode: 400 }); };
	if (!typed) refuse("Type a name.");
	if (typed.length > MAX_NAME_LENGTH) refuse(`Use at most ${MAX_NAME_LENGTH} characters.`);
	const name = nameFrom(typed) ?? refuse("Use letters, without signs such as * or #.");
	const before = readYourName()?.name;
	const was = [...new Set([...(before ? [before] : []), ...earlierNames()])].filter((each) => each !== name).slice(0, EARLIER_NAMES);
	fs.mkdirSync(path.dirname(yourNamePath()), { recursive: true, mode: 0o700 });
	writeFileAtomic(yourNamePath(), `${JSON.stringify({ name, ...(was.length > 0 ? { was } : {}) }, null, 2)}\n`);
	return { name, calledBy: calledBy(name) };
}

/** The name a room was made with where it doesn't stand as the room should say it, or nothing. */
export function repairedName(user: { displayName?: unknown; preferredAddress?: unknown } | undefined): YourName | null {
	const name = nameFrom(user?.displayName), address = nameFrom(user?.preferredAddress) ?? undefined;
	if (!name) return null;
	const said = nameAsSaid(name, address);
	return said.name === name && (!address || said.calledBy === address) ? null : said;
}

/**
 * What the room's person is called now and what they were called before: the name the room was made with, how it called
 * them, and the names chosen in Settings since. None where the room names nobody, or can't be read.
 */
export function personNames(agentIdRaw: string): PersonNames | null {
	let user: { displayName?: unknown; preferredAddress?: unknown } | undefined;
	try {
		user = createPersistentAgentInstance(agentIdRaw).readAgentJson()?.user;
	} catch {
		return null;
	}
	const chosen = isSharedServer() ? null : readYourName();
	const made = nameFrom(user?.displayName), address = nameFrom(user?.preferredAddress) ?? undefined;
	const now = chosen ?? repairedName(user) ?? (made ? { name: made, calledBy: address ?? calledBy(made) } : null);
	if (!now) return null;
	const earlier = chosen ? earlierNames().flatMap((name) => [name, calledBy(name)]) : [];
	const was = [...new Set([made, address, ...earlier])].filter((each): each is string => !!each && each !== now.name && each !== now.calledBy);
	return { ...now, was };
}

/**
 * Where the app's own words at a room's start name the person, as every version wrote them. The name is what stands
 * between the two groups.
 */
const ROLE_NAMES: ReadonlyArray<readonly [line: RegExp, says: "name" | "calledBy"]> = [
	[/^((?:You are \*\*[^\n]*?\*\*, a [^\n]*?\. )?You work with \*\*)([^\n]+?)(\*\* (?:over time|across many sessions)\b)/m, "name"],
	[/^(You are \*\*[^\n]*?\*\* over time, and call them \*\*)([^\n]+?)(\*\*\.)/m, "calledBy"],
	[/^(You work with \*\*[^\n]*?In normal conversation, refer to the user as \*\*)([^\n]+?)(\*\* unless they ask otherwise\.)/m, "calledBy"],
	[/^(Your job is to help )([^\n]+?)( think clearly and follow through)/m, "calledBy"],
	[/^(Durable understanding is still forming\.[^\n]*? works with \*\*)([^\n]+?)(\*\* and normally addresses the user as )/m, "name"],
	[/^(Durable understanding is still forming\.[^\n]*? and normally addresses the user as \*\*)([^\n]+?)(\*\*\.)/m, "calledBy"],
];

/**
 * What a room starts with, naming the person as they are called now. The room's own file and the start text of an open
 * chat keep the name they were written with, and an AI told both names often took the older one. Only the app's own
 * sentences, and only a name the person had here before: what somebody wrote into the role stays.
 */
export function roleNamesNow(text: string, agentIdRaw: string): string {
	const names = personNames(agentIdRaw);
	if (!names || names.was.length === 0) return text;
	return ROLE_NAMES.reduce((out, [line, says]) => out.replace(line, (all, before: string, name: string, after: string) => (names.was.includes(name) ? `${before}${names[says]}${after}` : all)), text);
}

/** Whether the room was made since the name of today was chosen, so none of its notes is from the time of an earlier one. */
export function madeSinceName(agentIdRaw: string): boolean {
	try {
		return Number(createPersistentAgentInstance(agentIdRaw).readAgentJson()?.createdAt) > fs.statSync(yourNamePath()).mtimeMs;
	} catch {
		return false;
	}
}

/** The room's person for the page that shows its notes (notes-to-you.ts). On a shared server nobody: it may be anyone's page. */
export function youOf(agentId: string): { you?: YourName } {
	const names = isSharedServer() ? null : personNames(agentId);
	return names ? { you: { name: names.name, calledBy: names.calledBy } } : {};
}

/** What the room is called now, or nothing. */
export function roomNameOf(agentIdRaw: string): string {
	try {
		return String(createPersistentAgentInstance(agentIdRaw).readAgentJson()?.displayName ?? "");
	} catch {
		return "";
	}
}

/**
 * What a person who has chosen no name is called: the name their first room was made with, for a browser forgets it and
 * the rooms don't. A room made later for somebody else is not a new name for the person, so it never changes this. An
 * archived room is asked only where no other one names anybody.
 */
export function nameInRooms(roomIds: readonly string[]): YourName | null {
	let first: (YourName & { at: number; archived: boolean }) | null = null;
	for (const id of roomIds) {
		try {
			const meta = createPersistentAgentInstance(id).readAgentJson();
			const name = nameFrom(meta?.user?.displayName);
			if (!name) continue;
			const at = Number(meta?.createdAt) || 0, archived = isPersistentAgentArchived(meta);
			if (!first || (archived === first.archived ? at < first.at : first.archived)) first = { ...nameAsSaid(name, nameFrom(meta?.user?.preferredAddress) ?? undefined), at, archived };
		} catch {
			// A room that can't be read names nobody.
		}
	}
	return first && { name: first.name, calledBy: first.calledBy };
}
