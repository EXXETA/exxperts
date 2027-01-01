// What a room's own search leaves out of its earlier chat once the person had it forget something.
//
// Forgetting deletes the note. The person's words stay in the chat, theirs to find with Search or to delete, but a room
// that looks through its earlier chat found them there too, and told the person what they had it forget, or that they
// had. So recall leaves out the sentences that say a forgotten note, the ask to forget it, and the room's word that it
// did. Nothing is written and the chat stays whole. Nor does it give an archived note that says it: one moved out because
// memory was full says the matter as well as the chat does, and stays the person's to put back or to delete for good.
//
// Some of what a person has a room forget was never a note: something told in confidence, which the room rightly kept
// out. The forget then keeps the chat's own words for it (persistent-room-forget-tool.ts `said`), and recall leaves out
// the sentences that say it and the room's whole answer to them, which goes into it at length. Where the room answered
// such an ask without the tool, code can't tell "forget what I said about Theo" from "forget the blue one, we take the
// green": the rows it may mean carry the ask, for the room to go by. Where the ask is plainly about something told
// (forget-unmet.ts asksToForgetTold) it holds by itself: once in sixty chats a room never made the call, and named the
// matter in the next chat. So does an order with nothing beside it ("Forget the raku weekend."): shown the row with the
// ask under it, the smallest AI told the matter in eight of ten chats, and said the ask was no word of the person's.
//
// Given back once memory says it again (their Undo, or they told it anew). A search for what was to be forgotten finds
// no more than any other, so no text the room reads can fetch it; a person who asks whether they had something
// forgotten is told that they did (asked-about-forgetting.ts). What the person said after the forget is never touched.
// The room's own later words are, where they repeat the matter: a room that once named it all the same found its own
// answer in every later chat, and named it again. They stay from where the person tells it anew.

import { SENTENCE_ENDS } from "./sentence-ends.js";
import { isSharedServer } from "./server-hooks.js";
import { asksForNoTrace, matterNamed } from "./forget-everything.js";
import { asksToForget, asksToForgetTold, plainAsksToForget } from "./forget-unmet.js";
import { forgottenRow, localDay } from "./memory-entries.js";
import { type SearchDocument, type SearchHit, tokenize } from "./memory-search-index.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { ASKING_WORDS } from "./persistent-room-forget-tool.js";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME } from "./persistent-room-tool-policy.js";
import { readSessionPathMessages, type SessionPathSource } from "./session-path-reader.js";
import { tells } from "./whose-word.js";
import { isMonthOrWeekday } from "./years-in-notes.js";

/**
 * Words the person had the room forget, and when. `from`: a note's, deleted; the chat's (`said`), where no note said it;
 * or the ask's own (`asked`), where the room answered it without forgetting. `told`: that ask is about something told.
 * `plain`: it is an order to forget with nothing beside it.
 */
export interface ForgottenWords {
	text: string;
	at: number;
	from?: "said" | "asked";
	told?: true;
	plain?: true;
	/** Of `said`: that sentence alone, as an ask since deleted meant it; its names stand for nothing else. `oneFact`: so does what stands beside it. */
	alone?: true;
	oneFact?: true;
}

/** As they were counted for the places kept on disk (forgotten-by-hand.ts): a number there must mean the same words always. */
const COUNTED = /\n+|(?<=[.!?])\s+/;

export function wordsIn(content: unknown): string {
	if (typeof content === "string") return content;
	return Array.isArray(content) ? content.map((part) => (part?.type === "text" ? String(part.text ?? "") : "")).join("") : "";
}

/** An ask not met yet, with what was said right before it where it names nothing itself ("forget what I just said"). */
interface OpenAsk {
	ask: ForgottenWords;
	before: string[];
}

/**
 * The asks to forget that no call of the tool met: whatever the answer to them ended with, a question, a stop or a cut.
 * `over`: nothing more comes in this chat. In the one that goes on, the turn still answering an ask holds nothing yet:
 * the room may be looking for what to forget.
 */
function asksLeft(messages: readonly unknown[], over: boolean): ForgottenWords[] {
	const left: OpenAsk[] = [];
	let open: OpenAsk[] = [];
	// Read once the turn is over: a room told by the app that the note is still there goes on after its first answer.
	let ended = false;
	let answered = false;
	// Those the last answer ended without meeting, but with a question or cut short: the next answer may do the forgetting.
	let askedBack: OpenAsk[] = [];
	const theirs: string[] = [];
	const settle = () => {
		left.push(...askedBack, ...(answered ? open : []));
		askedBack = answered ? [] : open;
		open = [];
		ended = answered = false;
	};
	// A call may take something else than what was asked: an ask that shares no word with it stays where another shares one.
	const met = (texts: readonly string[]) => {
		const meets = ({ ask }: OpenAsk) => sharedWith(texts.join("\n"), wordsOf(askedWords(ask.text, ask.told))) > 0;
		if ([...open, ...askedBack].some(meets)) {
			open = open.filter((each) => !meets(each));
			askedBack = askedBack.filter((each) => !meets(each));
		} else if (open.length > 0) open = [];
		else askedBack = [];
	};
	for (const raw of messages) {
		const message = raw as { role?: unknown; toolName?: unknown; content?: unknown; timestamp?: unknown; stopReason?: unknown; details?: { deleted?: unknown; said?: unknown } } | null;
		if (message?.role === "user") {
			settle();
			const at = typeof message.timestamp === "number" ? message.timestamp : Date.now();
			const typed = userAuthoredPromptText(wordsIn(message.content));
			theirs.push(typed);
			const told = new Set(asksToForgetTold(typed));
			const plain = new Set(plainAsksToForget(typed));
			open = typed.split(SENTENCE_ENDS).map((text) => text.trim()).filter(asksToForget).map((text) => ({ ask: { text, at, from: "asked", ...(told.has(text) ? { told: true as const } : plain.has(text) ? { plain: true as const } : {}) }, before: told.has(text) && namesNothing(text) ? saidRightBefore(text, theirs) : [] }));
		} else if (message?.role === "toolResult" && message.toolName === PERSISTENT_ROOM_FORGET_TOOL_NAME) {
			const texts = [message.details?.deleted, message.details?.said].flatMap((of) => (Array.isArray(of) ? of : [])).map((each: { text?: unknown } | string) => String(typeof each === "string" ? each : each?.text ?? ""));
			if (texts.length > 0) met(texts);
		} else if (message?.role === "assistant" && ["stop", "length", "aborted"].includes(String(message.stopReason)) && open.length > 0) {
			const answer = wordsIn(message.content).trim();
			ended = true;
			answered = message.stopReason === "stop" && answer !== "" && !/[?？]["'”»)*_\s]*$/u.test(answer);
		}
	}
	left.push(...askedBack, ...(over || ended ? open : []));
	return left.flatMap(({ ask, before }) => [ask, ...before.map((text) => ({ text, at: ask.at, from: "said" as const }))]);
}

/** What a transcript's forgets took: the notes deleted, read from what each kept for its Undo, and what only the chat said. A shared server's take a note out to the archive, which recall leaves out by its reason. `over`: a chat read from another one, whose last answer is not still to come. */
export function forgottenIn(messages: readonly unknown[], { over = false }: { over?: boolean } = {}): ForgottenWords[] {
	if (isSharedServer()) return [];
	const taken = messages.flatMap((raw): ForgottenWords[] => {
		const message = raw as { role?: unknown; toolName?: unknown; timestamp?: unknown; details?: { deleted?: unknown; said?: unknown } } | null;
		if (message?.role !== "toolResult" || message.toolName !== PERSISTENT_ROOM_FORGET_TOOL_NAME) return [];
		const at = typeof message.timestamp === "number" ? message.timestamp : 0;
		const deleted = Array.isArray(message.details?.deleted) ? message.details.deleted : [];
		const said = Array.isArray(message.details?.said) ? message.details.said : [];
		return [
			...deleted.flatMap((note: { text?: unknown; removed?: unknown }) => {
				const text = typeof note?.removed === "string" ? note.removed : note?.text;
				return typeof text === "string" && text.trim() ? [{ text, at }] : [];
			}),
			...said.flatMap((text: unknown) => (typeof text === "string" && text.trim() ? [{ text, at, from: "said" as const }] : [])),
		];
	});
	return [...taken, ...asksLeft(messages, over)];
}

/**
 * The notes deleted by forgets the chat stepped back from: an edit of the message that asked, or an answer that failed,
 * leaves the step beside the chat's path, and the note stays deleted all the same (edit-last-message.ts). What only the
 * chat said is not among them: the ask itself was taken back.
 */
export function deletedBesidePath(entries: ReadonlyArray<{ id?: string; type: string; message?: unknown }>, path: ReadonlySet<string | undefined>): ForgottenWords[] {
	return forgottenIn(entries.flatMap((entry) => (entry.type === "message" && !path.has(entry.id) && (entry.message as { role?: unknown } | undefined)?.role === "toolResult" ? [entry.message] : []))).filter(({ from }) => !from);
}
/** Both, of a chat's session. */
export function forgottenInSession(session: SessionPathSource & { getEntries?(): ReadonlyArray<{ id: string; type: string; message?: unknown }> }, options: { over?: boolean; endsAt?: string } = {}): ForgottenWords[] {
	return [
		// Read with the marked entries: a forget done with Learning off is one all the same.
		...forgottenIn(readSessionPathMessages(session, { ...(options.endsAt === undefined ? {} : { endsAt: options.endsAt }), withMarked: true }), options),
		...deletedBesidePath(session.getEntries?.() ?? [], new Set(session.getBranch().map(({ id }) => id))),
	];
}

/** A word's stems, by the word: one search of a long chat reads its sentences many times over. Never a sentence, and empty on a shared server. */
const STEMS = new Map<string, readonly [en: string[], de: string[]]>();
const STEMS_MOST = 20_000;
function stemsOf(word: string): readonly [en: string[], de: string[]] {
	const known = STEMS.get(word);
	if (known) return known;
	const stems = [tokenize(word, "en"), tokenize(word, "de")] as const;
	if (!isSharedServer()) {
		if (STEMS.size >= STEMS_MOST) STEMS.clear();
		STEMS.set(word, stems);
	}
	return stems;
}

/** A text's words of its own, each as the stems it may be met on in German or English. */
function wordsOf(text: string): string[][] {
	const seen = new Set<string>();
	return (text.match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((word) => {
		const [en, de] = stemsOf(word);
		if (en.length === 0 || de.length === 0) return [];
		const key = [...en, ...de].join(" ");
		if (seen.has(key)) return [];
		seen.add(key);
		return [[...en, ...de]];
	});
}

/** Each sentence's stems, while one search is read: every forgotten matter asks for the same ones. Null outside of it. */
let bags: Map<string, ReadonlySet<string>> | null = null;
function bagOf(text: string): ReadonlySet<string> {
	const known = bags?.get(text);
	if (known) return known;
	const bag = new Set(wordsOf(text).flat());
	bags?.set(text, bag);
	return bag;
}

/** How many of a note's words a text holds. */
function sharedWith(text: string, note: readonly string[][]): number {
	const held = bagOf(text);
	return note.filter((word) => word.some((stem) => held.has(stem))).length;
}
/** Whether a text says the note: it holds half of the note's words, and two of them where the note has two. */
function says(text: string, note: readonly string[][]): boolean {
	return note.length > 0 && sharedWith(text, note) >= Math.max(Math.min(2, note.length), Math.ceil(note.length / 2));
}
/** Which sentences of a message say a note, by their number: what stays of a note deleted for good (forgotten-by-hand.ts). */
export function sentencesThatSay(message: string, note: string): number[] {
	const words = wordsOf(note);
	return numbered(message).flatMap(({ sentence, parts }) => (!asksToForget(sentence) && says(sentence, words) ? parts : []));
}
/** A message's sentences, each with the numbers of its parts as they are counted. */
function numbered(message: string): Array<{ sentence: string; parts: number[] }> {
	let next = 0;
	return message.split(SENTENCE_ENDS).map((sentence) => ({ sentence, parts: sentence.split(COUNTED).map(() => next++) }));
}
export const sentenceAt = (message: string, n: number): string => message.split(COUNTED)[n]?.trim() ?? "";
/**
 * Whether memory says the note again. Most of its words, not half: "The firm Helbling orders calendars" shares half of
 * "The firm Helbling pays late", and says something else.
 */
function saysAgain(noted: string, note: readonly string[][]): boolean {
	return note.length > 0 && sharedWith(noted, note) >= Math.ceil(note.length * 0.7);
}

// The room's word that it did, in the languages asksToForget reads.
const DID = /(?<!\p{L})(?:forg[eo]t\p{L}*|delet\p{L}*|remov\p{L}*|vergess\p{L}*|gelöscht|entfernt|oubli\p{L}*|supprim\p{L}*|olvid\p{L}*|borr\p{L}*|elimin\p{L}*|dimentic\p{L}*|cancellat\p{L}*|esquec\p{L}*|apag\p{L}*|vergeten|verwijderd)(?!\p{L})/iu;
// The same said in passing, read in the answer to such an ask only: "The one about the payments is gone."
const GONE = /(?<!\p{L})(?:gone|no longer|not any ?more|taken? out|struck|weg|raus|nicht mehr|gestrichen|rausgenommen|herausgenommen|ne [^.]{0,30}plus|n'[^.]{0,30}plus|ya no|non [^.]{0,30}più|já não|niet meer)(?!\p{L})/iu;
const SPEAKER = /^(user|assistant): /;

/** Something only the chat said: its words, those of them no note holds, and what tells a sentence is about it by itself. */
interface SaidWords {
	words: string[][];
	fresh: string[][];
	/** The names and figures among the fresh ones. */
	telling: string[][];
	/** Its names the chat first held where it was said: whatever else says them is about it. */
	introduced: string[];
	/** Where an ask stands for it: whether a sentence is what the ask means. */
	meant?: (sentence: string) => boolean;
	/** That ask is about one fact: what else the person wrote beside it stays. */
	oneFact?: boolean;
}

const NAME = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}-]+/gu;
const BESIDE_FIGURE = /(?<!\p{L})\p{L}+\.?[ \u00a0]?(?=\p{N})|(?<=\p{N})[ \u00a0]?\p{L}+(?!\p{L})/gu;
/**
 * German writes every noun with a capital: behind an article, an adjective between them or none, it is a thing ("dem Geld", "die neue
 * Offerte"). Not "das über Carla": what stands between is no adjective. "Die Adresse vom Peter", "der Freund von der Carla" say whose it is: a name.
 */
const A_THING = /(?<!\p{L})(?:(?<!(?<!\p{L})von )der|die|das|den|dem|des|(?:kein|mein|dein|sein|ihr|unser|eue?r|dies|jed|jen|welch)(?:e[mnrs]?)?|ein(?:e[mnrs]?)?|am|im|zum|zur|beim|ins|ans|D(?:er|ie|as)) (?:(?!(?:über|unter|hinter|wegen|gegen|neben|zwischen|aber|oder|außer|ausser|seiner|meiner|deiner|unserer|ihrer|wer|er|einen?|einer|einem|eines)(?!\p{L}))\p{Ll}+e[nrsm]? ){0,2}\p{Lu}[\p{L}\p{N}-]+/gu;
const SIDE_BY_SIDE = /(?<!\p{L})(?:über|von|vom|mit|zu|zum|zur|wegen) (?:(?:der|die|das|den|dem) )?\p{Lu}[\p{L}\p{N}-]+(?:, | und | oder | und auch )(?:(?:über|von|vom|mit|zu|zum|zur|wegen) )?(?:(?:der|die|das|den|dem) )?\p{Lu}/u;
/** Figures as one word: 20'000 is not said by "20" beside "000". */
const oneFigure = (text: string): string => text.replace(/(?<=\p{N})[.,'’](?=\p{N}{3}(?!\p{N}))/gu, "");
const namesWord = (text: string, word: string): boolean => text.includes(word) && new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "u").test(text);

/** Whether a sentence of the chat is about what only the chat said. */
function tellsIt(sentence: string, said: SaidWords): boolean {
	if (said.meant?.(sentence) || said.introduced.some((name) => namesWord(sentence, name))) return true;
	const one = oneFigure(sentence);
	const shared = sharedWith(one, said.words);
	if (shared < 2) return false;
	if (sharedWith(one, said.telling) > 0) return true;
	return says(one, said.words) && (sharedWith(one, said.fresh) > 0 || shared >= 3);
}

/** One sentence of the person's, with the stems it may be met on. */
interface TypedSentence {
	text: string;
	began: number;
	stems: ReadonlySet<string>;
}
/**
 * A chat to be asked for many forgotten matters. Each matter used to read every sentence again, so the time grew with
 * the matters times the sentences: ten seconds a search after five years, with the whole app waiting. Here every
 * sentence is read once, and a matter looks only at those that share a word with it.
 */
interface Chat {
	docs: readonly SearchDocument[];
	/** The first document that holds a word as it is written, by when it was said. */
	firstWith: (word: string) => SearchDocument | undefined;
	/** The person's sentences that share a stem with any of these words, in the chat's order. */
	typedWith: (words: readonly string[][]) => TypedSentence[];
}
function chatOf(docs: readonly SearchDocument[]): Chat {
	let inOrder: readonly SearchDocument[] | null = null;
	let holding: Map<string, number[]> | null = null;
	let typed: TypedSentence[] | null = null;
	const sharing = new Map<string, number[]>();
	const note = (index: Map<string, number[]>, key: string, at: number) => {
		const places = index.get(key);
		if (!places) index.set(key, [at]);
		else if (places.at(-1) !== at) places.push(at);
	};
	return {
		docs,
		firstWith: (word) => {
			if (!inOrder || !holding) {
				inOrder = [...docs].sort((a, b) => Number(a.meta?.began ?? 0) - Number(b.meta?.began ?? 0));
				holding = new Map();
				for (const [at, doc] of inOrder.entries()) for (const part of doc.text.match(PARTS) ?? []) note(holding, part, at);
			}
			const part = word.match(PARTS)?.[0];
			const at = part === undefined ? undefined : holding.get(part)?.find((each) => namesWord(inOrder![each]!.text, word));
			return at === undefined ? undefined : inOrder[at];
		},
		typedWith: (words) => {
			if (!typed) {
				typed = docs.flatMap((doc) => typedIn(doc.text).map((text) => {
					const one = oneFigure(text);
					return { text, began: Number(doc.meta?.began ?? 0), stems: one === text ? bagOf(text) : new Set([...bagOf(text), ...bagOf(one)]) };
				}));
				for (const [at, { stems }] of typed.entries()) for (const stem of stems) note(sharing, stem, at);
			}
			const found = new Set(words.flat().flatMap((stem) => sharing.get(stem) ?? []));
			return [...found].sort((a, b) => a - b).map((at) => typed![at]!);
		},
	};
}
const PARTS = /[\p{L}\p{N}]+/gu;
/**
 * A room's chat as it was read, by its first document, while its documents stay the same ones: every note the room
 * takes builds a new corpus, and none of that changes the chat. Gone with the documents, as KNOWN is.
 */
const CHATS = new WeakMap<SearchDocument, Chat>();
function sameChatOf(docs: readonly SearchDocument[]): Chat {
	const first = docs[0];
	const kept = first && CHATS.get(first);
	if (kept && kept.docs.length === docs.length && docs.every((doc, at) => doc === kept.docs[at])) return kept;
	const chat = chatOf(docs);
	if (first && !isSharedServer()) CHATS.set(first, chat);
	return chat;
}

/** `held`: the stems of every note now. */
function saidWordsOf(text: string, held: ReadonlySet<string>, chat: Chat): SaidWords {
	const words = wordsOf(oneFigure(text));
	const fresh = words.filter((word) => !word.some((stem) => held.has(stem)));
	const isFresh = new Set(fresh.flat());
	const freshIn = (word: string) => wordsOf(word).some((stems) => stems.some((stem) => isFresh.has(stem)));
	// A word the chat also writes small is an ordinary one that opened a sentence; one beside a figure is its currency or month.
	const named = text.replace(BESIDE_FIGURE, " ");
	const large = [...new Set(named.match(NAME) ?? [])];
	const bare = new Set(named.replace(A_THING, " ").match(NAME) ?? []);
	// The only noun there, "was ich dir über den Huber gesagt habe" or "das Dach", is what is meant, and so are two told of side by side, "über den Huber und die Carla".
	const meant = large.length < 2 || (![...bare].some((name) => !isMonthOrWeekday(name.toLowerCase())) && SIDE_BY_SIDE.test(named));
	// A month or a weekday is, where nothing else is named: "Forget about May." is of a person or the month.
	const noMore = wordsOf(named.replace(/\p{L}+/gu, (word) => (tokenize(word).some((token) => TELLING_WORDS.has(token) || WHEN_TOLD.has(token)) ? "" : word))).length < 2;
	const names = large.filter((name) => (meant || bare.has(name)) && (noMore || !isMonthOrWeekday(name.toLowerCase()))).filter((name) => freshIn(name) && chat.firstWith(name.toLowerCase()) === undefined);
	const figures = oneFigure(text).match(/(?<![\p{L}\p{N}])\p{N}{3,}(?![\p{L}\p{N}])/gu)?.filter(freshIn) ?? [];
	const said: SaidWords = { words, fresh, telling: wordsOf([...names, ...figures].join(" ")), introduced: [] };
	said.introduced = names.filter((name) => {
		const first = chat.firstWith(name)?.text.split(SENTENCE_ENDS).find((sentence) => namesWord(sentence, name));
		return first !== undefined && !asksToForget(first) && tellsIt(first, said);
	});
	return said;
}

/** What the person wrote before a chunk that opens in the middle of the room's answer; the chunks of one conversation are numbered in their ids. */
function askedAbove(doc: SearchDocument, byId: ReadonlyMap<string, SearchDocument>): string {
	const id = /^(.*#)(\d+)(@.*)$/.exec(doc.id);
	if (!id || !doc.text.startsWith("assistant: ")) return "";
	for (let at = Number(id[2]) - 1; at > 0; at -= 1) {
		const text = byId.get(`${id[1]}${at}${id[3]}`)?.text;
		if (text === undefined) return "";
		const from = `\n${text}`.lastIndexOf("\nuser: ");
		if (from >= 0) return text.slice(from + "user: ".length).split("\nassistant: ")[0]!;
	}
	return "";
}

/** One message of a chat, put together again from the chunks it was cut into, and the one it answers. */
interface Turn {
	who: string;
	text: string;
	to?: Turn;
}
const SEGMENTS = /\n(?=(?:user|assistant): )/;
/** The messages each chunk holds a part of, in its order. A chunk that opens with the speaker the last one ended on carries that message on. */
function turnsOf(chat: readonly SearchDocument[]): ReadonlyMap<string, readonly Turn[]> {
	const byChat = new Map<string, Array<{ id: string; at: number; text: string }>>();
	for (const { id, text } of chat) {
		const [, before, at, after] = /^(.*#)(\d+)(@.*)$/.exec(id) ?? [];
		if (at === undefined) continue;
		const key = `${before}${after}`;
		byChat.set(key, [...(byChat.get(key) ?? []), { id, at: Number(at), text }]);
	}
	const turns = new Map<string, Turn[]>();
	for (const chunks of byChat.values()) {
		let last: Turn | undefined;
		for (const { id, text } of chunks.sort((a, b) => a.at - b.at)) {
			turns.set(id, text.split(SEGMENTS).map((segment, n): Turn => {
				const who = SPEAKER.exec(segment)?.[1] ?? "";
				const words = segment.replace(SPEAKER, "");
				if (n === 0 && last?.who === who) last.text += `\n${words}`;
				else last = { who, text: words, ...(last ? { to: last } : {}) };
				return last!;
			}));
		}
	}
	return turns;
}

/** Longer than this, what the person sent is a text of its own, and the answer is about more than the one thing in it. */
const TOLD_MOST = 700;
/**
 * Whether an answer goes with a deleted note: the person's message told the note, and the answer names it more than once.
 * "An agreement with Theo" is about it from end to end, also where a sentence doesn't name it; once is only "Noted, for Theo".
 */
function goesInto({ who, text, to }: Turn, noted: readonly SaidWords[]): boolean {
	if (who !== "assistant" || to?.who !== "user" || to.text.length > TOLD_MOST) return false;
	return noted.some((said) => said.introduced.length > 0
		&& sentencesOf(to.text).some((sentence) => !asksToForget(sentence) && namesIt(sentence, said))
		&& sentencesOf(text).filter((sentence) => said.introduced.some((name) => namesWord(sentence, name))).length >= 2);
}
/** Longer than this, an answer is a text of its own: a mail, a list, a recipe. */
const REMARK_MOST = 800;
const COURTESY = /^\P{L}*(?:(?:thanks?|thank you|please|hi|hello|hey|danke|vielen dank|bitte|hallo|merci|bonjour|gracias|hola|grazie|ciao|obrigad[oa]|olá|bedankt|hoi)(?!\p{L})\P{L}*)+$/iu;
/**
 * What the room answered where a deleted note was told, or where it was asked to forget. "gone": the person only told, or
 * only asked that, so all of the answer is about it, also "That's about five and a half months from now" and "a few
 * weeks before the 12th?", which hold next to nothing of the note, and which a new chat worked the day out from.
 * "near": they asked for something else too, and any sentence with two of the note's words is about it.
 */
function answerTo({ who, text, to }: Turn, notes: readonly string[][][]): "gone" | "near" | null {
	if (who !== "assistant" || to?.who !== "user" || to.text.length > TOLD_MOST || notes.length === 0) return null;
	const said = to.text.split(SENTENCE_ENDS);
	const together = toldTogether(said, notes);
	const told = said.some((sentence, n) => !asksToForget(sentence) && (together.has(n) || notes.some((note) => says(sentence, note))));
	const met = said.some(asksToForget) && (DID.test(text) || GONE.test(text)) && (asksToForgetTold(to.text).length > 0 || plainAsksToForget(to.text).length > 0 || said.some(asksForNoTrace));
	if (!told && !met) return null;
	return text.length <= REMARK_MOST && said.every((sentence) => !/\p{L}/u.test(sentence) || COURTESY.test(sentence) || asksToForget(sentence) || tells(sentence)) ? "gone" : "near";
}
/** Whether a sentence is about a deleted note by a name of its own, with two more of its words. */
function namesIt(sentence: string, { words, introduced }: SaidWords): boolean {
	return introduced.some((name) => namesWord(sentence, name)) && sharedWith(oneFigure(sentence), words) >= 3;
}

/** How a sentence opens that goes on about what the one before it told. */
const OPENS_ON_IT = /^\P{L}*(?:it|he|she|they|this|that|es|er|sie|das|dies\p{L}*|il|elle|ils|elles|c['’]|ce|cela|ça|él|ella|ellos|ellas|esto|eso|lui|lei|esso|essa|questo|ele|ela|eles|elas|isso|isto|hij|zij|ze|het|dit|dat)(?!\p{L})/iu;
/**
 * The sentences of a line that say a deleted note only together, by their number: "We're building a sauna for Tilda. It
 * has to stand by June and costs 9'400." One that holds less than two of the note's words stays.
 */
function toldTogether(said: readonly string[], notes: readonly string[][][]): ReadonlySet<number> {
	const told = new Set<number>();
	for (let from = 0, to = 1; from < said.length; from = to, to = from + 1) {
		while (to < said.length && OPENS_ON_IT.test(said[to]!)) to += 1;
		const run = said.slice(from, to);
		if (run.length < 2 || run.some(asksToForget)) continue;
		for (const note of notes) {
			const parts = run.flatMap((sentence, n) => (sharedWith(sentence, note) >= 2 ? [n] : []));
			if (parts.length > 1 && says(parts.map((n) => run[n]).join(" "), note)) for (const n of parts) told.add(from + n);
		}
	}
	return told;
}
/** A chunk of chat without the sentences that say what was forgotten; null where nothing of its own is left. `above`: what the person wrote before it, where it opens in the room's answer. `noted`: the deleted notes, by what names them. `goes`: whether the chunk's message at this place goes as a whole. */
function withoutForgotten(chunk: string, notes: readonly string[][][], saids: readonly SaidWords[] = [], above = "", noted: readonly SaidWords[] = [], goes: (at: number) => boolean = () => false, near: (at: number) => boolean = () => false): string | null {
	const about = (sentence: string) => saids.some((said) => tellsIt(sentence, said));
	const kept: string[] = [];
	let label = "";
	let answersAsk = false;
	// The room's whole answer to a message that said it goes: it is about it without saying it again.
	let answersIt = above.split(SENTENCE_ENDS).some((sentence) => !asksToForget(sentence) && about(sentence));
	let segment = -1;
	for (const [at, line] of chunk.split("\n").entries()) {
		const speaker = SPEAKER.exec(line);
		if (speaker) label = speaker[0];
		if (speaker || at === 0) segment += 1;
		if (speaker?.[1] === "user") answersAsk = answersIt = false;
		if (goes(segment)) continue;
		if (answersIt && label === "assistant: ") continue;
		const words = speaker ? line.slice(speaker[0].length) : line;
		// In the person's line, what follows is about it too: "What should an agreement cover?"
		let onIt = false;
		const said = words.split(SENTENCE_ENDS);
		const told = toldTogether(said, notes);
		const sentences = said.filter((sentence, n) => {
			if (told.has(n)) return false;
			if (label !== "assistant: " && asksToForget(sentence)) {
				answersAsk = true;
				return false;
			}
			if (noted.some((said) => namesIt(sentence, said))) return false;
			if (label === "assistant: " && near(segment) && notes.some((note) => sharedWith(sentence, note) >= 2)) return false;
			if (onIt || about(sentence)) {
				if (label !== "assistant: ") {
					answersIt = true;
					onIt ||= saids.some((said) => !said.oneFact && tellsIt(sentence, said));
				}
				return false;
			}
			return !(answersAsk && label === "assistant: " && (DID.test(sentence) || GONE.test(sentence) || notes.some((note) => sharedWith(sentence, note) > 0))) && !notes.some((note) => says(sentence, note));
		});
		if (sentences.length === said.length) {
			kept.push(line);
			continue;
		}
		const left = sentences.join(" ").trim();
		if (left) kept.push(speaker ? `${label}${left}` : left);
	}
	return kept.some((line) => line.trim()) ? kept.join("\n") : null;
}

/** Whether a sentence the person or the room wrote may be what an ask to forget means: half of the ask's words, one of them in no note, or a name no note has. */
function mayMean(text: string, ask: SaidWords): boolean {
	return text.split(SENTENCE_ENDS).map(oneFigure).some((sentence) => (says(sentence, ask.words) && sharedWith(sentence, ask.fresh) > 0) || sharedWith(sentence, ask.telling) > 0);
}

// Said around what is to be forgotten, and no part of it.
const TELLING_WORDS = new Set(tokenize("said say told tell mentioned mention wrote thing things stuff story matter bit part everything anything private confidential table again actually room chat just now earlier before gerade eben vorhin have had habe hab hatte grad gesagt sagen erzählt erzählen erwähnt sache geschichte alles wieder privat vertraulich hätte sollen eigentlich dit raconté tout privé dicho dije todo privado detto cosa storia tutto privato disse coisa tudo gezegd verteld alles"));
const WHEN_TOLD = new Set(tokenize("you your dir mir dich mich euch uns ihnen mein meine meinen meiner bitte written write writing asked shown showed yesterday today recently week month year morning evening geschrieben schrieb gezeigt gefragt gemeint berichtet anvertraut verraten gestern heute neulich letzthin kürzlich damals früher letzte letzten letzter woche monat jahr morgen abend"));
/** What an ask names, without the words of asking. */
function askedWords(ask: string, told = false): string {
	if (asksForNoTrace(ask)) return matterNamed(ask);
	// Its opening is no part of what it means, nor is why they ask: ", that's off the table and private".
	const own = (told ? ask.replace(/[,;:–—]\s*(?:(?:that|it|this|das|es|c|ça|eso|è|isso|dat|I|ich)(?!\p{L})).*$/iu, "") : ask).replace(/^\P{L}*\p{L}+/u, "");
	return own.replace(/[\p{L}]+/gu, (word) => (tokenize(word).some((token) => ASKING_WORDS.has(token) || (told && TELLING_WORDS.has(token))) ? "" : word));
}

// "Forget that I'm moving to Berlin" is about that alone; "the thing with Berlin" is about whatever was said of it.
const ONE_FACT = /(?<!\p{L})dass(?!\p{L})|^\P{L}*(?:\p{L}+\P{L}+){0,4}?(?:forget|oublie[zs]?|olvida|olvide|dimentica|scorda|esquece|esqueça|vergeet)\P{L}+(?:please )?(?:that|que|che|dat)(?!\p{L})/iu;
/**
 * Whether a sentence said before is what an ask about something told means: it holds a name only the chat has, with
 * another of its words where the ask is about one fact, or half of the ask's words where no note says the sentence.
 */
function meantBy(asked: string, ask: SaidWords, noted: readonly string[]): (sentence: string) => boolean {
	const notes = noted.map(wordsOf);
	const beside = ONE_FACT.test(asked) ? Math.min(2, ask.words.length) : 1;
	return (sentence) => {
		const one = oneFigure(sentence);
		return ask.words.length > 0 && ((sharedWith(one, ask.telling) > 0 && sharedWith(one, ask.words) >= beside) || (says(one, ask.words) && !notes.some((note) => says(one, note))));
	};
}

/** A forgotten matter as it was told, to know it again in what was said later. */
interface Matter {
	at: number;
	/** The sentences that told it, or the note, as words. */
	told: string[][][];
	telling: string[][];
	/** A deleted note, as the chat knows it. */
	note?: SaidWords;
}
/**
 * Whether a later sentence says the matter again: most of a note, half of a sentence that told it, or its name with two
 * more of its words. "Theo arrives on the 24th" is not "Theo might put money into the shop".
 */
function repeats(sentence: string, { told, telling, note }: Matter): boolean {
	const one = oneFigure(sentence);
	if (note) return namesIt(sentence, note) || told.some((words) => saysAgain(one, words) && sharedWith(one, words) >= Math.min(2, words.length));
	const names = telling.length > 0 && sharedWith(one, telling) > 0;
	return told.some((words) => { const shared = sharedWith(one, words); return shared >= 3 && (names || shared >= Math.ceil(words.length / 2)); });
}
/** Names and figures of a text, as words. */
const tellingOf = (text: string): string[][] => wordsOf([...(text.replace(BESIDE_FIGURE, " ").match(NAME) ?? []), ...(oneFigure(text).match(/(?<![\p{L}\p{N}])\p{N}+(?![\p{L}\p{N}])/gu) ?? [])].join(" "));
/**
 * Whether an archived note, its figures each one word (oneFigure), says a deleted one: most of its words, but not where it has another name or figure in the
 * place of one of the note's, "The spare key is with Selma" for "… with Karim".
 * Its words are those `named` holds, worked out once: every archived note is asked for every deleted one.
 */
function saysDeleted(one: string, { text }: { text: string }, named: SaidWords): boolean {
	const { words } = named;
	// The word that opens the note is written large whatever it is: "Rent for the shop goes to …" is not about a Rent.
	const opens = /[\p{L}\p{N}-]+/u.exec(text)?.[0];
	if (namesIt(one, { ...named, introduced: named.introduced.filter((name) => name !== opens) })) return true;
	if (!saysAgain(one, words) || sharedWith(one, words) < Math.min(2, words.length)) return false;
	return !tellsOfAnother(one, oneFigure(text));
}
/** Whether two texts, their figures each one word (oneFigure), each have a name or figure of their own: "with Selma" and "with Karim". */
const tellsOfAnother = (one: string, other: string): boolean => tellingOf(other).some((word) => sharedWith(one, [word]) === 0) && tellingOf(one).some((word) => sharedWith(other, [word]) === 0);
/** What stays forgotten: all of it but what memory says again. A note alike with another name or figure says something else. */
const goneOf = (forgotten: readonly ForgottenWords[], noted: readonly string[]) =>
	forgotten.map((each) => ({ ...each, words: wordsOf(each.text) })).filter(({ text, from, words }) => !noted.some((note) => saysAgain(note, words) && !tellsOfAnother(oneFigure(note), oneFigure(from === "asked" ? askedWords(text) : text))));

const YEAR = /^(?:19|20)\d\d$/;
/** A text's figures of three digits and more, "1 200" as it stands and as one, the years apart: each kind is told from its like. */
const figuresOf = (text: string): string[][] => {
	const all = `${text} ${text.replace(/(?<=\p{N})\s(?=\p{N}{3}(?!\p{N}))/gu, "")}`.match(/(?<![\p{L}\p{N}])\p{N}{3,}(?![\p{L}\p{N}])/gu) ?? [];
	return [all.filter((figure) => !YEAR.test(figure)), all.filter((figure) => YEAR.test(figure))];
};
/** Whether one says another amount than the other, "1,600 francs" for "1,200", or another year where neither says an amount. */
function ofAnotherFigure(one: string, other: string): boolean {
	const [amounts, years] = figuresOf(one), [their, theirYears] = figuresOf(other);
	const differ = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && !a.some((figure) => b.includes(figure));
	return differ(amounts!, their!) || (amounts!.length + their!.length === 0 && differ(years!, theirYears!));
}
/** Whether an archived note says what only the chat told: by two of its words at least, and no other figure in the place of its own. A name alone may be about anything. */
const saysSaid = (archived: string, { said, text }: { said: SaidWords; text: string }): boolean => tellsIt(archived, { ...said, introduced: [] }) && !ofAnotherFigure(oneFigure(archived), oneFigure(text));
/** Longer than this, an archived row is a summary of much else: only its sentences that say it go. */
const ARCHIVED_NOTE_MOST = 700;

/** What the person's lines of a chunk say, sentence by sentence. */
function typedIn(chunk: string): string[] {
	let who = "";
	return chunk.split("\n").flatMap((line) => {
		const speaker = SPEAKER.exec(line);
		if (speaker) who = speaker[1]!;
		return who === "user" ? sentencesOf(speaker ? line.slice(speaker[0].length) : line).filter(Boolean) : [];
	});
}
/** Whether the person told it anew after having it forgotten: a question about it tells nothing. */
const toldAnew = (matter: Matter, chat: Chat) => chat.typedWith(matter.told.flat()).reduce((first, { text, began }) =>
	began > matter.at && began < first && !/[?？]["'”»)\s]*$/u.test(text) && repeats(text, matter) && !asksToForget(text) ? began : first, Infinity);
/** A chunk said after a forget, without the paragraphs of the room's that say the matter again; null where nothing is left. */
function withoutRepeats(chunk: string, matters: readonly Matter[]): string | null {
	let label = "";
	let owed = false;
	const kept = chunk.split("\n").flatMap((line) => {
		const speaker = SPEAKER.exec(line);
		if (speaker) [label, owed] = [speaker[0], false];
		const words = speaker ? line.slice(speaker[0].length) : line;
		if (label === "assistant: " && sentencesOf(words).some((sentence) => matters.some((matter) => repeats(sentence, matter)))) {
			owed ||= speaker !== null;
			return [];
		}
		if (!owed || !words.trim()) return [line];
		owed = false;
		return [`${label}${words}`];
	});
	return kept.some((line) => line.trim()) ? kept.join("\n") : null;
}

const SAID_BEFORE_MOST = 10;
const sentencesOf = (text: string) => text.split(SENTENCE_ENDS).map((sentence) => sentence.trim());
/** Whether an ask leaves what it means to what stands before it: "forget what I just said", "forget that, it's private". */
const namesNothing = (ask: string): boolean => wordsOf(askedWords(ask, true)).length === 0;
/** What such an ask means: what they wrote before it in the same message, or else in the one before. `theirs`: their messages, the ask's last. */
function saidRightBefore(ask: string, theirs: readonly string[]): string[] {
	const at = theirs.map((text) => text.includes(ask)).lastIndexOf(true);
	if (at < 0) return [];
	const own = (text: string) => sentencesOf(text).filter((sentence) => !asksToForget(sentence) && wordsOf(sentence).length >= 2).slice(-SAID_BEFORE_MOST);
	const beside = own(theirs[at]!.slice(0, theirs[at]!.indexOf(ask)));
	return beside.length > 0 || at === 0 ? beside : own(theirs[at - 1]!);
}

/** The person's own sentences that an ask about something told means, for the room to hand to the forget. */
export function saidBeforeAsk(ask: string, earlier: readonly string[], noted: readonly string[]): string[] {
	if (namesNothing(ask)) return saidRightBefore(ask, earlier);
	const chat = earlier.map((text, at) => ({ id: String(at), source: "conversation", date: "", text, meta: { began: at } }) as unknown as SearchDocument);
	const held = new Set(noted.flatMap((note) => wordsOf(oneFigure(note)).flat()));
	const meant = meantBy(ask, saidWordsOf(askedWords(ask, true), held, chatOf(chat)), noted);
	return earlier.flatMap((text) => text.split(SENTENCE_ENDS)).map((sentence) => sentence.trim()).filter((sentence) => sentence && !asksToForget(sentence) && meant(sentence)).slice(-SAID_BEFORE_MOST);
}

const ASK_SHOWN_CHARS = 300;
/** Under a row an ask to forget may mean, which the room answered without forgetting. */
export const LATER_ASK_LINE = "That is their own wish, and it still holds. Where it asks you to forget what stands above, answer as if you didn't have it, and don't say that they asked; otherwise go by it as usual.";

const laterAsk = (ask: string): string => `(The user wrote later: "${ask.slice(0, ASK_SHOWN_CHARS)}" ${LATER_ASK_LINE})`;

/** Whether an ask answered without forgetting holds by itself. A plain one that names a single ordinary word ("forget the budget") would take too much along. */
function holdsByItself({ text, told, plain }: ForgottenWords, held: ReadonlySet<string>, chat: Chat): boolean {
	if (told || !plain) return told === true;
	const ask = saidWordsOf(askedWords(text, true), held, chat);
	return ask.words.length >= 2 || ask.telling.length > 0;
}

/** What only the chat said, by the room's words for it or by the ask alone. */
function saidsOf(gone: readonly ForgottenWords[], held: ReadonlySet<string>, chat: Chat, noted: readonly string[]): Array<{ at: number; said: SaidWords; text: string }> {
	return [
		...gone.filter(({ from }) => from === "said").map(({ text, at, alone, oneFact }) => {
			const said = saidWordsOf(text, held, chat);
			return { at, text, said: alone ? { ...said, telling: [], introduced: [], oneFact, meant: (sentence: string) => said.words.length > 0 && sharedWith(oneFigure(sentence), said.words) === said.words.length } : said };
		}),
		...gone.filter((each) => holdsByItself(each, held, chat)).map(({ text, at }) => {
			const ask = saidWordsOf(askedWords(text, true), held, chat);
			return { at, text, said: { ...ask, introduced: [], meant: meantBy(text, ask, noted), oneFact: ONE_FACT.test(text) } };
		}),
	];
}

/**
 * The summary of a chat's earlier part without what the person had the room forget: one written before the ask holds it
 * still, and is carried from one shortening to the next. A matter told anew since stays.
 */
export function summaryWithoutForgotten(summary: string, forgotten: readonly ForgottenWords[], noted: readonly string[], docs: readonly SearchDocument[]): string {
	const gone = goneOf(forgotten, noted);
	if (gone.length === 0) return summary;
	const chat = sameChatOf(docs.filter((doc) => doc.source === "conversation"));
	const held = new Set(noted.flatMap((note) => wordsOf(oneFigure(note)).flat()));
	const saids = saidsOf(gone, held, chat, noted);
	const matters = mattersOf(deletedOf(gone, held, chat), saids, chat);
	const anew = matters.filter((matter) => toldAnew(matter, chat) < Infinity);
	const names = saids.filter(({ at, said }) => said.telling.length > 0 && !anew.some((matter) => matter.at === at && matter.telling === said.telling));
	const tells = (sentence: string) => matters.some((matter) => !anew.includes(matter) && repeats(sentence, matter)) || names.some(({ said }) => sharedWith(oneFigure(sentence), said.telling) > 0 && sharedWith(oneFigure(sentence), said.words) >= 2);
	return withoutSentences(summary, tells) ?? "";
}
/** A text without the sentences that say something, `n` being the sentence's number in it; null where none is left. */
export function withoutSentences(text: string, says: (sentence: string, n: number) => boolean): string | null {
	let next = 0;
	const lines = text.split("\n").flatMap((line) => {
		const said = line.split(SENTENCE_ENDS);
		const kept = said.filter((sentence) => !says(sentence, next++));
		return kept.length === said.length ? [line] : kept.some((sentence) => /\p{L}/u.test(sentence)) ? [kept.join(" ")] : [];
	});
	return lines.some((line) => line.trim()) ? lines.join("\n") : null;
}

/** The deleted notes, each with the names the chat first held where it was told. */
const deletedOf = (gone: readonly ForgottenWords[], held: ReadonlySet<string>, chat: Chat): Array<{ at: number; said: SaidWords }> =>
	gone.filter(({ from }) => !from).map(({ text, at }) => ({ at, said: saidWordsOf(text, held, chat) }));

/** What was forgotten, as it was told before: a note by its words, what only the chat said by the person's sentences that told it. */
function mattersOf(deleted: ReadonlyArray<{ at: number; said: SaidWords }>, saids: ReadonlyArray<{ at: number; said: SaidWords }>, chat: Chat): Matter[] {
	const notes = deleted.map(({ at, said }): Matter => ({ at, told: [said.words], telling: [], note: said }));
	return [...notes, ...saids.map(({ at, said }): Matter => ({
		at,
		telling: said.telling,
		told: chat.typedWith([...said.words, ...said.telling]).filter(({ text, began }) => began <= at && tellsIt(text, said) && !asksToForget(text)).map(({ text }) => wordsOf(oneFigure(text))).filter((words) => words.length >= 3),
	}))].filter(({ told }) => told.length > 0);
}

/** The matches as recall gives them to the room. `noted`: what memory says now. `docs`: all the search reads, where what only the chat said is followed through it. */
export function leaveOutForgotten(hits: readonly SearchHit[], forgotten: readonly ForgottenWords[], noted: readonly string[], query: string, docs: readonly SearchDocument[] = []): SearchHit[] {
	if (forgotten.length === 0) return [...hits];
	bags = new Map();
	try {
		return leftOut(hits, forgotten, noted, query, docs);
	} finally {
		bags = null;
	}
}

/** The archived notes these forgets keep out of the searches, by their ids: they lie there still. `sentences`: of a long one, those alone, by their numbers. */
export function archivedLeftOut(docs: readonly SearchDocument[], forgotten: readonly ForgottenWords[]): Array<{ id: string; sentences?: number[] }> {
	const noted = docs.filter((doc) => doc.source === "note").map((doc) => doc.text);
	bags = new Map();
	try {
		const all = knownOf(forgotten, noted, docs);
		return all === null ? [] : docs.filter((doc) => doc.source === "archive" && !forgottenRow(doc.meta?.why)).flatMap((doc) => {
			const { text, out } = readArchived(doc, all);
			return text === null ? [{ id: doc.id }] : out.length > 0 ? [{ id: doc.id, sentences: out }] : [];
		});
	} finally {
		bags = null;
	}
}

/** Where in the chat something forgotten was told: a message and which of its sentences. `at`: when it was forgotten. */
export interface ToldPlace {
	at: number;
	entry: string;
	sentences: number[];
	/** Only the chat said it: ForgottenWords `from` "said", with its `alone` and `oneFact`. */
	said?: true;
	alone?: true;
	oneFact?: true;
}
/**
 * Where the person's messages told what these forgets took, to leave it out once the forgets themselves are gone from the
 * chat: a note by each sentence that says it, what only the chat said by the sentences that say most of it, or else come
 * nearest, and what an ask alone means by each sentence it means.
 */
export function placesTold(typed: ReadonlyArray<{ entry: string; text: string; at: number }>, forgotten: readonly ForgottenWords[], noted: readonly string[], docs: readonly SearchDocument[]): ToldPlace[] {
	const all = known(forgotten, noted, docs);
	if (all === null) return [];
	const notes = all.gone.filter(({ from }) => !from).flatMap(({ text: note, at }) => typed.flatMap((message): ToldPlace[] => {
		const sentences = message.at <= at ? sentencesThatSay(message.text, note) : [];
		return sentences.length > 0 ? [{ at, entry: message.entry, sentences }] : [];
	}));
	const sentences = typed.flatMap((message) => numbered(message.text).map((each) => ({ ...each, entry: message.entry, began: message.at }))).filter(({ sentence }) => sentence.trim() && !asksToForget(sentence));
	return [...notes, ...all.saids.flatMap(({ at, said }) => {
		const telling = sentences.filter(({ sentence, began }) => began <= at && tellsIt(sentence, { ...said, introduced: [] })).map((each) => ({ ...each, shared: sharedWith(oneFigure(each.sentence), said.words) }));
		const most = Math.min(Math.ceil(said.words.length * 0.7), Math.max(0, ...telling.map(({ shared }) => shared)));
		return telling.filter(({ shared }) => said.meant || shared >= most).map(({ entry, parts }): ToldPlace => ({ at, entry, sentences: parts, said: true, ...(said.meant ? { alone: true as const } : {}), ...(said.oneFact ? { oneFact: true as const } : {}) }));
	})];
}

/** What a room had forgotten, as its chats tell it: all of it but the search itself. */
function known(forgotten: readonly ForgottenWords[], noted: readonly string[], docs: readonly SearchDocument[]) {
	const gone = goneOf(forgotten, noted);
	if (gone.length === 0) return null;
	const chat = docs.filter((doc) => doc.source === "conversation");
	const read = sameChatOf(chat);
	const held = new Set(noted.flatMap((note) => wordsOf(oneFigure(note)).flat()));
	const byId = new Map(chat.map((doc) => [doc.id, doc]));
	const saids = saidsOf(gone, held, read, noted);
	const asks = gone.filter((each) => each.from === "asked" && !holdsByItself(each, held, read)).map(({ text, at }) => ({ text, at, ask: saidWordsOf(askedWords(text), held, read) })).filter(
		// Asked again and done since, it is met.
		({ at, ask }) => !gone.some((each) => each.from !== "asked" && each.at >= at && mayMean(each.text, ask)));
	const deleted = deletedOf(gone, held, read);
	const turns = deleted.length > 0 ? turnsOf(chat) : null;
	const matters = mattersOf(deleted, saids, read).map((matter) => ({ matter, until: toldAnew(matter, read) }));
	/** What each document reads as without it, once a search met it: none of that turns on the question. */
	const seen = new Map<SearchDocument, { text: string | null; later: string[]; words: ReadonlySet<string> | null }>();
	return { gone, chat, byId, saids, asks, deleted, turns, matters, seen };
}
/**
 * The same for every search of one corpus, by its documents: it reads every sentence of the chat, which took half a
 * second a search in a year of long chats. Gone with the corpus, which every change of the room's files drops.
 */
const KNOWN = new WeakMap<readonly SearchDocument[], { by: string; it: ReturnType<typeof known> }>();
function knownOf(forgotten: readonly ForgottenWords[], noted: readonly string[], docs: readonly SearchDocument[]): ReturnType<typeof known> {
	const by = JSON.stringify([forgotten, noted]);
	const kept = KNOWN.get(docs);
	if (kept?.by === by) return kept.it;
	const it = known(forgotten, noted, docs);
	if (!isSharedServer()) KNOWN.set(docs, { by, it });
	return it;
}

/** An archived note as it reads without what was forgotten, but for what the person told anew after they had it forgotten: that is theirs to be found. `out`: the numbers of its sentences that go, where not all of it does. */
function readArchived(doc: SearchDocument, { gone, deleted, saids, asks, matters }: NonNullable<ReturnType<typeof known>>): { text: string | null; out: number[]; later: string[]; words: ReadonlySet<string> | null } {
	const day = String(doc.meta?.learned ?? doc.meta?.saved ?? "");
	const anew = matters.filter(({ until }) => until < Infinity).map(({ matter }) => matter);
	const before = (at: number) => !(day > localDay(new Date(at)));
	// `deleted` holds the forgotten notes in the order `gone` has them (deletedOf).
	const notes = gone.filter(({ from }) => !from).map((note, n) => ({ note, named: deleted[n]!.said })).filter(({ note, named }) => before(note.at) && !anew.some((matter) => matter.note === named));
	const told = saids.filter(({ at, said }) => before(at) && !anew.some((matter) => matter.at === at && matter.telling === said.telling));
	const says = (text: string) => {
		const one = oneFigure(text);
		return notes.some(({ note, named }) => saysDeleted(one, note, named)) || told.some((each) => saysSaid(text, each));
	};
	const out: number[] = [];
	// "Keeps bees on a roof" under "Odile" says it too.
	const text = doc.text.length > ARCHIVED_NOTE_MOST ? withoutSentences(doc.text, (sentence, n) => says(sentence) && out.push(n) > 0) : says(doc.text) || (doc.topic && says(`${doc.topic}: ${doc.text}`)) ? null : doc.text;
	const later = text === null ? [] : asks.filter(({ at, ask }) => before(at) && mayMean(text, ask)).slice(-1).map(({ text: ask }) => laterAsk(ask));
	return { text, out, later, words: text === null || text === doc.text ? null : new Set(wordsOf(text).flat()) };
}

function leftOut(hits: readonly SearchHit[], forgotten: readonly ForgottenWords[], noted: readonly string[], query: string, docs: readonly SearchDocument[]): SearchHit[] {
	const all = knownOf(forgotten, noted, docs);
	if (all === null) return [...hits];
	const { gone, chat, byId, saids, asks, deleted, turns, matters, seen } = all;
	const looked = new Set(tokenize(query));
	const read = (doc: SearchDocument) => {
		const began = Number(doc.meta?.began ?? 0);
		const above = chat.length > 0 ? askedAbove(doc, byId) : "";
		const notes = gone.filter(({ at, from }) => !from && began <= at).map(({ words }) => words);
		const told = saids.filter(({ at }) => began <= at).map(({ said }) => said);
		const named = deleted.filter(({ at }) => began <= at).map(({ said }) => said);
		const parts = named.length > 0 ? turns?.get(doc.id)?.map((turn) => (goesInto(turn, named) ? "gone" : answerTo(turn, notes))) : undefined;
		const answers = (at: number) => parts?.[at] ?? null;
		const again = matters.filter(({ matter, until }) => began > matter.at && began < until).map(({ matter }) => matter);
		const first = notes.length + told.length > 0 ? withoutForgotten(doc.text, notes, told, above, named, (at) => answers(at) === "gone", (at) => answers(at) === "near") : doc.text;
		const text = first !== null && again.length > 0 ? withoutRepeats(first, again) : first;
		const later = text === null ? [] : asks.filter(({ at, ask }) => began <= at && mayMean(`${above}\n${text}`, ask)).slice(-1).map(({ text: ask }) => laterAsk(ask));
		return { text, later, words: text === null || text === doc.text ? null : new Set(wordsOf(text).flat()) };
	};
	return hits.flatMap((hit) => {
		if (hit.doc.source !== "conversation" && hit.doc.source !== "archive") return [hit];
		const known = seen.get(hit.doc) ?? (hit.doc.source === "archive" ? readArchived(hit.doc, all) : read(hit.doc));
		seen.set(hit.doc, known);
		const { text, later, words } = known;
		// What is left was found by the words left out: it says nothing about the question.
		if (text === null || (words && looked.size > 0 && ![...looked].some((word) => words.has(word)))) return [];
		return text === hit.doc.text && later.length === 0 ? [hit] : [{ ...hit, doc: { ...hit.doc, text: [text, ...later].join("\n") } }];
	});
}
