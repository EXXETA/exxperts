// What the person and the room wrote right before the part of a chat a learn reads.
//
// A learn runs minutes after the last answer, so a chat is often taken up again in the middle of a matter: "he's staying
// with us from 2 January" was noted as "A guest stays from 2 January", because who "he" is stood in the message an
// earlier learn had read. The last few messages are shown once more, to understand the new ones by and not to note.

import { maskSecrets } from "./memory-learn-mask.js";
import { confidencesIn } from "./told-in-confidence.js";

export interface BeforeRow { entryId: string; ts: number; who: "person" | "assistant" | "read" | "summary"; text: string; typed?: string }

const ROWS = 4;
const ROW_CHARS = 400;

/** The rows a conversation's last learn read, by its id: only what a learn has read already is shown again. Gone with a restart, and with a forget. */
const LAST_READ = new Map<string, readonly string[]>();
const LAST_READ_MOST = 200;

export function readByLearn(conversationId: string, entryIds: readonly string[]): void {
	LAST_READ.delete(conversationId);
	if (entryIds.length > 0) LAST_READ.set(conversationId, entryIds.slice(-ROWS * 3));
	for (const oldest of LAST_READ.keys()) {
		if (LAST_READ.size <= LAST_READ_MOST) break;
		LAST_READ.delete(oldest);
	}
}
export const wasReadByLearn = (conversationId: string): ReadonlySet<string> => new Set(LAST_READ.get(conversationId) ?? []);

export const JUST_BEFORE_HEADING = "## Just before";

/**
 * The text of it, or "". `rows`: what was read before the part, oldest first; `next`: the person's first message of the
 * part, which may say of the one before that it stays between them. With a word told in confidence among them, none is shown.
 */
export function justBeforeText(rows: readonly BeforeRow[], next: string): string {
	const last = rows.filter((row) => (row.who === "person" ? (row.typed ?? "").trim() !== "" : row.who === "assistant" && row.text.trim() !== "")).slice(-ROWS);
	if (!last.some((row) => row.who === "person")) return "";
	const said = last.map((row, i) => ({ ref: `B${i + 1}`, who: row.who, text: row.who === "person" ? row.typed! : row.text, ...(row.who === "person" ? { typed: row.typed! } : {}) }));
	const { words, whole, promised } = confidencesIn(said, next ? [next] : []);
	if (words.length > 0 || whole.size > 0 || promised) return "";
	const cut = (text: string) => { const line = maskSecrets(text).replace(/\s+/g, " ").trim(); return line.length > ROW_CHARS ? `${line.slice(0, ROW_CHARS)} …` : line; };
	return [
		JUST_BEFORE_HEADING,
		"",
		"Read already, and shown only so you know who or what the chat below means by \"he\", \"it\" or \"the second one\". Note nothing that stands only here.",
		"",
		...said.map((row) => `${row.who}: ${cut(row.text)}`),
	].join("\n");
}
