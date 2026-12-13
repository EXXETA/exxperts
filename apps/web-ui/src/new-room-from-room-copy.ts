// The words of a new room from this room: the ⋯ menu's entry, the dialog, the two lines, the quote, a copied note and
// the card. One source; the smokes import them (room-from-room-ui-smoke.ts).

export const ROOM_MENU_LABEL = "More for this room";
export const NEW_ROOM_FROM_ROOM_ENTRY = "New room from this room…";

export const newRoomTitle = (from: string) => `New room from ${from}`;
export const newRoomSubtitle = (from: string) => `Pick what it starts with. ${from} keeps everything.`;
export const NAME_LABEL = "Name";
export const NAME_PLACEHOLDER = "Name the new room";
export const nameTaken = (name: string) => `You already have a room called ${name}.`;

export const FOLDER_HEADING = "Folder";
export const sameFolder = (folder: string) => `Same folder: ${folder}`;
export const INSIDE_FOLDER = "A new folder inside it";
export const OTHER_FOLDER = "Another folder…";
export const LATER_FOLDER = "Choose later";
export const FOLDER_NEVER_COPIED = "Files in it are never copied.";

export const BRING_HEADING = "Bring along";
export const BRING_FILES = "Files added in the chat";
export const BRING_NOTES = "Notes (yours first, then the room's)";
/** "6 notes, 2 yours"; the second part only when some are hers. */
export const notesCount = (notes: number, yours: number) => `${plural(notes, "note")}${yours ? `, ${yours} yours` : ""}`;
export const BRING_INSTRUCTIONS = "Instructions";
export const BRING_SKILLS = "Skills";
export const BRING_CONNECTORS = "Connectors";
export const bringQuote = (messages: number) => `What was said since the room last learned (${plural(messages, "message")})`;

/** Under what comes along, where the room has open items or scheduled tasks: they stay there. Empty where it has neither. */
export function staysHere(from: string, what: { items: boolean; tasks: boolean }): string {
	const which = what.items && what.tasks ? "Open items and scheduled tasks" : what.items ? "Open items" : what.tasks ? "Scheduled tasks" : "";
	return which ? `${which} stay in ${from}.` : "";
}

export const STARTS_HEADING = "Starts with";
export const memoryModel = (model: string) => `Memory · ${model}`;
export const CHANGE_IN_NEW_ROOM = "Change these in the new room.";

export const GOOD_TO_KNOW_HEADING = "Good to know";
export const COMMANDS_START_AS_NEW = "Commands and websites start as in any new room.";
/** What was allowed here and will be asked about again in the new room; empty when nothing was. */
export function allowedAskedAgain(what: { places: boolean; connectors: boolean }): string {
	const allowed = what.places && what.connectors ? "Folders, sites and connector actions" : what.places ? "Folders and sites" : what.connectors ? "Connector actions" : "";
	return allowed ? `${allowed} you allowed here will be asked about again.` : "";
}
export const startsHidden = (from: string) => `Like ${from}, the new room won't show on your paired phone.`;

export const CANCEL = "Cancel";
export const CREATE_ROOM = "Create room";

export const ANOTHER_ROOM = "another room";
export const UNDO = "Undo";
export const NOTE_FROM = "from";
export const QUOTE_FROM = "From";
export const QUOTE_YOU = "You";
export const QUOTE_ROOM = "Room";
/** The new room's first line opens "Started from ‹room›"; the old room's reads "Started ‹room› from here". */
export const STARTED_FROM = "Started from";
export const STARTED = "Started";
export const FROM_HERE = "from here";

export const cardText = (topic: string) => `Your notes on ${topic} have become their own topic. Start a room for it?`;
export const SET_UP_A_ROOM = "Set up a room";
export const NOT_NOW = "Not now";

/** What a refusal's code means to her; another refusal is shown in the server's own words (new-room-from-room.tsx, refusalOf). */
export const NEW_ROOM_REFUSALS: Record<string, string> = {
	display_name_taken: "You already have a room with that name.",
	folder_outside: "That name would put the new folder outside this room's folder. Choose another name.",
	folder_exists: "A folder with that name is already inside this room's folder. Choose another name, or Same folder.",
	room_answering: "This room is answering. You can make a new room from it once the answer ends.",
	not_from_this_device: "On a phone, a new room can't have a folder, connectors or skills.",
	undo_busy: "A room is answering, or Memorize or Review is changing notes. You can undo once that ends.",
	undo_gone: "Undo isn't available any more: the new room has been used, or the room it came from is gone.",
	// The room made without its line here: sent again, the Create finds the room. Any other failure reads NEW_ROOM_FAILED.
	not_finished: "Making the new room didn't finish. Try again in a moment.",
};
export const NEW_ROOM_FAILED = "The new room couldn't be made. Try again.";
export const UNDO_FAILED = "Undo didn't work. Try again.";

export function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What the first line lists, as the design writes it: "2 files, 6 notes, instructions, 2 skills". */
export function carriedParts(carried: { files: number; notes: number; instructions: boolean; skills: number; connectors: number }): string[] {
	return [
		carried.files ? plural(carried.files, "file") : "",
		carried.notes ? plural(carried.notes, "note") : "",
		carried.instructions ? "instructions" : "",
		carried.skills ? plural(carried.skills, "skill") : "",
		carried.connectors ? plural(carried.connectors, "connector") : "",
	].filter(Boolean);
}
