import { guessLanguage, type SpokenLanguage } from "../../../web-server/src/voice-language";
import { answerStopNote } from "../turn-failure-line";
import { BEFORE_FIGURE, cleanForSpeech, LIST_MARK, NO_MARK, SentenceSplitter, type Spoken } from "./spoken-text";

/**
 * A finished answer as the lines a voice reads, in order. Pure, so the smoke
 * checks it in Node.
 *
 * A conversation's answer is written to be heard, and what can't be said in it
 * is left out in silence. Any other answer is written to be read: a listener
 * who hears "here are the numbers" and then the next heading would think that
 * something broke, so a table, code, a drawing or a formula is named in the
 * answer's language, and the reading goes on behind it.
 */

type Shown = "table" | "code" | "diagram" | "formula";

const STANDS_HERE: Record<SpokenLanguage, Record<Shown, string>> = {
	en: { table: "There's a table here.", code: "There's code here.", diagram: "There's a diagram here.", formula: "There's a formula here." },
	de: { table: "Hier steht eine Tabelle.", code: "Hier steht Code.", diagram: "Hier steht ein Diagramm.", formula: "Hier steht eine Formel." },
	fr: { table: "Il y a un tableau ici.", code: "Il y a du code ici.", diagram: "Il y a un diagramme ici.", formula: "Il y a une formule ici." },
	es: { table: "Hay una tabla aquí.", code: "Hay código aquí.", diagram: "Hay un diagrama aquí.", formula: "Hay una fórmula aquí." },
};
const FORMULA_WORD: Record<SpokenLanguage, string> = { en: "formula", de: "Formel", fr: "formule", es: "fórmula" };

/** Seconds of silence after a list item and a paragraph, and after a heading: what the layout tells the eye. */
const ITEM_PAUSE = 0.45;
const HEADING_PAUSE = 0.6;
/** The reading starts with a piece no longer than this where a comma allows it, as its sound has to be made first. */
const QUICK_START = 60;
/** A sentence longer than this is made in pieces: whole, it would keep the listener waiting, and the voice loses its breath. */
const LONGEST = 220;

const FENCE = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const TABLE_RULE = /^[\s>]*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const LIST_ITEM = new RegExp(`^[\\s>]*${LIST_MARK}(?:\\[[ xX]\\]\\s+)?`, "iu");
/** Behind a dash this is neither the number of a list nor a quote. */
const MISTAKEN = new RegExp(`^\\s*(?:\\d|>${BEFORE_FIGURE})`);
const HEADING = /^\s{0,3}#{1,6}\s/;
const FORMULA_ROW = /^[\s>]*(\$\$|\\\[)/;
const INLINE_FORMULA = /\\\((.+?)\\\)|\$([A-Za-z]|(?![\s\d])[^$\n]*[\\^_=][^$\n]*)\$/g;
const SAYABLE = /[\p{L}\p{N}]/u;

type Block = { shown: Shown } | { row: string; pause?: number };

function blocksOf(markdown: string): Block[] {
	const rows = markdown.split("\n");
	const blocks: Block[] = [];
	// "42. That includes the children.": a number the answer begins with, and no second item.
	const answers = /^\s*\d/.test(markdown) && rows.filter((row) => LIST_ITEM.test(`${row} `)).length === 1;
	for (let at = 0; at < rows.length; at++) {
		const row = rows[at];
		const fence = FENCE.exec(row);
		if (fence) {
			const [, mark, language] = fence;
			const ends = (line: string) => { const bare = line.replace(/^[\s>]+/, "").trimEnd(); return bare.length >= mark.length && bare === mark[0].repeat(bare.length); };
			while (++at < rows.length && !ends(rows[at]));
			blocks.push({ shown: /^(?:mermaid|mmd|chart)$/.test(language) ? "diagram" : language === "math" ? "formula" : "code" });
		} else if (row.includes("|") && rows[at + 1]?.includes("-") && rows[at + 1].includes("|") && TABLE_RULE.test(rows[at + 1])) {
			while (rows[at + 1]?.includes("|")) at++;
			blocks.push({ shown: "table" });
		} else if (FORMULA_ROW.test(row)) {
			const end = row.trim().startsWith("$$") || row.includes("$$") ? "$$" : "\\]";
			if (!row.trim().slice(2).includes(end)) while (++at < rows.length && !rows[at].includes(end));
			blocks.push({ shown: "formula" });
		} else if (row.trim()) {
			const item = answers ? null : LIST_ITEM.exec(row);
			const last = !rows[at + 1]?.trim();
			const words = item ? row.slice(item[0].length) : row;
			blocks.push({ row: (item || answers) && MISTAKEN.test(words) ? NO_MARK + words : words, ...(HEADING.test(row) ? { pause: HEADING_PAUSE } : item || last ? { pause: ITEM_PAUSE } : {}) });
		}
	}
	return blocks;
}

/** A formula within a sentence is named too, unless it is as plain as "n = 3". Before the sentence is cut or cleaned: its marks mean something else there. */
const withoutFormulas = (row: string, language: SpokenLanguage) => row.replace(INLINE_FORMULA, (_all, round, dollar) => (/[\\^_{]/.test(round ?? dollar) ? FORMULA_WORD[language] : round ?? dollar));

/** What cleanForSpeech leaves alone, as a conversation's answers don't have it. */
function plain(row: string, language: SpokenLanguage): string {
	return cleanForSpeech(row)
		.replace(/\[\^[^\]]+\]/g, "")
		.replace(/\\(?=[^\p{L}\p{N}\s])/gu, "")
		.replace(/\s*(?:→|⇒|->|=>)\s*/g, ", ")
		.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, " ")
		.replaceAll(NO_MARK, "")
		.replace(/\s+/g, " ")
		.replace(/ (?=[.,;:!?])/g, language === "fr" ? " " : "")
		.trim();
}

/** Where a sentence may be cut so that its first piece is at most `most` long: behind a comma or the like, else (`anywhere`) between two words. */
function cutAt(text: string, most: number, anywhere: boolean): number {
	let cut = -1;
	for (const match of text.slice(0, most).matchAll(/[,;:–—]["'”’)\]]*\s/g)) if (match.index >= 18) cut = match.index + match[0].length;
	return cut > 0 || !anywhere ? cut : text.lastIndexOf(" ", most) + 1 || most;
}

function piecesOf(sentence: string, first: boolean): Spoken[] {
	const pieces: Spoken[] = [];
	let rest = sentence;
	if (first && rest.length > QUICK_START) {
		const cut = cutAt(rest, QUICK_START, false);
		if (cut > 0) { pieces.push({ text: rest.slice(0, cut).trim(), clause: true }); rest = rest.slice(cut); }
	}
	while (rest.length > LONGEST) {
		const cut = cutAt(rest, LONGEST, true);
		pieces.push({ text: rest.slice(0, cut).trim(), clause: true });
		rest = rest.slice(cut);
	}
	return [...pieces, { text: rest.trim() }];
}

/** The lines, and the language of the answer as a whole; `fallback` for one whose words don't tell. */
export function linesToRead(answer: string, fallback: SpokenLanguage = "en"): { language: SpokenLanguage; lines: Spoken[] } {
	const blocks = blocksOf(answerStopNote(answer).answer);
	const language = guessLanguage(blocks.map((block) => ("row" in block ? cleanForSpeech(block.row) : "")).join(" "), fallback);
	const lines: Spoken[] = [];
	let before: Shown | null = null;
	for (const block of blocks) {
		if ("shown" in block) {
			// Two of a kind in a row are told once.
			if (block.shown !== before) lines.push({ text: STANDS_HERE[language][block.shown], pause: ITEM_PAUSE });
			before = block.shown;
			continue;
		}
		const splitter = new SentenceSplitter();
		const sentences = splitter.push(`${withoutFormulas(block.row, language)}\n`).map((piece) => piece.text);
		const rest = splitter.flush();
		if (rest) sentences.push(rest);
		const said = sentences.map((sentence) => plain(sentence, language)).filter((sentence) => SAYABLE.test(sentence));
		if (said.length === 0) continue;
		before = null;
		for (const sentence of said) lines.push(...piecesOf(sentence, lines.length === 0));
		if (block.pause) lines[lines.length - 1].pause = block.pause;
	}
	return { language, lines };
}
