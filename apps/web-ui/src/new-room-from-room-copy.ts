// The words of "Copy this room": its row in Room settings, the dialog, the two lines, the quote, a copied note and
// the card. One source; the smokes import them (room-from-room-ui-smoke.ts).
import { plural } from "./words";


export const ROOM_MENU_LABEL = "More for this room";
export const COPY_THIS_ROOM = "Copy this room";
export const COPY_THIS_ROOM_LINE = "Pick what the copy starts with. This room stays as it is.";

export const newRoomTitle = (from: string) => `Copy ${from}`;
export const newRoomSubtitle = (from: string) => `Pick what the copy starts with. ${from} stays as it is.`;
export const NAME_LABEL = "Name";
export const NAME_PLACEHOLDER = "Name the new room";
export const nameTaken = (name: string) => `You already have a room called ${name}.`;

export const FOLDER_HEADING = "Folder";
export const sameFolder = (folder: string) => `Same folder: ${folder}`;
export const INSIDE_FOLDER = "A new folder inside it";
export const OTHER_FOLDER = "Another folder…";
export const OWN_FOLDER = "A folder of its own";

export const BRING_HEADING = "Bring along";
export const BRING_FILES = "Files added in the chat";
export const BRING_NOTES = "Notes";
/** "6 notes, 2 yours"; the second part only when some are hers. */
export const notesCount = (notes: number, yours: number) => (yours ? plural(notes, "{n} note, {yours} yours|{n} notes, {yours} yours", { yours }) : plural(notes, "{n} note|{n} notes"));
export const BRING_INSTRUCTIONS = "Instructions";
export const BRING_SKILLS = "Skills";
export const BRING_CONNECTORS = "Connectors";
export const bringQuote = (messages: number) => plural(messages, "The last message of the chat|The last {n} messages of the chat");

/** Under what comes along: what stays in the old room. `files`: those in its folder, where the new room works in another. Empty where nothing does. */
export function staysHere(from: string, what: { items: boolean; tasks: boolean; files: boolean }): string {
	const all = [what.items && "things still to do", what.tasks && "scheduled tasks", what.files && "the files in its folder"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1");
	return all ? `${all[0].toUpperCase()}${all.slice(1)} stay in ${from}.` : "";
}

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
export const QUOTE_YOU = "You";
export const QUOTE_ROOM = "Room";

/** What a refusal's code means to her; another refusal is shown in the server's own words (new-room-from-room.tsx, refusalOf). */
export const NEW_ROOM_REFUSALS: Record<string, string> = {
	display_name_taken: "You already have a room with that name.",
	folder_outside: "That name would put the new folder outside this room's folder. Choose another name.",
	folder_exists: "A folder with that name is already inside this room's folder. Choose another name, or Same folder.",
	room_answering: "This room is answering. You can copy it once the answer ends.",
	not_from_this_device: "On a phone, a new room can't have a folder, connectors or skills.",
	undo_busy: "A room is answering, or Memorize or Review is changing notes. You can undo once that ends.",
	undo_gone: "Undo isn't available any more: the new room has been used, or the room it came from is gone.",
	// The room made without its line here: sent again, the Create finds the room. Any other failure reads NEW_ROOM_FAILED.
	not_finished: "Making the new room didn't finish. Try again in a moment.",
};
export const NEW_ROOM_FAILED = "The new room couldn't be made. Try again.";
export const UNDO_FAILED = "Undo didn't work. Try again.";

/** What the first line lists, as the design writes it: "2 files, 6 notes, instructions, 2 skills". */
export function carriedParts(carried: { files: number; notes: number; instructions: boolean; skills: number; connectors: number }): string[] {
	return [
		carried.files ? plural(carried.files, "{n} file|{n} files") : "",
		carried.notes ? plural(carried.notes, "{n} note|{n} notes") : "",
		carried.instructions ? "instructions" : "",
		carried.skills ? plural(carried.skills, "{n} skill|{n} skills") : "",
		carried.connectors ? plural(carried.connectors, "{n} connector|{n} connectors") : "",
	].filter(Boolean);
}
