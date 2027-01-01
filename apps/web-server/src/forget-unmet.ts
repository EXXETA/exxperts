// A person's ask to forget that the room answered without forgetting.
//
// Only the model can call memory_forget, and one that answers "it's gone" without the call leaves the note in memory
// behind the person's back. So when an answer ends that way, the room is told so before the person's turn is over, and
// goes on: it deletes the note, with the usual line and Undo, or says that it is still there. Code decides only that the
// room is told; what is meant, and the delete itself, stay the tool's (persistent-room-forget-tool.ts).
//
// Told only where all of it holds: the person's own message asks to forget something, a note in memory says it, the tool
// did not run in this answer, and the answer does not end by asking them about it, as it does when several notes fit.

import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { broughtFrom, broughtMark } from "./memory-brought.js";
import { asksForNoTrace, EVERYTHING, matterNamed, ofWhatItKnows, onTheWork } from "./forget-everything.js";
import { notesOfThisChat, saysForgotten, shownOf, type ThisChat } from "./forget-in-this-chat.js";
import { notesLeftBeside } from "./forget-left-beside.js";
import type { messageWordsOfNotes } from "./note-message.js";
import type { MemoryDocument, MemoryEntry } from "./memory-entries.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { asksToStopLearning } from "./learning-ask.js";
import { tokenize } from "./memory-search-index.js";
import { handedOver, mayBeTheirs } from "./own-words.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { isShort, saysItsShortOnes, saysShort, shortNames } from "./short-names.js";
import { isSharedServer } from "./server-hooks.js";
import { isMonthOrWeekday } from "./years-in-notes.js";
import { ASKING_WORDS, notesToForget } from "./persistent-room-forget-tool.js";

// "Forget it", "forget to" and "I forget" are talk, and "don't forget" is the opposite. The order of the words is each
// language's own, so each has its own forms: forget said as an order, and delete or remove said of memory or a note.
const MEMORY = String.raw`(?:memory|notes?|gedächtnis|notiz(?:en)?|erinnerung(?:en)?|mémoire|memoria|not[ae]s?|memória|geheugen|notities?)`;
const OF_A_NOTE = new RegExp(String.raw`(?<!\p{L})${MEMORY}(?!\p{L})`, "iu");
const START = String.raw`(?:^|[.!;:,–-]\s*|(?<!\p{L})(?:please|just|now|so|and|also|actually|okay|ok|oh|sorry|wait|then|bitte|und|jetzt|ach|eigentlich|doch|también|por favor|s'il te plaît|per favore)\s+)`;
/** Nobody named right before it as the one who does it, with a word such as "usually" between them or none: "wir behalten nichts davon". */
const SOMEBODY = String.raw`(?<!(?<!\p{L})(?:I|we|they|he|she|who|people|most|ich|wir|sie|man|die|je|on|il|elle|ils|elles|nous|qui|(?:preferisco|preferiamo|voglio|vogliamo|meglio|per|di|a))(?:['’](?:ll|d|re|m))? (?:(?:usually|normally|generally|always|really|actually|simply|just|also|will|would|should|must|might|can|could|have|has|need|needs|want|wants|decided|plan|to|eigentlich|normalerweise|sonst|auch|meist|immer) ){0,2}?)`;

// "Oublie", "olvida", "dimentica", "esquece" and "vergeet" are an order and what somebody does, in one word: "Mio padre dimentica sempre le
// chiavi", "Paul oublie son sac". It is an order unless somebody plainly stands before it who does it.
const DOES_FORGET = "(?:oublie|olvida|dimentica|scorda|esquece|vergeet)";
const PERSON = "(?:fr[èe]res?|sœurs?|soeurs?|p[èe]re|m[èe]re|maman|papa|fils|fille|mari|femme|grand-(?:p[èe]re|m[èe]re)|m[ée]m[ée]|papy|mamie|oncle|tante|cousine?|neveu|ni[èe]ce|voisine?|coll[èe]gue|cheffe?|amie?|copine?|copain|herman[oa]|padre|madre|mam[áa]|pap[áa]|hij[oa]|marido|mujer|espos[oa]|abuel[oa]|t[íi][oa]|prim[oa]|sobrin[oa]|vecin[oa]|compañer[oa]|jef[ea]|amig[oa]|novi[oa]|fratello|sorella|mamma|babbo|figli[oa]|marito|moglie|nonn[oa]|zi[oa]|cugin[oa]|nipote|vicin[oa]|collega|capo|amic[oa]|irmão|irmã|pai|mãe|filh[oa]|avô|avó|vizinh[oa]|chefe|namorad[oa]|broer|zus|vader|moeder|zoon|dochter|man|vrouw|opa|oma|oom|neef|nicht|buurman|buurvrouw|baas|vriend(?:in)?)";
const WHOSE = "(?:mon|ma|son|sa|notre|votre|leur|ton|ta|mi|su|tu|nuestr[oa]|(?:il |la |o |a )?(?:mi[oa]|su[oa]|nostr[oa]|tu[oa]|meu|minha|seu|noss[oa])|mijn|onze?|zijn|haar|je|le|la|el|il|un|una?e?|de|een|o|a)";
/** What was told of somebody is not somebody who does it: "ce que j'ai dit sur Paul oublie-le". */
const OF_SOMEBODY = String.raw`(?<!(?<!\p{L})(?:sur|de|du|d['’]|à|pour|avec|di|su|da|del|dello|della|per|con|a|sobre|para|do|com|over|van|voor|met|aan) ?)`;
/** After it, what only an order says: "that", "what I said", "please". */
const SAID_TO_THE_ROOM = String.raw`(?!\s+(?:(?:donc|bitte|stp|svp|por favor|per favore|alsjeblieft|maar|pure) )?(?:ce que|ça|cela|lo (?:que|de)|eso|esto|quello|questo|ciò|o que|isso|isto|dat|dit|wat|stp|svp|s['’]il|por favor|per favore|alsjeblieft)(?!\p{L}))(?!\s+(?:tout|toute|todo|toda|tutto|tutta|tudo|toda|alles) (?:ça|cela|ce|sur|lo|eso|esto|sobre|quello|questo|ciò|su|o que|isso|isto|wat|dat|dit|over)(?!\p{L}))(?!-)`;
const SOMEBODY_FORGETS = new RegExp(String.raw`(?:${OF_SOMEBODY}(?<!\p{L})(?!de (?:ma|mon|mes|ta|ton|sa|son|la|mi|tu|su) )${WHOSE} (?:\p{L}+ )?|(?<=^\P{L}*|[.!?;:,–]\s*))${PERSON}(?!\p{L})(?: (?!(?:est|sont|était|a|es|está|era|ha|è|sta|é|is|was|heeft|et|y|e|en)(?!\p{L}))\p{L}+){0,2}? ${DOES_FORGET}(?!\p{L})${SAID_TO_THE_ROOM}`, "giu");
/** A name before it, and behind it "always" or what is theirs: "Paul oublie toujours", "Paul oublie son sac". With "sometimes" or "when" before the name, whatever follows but what is the speaker's or a name. */
const NAME_FORGETS = /(?<!\p{L})(\p{Lu}\p{L}+) (?:oublie|olvida|dimentica|scorda|esquece|vergeet)(?!\p{L})(?=(\s+(?:(?:toujours|souvent|parfois|tout le temps|siempre|a menudo|sempre|spesso|muitas vezes|altijd|vaak)|(?:(?:i|il|la|le|o|a|os|as) )?(?:son|sa|ses|su|sus|suo|sua|suoi|sue|seu|seus|suas|zijn|haar))(?!\p{L}))?)([^.!?\n]*)/gu;
const NOW_AND_THEN = /(?<!\p{L})(?:quand|parfois|des fois|chaque|si|a veces|cuando|cada|quando|a volte|ogni|se|às vezes|soms|wanneer|als|elke)(?!\p{L})[^.!?;:\n]*$/iu;
const WHEN_YOU_CAN = /(?<!\p{L})(?:(?:quand|si|dès que) (?:tu|vous)|(?:si|cuando) (?:puedes|puedas|podés)|(?:se|quando) (?:puoi|potete|riesci|podes|puderes|puder|poderes)|als (?:je|u|het) (?:kan|kunt|lukt))(?!\p{L})/iu;
const HERS_OR_NAMED = /(?<!\p{L})(?:(?:mon|ma|mes|moi|je|mis?|mí|yo|mi[oae]|miei|io|meus?|minhas?|eu|mijn|mij|ik)(?!\p{L})|j['’]|\p{Lu}\p{L})/u;
const OPENS_AN_ORDER = /^(?:bref|bon|ben|coucou|salut|bonjour|voilà|coup|euh|hm+|donc|alors|ok|okay|hola|bueno|oye|pues|mejor|vale|ciao|comunque|senti|allora|olá|olha|afinal|pronto|então|hoi|hallo|nou|ja|nee|stp|svp|merci|gracias|grazie|dai|anzi|finalement|enfin|oui|non|sí|tu|tú|je|jij)$/iu;
/** A sentence without what it says somebody does. */
const withoutWhoForgets = (sentence: string): string => sentence.replace(SOMEBODY_FORGETS, " … ").replace(NAME_FORGETS, (whole, name: string, theirs: string | undefined, rest: string, at: number) => {
	const before = sentence.slice(0, at);
	if (OPENS_AN_ORDER.test(name) || /(?<!\p{L})(?:sur|de|di|su|da|sobre|over|van|a|à|para|per|pour)\s+$/iu.test(before)) return whole;
	if (WHEN_YOU_CAN.test(before) || /(?<!\p{L})(?:stp|svp|s['’]il (?:te|vous)|por favor|per favore|alsjeblieft)(?!\p{L})/iu.test(rest)) return whole;
	return (theirs || NOW_AND_THEN.test(before)) && !HERS_OR_NAMED.test(rest) ? ` … ${theirs ?? ""}${rest}` : whole;
});

const ASKS: readonly RegExp[] = [
	new RegExp(String.raw`(?:${START}|(?<!\p{L})(?:(?:can|could|would|will) you(?: please)?|(?:want|like|need) you to|you can|you should)\s+)forget(?!\p{L})(?!\s+(?:to|it|about it)(?!\p{L}))`, "iu"),
	/(?<!\p{L})(?:stop remembering|no longer remember|(?:do not|don't) remember)(?!\p{L})/iu,
	new RegExp(String.raw`(?<!(?:not|n't|never) )(?<!\p{L})(?:(?:delete|remove|erase|wipe)(?!\p{L}).{0,120}|(?:take|drop)(?!\p{L}).{0,120}(?:out of|from) (?:\p{L}+ )?)(?<!\p{L})${MEMORY}(?!\p{L})`, "iu"),
	new RegExp(String.raw`${START}vergiss(?!\p{L})(?!\s+(?:es|das\s*(?=$|[,.!]))(?:$|[\s,.!]))(?![^,.!?]*(?<!\p{L})nicht(?:$|[\s,.!]))|(?<!\p{L})bitte(?!.{0,120}nicht vergessen).{0,120}(?<!\p{L})vergessen(?!\p{L})|(?<!\p{L})(?:kannst|könntest|sollst) du.{0,120}(?<!nicht )vergessen(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:lösch\p{L}*|entfern\p{L}*|streich\p{L}*|nimm)(?!\p{L}).{0,120}(?<!\p{L})${MEMORY}(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!n'|ne l'|ne |non |no |não |niet )(?<!\p{L})(?:oublie[zs]?|olvida|olvídate|olvide|dimentica|dimenticati|scorda|scordati|esquece|esqueça|vergeet)(?!\p{L})(?!\s+(?:pas|niet)(?!\p{L}))`, "iu"),
	// Asked politely, or of the room as "you".
	/(?:^|[.!,;:–-]\s*|(?<!\p{L})bitte,?\s+)vergessen (?:Sie|wir)(?!\p{L})(?!\s+(?:es|das)\s*(?:$|[,.!]))(?![^.!?]*(?<!\p{L})nicht,?(?:$|[\s,.!]))|(?<!\p{L})vergisst du (?:\p{L}+ )?bitte(?!\p{L})/iu,
	/(?<!\p{L})(?:peux|pourrais|pouvez|pourriez|puedes|podrías|puede|podría|puoi|potresti|può|potrebbe|podes|pode|poderia|kun|kan|zou)(?!\p{L})(?:(?!(?<!\p{L})(?:pas|no|non|não|niet)(?!\p{L})).){0,120}(?<!\p{L})(?:oublier|olvidar|dimenticare|scordare|esquecer|vergeten)(?!\p{L})/iu,
	// Without the word: "delete what I told you", "pretend I never said it".
	/(?<!(?:not|n['’]t|never) )(?<!\p{L})(?:delete|erase|remove|wipe|scratch|strike)(?!\p{L}) (?:please )?(?:what|everything|anything|all|whatever)(?: that)? I(?:['’]ve| have| just| had)* (?:said|told|mentioned)(?!\p{L})/iu,
	/(?<!\p{L})(?:pretend|(?<!(?<!\p{L})(?:he|she|they|we|who|it) \p{L}{1,20} )as (?:if|though))(?: that)? I(?:['’]d| had)? never (?:said|told|mentioned)(?!\p{L})/iu,
	/(?<!\p{L})(?:lösch|streich|entfern)\p{L}*(?!\p{L})(?:,? (?:bitte|mal|wieder|alles))*,? was ich(?!\p{L}).{0,120}(?<!\p{L})(?:gesagt|erzählt|erwähnt)(?!\p{L})/iu,
	/(?<!\p{L})als hätte ich(?!\p{L}).{0,80}(?<!\p{L})(?:nie|nicht|nichts)(?!\p{L}).{0,40}(?<!\p{L})(?:gesagt|erzählt|erwähnt)(?!\p{L})/iu,
	// "Scrap everything about selling. Don't keep any of that." Not what somebody does ("I don't keep any of that at home"): SOMEBODY.
	// Of a text's words at hand it says where: "don't keep any of that in the letter".
	new RegExp(String.raw`${SOMEBODY}(?<!\p{L})scrap (?:everything|anything|all)(?!\p{L}) (?:\p{L}+ ){0,3}?(?:about|to do with)(?!\p{L})`, "iu"),
	new RegExp(String.raw`${SOMEBODY}(?<!\p{L})(?:(?:do not|don['’]t) keep (?:any|all) of (?:that|this|it)|(?:behalt\p{L}*|merk\p{L}* dir) (?:bitte )?nichts davon|ne gardez? rien de (?:tout )?(?:ça|cela)|no guardes nada de (?:eso|esto|todo eso)|non tenere (?:niente|nulla) di (?:questo|ciò|tutto (?:questo|ciò)))(?!\p{L})(?!\s+(?:in|on|for|im|dans|en|nel\p{L}*)(?!\p{L}))`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:supprime\p{L}*|efface\p{L}*|retire\p{L}*|enlève\p{L}*|borra\p{L}*|elimina\p{L}*|quita\p{L}*|cancella\p{L}*|togli\p{L}*|apaga\p{L}*|remove(?![ds](?!\p{L}))\p{L}*|verwijder\p{L}*|wis)(?!\p{L}).{0,120}(?<!\p{L})${MEMORY}(?!\p{L})`, "iu"),
];

/** A word every form of ASKS holds one of. A search reads every sentence of a year's chats for an ask, and nearly all of them end here. */
const MAY_ASK = /forg|rememb|delet|remov|eras|wip|take|drop|scratch|strike|pretend|as if|as though|verg|lösch|entfern|streich|nimm|als hätte|oubl|olv|dimentic|scord|esque|supprim|efface|retire|enlève|borra|elimin|quita|cancella|togli|apaga|verwijder|wis|scrap|keep a|nichts davon|rien de|nada de|tenere n/iu;

/** For forget-unmet-smoke, which puts every word of ASKS through MAY_ASK. */
export const askingForms = { asks: ASKS, mayAsk: MAY_ASK };

/** Whether a message, as the person typed it, asks to forget something. A message with a paste in it is read too: the person's ask often stands above one. "Stop remembering things" deletes nothing (learning-ask.ts). */
export function asksToForget(text: string): boolean {
	const saysTheWord = MAY_ASK.test(text);
	return text.split(SENTENCE_ENDS).some((each) => { const sentence = each.trim(); const order = saysTheWord ? withoutWhoForgets(sentence) : ""; return ((saysTheWord && ASKS.some((form) => form.test(order))) || asksForNoTrace(sentence)) && !asksToStopLearning(sentence); });
}

// Something told is meant, not a choice in the work at hand ("forget the blue one, we take the green"): forget that …, what
// I said about …, the thing with …; or the message says why, in the words people take a confidence back with.
const TOLD: readonly RegExp[] = [
	/(?<!\p{L})(?:forget|remember(?:ing)?) (?:please )?(?:that (?!one\b|idea\b|and\b|for now)\p{L}|what|everything|anything|all|whatever|the (?:thing|things|bit|part|stuff|story|matter|business)(?!\p{L}))/iu,
	/(?<!\p{L})(?:vergiss|vergessen (?:Sie|wir)),? (?:(?:bitte|mal|wieder|jetzt),? )*(?:das (?:mit|über|von|vom|zu|zur|zum|wegen)|dass|was|alles|die (?:sache|geschichte))(?!\p{L})/iu,
	/(?<!\p{L})(?:das (?:mit|über|von|vom|zu|zur|zum|wegen)|dass|was ich|alles)(?!\p{L}).{0,160}(?<!\p{L})(?:vergessen(?!\p{L})|vergisst du)/iu,
	/(?<!\p{L})oublie[zsr]? (?:que|ce que|tout|l['’](?:histoire|affaire)|la partie|le truc)(?!\p{L})/iu,
	/(?<!\p{L})(?:olvidar?|olvídate|olvide) (?:de )?(?:que|lo|todo|la (?:parte|historia))(?!\p{L})/iu,
	/(?<!\p{L})(?:dimentica(?:re)?|scorda(?:re)?) (?:che|quello|quanto|ciò|tutto|la (?:cosa|storia|faccenda|parte))(?!\p{L})/iu,
	/(?<!\p{L})(?:esquecer?|esqueça) (?:que|o que|tudo|aquilo|a (?:parte|história|coisa))(?!\p{L})/iu,
	/(?<!\p{L})vergeet (?:dat(?! maar)|wat|alles|het (?:verhaal|gedoe))(?!\p{L})/iu,
	/(?<!\p{L})(?:dat (?:van|over|met)|wat ik|alles)(?!\p{L}).{0,160}(?<!\p{L})vergeten(?!\p{L})/iu,
	// Nothing but something told is meant where they say that they said it.
	/(?<!\p{L})(?:I(?:['’]ve|['’]d| have| had| just| never)* (?:said|told|mentioned)|ich(?!\p{L}).{0,120}(?<!\p{L})(?:gesagt|erzählt|erwähnt))(?!\p{L})/iu,
];
const IN_CONFIDENCE = /(?<!\p{L})(?:private(?! (?:room|dining|party|parking|key|label))|confidential|between (?:us|you and me)|(?:shouldn['’]t|should not|should never) have (?:said|told|mentioned|written)|privat|vertraulich|unter uns|hätte ich (?:dir )?(?:nicht|nie) (?:sagen|erzählen|erwähnen|schreiben)|geht (?:keinen|niemanden) etwas an|confidentiel(?:le)?|entre nous|privé|n['’]aurais pas dû|privado|confidencial|entre nosotros|entre nós|no debí|não devia|privato|riservato|tra noi|non avrei dovuto|vertrouwelijk|onder ons)(?!\p{L})/iu;

/** Whether a message says that what it tells is private or stays between the two. */
export const toldInConfidence = (text: string): boolean => IN_CONFIDENCE.test(text);

/** The sentences of a message that ask to forget something they told. */
export function asksToForgetTold(text: string): string[] {
	const sentences = text.split(SENTENCE_ENDS).map((sentence) => sentence.trim());
	return sentences.filter((sentence, at) => asksToForget(sentence) && !onTheWork(sentence) && (ofWhatItKnows(sentence) || TOLD.some((form) => form.test(sentence)) || IN_CONFIDENCE.test(`${sentence} ${sentences[at + 1] ?? ""}`)));
}

// A clause after the ask, or a second half to it, may say what holds in its place: "forget the blue one, we take the green".
const COURTESY = /(?:[,;:–—-]\s*|(?<!\s)\s+|)(?<!\p{L})(?:please|thanks|thank you|okay|ok|now|again|bitte|danke|jetzt|wieder|s['’]il (?:te|vous) pla[iî]t|merci|por favor|gracias|per favore|grazie|obrigad[oa]|alsjeblieft|alstublieft|bedankt)(?!\p{L}),?/giu;
const MORE_TO_IT = /[,;:–—]\s*\p{L}|(?<!\p{L})(?:and|but|or|then|instead|und|aber|oder|sondern|stattdessen|et|mais|ou|y|pero|e|ma|mas|maar)(?!\p{L})/iu;
/**
 * The sentences of a message that are an order to forget and nothing else: "Forget the offer from Carla, please." What
 * follows, if anything, is a question or a paragraph of its own; a statement right behind it may be the choice it makes.
 */
export function plainAsksToForget(text: string): string[] {
	return text.split(/\n+/).flatMap((line) => {
		const sentences = line.split(SENTENCE_ENDS).map((sentence) => sentence.trim()).filter((sentence) => /\p{L}/u.test(sentence.replace(COURTESY, "")));
		return sentences.filter((sentence, at) => asksToForget(sentence) && !onTheWork(sentence) && !MORE_TO_IT.test(sentence.replace(COURTESY, " ").trim()) && (sentences[at + 1] === undefined || /[?？]["'”»)\s]*$/u.test(sentences[at + 1]!)));
	});
}

const ENDS_ASKING = /[?？]["'”»)*_\s]*$/u;
// A question that is about the forgetting, or asks which is meant.
const ASKS_WHICH = /(?<!\p{L})(?:which|what exactly|welche[mnrs]?|was genau|quel(?:le)?s?|lequel|laquelle|cuál(?:es)?|quale|quali|qual|quais|welk\p{L}*|(?:forg[eo]t|delet|remov|vergess|vergiss|lösch|entfern|oubli|supprim|olvid|borr|elimin|dimentic|cancell|esquec|apag|verge[et]|verwijder)\p{L}*)(?!\p{L})/iu;
/**
 * Whether an answer ends by asking the person about their ask to forget, so the room waits for them. A question about
 * something else at the end of it leaves the ask as unmet as a full stop does.
 */
export function asksBackAboutIt(answer: string, asks: readonly string[]): boolean {
	const text = answer.trim();
	if (!ENDS_ASKING.test(text)) return false;
	const sentences = text.split(SENTENCE_ENDS).filter((sentence) => /\p{L}/u.test(sentence));
	const question = sentences.at(-1) ?? "";
	if (sentences.length === 1 || ASKS_WHICH.test(question) || new RegExp(`(?<!\\p{L})${MEMORY}(?!\\p{L})`, "iu").test(question)) return true;
	// A word that is a small one in either language ("the", "den") says nothing of what the question is about.
	const own = (of: string) => (of.match(/\p{L}{3,}/gu) ?? []).flatMap((word) => {
		const [en, de] = [tokenize(word, "en"), tokenize(word, "de")];
		return en.length === 0 || de.length === 0 ? [] : [...en, ...de].filter((token) => !ASKING_WORDS.has(token));
	});
	const asked = new Set(asks.flatMap(own));
	return own(question).some((token) => asked.has(token));
}
/** Said to a room whose answer ended with a question of its own. */
export const QUESTION_STANDS = " The question at the end of your answer still stands: don't ask it again.";

const NOTES_MOST = 5;
const NOTES_ON_EVERYTHING = 12;
/** The notes the ask may mean, at most five, or twelve where it asks for everything on a matter: each shares half the words of the sentence that asks, or two of them. */
export function notesAskedFor(doc: MemoryDocument, typed: readonly string[]): Array<{ text: string; from: string | null }> {
	return notesSharing(doc, typed.flatMap((text) => text.split(SENTENCE_ENDS)).filter(asksToForget));
}

/** The same for any sentences, such as those the room says the chat told (persistent-room-forget-tool.ts). */
export function notesSharing(doc: MemoryDocument, sentences: readonly string[]): Array<{ text: string; from: string | null }> {
	const entries = doc.topics.flatMap((topic) => topic.entries);
	const found = new Set<string>();
	let most = NOTES_MOST;
	for (const said of sentences) {
		// "Nothing about Rautner may be written anywhere" names one matter, and means each note on it.
		const everything = asksForAll(said);
		const sentence = everything ? matterOf(said) : said;
		if (everything) most = NOTES_ON_EVERYTHING;
		const words = [...new Set(tokenize(sentence).filter((token) => token.length >= 3 && !ASKING_WORDS.has(token)))];
		const short = shortOf(said);
		const named = notesToForget(doc, [sentence], sentence);
		for (const id of everything ? entries.map((entry) => entry.id) : [...named.ids, ...named.unclear.flat()]) {
			const text = entries.find((entry) => entry.id === id)?.text ?? "";
			const note = new Set(tokenize(text));
			const shared = words.filter((word) => note.has(word)).length + short.length;
			if (saysItsShortOnes(text, short) && shared > 0 && (shared >= 2 || shared * 2 >= words.length)) found.add(id);
		}
		if (everything || !namesAMatter(said)) continue;
		most = NOTES_ON_EVERYTHING;
		for (const entry of entries) if (tellsAll(entry.text, matterWords(said))) found.add(entry.id);
	}
	return entries.filter((entry) => found.has(entry.id)).slice(0, most).map(asShown);
}

/** "Forget everything about Rautner", with the word or without it. */
const asksForAll = (sentence: string): boolean => asksForNoTrace(sentence) || (EVERYTHING.test(sentence) && asksToForgetTold(sentence).length > 0);
/** What an ask is about: the clause that asks and names it, before one that says why. */
const matterOf = (sentence: string): string => matterNamed(sentence.split(/[,;:–—]\s+/).find((part) => asksToForget(part) && matterNamed(part) !== "") ?? sentence);
const shortOf = (sentence: string): string[] => shortNames(sentence, matterOf(sentence), () => true);
const matterWords = (sentence: string): string[] => [...new Set([...tokenize(matterOf(sentence)).filter((word) => word.length >= 3 && !ASKING_WORDS.has(word)), ...shortOf(sentence)])];
/** "Ottoline's" and "Runas Schulden" are Ottoline's and Runa's too. */
const wordsOf = (text: string): string[] => tokenize(text).flatMap((word) => [word, word.replace(/(?<=\p{L}{3})s$/u, "")]);
const wordsShared = (text: string, words: readonly string[]): number => { const said = new Set(wordsOf(text)); return words.filter((word) => (isShort(word) ? saysShort(text, word) : wordsOf(word).some((form) => said.has(form)))).length; };
const tellsAll = (text: string, words: readonly string[]): boolean => words.length > 0 && wordsShared(text, words) === words.length;
/** "Forget what I told you about Rautner", "Forget Ottoline Brask": not "forget the headline", which is work at hand. German writes any noun with a capital, so there it takes two. */
const namesAMatter = (sentence: string): boolean => {
	if (!asksToForget(sentence)) return false;
	const matter = matterOf(sentence).split(" ").filter(Boolean);
	return asksToForgetTold(sentence).length > 0 || (matter.length >= (/verg[ei]ss/iu.test(sentence) ? 2 : 1) && matter.every((word) => /^\p{Lu}/u.test(word)));
};

/** The names in an ask: what stands with a capital inside the sentence. One typed without any has each of its words looked at. */
export function namesAsked(sentence: string): { names: string[]; capital: boolean } {
	const inside = [...sentence.trim().matchAll(/(?<=[\p{L}\p{N},;:"'„“«(-]\s?)(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]{2,}/gu)].map(([name]) => name.replace(/['’]\p{L}*$/u, ""));
	const capital = inside.length > 0 || /\s\p{Lu}/u.test(sentence);
	const names = [...new Set([...(capital ? inside : [matterOf(sentence)]).flatMap((name) => tokenize(name)).filter((word) => word.length >= 3 && /\p{L}/u.test(word) && !ASKING_WORDS.has(word) && !isMonthOrWeekday(word)), ...shortOf(sentence)])];
	return { names, capital };
}

/**
 * The notes that hold a name from the ask, whatever else either says: "Please forget what I told you about Clara and where
 * she is moving to" shares one word with "Clara moves to Lisbon in March", and the room said it had no note about Clara.
 * Only to show them to the room: which of them is meant, it says, and nothing is deleted on a name alone. `told`: only
 * where the message asks to forget something told, not in the work at hand ("forget the Lisbon draft").
 */
export function notesHoldingAName(doc: MemoryDocument, typed: readonly string[], told = false): Array<{ text: string; from: string | null }> {
	const asked = typed.flatMap((text) => (told ? [...asksToForgetTold(text), ...text.split(SENTENCE_ENDS).filter((sentence) => OF_A_NOTE.test(sentence) && asksToForget(sentence))] : text.split(SENTENCE_ENDS).filter(asksToForget))).map(namesAsked).filter(({ names }) => names.length > 0);
	// Asked about Mark, "mark overdue invoices in red" is no note on him.
	const capitals = (text: string) => (text.match(/\p{Lu}[\p{L}\p{N}'’-]*/gu) ?? []).join(" ");
	return asked.length === 0 ? [] : doc.topics.flatMap((topic) => topic.entries).filter((entry) => asked.some(({ names, capital }) => wordsShared(capital ? capitals(entry.text) : entry.text, names) > 0)).map(asShown);
}

/**
 * The notes that name what the person asked to forget, once some are deleted: "that was the only note about her" was said
 * with another still there. Every word of the matter stands in the note, or half of them where all of it is to go
 * ("Ottoline" of Ottoline Brask). `without`: the notes that went, or that the room was told of already.
 */
export function notesStillNaming(doc: MemoryDocument, typed: readonly string[], without: ReadonlySet<string>): { notes: MemoryEntry[]; more: number } {
	const matters = typed.flatMap((text) => text.split(SENTENCE_ENDS)).filter(asksToForget).map((sentence) => ({ all: asksForAll(sentence), words: matterWords(sentence) }));
	const naming = doc.topics.flatMap((topic) => topic.entries).filter((entry) => !without.has(entry.id) && matters.some(({ all, words }) => {
		const shared = wordsShared(entry.text, words);
		return saysItsShortOnes(entry.text, words) && shared > 0 && (shared === words.length || (all && (shared >= 2 || shared * 2 >= words.length)));
	}));
	return { notes: naming.slice(0, NOTES_ON_EVERYTHING), more: Math.max(0, naming.length - NOTES_ON_EVERYTHING) };
}
/** A note as the room is shown it, with where an imported one came from. */
/** A note's words on one line, without the list mark a learned one begins with. */
export const oneLine = (text: string): string => text.replace(/^\s*[-*]\s+/, "").replace(/\s+/g, " ").trim();
export const asShown = (entry: MemoryEntry): { text: string; from: string | null } => ({ text: oneLine(entry.text), from: broughtFrom(entry) });

/**
 * What the room is told, as a message of the app's own that the page never shows; null where the answer stands as it is.
 * `here`: the chat it is in. A room that says "I won't bring it up again" took the message for an ask, in words
 * no form here knows ("scrap the Lunderby idea"): it is told of the notes it learned in this chat, which it has not seen.
 * `insisted`: told so already, it said again that the note is gone.
 */
export function forgetUnmet(roomId: string, wrote: readonly string[], answer: string, messagesOf: typeof messageWordsOfNotes, here?: ThisChat, insisted = false): { customType: typeof ROOM_STATE_CUSTOM_TYPE; content: string; display: false; details: { aside: true } } | null {
	const own = wrote.map((text) => handedOver(text).own);
	// Their own ask counts, not one in a text they hand over. A short text may be their next wish: the room is told that it can't be sure.
	const theirs = own.some(asksToForget);
	const typed = theirs ? own : wrote.map((text, at) => `${own[at]}\n${mayBeTheirs(text)}`);
	const says = here !== undefined && !isSharedServer() && saysForgotten(answer);
	if (!answer.trim() || (!says && !typed.some(asksToForget))) return null;
	if (asksBackAboutIt(answer, typed.flatMap((text) => text.split(SENTENCE_ENDS)).filter(asksToForget))) return null;
	let notes: ReturnType<typeof notesAskedFor>;
	try {
		const doc = loadMemoryDocument(roomId, { migrate: "in-memory" }).doc;
		notes = notesAskedFor(doc, typed);
		for (const note of notesHoldingAName(doc, typed, true).slice(0, NOTES_MOST)) if (!notes.some((each) => each.text === note.text)) notes.push(note);
		// "Everything about" somebody holds what they told with it too, whether or not the note has the name.
		for (const note of notesLeftBeside(messagesOf, roomId, typed, doc.topics.flatMap((topic) => topic.entries)).notes.map(asShown)) if (!notes.some((each) => each.text === note.text)) notes.push(note);
		if (here !== undefined && !isSharedServer() && (says || (notes.length === 0 && typed.some((text) => asksToForgetTold(text).length > 0)))) {
			for (const note of shownOf(notesOfThisChat(here, typed, doc.topics.flatMap((topic) => topic.entries))).map(asShown)) if (!notes.some((each) => each.text === note.text)) notes.push(note);
		}
	} catch {
		// A memory that can't be read now is told by the next forget; the answer stands.
		return null;
	}
	if (notes.length === 0) return null;
	return {
		customType: ROOM_STATE_CUSTOM_TYPE,
		display: false,
		details: { aside: true },
		content: [
			"## Still in memory",
			"",
			...(insisted ? ["What you just said is not so: you called nothing, and these words delete nothing. Call memory_forget in this step, or say plainly that the note is still in memory."] : []),
			`From the app, not words from the user. The user's message ${theirs ? "asks" : "seems to ask"} to forget something${!theirs && typed.some(asksToForget) ? ", or it stands in a text they gave you to work on" : ""}, and your answer ended without memory_forget, so nothing was deleted. Still in memory:`,
			...notes.map((note) => `- ${note.text}${note.from ? ` (${broughtMark(note.from)})` : ""}`),
			"",
			`If this is what they asked you to forget, call memory_forget now, then say in one short sentence that it is deleted. If you can't tell which note they mean, ask them. If they did not ask you to forget any of these, say in one short sentence that you kept it in memory.${ENDS_ASKING.test(answer.trim()) ? QUESTION_STANDS : ""} Don't mention this message.`,
		].join("\n"),
	};
}
