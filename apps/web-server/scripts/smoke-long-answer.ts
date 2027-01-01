/** A long answer of a scripted AI in which nothing comes again: the app stops one that only repeats itself (repeating-answer.ts). */
export function longAnswer(chars: number, part = (at: number) => `We went over point ${at} of the budget. `): string {
	let text = "";
	for (let at = 1; text.length < chars; at += 1) text += part(at);
	return text.slice(0, chars);
}
