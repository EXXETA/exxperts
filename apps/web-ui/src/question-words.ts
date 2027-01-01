/** The words of a question that say nothing of what it is about. */
const PLAIN = new Set("a about after again all already also an and any anything are as at be because been before being but by can could did do does doing done for from get got had has have having he her here him his how i if in into is it its just know last let like made make many me more month most much my need next no not now of off on one open or our out over own please right room rooms say she should so some something still take tell than that the their them then there these they thing things this those to today tomorrow up us was we week were what when where which while who whom whose why will with work working would yesterday yet you your come comes coming go goes going happen happened happens".split(" "));

/** How many are looked for: each of them has to stand in what is found. */
const MOST = 2;

/** The words to look for a question's answer with: its longest ones, as it has them. Nothing where all its words are plain: the person types what they look for. */
export function wordsToFind(question: string): string {
	const words = [...new Set(question.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])].filter((word) => !PLAIN.has(word.toLowerCase()) && (word.length > 2 || /\d/.test(word)));
	const longest = [...words].sort((a, b) => b.length - a.length).slice(0, MOST);
	return words.filter((word) => longest.includes(word)).join(" ");
}

/** One letter more, less, another, or two that changed places; never a longer form of the same word, which the finder finds by its beginning. */
function oneLetterOff(a: string, b: string): boolean {
	if (a.startsWith(b) || b.startsWith(a)) return false;
	let at = 0;
	while (a[at] === b[at]) at++;
	return a.slice(at) === b.slice(at + 1) || a.slice(at + 1) === b.slice(at) || a.slice(at + 1) === b.slice(at + 1) || (a[at] === b[at + 1] && a[at + 1] === b[at] && a.slice(at + 2) === b.slice(at + 2));
}

/** From this many letters on a word is a slip of another; shorter ones are mostly words of their own, and a number or a code always is. */
const SLIP_FROM = 5;

/** The words to look for, spelt as the answer spells them: the AI understood "vacum", the search would find nothing. */
export function asAnswered(find: string, answer: string): string {
	const said = answer.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
	return find.split(" ").map((word) => (word.length < SLIP_FROM || /\d/.test(word) ? word : said.find((each) => oneLetterOff(each.toLowerCase(), word.toLowerCase())) ?? word)).join(" ");
}
