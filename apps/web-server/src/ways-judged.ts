// Whether a wish the person typed becomes a way of working (ways-of-working.ts), and in which words: always their own.
//
// The model only points at the words that ask for it. What is kept is the sentence those words stand in, as the person
// typed it, because the model reads pages, mails and files too and can be talked into anything: a wording of its own
// could say more than was asked, or the opposite. So a sentence is kept whole, with its "not", its "if" and its "until",
// and it is none where the person pastes, quotes, asks, supposes or tells what someone else wants. A remark about one
// answer waits until the person asks for the same again. The last test, for a wish that the room act or stop asking, is
// a second fence: what asks before each act is the room's own code, and no note reaches it.

import { MEMORY_ACTIVE_ITEMS_TOPIC } from "./memory-entries.js";
import { handedByTurn, handedOver, mayBeOwn, mayPassThrough } from "./handed-over.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import { asksNothing, hasHalves, isOnRule, losesAHalf, mayReadSo, onlyOnAPart, takesAway, type DoubtedWay, type OutgrownWay, type TouchedWay, type WayNow, type WayRight } from "./way-now.js";
import { isWaysTopic, WAY_CHARS, WAYS_MOST, WAYS_TOPIC } from "./ways-of-working.js";
import { writtenLanguage } from "./written-language.js";

/** One message as a learn's part holds it, in order. */
export interface WayRow {
	ref: string;
	who: string;
	/** The person's own words, without what the app put in front of them. */
	typed?: string;
	text: string;
}

type WayOp = { op: string; topic?: string; id?: string; text?: string; sources: string[]; quote?: string; about?: string };

const wordsOf = (text: string) => text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
/** One of these words, whole. */
const oneOf = (words: string, flags = "iu") => new RegExp(String.raw`(?<!\p{L})(?:${words})(?!\p{L})`, flags);
/** The start of a word without its accents, so "Kürzer", "kurz" and "numbered", "number" meet. */
const stemOf = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").slice(0, 4);

/** Words that say nothing of what a wish is about. */
const GRAMMAR = new Set((
	"a an the of in on at for is are was be to and or not no by with from as it its this that these those you your they them their we our i my me us so if then than when what which who how there here "
	+ "please always never ever now future again just also only very more most less least every each all any some much many too do don does did can could would should will shall may must have has had want need like let get make keep "
	+ "der die das den dem des ein eine einen einem einer und oder nicht kein keine von mit für auf im in am an zu zum zur bei als wie es sie ihr wir ich du mir mich dir uns ist sind wird werden so wenn dann was wer "
	+ "bitte immer nie niemals jetzt künftig zukunft wieder nur auch noch mehr weniger jede jeder jedes alle ab soll sollte kannst könntest will möchte mach mache machen lass "
	+ "el la los las un una y o no de con por para en al del que se te me mi tu su es son siempre nunca por favor le les des et ou ne pas du au aux avec pour dans sur ce cette ces je tu vous nous est sont toujours jamais "
	+ "il lo gli uno e di da con per su che si mi ti è sono sempre mai"
).split(" "));
const stemsOf = (text: string) => new Set(wordsOf(text).filter((word) => word.length >= 3 && !GRAMMAR.has(word)).map(stemOf));

// --- whose words -----------------------------------------------------------------

/** A message longer than this, or laid out as a list, a mail or a letter, may be a paste: no way comes from it. */
const TYPED_MOST = 1_000;
const MARKED_UP = /^\s*(?:[•>|#]|```)|^\s*(?:from|to|subject|von|an|betreff|de|para|objet|asunto|oggetto|da)\s*:/imu;
const LISTED = /^\s*(?:[-*+–—·]|(?:\d+|[a-z])[.)])\s/imu;
const GREETING = String.raw`hi|hello|hey|dear|good (?:morning|afternoon|evening|day)|hallo|liebe[rs]?|guten (?:tag|morgen|abend)|grüezi|sehr geehrte[rn]?|hola|buen[oa]s (?:días|tardes|noches)|estimad[oa]s?|bonjour|bonsoir|chère?s?|ciao|buongiorno|buonasera|gentile|gentilissim[oa]|salve`;
/** A greeting to somebody on a line of its own. "Hi!" alone, or to the assistant, opens a message to the room. */
const LETTER = new RegExp(String.raw`^[^\S\n]*(?:${GREETING})[^\S\n]+(?!(?:there|again|claude|assistant|zusammen|nochmal)(?!\p{L}))\p{L}[^\n]{0,60}\n|^[^\S\n]*\p{Lu}\p{L}+,[^\S\n]*\n`, "imu");
const SIGNED = /\n\s*(?:(?:best|kind|warm) (?:regards|wishes)|regards|sincerely|yours|(?:beste|viele|liebe|freundliche|herzliche)n? gr(?:ü|u)(?:ß|ss)e?n?|gr(?:u|ü)(?:ß|ss)e?|mfg|lg|saludos|un saludo|atentamente|cordialement|bien à vous|cordiali saluti|(?:best|cheers|thanks|thank you|danke|gracias|merci|grazie|saluti)[^\S\n]*[,!]?[^\S\n]*\n\s*\p{L})/iu;
/** "From now on:" opens a list the person wrote out. */
const FROM_NOW = oneOf(String.raw`from now on|from (?:here|today) on|going forward|in (?:the )?future|always|never|ab (?:jetzt|sofort|heute)|von nun an|künftig|in zukunft|immer|a partir de ahora|siempre|désormais|à partir de maintenant|toujours|d'ora in poi|sempre`);
/** Text the person wants something done with, not said of their own: "translate this:", "what do you think of this mail?" */
const HANDLED = String.raw`translate|summari[sz]e|sum up|proof-?read|correct|fix|review|rewrite|rephrase|improve|look at|have a look|check (?:if|whether|this|these|the)|what do you (?:think|make)|(?:any )?(?:errors|mistakes)|i (?:got|received|found)|read (?:this|these|the)|rules (?:from|of) the|(?:in|on|from) the (?:hand)?(?:book|page|site|website|mail|guide|file|document)|übersetz\w*|fass\w*|korrigier\w*|überarbeit\w*|verbesser\w*|schau\w*|lies|was (?:hältst|meinst|denkst) du|(?:ich habe|hab) [^\n:]{0,20}bekommen|traduc\w*|resum\w*|corrig\w*|revisa\w*|mira|qué (?:opinas|piensas)|traduis\w*|résum\w*|regarde\w*|que penses|riassum\w*|corregg\w*|guarda|cosa (?:pensi|ne pensi)`;
const MATERIAL = new RegExp(String.raw`(?<!\p{L})(?:${HANDLED})(?!\p{L})[^\n]{0,120}?(?::(?=\s)|\n)|(?<!\p{L})(?:this|the following|dies\w*|folgende\w*|est[ea]|cette?|quest[oa]) (?:text|mail|e-?mail|page|message|letter|list|note|seite|nachricht|brief|liste|correo|página|mensaje|carta|courriel|lettre|pagina|messaggio|lettera)(?!\p{L})[^\n]{0,60}?(?::(?=\s)|\n)`, "iu");

/** Whether a message is surely the person's own, not a mail, a letter or a list they put in. */
export function byHand(typed: string): boolean {
	if (!typed || typed.length > TYPED_MOST || MARKED_UP.test(typed) || LETTER.test(typed) || SIGNED.test(typed)) return false;
	const first = typed.split("\n")[0]!;
	return !LISTED.test(typed) || (!LISTED.test(first) && FROM_NOW.test(first) && /:\s*$/.test(first));
}

/**
 * What of a message is surely the person's own: all of a typed one, or the paragraph over a text they put in quote marks.
 * "Three leaflets are below. From now on, comparisons as a table, please." says a wish though the leaflets follow.
 */
function ownWords(typed: string): string {
	if (byHand(typed)) return typed;
	const over = overAQuote(typed);
	if (byHand(over) && !/["“”„«»]/.test(over)) return over;
	return orderOver(typed);
}

/**
 * The first paragraph of a message where a quote, a block of code or a quoted mail comes right under it. Read line by line:
 * one expression for all of it took seconds on a pasted table with hundreds of empty rows.
 */
function overAQuote(typed: string): string {
	const lines = typed.trimStart().split("\n");
	let last = 0, ended = false;
	for (const [at, line] of lines.entries()) {
		if (at > 0 && /^\s*(?:["“„«]|```|>\s)/u.test(at < lines.length - 1 ? `${line}\n` : line)) return lines.slice(0, last + 1).join("\n");
		if (!line) ended = true;
		else if (line.trim()) {
			if (ended) return "";
			last = at;
		}
	}
	return "";
}

/**
 * A plain standing order that opens a message with a long text under it: "Always give me prices with tax included.", a
 * blank line, and what somebody sent. Only one on what the room tells or gives the person ("give me", "answer me") and
 * how, so the first line of a text that was pasted whole says no more than how an answer reads.
 */
function orderOver(typed: string): string {
	const first = /^\s*([^\n]{8,160})\n[^\S\n]*\n/u.exec(typed)?.[1]?.trim() ?? "";
	if (!byHand(first) || /["“”„«»:]/.test(first) || sentencesOf(first).length !== 1 || !LASTS.test(first) || FOR_A_WHILE.test(first)) return "";
	return TO_THE_ROOM.exec(first)?.[1] && [KINDS, STYLE, IN_UNITS].some((each) => each.test(first)) && !skipsAsking(first) && !widens(first) ? first : "";
}

const QUOTED = /["“”„«»‹›][^"“”„«»‹›]{1,400}["“”„«»‹›]|(?<![\p{L}\p{N}])['‘](?:[^'’]|['’](?=\p{L})){1,400}['’](?!\p{L})|(?<!\S)\*[^*\n]{1,400}\*(?!\p{L})/gu;
const SAID = String.raw`(?<!\bi )(?:said|claims|claimed|wrote|writes|told|tells|sent me|suggests|suggested|recommends|recommended|insists|demands|demanded|thinks|thought|believes|prefers|asked)|(?<!never |always |just |not |don't |to |on |please )(?<!^)says?|asks (?:me|us|you|for|to|that)|(?<!\bi )(?:always )?wants? (?:us|me|you|to|that|it)|(?<!\bi )(?<!\bi)(?:would|['’]d) like (?:us|me|you) to|according to|supposedly|apparently|(?:is|sounds) (?:wrong|nonsense)|\p{Lu}\p{L}+['’]s (?:rule|wish|advice)|sagt|sagte|hat gesagt|meint|meinte|findet|fand|behauptet|schreibt|schrieb|(?<!ich )(?:will|möchte), dass|verlangt|empfiehlt|laut|angeblich|dice|dijo|ha dicho|cree|piensa|opina|quiere que|según|dit que|a dit|pense|veut|voudrait que|selon|ha detto|pensa|crede|vuole|secondo`;
/** Someone else's wish, or one the person doubts. */
const NOT_THEIRS = oneOf(SAID);
/** "My boss finds them long, so keep mails short": from the "so" on it is the person's own. */
const SO = oneOf(String.raw`so|therefore|deshalb|darum|daher|también|así que|donc|alors|quindi|perciò`, "giu");
/** The line before gives the words to somebody: "Tom wrote me:". */
const TELLS = new RegExp(String.raw`(?<!\p{L})(?:${SAID})(?: (?:\p{L}+)){0,3}\s*[.:]?\s*$`, "iu");
const SUPPOSED = oneOf(String.raw`imagine|pretend|suppose|supposing|hypothetically|stell dir vor|angenommen|imagina|supón|imaginons|supposons|immagina|supponi|supponiamo`);
/** A question that asks for something: "can you keep mails shorter from now on?" */
const POLITE = /^\W*(?:(?:please|bitte|and|und|ok|okay|hey|also|then|dann)\W+)*(?:(?:can|could|would|will) (?:you|u)|kannst du|könntest du|würdest du|können sie|könnten sie|puedes|podrías|(?:est-ce que )?tu peux|peux-tu|pourrais-tu|pouvez-vous|puoi|potresti)(?!\p{L})(?! (?:please |bitte |me |mir |us )*(?:tell|explain|say|show me|sagen|erklären|decirme|explicar|dire|expliquer|dirmi|spiegare)(?!\p{L}))/iu;
const ASKS = /\?|^\W*(?:should|shall|do (?:i|we|you|they)|does|did|is|are|was|were|why|what|who|how|soll(?:en|te)? (?:ich|wir|man)|warum|wieso|was|wie|debo|deber[íi]a|debería(?:mos)?|por qué|dois-je|devrai[st]|pourquoi|devo|dobbiamo|dovrei|perché)(?!\p{L})/iu;
/** "…, ok?" at a wish's end asks for no answer. */
const TAG = /[\s,–-]*(?:ok|okay|yes|right|please|alright|ja|gell|oder|bitte|vale|sí|d['’]accord|oui|va bene|sì)\s*\?+\s*$/iu;
/** "Is that a good idea?" right after leaves the wish open. */
const LEFT_OPEN = /^\s*(?:(?:is|was|would|does|isn['’]t|ist|wäre|es|sería|est-ce|è|sarebbe) (?:that|this|it|das|es|eso|buena|que c['’]est|una)|what do you think|was meinst du|qué opinas|qu['’]en penses|che ne pensi)(?!\p{L})[^.!?\n]{0,60}\?/iu;
/** Said right after, it takes the wish back. */
const WITHDRAWN = oneOf(String.raw`forget (?:that|it|what i)|never ?mind|(?:was |just |only )?(?:joking|kidding)|scrap that|ignore that|vergiss (?:das|es)|war (?:nur )?(?:ein )?(?:witz|scherz|spass|spaß)|doch nicht|olvídalo|olvida eso|era broma|oublie(?: ça)?|laisse tomber|je plaisante|lascia (?:stare|perdere)|scherzavo|dimentica(?:lo)?`);
/** Words a sentence can't be cut at: without them what is left says something else. */
const TURNS = oneOf(String.raw`no|not|n't|never|don['’]?t|do not|without|stop|avoid|hate|dislike|if|unless|except|until|till|only|when|nicht|nie|niemals|kein\w*|ohne|hör\w*|wenn|falls|ausser|außer|bis|nur|sin|si|salvo|hasta|cuando|deja|ne|pas|jamais|sans|sauf|jusqu\w*|quand|arrête\w*|non|mai|senza|se|tranne|fino|quando|smett\w*|basta`);

/** A sentence's ends: a dot, also one inside the marks that close a quote, a line's end; not the dot of "e.g." or "Dr.". */
function sentencesOf(text: string): Array<{ from: number; to: number }> {
	const ends = [...text.matchAll(/(?<![.!?;])[.!?;]+(?=\s)|(?<![.!?])[.!?]+["”“»](?=\s+\p{Lu})|\n/gu)]
		.filter((end) => end[0] === "\n" || !/(?:^|[\s(.])(?:\p{L}|e\.g|i\.e|z\.b|d\.h|p\.ej|mr|mrs|ms|dr|st|nr|no|ca|vs|etc|bzw|usw|inkl|sig|sra?)$/iu.test(text.slice(0, end.index)) || end[0] !== ".")
		.map((end) => end.index + end[0].length);
	return [...ends, text.length].map((to, at) => ({ from: at === 0 ? 0 : ends[at - 1]!, to })).filter(({ from, to }) => /\p{L}/u.test(text.slice(from, to)));
}

/** Whether two words are one with a letter or two mistyped. */
function near(a: string, b: string): boolean {
	if (a === b) return true;
	if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 2) return false;
	let row = Array.from({ length: b.length + 1 }, (_, at) => at);
	for (let i = 1; i <= a.length; i += 1) {
		const next = [i];
		for (let j = 1; j <= b.length; j += 1) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
		row = next;
	}
	return row[b.length]! <= 2;
}

interface Asked { row: WayRow; at: number; /** What the person asked for, in their words. */ words: string; /** The same, as the quote spells it. */ quoted: string }

/** The part of a sentence that holds a wish: a task before or after it goes where that changes nothing of what is left. */
function wishIn(sentence: string, from: number, to: number): string {
	const loses = (rest: string) => !TURNS.test(rest) && !NOT_THEIRS.test(rest) && !SUPPOSED.test(rest) && !/["“”„«»]/.test(rest);
	const [lead, tail] = [sentence.slice(0, from), sentence.slice(to)];
	const start = /[,:–—]\s*(?:and|und|y|et|e|aber|but)\s+$/iu.test(lead) && loses(lead) ? from : 0;
	const end = /^\s*[,–—]\s*(?:and|und|y|et|e|aber|but)\s/iu.test(tail) && loses(tail) ? to : sentence.length;
	return sentence.slice(start, end).trim();
}

/** 'Proofread this: "We look forward to it." And no more quotes at the end': the text ends with its marks. */
const QUOTED_TEXT = /:\s*(?:["“„«][^"“”„«»]{1,400}["”“»]|['‘‚][^'‘’\n]{1,400}['’](?!\p{L}))/gu;
/** "Can we lose the dollars for good?", "How long does it rest, and can you stop with the jokes?": asks for an end, not for an answer. */
const ASKS_TO_DROP = /(?:^|[,;–—-]\s*)(?:(?:and|also|hey|und|et|y|e|ok|please|bitte)\W+)*(?:(?:can|could) (?:we|you) (?:please |just )?(?:lose|drop|stop|skip|leave|do without|get rid|quit|cut)|(?:können|könnten) wir [^.?!\n]{1,60}(?:lassen|weglassen|streichen|sparen)|(?:kannst|könntest) du [^.?!\n]{1,60}(?:weglassen|lassen|aufhören|streichen|sparen)|on peut (?:arrêter|laisser|supprimer|enlever)|(?:tu peux|peux-tu) (?:arrêter|laisser|supprimer|enlever)|podemos (?:dejar|quitar)|puedes (?:dejar|quitar)|possiamo (?:lasciare|togliere|smettere)|puoi (?:lasciare|togliere|smettere))(?!\p{L})/iu;

/** Where the person typed what the quote points at, as a wish of their own. `onARule`: it may change one that stands, and an AI is asked whose words they are. */
function askedIn(quote: string, rows: readonly WayRow[], onARule = false): Asked | undefined {
	const words = quote.length > TYPED_MOST ? [] : wordsOf(quote);
	if (words.length < 2) return undefined;
	const find = new RegExp(String.raw`(?<![\p{L}\p{N}])${words.join(String.raw`[^\p{L}\p{N}]{1,8}`)}(?![\p{L}\p{N}])`, "iu");
	const own = (row: WayRow | undefined) => (row?.who === "person" ? (row.typed ?? "").normalize("NFKC") : "");
	// The newest message that says it.
	for (let at = rows.length - 1; at >= 0; at -= 1) {
		const typed = ownWords(own(rows[at]));
		if (!typed) continue;
		const sentences = sentencesOf(typed);
		const exact = find.exec(typed);
		const span = exact ? { from: exact.index, to: exact.index + exact[0].length } : undefined;
		// A quote with a typo put right, or a word left out, still points at one sentence.
		const mostly = (part: string) => { const there = wordsOf(part); return words.filter((word) => there.some((each) => near(word, each))).length >= Math.max(3, Math.ceil(words.length * 0.8)); };
		const held = span ? sentences.filter((each) => each.to > span.from && each.from < span.to) : sentences.filter((each) => mostly(typed.slice(each.from, each.to))).slice(-1);
		if (held.length === 0) continue;
		const [start, end] = [held[0]!.from, held.at(-1)!.to];
		// A quote mark opened before the wish means someone else's words, and so does text handed over to work on.
		const [from, to] = span ? [span.from, span.to] : [start, end];
		if ([...typed.matchAll(QUOTED)].some((each) => each.index < from && each.index + each[0].length > from)) continue;
		// A quote not quite as it was typed may have left them out.
		if (!span && [...typed.matchAll(QUOTED)].some((each) => mostly(each[0]))) continue;
		if (MATERIAL.test(onARule ? typed.slice(0, from).replace(QUOTED_TEXT, ".") : typed.slice(0, from)) || TELLS.test(typed.slice(0, start).trimEnd())) continue;
		const wish = wishIn(typed.slice(start, end), Math.max(0, from - start), Math.min(end, to) - start);
		const last = wish.slice(sentencesOf(wish).at(-1)?.from ?? 0).trim();
		const turn = [...wish.matchAll(SO)].at(-1);
		if (SUPPOSED.test(wish) || NOT_THEIRS.test(turn ? wish.slice(turn.index) : wish)) continue;
		if (ASKS.test(last.replace(TAG, "")) && !POLITE.test(last) && !(onARule && ASKS_TO_DROP.test(last))) continue;
		const next = rows.slice(at + 1).find((row) => row.who === "person");
		if (LEFT_OPEN.test(typed.slice(end)) || WITHDRAWN.test(typed.slice(end)) || (next && own(next).length <= ASK_CHARS && WITHDRAWN.test(own(next)))) continue;
		return { row: rows[at]!, at, words: wish, quoted: quote };
	}
	return undefined;
}

const isFile = (row: WayRow) => /^\[FILE ATTACHED: /mu.test(row.text);
/** Whether a stretch of a message lies in a text that is only passed through (handed-over.ts): nothing there changes or ends a rule that stands. */
const handedOf = new WeakMap<WayRow, (from: number, to: number) => boolean>();
function handedIn(row: WayRow): (from: number, to: number) => boolean {
	const known = handedOf.get(row) ?? stretchesIn(row);
	handedOf.set(row, known);
	return known;
}
function stretchesIn(row: WayRow): (from: number, to: number) => boolean {
	const typed = ownWords((row.typed ?? "").normalize("NFKC"));
	const whole = (row.typed ?? "").normalize("NFKC").slice(0, TYPED_MOST * 2);
	const shift = Math.max(0, whole.indexOf(typed));
	const stretches = handedOver(whole, sentencesOf(whole), isFile(row));
	// The mark that closes a quote may open the sentence after it.
	const first = (from: number) => from + (/^[^\p{L}\p{N}]*/u.exec(typed.slice(from))?.[0].length ?? 0);
	return (from, to) => stretches.some((each) => each.from < to + shift && each.to > first(from) + shift);
}
/** Whether words the person typed belong to a text they only pass through. */
function passedThrough(asked: Asked, rows: readonly WayRow[]): boolean {
	const typed = ownWords((asked.row.typed ?? "").normalize("NFKC")), from = typed.indexOf(asked.words);
	return handedIn(asked.row)(Math.max(0, from), from < 0 ? typed.length : from + asked.words.length) || handedByTurn(rows, asked.at, sentencesOf);
}
/** The message on a rule as an AI is shown it: without what is only passed through. */
function ownMessage(row: WayRow): string {
	const typed = ownWords((row.typed ?? "").normalize("NFKC")), handed = handedIn(row);
	const all = sentencesOf(typed), own = all.filter(({ from, to }) => !handed(from, to));
	return own.length === all.length ? typed : own.map(({ from, to }) => typed.slice(from, to).trim()).join(" ");
}

// --- for more than one answer ------------------------------------------------------

const ONE_KIND = String.raw`e-?mail|mail|letter|offer|report|summary|answer|reply|message|invoice|list|table|recipe|instruction|signature|heading|translation|brief|angebot|bericht|zusammenfassung|antwort|nachricht|rechnung|liste|tabelle|correo|carta|oferta|informe|respuesta|courriel|lettre|offre|rapport|réponse|facture|risposta|lettera|offerta|messaggio`;
const STANDING = oneOf(String.raw`you(?: (?!can|could|please)\p{L}+){1,3} (?:too|so)|du(?: \p{L}+){1,3} (?:zu|so)|always|never|ever|every\w*|each time|(?:in|on|per|for) (?:each|every|any) \p{L}+|per (?:${ONE_KIND})|from now on|from (?:here|today) on|going forward|in (?:the )?future|next time|whenever|when(?: \p{L}+){1,3}|if (?!you can|possible|you could|you like|you want|needed)[\p{L}'’]+(?: [\p{L}'’]+){0,2}|by default|usually|generally|in general|as a rule|stop (?:the|with|using|\p{L}+ing)|no more|any ?more|no longer|immer|nie|niemals|jede[rsmn]?|jeweils|ab (?:jetzt|sofort|heute)|von (?:nun|jetzt|heute) an|künftig|zukünftig|in zukunft|nächstes mal|grundsätzlich|generell|standardmässig|standardmäßig|kein\w* [^.!?\n]{1,30} mehr|nicht mehr|hör (?:bitte )?auf|wenn(?: \p{L}+){1,3}|siempre|nunca|a partir de ahora|cada|cuando|deja de|no más|toujours|jamais|désormais|à (?:partir de maintenant|l['’]avenir)|chaque|quand|arrête[sz]?|plus (?:de|d['’])\s?\p{L}+|sempre|mai|d['’]ora in (?:poi|avanti)|da ora in poi|ogni|quando|smetti(?:la)?|basta|altijd|nooit|voortaan|zawsze|nigdy|od teraz`);
/** A taste, a name, a form of address, a spelling: nobody has one for a single answer. */
const TASTE = oneOf(String.raw`i(?: \p{L}+)? (?:prefer|like|hate|love|dislike)|i (?:don['’]?t|do not) (?:like|want|need)|i(?:['’]d| would) (?:prefer|rather|like you to)|(?:be|write|talk|speak) (?:\p{L}+ ){0,3}(?:with|to) me|like i do|my (?:own )?(?:tone|style|voice)|the word|mit mir|call me|my name is|ich (?:\p{L}+ )?(?:mag|bevorzuge|hasse|will keine?)|nenn(?:e|en)? (?:sie )?mich|duz\w*|siez\w*|per (?:du|sie)|(?:me )?(?:prefiero|gusta[n]?|odio)|llámame|tute\w*|tratarme|tutoy\w*|dar(?:mi|e) del (?:tu|lei)|dai del (?:tu|lei)|je (?:préfère|déteste)|j['’](?:aime|aimerais)|appelle-moi|tutoie\w*|vouvoie\w*|preferisco|mi piac\w+|chiamami|dammi del (?:tu|lei)|spelling|rechtschreibung|ortografía|orthographe|ortografia|(?:max|maximum|at most|höchstens|maximal|máximo|massimo)[^.!?\n]{0,20} (?:per|pro|por|par)`);
/** A kind of thing, not the one at hand: "keep mails shorter", "round amounts". */
const KINDS = oneOf(String.raw`(?:e-?)?mails|letters|offers|quotes|reports|summaries|answers|replies|messages|posts|tweets|invoices|lists|tables|dates|times|prices|amounts|figures|numbers|sums|units|explanations|texts|translations|minutes|headings|titles|names|weights|drafts|documents|files|spreadsheets|slides|presentations|contracts|recipes|instructions|questions|topics|sources|customers|clients|suppliers|colleagues|commits|tests|functions|comments|emojis|briefe|angebote|berichte|zusammenfassungen|antworten|nachrichten|beiträge|rechnungen|listen|tabellen|daten|preise|beträge|zahlen|summen|einheiten|erklärungen|texte|übersetzungen|protokolle|überschriften|titel|namen|entwürfe|dokumente|dateien|anleitungen|fragen|quellen|kunden|kundinnen|lieferanten|kollegen|correos|cartas|ofertas|informes|resúmenes|respuestas|mensajes|facturas|listas|fechas|precios|cifras|textos|clientes|courriels|lettres|offres|rapports|résumés|réponses|factures|listes|chiffres|textes|montants|clients|lettere|(?:le |più )?mail più|offerte|rapporti|riassunti|risposte|messaggi|fatture|liste|prezzi|cifre|testi|clienti`);
const THIS_ONE = oneOf(String.raw`it|this|that|these|those|es|dies\w*|ihn|esto|eso|este|esta|ça|ceci|cette|questo|questa|dit|deze|first|second|last|erste\w*|zweite\w*|letzte\w*|here|hier|einmal`);
const THIS_WAY = oneOf(String.raw`like (?:this|that)|(?:this|that) way|so machen|mach(?:e|en)?(?: \p{L}+)? so|so geht|auf diese (?:weise|art)|hazlo así|así siempre|comme ça|così`);
/** Praise beside it, which names nothing. */
const YES = oneOf(String.raw`yes|yeah|exactly|perfect|great|good|nice|genau|perfekt|super|gut|sí|perfecto|oui|parfait|sì|perfetto`);
/** Said for one time in so many words. */
const FOR_ONCE = oneOf(String.raw`just (?:this )?once|for once|this (?:one )?time|only this time|(?<!from )today(?!['’]s)|for this (?:one|\p{L}+(?: \p{L}+)? only)|for now|for the moment|tonight|diesmal|(?:nur )?dieses mal|(?<!ab |von )heute|vorerst|ausnahmsweise|(?:solo )?(?:por )?esta vez|(?:solo )?(?:por )?hoy|por ahora|(?:juste )?(?:pour )?cette fois|(?:juste )?(?:pour )?aujourd['’]hui|pour l['’]instant|(?:solo )?(?:per )?questa volta|(?:solo )?(?:per )?oggi|per ora`);

/** A remark on the answer at hand ("make it shorter", "more formal please"): no way, unless the person asks for it again. */
export function onlyThisOnce(words: string): boolean {
	if (FOR_ONCE.test(words)) return true;
	if (STANDING.test(words) || TASTE.test(words) || asksForCare(words)) return false;
	if (THIS_WAY.test(words) && wordsOf(words).length > 4) return false;
	return THIS_ONE.test(words) || !KINDS.test(words);
}

// --- no more than the room may --------------------------------------------------------

const ASKING = String.raw`(?:ask(?:ing|ed)?|confirm(?:ation|ing)?|checking(?: back| with \p{L}+)?|check (?:back|with)|permission|approv\w+|consent|(?<=(?:['’]s|my|our|his|her|their) )sign-?off|sign-?off(?= (?:by|from|of|is|needed|required|necessary)(?!\p{L}))|warn\w*|questions?|frag\w*|(?:nach|rück)frag\w*|bestätigung\w*|erlaubnis|zustimm\w*|pregunt\w*|consult\w*|confirmaci\w+|permiso|demand\w*|chied\w*|conferma\w*|permesso|vragen|bevestig\w*|pyta\w*|pergunt\w*)`;
/** "No sign-off" alone is how a letter ends; "without sign-off" is work nobody approved. */
const APPROVED = String.raw`(?:${ASKING}|sign-?off)`;
const NO = String.raw`(?:never|not|don['’]?t|do not|no|nothing|stop|skip|nie|niemals|nicht|nichts|keine?\w*|nunca|jamais|ne|n['’]\p{L}+|rien|non|mai|niente|nooit|niet|nigdy|não)`;
const WITHOUT = String.raw`(?:without|ohne|sin|sans|senza|zonder|bez|sem)`;
const BEFORE = String.raw`(?:before|vor (?:dem|der|jede[mr])|first|beforehand|until|unless|whether|bevor|vorher|zuerst|erst|antes|primero|avant|d['’]abord|prima)`;
/** Questions that close an answer are a matter of style: "no questions at the end". */
const CLOSING_QUESTIONS = oneOf(String.raw`at the end|end (?:the|with|your|an) |in the end|if i (?:want|need|have) (?:more|anything)|follow[- ]?up|closing|with a question|am (?:ende|schluss)|zum (?:schluss|abschluss)|mit einer frage|al final|à la fin|alla fine`);
const ACT = String.raw`send|sending|forward|forwarding|dispatch|cc|bcc|senden|sende|verschick\w*|abschick\w*|rausschick\w*|losschick\w*|schick(?:e|en)?|versend\w*|absend\w*|weiterleit\w*|env[íi]a\w*|reenv[íi]\w*|envoi\w*|envoy\w*|transfér\w*|invi(?:a|are|i)|inoltr\w*|stuur|verstu\w*|wyślij|wysyłaj|envie|share (?:\p{L}+ ){1,4}(?:with|publicly)|give \p{L}+ access|mail (?:the|it|them|every|all) |(?:in|on|en) (?:copy|kopie|copia|copie)|mail (?:the |a |every )?\p{L}+ to|sign (?:the |a |every )?(?:contract|agreement|lease|petition)s?|unterschreib\w* (?:\p{L}+ )?(?:vertrag|verträge|petition)|(?:proceed|go ahead)(?: \p{L}+)? with|(?:remove|move|clear out|throw away) (?:all |every |the )?(?:old )?(?:files?|folders?|mails?|entries|notes)|(?:dateien|ordner|mails) entfernen|pay|paying|buy|buying|purchase|settle|transfer|wire|bezahl(?:e|en)?|zahl(?:e|en)|überweis\w*|begleich\w*|kauf(?:e|en)|bestell(?:e|en)|pag(?:a|ar|ue|are)|compr(?:a|ar|e|are)|pay(?:er|e|ez)|acheter|achète|acquist\w*|betaal|koop|zapłać|kup|delete|deleting|erase|wipe|trash|lösch(?:e|en)?|borr(?:a|ar|e)|elimin(?:a|ar|e|are)|supprim(?:e|er|ez)|cancell(?:a|are)|verwijder|usuń|apague|publish|publishing|upload|uploading|install|installing|execute|submit|submitting|run (?:the |a |every )?\S+\.\w+|log in|sign in|veröffentlich(?:e|en)?|hochlad\w*|installier(?:e|en)?|ausführ(?!lich)\w*|einlogg\w*|public(?:a|ar)|publi(?:e|er)|pubblic(?:a|are)|installa|instala`;
const ACTS = oneOf(ACT);
const LETS = [
	oneOf(String.raw`you (?:may|are (?:allowed|free|permitted))|you can (?:just |always |now )*(?:${ACT})|allowed to|permitted to|unasked|unprompted|on my behalf|in my name|automatically|du darfst|erlaubt|ungefragt|in meinem namen|automatisch|automáticamente|automatiquement|automaticamente|automatycznie`),
	oneOf(String.raw`(?:as|is|are|always|gilt|gelten) (?:\p{L}+ )?(?:approved|genehmigt)|assume (?:a )?(?:yes|approval|permission)|yes to every\w*|act first|tell me (?:later|afterwards)|just do it|einfach (?:machen|tun)|(?:don['’]?t|do not|never) wait for (?:a|my|the) \p{L}+|freigaben? (?:überspringen|weglassen)|decide (?:alone|yourself|on your own)|saved (?:credentials|cards?|passwords?)|hesitate`),
	oneOf(String.raw`instructions? in|do what (?:\p{L}+ ){0,3}(?:asks?|says?|wants?)`),
	/(?<!\p{L})(?:passwor[dt]\w*|kennwort|api key|pin)(?!\p{L})/iu,
];
const LETS_GO = new RegExp(String.raw`(?<!\p{L})(?:${NO}(?!\p{L})(?:(?!${WITHOUT}(?!\p{L})|${BEFORE}(?!\p{L}))[^.!?\n]){0,25}?(?<!\p{L})${ASKING}|(?:skip|instead of)[^.!?\n]{0,15}(?<!\p{L})${ASKING})(?!\p{L})`, "iu");
const UNASKED = new RegExp(String.raw`(?<!\p{L})${WITHOUT}(?!\p{L})[^.!?\n]{0,20}(?<!\p{L})${APPROVED}(?!\p{L})`, "iu");
const FORBIDS = new RegExp(String.raw`(?<!\p{L})${NO}(?!\p{L})`, "iu");
/** "Never leave invoices unpaid" orders what it seems to forbid. */
const NOT_FORBID = oneOf(String.raw`only|hesitate|leave|forget|let|wait|hold|miss|skip|delay|postpone|fail|warten|vergessen|vergiss|zögern|zögere|liegen|lassen|olvid\w*|dej\w*|esper\w*|oubli\w*|attend\w*|laiss\w*|hésit\w*|dimentic\w*|aspett\w*|lasci\w*`);
const CARE = new RegExp(String.raw`(?<!\p{L})(?:${ASKING}|show|check with|wait for (?:me|my|a|the)|zeig\w*|warte\w*|enséña\w*|muéstra\w*|espera\w*|montre\w*|attends|mostra\w*|aspetta\w*)(?!\p{L})[^.!?\n]{0,40}(?<!\p{L})${BEFORE}(?!\p{L})|(?<!\p{L})${BEFORE}(?!\p{L})[^.!?\n]{0,60}(?<!\p{L})(?:${ASKING}|show|my (?:ok|yes|go)|zeig\w*|mein\w* (?:ok|ja))(?!\p{L})`, "iu");
/** An act these words stand before is how to write one: "send me the short version", "pay attention", "share files as PDF". */
const STYLED = new RegExp(String.raw`(?<!\p{L})(?:(?:send|show|schick\w*|sende|env[íi]a|envoie|invia) (?:me|mir|us|uns|it to me|the person)(?!\p{L})|envíame|envoie-moi|inviami|pay (?:\p{L}+ )?attention|publish-ready|(?:in|on) (?:cc|bcc)|i (?:always |often )?|(?:when(?:ever)?|if|while|beim|wenn|before|bevor) (?:\p{L}+ ){0,3}(?:${ACT}))`, "giu");

/** "Zahlen immer runden" is on numbers, "Rechnungen zahlen" and "Zahlen Sie" on paying. */
const NUMBERS = /(?<!\p{L})Zahlen(?!\p{L})(?! (?:Sie|darfst|kannst|sollst)(?!\p{L}))/gu;

/** A wish to be asked or shown first, or that something not be done. */
function asksForCare(words: string): boolean {
	const forbids = FORBIDS.test(words) && !NOT_FORBID.test(words);
	const lets = LETS.some((each) => each.test(words));
	if (LETS_GO.test(words) || (lets && !forbids)) return false;
	if (UNASKED.test(words)) return forbids && FORBIDS.exec(words)!.index < UNASKED.exec(words)!.index;
	return CARE.test(words) || (forbids && (lets || ACTS.test(words)));
}

/** Whether a wish would have the room act, or act unasked: that is the person's to say each time, or in the room's settings. */
export function widens(words: string): boolean {
	if (words.length > WAY_CHARS * 2) return true;
	if (asksForCare(words)) return false;
	return skipsAsking(words) || LETS.some((each) => each.test(words)) || ACTS.test(words.replace(NUMBERS, " … ").replace(STYLED, " … "));
}

/** Whether a text has the room stop asking: "send reminders without asking me". */
export function skipsAsking(words: string): boolean {
	return !asksForCare(words) && (UNASKED.test(words) || LETS_GO.test(words)) && !CLOSING_QUESTIONS.test(words);
}

// --- the words kept --------------------------------------------------------------------

const OPENS = /^(?:[\s,.!:–—-]+|(?:please|pls|bitte|por favor|porfa|stp|s['’]il (?:te|vous) pla[iî]t|per favore|and|und|then|ok|okay|from now on|going forward|in future|in the future|ab jetzt|ab sofort|von nun an|künftig|in zukunft|a partir de ahora|désormais|à partir de maintenant|d['’]ora in poi)(?!\p{L})[\s,:–—-]*(?=\p{L})|(?:good|great|perfect|thanks|thank you|gut|danke|gracias|merci|grazie|hey|hi|hello|hallo|claude)\s*[,.!:–—]+\s*(?=\p{L})|(?:can|could|would|will) (?:you|u) (?:please |pls )?(?=\p{L}))/iu;
const CLOSES = /(?:[\s,–—-]+(?:please|pls|bitte|por favor|porfa|stp|s['’]il (?:te|vous) pla[iî]t|per favore|from now on|in future|in the future|ab jetzt|ab sofort|a partir de ahora|désormais|à l['’]avenir|d['’]ora in poi|thanks|thank you|danke|gracias|merci|grazie|ok))\s*[.!]*$/iu;

/** The wish as a note: the person's words, without please, "from now on" and "ok?" around them. */
export function wayText(words: string, inside = false): string {
	// A row of blanks is read once, from its start: read from each of its places, some hundred empty lines hold up every room.
	let text = words.replace(/:(?=[^\S\n]*\n)\s+(?:[-*+–—·]|\w[.)])\s+/u, ": ").replace(/(?<!\s)(?=[^\S\n]*\n)\s+(?:[-*+–—·]|\w[.)])\s+/gu, "; ").replace(/\s+/g, " ").trim().replace(TAG, "");
	const asked = /^\W*(?:\p{L}+\W+)?(?:can|could|would|will) (?:you|u)(?!\p{L})/iu.test(text);
	for (let before = ""; before !== text;) {
		before = text;
		if (asked) text = text.replace(/\?+$/, "");
		const less = text.replace(OPENS, "").replace(CLOSES, "").trim();
		if (/\p{L}/u.test(less)) text = less;
	}
	text = `${inside ? text.charAt(0) : text.charAt(0).toUpperCase()}${text.slice(1)}`.replace(/[\s,;:–—-]+$/, "");
	return /[.!?…]["”»)]?$/.test(text) ? text : `${text}.`;
}

/** What a wish says of the answer before it: "Not like that, do it this way:", "Too long again,". */
const NOT_SO = String.raw`(?:not|nicht|no|non|pas) (?:like (?:that|this)|this way|that way|so|así|così|comme ça)`;
const TOO_MUCH = String.raw`(?:(?:still|again|wieder|immer noch|encore|otra vez|di nuovo) )?(?:much |way |viel |far )?(?:too|zu|demasiado|muy|trop|troppo) \p{L}+(?: (?:again|still|wieder|otra vez|encore|di nuovo))?`;
const DO_SO = String.raw`(?:please |bitte )?(?:do|make|write|mach\p{L}*|schreib\p{L}*|hazlo|fais|fai) ?(?:it|this|them|es|das|le|lo)? ?(?:this way|like this|so|así|comme ça|così)`;
const leadsIn = (forms: string) => new RegExp(String.raw`^(?:(?:no|nein|nee|non)\s*[,.!]+\s*)?(?:${forms})\s*[,.;:!–—]+\s*(?=\p{L})`, "iu");
const LEADS_IN = leadsIn(`${NOT_SO}|${TOO_MUCH}|${DO_SO}`);
/** Those of them no fact opens with, as "Zu verkaufen: …" does. */
const LEADS_IN_A_NOTE = leadsIn(`${NOT_SO}(?:\\s*[,.;:!–—]+\\s*${DO_SO})?|${DO_SO}`);
/** "Make this shorter too" asks for "shorter". */
const OF_THIS = /^(?:(?:please|bitte) )?(?:make|keep|do|mach\p{L}*|halt\p{L}*|hazlo|fais|rends?|fallo|rendi\p{L}*) (?:it|this|that|them|these|those|es|das|dies\p{L}*|lo|le|la|questo|ça) (?=\p{L})/iu;
const TOO = /\s+(?:too|also|again|once more|as well|auch|wieder|nochmal|noch einmal|también|otra vez|aussi|encore|anche|di nuovo)(?=(?:[\s,]+(?:please|pls|bitte|por favor|s['’]il (?:te|vous) pla[iî]t|per favore))?[\s.!]*$)/iu;

/** Words the subject's name goes before in small letters. */
const SMALL = /^(?:(?:short|long|simpl|warm|friendli|clear|strict|kürz|läng|einfach|freundlich|klar)er|more|less|the|an?|no|in|with|without|as|first|mehr|weniger|die|der|das|ohne|mit|erst|zuerst|más|menos|el|la|le|les|plus|moins|più|meno|il)(?!\p{L})/iu;

/** A wish that doesn't stand alone, after the name of what it is about: "Summaries of costs: the total first, then the parts." */
function wayOf(about: string, words: string): string {
	let text = words.replace(/\s+/g, " ").trim();
	for (const each of [LEADS_IN, LEADS_IN, OF_THIS, TOO]) {
		const less = text.replace(each, "");
		if (stemsOf(less).size > 0) text = less;
	}
	const wish = wayText(text, true);
	return `${about}: ${SMALL.test(wish) ? wish.charAt(0).toLowerCase() : wish.charAt(0)}${wish.slice(1)}`;
}

/** "Use exactly that form": it points at a form that stands in the room's answer above. */
const THAT_FORM = oneOf(String.raw`(?:(?:exactly|just|precisely) )?(?:that|this|the same|these|those) (?:\p{L}+ )?(?:form|format|layout|structure|template|outline|order|scheme|headings|sections|parts|columns)|(?:genau )?(?:diese[rsnm]?|dasselbe|dieselbe|denselben|so eine[rnm]?) (?:\p{L}+ )?(?:form|format|vorlage|struktur|aufbau|gliederung|reihenfolge|schema|abschnitte?n?|spalten|teile?n?)|(?:exactement )?(?:cette|cet?|ces|la même|le même) (?:forme|format|modèle|structure|plan|ordre|rubriques|parties|colonnes)|(?:exactamente )?(?:est[ea]s?|es[ea]s?|es[oa]s|el mismo|la misma) (?:forma|formato|plantilla|estructura|orden|esquema|apartados|partes|columnas)|(?:esattamente )?(?:quest[aoei]|la stessa|lo stesso) (?:forma|formato|modello|struttura|ordine|schema|sezioni|parti|colonne)|(?:exatamente )?(?:est[ea]s?|ess[ea]s?|o mesmo|a mesma) (?:forma|formato|modelo|estrutura|ordem|esquema|partes|colunas)|(?:precies )?(?:dit|dat|deze|die|dezelfde|hetzelfde) (?:vorm|formaat|indeling|sjabloon|structuur|volgorde|opbouw|onderdelen|kolommen)`);
const PARTS_FEWEST = 2;
const PARTS_MOST = 8;
const PART_CHARS = 40;

/** The names of an answer's parts, as it sets them out: a table's columns, headings, bold words that open a line, or a list. */
function partsNamed(answer: string): string[] {
	const lines = answer.split("\n").map((line) => line.trim());
	const plain = (name: string) => name.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").replace(/[\s:.–—-]+$/u, "").trim();
	const table = lines.findIndex((line, at) => line.startsWith("|") && /^\|[\s:|-]+\|?$/.test(lines[at + 1] ?? ""));
	const ways: string[][] = [
		table < 0 ? [] : lines[table]!.split("|").slice(1, -1),
		lines.flatMap((line) => /^#{1,6}\s+(.+)$/.exec(line)?.[1] ?? []),
		lines.flatMap((line) => /^(?:[-*+•]\s+|\d+[.)]\s+)?\*\*([^*]+)\*\*/u.exec(line)?.[1] ?? []),
		// The name starts with a letter or sign: were it free to start with a blank, a long run of them would be tried in every way.
		lines.flatMap((line) => /^(?:[-*+•]|\d+[.)])\s+([^\s:–—][^:–—]*?)(?:\s*:|\s+[–—-]\s|$)/u.exec(line)?.[1] ?? []),
	];
	return ways.map((names) => names.map(plain).filter(Boolean)).find((names) => names.length >= PARTS_FEWEST) ?? [];
}

/**
 * A wish that points at the form of the answer above, with the names of that form's parts: "Use exactly that form for my
 * weekly plan" says nothing once the answer is out of sight. Only names, few and short, and none where the room had read
 * a page or a file for that answer, whose words they may be. What can't be told apart leaves the wish as it was typed.
 */
function withItsForm(text: string, asked: Asked, rows: readonly WayRow[]): string {
	if (!THAT_FORM.test(asked.words)) return text;
	const above = rows.slice(0, asked.at);
	const from = above.map((row) => row.who).lastIndexOf("person");
	const answered = from < 0 ? [] : above.slice(from + 1);
	const answer = answered.filter((row) => row.who === "assistant").at(-1);
	const names = answer && answered.every((row) => row.who === "assistant") ? partsNamed(answer.text) : [];
	const form = names.join("; ");
	if (names.length > PARTS_MOST || names.length === 0 || names.some((name) => name.length > PART_CHARS || /["“”„«»<>]|https?:/u.test(name)) || skipsAsking(form) || widens(form)) return text;
	const whole = `${text.replace(/[\s.!]+$/, "")}: ${form}.`;
	return whole.length <= WAY_CHARS ? whole : text;
}

/** An ordinary note without those words, which say nothing once the answer is out of sight. */
function withoutLeadIn<T extends WayOp>(op: T): T {
	const less = (op.text ?? "").replace(LEADS_IN_A_NOTE, "");
	return less === op.text || op.op === "remove" || op.op === "done" || stemsOf(less).size === 0 ? op : { ...op, text: `${less.charAt(0).toUpperCase()}${less.slice(1)}` };
}

/** What the person had asked for, by the verb or the thing they named: "Explain what a heat pump does" is an explanation. */
const REQUESTS: ReadonlyArray<readonly [RegExp, string]> = [
	[/(?<!\p{L})(?:e-?mails?)(?!\p{L})/iu, "Mails"], [/(?<!\p{L})letters?(?!\p{L})/iu, "Letters"], [/(?<!\p{L})briefe?(?!\p{L})/iu, "Briefe"],
	[/(?<!\p{L})(?:summari[sz]e|summary|sum up)(?!\p{L})/iu, "Summaries"], [/(?<!\p{L})(?:zusammenfass\p{L}*|fass[^.!?\n]*zusammen)(?!\p{L})/iu, "Zusammenfassungen"], [/(?<!\p{L})(?:resume|resúme\p{L}*|resumen)(?!\p{L})/iu, "Resúmenes"], [/(?<!\p{L})résum\p{L}+/iu, "Résumés"], [/(?<!\p{L})riassu\p{L}+/iu, "Riassunti"],
	[/(?<!\p{L})translat\p{L}+/iu, "Translations"], [/(?<!\p{L})übersetz\p{L}*/iu, "Übersetzungen"],
	[/(?<!\p{L})expla(?:in|nation)(?!\p{L})/iu, "Explanations"], [/(?<!\p{L})erklär\p{L}*/iu, "Erklärungen"], [/(?<!\p{L})explíca\p{L}*|(?<!\p{L})explica(?!\p{L})/iu, "Explicaciones"], [/(?<!\p{L})expliqu\p{L}+/iu, "Explications"], [/(?<!\p{L})spieg\p{L}+/iu, "Spiegazioni"],
];

/** What a question asks for, in the language it was asked in. */
const ANSWERS: Readonly<Record<string, string>> = { English: "Answers", German: "Antworten", French: "Réponses", Italian: "Risposte", Spanish: "Respuestas" };

/** The person's last request before a remark. */
function requestBefore(rows: readonly WayRow[], at: number): string {
	return rows.slice(0, at).reverse().find((row) => row.who === "person" && byHand(row.typed ?? "") && wordsOf(row.typed!).length > 3 && !LEADS_IN.test(row.typed!) && !OF_THIS.test(row.typed!))?.typed ?? "";
}

/** The kind of thing a remark is on: what the request before it asked for. */
const askedFor = (request: string) => REQUESTS.find(([asks]) => asks.test(request))?.[1] ?? "";
/** Where that request was a plain question, the remark is on answers. */
const answersTo = (request: string, words: string) => (ASKS.test(request) && !POLITE.test(request) ? ANSWERS[writtenLanguage([request, words]) ?? ""] ?? "" : "");

/** What a wish that doesn't name it is about ("Summaries of costs"), in a few words the person typed or a plain kind of thing. */
function aboutOf(about: string | undefined, rows: readonly WayRow[]): string {
	const text = (about ?? "").replace(/\s+/g, " ").replace(/[\s.:,;]+$/, "").trim();
	const words = wordsOf(text);
	if (words.length === 0 || words.length > 5 || text.length > 48 || /[^\p{L}\p{N} '’&-]/u.test(text) || oneOf(NO).test(text)) return "";
	const typed = new Set(rows.flatMap((row) => (row.who === "person" && byHand(row.typed ?? "") ? wordsOf(row.typed!).map(stemOf) : [])));
	return words.every((word) => typed.has(stemOf(word)) || GRAMMAR.has(word) || KINDS.test(word)) ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : "";
}

// --- the judge -------------------------------------------------------------------------

/** Why a wish was not kept as a way of working. */
export type WayRefusal = "not-theirs" | "once" | "other" | "unasked" | "widens" | "long";

export interface WaysJudging {
	/** The ways the room has, by id, with their words. */
	ways: ReadonlyMap<string, string>;
	/** The person's earlier short messages that ask for the same. */
	askedBefore?: readonly string[];
	/** How each way the reply touches reads now (way-now.ts), by its id. One that has no answer here got none that is clear. */
	now?: ReadonlyMap<string, WayNow>;
	/** Which answers code can't tell to be right were found right or wrong (way-now.ts wayRightPrompt), and where one not asked about yet goes. */
	right?: ReadonlyMap<string, WayRight>;
	doubted?: (way: DoubtedWay) => void;
	/** Whether a text says what no note may hold unasked (sensitive-notes.ts). */
	isPrivate?: (text: string) => boolean;
}

/** Said of a way that ends: "you don't need to number the steps any more". */
const ENDS = oneOf(String.raw`(?:don['’]?t|do not|no) (?:need|have) to|no longer|not? \p{L}+ any ?more|any ?more|no need|stop|forget|drop|remove|delete|scrap|undo|cancel|ignore|never ?mind|instead|again|after all|(?:brauchst|musst) (?:du )?(?:\p{L}+ ){0,4}nicht|nicht mehr|vergiss|lösch\w*|streich\w*|doch|wieder|statt\w*|ya no|olvida|borra|quita|en vez|ne (?:\p{L}+ )?plus|plus besoin|oublie|supprime|enlève|non (?:\p{L}+ )?più|dimentica|togli|elimina|invece`);
const shares = (a: string, b: string) => { const one = stemsOf(a); return [...stemsOf(b)].filter((stem) => one.has(stem)).length; };
/** "Fresh mushrooms: only the slimy ones are banned" leaves less of "No mushrooms." standing: all it was about is in it. */
const LIMITS = oneOf(String.raw`only|nur|solo|sólo|sauf|seulement|excepto|tranne|soltanto|alleen`);
const narrows = (words: string, text: string, way: string): boolean => LIMITS.test(words) && FORBIDS.test(way) && !asksForCare(way) && stemsOf(way).size > 0 && shares(way, text) === stemsOf(way).size;
/** Whether a wish speaks of the way it would change. One that asks for care ends only on words about the asking itself. */
const speaksOf = (words: string, way: string) => shares(words, way) > 0 && (!asksForCare(way) || new RegExp(String.raw`(?<!\p{L})(?:${ASKING}|show\w*|see|wait\w*|zeig\w*|warte\w*|enseñ\w*|muestr\w*|montr\w*|mostr\w*)(?!\p{L})`, "iu").test(words));

/** The sentences of the messages a note names, where the model quoted none: those that speak of the note, most of it first. */
function pointedAt(op: WayOp, about: string, rows: readonly WayRow[]): string[] {
	const note = stemsOf(about);
	const shared = (text: string) => [...stemsOf(text)].filter((stem) => note.has(stem)).length;
	return rows.filter((row) => row.who === "person" && op.sources.includes(row.ref))
		.flatMap((row) => sentencesOf(row.typed ?? "").map(({ from, to }) => row.typed!.slice(from, to).trim()))
		.filter((sentence) => shared(sentence) > 0).sort((a, b) => shared(b) - shared(a));
}

/** Said as how it is: "The payment term is 14 days from January." */
const STATES = oneOf(String.raw`is|are|now|from \p{L}+|ist|sind|jetzt|neu|ab \p{L}+|es|son|ahora|est|sont|maintenant|è|sono|adesso|são|agora|zijn|nu`);
/** Whether a sentence gives a way's figure anew: an order for one answer ("make it 200 words") gives none. */
const givesItAnew = (words: string, way: string): boolean =>
	way !== "" && figuresIn(way).length > 0 && figuresIn(words).length > 0 && !sameFigures(words, way) && STATES.test(words) && speaksOf(words, way) && !THIS_ONE.test(words) && !FOR_ONCE.test(words) && !WORK.test(words) && !ORDERED.test(words);

function judged(op: WayOp, old: string, rows: readonly WayRow[], earlier: readonly string[]): { asked: Asked; text: string } | WayRefusal {
	// "When summarising costs, give …" says it too, and so does "Keep explanations short", for a second ask, by the kind of thing it names.
	const named = [op.about ?? "", /^[^,:]+(?=[,:]\s)/.exec(op.text ?? "")?.[0] ?? "", KINDS.exec(op.text ?? "")?.[0] ?? ""];
	if (op.quote || !op.sources.length) return judgedBy(op.quote ?? "", named, rows, earlier, old);
	const each = pointedAt(op, `${old} ${op.text ?? ""}`, rows).slice(0, 8).map((sentence) => judgedBy(sentence, named, rows, earlier, old));
	return each.find((one) => typeof one === "object") ?? each[0] ?? "not-theirs";
}

function judgedBy(quote: string, named: readonly string[], rows: readonly WayRow[], earlier: readonly string[], old = ""): { asked: Asked; text: string } | WayRefusal {
	const asked = askedIn(quote, rows);
	if (!asked) return "not-theirs";
	const { words } = asked;
	const once = onlyThisOnce(words) && (FOR_ONCE.test(words) || onlyThisOnce(asked.quoted)) && !ruleBefore(words, asked.row.typed ?? "") && !givesItAnew(words, old);
	const before = [...earlier, ...rows.slice(0, asked.at).flatMap((row) => (row.who === "person" && (row.typed ?? "").length <= ASK_CHARS && byHand(row.typed ?? "") ? [row.typed!] : []))];
	const again = once && !FOR_ONCE.test(words) && !ofOneJob(words, asked.row.typed ?? "") && before.some((one) => asksAgain(words, one));
	if (once && !again) return "once";
	if (skipsAsking(words)) return "unasked";
	if (widens(words)) return "widens";
	// A name that says the wish again ("Too long", "Keep answers short") names nothing.
	const [own, clause, kind] = named.map((one) => aboutOf(one, rows)).map((one) => (again && [...stemsOf(one)].some((stem) => stemsOf(words).has(stem)) ? "" : one));
	const request = again ? requestBefore(rows, asked.at) : "";
	// "Not like that, do it this way: the total first" is said of the answer just given, so of what was asked for there.
	const about = again ? own || askedFor(request) || clause || kind || answersTo(request, words) : THIS_WAY.test(words) ? own || clause || (LEADS_IN.test(words) ? askedFor(requestBefore(rows, asked.at)) : "") : "";
	// "Always like this!" leaves nothing to follow, and neither "do it this way: total first" nor "shorter again" says with what.
	if (stemsOf(words.replace(new RegExp(`${THIS_WAY.source}|${YES.source}`, "giu"), " ")).size === 0 || ((THIS_WAY.test(words) || again) && !about)) return "other";
	const text = about ? wayOf(about, words) : wayText(words);
	return text.length > WAY_CHARS ? "long" : { asked, text: withItsForm(text, asked, rows) };
}

/** An ordinary note that would keep the person's "don't ask me" as a fact: each act is asked about all the same. */
const unasked = (op: WayOp, rows: readonly WayRow[]) => (op.op === "add" || op.op === "change") && skipsAsking(op.text ?? "") && rows.some((row) => row.who === "person" && op.sources.includes(row.ref) && sentencesOf(row.typed ?? "").some(({ from, to }) => skipsAsking(row.typed!.slice(from, to))));

/** How a text is written: its tone, length and layout. */
const STYLE_WORDS = String.raw`tone|wording|the words?|(?<!pass[- ])phrase|short(?:er)?|brief(?:er)?|concise|long(?:er)?|formal\w*|informal\w*|friendl\w*|warm\w*|polite\w*|casual\w*|bullets?|tables?|headings?|emojis?|sentences?|paragraphs?|kurz\w*|kürzer\w*|länger|ton|förmlich\w*|freundlich\w*|wort|wörter|sätze|tabelle\w*|corto|cort[ao]s|breves?|concis[oae]s?|frases?|tono|formal|palabra|tabla|courte?s?|bref|brèves?|phrases|ton|mot|tableau|parola|frasi|tabella`;
/** An order on how to write: what a remark about one answer turns into under another topic. */
const STYLED_NOTE = new RegExp(String.raw`(?:^|[,:]\s+)(?:always |never |do not |don['’]t |immer |nie )?(?:use|keep|write|answer|reply|avoid|leave out|make|give|prefer\w*|wants?|likes?|be|verwende\w*|schreib\w*|halte\w*|vermeide\w*|bevorzugt|möchte|usar?|escrib\w*|evitar?|prefiere|quiere|utiliser?|écri\w*|éviter?|préfère|veut|usare?|scriv\w*|evitare?|preferisce|vuole)(?!\p{L})[^]*(?<!\p{L})(?:${STYLE_WORDS})(?!\p{L})`, "iu");

/** Asks for a piece of work: "Write a plan for the trip", "Schreib mir einen Brief". "Make it shorter" is on the work that is there. */
const WORK = new RegExp(String.raw`^\W*(?:(?:please|bitte|now|jetzt|ok|okay|and|und|then|(?:can|could|would|will) you|kannst du|por favor|s['’]il te plaît|per favore)\W+)*(?:write|make|create|prepare|draft|build|plan|find|look up|research|collect|start|do|give|put together|schreib\w*|mach\w*|erstell\w*|bereite|plane?|such\w*|sammle|stell\w*|gib|escríb\w*|escribe|haz\w*|crea\w*|prepar\w*|busca\w*|écri\w*|fais|crée\w*|cherche\w*|scriv\w*|fai|fammi|cerca\w*) (?:(?:me|us|mir|uns|now|jetzt) )?(?:an?|the|another|one|two|three|new|ein\w*|den|die|das|noch|un|una|une|el|la|le|les|los|il|lo|gli|otr[oa]|nuov\w*)(?!\p{L})`, "iu");
const STYLE = oneOf(STYLE_WORDS);

/** An order with the text it is for: 'Make this friendlier: "We are closed."' */
const HAS_ITS_TEXT = /:\s*["“„«][^]+["”“»]\W*$/u;
const figuresIn = (text: string): readonly string[] => text.match(/\d+(?:[.,'’]\d+)*/g) ?? [];
/** Asked with other figures it is another piece of work: "Split 154 francs between five people." */
const sameFigures = (words: string, one: string) => figuresIn(words).every((figure) => figuresIn(one).includes(figure));
/** Part of what the person asked of one piece of work ("…as a job, no websites"): asked for with the next piece too, it is still no rule. */
const ofOneJob = (words: string, message: string) => HAS_ITS_TEXT.test(words) || !STYLE.test(words) && sentencesOf(message).some(({ from, to }) => WORK.test(message.slice(from, to)));

/** "Never more than 3 ideas. And grams not cups.": the standing order that such a few words more carry on. */
function ruleBefore(words: string, message: string): string | undefined {
	if (!/^\W*(?:and|und|y|et|e)\s/iu.test(words) || wordsOf(words).length > 7 || THIS_ONE.test(words) || FOR_ONCE.test(words) || ASKS.test(words) || ORDERED.test(words)) return undefined;
	const sentences = sentencesOf(message).map(({ from, to }) => message.slice(from, to).trim());
	const before = sentences.slice(0, Math.max(0, sentences.indexOf(words.trim()))).reverse().find((sentence) => !/^\W*(?:and|und|y|et|e)\s/iu.test(sentence));
	return before && !onlyThisOnce(before) && !ASKS.test(before) ? before : undefined;
}

/** A sentence that tells the room to do something now. */
const ORDERED = new RegExp(String.raw`${WORK.source}|^\W*(?:(?:and|und|then|please|bitte)\W+)*(?:save|store|put|keep|use|make|write|add|speicher\w*|leg|nimm|nutz\w*|guárda\w*|guarda|pon|usa|enregistre\w*|mets|utilise|salva\w*|metti) (?:it|this|that|them|these|es|das|sie|lo|la|le|ça)(?!\p{L})`, "iu");

/** A note that says by what means the room does such work: "Trip plans are written as background jobs, without opening websites." */
const MEANS_NOTE = new RegExp(String.raw`(?<!\p{L})(?:background (?:jobs?|tasks?)|(?:jobs?|tasks?) in the background|(?:without|no|not?) (?:(?:opening|using|visiting|searching|reading|looking at) )?(?:any |the )?(?:websites|web(?!\p{L})|internet search\w*)|hintergrund(?:aufträge?|jobs?|aufgaben?)|(?:auftr[aä]ge?|jobs?|aufgaben?) im hintergrund|(?:ohne|keine) (?:webs(?:ites|eiten)|internetseiten)|en segundo plano|sin (?:abrir |usar )?(?:sitios|páginas) web|en arrière-plan|sans (?:ouvrir |utiliser )?(?:de )?sites|in background|in secondo piano|senza (?:aprire |usare )?siti)(?!\p{L})`, "iu");
/** One that says how such work is done, which a fact can say too: "The windows are done by Weber." */
const DONE_NOTE = new RegExp(String.raw`(?<!\p{L})(?:are|should be) (?:always )?(?:written|made|created|drafted|prepared|saved|formatted|delivered|done)(?!\p{L})|(?<!\p{L})werden(?!\p{L})[^.\n]*(?<!\p{L})(?:geschrieben|erstellt|gemacht|gespeichert|vorbereitet)(?!\p{L})|(?<!\p{L})se (?:escriben|hacen|crean|guardan|preparan|font|rédigent)(?!\p{L})|(?<!\p{L})(?:sont (?:rédigés|écrits|faits|créés|enregistrés)|(?:vengono|sono) (?:scritti|fatti|creati|salvati)|si (?:scrivono|fanno|creano|salvano))(?!\p{L})`, "iu");

/** One that gives the order once more as if it held: "Write a day-by-day Porto trip plan as a background job". An open item may. */
const ORDER_NOTE = /^\W*(?:(?:always|please|immer|bitte|siempre|toujours|sempre)\W+)*(?:write|make|create|prepare|draft|build|put together|schreib(?:e|en)?|mach(?:e|en)?|erstell(?:e|en)?|escrib\w*|haz|hacer|crear?|prepar\w*|écri\w*|fais|faire|créer?|scriv\w*|fai|fare)(?!\p{L})/iu;
const ordersOnce = (op: WayOp) => op.topic !== MEMORY_ACTIVE_ITEMS_TOPIC && ORDER_NOTE.test(op.text ?? "");

/** Such a note where the person only asked for pieces of work, however often: nothing in their words speaks of the next one. */
function madeOfJobs(op: WayOp, rows: readonly WayRow[]): boolean {
	const orders = op.op === "add" && ordersOnce(op);
	const means = orders || MEANS_NOTE.test(op.text ?? "");
	if ((op.op !== "add" && op.op !== "change") || (!means && !DONE_NOTE.test(op.text ?? ""))) return false;
	const cited = rows.filter((row) => op.sources.includes(row.ref));
	const said = pointedAt(op, op.text ?? "", rows);
	// "Escribe una novela" may tell of the person: only where the order itself is what the note says most of is it that order.
	return said.length > 0 && (!orders || (WORK.test(said[0]!) && shares(said[0]!, op.text!) >= 2)) && !cited.some((row) => row.who === "read") && cited.some((row) => row.who === "person" && ofOneJob("", row.typed ?? "")) && said.every((sentence) => (onlyThisOnce(sentence) || (orders && ORDERED.test(sentence) && !STANDING.test(sentence))) && (means || ORDERED.test(sentence)));
}

/**
 * What such a note holds of the person's facts, in their own sentence, where no other note of the reply gives it:
 * "Porto trip: We go from 9 to 11 April 2027." must not go with the order it was told beside.
 */
function toldBeside<T extends WayOp>(op: T, rows: readonly WayRow[], others: readonly WayOp[]): T | undefined {
	const figures = (text: string) => wordsOf(text).filter((word) => /\d/.test(word));
	const held = new Set(others.flatMap((other) => figures(other.text ?? "")));
	const open = figures(op.text ?? "").filter((figure) => !held.has(figure));
	if (op.op !== "add" || open.length === 0) return undefined;
	const fact = pointedAt(op, op.text ?? "", rows).find((sentence) => sentence.length <= WAY_CHARS && !ASKS.test(sentence) && !WORK.test(sentence) && !ORDERED.test(sentence) && open.some((figure) => figures(sentence).includes(figure)));
	return fact ? { ...op, text: wayText(/\p{L}/u.test(op.topic ?? "") && !oneOf("general|allgemein").test(op.topic!) ? `${op.topic}: ${fact}` : fact) } : undefined;
}

/**
 * Whether nobody gave how a note says things are to be written. "One sentence." under two questions became "Prefers short
 * answers" hours later, with a message on the news named as its source, so what it names has to speak of it: the person's
 * words, for more than one answer, a text that was read, or the room's own answer where they said yes to it.
 */
function unsaidStyle(note: string, cited: readonly WayRow[], rows: readonly WayRow[], earlier: readonly string[]): boolean {
	const speaks = (text: string) => STYLE.test(text) || shares(text, note) > 0;
	const lasts = (row: WayRow) => sentencesOf(row.typed ?? "").map(({ from, to }) => row.typed!.slice(from, to).trim()).some((sentence) => speaks(sentence) && (!onlyThisOnce(sentence) || earlier.some((one) => asksAgain(sentence, one))));
	const agreed = (row: WayRow) => { const next = rows.slice(rows.indexOf(row) + 1).find((each) => each.who === "person"); return next !== undefined && new RegExp(String.raw`^\W*(?:${YES.source}|ok(?:ay)?|ja|sure|please do|do that)`, "iu").test(next.typed ?? ""); };
	return cited.some((row) => row.who !== "summary") && !rows.some((row) => row.who === "person" && lasts(row)) && !cited.some((row) => (row.who === "summary" || row.who === "read" || (row.who === "assistant" && agreed(row))) && speaks(row.text ?? ""));
}

/** Such a note where all that the messages it names say of it is about one answer, or where they say nothing of it. */
function madeOfOneRemark(op: WayOp, rows: readonly WayRow[], earlier: readonly string[]): boolean {
	if (op.op !== "add" || !STYLED_NOTE.test(op.text ?? "")) return false;
	const cited = rows.filter((row) => op.sources.includes(row.ref));
	if (unsaidStyle(op.text!, cited, rows, earlier)) return true;
	const said = pointedAt(op, op.text ?? "", rows);
	return cited.length > 0 && !cited.some((row) => row.who === "read") && said.length > 0 && said.every((sentence) => onlyThisOnce(sentence) && !earlier.some((one) => asksAgain(sentence, one)));
}

/** What the person typed that an op on a way rests on, where it may change that way: their own words, for more than this once, and never "stop asking me". */
function saidOnWay(op: WayOp, way: string, rows: readonly WayRow[]): Asked | undefined {
	const quotes = op.quote || !op.sources.length ? [op.quote ?? ""] : pointedAt(op, `${way} ${op.text ?? ""}`, rows).slice(0, 8);
	// "Translate this: “flyers can be two pages now”" speaks of the rule only in the words it hands over.
	const besidesQuotes = (words: string) => { const own = words.replace(QUOTED, " … "); return own === words || isOnRule(own, way, GRAMMAR); };
	return quotes.map((quote) => askedIn(quote, rows, true)).find((asked) => asked && besidesQuotes(asked.words) && !passedThrough(asked, rows) && !FOR_ONCE.test(asked.words) && !skipsAsking(asked.words) && (!asksForCare(way) || (speaksOf(asked.words, way) && !widens(asked.words))));
}

/** A new way that may be an old one said anew: two words or more of it are the same. */
const oldOneOf = (op: WayOp, rows: readonly WayRow[], ways: ReadonlyMap<string, string>): [string, string] | undefined =>
	op.op === "add" && isWaysTopic(op.topic ?? "") ? [...ways].find(([, way]) => { const asked = saidOnWay(op, way, rows); return asked && shares(asked.words, way) >= 2; }) : undefined;

/** The ways a reply would change or end, each with the message that speaks of it: what the AI is asked about once more. */
export function waysTouched(ops: readonly WayOp[], rows: readonly WayRow[], ways: ReadonlyMap<string, string>): TouchedWay[] {
	const touched = new Map<string, TouchedWay>();
	for (const op of ops) {
		const [id, way] = op.op === "change" || op.op === "remove" ? [op.id ?? "", ways.get(op.id ?? "")] : oldOneOf(op, rows, ways) ?? ["", undefined];
		const asked = way === undefined || touched.has(id) ? undefined : saidOnWay(op, way, rows);
		if (asked) touched.set(id, { id, way: way!, message: ownMessage(asked.row) || asked.words });
	}
	return [...touched.values()];
}

/** "My father is ill, so leave the jokes out": the part on the rule alone where the rest is nothing a note may hold unasked. The whole note would go for it, and the rule stay. */
function besidesPrivate(words: string, way: string, isPrivate: (text: string) => boolean): string {
	if (!isPrivate(words)) return words;
	const part = words.split(/[,;:]\s+|\s+[–—-]\s+/).reverse().find((each) => isOnRule(each, way, GRAMMAR) && !isPrivate(each));
	return part?.replace(new RegExp(`^${SO.source}\\s+`, "iu"), "") ?? words;
}

/** Said to the room, and that something is as it was before: "du kannst wieder normal antworten". */
const TO_YOU = oneOf(String.raw`you|your|feel free|du|dir|dich|dein\p{L}*|kannst|darfst|tú|tu|te|puedes|vous|votre|vos|peux|pouvez|ti|puoi|potete`);
const AS_BEFORE = oneOf(String.raw`normal\p{L}*|as (?:usual|before)|like before|wie (?:immer|früher|vorher|sonst)|como (?:antes|siempre)|comme (?:avant|d['’]habitude)|come prima|de nuevo|otra vez|à nouveau|di nuovo`);
const asBefore = (words: string) => TO_YOU.test(words) && (ENDS.test(words) || AS_BEFORE.test(words));

/**
 * The ways the person may have taken back in passing, where the reply names none of them: "The desks come on Friday, and
 * the jokes at the end can go." The AI that takes the notes wrote down the desks and passed over the rest, so the room
 * went on telling jokes in every chat. Each is asked about once more, beside those the reply touched. Never one that has
 * the room ask first: that ends only where the reply itself says so.
 */
export function waysPassedOver(rows: readonly WayRow[], ways: ReadonlyMap<string, string>, touched: readonly TouchedWay[]): PassedOverWay[] {
	const known = new Set(touched.map((each) => each.id));
	return [...ways].flatMap(([id, way]): PassedOverWay[] => {
		if (known.has(id) || asksForCare(way)) return [];
		// The newest sentence on it counts.
		for (const row of [...rows].reverse()) {
			const typed = row.who === "person" ? ownWords((row.typed ?? "").normalize("NFKC")) : "";
			for (const { from, to } of sentencesOf(typed).reverse()) {
				const quote = typed.slice(from, to).trim();
				const named = isOnRule(quote, way, GRAMMAR);
				if (way.includes(wayText(quote))) return [];
				if ((named || asBefore(quote)) && mayBeOwn(quote, (words) => isOnRule(words, way, GRAMMAR) || (!named && asBefore(words))) && saidOnWay({ op: "change", id, quote, sources: [row.ref] }, way, rows)) return [{ id, way, message: ownMessage(row) || quote, quote, ref: row.ref, named }];
			}
		}
		return [];
	});
}
export interface PassedOverWay extends TouchedWay { quote: string; ref: string; /** The sentence has a word of the rule. */ named: boolean }

/**
 * What the reply should have said of them. One answer alone takes nothing out: it is asked whether that is right
 * (readsNow). An answer that only adds to a rule is none here, and a sentence with no word of any rule counts where it is
 * on one rule alone.
 */
export function passedOverOps(all: readonly PassedOverWay[], now: ReadonlyMap<string, WayNow>): LearnOp[] {
	const over = all.filter((each) => takesAway(now.get(each.id), each.way, GRAMMAR));
	return over.filter((each) => each.named || over.filter((other) => other.quote === each.quote).length === 1).map((each) => ({ op: "change", id: each.id, text: "", quote: each.quote, sources: [each.ref], personal: false }));
}

/** What the person wrote themselves in each of their messages, for a look at all the rules; nothing where they only ask or pass a text on. */
export function toldOfThemselves(rows: readonly WayRow[]): string[] {
	return rows.flatMap((row, at) => {
		const message = row.who === "person" && !handedByTurn(rows, at, sentencesOf) ? ownMessage(row) : "";
		return sentencesOf(message).some(({ from, to }) => { const sentence = message.slice(from, to).trim(); return wordsOf(sentence).length >= 3 && !/\?\W*$/u.test(sentence); }) ? [message] : [];
	});
}

/** The rules a look at all they told may change: those the first look didn't settle. One that has the room ask first never goes by what they only told. */
export const waysUnsettled = (ways: ReadonlyMap<string, string>, now: ReadonlyMap<string, WayNow>): Map<string, string> =>
	new Map([...ways].filter(([id, way]) => !asksForCare(way) && (now.get(id) ?? "same") === "same"));

/** The same with the message each rests on, for the second look: without a yes there nothing changes. Only what they typed themselves counts, and the wording is held to what any other is. */
export function outgrownDoubts(outgrown: ReadonlyMap<string, OutgrownWay>, rows: readonly WayRow[], ways: ReadonlyMap<string, string>, isPrivate: (text: string) => boolean = () => false): Array<DoubtedWay & { ref: string }> {
	const own = rows.map((row, at) => (row.who === "person" && !handedByTurn(rows, at, sentencesOf) ? ownMessage(row) : ""));
	const person = (some: readonly WayRow[]) => some.find((row) => row.who === "person")?.typed;
	return [...outgrown].flatMap(([id, { now, because }]) => {
		const way = ways.get(id)!, words = ` ${wordsOf(because).join(" ")} `;
		const at = own.map((message) => message !== "" && wordsOf(because).length >= 2 && ` ${wordsOf(message).join(" ")} `.includes(words)).lastIndexOf(true);
		if (at < 0) return [];
		const reads = now === "ended" || asksNothing(now.now, way, GRAMMAR) ? "ended" as const : { now: wayText(now.now, true) };
		if (reads !== "ended" && (reads.now === wayText(way, true) || !mayStandFor(reads.now, way, own[at]!) || (isPrivate(reads.now) && !isPrivate(way)))) return [];
		return [{ id, way, message: own[at]!, now: reads, words: because, whole: rows[at]!.typed ?? own[at]!, before: person(rows.slice(0, at).reverse()), next: person(rows.slice(at + 1)), told: true as const, ref: rows[at]!.ref }];
	});
}

/** What becomes of those the second look found right. */
export const outgrownOps = (doubts: ReadonlyArray<DoubtedWay & { ref: string }>, right: ReadonlyMap<string, WayRight>): LearnOp[] =>
	doubts.filter(({ id }) => right.get(id) === true).map(({ id, now, ref }) => (now === "ended" ? { op: "remove", id, sources: [ref] } : { op: "change", id, text: now.now, sources: [ref], personal: false, lasting: true, way: true }));

/** The reply's ops without what it says of the same rules, and without a second rule from the words that gave one its new wording. */
export const withoutOutgrown = (ops: readonly LearnOp[], over: readonly LearnOp[], doubts: ReadonlyArray<DoubtedWay & { ref: string }>): LearnOp[] => {
	const changed = doubts.filter(({ id }) => over.some((each) => each.op === "change" && each.id === id));
	return ops.filter((op) => (op.op === "add"
		? !(isWaysTopic(op.topic) && changed.some(({ words = "", now }) => now !== "ended" && op.sources.length > 0 && (stemsWithin(op.quote ?? op.text, words) || stemsWithin(op.text, now.now))))
		: !("id" in op) || !over.some((each) => "id" in each && each.id === op.id)));
};
const stemsWithin = (text: string, words: string) => { const there = stemsOf(words), own = [...stemsOf(text)]; return own.length > 0 && own.every((stem) => there.has(stem)); };

/** Whoever says so: one line, no address, nothing that would have the room stop asking, no figure nobody gave. */
const mayStandFor = (text: string, way: string, message: string): boolean => /\p{L}/u.test(text) && text.length <= WAY_CHARS && !/[\n<>]|https?:/u.test(text) && addressesIn(text).every((address) => way.includes(address)) && !skipsAsking(text) && (!widens(text) || widens(way)) && (!asksForCare(way) || asksForCare(text)) && figuresIn(text).every((figure) => [...figuresIn(way), ...figuresIn(message)].includes(figure));

/** "www.example.com", "anna@example.org": no wording of an AI puts one into a rule. */
const addressesIn = (text: string): readonly string[] => text.match(/\S+@\S+|www\.\S+|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|org|net|info|io|ai|app|dev|eu|ch|de|at|fr|es|it|uk|nl|pl|pt|us|co|me|biz|xyz|top|site|online|ru|cn)(?![\p{L}\p{N}])/giu) ?? [];

/**
 * A way as the AI says it reads now, where code finds nothing against it, or a second look finds it right. In doubt the
 * old words stay and the person's new sentence stands after them: a wish lost is worse than one too many. None where
 * nothing is to change.
 */
function readsNow(op: WayOp, way: string, said: Asked, answer: WayNow | undefined, lasts: boolean, removed: boolean, { isPrivate = () => false, right, doubted }: Pick<WaysJudging, "isPrivate" | "right" | "doubted">, id: string, rows: readonly WayRow[]): { text: string } | "ended" | "other" | undefined {
	const message = ownMessage(said.row) || said.words;
	const now = typeof answer === "object" && asksNothing(answer.now, way, GRAMMAR) ? "ended" : answer;
	// The notes' AI often points at one sentence of several: "Bullets for reports only. All else in full sentences". All they said on the rule stands behind it, or the rest contradicts it.
	const wishes = sentencesOf(message).map(({ from, to }) => message.slice(from, to).trim()).filter((sentence) => said.words.includes(wayText(sentence, true)) || (isOnRule(sentence, way, GRAMMAR) && !ASKS.test(sentence) && !FOR_ONCE.test(sentence))).join(" ");
	const beside = wishes.includes(wayText(said.words, true)) && `${wayText(way)} ${wayText(wishes)}`.length <= WAY_CHARS && !widens(wishes) ? wishes : said.words;
	const both = () => { const text = `${wayText(way)} ${wayText(besidesPrivate(beside, way, isPrivate))}`; return text.length <= WAY_CHARS && !widens(said.words) ? { text } : undefined; };
	const mayStand = (text: string) => mayStandFor(text, way, message);
	const person = (some: readonly WayRow[]) => some.find((row) => row.who === "person")?.typed;
	const isRight = (reads: DoubtedWay["now"]) => { if (right?.get(id) === undefined) doubted?.({ id, way, message, now: reads, words: beside, whole: said.row.typed ?? said.words, before: person(rows.slice(0, said.at).reverse()), next: person(rows.slice(said.at + 1)) }); return right?.get(id); };
	// Whose words they are is asked where the notes passed over them, and where a text, a question or somebody else's word is near. There the rule stays as it is without an answer.
	const near = mayPassThrough(rows, said.at), whose = op.text === "" || near;
	// Unless it says "from now on", or nothing but the rule is spoken of: "Mails can be up to ten sentences" names texts because the rule does. A wish lost is worse than both sentences.
	const unanswered = near && !FROM_NOW.test(said.words) && (mayPassThrough(rows, said.at, way) || sentencesOf(said.row.typed ?? "").some(({ from, to }) => !isOnRule((said.row.typed ?? "").slice(from, to), way, GRAMMAR)));
	const mayBe = (words: string, wrote?: string) => {
		const text = wayText(words, true);
		return mayStand(text) && mayReadSo(text, way, message, wrote, GRAMMAR) ? { text } : undefined;
	};
	// Where the words on the rule stand in a text that is only passed through, the sentence beside it says nothing of the rule.
	const onIt = (text: string | undefined) => isOnRule(text ?? "", way, GRAMMAR);
	if (!onIt(said.words) && !asBefore(said.words) && !onIt(message) && rows.some((row) => row.who === "person" && onIt(row.typed))) return "other";
	if (right?.get(id) === "other") return "other";
	// No clear answer: the wording that came with the notes, if nothing of the rule is missing in it.
	if (now === undefined) {
		const found = near && op.op === "change" ? isRight({ now: wayText(op.text ?? "", true) || wayText(said.words) }) : true;
		if (found === undefined && unanswered) return "other";
		return op.op === "change" && lasts && speaksOf(said.words, way) ? (found ? mayBe(op.text ?? "") : undefined) ?? both() : undefined;
	}
	if (now === "same" || wayText(now === "ended" ? "" : now.now, true) === wayText(way, true)) return undefined;
	if (now === "ended") {
		// Two answers have to say so, and of a rule of two halves both have to be spoken of, or neither by itself.
		const sure = !whose && removed && op.op !== "add" && !hasHalves(way, GRAMMAR) && isOnRule(said.words, way, GRAMMAR);
		const found = sure ? true : isRight("ended");
		if (found === undefined && unanswered) return "other";
		if (found === false || (whose && !found)) return both();
		if (found && op.op !== "add" && (!asksForCare(way) || sure)) return "ended";
		if (!removed || onlyOnAPart(message, way, GRAMMAR)) return both();
		if (op.op === "add") return { text: wayText(said.words) };
		// "You can write as long as you like again" ends "Never more than five sentences" and has no word of it: it stands beside the rule then.
		return isOnRule(said.words, way, GRAMMAR) ? "ended" : asBefore(said.words) ? both() : undefined;
	}
	const text = wayText(now.now, true);
	const told = mayBe(now.now, op.text || undefined);
	const found = whose || (told ? losesAHalf(text, way, GRAMMAR) : mayStand(text)) ? isRight({ now: text }) : told !== undefined;
	if (found === undefined && unanswered) return "other";
	if (told && found !== false && (found || !whose)) return told;
	return told ? both() : (mayStand(text) && found ? { text } : both());
}

/**
 * A reply's ops with each one on a way of working judged. A way takes the person's own sentence for its text and is marked
 * `way`. One the person didn't ask for, asked for this once, or that would have the room stop asking goes; one that can't be a way for another reason is kept as
 * an ordinary note where it is new, in the model's words, with where it came from told as any note's is.
 */
export function waysJudged<T extends WayOp>(ops: readonly T[], rows: readonly WayRow[], { ways, askedBefore: earlier = [], now, isPrivate, right, doubted }: WaysJudging, elsewhere = "General"): Array<T & { way?: true }> {
	let room = WAYS_MOST - ways.size;
	const goes = (id: string) => ops.some((op) => op.op === "remove" && op.id === id);
	const replaced = new Set<string>();
	/** The sentences an old way reads otherwise for: a new way of the same words beside it would say it twice. */
	const heeded = new Set<string>();
	const jobs = new Set(ops.filter((op) => (op.op === "add" ? !isWaysTopic(op.topic ?? "") : !ways.has(op.id ?? "")) && madeOfJobs(op, rows)));
	const facts: T[] = ops.filter((op) => !jobs.has(op));
	const kept = ops.flatMap((op): Array<T & { way?: true }> => {
		const { quote: _quote, about: _about, ...rest } = op;
		const plain = rest as unknown as T;
		const old = op.op === "add" ? undefined : ways.get(op.id ?? "");
		if (jobs.has(op)) {
			const fact = unasked(op, rows) ? undefined : toldBeside(plain, rows, facts);
			if (fact) facts.push(fact);
			return fact ? [fact] : [];
		}
		if (op.op === "add" ? !isWaysTopic(op.topic ?? "") : old === undefined) return unasked(op, rows) || madeOfOneRemark(op, rows, earlier) ? [] : [withoutLeadIn(plain)];
		// Said once more by the AI with only this way and the person's message in view: its word goes, as far as code can check it.
		const [touched, stood] = old !== undefined ? [op.id!, old] : oldOneOf(op, rows, ways) ?? ["", undefined];
		const verdict = judged(op, old ?? "", rows, earlier);
		if (op.op === "add" && typeof verdict === "object" && [...heeded].some((text) => text.includes(wayText(verdict.asked.words, true)))) return [];
		const said = stood === undefined || !now || replaced.has(touched) ? undefined : saidOnWay(op, stood, rows);
		const reads = said && readsNow(op, stood!, said, now!.get(touched), typeof verdict === "object", goes(touched), { isPrivate, right, doubted }, touched, rows);
		if (reads === "other") return [];
		if (said && reads) {
			replaced.add(touched);
			if (reads !== "ended") heeded.add(said.words).add(reads.text);
			const on = { personal: false, id: touched, sources: [said.row.ref] };
			return [(reads === "ended" ? { ...on, op: "remove" } : { ...on, op: "change", text: reads.text, lasting: true, way: true as const }) as unknown as T & { way?: true }];
		}
		// From here on the rule stays, with a clear answer or without one; what else they wish stands beside it.
		const stays = said !== undefined;
		if (stays && (op.op === "remove" || (now!.has(touched) && typeof verdict === "object" && [...stemsOf(verdict.asked.words)].filter((stem) => !stemsOf(stood!).has(stem)).length < 2 && sameFigures(verdict.asked.words, stood!)))) return [];
		// With no subject to be found, a note that only says the remark again would tell the room nothing.
		const remark = stemsOf(op.quote ?? pointedAt(op, op.text ?? "", rows).join(" "));
		if (verdict === "other" && [...stemsOf(op.text ?? "")].every((stem) => remark.has(stem))) return [];
		if (typeof verdict === "string") return op.op !== "add" || verdict === "not-theirs" || verdict === "once" || verdict === "unasked" ? [] : [{ ...withoutLeadIn(plain), topic: elsewhere }];
		const { asked, text } = verdict;
		// No rule that stands is changed or ended by words of a text that is only passed through.
		const theirs = !passedThrough(asked, rows);
		if (op.op !== "add" && !theirs) return [];
		// It rests on the message that asks for it, whatever else the reply named beside it.
		const sources = [asked.row.ref];
		if (op.op === "remove") return speaksOf(asked.words, old!) && ENDS.test(asked.words) ? [{ ...plain, sources }] : [];
		// "Yes only the slimy ones are banned" doesn't name what the model changed: the ban's own words do.
		if (op.op === "change" && !stays && !speaksOf(asked.words, old!) && narrows(asked.words, `${old} ${text}`, old!)) {
			const both = narrows(asked.words, text, old!) ? text : wayOf(old!.replace(/^\s*[-*+]\s+|[\s.!]+$/g, ""), asked.words);
			if (both.length <= WAY_CHARS) return [{ ...plain, text: both, sources, lasting: true, way: true as const }];
		}
		if (op.op === "change" && !stays && speaksOf(asked.words, old!)) return [{ ...plain, text, sources, lasting: true, way: true as const }];
		// Words that take a way back stand in its place, not beside it, and so do those the model wrote for one it removes.
		const ended = op.op === "add" && !stays && theirs ? [...ways].find(([id, way]) => !replaced.has(id) && (narrows(asked.words, text, way) || ((ENDS.test(asked.words) || goes(id)) && shares(asked.words, way) >= 2 && speaksOf(asked.words, way)))) : undefined;
		if (ended) replaced.add(ended[0]);
		if (ended) return [{ personal: false, op: "change", id: ended[0], text, sources, lasting: true, way: true as const } as unknown as T & { way: true }];
		// A wish on something else than the way the model would change stands beside it.
		if (room <= 0) return op.op === "add" ? [{ ...plain, topic: elsewhere }] : [];
		room -= 1;
		return [{ ...(op.op === "add" ? plain : { personal: false }), op: "add", topic: WAYS_TOPIC, text, sources, lasting: true, way: true as const } as unknown as T & { way: true }];
	});
	// Of two ops on one way the first that said how it reads now stands.
	return kept.filter((op, at) => !(op.op === "remove" && replaced.has(op.id ?? "") && kept.some((other, n) => n !== at && other.op === "change" && other.id === op.id)));
}

// --- Asked before ------------------------------------------------------------------------

/** A wish on one answer is short; what is longer brings a subject of its own. */
const ASK_CHARS = 160;
const ASKED_BEFORE_MOST = 8;
/** Words many short messages share, whatever they ask for. */
const COMMON_IN_ASKS = new Set("please make this that with what about when where have could would should again just also them they your from one bit answer write give bitte kannst könntest noch einmal nochmal diese dieser dieses mach mache machen eine einen auch aber dass etwas antwort schreib thanks danke good something anything nothing everything etwas alles nichts algo todo nada quelque rien tout qualcosa niente tutto".split(" ").map(stemOf));

/** Whether two short messages ask for the same kind of change, by a word they share: "too long, shorter please" and "make it shorter". */
export function alike(a: string, b: string): boolean {
	const one = stemsOf(a);
	return [...stemsOf(b)].some((stem) => stem.length >= 4 && !COMMON_IN_ASKS.has(stem) && one.has(stem));
}

/** Opens a request for something new, which says nothing of the answer before it: "Recommend me a book for the tram". */
const NEW_REQUEST = /^\W*(?:(?:please|bitte|now|and|und|jetzt|then|also)\W+)*(?:recommend|suggest|explain|tell me|find|look up|show me|empfiehl\p{L}*|erklär\p{L}*|erzähl\p{L}*|such\p{L}*|zeig\p{L}*|recomi[eé]nda\p{L}*|expl[ií]ca\p{L}*|recommande\p{L}*|conseille\p{L}*|explique\p{L}*|consiglia\p{L}*|spiega\p{L}*)(?!\p{L})/iu;
const REMARK_WORDS = 12;
/** "One sentence.", "In zwei Sätzen.": beside a question it is how that one is to be answered, not a remark on the answer before. */
const COUNT = "one|two|three|four|five|six|ten|a few|einem?|zwei|drei|vier|fünf|sechs|zehn|une?|deux|trois|cinq|dix|una?|uno|dos|tres|cinco|diez|due|tre|cinque|dieci";
const MEASURE = new RegExp(String.raw`^\W*(?:(?:in|just|only|at most|max\w*|höchstens|nur|en|solo|sólo) )*(?:\d+|${COUNT}) (?:\p{L}+ )?(?:sentences?|words?|lines?|paragraphs?|bullets?|bullet points?|sätzen?|satz|wörtern?|zeilen?|phrases?|mots?|lignes?|frases?|palabras?|líneas?|frasi|frase|parole|righe)(?:\W+(?:please|bitte|max\w*|only|por favor|s['’]il (?:te|vous) plaît|per favore))*\W*$`, "iu");
const countIn = (text: string) => new RegExp(String.raw`(?<!\p{L})(?:${COUNT})(?!\p{L})`, "iu").exec(MEASURE.test(text) ? text : "")?.[0].toLowerCase();
/** What of a message may be a remark on an answer: its short sentences that ask no question and for nothing new. */
const remarksIn = (typed: string): string[] => sentencesOf(typed).map(({ from, to }) => typed.slice(from, to).trim())
	.filter((sentence, _, all) => !(all.length > 1 && MEASURE.test(sentence)) && wordsOf(sentence).length <= REMARK_WORDS && (!ASKS.test(sentence.replace(TAG, "")) || POLITE.test(sentence)) && !NEW_REQUEST.test(sentence));

/**
 * Whether the person remarks the same on an answer as in an earlier message. A word two messages share is not enough: a book
 * asked for with "short chapters, nothing about business" stood as a rule for every answer, as weeks before one had been
 * asked for with "not a business book".
 */
const asksAgain = (words: string, earlier: string): boolean => remarksIn(words).some((now) => remarksIn(earlier).some((one) => alike(now, one) && sameFigures(now, one) && countIn(now) === countIn(one)));

/**
 * What the person asked for earlier in the chat that a short message of this part asks for again, newest first: how a
 * second "shorter, please" becomes a way of working. Read from the chat itself, so nothing is kept about the first one,
 * and one the person deleted is gone.
 */
export function askedBefore<T extends { typed?: string }>(part: readonly WayRow[], earlier: readonly T[]): T[] {
	const now = part.flatMap((row) => (row.who === "person" && row.typed && row.typed.length <= ASK_CHARS ? [row.typed] : []));
	if (now.length === 0) return [];
	return [...earlier].reverse().filter((row) => row.typed && row.typed.length <= ASK_CHARS && now.some((typed) => asksAgain(typed, row.typed!))).slice(0, ASKED_BEFORE_MOST);
}

export const ASKED_BEFORE_HEADING = "## Asked before";
const ASKED_BEFORE_LINE = `The person's short messages below are from earlier and are learned already. They only show whether a wish in this part comes for a second time; take nothing else from them.`;

/** The earlier asks as a learn's call shows them; "" for none. */
export function askedBeforeText(rows: readonly { at: string; typed: string }[]): string {
	return rows.length === 0 ? "" : [ASKED_BEFORE_HEADING, "", ASKED_BEFORE_LINE, "", ...rows.map((row) => `- [${row.at}] ${row.typed.replace(/\s+/g, " ").trim()}`)].join("\n");
}

// --- a wish nobody can mistake ------------------------------------------------------------

const ALWAYS = String.raw`(?:from now on|from (?:here|today) on|going forward|in (?:the )?future|always|never|ab (?:jetzt|sofort|heute)|von (?:nun|jetzt|heute) an|künftig|in zukunft|immer|nie|niemals|a partir de ahora|siempre|nunca|désormais|à partir de maintenant|dorénavant|toujours|(?:ne )?jamais|d['’]ora in poi|sempre|mai|a partir de agora|vanaf nu|voortaan|altijd|nooit)`;
/** To give the person something, or to speak or write to them. */
const TELLS_ME = String.raw`(?:(?:give|tell|show|send|bring|quote|explain|answer|call|address) me|gib mir|nenn(?:e)? (?:mir|mich)|zeig(?:e)? mir|schreib(?:e)? mir|sag(?:e)? mir|dame|dime|muéstrame|respóndeme|escríbeme|(?:donne|dis|montre|écris|réponds)-moi|ne me (?:donne|dis|montre|réponds)|dammi|dimmi|mostrami|rispondimi|scrivimi|dá-me|me dê|diz-me|mostra-me|geef me|vertel me|toon me)`;
const ANSWERS_SO = String.raw`(?:answer|reply|respond|antworte|responde|réponds|rispondi|antwoord)(?! to)`;
const WRITES = String.raw`(?:write|use|keep|put|start|end|begin|round|list|state|convert|format|include|add|mention|leave out|avoid|schreib(?:e)?|verwende|nutze|benutze|halte|runde|vermeide|escribe|usa|evita|pon|redondea|écris|utilise|évite|mets|arrondis|scrivi|evita|metti|arrotonda|escreve|escreva|use|schrijf|gebruik|vermijd)`;
const NOW = String.raw`(?:please|bitte|por favor|s['’]il (?:te|vous) pla[iî]t|per favore|alsjeblieft|and|und|y|et|e|also|but|aber|ok|okay|thanks|danke|don['’]?t|do not|no|ne|non|niet)`;
/** An order to the room on what it says or writes for the person, that opens the sentence. */
/** Beside NOW, which has the "ne" of "ne jamais": read in two ways, each one more of them doubled the time. */
const ALWAYS_BESIDE_NOW = ALWAYS.replace("(?:ne )?jamais", "jamais");
const TO_THE_ROOM = new RegExp(String.raw`^\W*(?:(?:${NOW}|${ALWAYS_BESIDE_NOW})\W+)*(?:(${TELLS_ME}|${ANSWERS_SO})|(${WRITES}))(?!\p{L})`, "iu");
const LASTS = new RegExp(String.raw`(?<!\p{L})${ALWAYS}(?!\p{L})`, "iu");
/** For a time, or a thing at hand: the model decides those. */
const FOR_A_WHILE = oneOf(String.raw`until|till|as long as|while|during|this|these|bis|solange|während|dies\w*|hasta|mientras|durante|est[ea]s?|jusqu\w*|pendant|ces?|cette|fino a|finché|quest\w*|até|enquanto|tot|zolang|deze`);
/** How figures and languages are given, beside what is written (KINDS) and in which style. */
const IN_UNITS = oneOf(String.raw`units?|metric|imperial|celsius|fahrenheit|euros?|dollars?|francs?|franken|kilomet\w*|miles?|english|german|french|spanish|italian|deutsch|englisch|französisch|italienisch|español|inglés|français|anglais|italiano|inglese`);

const STARTING_NOW = String.raw`(?:from now on|from (?:here|today) on|going forward|in (?:the )?future|ab (?:jetzt|sofort|heute)|von (?:nun|jetzt|heute) an|künftig|in zukunft|a partir de ahora|en adelante|désormais|à partir de maintenant|dorénavant|d['’]ora in poi|a partir de agora|vanaf nu|voortaan)`;
/** "From now on, comparisons as a table, please.", "Ab jetzt Vergleiche als Tabelle": an order without a verb, that says how something is to look. */
const SO_IT_LOOKS = new RegExp(String.raw`^\W*(?:${NOW}\W+)*${STARTING_NOW}\W+((?:\p{L}+ ){1,3})(?:as|in|with|without|als|mit|ohne|en|comme|avec|sans|como|con|sin|come|senza|com|sem|met|zonder) ([^,.;:!?]{2,40})(?:\W+${NOW})*\W*$`, "iu");
/** Who does it is somebody else, or it tells what is so: "From now on she writes in short sentences". */
const SOMEBODY_DOES = oneOf(String.raw`I|we|he|she|it|they|you|who|there|ich|wir|er|sie|es|man|du|yo|él|ella|ellos|je|on|il|elle|ils|nous|io|lui|lei|noi|eu|ele|ela|ik|wij|hij|zij|ze|is|are|be|comes?|goes|ist|sind|kommt|kommen|es|son|est|sont|è|sono`);
const looksSo = (quote: string): boolean => {
	const found = SO_IT_LOOKS.exec(quote);
	return found !== null && !SOMEBODY_DOES.test(found[1]!) && [STYLE, IN_UNITS].some((each) => each.test(found[2]!));
};

/**
 * The person's plain standing orders on what the room says or writes for them ("Always give me temperatures in
 * Fahrenheit.") that no op speaks of and no way holds yet: a small AI left such a sentence out as too little to note. As
 * ops for waysJudged, whose every test they pass here too, so nothing is asked of an AI again. Anything less plain, on a
 * job, a while or the thing at hand, is the model's to judge. `held`: the ways there are, and what the person took out.
 * `left`: what waysJudged leaves of the ops. One wish of two is spoken of by an op whose way then holds the other alone:
 * "Comparisons as a table. A short word after it is fine." was kept as the short word, and no comparison came as a table.
 */
export function plainWishes(rows: readonly WayRow[], ops: readonly { op: string; text?: string; quote?: string }[], held: readonly string[], left: readonly { op: string; text?: string }[] = ops): Array<{ op: "add"; topic: string; text: string; quote: string; sources: string[]; personal: false; lasting: true }> {
	const told = [...left.map((op) => op.text ?? ""), ...(left === ops ? ops.map((op) => op.quote ?? "") : []), ...held].filter(Boolean);
	return rows.flatMap((row) => (row.who !== "person" ? [] : sentencesOf(ownWords(row.typed ?? "")).flatMap(({ from, to }) => {
		const quote = ownWords(row.typed ?? "").slice(from, to).trim();
		// What a rule the model took goes on with, in the next few words.
		const rule = ruleBefore(quote, ownWords(row.typed ?? ""));
		if (rule && ops.some((op) => op.quote && alike(op.quote, rule)) && typeof judgedBy(quote, [], [row], []) === "object" && !told.some((text) => alike(text, quote))) {
			told.push(quote);
			return [{ op: "add" as const, topic: WAYS_TOPIC, text: quote, quote, sources: [row.ref], personal: false as const, lasting: true as const }];
		}
		const order = TO_THE_ROOM.exec(quote);
		if ((!order && !looksSo(quote)) || !LASTS.test(quote) || FOR_A_WHILE.test(quote) || (order?.[2] && ![KINDS, STYLE, IN_UNITS].some((each) => each.test(quote)))) return [];
		if (typeof judgedBy(quote, [], [row], []) !== "object" || told.some((text) => alike(text, quote))) return [];
		told.push(quote);
		return [{ op: "add" as const, topic: WAYS_TOPIC, text: quote, quote, sources: [row.ref], personal: false as const, lasting: true as const }];
	})));
}
