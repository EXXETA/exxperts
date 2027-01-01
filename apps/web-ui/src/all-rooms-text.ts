// The text every room reads (Settings, Instructions), for a learned line that offers a note to all rooms: whether the
// note stands there, and a way to put it there or take it out. Always read anew before it is written, so a line typed in
// Settings meanwhile stays. Only a cache: a reload reads it again.

import { useEffect, useState } from "react";
import { apiFetch } from "./api";
import { whenForgotten } from "./components/kept-state";
import { readInstructionsReply } from "./components/instructions-pane-shared";
import { onMemoryChanged, onMemoryWritten } from "./memory-entries-api";
import type { AllRoomsLine } from "../../web-server/src/all-rooms-notes";
import type { GlobalInstructionsResponse } from "./types";

let held: string | undefined;
/** The lines last read, so a panel that opens has them in their group at once. */
let heldLines: readonly AllRoomsLine[] | undefined;
whenForgotten(() => { held = undefined; heldLines = undefined; });
const listeners = new Set<() => void>();

/** The text as it was just read or saved, from whichever place did. */
export function allRoomsTextIs(text: string): void {
	held = text;
	for (const listener of [...listeners]) listener();
}

async function read(): Promise<GlobalInstructionsResponse["instructions"]> {
	const { instructions } = await readInstructionsReply<GlobalInstructionsResponse>(await apiFetch("/api/settings/instructions"), "What all rooms know can't be read right now");
	return instructions;
}

const words = (line: string) => line.replace(/^\s*[-*•]\s+/, "").trim();
export const holdsLine = (text: string, note: string): boolean => text.split("\n").some((line) => words(line) === note);

/** Puts a note's words on a line of their own at the end, or takes that line out again. `from`: the note, which the line follows when it is taken back in its room (all-rooms-notes.ts); `gone` where it was there no more. */
export async function setInAllRooms(note: string, there: boolean, from?: { room: string; note: string; gone?: true }): Promise<void> {
	for (let tries = 0; tries < 5; tries += 1) if (await setOnce(note, there, from)) return;
	throw new Error("The instructions for all rooms are being changed somewhere else right now. Try again in a moment.");
}

/** False where the text was changed between the read and the save: then it is read again, or what was typed there meanwhile would go. */
async function setOnce(note: string, there: boolean, from?: { room: string; note: string; gone?: true }): Promise<boolean> {
	const now = await read();
	// A file the app can't read would be replaced by this one line.
	if (now.unreadable) throw new Error("Settings, Instructions for all rooms can't be read right now, so nothing was added.");
	const text = there
		? holdsLine(now.text, note) ? now.text : `${now.text.trimEnd()}${now.text.trim() ? "\n" : ""}- ${note}`
		: now.text.split("\n").filter((line) => words(line) !== note).join("\n");
	if (text !== now.text) {
		const response = await apiFetch("/api/settings/instructions", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, over: now.fingerprint, ...(there && from ? { given: { ...from, words: note } } : {}) }) });
		if (response.status === 409) return false;
		allRoomsTextIs((await readInstructionsReply<GlobalInstructionsResponse>(response, "Could not save it for all rooms")).instructions.text);
	} else allRoomsTextIs(text);
	return true;
}

/** The text all rooms read, while `wanted`; undefined until read. */
export function useAllRoomsText(wanted: boolean): string | undefined {
	const [, heard] = useState(0);
	useEffect(() => {
		if (!wanted) return;
		const listener = () => heard((n) => n + 1);
		listeners.add(listener);
		const again = () => void read().then(({ text }) => allRoomsTextIs(text), () => {});
		again();
		// A note taken back in its room, or brought back, takes its line along.
		const stops = [onMemoryChanged(again), onMemoryWritten(again)];
		return () => { listeners.delete(listener); for (const stop of stops) stop(); };
	}, [wanted]);
	return wanted ? held : undefined;
}

/** The lines that came from a room's note, while `wanted`; undefined until read, and kept through a read that fails. */
export function useAllRoomsLines(wanted: boolean): readonly AllRoomsLine[] | undefined {
	const text = useAllRoomsText(wanted);
	const [lines, setLines] = useState(heldLines);
	const [written, setWritten] = useState(0);
	useEffect(() => {
		if (!wanted) return;
		const again = () => setWritten((n) => n + 1);
		const stops = [onMemoryChanged(again), onMemoryWritten(again)];
		return () => { for (const stop of stops) stop(); };
	}, [wanted]);
	useEffect(() => {
		if (text === undefined) return;
		let live = true;
		void apiFetch("/api/settings/instructions/notes").then(async (response) => {
			if (!response.ok) return;
			const read = ((await response.json()) as { lines: AllRoomsLine[] }).lines;
			heldLines = read;
			if (live) setLines(read);
		}, () => {});
		return () => { live = false; };
	}, [text, written]);
	return wanted ? lines : undefined;
}

/** Whether the text says more than those lines: what the person typed there. */
export const saysMoreThan = (text: string, lines: readonly AllRoomsLine[]): boolean => text.split("\n").some((line) => words(line) !== "" && !lines.some((each) => each.words === words(line)));
