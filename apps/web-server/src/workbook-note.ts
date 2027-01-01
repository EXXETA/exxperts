/** What the model is told under a command about a spreadsheet it made (workbook-results.ts), and what a person reads there instead. The page reads this file too. */

/** One line for a name or a reason that comes from the file, so it can't end the note it stands in. */
const oneLine = (words: string): string => words.replace(/[\r\n\]]+/g, " ").slice(0, 200);

export function workbookNote(name: string, { text, whole, why }: { text: string; whole: boolean; why: string | null }): string {
	const shown = oneLine(name);
	if (why !== null) return `[The formulas in ${shown} can't be calculated here: ${oneLine(why)}. Work out every number you give from it with a command, never in your head.]`;
	return `[The formulas in ${shown}, calculated. This is what the person sees when they open it. Take every number you give from here, never from working it out in your head.${whole ? "" : " This is only a part: read the file for the rest."}]\n${text}`;
}

const NOTE = /^\[The formulas in (.+?)(?:, calculated\. This is what the person sees .*| can't be calculated here: (.*)\. Work out every number .*)\]$/;

/** A command's result as its step shows it: a line for each note, without the numbers, which are in the file. */
export function withWorkbookNotesShort(result: string): string {
	const lines: string[] = [];
	let inTable = false;
	for (const line of result.split("\n")) {
		const note = NOTE.exec(line);
		if (note) {
			inTable = note[2] === undefined;
			lines.push(inTable ? `Calculated the formulas in ${note[1]}.` : `Couldn't calculate the formulas in ${note[1]}: ${note[2]}.`);
		} else if (!inTable || !/^(?:\||Sheet )/.test(line)) {
			inTable = false;
			lines.push(line);
		}
	}
	return lines.join("\n");
}
