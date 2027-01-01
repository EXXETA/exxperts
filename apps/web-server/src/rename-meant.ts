import path from "node:path";
import { FILE_NAMED } from "./files-asked.js";
import { type BranchEntry, lastOwnWords } from "./room-web-reader.js";

/**
 * A file the person wants renamed, where the AI writes a new one instead. Told "Rename it to greeting.txt", a small AI
 * wrote the same words under the new name, or none at all, and said "renamed", with the old file still there. Without
 * commands a room has no other way to do it. So the app takes such a write for what it is and renames the file.
 */

const RENAMES = /(?<!\p{L})(?:renam(?:e|ed|ing)|umbenenn\p{L}*|umzubenennen|benenn\p{L}*(?!\p{L}).{0,80}(?<!\p{L})um|nenn\p{L}*(?!\p{L}).{0,80}(?<!\p{L})um(?= (?:in|zu|auf)(?!\p{L})|\W*$)|renomm\p{L}*|ren[oó]mbr\p{L}*|rinomin\p{L}*|(?:change|ändere?|change[rsz]?|c[aá]mbia\p{L}*) (?:its|the|den|son|le|el|il|su) (?:file ?)?(?:name|namen|dateinamen|nom|nombre|nome))(?!\p{L})/iu;
/** The old one is to stay, or it is no order at all. */
const NOT_SO = /(?<!\p{L})(?:cop(?:y|ies)|keep|don['’]?t|not|never|kopie\p{L}*|behalt\p{L}*|nicht|garde\p{L}*|pas|copia\p{L}*|conserva\p{L}*|no|non|mantieni)(?!\p{L})|^(?:how|why|did|have|has|was|wie|warum|hast|comment|pourquoi|as-tu|cómo|por qué|come|perché|hai)(?!\p{L})/iu;
/** Longer messages hold such words as part of what was pasted in. */
const ASKED_MAX = 400;

const same = (one: string, other: string): boolean => path.basename(one).toLowerCase() === path.basename(other).toLowerCase();

/** Whether the person's last message asks for a file to be renamed. */
export function asksToRename(branch: readonly BranchEntry[]): boolean {
	const words = lastOwnWords(branch).trim();
	return words.length <= ASKED_MAX && RENAMES.test(words) && !NOT_SO.test(words);
}

/** The file that is to have the name of this write: the other one the message names, else the one the room wrote last. Null where the write is meant as one. */
export function renameMeant(branch: readonly BranchEntry[], file: string): string | null {
	if (!asksToRename(branch)) return null;
	const names = [...new Set([...lastOwnWords(branch).matchAll(FILE_NAMED)].map(([, name]) => name!))];
	if (!names.some((name) => same(name, file))) return null;
	const others = names.filter((name) => !same(name, file));
	if (others.length > 1) return null;
	if (others[0]) return path.join(path.dirname(file), others[0]);
	const written = branch.flatMap(({ type, message }) => (type === "message" && message?.role === "assistant" && Array.isArray(message.content) ? message.content as any[] : []))
		.filter((part) => part?.type === "toolCall" && ["write", "edit"].includes(part.name) && typeof part.arguments?.path === "string" && !same(part.arguments.path, file)).at(-1);
	return written ? String(written.arguments.path) : null;
}
