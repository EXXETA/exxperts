import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { plain } from "./spoken-lines";

/** "Give me more time", said in a call or pressed in its panel: from then on it waits longer in a pause. Pure, so the smoke checks the words. */

const LEAD = "(?:(?:hey|please|can you|could you|sorry|no|okay|ok|you have to|you need to|bitte|kannst du|nein|du musst|s il te plait|peux tu|por favor|puedes) )*";
const TAIL = "(?: (?:please|bitte|s il te plait|por favor|to (?:think|talk|speak|finish)|when i (?:pause|talk|speak|think)|before (?:you )?answer\\w*|zum (?:nachdenken|uberlegen|reden)|pour reflechir|para pensar))*";
const ASKS = new RegExp(`^${LEAD}(?:${[
	"(?:give|leave) me (?:(?:a|some|bit|little|tiny|lot|of|just) )*(?:more )?time", "i need (?:(?:a|some|bit|little) )*more time", "wait (?:(?:a|bit|little) )*longer", "let me finish(?: (?:talking|speaking|my sentence))?", "(?:don t|do not|stop) (?:interrupt|interrupting|cut|cutting)(?: me)?(?: off)?", "be more patient",
	"(?:gib|lass) mir (?:(?:ein|bisschen|etwas|noch|einfach|bitte) )*(?:mehr )?zeit", "ich brauche (?:(?:ein|bisschen|etwas|noch) )*mehr zeit", "warte? (?:(?:ein|bisschen|etwas) )*langer", "lass mich (?:ausreden|aussprechen|zu ende reden)", "unterbrich mich nicht(?: (?:immer|standig|dauernd))?", "(?:sei|hab) (?:(?:ein|bisschen|etwas) )*(?:geduldiger|mehr geduld)",
	"(?:donne|laisse)[ -]moi (?:(?:un|peu|plus|de|le) )*temps", "laisse moi (?:finir|parler)", "ne m interromps pas", "attends plus longtemps",
	"(?:dame|dejame) (?:(?:un|poco|mas|de) )*tiempo", "dejame (?:terminar|hablar)", "no me interrumpas", "espera (?:un poco )?mas",
].join("|")})${TAIL}$`);

export const asksMoreTime = (text: string): boolean => ASKS.test(plain(text));

export const TAKES_MORE_TIME: Record<SpokenLanguage, string> = {
	en: "Okay, I'll wait longer when you pause.",
	de: "Okay, ich warte länger, wenn du eine Pause machst.",
	fr: "D'accord, j'attends plus longtemps quand tu fais une pause.",
	es: "Vale, espero más cuando hagas una pausa.",
};
