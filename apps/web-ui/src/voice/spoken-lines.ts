import type { SpokenLanguage } from "../../../web-server/src/voice-language";

/**
 * What the app itself says in a conversation while the room works or waits,
 * and how it understands the few things a person says to the app rather than to
 * the room: how it is going, a no to a question, a yes that only counts on the
 * screen. Pure, so the smoke checks the words.
 */

type Lines<T = string> = Record<SpokenLanguage, T>;

/** What a waiting question wants, as far as it can be said in one breath; the rest is read on the screen. */
export type RoomAsk = {
	id: string;
	wants: "open" | "reach" | "command" | "folder" | "commands" | "computer" | "connector" | "form" | "other";
	/** The sites it would open or reach. */
	sites?: readonly string[];
	/** The connector's name. */
	name?: string;
	/** The question as the screen words it, in English. */
	title?: string;
	/** Answers it with a no, as its own button does; none for a question that has no such button. */
	no: (() => void) | null;
};

const ANDS: Lines = { en: "and", de: "und", fr: "et", es: "y" };
const DOTS: Lines = { en: "dot", de: "Punkt", fr: "point", es: "punto" };
/** More sites than this and a listener has forgotten the first. */
const SITES_NAMED = 3;

export function sitesAloud(sites: readonly string[], language: SpokenLanguage): string {
	const more: Lines = { en: `${sites.length} sites`, de: `${sites.length} Websites`, fr: `${sites.length} sites`, es: `${sites.length} sitios` };
	if (sites.length > SITES_NAMED) return more[language];
	// Whole, with every dot: "paypal" alone would hide whose address it is.
	const names = sites.map((site) => site.slice(0, 60).split(".").join(` ${DOTS[language]} `));
	return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${ANDS[language]} ${names.at(-1)}`;
}

const WANTS: Record<RoomAsk["wants"], Lines<(what: string) => string>> = {
	open: { en: (what) => `I'd like to open ${what}.`, de: (what) => `Ich möchte ${what} öffnen.`, fr: (what) => `J'aimerais ouvrir ${what}.`, es: (what) => `Quiero abrir ${what}.` },
	reach: { en: (what) => `A command wants to reach ${what}.`, de: (what) => `Ein Befehl möchte auf ${what} zugreifen.`, fr: (what) => `Une commande veut accéder à ${what}.`, es: (what) => `Un comando quiere acceder a ${what}.` },
	command: { en: () => "I'd like to run a command. It's on the screen.", de: () => "Ich möchte einen Befehl ausführen. Er steht auf dem Bildschirm.", fr: () => "J'aimerais lancer une commande. Elle est à l'écran.", es: () => "Quiero ejecutar un comando. Está en la pantalla." },
	folder: { en: () => "I need a folder of yours for that.", de: () => "Dafür brauche ich einen Ordner von dir.", fr: () => "Pour cela, il me faut un de tes dossiers.", es: () => "Para eso necesito una carpeta tuya." },
	commands: { en: () => "I'd like to run commands in this room.", de: () => "Ich möchte in diesem Raum Befehle ausführen.", fr: () => "J'aimerais lancer des commandes dans ce salon.", es: () => "Quiero ejecutar comandos en esta sala." },
	computer: { en: () => "For that I need a small computer of my own, where I can install a program.", de: () => "Dafür brauche ich einen kleinen eigenen Computer, auf dem ich ein Programm installieren kann.", fr: () => "Pour cela, il me faut un petit ordinateur à moi, où installer un programme.", es: () => "Para eso necesito un pequeño ordenador propio, donde instalar un programa." },
	connector: { en: (what) => `I'd like to use ${what}. What I'd send is on the screen.`, de: (what) => `Ich möchte ${what} benutzen. Was ich senden würde, steht auf dem Bildschirm.`, fr: (what) => `J'aimerais utiliser ${what}. Ce que j'enverrais est à l'écran.`, es: (what) => `Quiero usar ${what}. Lo que enviaría está en la pantalla.` },
	form: { en: (what) => `${what} needs a few details from you, on the screen.`, de: (what) => `${what} braucht noch ein paar Angaben von dir, auf dem Bildschirm.`, fr: (what) => `${what} a besoin de quelques informations, à l'écran.`, es: (what) => `${what} necesita unos datos, en la pantalla.` },
	other: { en: () => "I have a question for you on the screen.", de: () => "Ich habe eine Frage auf dem Bildschirm.", fr: () => "J'ai une question à l'écran.", es: () => "Tengo una pregunta en la pantalla." },
};

/** The question, and how to answer it. A yes stays on the screen: a misheard one can't be taken back. */
export function askAloud(ask: RoomAsk, language: SpokenLanguage): string {
	const what = ask.sites?.length ? sitesAloud(ask.sites, language) : ask.name ?? "";
	const inItsWords = ask.wants === "other" && language === "en" && ask.title && ask.title.length <= 120 ? ask.title : "";
	const wants = inItsWords || (what || !["open", "reach", "connector", "form"].includes(ask.wants) ? WANTS[ask.wants] : WANTS.other)[language](what);
	// Without the word "no" itself: said by the voice, it could come back through the microphone and count.
	const how: Lines = ask.no
		? { en: "Allow it there, or tell me not to.", de: "Erlaube es dort, oder lehne einfach ab.", fr: "Autorise-le à l'écran, ou refuse simplement.", es: "Permítelo ahí, o recházalo sin más." }
		: { en: "Please answer it there.", de: "Bitte antworte dort.", fr: "Réponds-y à l'écran.", es: "Respóndela ahí, por favor." };
	const howOnScreen: Lines = { ...how, en: how.en.replace("there", "on the screen"), de: how.de.replace("dort", "auf dem Bildschirm"), es: how.es.replace("ahí", "en la pantalla") };
	// "There" needs a screen named before it.
	return `${wants} ${(/screen|Bildschirm|pantalla/.test(wants) ? how : howOnScreen)[language]}`;
}

/** With the reason the first time: without one it sounds like a fault. */
const YES_AND_WHY: Lines = {
	en: "A yes only counts on the screen, because a voice could be anyone's. I'll wait.",
	de: "Ein Ja zählt nur auf dem Bildschirm, denn eine Stimme könnte jeder sein. Ich warte.",
	fr: "Un oui ne compte qu'à l'écran, car une voix peut être celle de n'importe qui. J'attends.",
	es: "Un sí solo cuenta en la pantalla, porque una voz puede ser de cualquiera. Espero.",
};
const YES_IS_ON_SCREEN: Lines = {
	en: "The yes has to be on the screen. I'll wait.",
	de: "Das Ja bitte auf dem Bildschirm. Ich warte.",
	fr: "Le oui, c'est à l'écran. J'attends.",
	es: "El sí, en la pantalla. Espero.",
};
export const yesIsOnScreen = (language: SpokenLanguage, why: boolean): string => (why ? YES_AND_WHY : YES_IS_ON_SCREEN)[language];
/** Words that choose among the question's buttons: only a hand can. */
export const CHOOSE_ON_SCREEN: Lines = { en: "That one is for the screen. I'll wait.", de: "Das geht nur auf dem Bildschirm. Ich warte.", fr: "Ça, c'est à l'écran. J'attends.", es: "Eso es en la pantalla. Espero." };
export const TAKEN_AS_NO: Lines = { en: "Okay, I won't.", de: "Okay, ich lasse es.", fr: "D'accord, je ne le fais pas.", es: "Vale, no lo hago." };
/** Words that wait for the running job to end, so it isn't lost for them. */
export const AFTER_THIS: Lines = { en: "Right after this.", de: "Gleich danach.", fr: "Juste après.", es: "Justo después." };

export function lasted(seconds: number, language: SpokenLanguage): string {
	// Nobody counts seconds: tens, then minutes.
	const [count, minutes] = seconds < 90 ? [Math.max(10, Math.round(seconds / 10) * 10), false] : [Math.round(seconds / 60), true];
	const units: Lines<[string, string, string]> = { en: ["seconds", "minute", "minutes"], de: ["Sekunden", "Minute", "Minuten"], fr: ["secondes", "minute", "minutes"], es: ["segundos", "minuto", "minutos"] };
	const [many, one, more] = units[language];
	return `${count} ${!minutes ? many : count === 1 ? one : more}`;
}

const lowered = (step: string) => step.charAt(0).toLowerCase() + step.slice(1);
const raised = (step: string) => step.charAt(0).toUpperCase() + step.slice(1);

const STILL_THINKING: Lines<string[]> = {
	en: ["Still thinking.", "Bear with me.", "This one needs a moment."],
	de: ["Ich überlege noch.", "Einen Augenblick noch.", "Das braucht einen Moment."],
	fr: ["Je réfléchis encore.", "Encore un instant.", "Il me faut un moment."],
	es: ["Sigo pensando.", "Un momento más.", "Esto necesita un momento."],
};
const STILL_AT_IT: Lines<string[]> = {
	en: ["This takes a little longer.", "I'm still on it."],
	de: ["Das dauert noch ein bisschen.", "Ich bin noch dran."],
	fr: ["Ça prend un peu de temps.", "J'y suis encore."],
	es: ["Esto tarda un poco.", "Sigo en ello."],
};
/**
 * Said by itself in a long silence, for the `time`-th time in this answer.
 * `step` is what runs, as filler.ts says it; empty while the room only thinks.
 * What it does is said once: after that the same words would be a machine's.
 */
export function stillOn(step: string, language: SpokenLanguage, time = 0): string {
	const lines = step ? STILL_AT_IT[language] : STILL_THINKING[language];
	if (!step || time !== 0) return lines[time % lines.length];
	return { en: `Still ${lowered(step)}`, de: `Noch dabei: ${step}`, fr: `Toujours en cours : ${step}`, es: `Sigo en ello: ${step}` }[language];
}

/** The answer to "are you still there?" and "how long will it take?": nothing is asked of the room, which goes on working. */
export function howItGoes(step: string, seconds: number, language: SpokenLanguage): string {
	const doing: Lines = step
		? { en: raised(step), de: raised(step), fr: raised(step), es: raised(step) }
		: { en: "I'm thinking.", de: "Ich überlege.", fr: "Je réfléchis.", es: "Lo estoy pensando." };
	// How long it has been is news only once it is long.
	const time = seconds < 45 ? "" : { en: `It's been ${lasted(seconds, language)}.`, de: `Seit ${lasted(seconds, language)}.`, fr: `Depuis ${lasted(seconds, language)}.`, es: `Llevo ${lasted(seconds, language)}.` }[language];
	return `${{ en: "Yes, I'm here.", de: "Ja, ich bin da.", fr: "Oui, je suis là.", es: "Sí, aquí estoy." }[language]} ${doing[language]} ${time}`.trim();
}

export const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");

/**
 * The same with a phrase said over and over kept four times. Out of noise the
 * recogniser writes "bye" forty times, and each one doubled how long it took to
 * see whether that is a goodbye.
 */
export const plainOnce = (text: string) => plain(text).replace(/(?<=^| )(\S+(?: \S+){0,11}?)(?: \1){4,}(?= |$)/g, "$1 $1 $1 $1");

// Whole sentences only: "how long is the flight?" is for the room.
const HOW_IT_GOES = new RegExp(`^(?:(?:hey|hello|hi|hallo|sorry|so|and|okay|ok|um|und|also|et|alors|y|entonces|exxperts) )*(?:${[
	"(?:are )?you (?:still )?(?:there|here|with me|on it|working|working on it|awake)(?: still)?",
	"still (?:there|on it|working)(?: on it)?",
	"how (?:much longer|long)(?: (?:will|does|is|do|until|till|it|this|that|you|ll|s|still|going to|gonna|take|need|be|more|now|to go|left))*",
	"how (?:is it|s it|are you|are things|is that) (?:going|coming along|getting on|doing)(?: with (?:it|that))?",
	"how far (?:is(?: it)?|are you|along (?:is it|are you))(?: (?:now|along|by now|with (?:it|that)))*",
	"what are you (?:still )?doing(?: right now| now)?",
	"(?:is it|is that|is this|are you) (?:all )?(?:done|ready|finished)(?: yet| now)?",
	"any (?:news|progress)(?: yet)?",
	"can you (?:still )?hear me",
	"hallo|hello",
	"(?:bist du |sind sie )?noch (?:da|dran|dabei)",
	"wie lange (?:(?:dauert|brauchst|geht|das|du|es|noch|denn|etwa) ?)*",
	"was machst du(?: (?:gerade|da|jetzt))*",
	"(?:bist du |ist es |ist das )?(?:schon |bald )?(?:fertig|so weit|soweit)",
	"wie weit (?:bist du|ist (?:es|das))(?: (?:schon|jetzt|damit))*",
	"horst du mich(?: noch)?",
	"(?:tu es |t es |vous etes )?(?:toujours|encore) la",
	"(?:ca prend |il faut |il te faut |encore )?combien de temps(?: (?:encore|ca prend|il faut|il te faut|ca va prendre))*",
	"(?:qu est ce que tu fais|que fais tu|tu fais quoi)(?: la)?",
	"(?:c est|tu as|est ce) (?:deja |bientot )?(?:fini|pret|termine)",
	"ou en es tu",
	"(?:sigues|estas|todavia estas) (?:ahi|en ello)(?: todavia)?",
	"cuanto (?:(?:tiempo|falta|tarda|tardas|vas a tardar|queda|mas) ?)+",
	"que (?:estas haciendo|haces)(?: ahora)?",
	"(?:ya )?(?:esta|has|estas) (?:listo|lista|terminado)(?: ya)?",
	"como va(?: eso)?",
].join("|")})$`);

export const asksHowItGoes = (text: string): boolean => HOW_IT_GOES.test(plain(text));

/** "Now leave it" is how the recogniser writes a quick "No, leave it". */
const FILLS = "(?:(?:um|uh|oh|okay|ok|well|ah|hm+|hey|now) )*";
const A_NO = [
	"no", "nope", "nah", "never", "no way", "leave (?:it|that|them)(?: alone)?", "skip (?:it|that|them)", "absolutely not", "not to", "not now", "not this time", "better not", "rather not", "i d rather not", "please don t", "don t", "don t do (?:it|that|this)", "do not do (?:it|that)", "(?:do not|don t|dont|never) (?:you )?(?:open|allow|send|run|use|visit|reach|start|load|access|go to|click|let|try|accept) ?(?:it|that|this|them|em|those|these|any|anything|all|the|of|three|two|both|page|pages|site|sites|website|websites|link|links|address|addresses|command|commands|folder|connector|file|files|one|ones|now|yet|today|please| )*", "do not", "i don t want (?:it|that|this|you to)", "i refuse", "refuse(?: it)?", "deny(?: it)?", "decline(?: it)?",
	"nein", "nee", "niemals", "auf keinen fall", "lieber nicht", "bitte nicht", "jetzt nicht", "nicht jetzt", "lass es", "lass das", "(?:bitte )?(?:offne|erlaube|schick|sende|benutze|starte|mach) (?:(?:es|das|die|sie|den|diese|dieses|keine|keinen|seite|seiten|website|websites|link|links|befehl|bitte|jetzt|alle) )*nicht(?: (?:offnen|erlauben|schicken|senden|bitte))?", "(?:bitte )?(?:nicht|nichts|keine?) (?:offnen|erlauben|machen|schicken|senden|benutzen)", "das will ich nicht", "will ich nicht", "(?:ich )?lehne?(?: ich)?(?: (?:es|das))?(?: einfach)? ab", "ablehnen", "abgelehnt",
	"non", "jamais", "pas maintenant", "surtout pas", "laisse tomber", "(?:je )?refuse(?: ca)?", "je ne veux pas", "ne (?:le )?fais pas ca", "(?:ne |n )?(?:(?:le|la|les|l) )?(?:ouvre|autorise|envoie|lance|utilise)[sz]? pas(?: (?:ca|cette page|ces pages|la page|les pages|ce site|ces sites|s il te plait))*",
	"nunca", "mejor no", "ahora no", "dejalo", "no quiero", "no lo hagas", "no (?:(?:lo|la|los|las) )?(?:abras?|permitas|envies|uses|ejecutes)(?: (?:eso|esa pagina|esas paginas|la pagina|las paginas|ese sitio|esos sitios|por favor))*", "de ninguna manera", "rechazalo", "(?:lo )?rechazo", "rechaza",
].join("|");
const WITH_A_NO = "(?:thanks|thank you|danke|merci|gracias|please|bitte|s il te plait|por favor|stop|forget it|forget that|never mind|vergiss es|it|that|them)";
/** "No, don't open them" as the recogniser writes it when it is said quickly: "Now to open them", "No, done open them". */
const NO_DONT = "(?:no|now|not|know|nor|dont|don) (?:to|too|two|don|done|down|don t|dont|do|do not|not|not to) (?:open|allow|send|run|use|visit|do|start|load|go)(?: (?:it|that|this|them|em|those|these|the|page|pages|site|sites|command|please|now))*";
/** A no and nothing else. */
const ONLY_NO = new RegExp(`^${FILLS}(?:(?:${A_NO})(?: (?:${A_NO.replaceAll("(?: it)?", "")}|${WITH_A_NO}))*|${NO_DONT})$|^${NO_DONT}$`);
/** A no with more behind it: the recogniser writes the comma one hears. Without it, "no" begins all kinds of sentences, "no sé" and "no olvides la música" among them. */
const NO_THEN = new RegExp(`^${FILLS.replaceAll(") )*", ")[\\s,.]+)*")}(?:${A_NO.replace("| )*", "|[\\s'])*").replaceAll(" ", "[\\s']+")})(?:[,.!;:]+|\\s[–-])\\s*(.+)$`);
/** "No problem, go ahead" is a yes in the shape of a no; "don't worry" and "no idea" are none either. */
const NO_THAT_IS_NONE = new RegExp(`^${FILLS}(?:no (?:problem|worries|doubt|idea|clue|matter|need|hay problema|pasa nada|te preocupes|se|lo se)|don t worry|kein problem|pas de (?:probleme|souci)|ne t inquiete)(?= |$)`);
const ALLOWS = /(?:^| )(?:allow|go ahead|it s fine|that s fine|do it|erlaub\w*|mach (?:es|das|ruhig)|autorise|vas y|adelante|permitelo|hazlo)(?= |$)/;

/** A no to a waiting question, and whether more was said with it, which is for the room. */
export function saysNo(text: string): { more: boolean } | null {
	const words = plainOnce(text);
	if (NO_THAT_IS_NONE.test(words)) return null;
	if (ONLY_NO.test(words)) return { more: false };
	const then = NO_THEN.exec(text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").trim());
	return then && !ALLOWS.test(plain(then[1])) ? { more: true } : null;
}

/** A no and a yes in one breath, "no, it's fine, allow it": asked again rather than guessed. */
export const saysBoth = (text: string): boolean => /^(?:no|nein|non|nope)(?= )/.test(plain(text)) && ALLOWS.test(plain(text));

const STOPS_IT = new RegExp(`^(?:(?:no|nein|non|hey|okay|ok|please|bitte|oh|and|und|so|just|can you|could you|kannst du|tu peux|puedes) )*(?:${[
	"stop", "stopp", "halt", "cancel", "abort", "quit", "enough", "that s enough", "forget (?:it|that)", "never mind",
	"abbrechen", "brich (?:es |das )?ab", "hor auf", "aufhoren", "schluss", "genug", "das reicht", "vergiss es",
	"arretez?", "annule[zr]?", "laisse tomber", "ca suffit",
	"para", "parar", "detente", "cancela(?:lo)?", "basta", "olvidalo",
].join("|")})(?: (?:it|this|that|everything|please|now|right now|there|working|working on it|the (?:job|work)|thanks|thank you|es|das|damit|bitte|jetzt|sofort|danke|ca|tout|maintenant|s il (?:te|vous) plait|merci|todo|eso|ya|ahora|por favor|gracias|stop|stopp|halt))*$`);

/** Ends what the room does. Only a whole sentence does: "cancel the Friday booking" is a wish, and "halt mich auf dem Laufenden" another. */
export const saysStop = (text: string): boolean => STOPS_IT.test(plain(text));

const YES_WORDS = new Set("yes yep yeah yup sure okay ok fine right please go ahead do it that them those these this allow allowed open opened confirm confirmed approve approved agreed accept absolutely definitely certainly exactly correct perfect great good alright of course by all means thanks thank you can may could should just time once now i ll m s am is be works sounds with for me the all both three two one page pages site sites website websites room always everything i d like would love want to be happy no problem worries carry on continue proceed ja jawohl klar gerne gern bitte mach mache macht das es sie die den ist sind geht ok einverstanden erlaube erlaubt erlauben darfst kannst du in ordnung los passt genau richtig natuerlich naturlich sicher gut super alles seite seiten offne offnen diesmal einmal immer ruhig nur zu danke kein oui d accord vas y allez autorise autoriser ouvre bien sur c est bon ca me va parfait exact s il te plait te l la le les page pages tu peux merci fais je veux si vale adelante claro permitelo permito permite hazlo abrelo abre abrela por favor de acuerdo esta bien perfecto correcto puedes eso gracias supuesto".split(" "));
const YES_BEGINS = /(?:^| )(?:yes|yep|yeah|yup|sure|okay|ok|fine|alright|absolutely|definitely|certainly|of course|go ahead|by all means|allow|approved?|agreed|confirm(?:ed)?|do it|proceed|open|ja|jawohl|klar|gerne?|einverstanden|erlaub(?:e|t|en)|mach|in ordnung|passt|naturlich|oui|d accord|vas y|autorise|ouvre|c est bon|bien sur|si|vale|adelante|claro|permitelo|permito|hazlo|abrelo|de acuerdo|por supuesto)(?= |$)/;

/** A yes and nothing else: there is nothing in it for the room to hear. */
export function onlyYes(text: string): boolean {
	const words = plain(text);
	return YES_BEGINS.test(words) && words.split(" ").every((word) => YES_WORDS.has(word)) && saysNo(text) === null;
}

const YES_FIRST = /^(?:(?:um|uh|oh|hm+|well|ah|so) )*(?:yes|yep|yeah|yup|sure|of course|absolutely|go ahead|allow|approved?|ja|jawohl|klar|gerne|naturlich|einverstanden|erlaube|oui|d accord|vas y|bien sur|autorise|si|vale|claro|adelante|permitelo|por supuesto)(?= |$)/;
const AND_THEN = /[\s,.;!]+(?:and|und|et|y|then|dann|puis|luego|but|aber|mais|pero)\s+(?:also\s+|then\s+|dann\s+|auch\s+)?(.+)$/i;
/** Wishes with a yes before them, "yes, and book the hotel": the yes is told where it counts, and these words are for the room. */
export function saysYesAnd(text: string): { rest: string } | null {
	if (!YES_FIRST.test(plain(text))) return null;
	const rest = AND_THEN.exec(text)?.[1]?.trim() ?? "";
	return { rest: rest.split(/\s+/).length > 2 && !onlyYes(rest) ? rest : "" };
}

const CHOOSES = new Set("only just the a first second third last one two three this that these those them it other others none neither rest for room always every each not and or but once time times today nur das die der den ersten erste zweite dritte letzte eine einen andere anderen diesen diese dieses immer raum und oder aber nicht seulement juste le la les premier premiere deuxieme troisieme dernier derniere autre autres celui celle ci toujours pour cette cet ce fois et ou mais pas solo el los las primero primera segundo segunda tercero ultima ultimo otro otra este esta estos siempre para sala y o pero page pages site sites seite seiten pagina paginas".split(" "));
/** "Only the first one", "for this room": an answer to the question's buttons, which means nothing to the room once it is over. */
export function onlyChooses(text: string): boolean {
	const words = plain(text).split(" ").filter(Boolean);
	return words.length > 1 && words.length <= 8 && words.every((word) => CHOOSES.has(word) || YES_WORDS.has(word));
}
