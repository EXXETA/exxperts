// Whether the room's settings are read-only for the person reading, from
// their role (roomControls, web-server/src/shared-room-label.ts). Room settings
// sets it for every pane inside it: a read-only pane keeps showing each
// setting's state with its control switched off, and leaves out every button
// that would change the room. The room's chat sets it for the step lines that
// name where a setting is changed (step-lines.ts). On the desktop nothing is
// read-only.
import { createContext, useContext } from "react";
import { roomModelsDamagedLine } from "../../web-server/src/model-not-offered";
import { said } from "./words";

export const RoomReadOnly = createContext(false);

/** Who can do `what` in a room's settings, for someone who can only chat: "turn it on" gives "Only the room's owner and people who can edit it can turn it on." */
export function onlyEditorsCan(what: string): string {
	return `Only the room's owner and people who can edit it can ${what}.`;
}

/** Under each read-only pane's title (pane-header.tsx): who can change what it shows. */
export const ROOM_READ_ONLY_LINE = "Only the room's owner and people who can edit it can change these settings.";

/** In place of Choose another model, for someone who can only chat: who can choose it. */
export const ROOM_MODEL_READ_ONLY_LINE = "Only the room's owner and people who can edit it can choose another model.";

/** In place of a too-full conversation's way on (Review shrinks memory, a larger model reads more), for someone who can only chat. */
export const ROOM_OVERFLOW_READ_ONLY_LINE = "Only the room's owner and people who can edit it can shrink memory or choose a model that can read more at once.";

/**
 * A room whose model choices can't be read, in the room's notice: the way on
 * for someone who can choose them (`choosesModel`), else who can. A linked
 * room's reader never can: its choices are the room's it reads.
 */
export function roomModelsDamagedSentence(choosesModel: boolean): string {
	return choosesModel ? said(roomModelsDamagedLine("room", true)) : `${said(roomModelsDamagedLine("room", false))} Only the room's owner and people who can edit it can choose its models again.`;
}

/** Whether the room settings around this pane are read-only. */
export function useRoomReadOnly(): boolean {
	return useContext(RoomReadOnly);
}
