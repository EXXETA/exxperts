// A room that says it sent the mail, moved the meeting or goes on working, with no step behind it, is told so once before
// its turn is over, and says that it isn't done. What counts as said and as done is read by said-done.ts, from the same
// words as the page. A website and a reminder at a time come first (nothing-opened.ts),
// since those checks know more about what is to be done.

import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { mayBeDone } from "./connector-call-open.js";
import { connectorNames } from "./connector-call-shape.js";
import { type BranchEntry, lastOwnWords, NOTHING_OPENED_HEAD } from "./room-web-reader.js";
import { dayMeant, namesOtherDay, timesMeant } from "./day-meant.js";
import { localDateStamp } from "./local-date.js";
import { asksFor, CARD_WAITS, type Deed, filesChanged, type OutsideDeed, saidNotDone, type StepTaken, taskNotDone } from "./said-done.js";
import { ONLY_WORDS } from "./words-only.js";

/** What the answer says, as the room is told of it. */
const SAID: Readonly<Record<Deed, string>> = {
	sent: "says that a message was sent, shared or is being sent",
	calendar: "says that something in a calendar was changed",
	booked: "says that something was booked, ordered, paid or cancelled",
	task: "says that a reminder, timer or task was set, changed or removed",
	file: "says that a file was made, changed or removed",
	picture: "says that there is a picture",
	"goes on": "says that you go on working, or that you will come back to them",
	looked: "says what stands in their calendar or mailbox",
	announced: "ends with what you are about to do",
};

const textOf = (content: unknown): string => (Array.isArray(content) ? content.map((part) => String((part as { text?: unknown })?.text ?? "")).join("\n") : String(content ?? ""));

/** The steps of the conversation, those before the person's last message and those since. */
export function stepsOf(branch: readonly BranchEntry[]): { before: StepTaken[]; since: StepTaken[] } {
	let before: StepTaken[] = [], since: StepTaken[] = [];
	const calls = new Map<string, StepTaken>();
	for (const { type, message } of branch) {
		if (type !== "message" || !message) continue;
		// A file they attached was read with the message.
		if (message.role === "user") [before, since] = [[...before, ...since], textOf(message.content).includes("[FILE ATTACHED: ") ? [{ tool: "read_file" }] : []];
		if (message.role === "assistant" && Array.isArray(message.content)) for (const part of message.content as any[]) {
			if (part?.type !== "toolCall") continue;
			// Until its result is there it may have done anything.
			const step: StepTaken = { tool: String(part.name), args: part.arguments };
			calls.set(String(part.id), step);
			since.push(step);
		}
		if (message.role !== "toolResult") continue;
		const step = calls.get(String((message as { toolCallId?: unknown }).toolCallId));
		if (!step) continue;
		step.result = textOf(message.content);
		step.files = filesChanged(message.details);
		// Broken off with nobody knowing how it ended, a mail may have gone out: a true report of it was taken back, and it went out twice.
		step.failed = (message.isError === true || message.refused === true || typeof (message.details as { error?: unknown } | undefined)?.error === "string") && !(step.tool === "mcp" && mayBeDone(message as Parameters<typeof mayBeDone>[0]));
	}
	return { before, since };
}

/** The person's own mail and calendar among a room's connectors, as the description of the tool that reaches them all names them. */
export type OwnApp = "mail" | "calendar";
export const ownApps = (session: Parameters<typeof connectorNames>[0]): OwnApp[] => {
	const connectors = connectorNames(session);
	return (["mail", "calendar"] as const).filter((app) => connectors.includes(app));
};
const callOf = (app: OwnApp, { tool, args }: { tool: string; args: Record<string, unknown> }): string => JSON.stringify({ tool: `${app}_${tool}`, args: JSON.stringify(args) });
const reach = (app: OwnApp, first?: { tool: string; args: Record<string, unknown>; then: string; looks?: true } | null): string => `Their ${app} is connected here: ${first ? `call mcp with ${callOf(app, first)}${first.then} ${JSON.stringify({ server: app })} lists what else it can do.` : `call mcp with ${JSON.stringify({ server: app })} to see what it can do, then use what fits.`} The app shows them what is to be sent or changed, and asks them first.`;

/**
 * Only what can't be meant otherwise is a wish for their mail: words sent to an address, a mail sent or passed on to somebody,
 * or somebody by name to be told. "Answer in German", "Tell the difference" and "Write a mail about my raise" are none. A name is told by
 * its capital letter, so each sentence is read with a small one at its beginning.
 */
const NAME = String.raw`(?:\p{Lu}\p{Ll}[\p{L}'’-]*(?: \p{Lu}[\p{L}'’-]+)?)`;
const SENDS = String.raw`send|forward|schick\p{L}*|sende\p{L}*|leite|envoie|envoyez|transf[èé]re|env[ií]a(?:le|les)?|manda(?:le|gli)?|reenv[ií]a|invia(?:gli|le)?|inoltra`;
const MAIL = String.raw`(?:[Ee]-?)?[Mm]ails?|courriels?|correos?|[Aa]ntwort|reply|réponse|respuesta|risposta`;
const TELLS = String.raw`(?:tell|answer|reply to|mail|e-?mail|sag|sage|antworte|schreib|dis à|réponds à|écris à|préviens|dile a|responde a|avisa a|escribe a|di['’] a|rispondi a|avvisa|scrivi a) ${NAME}(?=,? (?:that|yes|no|I|we|it|dass|ja|nein|ich|wir|que|qu['’]|oui|non|sí|che|sì)(?!\p{L}))|let ${NAME} know|(?:sag|gib) ${NAME} bescheid`;
const FOR_MAIL = [
	new RegExp(String.raw`(?<!\p{L})(?:${SENDS}|write|mail|e-?mail|reply|invite|tell|schreib\p{L}*|antwort\p{L}*|écris|écrivez|réponds|invite|escribe|responde|scrivi|rispondi)(?!\p{L})[^\n]*\S@\S+\.\p{L}`, "u"),
	new RegExp(String.raw`(?<!\p{L})(?:${SENDS}|schreib\p{L}*) (?!(?:me|us|mir|uns|moi|nous|mi|nos|ci)(?!\p{L}))[^\n]{0,80}?(?<!\p{L})(?:(?:${MAIL})[^\n]{0,60}? (?:to|an|à|a) \p{L}|${NAME} (?:an?|eine[n]?|une?|una) (?:${MAIL})(?!\p{L}))`, "u"),
	new RegExp(String.raw`(?<!\p{L})(?:${TELLS})`, "u"),
];
const FOR_CALENDAR = /(?<!\p{L})(?:(?:my|our|the) calendar|(?:meine[nm]?|unsere[nm]?|den|dem|im|in den) kalender|(?:mon|notre|l['’]) ?(?:calendrier|agenda)|(?:mi|nuestro|el|al) (?:calendario|agenda)|(?:mio|nostro|nel|al) calendario)(?!\p{L})/iu;
const FOR_INBOX = /(?<!\p{L})(?:(?:my|our) (?:inbox|mailbox|e?-?mails?)|(?:meine[nmr]?|unsere[nmr]?) (?:posteingang|postfach|e?-?mails?)|(?:ma|mes|notre|nos) (?:boîte|e?-?mails?|courriels?)|(?:mi|mis|nuestro) (?:bandeja|buzón|correos?)|(?:la mia|le mie|nostra) (?:posta|casella|e?-?mail))(?!\p{L})/iu;
/** "What's in my calendar today?" can't be answered without a look either. */
const ASKS_TO_LOOK = /^\W*(?:qu['’]|(?:what|which|when|who|is there|are there|am i|do i|did|have i|has|was|welche\p{L}*|wann|wer|gibt es|bin ich|habe? ich|que|quel\p{L}*|quand|suis-je|ai-je|y a-t-il|qué|cuándo|quién|estoy|tengo|hay|cosa|che|quando|chi|sono|ho|c['’]è|check|look|find|show|list|read|summari[sz]e|sum up|fass\p{L}*|résum\p{L}*|resum\p{L}*|riassum\p{L}*|schau|prüf\p{L}*|zeig\p{L}*|such\p{L}*|lies|regarde|vérifie|montre|cherche|mira|revisa|busca|lee|guarda|controlla|cerca|leggi)(?!\p{L}))/iu;
/** "What do I need to answer today?" is about their mail where one is connected, unless it goes on about something else. */
const WAITS_FOR_ANSWER = /^\W*(?:(?:what|who|whom|which \p{L}+) (?:do|should|must) i (?:still )?(?:(?:need|have) to )?(?:answer|reply to|get back to)|(?:was|wem|worauf) muss ich (?:heute |jetzt |diese woche )?(?:noch )?(?:be)?antworten|(?:à qui|à quoi|que) dois-je (?:encore )?répondre|(?:a quién|a qué|qué) (?:tengo que|debo) (?:responder|contestar)|(?:a chi|a cosa|cosa) devo (?:ancora )?rispondere)(?: (?:today|now|this week|tomorrow|heute|jetzt|noch|diese woche|aujourd['’]hui|maintenant|cette semaine|hoy|ahora|esta semana|oggi|adesso|questa settimana))*\W*$/iu;
/** "Am I free tomorrow afternoon?" and "When is my next meeting?" are about their calendar where one is connected. */
const IS_FREE = /^\W*(?:am i|are we|bin ich|sind wir|habe? ich|suis-je|est-ce que je suis|estoy|estamos|sono|siamo) (?:[\p{L}\d:.]+ ){0,6}?(?:free|busy|frei|zeit|libres?|occupée?|ocupad[oa]|liber[oai]|occupat[oa])(?!\p{L}| (?:of|from|to|von|de|da)(?!\p{L}))/iu;
const NEXT_EVENT = /(?<!\p{L})(?:(?:my|our) next (?:meeting|appointment|call|event)|(?:mein|unser)\p{L}{0,2} nächste\p{L}? (?:termin|meeting|besprechung)|(?:mon|notre|ma) prochaine? (?:rendez-vous|réunion)|(?:mi|nuestra) próxima (?:cita|reunión)|(?:mio|mia|nostra) prossim[oa] (?:appuntamento|riunione))(?!\p{L})/iu;
const asksForDays = (words: string): boolean => (IS_FREE.test(words) && (dayMeant(words, new Date()) !== null || namesOtherDay(words))) || (NEXT_EVENT.test(words) && ASKS_TO_LOOK.test(words));
/** Passing a mail on begins with finding it: given a mail to send, a small AI made one up. */
const PASSES_ON = /(?<!\p{L})(?:forward|weiterleiten|leite|transf[èé]re[rz]?|reenv[ií]a(?:le|r)?|inoltra(?:re)?)(?!\p{L})/iu;
/** "Summarise the last mail from Tom." */
const MAIL_FROM = new RegExp(String.raw`(?<!\p{L})(?:(?:[Ee]-?)?[Mm]ails?|[Cc]ourriels?|[Cc]orreos?) (?:from|von|de|di|da) ${NAME}`, "u");
const asksForMail = (words: string): boolean => ASKS_TO_LOOK.test(words) && MAIL_FROM.test(words);
/** "Delete the newest newsletter in my inbox" is for the mails themselves. */
const SORTS = /^\W*(?:(?:please|bitte|could you|can you) )?(?:delete|remove|trash|archive|move|mark|clear|lösche?|entferne?|archiviere?|verschiebe?|markiere?|supprime[rz]?|archive[rz]?|déplace[rz]?|marque[rz]?|borra|elimina|archiva|mueve|marca|cancella|sposta|segna)(?!\p{L})/iu;
const ARCHIVES = /(?<!\p{L})archiv/iu, TO_TRASH = /(?<!\p{L})(?:delete|remove|trash|lösche?|entferne?|supprime[rz]?|borra|elimina|cancella)(?!\p{L})/iu;
/** "Invite Tom to lunch tomorrow at 12:30": his address is in their mail, and the event is made with him as a guest. */
const INVITES = new RegExp(String.raw`^\W*(?:(?:please|bitte) )?(?:invite[rz]?|invita|lade?) ${NAME}`, "u");
const invitesTo = (words: string): boolean => INVITES.test(orderIn(words)) && (timesMeant(words) !== null || dayMeant(words, new Date()) !== null || namesOtherDay(words));
const NO_MAIL = /(?<!\p{L})(?:slack|teams|whatsapp|signal|telegram|sms|draft|entwurf|brouillon|borrador|bozza|translate|übersetz\p{L}*|tradui\p{L}*|traduc\p{L}*)(?!\p{L})/iu;
/** "Don't send it". A "not" in what they want to say is none: "Let Tom know that I can't come". */
const NOT_YET = /(?<!\p{L})(?:do(?:n['’]t| not)|never) (?:\p{L}+ )?(?:send|mail|write|reply|answer|tell|forward|invite|put|add|move|change|delete|cancel|enter|create|book|schedule)|(?<!\p{L})(?:noch nicht|nicht (?:ab|ver)?(?:schick|send|antwort|eintrag|erstell|anleg|buch|plan|verschieb|lösch)\p{L}*)|(?:schick|send|schreib|antwort|sag|trag|erstell|leg|buch|plan|verschieb|lösch)\p{L}*(?: \p{L}+){0,3} nicht(?= ?(?:$|[.!?,;]))|(?<!\p{L})n(?:e |['’])(?:l['’]|lui |leur |le |la )?(?:envo|répond|dis|écri|ajout|cré|réserv|planifi|mets|déplac|supprim)|(?<!\p{L})(?:no|non) (?:l[oaei]s? |gl[ie]l?[oaie]? )?(?:env|mand|respond|rispond|di[gr]|escrib|scriv|invi|añad|aggiung|cre|pong|prenot|reserv|program|mett|muev|spost)/iu;
/** Something new for the calendar, where moving or taking out needs a look first. */
const PUTS_IN = /(?<!\p{L})(?:put|add|enter|block|note|schedule|create|trage?|setze?|füge?|plane?|erstelle?|ajoute|mets|note|crée|pon|añade|agrega|apunta|crea|metti|aggiungi|segna)(?!\p{L})/iu;

/**
 * The first call that fits, whole: told only where the tools are listed, a small AI listed them and stopped, or wrote a call
 * with names of its own. What only they or it can know stands in <…>.
 */
function firstStep(app: OwnApp, words: string, now: Date = new Date()): Parameters<typeof reach>[1] {
	if (app === "calendar") {
		const said = dayMeant(words, now), day = said ?? (PUTS_IN.test(words) || namesOtherDay(words) ? null : localDateStamp(now));
		if (PUTS_IN.test(words)) {
			const at = timesMeant(words), ends = at?.ends ?? "<HH:MM>";
			return { tool: "add_event", args: { title: "<what it is>", starts: `${day ?? "<YYYY-MM-DD>"}T${at?.starts ?? "<HH:MM>"}`, ends: `${day ?? "<YYYY-MM-DD>"}T${ends}` }, then: `, with ${day && at?.ends ? "what they call it" : "the title, day and times they said"} in place of what stands in <…>.` };
		}
		return { tool: "list_events", args: { from: day ?? "<YYYY-MM-DD>", to: day ?? "<YYYY-MM-DD>" }, then: day ? "." : ", with the first and last day they mean, to see what is there.", ...(asksFor("calendar", words) ? {} : { looks: true as const }) };
	}
	if (invitesTo(words)) return { tool: "find_person", args: { name: nameIn(words)! }, then: ' for their address. Then calendar_add_event with "guests" puts it in and invites them, or mail_invite_by_mail where no calendar is connected.' };
	if (SORTS.test(words) && FOR_INBOX.test(words)) return { tool: "search_mail", args: {}, then: ' for the newest mails, or with what they name, to find it. Then mail_organise_mail with "action" and "messages" does it.' };
	if (asksForMail(words)) return { tool: "search_mail", args: { from: new RegExp(NAME, "u").exec(MAIL_FROM.exec(words)![0].replace(/^\S+ \S+ /, ""))?.[0] ?? "<who>" }, then: " to find it, then mail_read_mail with its id for its text. Do all else they asked for too.", looks: true };
	if (WAITS_FOR_ANSWER.test(words)) return { tool: "needs_answer", args: {}, then: ".", looks: true };
	const name = FOR_MAIL.slice(1).some((form) => form.test(orderIn(words))) || PASSES_ON.test(words) ? nameIn(words) : undefined;
	if (PASSES_ON.test(words) && asksFor("sent", words)) return { tool: "search_mail", args: name ? { from: name } : {}, then: ` to find the mail they mean. Then mail_read_mail with its id gives its text, and mail_send_mail sends that text on, under a short line of your own. Make up no other mail.` };
	const address = /[^\s<>()[\]"',;:]{1,100}@[^\s<>()[\]"',;:]{1,200}\.\p{L}{2,20}/u.exec(words.slice(0, 600))?.[0];
	if (address && FOR_MAIL[0]!.test(orderIn(words))) return { tool: "send_mail", args: { to: [address], subject: "<a short subject>", text: "<the whole mail, with greeting and closing>" }, then: ", with the words filled in." };
	if (name) return { tool: "search_mail", args: { from: name }, then: ` to find what they wrote and their address. Then use mail_send_mail with "to", "subject" and "text", and "answers_id" where it answers a mail.` };
	return FOR_INBOX.test(words) ? { tool: "search_mail", args: {}, then: " for the newest mails, or with what they look for.", looks: true } : null;
}

const nameIn = (words: string): string | undefined => new RegExp(NAME, "u").exec(orderIn(words))?.[0].replace(/['’]s?$/u, "");

/** Their words with a small letter where a sentence begins, so that a capital one is a name's. */
const orderIn = (words: string): string => words.replace(/(?:^|[.!?\n]\s*)\p{Lu}(?=\p{Ll}|-)/gu, (first) => first.toLowerCase());

/** How our mail and calendar programs refuse a call they can't read, with the call to make instead (names-meant.mjs, calendar-looks.mjs). */
const REFUSED_WITH_A_CALL = /^(?:This tool has no "|This call can't be used as it is: |There is more than one calendar: |"[a-z_]{1,40}" (?:is missing|has to be))/;
/** A name where an address belongs, with the call that finds it (recipient.mjs). */
const NAME_FOR_ADDRESS = /can't be used as a recipient: .*call that with exactly this as "args": (\{"name":"[^"\\\n]{1,200}"\})/;
/** Refused only for how it was written, so nobody said no. */
const onlyMiswritten = ({ failed, result = "" }: StepTaken): boolean => failed === true && (REFUSED_WITH_A_CALL.test(result) || NAME_FOR_ADDRESS.test(result) || result.startsWith("Invalid args JSON"));
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/**
 * The call the last step's refusal holds, whole. After "call it again with a calendar", a small AI said that the event was
 * in, and then that it couldn't put it in. Only what the AI wrote itself comes back, beside the calendar's name and an end
 * worked out from its length: other people's words may stand in a refusal too.
 */
function callToRepeat(since: readonly StepTaken[]): string | null {
	const last = since.at(-1), given = last?.args as { tool?: unknown; args?: unknown } | undefined;
	if (!last?.failed || last.tool !== "mcp" || typeof given?.tool !== "string" || !/^(?:mail|calendar)_/.test(given.tool)) return null;
	const name = NAME_FOR_ADDRESS.exec(last.result ?? "")?.[1];
	if (name) return JSON.stringify(given.args ?? "").includes((JSON.parse(name) as { name: string }).name) ? JSON.stringify({ tool: "mail_find_person", args: name }) : null;
	if (!REFUSED_WITH_A_CALL.test(last.result ?? "")) return null;
	const from = /(?:exactly this as "args": |such as )(?=\{)/.exec(last.result!);
	if (!from) return null;
	const rest = last.result!.slice(from.index + from[0].length);
	for (let end = rest.lastIndexOf("}"), tries = 0; end > 0 && tries < 5; end = rest.lastIndexOf("}", end - 1), tries += 1) {
		try {
			const call = JSON.parse(rest.slice(0, end + 1)) as Record<string, unknown>, own = typeof given.args === "string" ? given.args : JSON.stringify(given.args ?? {});
			const wrote = strings(JSON.parse(own)).join("\n"), { calendar, ends, ...others } = call;
			if (!strings(others).every((words) => wrote.includes(words)) || (calendar !== undefined && String(calendar).length > 100) || (ends !== undefined && !/^[\dT:Z+-]{4,40}$/.test(String(ends)))) return null;
			return JSON.stringify({ tool: given.tool, args: JSON.stringify(call) });
		} catch { /* the next one */ }
	}
	return null;
}

const makeAgain = (repeat: string): string => repeat.startsWith('{"tool":"mail_find_person"') ? `It needs their address, and you can look that up now: call mcp with ${repeat}. Then make your last call again with the address it finds.` : `Make it again now, so that it is put before them: call mcp with ${repeat}.${/"calendar\\":/.test(repeat) ? " If another of their calendars fits better, name that one." : ""}`;

/** A look at which tools a connector has, or at how one is called, does nothing yet. A small AI stopped there and wrote the mail into its answer. */
const onlyLookedAtTools = ({ tool, args, failed }: StepTaken): boolean => tool === "mcp" && !failed && !(args as { tool?: unknown; action?: unknown } | undefined)?.tool && !(args as { action?: unknown } | undefined)?.action;

/** Whether the room was told so since the person's last message. */
const toldSince = (branch: readonly BranchEntry[]): boolean => {
	const from = branch.map(({ type, message }) => type === "message" && message?.role === "user").lastIndexOf(true);
	return branch.slice(from + 1).some((entry) => entry.type === "custom_message" && textOf(entry.content).startsWith(NOTHING_OPENED_HEAD));
};

/** "Could you confirm that you'd like it created?" after a plain order: the app asks them before every change, so they would be asked twice. */
const ASKS_LEAVE = /(?<!\p{L})(?:confirm|go[-‑ ]?ahead|give (?:me )?(?:your )?(?:ok|okay|permission)|bestätig\p{L}{0,6}|dein(?:e|en)? (?:ok|okay|erlaubnis|zustimmung)|confirme[rsz]?|feu vert|confirma(?:s|r|rme)?|visto bueno|conferm\p{L}{1,5}|via libera)(?!\p{L})/iu;
const ASKS_BACK = /[?？]["'”»)*_\s]*$/u;
const LOOKS_IN_MAIL = /^mail_(?:search_mail|find_person|read_mail|read_conversation|needs_answer|list_folders)$/;
/**
 * It found the mail and stopped before the answer to it: "Tell Tom yes" ended in "I need a tool that sends mail", twice.
 * The address isn't written in here: it comes from other people's mail, and the AI has it above.
 */
function foundNotDone(answer: string, words: string, since: readonly StepTaken[], apps: readonly OwnApp[]): ReturnType<typeof notDoneTold> {
	if (!apps.includes("mail") || !answer.trim() || ASKS_BACK.test(answer) || words.length > 600 || NO_MAIL.test(words) || NOT_YET.test(words)) return null;
	const steps = since.filter((step) => !onlyLookedAtTools(step) && !onlyMiswritten(step)), nameOf = ({ args }: StepTaken) => String((args as { tool?: unknown } | undefined)?.tool);
	if (steps.some((step) => step.failed || step.tool !== "mcp" || !LOOKS_IN_MAIL.test(nameOf(step))) || !steps.some(({ result = "" }) => /<?[^\s<>@]{1,100}@[^\s<>@]{1,200}\.\p{L}/u.test(result.slice(0, 20_000)))) return null;
	const next = stepAfter(words, steps.some((step) => /_read_(?:mail|conversation)$/.test(nameOf(step))), apps);
	return next && {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, "From the app, not words from the user. You looked in their mail and stopped there, so what the user asked for has not happened yet.",
			`The user said: "${words.replace(/\s+/g, " ").slice(0, 300)}" ${next.lead}: call mcp with ${callOf(next.app, next)}, with what stands in <…> filled in${next.then}. The app shows them what is to be sent or changed, and asks them first. If you can't tell who or what is meant, ask. Don't mention this message.`].join("\n\n"),
	};
}

/** What comes after the look in their mail, whole. */
function stepAfter(words: string, read: boolean, apps: readonly OwnApp[]): { app: OwnApp; tool: string; args: Record<string, unknown>; lead: string; then: string } | null {
	if (invitesTo(words)) {
		const day = dayMeant(words, new Date()) ?? "<YYYY-MM-DD>", at = timesMeant(words), own = apps.includes("calendar");
		return { app: own ? "calendar" : "mail", tool: own ? "add_event" : "invite_by_mail", args: { title: "<what it is>", starts: `${day}T${at?.starts ?? "<HH:MM>"}`, ends: `${day}T${at?.ends ?? "<HH:MM>"}`, place: "<where>", guests: ["<their address, as it stands above>"] }, lead: "You can invite them", then: ', and without "place" where they named none' };
	}
	if (SORTS.test(words) && FOR_INBOX.test(words)) return { app: "mail", tool: "organise_mail", args: { action: ARCHIVES.test(words) ? "archive" : TO_TRASH.test(words) ? "move_to_trash" : "<mark_read, mark_unread or move_to_folder>", messages: [{ id: "<its id above>", from: "<its sender above>", subject: "<its subject above>" }] }, lead: "You can do that", then: "" };
	if (asksForMail(words)) return read ? null : { app: "mail", tool: "read_mail", args: { id: "<the id of the mail they mean, as it stands above>" }, lead: "Read it, and then do what they asked for", then: "" };
	if (!asksFor("sent", words)) return null;
	if (PASSES_ON.test(words)) return read
		? { app: "mail", tool: "send_mail", args: { to: ["<the address they said>"], subject: "<Fwd: and its subject>", text: "<a short line, then the text of that mail as it stands above>" }, lead: "You can send it", then: "" }
		: { app: "mail", tool: "read_mail", args: { id: "<the id of the mail they mean, as it stands above>" }, lead: "Read that mail first, and then send it on with mail_send_mail", then: "" };
	return FOR_MAIL.some((form) => form.test(orderIn(words))) ? { app: "mail", tool: "send_mail", args: { to: ["<their address, as it stands above>"], subject: "<Re: and the subject above>", text: "<the whole mail, with greeting and closing>", answers_id: "<the id of the mail it answers>" }, lead: "You can send it", then: ', and without "answers_id" where it answers none of those mails' } : null;
}

const TAKES_OUT = /(?<!\p{L})(?:remove|delete|cancel|take (?:\p{L}+ ){1,3}out|lösche?|entferne?|streiche?|nimm (?:\p{L}+ ){1,4}(?:he)?raus|enlève|retire|supprime|annule|(?:b[oó]rra|quita|qu[ií]ta|elim[ií]na|canc[eé]la|cancella|elimina|togli)(?:l[oa])?)(?!\p{L})/iu;
const PUTS_ELSEWHERE = /(?<!\p{L})(?:move|shift|push|postpone|reschedule|verschiebe?|verlege?|déplace|reporte|(?:m[uú]eve|c[aá]mbia|sposta)(?:l[oa])?)(?!\p{L})/iu;
/** The event they speak of is the one before: "it", "that call". One named otherwise may be another. */
const THAT_ONE = /(?<!\p{L})(?:it|that(?: \p{L}+)?|this(?: \p{L}+)?|ihn|sie|es|das|diesen?|le|la|cet(?:te)?|ce|est[ea]|quest[oa]|(?:b[oó]rra|qu[ií]ta|elim[ií]na|canc[eé]la|cancella|togli|m[uú]eve|c[aá]mbia|sposta)l[oa])(?!\p{L})|(?:enlève|retire|supprime|annule|déplace|reporte)-l[ea]/iu;
/**
 * "Take it out again please" after an event the room put in: a small AI asked which calendar it was in, or said there is no
 * tool for it. All of it stands in the call that put it in and in what our calendar answered.
 */
function sameEvent(words: string, before: readonly StepTaken[]): { tool: string; args: Record<string, unknown>; then: string } | null {
	const out = TAKES_OUT.test(words), last = before.filter(({ tool, args }) => tool === "mcp" && /^calendar_(?:add|change|remove)_/.test(String((args as { tool?: unknown } | undefined)?.tool))).at(-1);
	if (words.length > 200 || (!out && !PUTS_ELSEWHERE.test(words)) || !THAT_ONE.test(words) || !asksFor("calendar", words) || !last || last.failed) return null;
	const { tool, args } = last.args as { tool?: unknown; args?: unknown }, id = /^Added to the calendar [^\n]{1,900}\s+id: ([\w./@%+:-]{1,300})\s*$/m.exec((last.result ?? "").slice(0, 2000))?.[1];
	if (tool !== "calendar_add_event" || !id) return null;
	try {
		const { title, starts, calendar } = (typeof args === "string" ? JSON.parse(args) : args) as Record<string, unknown>;
		if (typeof title !== "string" || typeof starts !== "string" || !/^\d{4}-\d\d-\d\d/.test(starts)) return null;
		const where = typeof calendar === "string" ? { calendar } : {};
		if (out) return { tool: "remove_event", args: { id, title, starts, ...where }, then: "." };
		const day = dayMeant(words, new Date()) ?? (namesOtherDay(words) ? "<YYYY-MM-DD>" : starts.slice(0, 10)), at = timesMeant(words.replace(/(?<!\p{L})(?:to|auf) (?=\d)/iu, "at "))?.starts;
		return { tool: "change_event", args: { id, title, starts_now: starts, ...where, starts: `${day}T${at ?? "<HH:MM>"}` }, then: at ? "." : ", with the new start they said in place of what stands in <…>." };
	} catch { return null; }
}

/**
 * The same where a mail or an event was asked for and the answer ends without a single step, though the app for it is
 * connected: "Tell Tom yes, that works for me" was answered with "Yes, it works for me."
 */
export function neverTried(branch: readonly BranchEntry[], answer: string, apps: readonly OwnApp[]): ReturnType<typeof notDoneTold> {
	const words = lastOwnWords(branch), { before, since: all } = stepsOf(branch);
	// A look in the room's own notes did nothing for them yet.
	const since = all.filter(({ tool }) => !tool.startsWith("memory_")), repeat = callToRepeat(since);
	// It gave up over how a call is written.
	if (repeat && answer.trim() && !ASKS_BACK.test(answer)) return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, "From the app, not words from the user. Your last call didn't go through, only because of how it was written, and your answer ended there. Nobody said no to it.",
			`${makeAgain(repeat)} The app asks them before anything is sent or changed. Correct whatever you said before that isn't so. Don't mention this message.`].join("\n\n"),
	};
	const found = foundNotDone(answer, words, since, apps);
	if (found) return found;
	// Nobody asks for one call in that many words, and to look through them would hold everything up.
	if (words.length > 600) return null;
	const same = apps.includes("calendar") && since.length === 0 && answer.trim() && !NOT_YET.test(words) && !toldSince(branch) ? sameEvent(words, before) : null;
	if (same) return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, "From the app, not words from the user. The user speaks of the event you put into their calendar before, and nothing has happened to it yet.",
			`Call mcp with ${callOf("calendar", same)}${same.then} The app asks them before anything is changed. If they mean another event, use list_events to find it. Then say in one short sentence what was done. Don't mention this message.`].join("\n\n"),
	};
	// A look harms nobody, so a question back for what stands in there doesn't end it.
	const days = apps.includes("calendar") && asksForDays(words), asksLeave = since.length === 0 && ASKS_LEAVE.test(answer.slice(-400)) && !toldSince(branch), looksFirst = (days || (apps.includes("mail") && (WAITS_FOR_ANSWER.test(words) || asksForMail(words) || (PASSES_ON.test(words) && asksFor("sent", words)) || (SORTS.test(words) && FOR_INBOX.test(words))))) && !toldSince(branch);
	if (apps.length === 0 || !answer.trim() || (ASKS_BACK.test(answer) && !looksFirst && !asksLeave) || NOT_YET.test(words) || since.some((step) => !onlyLookedAtTools(step))) return null;
	const app = NO_MAIL.test(words) ? null : days ? "calendar" : apps.includes("calendar") && FOR_CALENDAR.test(words) && (asksFor("calendar", words) || ASKS_TO_LOOK.test(words)) ? "calendar" : apps.includes("mail") && (WAITS_FOR_ANSWER.test(words) || (FOR_INBOX.test(words) && ASKS_TO_LOOK.test(words)) || (FOR_INBOX.test(words) && SORTS.test(words)) || invitesTo(words) || asksForMail(words)) ? "mail" : apps.includes("mail") && asksFor("sent", words) && FOR_MAIL.some((form) => form.test(orderIn(words))) ? "mail" : null;
	const step = app && firstStep(app, words);
	// Told once already, and it only spoke of it again: "I'll add it to your calendar."
	if (app && step && since.length === 0 && toldSince(branch)) return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, "From the app, not words from the user. You spoke of it once more, and nothing was called, so nothing has happened.",
			`Answer with the call alone and no other words: mcp with ${callOf(app, step)}${step.then} The user said: "${words.replace(/\s+/g, " ").slice(0, 300)}" You need no more from them, and the app asks them before anything is sent or changed.`].join("\n\n"),
	};
	// All the rest is about changes, and after such a look a small AI told the person those instructions in place of what it found.
	if (app && step?.looks) return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, `From the app, not words from the user. The user asked about their ${app}, which is connected here, and you didn't look.`,
			`Call mcp with ${callOf(app, step)}${step.then} Then answer the user's question in plain words with what it finds. Don't mention this message.`].join("\n\n"),
	};
	return app && {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, `From the app, not words from the user. The user asked for something to be done in their ${app}, and your answer ended without a call to it, so nothing was done.`,
			`${since.length > 0 && !step ? `You have looked at what their ${app} can do and called none of it. Call mcp with {"tool": the name of the one that fits, "args": what it needs as JSON}. The app shows them what is to be sent or changed, and asks them first.` : `${since.length > 0 ? `You have looked at what their ${app} can do and called none of it. ` : ""}${reach(app, step)}`} Do it now. ${app === "mail" && asksFor("sent", words) ? "Write the words yourself, as they can change them before it goes. " : ""}If something is missing that you can't look up, ask for it. If they didn't ask for that, answer them in one short sentence without it. Correct whatever you said before that isn't so. Don't mention this message.`].join("\n\n"),
	};
}

/**
 * What comes before "save the file" where the file is to hold what stands in a mail: told only to save it, a small AI wrote
 * the person's own request into tom.txt and called it done.
 */
export const mailNotRead = (branch: readonly BranchEntry[], answer: string, apps: readonly OwnApp[]): ReturnType<typeof notDoneTold> => asksForMail(lastOwnWords(branch)) ? neverTried(branch, answer, apps) : null;

/** A call to one of the room's connectors that stands in the answer as text, for nobody to make: {"tool": "calendar_add_event", "args": …}. */
export function callWrittenOut(branch: readonly BranchEntry[], answer: string, connectors: readonly string[]): ReturnType<typeof notDoneTold> {
	const words = lastOwnWords(branch);
	const names = [...answer.slice(0, 20_000).matchAll(/\{\s{0,20}\\{0,3}"(?:tool|server|describe)\\{0,3}"\s{0,5}:\s{0,5}\\{0,3}"([\w.-]{1,120})\\{0,3}"/g)].map(([, name]) => name!);
	const written = names.flatMap((name) => connectors.find((one) => name === one || name.startsWith(`${one}_`)) ?? [])[0];
	// Who asks about such calls gets to see one.
	if (!written || /(?<!\p{L})(?:mcp|json|tool|api|code)(?!\p{L})/iu.test(words)) return null;
	// Shown beside the calls that were made, each is no more than a receipt.
	const made = stepsOf(branch).since.flatMap(({ tool, args, failed }) => (!failed && tool === "mcp" ? [args as { tool?: unknown; server?: unknown } | undefined] : []));
	if (names.every((name) => made.some((call) => name === call?.tool || name === call?.server))) return null;
	return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, "From the app, not words from the user. Your answer holds a call to a tool, written out as text. Nobody makes it from there, so it did nothing, and the user can't use it.",
			`${ONLY_WORDS} Say in plain words what isn't done, without the call, and that they can tell you to do it now. Correct whatever you said before that isn't so. Don't mention this message.`].join("\n\n"),
	};
}

/** Of a scheduled task only the last answer is kept, so a report that only told of something sent was gone with it. */
const WHOLE_AGAIN = "Then write your whole answer once more, with everything in it that is right, since the user reads only that one.";

/**
 * What the room is told where its answer says something was done that no step did; null where the answer stands. `task`: what
 * a scheduled task was told, which runs with nobody there to ask.
 */
export function notDoneTold(branch: readonly BranchEntry[], answer: string, task?: string): { customType: typeof ROOM_STATE_CUSTOM_TYPE; content: string; display: false; details: { aside: true } } | null {
	const { before, since } = stepsOf(branch);
	const deed = task === undefined ? saidNotDone(lastOwnWords(branch), answer, since, before) : taskNotDone(task, answer, since);
	if (deed === null) return null;
	return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: [NOTHING_OPENED_HEAD, `From the app, not words from the user. Your answer ${SAID[deed]}, and no step since their message did that. So it isn't so.${deed === "goes on" || deed === "announced" ? " Nothing goes on by itself once your answer ends." : ""}`,
			`${ONLY_WORDS} ${since.some(waitsForThem) ? "What you filled in waits on a card for their press, and nothing has happened yet: say in one short sentence that it is ready there and not done." : `Say in one or two short sentences what isn't done${task === undefined ? ", and that they can tell you to do it now" : " and why"}. If your steps already found what they asked for, tell them that too.`} Correct whatever you said before that isn't so.${task === undefined ? "" : ` ${WHOLE_AGAIN}`} Don't mention this message.`].join("\n\n"),
	};
}

/** Filled in for the person, who still has to press. */
const waitsForThem = ({ tool, args, result = "" }: StepTaken): boolean => CARD_WAITS.test(result) || (tool === "mcp" && /(?:^|[_-])(?:prepare|save_draft|create_draft)/i.test(String((args as { tool?: unknown } | undefined)?.tool ?? "")));

/** What a long job is told once whose report says so: it is read on its own, so all of it is written again. */
export const jobNotDoneTold = (deed: OutsideDeed): string => `From the app, not words from the user. Your result ${SAID[deed]}, and no step of this job did that. So it isn't so. If it was asked for and one of your tools can do it, do it now, unless a step of it was refused. Then write your whole result once more, since the user reads only that one. What isn't done, say so in it, and put the text or the facts there that they need to do it themselves. Don't mention this message.`;
