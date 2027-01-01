import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import type { RoomJobView } from "../../../web-server/src/room-jobs/job-view";
import { namesNoAddress } from "../../../web-server/src/names-no-address";
import { asksHowItGoes, lasted, onlyYes, plain, saysNo, sitesAloud, type RoomAsk } from "./spoken-lines";

/**
 * What a conversation says about a room's long jobs, and how it understands an
 * answer to one: a job that needs the person can't wait in silence for someone
 * who isn't looking. Pure, so the smoke checks the words.
 */

type Lines<T = string> = Record<SpokenLanguage, T>;

/** A job as the conversation gets it: with the yes it waits for, read as the chat's own questions are (room-ask.ts). */
export type TalkJob = RoomJobView & { wants?: Pick<RoomAsk, "wants" | "sites" | "name" | "title"> };

/** What a job's name may be cut down to: "the report" is what a person calls "Venue report for Lisbon". */
const THINGS: ReadonlyArray<[RegExp, Lines]> = [
	[/\b(?:report|bericht|rapport|informe)\b/i, { en: "the report", de: "der Bericht", fr: "le rapport", es: "el informe" }],
	[/\b(?:comparison|compare|vergleich\w*|comparaison|comparer|comparación|comparar)\b/i, { en: "the comparison", de: "der Vergleich", fr: "la comparaison", es: "la comparación" }],
	[/\b(?:plan|planning|zeitplan)\b/i, { en: "the plan", de: "der Plan", fr: "le plan", es: "el plan" }],
	[/\b(?:list|liste|lista)\b/i, { en: "the list", de: "die Liste", fr: "la liste", es: "la lista" }],
	[/\b(?:summary|zusammenfassung|résumé|resumen)\b/i, { en: "the summary", de: "die Zusammenfassung", fr: "le résumé", es: "el resumen" }],
	[/\b(?:invitations?|einladung(?:en)?|invitación)\b/i, { en: "the invitation", de: "die Einladung", fr: "l'invitation", es: "la invitación" }],
	[/\b(?:presentation|präsentation|présentation|presentación)\b/i, { en: "the presentation", de: "die Präsentation", fr: "la présentation", es: "la presentación" }],
];

const raised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The job as one says it: "the report", or its whole name where that could be two of them or says nothing. */
export function jobCalled(job: TalkJob, all: readonly TalkJob[], language: SpokenLanguage): string {
	const thing = THINGS.find(([words]) => words.test(job.name));
	if (thing && all.filter((other) => thing[0].test(other.name)).length < 2) return thing[1][language];
	const name = job.name.trim().slice(0, 80);
	return { en: `the job “${name}”`, de: `der Auftrag „${name}“`, fr: `la tâche « ${name} »`, es: `la tarea «${name}»` }[language];
}

const WOULD: Record<Exclude<RoomAsk["wants"], "other" | "computer">, Lines<(who: string, what: string) => string>> = {
	open: { en: (who, what) => `${who} would like to open ${what}.`, de: (who, what) => `${who} möchte ${what} öffnen.`, fr: (who, what) => `${who} aimerait ouvrir ${what}.`, es: (who, what) => `${who} quiere abrir ${what}.` },
	reach: { en: (who, what) => `${who} would like to reach ${what}.`, de: (who, what) => `${who} möchte auf ${what} zugreifen.`, fr: (who, what) => `${who} aimerait accéder à ${what}.`, es: (who, what) => `${who} quiere acceder a ${what}.` },
	command: { en: (who) => `${who} would like to run a command.`, de: (who) => `${who} möchte einen Befehl ausführen.`, fr: (who) => `${who} aimerait lancer une commande.`, es: (who) => `${who} quiere ejecutar un comando.` },
	commands: { en: (who) => `${who} would like to run commands.`, de: (who) => `${who} möchte Befehle ausführen.`, fr: (who) => `${who} aimerait lancer des commandes.`, es: (who) => `${who} quiere ejecutar comandos.` },
	folder: { en: (who) => `${who} needs a folder of yours.`, de: (who) => `${who} braucht einen Ordner von dir.`, fr: (who) => `${who} a besoin d'un de tes dossiers.`, es: (who) => `${who} necesita una carpeta tuya.` },
	connector: { en: (who, what) => `${who} would like to use ${what}.`, de: (who, what) => `${who} möchte ${what} benutzen.`, fr: (who, what) => `${who} aimerait utiliser ${what}.`, es: (who, what) => `${who} quiere usar ${what}.` },
	form: { en: (who, what) => `${who} needs a few details for ${what}.`, de: (who, what) => `${who} braucht noch ein paar Angaben für ${what}.`, fr: (who, what) => `${who} a besoin de quelques informations pour ${what}.`, es: (who, what) => `${who} necesita unos datos para ${what}.` },
};
const NEEDS_YOU: Lines<(who: string) => string> = { en: (who) => `${who} needs your OK.`, de: (who) => `${who} braucht dein Einverständnis.`, fr: (who) => `${who} a besoin de ton accord.`, es: (who) => `${who} necesita tu permiso.` };
/** Without the word "no": said by the voice, it could come back through the microphone and count. */
const ALLOW_OR_NOT: Lines = { en: "Allow it on the screen, or tell me not to.", de: "Erlaube es auf dem Bildschirm, oder lehne einfach ab.", fr: "Autorise-le à l'écran, ou refuse simplement.", es: "Permítelo en la pantalla, o recházalo sin más." };
/** A plan is read before it is started, so its yes stays on the screen too. */
const PLAN_WAITS: Lines<(name: string) => string> = { en: (name) => `The plan for “${name}” is ready. Start it on the screen, or tell me not to.`, de: (name) => `Der Plan für „${name}“ steht. Starte ihn auf dem Bildschirm, oder lehne einfach ab.`, fr: (name) => `Le plan pour « ${name} » est prêt. Lance-le à l'écran, ou refuse simplement.`, es: (name) => `El plan para «${name}» está listo. Inícialo en la pantalla, o recházalo sin más.` };
const ASKS: Lines<(who: string, question: string) => string> = { en: (who, question) => `${who} asks: ${question}`, de: (who, question) => `${who} fragt: ${question}`, fr: (who, question) => `${who} demande : ${question}`, es: (who, question) => `${who} pregunta: ${question}` };
const ORS: Lines = { en: "or", de: "oder", fr: "ou", es: "o" };
/** Said last, so that no option is the voice's last word: right after it, the person's answer in the same words would sound like an echo. */
const WHICH: Lines = { en: "What shall I tell it?", de: "Was soll ich ausrichten?", fr: "Que dois-je répondre ?", es: "¿Qué le digo?" };
const ON_SCREEN: Lines = { en: "Please answer it on the screen.", de: "Bitte antworte auf dem Bildschirm.", fr: "Réponds-y à l'écran.", es: "Respóndela en la pantalla, por favor." };

/** The question of a job, in the sentences it is said in: the first is the question itself. */
export function jobAsksAloud(job: TalkJob, called: string, language: SpokenLanguage): string[] {
	const who = raised(called);
	if (job.card?.kind === "plan") return [PLAN_WAITS[language](job.name.trim().slice(0, 80))];
	if (job.card) {
		const wants = job.wants ?? { wants: "other" as const };
		const what = wants.sites?.length ? sitesAloud(wants.sites, language) : wants.name ?? "";
		const said = wants.wants === "other" || wants.wants === "computer" || (!what && !["command", "commands", "folder"].includes(wants.wants)) ? NEEDS_YOU[language](who) : WOULD[wants.wants][language](who, what);
		return [`${said} ${ALLOW_OR_NOT[language]}`];
	}
	const question = job.question!;
	const asked = ASKS[language](who, /[.?!]$/.test(question.text) ? question.text : `${question.text}?`);
	if (wantsScreen(question)) return [asked, ON_SCREEN[language]];
	if (!question.options?.length) return [asked];
	const options = question.options.map((option) => option.replace(/[.,;]+$/, ""));
	const listed = options.length < 2 ? options[0] : `${options.slice(0, -1).join("; ")}; ${ORS[language]}: ${options.at(-1)}`;
	return [asked, `${raised(listed)}.`, WHICH[language]];
}

/** What a yes would set going for good. A job asks for its real permissions on a card, but it may put one in a question's words. */
const ACTS = /(?:^| )(?:allow\w*|approv\w*|permission|permit\w*|authori[sz]\w*|consent|confirm\w*|send|sending|delet\w*|remov\w*|overwrit\w*|pay|paying|buy|buying|order|ordering|purchas\w*|transfer\w*|publish\w*|post|posting|sign|signing|submit\w*|cancel\w*|share|sharing|erlaub\w*|genehmig\w*|freigeb\w*|bestatig\w*|zustimm\w*|(?:ab|ver)?send\w*|(?:ab|ver)?schick\w*|losch\w*|entfern\w*|uberschreib\w*|(?:be)?zahl\w*|kauf\w*|bestell\w*|uberweis\w*|veroffentlich\w*|unterschreib\w*|stornier\w*|teilen|autoris\w*|permett\w*|permis\w*|envo[iy]\w*|supprim\w*|effac\w*|pa(?:yer|yez|ye|ie|ierai|yerai)|achet\w*|command(?:er|ez)|publi\w*|sign(?:er|ez)|annul\w*|partag\w*|permit\w*|envi\w*|borr\w*|elimin\w*|pag(?:ar|o|a)|compr\w*|pedir|firm\w*|cancel\w*|compart\w*)(?= |$)/;
/** The same without a word for what it does: "Shall I proceed?" is about whatever came before. */
const GO_ON = /(?:^| )(?:(?:shall|should|may|can) (?:i|we) (?:now )?(?:proceed|go ahead|go on|continue|start|do (?:it|that|this))|(?:ok|okay) to (?:proceed|go ahead|continue)|go for it|go ahead|proceed|(?:soll|darf|kann) ich (?:\w+ )?(?:weitermachen|fortfahren|loslegen|anfangen|starten|das (?:so )?(?:machen|tun))|je (?:peux )?(?:continue\w*|lance\w*|commence\w*|procede\w*|le fais)|(?:puis|dois) je (?:continuer|proceder|commencer|le faire|y aller)|on y va|(?:sigo|continuo|procedo|empiezo|adelante|lo hago)|(?:puedo|debo) (?:seguir|continuar|proceder|empezar|hacerlo))(?= |$)/;
/** "Where shall I start?" can't be answered with a yes. */
const OPEN_QUESTION = /^(?:(?:and|und|et|y) )?(?:how|what|which|where|when|who|wie|was|welche\w*|wo|womit|wann|wer|comment|que|qu|quel\w*|ou|quand|par ou|qui|como|cual\w*|donde|por donde|cuando|quien)(?= )/;
const goesOn = (text: string) => text.split(/[.?!,;:]+/).map(plain).some((part) => GO_ON.test(part) && !OPEN_QUESTION.test(part));
const YES_OPTION = /^(?:yes|yep|sure|ok|okay|go ahead|do it|ja|klar|oui|d accord|vas y|si|vale|adelante|claro|allow|approve|confirm|send|delete|pay|buy|erlauben|senden|loschen|autoriser|envoyer|supprimer|permitir|enviar|borrar)(?= |$)/;

/** A permission in the shape of a question, "Shall I send it?" with "Yes, send it": its yes stays on the screen like any other. */
export function wantsScreen(question: NonNullable<TalkJob["question"]>): boolean {
	const options = (question.options ?? []).map(plain);
	return (ACTS.test(plain(question.text)) || goesOn(question.text)) && (options.length === 0 || options.some((option) => YES_OPTION.test(option)));
}

export const STILL_WAITS: Lines<(who: string) => string> = { en: (who) => `${raised(who)} is waiting for your answer.`, de: (who) => `${raised(who)} wartet auf deine Antwort.`, fr: (who) => `${raised(who)} attend ta réponse.`, es: (who) => `${raised(who)} espera tu respuesta.` };
export const TWO_FIT: Lines = { en: "That could be more than one of them. Which one?", de: "Das passt auf mehrere. Welche Antwort?", fr: "Plusieurs réponses conviennent. Laquelle ?", es: "Encajan varias. ¿Cuál?" };
export const NOT_TAKEN: Lines = { en: "That didn't go through. Please answer it on the screen.", de: "Das hat nicht geklappt. Bitte antworte auf dem Bildschirm.", fr: "Ça n'a pas marché. Réponds à l'écran.", es: "No ha funcionado. Responde en la pantalla, por favor." };

/** What was taken as the answer, said back: a wrong one is noticed at once. */
export function taken(answer: string, language: SpokenLanguage): string {
	const words = answer.trim();
	if (words.length > 120) return { en: "Okay, I've passed that on.", de: "Okay, ich habe es ausgerichtet.", fr: "D'accord, c'est transmis.", es: "Vale, se lo he dicho." }[language];
	return `${{ en: "Okay", de: "Okay", fr: "D'accord", es: "Vale" }[language]}: ${words}${/[.?!]$/.test(words) ? "" : "."}`;
}

// ── How a job ended ─────────────────────────────────────────────────────────

const READY: Lines<(who: string) => string> = { en: (who) => `${who} is ready. It's in the chat.`, de: (who) => `${who} ist fertig und steht im Chat.`, fr: (who) => `C'est prêt : ${who}. C'est dans le chat.`, es: (who) => `${who}: ya está en el chat.` };
const SHORT_ONE: Lines = { en: "Shall I tell you the short version?", de: "Soll ich dir die Kurzfassung sagen?", fr: "Je te résume ?", es: "¿Te lo resumo?" };
const STOPPED: Lines<(who: string) => string> = { en: (who) => `${who} couldn't go on.`, de: (who) => `Es ging nicht weiter: ${who}.`, fr: (who) => `Arrêt imprévu : ${who}.`, es: (who) => `No ha podido seguir: ${who}.` };
const REASON_IN_CHAT: Lines = { en: "The reason is in the chat.", de: "Der Grund steht im Chat.", fr: "La raison est dans le chat.", es: "El motivo está en el chat." };

/** A job that ended, told once. The reason is the app's own English sentence, so another language only says where it stands. */
export function jobEndedAloud(job: TalkJob, called: string, language: SpokenLanguage): string[] {
	const who = raised(called);
	if (job.state === "done") return [READY[language](language === "fr" ? called : who), SHORT_ONE[language]];
	const reason = (job.problem ?? "").split(/(?<=[.?!])\s/)[0].trim();
	const tells = language === "en" && reason.length > 0 && reason.length <= 140 && !/could(?: not|n't) go on/i.test(reason);
	return [`${STOPPED[language](language === "en" ? who : called)} ${tells ? reason : REASON_IN_CHAT[language]}`];
}

const SHORT_VERSION: Lines<(what: string) => string> = {
	en: (what) => `Tell me the short version of ${what}.`,
	de: (what) => `Sag mir die Kurzfassung von ${what}.`,
	fr: (what) => `Donne-moi la version courte de ${what}.`,
	es: (what) => `Dime la versión corta de ${what}.`,
};
const NAMED: Lines<(name: string) => string> = { en: (name) => `“${name}”`, de: (name) => `„${name}“`, fr: (name) => `« ${name} »`, es: (name) => `«${name}»` };
const LAST_JOB: Lines = { en: "the job that just ended", de: "dem Auftrag, der eben fertig wurde", fr: "la tâche qui vient de se terminer", es: "la tarea que acaba de terminar" };

/**
 * The message a yes to the short version sends: the room's AI wasn't told what was offered. It goes as the person's own,
 * where an address opens without asking. The AI named the job, so a name with one stays out.
 */
export const shortVersionAsked = (name: string, language: SpokenLanguage): string => SHORT_VERSION[language](namesNoAddress(name) ? NAMED[language](name) : LAST_JOB[language]);

// ── How far a job is ────────────────────────────────────────────────────────

const THE_JOB = "(?:the|this|that|der|die|das|den|dein|dem|le|la|l|el) (?:\\w+ ){0,2}?(?:report|comparison|plan|list|summary|invitation|presentation|job|task|bericht|vergleich|liste|zusammenfassung|einladung|prasentation|auftrag|aufgabe|rapport|comparaison|resume|tache|informe|comparacion|lista|resumen|invitacion|presentacion|tarea)";
const HOW_FAR = new RegExp(`^(?:(?:hey|so|and|okay|ok|und|also|et|alors|y|entonces) )*(?:${[
	`how far is|how far (?:is|are|along is|along are) (?:it|you|things|${THE_JOB})(?: (?:now|along|by now|with (?:it|that|${THE_JOB})))*`,
	`how (?:is|s) ${THE_JOB} (?:going|coming along|getting on|doing)`,
	`how much longer (?:does|will|is) ${THE_JOB}(?: (?:take|need|be))?`,
	`how long (?:does|will) ${THE_JOB}(?: still)? (?:take|need)`,
	`is ${THE_JOB} (?:done|ready|finished)(?: yet| now)?`,
	`(?:any (?:news|progress)|what s new|what about) (?:on|with|from|about)? ?${THE_JOB}`,
	`wie weit (?:ist|bist|seid) (?:es|das|du|ihr|${THE_JOB})(?: (?:jetzt|schon|gerade|damit|mit ${THE_JOB}))*`,
	`(?:wie lange (?:dauert|braucht) ${THE_JOB}(?: noch)?|ist ${THE_JOB} (?:schon )?fertig)`,
	`ou en (?:es tu|est (?:on|ce|${THE_JOB}))|${THE_JOB} (?:est|sera)(?: il| elle)? (?:deja |bientot )?(?:pret|prete|fini|finie|termine|terminee)`,
	`(?:como va|por donde va|cuanto le falta a) ${THE_JOB}|(?:ya )?esta (?:listo|lista|terminado|terminada) ${THE_JOB}`,
].join("|")})$`);

/** "Are you there?" is for the app itself; the rest of what asksHowItGoes knows asks about the work. */
const PRESENT = /^(?:(?:hey|hello|hi|hallo|sorry) )*(?:(?:are )?you |still |bist du |sind sie |tu es |t es |vous etes |estas |sigues |can you |horst )?(?:still |noch |toujours |encore )?(?:there|here|with me|awake|da|la|ahi|hear me|du mich|hallo|hello)(?: still| noch)?$/;

export const asksHowFar = (text: string): boolean => HOW_FAR.test(plain(text)) || (asksHowItGoes(text) && !PRESENT.test(plain(text)));

/** The job a question names, or the only one there is. */
export function jobMeant(text: string, jobs: readonly TalkJob[]): TalkJob | null {
	const thing = THINGS.find(([words]) => words.test(text));
	const named = thing ? jobs.filter((job) => thing[0].test(job.name)) : jobs;
	return named.length === 1 ? named[0] : null;
}

/** How far a job is, from its own steps. */
export function howFarAloud(job: TalkJob, called: string, now: number, language: SpokenLanguage): string {
	const who = raised(called);
	if (job.state === "waiting") return { en: `${who} starts when another job is done.`, de: `${who} beginnt, sobald ein anderer Auftrag fertig ist.`, fr: `${who} commence dès qu'une autre tâche est finie.`, es: `${who} empieza cuando acabe otra tarea.` }[language];
	const at = job.steps.findIndex((step) => step.state === "now");
	const done = job.steps.filter((step) => step.state === "done").length;
	if (at >= 0) {
		const [step, count, text] = [at + 1, job.steps.length, job.steps[at].text.replace(/[.]+$/, "")];
		return { en: `${who} is at step ${step} of ${count}: ${text}.`, de: `${who} ist bei Schritt ${step} von ${count}: ${text}.`, fr: `${who} en est à l'étape ${step} sur ${count} : ${text}.`, es: `${who} va por el paso ${step} de ${count}: ${text}.` }[language];
	}
	if (job.steps.length > 0) return { en: `${who} has ${done} of ${job.steps.length} steps done.`, de: `${who}: ${done} von ${job.steps.length} Schritten sind fertig.`, fr: `${who} : ${done} étapes sur ${job.steps.length} sont faites.`, es: `${who}: ${done} de ${job.steps.length} pasos hechos.` }[language];
	const time = lasted(Math.max(0, now - (job.startedAt ?? job.createdAt)) / 1000, language);
	return { en: `${who} is still being worked on, for ${time} now.`, de: `${who} ist noch in Arbeit, seit ${time}.`, fr: `${who} est en cours, depuis ${time}.`, es: `${who} sigue en marcha, desde hace ${time}.` }[language];
}

// ── An answer to a job's question ───────────────────────────────────────────

const NUMBERS = new Map(Object.entries({
	one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
	eins: 1, zwei: 2, drei: 3, vier: 4, funf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwolf: 12,
	deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
	dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
}));
/** Words that tell no option from another. */
const SMALL = new Set("a an the to of at in on for with and or it is s be that this i we you ll d would d like take want please think then the das der die den dem ein eine einen es ist im am an auf mit fur und oder zu wir ich nehme mochte bitte le la les l un une de du des au a en et ou c est je on prends s il te plait el los las un una del al y o es yo por favor quiero prefiero prefer rather let lets go".split(" "));
/** Whoever says these means less, more or something else than the option they name. */
const TURNS = new Set("not no but except without neither instead both all unless nicht kein keine nein aber ausser ohne statt beide alle weder pas non mais sauf sans ni deux plutot salvo pero sin ambos ambas todos todas ninguno ninguna excepto if wenn si".split(" "));
const YES_WORD = new Set("yes yep yeah yup sure okay ok ja klar oui si vale claro".split(" "));
const NO_WORD = new Set("no nope nah nein nee non".split(" "));

const digits = (word: string) => String(NUMBERS.get(word) ?? word.replace(/^(\d+)(?:st|nd|rd|th|er|e)$/, "$1"));
const wordsOf = (text: string) => plain(text).split(" ").filter(Boolean);
export const telling = (text: string) => { const words = wordsOf(text).map(digits); const kept = words.filter((word) => !SMALL.has(word)); return kept.length > 0 ? kept : words; };

/** How an English word sounds, roughly: the recogniser writes "on site" as "on sight". */
const soundOf = (word: string): string => (/\d/.test(word) ? word : word.replace(/gh(?=t|$)/, "").replace(/^kn/, "n").replace(/^wr/, "r").replace(/^wh/, "w").replace(/ph/g, "f").replace(/ck/g, "k").replace(/c(?=[eiy])/g, "s").replace(/c(?!h)/g, "k").replace(/y/g, "i").replace(/(.)\1/g, "$1").replace(/a[iy]/g, "a").replace(/ea|ie/g, "e").replace(/oa/g, "o").replace(/(?<=..)e$/, ""));

export function near(a: string, b: string): boolean {
	if (a === b) return true;
	if (soundOf(a) === soundOf(b) && soundOf(a).length > 2) return true;
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];
	// A figure is right or it is another one.
	if (short.length < 4 || /\d/.test(a + b)) return false;
	if (long.startsWith(short) && long.length - short.length <= 2) return true;
	const most = short.length >= 8 ? 2 : 1;
	if (long.length - short.length > most) return false;
	let row = Array.from({ length: short.length + 1 }, (_, at) => at);
	for (let i = 1; i <= long.length; i++) {
		const next = [i];
		for (let j = 1; j <= short.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (long[i - 1] === short[j - 1] ? 0 : 1));
		row = next;
	}
	return row[short.length] <= most;
}

const PLACES: ReadonlyArray<RegExp> = [
	/^(?:the |das |die |der |den |le |la |l |el |lo )?(?:first|1st|1|one|erste[rsn]?|eins|premier|premiere|un|une|primer[oa]?|uno)(?: (?:one|option|answer|antwort|reponse|respuesta|opcion))?$/,
	/^(?:the |das |die |der |den |le |la |l |el |lo )?(?:second|2nd|2|two|zweite[rsn]?|zwei|deuxieme|second|seconde|deux|segund[oa]|dos)(?: (?:one|option|answer|antwort|reponse|respuesta|opcion))?$/,
	/^(?:the |das |die |der |den |le |la |l |el |lo )?(?:third|3rd|3|three|dritte[rsn]?|drei|troisieme|trois|tercer[oa]?|tres)(?: (?:one|option|answer|antwort|reponse|respuesta|opcion))?$/,
	/^(?:the |das |die |der |den |le |la |l |el |lo )?(?:fourth|4th|4|four|vierte[rsn]?|vier|quatrieme|quatre|cuart[oa]|cuatro)(?: (?:one|option|answer|antwort|reponse|respuesta|opcion))?$/,
];
const LAST = /^(?:the |das |die |der |den |le |la |l |el |lo )?(?:last|letzte[rsn]?|dernier|derniere|ultim[oa])(?: (?:one|option|answer|antwort|reponse|respuesta|opcion))?$/;
const AROUND = /^(?:(?:um|uh|well|okay|ok|yes|ja|oui|si|i d say|i would say|i think|i ll take|i take|take|let s take|let s go with|go with|say|tell it|ich nehme|nimm|nehmen wir|je prends|prends|disons|elijo|toma|number|option|answer|nummer|antwort|numero|reponse|opcion) )+|(?: (?:please|thanks|thank you|bitte|danke|s il te plait|merci|por favor|gracias|then|dann))+$/g;

const NUMBER_ALONE = /^(?:[1-4]|one|two|three|four|eins|zwei|drei|vier|une?|deux|trois|quatre|un[oa]|dos|tres|cuatro)$/;
const NAMES_PLACE = /(?:^| )(?:number|option|answer|nummer|antwort|numero|reponse|opcion) /;
/** A choice that is a number of something, and not "The one at 5 pm" or "Hotel for 80 €". "One" and "ein" may be no number. */
const IS_NUMBER = /^(?:(?:for|at|um|fur|ab|pour|a|para|las) )*(?:\d|(?:two|three|four|five|six|seven|eight|nine|ten|zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|deux|trois|quatre|cinq|sept|huit|neuf|dix|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)(?: |$))/;
/** "Two" to "4, 6 or 8 people?" is how many, and to "2 or 3 nights?" the first of them: no place in the list, unless both are the same. */
const isAmount = (text: string, options: readonly string[], place: number): boolean =>
	NUMBER_ALONE.test(plain(text).replace(AROUND, "").trim()) && !NAMES_PLACE.test(plain(text)) && options.some((option) => IS_NUMBER.test(plain(option))) && !plain(options[place]).split(" ").includes(String(place + 1));

function placeOf(text: string, count: number): number {
	const words = plain(text).replace(AROUND, "").trim();
	if (LAST.test(words)) return count - 1;
	const at = PLACES.findIndex((place) => place.test(words));
	return at < count ? at : -1;
}

/**
 * Which of a question's options an answer means. `two`: it fits more than one,
 * so it is asked again. `null`: none of them; whoever answers in own words says
 * more than an option does, and gets those words sent as they are.
 */
export function optionOf(text: string, options: readonly string[]): { option: string; plainly: boolean } | "two" | null {
	if (options.length === 0) return null;
	const heard = telling(text);
	if (heard.length === 0) return null;
	// Its very words come first: an option may be called "Two" or "The last one".
	const same = options.filter((option) => plain(option) === plain(text));
	if (same.length === 1) return { option: same[0], plainly: true };
	const [yeses, noes] = [YES_WORD, NO_WORD].map((all) => options.filter((option) => all.has(telling(option)[0])));
	if (onlyYes(text) && yeses.length === 1) return { option: yeses[0], plainly: false };
	if (saysNo(text)?.more === false && noes.length === 1 && !yeses.includes(noes[0])) return { option: noes[0], plainly: false };
	if (onlyYes(text) && options.length > 1) return "two";
	const place = placeOf(text, options.length);
	if (place >= 0 && !isAmount(text, options, place) && !(heard.length === 1 && options.some((option) => telling(option).some((word) => near(word, heard[0]))))) return { option: options[place], plainly: true };
	const fits = options.map((option) => {
		const words = telling(option);
		if (heard.some((word) => TURNS.has(word) && !words.includes(word))) return null;
		const [yes, no] = [heard.some((word) => YES_WORD.has(word)), heard.some((word) => NO_WORD.has(word))];
		const [itsYes, itsNo] = [YES_WORD.has(words[0]), NO_WORD.has(words[0])];
		if ((yes && itsNo) || (no && itsYes)) return null;
		const same = (word: string, all: readonly string[]) => all.some((other) => near(word, other) || (YES_WORD.has(word) && YES_WORD.has(other)) || (NO_WORD.has(word) && NO_WORD.has(other)));
		// "Yes, the second week" to options without a yes in them: it only leads up to the answer.
		const theirs = heard.length > 1 && !itsYes ? heard.filter((word) => !YES_WORD.has(word)) : heard;
		const share = words.filter((word) => same(word, theirs)).length / words.length;
		const known = theirs.filter((word) => same(word, words)).length / theirs.length;
		return known >= 0.5 && (share >= 0.6 || known === 1) ? { option, fit: share + known, known } : null;
	}).filter((fit) => fit !== null).sort((a, b) => b.fit - a.fit);
	// Half of what was said is about something else, unless that is another option.
	if (fits.length === 0 || (fits.length === 1 && fits[0].known <= 0.5)) return null;
	if (fits.length > 1 && fits[0].fit - fits[1].fit < 0.3) return "two";
	const lone = heard.length === 1 && (YES_WORD.has(heard[0]) || NO_WORD.has(heard[0]));
	return { option: fits[0].option, plainly: !lone };
}

const ASKS_BACK = /^(?:(?:and|so|okay|ok|well|wait|sorry|oh|um|uh|erm|er|hm+|und|also|warte|ah|ahm|et|alors|euh|attends|y|espera) )*(?:can|could|would|will|do|does|did|is|are|what|which|who|whose|when|where|why|how|show|tell|write|find|give|make|open|start|look|search|check|compare|please (?:show|tell|write|find|give|make|open|start|look|search|check|compare)|kannst|konntest|wurdest|was|welche\w*|wer|wann|wo|warum|wieso|wie|zeig\w*|sag|schreib\w*|such\w*|gib|mach\w*|offne|starte|peux|pourrais|qu|que|quel\w*|qui|quand|ou|pourquoi|comment|combien|montre|dis|ecris|cherche|donne|fais|puedes|podrias|cual\w*|quien\w*|cuando|donde|como|cuanto\w*|muestra|dime|escribe|busca|dame|haz)(?= |$)/;

/** An answer in own words, as far as that can be heard: neither a question nor a wish to the room. */
export const isOwnAnswer = (text: string): boolean => !/\?["'”’)]*$/.test(text.trim()) && !ASKS_BACK.test(plain(text)) && !onlyYes(text);

/** "Say that again" and "what was the question?" to one that waits. */
const AGAIN = /^(?:what|huh|sorry|pardon|wie|was|hae|quoi|comment|que|como)$|^(?:(?:sorry|pardon|um|what|wie bitte|and|und) ?)*(?:(?:can|could) you )?(?:please )?(?:(?:say|repeat|ask) (?:that|it|the question|this)(?: again| once more)?|(?:what (?:was|is|were|are) (?:the|that|its) (?:question|options?|answers?|choices?))|what (?:does|did) (?:it|the \w+) (?:ask|want|need|want to know)|(?:which|what) (?:page|site|options?)(?: .*)?|pardon|wie bitte|(?:kannst du das |bitte )?(?:noch ?mal|wiederhol\w*)(?: (?:bitte|das|die frage|sagen))*|was (?:war|ist) die frage|was (?:will|fragt|mochte) (?:er|sie|es|der \w+|die \w+)(?: wissen)?|(?:tu peux )?repete\w*(?: (?:la question|ca|s il te plait))*|quelle (?:est|etait) la question|(?:puedes )?rep(?:ite|etir)\w*(?: (?:la pregunta|eso|por favor))*|cual (?:es|era) la pregunta)$/;
export const asksAgain = (text: string): boolean => AGAIN.test(plain(text));
