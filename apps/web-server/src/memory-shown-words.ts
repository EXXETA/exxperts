// A note as a person reads it: its words alone. For the server and the page alike, so this file imports nothing of Node.
// Display only: what the memory file and the model's prompt hold is never changed by anything here.

import { languageByLetters, likelyLanguage } from "./written-language.js";

/** The paragraph a new room's memory starts with (persistent-agent-constitution.ts): for the room, never for a person. */
const SCAFFOLD_PARAGRAPH = /^\s*(?:[-*•]\s+)?(?:Durable understanding is still forming\b|What is known so far comes from the scaffolded identity\b).*$/;

/** Whether a note is that paragraph and nothing else, wherever in the memory it stands and whether or not it has an id. */
export function isScaffoldText(text: string): boolean {
	const lines = text.split(/\r?\n/).filter((line) => line.trim());
	return lines.length > 0 && lines.every((line) => SCAFFOLD_PARAGRAPH.test(line));
}

/** The text without that paragraph's line. */
export function withoutScaffold(text: string): string {
	return text.split("\n").filter((line) => !SCAFFOLD_PARAGRAPH.test(line)).join("\n");
}

/**
 * One line's words without Markdown's marks: bold and italic stars, code ticks, a heading's #, a quote's >, a struck
 * line's ~~; a link keeps its words and its address. A star or an underline that is part of the words stays: "5 * 3",
 * "2*3*4", "*.csv", "snake_case".
 */
export function withoutMarks(line: string): string {
	return line
		.replace(/^(\s*)(?:#{1,6}|>)\s+/, "$1")
		.replace(/!?\[([^\]]+)\]\((https?:[^\s)]+)\)/g, (_all, words: string, at: string) => (words === at ? at : `${words} (${at})`))
		.replace(/(?<![\w*])(\*{1,3})(?=[^\s*])(.*?[^\s*])\1(?![\w*])/g, "$2")
		.replace(/\*\*(?=[^\s*])(.*?[^\s*])\*\*/g, "$1")
		.replace(/(?<!\w)__(?=[^\s_])([^_]*? [^_]*?[^\s_])__(?!\w)/g, "$1")
		.replace(/~~(?=\S)(.*?\S)~~/g, "$1")
		.replace(/`([^`\n]+)`/g, "$1");
}

/** A day as a note keeps it, on its own: never part of a file's name, an address or a time. */
const NOTED_DAY = /(?<![A-Za-z\d./_-])(\d{4})-(\d{2})-(\d{2})(?![A-Za-z\d/_-]|\.[A-Za-z\d])/g;
const LOCALES: Readonly<Record<string, string>> = { English: "en-GB", German: "de-DE", French: "fr-FR", Italian: "it-IT", Spanish: "es-ES", Portuguese: "pt-PT", Dutch: "nl-NL", Catalan: "ca-ES", Romanian: "ro-RO", Swedish: "sv-SE", Danish: "da-DK", Norwegian: "nb-NO", Polish: "pl-PL", Japanese: "ja-JP", Korean: "ko-KR", Chinese: "zh-CN", Greek: "el-GR", Hebrew: "he-IL", Thai: "th-TH" };

/** The small word right before a day tells a short text's language where counting can't. */
const BEFORE_A_DAY: ReadonlyArray<readonly [RegExp, string]> = [[/\b(?:am|vom|zum|bis|ab) \d{4}-/i, "German"], [/\b(?:le|du) \d{4}-/i, "French"], [/\b(?:il|dal) \d{4}-/i, "Italian"], [/\b(?:el|del) \d{4}-/i, "Spanish"], [/\bem \d{4}-/i, "Portuguese"], [/\bop \d{4}-/i, "Dutch"]];

/** How a day of this text is said, or the day itself where it is none. */
function dayOf(text: string, now: Date): (day: string, year: string, month: string, date: string) => string {
	const locale = LOCALES[languageByLetters(text) ?? (/[\u3040-\u30ff\u3400-\u9fff]/.test(text) ? "Japanese" : undefined) ?? BEFORE_A_DAY.find(([before]) => before.test(text))?.[1] ?? likelyLanguage(text) ?? "English"] ?? "en-GB";
	return (day, year, month, date) => {
		const at = new Date(Number(year), Number(month) - 1, Number(date));
		if (at.getMonth() !== Number(month) - 1 || at.getDate() !== Number(date)) return day;
		return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(at);
	};
}

/**
 * A text with its days as a person says them, "2026-12-28" as "28 December", in the text's own language and with the year
 * where it is not this one. The file keeps the day it can be searched and compared by.
 */
export function daysInWords(text: string, now = new Date()): string {
	return /\d{4}-\d{2}-\d{2}/.test(text) ? text.replace(NOTED_DAY, dayOf(text, now)) : text;
}

/** The days of a text, each as it stands and as daysInWords says it, in their order. */
export function daysSaid(text: string, now = new Date()): Array<{ from: string; to: string }> {
	const said = dayOf(text, now);
	return [...text.matchAll(NOTED_DAY)].map((match) => ({ from: match[0], to: said(match[0], match[1]!, match[2]!, match[3]!) }));
}

/** A note in one line, as a list outside Memory shows it. */
export function noteInWords(text: string): string {
	return daysInWords(withoutScaffold(text).split("\n").map((line) => withoutMarks(line.replace(/^\s*[-*•]\s+/, ""))).join(" ").replace(/\s+/g, " ").trim());
}
