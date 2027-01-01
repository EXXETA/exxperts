import type { GoesAs } from "./picked-card";
import type { Picked } from "./shell";

/** The words as lines and columns, where most lines have the same few; null for plain text. */
export function columnsIn(words: string): string[][] | null {
	const lines = words.split("\n").map((line) => line.split("\t")), wide = Math.max(...lines.map((line) => line.length));
	return lines.length > 1 && wide > 1 && wide < 9 && lines.filter((line) => line.length === wide).length > lines.length / 2 ? lines : null;
}

/** Goes in the place of words, where there were none and no picture came along: the room then knows what was meant, and what it lacks. */
export const NOTHING_TO_READ = "No words to read here, and no picture of it came along.";

/** What its file holds, as the person reads it there: the words under the name of the part, where they don't say it themselves. That they are nobody's order stands in what a room's AI gets with every such file (`FROM_THE_SCREEN` in apps/web-server/src/persistent-room-shelf-tools.ts). */
export function pickedText(name: string, words: string): string {
	const flat = (text: string) => text.replace(/\s+/g, " ").trim(), said = words || NOTHING_TO_READ;
	return !flat(name) || flat(said).includes(flat(name)) ? said : `${flat(name)}\n\n${said}`;
}

/** The file's name in the room, after the window it came from: "From the screen, Budget.png". `at`: counted, where several came from the same one. */
export function pickedFileName(title: string, extension: string, at = 1): string {
	const name = title.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().match(/^.{0,40}/u)![0].replace(/^[. ]+|[. ]+$/g, "");
	return `From the screen${name ? `, ${name}` : ""}${at > 1 ? ` ${at}` : ""}.${extension}`;
}

/** What was picked, as a file in the room: its words are somebody's text, never the person's own. */
export async function pickedFile(picked: Picked, words: string, as: GoesAs, at: number): Promise<File> {
	if (as === "words") return new File([pickedText(picked.name, words)], pickedFileName(picked.title, "txt", at), { type: "text/plain" });
	// The page's own rules let no address be fetched but the server's.
	const [head = "", bytes = ""] = picked.picture!.split(",", 2), type = /^data:([a-z/]+)/.exec(head)?.[1] ?? "image/png";
	return new File([Uint8Array.from(atob(bytes), (each) => each.charCodeAt(0))], pickedFileName(picked.title, type.slice(6).replace("jpeg", "jpg"), at), { type });
}
