/**
 * The file a job is asked for. A Word, Excel, PowerPoint or PDF file needs a command: a job that runs them makes it itself
 * (job-box.ts); elsewhere it writes what goes into it, and one press on its card makes the file. Browser-safe: the card reads it too.
 */
export const JOB_FILE_KINDS = ["Word", "Excel", "PowerPoint", "PDF"] as const;
export type JobFileKind = (typeof JOB_FILE_KINDS)[number];

/** The name before an ending. It begins with its row of letters and marks, or behind the first mark in it: tried from each mark, a pasted line of 60,000 of them took seconds. */
const NAME = String.raw`(?:(?<![\w-])|(?<=(?<![\w-])[A-Za-z0-9]*[-_]))[\w-]*`;
const NAMES: Record<JobFileKind, string> = {
	// The program by its capital letter: "in a word" asks for no file.
	Word: String.raw`(?:${NAME}\.docx?|Word|(?:word|WORD)[- ]?(?:file|document|doc|report|datei|dokument|bericht))`,
	Excel: String.raw`(?:${NAME}\.xlsx?|[Ee]xcel|EXCEL)`,
	PowerPoint: String.raw`(?:${NAME}\.pptx?|[Pp]ower[Pp]oint)`,
	PDF: String.raw`(?:${NAME}\.pdf|PDF|pdf|Pdf)`,
};
/** What stands before a file that is to be made: "as a", "into an", "one-page", "als", "un fichier". "The" and "my" speak of one that is there, and so do "a row per PDF" and "a page or PDF". */
const BEFORE = String.raw`(?<![\p{L}\p{N}])(?:[Aa]s|[Ii]nto|[Tt]o|[Aa]n?|[Oo]ne|[Ii]n|[Aa]ls|[Ee]ine?n?|[Ee]n|[Uu]n[ae]?|[Cc]ome|[Cc]omo)\s+(?:(?!(?:the|this|that|these|my|our|your|his|her|their|its|attached|der|die|das|dem|den|des|diese\p{L}*|meine?\p{L}*|unsere?\p{L}*|le|la|les|mon|ma|el|mi|il|mio|per|pro|par|por|each|every|jede\p{L}*|chaque|cada|ogni|or|oder|ou|of|from|von|aus)\s)[\p{L}\p{N}-]+\s+){0,3}`;
/** What says of a file that it is there already. */
const THERE = String.raw`(?!\p{L}|\s*(?:\p{L}+\s+)?(?:I|we)\s+(?:sent|attached|added|uploaded|gave|shared)|\s*(?:\p{L}+\s+)?(?:attached|uploaded|from))`;
const ASKED: Array<[JobFileKind, RegExp]> = JOB_FILE_KINDS.map((kind) => [kind, new RegExp(`${BEFORE}${NAMES[kind]}${THERE}`, "gu")]);

/** Verbs that say what is done with a file: one that is there is opened or read, a new one is written or sent. The start of a word, in the languages above. */
const READS = String.raw`open|read|look|view|search|find|download|fetch|check|use|visit|follow|cite|quote|summari[sz]|analy[sz]|analys|öffn|geöffn|aufmach|les(?:e|en|t)?(?!\p{L})|gelesen|lies|such|finde|herunterlad|lad|schau|prüf|nutz|verwend|zitier|zusammenfass|ouvr|lis(?:ez)?(?!\p{L})|lire|cherch|trouv|télécharg|abr[ea]|le[ae](?!\p{L})|leer|busc|descarg|apr[aei](?!\p{L})|leggi|cerc|scaric`;
const MAKES = String.raw`mak|made|writ|wrote|creat|produc|prepar|sav|export|convert|turn|put|giv|send|deliver|generat|build|return|output|want|need|mach|schreib|erstell|erzeug|speicher|gib|gebt|schick|liefer|brauch|möcht|wandl|crée|créer|écri|fai[st]|enregistr|donn|envoi|veux|cre[aeo]|escrib|haz|hacer|guard|da(?:me)?(?!\p{L})|quier|crea|scriv|fai|salv|dammi|vogli`;
const VERB = new RegExp(`(?<!\\p{L})(?:(?<reads>${READS})|(?<makes>${MAKES}))\\p{L}*`, "giu");
/** "As a PDF", and "a table I can open in Excel". */
const AS = /(?<!\p{L})(?:in\s+|(?:as|into|to|als|como|come)\s+(?:an?\s+|une?\s+|einen?\s+)?(?:[\p{L}\p{N}-]+\s+){0,2})$/iu;
/** "Of the", "in their": a file those words lie in. */
const INSIDE = /(?<!\p{L})(?:(?:of|from|aus|von)\s+|(?:in|through|dans|en)\s+(?:the|these|those|their|its|all|any|den?|de[mr]|diesen?|allen|les|los|las)\s+)(?:[\p{L}\p{N}-]+\s+){0,3}$/iu;
/** "A row per PDF", "one paragraph for each PDF", "every link to a PDF": the files are counted or pointed at. */
const COUNTED = /(?<!\p{L})(?:(?:per|pro|par|por|each|every|jede[mnrs]?|chaque|cada|ogni)\s+(?:[\p{L}\p{N}-]+\s+)?|(?:links?|linked|links|linking|point(?:s|ing)?|address(?:es)?|verweise?|liens?|enlaces?)\s+(?:to|zu[mr]?|auf|vers|a)\s+(?:an?\s+|eine?[mnr]?\s+|une?\s+|una?\s+)?)$/iu;
/** "…, a PDF please", "… for an Excel file": begun anew, the verb before says nothing of it. */
const ANEW = /(?:,|(?<!\p{L})(?:and|und|et|y|e|plus|for|für|pour|para|per))\s+(?:an?|one|eine?n?|une?|una?)\s+(?:[\p{L}\p{N}-]+\s+){0,2}$/iu;
const NEAR = 400;
/** What is done at one place of a text: by the last verb before it in its sentence, else by the first after it, as German has it. */
function doneAt(text: string, at: number, end: number): "reads" | "makes" | undefined {
	// Only what is near it: a long text without a full stop would be read from its start for each file it names.
	const before = text.slice(Math.max(0, at - NEAR), at).split(/[.!?;]\s|\n/).at(-1)!, after = text.slice(end, end + NEAR).split(/[.!?;,](?:\s|$)|\n|\s(?:and|then|und|dann|et|y|e)\s/i)[0]!;
	if (COUNTED.test(before)) return "reads";
	if (AS.test(before)) return "makes";
	if (INSIDE.test(before) || /^(?:[- ](?:files?|dateien?))?[- ](?:links?|sources?|quellen?|texts?|content|pages?|seiten?)(?!\p{L})/iu.test(text.slice(end, end + NEAR))) return "reads";
	const last = [...before.matchAll(VERB)].at(-1);
	const anew = ANEW.exec(before)?.[0];
	if (anew && !(/^(?:for|für|p)/i.test(anew) && /^(?:search|look|check|such|cherch|busc|cerc)/i.test(last?.[0] ?? ""))) return undefined;
	const verb = last ?? [...after.matchAll(VERB)][0];
	return verb && (verb.groups!.reads ? "reads" : "makes");
}
const PLACES = Object.fromEntries(JOB_FILE_KINDS.map((kind) => [kind, new RegExp(`(?<![\\p{L}\\p{N}])${NAMES[kind]}s?(?!\\p{L})`, "gu")])) as Record<JobFileKind, RegExp>;
const placesOf = (text: string, what: RegExp): Array<"reads" | "makes" | undefined> => [...text.matchAll(what)].map((found) => doneAt(text, found.index, found.index + found[0].length));
const joined = (texts: Array<string | undefined>): string => texts.filter(Boolean).join("\n");

/** The kind of file these words ask to be made, the first one named; undefined where they ask for none that is certain. */
export function fileAskedFor(...texts: Array<string | undefined>): JobFileKind | undefined {
	const text = joined(texts);
	return ASKED.flatMap(([kind, asks]) => [...text.matchAll(asks)].filter((found) => doneAt(text, found.index + found[0].search(new RegExp(`${NAMES[kind]}$`, "u")), found.index + found[0].length) !== "reads").map(({ index }) => ({ kind, at: index }))).sort((a, b) => a.at - b.at)[0]?.kind;
}

/**
 * Whether the kind an AI named is one the words only speak of as there to be read, or they name another file to be written:
 * a job told to open the PDFs of a site and to write press-report.md said that the PDF it was asked for wasn't made.
 */
export function onlyToRead(kind: JobFileKind, ...texts: Array<string | undefined>): boolean {
	const text = joined(texts), places = placesOf(text, PLACES[kind]);
	if (fileAskedFor(text) === kind || places.includes("makes")) return false;
	return (places.length > 0 && !places.includes(undefined)) || placesOf(text, /(?<![\p{L}\p{N}_-])[\p{L}\p{N}_-]+\.(?:md|markdown|txt|csv|html?)(?!\p{L})/giu).includes("makes");
}

/**
 * The kind a job begun in the chat is to end in. The AI wrote its instructions and may have named a kind; what the person
 * wrote decides: "You asked for a PDF file" stood on two jobs whose instructions only told of PDFs to read.
 * `own`: all the person wrote in the chat, `asked`: the last of it.
 */
export function fileForJob({ named, name, instructions, asked, own }: { named?: JobFileKind; name: string; instructions: string; asked: string; own: string }): JobFileKind | undefined {
	const said = (kind: JobFileKind): ReturnType<typeof placesOf> => placesOf(own, PLACES[kind]);
	const thereOnly = (kind: JobFileKind): boolean => said(kind).length > 0 && said(kind).every((done) => done === "reads");
	// "PowerPoint" for "Create a CSV file": the words name a plain file, and nothing of the kind.
	if (named && placesOf(joined([name, instructions, own]), PLACES[named]).length === 0 && PLAIN_FILE.test(joined([name, instructions, asked]))) named = undefined;
	if (named && speaksOfFile(name, instructions, own) && !thereOnly(named) && !onlyToRead(named, name, instructions, asked)) return named;
	const kind = fileAskedFor(asked);
	if (kind) return kind;
	// Asked for earlier in the chat, and only the instructions say it again.
	const told = fileAskedFor(name, instructions);
	return told && said(told).length > 0 && !thereOnly(told) && !onlyToRead(told, instructions) ? told : undefined;
}

const PLAIN_FILE = /(?<!\p{L})(?:csv|tsv|markdown|text ?files?|textdatei(?:en)?)(?!\p{L})|\.(?:csv|tsv|txt|md)(?!\p{L})/iu;

/** Any sign that a file is wanted: a program, an ending, a word for a document, sheet or slides. Other scripts than Latin aren't read, so they count as one. */
const SPEAKS_OF_FILE = /\b(?:word|docx?|excel|xlsx?|power ?point|pptx?|pdf)\b|docum|dokum|\bfiles?\b|datei|fichier|archivo|arquivo|bestand|\b(?:spread)?sheets?\b|tabell|\bcalc|cálcul|\bslide|\bfoli[eo]|folhet|\bdeck\b|präsent|presenta|présenta|brosch|brochure|handout|flyer|[^\P{L}\p{Script=Latin}]/iu;
/** Whether what was said speaks of a file at all. An AI named one for a job where nobody had: its card then said "You asked for a Word file" and that it wasn't made. */
export const speaksOfFile = (...texts: string[]): boolean => texts.some((text) => SPEAKS_OF_FILE.test(text));

export const isFileKind = (value: unknown): value is JobFileKind => JOB_FILE_KINDS.includes(value as JobFileKind);

const ENDINGS: Record<JobFileKind, RegExp> = { Word: /\.docx?$/i, Excel: /\.xls[xm]?$/i, PowerPoint: /\.pptx?$/i, PDF: /\.pdf$/i };
/** The kind a file is by its name. */
export const kindOfFile = (name: string): JobFileKind | undefined => JOB_FILE_KINDS.find((kind) => ENDINGS[kind].test(name));
