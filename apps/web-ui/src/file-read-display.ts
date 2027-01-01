/**
 * What a step that read a file shows when it is opened: the file's own words. The result is written for the model, in an
 * envelope that says the words are data and with notes on how to read further; none of that is for the person. Display
 * only: what the model receives is never changed.
 */

const HEAD = /^\[FILE: [^\]\n]*\]\n(?:Document content from this room's Files follows[^\n]*(?:\n|$))?/;
const TAIL = /\n?\[\/FILE: [^\]\n]*\]\s*$/;
/** A picture or a scanned page goes to the model as a picture, with a line for the model alone. */
const PICTURE = /^(?:\[FILE: [^\]\n]*\]\n)?(?:Image from this room's Files|Scanned document \(no text layer\)|Read image file \[)/;
// The app's notes stand in one bracket after the last empty line, and begin with one of these; a file's own bracket stays.
const NOTES = /\n\n\[(?:\d+-(?:page document|slide deck);|PDF[,;]|Word document;|Pictures and comments in a PDF|Comments on (?:slides|cells)|The extraction itself was capped|Line \d+ is longer than|\d+KB limit reached|Showing lines )[\s\S]*\]\s*$/;

export function fileReadDisplayText(result: string): string {
	if (PICTURE.test(result)) return "";
	return result.replace(TAIL, "").replace(HEAD, "").replace(NOTES, "");
}
