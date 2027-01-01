// The same notes may be open in two windows, each with what it read when it opened them. A change that comes from one is
// put into what is kept, so it takes back nothing the other one changed meanwhile.
import type { NotesDraft, ToDo } from "./shapes.js";

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** One thing that both may have changed: of the very same one the later change counts. */
const either = <T>(was: T, mine: T, kept: T): T => (same(mine, was) ? kept : mine);

/** Whether two lines are surely the same one, though something in it was changed. In doubt they are two. */
type Knows<T> = readonly ((one: T) => string)[];

/** For each line of `now` its place in `was`, -1 for one that wasn't there. */
function placesIn<T>(was: readonly T[], now: readonly T[], knows: Knows<T>): number[] {
	const places = now.map(() => -1), free = new Set(was.keys());
	const pair = (place: number, at: number) => { places[at] = place; free.delete(place); };
	now.forEach((one, at) => { const place = was.findIndex((other, there) => free.has(there) && same(other, one)); if (place >= 0) pair(place, at); });
	for (const name of knows) now.forEach((one, at) => {
		if (places[at]! >= 0) return;
		const alone = (list: readonly T[]) => list.filter((other) => name(other) === name(one)).length === 1;
		const place = was.findIndex((other, there) => free.has(there) && name(other) === name(one));
		if (place >= 0 && alone(was) && alone(now)) pair(place, at);
	});
	return places;
}

/**
 * Two lists with the changes of both. Lines are known by what they say and never by their place: where one window took a
 * line out and added another, the list is as long as before. A line both have a part in is there with both parts, or
 * where that isn't sure twice; what one took out goes only where the other left it as it was.
 */
function lines<T>(was: readonly T[], mine: readonly T[], kept: readonly T[], knows: Knows<T>, together: (was: T, mine: T, kept: T) => T): T[] {
	// Not touched here: the order the other one gave them is no line that changed, and stays too.
	if (same(mine, was)) return [...kept];
	const inMine = placesIn(was, mine, knows), inKept = placesIn(was, kept, knows);
	/** Each line with its places in `mine` and in `kept`. */
	const all: { line: T; kept: number }[] = [];
	mine.forEach((line, at) => {
		const place = inMine[at]!;
		if (place < 0) { all.push({ line, kept: -1 }); return; }
		const there = inKept.indexOf(place);
		if (there >= 0) all.push({ line: together(was[place]!, line, kept[there]!), kept: there });
		else if (!same(line, was[place])) all.push({ line, kept: -1 });
	});
	kept.forEach((line, at) => {
		const place = inKept[at]!;
		if (place >= 0 && (inMine.includes(place) || same(line, was[place]))) return;
		// Added or put right by both alike, it is one.
		const twin = place < 0 ? all.find((one) => one.kept < 0 && same(one.line, line)) : undefined;
		if (twin) { twin.kept = at; return; }
		// Behind the line it stands behind there, and what this window put behind that.
		let here = all.reduce((last, one, index) => (one.kept >= 0 && one.kept < at ? index : last), -1) + 1;
		while (all[here] && all[here]!.kept < 0) here++;
		all.splice(here, 0, { line, kept: at });
	});
	return all.map(({ line }) => line);
}

const TODO: Knows<ToDo> = [({ what, who }) => JSON.stringify([what, who]), ({ what }) => what];
const todo = (was: ToDo, mine: ToDo, kept: ToDo): ToDo => ({ what: mine.what, who: either(was.who, mine.who, kept.who), by: either(was.by, mine.by, kept.by) });

/** `was`: what the window had before the person's changes, `mine` after them, `kept`: what is there now. */
export function withBoth(was: NotesDraft, mine: NotesDraft, kept: NotesDraft): NotesDraft {
	const words = (part: "decisions" | "open") => lines(was[part], mine[part], kept[part], [], (_, line) => line);
	// A name goes by its place in the list, so an empty one is still somebody's.
	const many = Math.max(was.people.length, mine.people.length, kept.people.length), name = (draft: NotesDraft, at: number) => draft.people[at] ?? "";
	return {
		title: either(was.title, mine.title, kept.title),
		summary: either(was.summary, mine.summary, kept.summary),
		decisions: words("decisions"),
		todos: lines(was.todos, mine.todos, kept.todos, TODO, todo),
		open: words("open"),
		people: Array.from({ length: many }, (_, at) => either(name(was, at), name(mine, at), name(kept, at))),
	};
}
