/**
 * Why the room can't read a file in its chat files, and the one line that
 * says so. Browser-safe on purpose (no node imports): the server writes the
 * line into the upload's note, the assistant's file list and read_file's
 * answer, and the page shows it on the file's card, so the person and the
 * assistant are told the same thing.
 */
export type ShelfUnreadable = "kind" | "archive" | "old_doc" | "old_xls" | "old_ppt" | "too_large" | "damaged" | "locked";

export const SHELF_UNREADABLE_LINE: Readonly<Record<ShelfUnreadable, string>> = {
	kind: "The room can't read this kind of file.",
	archive: "The room can't read inside a zip. Unzip it and add the files you need.",
	old_doc: "The room can't read the old .doc format. Save it as .docx and add it again.",
	old_xls: "The room can't read the old .xls format. Save it as .xlsx and add it again.",
	old_ppt: "The room can't read the old .ppt format. Save it as .pptx and add it again.",
	too_large: "Too large for the room to read. Split it into smaller files and add those.",
	damaged: "The room can't read this file. It may be damaged.",
	locked: "This PDF has a password. Open it here and type it.",
};

