// "Did I ever ask you to forget something?" The person did, and the room's memory and searches leave both the matter and
// the ask out, so a room by itself says that it finds nothing, which is false. The app knows when it was asked, and tells
// the room that much: that they did, and the day. Never what, which may be private and was to be forgotten; their own
// Search still finds it. Only the person's own message asks for this, so no page or file can.

import { type ForgottenWords, forgottenIn } from "./recall-forgotten.js";
import { loadRoomCorpus, warmRoomCorpus } from "./memory-search-sources.js";
import { asksToForget } from "./forget-unmet.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { isSharedServer } from "./server-hooks.js";

/** Forget, in the languages the app reads asks in. Deleting is said of files and rows too. */
export const FORGETTING = /(?<!\p{L})(?:forg[eo]t\p{L}*|verg[ei]ss\p{L}*|oubli\p{L}*|olvid\p{L}*|dimentic\p{L}*|scord\p{L}*|esquec\p{L}*|esqueç\p{L}*|vergeet|vergeten)(?!\p{L})/iu;
// Having asked the room, not the room or the person having forgotten: "Did you forget my appointment?" is another question.
const HAD_ASKED = /(?<!\p{L})(?:ask(?:ed)?|t(?:ell|old)|sa(?:y|id)|want(?:ed)?|(?:have|had|made|make|get|got) you|you (?:to|have to|had to)|supposed|request(?:ed)?|gebeten|bat|bitten|gesagt|sagte|wollte|gewollt|solltest|sollst|sollen|verlangt|aufgefordert|demandé\p{L}*|dit|voulu|ped[ií]\p{L}*|pedid[oa]|dicho|dije|chiest\p{L}*|detto|voluto|disse|dito|gevraagd|vroeg|gezegd|moest(?:en)?)(?!\p{L})/iu;

/** Whether a message asks whether, or what, they had the room forget. */
export function asksAboutForgetting(typed: string): boolean {
	return typed.split(SENTENCE_ENDS).some((sentence) => /[?？]["'”»)\s]*$/u.test(sentence) && FORGETTING.test(sentence) && HAD_ASKED.test(sentence) && !asksToForget(sentence));
}

const DAYS_MOST = 3;
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** The latest days they asked, oldest first: "22 December 2026 and today". */
function daysOf(forgotten: readonly ForgottenWords[], now: Date): string {
	const days = [...forgotten].sort((a, b) => a.at - b.at).map(({ at }) => new Date(at)).filter((day, at, all) => at === 0 || !sameDay(day, all[at - 1]!));
	const said = days.slice(-DAYS_MOST).map((day) => (sameDay(day, now) ? "today" : `on ${day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`));
	return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]!;
}

/** What a room is told of it, or null where nothing was to be forgotten: an ask it only took as a choice in the work does not count. */
export function wasAskedToForget(forgotten: readonly ForgottenWords[], now = new Date()): string | null {
	const asked = forgotten.filter(({ from, told, plain, at }) => (from !== "asked" || told || plain) && at > 0);
	if (asked.length === 0) return null;
	return `They did have you forget something, ${daysOf(asked, now)}. Asked whether they did, say yes and the day. Your memory and your searches no longer hold what it was, so don't name it, guess at it or say whether it was about what they name; the chat of that day still has their words, where they can find them with Search.`;
}

/** The part of the room's state for such a question; null for any other message. */
export async function askedAboutForgettingSection(roomId: string, typed: string, messages: () => readonly unknown[], runtimeCwd?: string): Promise<string | null> {
	if (isSharedServer() || !asksAboutForgetting(typed)) return null;
	try {
		await warmRoomCorpus(roomId, { runtimeCwd });
		const told = wasAskedToForget([...loadRoomCorpus(roomId, { runtimeCwd }).forgotten, ...forgottenIn(messages())]);
		return `\n\n## What they had you forget\n\nThe user asks about what they had you forget. ${told ?? "No such request stands in the chats you can look through. Say that you find none, never that they didn't."}`;
	} catch {
		return null;
	}
}
