// The keys a person may give other letters (Shortcuts, components/keys-list.tsx), kept per device since keyboards differ.
// The rest stay as they are: Enter and Esc send, stop, and answer a room's questions, so they mean one thing everywhere;
// the keys for Settings and for Shortcuts are the way back here.
import { useSyncExternalStore } from "react";
import { chordHeld, chordWords } from "./platform";

export type OwnKeyAct = "find" | "newRoom" | "sidebar" | "chat" | "reply" | "side" | "panel";
export interface OwnKey { key: string; shift: boolean }

const FIRST: Record<OwnKeyAct, OwnKey> = {
	find: { key: "K", shift: false },
	newRoom: { key: "O", shift: true },
	sidebar: { key: "B", shift: false },
	chat: { key: "I", shift: false },
	reply: { key: "L", shift: true },
	side: { key: "S", shift: true },
	panel: { key: "B", shift: true },
};
const ACTS = Object.keys(FIRST) as OwnKeyAct[];

// What a browser, the computer or writing itself keeps, with ⌘ or Ctrl: closing, copying, printing, going back a word.
// By letter on every system, so keys chosen on one computer work as well on another.
const TAKEN = { plain: "ACFHLMNOPQRTVWXYZ", shift: "CIJNPQRTVWXZ" };
/** One letter of any alphabet: a digit opens a room, and other signs need Shift on some keyboards. */
const LETTER = /^\p{L}$/u;

/** As a capital, but ß stays one letter. */
function capital(key: string): string { const up = key.toUpperCase(); return [...up].length === 1 ? up : key; }

const KEY = "exxperts.keys";
const heard = new Set<() => void>();
const same = (one: OwnKey, other: OwnKey) => one.key === other.key && one.shift === other.shift;
const taken = ({ key, shift }: OwnKey) => TAKEN[shift ? "shift" : "plain"].includes(key);

function read(): Record<OwnKeyAct, OwnKey> {
	const keys = { ...FIRST };
	try {
		const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<OwnKeyAct, OwnKey>>;
		for (const act of ACTS) {
			const own = saved[act];
			if (own && typeof own.key === "string" && LETTER.test(own.key)) keys[act] = { key: capital(own.key), shift: own.shift === true };
		}
	} catch { /* no storage on this page, or not ours */ }
	// Two for one key, or one the browser takes, is no choice this app wrote.
	const all = ACTS.map((act) => keys[act]);
	return all.some((key, at) => taken(key) || all.findIndex((other) => same(key, other)) !== at) ? { ...FIRST } : keys;
}

let now = read();
const tell = () => { for (const listener of heard) listener(); };
if (typeof window !== "undefined") window.addEventListener("storage", (event) => { if (event.key === KEY || event.key === null) { now = read(); tell(); } });

function keep(next: Record<OwnKeyAct, OwnKey>): void {
	now = next;
	const own = Object.fromEntries(ACTS.filter((act) => !same(next[act], FIRST[act])).map((act) => [act, next[act]]));
	try {
		if (Object.keys(own).length > 0) localStorage.setItem(KEY, JSON.stringify(own)); else localStorage.removeItem(KEY);
	} catch { /* without storage they hold until the page reloads */ }
	tell();
}

const words = ({ key, shift }: OwnKey) => chordWords(key, shift);
/** The keys as this computer writes them. */
export const ownKeyWords = (act: OwnKeyAct): string => words(now[act]);
const subscribe = (listener: () => void) => { heard.add(listener); return () => { heard.delete(listener); }; };
export const useOwnKeyWords = (act: OwnKeyAct): string => useSyncExternalStore(subscribe, () => ownKeyWords(act));
/** Drawn again when any of them changes. */
export const useOwnKeys = (): Record<OwnKeyAct, OwnKey> => useSyncExternalStore(subscribe, () => now);

/** What this press means, if it is one of them. */
export function ownKeyOf(event: KeyboardEvent): OwnKeyAct | undefined {
	if (!chordHeld(event) || event.altKey || event.isComposing) return undefined;
	const pressed = { key: capital(event.key), shift: event.shiftKey };
	return ACTS.find((act) => same(now[act], pressed));
}

export const isOwn = (act: OwnKeyAct): boolean => !same(now[act], FIRST[act]);

/** Gives `act` the keys pressed. Undefined once it has them, null while only ⌘, Ctrl or Shift are down, else why it can't. */
export function chooseKey(act: OwnKeyAct, event: KeyboardEvent, nameOf: (act: OwnKeyAct) => string): string | null | undefined {
	if (["Shift", "Control", "Meta", "Alt", "AltGraph", "CapsLock", "Dead", "Process"].includes(event.key)) return null;
	if (!chordHeld(event) || event.altKey || !LETTER.test(event.key)) return `Press ${words({ key: "", shift: false }).replace(/\+$/, "")} and a letter, with or without Shift.`;
	const next = { key: capital(event.key), shift: event.shiftKey };
	if (taken(next)) return `${words(next)} belongs to the browser or the computer. Try another letter.`;
	const other = ACTS.find((each) => each !== act && same(now[each], next));
	if (other) return `${words(next)} is taken: “${nameOf(other)}”. Try another letter.`;
	keep({ ...now, [act]: next });
	return undefined;
}

/** Back to the keys it came with. Where another has those by now, both go back. */
export function giveBack(act: OwnKeyAct): void {
	const next = { ...now, [act]: FIRST[act] };
	for (let again = true; again;) {
		const clash = ACTS.find((each) => !same(next[each], FIRST[each]) && ACTS.some((other) => other !== each && same(next[other], next[each])));
		if (clash) next[clash] = FIRST[clash];
		again = clash !== undefined;
	}
	keep(next);
}
