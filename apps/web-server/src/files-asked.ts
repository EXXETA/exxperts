// The files a message names: one it asks to be saved, and one it came with that was never read.
//
// Asked to shorten a notice, a small AI never opened the file and saved a notice of its own, with a date and a phone
// number nobody gave it. Asked to save three names as a file, it wrote them in the chat and saved nothing. The room reads
// the first to be sent back once (room-web-reader.ts), the page the second to say that the file isn't there. Read from
// words alone, so nothing here needs the server. It would rather miss a file than take talk about one for an ask.

import { SAYS_NO } from "./answer-words";
import { makesWorkbook } from "./table-in-text";
import { FILE_ENDINGS } from "./web-names";

const NAME = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,80}\.(?:${[...FILE_ENDINGS].join("|")})`;
const SAVES = String.raw`(?:save|write|store|export|put|keep|speicher\p{L}*|schreib\p{L}*|leg\p{L}*|enregistre\p{L}*|écri\p{L}*|mets|guarda\p{L}*|escrib\p{L}*|pon|salva\p{L}*|scriv\p{L}*|metti)`;
const FILE = String.raw`(?:(?:a|an|the|new|text|file|die|eine?|datei|le|un|une|fichier|el|archivo|il) ){0,3}["'“”„«‘]?(${NAME})(?![\p{L}\p{N}_-]|\.\p{L})`;
const FILE_TO_SAVE = new RegExp(String.raw`(?<!\p{L})${SAVES}(?!\p{L}).{0,200}?(?<!\p{L})(?:as|called|named|into|under|als|namens|unter|comme|sous|appelé|como|llamado|come|chiamato) ${FILE}`, "iu");
/** "in" also says where something stands: "write down what is in notes.txt" asks for no file. */
const INTO_FILE = new RegExp(String.raw`(?<!\p{L})${SAVES}(?!\p{L})(?:(?!(?<!\p{L})(?:what|who|which|that|text|words|everything|all|is|are|stands?|was|wer|steht|text|alles|qui|que|quoi|tout|todo|che|tutto|est|está|è)(?!\p{L})).){0,120}?(?<!\p{L})(?:in|to|dans|en|nel) ${FILE}`, "iu");
const CREATES = new RegExp(String.raw`(?<!\p{L})(?:save|write|create|make|mach|mache|erstelle?|schreibe?|crée|fais|écris|crea|haz|escribe|scrivi|fammi) (?:(?:me|us|please|mir|uns|bitte|nous|moi|a|an|the|new|small|simple|short|text|excel|word|powerpoint|pdf|csv|file|spreadsheet|sheet|table|document|presentation|called|named|eine?n?|neue|(?:excel|word|text|pdf|csv)-datei|datei|tabelle|un|une|una|nuevo|nuovo|nouveau|fichier|archivo|hoja|documento|foglio) ){0,6}["'“”„«‘]?(${NAME})(?![\p{L}\p{N}_-]|\.\p{L})`, "iu");
/** "One row each with date and sum, saved as decisions.csv." Not "the list I saved as a.csv", which tells of one. */
const TO_BE_SAVED = new RegExp(String.raw`(?:,|(?<!\p{L})(?:and|und|et|y|e))\s+(?:saved|stored|exported|gespeichert|abgelegt|enregistrée?s?|guardad[oa]s?|salvat[oaei]) (?:as|under|in|to|als|unter|comme|sous|dans|como|en|come) ${FILE}`, "iu");
const TELLS_OF_ONE = /(?<!\p{L})(?:I|we|you|he|she|they|it|was|were|is|are|been|ich|wir|du|sie|er|wurde|war|ist|je (?=l)|j['’]ai|nous|tu|vous|il|elle|est|yo|he|has|io|ho|è)(?!\p{L})/iu;
const NOT_ASKED = /(?<!\p{L})(?:not|never|\p{L}+n['’]t|nicht|kein\p{L}*|pas|jamais|nunca|non|mai)(?!\p{L})|^(?:how|why|where|when|what|who|which|did|do|does|have|has|is|was|were|wie|warum|wo|hast|comment|pourquoi|as-tu|cómo|por qué|has|come|perché|hai)(?!\p{L})/iu;
/** Longer messages hold such words as part of what was pasted in. */
const ASKED_MAX = 1_000;

/** The file the message asks to be saved, by its name; null where it asks for none in plain words. */
export function fileToSave(text: string): string | null {
	if (text.length > ASKED_MAX) return null;
	for (const sentence of text.replace(/`{3}[^]*?`{3}/g, " ").split(/\n+|(?<=[.!?])\s+/u).map((each) => each.trim())) {
		if (NOT_ASKED.test(sentence)) continue;
		const name = (FILE_TO_SAVE.exec(sentence) ?? CREATES.exec(sentence) ?? INTO_FILE.exec(sentence) ?? (TELLS_OF_ONE.test(sentence) ? null : TO_BE_SAVED.exec(sentence)))?.[1];
		if (name) return name;
	}
	return null;
}

/** Steps that read or look something up: none of these saves a file, whatever name stands in it. */
const SAVES_NOTHING: ReadonlySet<string> = new Set(["read_file", "search_file", "read", "ls", "find", "grep", "web_search", "fetch_url", "browser", "memory_recall", "memory_learn_now", "memory_forget", "suggest_task", "suggest_room", "check_jobs", "exxperts_guide", "new_files"]);

/** "The file is saved as totals.csv", "Die Datei liegt als summen.csv im Ordner". Not what the room could do, is about to do or offers to. */
const SAYS_MADE = /(?<!\p{L})(?:I(?:['’]ve| have)?(?: (?:now|just|also|then))? (?:created|saved|made|written|wrote|put|stored|exported|generated|prepared|added)(?! about)|(?:is|was|has been)(?: (?:now|also))? (?:created|saved|made|written|placed|exported|generated)|here(?:['’]s| is) (?:the|your) (?:\p{L}+ )?file|(?:the|your) (?:\p{L}+ )?file is (?:now )?(?:ready|available)|die datei (?:ist|liegt|steht)(?!\p{L}).{0,20}bereit|(?:ich habe|wurde|ist|liegt|steht)(?!\p{L}).{0,80}(?:gespeichert|erstellt|abgelegt|geschrieben|ordner|dateien)|j['’]ai (?:créé|enregistré|écrit)|he (?:creado|guardado|escrito)|ho (?:creato|salvato|scritto)|è stato (?:creato|salvato|scritto))(?!\p{L})/iu;
const ONLY_OFFERS = /(?<!\p{L})(?:if you|would|could|can|may|might|want me|let me know|wenn du|falls|könnte|kann|möchtest|si tu|si vous|pourrais|peux|si quieres|puedo|se vuoi|posso)(?!\p{L})/iu;
const WRITES = /open\(|to_\w+\(|sav|writ|dump|export|>|\bout/;
/** Each file name in a text. */
export const FILE_NAMED = new RegExp(String.raw`(?<![\p{L}\p{N}_.-])(${NAME})(?![\p{L}\p{N}_-]|\.\p{L})`, "giu");

/**
 * The file an answer says it made, though nobody had named one: "I've saved it as `summary.csv`", with nothing
 * saved. `known`: whether the name stood in the chat before, in the person's words or a step.
 */
export function fileClaimed(answer: string, known: (name: string) => boolean): string | null {
	// A file that the answer's own code writes is there once the person runs it. Its own name in a comment or in "python totals.py" writes none.
	const code = (answer.match(/`{3}[^]*?(?:`{3}|$)/g) ?? []).join("\n").toLowerCase().split("\n").filter((line) => WRITES.test(line) && !/^\s*(?:#|\/\/|--)/.test(line)).join("\n");
	for (const sentence of answer.replace(/`{3}[^]*?(?:`{3}|$)/g, " ").split(/\n+|(?<=[.!?])\s+/u)) {
		if (!SAYS_MADE.test(sentence) || SAYS_NO.test(sentence) || ONLY_OFFERS.test(sentence) || /https?:|[?？]/.test(sentence)) continue;
		const name = [...sentence.matchAll(FILE_NAMED)].map(([, each]) => each!).find((each) => !known(each) && !code.includes(each.toLowerCase()));
		if (name) return name;
	}
	return null;
}

const A_FILE_OF_ITS_OWN = /(?<!\p{L})(?:files?|spreadsheets?|csv|datei(?:en)?|fichiers?|archivos?)(?!\p{L})/iu;
const speaksOfOne = (text: string): boolean => A_FILE_OF_ITS_OWN.test(text) || text.search(FILE_NAMED) >= 0;
/** As done, by the room: a page "is available" as a document too, and that is no claim to have made one. */
const HAS_MADE = /(?<!\p{L})(?:I(?:['’]ve| have)?(?: (?:now|just|also))? (?:created|saved|made|written|wrote|put|stored|exported|generated|prepared)|(?:is|are|was|were|has been|have been)(?: (?:now|also|successfully))? (?:created|saved|made|written|placed|stored|exported|generated)|(?:wurden?|ist|liegt|habe)(?!\p{L}).{0,80}(?:gespeichert|erstellt|abgelegt|ordner)|(?:a été|j['’]ai) (?:créé|enregistré|écrit)|(?:ha sido|se ha|he) (?:creado|guardado|escrito)|(?:è stato|ho) (?:creato|salvato|scritto))(?!\p{L})/iu;
/** Whether a job was asked for a file at all: "Read the CSV file and tell me" only names one. */
const WANTS_ONE = new RegExp(String.raw`(?<!\p{L})(?!leg(?:g|al|end))(?:${SAVES}|create|make|making|produce|generate|prepare|build|compile|give|deliver|convert|turn|update|add|correct|fix|edit|mach\p{L}*|erstell\p{L}*|exportier\p{L}*|gib|crée[rsz]?|fais|faire|donne\p{L}*|export\p{L}*|crea\p{L}*|haz|hacer|da(?:me)?|esporta\p{L}*|fa(?:i|re|mmi)?)(?!\p{L})|(?<!\p{L})(?:as|into|als|in eine?|en|dans une?|como|en una?|come|in una?|need|want|output:|result:|brauche|möchte|ergebnis:) (?:an? |une? |una? |eine? |the )?(?:new )?(?:csv|excel|pdf|word|files?|spreadsheet|datei|tabelle|fichier|archivo)(?!\p{L})`, "iu");
/** Told of a file that was there before: "The CSV file was created in January by the shop system". Not "I've saved the costs of May". */
const WHEN = String.raw`(?:the |early |late |end of |anfang |ende |début |fin |principios de |inizio )?(?:(?:\d{1,2}(?:\.|st|nd|rd|th)? (?:of |de )?)?(?:(?:19|20)\d\d(?!\d)|january|february|march|april|may|june|july|august|september|october|november|december|januar|februar|märz|mai|juni|juli|oktober|dezember|janvier|février|mars|avril|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre))`;
const MADE_BEFORE = new RegExp(String.raw`(?<!\p{L})(?:(?:created|saved|made|written|stored|exported|generated) (?:by (?!(?:me|(?:my|the|this|a) (?:\p{L}+ )?(?:script|program|code|job|command))(?!\p{L}))|(?:in|on) ${WHEN})|wurden? (?:von |(?:(?:im|am|vom|vor) )?${WHEN})[^\n]{0,80}?(?:erstellt|gespeichert|geschrieben|exportiert)|(?:créée?s?|enregistrée?s?|écrite?s?) (?:par |(?:en|le) ${WHEN})|(?:creado|guardado|escrito)s? (?:por |(?:en|el) ${WHEN})|(?:creat|salvat|scritt)[oi] (?:da(?:l|llo|lla)? |(?:nel|a|il|in) ${WHEN}))`, "iu");
/** Today's own date is no time before: "The file was created on 26 December 2026". */
const madeBefore = (sentence: string): boolean => MADE_BEFORE.test(sentence) && !new RegExp(String.raw`(?<!\d)0?${new Date().getDate()}(?:\.|st|nd|rd|th)? (?:of |de )?\p{L}|\p{L} 0?${new Date().getDate()}(?:st|nd|rd|th)?,? 20\d\d`, "iu").test(sentence);
const NONE_MADE = /(?<!\p{L})(?:no|not|never|nothing|kein\p{L}*|nicht|aucun|pas|ningún|nessun|non)(?!\p{L})/iu;
/**
 * Whether the result of a long job says that it made a file, with or without its name: "The CSV file has been created and is
 * in the room's folder" stood on a job that had saved none. `wanted`: what the job was told, which speaks of a file too.
 */
export const claimsAFile = (result: string, wanted: string): boolean => speaksOfOne(wanted) && (WANTS_ONE.test(wanted) || !ONLY_READS.test(wanted)) && result.replace(/`{3}[^]*?(?:`{3}|$)/g, " ").split(/\n+|(?<=[.!?])\s+/u).some((sentence) =>
	HAS_MADE.test(sentence) && !madeBefore(sentence) && !SAYS_NO.test(sentence) && !NONE_MADE.test(sentence) && !ONLY_OFFERS.test(sentence) && !/https?:|[?？]/.test(sentence) && speaksOfOne(sentence));
/** What only reads a file or asks about one: "Read the CSV file" was done, whatever came of the file that was to be made. */
const ONLY_READS = /^\W*(?:read|open|look|check|go|review|find|compare|analy[sz]e|understand|summari|what|which|how|where|when|who|welche|was|wie|wo|fass|résum|resum|riassum|lies|lesen|öffne|prüf|schau|sieh|vergleich|analysier|lis|lire|ouvr|vérifi|compar|analys|lee|abr|revis|legg|apr|controll|confront|analizz)\p{L}*(?!\p{L})|(?<!\p{L})(?:lesen|öffnen|prüfen|durchgehen|vergleichen|ansehen)\W*$/iu;
/** Whether a step of a job is the file itself: "Save the file", or only "write". */
export const stepOfAFile = (step: string): boolean => (speaksOfOne(step) && (WANTS_ONE.test(step) || !ONLY_READS.test(step))) || /^\W*(?:write|save|export|schreiben|speichern|écrire|enregistrer|escribir|guardar|scrivere|salvare)\W*$/iu.test(step);

/** How a step begins that exxperts turned back before anything ran (room-box/outside-tool.ts). */
export const NOTHING_RAN = "Nothing ran and nobody was asked";
/** How a step is turned back while a room puts its last answer right (words-only.ts). Nobody asked for it, so the page leaves it out. */
export const NOT_TAKEN = `${NOTHING_RAN}: your answer had ended, and you were only to put its words right.`;

/** How the answer to a long job begins that was none: a small file out of a table the room has read already. */
export const MADE_HERE_INSTEAD = "Not started, as this is quick: ";

/** The work went on beside the chat, or to another time, and makes its file there. */
export const handedOn = (tool: string, result?: unknown): boolean => !(typeof result === "string" && result.startsWith(MADE_HERE_INSTEAD)) && ["start_job", "check_jobs", "delegate_task", "suggest_task", "change_task"].includes(tool);

/** One that was turned back. */
const savedNothing = (result: unknown): boolean =>
	typeof result === "string" && (result.startsWith(NOTHING_RAN) || result.startsWith(NOT_A_TEXT_FILE));

/** Whether this step could have made any file at all. One that was turned back made none. */
export const mayMakeFiles = (tool: string, result: unknown): boolean => !SAVES_NOTHING.has(tool) && !savedNothing(result);

/** Whether this step may have saved the file, by the name in what it was given or in what it answered. One that was turned back saved nothing. */
export const mayHaveSaved = (tool: string, name: string, args: unknown, result: unknown): boolean =>
	!SAVES_NOTHING.has(tool) && !savedNothing(result) && !(typeof result === "string" && result.includes(KEPT_AS_TEXT)) && `${JSON.stringify(args ?? "")} ${typeof result === "string" ? result : JSON.stringify(result ?? "")}`.toLowerCase().includes(name.toLowerCase());

/** How the app's message with a small attached file's words begins (attached-words.ts). */
export const ATTACHED_WORDS_HEAD = "From the app, not the user's words: ";

/** How the answer to a write begins that came before the file it is about was read. */
export const NOTHING_WRITTEN_YET = "Nothing was saved yet, because the file the user's message is about was never read.";

/** Where the room's commands may be off and it can ask for them. */
export const COMMANDS_FIRST = "If commands are off here, call ask_for_commands now, before you answer: the user allows it with a press.";

/** Whether commands came on in this chat: the room keeps the tool that asks for them until it is opened again. */
export const commandsCameOn = (branch: readonly { message?: { role?: unknown; toolName?: unknown; isError?: unknown; content?: unknown } }[]): boolean => branch.some(({ message }) =>
	message?.role === "toolResult" && message.isError !== true && (message.toolName === "bash" || (message.toolName === "ask_for_commands" && /The person turned on commands|Commands are already on/.test(JSON.stringify(message.content ?? "")))));

/** How the answer to a write begins whose file only a program can make. */
export const NOT_A_TEXT_FILE = "Nothing was saved: ";

/** The kind of text that holds what such a file was to hold. */
const textInstead = (file: string): ".csv" | ".md" => (/\.(?:xlsx?|ods)$/i.test(file.trim()) ? ".csv" : ".md");

/** In the answer to a write whose words were kept as text, since only a program makes what was asked for. */
export const KEPT_AS_TEXT = "Kept as text only: ";

/**
 * The name under which a write's words are kept where the room runs no commands, so that no program makes the file: a small
 * AI wrote a letter as a PDF, was refused, and said that it couldn't, with the letter nowhere. Undefined where the write
 * goes on as it is.
 */
export function keptAsText(file: string, content: unknown): string | undefined {
	const name = file.trim();
	// An Excel file is asked for again as a table, which makes a real one.
	if (typeof content !== "string" || !content.trim() || /\.xlsx$/i.test(name) || !notATextFile(name, content, false)) return undefined;
	const rows = content.trim().split("\n").filter((row) => row.trim());
	// "Rent: 1200" on each line is no table yet.
	const table = textInstead(name) === ".csv" && rows.filter((row) => /[,;\t]/.test(row)).length * 2 > rows.length;
	return name.replace(/\.\w+$/, table ? ".csv" : ".md");
}

/** What the room is told of it. */
export const keptAsTextLine = (file: string, asksForThem: boolean, shared = false): string => `${KEPT_AS_TEXT}write can't make a .${file.trim().split(".").at(-1)!.toLowerCase()} file, and commands are off here. ${asksForThem ? "To make the real one, call ask_for_commands now: the user allows it with a press, and then a script in bash makes it. If they don't, tell" : "Tell"} them under which name the text is, and that it is no .${file.trim().split(".").at(-1)!.toLowerCase()} file${asksForThem || shared ? "" : "; it needs commands, and they can turn on Run commands in Room settings on the computer"}.`;

/**
 * Why plain text can't be saved under this name, or undefined where it can. A small AI wrote an invitation's words into
 * "invitation.docx" and said that the Word file was there, and nothing could open it. `asksForThem`: the room's commands
 * may still be off and it can ask for them, which a small AI that was told only of bash never did.
 */
export function notATextFile(file: string, content: string, commands: boolean, asksForThem = false): string | undefined {
	const kind = /\.(docx?|xlsx?|pptx?|odt|ods|odp|pdf)$/i.exec(file.trim())?.[1]?.toLowerCase();
	// A table under an Excel file's name is made into one (table-as-workbook.ts).
	if (!kind || (kind === "pdf" && content.startsWith("%PDF-")) || makesWorkbook(file, content)) return undefined;
	if (kind === "xlsx") return `${NOT_A_TEXT_FILE}these are no rows an Excel file could be made of. Write it again under the same name with the head first and then one line for each row, the cells split by commas and a cell that holds a comma in quotes. A cell may be a formula, such as =SUM(B2:B4). The app makes a real Excel file of it.${commands ? " Only for a chart or a look of its own, make it with bash, in Python with openpyxl." : ""}`;
	const library = ({ docx: "python-docx", pptx: "python-pptx", pdf: "reportlab" } as Record<string, string>)[kind];
	const instead = textInstead(file);
	return `${NOT_A_TEXT_FILE}write saves plain text, and no program could open that as .${kind}. ${commands ? `Make the file with bash${library ? `, in Python with ${library}` : ""}, and save it under this name.${asksForThem ? ` ${COMMANDS_FIRST}` : ""} Only if that isn't allowed or fails, save it with write as ${instead} and tell the user so.` : `This room runs no commands, so it can't make a .${kind} file. Save it as ${instead} and tell the user so, and that they can turn on Run commands in Room settings on the computer.`}`;
}

/** How the answer to a write begins that keeps what was made up before the file was read. */
export const STILL_MADE_UP = "Nothing was saved yet: ";

/** Under a table that was read only in part. */
const PART_OF_A_TABLE = "That is only part of the table. To add up, count, compare or sort all of it, run a script over the whole file with bash.";
/**
 * That sentence where a read ends before the table does. A small AI had 300 of 4,000 rows, thought for a quarter of an hour
 * about the rest and said that it could run no script, with bash at hand.
 */
export const partOfATable = (file: string, read: string, commands: boolean): string | undefined => (commands && /\.(?:csv|tsv|xlsx?|ods)$/i.test(file.trim()) && /Showing (?:lines|rows) [^\]]*\. Use offset=\d+ to continue\./.test(read) ? PART_OF_A_TABLE : undefined);

/** Files that are empty on purpose. */
const EMPTY_BY_CUSTOM = /(?:^|[\\/])(?:__init__\.py|py\.typed|\.gitkeep|\.keep|\.nojekyll)$/;

/**
 * An empty file is hardly ever what somebody asked for. Told to rename a note, a small AI wrote an empty one over the
 * old name. So the first such write goes back with the way that does it, and the same call once more makes the empty
 * file. One for each chat. A write under the new name is a rename (rename-meant.ts) and doesn't come here.
 */
export function emptyWriteQuestion(): (file: string, content: unknown, commands: boolean, asksForThem: boolean, renames?: boolean) => string | undefined {
	let asked: string | null = null;
	return (file, content, commands, asksForThem, renames = false) => {
		const name = file.trim(), again = asked === name;
		asked = null;
		if (typeof content !== "string" || content.trim() !== "" || again || EMPTY_BY_CUSTOM.test(name)) return undefined;
		asked = name;
		const way = renames ? "To rename a file, call write with its new name, as the user gave it, and no content: the app then renames it." : commands ? `To move or copy a file, run mv or cp with bash.${asksForThem ? ` ${COMMANDS_FIRST}` : ""}` : "This room runs no commands, so it can't move or copy a file: if that was asked, tell the user that you couldn't.";
		return `${NOT_A_TEXT_FILE}there was no content to write. ${way} If the user wants ${name} to be empty, make the same call once more.`;
	};
}
