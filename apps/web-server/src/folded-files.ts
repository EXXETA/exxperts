import type { StepFile } from "./room-folder-shapes.js";

/**
 * What the steps of one answer did to its files, told as one change each: no import but the shapes, so the page counts
 * them as the server does. A file made and changed again is new, one made and thrown away is nothing, one deleted and
 * written anew is changed.
 */

/** Once a step gave the file a second name, it has one after the later steps too: going back has to know (room-file-undo.ts). */
const later = (now: unknown, before: unknown): unknown => (now && (before as { joined?: true } | undefined)?.joined ? { ...now, joined: true } : now);

/** `was` and `now`: what the server keeps of a file before and after a step. */
export type Folding = StepFile & { was?: unknown; now?: unknown };

const without = <T extends object, K extends string>(file: T, ...names: K[]): T => {
	const copy = { ...file } as Record<string, unknown>;
	for (const name of names) delete copy[name];
	return copy as T;
};

export function foldFiles<T extends Folding>(steps: readonly (readonly T[])[]): T[] {
	const all: T[] = [];
	const live = (path: string) => all.findIndex((file) => file.path === path && file.did !== "deleted");
	const deleted = (path: string) => all.findIndex((file) => file.path === path && file.did === "deleted");
	/** Now at its place: beside an earlier file of that name which this answer deleted, a new one is that file changed. */
	const put = (at: number, file: T) => {
		const before = file.did === "new" ? deleted(file.path) : -1;
		if (before >= 0) {
			all[before] = without({ ...file, did: "changed", was: all[before]!.was }, "lines");
			if (at < all.length) all.splice(at, 1);
		} else all[at] = file;
	};
	for (const files of steps) for (const file of files) {
		const at = live(file.did === "moved" ? file.from! : file.path), before = all[at];
		if (!before) { put(all.length, file); continue; }
		if (file.did === "new") { all[at] = before.did === "new" ? file : without({ ...before, now: later(file.now, before.now), ...(before.did === "moved" ? { changed: true } : {}) }, "lines"); continue; }
		if (file.did === "deleted") {
			if (before.did === "new") all.splice(at, 1);
			else all[at] = without({ ...file, path: before.from ?? before.path, was: before.was ?? file.was, ...(before.from ? pathsOf(before) : {}) }, "from", "lines");
			continue;
		}
		if (file.did === "changed") {
			all[at] = before.did === "new" ? { ...before, now: later(file.now, before.now) }
				: without({ ...before, was: before.was ?? file.was, now: later(file.now, before.now), ...(before.did === "moved" ? { changed: true } : {}) }, "lines");
			continue;
		}
		// Moved on: from where it first was, unless it is there again.
		if (before.did === "new") put(at, without({ ...before, ...placeOf(file), now: later(file.now, before.now) ?? before.now }, "from"));
		else if ((before.from ?? before.path) !== file.path) all[at] = without({ ...before, ...placeOf(file), did: "moved", from: before.from ?? before.path, ...fromOf(before), ...(before.did === "changed" || before.changed ? { changed: true } : {}), now: later(file.now, before.now) ?? before.now }, "lines");
		else if (before.changed || before.did === "changed") all[at] = without({ ...before, ...placeOf(file), did: "changed", now: later(file.now, before.now) ?? before.now }, "from", "fromShown", "changed", "lines");
		else all.splice(at, 1);
	}
	return all;
}

/** The server's files carry how a path is shown beside the path itself. */
type Shown = { shown?: string; fromShown?: string };
const placeOf = (file: StepFile & Shown) => ({ path: file.path, ...(file.shown === undefined ? {} : { shown: file.shown }) });
const fromOf = (file: StepFile & Shown) => ((file.fromShown ?? file.shown) === undefined ? {} : { fromShown: file.fromShown ?? file.shown });
const pathsOf = (file: StepFile & Shown) => (file.fromShown === undefined ? {} : { shown: file.fromShown });
