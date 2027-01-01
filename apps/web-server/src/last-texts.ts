/**
 * What `work` made of the texts it was given last, for pure work on whole files: a room's memory after years is read by
 * nearly every request for the room, and hardly ever changed in between. Give it only work whose answer nobody changes.
 */
export function ofLastTexts<A extends readonly string[], T>(kept: number, work: (...texts: A) => T): (...texts: A) => T {
	const last: Array<{ texts: A; made: T }> = [];
	return (...texts) => {
		const at = last.findIndex((each) => each.texts.length === texts.length && each.texts.every((text, i) => text === texts[i]));
		const found = at < 0 ? { texts, made: work(...texts) } : last.splice(at, 1)[0]!;
		last.unshift(found);
		if (last.length > kept) last.pop();
		return found.made;
	};
}
