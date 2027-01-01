// What a room's memory file holds before anyone filled it, in words a room may repeat. The file keeps its own (the
// update of old notes, the page and every save's fingerprint know them): only what the room reads is put this way.

/** The paragraph a new room's memory starts with (persistent-agent-constitution.ts), with the two names it holds. */
const NEW_ROOM_LINE = /^Durable understanding is still forming\. What is known so far comes from the scaffolded identity: \*\*[^\n]*?\*\* works with \*\*([^\n]*?)\*\* and normally addresses the user as \*\*([^\n]*?)\*\*\.[ \t]*(?=\r?$)/m;
const NO_SUMMARIES_LINE = /^No checkpointed sessions yet\.[ \t]*(?=\r?$)/m;

const NO_SUMMARIES_YET = "No summaries of earlier chats yet.";
const NOTHING_YET = "Nothing yet.";
/** The line a start text ends its notes with where some were left out to fit; the topics left out may follow it. */
export const MORE_NOTES_LINE = "Not all of this room's notes are shown here: memory_recall finds the others when they are needed.";

/** Asked "What do you know about me?" on the first day, a room read these lines out as they stood. */
export function inPlainWords(memory: string): string {
	return memory
		.replace(NEW_ROOM_LINE, (_line, name: string, calledBy: string) => {
			const known = name.trim() ? `The user's name is **${name}**${calledBy.trim() && calledBy !== name ? `, and they like to be called **${calledBy}**` : ""}. ` : "";
			return `${known}${known ? "Where nothing else stands in these notes, that is all you know about them so far." : "Where nothing stands in these notes, you know nothing about the user yet."}`;
		})
		.replace(NO_SUMMARIES_LINE, NO_SUMMARIES_YET);
}

/** What the app itself writes under Chronos (persistent-agent-constitution.ts, persistent-agent-memory-files.ts). */
const APP_LINE = /^- (?:Current scaffold timestamp|Persistent agent id|Agent display name|Lifecycle state|Last (?:checkpoint|consolidation|review|edit)(?: at)?): /;

/** The heading a desktop room's memory stands under in its start text. A forget looks for the memory by it (room-word-places.ts, named-days.ts). */
export const NOTES_HEADING = "# What you know";
/** Where the room's memory holds something to do, and what earlier chats left that is not a note yet. */
const OPEN_ITEMS_HEADING = "## Open items";
export const EARLIER_CHATS_HEADING = "## Earlier conversations";
const FILE_PARTS: Readonly<Record<string, string>> = { "Chronos": "", "Deep Memory": "", "Active Items": OPEN_ITEMS_HEADING, "Recent Context": EARLIER_CHATS_HEADING };

/**
 * A room's memory, as the boot renders it from the file, without the file's own form: what only the app keeps there
 * (the schema line, ids and times under Chronos) stays out; a part that holds nothing has no heading, and the rest go
 * by names a room may repeat. Only the start text is written so; the file keeps its headings.
 */
export function asRoomReads(memory: string): string {
	const eol = memory.includes("\r\n") ? "\r\n" : "\n";
	const parts: Array<{ heading: string; lines: string[] }> = [{ heading: "", lines: [] }];
	const met = new Set<string>();
	let chronos = false;
	for (const line of memory.split(/\r?\n/)) {
		const name = /^## (.+?)[ \t]*$/.exec(line)?.[1];
		if (name !== undefined) {
			// The file has each of its parts once: the same words again are somebody's own heading.
			const mine = name in FILE_PARTS && !met.has(name) ? FILE_PARTS[name] : line;
			met.add(name);
			chronos = name === "Chronos" && mine === "";
			parts.push({ heading: mine, lines: [] });
		} else if (!(chronos && APP_LINE.test(line)) && !/^<!--\s*exxeta:l1b\b[^>]*-->[ \t]*$/.test(line)) parts.at(-1)!.lines.push(line);
	}
	// What says that notes were left out is about all of them, not the last part.
	const last = parts.at(-1)!.lines;
	while (last.length > 0 && last.at(-1)!.trim() === "") last.pop();
	const more = last.at(-1)?.startsWith(MORE_NOTES_LINE) ? [last.pop()!] : [];
	const shown = parts.map(({ heading, lines }) => {
		const text = lines.join(eol).replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
		return text === "" || (heading === EARLIER_CHATS_HEADING && text === NO_SUMMARIES_YET) ? "" : `${heading ? `${heading}${eol}${eol}` : ""}${text}`;
	}).filter(Boolean);
	return [NOTES_HEADING, ...more, ...(shown.length > 0 ? shown : [NOTHING_YET])].join(`${eol}${eol}`) + eol;
}
