import { useLayoutEffect } from "react";
import { DayLine } from "./day-line";
import { PlainMessages } from "./in-room-chat";

/** A new room's first job while the room opens: a message in the chat from the start. The box holds it unseen until it goes, so it is kept if the room can't open (43-first-run.css). */
export function FirstWords({ words, at }: { words: string; at: number }) {
	useLayoutEffect(() => {
		document.documentElement.classList.add("first-words-wait");
		return () => document.documentElement.classList.remove("first-words-wait");
	}, []);
	return <div className="first-words"><DayLine at={at} /><PlainMessages items={[{ kind: "user", id: "first-words", text: words }]} /></div>;
}
