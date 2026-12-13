// A task set to "Only tell me when there's something new": its run is asked to
// say so when there is nothing to tell. Such an answer stays with the run
// (scheduled-prompt-background-artifacts.ts) and leaves nothing in the chat:
// the conversation steps back to before the run, so the model never reads it
// either, and no learn does. A task told every time, in a conversation that holds such a request, is told that it
// doesn't apply to its run; no run's message shows the mark.

import * as fs from "node:fs";
import type { SessionEntry, SessionManager } from "@exxeta/exxperts-runtime";

const NOTHING_NEW = "NOTHING_NEW";
const NOTHING_NEW_WITHOUT_WORDS = "Nothing new.";
// Written right after the step back: the session file reopens on its last entry.
const NOTHING_NEW_LEFT = "scheduled-run-nothing-new";

/** What the run reads after its task. */
export const TELL_ONLY_NEW_REQUEST = `The person only wants to hear about this task when there is something new. "New" means something this conversation hasn't told them yet. If there is nothing new, or the task's condition isn't met, make the first line of your final answer exactly ${NOTHING_NEW}, then say in one sentence what you checked. If there is anything new, or you couldn't do the task, answer as usual and don't write ${NOTHING_NEW}.`;

/**
 * What a run of a task told every time reads after its task when its conversation holds an only-new run's request, which
 * would otherwise lead its model to write the mark. It never names the mark, which a model then repeats.
 */
export const TELL_EVERY_TIME_REQUEST = "The person wants to hear about this task every time it runs. Earlier requests in this conversation to stay quiet when there is nothing new do not apply to this run.";
const ONLY_NEW_OPENING = TELL_ONLY_NEW_REQUEST.slice(0, TELL_ONLY_NEW_REQUEST.indexOf(".") + 1);

/** Whether a conversation's live path (`SessionManager.getBranch`) holds a message with an only-new run's request. */
export function pathAsksOnlyNew(path: readonly SessionEntry[]): boolean {
	return path.some((entry) => {
		if (entry.type !== "message") return false;
		const { role, content } = entry.message as { role?: unknown; content?: unknown };
		const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("") : "";
		return role === "user" && text.includes(ONLY_NEW_OPENING);
	});
}

/** What the run's last message says under the mark that there is nothing new; undefined for an answer to tell. */
export function nothingNewIn(lastMessage: string): string | undefined {
	const [first = "", ...rest] = lastMessage.trim().split("\n");
	if (first.replace(/[*`#_.\s]/g, "") !== NOTHING_NEW.replace("_", "")) return undefined;
	return rest.join("\n").trim() || NOTHING_NEW_WITHOUT_WORDS;
}

/** A run's message as the chat and the Scheduled page show it: without a first line that is the mark, only the mark as "Nothing new.". */
export function messageWithoutMark(message: string): string {
	return nothingNewIn(message) ?? message;
}

/**
 * Steps the ended run's session back to `leafBefore`, a summary the run's turn wrote included: the conversation before
 * the run is all still on that branch, so nothing of hers is lost, and the next turn shortens it again if it must.
 */
export function stepBackBeforeRun(manager: SessionManager, leafBefore: string | null): void {
	if (leafBefore === null) manager.resetLeaf();
	else manager.branch(leafBefore);
	manager.appendCustomEntry(NOTHING_NEW_LEFT, {});
}

/**
 * Whether the path a session file reopens on, from its last entry back to its first, holds a message of the person's
 * or the model's: a run stepped back has its own turn in the file, off that path. A missing file holds none; one that
 * can't be read, a line that can't be, or an entry without its id counts as holding one.
 */
export function livePathHasTurns(file: string): boolean {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ENOENT";
	}
	type Entry = { type?: unknown; parentId?: unknown; message?: { role?: unknown } };
	const byId = new Map<string, Entry>();
	let leaf: string | undefined;
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		let entry: (Entry & { id?: unknown }) | null;
		try {
			entry = JSON.parse(line);
		} catch {
			return true;
		}
		if (entry?.type === "session") continue;
		if (typeof entry?.id !== "string") return true;
		byId.set(entry.id, entry);
		leaf = entry.id;
	}
	const seen = new Set<string>();
	for (let id = leaf; id !== undefined && !seen.has(id); ) {
		seen.add(id);
		const entry = byId.get(id);
		if (entry?.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant")) return true;
		id = typeof entry?.parentId === "string" ? entry.parentId : undefined;
	}
	return false;
}
