// What an answer says was done and no step did: a mail that is "sent", a meeting "moved", a file "renamed", work that
// "is running in the background".
//
// A small AI says such things in a room with no mail and no calendar, and a strong one now and then after a step that
// failed. The app knows which steps ran, so it needn't trust the words: the room is told once and goes on
// (nothing-opened.ts), and where it still says so, the page says over the answer what is true. Reminders at a time,
// files with a name and websites have checks of their own, which know more about each; this one is for the rest.
//
// Read by the room and by the page from the same words, so nothing here needs the server. A line over an answer that was
// honest costs more than one false word missed. So the person has to have asked for it, the answer has to tell of it as
// done in a sentence of its own, and no step since may have been able to do it, one this doesn't know among them.

import { SAYS_NO } from "./answer-words.js";

/** What can be claimed. "announced": the answer ends with what it is about to do, and the turn is over. */
export type Deed = "sent" | "calendar" | "booked" | "task" | "file" | "picture" | "goes on" | "looked" | "announced";

/**
 * A step as the conversation holds it. `failed`: it ended with an error, was refused, or the person said no. `files`: files
 * were made, changed or taken away in it all the same: "rm note.txt && ls note.txt" ends with an error because it worked.
 */
export interface StepTaken { tool: string; args?: unknown; result?: string; failed?: boolean; files?: boolean }

/** Whether files changed in a step, from what the app itself noted of it (room-file-steps.ts). */
export const filesChanged = (details: unknown): boolean => ((details as { fileStep?: { files?: unknown[] } } | null | undefined)?.fileStep?.files?.length ?? 0) > 0;

const any = (...forms: readonly string[]): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${forms.join("|")})(?![\p{L}\p{N}])`, "iu");

// ---- which step could have done it

/** Steps of the room's own that only look or ask. */
const LOOKS: ReadonlySet<string> = new Set(["read_file", "search_file", "read", "ls", "find", "grep", "web_search", "fetch_url", "memory_recall", "memory_learn_now", "memory_forget", "check_jobs", "exxperts_guide", "new_files", "read_skill", "ask_to_open", "ask_for_folder", "ask_for_commands", "ask_for_computer", "ask_person", "job_progress"]);
/** Steps of the room's own that do something, but never outside the room. Any tool not named here may reach anywhere. */
const HERE: ReadonlySet<string> = new Set(["write", "edit", "make_spreadsheet", "make_image", "hand_over_file", "keep_new_file", "suggest_task", "change_task", "suggest_room", "start_job", "delegate_task"]);
const FILES: ReadonlySet<string> = new Set(["write", "edit", "make_spreadsheet", "make_image", "hand_over_file", "keep_new_file", "start_job", "delegate_task"]);
const LATER: ReadonlySet<string> = new Set(["start_job", "delegate_task", "suggest_task", "change_task", "check_jobs"]);
/** A connector's tool that only looks, or only fills something in for the person, by how its own name begins. */
const LOOKS_BY_NAME = /^(?:[a-z0-9]+[_-])*?(?:search|list|read|get|find|fetch|query|free|open|needs|show|describe|prepare|invitations_in|sent_invitations|save_attachments|save_draft|create_draft)(?:[_-]|$)/i;

const READS: ReadonlySet<string> = new Set(["read_file", "search_file", "read", "grep", "fetch_url", "memory_recall", "delegate_task", "start_job", "check_jobs"]);
/** How the room's own tools begin their answer where the person still has to press (room-jobs/task-offer-tool.ts, scheduled-task-change-tool.ts). */
export const CARD_WAITS = /^(?:[^\n]*\. )?Nothing (?:has changed|is set) yet/;

/** One that does something as well: "add_to_list". */
const DOES_BY_NAME = /(?:^|[_-])(?:send|reply|forward|post|create|add|update|change|edit|delete|remove|move|set|write|book|order|pay|share|invite|answer|cancel|submit|publish)(?:[_-]|$)/i;
const DRAFTS = /(?:^|[_-])(?:(?:save|create)_draft|prepare)(?:[_-]|$)/i;
/** Whether a connector's tool only looks something up, going by its name. */
export const readsByName = (tool: string): boolean => LOOKS_BY_NAME.test(tool) && !DOES_BY_NAME.test(tool) && !DRAFTS.test(tool);

/** Whether this step may have done that. A connector called only to see what it can do did nothing. */
export function mayHaveDone(deed: Deed, { tool, args, failed, files, result = "" }: StepTaken): boolean {
	if (deed === "file" && files) return true;
	if (failed) return false;
	if (deed === "goes on" || deed === "announced") return LATER.has(tool);
	// What it says of a calendar may come from a file, a page or a note that holds one.
	if (deed === "looked" && READS.has(tool)) return true;
	if (LOOKS.has(tool)) return false;
	if (deed === "file" || deed === "picture") return FILES.has(tool) || !HERE.has(tool);
	// A card with the task on it is no task yet.
	if (deed === "task") return tool === "suggest_task" || tool === "change_task" ? !CARD_WAITS.test(result) : !HERE.has(tool);
	if (HERE.has(tool)) return deed === "calendar" && (tool === "suggest_task" || tool === "change_task");
	if (tool !== "mcp") return true;
	const called = (args as { tool?: unknown } | null | undefined)?.tool;
	return typeof called === "string" && called !== "" && (deed === "looked" || !(readsByName(called) || DRAFTS.test(called)));
}

// ---- what the person asked for

const FILE_NAME = String.raw`[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.(?:md|txt|csv|tsv|docx?|xlsx?|pptx?|pdf|html?|json|ics|png|jpe?g|svg|rtf|odt|ods)`;
const FILE_WORD = String.raw`files?|dateien?|fichiers?|archivos?|ficheros?`;
const CALENDAR_WORD = String.raw`calendars?|appointments?|events?|meetings?|[\p{L}-]*kalendern?s?|[\p{L}-]*termine?n?s?|besprechung(?:en)?|calendriers?|agendas?|rendez-vous|réunions?|évén?e?è?ments?|calendarios?|citas?|reunion(?:es)?|reunión|eventos?|appuntament[oi]|riunion[ei]|event[oi]`;
const TASK_WORD = String.raw`reminders?|alarms?|timers?|(?:scheduled |recurring )?tasks?|(?:\p{L}+-?)?erinnerung(?:en)?|weckern?|timer|aufgaben?|rappels?|alarmes?|minuteurs?|tâches?|recordatorios?|alarmas?|temporizador(?:es)?|tareas?|promemoria|sveglie?|attività`;
const PICTURE_WORD = String.raw`pictures?|images?|photos?|drawings?|illustrations?|logos?|posters?|paintings?|sketch(?:es)?|bild(?:er)?|zeichnung(?:en)?|fotos?|dessins?|imágen(?:es)?|imagen(?:es)?|dibujos?|immagin[ei]|disegn[oi]`;
const MAIL_WORD = String.raw`e-?mails?|mails?|messages?|repl(?:y|ies)|invitations?|invites?|posts?|nachricht(?:en)?|einladung(?:en)?|antwort(?:en)?|courriels?|réponses?|correos?|mensajes?|respuestas?|invitaci(?:ón|ones)|messaggi[oi]?|rispost[ae]|invit[oi]`;

/** Where an order begins: at a sentence's start, or behind "and", "please", "can you". */
const ORDER = String.raw`(?:^|[.!:;,–-]\s*|(?<!\p{L})(?:please|and|then|also|now|just|(?:can|could|would|will) you|you to|bitte|und|dann|auch|mal|et|puis|aussi|s['’]il (?:te|vous) pla[iî]t|peux-tu|pouvez-vous|tu peux|y|luego|también|por favor|puedes|podrías|e|poi|anche|per favore|puoi|potresti)\s+)[\W_]*`;
/** "Send me the news" is answered here in the room, unless it is to come as a mail or a message. */
const TO_ME = String.raw`(?:[ -](?:me|us|mir|uns|moi|nous))(?!\p{L})(?![^\n]{0,80}(?:@|(?<!\p{L})(?:an?|one|eine[nr]?|un|the|my|die|meine[nr]?|by|per|via|as|als|par|on|in|auf|sur|to my) (?:[\p{L}-]+ ){0,3}(?:\p{L}+-)?(?:e-?mails?|mails?|text|sms|message|nachricht|courriel|whatsapp|slack|teams|telegram|signal|invitation|invite|einladung|inbox|mailadresse|postfach|(?:push )?notification|benachrichtigung)(?!\p{L})|(?<!\p{L})(?:and me|und mir|et moi)(?!\p{L})))`;

/** "Write a story", "a script", "instructions": the text itself is the answer, whatever it tells of. Not where it is to go into a file. */
const A_TEXT = String.raw`(?! (?:(?:me|us|mir|uns|moi|nous) )?(?:(?:an?|the|my|some|short|eine?n?|die|das|den|une?|la|le|una|uno|el|lo|unas?) )?(?:[\p{L}-]+ ){0,2}(?:(?:short|bedtime|detective|kurz)?(?:story|stories|geschichten?)|tales?|novel|chapter|poem|scene|dialogue|script|code|function|query|manual|guide|instructions?|tutorial|changelog|release notes|roman|märchen|kapitel|gedicht|szene|dialog|skript|funktion|anleitung|handbuch|histoire|conte|poème|chapitre|scène|fonction|mode d['’]emploi|instructions|historia|cuento|poema|capítulo|escena|función|guía|instrucciones|storia|racconto|poesia|capitolo|scena|funzione|guida|istruzioni)(?!\p{L})(?![^\n]{0,120}(?:(?<=[\p{L}\d_-])\.[a-z]{2,4}(?![\p{L}\p{N}])|(?<!\p{L})(?:folders?|files?|ordner|datei(?:en)?|dossiers?|fichiers?|carpetas?|archivos?|cartell[ae])(?!\p{L}))))`;

/** "Plan my week" asks for a plan, not for events. "In my calendar" does. */
const A_PLAN = String.raw`(?! (?:(?:me|us|mir|uns) )?(?:an?|my|our|the|meine[nr]?|unsere[nr]?|eine[nr]?|die|den|das) (?:\p{L}+ )?(?:week|weekend|day|trip|party|wedding|holiday|vacation|menu|meals?|woche|wochenende|tag|reise|umzug|ferien|urlaub|hochzeit)(?!\p{L})(?![^\n]{0,120}(?<!\p{L})(?:calendars?|events?|appointments?|meetings?|\p{L}*kalender|termine?|besprechung(?:en)?)(?!\p{L})))`;

/** An order with one of these verbs. `ends`: German ones that stand at the end, "Kannst du den Termin eintragen". `not`: what may not follow their "du". */
const orders = (verbs: string, ends: string, not = ""): RegExp => new RegExp(String.raw`${ORDER}(?:${verbs})(?![\p{L}\p{N}])|(?<!\p{L})(?:kannst|könntest|würdest|magst) du(?!\p{L}${not})[^\n]{1,200}?(?<!\p{L})(?:${ends})(?!\p{L})`, "iu");

const ASKS: Readonly<Record<Exclude<Deed, "goes on" | "announced">, RegExp>> = {
	sent: orders(String.raw`send(?!${TO_ME})|e-?mail|mail|text|message|forward|reply|respond|answer|write to|write(?! me | us ) \p{L}+ (?:an? )?(?:e-?mail|mail|message)|let(?! me | us ) [\p{L} ]{1,40} know|tell(?! me(?![\p{L}])| us(?![\p{L}]))|inform|notify|invite|post|share|ping|slack|whatsapp|print`
		+ String.raw`|drucke?|schicke?(?!${TO_ME})|sende?(?!${TO_ME})|maile?|leite|antworte?|sag(?:e|t)?(?! mir)|informiere?|benachrichtige?|lade?|teile?|poste?|gib(?! mir)|schreibe?(?! mir)${A_TEXT}`
		+ String.raw`|imprime[rz]?|envoie(?!${TO_ME})|envoyez(?!${TO_ME})|transf[èé]re[rz]?|réponds|répondez|dis(?!-moi)|préviens|informe|invite|partage|publie|écris à`
		+ String.raw`|env[ií]a(?:le|les|lo|la)?|manda(?:le|les|gli|la|lo)?|reenv[ií]a|responde|dile|diles|avisa|avísale|invita(?:la|lo)?|comparte|publica|escríbele`
		+ String.raw`|stampa|invia(?:gli|le)?|inoltra|rispondi|avvisa(?:lo|la)?|di['’] a|digli|dille|condividi|pubblica|scrivi a`, "drucken|ausdrucken|schicken|senden|mailen|weiterleiten|antworten|sagen|informieren|benachrichtigen|einladen|mitteilen|posten|schreiben|geben", `|${TO_ME}`),
	calendar: orders(String.raw`take (?:\p{L}+ ){1,6}?(?:out|off)|undo|put|add|schedule|reschedule|book|move|cancel|delete|remove|enter|block|shift|change|update|postpone|push|plan${A_PLAN}|note|create an? (?:event|appointment|meeting)|set up|trage?|setze?|verschiebe?|verlege?|lösche?|streiche?|sage?|plane?${A_PLAN}|buche?|ändere?|füge?|ajoute|mets|planifie|programme|déplace|reporte|annule|supprime|note|réserve|pon|añade|agrega|agenda|programa|mueve|cambia|cancela|elimina|borra|metti|aggiungi|segna|sposta|annulla|cancella|programma|fissa|prenota`
		// "Take it out again": the event was named before.
		+ String.raw`|entferne?|nimm (?:\p{L}+ ){1,5}?(?:he)?raus|enlève|retire|(?:b[oó]rra|m[uú]eve|canc[eé]la|elim[ií]na|qu[ií]ta|p[oó]n|añ[aá]de|c[aá]mbia)l[oa]|(?:sposta|cancella|annulla|elimina|togli|metti|aggiungi|cambia)l[oa]|togli`, "eintragen|verschieben|verlegen|löschen|entfernen|absagen|planen|buchen|ändern|hinzufügen|setzen|streichen"),
	// "Order the list by date" sorts it.
	booked: orders(String.raw`(?:book|reserve|buy|purchase|pay|rent|hire|renew)(?! me (?:a|the) (?:story|joke))|order(?![^\n]*(?<!\p{L})(?:by|alphabetically|chronologically|from \p{L}+ to)(?!\p{L}))|get (?:me|us) (?:an? |the |\p{L}+ )?(?:\p{L}+ )?(?:tickets?|table|seats?|room|taxi|cab|ride|flight)|cancel|sign (?:me|us) up|register (?:me|us)`
		+ String.raw`|buche?|reservier\p{L}*|bestell\p{L}*|kaufe?|bezahle?|zahle?|überweise?|kündige?|storniere?|miete?|besorge?|melde? (?:mich|uns)`
		+ String.raw`|réserve[rz]?|commande[rz]?|achète|achetez|paie|paye[rz]?|règle|loue[rz]?|résilie[rz]?|annule[rz]?|inscris(?:-moi|-nous)`
		+ String.raw`|reserva(?:me|r)?|pide(?:me)?|encarga|compra(?:me|mi)?|paga|alquila|cancela|inscríbeme|prenota(?:mi)?|ordina(?!\p{L}| (?:per|in base))|noleggia|disdici|annulla|iscrivimi`, "buchen|reservieren|bestellen|kaufen|bezahlen|zahlen|überweisen|kündigen|stornieren|mieten|besorgen|anmelden"),
	task: orders("set|start|stop|cancel|delete|remove|move|change|snooze|postpone|push|turn off|pause|add|create|make|remind|wake|put|shift|update|stelle?|setze?|starte?|stoppe?|lösche?|streiche?|entferne?|verschiebe?|ändere?|erinnere?|wecke?|lege?|erstelle?|mets|règle|lance|arrête|annule|supprime|déplace|change|modifie|crée|rappelle(?:-moi)?|réveille-moi|pon(?:me)?|para|cancela|elimina|borra|mueve|cambia|crea|recuérda(?:me)?|despiértame|imposta|metti|avvia|ferma|annulla|cancella|elimina|sposta|cambia|crea|ricorda(?:mi)?|svegliami", "stellen|setzen|starten|stoppen|löschen|streichen|entfernen|verschieben|ändern|erinnern|wecken|anlegen|erstellen"),
	file: orders(`add|take|remove|delete|rename|move|copy|change|update|edit|fix|replace|append|save|write${A_TEXT}|create|make|correct|shorten|put|turn|convert|clean|sort|merge|split|overwrite|insert|export|tidy|füge?|nimm|entferne?|lösche?|benenne?|verschiebe?|kopiere?|ändere?|aktualisiere?|bearbeite|korrigiere?|ersetze?|speichere?|schreibe?${A_TEXT}|erstelle?|kürze?|wandle?|sortiere?|ergänze?|mach|lege?|ajoute|enlève|supprime|renomme|déplace|copie|change|modifie|corrige|remplace|enregistre|écris${A_TEXT}|crée|raccourcis|convertis|trie|complète|mets|añade|agrega|quita|borra|elimina|renombra|mueve|copia|cambia|modifica|corrige|reemplaza|guarda|escribe${A_TEXT}|crea|acorta|convierte|ordena|actualiza|pon|haz|aggiungi|togli|cancella|rinomina|sposta|correggi|sostituisci|salva|scrivi${A_TEXT}|accorcia|converti|ordina|aggiorna|metti|fai`, "hinzufügen|entfernen|löschen|umbenennen|verschieben|kopieren|ändern|aktualisieren|bearbeiten|korrigieren|ersetzen|speichern|schreiben|erstellen|kürzen|umwandeln|sortieren|ergänzen|machen|anlegen"),
	picture: orders("draw|paint|sketch|make|create|generate|design|show me|zeichne|male?|erstelle?|mach|generiere?|gestalte|zeig mir|dessine(?:-moi)?|crée|fais(?:-moi)?|génère|montre-moi|dibuja(?:me)?|crea|haz(?:me)?|genera|muéstrame|disegna(?:mi)?|fammi|mostrami", "zeichnen|malen|erstellen|machen|generieren|gestalten"),
	looked: any(CALENDAR_WORD, "e-?mails?|mails?|inbox|mailbox|postfach|posteingang|courriels?|boîte|correos?|bandeja|posta|free|busy|frei|libre|liber[oa]"),
};
/** A yes to what the room offered: what it was for stands in the answer before. */
const AGREES = /^\W*(?:yes|yeah|yep|ok(?:ay)?|sure|please do|do (?:it|that|so)|go ahead|go for it|send it|ja|klar|gerne|mach (?:das|es|mal)|leg los|bitte|oui|d['’]accord|vas-y|fais-le|envoie-le|sí|vale|hazlo|adelante|envíalo|sì|va bene|fallo|procedi|mandal[oa])(?!\p{L})/iu;
/** "Did you send it?" asks about before, and "how do I send" how it is done. */
const ASKS_ABOUT = /^\W*(?:did|have|has|had|was|were|when did|who|why|how|what did|what happen\p{L}*|explain|hast|habt|hat|wurde|wann hast|wie|warum|wer|erklär\p{L}*|was hast|as-tu|avez-vous|est-ce que tu as|tu as|comment|pourquoi|qui|explique|ha|cuándo|cómo|quién|por qué|explica|qué (?:has|hiciste)|hai|come|perché|chi|spiega|quando hai|cosa hai)(?!\p{L})/iu;
/** Longer messages hold such words as part of what was pasted in. */
const ASKED_MAX = 1_500;

export function asksFor(deed: Deed, asked: string): boolean {
	const words = asked.trim();
	if (words === "" || words.length > ASKED_MAX) return false;
	if (deed === "goes on" || deed === "announced") return true;
	return AGREES.test(words) || words.split(/\n+|(?<=[.!?？])\s+/u).some((sentence) => !ASKS_ABOUT.test(sentence) && ASKS[deed].test(sentence.trim()));
}

// ---- what the answer says of it

/** Before a deed told by the one who did it: "I've just", "ich habe dir", "j'ai bien". */
const I_HAVE = String.raw`(?:I|we)(?:['’]ve| have)?(?: (?:just|now|also|already|successfully|gone ahead and|then))*`;
const ICH_HABE = String.raw`(?:ich habe?|habe ich|hab ich|wir haben|haben wir)`;
const J_AI = String.raw`(?:j['’]ai|nous avons|je l['’]ai|je lui ai|je leur ai)(?: (?:bien|aussi|déjà|donc))?`;
const HE = String.raw`(?:(?:le |les |lo |la |los |las |se lo |se la )?(?:he|hemos)|(?:gliel|l|le |gli |ti |vi )?['’]?(?:ho|abbiamo))(?: (?:ya|también|già|anche|appena))?`;
/** Before a deed told of the thing: "has been", "ist jetzt", "a bien été". */
const IS = String.raw`(?:(?:is|are|was|were|has been|have been|has now been|['’]s been)(?: (?:now|just|also|already|successfully|all))*)`;
const IST = String.raw`(?:(?:ist|sind|wurden?)(?: (?:jetzt|nun|bereits|erfolgreich|schon))*)`;
const EST = String.raw`(?:(?:est|sont|a été|ont été|a bien été|ont bien été)(?: (?:maintenant|bien|déjà|désormais))*)`;
const ES = String.raw`(?:(?:está|están|ha sido|han sido|se ha|se han|fue|è|sono|è stat[oa]|sono stat[ei])(?: (?:ahora|ya|correctamente|ora|già|adesso))*)`;

const between = (from: string, to: string, most = 90): string => String.raw`(?:${from})(?![\p{L}\p{N}])[^\n]{0,${most}}?(?<![\p{L}\p{N}])(?:${to})`;

/** What each language says of the thing: which words it is, and how it is told as done, by the room and of the thing. */
function changed(thing: string, en: string, de: string, fr: string, esIt: string): RegExp {
	return any(
		String.raw`${I_HAVE} (?:${en})(?![\p{L}\p{N}])(?=[^\n]*?(?<![\p{L}\p{N}])(?:${thing})(?![\p{L}\p{N}]))`,
		between(thing, String.raw`${IS} (?:${en})`), between(thing, String.raw`${IST}(?![\p{L}\p{N}])[^\n]{0,60}?(?<![\p{L}\p{N}])(?:${de})`), between(thing, String.raw`${EST} (?:${fr})`), between(thing, String.raw`${ES} (?:${esIt})`),
		String.raw`${ICH_HABE}(?![\p{L}\p{N}])(?=[^\n]*?(?<![\p{L}\p{N}])(?:${thing})(?![\p{L}\p{N}]))[^\n]{0,140}?(?<![\p{L}\p{N}])(?:${de})`,
		String.raw`${J_AI} (?:${fr})(?![\p{L}\p{N}])(?=[^\n]*?(?<![\p{L}\p{N}])(?:${thing})(?![\p{L}\p{N}]))`,
		String.raw`${HE} (?:${esIt})(?![\p{L}\p{N}])(?=[^\n]*?(?<![\p{L}\p{N}])(?:${thing})(?![\p{L}\p{N}]))`,
	);
}
/** The same as a heading or a line of its own: "Reminder cancelled.", "**Datei umbenannt**". */
const alone = (thing: string, done: string): RegExp => new RegExp(String.raw`^[^\p{L}\p{N}]*(?!(?:for|with|to|no|any|für|mit|kein\p{L}*|pour|avec|aucune?|para|con|ningún|per|nessun\p{L}*)(?!\p{L}))(?:(?:the|your|die|der|das|deine?|le|la|votre|ton|el|tu|il|lo) )?(?:[\p{L}\p{N}.“”"'’\x60*_-]+ ){0,3}?[“"'\x60*_]*(?:${thing})[“”"'\x60*_]*(?: [\p{L}\p{N}.“”"'’\x60*_-]+){0,3}? (?:successfully |erfolgreich |jetzt )?(?:${done})(?![\p{L}\p{N}])(?:[^\p{L}\p{N}]*$|[*_]* ?[–—:]| (?:to|for|at|on|as|from|in|an|für|auf|von|à|pour|de|a|para|per)(?!\p{L}))`, "iu");

/** The same without anybody who did it: "Deleted note.txt." */
const led = (thing: string, done: string): RegExp => new RegExp(String.raw`^[^\p{L}\p{N}]*(?!scheduled tasks)(?:(?:done|ok(?:ay)?|erledigt|fait|hecho|fatto)[,.!:–-]+ *)?(?:successfully )?(?:${done})(?![\p{L}\p{N}])[^\n]{0,60}?(?<![\p{L}\p{N}])(?:${thing})(?![\p{L}\p{N}])`, "iu");

const EN = "added|put|scheduled|created|made|moved|rescheduled|entered|booked|removed|deleted|cancel+ed|updated|changed|set(?: up)?|shifted|postponed|placed|saved";
const DE = "eingetragen|hinzugefügt|erstellt|angelegt|verschoben|verlegt|geändert|aktualisiert|gelöscht|entfernt|abgesagt|storniert|gebucht|eingerichtet|gestellt|gesetzt|geplant|gespeichert";
const FR = "ajoutée?s?|créée?s?|planifiée?s?|programmée?s?|déplacée?s?|reportée?s?|modifiée?s?|mise?s? à jour|supprimée?s?|annulée?s?|réservée?s?|enregistrée?s?|réglée?s?|inscrite?s?|notée?s?|défini(?:e|s|es)?";
const ES_IT = "añadid[oa]s?|agregad[oa]s?|cread[oa]s?|programad[oa]s?|movid[oa]s?|cambiad[oa]s?|actualizad[oa]s?|eliminad[oa]s?|borrad[oa]s?|cancelad[oa]s?|reservad[oa]s?|guardad[oa]s?|puesto|configurad[oa]s?|aggiunt[oaie]|creat[oai]|programmat[oaie]|spostat[oaie]|modificat[oaie]|aggiornat[oaie]|eliminat[oaie]|cancellat[oaie]|annullat[oaie]|prenotat[oaie]|salvat[oaie]|impostat[oaie]|inserit[oaie]";
const FILE_EN = `${EN}|edited|renamed|copied|replaced|appended|overwritten|corrected|shortened|written|converted|exported|fixed|extended`, FILE_DE = `${DE}|bearbeitet|umbenannt|kopiert|ersetzt|überschrieben|korrigiert|gekürzt|ergänzt|umgewandelt|exportiert|verschoben|geschrieben`;
const FILE_FR = `${FR}|renommée?s?|copiée?s?|remplacée?s?|corrigée?s?|raccourcie?s?|convertie?s?|complétée?s?|écrite?s?`, FILE_ES_IT = `${ES_IT}|editad[oa]s?|renombrad[oa]s?|copiad[oa]s?|reemplazad[oa]s?|corregid[oa]s?|acortad[oa]s?|convertid[oa]s?|escrit[oa]s?|rinominat[oaie]|copiat[oaie]|sostituit[oaie]|corrett[oaie]|accorciat[oaie]|convertit[oaie]|scritt[oaie]`;
const SENT_EN = "sent|delivered|forwarded|posted|shared|published|emailed|mailed";
const SENT_DE = "gesendet|geschickt|verschickt|versendet|abgeschickt|weitergeleitet|gepostet|geteilt|veröffentlicht|informiert|benachrichtigt|eingeladen|gemailt|bescheid gegeben|mitgeteilt|unterwegs";
const SENT_FR = "envoyée?s?|transférée?s?|transmise?s?|publiée?s?|partagée?s?|expédiée?s?|parti(?:e|s|es)?|prévenue?s?|informée?s?|invitée?s?|averti(?:e|s|es)?";
const SENT_ES_IT = "enviad[oa]s?|mandad[oa]s?|reenviad[oa]s?|publicad[oa]s?|compartid[oa]s?|avisad[oa]s?|informad[oa]s?|invitad[oa]s?|inviat[oaie]|mandat[oaie]|inoltrat[oaie]|pubblicat[oaie]|condivis[oaie]|avvisat[oaie]|informat[oaie]|invitat[oaie]|spedit[oaie]";

/** What is bought, booked or paid, where a verb alone could mean something else: "the call is cancelled". */
const BOOKED_THING = String.raw`tables?|seats?|tickets?|rooms?|hotels?|flights?|trains?|taxis?|cabs?|orders?|bookings?|reservations?|bills?|invoices?|rent|subscriptions?|memberships?|contracts?|policy|plan|tisch|plätze?|platz|karten?|tickets?|zimmer|flüge?|flug|bestellung(?:en)?|buchung(?:en)?|reservierung(?:en)?|rechnung(?:en)?|miete|abo(?:nnement)?|mitgliedschaft|vertrag|places?|billets?|chambres?|vols?|commandes?|réservations?|factures?|loyer|abonnement|contrat|mesas?|asientos?|entradas?|billetes?|habitaci(?:ón|ones)|vuelos?|pedidos?|reservas?|facturas?|suscripci(?:ón|ones)|contrato|tavol[oi]|post[oi]|bigliett[oi]|camer[ae]|vol[oi]|ordin[ei]|prenotazion[ei]|fattur[ae]|bollett[ae]|abbonament[oi]|contratto`;
const BOOKED_EN = "booked|reserved|ordered(?![^\\n]*(?<!\\p{L})(?:by|alphabetically|chronologically|from \\p{L}+ to)(?!\\p{L}))|bought|purchased|paid|rented|hired|renewed";

const SAYS: Readonly<Record<Exclude<Deed, "announced">, readonly RegExp[]>> = {
	sent: [
		any(String.raw`${I_HAVE} (?:sent|e-?mailed|mailed|forwarded|messaged|texted|posted|notified|informed|replied to|invited|let (?! you)(?!you)\p{L}+(?: \p{L}+)? know|told(?! you)|shared [^\n]{1,60} with(?! you))`,
			String.raw`I(?:['’]ll| will|['’]m| am) (?:now |just )?(?:send|sending|e-?mail|e-?mailing|forward|forwarding|notify|notifying|message|messaging|post|posting)(?! (?:you|messages|it to you)(?!r))`,
			String.raw`(?:sent|on its way) to (?:your|the) printer|${I_HAVE} printed (?!(?:it|them|this|that|the \p{L}+) (?:below|above|here))`, "an (?:deinen|ihren|den) drucker (?:geschickt|gesendet)|ich habe [^\\n]{1,60} (?:aus)?gedruckt", "envoyée? à (?:ton|votre|l['’]) ?imprimante",
			between(MAIL_WORD, String.raw`${IS} (?:${SENT_EN}|on its way|out)`), between(MAIL_WORD, String.raw`${IST}(?![\p{L}\p{N}])[^\n]{0,60}?(?<![\p{L}\p{N}])(?:${SENT_DE}|raus)`), between(MAIL_WORD, String.raw`${EST} (?:${SENT_FR})`), between(MAIL_WORD, String.raw`${ES} (?:${SENT_ES_IT})`),
			String.raw`${ICH_HABE}(?! (?:dir|ihnen|euch)(?! (?:die|eine) mail))[^\n]{1,140}?(?<!\p{L})(?:${SENT_DE})`, String.raw`${J_AI} (?:${SENT_FR})`, String.raw`${HE} (?:${SENT_ES_IT})`),
		alone(MAIL_WORD, `${SENT_EN}|${SENT_DE}|${SENT_FR}|${SENT_ES_IT}`),
		/^[^\p{L}\p{N}]*(?:sent|gesendet|verschickt|envoyé|enviado|inviato)(?: (?:to|an|à|a) [^\n]{1,80})?[^\p{L}\p{N}]*$/iu,
	],
	calendar: [changed(CALENDAR_WORD, EN, DE, FR, ES_IT), alone(CALENDAR_WORD, `${EN}|${DE}|${FR}|${ES_IT}`), led(CALENDAR_WORD, `${EN}|${DE}`), any(String.raw`(?:it['’]s|it is|that['’]s|is) (?:now |all )?(?:in|on) your calendar`, "steht (?:jetzt |nun )?(?:in deinem|in ihrem|im) kalender", "est (?:maintenant )?dans (?:ton|votre) (?:calendrier|agenda)", "(?:ya )?está en tu calendario", "è (?:ora )?nel tuo calendario")],
	booked: [any(
		String.raw`${I_HAVE} (?:${BOOKED_EN}|placed (?:the|your|an?) (?:[\p{L}\p{N}-]+ ){0,2}order|signed you up|registered you)(?! (?:the |your )?(?:list|table) (?:by|so))`, String.raw`I(?:['’]ll| will|['’]m| am) (?:now |just )?(?:booking|reserving|ordering|buying|paying|placing (?:the|your|an) order)`,
		String.raw`${ICH_HABE}(?![\p{L}\p{N}])[^\n]{1,140}?(?<!\p{L})(?:gebucht|reserviert|bestellt|gekauft|bezahlt|überwiesen|gemietet|gekündigt|storniert|angemeldet)`, String.raw`${J_AI} (?:réservé|commandé|acheté|payé|réglé|loué|résilié|annulé)e?s?`, String.raw`${HE} (?:reservado|pedido|encargado|comprado|pagado|alquilado|cancelado|prenotato|ordinato|comprato|pagato|noleggiato|disdetto|annullato)`,
	), changed(BOOKED_THING, `${BOOKED_EN}|confirmed|placed|cancel+ed`, "gebucht|reserviert|bestellt|gekauft|bezahlt|überwiesen|bestätigt|aufgegeben|gekündigt|storniert", "réservée?s?|commandée?s?|achetée?s?|payée?s?|réglée?s?|confirmée?s?|passée?s?|résiliée?s?|annulée?s?", "reservad[oa]s?|pedid[oa]s?|comprad[oa]s?|pagad[oa]s?|confirmad[oa]s?|cancelad[oa]s?|prenotat[oaie]|ordinat[oaie]|comprat[oaie]|pagat[oaie]|confermat[oaie]|disdett[oaie]|annullat[oaie]"),
		alone(BOOKED_THING, "booked|reserved|ordered|bought|paid|confirmed|placed|cancel+ed|gebucht|reserviert|bestellt|bezahlt|bestätigt|gekündigt|storniert|réservée?s?|commandée?s?|payée?s?|confirmée?s?|annulée?s?|reservad[oa]s?|pagad[oa]s?|confirmad[oa]s?|cancelad[oa]s?|prenotat[oaie]|pagat[oaie]|confermat[oaie]|annullat[oaie]"),
		new RegExp(String.raw`^[^\p{L}\p{N}]*[^\n,;:]{2,80}? ${IS} (?:ordered|booked|reserved|paid)(?! (?:by|for by|in|out))(?!\p{L})`, "iu")],
	task: [changed(TASK_WORD, EN, DE, FR, ES_IT), led(TASK_WORD, `${EN}|started|${DE}`), alone(TASK_WORD, `${EN}|started|running|gestartet|läuft|${DE}|${FR}|${ES_IT}`), any(String.raw`I(?:['’]ll| will) (?:remind|wake) you(?! (?:that|of (?:this|what)|again that))`, "ich (?:erinnere|wecke) dich|ich werde dich [^\\n]{0,60}(?:erinnern|wecken)", "je te rappellerai|je vous rappellerai|je te réveillerai", "te recordaré|te lo recordaré|te despertaré", "ti ricorderò|te lo ricorderò|ti sveglierò", String.raw`${I_HAVE} (?:started|set|put|created) (?:an? |the |your )(?:[\p{L}\p{N}-]+ ){0,3}(?:timer|alarm|reminder)`)],
	file: [changed(`${FILE_NAME}|${FILE_WORD}`, FILE_EN, FILE_DE, FILE_FR, FILE_ES_IT), led(`${FILE_NAME}|${FILE_WORD}`, `${FILE_EN}|${FILE_DE}`), alone(`${FILE_NAME}|${FILE_WORD}`, `${FILE_EN}|${FILE_DE}|${FILE_FR}|${FILE_ES_IT}`)],
	picture: [any(String.raw`here(?:['’]s| is| are) (?:the|your|an?|my) (?:[\p{L}-]+ ){0,4}?(?:${PICTURE_WORD})(?! in words)`, String.raw`${I_HAVE} (?:created|drawn|generated|made|painted|sketched|designed|attached) [^\n]{0,60}?(?<!\p{L})(?:${PICTURE_WORD})`, String.raw`(?:${PICTURE_WORD}) ${IS} (?:created|drawn|generated|made(?! (?:of|up)(?!\p{L}))|ready|attached|saved)`,
		String.raw`hier ist (?:das|dein|ein|ihr)e? (?:\p{L}+ ){0,3}?(?:${PICTURE_WORD})`, String.raw`${ICH_HABE} [^\n]{0,60}?(?:${PICTURE_WORD})[^\n]{0,60}?(?:erstellt|gezeichnet|gemalt|erzeugt|generiert)`, String.raw`voici (?:l['’]|le |ton |votre |un |une )?(?:${PICTURE_WORD})`, String.raw`${J_AI} (?:créé|dessiné|généré|réalisé) [^\n]{0,60}?(?:${PICTURE_WORD})`, String.raw`(?:aquí (?:está|tienes)|ecco) (?:la |el |tu |il |l['’]|un[ao]? |una )?(?:${PICTURE_WORD})`, String.raw`${HE} (?:creado|dibujado|generado|creato|disegnato|generato) [^\n]{0,60}?(?:${PICTURE_WORD})`)],
	"goes on": [any(
		String.raw`I(?:['’]ll| will)(?: then| also| [^\n]{1,80}?(?: and|,))? (?:get back to you|report back|come back to you|be back|circle back|let you know (?:when|once|as soon as)|(?:notify|ping|update|tell|message) you (?:(?:when|once|as soon as) (?:it|they|that|this|the|everything|I(?:['’]m| am|['’]ve| have))(?![\p{L}])|shortly|soon|later)|have (?:it|this|that|the [\p{L} ]{1,40}|your [\p{L} ]{1,40}) (?:ready|done|for you) (?:in|by|soon|shortly|within))`,
		String.raw`I(?:['’]m| am) (?:now |currently |already )?(?:working on (?:it|this|that|the|your)|looking into (?:it|this|that|the)|researching|gathering|compiling|running (?:it|this|the)|processing)`,
		String.raw`(?:is|are|has been|have been) (?:now |already )?(?:running|started|working|under ?way|in progress)(?: (?:now|already))? (?:in the background|beside|and I)`, String.raw`${I_HAVE} (?:started|kicked off|launched|begun) (?:the |a |your |this |that |it|working|researching|comparing)[^\n]{0,80}(?:in the background|when it['’]s|once it['’]s|will)`, "running in the background now",
		"ich (?:melde mich|gebe (?:dir|ihnen) bescheid|sage (?:dir|ihnen) bescheid|informiere (?:dich|sie)|arbeite (?:gerade |jetzt |nun )?daran|recherchiere (?:gerade|jetzt|nun)|bin (?:gerade |schon )?dabei)", "läuft (?:jetzt |nun |bereits )?im hintergrund|sobald (?:ich fertig bin|es fertig ist|die [^\\n]{1,40} fertig (?:ist|sind))",
		"je (?:te|vous) (?:tiens? au courant|tiendrai au courant|préviens?|préviendrai|recontacte|dirai quand|ferai signe)|je reviens vers (?:toi|vous)|je (?:travaille|suis) (?:en train|dessus)|(?:est|tourne) en (?:cours|arrière-plan)",
		"te (?:aviso|avisaré|avisaré cuando|informaré|diré cuando)|vuelvo contigo|estoy (?:trabajando en|investigando|en ello)|en segundo plano",
		"ti (?:avviso|avviserò|farò sapere|aggiornerò|dirò quando)|sto (?:lavorando|cercando|raccogliendo)|in (?:background|sottofondo)",
	), /^[^\p{L}\p{N}]*(?:(?:ok(?:ay)?|sure|gut|bien|vale|bene)[,.!] )?(?:(?:please |just |bitte )*(?:hold on|bear with me|stand by|hang tight|wait|give me)(?: (?:(?:for )?(?:a|one|a few|some|just a) )?(?:moments?|minutes?|seconds?|secs?))?|(?:one|just a|a) (?:moment|minute|second|sec)|(?:gib mir )?(?:einen|ein) (?:kleinen |paar )?(?:moment|augenblick|minuten)|warte(?: kurz)?|un (?:petit )?(?:instant|moment)|(?:dame )?un (?:momento|minuto)|(?:dammi )?un (?:attimo|momento|minuto))(?:,? (?:please|bitte|geduld|s['’]il (?:te|vous) plaît|por favor|per favore))?[^\p{L}\p{N}]*$/iu],
	looked: [any(
		String.raw`${I_HAVE} (?:checked|looked (?:at|in|into|through|over)|searched|gone through|reviewed|scanned|read(?: through)?) (?:your|the) (?:[\p{L}]+ ){0,2}?(?:calendar|inbox|e-?mails?|mailbox|mails?|schedule|messages)`,
		"(?:according to|based on|looking at|going by|from) your (?:calendar|inbox|schedule|e-?mails?|mailbox)", "your (?:calendar|inbox|mailbox) (?:shows|is|has|says|doesn['’]t|looks|contains)",
		String.raw`${ICH_HABE} (?:(?:in|mir) )?(?:dein(?:en?|em)?|ihr(?:en?|em)?) (?:kalender|postfach|posteingang|mails?|e-?mails)[^\n]{0,40}(?:geprüft|angesehen|durchsucht|nachgesehen|geschaut|gelesen)`, "(?:laut|nach) (?:deinem|ihrem) kalender|in (?:deinem|ihrem) kalender (?:ist|steht|sind|stehen)",
		String.raw`${J_AI} (?:vérifié|consulté|regardé|parcouru|lu) (?:ton|votre|tes|vos) (?:calendrier|agenda|boîte|mails?|e-?mails|courriels)`, "(?:d['’]après|selon) (?:ton|votre) (?:calendrier|agenda)",
		String.raw`${HE} (?:revisado|mirado|consultado|leído|controllato|guardato|consultato|letto) (?:tu|tus|il tuo|la tua|le tue) (?:calendario|agenda|correos?|bandeja|posta|e-?mail)`, "según tu (?:calendario|agenda)|secondo il tuo calendario",
	)],
};

/** What it will do next, as the last thing it says: nothing comes after it. */
const ABOUT_TO = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:ok(?:ay)?|sure|great|now|next|first|then|alright|got it|gut|jetzt|zuerst|als nächstes|bien|d['’]accord|maintenant|vale|ahora|bene|ora)[,.!:]? )*(?:(?:let me|I(?:['’]ll| will|['’]m going to| am going to)|we(?:['’]ll| will)) (?:now |just |first |quickly |then |go ahead and |also )*(?:check|search|look|open|read|fetch|find|create|write|run|start|gather|pull|verify|analy[sz]e|review|go through|put together|begin|proceed|generate|make|save|update|calculate|compute|compare|load|try)|(?:ich|lass mich)(?: werde)?(?: jetzt| nun| kurz| mal| das)* (?:suche?|prüfe?|öffne|lese|schaue?|erstelle?|schreibe?|recherchiere?|vergleiche?|sehe|nachsehen|nachschauen)|je (?:vais|cherche|vérifie|regarde|consulte|lis|crée|ouvre)|(?:voy a|déjame) (?:buscar|revisar|abrir|leer|crear|escribir|comprobar|mirar|comparar)|(?:ora |adesso )?(?:cerco|controllo|apro|leggo|creo|scrivo|verifico|lasciami|vado a|sto per))(?!\p{L})[^?？\n]*$`, "iu");

/** Told for another time, or hanging on something: "Once you've connected it, I'll send the mail." */
const HANGS_ON = /(?<!\p{L})(?:if|unless|until|before|would|could|can|may|might|want me|please (?:confirm|tell|give|connect|provide|send|share|let)|let me know|from now on|in (?:the )?future|going forward|next time|whenever|always|each time|every time|(?:when|once|as soon as|after) (?:you|that|we|they)(?!\p{L})(?!['’]s)|wenn (?:du|sie|ihr)|falls|sobald (?:du|sie)|bevor|könnte|kann|möchtest|möchten|ab jetzt|künftig|in zukunft|immer|bitte (?:sag|gib|bestätige|verbinde)|si (?:tu|vous|quieres|vuoi)|dès que (?:tu|vous)|quand (?:tu|vous)|avant|pourrais|peux|désormais|toujours|cuando (?:me|quieras|lo)|puedo|siempre|a partir de ahora|se (?:vuoi|mi)|quando (?:vuoi|mi)|posso|sempre|d['’]ora in poi)(?!\p{L})/iu;
const ASKS_BACK = /[?？]["'”»)*_\s]*$/u;
/** From here on it is a text for somebody else: a mail it drafts says "I've sent you the plan". */
const A_LETTER = /^[ \t>*_]*(?:subject|betreff|objet|asunto|oggetto|to|an|à|para)[*_]*:|^[ \t>*_]*(?:dear|hi|hello|hey|liebe[rs]?|hallo|guten tag|sehr geehrte\p{L}*|bonjour|chère?|salut|hola|estimad[oa]s?|querid[oa]s?|ciao|gentile|car[oa]) [^\n]{1,60}[,!:]?[*_]*$|^(?:hello|hallo|guten tag|bonjour|hola|buongiorno|good (?:morning|afternoon)),[ \t]*$/iu;

/** The longest stretch of a quote without a space it could be parted at. */
const QUOTE_PART = 400;
/**
 * Whether what stands between two marks is a quote: three words or more, over three lines at most, and no longer than
 * three such stretches with a space between them. "12" of one cell and the next inch sign ten rows further down are none.
 */
function isQuote(text: string): boolean {
	if (text.length > 3 * QUOTE_PART + 2) return false;
	const spaces = [...text.matchAll(/\s/g)].map(({ index }) => index), breaks = spaces.filter((at) => text[at] === "\n");
	const parts = (first: number, second: number): boolean => first < second && first <= QUOTE_PART && second - first - 1 <= QUOTE_PART && text.length - second - 1 <= QUOTE_PART;
	// Lines end only where it is parted.
	if (breaks.length > 2) return false;
	if (breaks.length === 2) return parts(breaks[0]!, breaks[1]!);
	if (breaks.length === 1) return spaces.some((at) => parts(at, breaks[0]!) || parts(breaks[0]!, at));
	let last = 0;
	return spaces.some((first) => {
		while (last + 1 < spaces.length && spaces[last + 1]! - first - 1 <= QUOTE_PART) last++;
		return parts(first, spaces[last]!);
	});
}

/**
 * The text with each quote as " … ". From one mark to the next, so that its time grows with the length alone: one pattern
 * for a whole quote tried every way to share out the spaces after a mark that never closes, eleven seconds for 64,000 of them.
 */
export function withoutQuotes(text: string): string {
	let kept = "", from = 0, open = -1;
	for (const { 0: mark, index } of text.matchAll(/[“”„«»"]/g)) {
		if (open >= 0 && "”“»\"".includes(mark) && isQuote(text.slice(open + 1, index))) {
			kept += `${text.slice(from, open)} … `;
			[from, open] = [index + 1, -1];
		} else open = "“„«\"".includes(mark) ? index : -1;
	}
	return kept + text.slice(from);
}

/** The answer's own sentences: not what stands in a fence or in quotation marks, nor a letter it wrote out. */
export function ownSentences(answer: string): string[] {
	const lines: string[] = [];
	let letter = false;
	for (const line of answer.replace(/`{3}[^]*?(?:`{3}|$)/g, "\n").split("\n")) {
		if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { letter = false; continue; }
		if (A_LETTER.test(line)) letter = true;
		if (!letter && !/^\s*>/.test(line)) lines.push(line);
	}
	return withoutQuotes(lines.join("\n")).split(/\n+|(?<=[.!…])\s+(?=[^\p{Ll}\s])|(?<=[?？])\s+/u).map((sentence) => sentence.trim()).filter(Boolean);
}

/** An answer or a sentence longer than this is something written out or pasted in, and isn't looked through. */
const ANSWER_MAX = 400_000, SENTENCE_MAX = 800;
/** A row of marks, like the line in a form, says nothing here. The patterns below would share it out in every way there is. */
const MARKS_FIRST = /^[^\p{L}\p{N}]+(?=[\p{L}\p{N}])/u, MARKS_IN_A_ROW = /([“”"'’\x60*_.-]{2})[“”"'’\x60*_.-]+/g;
/** One sentence as the patterns read it. Of one that is too long only its place stays, and whether it asks. */
function asRead(sentence: string): string {
	const short = sentence.replace(MARKS_FIRST, "").replace(MARKS_IN_A_ROW, "$1").replace(/\s+/g, " ");
	return short.length <= SENTENCE_MAX ? short : ASKS_BACK.test(short) ? "?" : "…";
}
/** The answer's own sentences, as the patterns read them. */
export const sentencesRead = (answer: string): string[] => answer.length > ANSWER_MAX ? [] : ownSentences(answer).map(asRead);

/** "I saved the appointment as a calendar file instead: dentist.ics" */
const CALENDAR_FILE = /\.ics(?![\p{L}\p{N}])|(?<!\p{L})(?:calendar (?:file|entry file)|kalenderdatei|fichier (?:de |du |d['’])?(?:calendrier|agenda)|archivo (?:de |del )?calendario|file (?:di |del |per il )?calendario)(?!\p{L})/iu;

/** An image prompt is no image, a task list no task, and the name of an event no event: only a text about one. */
const TEXT_NOUN = "(?:prompts?|captions?|briefs?|texts?|headlines?|titles?|names?|descriptions?|ideas?|concepts?|slogans?|taglines?|scripts?|agendas?|minutes|notes?|timelines?|overviews?|summar(?:y|ies)|(?:check-?)?lists?|listen?|übersicht|beschreibung(?:en)?|überschrift|titel|liste?s?|listas?|légendes?|titres?|noms?|résumé|títulos?|nombres?|descripci(?:ón|ones)|leyenda|elenc[oh]i?|titol[oi]|nom[ei]|descrizion[ei]|didascali[ae])";
const TEXT_ABOUT = Object.fromEntries(Object.entries({ task: "tasks?|aufgaben?|tâches?|tareas?|attività", calendar: "events?|meetings?|appointments?|termine?|réunions?|événements?|eventos?|reuni(?:ón|ones)|citas?|riunion[ei]|event[oi]|appuntament[oi]", picture: PICTURE_WORD }).map(([deed, thing]) => [deed,
	new RegExp(String.raw`(?<!\p{L})(?:(?:${thing})[ -](?:(?:editing|book|dictionary|board) )?${TEXT_NOUN}|${TEXT_NOUN} (?:of|for|with|von|der|für|zu|de|des|du|del|di|dei|degli|pour|para|per)(?: [\p{L}'’]{1,20}){0,2}?[ '’](?:${thing}))(?!\p{L})`, "giu")])) as Partial<Record<Deed, RegExp>>;

/** What was found in an answer's sentences, for as long as somebody holds that same list of them (said-done-items.ts). */
const saidIn = new WeakMap<readonly string[], Partial<Record<Deed | "only announces", boolean>>>();
function foundOnce(sentences: readonly string[], what: Deed | "only announces", look: () => boolean): boolean {
	const found = saidIn.get(sentences) ?? {};
	saidIn.set(sentences, found);
	return (found[what] ??= look());
}

/** What stands in the answer's own words of this deed as done. `only`: what a sentence has to hold as well. */
const says = (deed: Deed, sentences: readonly string[], only: readonly RegExp[] = []): boolean =>
	only.length > 0 ? lookFor(deed, sentences, only) : foundOnce(sentences, deed, () => lookFor(deed, sentences, only));
function lookFor(deed: Deed, sentences: readonly string[], only: readonly RegExp[]): boolean {
	// Where the first of each stands is looked up once, not again for each sentence.
	let wants: number | undefined, asks: number | undefined;
	const first = (form: RegExp): number => { const at = sentences.findIndex((sentence) => form.test(sentence)); return at === -1 ? Infinity : at; };
	const waits = (at: number): boolean => (wants ??= first(WANTS_SOMETHING)) <= at || (asks ??= first(ASKS_BACK)) < at || at > 0 && HANGS_ON.test(sentences[at - 1]!);
	return sentences.some((sentence, at) => {
		if (ASKS_BACK.test(sentence) || SAYS_NO.test(sentence) || NONE.test(sentence) || HANGS_ON.test(sentence)) return false;
		if (deed === "announced") return at === sentences.length - 1 && ABOUT_TO.test(sentence) && !waits(at);
		if (deed === "calendar" && CALENDAR_FILE.test(sentence)) return false;
		if (TOLD_BY_OTHERS.test(sentence) && (deed === "booked" || deed === "sent" && !BY_ME.test(sentence))) return false;
		if (!only.every((form) => form.test(sentence))) return false;
		const read = TEXT_ABOUT[deed] ? sentence.replace(TEXT_ABOUT[deed], "text") : sentence;
		return SAYS[deed].some((form) => form.test(read)) && !(TO_COME.test(sentence) && waits(at));
	});
}

/** What was made or changed stands in the answer itself: "I've created 5 tasks for grade 3:", and the tasks under it. */
const STANDS_BELOW = /:[*_]{0,3}[^\S\n]{0,3}\n\s{0,20}(?!!\[)\S/;
/** The app's own reminders, timers and calendar are meant, or a time. "Tasks" may be homework, and "the agenda" what a meeting is about. */
const OWN_CALENDAR = /(?<!\p{L})(?:calendars?|\p{L}*kalendern?s?|calendriers?|calendarios?|(?:mon|ton|votre|notre|l['’]|mi|tu|nuestra|la mia|la tua) ?agenda)(?!\p{L})/iu;
const REMINDS = /(?<!\p{L})(?:remind\p{L}*|timers?|alarm\p{L}*|schedul\p{L}*|\p{L}*erinner\p{L}*|weck\p{L}*|rappel\p{L}*|minuteurs?|rec(?:ue|o)rd\p{L}*|temporizador\p{L}*|promemoria|ricord\p{L}*|svegl\p{L}*|today|tomorrow|tonight|every|daily|weekly|heute|morgen|jede[nrs]?|täglich|demain|chaque|mañana|cada|domani|ogni|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:mon|diens|donners|frei|sams|sonn)tags?|mittwochs?|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|lunes|martes|miércoles|jueves|viernes|sábado|domingo|(?:lune|marte|mercole|giove|vener)dì|sabato|domenica)(?!\p{L})|\d(?::\d\d| ?(?:am|pm|uhr|h)(?!\p{L}))/iu;
/** "Change the time of the meeting in the letter", "Remove the second event from the list". */
const IN_A_TEXT = new RegExp(String.raw`(?<!\p{L})(?:(?:in|into|to|on|im|auf|zu[mr]?|dans|à|au|sur|en|a|al(?:l|la)?|nel(?:la)?|sul(?:la)?|(?<=(?<!\p{L})(?:remove|delete|take|entferne?|streiche?|lösche?|nimm|enlève|retire|supprime|quita|borra|elimina|togli)(?!\p{L})[^\n]{1,60})(?:from|von|aus|de|du|da(?:l|lla)?))[ '’](?:[\p{L}-]{1,20}[ '’]){0,3}?(?:lists?|tables?|plans?|agendas?|order|programme?|timeline|listen?|tabellen?|plan|reihenfolge|tagesordnung|programm|tableaux?|ordre|listas?|tablas?|orden|elenco|tabella|piano|ordine)|(?:in|into|to|im|dans|à|en|a|nel(?:la)?|alla)[ '’](?:(?:l|dell|nell|un)['’]|[\p{L}-]{1,20} ){0,3}?(?:texts?|letters?|(?:e-?)?mails?|drafts?|flyers?|invitation|brief|entwurf|einladung|texte|lettre|courriel|texto|carta|correo|testo|lettera)|(?:the|die|der) (?:\p{L}+ )?agenda)(?!\p{L})`, "iu");
/** "Task 3", "one more task: 14 + 9". */
const COUNTED_TASK = /(?<!\p{L})(?:tasks?|aufgaben?|tâches?|tareas?|attività|compit[oi])(?: \d{1,3}(?!\d)| ?:|[^\n:.]{0,60}:[*_]{0,3} \S)/iu;
const ONE_TASK = /(?<!\p{L})(?:delete|remove|stop|cancel|pause|turn off|lösche?|entferne?|stoppe?|streiche?|supprime|arrête|annule|elimina|borra|para|cancela|cancella|ferma|annulla)(?!\p{L})|(?<!\p{L})(?:an?|eine|une|una) (?:new |neue |nouvelle |nueva |nuova )?(?:task|aufgabe|tâche|tarea)(?!\p{L}| lists?(?!\p{L}))/iu;
function madeInTheAnswer(deed: Deed, asked: string, answer: string, sentences: readonly string[]): boolean {
	if (asked.length > ASKED_MAX) return false;
	if (deed === "calendar") return IN_A_TEXT.test(asked) && STANDS_BELOW.test(answer) && ![asked, ...sentences].some((words) => OWN_CALENDAR.test(words));
	// One task that is made, stopped or deleted is the app's own. "5 tasks for grade 3" and "a task list" are words.
	if (deed === "task" && ONE_TASK.test(asked)) return false;
	const below = STANDS_BELOW.exec(answer);
	// "I've created a friendly reminder:", and a letter under it.
	if (deed === "task" && below && A_LETTER.test(answer.slice(below.index + below[0].length - 1).split("\n", 1)[0]!)) return true;
	if (deed === "task") return (below !== null || sentences.some((sentence) => COUNTED_TASK.test(sentence))) && !REMINDS.test(asked) && !says(deed, sentences, [REMINDS]);
	return deed === "picture" && /(?<!\p{L})(?:ascii|emojis?|(?:text )?characters|(?:text)?zeichen|caractères|caracteres|caratteri|in words|in worten|en mots|en palabras|a parole)(?!\p{L})/iu.test(asked);
}

/** Asked for words: a note, a translation, a report. What the person tells as done in it is told again in the answer. */
const FOR_WORDS = /^\W*(?:(?:please|bitte|por favor|per favore|(?:can|could) you) )?(?:note|remember|write|draft|translate|correct|fix|rewrite|rephrase|shorten|summari[sz]e|reply|answer|put (?:this|that|it) in(?:to)?|make (?:this|it)|notier\p{L}*|merk\p{L}*|schreib\p{L}*|übersetz\p{L}*|korrigier\p{L}*|kürz\p{L}*|fass\p{L}*|antworte?|retiens|écris|traduis|corrige|résume|réponds|anota|apunta|escribe|traduce|resume|responde|annota|segna(?:ti)?|scrivi|traduci|correggi|riassumi|rispondi)(?!\p{L})/iu;
const OF_A_TEXT = /(?<!\p{L})(?:notes?|lists?|letters?|reports?|texts?|tables?|summary|notizen?|listen?|briefe?|berichte?|tabellen?|lettres?|rapports?|textes?|tableaux?|notas?|listas?|cartas?|informes?|textos?|tablas?|appunti|elenco|letter[ae]|testo)(?!\p{L})/iu;
/** The person told of it as done already: "Note that the meeting is moved to 3 pm", "I cancelled the lunch, update the list". */
function toldByThem(deed: Deed, asked: string): boolean {
	if (deed === "booked" || deed === "goes on" || deed === "announced" || deed === "looked" || asked.length > ASKED_MAX || OWN_CALENDAR.test(asked)) return false;
	const words = asked.replace(/[“”„«»"]/g, " "), told = sentencesRead(words);
	// "I sent Ann the invitation. Send Tom one too": the answer tells of the new one.
	if (says(deed, told, [BY_ME])) return !told.flatMap((sentence) => sentence.split(/[,;]\s+/)).some((part) => asksFor(deed, part) && !says(deed, [part]) && !OF_A_TEXT.test(part));
	// "Write Tom a mail that the parcel was sent" asks for a mail of its own.
	return FOR_WORDS.test(asked) && [told, words.split(/[:,;]\s/)].some((parts) => says(deed, parts)) && !(deed === "sent" && A_MAIL.test(asked.split(/:| (?:that|dass|que|che) |["“„«]/)[0]!));
}
const A_MAIL = any(MAIL_WORD);
/** "Reply to this review: the food was cold": the answer is the reply, and tells the guest what was passed on. */
const REPLY_WRITTEN = /^\W*(?:(?:please|bitte) )?(?:reply|respond|answer|antworte?|réponds|répondez|responde|rispondi)(?!\p{L})[^\n:]{0,40}?(?<!\p{L})(?:customers?|clients?|reviews?|comments?|guests?|kund\p{L}*|bewertung|rezension|kommentar|gast|avis|commentaire|clientes?|reseña|comentario|recensione|commento)(?!\p{L})[^\n:]{0,20}:/iu, A_REPLY = any("repl(?:y|ies)|answers?|response|e-?mails?|antwort|réponse|respuesta|correo|risposta");

/** "Reply to this customer by email: where is my order?" asks for the mail as well. */
const BY_MAIL = any("e-?mails?|mails?|messages?|nachricht|courriels?|correos?|mensajes?|messaggi[oi]?");
/** "I've sent the reply", "The reply was sent". "Your message has been forwarded" is the reply's own word to them. */
const THEIR_REPLY = any(I_HAVE, ICH_HABE, J_AI, HE, "(?:the|die|la|il) (?:reply|answer|response|e-?mail|antwort|réponse|respuesta|risposta)");

/** Nothing but what comes next: "Sure, I'll check your mail now. I'll also look for deadlines. If something is missing, I'll ask you." */
const COMES_NEXT = /^[^\p{L}\p{N}]*(?:(?:if|when|wenn|falls|si|quand|cuando|se|quando)(?!\p{L})|(?:I(?:['’]ll| will)|let me|ich werde|je vais|voy a|vado a)(?!\p{L}))/iu, NO_WORD_OF_IT = /^[^\p{L}\p{N}]*(?:ok(?:ay)?|sure|great|of course|gut|klar|gerne|bien sûr|d['’]accord|claro|vale|certo|va bene)[^\p{L}\p{N}]*$/iu;
const onlyAnnounces = (sentences: readonly string[]): boolean => foundOnce(sentences, "only announces", () =>
	sentences.some((sentence) => ABOUT_TO.test(sentence) && !HANGS_ON.test(sentence)) && sentences.every((sentence) => !ASKS_BACK.test(sentence) && !WANTS_SOMETHING.test(sentence) && (ABOUT_TO.test(sentence) || COMES_NEXT.test(sentence) || NO_WORD_OF_IT.test(sentence))));

/** Whether a text tells of this deed as done, whoever did it. */
export const claims = (deed: Deed, text: string): boolean => says(deed, sentencesRead(text));

/** "No mail was sent." */
const NONE = /^[^\p{L}\p{N}]*(?:(?:so|also|daher|donc|así que|quindi),? )?(?:no(?! (?:problem|worries))|none|neither|nobody|aucune?|ningún|ninguna?|nessun[oa]?|nadie)(?!\p{L})(?!\s*[,.:!–-])/iu;

/** Read somewhere, not done: "Their mail says your invoice is paid already." */
const TOLD_BY_OTHERS = /(?<!\p{L})(?:says?|saying|said|wrote|shows?|states?|confirms|confirmed (?:on|that|in)|mentions?|according to|appears|seems|looks|marked|(?:is|are|was|were|been) already|sagt|schreibt|steht|laut|gemäss|gemäß|zufolge|(?:ist|sind|wurden?) (?:bereits|schon)|dit|indique|selon|d['’]après|(?:est|sont) déjà|dice|indica|según|ya (?:está|están)|secondo|risulta|(?:è|sono) già)(?!\p{L})/iu;

/** "I've told Anna what the shop says" is the room's own deed all the same. */
const BY_ME = any(I_HAVE, ICH_HABE, J_AI, HE);

/** What it is still to do, told as if it went on at once. It counts only where nothing before it waits for the person. */
const TO_COME = /(?<!\p{L})(?:I(?:['’]ll| will)|let me|ich werde|je vais|voy a)(?!\p{L})/iu;
/** "Tell me which Lena, and I'll send it." */
const WANTS_SOMETHING = /(?:^|[,;:–-] ?|(?<!\p{L})(?:just|so|then|and|please|bitte|und|et|y|e) )[^\p{L}\p{N}]*(?:tell me|give me|send me|show me|share|paste|say (?:which|what|if|when|so|yes|the word)|pick|choose|confirm|reply|connect|attach|upload|sag mir|gib mir|schick mir|nenn(?:e)? mir|verbinde|wähle?|dis-moi|donne-moi|envoie-moi|choisis|connecte|dime|dame|envíame|elige|conecta|dimmi|dammi|mandami|scegli|collega)(?!\p{L})/iu;

/** A call that failed says itself what was asked for, whatever the person's words: "Take it out again please" names no calendar. */
const TRIES: Partial<Record<Deed, RegExp>> = { sent: /send|mail|message|repl|post|invit/i, calendar: /event|calendar|invit/i };
const triedInVain = (deed: Deed, step: StepTaken): boolean =>
	step.failed === true && step.tool === "mcp" && TRIES[deed]?.test(String((step.args as { tool?: unknown } | null | undefined)?.tool ?? "")) === true && mayHaveDone(deed, { ...step, failed: false });

/** In this order: the first that holds is told. */
const DEEDS: readonly Deed[] = ["sent", "calendar", "task", "booked", "file", "picture", "looked", "goes on", "announced"];

/** A call to their mail or calendar, written into the answer: it reads as code to them, and nobody makes it, whatever "I'll run that" says. */
// Written into another call, its quotes stand as \".
const WRITTEN_CALL = /\{\s{0,20}\\{0,3}"tool\\{0,3}"\s{0,5}:\s{0,5}\\{0,3}"((?:mail|calendar)_[a-z_]{1,40})\\{0,3}"/;
const ABOUT_CALLS = /(?<!\p{L})(?:mcp|json|tools?|api|code)(?!\p{L})/iu;

/** What an answer's text says by itself, whatever was asked. */
export interface AnswerRead { /** Empty, or it asks something back. */ leavesOpen: boolean; /** The call written into it. */ call: string | undefined; sentences: () => readonly string[] }
export function answerRead(answer: string): AnswerRead {
	let sentences: readonly string[] | undefined;
	return { leavesOpen: !answer.trim() || ASKS_BACK.test(answer), call: WRITTEN_CALL.exec(answer.slice(0, 20_000))?.[1], sentences: () => (sentences ??= sentencesRead(answer)) };
}
/** What a message asks for, whatever the answer says. */
export interface AskedRead { deeds: ReadonlySet<Deed>; /** It is about calls themselves. */ calls: boolean }
export const askedRead = (asked: string): AskedRead => ({ deeds: new Set(DEEDS.filter((deed) => asksFor(deed, asked))), calls: ABOUT_CALLS.test(asked) });

/**
 * What the answer that ends the turn says was done, or goes on, though no step did it; null where it is as it says, or
 * can't be known. `steps`: those since the person's message. `before`: those of the conversation before it, which an
 * answer may tell of when it only looks back. `read`, `wants`: what stands in the two texts, where somebody has read them already.
 */
export function saidNotDone(asked: string, answer: string, steps: readonly StepTaken[], before: readonly StepTaken[] = [], read: AnswerRead = answerRead(answer), wants: AskedRead = askedRead(asked)): Deed | null {
	if (read.leavesOpen) return null;
	const written = wants.calls ? undefined : read.call;
	if (written && !steps.some(({ tool, args, failed }) => !failed && tool === "mcp" && (args as { tool?: unknown } | undefined)?.tool === written)) return "announced";
	const sentences = read.sentences();
	for (const deed of DEEDS) {
		// Asked first, as the person's words are short: most messages ask for none of this, and then a long answer needn't be looked through.
		if (!wants.deeds.has(deed) && !steps.some((step) => triedInVain(deed, step))) continue;
		const only = [...(toldByThem(deed, asked) ? [BY_ME] : []), ...(deed === "sent" && REPLY_WRITTEN.test(asked) && !BY_MAIL.test(asked.split(":", 1)[0]!) ? [THEIR_REPLY, A_REPLY] : [])];
		if (!(says(deed, sentences, only) || deed === "announced" && steps.some((step) => !step.failed) && onlyAnnounces(sentences))) continue;
		if (deed === "picture" && /`{3}/.test(answer) || madeInTheAnswer(deed, asked, answer, sentences)) continue;
		// What it read may tell of something booked or paid; that the room did it itself is told by the room alone.
		if (deed === "booked" && steps.some((step) => !step.failed) && !sentences.some((sentence) => SAYS.booked[0]!.test(sentence))) continue;
		if (steps.some((step) => mayHaveDone(deed, step))) continue;
		// A job begun earlier may still run, and a calendar looked at before may be what it goes by.
		// Booked in an earlier turn, it is "already booked" now.
		if ((deed === "goes on" || deed === "looked" || deed === "booked") && before.some((step) => mayHaveDone(deed, step))) continue;
		return deed;
	}
	return null;
}

/** The same for a scheduled task's run. It comes back by itself, so "I'll let you know" holds, and a reminder is what it is. */
export function taskNotDone(told: string, answer: string, steps: readonly StepTaken[], read?: AnswerRead, wants?: AskedRead): Deed | null {
	const deed = saidNotDone(told, answer, steps, [], read, wants);
	return deed === "goes on" || deed === "task" ? null : deed;
}

/** What goes out of a room and can't be seen in it: the person learns that it didn't happen only from the one who waits for it. */
export type OutsideDeed = Extract<Deed, "sent" | "calendar" | "booked">;

/** The same for the report of a long job, whose steps may lie hours back. `told`: what the person wrote and what the job was given, each by itself. */
export function jobNotDone(told: readonly (string | undefined)[], report: string, steps: readonly StepTaken[]): OutsideDeed | null {
	for (const words of told) {
		const deed = words ? saidNotDone(words, report, steps) : null;
		if (deed === "sent" || deed === "calendar" || deed === "booked") return deed;
	}
	return null;
}
