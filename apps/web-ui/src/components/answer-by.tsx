import { useState } from "react";
import { connectionBackAt, useNoConnection } from "../phone/connection";
import { NO_WORD_AFTER_MS, NO_WORD_YET, REST_AFTER_MS, REST_TO_COME, THINKING } from "../turn-running-words";
import { runningForText } from "./Message";
import { useNow } from "./ThinkingRow";
import { WorkLine } from "./work-card";

/** Who answers, for a screen reader, which reads the messages one after the other. On screen the bar above names the room, and only one room speaks in its chat. */
export function AnswerBy({ name }: { name: string }) {
	return <div className="answer-by sr-only">{name}</div>;
}

/** Before the first word of an answer: what is going on, and for how long from 5 s on, where the head of a work card stands, so a card that comes grows out of this line. `retry`: the AI is asked again, and why. */
export function WaitingWords({ since, retry }: { since?: number; retry?: string }) {
	const [shown] = useState(Date.now);
	// Without a connection it waited for that alone, which is no thinking.
	const waited = Math.max(0, useNow(true) - Math.max(Math.min(since ?? shown, shown), connectionBackAt()));
	// The message has not left this phone, as far as it knows: nobody thinks about it yet.
	const lost = useNoConnection();
	return <WorkLine words={lost ? "Waits for the connection" : retry ?? (waited < NO_WORD_AFTER_MS ? THINKING : NO_WORD_YET)} time={lost ? undefined : runningForText(waited)} />;
}

/** Under an answer that is being written: nothing while its words come, and that it waits once none has come for a while. `written`: how long it is so far. */
export function RestToCome({ written }: { written: number }) {
	const now = useNow(true), lost = useNoConnection();
	const [last, setLast] = useState({ written, at: now });
	if (last.written !== written) setLast({ written, at: now });
	const waited = now - Math.max(last.at, connectionBackAt());
	return !lost && waited >= REST_AFTER_MS ? <WorkLine words={REST_TO_COME} time={runningForText(waited)} /> : null;
}
