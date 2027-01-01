// Thousands of blanks in a row say nothing, and they come: a whole row pasted from a spreadsheet ends in 16,000 empty
// cells, and an AI that lost its way writes empty lines until its output limit. Every search through such a text for
// "blanks, then a word" starts again at each of them: 20,000 took ten seconds, more took minutes, and every room waited.

const LONGEST = 100;
const TOO_LONG = new RegExp(`(?<!\\s)\\s{${LONGEST + 1},}`, "g");

/** The text with no longer row of blanks and empty lines than a person would leave. */
export const withoutLongBlanks = (text: string): string => text.replace(TOO_LONG, (row) => row.slice(0, LONGEST));
