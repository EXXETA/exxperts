import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { PERSISTENT_AGENTS_ROOT } from "./persistent-agent-store.js";
import { listPersistentAgents } from "./persistent-agent-status.js";
import { chooseLooks, lookFrom, oldColour, oldPlace, toldApart, type RoomLook, type RoomToLookAt } from "./room-look-choice.js";
import { initialsOf, threeLettersOf } from "./room-doors/door-suggest.js";
import { DOOR_SYMBOLS } from "./room-doors/door-symbols.js";
import { dropNewPicture, dropPicture, keepPicture } from "./room-look-picture.js";
import { savedTextOrThrow } from "./saved-text.js";

/**
 * Each room's door, one small file under the app's state folder: ~/.exxperts/app/room-looks.json. A room gets one the
 * first time it is listed and keeps it, also through the archive and back, until its person changes it. A room deleted for
 * good takes its line with it, and its picture (room-look-picture.ts).
 */

const fileOf = () => path.join(productAppStatePath(), "room-looks.json");

/** What a room's door was made of while there were several kinds: its kind, what stood beside it, and one an AI drew. Nothing shows it any more. It is a person's work, so it stays in the file as it was. */
type FormerDoor = Partial<Record<"door" | "beside" | "drawn", unknown>>;
const FORMER = ["door", "beside", "drawn"] as const;
/** An older version of the app takes no line without these two. */
const PLAIN_DOOR: FormerDoor = { door: 0, beside: "" };

/**
 * As last read or written. A file that can't be used counts as none: the rooms then get theirs again. `colours`: rooms from
 * before doors could be chosen, which keep the colour they had. `oneDoor`: whether the rooms were looked through once since
 * all doors are of one kind (toldApart in room-look-choice.ts).
 */
let kept: { file: string; looks: Map<string, RoomLook>; colours: Map<string, string>; former: Map<string, FormerDoor>; oneDoor: boolean; unread?: true } | null = null;

function keptLooks(): NonNullable<typeof kept> {
	const file = fileOf();
	if (kept?.file === file) return kept;
	const looks = new Map<string, RoomLook>(), colours = new Map<string, string>(), former = new Map<string, FormerDoor>();
	let oneDoor = true, text: string | null;
	try {
		text = savedTextOrThrow(file);
	} catch {
		// There, and not to be had just now: not kept as none, and nothing is written over it.
		return { file, looks, colours, former, oneDoor, unread: true };
	}
	try {
		const saved = JSON.parse(text ?? "") as { rooms?: unknown; oneDoor?: unknown }, { rooms } = saved;
		oneDoor = saved.oneDoor === true;
		for (const [id, value] of Object.entries(rooms && typeof rooms === "object" ? rooms : {})) {
			const look = lookFrom(value), colour = oldColour(value);
			if (look) {
				looks.set(id, look);
				former.set(id, Object.fromEntries(FORMER.filter((part) => part in (value as object)).map((part) => [part, (value as FormerDoor)[part]])));
			}
			else if (colour) colours.set(id, colour);
		}
	} catch { /* none yet */ }
	return (kept = { file, looks, colours, former, oneDoor });
}

/** False when it can't be saved. What was only given to a room still holds until the app closes: a door is never a reason for a list to fail. */
function save({ looks, colours, former, oneDoor, unread }: NonNullable<typeof kept>): boolean {
	if (unread) return false;
	// A room that isn't listed now, an archived one, keeps its old colour until it is back.
	const waiting = [...colours].filter(([id]) => !looks.has(id)).map(([id, colour]) => [id, { hue: oldPlace(colour), door: 0 }] as const);
	const lines = [...looks].map(([id, look]) => [id, { ...PLAIN_DOOR, ...former.get(id), ...look }] as const);
	try {
		fs.mkdirSync(path.dirname(fileOf()), { recursive: true, mode: 0o700 });
		writeFileAtomic(fileOf(), `${JSON.stringify({ schemaVersion: 1, oneDoor, rooms: { ...Object.fromEntries(waiting), ...Object.fromEntries(lines) } }, null, 2)}\n`);
		return true;
	} catch {
		return false;
	}
}

/** What stands in the rooms' folder, or null while it can't be read. Then no room is gone: a door and a picture its person chose can't be given again. */
function roomsThere(): ReadonlySet<string> | null {
	try { return new Set(fs.readdirSync(PERSISTENT_AGENTS_ROOT)); } catch { return null; }
}

/** The looks of these rooms, given to those that have none yet. */
export function roomLooks(rooms: readonly RoomToLookAt[]): ReadonlyMap<string, RoomLook> {
	const all = keptLooks(), { looks, colours, former } = all, there = roomsThere();
	const gone = [...looks.keys(), ...colours.keys()].filter((id) => there && !there.has(id)), chosen = chooseLooks(rooms, looks, colours);
	if (gone.length === 0 && chosen.size === 0 && all.oneDoor) return looks;
	if (!all.oneDoor) for (const [id, look] of toldApart(rooms, looks)) looks.set(id, look);
	all.oneDoor = true;
	for (const id of gone) { looks.delete(id); colours.delete(id); former.delete(id); dropPicture(id); }
	for (const [id, look] of chosen) { looks.set(id, look); colours.delete(id); }
	save(all);
	return looks;
}

/** A look a page sends, with every value checked, or null. */
export function lookFromPage(value: unknown): RoomLook | null {
	const look = lookFrom(value), sign = look?.sign;
	return sign?.is === "symbol" && !DOOR_SYMBOLS.some(([name]) => name === sign.name) ? null : look;
}

/** The door its person chose. `picture`: the one it carries, when it is a new one. Throws where it can't be kept, and the room then looks as before. */
export function pickLook(id: string, look: RoomLook, picture?: Buffer): void {
	const all = keptLooks(), before = all.looks.get(id);
	const take = picture && keepPicture(id, picture);
	all.looks.set(id, look);
	try {
		if (!save(all)) throw new Error("the room's door could not be saved");
		take?.();
	} catch (error) {
		if (before) all.looks.set(id, before); else all.looks.delete(id);
		save(all);
		dropNewPicture(id);
		throw error;
	}
	if (look.sign.is !== "picture") dropPicture(id);
}

/** Three letters taken from the room's name (threeLettersOf) go with a new one, and so do those an AI once wrote on a door it drew. Any other letters are the person's and stay. */
export function lettersGoWithName(id: string, oldName: string, newName: string): void {
	const all = keptLooks(), look = all.looks.get(id), text = look?.sign.is === "letters" ? look.sign.text?.toLocaleUpperCase() : undefined;
	if (!look || !text) return;
	const three = text === threeLettersOf(oldName) ? threeLettersOf(newName) : "";
	if (text !== threeLettersOf(oldName) && !(all.former.get(id)?.drawn && text === initialsOf(oldName))) return;
	all.looks.set(id, { ...look, sign: { is: "letters", ...(three ? { text: three } : {}) } });
	save(all);
}

/** Another door for a room whose own came with a name it no longer has. Its colour stays: the person finds the room by it. */
export function newDoorForName(id: string, name: string): void {
	const { looks } = keptLooks(), before = looks.get(id);
	if (!before) return;
	const rooms = listPersistentAgents("every room").map((room) => (room.id === id ? { ...room, displayName: name } : room));
	const without = new Map(looks);
	without.delete(id);
	const look = chooseLooks(rooms, without).get(id);
	if (look) pickLook(id, { ...look, colour: before.colour, hue: before.hue });
}

/** One room's look, once it has one. */
export const lookOfRoom = (id: string): { look?: RoomLook } => {
	const look = keptLooks().looks.get(id);
	return look ? { look } : {};
};
