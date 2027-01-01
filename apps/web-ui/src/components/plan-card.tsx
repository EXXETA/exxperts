import { useState } from "react";
import { type JobLimit, type JobPlanStart, type JobPlanView, limitWords, PLAN_PLACES_MAX, PLAN_QUESTION_MAX, PLAN_QUESTIONS_MAX, sameLimit } from "../../../web-server/src/room-jobs/job-plan-words";
import { OPEN_PAGES_NO, OPEN_PAGES_NO_LINE, OPEN_PAGES_YES } from "../../../web-server/src/room-jobs/job-pages-words";
import { CloseIcon } from "./icons";
import { said } from "../words";

/* THE PLAN OF A RESEARCH JOB on its card, before anything runs: what it answers, where it looks, how long that takes and
   where it stops. One press starts it. The limit is changed right there, the rest once the person presses Change. */

interface Draft { questions: string[]; places: string; limit: JobLimit; asks: boolean; /** Its words are fields now. */ writing: boolean }

/** What was changed on a card and not started yet: a room left and come back to takes nothing away. */
const drafts = new Map<string, Draft>();

const filled = (questions: readonly string[]): string[] => questions.map((each) => each.trim()).filter(Boolean);
const asShown = (plan: JobPlanView): Draft => ({ questions: plan.questions, places: plan.places, limit: plan.limit, asks: false, writing: false });

export interface PlanEdit {
	draft: Draft;
	change(next: Partial<Draft>): void;
	/** Back to the plan as it was written. */
	undo(): void;
	/** What Start sends; null while no question is left. */
	start: JobPlanStart | null;
}

export function usePlanEdit(card: { requestId: string; plan?: JobPlanView } | null): PlanEdit | null {
	const [, draw] = useState(0);
	const plan = card?.plan;
	if (!card || !plan) return null;
	const draft = drafts.get(card.requestId) ?? asShown(plan);
	const questions = filled(draft.questions);
	const again = () => draw((count) => count + 1);
	return {
		draft,
		change: (next) => { drafts.set(card.requestId, { ...draft, ...next }); again(); },
		undo: () => { drafts.delete(card.requestId); again(); },
		start: questions.length > 0 ? { questions, places: draft.places.trim(), limit: draft.limit, ...(draft.asks ? { askForPages: true as const } : {}) } : null,
	};
}

function LimitPick({ limits, edit: { draft, change }, busy }: { limits: readonly JobLimit[]; edit: PlanEdit; busy: boolean }) {
	const all = limits.some((each) => sameLimit(each, draft.limit)) ? limits : [draft.limit, ...limits];
	return (
		<select className="plan-pick" aria-label="Stops at" value={limitWords(draft.limit)} disabled={busy} onChange={(event) => { const limit = all.find((each) => limitWords(each) === event.target.value); if (limit) change({ limit }); }}>
			{all.map((each) => <option key={limitWords(each)} value={limitWords(each)}>{said(limitWords(each))}</option>)}
		</select>
	);
}

function PlanFields({ edit: { draft, change }, busy }: { edit: PlanEdit; busy: boolean }) {
	const write = (at: number, words: string) => change({ questions: draft.questions.map((each, index) => (index === at ? words : each)) });
	return (
		<div className="plan-fields">
			{draft.questions.map((question, at) => (
				<div className="plan-field" key={at}>
					<input className="plan-input" type="text" aria-label={`Question ${at + 1}`} maxLength={PLAN_QUESTION_MAX} value={question} disabled={busy} autoFocus={question === "" && at === draft.questions.length - 1} onChange={(event) => write(at, event.target.value)} />
					<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet rs-btn-icon" aria-label={`Leave out question ${at + 1}`} title="Leave out" disabled={busy || draft.questions.length < 2} onClick={() => change({ questions: draft.questions.filter((_, index) => index !== at) })}><CloseIcon size={13} /></button>
				</div>
			))}
			{draft.questions.length < PLAN_QUESTIONS_MAX && draft.questions.at(-1)?.trim() !== "" && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet plan-add" disabled={busy} onClick={() => change({ questions: [...draft.questions, ""] })}>Add a question</button>}
		</div>
	);
}

/** The plan between its name and its answers. */
export function PlanBody({ plan, edit, busy }: { plan: JobPlanView; edit: PlanEdit | null; busy: boolean }) {
	const draft = edit?.draft ?? asShown(plan);
	return (
		<div className="plan-body">
			{edit && draft.writing ? <PlanFields edit={edit} busy={busy} /> : <ol className="plan-questions">{filled(draft.questions).map((question) => <li key={question}>{question}</li>)}</ol>}
			<dl className="ask-facts plan-facts">
				<div className="ask-fact"><dt>Looks at</dt><dd>{edit && draft.writing ? <input className="plan-input" type="text" aria-label="Looks at" maxLength={PLAN_PLACES_MAX} value={draft.places} disabled={busy} onChange={(event) => edit.change({ places: event.target.value })} /> : draft.places}</dd></div>
				{edit && draft.writing && plan.pages && (
					<div className="ask-fact"><dt>Public pages</dt><dd>
						<select className="plan-pick" aria-label="Public pages" value={draft.asks ? "ask" : "open"} disabled={busy} onChange={(event) => edit.change({ asks: event.target.value === "ask" })}><option value="open">{said(OPEN_PAGES_YES)}</option><option value="ask">{said(OPEN_PAGES_NO)}</option></select>
					</dd></div>
				)}
				<div className="ask-fact"><dt>Takes</dt><dd>About {plan.about} minutes</dd></div>
				<div className="ask-fact"><dt>Stops at</dt><dd>{edit ? <LimitPick limits={plan.limits} edit={edit} busy={busy} /> : said(limitWords(draft.limit))} <span className="plan-then">with what it has found by then</span></dd></div>
			</dl>
			{plan.pages && <p className="ask-line">{said(draft.asks ? OPEN_PAGES_NO_LINE : plan.pages)}</p>}
		</div>
	);
}
