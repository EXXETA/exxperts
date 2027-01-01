import { MEMORY_OVER_LIMIT_LEARNS } from "../memory-surface-copy";
import type { MemoryEntriesResponse } from "../types";
import { plural, t } from "../words";

/** A token is about three quarters of a word. */
const wordsOf = (tokens: number): number => Math.round(tokens * 0.75);

/** 1,200 for "about 1,200 words": to the nearest ten while small, to the nearest hundred after. */
function aboutWords(tokens: number): number {
	const words = wordsOf(tokens);
	const step = words < 1_000 ? 10 : 100;
	return Math.max(step, Math.round(words / step) * step);
}


/** How much the room remembers, in one row: the notes themselves are in its Memory. */
export function RoomMemoryGlance({ memory, limitTokens }: { memory: MemoryEntriesResponse; /** The limit on screen, which the slider may be moving. */ limitTokens: number | null }) {
	const notes = memory.topics.reduce((sum, topic) => sum + topic.entries.length, 0);
	const used = memory.budget.reviewTargetTokens;
	const over = limitTokens !== null && used > limitTokens;
	// A memory can be over its limit with words that belong to no note: that is never "nothing".
	const empty = notes === 0 && !over;
	return (
		<div className="settings-row memory-glance">
			<div className="settings-row-main">
				<span className="settings-row-label">{notes === 0 ? "No notes yet" : plural(notes, "{n} note|{n} notes")}</span>
				{empty && <span className="settings-row-sub">When you pause in the chat, the room notes what matters.</span>}
				{over && <span className="settings-row-sub memory-budget-over">{MEMORY_OVER_LIMIT_LEARNS}</span>}
			</div>
			{!empty && <span className="memory-glance-size">{over ? t("about {count} words, {percent}% full", { count: aboutWords(used), percent: String(Math.round((used / limitTokens) * 100)) }) : t("about {count} words", { count: aboutWords(used) })}</span>}
		</div>
	);
}
