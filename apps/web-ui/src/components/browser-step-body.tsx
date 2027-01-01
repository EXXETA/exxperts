// What a step of the room's browser opens to: the page as the step left it, what
// was done and what was sent, in the person's words. The page's text and the
// refs that come back are for the model only.

import { type ReactNode, useContext, useState } from "react";
import { DECISION_WORDS, notSent } from "../../../web-server/src/room-browser/send-words";
import { browserWhy, pageTitle, sentIn, sentLines } from "../browser-words";
import { siteAnswered, stepOutcome } from "../step-lines";
import type { ChatItem } from "../types";
import type { StepState } from "../work-look";
import { said, t } from "../words";
import { RoomAsksContext } from "./box-ask-rows";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function browserStepBody(item: ToolItem, state: StepState): ReactNode {
	const details = item.details ?? {};
	const steps: string[] = Array.isArray(details.steps) ? details.steps.filter((each: unknown): each is string => typeof each === "string") : [];
	const sent = sentIn(details);
	const pages: Array<{ url: string; title?: string; failed?: string }> = Array.isArray(details.pages) ? details.pages.filter((each: any) => typeof each?.url === "string") : [];
	// What the person refused changed nothing: the page is as the step before it left it, and an empty field says nothing more.
	const refused = sent.length > 0 && sent.every((each) => notSent(each.decision));
	// Where the row has a line of its own for it, that says why.
	const why = state === "failed" && typeof item.result === "string" && !stepOutcome(item.result, item)?.line ? browserWhy(item.result) : "";
	const picture = !refused && /^[0-9a-f-]{36}$/.test(text(details.receipt)) && text(details.room) ? `/api/persistent-agents/${encodeURIComponent(text(details.room))}/browser/receipts/${details.receipt}.jpg` : "";
	const task = item.args?.action === "watch" ? text(item.args.task) : "";
	if (steps.length + sent.length + pages.length === 0 && !why && !picture && !task) return null;
	return (
		<div className="wk-out browser-step">
			{why && <p>{why}</p>}
			{task && <p>{task}</p>}
			{pages.length > 0 && <ul>{pages.map((page) => <li key={page.url}><b>{pageTitle(page.title) || page.url}</b>{page.failed && <span>{said(siteAnswered(page.failed))}</span>}</li>)}</ul>}
			{steps.length > 0 && <ol>{steps.map((step, at) => <li key={at}>{said(step)}</li>)}</ol>}
			{sent.map((each, at) => (
				<div key={at} className="browser-step-sent" data-no={notSent(each.decision) ? "" : undefined}>
					<b>{said(DECISION_WORDS[each.decision])}</b>
					<span>{fieldLines(notSent(each.decision) ? filledLines(each.lines) : each.lines)}</span>
				</div>
			))}
			{picture && <StepPicture src={picture} title={text(details.title)} />}
		</div>
	);
}

const filledLines = (lines: string): string => lines.split("\n").filter((line) => !/: \(empty\)$/.test(line)).join("\n");

/** What was sent, a field a line, begun as a sentence is. Every name and value stays as the page has it. */
const fieldLines = (lines: string): string => lines.split("\n").map((line) => sentLines(line.replace(/(?<=: )\(empty\)$/, t("left empty"))).replace(/^[a-z]/, (first) => first.toUpperCase())).join("\n");

/** The page after the step. A step whose page held a moving secret has none, and old ones go with the activity. */
function StepPicture({ src, title }: { src: string; title: string }) {
	const [gone, setGone] = useState(false);
	return gone ? null : <figure><img src={src} alt={title ? `The page after this step: ${title}` : "The page after this step"} loading="lazy" onError={() => setGone(true)} />{title && <figcaption>{title}</figcaption>}</figure>;
}

/** Under the step that waits for the person in the browser: the way there. With the browser open, its own bar has the one button that gives it back. */
export function BrowserTurnButton() {
	const asks = useContext(RoomAsksContext);
	return asks && !asks.browserBeside ? <div className="wk-line"><button type="button" className="rs-btn rs-btn-sm" onClick={() => asks.openWorkspace()}>Open the browser</button></div> : null;
}
