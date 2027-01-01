import { broughtMark } from "./memory-brought.js";

/**
 * A note's words as the app itself puts them in front of the room, given back with what stands around them. A room that
 * searched first copied the search's head line with the note, "Boat sale · in memory, saved 2026-12-24" and "- Osric may
 * buy the Kittiwake in spring" under it: no note says that, so nothing was deleted, twice.
 *
 * Only what the app writes comes off, and only for a quote that names no note as it stands: a head of a note in memory
 * (memory-search-sources.ts; never one of an archived note, which is not in memory), and the mark behind a note brought in
 * from elsewhere or one of two that disagree (memory-entries.ts). What is left still has to name its note.
 */
const FROM = broughtMark("@").replace("@", String.raw`[^\n]{1,60}?`);
const HEAD = new RegExp(String.raw`^[ \t>*#"'“„]*(?:Notes[ \t*:]*\n\s*)?(?:[^\n]{1,200}? · )??(?:\d{4}-\d{2}-\d{2} · )?in memory, (?:saved \d{4}-\d{2}-\d{2}|date unknown)(?:, ${FROM})?(?=[\s*:"'”]|$)[ \t*:"'”]*`, "gmu");
const BEHIND = new RegExp(String.raw`[ \t]*\((?:${FROM}|learned \d{4}-\d{2}-\d{2}(?:; [^()\n]{1,160})?)\)(?=[ \t]*$)`, "gmu");

/** What opens and closes a search's result. */
const ENVELOPE = /\[\/MEMORY RECALL\]|\[MEMORY RECALL: [^\]\n]*\]/gu;

/** The notes' words in a quote without what the app put around them: one for each head in it. None where the app put nothing there. */
export function withoutWhatTheAppAdds(quote: string): string[] {
	const text = String(quote ?? "");
	const pieces = text.replace(ENVELOPE, "").split(HEAD).map((piece) => piece.replace(BEHIND, "").trim()).filter(Boolean);
	return pieces.length === 1 && pieces[0] === text.trim() ? [] : pieces;
}
