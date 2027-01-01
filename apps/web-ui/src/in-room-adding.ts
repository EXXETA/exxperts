import { createContext } from "react";
import { quoted } from "./plugin-words";

/**
 * The room whose own settings a skill or a connector is added from. The page
 * that adds it is the one Settings has; here it says that it switches it on
 * in this room, does so, and leads back to the room's list. Null in Settings,
 * which stands for all rooms and switches nothing on.
 */
export interface AddsToRoom {
	id: string;
	/** The room's name, for what the page says. */
	room: string;
	/** Switches on what was just added, one or several, and gives the line that says how it went for all of them. */
	added: (...ids: string[]) => Promise<string>;
	/** Back to the room's list, with a line about what was just done, if any. */
	leave: (notice?: string) => void;
}

export const AddsToRoomContext = createContext<AddsToRoom | null>(null);

/** Beside the name of a skill or a connector opened from a room: what is changed there isn't this room's alone. */
export const FOR_ALL_ROOMS = "For all rooms";
/** The review's and the form's main button, in a room. */
export const ADD_TO_THIS_ROOM = "Add to this room";
export const writeInRoomLead = (room: string) => `Write what the assistant should do when this skill is used. It is switched on in ${room} at once. Other rooms use it only where you switch it on.`;
export const reviewInRoomLead = (room: string) => `Check what it brings before you add it. It is switched on in ${room} at once. Other rooms use it only where you switch it on.`;
export const addInRoomLead = (room: string) => `What you add is switched on in ${room} at once. Other rooms use it only where you switch it on.`;
/** Not "is on": a connector may still wait for its sign-in, which its row says. */
export const onInRoomLine = (added: string | readonly string[], room: string) => { const names = [added].flat(); return `${quoted(names)} ${names.length === 1 ? "is" : "are"} added to ${room}.`; };
export const notOnInRoomLine = (added: string | readonly string[], room: string) => { const names = [added].flat(); return names.length === 1 ? `${quoted(names)} is added, but couldn't be switched on in ${room}. Try its switch in the room's list.` : `${quoted(names)} are added, but couldn't be switched on in ${room}. Try their switches in the room's list.`; };
