// What an edition adds to a room's own screens before the page starts: a
// control in the room's top bar, a pane in Room settings, a linked room: a
// room of the person's own beside a room, reached from a switch above the
// composer and named by that room's address and "private" (app-route.ts), with
// what it sends to its room (Send to team, Propose for memory), how a note
// in a conversation is drawn, and notes written in the room's own box. The shared page adds none, so on the desktop the lists stay empty, there is no
// linked room, and every room screen draws as before. Each addition says, at
// each render, whether it shows for that room, from the room's status.
import type { ComponentType } from "react";

import type { ChatItem, PersistentAgentStatus } from "./types";

/** A pane an edition adds to Room settings (addRoomSettingsPane); the shared page adds none. */
export type AddedRoomPane = `added-${string}`;

/** What an added pane gets: the room, a fresh read of it, and the dialog's close. */
export type AddedRoomPaneProps = { status: PersistentAgentStatus; onRefresh: () => void; onClose: () => void };

type AddedRoomPaneDef = { id: AddedRoomPane; label: string; shows: (status: PersistentAgentStatus) => boolean; Content: ComponentType<AddedRoomPaneProps> };

type AddedTopbarControlDef = { id: string; shows: (status: PersistentAgentStatus) => boolean; Control: ComponentType<{ status: PersistentAgentStatus }> };

/** Sent on window when the server says the person's rooms changed, so an added pane or control, or the Scheduled tasks pane, reads what it shows again. */
export const ROOMS_CHANGED_EVENT = "exxperts-rooms-changed";

const panes: AddedRoomPaneDef[] = [];
const topbarControls: AddedTopbarControlDef[] = [];

/** Adds a pane after Room settings' own, shown while shows(room) says so. */
export function addRoomSettingsPane(pane: AddedRoomPaneDef): void {
	panes.push(pane);
}

/** Adds a control to the room's top bar, shown while shows(room) says so. */
export function addRoomTopbarControl(control: AddedTopbarControlDef): void {
	topbarControls.push(control);
}

/** The added panes this room shows now. */
export function roomSettingsPanesFor(status: PersistentAgentStatus): readonly AddedRoomPaneDef[] {
	return panes.filter((pane) => pane.shows(status));
}

/** The added top-bar controls this room shows now. */
export function roomTopbarControlsFor(status: PersistentAgentStatus): readonly AddedTopbarControlDef[] {
	return topbarControls.filter((control) => control.shows(status));
}

/** What the switch above the composer gets: the room it is on, whether that is the linked room, and how to move between the two. */
export type LinkedRoomSwitchProps = { roomId: string; linked: boolean; onOpen: (linked: boolean) => void };

/** The words a linked room's own screens use where the room's differ: its own files (the room's are ROOM_FILES_FOLDER), and the button that clears its conversation. */
export type LinkedRoomWords = {
	/** Above the linked room's own files, which the person adds and deletes, and the line when there are none. */
	readonly ownFiles: string;
	readonly ownFilesEmpty: string;
	/** The line once a file the person added lands in their own files. */
	readonly ownFileAdded: (name: string) => string;
	/** The line under ROOM_FILES_FOLDER when its room has no files, and when they couldn't be read, with its button. */
	readonly roomFilesEmpty: string;
	readonly roomFilesUnread: { readonly sentence: string; readonly tryAgain: string };
	/** In the room's delete question: that its linked rooms go too. */
	readonly roomDeleted: string;
	/** In place of Forget: its button and its question. */
	readonly startFresh: { readonly label: string; readonly hint: string; readonly title: string; readonly body: string; readonly confirmLabel: string };
	/** Where the linked room was asked for and couldn't be found or opened: never the room in its place. */
	readonly notOpened: { readonly sentence: string; readonly tryAgain: string; readonly back: string };
	/** Beside Copy on each answer: the button that opens SendToTeam. In Remember's place: the button that opens ProposeForMemory. */
	readonly sendToTeam: string;
	readonly proposeForMemory: string;
	/** The message box's hint in the linked room, by the room's name: says which conversation a message goes to. */
	readonly ask: (room: string) => string;
};

/** What the linked room's two dialogs get: the linked room (and its room, whose memory's topics a proposal picks from), the answer or conversation they start from, and their close. */
export type SendToTeamProps = { roomId: string; answerId: string; onClose: () => void };
export type ProposeForMemoryProps = { roomId: string; teamId: string; conversationId: string; onClose: () => void };

/** A linked room (addLinkedRoom): how the page finds it, the switch above the composer that moves between it and its room, and its words. */
type LinkedRoomDef = {
	/** The person's linked room of this room: its id, made now when `start`; null when there is none, or none may be made. */
	find: (roomId: string, start: boolean) => Promise<string | null>;
	/** Drawn above the composer in a room and in its linked room; it draws nothing where there is nothing to switch to. */
	Switch: ComponentType<LinkedRoomSwitchProps>;
	/** What of an answer goes to the room's conversation, shown before it goes. */
	SendToTeam: ComponentType<SendToTeamProps>;
	/** A fact for the room's memory, drafted from the conversation and edited before it goes. */
	ProposeForMemory: ComponentType<ProposeForMemoryProps>;
	words: LinkedRoomWords;
};

let linkedRoom: LinkedRoomDef | null = null;

/** Gives rooms a linked room; the shared page gives none. */
export function addLinkedRoom(def: LinkedRoomDef): void {
	linkedRoom = def;
}

/** The linked room this page gives rooms, or null. */
export function linkedRoomDef(): LinkedRoomDef | null {
	return linkedRoom;
}

/** A note in a conversation (a system item with `note`), in the room it is in: whether this page's person may decide a proposal there now. */
export type NoteViewProps = { roomId: string; item: Extract<ChatItem, { kind: "system" }>; canDecide: boolean };

let noteView: ComponentType<NoteViewProps> | null = null;

/** Draws the notes of every room's conversation; the shared page draws a note as its line's text. */
export function addNoteView(view: ComponentType<NoteViewProps>): void {
	noteView = view;
}

/** The note view this page gives conversations, or null. */
export function noteViewDef(): ComponentType<NoteViewProps> | null {
	return noteView;
}

/** Someone in the room a note may name: their id, their name, and their email where two share the name. */
export type NotePerson = { readonly id: string; readonly name: string; readonly email?: string };

/** A note as the box sends it: its words as typed, the people picked (or everyone) with where their name is in them, and its key. */
export type NoteSend = { readonly text: string; readonly named: readonly NoteSendPick[]; readonly requestId: string };
type NoteSendPick = ({ readonly person: string } | { readonly everyone: true }) & { readonly at: number; readonly length: number };

/** The box's words for notes (addNoteBox). */
export type NoteBoxWords = {
	/** The box's hint while it is empty, by the room's name: a message goes to the assistant, and @ leaves a note. */
	readonly ask: (room: string) => string;
	/** The line over a note, by the names it picked and the room's name; and over one to everyone. */
	readonly noteTo: (names: readonly string[], room: string) => string;
	readonly noteToEveryone: (room: string) => string;
	/** Send's name and hover while the box writes a note. */
	readonly send: string;
	/** Under the staged files while the box writes a note: they don't go with it. */
	readonly filesStay: string;
	/** The @ menu's part for people, and the line under its everyone row. */
	readonly people: string;
	readonly everyone: string;
	/** The box's hint while another person's answer runs, by their name: a message to the assistant waits, a note goes now. */
	readonly whileAnswering: (name: string | null) => string;
};

/** Notes from the room's own box (addNoteBox): whether a room offers them, its people, how a note goes, and the words. */
type NoteBoxDef = {
	/** Whether the room's box offers notes now. */
	shows: (status: PersistentAgentStatus) => boolean;
	/** The people a note in the room may name; null when they couldn't be read. */
	people: (roomId: string) => Promise<readonly NotePerson[] | null>;
	/** Sends the note: null once the server has it, else the line saying why it didn't go. */
	send: (roomId: string, note: NoteSend) => Promise<string | null>;
	words: NoteBoxWords;
};

let noteBox: NoteBoxDef | null = null;

/** Gives rooms' boxes notes; the shared page gives none. */
export function addNoteBox(def: NoteBoxDef): void {
	noteBox = def;
}

/** The note box this page gives rooms, or null. */
export function noteBoxDef(): NoteBoxDef | null {
	return noteBox;
}
