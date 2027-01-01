// The line while a room works names what the person gets, not how the room gets there. It says only what a step shows for
// certain: the kind of file its command is about, or the words it searches for. Nothing known here is null.

import type { ChatItem } from "./types";
import { webQuery } from "./plain-step";
import { isCommandStep } from "./step-lines";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** A file of the kind by its ending, or the library that is for this kind alone. */
const KINDS: ReadonlyArray<[RegExp, string]> = [
	[/\bdocx\b/i, "Working on the Word file"],
	[/\bpptx(?:genjs)?\b/i, "Working on the slides"],
	[/\b(?:xlsx|openpyxl|xlsxwriter|exceljs)\b/i, "Working on the spreadsheet"],
	[/\.pdf\b|\b(?:reportlab|weasyprint|pypdf|pdfkit)\b/i, "Working on the PDF"],
	[/\b(?:matplotlib|seaborn|plotly)\b/i, "Working on the chart"],
];
const INSTALLS = /\b(?:pip3?|npm|pnpm|yarn)\s+(?:install|i|add)\b/;

const commandOf = (item: ToolItem): string => (isCommandStep(item.name) ? String(item.args?.command ?? "") : "");

/** What a command that only gets a library is for. */
export const installs = (item: ToolItem): boolean => INSTALLS.test(commandOf(item));

/** The file the newest command that names one is about; a command that names two kinds, as one turned into the other, tells neither. */
export function fileWorkedOn(steps: ReadonlyArray<{ item: ToolItem }>): string | null {
	for (const { item } of [...steps].reverse()) {
		const kinds = KINDS.filter(([names]) => names.test(commandOf(item)));
		if (kinds.length > 0) return kinds.length === 1 ? kinds[0]![1] : null;
	}
	return null;
}

const SEARCH_CHARS = 48;
/** A search by its words, where they fit the line whole. */
export function searchNow(item: ToolItem): string {
	const words = webQuery(item.args?.query);
	return words && words.length <= SEARCH_CHARS ? `Searching for ${words}` : "Searching the web";
}
