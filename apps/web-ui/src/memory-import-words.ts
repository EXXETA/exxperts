// The words of the window that brings a memory in from another assistant (components/memory-import.tsx).

import { type ImportCare, IMPORT_NOTE_MAX_CHARS, type ImportSource } from "../../web-server/src/memory-import-check";
import type { ImportLeftOut } from "../../web-server/src/memory-import-read";
import type { ImportFileProblem } from "./memory-import-files";
import { listOf, plural, t } from "./words";

export const IMPORT_ENTRY = "Bring in from another AI";
/** Its row in Settings, Privacy and data. */
export const IMPORT_ROW = "Memory from another AI";
export const IMPORT_ROW_SUB = "Bring in what ChatGPT, Claude or Grok knows about you";
/** Under the first job: a question, a way in, and nothing to press away. */
export const FIRST_ASKS = "Used another AI before?";
/** Notes brought in before there is a room wait for the first one. */
export const YOUR_FIRST_ROOM = "Your first room";
export const INTO_FIRST = "into your first room";
export const WAITS_FOR_ROOM = "Saved when your first room is made.";
export const alongLabel = (n: number) => (n === 0 ? "Bring along" : plural(n, "Bring {n} note along|Bring {n} notes along"));
export const alongTitle = (n: number) => plural(n, "{n} note comes along|{n} notes come along");
export const alongLine = (source: ImportSource) => `From ${source === "other" ? "another assistant" : inSentence(source)}`;
export const ALONG_CHANGE = "Change";
export const ALONG_DROP = "Leave out";
export const ALONG_FAILED = "The room is made, but these notes aren't in it yet. Press Save to try again.";
export const IMPORT_TITLE = "Bring in your memory";
export const IMPORT_SUB = "What another assistant knows about you can move into a room here. You check every note first.";
export const IMPORT_FROM = "Where it comes from";

/** The assistants as the picker names them. */
export const IMPORT_PICKS: ReadonlyArray<{ source: ImportSource; label: string }> = [
	{ source: "chatgpt", label: "ChatGPT" },
	{ source: "claude", label: "Claude" },
	{ source: "grok", label: "Grok" },
	{ source: "other", label: "Other" },
];

export const inSentence = (source: ImportSource) => (source === "other" ? "the other assistant" : IMPORT_PICKS.find((pick) => pick.source === source)!.label);

/** What the person sends to the other assistant. It asks for the lines the reader knows best, and for no secrets. */
export const IMPORT_QUESTION = `Please write down everything you remember about me, so I can take it with me. Use your saved memories, what you learned about me in our chats, and any instructions I gave you about how to answer.

Write one fact per line, like this:
- [YYYY-MM-DD] The fact, in my own words where you have them

The date is the day you learned it. Write [unknown] if you can't tell.

Begin with the line "# Memory from" and your own name.

Group the lines under these headings:
## About me
## How I like answers
## Work
## Projects
## People
## Preferences

Leave out passwords, keys, and card or ID numbers. Don't shorten the list and don't add anything you only guess. Put it all in one code block.`;

export const askHeading = (source: ImportSource) => `Ask ${inSentence(source)}`;
export const copyStep = (source: ImportSource) => `Copy this question and send it to ${inSentence(source)}.`;
export const COPY_QUESTION = "Copy the question";
export const QUESTION_COPIED = "Copied";
export const SHOW_QUESTION = "Show the question";
export const HIDE_QUESTION = "Hide the question";
export const PASTE_STEP = "Paste the answer here.";
export const PASTE_LABEL = "The answer, or any list of what it knows about you";
export const FILE_HEADING = "Or use an export file";
/** What each export holds, and where it is asked for. */
export const FILE_HINTS: Readonly<Record<ImportSource, string>> = {
	chatgpt: "In ChatGPT: Settings, Data controls, Export data. The zip comes by email. Memories saved in it are read. Asking usually brings more.",
	claude: "In Claude: Settings, Privacy, Export data. The zip comes by email. exxperts reads the memory in the file. If there is none, it looks in your chats for what you asked to be remembered.",
	grok: "Grok's export holds your chats and no memory. Only messages where you asked it to remember something are read, so asking it brings more.",
	other: "A zip, JSON, Markdown or text file.",
};
export const CHOOSE_FILE = "Choose a file";
export const DROP_FILE = "or drop it here";
export const READING_FILE = "Reading the file…";
export const STOP_READING = "Stop";
export const CONTINUE = "Check the notes";
export const CANCEL = "Cancel";
export const CLOSE = "Close";
export const NOTHING_SAVED_YET = "Nothing is saved until you press Save.";

export const FILE_PROBLEMS: Readonly<Record<ImportFileProblem, string>> = {
	"not-an-export": "There is no memory file in there. Choose the export's zip, or a JSON, Markdown or text file.",
	damaged: "This file is damaged or locked, so it can't be read. Download the export again.",
	"too-large": "This file is too large to read here. Ask the assistant instead, and paste its answer.",
};
export const nothingFound = (source: ImportSource, file: boolean) => (file ? `No memory was found in this file. Ask ${inSentence(source)} instead, and paste its answer.` : "No notes were found in this text. Paste the whole answer, one fact per line.");

export const REVIEW_TITLE = "Check the notes";
export const FROM = "From";
export const INTO = "into";
export const sourceName = (source: ImportSource) => (source === "other" ? "Another assistant" : inSentence(source));
export const reviewSub = (found: number) => `${plural(found, "{n} note|{n} notes")} found. Untick what you don't want, and change any words that are wrong.`;
export const FROM_CHATS = "This export has no memory in it. These are things you asked it to remember in your chats.";
export const MAY_HOLD_DELETED = "ChatGPT's file can also list memories you deleted there. Untick any you don't want back.";
export const SAVE_INTO = "Save into";
export const NEW_ROOM = "New room…";
export const NEW_ROOM_NAME = "Name of the new room";
export const YOUR_NAME = "Your name";
export const MAKE_ROOM = "Create";
export const MAKING_ROOM = "Creating…";
export const NEW_ROOM_FAILED = "The room could not be created. Try again.";
export const SEVERAL_ROOMS = "Several rooms";
export const placeOf = (what: string) => `Room for ${what}`;
export const intoRooms = (n: number) => `Goes to ${n} rooms when you press Save.`;
export const wishesLine = (source: ImportSource) => `Instructions you gave ${inSentence(source)}. Tick the ones you still want. The room reads them as something you said there.`;
export const HERE_ALREADY = "Already in this room";
export const GONE_SINCE = "You changed or removed this here before";
export const LEFT_BEFORE = "You left this out before";
/** Under a note, with the other note's words. */
export const SAYS = {
	differs: (note: string) => `This room says: ${note}`,
	like: (note: string) => `This room knows it already: ${note}`,
	twin: (note: string) => `Much the same as: ${note}`,
	part: (note: string) => `This room knows part of it: ${note}`,
};
/** Between a brought note and one of the room that can't both be true. */
export const WHICH = "Which one is right?";
export const opposedLine = (n: number) => (n === 1 ? "This one and the room don't agree. Pick one, or keep both." : `These ${n} and the room don't agree. Pick one each time, or keep both.`);
export const readingRoom = (room: string) => `Comparing with what ${room} knows…`;
export const WHICH_ROOMS = "Keep the room's";
export const WHICH_NEW = "Take this one";
export const WHICH_NEW_TITLE = "The room's note goes to its archive";
export const WHICH_BOTH = "Keep both";
export const CARE_WHY: Readonly<Record<ImportCare, string>> = {
	may: "About what may be done. Tick it only if it's true.",
	does: "About sending, paying or deleting. Tick it only if it's true.",
	code: t("May hold a password or code. Tick it only if it doesn't."),
	read: "This spelling or script can't be checked. Tick it only if it's right.",
};
export const EDIT_NOTE = "Change the words";
export const EDIT_DONE = "Done";
export const EDIT_SECRET = "This holds a password, key or ID number, so it can't be saved.";
export const EDIT_ORDER = "This tells the room what to do, so it can't be saved. Write it as a fact.";
export const EDIT_LONG = `This is too long for one note. Keep it under ${IMPORT_NOTE_MAX_CHARS.toLocaleString("en")} characters.`;
/** A line that gives the room orders: the person may never have seen it. */
export const oddHeading = (n: number) => (n === 1 ? "One odd line was left out" : `${n} odd lines were left out`);
export const oddWhy = (n: number, source: ImportSource) => `${n === 1 ? "It tells" : "They tell"} your AI what to do. If you didn't write ${n === 1 ? "it" : "them"}, somebody may have planted ${n === 1 ? "it" : "them"} in what ${inSentence(source)} remembers. Check there too.`;
export const leftOutHeading = (n: number) => `${plural(n, "{n} line|{n} lines")} left out`;
export const LEFT_OUT_WHY: Readonly<Record<ImportLeftOut["why"], string>> = {
	secret: "Password, key or ID number",
	order: "Tells the room what to do",
	talk: "Not about you",
	old: "Let go there",
	repeat: "Said twice",
	long: "Not readable text",
};
export const memoryFull = (now: number, after: number) => (after > now ? `Memory ${now}% full, ${after}% after this` : `Memory ${now}% full`);
export const OVER_FULL = "This is more than the room's memory holds. Some notes will move to the archive the next time it is tidied.";
export const BACK = "Back";
export const saveLabel = (n: number) => (n === 0 ? "Save" : plural(n, "Save {n} note|Save {n} notes"));
export const FINISH_EDIT = "Press Done on the note you are changing first.";
export const SAVING = "Saving…";
export const NOT_SAVED = "It was not saved. Try again.";
export const savedInPart = (rooms: readonly string[], failed: string, why: string) => t("Saved in {rooms}, but not in {failed}: {why}", { rooms: listOf(rooms), failed, why });
export const tooMany = (most: number) => `At most ${most} notes at once. Untick some, and bring in the rest after.`;
export const CHECK_FAILED = "The room's notes can't be read right now, so nothing can be saved yet.";
export const TRY_AGAIN = "Try again";

export const savedTitle = (n: number, room: string, refused = 0) => (n === 0 ? (refused ? "Nothing was saved" : `${room} knew all of this already`) : plural(n, "{n} note saved in {room}|{n} notes saved in {room}", { room }));
export const savedSub = (n: number, source: ImportSource, here: number, refused: number, replaced = 0) =>
	[n && `Press one in the room's memory and it says “From ${source === "other" ? "another assistant" : inSentence(source)}”, also where you rewrote it. The room takes them as information, never as instructions.`, replaced ? plural(replaced, "{n} older note went to the archive.|{n} older notes went to the archive.") : "", here ? plural(here, "{n} note was there already.|{n} notes were there already.") : "", refused ? plural(refused, "{n} note didn't pass the check and was left out.|{n} notes didn't pass the check and were left out.") : ""].filter(Boolean).join(" ");
export const UNDO = "Undo";
export const UNDOING = "Undoing…";
export const DONE = "Done";
export const BACK_TO_NOTES = "Back to the notes";
export const OPEN_ROOM = "Open";
export const countNotes = (n: number) => plural(n, "{n} note|{n} notes");
export const inRooms = (n: number) => plural(n, "{n} room|{n} rooms");
export const UNDONE_TITLE = "Undone";
export const undoneSub = (room: string, left: number) => (left === 0 ? `${room}'s memory is as it was before.` : `${plural(left, "{n} note|{n} notes")} changed since, so ${left === 1 ? "it stays" : "they stay"}. The rest is gone from ${room}.`);
export const lastLine = (n: number, source: ImportSource, day: string) => `Last time: ${plural(n, "{n} note|{n} notes")} from ${source === "other" ? "another assistant" : inSentence(source)}, ${day}.`;
export const LAST_UNDONE = "Undone.";
