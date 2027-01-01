/**
 * What a change in OneDrive or Teams would do, in the parts its question draws (call-shown.ts). A file, a folder and a chat
 * stand in the call by their name and their number; the name has to fit the number, or our program (microsoft-program.mjs)
 * does nothing. `names` holds what it read right before the question: where a file lies, and who reads a chat.
 * An argument with a shape not known here is taken by nobody, so it is shown as it is. Browser-safe: call-shown.ts is.
 */
import type { ShownPart } from "./call-shown.js";
import type { ServiceNames } from "./service-parts.js";
import { ONEDRIVE_NEW_NAME, ONEDRIVE_REPLACES } from "./service-words.js";

type Args = Record<string, unknown>;
type Take = (...names: string[]) => void;

const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const line = (label: string, value: string): ShownPart => ({ kind: "line", label, value });
const note = (words: string): ShownPart => ({ kind: "note", words });
const START = "The start of OneDrive";

/** Where the thing with this number lies now, if Microsoft said. */
const placeOf = (id: unknown, names: ServiceNames): string | null => {
	const place = names.get(String(id))?.now?.place;
	return typeof place === "string" && place ? place : null;
};

/** A folder the call names: by its name, and with the folders above it once they are known. */
function folderPart(label: string, value: unknown, names: ServiceNames): ShownPart | null {
	if (!isRecord(value) || !isText(value.id) || !isText(value.name) || Object.keys(value).length !== 2) return null;
	const place = placeOf(value.id, names);
	return line(label, place && place !== "OneDrive" ? `${place}/${value.name}` : value.name);
}

function intoFolder(args: Args, name: string, label: string, take: Take, names: ServiceNames): ShownPart[] {
	if (args[name] === undefined) return [line(label, START)];
	const folder = folderPart(label, args[name], names);
	if (!folder) return [];
	take(name);
	return [folder];
}

function fileParts(tool: string, args: Args, take: Take, names: ServiceNames): ShownPart[] {
	if (tool === "create_onedrive_folder") {
		const made = isText(args.name) ? [line("New folder", args.name)] : [];
		if (made.length > 0) take("name");
		return [...made, ...intoFolder(args, "in_folder", "In", take, names)];
	}
	const parts: ShownPart[] = [];
	if (tool === "share_onedrive_file" && Array.isArray(args.people) && args.people.length > 0 && args.people.every(isText)) {
		take("people");
		parts.push({ kind: "who", label: "Shares with", people: args.people });
	}
	if (isText(args.id) && isText(args.name)) {
		take("id", "name");
		parts.push(line(tool === "delete_onedrive_file" ? (args.whole_folder === true ? "Folder" : "File") : "File or folder", args.name));
		const place = placeOf(args.id, names);
		if (place) parts.push(line("It is in", place));
	}
	if (tool === "delete_onedrive_file" && args.whole_folder === true) {
		take("whole_folder");
		parts.push(note("The folder goes with everything in it."));
	}
	if (tool === "move_onedrive_file") {
		if (args.to_folder !== undefined) parts.push(...intoFolder(args, "to_folder", "Moves it to", take, names));
		else if (args.to_start === true) {
			take("to_start");
			parts.push(line("Moves it to", START));
		}
		if (isText(args.new_name)) {
			take("new_name");
			parts.push(line(ONEDRIVE_NEW_NAME, args.new_name));
		}
	}
	if (tool === "share_onedrive_file") {
		if (args.may === "read" || args.may === "edit") {
			take("may");
			parts.push(line("They can", args.may === "edit" ? "Read and change it" : "Read it"));
		}
		if (isText(args.message)) {
			take("message");
			parts.push({ kind: "text", label: "Message", value: args.message });
		}
	}
	return parts;
}

function chatParts(tool: string, args: Args, take: Take, names: ServiceNames): ShownPart[] {
	const chat = tool === "send_teams_chat", name = chat ? args.chat : args.channel;
	const parts: ShownPart[] = [];
	if (isText(args.id) && isText(name)) {
		take("id", chat ? "chat" : "channel");
		const people = names.get(args.id)?.now?.people;
		if (chat && typeof people === "string" && people) parts.push({ kind: "who", label: "Goes to", people: people.split("\n") });
		parts.push(line(chat ? "Chat" : "Channel", name));
	}
	if (args.answers_id !== undefined) {
		take("answers_id");
		parts.push(note("It stands below the message it answers."));
	}
	if (isText(args.text)) {
		take("text");
		parts.push({ kind: "text", label: "Message", value: args.text });
	}
	return parts;
}

/** `files`: the ones the app read for the question, already drawn (call-shown.ts). */
export function microsoftParts(tool: string, args: Args, take: Take, names: ServiceNames, files: ShownPart[]): ShownPart[] {
	if (tool === "send_teams_chat" || tool === "send_teams_channel") return chatParts(tool, args, take, names);
	if (tool !== "save_to_onedrive") return fileParts(tool, args, take, names);
	const parts = [...files, ...intoFolder(args, "folder", "In", take, names)];
	if (args.replace === true) {
		take("replace");
		parts.push(note(ONEDRIVE_REPLACES));
	}
	return parts;
}
