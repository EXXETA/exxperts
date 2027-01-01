import { useEffect, useState, type Dispatch, type HTMLAttributes, type SetStateAction } from "react";

// In this page's memory only, never in the browser's storage: a reload starts it empty.
const kept = new Map<string, unknown>();

// What else is kept for one person only, cleared with it.
const alsoForgets = new Set<() => void>();
export function whenForgotten(forget: () => void): void {
	alsoForgets.add(forget);
}

/** At a sign-out and when another person signs in: nothing one person saw opens for the next. */
export function forgetKeptState(): void {
	kept.clear();
	for (const forget of alsoForgets) forget();
}

/**
 * As useState, but a page opens with what it showed last time, so it never flashes empty while it reads again. A page keeps all it showed this way or none of it.
 * Two pages may keep one thing: a null one of them left, not read yet, opens the other with its own `first`, which it is written for.
 */
export function useKeptState<T>(key: string, first: T): [T, Dispatch<SetStateAction<T>>] {
	const [value, setValue] = useState<T>(() => (kept.get(key) as T | null | undefined) ?? first);
	useEffect(() => { kept.set(key, value); }, [key, value]);
	return [value, setValue];
}

/** What is kept now: for a page drawn before it was read ahead. */
export const keptValue = <T,>(key: string): T | null => (kept.get(key) as T | null | undefined) ?? null;
export const isKept = (key: string): boolean => kept.get(key) !== undefined && kept.get(key) !== null;
/** Read before its page opens (settings-ahead.ts): the page then opens with it. What a page showed itself stays. */
export function keepAhead(key: string, value: unknown): void {
	const now = kept.get(key);
	if (now === undefined || now === null || now === false || (Array.isArray(now) && now.length === 0)) kept.set(key, value);
}
/** Read this moment for a page that opens with it: newer than whatever it showed last. */
export function keepNow(key: string, value: unknown): void {
	kept.set(key, value);
}
/** What it was read from changed, so no page opens with it again. */
export function dropKept(start: string): void {
	for (const key of [...kept.keys()]) if (key.startsWith(start)) kept.delete(key);
}

/** How long a page's opening read may take before the page says so and offers Try again. */
const OPENING_READ_LIMIT_MS = 15_000;
export const OPENING_READ_SLOW_LINE = "This page didn't load in time.";

/** A page's opening read, failed once it takes longer than the limit: a page never waits greyed for good. */
export function withinOpeningLimit<T>(read: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, refuse) => { timer = setTimeout(() => refuse(new Error(OPENING_READ_SLOW_LINE)), OPENING_READ_LIMIT_MS); });
	return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/**
 * Spread on a page's root while its opening read is out: what it showed last time stands, greyed, and nothing on it
 * can be used, so nothing a person does there can meet a read that began before it.
 */
export function waitingWhile(reading: boolean): HTMLAttributes<HTMLElement> {
	return (reading ? { inert: "", "aria-busy": true, "data-kept-reading": "" } : {}) as HTMLAttributes<HTMLElement>;
}
