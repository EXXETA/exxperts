import type { EverydayApp } from "../../web-server/src/everyday-apps/everyday-tools";
import { canBeConnected } from "./everyday-apps/microsoft-offered";

/** The app with its own words in a sentence: "can look in your calendar". */
export const APP_IN_WORDS: Readonly<Record<EverydayApp, string>> = { calendar: "calendar", mail: "mail", slack: "Slack", google: "Google Drive", microsoft: "Microsoft account", drive: "Google Drive", notion: "Notion", linear: "Linear" };

const words = (all: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${all})(?![\\p{L}\\p{N}])`, "iu");

const CALENDAR = words("calendars?|kalender|calendrier|calendario|calendário|(?:mon|mi|minha|mijn|mia) agenda");
/** Said of a day, these ask what is on in it: "what's on today", "was steht heute an". */
const ON_A_DAY = words("what(?:'|’)?s on|what is on|what do i have|am i free|do i have time|was steht|steht an|was habe ich|habe ich zeit|bin ich frei|qu(?:'|’)est-ce que j(?:'|’)ai|suis-je libre|qué tengo|estoy libre|cosa ho|sono liber[oa]|o que tenho|estou livre|wat heb ik|ben ik vrij"
	+ "|meetings?|appointments?|termine?|besprechung(?:en)?|rendez-vous|réunions?|citas?|reunión|reuniones|appuntament[oi]|riunion[ei]|compromissos?|reuniã?o|reuniões|afspra(?:ak|ken)|vergadering(?:en)?");
const A_DAY = words("today|tonight|tomorrow|this (?:morning|afternoon|evening|week|month)|next (?:week|month)|when|next|(?:mon|tues|wednes|thurs|fri|satur|sun)day"
	+ "|heute|morgen|diese woche|nächste woche|wann|nächste[rn]?|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|aujourd(?:'|’)hui|demain|cette semaine|quand|prochaine?|hoy|mañana|esta semana|cuándo|próxim[oa]|oggi|domani|questa settimana|quando|prossim[oa]|hoje|amanhã|vandaag|deze week|wanneer|volgende");
const MAIL = words("e-?mails?|mails?|inbox|post(?:eingang|fach)|courriels?|boîte de réception|correos?|bandeja de entrada|posta|caixa de entrada|postvak|who wrote(?: to)? me|wer hat mir geschrieben");
const SLACK = words("slack");
const DRIVE = words("google (?:drive|docs?|sheets?)");
const MICROSOFT = words("one ?drive|share ?point|(?:microsoft|ms) teams|teams[- ](?:chats?|channels?|messages?|kanal|kanäle|nachricht(?:en)?)");
// Ordinary words too ("a linear trend"), so only written as the names they are, and never as a sentence's first word.
const NOTION = /(?=Notion)(?<=\S\s+)Notion(?![\p{L}\p{N}])/u;
const LINEAR = /(?=Linear)(?<=\S\s+)Linear(?![\p{L}\p{N}])/u;

/** The app of the person's that a question to all rooms is about, by its words, or null: that answer comes from notes alone, and a room may have the app. */
export function askedApp(question: string): EverydayApp | null {
	if (CALENDAR.test(question) || (ON_A_DAY.test(question) && A_DAY.test(question))) return "calendar";
	return MAIL.test(question) ? "mail" : SLACK.test(question) ? "slack" : DRIVE.test(question) ? "google" : MICROSOFT.test(question) && canBeConnected("microsoft") ? "microsoft" : NOTION.test(question) ? "notion" : LINEAR.test(question) ? "linear" : null;
}
