import { useEffect, useState, type Dispatch, type HTMLAttributes, type SetStateAction } from "react";

// In this page's memory only, never in the browser's storage: a reload starts it empty.
const kept = new Map<string, unknown>();

/** At a sign-out and when another person signs in: nothing one person saw opens for the next. */
export function forgetKeptState(): void {
	kept.clear();
}

/** As useState, but a page opens with what it showed last time, so it never flashes empty while it reads again. A page keeps all it showed this way or none of it. */
export function useKeptState<T>(key: string, first: T): [T, Dispatch<SetStateAction<T>>] {
	const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : first));
	useEffect(() => { kept.set(key, value); }, [key, value]);
	return [value, setValue];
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
