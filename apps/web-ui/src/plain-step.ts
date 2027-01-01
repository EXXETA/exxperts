import { lastName } from "./step-lines";
import { byName } from "./by-name";
import { plural, t } from "./words";

// What the chat says a room searched for. A search is written for a program: "location|live|town", "**/*{nov,november}*.csv".
// The line says it only where it reads as words, and otherwise what was looked through. The search itself stands where the
// step is opened to the letter (work-card.tsx, Exactly). Pure functions only.

const WORDS = /^[\p{L}\p{N}\p{M} _'’.,:&€£%@/-]{1,60}$/u;
const isWords = (text: string): boolean => WORDS.test(text) && /[\p{L}\p{N}]/u.test(text);

/** The words a search looked for, each on its own: "a|b" is two. Empty where any part of it isn't words. */
export function searchedWords(pattern: unknown): string[] {
	if (typeof pattern !== "string") return [];
	let text = pattern.trim().replace(/^\(\?[a-z]+\)/, "").replace(/\\b/g, "").replace(/\\([.\-/' ])/g, "$1");
	const inside = /^\((?:\?:)?([^()]*)\)$/.exec(text);
	if (inside) text = inside[1]!;
	const parts = text.split("|").map((part) => part.trim().replace(/^\^|\$$/g, "").trim()).filter(Boolean);
	return parts.every(isWords) ? [...new Set(parts)] : [];
}

/** A file or folder by its name, or "" where the name is a pattern or a program's variable. */
const plainName = (path: unknown): string => {
	const name = typeof path === "string" ? lastName(path.trim()) || path.trim() : "";
	return /^\.*$/.test(name) || /[*?{}[\]$`|\\<>]/.test(name) ? "" : name;
};

export interface Says { verbs: [string, string, string]; name: string; where?: string }

/** A search in the files, by the one thing it looked for, or by what it looked through. */
export function searchSays(pattern: unknown, path: unknown): Says {
	const words = searchedWords(pattern);
	const where = plainName(path);
	if (words.length === 1) return { verbs: ["Searching for", "Searched for", "Couldn't search for"], name: `“${words[0]}”`, where: where || undefined };
	return { verbs: ["Looking through", "Looked through", "Couldn't look through"], name: where || t("the files") };
}

/** A search for the places that say something. Its many words, in several languages, are written for the search; a few read as what was looked for. */
export const placesSays = (words: unknown, path: unknown): Says =>
	searchSays(typeof words === "string" && words.trim().split(/\s+/).length <= 4 ? words : "", path);

/** A search for files by their names: "budget.csv", "CSV files", "files named “budget”". */
export function findSays(glob: unknown): Says {
	const verbs: Says["verbs"] = ["Looking for", "Looked for", "Couldn't look for"];
	const last = typeof glob === "string" ? glob.trim().split("/").at(-1)! : "";
	if (isWords(last)) return { verbs, name: last };
	const kind = /^\*\.([a-z0-9]{1,5})$/i.exec(last)?.[1];
	if (kind) return { verbs, name: t("{kind} files", { kind: kind.toUpperCase() }) };
	const named = /^\*?([^*]+)\*(?:\.[a-z0-9]{1,5})?$/i.exec(last)?.[1] ?? "";
	if (isWords(named)) return { verbs, name: t("files named “{name}”", { name: named.replace(/^[ ._-]+|[ ._-]+$/g, "") }) };
	return { verbs: ["Looking through", "Looked through", "Couldn't look through"], name: t("the files") };
}

/** What was searched on the web, without the marks a search machine reads: quotes, OR, "site:". */
export function webQuery(query: unknown): string {
	const text = typeof query === "string" ? query : "";
	const site = /(?:^|\s)site:(\S+)/i.exec(text)?.[1]?.replace(/^www\./, "");
	const words = text.replace(/(?:^|\s)-?(?:site|filetype|inurl|intitle|after|before):\S+/gi, " ").replace(/["“”()|]|\b(?:OR|AND)\b/g, " ").replace(/\s+/g, " ").trim();
	return (!site ? words : words ? t("{words} on {site}", { words, site }) : t("on {site}", { site })).slice(0, 120);
}

/** Commands of one word that a sentence says better; any other is "a command". */
const KNOWN_COMMANDS: Record<string, [string, string, string, string]> = byName({
	mkdir: ["Making", "Made", "Couldn't make", t("a folder")],
	cp: ["Copying", "Copied", "Couldn't copy", t("files")],
	mv: ["Moving", "Moved", "Couldn't move", t("files")],
	rm: ["Deleting", "Deleted", "Couldn't delete", t("files")],
});
const TESTS = /^(?:(?:npm|pnpm|yarn|go|cargo|dotnet)(?: run)? test|pytest)$/;

/** What a command did, by its program. */
export function programSays(program: string): Says {
	const known = KNOWN_COMMANDS[program];
	if (known) return { verbs: [known[0], known[1], known[2]], name: known[3] };
	return { verbs: ["Running", "Ran", "Couldn't run"], name: TESTS.test(program) ? t("the tests") : t("a command") };
}

/** The files a command read or listed, where their names are names. */
export const fileSays = (files: readonly string[]): string => (files.length > 1 ? plural(files.length, "{n} file|{n} files") : plainName(files[0]) || t("the files"));
/** A bare drive ("C:") sounds as if the whole computer were gone through. */
export const folderSays = (folder: string): string => (/^(?:[a-z]:)?[\\/]*$/i.test(folder) ? "" : plainName(folder)) || t("the folder");

/** What a search found, by file: the lines a person can read, without the numbers in front of them. */
export function foundIn(result: string): { file: string; lines: string[] }[] | null {
	const files = new Map<string, string[]>();
	for (const row of result.split("\n")) {
		if (!row.trim() || /^(?:\[|\()/.test(row.trim())) continue;
		const [, file, line] = /^(.{1,300}?)(?::|-)\d+(?::|-) ?(.*)$/.exec(row) ?? [];
		if (file === undefined || line === undefined) return null;
		files.set(file, [...(files.get(file) ?? []), line.trim()]);
	}
	return files.size > 0 ? [...files].map(([file, lines]) => ({ file, lines: lines.filter(Boolean) })) : null;
}

/** What a search for places found, by file. An empty line stands between two places, and what follows the last is written for the model. */
export function placesIn(result: string): { file: string; lines: string[] }[] | null {
	const files = new Map<string, string[]>();
	for (const place of result.split("\n\n")) {
		const [, file, text] = /^(.{1,300}?):\d+: ([\s\S]*)$/.exec(place) ?? [];
		if (file === undefined || text === undefined) continue;
		const words = text.replace(/^\[(page|slide|sheet) ([^\]]*)\]\s*/, (_, kind: string, which: string) => `${kind === "page" ? t("Page {n}", { n: which }) : kind === "slide" ? t("Slide {n}", { n: which }) : t("Sheet {name}", { name: which })} · `).replace(/\s+/g, " ").trim();
		files.set(file, [...(files.get(file) ?? []), words]);
	}
	return files.size > 0 ? [...files].map(([file, lines]) => ({ file, lines })) : null;
}

/** A connector's tool as words: "getUserProfile" and "get-user-profile" are "Get user profile". */
export function plainTool(name: string | null): string | null {
	if (!name) return null;
	const words = name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
	return words ? `${words.charAt(0).toUpperCase()}${words.slice(1).toLowerCase()}` : null;
}
