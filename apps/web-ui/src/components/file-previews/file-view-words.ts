// The words the side panel shows around a chat file it draws, in one place
// for the page and the smokes that pin them.

/** In place of a file the panel can't draw, beside the Download. */
export const CANT_SHOW_KIND = "This kind of file can't be shown here.";
export const TOO_BIG = "This file is too big to show here.";
export const TOOK_TOO_LONG = "This file took too long to open. Try again.";
export const CANT_SHOW = "This file can't be shown here.";

/** Over a link in a file: the question, or the line when it can't open. */
export const LINK_QUESTION = "Open this link?";
export const LINK_REFUSED = "This link can't be opened here.";

/** Over a Word, Excel or PowerPoint file cut at the panel's limits. */
export const ONLY_PART = "Only part of this file is shown.";

/** What a refusal from the view route means for the person: too big, too slow, not shown. */
export function failedLine(status: number): string {
	return status === 413 ? TOO_BIG : status === 503 ? TOOK_TOO_LONG : status === 415 ? CANT_SHOW_KIND : CANT_SHOW;
}
