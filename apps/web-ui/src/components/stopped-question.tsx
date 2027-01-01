import { createContext, Fragment, useContext, useEffect, type ReactNode } from "react";
import type { StoppedQuestion } from "../../../web-server/src/stopped-question";
import { STOP_CUT_ANSWER_SENTENCE, QUESTION_LEFT_NOTE } from "../../../web-server/src/turn-ended-by";
import { apiFetch } from "../api";
import { asSentence, messageToAskAgain } from "../stopped-question";
import type { CarriedFile } from "../turn-failure-line";
import { sentByTask } from "./scheduled-prompt-line";
import type { ChatItem, PersistentAgentId, PersistentAgentStatus } from "../types";

/** The question the open room's chat shows, and its buttons; none on a device that only looks. */
interface StoppedQuestionShown {
	question: StoppedQuestion;
	askAgain?: { off: boolean; run: () => void };
	dismiss?: () => void;
}
const StoppedQuestionHere = createContext<StoppedQuestionShown | null>(null);

/**
 * The open room's question, until the person writes anything there. `gone` takes it out of what the lists show at once,
 * ahead of their next read; `reread` reads those lists again; `send` sends a message again and says whether it went.
 */
export function StoppedQuestionArea({ status, items, viewOnly, off, existingNames, send, gone, reread, children }: {
	status: PersistentAgentStatus | null | undefined;
	items: readonly ChatItem[];
	viewOnly: boolean;
	off: boolean;
	existingNames?: ReadonlySet<string>;
	send: (message: { id: string; text: string; attachments: CarriedFile[] }) => boolean;
	gone: (roomId: PersistentAgentId, left: StoppedQuestion | undefined) => void;
	reread: () => void;
	children: ReactNode;
}) {
	const question = status?.stoppedQuestion;
	const wroteSince = question !== undefined && items.some((item) => item.kind === "user" && !sentByTask(item) && item.ts !== undefined && item.ts > question.askedAt);
	const roomId = status?.id;
	useEffect(() => {
		if (wroteSince && roomId) gone(roomId, undefined);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [wroteSince, roomId, question?.askedAt]);
	const shown = ((): StoppedQuestionShown | null => {
		if (!question || !roomId || wroteSince) return null;
		if (viewOnly || question.dismissed) return { question };
		const again = messageToAskAgain(items, question, existingNames);
		return {
			question,
			...(again ? { askAgain: { off, run: () => { if (send(again)) gone(roomId, undefined); } } } : {}),
			dismiss: () => {
				gone(roomId, { ...question, dismissed: true });
				// One that didn't arrive leaves it standing, and the lists say so again.
				void apiFetch(`/api/persistent-agents/${encodeURIComponent(roomId)}/stopped-question/dismiss`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ askedAt: question.askedAt }) }).catch(() => {}).then(reread);
			},
		};
	})();
	return <StoppedQuestionHere.Provider value={shown}>{children}</StoppedQuestionHere.Provider>;
}

/**
 * What the room asked when exxperts was closed, at the end of its chat: that it wasn't done, with Ask again and Dismiss.
 * Set aside, one quiet line stays. `instead`: the chat's last line, where this one says it better: that the answer was cut,
 * or, with its words in `asked`, that this very question wasn't answered.
 */
function StoppedQuestionCard({ instead, asked }: { instead: ReactNode; asked?: string }) {
	const shown = useContext(StoppedQuestionHere);
	if (!shown) return <>{instead}</>;
	const { question, askAgain, dismiss } = shown;
	const ok = question.waits === "ok";
	if (asked !== undefined && asked.replace(/\s+/g, " ").trim() !== question.asked) return <>{instead}<StoppedQuestionCard instead={null} /></>;
	if (question.dismissed) return <p className="stopped-question is-dismissed">{ok ? `Not done, because exxperts was closed before you answered: ${asSentence(question.asked)}` : `exxperts was closed before you answered: ${question.asked}`}</p>;
	return (
		<section className="stopped-question" aria-label="Stopped while it waited for you">
			<p>{ok ? "exxperts stopped while this waited for your OK, so it wasn't done:" : "exxperts stopped while this waited for your answer:"}</p>
			<strong>{ok ? asSentence(question.asked) : question.asked}</strong>
			{dismiss && (
				<div className="stopped-question-foot">
					<small>{askAgain ? "Ask again sends your message once more." : "Write to the room if you still want it."}</small>
					<button type="button" className="rs-btn rs-btn-sm" onClick={dismiss}>Dismiss</button>
					{askAgain && <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={askAgain.off} onClick={askAgain.run}>Ask again</button>}
				</div>
			)}
		</section>
	);
}

/** The server's own lines on an answer it cut and on a question nobody answered: the card says both, better. */
const saidByCard = (item: ChatItem | undefined): boolean => item?.kind === "system" && (item.text === STOP_CUT_ANSWER_SENTENCE || item.text.startsWith(QUESTION_LEFT_NOTE));

/** Its place in the chat: after everything else, or in the place of the last lines it says better. */
export function placeStoppedQuestion(items: readonly ChatItem[], rendered: Array<{ index: number; node: ReactNode }>): void {
	const last = rendered.at(-1);
	if (!last) return;
	const item = items[last.index];
	const unanswered = item?.kind === "approval" && item.unanswered === true && last.index === items.length - 1 ? item.title : undefined;
	let from = rendered.length;
	if (unanswered !== undefined) from -= 1;
	else while (from > 0 && saidByCard(items[rendered[from - 1]!.index])) from -= 1;
	const instead = rendered.splice(from);
	const card = <StoppedQuestionCard key="stopped-question" instead={instead.length ? instead.map((one) => <Fragment key={one.index}>{one.node}</Fragment>) : null} asked={unanswered} />;
	// A node of its own: within the last item's, that one was made anew, and faded in once more, as soon as it wasn't the last.
	rendered.push(instead.length ? { ...last, node: card } : { index: last.index + 0.25, node: card });
}
