// The room's ways of working on the page: what stands under their topic on the Memory tab, and the line in Room
// settings that says the room follows them beside its instructions. They are notes (ways-of-working.ts on the server),
// so everything else about them is the Memory tab's own.

import { useEffect, useState } from "react";
import { isWay, isWaysTopic, WAYS_SHOWN } from "../../../web-server/src/ways-of-working";
import { MEMORY_TAB_LABEL, NOT_FOLLOWED, notesPhrase, WAYS_LEAD, WAYS_LEAD_LEARNING_OFF } from "../memory-surface-copy";
import { fetchMemoryEntries, onMemoryChanged } from "../memory-entries-api";
import type { EntryCard } from "../types";

export function WaysLead({ topic, learningOff }: { topic: string; learningOff: boolean }) {
	return isWaysTopic(topic) ? <p className={learningOff ? "ways-lead" : "sr-only"}>{learningOff ? WAYS_LEAD_LEARNING_OFF : WAYS_LEAD}</p> : null;
}

/** Under a note there that is no way of working: something the room read gave it, or it was there before. */
export function NotFollowed({ entry }: { entry: EntryCard }) {
	return isWaysTopic(entry.topic) && !isWay(entry.topic, entry) ? <p className="ways-unfollowed">{NOT_FOLLOWED}</p> : null;
}

/** Beside the room's instructions: how many more the room follows, and where they are. Nothing where it has none. */
export function WaysBesideInstructions({ roomId }: { roomId: string }) {
	const [count, setCount] = useState(0);
	useEffect(() => {
		let left = false;
		const read = () => {
			fetchMemoryEntries(roomId).then(
				(answer) => { if (!left) setCount(answer.topics.filter((topic) => isWaysTopic(topic.title)).flatMap((topic) => topic.entries.filter((entry) => isWay(topic.title, entry))).length); },
				() => {},
			);
		};
		setCount(0);
		read();
		const stop = onMemoryChanged((changed) => { if (changed === roomId) read(); });
		return () => { left = true; stop(); };
	}, [roomId]);
	if (count === 0) return null;
	return <p className="ways-beside">{`The room also follows what you told it in the chat: ${notesPhrase(count)} in ${MEMORY_TAB_LABEL}, under ${WAYS_SHOWN}. Where they disagree, these instructions count.`}</p>;
}
