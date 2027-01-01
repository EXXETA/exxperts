import { ROOM_OFFER_TOOL } from "../../web-server/src/room-jobs/room-offer";
import { TASK_OFFER_TOOL } from "../../web-server/src/room-jobs/task-offer";
import { taskGaveWay } from "./step-lines";
import type { ChatItem } from "./types";

/**
 * How a room asks whether it should do something, by the yes and the no in the same language. Only its own doing: "Do you like it?"
 * has a yes too, and "Shall we begin with the hotel?" may want more than one.
 */
const MAY_I: ReadonlyArray<readonly [yes: string, no: string, asks: RegExp]> = [
	["Yes", "No, thanks", /^(?:(?:do|would) you (?:want|like) me to|want me to|shall i|should i)\s/i],
	["Ja", "Nein, danke", /^(?:soll ich|(?:möchtest du|möchten sie|willst du|wollen sie),? dass ich)\s/i],
	["Oui", "Non, merci", /^(?:(?:veux-tu|voulez-vous|souhaites-tu|souhaitez-vous) que je|est-ce que je dois|dois-je)\s/i],
	["Sí", "No, gracias", /^¿\s*(?:(?:quieres|quiere|deseas|desea) que|debo)\s/i],
	["Sì", "No, grazie", /^(?:vuoi che|vuole che|devo)\s/i],
];
/** Two ways to choose from, "one of them", or a word that asks which, where or how: a yes would say nothing. "or not" is one way. */
const TO_CHOOSE = /(?<!\p{L})(?:or(?! not\s*\?)|oder(?! nicht\s*\?)|ou(?! non\s*\?)|o|u(?= h?o)|oppure|which|what|where|when|how|who|welche\p{L}*|wann|wohin|wie viele?|quel\p{L}*|cuál\p{L}*|quale|quali|(?:one|any|either) of|eine?[nmrs]? (?:der|dieser|von|davon)|l['’]une?|une? des?|un[oa] (?:de|di|dei|delle|degli))(?!\p{L})/iu;
/** What the yes would be to is left open: "Shall I change anything?" A yes there gets only a question back. It is no longer open where words follow that say what: "something about the price". "Etwas kürzen" is "a little shorter". */
const OPEN = new RegExp(`(?<!\\p{L})(?:${[
	"irgend(?:etwas|was|wo)", "sonst noch (?:et)?was", "etwas(?= (?:ander|änder(?!t)|hinzu|tun|anpass))", "bestimmten? (?:teil|punkt|abschnitt)\\p{L}*",
	`(?:${[
		"(?:any|some)(?:thing|where)", "some of (?:them|these|those|it)", "(?:any|an? (?:particular|specific|certain)) (?:part|point|section|detail)s?", "(?:quelque|autre) chose", "algo", "alguna (?:cosa|parte)", "algún (?:punto|detalle)", "qualcosa", "qualcos['’]altro", "qualche (?:parte|punto|altra cosa)",
	].join("|")})(?=(?: (?:else|more|más|altro|d['’]autre))?(?: (?:in|on|to|of) (?:it|this|that|them))?\\s*\\?)`,
].join("|")})(?!\\p{L})`, "iu");
const LONGEST = 200;

/** The yes and the no to the question an answer's last words ask, where a bare yes answers it, or null. */
export function yesTo(text: string): { yes: string; no: string } | null {
	const line = text.trimEnd().split("\n").at(-1)!.replace(/[*_`]/g, "").trim();
	if (!line.endsWith("?") || /^(?:[-+•>|#]|\d{1,3}[.)])\s/.test(line)) return null;
	const asked = line.split(/(?<=[.!?:]["'”’»)]*)\s+/).at(-1)!;
	if (asked.length > LONGEST || TO_CHOOSE.test(asked) || OPEN.test(asked)) return null;
	const found = MAY_I.find(([, , asks]) => asks.test(asked));
	return found ? { yes: found[0], no: found[1] } : null;
}

/** The answer that waits for a yes: the newest one, with nothing said since. A task it filled in has its own button for that. */
export function answerForYes(items: readonly ChatItem[]): { id: string; yes: string; no: string } | null {
	const kinds = items.map((item) => item.kind), asked = kinds.lastIndexOf("user"), at = Math.max(asked, kinds.lastIndexOf("assistant"));
	const last = items[at];
	if (last?.kind !== "assistant" || last.streaming || items.slice(at + 1).some((item) => item.kind === "approval" || item.kind === "system")) return null;
	if (items.slice(asked + 1).some((item) => item.kind === "tool" && (item.name === ROOM_OFFER_TOOL || (item.name === TASK_OFFER_TOOL && !taskGaveWay(item))))) return null;
	const answers = yesTo(last.text);
	return answers && { id: last.id, ...answers };
}
