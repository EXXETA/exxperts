import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { plain, plainOnce } from "./spoken-lines";

/**
 * The end of a conversation, said instead of pressed: whoever talks from the
 * stove has no hand free, and after a goodbye they turn round and talk to
 * somebody else. Only a whole sentence ends it, as "say goodbye to Anna" is a
 * wish. Pure, so the smoke checks the words.
 */

type Lines<T = string> = Record<SpokenLanguage, T>;

/** As the recogniser writes them, too: "bye" comes back as "by", "end the call" as "and the call", "run now, talk to you later" as "run now to talk to you later". */
const BYES = [
	"(?:(?:to|too|till|so) )?good ?bye?", "bye?", "see (?:you|ya)(?: (?:later|soon|tomorrow|then|around|next time))?", "(?:to )?(?:i ll |we ll |let s )?(?:talk|speak)(?: (?:to|with) (?:you|ya))? (?:later|soon|tomorrow|then|again soon)", "catch you later", "good night", "have a (?:nice|good|great|lovely) (?:day|evening|night|one|weekend)",
	"(?:that s|that is|that was|that ll be|that will be) (?:all|it|everything) (?:for (?:today|now|tonight|the moment)|from me|i need(?:ed)?)", "(?:we re|we are|i m|i am) (?:all )?(?:done|finished) (?:for (?:today|now|tonight)|here)",
	"(?:end|stop|finish|close|quit) (?:the|this|our) (?:call|conversation|chat|talk)(?: now)?", "and (?:the )?call(?: now)?", "let s (?:stop here|end (?:it|this) here|leave it there)(?: for (?:today|now))?",
	"t?s?chu(?:ss|s|ß|ssi|si)", "t[uy](?:ss|ß)", "tschau", "ciao", "auf wieder ?(?:sehen|horen)", "bis (?:bald|dann|spater|morgen|gleich|nachher|zum nachsten mal)", "mach s gut", "machs gut", "gute nacht", "schonen (?:tag|abend|feierabend)(?: noch)?",
	"(?:das war s|das wars|das war es|das war alles|das ist alles|das ware? alles|das ware? s) (?:fur (?:heute|jetzt|den moment)|von mir|erst ?mal)", "(?:wir sind|ich bin) fertig fur (?:heute|jetzt)",
	"au revoir", "a (?:bientot|demain|plus tard|plus|tout a l heure|la prochaine)", "bonne (?:nuit|journee|soiree)", "(?:c est|ce sera) (?:tout|fini) (?:pour (?:aujourd hui|le moment|maintenant|ce soir)|de ma part)",
	"adios", "hasta (?:luego|manana|pronto|la proxima|la vista)", "chao", "chau", "nos vemos(?: (?:luego|manana|pronto))?", "(?:eso|esto) (?:es|seria|fue) todo por (?:hoy|ahora)",
].join("|");
/**
 * What the recogniser makes of "call" behind "hang up the", at the end of a
 * breath: nearly any short word that begins like it, a cord, a coat, a cod.
 * What people do hang up isn't in it.
 */
const LIKE_CALL = "(?:(?!(?:coats|cable|cards|cap|caps|cape) ?)[ck][aou][a-z]{1,3}|caller|collar|colou?r|course|copy|goal|gold|hall)";
/**
 * The call itself is to end, said outright: who does it, then what, then when.
 * "I want to hang up the call now", "du kannst den Anruf beenden".
 */
const HANG_UP = [
	["(?:(?:can|could|will|would) you|you can|you may|you should|(?:i think )?(?:we|i) (?:can|should|could)|let s|let us|(?:i|we) (?:want|need|have|d like|would like) to|i (?:want|need|d like|would like) you to|i (?:m|am) (?:going to|gonna)|(?:i|we) (?:ll|will)|i m|i am|time to|go ahead and)(?: (?:just|please|now|also))*",
		`(?:hang|hung|hanging)(?: it)? up(?: (?:(?:on )?(?:the|this|our|my) (?:phone|call|conversation|line|chat)|(?:the|this) ${LIKE_CALL}))?|(?:end|ending|finish|stop|close|quit|leave|exit|terminate|drop|cut|disconnect) (?:the|this|our) (?:(?:phone|voice) )?(?:call|conversation)|(?:end|leave|exit) call|disconnect`,
		"now|here|already|right now|right away|then|again"],
	["(?:(?:kannst|konntest|wurdest) du|du (?:kannst|darfst|sollst)|(?:wir|ich) (?:kann|konnen|will|wollen|mochte|mochten|muss|mussen|werde|sollten?)|lass uns)(?: (?:bitte|jetzt|mal|einfach|gerne?))*",
		"(?:den horer |das telefon )?auflegen|(?:den |diesen |unseren )?(?:anruf|call) beenden|(?:das |dieses |unser )?(?:gesprach|telefonat|telefongesprach) beenden|(?:ich )?l[ae]ge?(?: (?:bitte|jetzt|mal|einfach|den horer|das telefon))* auf|(?:bee?nde|bee?ndet|wende|stopp|stoppe|schliess\\w*)(?: (?:bitte|jetzt|mal|einfach))* (?:den|diesen|das|dieses|unser|unseren) (?:anruf|call|gesprach|telefonat)",
		"jetzt|mal|sofort|hier"],
	["(?:tu peux|peux tu|est ce que tu peux|vous pouvez|pouvez vous|on peut|je (?:veux|voudrais|vais|dois)|il faut)",
		"(?:je )?raccroche[rz]?(?: (?:l appel|le telephone))?|(?:termine|arrete|finis|coupe|quitte)[rz]? (?:l |cet )?appel|(?:terminer|arreter|finir|termine|arrete|finis|coupe)[rz]? (?:la|cette) conversation|(?:mets|mettre) fin a (?:l |cet )?appel",
		"maintenant|tout de suite|la"],
	["(?:puedes|podrias|quiero|queremos|quisiera|voy a|vamos a|podemos|tengo que|me gustaria|hay que)",
		"(?:cuelga|cuelgo|cuelgue|colgar|colguemos)(?: (?:la|esta) llamada| el telefono)?|(?:termina|acaba|corta|finaliza)r? (?:la|esta) (?:llamada|conversacion)",
		"ya|ahora|aqui"],
].map(([who, what, when]) => `(?:(?:${who}) )?(?:${what})(?: (?:${when}))*`).join("|");
/** With a thanks beside it these end a conversation; alone they are said all the time. */
const ENOUGH = "(?:that s|that is|that was|that ll be|that will be) (?:all|it|everything)|(?:we re|we are|i m|i am) (?:all )?(?:done|finished)|das war s|das wars|das war es|das war alles|das ist alles|das ware? alles|c est tout|ce sera tout|(?:eso|esto) (?:es|seria|fue) todo|nada mas|i (?:(?:really )?(?:have to|need to|must|should)|ve (?:really )?got to|got to|gotta) (?:go|run|leave|dash|head off|be off|get going)|ich mu(?:ss|ß) (?:los|weg|gehen|weiter)|je dois (?:y aller|partir)|(?:me )?tengo que ir(?:me)?";
const THANKS = "(?:thanks|thank you|cheers|danke(?: (?:dir|schon|sehr))?|vielen dank|dankeschon|merci|gracias|muchas gracias|mille mercis|merci beaucoup)(?: (?:very much|so much|a lot|for (?:your|the|all your) help|for everything|fur (?:deine|die) hilfe|fur alles|pour (?:ton|votre) aide|pour tout|por (?:tu|la) ayuda|por todo))?";
const POLITE = "(?:okay|ok|alright|all right|right|great|perfect|good|well|so|then|now|please|and|exxperts|everyone|everybody|gut|super|also|alles klar|na dann|dann|jetzt|bitte|und|bon|bien|alors|parfait|s il te plait|et|bueno|vale|pues|perfecto|por favor|y|for now|for today|can you|could you|would you|will you|kannst du|peux tu|puedes)";
const LEAVES = `${BYES}|${HANG_UP}`;
const SAYS_BYE = new RegExp(`^(?:(?:${POLITE}|${THANKS}|${ENOUGH}) )*(?:${LEAVES})(?: (?:${POLITE}|${THANKS}|${ENOUGH}|${LEAVES}))*$`);
/**
 * The same behind one short word that means nothing here: "now, hang up the
 * call" was heard as "Net hang up the call." Not behind one that turns it round
 * or tells of somebody else.
 */
const TURNS_IT = "not?|never|don|dont|didn|he|she|they|who|how|why|when|if|did|does|do|was|nicht|nie|kein\\w*|er|sie|wer|wie|wann|warum|wenn|ne|pas|jamais|il|elle|ils|qui|si|quand|nunca|el|ella|quien|como|cuando";
const HANGS_UP = new RegExp(`^(?:(?:${POLITE}|${THANKS}|${ENOUGH}) )*(?!(?:${TURNS_IT}) |.*(?:hung|hanging|disconnect))[^ ]{1,6} (?:${POLITE} )*(?:${HANG_UP})(?: (?:${POLITE}|${THANKS}|${LEAVES}))*$`);
const HANGS_UP_ALONE = new RegExp(`^(?:(?:${POLITE}|${THANKS}|${ENOUGH}) )*(?:${HANG_UP})(?: (?:${POLITE}|${THANKS}|${ENOUGH}|${LEAVES}))*$`);
/**
 * "Tschüss" comes back as nearly any short word that hisses: Tus, Tys, Twiss,
 * Cys. So it counts beside what is said with it ("Töst, das was", "Danke, Tys"),
 * and alone only in a German call. Never with an a or e in it, or "Danke,
 * Schatz" and "Test" would end one. "Das war Stuss" is an opinion, so "das war"
 * takes the plain word only.
 */
const LIKE_TSCHUSS = "(?:t(?:s?ch|r|w|h)?|s?ch|c|j)(?:[iouy]{1,2}|ie)(?:ss?|ß|z)";
const DAS_WARS = "d[ae]s (?:wars?t?|war s|was|war es)";
const GERMAN_THANKS = "(?:vielen )?dank(?:e(?: (?:dir|schon|sehr))?)?";
const BEFORE_IT = `(?:(?:${POLITE}|${GERMAN_THANKS}|ich muss (?:los|weg|gehen|weiter)) )*`;
const LIKE_BYE_BEFORE = new RegExp(`^${BEFORE_IT}(?:${LIKE_TSCHUSS}t?|t?schi?e?) (?:${DAS_WARS}|bis (?:bald|dann|spater|morgen|gleich|nachher)|${GERMAN_THANKS})(?: (?:${POLITE}|${GERMAN_THANKS}))*$`);
const LIKE_BYE_AFTER = new RegExp(`^${BEFORE_IT}(?:(?:${GERMAN_THANKS}|alles klar|(?:also|na) dann|ich mu(?:ss|ß) (?:los|weg|gehen|weiter)|das (?:warst?|war s|war es)) ${LIKE_TSCHUSS}|ich mu(?:ss|ß) lost? ?s?chu(?:ss|ß)|danket? ?s?t?schu(?:ss|s|ß)|das war tschu(?:ss|s|ß)|${GERMAN_THANKS} ${DAS_WARS})$`);
const LIKE_BYE_ALONE = new RegExp(`^(?:(?:okay|ok|gut|so) )?(?:${LIKE_TSCHUSS}|twist|tschu\\w*|ok[ou]s)$`);
const YES_NO_FIRST = /^(?:(?:yes|yeah|yep|no|nope|hey|stop|just|ja|nein|oui|non|si|que|oh|um|uh) )+/;
const ENOUGH_THANKS = new RegExp(`^(?:${POLITE} )*(?:(?:${THANKS}) (?:${POLITE} )*(?:${ENOUGH})|(?:${ENOUGH}) (?:${POLITE} )*(?:${THANKS}))(?: (?:${POLITE}|${THANKS}))*$`);

export function saysGoodbye(text: string, language?: SpokenLanguage): boolean {
	// "Bye?" is a question about it, and a hum of one letter no farewell.
	const words = plainOnce(text);
	// Said outright it is no question, whatever mark the voice got.
	if (HANGS_UP_ALONE.test(words.replace(YES_NO_FIRST, "")) || HANGS_UP.test(words)) return true;
	if (/\?\s*$/.test(text)) return false;
	// What the recogniser makes of "bye, thank you".
	if (language !== "de" && new RegExp(`^(?:fie|pie|buy|hi) ${THANKS}$`).test(words)) return true;
	if (LIKE_BYE_BEFORE.test(words) || LIKE_BYE_AFTER.test(words) || (language === "de" && LIKE_BYE_ALONE.test(words))) return true;
	return SAYS_BYE.test(words) || ENOUGH_THANKS.test(words);
}

const ASKS_WHEN = /(?:^| )(?:when|how (?:long|soon)|(?:what|which) (?:day|date|time)|tomorrow|wann|wie lange|welche[mnrs]? (?:tag|datum|termin)|morgen|quand|combien de temps|quelle?s? (?:jours?|dates?|heures?)|demain|cuando|cuanto tiempo|que (?:dia|fecha|hora)|manana)(?= |$)/;
/** What to say or write to somebody: any goodbye may be the answer. */
const ASKS_WORDS = /(?:^| )(?:(?:what|how) (?:should|shall|can|do you want|would you like)(?: \S+){0,6} (?:say|tell|write|answer|reply|put|end|close|sign)|(?:was|wie) (?:soll|mochtest|willst|kann)(?: \S+){0,8} (?:sagen|schreiben|antworten|ausrichten|stehen|beenden|enden)|(?:que|comment)(?: \S+){0,6} (?:dire|dise|ecrire|ecrive|repondre|reponde|mettre|mette|finir|finisse)|(?:que|como)(?: \S+){0,6} (?:digo|decir|diga|escribo|escribir|escriba|respondo|responder|responda|pongo|poner|ponga|termino|terminar|termine))(?= |$)/;
const A_TIME = /(?:^| )(?:by then|later|soon|tomorrow|next time|bis|a (?:bientot|demain|plus|tout|la prochaine)|hasta|luego|manana|pronto)(?= |$)/;
const GOODBYE_OUTRIGHT = new RegExp(`(?:^| )(?:good ?bye?|bye|t?s?chu\\w*|tschau|ciao|auf wieder\\w*|au revoir|adios|chao|chau|${ENOUGH})(?= |$)`);
/**
 * Words of a goodbye that may answer what was just asked: "Bis wann brauchst du
 * ihn?" "Bis morgen." They end no call. Only "hang up" does after a question for
 * words, and what can't be a time after one for a time.
 */
export function mayAnswer(question: string, text: string): boolean {
	const asked = plain(question), words = plainOnce(text);
	if (!question.includes("?") || HANGS_UP_ALONE.test(words.replace(YES_NO_FIRST, "")) || HANGS_UP.test(words)) return false;
	return ASKS_WORDS.test(asked) || (ASKS_WHEN.test(asked) && A_TIME.test(words) && !GOODBYE_OUTRIGHT.test(words));
}

/** A word of leaving is in it, however much of the rest was misheard. */
const MAY_LEAVE = new RegExp(`(?:^| )(?:${LIKE_TSCHUSS}|h[aeu]ng\\w*|bye?|good ?bye?|end|ending|stop|close|call|phone|go|leave|auf ?l\\w+|l[ae]g\\w*|anruf|gesprach|beend\\w*|tschu\\w*|raccroch\\w*|appel|revoir|colgar|cuelg\\w*|llamada|adios)(?: |$)`);
/** Asked about, turned round or meant for somebody else. */
const ONLY_NAMED = new RegExp(`^(?:${TURNS_IT}|what|which|where|was|welche|wo|que|quoi|comment|ou|donde)(?: |$)|(?:^| )(?:not|don|never|nicht|pas|nunca|say|tell|write|means?|translate|sag|sagt|schreib|heisst|dis|dit|ecris|di|dice|escribe)(?: |$)`);
const SHORT_GOODBYE = 9;
const ONLY_BYE = new RegExp(`^(?:(?:${POLITE}|${THANKS}|sure|of course|klar|d accord|bien sur|claro) )*(?:${LEAVES})(?: |$)`);
/**
 * The room's AI understood a goodbye that the words alone didn't show: it is
 * told to answer one with nothing but a goodbye (spoken-message.ts). Both sides
 * must fit, or "how do I say goodbye in French?" would end the call.
 */
export function answersGoodbye(asked: string, answer: string): boolean {
	const heard = plain(asked).replace(YES_NO_FIRST, "");
	const words = plain(answer);
	// Heard, "by" may be "bye"; written it is "by Friday".
	return MAY_LEAVE.test(heard) && !ONLY_NAMED.test(heard) && !/(?:^| )by(?: |$)/.test(words) && !/\?\s*$/.test(answer) && words.split(" ").length <= SHORT_GOODBYE && ONLY_BYE.test(words);
}

const BYE: Lines = { en: "Bye.", de: "Tschüss.", fr: "Au revoir.", es: "Adiós." };
const GOES_ON: Lines<(what: string) => string> = { en: (what) => `${what} goes on.`, de: (what) => `${what} läuft weiter.`, fr: (what) => `${what} continue.`, es: (what) => `${what} sigue en marcha.` };
const JOBS_GO_ON: Lines = { en: "The jobs go on.", de: "Die Aufträge laufen weiter.", fr: "Les tâches continuent.", es: "Las tareas siguen en marcha." };
const FINISHED_IN_CHAT: Lines = { en: "I'll finish this in the chat.", de: "Ich mache das im Chat fertig.", fr: "Je finis ça dans le chat.", es: "Termino esto en el chat." };
const STILL_ASKS: Lines = { en: "The question stays on the screen.", de: "Die Frage bleibt auf dem Bildschirm.", fr: "La question reste à l'écran.", es: "La pregunta queda en la pantalla." };

/** What goes on without the person is said first, or they would wonder whether they stopped it. */
export function goodbyeAloud(goesOn: { jobs: readonly string[]; answer: boolean; asks: boolean }, language: SpokenLanguage): string {
	const { jobs } = goesOn;
	const first = goesOn.asks ? STILL_ASKS[language]
		: goesOn.answer ? FINISHED_IN_CHAT[language]
		: jobs.length > 1 ? JOBS_GO_ON[language]
		: jobs.length === 1 ? GOES_ON[language](jobs[0].charAt(0).toUpperCase() + jobs[0].slice(1)) : "";
	return `${first} ${BYE[language]}`.trim();
}
