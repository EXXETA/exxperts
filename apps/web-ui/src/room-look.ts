import { useSyncExternalStore } from "react";
import { lch } from "../../web-server/src/room-doors/door-colour";
import { initialsOf, suggestLook, type NamedLook } from "../../web-server/src/room-doors/door-suggest";
import { chooseLooks, lookFrom, withHue, type RoomLook, type Sign } from "../../web-server/src/room-look-choice";
import { chartOthers } from "./chart-colours";
import type { PersistentAgentStatus } from "./types";

/** Each room's look as the list last said it, and the rooms themselves, for a new room's door. */
const lookOf = new Map<string, { said: string; look: RoomLook }>();
let listed: ReadonlyArray<Pick<PersistentAgentStatus, "id" | "displayName" | "createdAt">> = [];

/** A door stands in many places that have no reason of their own to be drawn again, such as an old answer: each listens for a changed one. */
const heard = new Set<() => void>();
const listen = (tell: () => void) => { heard.add(tell); return () => { heard.delete(tell); }; };

/** Takes each room's look from the list, which keeps it. A computer that sends none yet gets a choice made here. */
export function noteRooms(rooms: readonly Pick<PersistentAgentStatus, "id" | "displayName" | "createdAt" | "look">[]): void {
	listed = rooms;
	let changed = false;
	for (const { id, look } of rooms) {
		const said = look ? JSON.stringify(look) : "";
		// The same look stays the same object, so a list read again draws no door again.
		if (!said || lookOf.get(id)?.said === said) continue;
		const checked = lookFrom(look);
		if (!checked) continue;
		lookOf.set(id, { said, look: checked });
		changed = true;
	}
	const kept = new Map([...lookOf].map(([id, { look }]) => [id, look]));
	for (const [id, look] of chooseLooks(rooms, kept)) { lookOf.set(id, { said: "", look }); changed = true; }
	// Called while the page is drawn, which may not change another part of it: those hear of it right after.
	if (changed) queueMicrotask(() => { for (const tell of heard) tell(); });
}

/** Doors of what is no room of the list: an archived one, a name in an older chat. */
const guessed = new Map<string, RoomLook>();

export function roomLook(id: string, name = ""): RoomLook {
	const known = lookOf.get(id)?.look ?? guessed.get(id + name);
	if (known) return known;
	const look = withHue(suggestLook(name || id, []));
	guessed.set(id + name, look);
	return look;
}

/** A room's look in a part of the page, drawn again when the look changes. */
export const useRoomLook = (id: string, name = ""): RoomLook => useSyncExternalStore(listen, () => roomLook(id, name));

/** The door a room of this name would get, beside the rooms there are; `turn` counts the times another one was asked for. */
export function newRoomLook(name: string, turn = 0, without?: string): RoomLook {
	const others = [...listed].filter(({ id }) => id !== without && lookOf.has(id)).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).map((room): NamedLook => ({ name: room.displayName ?? "", look: lookOf.get(room.id)!.look }));
	return withHue(suggestLook(name, others, turn));
}

/** Doors for rooms that are only thought of, shown side by side: each as a new room would get it with the ones before it there. */
export function thoughtOfLooks(names: readonly string[]): RoomLook[] {
	const others = [...listed].filter(({ id }) => lookOf.has(id)).map((room): NamedLook => ({ name: room.displayName ?? "", look: lookOf.get(room.id)!.look }));
	return names.map((name) => { const look = withHue(suggestLook(name, others)); others.unshift({ name, look }); return look; });
}

/** What the letters on a door say: the person's own, or the name's. */
export const signLetters = (sign: Sign, name: string): string => (sign.is === "letters" ? sign.text || initialsOf(name) : "");

/** A colour as the hue and the strength the room's grounds and words are made with (43-room-look.css): a grey room stays grey. */
const huesOf = new Map<string, { hue: string; strength: string }>();
export function colourHue(colour: string): { hue: string; strength: string } {
	const known = huesOf.get(colour);
	if (known) return known;
	const { c, h } = lch(colour), made = { hue: h.toFixed(1), strength: Math.min(1, c / 0.12).toFixed(2) };
	huesOf.set(colour, made);
	return made;
}

const linear = (part: number) => (part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055);
/** The colour of this light, chroma and hue as the three parts of a screen's light, before it is known whether a screen can show it. */
function partsOf(l: number, c: number, h: number): [number, number, number] {
	const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
	const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
}
const lightOf = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

/** A colour made lighter or darker until its light (0 black, 1 white) stands between two bounds; its hue stays. */
function within(colour: string, least: number, most: number): string {
	const { l, c, h } = lch(colour);
	const shown = (at: number) => { let much = c, parts = partsOf(at, much, h); while (much > 0.002 && parts.some((part) => part < -0.0005 || part > 1.0005)) { much *= 0.96; parts = partsOf(at, much, h); } return parts; };
	const light = lightOf(shown(l));
	if (light >= least && light <= most) return colour;
	const wanted = light < least ? least : most;
	let low = 0, high = 1;
	for (let step = 0; step < 20; step += 1) { const middle = (low + high) / 2; if (lightOf(shown(middle)) < wanted) low = middle; else high = middle; }
	return `#${shown(wanted === least ? high : low).map((part) => Math.round(Math.min(1, Math.max(0, linear(Math.max(0, part)))) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** A pale door, such as a yellow one, keeps its colour and takes dark words; every other takes white ones. */
const PALE = 0.3;
export interface RoomAccent { ink: string; /** On the dark ground and on the light one. */ dark: string; light: string; /** Its edge there, seen against white where the colour itself is too pale for it. */ edge: string; /** What a chart takes after it, on both grounds. */ charts: { dark: string[]; light: string[] } }
const accents = new Map<string, RoomAccent>();
/**
 * A room's colour as the ground of the person's own words and of what is on, in the room alone (60-calm.css): its door's,
 * moved only as far as its words need to be read on it (4.5 to 1) and it needs to be seen on its page (3 to 1).
 */
export function roomAccent(colour: string): RoomAccent {
	const known = accents.get(colour);
	if (known) return known;
	const { l, c, h } = lch(colour), pale = lightOf(partsOf(l, c, h)) > PALE;
	const light = pale ? colour : within(colour, 0, 0.178);
	const dark = pale ? colour : within(colour, 0.142, 0.178), edge = within(light, 0, 0.29);
	const made = { ink: pale ? "#141414" : "#ffffff", dark, light, edge, charts: { dark: chartOthers(dark, "dark"), light: chartOthers(edge, "light") } };
	accents.set(colour, made);
	return made;
}

/** The letter on a mark that is no room's door: the first letter or digit of a name. */
export function roomLetter(name: string): string {
	return (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? "·").toLocaleUpperCase();
}
