// The saved prompts in the "/" list of a room's message box: read, saved and deleted (web-server saved-prompts.ts), which
// of them the typed text fits, and what a pick puts in the box. components/saved-prompts.tsx draws them.
import { fetchJson } from "./api";
import type { SavedPrompt } from "../../web-server/src/saved-prompts";

export type { SavedPrompt };
type Answer = { prompts: SavedPrompt[] };

const JSON_BODY = { "Content-Type": "application/json" };
export const fetchSavedPrompts = async (): Promise<SavedPrompt[]> => (await fetchJson<Answer>("/api/saved-prompts")).prompts;
/** A new one, or what the person changed in the one of this id. */
export const keepPrompt = async (prompt: { id?: string; name?: string; text?: string }): Promise<SavedPrompt[]> => (await fetchJson<Answer>("/api/saved-prompts", { method: "POST", headers: JSON_BODY, body: JSON.stringify(prompt) })).prompts;
export const dropPrompt = async (id: string): Promise<SavedPrompt[]> => (await fetchJson<Answer>(`/api/saved-prompts/${encodeURIComponent(id)}`, { method: "DELETE" })).prompts;

/** Those the text typed after the "/" fits, ignoring case: names that start with it first, then names that hold it. */
export function fittingPrompts(prompts: readonly SavedPrompt[], query: string): SavedPrompt[] {
	const needle = query.toLowerCase(), at = (prompt: SavedPrompt) => prompt.name.toLowerCase().indexOf(needle);
	return [...prompts.filter((prompt) => at(prompt) === 0), ...prompts.filter((prompt) => at(prompt) > 0)];
}

/** The row that saves and changes them stands at the end of the whole list, and for who types what it is called. */
export const offersToSave = (query: string): boolean => query === "" || (query.length > 2 && ["save", "edit", "prompts"].some((word) => word.startsWith(query.toLowerCase())));

/** A blank to fill in, written {client}: a few words in braces on one line, so that code in a prompt is none. */
const BLANK = /\{[\p{L}\p{N}][^{}\n":;=]{0,58}\}/gu;

/** The first blank from `from` on, as its place in the text. */
export function nextBlank(text: string, from: number): { start: number; end: number } | null {
	for (const blank of text.matchAll(BLANK)) if (blank.index >= from) return { start: blank.index, end: blank.index + blank[0].length };
	return null;
}

/** The draft after a pick: the prompt in the place of what was typed up to the caret, before what else stood there. Its first blank is
 * marked, so that typing fills it; without one the caret goes after the prompt. */
export function draftAfterPrompt(draft: string, caret: number, text: string): { draft: string; start: number; end: number } {
	const rest = withoutSlash(draft, caret), blank = nextBlank(text, 0);
	return { draft: text && rest ? `${text}\n\n${rest}` : text || rest, ...(blank ?? { start: text.length, end: text.length }) };
}

/** What stands in the box behind the "/" and what was typed after it: a word the "/" was put right in front of stays whole. */
export const withoutSlash = (draft: string, caret: number): string => draft.slice(caret).trimStart();
