/**
 * Messages a person writes again and again, kept under a name to be put in the message box from its "/" list. One list for
 * the whole app; no room and no AI reads it, only the message a person makes of one is sent.
 *
 * File: saved-prompts.json in the app's own data = { "schemaVersion": 1, "prompts": [{ "id", "name", "text" }] }, newest
 * last. One that is there and can't be read is never written over.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";

export interface SavedPrompt { id: string; name: string; text: string }

export const SAVED_PROMPT_NAME_CHARS = 60;
export const SAVED_PROMPT_TEXT_CHARS = 20_000;
export const SAVED_PROMPTS_MOST = 200;

export const savedPromptsPath = (): string => productAppStatePath("saved-prompts.json");

const refused = (words: string) => Object.assign(new Error(words), { statusCode: 400 });

const isPrompt = (value: unknown): value is SavedPrompt => {
	const one = value as Partial<SavedPrompt> | null;
	return typeof one?.id === "string" && one.id !== "" && typeof one.name === "string" && one.name !== "" && typeof one.text === "string" && one.text.trim() !== "";
};

function parsed(text: string): SavedPrompt[] {
	const stored = JSON.parse(text) as { schemaVersion?: unknown; prompts?: unknown } | null;
	if (stored?.schemaVersion !== 1 || !Array.isArray(stored.prompts)) throw new Error("saved-prompts.json holds something else");
	return stored.prompts.filter(isPrompt).map(({ id, name, text: words }) => ({ id, name, text: words }));
}

/** Throws where the file is there and can't be read. */
export function readSavedPrompts(): SavedPrompt[] {
	let text: string;
	try {
		text = fs.readFileSync(savedPromptsPath(), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	return parsed(text);
}

function write(prompts: readonly SavedPrompt[]): SavedPrompt[] {
	ensureProductAppStateRoot();
	writeFileAtomic(savedPromptsPath(), `${JSON.stringify({ schemaVersion: 1, prompts }, null, "\t")}\n`, { mode: 0o600 });
	return [...prompts];
}

const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** The name one gets that was given none: its first words, whole. */
export function nameFromPrompt(text: string): string {
	const words = oneLine(text).split(" ");
	let name = words[0]!.slice(0, SAVED_PROMPT_NAME_CHARS);
	for (const word of words.slice(1)) {
		if (name.length + 1 + word.length > 36) break;
		name += ` ${word}`;
	}
	return name.replace(/[\s,;:.–-]+$/u, "") || name;
}

/** Saves a new one, or what changed in the one of this id. A name or words not sent stay as they are: another window may have changed them since. */
export function savePrompt(sent: { id?: unknown; name?: unknown; text?: unknown }): SavedPrompt[] {
	const prompts = readSavedPrompts(), before = prompts.find((prompt) => prompt.id === sent.id);
	if (typeof sent.id === "string" && !before) throw Object.assign(new Error("This prompt was deleted meanwhile."), { statusCode: 404 });
	const asked = { ...before, ...sent }, text = typeof asked.text === "string" ? asked.text.trim() : "";
	if (!text) throw refused("Write the prompt first.");
	if (text.length > SAVED_PROMPT_TEXT_CHARS) throw refused(`A prompt can have up to ${SAVED_PROMPT_TEXT_CHARS.toLocaleString("en-US")} characters.`);
	const name = (typeof asked.name === "string" ? oneLine(asked.name).slice(0, SAVED_PROMPT_NAME_CHARS).trim() : "") || nameFromPrompt(text);
	if (before) return write(prompts.map((prompt) => (prompt === before ? { id: prompt.id, name, text } : prompt)));
	if (prompts.length >= SAVED_PROMPTS_MOST) throw refused(`You have ${SAVED_PROMPTS_MOST} saved prompts, the most there can be. Delete one first.`);
	return write([...prompts, { id: randomUUID(), name, text }]);
}

export function deletePrompt(id: string): SavedPrompt[] {
	const prompts = readSavedPrompts();
	return prompts.some((prompt) => prompt.id === id) ? write(prompts.filter((prompt) => prompt.id !== id)) : prompts;
}

/** Those of a copy brought in, where there are none here. */
export function takeSavedPrompts(text: string): void {
	const prompts = parsed(text).filter((prompt) => prompt.text.length <= SAVED_PROMPT_TEXT_CHARS).slice(0, SAVED_PROMPTS_MOST);
	if (prompts.length > 0) write(prompts.map((prompt) => ({ ...prompt, name: oneLine(prompt.name).slice(0, SAVED_PROMPT_NAME_CHARS) || nameFromPrompt(prompt.text) })));
}
