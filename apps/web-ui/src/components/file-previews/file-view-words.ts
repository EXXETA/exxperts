// The words the side panel shows around a chat file it draws, in one place
// for the page and the smokes that pin them.

/** In place of a file the panel can't draw, beside the Download. */
export const CANT_SHOW_KIND = "This kind of file can't be shown here.";
/** A template often holds only its layouts. */
export const NO_SLIDES = "There are no slides in this file yet.";
export const TOO_BIG = "This file is too big to show here.";
export const TOOK_TOO_LONG = "This file took too long to open. Try again.";
export const CANT_SHOW = "This file can't be shown here.";
/** A file of the room's folder that a cloud drive keeps online and didn't hand over. */
export const ONLY_ONLINE = "This file is only online and couldn't be downloaded. Check that your cloud app, such as OneDrive, is running, then open the file again.";

/** In place of a PDF with a password, until it is typed. */
export const LOCKED = "This PDF has a password";
export const LOCKED_LINE = "The room can then read it too. The password isn't kept, and no AI sees it.";
export const LOCKED_WRONG = "That password doesn't open it.";
export const ROOM_COULD_NOT = "It's open for you, but the room couldn't read it.";
/** Hands the password of a file that opened here to the file's reader, so the room can read it too. */
export type Unlock = (password: string) => Promise<unknown>;

/** Over a link in a file: the question, or the line when it can't open. */
export const LINK_QUESTION = "Open this link?";
export const LINK_REFUSED = "This link can't be opened here.";

/** In place of a web page, in a browser that can't keep it from sending words out, until the person runs it. */
export const RUN_PAGE_ASKED = "This page could send what's in it to someone on the internet. Run it only if you trust it.";
export const RUN_PAGE = "Run this page";

/** Over a Word, Excel or PowerPoint file cut at the panel's limits. */
export const ONLY_PART = "Only part of this file is shown.";

/** What a refusal from the view route means for the person: too big, too slow, only online, not shown. */
export function failedLine(status: number): string {
	return status === 413 ? TOO_BIG : status === 503 ? TOOK_TOO_LONG : status === 415 ? CANT_SHOW_KIND : status === 504 ? ONLY_ONLINE : CANT_SHOW;
}
