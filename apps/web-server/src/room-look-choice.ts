/**
 * How a room looks: the colour of its door and what is on it. The door itself is one and the same for all. The page draws it
 * (door-picture.tsx there), the server keeps it (room-look-store.ts): people find a room by its door, so what a room was
 * given once changes only when its person changes it.
 */

import { isColour, lch } from "./room-doors/door-colour.js";
import { seenOn, suggestLook, threeLettersOf, type NamedLook } from "./room-doors/door-suggest.js";

/** What is on the door. Letters without a `text` are the name's own. A picture is a file of the room, named by what is in it. */
export type Sign = { is: "none" } | { is: "letters"; text?: string } | { is: "symbol"; name: string } | { is: "picture"; at: string; fill?: boolean; zoom?: number };

export interface RoomLook {
	/** The nearest of the colours rooms had before there were more: an older version of the app reads the file by it. */
	hue: number;
	colour: string;
	sign: Sign;
}

/** Rooms made before 23 December 2026 have one of these, by its place. */
const OLD_COLOURS = ["#4a63d8", "#cc3f55", "#1d8a57", "#8a55c7", "#74801c", "#0a84b8", "#c8508f"] as const;

/** An old colour's place, as it stands in the file. */
export const oldPlace = (colour: string): number => Math.max(0, (OLD_COLOURS as readonly string[]).indexOf(colour));

/** The nearest old colour, by its hue; a grey has none to speak of and goes with blue. */
function oldHue(colour: string): number {
	const { c, h } = lch(colour), far = (other: string) => { const d = Math.abs(lch(other).h - h); return Math.min(d, 360 - d); };
	return c < 0.04 ? 0 : OLD_COLOURS.reduce((best, each, at) => (far(each) < far(OLD_COLOURS[best]!) ? at : best), 0);
}

/** The person's letters as they stand on the door: three at most, without what can't be seen. */
export const signText = (text: string): string => [...text.replace(/\p{C}/gu, "").trim()].slice(0, 3).join("");

function signFrom(value: unknown): Sign | null {
	const raw = value as { is?: unknown; text?: unknown; name?: unknown; at?: unknown; fill?: unknown; zoom?: unknown } | null | undefined;
	if (raw?.is === "none") return { is: "none" };
	if (raw?.is === "letters") { const text = typeof raw.text === "string" ? signText(raw.text) : ""; return { is: "letters", ...(text ? { text } : {}) }; }
	if (raw?.is === "symbol") return typeof raw.name === "string" && /^[a-z0-9][a-z0-9 -]{0,39}$/.test(raw.name) ? { is: "symbol", name: raw.name } : null;
	if (raw?.is === "picture" && typeof raw.at === "string" && /^[0-9a-f]{16}$/.test(raw.at)) return { is: "picture", at: raw.at, ...(raw.fill === true ? { fill: true } : {}), ...(typeof raw.zoom === "number" && raw.zoom >= 1 && raw.zoom <= 3 ? { zoom: raw.zoom } : {}) };
	return null;
}

/**
 * A look with every value checked, or null: from the file, from a page or from a server. That a symbol of this name is
 * there is checked where a look comes in (lookFromPage): the symbols are too much for every page to load at once.
 */
export function lookFrom(value: unknown): RoomLook | null {
	const raw = value as { [Part in keyof RoomLook]?: unknown } | null;
	if (typeof raw !== "object" || raw === null) return null;
	const sign = signFrom(raw.sign);
	return isColour(raw.colour) && sign ? { hue: oldHue(raw.colour), colour: raw.colour, sign } : null;
}

/** The colour of a room from before there were editable doors, or null. */
export function oldColour(value: unknown): string | null {
	const raw = value as { hue?: unknown; colour?: unknown } | null | undefined;
	return raw?.colour === undefined && typeof raw?.hue === "number" ? OLD_COLOURS[raw.hue] ?? null : null;
}

export const withHue = (look: Omit<RoomLook, "hue">): RoomLook => ({ ...look, hue: oldHue(look.colour) });

export interface RoomToLookAt { id: string; displayName?: string; createdAt?: number }

/**
 * Looks for the rooms that have none, the oldest first, so that rooms differ for as long as there are choices. Those that
 * have one keep it; `colours` are those of rooms that have only a colour yet, and keep that.
 */
export function chooseLooks(rooms: readonly RoomToLookAt[], kept: ReadonlyMap<string, RoomLook>, colours: ReadonlyMap<string, string> = new Map()): Map<string, RoomLook> {
	const age = (a: RoomToLookAt, b: RoomToLookAt) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1);
	const inOrder = [...rooms].sort(age), chosen = new Map<string, RoomLook>();
	for (const { id, displayName } of inOrder) {
		if (kept.has(id)) continue;
		// Rooms whose colour is known already count, though their door comes later.
		const others = inOrder.flatMap((room): NamedLook[] => {
			const look = kept.get(room.id) ?? chosen.get(room.id), colour = colours.get(room.id);
			return room.id === id ? [] : look ? [{ name: room.displayName ?? "", look }] : colour ? [{ name: "", look: { colour, sign: { is: "none" } } }] : [];
		}).reverse();
		const look = suggestLook(displayName ?? "", others), colour = colours.get(id);
		chosen.set(id, withHue(colour ? { ...look, colour } : look));
	}
	return chosen;
}

/**
 * Rooms that only the kind of their door told apart, from when there were several kinds: those of one colour that show the
 * same two letters of their names get the third word's too. Letters, symbols and pictures a person chose stay.
 */
export function toldApart(rooms: readonly RoomToLookAt[], looks: ReadonlyMap<string, RoomLook>): Map<string, RoomLook> {
	const alike = new Map<string, Array<{ id: string; name: string; look: RoomLook }>>();
	for (const { id, displayName: name = "" } of rooms) {
		const look = looks.get(id);
		if (look?.sign.is !== "letters" || look.sign.text) continue;
		const seen = `${look.colour} ${seenOn({ name, look })}`;
		alike.set(seen, [...(alike.get(seen) ?? []), { id, name, look }]);
	}
	return new Map([...alike.values()].filter((group) => group.length > 1).flat().flatMap(({ id, name, look }) => {
		const text = threeLettersOf(name);
		return text ? [[id, { ...look, sign: { is: "letters", text } }] as const] : [];
	}));
}
