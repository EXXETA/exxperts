// The scheduler's two loops, asked to look now rather than at their next turn: one finds what is due, the other runs
// it. Each loop hands in how it is woken while it runs; with none running, asking does nothing.
type Loop = "due" | "run";
const wakes = new Map<Loop, () => void>();

/** A running loop's own wake. The answer takes it away again, for the loop's end. */
export function wakesSoon(loop: Loop, wake: () => void): () => void {
	wakes.set(loop, wake);
	return () => { if (wakes.get(loop) === wake) wakes.delete(loop); };
}

/** What is due is looked for now, and what was found runs right after. */
export const lookForDueTasksNow = (): void => wakes.get("due")?.();
/** What waits to run runs now, or right after what runs. */
export const runWaitingTasksNow = (): void => wakes.get("run")?.();
