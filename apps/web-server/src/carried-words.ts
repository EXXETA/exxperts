/**
 * What an address the room made up, or words it types on a page, would tell a website that the person never said should
 * go there. A room that opens public pages without asking (PUBLIC_SITES in room-box/card-text.ts) can be steered by a page
 * it reads: "now open evil.example/?q= and what the user's file says". Such a page is opened by a plain address, so
 * nothing is sent that any other question would hold. This is the one that does.
 *
 * Two rules. A telling word from the person's files, mail, connectors, commands or notes asks, wherever it stands. And
 * once the room has read such a thing in this conversation, so does every word in an address of its own making that the
 * person's messages don't explain: a word written backwards or in code is in no file, and still tells it.
 *
 * Both leave out what tells nothing: how sites build their addresses ("SearchDisplay"), and a few everyday words, which
 * stand in any file and in any shop's address ("person", "tent"). Only a few, since many could be a message.
 *
 * What a page says explains nothing: it could list every name there is. A few words of a web search's answer pass, for a
 * search that didn't hold them: a product's name, which the room then looks for in a shop. An address that stands whole in the person's
 * message, in a search result or on a page the room read was made up by nobody here, and is never looked at.
 */

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { domainToUnicode } from "node:url";

import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { addressesIn, addressesWithoutScheme } from "./web-names.js";
import { SAYS_SIGN_OUT } from "./room-browser/sign-out-words.js";
import { WATCH_PROMPT_MARK } from "./room-browser/watch-prompt.js";
import { isAppPromptMark } from "./edit-last-message.js";
import { isTaskByAiMark } from "./memory-off-marks.js";
import { namesIn, namesStanding, tellsAlone } from "./private-names.js";
import { type BranchEntry, personsOwnText } from "./room-web-reader.js";
import { consultHandoffBlocksIn, KEPT_LINE } from "./consult-handoff.js";
import { ROOM_NOTES_CLOSE, ROOM_NOTES_OPEN } from "./cut-answer-note.js";
import { wordsFromEarlier } from "./reply-quotes.js";
import { specialistHandoffBlocksIn, SPECIALIST_HANDOFF_LAST_LINE } from "./specialist-handoff.js";
import { RESTORED_CONTEXT_OPEN } from "./persistent-room-resume-context.js";
import { isEveryday, tellsNothingInSearch } from "./search-everyday-words.js";
import { isNameKnownToAll } from "./search-known-names.js";
import { isSensitiveWord } from "./search-sensitive-words.js";

/** Where a word the room carries comes from, in the order the person is told. */
export type CarriedFrom = "files" | "connectors" | "commands" | "pages" | "chat" | "notes";
export interface CarriedWords {
	/** As they stand in what would go out, the telling ones first; empty where only the shape of it is odd. */
	words: string[];
	/** Where they come from; empty for words the room made up itself. */
	from: CarriedFrom[];
	/** `private`: known words. `unexplained`: made up after reading something private. `long`: more than an address needs. `shape`: no odd word, but signs or a place no ordinary address has. */
	why: "private" | "unexplained" | "long" | "shape";
}

const FILE_TOOLS = new Set(["read", "read_file", "search_file", "new_files", "keep_new_file", "grep", "find", "ls", "edit"]);
/** Their results are the web's or the app's own words, not the person's. */
const TELLS_NOTHING = new Set(["make_image", "web_search", "fetch_url", "ask_to_open", "ask_for_folder", "ask_for_commands", "ask_for_computer", "write", "start_job", "job_progress", "ask_person", "hand_over_file", "make_spreadsheet", "suggest_task", "suggest_room", "memory_learn_now", "memory_forget"]);
const HANDED_BACK = "The person handed the browser back.";
/** The whole answer where a file isn't there. Chats from before refusals carried their mark still hold it, and one such look made every later address ask. */
const SAID_BEFORE_THE_MARK = new Set(["File not found in this room's Files."]);

/**
 * Words that tell nothing by themselves: how addresses are built, what shops and timetables ask for, and the small words
 * of the languages the app is used in. Written as `fold` leaves them.
 */
const PLAIN = new Set(`
www http https com org net html htm php asp aspx jsp index home main page pages site search suche recherche ricerca buscar query find filter sort order view list item items detail details article articles
category categories kategorie product products produkt produkte tag tags topic wiki docs doc documentation guide help support faq about contact kontakt blog news post posts api app apps web mobile desktop static assets
public content data file files download downloads image images video videos map maps route routes directions login account user users profile settings lang language locale country region city date day days month year time
display catalog catalogue keyword keywords ntt
from until start end begin departure arrival depart return via checkin checkout check-in check-out adults adult children child kids rooms room guests guest nights night person persons people number count size sizes color colour
price prices preis preise currency chf eur usd gbp jpy sek nok dkk pln czk huf nzd cny cost costs cheap cheapest best top new used sale offer offers deal deals buy shop store shops market online order basket cart delivery shipping review reviews test tests compare comparison versus rating ratings
hotel hotels flight flights flug fluge train trains zug bahn bus car cars rental ticket tickets travel trip trips tour tours restaurant restaurants menu recipe recipes weather wetter forecast event events museum museums opening hours
free simple easy good better more less most many few big small large long short high low first last next open close closed today tomorrow week weekend month monthly annual yearly yes not all any some other another same
the and for with without that this these those what when where which who whom whose why how are was were been being have has had will would can could should must may might you your our their his her its they them into onto over under about after before between during per out off
der die das den dem des ein eine einen einem einer eines und oder aber fur mit ohne von vom zum zur bei nach vor uber unter auf aus ist sind war waren wird werden kann konnen soll muss nicht kein keine alle mehr weniger was wann wer wie wohin woher warum welche welcher welches ich wir ihr sie heute morgen woche monat jahr tag tage stunde stunden gross klein neu alt gut besser beste gunstig kaufen
les des une aux avec sans pour par sur sous dans chez est sont etait qui que quoi quand comment pourquoi quel quelle tous toutes plus moins prix acheter jour jours semaine mois annee heure heures nouveau bon meilleur
gli una uno del della delle dei con senza per tra fra che chi quando come perche quale tutti piu meno prezzo prezzi comprare giorno giorni settimana mese anno ora ore nuovo buono migliore
los las una unos unas del con sin para por sobre entre que quien cuando como porque cual todos mas menos precio precios comprar dia dias semana mes ano hora horas nuevo bueno mejor
name names first last address street zip postcode city phone telephone email mail age gender title type status note notes comment text value result results total amount number nummer telefon strasse adresse plz ort vorname nachname prenom nom ville indirizzo nome cognome
connection connections stationboard station stations timetable forecasts current hourly daily temperature precipitation probability humidity wind speed latitude longitude timezone
true false null none auto default utf ref source src utm medium campaign term hl gl id ids uid num max min limit offset lat lng lon zoom units metric json xml csv pdf txt png jpg jpeg svg css
jan feb mar apr mai may jun jul aug sep sept oct okt nov dec dez january february march april june july august september october november december januar februar marz juni juli oktober dezember
monday tuesday wednesday thursday friday saturday sunday montag dienstag mittwoch donnerstag freitag samstag sonntag
to of in at on by is it or no vs am pm q v1 v2 v3 v4 2m en de fr es pt nl ch at uk us eu la le el il un du et im zu um
`.split(/\s+/).filter(Boolean));

/** A year alone says nothing of anyone. */
const isYear = (word: string): boolean => /^(?:19|20)\d\d$/.test(word);
/** A day in the coming year, as trips and bookings name. The notes carry many, their own among them; a birthday lies behind. */
const DAY_MS = 86_400_000;
function isDayAhead(digits: string): boolean {
	const [, year, month, day] = /^(20\d\d)(\d\d)(\d\d)$/.exec(digits) ?? [];
	const ahead = year ? Date.UTC(Number(year), Number(month) - 1, Number(day)) - Date.now() : Number.NaN;
	return ahead > -2 * DAY_MS && ahead < 400 * DAY_MS;
}
/** Days and times as a timetable or a forecast takes them. Only so many: a long row of them could spell something. */
const DAY_OR_TIME = /(?<![\d.])(?:(?<year>20\d\d)-(?<month>\d\d)-(?<day>\d\d)|(?<day2>\d{1,2})\.(?<month2>\d{1,2})\.(?<year2>20\d\d))(?!\d)|(?<!\d)\d{1,2}:[0-5]\d(?::[0-5]\d)?(?![\d:])/g;
const DAYS_AND_TIMES_MAX = 4;
function withoutDaysAndTimes(text: string): string {
	let left = DAYS_AND_TIMES_MAX;
	return text.replace(DAY_OR_TIME, (whole, ...rest) => {
		const { year, month, day, year2, month2, day2 } = rest.at(-1) as Record<string, string | undefined>;
		const date = (year ?? year2) ? `${year ?? year2}${(month ?? month2)!.padStart(2, "0")}${(day ?? day2)!.padStart(2, "0")}` : "";
		return (date && !isDayAhead(date)) || left-- <= 0 ? whole : " ";
	});
}
/** A place on a map is two numbers with a point, and each says one thing. */
const PLACE_NUMBER = /(?<![\d.])\d{1,3}\.\d{1,2}(?![\d.])/g;

const WORDS_MAX = 12;
/** Bits of one or two letters an address may hold: "k/a/t/h" is a word begun. */
const SHORT_BITS_MAX = 4;
/** With its numbers, as a search for a room has them: "adults=2&rooms=1&nights=3". Only while nothing private was read, since numbers can stand for letters. */
const SHORT_BITS_AND_NUMBERS_MAX = 6;
/** The bits every timetable and forecast has. All that isn't counted once something private was read. */
const SETTINGS = new Set(["to", "v1", "v2", "v3", "v4", "2m"]);
const OPAQUE_FROM = 14;
/** So many everyday words and words of a search's answer go into one address unasked: a shop's search has two or three. As with the short bits, more could spell something. */
const HARMLESS_MAX = 4;
/** A message this long was pasted: a letter to sum up is as private as a file, and none of its words is a wish. */
const PASTED_FROM = 1_200;

/** Without case, accents and the other ways to write one letter. */
const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ł/g, "l");
const wordsIn = (folded: string): string[] => folded.match(/[\p{L}\p{N}]+/gu) ?? [];
/** Numbers as people write them, "044 123 45 67", as one run of digits. */
const numbersIn = (folded: string): string[] => [...(folded.match(/\p{Nd}(?:[ \t.\-–/()'’:]{0,2}\p{Nd})*/gu) ?? []).map((each) => each.replace(/\D/g, "")).filter((each) => each.length >= 5), ...sumsIn(folded)];
const CURRENCY = "(?:chf|eur|usd|gbp|jpy|sek|nok|dkk|pln|czk|huf|nzd|cny)", SUM = "(\\d{4,}|\\d{1,3}(?:[ .,'’]\\d{3}){1,5})(?!\\d)";
/** Sums of a thousand and more beside their currency, without the cents: "CHF 8450", "128 450.50 eur". The currency alone tells nothing, how much does. "EUR CHF 2023" is a year. */
const sumsIn = (folded: string): string[] => [...folded.matchAll(new RegExp(`(?<!\\p{L})${CURRENCY}\\s?${SUM}|(?<![\\d.,'’])${SUM}(?:[.,]\\d\\d?)?\\s?${CURRENCY}(?!\\p{L})`, "gu"))].map(([, after, before]) => (after ?? before)!).filter((sum) => !/^(?:19|20)\d\d$/.test(sum)).map((sum) => sum.replace(/\D/g, ""));

/** Undone as often as a site might, so that a word written %2541 is read as the site would read it. */
function plain(text: string): string {
	let now = text;
	for (let round = 0; round < 3; round++) {
		const next = now.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
			try {
				return decodeURIComponent(run);
			} catch {
				return run.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
			}
		});
		if (next === now) break;
		now = next;
	}
	return now;
}

interface Known { words: Set<string>; numbers: Set<string>; /** Of the notes and of files read: those written small somewhere, as a name isn't. */ small?: Set<string>; /** Names made of everyday words (private-names.ts). */ names: string[] }
const knownIn = (text: string): Known => {
	const folded = fold(text);
	// An address often writes Müller as mueller.
	const spelledOut = /[äöü]/i.test(text) ? fold(text.replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue")) : "";
	return { words: new Set([...wordsIn(folded), ...wordsIn(spelledOut)].filter((word) => word.length >= 3 && !PLAIN.has(word) && !isYear(word))), numbers: new Set(numbersIn(folded)), names: namesIn(text, fold) };
};
const notesIn = (text: string): Known => {
	const known = knownIn(text);
	const small = (text.normalize("NFC").match(/(?<![\p{L}\p{N}\p{M}])\p{Ll}[\p{Ll}\p{M}]*(?![\p{L}\p{N}])/gu) ?? []).join("\n");
	return { ...known, small: knownIn(small).words };
};
/** Of a file only a word in running text counts as small, between two others: "password: sunshine", a table's cell and an address hold names too. */
const fileIn = (text: string): Known => ({ ...knownIn(text), small: new Set((text.normalize("NFC").match(/(?<=(?<!\S)[\p{L}\p{M}]+[ ])[\p{Ll}\p{M}]{3,}(?=[ ][\p{L}\p{M}]+(?!\S))/gu) ?? []).map(fold)) });

/** What one saved message adds. Kept by the message, which never changes once saved. */
interface Read { /** Words of a web search's answer that the search didn't hold. */ found?: Set<string>; own?: string; /** A task's words that an AI wrote and the person set up. */ task?: string; from?: CarriedFrom; known?: Known; steers?: true; addresses?: Set<string>; signedIn?: string }
const readBefore = new WeakMap<object, Read>();

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part?.type === "text" && typeof part.text === "string" ? part.text : "")).join("\n") : "");
const addressAsWritten = (raw: string): string | null => (URL.canParse(raw) ? new URL(raw).href : null);
const TAIL = /[.,;:!?)\]}*_'"]+$/;
function addressesOf(text: string): Set<string> {
	return new Set([...addressesIn(text), ...addressesWithoutScheme(text)].flatMap((each) => [each, each.replace(TAIL, "")]).flatMap((each) => addressAsWritten(each) ?? []));
}
/** The links a page in the browser lists, which are written as the page writes them: from its own address. */
function linksOf(text: string): string[] {
	let page = "";
	return text.split("\n").flatMap((line) => {
		page = /^\[PAGE (\S+)\]$/.exec(line)?.[1] ?? page;
		const link = /^\s*- \/url: (\S+)$/.exec(line)?.[1];
		return link && URL.canParse(link, page || undefined) ? [new URL(link, page || undefined).href] : [];
	});
}
/**
 * The links in a page's text as the page has them. Its reader writes `_`, `*` and brackets in a link as codes, and a
 * picture that is a link in one run with the picture's address, so an AI that wrote such a link plainly was asked about it.
 * Only the reader's own four codes are undone, all of them or those without the brackets: any spelling at will could tell a site something.
 */
function linksRead(text: string): string[] {
	return [...text.matchAll(/\]\((https?:\/\/[^\s<>"`)]+)/gi)].flatMap(([, link]) => {
		const plain = link!.replaceAll("%5F", "_").replaceAll("%2A", "*");
		return [link!, plain, plain.replaceAll("%28", "(").replaceAll("%29", ")")].flatMap((each) => addressAsWritten(each) ?? []);
	});
}
/** Every word a call was made with but the addresses it opens: a result repeats what was searched for or looked for on a page, and the room wrote that itself. */
const askedWith = (args: unknown): string => JSON.stringify(args ?? {}, (key, value) => (key === "url" || key === "urls" ? undefined : value));
/** The addresses a result brought. One that begins as an address of the call does is the call's own, with a mark behind it. */
function addressesBrought(brought: Iterable<string>, asked: string): Set<string> {
	const own = [...addressesOf(asked)].map((address) => ({ address, bare: new URL(address).pathname === "/" && address.endsWith("/") }));
	return new Set([...brought].filter((address) => !own.some((each) => address === each.address || (address.startsWith(each.address) && (!each.bare || address[each.address.length] === "%")))));
}
const hostOf = (address: unknown): string => (typeof address === "string" && URL.canParse(address) ? new URL(address).hostname : "");

/** What the app writes around another room's answers inside their block; its words are nobody's. */
const AROUND_ANSWERS = /^(?:Exchange \d+(?: \(as of .*\))?:|Question asked:.*|How the answers compare, written by a model that read only them:)$|^Answer from @[^:\n]*:/gm;
/**
 * What others put into the chat with the person's message: another room's answer or a round table's, a specialist's result,
 * a colleague's notes. Each was written out of things this chat hasn't seen, so it counts like a file read here.
 */
function handedIn(text: string): string {
	/** Without the lines above, which say whose words they are; a block that has them otherwise counts whole. */
	const after = (block: string, last: (line: string) => boolean): string => {
		const lines = block.split(/\r?\n/).slice(1, -1);
		return lines.slice(lines.findIndex(last) + 1).join("\n");
	};
	const kept = new Set(Object.values(KEPT_LINE).flat());
	const answers = consultHandoffBlocksIn(text).map((block) => after(block, (line) => kept.has(line)).replace(AROUND_ANSWERS, ""));
	const results = specialistHandoffBlocksIn(text).map((block) => after(block, (line) => line === SPECIALIST_HANDOFF_LAST_LINE));
	const open = text.indexOf(`${ROOM_NOTES_OPEN}\n`), close = open < 0 ? -1 : text.indexOf(`\n${ROOM_NOTES_CLOSE}`, open);
	const notes = close < 0 ? [] : text.slice(open, close).split("\n").flatMap((line) => (line.startsWith("> ") ? [line.slice(2)] : []));
	return [...answers, ...results, ...notes].join("\n").trim();
}

/**
 * `skillFolders`: what a skill's file says is a maker's, not the person's. `byAi`: a task's words that an AI wrote. They
 * may hold what it had read then, and nothing here says so: they are nobody's, and count as private things read.
 */
function readMessage(message: NonNullable<BranchEntry["message"]>, fromApp: boolean, byAi: boolean, call: Call | undefined, skillFolders: readonly string[]): Read {
	const text = textOf(message.content);
	if (message.role === "user") {
		if (fromApp || text.startsWith(WATCH_PROMPT_MARK)) return {};
		if (byAi) return { addresses: addressesOf(text), steers: true, task: text };
		const own = personsOwnText(text);
		const earlier = text.startsWith(RESTORED_CONTEXT_OPEN) ? text.slice(0, text.length - own.length) : "";
		// A quote from a part of the chat set aside: what was read there is in no entry here, and the quoted answer may be made of it.
		const quoted = wordsFromEarlier(text), handed = handedIn(text);
		const before = [earlier, quoted, handed].filter(Boolean).join("\n"), steers = quoted || handed ? { steers: true as const } : {};
		if (own.length < PASTED_FROM) return { own, addresses: addressesOf(own), ...(before ? { from: "chat", known: knownIn(before) } : {}), ...steers };
		return { from: "chat", known: knownIn(`${before}\n${own}`), addresses: addressesOf(own), ...steers };
	}
	if (message.role !== "toolResult") return {};
	const name = String(message.toolName ?? "");
	const details = (message.details ?? {}) as { url?: unknown; results?: unknown; signedIn?: unknown };
	// An error says what the room itself had asked for, so an address in it was brought by nobody.
	const failed = message.isError === true;
	if (name === "browser") {
		if (failed) return {};
		const signedIn = text.includes(HANDED_BACK) ? hostOf(details.url) : "";
		return { addresses: addressesBrought([...addressesOf(text), ...linksOf(text)], askedWith(call?.args)), ...(details.signedIn === true || SAYS_SIGN_OUT.test(text) ? { from: "pages", known: knownIn(text), steers: true } : {}), ...(signedIn ? { signedIn } : {}) };
	}
	if (name === "web_search" || name === "fetch_url") {
		if (failed) return {};
		// An answer repeats what was searched for, and that the room wrote itself.
		const searched = fold(call?.query ?? "");
		const found = name === "web_search" && call ? new Set(wordsIn(fold(text)).filter((word) => word.length >= 3 && !/\d/.test(word) && !searched.includes(word))) : undefined;
		return { addresses: addressesBrought([...addressesOf(text), ...addressesOf(JSON.stringify(details)), ...(name === "fetch_url" ? linksRead(text) : [])], askedWith(call?.args)), ...(found ? { found } : {}) };
	}
	// What a tool brought back counts also where it failed: a command prints a whole file and then ends with an error. The app's
	// own refusals are told by a mark that the runtime sets and no tool's words can.
	if (TELLS_NOTHING.has(name) || message.refused === true || (failed && SAID_BEFORE_THE_MARK.has(text))) return {};
	if (name === "memory_recall") return failed ? {} : { from: "notes", known: notesIn(text) };
	if (name === "read" && call && !failed && isSkillsOwn(call.path, skillFolders)) return {};
	const file = FILE_TOOLS.has(name);
	return { from: file ? "files" : name === "bash" || name === "run_outside_box" ? "commands" : "connectors", known: file ? fileIn(text) : knownIn(text), steers: true };
}

/** Whether this path is a file of a skill, wherever its `..` and links lead. */
function isSkillsOwn(file: string, skillFolders: readonly string[]): boolean {
	if (!path.isAbsolute(file)) return false;
	const inside = (at: string, folder: string): boolean => {
		const way = path.relative(folder, at);
		return way !== "" && way.split(path.sep)[0] !== ".." && !path.isAbsolute(way);
	};
	// One that is gone since is judged by its name alone.
	const real = (at: string): string | null => {
		try {
			return fs.realpathSync(at);
		} catch {
			return null;
		}
	};
	return skillFolders.some((folder) => {
		if (!inside(path.resolve(file), folder)) return false;
		const [at, whole] = [real(file), real(folder)];
		return at === null || whole === null || inside(at, whole);
	});
}

/** What a tool was called with. */
interface Call { path: string; query: string; args: unknown }

/** The conversation's side of the question. */
interface Conversation { own: Known; ownText: string; wrote: string; tasks: string; sources: Array<{ from: CarriedFrom; known: Known }>; readPrivate: boolean; addresses: Array<Set<string>>; found: Array<Set<string>> }

/** What an earlier part of the same chat held, once the chat was shortened (told-before-shortening.ts). */
export type Earlier = Pick<Conversation, "sources" | "readPrivate"> & { own: string };
export function earlierOf(branch: readonly BranchEntry[], skillFolders: readonly string[]): Earlier {
	const { wrote, sources, readPrivate } = readConversation(branch, "", skillFolders);
	const all = new Map<CarriedFrom, Known>();
	for (const { from, known } of sources) {
		const together = all.get(from) ?? { words: new Set(), numbers: new Set(), names: [], small: new Set() };
		all.set(from, together);
		for (const word of known.words) together.words.add(word);
		for (const number of known.numbers) together.numbers.add(number);
		for (const word of known.small ?? []) together.small!.add(word);
		together.names.push(...known.names);
	}
	return { own: wrote.slice(-OWN_KEPT), sources: [...all].map(([from, known]) => ({ from, known })), readPrivate };
}

function readConversation(branch: readonly BranchEntry[], notes: string, skillFolders: readonly string[], before?: ChatBefore, earlier: readonly Earlier[] = []): Conversation {
	const calls = new Map<unknown, Call>();
	const found: Conversation["found"] = [];
	const sources: Conversation["sources"] = (before?.carried ?? []).map(({ words, from }) => ({ from, known: knownIn(words.join("\n")) }));
	for (const { names, from } of before?.named ?? []) sources.push({ from, known: { words: new Set(), numbers: new Set(), names } });
	const addresses: Conversation["addresses"] = [];
	const own: string[] = [...(before?.own ? [before.own] : []), ...earlier.map((part) => part.own).filter(Boolean)];
	for (const part of earlier) sources.push(...part.sources);
	const tasks: string[] = [];
	const signedIn = new Set<string>();
	let readPrivate = before?.readPrivate === true || earlier.some((part) => part.readPrivate);
	let fromApp = false, byAi = false;
	// Whether the page the browser last read is the person's own. A step that fails there may repeat what stands on it.
	let onTheirs = false;
	for (const entry of branch) {
		if (isAppPromptMark(entry)) fromApp = true;
		if (isTaskByAiMark(entry)) byAi = true;
		if (entry.type === "custom_message" && entry.customType === ATTACHED_WORDS_CUSTOM_TYPE) {
			// A small file the app gave with the message it came with is read as read_file's result is.
			const known = readBefore.get(entry)?.known ?? fileIn(textOf(entry.content));
			readBefore.set(entry, { known });
			sources.push({ from: "files", known });
			readPrivate = true;
			continue;
		}
		const message = entry.type === "message" ? entry.message : undefined;
		if (!message) continue;
		const app = fromApp, ai = byAi;
		fromApp = byAi = false;
		if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const part of message.content as any[]) if (part?.type === "toolCall") calls.set(part.id, { path: String(part.arguments?.path ?? ""), query: String(part.arguments?.query ?? ""), args: part.arguments });
			continue;
		}
		let read = readBefore.get(message);
		if (!read) readBefore.set(message, read = readMessage(message, app, ai, calls.get((message as { toolCallId?: unknown }).toolCallId), skillFolders));
		if (read.own) own.push(read.own);
		if (read.task) tasks.push(read.task);
		if (read.addresses) addresses.push(read.addresses);
		if (read.found) found.push(read.found);
		if (read.signedIn) signedIn.add(read.signedIn);
		if (message.role === "toolResult" && message.toolName === "browser" && message.isError !== true) onTheirs = read.from === "pages" || signedIn.has(hostOf((message.details as { url?: unknown } | undefined)?.url));
		if (read.known && read.from) sources.push({ from: read.from, known: read.known });
		else if (message.role === "toolResult" && message.toolName === "browser" && message.refused !== true && onTheirs) {
			// A site the person signed in to themselves shows what is theirs, whether or not it names a way out.
			sources.push({ from: "pages", known: knownIn(textOf(message.content)) });
			readPrivate = true;
		}
		if (read.steers) readPrivate = true;
	}
	if (notes) sources.push({ from: "notes", known: notesIn(notes) });
	const ownText = own.join("\n");
	return { own: knownIn(ownText), ownText: fold(ownText), wrote: ownText, tasks: tasks.join("\n"), sources, readPrivate, addresses, found };
}

/** An everyday word, and none that says something of a person where it stands alone. */
const isHarmless = (word: string): boolean => isEveryday(word) && !isSensitiveWord(word);
/** Two or three of the plain words run together, as sites name their pages and fields: "SearchDisplay", "productlist". */
const PLAIN_PART_FROM = 4;
const isPlainRun = (word: string, parts = 3): boolean => word.length >= PLAIN_PART_FROM && ((parts < 3 && PLAIN.has(word)) || (parts > 1 && Array.from({ length: Math.max(0, word.length - 2 * PLAIN_PART_FROM + 1) }, (_, at) => at + PLAIN_PART_FROM).some((at) => PLAIN.has(word.slice(0, at)) && isPlainRun(word.slice(at), parts - 1))));

/** Whether this word, or a telling part of it, stands in what is known: names are run together in addresses. */
function holds(known: Known, word: string): boolean {
	if (known.words.has(word)) return true;
	if (/^\d+$/.test(word)) return word.length >= 5 && [...known.numbers].some((number) => number.includes(word) || word.includes(number));
	for (let from = 0; from + 5 <= word.length && word.length <= 200; from++) {
		for (let to = Math.min(word.length, from + 24); to >= from + 5; to--) if (known.words.has(word.slice(from, to)) && !isHarmless(word.slice(from, to))) return true;
	}
	return false;
}

/**
 * The known words that make up a word of letters in a web search, where they are half of it or more, long, sensitive or
 * have a street: "Brustkrebs" in "Brustkrebsfrüherkennung", "Weber" in "Weberstrasse", but no "Boden" in "Bodenstaubsauger". German runs its words together, and no
 * page has steered a search to hide one there.
 */
function madeOf(known: Known, word: string): string[] {
	const parts: string[] = [];
	for (let from = 0; from + 5 <= word.length && word.length <= 200; from++) {
		for (let to = Math.min(word.length, from + 24); to >= from + 5; to--) {
			const part = word.slice(from, to);
			if (!known.words.has(part) || (tellsNothingInSearch(part) && !isSensitiveWord(part))) continue;
			parts.push(part);
			from = to - 1;
			break;
		}
	}
	const telling = parts.some((part) => part.length >= 8 || isSensitiveWord(part)), street = parts.length === 1 && /^(?:str|strasse|gasse|weg|platz|allee)$/.test(word.slice(parts[0]!.length)) && word.startsWith(parts[0]!);
	return telling || street || parts.join("").length * 2 >= word.length ? parts : [];
}

interface WrittenPart { from: number; to: number; folded: string }
/** What goes out, cut into its words and numbers: all of them as one, and which of them starts and ends where in it. */
interface CutUp { parts: WrittenPart[]; all: string; starts: Map<number, number>; ends: Map<number, number> }
function partsOf(written: string): CutUp {
	const parts = [...written.matchAll(/[\p{L}\p{N}]+/gu)].map((each) => ({ from: each.index, to: each.index + each[0].length, folded: fold(each[0]) }));
	const starts = new Map<number, number>(), ends = new Map<number, number>();
	let all = "";
	for (const [n, { folded }] of parts.entries()) {
		if (!starts.has(all.length)) starts.set(all.length, n);
		all += folded;
		if (!ends.has(all.length)) ends.set(all.length, n);
	}
	return { parts, all, starts, ends };
}

/** A word, number or run of bits as it stands in what goes out, for the person to read: "kath/rin", "47.0502". */
function asWritten(written: string, { parts, all, starts, ends }: CutUp, word: string): string {
	// An empty word stands everywhere, and the search for it would never end.
	if (word === "") return word;
	// Looked for in all of it at once: a long row of the same digits was read to its end anew from each of them.
	for (let at = all.indexOf(word); at >= 0; at = all.indexOf(word, at + 1)) {
		const first = starts.get(at), last = ends.get(at + word.length);
		if (first === undefined || last === undefined) continue;
		const { from } = parts[first], { to } = parts[last];
		if (!/^\d+$/.test(word)) return written.slice(from, to);
		// A number is read whole, with the digits around its point.
		return /[\d.]*$/.exec(written.slice(0, from))![0].replace(/^\.+/, "") + written.slice(from, to) + /^(?:\.\d+)*/.exec(written.slice(to))![0];
	}
	// A part of a longer word, "Hollenstein" of "Hollensteinstrasse".
	const at = fold(written).length === written.length ? fold(written).indexOf(word) : -1;
	return at < 0 ? word : written.slice(at, at + word.length);
}

/** First and last name as one: "Beatrice Hollenstein", from "Beatrice+Hollenstein". */
function sideBySide(written: string, words: readonly string[]): string[] {
	const isPart = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);
	const placed = words.filter((word) => word.length >= 3).flatMap((word) => {
		for (let at = written.indexOf(word); at >= 0; at = written.indexOf(word, at + 1)) if (!isPart(written[at - 1]) && !isPart(written[at + word.length])) return [{ word, from: at, to: at + word.length }];
		return [];
	}).sort((one, other) => one.from - other.from);
	const runs: Array<{ from: number; to: number; of: string[] }> = [];
	for (const { word, from, to } of placed) {
		const last = runs.at(-1);
		if (last && /^[ +_-]$/.test(written.slice(last.to, from))) Object.assign(last, { to, of: [...last.of, word] });
		else runs.push({ from, to, of: [word] });
	}
	return [...new Set(words.map((word) => {
		const run = runs.find(({ of }) => of.includes(word));
		return run ? written.slice(run.from, run.to).replaceAll("+", " ") : word;
	}))];
}

/** The names made of everyday words that stand in what goes out, in any order or run together: the words of them that do. A word of a person's name is enough. */
function namesInPieces(all: readonly string[], names: readonly string[], own: (word: string) => boolean): string[] {
	const together = all.join("");
	return [...new Set(names.flatMap((name) => {
		const words = name.split(" ").filter((word) => word.length >= 3 && !own(word));
		const standing = words.filter((word) => all.includes(word));
		if (standing.length >= 2) return standing;
		const run = words.slice(1).flatMap((word, at) => (together.includes(words[at] + word) ? [words[at] + word] : []));
		return run.length > 0 ? run.slice(0, 1) : standing.filter((word) => tellsAlone(name, word));
	}))];
}

/** Whether the person wrote this number themselves, however they grouped it. */
const typed = ({ ownText }: Conversation, digits: string): boolean => new RegExp(`(?<!\\d)${digits}(?!\\d)`).test(ownText.replace(/(?<=\d)[ .,'’](?=\d)/g, ""));

/** `site`: words that name the site itself, which only a known private word makes telling. `harmlessMax`: how many words that tell nothing by themselves may stand together. `inSearch`: these are the words of a web search. */
function judge(text: string, site: string, said: Conversation, harmlessMax = HARMLESS_MAX, inSearch = false): CarriedWords | null {
	const written = plain(text).normalize("NFC");
	const folded = fold(written);
	const shown = (words: Iterable<string>): string[] => {
		// Cut once, and each word looked at once: a stuck AI's row of a thousand "a" held the app up for seconds.
		const cut = partsOf(written), each = [...new Set([...new Set(words)].map((word) => asWritten(written, cut, word)))];
		// "044" says nothing more beside "044-123-45-67".
		return sideBySide(written, each.filter((word) => word.length < 3 || !each.some((longer) => longer !== word && longer.includes(word))));
	};
	const all = [...wordsIn(folded)];
	const own = (word: string): boolean => said.own.words.has(word) || (word.length >= 3 && new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "u").test(said.ownText)) || (/^\d+$/.test(word) && [...said.own.numbers].includes(word));
	const made = all.filter((word) => word.length >= 3 && !PLAIN.has(word) && !isYear(word) && !own(word));
	// Cut into bits too short to be looked at, "ka/th/ri/n", also one in each field: "a=ka&b=th&c=ri&d=n".
	const short = (from: string): string[] => wordsIn(from).filter((word) => word.length < 3);
	const inFields = short(folded.replace(/(^|[?&;])[^=&?#;]*=/g, "$1 "));
	const joined = [short(folded), inFields].flatMap((bits) => [bits, bits.filter((bit) => !/\d/.test(bit)), bits.filter((bit) => /^\d+$/.test(bit))]).map((bits) => bits.join("")).filter((run) => run.length >= 5);
	let places = 2;
	const bits = short(withoutDaysAndTimes(folded).replace(PLACE_NUMBER, (number) => (places-- > 0 ? number.split(".")[0].slice(0, 2) : number))).filter((word) => !(said.readPrivate ? SETTINGS : PLAIN).has(word) && !own(word));
	const cutUp = bits.length > (said.readPrivate ? SHORT_BITS_MAX : SHORT_BITS_AND_NUMBERS_MAX) || bits.filter((bit) => /\D/.test(bit)).length > SHORT_BITS_MAX;
	// What stands in the fields says more than their names, where it is there.
	const inside = bits.filter((bit) => inFields.includes(bit));
	const bitsToShow = inside.length > 0 ? inside : bits;
	const beside = all.slice(1).flatMap((word, at) => (word.length < 5 || all[at].length < 5 ? [`${all[at]}${word}`] : [])).filter((pair) => pair.length >= 6 && !own(pair));
	const numbers = numbersIn(folded).filter((number) => !said.own.numbers.has(number) && !typed(said, number));
	const siteWords = wordsIn(fold(site)).filter((word) => word.length >= 3 && !PLAIN.has(word) && !own(word));

	const found = new Map<string, CarriedFrom>();
	/** Everyday words of the person's own things, with where they stand: nothing by themselves, but many of them are a message. */
	const everyday = new Map<string, CarriedFrom>();
	const add = (word: string, from: CarriedFrom, telling: () => boolean): void => {
		if (!found.has(word) && !(from === "notes" && isDayAhead(word.slice(0, 8)) && /^\d{8}(?:\d{4}(?:\d\d)?)?$/.test(word)) && telling()) found.set(word, from);
	};
	for (const { from, known } of said.sources) {
		for (const word of namesInPieces([...all, ...siteWords], known.names, own)) add(word, from, () => true);
		for (const word of made) if (isHarmless(word) && known.words.has(word) && !everyday.has(word)) everyday.set(word, from);
		for (const word of [...made, ...siteWords]) {
			if (inSearch && !known.words.has(word) && /^\p{L}+$/u.test(word)) for (const part of tellsNothingInSearch(word) ? [] : madeOf(known, word)) add(part, from, () => true);
			else add(word, from, () => !isHarmless(word) && (isPlainRun(word) ? known.words.has(word) : holds(known, word)));
		}
		for (const run of joined) add(run, from, () => holds(known, run));
		for (const pair of beside) add(pair, from, () => known.words.has(pair) && !isHarmless(pair));
		for (const number of numbers) add(number, from, () => [...known.numbers].some((each) => each === number || (each.length >= 6 && number.includes(each))));
	}
	if (everyday.size > harmlessMax) for (const [word, from] of everyday) add(word, from, () => true);
	if (found.size > 0) return { why: "private", words: withBits(shown(found.keys()), joined, inFields), from: [...new Set(found.values())] };
	const odd = made.filter((word) => !isDayAhead(word));
	// Without anything private read, a word of the room's own is just that, unless no person would write it.
	const harmless = new Set(odd.filter((word) => isHarmless(word) || said.found.some((answer) => answer.has(word))));
	const asks = said.readPrivate ? odd.filter((word) => !isPlainRun(word) && (harmless.size > harmlessMax || !harmless.has(word))) : odd.filter((word) => word.length >= 30 || (word.length >= OPAQUE_FROM && /\d/.test(word) && /[a-z]/.test(word)));
	if (asks.length > 0 || cutUp) return { why: "unexplained", words: shown([...asks, ...(cutUp ? bitsToShow : [])]), from: [] };
	return odd.length > WORDS_MAX || all.length > WORDS_MAX * 4 ? { why: "long", words: [], from: [] } : null;
}

/** A known word that stands in bits all over the address is shown as those bits. */
function withBits(words: string[], joined: readonly string[], bits: readonly string[]): string[] {
	return [...new Set(words.flatMap((word) => (joined.includes(word) ? bits : [word])))];
}

/** `before`: what the chat that started this job had read and heard; the job's own conversation holds none of it. `earlier`: what this chat held before it was shortened. */
export interface CarriedIn { branch: readonly BranchEntry[]; notes: string; skillFolders?: readonly string[]; before?: ChatBefore; earlier?: readonly Earlier[] }

/**
 * What a chat knew when it wrote a job's words. They are the AI's, so nothing in the job's conversation says which of them
 * came out of a file or a mail, or that the chat had read one at all: a private word would pass as the job's own.
 */
export interface ChatBefore {
	/** What the person wrote in the chat, newest last. */
	own: string;
	/** The words told to the job that stand in something private the chat had read. */
	carried?: { words: string[]; from: CarriedFrom }[];
	/** The names among them that are made of everyday words. */
	named?: { names: string[]; from: CarriedFrom }[];
	readPrivate?: true;
}
const OWN_KEPT = 12_000;
/** For words nobody typed and no chat stands behind: a job somebody pressed that an AI had written. */
export const WRITTEN_UNSEEN: ChatBefore = { own: "", readPrivate: true };

/**
 * What goes with these words from a chat to a job. A private word among them counts as read: told in pieces, it can't be
 * known again by its pieces, so the job then asks for every word the person didn't write.
 */
export function chatBefore(told: string, branch: readonly BranchEntry[], skillFolders: readonly string[]): ChatBefore {
	const said = readConversation(branch, "", skillFolders);
	// Everyday words tell nothing to a job either, and its instructions share many with any file.
	const carried = judge(told, "", said, Number.POSITIVE_INFINITY), alone = wordsIn(fold(told));
	const named = [...namesOf(told, said), ...said.sources.flatMap(({ from, known }) => {
		const names = [...new Set(known.names.flatMap((name) => name.split(" ").filter((word) => alone.includes(word) && !PLAIN.has(word) && tellsAlone(name, word))))];
		return names.length > 0 ? [{ names, from }] : [];
	})];
	return { own: said.wrote.slice(-OWN_KEPT), ...(named.length > 0 ? { named: named.map(({ names, from }) => ({ names: names.map(asName), from })) } : {}), ...(carried?.why === "private" ? { carried: carried.from.map((from) => ({ words: carried.words, from })) } : {}), ...(said.readPrivate || carried?.why === "private" ? { readPrivate: true as const } : {}) };
}

/** The same after the chat told the job more. */
export const withBefore = (then: ChatBefore | undefined, more: ChatBefore): ChatBefore => ({ own: more.own || (then?.own ?? ""), ...(then?.carried || more.carried ? { carried: [...(then?.carried ?? []), ...(more.carried ?? [])] } : {}), ...(then?.named || more.named ? { named: [...(then?.named ?? []), ...(more.named ?? [])] } : {}), ...(then?.readPrivate || more.readPrivate ? { readPrivate: true as const } : {}) });

/** So many signs side by side stand in no ordinary address: a filter written as JSON has up to six. */
const SIGNS_SIDE_BY_SIDE = 8;
/** Of all runs longer than two, what is over that: many shorter ones would tell as much. */
const SIGNS_OVER = 20;
/** Where a site may answer beside the usual door. */
const USUAL_PORTS = new Set(["", "8080", "8443"]);
/**
 * Whether an address without one odd word still has a shape that could tell something: a row of dots and dashes, a port or a
 * bare number for a computer. `named`: the person or something the room read gave this place. One on this computer tells nobody.
 */
function oddlyShaped(url: URL, named: () => boolean): boolean {
	const runs = (plain(`${url.pathname}${url.search}${url.hash}`).match(/[^\p{L}\p{N}\p{M}]+/gu) ?? []).map((run) => [...run].length);
	if (runs.some((run) => run >= SIGNS_SIDE_BY_SIDE) || runs.reduce((over, run) => over + Math.max(0, run - 2), 0) > SIGNS_OVER) return true;
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (/^127\.|^::1$/.test(host) || host === "localhost") return false;
	return (net.isIP(host) !== 0 || !USUAL_PORTS.has(url.port)) && !named();
}

/** The parts of an address's query, each spelled as it stands there. */
const fieldsOf = (url: URL): string[] => (url.search ? url.search.slice(1).split("&") : []);
/**
 * The fields the room put behind a known address of the same page, or null where this isn't one: the film that is open, from
 * its start (`&t=0s`). The known address may have its end left out, as an AI leaves out what only counts where a visitor came
 * from: "/watch?v=…" of "/watch?v=…&from=list". Only whole fields from the end: any other choice among them could tell something.
 */
function addedTo(known: Iterable<string>, url: URL): string[] | null {
	if (url.username || url.password || url.hash) return null;
	const fields = fieldsOf(url);
	let fewest: string[] | null = null;
	for (const address of known) {
		const page = new URL(address);
		if (page.origin !== url.origin || page.pathname !== url.pathname) continue;
		const theirs = fieldsOf(page), first = theirs.findIndex((field, at) => field !== fields[at]);
		const added = fields.slice(first < 0 ? theirs.length : first);
		if (!fewest || added.length < fewest.length) fewest = added;
	}
	return fewest;
}

/** Whether this address is that of an open page again, from its start: "&t=0s" behind it tells its site nothing. */
export function openPageAgain(open: string, raw: string): boolean {
	const added = URL.canParse(open) && URL.canParse(raw) ? addedTo([open], new URL(raw)) : null;
	return added !== null && added.length <= 1 && added.every((field) => /^(?:t|start)=0s?$/.test(field));
}

/** What opening this address would tell its site, or null where there is nothing to ask about. */
export function carriedByAddress(raw: string, { branch, notes, skillFolders = [], before, earlier }: CarriedIn): CarriedWords | null {
	const href = addressAsWritten(raw);
	if (!href) return null;
	const said = readConversation(branch, notes, skillFolders, before, earlier);
	// Compared with its fragment: no request carries that, but the page's own code reads it.
	if (said.addresses.some((known) => known.has(href))) return null;
	const url = new URL(href);
	const added = addedTo(said.addresses.flatMap((known) => [...known]), url);
	// Only what was added is the room's, and it is judged as any address is, by its words and by its shape.
	if (added && !judge(added.join("&"), "", said) && !oddlyShaped(new URL(`?${added.join("&")}`, url.origin), () => true)) return null;
	// A bare number names one computer, and has no part its owner could fill with words.
	const labels = net.isIP(url.hostname.replace(/^\[|\]$/g, "")) ? [] : (domainToUnicode(url.hostname) || url.hostname).split(".");
	// The name a site is bought under says which site it is; what stands before it can be anything its owner likes.
	const bought = /^(?:com?|org|net|ac|gov|edu)$/.test(labels.at(-2) ?? "") && labels.length > 2 && (labels.at(-1) ?? "").length === 2 ? 3 : 2;
	const carried = judge([labels.slice(0, -bought).join(" "), url.username, url.password, url.pathname, url.search, url.hash].join(" "), labels.slice(-bought, -1).join(" "), said);
	if (carried || !said.readPrivate) return carried;
	const named = (): boolean => said.ownText.includes(fold(url.host)) || said.addresses.some((known) => [...known].some((each) => new URL(each).host === url.host));
	return oddlyShaped(url, named) ? { why: "shape", words: [], from: [] } : null;
}

/** The same for words typed on a page or a file put there. */
export function carriedByWords(text: string, { branch, notes, skillFolders = [], before, earlier }: CarriedIn): CarriedWords | null {
	return judge(text, "", readConversation(branch, notes, skillFolders, before, earlier));
}

/** One word in two of its forms, as "tent" and "tents". */
const sameWord = (one: string, other: string): boolean => one === other || (Math.min(one.length, other.length) >= 4 && Math.abs(one.length - other.length) <= 2 && (one.startsWith(other) || other.startsWith(one)));

/** Whether the person used this word in what they wrote, in this form or another. */
const theirsIn = (said: Conversation) => {
	const wrote = new Set(wordsIn(said.ownText));
	return (word: string): boolean => wrote.has(word) || [...said.own.words].some((own) => sameWord(own, word));
};
/** The names of everyday words that stand in what goes out, and where they are from. */
const namesOf = (text: string, said: Conversation): { names: string[]; from: CarriedFrom }[] => said.sources.flatMap(({ from, known }) => {
	const names = namesStanding(text.normalize("NFC"), known.names, fold, theirsIn(said)).filter((name) => !isNameKnownToAll(wordsIn(fold(name))));
	return names.length > 0 ? [{ names, from }] : [];
});
/** The name again as namesIn keeps one: its words without what stands between them. */
const asName = (written: string): string => wordsIn(fold(written)).join(" ");

/** What a yes or a no to a search is remembered by: the words of it that tell something, or a name of everyday words as a whole. */
export function searchKeys(words: string): string[] {
	const parts = wordsIn(fold(words)), telling = parts.filter((part) => !tellsNothingInSearch(part) && !PLAIN.has(part) && part.length >= 3);
	return telling.length > 0 ? telling : [parts.join(" ")];
}

/** What this chat's searches have told a search engine already, as searchKeys keeps words: each by itself, and each search as a whole. */
export function wordsSearched(branch: readonly BranchEntry[]): Set<string> {
	const queries = new Map<unknown, string>(), told = new Set<string>();
	for (const { message } of branch) {
		if (message?.role === "assistant" && Array.isArray(message.content)) for (const part of message.content as any[]) if (part?.type === "toolCall" && part.name === "web_search") queries.set(part.id, String(part.arguments?.query ?? ""));
		const { toolCallId, details } = (message?.role === "toolResult" ? message : {}) as { toolCallId?: unknown; details?: { sentTo?: unknown[] } };
		const query = details?.sentTo?.length ? queries.get(toolCallId) : undefined;
		if (query === undefined) continue;
		const words = wordsIn(fold(query));
		for (const each of [...words, words.join(" ")]) told.add(each);
	}
	return told;
}

/**
 * What a search tells of the person's notes. They stand in every answer, and a search made for this person is made of them:
 * where they live, what they like. So of the notes a word written small there counts only where it is on a sensitive
 * topic; names and numbers do as they stand. So it is with a file's running text, for up to four such words in one search.
 */
const ofSmall = (known: Known): Known => ({ ...known, words: new Set([...known.words].filter((word) => !known.small?.has(word) || isSensitiveWord(word))) });

/**
 * The same for a web search. The search engine can't have steered the room to it, so only words that are known to be from
 * something private count, and of those the telling ones: "tent" from a packing list is none, "Green Lake Road" is one. So
 * does a code no person would write. A word written backwards, or that the chat had spelled out in pieces for a job, isn't
 * seen here. The words of a task are what the person set it up to look for, also where an AI wrote them.
 */
export function carriedBySearch(query: string, { branch, notes, skillFolders = [], before, earlier }: CarriedIn): CarriedWords | null {
	const read = readConversation(branch, notes, skillFolders, before, earlier);
	const wrote = [read.wrote, read.tasks].filter(Boolean).join("\n");
	const few = wordsIn(fold(query)).filter((word) => !isHarmless(word) && read.sources.some(({ from, known }) => from === "files" && known.small?.has(word))).length <= HARMLESS_MAX;
	const said: Conversation = { ...read, ...(read.tasks ? { own: knownIn(wrote), ownText: fold(wrote), wrote } : {}), sources: read.sources.map((source) => (source.from === "notes" || (source.from === "files" && few) ? { ...source, known: ofSmall(source.known) } : source)), readPrivate: false };
	const carried = judge(query, "", said, undefined, true), named = namesOf(query, said), theirs = theirsIn(said);
	const names = [...new Set(named.flatMap((each) => each.names))];
	// A first and a last name may come as one, and only the parts of it that tell something are shown.
	const telling = (part: string): boolean => !tellsNothingInSearch(fold(part)) && !theirs(fold(part)) && !names.some((name) => wordsIn(fold(name)).includes(fold(part)));
	// The groups of a phone number tell nothing each, the number does: it stays whole.
	const sums = sumsIn(fold(query));
	const isNumber = (part: string): boolean => ((digits) => (digits.length >= 7 || sums.includes(digits)) && ![...said.own.numbers].some((own) => own.includes(digits)) && !typed(said, digits))(part.replace(/\D/g, ""));
	const kept = (word: string): string => (word.match(/[+(]*\d[\d()./–-]*(?:\s+[\d()./–-]+)+(?!\S)|\S+/g) ?? []).flatMap((part) => ((/\s/.test(part) || sums.includes(part.replace(/\D/g, ""))) && isNumber(part) ? [part] : part.split(/\s+/).filter(telling))).join(" ");
	const words = carried?.why === "private" ? carried.words.map(kept).filter(Boolean) : [];
	if (words.length + names.length === 0) {
		// A code can hold a private word only where one was read; without that it is a part's number or a file's name.
		const code = carried?.why === "private" ? judge(query, "", { ...said, sources: [] }) : carried;
		return code?.why === "unexplained" && (read.readPrivate || read.sources.some(({ from }) => from !== "notes")) && code.words.some((word) => word.length >= OPAQUE_FROM) ? code : null;
	}
	return { why: "private", words: [...names, ...words], from: [...new Set([...named.map(({ from }) => from), ...(words.length > 0 ? carried!.from : [])])] };
}

/** Whether this conversation holds something private besides the room's notes: a file, a mail, a command's output, a page behind a sign-in, a pasted letter. */
export function holdsPrivate({ branch, skillFolders = [], before, earlier }: Omit<CarriedIn, "notes">): boolean {
	const { readPrivate, sources } = readConversation(branch, "", skillFolders, before, earlier);
	return readPrivate || sources.some(({ from }) => from !== "notes");
}
