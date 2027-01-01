// How often code puts right or takes out what the AI wrote as notes, each catch by its name.
//
// The memory test (scripts/memory-bench) counts them on real AIs: a catch that never has to act there is one that a plain
// rule in the learn's call does the job of, and it can go. Only the name is told, never a word of a note, and with nobody
// listening it costs nothing and keeps nothing.

import diagnostics from "node:diagnostics_channel";

export const LEARN_CATCH_CHANNEL = "exxperts:learn-catch";
const channel = diagnostics.channel(LEARN_CATCH_CHANNEL);

/** `after`, told as a catch where it differs from what went in. */
export function caught<T>(name: string, before: unknown, after: T): T {
	if (channel.hasSubscribers && JSON.stringify(before) !== JSON.stringify(after)) channel.publish(name);
	return after;
}
