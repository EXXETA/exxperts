import type { RoomLook, Sign } from "../room-look-choice.js";
import { lch } from "./door-colour.js";

/** The door a room gets from its name, without asking an AI: it is there at once, and nothing leaves the computer. */

export const DOOR_COLOURS: ReadonlyArray<{ name: string; hex: string }> = [
	{ name: "Blue", hex: "#4a63d8" }, { name: "Red", hex: "#cc3f55" }, { name: "Green", hex: "#1d8a57" }, { name: "Purple", hex: "#8a55c7" },
	{ name: "Orange", hex: "#d2691e" }, { name: "Teal", hex: "#0f8285" }, { name: "Pink", hex: "#c8508f" }, { name: "Yellow", hex: "#d8b02f" },
	{ name: "Sky", hex: "#2b8fd0" }, { name: "Olive", hex: "#74801c" }, { name: "Brown", hex: "#87583a" }, { name: "Navy", hex: "#2a3a78" },
	{ name: "Black", hex: "#3a3d47" }, { name: "Grey", hex: "#8b8f9c" }, { name: "Cream", hex: "#e9e1d0" },
];
/** Too pale to be found by in a list, so only the person picks them. */
const NEVER_SUGGESTED = new Set(["#8b8f9c", "#e9e1d0"]);

/** Everyday words, each with a symbol. */
const TOPICS = ([
	["finance money accounting accounts bookkeeping tax taxes budget invoices invoice bank investments savings", "coins"], ["legal law lawyer contract contracts court compliance", "scales"],
	["reading read research papers thesis study studies", "book open"], ["novel writing write blog story stories poems", "pen nib"], ["moving move relocation", "package"],
	["football soccer team", "soccer ball"], ["kids kid children family school", "balloon"], ["garden gardening plants allotment", "flower tulip"], ["band music songs song choir", "guitar"],
	["film films movies cinema video", "film slate"], ["travel trip trips holiday holidays vacation journey reisen", "airplane tilt"], ["hiking walking mountains mountain climbing ski", "mountains"],
	["recipes recipe cooking kitchen food dinner restaurant", "cooking pot"], ["bakery baker bread cakes", "bread"], ["cafe café coffee", "coffee"], ["health doctor medical clinic", "heartbeat"], ["dental dentist teeth", "tooth"],
	["fitness gym training running run", "barbell"], ["code coding software app development engineering", "code"], ["website web site online", "globe"], ["marketing ads campaign social press", "megaphone"], ["sales customers crm leads", "handshake"],
	["reports report numbers analytics data dashboard", "chart line up"], ["hiring recruiting people hr applicants", "users"], ["design art drawing painting creative", "palette"], ["photos photo photography pictures", "camera"], ["shop orders order store ecommerce", "shopping cart"],
	["pets pet dog dogs", "paw print"], ["cat cats", "cat"], ["car cars garage", "car"], ["party wedding birthday event events", "confetti"], ["house home flat renovation property", "hammer"], ["mail email newsletter post letters", "envelope"],
	["energy electricity solar power", "lightning"], ["hotel hotels guests", "bed"], ["games game gaming dungeons", "game controller"], ["learning learn spanish german french language lessons course", "graduation cap"], ["ideas idea brainstorm notes", "lightbulb"], ["strategy plan planning goals", "flag"],
] as const).map(([words, symbol]) => ({ words: new Set(words.split(" ")), symbol }));
/** Words that say nothing about what a room is for. */
const SMALL = new Set("a an the and or of for with to in on at my our your me it its is that this one some very next beside by near front door room rooms und von der die das nach für mit im am zum zur bei de del la el los las le les du des à au aux et pour di il per con y ltd inc gmbh ag sa co".split(" "));

const wordsIn = (name: string): string[] => name.match(/[\p{L}\p{N}]+/gu) ?? [];
const sumOf = (text: string): number => [...text].reduce((sum, letter) => (Math.imul(sum, 31) + letter.codePointAt(0)!) >>> 0, 7);
/** How far two colours are apart to the eye. */
function apart(one: string, other: string): number {
	const a = lch(one), b = lch(other), at = ({ c, h }: { c: number; h: number }) => [c * Math.cos(h * Math.PI / 180), c * Math.sin(h * Math.PI / 180)] as const, [ax, ay] = at(a), [bx, by] = at(b);
	return Math.hypot((a.l - b.l) * 0.8, ax - bx, ay - by);
}

/** The words of a name that tell what it is for, or all of them where none does. */
function telling(name: string): string[] {
	const all = wordsIn(name), told = all.filter((word) => !SMALL.has(word.toLowerCase()));
	return told.length > 0 ? told : all;
}
const firstOf = (words: readonly string[]): string => words.map((word) => [...word][0]).join("").toLocaleUpperCase();

/** The letters a name gives: the first of its first two telling words, or the first two of its only one. */
export function initialsOf(name: string): string {
	const words = telling(name);
	return (words.length > 1 ? firstOf(words.slice(0, 2)) : [...(words[0] ?? "")].slice(0, 2).join("").toLocaleUpperCase()) || "·";
}

/** With the third telling word's first letter too, where rooms of one colour would show the same two. "" for a name without one. */
export const threeLettersOf = (name: string): string => { const words = telling(name); return words.length > 2 ? firstOf(words.slice(0, 3)) : ""; };

export interface NamedLook { name: string; look: Pick<RoomLook, "colour" | "sign"> }

/** What a person sees on a door, to know whether two show the same. */
export const seenOn = ({ name, look: { sign } }: NamedLook): string => (sign.is === "letters" ? `letters ${sign.text || initialsOf(name)}` : sign.is === "symbol" ? `symbol ${sign.name}` : sign.is);

/** A finished door for a room. `others`: the rooms there are, the newest first. `turn` counts the times another one was asked for. */
export function suggestLook(name: string, others: readonly NamedLook[], turn = 0): Omit<RoomLook, "hue"> {
	const said = wordsIn(name), words = said.map((word) => word.toLowerCase()), key = sumOf(name.toLowerCase());
	const topicOf = (some: readonly string[]) => TOPICS.find((topic) => some.some((word) => topic.words.has(word)));
	const startOf = (list: readonly string[]) => list.slice(0, 2).join(" ").toLowerCase();
	// Rooms for one client, "Kestrel Energy reports" and "Kestrel Energy invoices", share their colour: what is on the door tells them apart.
	const siblings = turn === 0 && words.length > 2 ? others.filter((each) => { const own = wordsIn(each.name); return own.length > 1 && startOf(own) === startOf(words); }) : [];
	if (siblings[0]) {
		const seen = new Set(siblings.map(seenOn)), about = topicOf(words.slice(2)), three = threeLettersOf(name);
		const signs: Sign[] = [...(about ? [{ is: "symbol", name: about.symbol } as const] : []), { is: "letters" }, ...(three ? [{ is: "letters", text: three } as const] : [])];
		return { colour: siblings[0].look.colour, sign: signs.find((sign) => !seen.has(seenOn({ name, look: { colour: "", sign } }))) ?? signs.at(-1)! };
	}

	const near = (hex: string) => Math.min(1, ...others.map((each) => apart(each.look.colour, hex)));
	const same = (hex: string) => (each: NamedLook) => apart(each.look.colour, hex) < 0.04;
	// Once every colour is taken, those used least come round again, the one of the room made longest ago first.
	const choices = DOOR_COLOURS.filter(({ hex }) => !NEVER_SUGGESTED.has(hex)).map(({ hex }, at) => ({ hex, at, uses: others.filter(same(hex)).length, last: others.findIndex(same(hex)), near: near(hex) }));
	choices.sort((a, b) => a.uses - b.uses || (a.uses > 0 ? b.last - a.last : b.near - a.near) || a.at - b.at);
	const colour = choices[(others.length > 0 ? turn : key + turn) % 8]!.hex;
	const company = /&|\b(ltd|inc|gmbh|ag|sa|llc|group|studio)\b/i.test(name) || /^\p{Lu}\S*\s+\p{Lu}\S*/u.test(name.trim()), topic = topicOf(words);
	// A name with a symbol of its own is offered with its letters too, every other time. Letters without a text are the name's
	// own and go with it when the room is renamed.
	return { colour, sign: topic && company === (turn % 2 === 1) ? { is: "symbol", name: topic.symbol } : { is: "letters" } };
}
