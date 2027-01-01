import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { foldFiles } from "../../web-server/src/folded-files";
import type { ChangeWords, FilesChanged, FilesUndone, FileStep, StepFile } from "../../web-server/src/room-folder-shapes";
import { fetchJson } from "./api";
import { whenForgotten } from "./components/kept-state";
import { LOCAL_ACTION } from "./components/folder-files";
import { folderAt, onFolderFilesChanged, postToFolder } from "./folder-changes";
import type { ChatItem } from "./types";
import { numberLocale } from "./person-locale";
import { listOf, plural, t } from "./words";

/**
 * All files an answer or a job changed, made, moved or deleted, told together: what the chat itself says of them, and at
 * the computer how each stands now and the way back (web-server/src/room-file-undo.ts).
 */

/** What a step did to files. A command that failed did it all the same. */
export function fileStepOf(item: ChatItem): FileStep | null {
	if (item.kind !== "tool" || (item.status !== "done" && item.status !== "error")) return null;
	const step = (item.details as { fileStep?: FileStep } | undefined)?.fileStep;
	return step && typeof step.id === "string" && Array.isArray(step.files) ? step : null;
}

/** Each file once, as the answer left it. */
export const changedFiles = (steps: readonly FileStep[]): StepFile[] => foldFiles(steps.map((step) => step.files));

/** Whether a line says more than the cards do (`carded`, by path): a single changed file and up to two new ones are told by theirs. A card says nothing of an earlier name, and has no way back to it. */
export const hasChangesLine = (files: readonly StepFile[], carded: ReadonlySet<string>): boolean =>
	files.length > 2 || files.some((file) => file.did === "moved" || !carded.has(file.path)) || (files.length === 2 && files.some((file) => file.did !== "new"));

const nameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

const DID_ONE: Record<StepFile["did"], (name: string) => string> = {
	changed: (name) => `Changed ${name}`,
	new: (name) => `Made ${name}`,
	moved: (name) => `Moved ${name}`,
	deleted: (name) => `Deleted ${name}`,
};
/** What was done to several files: how the line begins, and how it goes on after another ("Changed 3 files, made 1 and deleted 2"). */
const DID_SEVERAL: Record<StepFile["did"], readonly [(n: number) => string, (n: number) => string]> = {
	changed: [(n) => plural(n, "Changed {n} file|Changed {n} files"), (n) => plural(n, "changed {n}|changed {n}")],
	new: [(n) => plural(n, "Made {n} file|Made {n} files"), (n) => plural(n, "made {n}|made {n}")],
	moved: [(n) => plural(n, "Moved {n} file|Moved {n} files"), (n) => plural(n, "moved {n}|moved {n}")],
	deleted: [(n) => plural(n, "Deleted {n} file|Deleted {n} files"), (n) => plural(n, "deleted {n}|deleted {n}")],
};

/** "Changed 3 files, made 2 and deleted 1". A single one is named. */
export function changesSaid(all: readonly StepFile[], more = 0): string {
	const did = (["changed", "new", "moved", "deleted"] as const).map((kind) => ({ kind, of: all.filter((file) => file.did === kind) })).filter(({ of }) => of.length > 0);
	if (did.length === 0) return "No file changed in the end";
	const count = (of: readonly StepFile[]): number => of.reduce((sum, file) => sum + (file.files ?? 1), 0);
	if (all.length === 1 && more === 0) {
		const [only] = all, name = nameOf(only!.path), one = DID_ONE[only!.did](name);
		return only!.files ? plural(only!.files, "{what} with {n} file|{what} with {n} files", { what: one }) : one;
	}
	return listOf([...did.map(({ kind, of }, at) => DID_SEVERAL[kind][at === 0 ? 0 : 1](count(of))), ...(more > 0 ? [t("{n} more", { n: more.toLocaleString(numberLocale()) })] : [])]);
}

/** How the files of each answer stood when they were last read, so that the list opens with them at once. In this page's memory only. */
const known = new Map<string, FilesChanged>();
const heard = new Set<() => void>();
const changed = () => { for (const each of heard) each(); };
whenForgotten(() => { known.clear(); read.clear(); });

const idsOf = (steps: readonly FileStep[]): string[] => steps.map((step) => step.id);
const keyOf = (roomId: string, steps: readonly FileStep[]): string => `${roomId}\n${idsOf(steps).join()}`;

export async function readChanges(roomId: string, steps: readonly FileStep[]): Promise<void> {
	const now = await fetchJson<FilesChanged>(folderAt(roomId, "changes", { steps: idsOf(steps).join() }), { headers: LOCAL_ACTION });
	known.set(keyOf(roomId, steps), now);
	changed();
}

/** How they stand, read when `wanted` and again when the page changed a file; null until it is known. `failed`: it couldn't be read. */
export function useChanges(roomId: string | undefined, steps: readonly FileStep[], wanted: boolean): { now: FilesChanged | null; failed: boolean; again: () => void } {
	const key = roomId ? keyOf(roomId, steps) : "";
	const now = useSyncExternalStore((hear) => { heard.add(hear); return () => { heard.delete(hear); }; }, () => known.get(key) ?? null);
	const [failed, setFailed] = useState(false);
	const [tries, setTries] = useState(0);
	useEffect(() => {
		if (!wanted || !roomId) return;
		let left = false;
		const look = () => readChanges(roomId, steps).then(() => { if (!left) setFailed(false); }, () => { if (!left) setFailed(true); });
		void look();
		const off = onFolderFilesChanged((room) => { if (room === roomId) void look(); });
		// Changed in another program meanwhile: looked at again as the person comes back.
		window.addEventListener("focus", look);
		return () => { left = true; off(); window.removeEventListener("focus", look); };
	}, [wanted, key, tries]);
	return useMemo(() => ({ now, failed, again: () => setTries((n) => n + 1) }), [now, failed]);
}

/** Takes the changes back (`before`) or brings them again, all or only `paths`. `anyway`: what stood there as the person said yes to losing it. */
export async function undoChanges(roomId: string, steps: readonly FileStep[], to: "before" | "after", more: { paths?: string[]; anyway?: Record<string, string> } = {}): Promise<FilesUndone> {
	const after = await postToFolder<FilesUndone>(roomId, "changes", { steps: idsOf(steps), to, ...more });
	known.set(keyOf(roomId, steps), { files: after.files, more: after.more, ...(after.past ? { past: true } : {}) });
	changed();
	return after;
}

/** A file's words before and after, asked once: what an answer did stays the same. */
const read = new Map<string, Promise<ChangeWords>>();
export function changeWords(roomId: string, steps: readonly FileStep[], path: string): Promise<ChangeWords> {
	const key = `${keyOf(roomId, steps)}\n${path}`;
	let words = read.get(key);
	if (!words) {
		read.set(key, words = fetchJson<ChangeWords>(folderAt(roomId, "changes/words", { steps: idsOf(steps).join(), path }), { headers: LOCAL_ACTION }));
		words.catch(() => read.delete(key));
		if (read.size > 200) read.delete(read.keys().next().value!);
	}
	return words;
}
