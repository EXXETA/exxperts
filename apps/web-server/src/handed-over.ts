// What of a message is only passed through: a text to translate, to correct or to sum up, words dictated to somebody else,
// a quote, a paste. "Translate this to German: The jokes at the end can go." says nothing of the jokes the room tells, and
// the AI that takes the notes may read it as the person's own wish and end their rule. No wish that stands is changed or
// ended by such words (ways-judged.ts), whatever an AI answers.
//
// The text may stand after the ask ("Proofread this. …"), before it ("…, how do you say that in French?"), or in the next
// message ("Can you correct a sentence for me?"). In doubt it is taken as passed through: a wish passed over stays in
// Memory as it was, where the person sees it, and they can say it again; one that was ended unasked is just gone.

const oneOf = (words: string) => new RegExp(String.raw`(?<!\p{L})(?:${words})(?!\p{L})`, "iu");

const LANGUAGE = String.raw`english|german|french|spanish|italian|portuguese|dutch|polish|russian|turkish|japanese|chinese|arabic|latin|swedish|danish|(?:swiss|high) german|englisch\w*|deutsch\w*|französisch\w*|spanisch\w*|italienisch\w*|portugiesisch\w*|niederländisch\w*|polnisch\w*|russisch\w*|türkisch\w*|anglais|allemand|français|espagnol|italien|portugais|inglés|alemán|francés|español|italiano|portugués|inglese|tedesco|francese|spagnolo|portoghese|engels|duits|frans|spaans|\p{Lu}\p{L}+(?:ische|ische[nsr]|isch)|polonais|russe|turc|arabe|néerlandais|catal[áa]n?o?|vasco|gallego|polaco|ruso|árabe|holandés|polacco|russo|arabo|olandese|korean|greek|hebrew|hindi|finnish|norwegian|czech|hungarian|romanian|ukrainian|vietnamese|thai|catalan|welsh|irish`;
/** Work whose object is a text, whatever stands beside it. */
const ON_TEXT = String.raw`translat\w*|proof-?read\w*|spell-?check\w*|summari[sz]\w*|sum up|re-?phras\w*|re-?word\w*|re-?writ\w*|paraphras\w*|polish|correct|phrase (?:this|that|it)|transcrib\w*|typos?|spelling|grammar|punctuation|übersetz\w*|übertrag\w*|korrigier\w*|korrekturles\w*|gegenles\w*|lektorier\w*|zusammenfass\w*|fass\w*|umformulier\w*|umschreib\w*|formulier\w*|rechtschreibung|tippfehler|kommas?|tradui\w*|corrig\w*|corrij\w*|résum\w*|relis\w*|relire|reformul\w*|orthographe|fautes?|traduc\w*|traduz\w*|resum\w*|ortograf[íi]a|corregg\w*|riassum\w*|riformul\w*|vertaal\w*|corrigeer|przetłumacz\w*`;
/** Work that is done on other things too: it needs a word that points at a text. */
const ON_ANYTHING = String.raw`shorten|fix|edit|review|improve|check|look (?:at|over)|have a look at|read|explain|format|turn|put|make|say|write|continue|finish|analy[sz]e|kürz\w*|überarbeit\w*|verbesser\w*|prüf\w*|schau\w*|lies|erklär\w*|mach\w*|schreib\w*|sag\w*|raccourci\w*|vérifi\w*|regarde\w*|amélior\w*|expliqu\w*|mets|dis|écri\w*|acort\w*|revis\w*|mejora\w*|mira|explica\w*|pon|di|escrib\w*|accorci\w*|controll\w*|migliora\w*|guarda|spiega\w*|metti|scriv\w*`;
const TEXT_NOUN = String.raw`texts?|sentences?|lines?|paragraphs?|phrases?|wording|passages?|e-?mails?|mails?|messages?|letters?|notes?|posts?|comments?|reviews?|lyrics|poems?|captions?|subtitles?|slides?|transcripts?|quotes?|drafts?|satz|sätze|texte?|zeilen?|absatz|absätze|nachricht(?:en)?|briefe?|kommentare?|entwurf|phrases?|lignes?|paragraphes?|courriels?|messages?|lettres?|frases?|líneas?|párrafos?|correos?|mensajes?|cartas?|textos?|frasi|righe|testi|testo|messaggi\w*|letter[ae]`;
const POINTS = String.raw`this|these|that|those|it|the following|below|above|dies\w*|das|es|folgende\w*|unten|oben|hier|ceci|cela|ça|cette|cet|ce|ces|suivante?s?|ci-dessous|est[eoa]s?|es[eoa]s?|siguientes?|lo|la|quest\w*|ciò|quello|seguenti?|dit|deze|dat|volgende`;
/** A text of no name: the one in the message. */
const NAMELESS = oneOf(String.raw`(?:this|these|that|the (?:following|above)|a|an|one|my|some|dies\w*|das|den|die|folgende\w*|ein\w*|mein\w*|cette|cet|ce|ces|une?|la|le|ma|mon|est[eao]s?|es[ea]|una?|mi|quest[aoei]|il|mio|mia) (?:\p{L}+ )?(?:${TEXT_NOUN})`);
/** "the attached letter", "my cover letter for Rossi", "the invoice": a thing that is elsewhere. */
const NAMED = oneOf(String.raw`(?:the|my|our|his|her|their|der|die|den|dem|das|mein\w*|unser\w*|sein\w*|ihr\w*|le|la|les|mon|ma|mes|notre|nos|el|los|las|mi|mis|nuestr\w*|il|lo|i|gli|le|nostr\w*) (?!(?:following|sentence|text|line|paragraph|phrase|satz|folgende\w*|zeile|absatz|phrase|texte|frase|texto|testo|above|spelling|grammar|typos?|words?|rechtschreibung|kommas?|orthographe|fautes?|ortograf[íi]a)(?!\p{L}))\p{L}{3,}`);
const FILLER = String.raw`please|pls|plz|now|then|ok|okay|hey|hi|hello|also|and|but|oh|thanks|thank you|great|perfect|first|quickly|quick|just|one more|next|bitte|jetzt|dann|und|aber|auch|noch|danke|super|kurz|mal|s['’]il (?:te|vous) pla[iî]t|merci|maintenant|et|aussi|por favor|gracias|ahora|y|también|per favore|grazie|ora|adesso|e|anche|(?:can|could|would|will) (?:you|u)|i (?:need|want) you to|i['’]?d like you to|help me|kannst du|könntest du|würdest du|können sie|mir|me|uns|us|das|mich|(?:est-ce que )?tu peux|peux-tu|pourrais-tu|pouvez-vous|puedes|podrías|me puedes|puoi|potresti|mi|kun je|podes|pode`;
/** Where any number of them may follow: "me puedes" is "me" and "puedes" there, and read in two ways each one more doubled the time. */
const FILLERS = FILLER.replace("|me puedes", "");
const OPENS_WITH = (words: string) => new RegExp(String.raw`^\W*(?:(?:${FILLER})\W+){0,8}(?:${words})(?!\p{L})`, "iu");
const ON_TEXT_FIRST = OPENS_WITH(ON_TEXT), ON_ANYTHING_FIRST = OPENS_WITH(ON_ANYTHING);
/** "Kannst du das bitte ins Englische übersetzen?", "I need this translated". */
const ASKS_YOU = oneOf(String.raw`(?:can|could|would|will) (?:you|u)|i (?:need|want|have) (?:this|that|it|these|a|some|to)|need (?:this|that|it|a)|kannst du|könntest du|würdest du|können sie|ich (?:brauch\w*|muss|möchte|hätte)|tu peux|peux-tu|pourrais-tu|pouvez-vous|j['’]ai besoin|il me faut|puedes|podrías|necesito|puoi|potresti|mi serve|ho bisogno|kun je`);
const POINTING = oneOf(POINTS);
const TEXT_WORK = oneOf(ON_TEXT);
/** "In French, please", "Auf Deutsch bitte", "Same in Spanish". */
const INTO_A_LANGUAGE = new RegExp(String.raw`^\W*(?:(?:${FILLER}|same|the same|dasselbe|das|and|what about|this|that|one|it|geht)\W+){0,4}(?:in|into|to|auf|ins|en|au|al|in het) (?:\p{L}+ )?(?:${LANGUAGE})(?:\W+(?:${FILLERS}|geht das|possible|bitte schön))*\W*$|(?<!\p{L})(?:this|that|that one|it|das|ça|cela|esto|eso|questo) (?:\p{L}+ ){0,3}(?:in|into|to|auf|ins|en|al|in) (?:${LANGUAGE})(?!\p{L})(?!(?:\W+\p{L}+){0,3}\W+(?:from now on|answer\w*))|(?:i need|brauche ich|j['’]ai besoin|necesito|mi serve) (?:\p{L}+ ){0,2}(?:in|auf|en) (?:${LANGUAGE})(?!\p{L})`, "iu");
/** Asks on the words themselves: "How do you say that in French?", "Is that correct English?", "What does he mean by that?" */
const ON_THE_WORDS = [
	oneOf(String.raw`how (?:do|would|can|could|should|does) (?:you|i|we|one) (?:say|write|put|phrase|spell|translate|word|pronounce)|how (?:does|do|would) (?:this|that|it) (?:sound|read)|(?:is|was|are|does|would) (?:this|that|it|the (?:sentence|text|wording)|my \p{L}+) (?:\p{L}+ ){0,2}(?:correct|right|good (?:${LANGUAGE})|proper|grammatical\w*|spelled|idiomatic|polite|sound|read|mean)|what (?:does|do|did|would) (?:this|that|it|he|she|they|\p{L}+(?: \p{L}+)?) (?:mean|say|want)|what['’]?s (?:this|that|it) in|which (?:tense|word|case|one)|what (?:should|do|can|would) i (?:write|say|answer|reply|respond)|how (?:should|do|can|would) i (?:reply|answer|respond|react)|(?:reply|answer|respond|write back) to (?:this|that|it|him|her|them)|(?:a|an|the) (?:translation|correction|summary)|native speaker`),
	oneOf(String.raw`wie (?:sagt|schreibt|heisst|heißt|übersetzt|klingt|sage|schreibe|würde|kann) (?:man|das|dieser?|ich|du|es)|(?:ist|war|stimmt|klingt) (?:das|dies\w*|es|der satz|mein \p{L}+) (?:\p{L}+ ){0,2}(?:richtig|korrekt|so|höflich|gutes|verständlich)|stimmt (?:das|der satz|die grammatik)|was (?:heisst|heißt|bedeutet|meint|will|soll) (?:das|es|dies\w*|er|sie|\p{L}+)|was (?:soll|kann|schreib\w*|antworte\w*) ich|wie (?:soll|kann|antworte\w*) ich`),
	oneOf(String.raw`comment (?:dit-on|on dit|dire|écrire|traduire|dirais-tu|répondre)|comment (?:tu )?(?:dis|traduis)|(?:c['’]est|est-ce) (?:\p{L}+ ){0,2}correcte?|que (?:veut|voulait) (?:dire|-il)|qu['’]est-ce que (?:ça|cela|il|elle) (?:veut|voulait)|que (?:dois|puis)-je (?:répondre|écrire)`),
	oneOf(String.raw`(?:pása|pon|corríge|corrige|traduce|tradúce|haz|escríbe|resúme|mejóra)(?:me)?l[oa]|(?:rendi|riscrivi|correggi|traduci|controlla|riassumi|metti)(?:me)?l[oa]|me l[oa] (?:control|corregg|riassum|traduc|rilegg|corrig|resum|revis)\p{L}*|tu me (?:l[ea] )?(?:résum|corrig|tradui|reli)\p{L}*|(?:that|this)['’]?s what (?:i|we|he|she|they)|das (?:will|möchte|soll) ich`),
	oneOf(String.raw`c[óo]mo (?:se )?(?:dice|digo|escribe|escribo|traduce|traduzco|dirías|respondo|contesto)|(?:es|está|suena) (?:\p{L}+ ){0,2}(?:correct[oa]|bien (?:escrito|dicho))|qu[ée] (?:significa|quiere decir|respondo|contesto|le digo)`),
	oneOf(String.raw`come (?:si )?(?:dice|dico|scrive|scrivo|traduce|traduco|diresti|rispondo)|(?:è|suona) (?:\p{L}+ ){0,2}corrett[oa]|(?:che )?cosa (?:significa|vuol dire|vuole dire|rispondo|scrivo)`),
];
/** "Is there a mistake in this?", "Fehler drin?", "Does this line work?" */
const FAULTS = oneOf(String.raw`mistakes?|errors?|typos?|fehler|fautes?|errores|errori|error|errore|sbagli`);
const THIS_TEXT = oneOf(String.raw`(?:this|that|these|dies\w*|der|die|cette|ce|est[ea]|es[ea]|quest[aoe]) (?:\p{L}+ )?(?:${TEXT_NOUN})`);
const asksOfAText = (words: string) => /\?\W*$/u.test(words) && words.length <= 90 && (FAULTS.test(words) || THIS_TEXT.test(words));
/** Somebody else's words, told or left: "A user on our forum posted: …". */
const REPORTS = oneOf(String.raw`(?:posted|commented|complained|replied|texted|emailed|announced|requested|demanded)(?! (?:it|them)(?!\p{L}))|(?:left|sent|gave) (?:me|us) (?:this|a (?:note|message|comment))|(?:comment|review|note|message|mail|letter|post|feedback) (?:\p{L}+ ){0,4}(?:from|by|under|says|reads|said)|(?<!\bi )(?:says|told (?:me|us)|asked (?:me|us))|(?:mir|uns) (?:\p{L}+ ){0,2}(?:geschrieben|gesagt|mitgeteilt)|(?:schreibt|schrieb|meldet|meint|sagt|rief an|ruft an|verlangt)|(?:vient de|m['’]a|nous a) (?:me |nous )?(?:dire|dit|écrit|écrire|demandé|envoyé)|(?:nos|me) (?:dejó|avisó|escribió|dijo|ha (?:dicho|escrito|pedido)|mandó|pidió)|(?:mi|ci) (?:ha|hanno) (?:scritto|detto|chiesto|mandato)`);
/** "Priya: morning all", line after line. */
const CHAT_LINE = /^\s*(?:\[[^\]\n]{1,20}\]\s*|\d{1,2}[:.]\d{2}\s+)?\p{Lu}[\p{L} .'’-]{0,24}:\s\S/gmu;
/** "How would that be in German?", "¿Cómo sería en alemán?" */
const HOW_IN = new RegExp(String.raw`(?<!\p{L})(?:how|what|wie|was|comment|c[óo]mo|come|(?:che )?cosa) (?:\p{L}+ ){1,5}(?:in|en|auf) (?:${LANGUAGE})(?!\p{L})`, "iu");
/** ". In French, please, it's for the sign": no answers for good in that language are asked for. */
const JUST_IN = new RegExp(String.raw`^\W*(?:in|into|to|auf|ins|en|au|al) (?:${LANGUAGE})(?=[,.;:!?]|\s*$)(?!.*(?<!\p{L})(?:from now on|always|ab jetzt|künftig|immer|désormais|toujours|a partir de ahora|siempre|d['’]ora in poi|sempre)(?!\p{L}))`, "iu");
/** "What does my colleague mean?": their words stand right there. */
const MEANS = oneOf(String.raw`mean|means|meant|getting at|trying to say|meint|meinen|sagen will|bedeutet|veut dire|quiere decir|significa|vuol dire|intende`);
const onTheWords = (words: string) => HOW_IN.test(words) || JUST_IN.test(words) || ON_THE_WORDS.some((each) => each.test(words));

/** "Tell Ben that …", "Schreib Rosa, dass …": words that go to somebody else. Never what the room is to tell the person. */
const TO_SOMEBODY = new RegExp(String.raw`^\W*(?:(?:${FILLER})\W+){0,6}(?:(?:tell|let|remind|inform|ask|text|message|e-?mail|write(?: to)?|reply to|answer|sag|sage|schreib\w*|erinner\w*|informier\w*|frag\w*|antworte\w*|richte|teil\w*|dis|dites|écris|réponds|rappelle|demande|dile|diles|dígale|escribe(?:le)?|escríbele|responde(?:le)?|recuérdale|pregúntale|di['’]?|dì|digli|dille|scrivi(?:gli|le)?|rispondi(?:gli|le)?|ricorda) (?:à |a |al |an |to )?(?!(?:me|us|you|yourself|mir|uns|dir|mich|it|this|that|in|as|with|without|and|or|es|das|die|der|den|en|sin|si|se|que|avec|sans|con|senza|always|every|all|only|no|not|nur|nie|immer|ohne|mit)(?!\p{L}))\p{L}+|(?:say|write|reply|answer|add|put|mention|sag|schreib\w*|antworte|ergänze|dis|écris|réponds|ajoute|mets|di|escribe|responde|añade|pon|scrivi|rispondi|aggiungi|metti)(?: \p{L}+){0,6},? (?:that|dass|que|qu['’]|che)(?!\p{L}))`, "iu");
const DICTATES = oneOf(String.raw`(?:write|draft|send|leave|post|schreib\w*|schick\w*|verfass\w*|écris|envoie|escribe|envía|manda|scrivi|invia) (?:(?:me|mir|uns|us) )?(?:\p{L}+ ){0,3}(?:message|mail|e-?mail|note|letter|reply|text|post|sms|nachricht|brief|antwort|notiz|kommentar|messages?|courriel|lettre|réponse|mensaje|correo|carta|respuesta|messaggio|lettera|risposta)(?: \p{L}+){0,5} (?:that|saying|says|dass|que|disant|diciendo|dicendo|che)`);

/** The person will bring a text, or asks for work on one that isn't there yet. */
const WILL_BRING = oneOf(String.raw`(?:the|my) next (?:message|sentence|text|line|thing)|what i (?:send|write|paste|type) next|whatever i (?:send|write|paste|type)|(?:everything|anything|each (?:message|sentence|line)|all) (?:i|that i) (?:\p{L}+ )?(?:send|write|paste|type|say)|i['’]?(?:ll| will|['’]?m going to)? (?:now )?(?:paste|send you|give you|dictate|read you)|(?:something|a (?:few|couple of) \p{L}+|some (?:sentences|lines|text)|a (?:sentence|text|line|paragraph|phrase|message|mail)) (?:for me|to|from|into|in)|(?:die|meine) nächste \p{L}+|(?:den|der) nächsten? \p{L}+|was ich (?:dir )?(?:jetzt|gleich|als nächstes)|ich (?:schick|gebe?|diktier|füg|schreib)\w* (?:dir )?(?:jetzt|gleich)|(?:ora )?ti (?:mando|incollo|scrivo|detto)|te (?:mando|pego|envío|dicto|paso)|je (?:te|t['’]) ?(?:envoie|colle|dicte|donne)|(?:etwas|einen? (?:satz|text)|ein paar sätze)|(?:le|la|mon|ma) prochaine? \p{L}+|une phrase|un texte|quelque chose|ce que je (?:t['’]envoie|vais)|(?:el|la|mi) (?:próxim[oa]|siguiente) \p{L}+|una frase|un texto|algo|lo que (?:te )?(?:mande|envíe|escriba)|(?:il|la|mia|mio) prossim[oa] \p{L}+|un testo|qualcosa|quello che (?:ti )?(?:mando|scrivo)`);
/** The room asks for the text. */
const WAITS_FOR_IT = oneOf(String.raw`(?:paste|send|share|type|drop|give|show)(?: me| it| the| your| them| over)|go ahead|(?:what|which)(?:['’]s| is| are)? (?:the )?(?:first|next|text|sentence|message|one)|(?:i['’]?m )?ready|(?:schick|gib|füg|zeig|sende|schreib)\w* (?:mir|ihn|sie|es|den|die|das)|leg los|her damit|welche[rn]? (?:satz|text)|envoie|colle|vas-y|quelle phrase|envía\w*|pega|mánda\w*|adelante|qué (?:frase|texto)|manda\w*|incolla|invia\w*|quale (?:frase|testo)|dimmi`);
/** "What's the first remark?", "Mandami la prima frase": one of several is to come. */
const FIRST_ONE = oneOf(String.raw`(?:first|next|erste[rns]?|nächste[rns]?|premi[eè]re?|prochaine?|primer[oa]?|próxim[oa]|prim[oa]|prossim[oa]) (?:one|remark|entry|item|bemerkung|remarque|phrase|observación|osservazione|${TEXT_NOUN})`);
/** A room that takes a message as the person's own word says so. */
const HEARD = oneOf(String.raw`understood|got it|noted|will do|sure|okay|ok|alright|no more|no problem|of course|gone|dropped|from now on|i['’]ll|i will|verstanden|alles klar|geht klar|notiert|in ordnung|kein\w*|mach ich|ab jetzt|gern\w*|compris|entendu|d['’]accord|noté|plus de|entendido|de acuerdo|vale|anotado|sin problema|claro|capito|va bene|d['’]accordo|certo|niente più`);
/** Such a message wanted the one before it worked on. */
const MEANT_IT = oneOf(String.raw`i meant|i wanted|i mean|no,|not (?:what|that)|ich meinte|ich wollte|nein,|je voulais|non,|quise decir|quería|intendevo|volevo`);

export interface HandedStretch { from: number; to: number }
export interface HandedMessage { who: string; typed?: string; text: string }

const THANKS = /^\W*(?:please|thanks|thank you|thx|cheers|bitte|danke\w*|merci|s['’]il te plaît|gracias|por favor|grazie|per favore)?(?:\W+\p{L}+){0,2}\W*$/iu;
/** Room for a text before or behind the ask: what is left there says something. */
const says = (words: string) => /\p{L}/u.test(words) && !THANKS.test(words);

/** An ask to work on a text, with nothing that says it lies elsewhere. */
function asksForWork(words: string, file: boolean): boolean {
	if (INTO_A_LANGUAGE.test(words)) return true;
	const [first, any] = [ON_TEXT_FIRST.test(words) || (ASKS_YOU.test(words) && TEXT_WORK.test(words)), ON_ANYTHING_FIRST.test(words) || ASKS_YOU.test(words)];
	if (NAMELESS.test(words) && (first || any)) return !file;
	return first && !NAMED.test(words) && !(file && POINTING.test(words));
}

/** "Five sentences is too tight: …" finds fault with how the room answers. "This sentence is too long: …" and "My mail is too stiff: …" bring a text. */
const FINDS_TOO = new RegExp(String.raw`^(?!.*(?<!\p{L})(?:${POINTS}|an?|one|my|our|his|her|their|the|mein\w*|unser\w*|ein\w*|der|die|den|mon|ma|mes|notre|une?|le|les|mis?|nuestr\w*|una?|el|los|las|mi[oa]|il|gli)(?!\p{L})).*(?<!\p{L})(?:too|zu|trop|demasiad[oa]s?|troppo|not enough|nicht genug)(?!\p{L})`, "iu");

/** Where a text in quotation marks ends that stands right there. */
function quoteEnd(typed: string, at: number): number | undefined {
	const quote = /^\s*(?:["“”„«][^"“”„«»]+["“”»]|['‘‚][^\n]+?['’](?!\p{L}))/u.exec(typed.slice(at));
	return quote ? at + quote[0].length : undefined;
}

/** An ask behind a text stands in its last few parts; a row of dashes has hundreds. */
const CLAUSES_MOST = 8;
const CLAUSE = /[,;]\s+|\s+[–—-]+\s+|\s*→\s*|\s*[([]/gu;

/**
 * The stretches of what a person typed that are only passed through, by its sentences. `file`: something is attached, which
 * "this" then points at.
 */
export function handedOver(typed: string, sentences: readonly HandedStretch[], file = false): HandedStretch[] {
	const found: HandedStretch[] = [];
	if ([...typed.matchAll(CHAT_LINE)].length > 1) return [{ from: 0, to: typed.length }];
	for (const { from, to } of sentences) {
		const words = typed.slice(from, to);
		// The ask first, and the text behind it: "Proofread this. …", "Tell Ben: …".
		const lead = /:(?=\s|["“”„«])|\s(?:=|=>|->|→)\s/u.exec(words);
		const ask = lead ? words.slice(0, lead.index) : words;
		if (lead && (asksForWork(ask, false) || ON_TEXT_FIRST.test(ask) || onTheWords(ask) || TO_SOMEBODY.test(ask) || INTO_A_LANGUAGE.test(ask) || (oneOf(TEXT_NOUN).test(ask) && !FINDS_TOO.test(ask)) || REPORTS.test(ask) || asksOfAText(`${ask}?`) || (ON_ANYTHING_FIRST.test(ask) && POINTING.test(ask)))) found.push({ from: from + lead.index + 1, to: quoteEnd(typed, from + lead.index + 1) ?? typed.length });
		// "Übersetz mir «Bis bald» ins Italienische." holds its text, and what follows is said beside it.
		const holds = /["“”„«»‹›][^"“”„«»‹›]+["“”„«»‹›]/u.test(words);
		const work = !lead && !holds && (asksForWork(words, file) || (!file && (asksOfAText(words) || (/\?\W*$/u.test(words) && onTheWords(words) && (POINTING.test(words) || MEANS.test(words))))) || (/\n$/u.test(words) && !/[.!?]\s*$/u.test(words) && (REPORTS.test(words) || POINTING.test(words))));
		if (work && says(typed.slice(to))) found.push({ from: to, to: typed.length });
		// The text first, and the ask behind it: "…. How do you say that in French?", "…, in German please".
		const starts = [0, ...[...words.matchAll(CLAUSE)].slice(-CLAUSES_MOST).map((cut) => cut.index + cut[0].length)];
		for (const start of starts) {
			const tail = words.slice(start);
			const last = !says(typed.slice(to));
			const about = ((onTheWords(tail) || (!file && asksOfAText(tail))) && (start > 0 || POINTING.test(tail) || FAULTS.test(tail) || HOW_IN.test(tail) || JUST_IN.test(tail)) && !holds) || INTO_A_LANGUAGE.test(tail) || (last && !lead && !holds && asksForWork(tail, file));
			if (about && says(typed.slice(0, from + start))) { found.push({ from: 0, to: from + start }); break; }
		}
		if (TO_SOMEBODY.test(words) || DICTATES.test(words) || REPORTS.test(words)) found.push({ from, to });
	}
	// A quotation mark that is never closed, or a line of code.
	const open = [...typed.matchAll(/[“„«]|(?<![\p{L}\p{N}])"(?=\p{L})/gu)].find((mark) => !/["“”„«»]/u.test(typed.slice(mark.index + 1)));
	if (open) found.push({ from: open.index, to: typed.length });
	const shut = /^[^"“”„«»]*\p{L}[.!?]?["”“»](?![^"“”„«»]*["“”„«»])/u.exec(typed);
	if (shut) found.push({ from: 0, to: shut[0].length });
	for (const code of typed.matchAll(/`[^`]+`/g)) found.push({ from: code.index, to: code.index + code[0].length });
	return found;
}

/** Whether a whole message is one the person said they would bring, or one more of the same. */
export function handedByTurn(rows: readonly HandedMessage[], at: number, sentencesOf: (text: string) => HandedStretch[]): boolean {
	const own = rows[at]!.typed ?? "";
	const before = rows.slice(0, at).reverse(), hers = before.findIndex((row) => row.who === "person");
	const next = rows.slice(at + 1).find((row) => row.who === "person")?.typed ?? "";
	if (next.length <= 200 && MEANT_IT.test(next) && (TEXT_WORK.test(next) || onTheWords(next))) return true;
	if (hers < 0) return false;
	const asked = before[hers]!.typed ?? "", answered = before.slice(0, hers).filter((row) => row.who === "assistant").map((row) => row.text).join("\n");
	if (FIRST_ONE.test(answered) && WAITS_FOR_IT.test(answered)) return true;
	if (WILL_BRING.test(asked) && WAITS_FOR_IT.test(answered)) return true;
	if (!TEXT_WORK.test(asked) && !onTheWords(asked)) return false;
	if (WILL_BRING.test(asked) || WAITS_FOR_IT.test(answered)) return true;
	// After "Translate this: Good morning." a bare sentence may be the next one, unless the room took it as a word to itself.
	// The ask stands at one end of a long message. All of it at once, with a wide gap in it, holds up the app for many seconds.
	const ends = asked.length > 2_000 ? [asked.slice(0, 1_000), asked.slice(-1_000)] : [asked];
	if (sentencesOf(own).length > 1 || !ends.some((end) => handedOver(end, sentencesOf(end)).length)) return false;
	const reply = rows.slice(at + 1).find((row) => row.who === "assistant" || row.who === "person");
	return !(reply?.who === "assistant" && HEARD.test(reply.text));
}

/**
 * Whether anything in a message or right before it speaks of texts, of others' words or of a question: then an AI is asked
 * whose word it is before a rule goes by it. `way`: a rule whose own words for texts, as in "Mails under five sentences",
 * don't count.
 */
export const mayPassThrough = (rows: readonly HandedMessage[], at: number, way = ""): boolean => {
	const nouns = (text: string) => [...text.toLowerCase().matchAll(new RegExp(oneOf(TEXT_NOUN).source, "giu"))].map(([noun]) => noun);
	const own = nouns(way);
	const speaks = (text: string) => TEXT_WORK.test(text) || onTheWords(text) || nouns(text).some((noun) => !own.some((one) => one.startsWith(noun) || noun.startsWith(one)));
	const typed = rows[at]!.typed ?? "", before = rows.slice(0, at).reverse().find((row) => row.who === "person")?.typed ?? "";
	return /[:?"“”„«»‹›`\n]/u.test(typed.trim()) || REPORTS.test(typed) || TO_SOMEBODY.test(typed) || speaks(typed) || speaks(before);
};

// --- what stands before a colon, or beside other work ---------------------------------------

/** "One more thing: the jokes can go." The person's own word goes on behind it. */
const OWN_LEAD = new RegExp(String.raw`^\W*(?:(?:${FILLERS})\W+)*(?:(?:(?:one|two|three|a few|a couple of|some|another|last|other|small|quick|little|more|new)\W+)*(?:things?|points?|changes?|requests?|wish(?:es)?|rules?|favou?rs?|remarks?|news|updates?)(?: \p{L}+){0,4}|p\.?\s?s\.?|btw|by the way|fyi|from now on|for (?:you|your answers)|about your answers|im übrigen|übrigens|(?:noch |nur |kleine |neue |zwei |drei |ein |eine |etwas |was )*(?:sache|bitte|änderung|wunsch|punkte?|dinge|regel|etwas|was|kleinigkeit|neuigkeiten|neues)(?: \p{L}+){0,3}|(?:encore |une? |autre |petite? |dernière |deux )*(?:choses?|changements?|demandes?|points?|nouvelles?)(?: \p{L}+){0,3}|au fait|(?:una? |otra |dos |última |pequeño )*(?:cosas?|cambios?|petición|favor|detalle|novedades)(?: \p{L}+){0,3}|por cierto|(?:una? |altra |due |ultima |piccol[ao] )*(?:cos[ae]|cambiament[oi]|richiesta|favore|novità)(?: \p{L}+){0,3}|a proposito)\s*$`, "iu");
const JOINS = /[,;–—-]\s*(?:and|but|also|oh|plus|so|und|aber|auch|ausserdem|außerdem|et|mais|aussi|y|pero|también|e|ma|anche)(?!\p{L})|\s(?:and|und|et|y|e)\s/iu;

/**
 * Whether a sentence the notes passed over may be the person's own word on a rule: nothing stands in front of it that may
 * hand it over. `on`: whether some words speak of the rule.
 */
export function mayBeOwn(sentence: string, on: (words: string) => boolean): boolean {
	const lead = /:(?=\s)/u.exec(sentence);
	if (lead && !OWN_LEAD.test(sentence.slice(0, lead.index)) && !on(sentence.slice(0, lead.index)) && !JOINS.test(sentence.slice(lead.index + 1))) return false;
	// "Translate the jokes at the end can go into French": the rule's words belong to the work. Beside it stands "…, and the jokes can go".
	if (!ON_TEXT_FIRST.test(sentence)) return true;
	const cut = JOINS.exec(sentence) ?? /[,;]\s/u.exec(sentence);
	return cut !== null && !on(sentence.slice(0, cut.index)) && NAMED.test(sentence.slice(0, cut.index)) && on(sentence.slice(cut.index));
}
