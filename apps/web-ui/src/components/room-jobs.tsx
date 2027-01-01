import { dayInWords } from "../message-time";
import { type FormEvent, Fragment, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CONNECTOR_SENT_LABEL } from "../../../web-server/src/connector-call-failures";
import { NOT_NOW, SITE_ALLOW_ONCE } from "../../../web-server/src/room-box/card-text";
import { appRouteHash } from "../app-route";
import { useAskStands } from "../ask-stands";
import { clockTime } from "../clock";
import { CANT_SEE_WORK, useConnectionSaid } from "../connection-said";
import { agoOf } from "../home-rooms";
import { useNoConnection } from "../phone/connection";
import { OPEN_PAGES_NO, OPENS_PAGES_LINE } from "../../../web-server/src/room-jobs/job-pages-words";
import { answerJob, deleteJob, doWithJob, jobActive, type JobDo, JobNotReached, ANSWER_WAITS, PRESS_AGAIN, type RoomJob, useAnswersSent, useAnswersWaiting, useRoomJobs } from "../room-jobs";
import { INPUT_NEEDED_MARK } from "../turn-running-words";
import { useQuestionPress } from "../question-press";
import { useRemoteClientContext } from "../remote-client-context";
import { useRoomReadOnly } from "../room-read-only";
import { limitReachedLine, limitWords, PLAN_NOT_STARTED } from "../../../web-server/src/room-jobs/job-plan-words";
import { yesOn } from "../../../web-server/src/everyday-apps/mail-on-card";
import { EverydayCall, EverydayWho } from "../everyday-apps/call-parts";
import { useMailEdit } from "../everyday-apps/mail-edit";
import { useComposerEmpty } from "../question-keys";
import { usePhoneWidth } from "../phone-width";
import { answerInBox, questionOf, setStandingQuestion, useChosenQuestion } from "../job-answer-box";
import { SettingsWords } from "./settings-words";
import { type Answer, AskAnswers, enterOnYesLine, panelQuestion, type PanelQuestion, QuestionWords } from "./ask-panel";
import { usePlanEdit } from "./plan-card";
import { formSent, useFormDraft } from "./connector-form-card";
import { answerJobCard, type ApprovalItem, askOfJob, JobAskPanel, leaveJobCard, newAccountLine } from "./job-ask-panel";
import { ReportPointer, usePlacedJobs, useRoomOfJobs, useTalking } from "./job-in-chat";
import { openReport } from "../open-report";
import { fileLeftWords, JobFileLeft, JobNotDone } from "./job-file-left";
import { JobMade } from "./job-made";
import { JobSearches } from "./job-searches";
import { AwakeLine } from "./keep-awake";
import { JobReport, leftAsItWas } from "./job-report";
import { ChatIcon, CheckIcon, CloseIcon, TrashIcon } from "./icons";
import { RoomDoor, type RoomDoorLight } from "./room-door";
import { composerTextarea } from "./Approval";
import { RoomMenu } from "./room-menu";
import { stepVerbs } from "./work-card";
import { wordable } from "../by-name";
import { FieldMicrophone } from "./voice-field";
import { questionTitle } from "../question-title";
import { listOf, plural, said, t } from "../words";

/* LONG JOBS: one line each, which opens to its steps, what it needs and what came of it. The same line in the room, above the
   message box while it works and in the chat once it has ended (job-in-chat.tsx), and on All rooms. Scheduled has only the steps
   its tasks left. */

const plain = (text: string): string => text.replace(/```[\s\S]*?```/g, " ").replace(/^\s*\|.*$/gm, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#+|[-•*>]|\d+\.)\s+/gm, "").replace(/[*_`|]/g, "").replace(/\s+/g, " ").trim();

/** The steps and requests the app words itself; every other one is the AI's or the person's and stays as written. */
const APPS_OWN = /^(?:Change it as you asked|Open .+ after all)$/;
const asWritten = (words: string): string => (APPS_OWN.test(words) ? said(words) : words);

/** What a working job does now, in the words of the step it takes. */
export function jobDoes(job: RoomJob): string {
	const { doing } = job;
	if (doing?.name === "web_search") return "Searching the web";
	if (doing && doing.name !== "job_progress" && doing.name !== "ask_person") {
		const { verbs, name } = stepVerbs({ kind: "tool", id: job.id, name: doing.name, args: wordable(doing.args), status: "running" });
		return `${verbs[0]} ${name}`.trim();
	}
	const step = job.steps.find((each) => each.state === "now");
	return step ? asWritten(step.text) : "Working on it";
}

const UNCHANGED = "Nothing changed";

/** What the line says after the name: what it does now, what it asks, or what came of it. */
export function lineOf(job: RoomJob): string {
	switch (job.state) {
		case "waiting": return "Starts when another job is done";
		case "working": {
			if (job.scheduled) return "Scheduled task, running now";
			return jobDoes(job);
		}
		// Its colour alone doesn't say whether it went or waits.
		case "needs_you": if (job.held) return job.held.from ? "Waits for your yes" : `Waits for your yes. ${toWhom(job.held) ?? said(job.held.title)}`;
			return job.card ? job.card.title ? questionTitle(String(job.card.title)) : "Needs your answer" : job.question?.text ?? "Needs your answer";
		// Its first paragraph: a table after it has no words for one line.
		case "done": if (job.held) return job.result ? said(job.result) : "Done";
			return [fileLeftWords(job), plain((job.result ?? "").trim().split(/\n\s*\n/)[0]!)].filter(Boolean).join(". ") || "Done";
		case "failed": return job.problem ? said(job.problem) : "Didn't finish";
		case "stopped": return job.unstarted ? said(PLAN_NOT_STARTED) : !job.held ? "Stopped" : job.held.from ? keptLine(job) : `${stoppedWords(job)}. ${toWhom(job.held) ?? "It wasn't done"}`;
	}
}

/** One step that didn't go: a task it came of may well run on, so it is never "Stopped". */
const stoppedWords = (job: RoomJob): string => (job.unstarted ? said(PLAN_NOT_STARTED) : !job.held ? "Stopped" : !job.held.from ? "You said no" : MAYBE.test(job.problem ?? "") ? "May have gone through" : /\b(?:mail|invitation)\b/i.test(job.held.title) ? "Not sent" : "Not done");
/** After a yes that nobody answered (chat-words.ts), "Not sent" would be a guess. */
const MAYBE = /^It may have gone/;

/** A kept card has who gets it as its name, so its line says how it came to stand there. */
function keptLine(job: RoomJob): string {
	const cut = job.problem?.match(/^[^.]+/)?.[0].replace(/, so it hasn't gone$/, "");
	const why = cut === undefined ? "You said no." : said(`${cut}.`);
	return MAYBE.test(cut ?? "") ? why : `${stoppedWords(job)}. ${why}`;
}

/** How a mail or a message begins, to tell it from another to the same people. */
const beginsWith = ({ parts }: NonNullable<RoomJob["held"]>): string => {
	const text = parts?.find((part) => part.kind === "text" && part.label === "Message");
	const words = text?.kind === "text" ? text.value.replace(/\s+/g, " ").trim() : "";
	return words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words;
};

/** A waiting mail by who gets it and its subject, and another step by what it is about: two of them in one room otherwise read alike. */
function toWhom({ parts, title }: NonNullable<RoomJob["held"]>): string | null {
	const first = parts?.map((part) => (part.kind === "mails" ? part.mails[0]?.subject : undefined)).find(Boolean) ?? parts?.map((part) => (part.kind === "line" ? part.value : undefined)).find(Boolean);
	const people = parts?.flatMap((part) => (part.kind === "who" ? part.people : [])) ?? [];
	const subject = parts?.find((part) => part.kind === "line" && part.label === "Subject");
	// The people on an event's card are the ones who hear of it.
	if (people.length === 0 || (first && /\b(?:event|invitation)\b/i.test(title))) return first ? `${said(title).replace(/\s?\?$/, "").replace(/^¿/, "")}: ${first}` : null;
	const about = subject?.kind === "line" ? subject.value : "", person = people[0], others = people.length - 1;
	if (others > 0) return about ? `Mail to ${person} and ${others} more: ${about}` : `Mail to ${person} and ${others} more`;
	return about ? `Mail to ${person}: ${about}` : `Mail to ${person}`;
}

/** What a kept card is called: by who gets it, as the room may have asked about several. A task's step has the task's name. */
export const jobName = (job: RoomJob): string => (job.held?.from ? toWhom(job.held) ?? said(job.name) : job.name);

/** What the person added since it last had a result, while it works or asks: the line that says it was taken. An answer given since doesn't take it away. */
const takenNow = (job: RoomJob): string | undefined => {
	const last = jobActive(job) && !job.held ? job.said?.filter((each) => !each.question).at(-1)?.words : undefined;
	return last === undefined ? undefined : asWritten(last);
};

/** It ended with a report to read; a step a scheduled task left has only its outcome. */
export const hasReport = (job: RoomJob): boolean => job.state === "done" && !job.held && !!job.result;

const STATE_WORDS: Record<RoomJob["state"], string> = { waiting: "Waiting", working: "Working", needs_you: INPUT_NEEDED_MARK, done: "Done", failed: "Didn't finish", stopped: "Stopped" };

/** `said`: the words beside it say the state too, so it isn't read out twice. */
function Mark({ state, said, words }: { state: RoomJob["state"] | "next" | "left_out" | "unsaid"; said?: boolean; words?: string }) {
	return <span className={`job-mark is-${state}`} {...(said ? { "aria-hidden": true } : { role: "img", "aria-label": words ? words : state === "next" ? "Not yet" : state === "left_out" ? "Left out" : state === "unsaid" ? "Not known" : STATE_WORDS[state] })}>{state === "done" && <CheckIcon size={11} />}</span>;
}

/** Sends what the person does, and keeps the line that says it didn't go through. */
function useJobDo(job: RoomJob) {
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<Error | null>(null);
	const lost = useNoConnection();
	const problem = failed && (failed instanceof JobNotReached && failed.unsent && !lost ? PRESS_AGAIN : failed.message);
	const run = async (what: () => Promise<unknown>): Promise<boolean> => {
		setBusy(true);
		setFailed(null);
		try {
			await what();
			return true;
		} catch (error) {
			setFailed(error as Error);
			return false;
		} finally {
			setBusy(false);
		}
	};
	return { busy, problem, act: (what: JobDo) => run(() => doWithJob(job, what)), answer: (askedAt: number, words: string) => run(() => answerJob({ roomId: job.roomId, jobId: job.id, askedAt }, words)), remove: () => run(() => deleteJob(job)) };
}

/** A box for the person's own words to a job. */
function Reply({ label, placeholder, button, busy, focus = false, draft, onSend }: { label: string; placeholder: string; button: string; busy: boolean; /** It opened at the person's press, to be written in. */ focus?: boolean; /** What was written here before, and where what is written now is kept. */ draft?: { words: string; keep: (words: string) => void }; onSend: (words: string) => Promise<boolean> }) {
	const [words, setWords] = useState(draft?.words ?? "");
	const write = (next: string) => { setWords(next); draft?.keep(next); };
	const send = async (event?: FormEvent) => {
		event?.preventDefault();
		if (words.trim() && !busy && await onSend(words.trim())) write("");
	};
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		void send(event as unknown as FormEvent);
	};
	return (
		<form className="job-reply" onSubmit={(event) => void send(event)}>
			<textarea rows={1} autoFocus={focus} aria-label={label} placeholder={placeholder} value={words} onChange={(event) => write(event.target.value)} onKeyDown={onKeyDown} />
			<FieldMicrophone />
			<button type="submit" className={`rs-btn rs-btn-sm${words.trim() ? " rs-btn-primary" : ""}`} disabled={busy || !words.trim()}>{button}</button>
		</form>
	);
}

/** An answer begun for a job's question, by the job: it outlives its box, which goes when the question is answered on another screen. */
const begun = new Map<string, { askedAt: number; question: string; words: string }>();

/**
 * What went to a job all the same: said under it while it works on, and long enough to be read where it is quick; then it stands
 * among what was said. The job's line may move meanwhile.
 */
const sentAnyway = new Map<string, { words: string; at: number }>();
const SENT_READ_MS = 15_000;

/** What the person was writing when the question was answered elsewhere: how it was answered, and their words, still to send or to let go. */
function Overtaken({ job }: { job: RoomJob }) {
	const { busy, problem, act } = useJobDo(job);
	const [, setGone] = useState(false);
	const mine = begun.get(job.id);
	const sent = sentAnyway.get(job.id);
	if (sent && (jobActive(job) || Date.now() - sent.at < SENT_READ_MS)) return <p className="job-overtaken" role="status">Sent to the job: “{sent.words}”</p>;
	if (!mine?.words.trim() || mine.askedAt === job.question?.askedAt) return null;
	const answer = job.said?.filter((said) => said.question === mine.question && said.at >= mine.askedAt).at(-1)?.words;
	const drop = () => { begun.delete(job.id); setGone(true); };
	return (
		<div className="job-overtaken">
			<p>{answer ? <>“{mine.question}” was answered on another screen: <strong>{answer}</strong>.</> : <>“{mine.question}” is no longer asked.</>} What you wrote wasn't sent.</p>
			<Reply key={mine.askedAt} label="What you wrote" placeholder="Write to the job" button="Send it anyway" busy={busy} draft={{ words: mine.words, keep: (words) => { mine.words = words; } }} onSend={async (words) => { const went = await act({ do: "tell", words }); if (went) { sentAnyway.set(job.id, { words, at: Date.now() }); drop(); } return went; }} />
			<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={drop}>Throw it away</button>
			{problem && <p className="job-problem" role="alert">{problem}</p>}
		</div>
	);
}

/** A page's site, as short as it is known by. */
const siteOf = (address: string): string => { try { return new URL(address).host.replace(/^www\./, ""); } catch { return address; } };
/** What wasn't allowed: a site by its address, a search or a step in the app's own words. */
const sitesInWords = (sites: readonly string[]): string => listOf(sites.map(questionTitle));

/** The answers a job's question offers. */
function Options({ options, busy, onPick, children }: { options: readonly string[]; busy: boolean; onPick: (option: string) => void; /** The way to an answer in own words. */ children?: ReactNode }) {
	const at = useRef<HTMLDivElement>(null);
	const ready = useQuestionPress(at);
	return <div ref={at} className="ask-actions job-options">{options.map((option) => <button key={option} type="button" className="rs-btn rs-btn-sm" aria-disabled={!ready} disabled={busy} onClick={() => { if (ready) onPick(option); }}>{option}</button>)}{children}</div>;
}

/** The questions a job's step asks; any other is asked with its title and a yes for this once. */
const JOB_ASK_KINDS: ReadonlySet<string> = new Set(["site", "connector", "form", "pages", "plan"]);

/** A yes the job needs for one step: the room's own question, its words, facts and answers (ask-panel.tsx), with what a job adds to them: the other pages it waits for, and a step a scheduled task left. No key answers it, so it names none. */
function StepAsk({ job, busy, act }: { job: RoomJob; busy: boolean; act: (what: JobDo) => Promise<boolean> }) {
	const ask = askOfJob(job);
	const form = useFormDraft(ask);
	const at = useRef<HTMLDivElement | null>(null);
	const standsRef = useAskStands("job", at);
	const awake = useQuestionPress(at);
	const [enterOn, setEnterOn] = useState<{ id: string; yes: string } | null>(null);
	const { sharedServer } = useRemoteClientContext();
	const { held } = job;
	const isForm = ask.uiKind === "form";
	const answer = (value: unknown) => () => void act(answerJobCard(job, { value }));
	const mail = useMailEdit(ask, (words) => answer({ words })());
	const plan = usePlanEdit(ask);
	const asked: PanelQuestion = !JOB_ASK_KINDS.has(ask.uiKind) ? { icon: "tool", facts: [], lines: ask.message ? [said(ask.message)] : [], no: null, lasting: null, main: { label: said(SITE_ALLOW_ONCE), run: () => undefined, chord: false } } : panelQuestion(ask, { remote: false, sharedServer, roomAsks: null, runningCommand: null, runReady: false, ofJob: true, busy, onResolve: () => undefined, form, mail, plan });
	const question: PanelQuestion = {
		...asked,
		answerLines: held ? [...(asked.answerLines ?? []), heldFromLine(job), ...(held.newAccount ? [newAccountLine(held.connector)] : [])] : asked.answerLines,
		no: { label: held ? "No, leave it" : ask.uiKind === "pages" ? said(OPEN_PAGES_NO) : said(NOT_NOW), run: () => void leaveJobCard(job, act), off: busy },
		lasting: asked.lasting && ask.uiKind !== "plan" ? { ...asked.lasting, run: answer("room"), off: busy } : asked.lasting,
		// A mail names what its yes does; another step of a task has only its name.
		main: asked.main && { ...asked.main, label: held && !ask.parts ? "Yes, do it now" : asked.main.label, run: answer(ask.uiKind === "plan" ? plan?.start : isForm ? { values: formSent(ask.fields ?? [], form.values) } : ask.stamp ? yesOn(ask.stamp) : "once"), off: busy || !!asked.main.off || !!mail?.draft },
	};
	const pressed = { awake, press: (each: Answer) => () => { if (awake && !each.off) each.run(); } };
	return (
		<div ref={standsRef} className={`job-ask${ask.address?.includes("\n") ? " has-more-pages" : ""}`}>
			<QuestionWords ask={ask} question={question} />
			<AskAnswers question={question} no={pressed} yes={pressed} onEnterOnYes={(yes) => setEnterOn({ id: ask.requestId, yes })} />
			{enterOn?.id === ask.requestId && <p className="ask-more" role="status">{enterOnYesLine(enterOn.yes)}</p>}
		</div>
	);
}

/** Where a step a scheduled task left for the person comes from. */
function heldFromLine(job: RoomJob): string {
	const at = askedAt(job);
	if (job.held?.from) return `${job.held.changed ? "You changed this in the chat." : "You were asked this in the chat and wrote to the room first."} Nothing has been sent.`;
	return `Your scheduled task wrote this ${new Date(at).toDateString() === new Date().toDateString() ? "at" : "on"} ${momentOf(at)} and couldn't do it without you. Nothing has been sent.`;
}

/** What a connector would get, or got: a mail as the letter it is, anything else as it goes. */
function Sent({ sent, parts, changed }: Pick<ApprovalItem, "sent" | "parts" | "changed">) {
	return parts ? <div className="job-letter"><EverydayWho parts={parts} /><EverydayCall parts={parts} changed={changed} /></div> : <dl className="ask-facts"><div className="ask-fact ask-fact-stacked"><dt>{said(CONNECTOR_SENT_LABEL)}</dt><dd><code>{sent}</code></dd></div></dl>;
}

/** The way back to a plan that was put aside. */
const SHOW_PLAN = "Show the plan";

/** Asks again for a step that didn't go, or carries a stopped job on, from its line. */
export function CarryOn({ job }: { job: RoomJob }) {
	const [state, setState] = useState<"rests" | "busy" | "failed">("rests");
	// A step the person said no to asks again and does nothing by itself, as in its room.
	const goOn = job.unstarted ? SHOW_PLAN : job.held ? "Ask me again" : "Carry on";
	return (
		<>
			{state === "failed" && <small className="home-job-failed" role="alert">That didn't go through.</small>}
			<button type="button" className="rs-btn rs-btn-sm" aria-label={`${goOn} “${jobName(job)}”`} disabled={state === "busy"} onClick={() => { setState("busy"); doWithJob(job, { do: "again" }).then(() => setState("rests"), () => setState("failed")); }}>{goOn}</button>
		</>
	);
}

/** A step a scheduled task left for the person, once it is settled: what came of it, and the letter itself. */
function HeldEnded({ job, may, busy, act, onDelete }: { job: RoomJob; may: boolean; busy: boolean; act: (what: JobDo) => Promise<boolean>; onDelete: () => void }) {
	const done = job.state === "done";
	return (
		<>
			<p>{done ? said(job.result ?? "") : job.problem ? said(job.problem) : "You said no, so it wasn't done."}</p>
			<details className="job-how" open={!done && !!job.held!.from}><summary>{done ? "What was sent" : job.held!.from && job.held!.changed ? "What you wrote" : "What it would have sent"}</summary><Sent {...job.held!} /></details>
			{may && !done && (
				<div className="job-actions">
					<button type="button" className="rs-btn rs-btn-sm rs-btn-danger" disabled={busy} onClick={onDelete}>Delete</button>
					<span className="job-gap" />
					<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => void act({ do: "again" })}>Ask me again</button>
				</div>
			)}
		</>
	);
}

/** A job opened: its steps, then what it asks, or what came of it and a way to go on. */
function JobBody({ job, may, inChat, below, onGone }: { job: RoomJob; may: boolean; inChat: boolean; below?: Below; onGone?: () => void }) {
	const [changing, setChanging] = useState(false);
	const standsRef = useAskStands("job");
	const { busy: acts, problem, act, answer: send, remove } = useJobDo(job);
	const { question } = job;
	const sent = useAnswersSent()(job), lost = useNoConnection();
	const busy = acts || sent !== null;
	const done = job.state === "done";
	// Out of the way first: the job goes on before the answer to our own press is back. Kept when it didn't go through.
	const answer = async (words: string) => {
		const mine = begun.get(job.id);
		begun.delete(job.id);
		const went = await send(question!.askedAt, words);
		if (!went && mine) begun.set(job.id, mine);
		return went;
	};
	// What it asked and was answered, and what it was told besides: a change asked of the report shows with the report.
	const answered = job.said?.filter((said) => said.question || (said.before === undefined && !(done && job.result))) ?? [];
	// Over the report, not folded away with the steps: whoever added something looks for it first.
	const added = done && job.result ? job.said?.filter((said) => !said.question && said.before === undefined) ?? [] : [];
	const list = job.steps.length > 0 && (
		<ol className="job-steps">
			{job.steps.map((step, index) => <li key={index} className={`is-${step.state}`}><Mark state={step.state !== "now" ? step.state : job.state === "working" ? "working" : job.state === "needs_you" ? "needs_you" : "next"} /><span>{asWritten(step.text)}{step.state === "left_out" && <em> · left out</em>}</span></li>)}
		</ol>
	);
	// Done beside a step nobody ticked would read as a contradiction, so it is said what the open one means.
	const [unsaid, leftOut] = (["unsaid", "left_out"] as const).map((state) => job.steps.filter((step) => step.state === state).length) as [number, number];
	const stepsSaid = [plural(job.steps.length, "{n} step|{n} steps"), ...(leftOut > 0 ? [`${leftOut} left out`] : []), ...(unsaid > 0 ? [`${unsaid} not confirmed`] : [])].join(", ");
	// How it got to where it is: its steps, what it asked, and what it had to go without.
	const steps = (list || answered.length > 0) && (
		<div className="job-way">
			{list}
			{unsaid > 0 && <p className="job-unsaid">The AI didn't say whether it did the {unsaid === 1 ? "step" : "steps"} without a tick. The report shows what is there.</p>}
			{answered.length > 0 && <dl className="job-answers">{answered.map((each) => <div key={each.at}><dt>{each.question ?? "Also told"}</dt><dd>{asWritten(each.words)}</dd></div>)}</dl>}
		</div>
	);
	// Once it is done, or while it asks, that is the past: it folds to one line, so the report or the question is what is read.
	const asks = Boolean(job.card && may) || question !== undefined;
	const at = job.steps.findIndex((step) => step.state === "now");
	const folded = steps && (
		<details className="job-how">
			<summary>{job.steps.length === 0 ? answered.every((said) => said.question) ? "What it asked" : "What was said" : asks && at >= 0 ? `Step ${at + 1} of ${job.steps.length}: ${asWritten(job.steps[at]!.text)}` : stepsSaid}</summary>
			{steps}
		</details>
	);
	const ownWords = below?.pick && !below.box && <button type="button" className={`rs-btn rs-btn-sm${question?.options ? " rs-btn-quiet" : ""}`} disabled={busy} onClick={below.pick}>{question?.options ? "Something else…" : "Write your answer"}</button>;
	const drop = () => void remove().then((gone) => { if (gone) onGone?.(); });
	if (job.held && !jobActive(job)) return <div className="job-body"><HeldEnded job={job} may={may} busy={busy} act={act} onDelete={drop} />{problem && <p className="job-problem" role="alert">{problem}</p>}</div>;
	const change = <Reply label="Ask for a change" placeholder="Ask for a change, or for more" button="Send" busy={busy} focus={inChat} onSend={async (words) => {
		const went = await act({ do: "tell", words });
		if (went) setChanging(false);
		return went;
	}} />;
	return (
		<div className="job-body">
			{job.state === "working" && !job.result && <p className="job-added">{BACKGROUND_WORDS}</p>}
			{/* Read what came of it first; how it got there folds away. */}
			{job.refused && (
				<div className="job-refused">
					<p>You didn't allow {sitesInWords(job.refused)}, so it went on without.</p>
					{may && !jobActive(job) && job.refusedSites && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={() => void act({ do: "open", sites: job.refusedSites! })}>Open {job.refusedSites.length === 1 ? "it" : "them"} after all</button>}
				</div>
			)}
			{job.opensPages && <div className="job-refused"><p>{said(OPENS_PAGES_LINE)}</p>{may && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={() => void act({ do: "ask-for-pages" })}>{said(OPEN_PAGES_NO)}</button>}</div>}
			{job.robotPages && !jobActive(job) && (
				<div className="job-refused">
					<p>{job.robotPages.length === 1 ? "This page checks for robots" : "These pages check for robots"}, so only you can open {job.robotPages.length === 1 ? "it" : "them"}: {job.robotPages.map((page, index) => <Fragment key={page}>{index > 0 && ", "}<a href={page} target="_blank" rel="noopener noreferrer" title={page}>{siteOf(page)}</a></Fragment>)}</p>
				</div>
			)}
			{job.wentOn && <p className="job-added">{`Went on by itself ${new Date(job.wentOn.at).toDateString() === new Date().toDateString() ? "at" : "on"} ${momentOf(job.wentOn.at)}, after ${job.wentOn.why === "slept" ? "this computer slept" : "exxperts was closed"}.`}</p>}
			{done && job.limitReached && (
				<div className="job-refused">
					<p>{said(limitReachedLine(job.limitReached))}</p>
					{may && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={() => void act({ do: "more" })}>Go on, up to {said(limitWords(job.limitReached))} more</button>}
				</div>
			)}
			{added.length > 0 && <p className="job-added">You added: {added.map((each, index) => <Fragment key={each.at}>{index > 0 && ", "}<q>{asWritten(each.words)}</q></Fragment>)}</p>}
			<JobMade job={job} inRoom={inChat} />
			{done && <JobNotDone job={job} />}
			{done && may && !changing && <JobFileLeft job={job} inChat={inChat} />}
			{done && job.result && (
				<JobReport job={job}>{may && inChat && !changing && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => setChanging(true)}>Ask for a change</button>}</JobReport>
			)}
			{done && may && (!inChat || changing) && change}
			{done || asks ? folded : steps}
			{!jobActive(job) && <JobSearches job={job} />}
			{job.state === "needs_you" && job.card && may ? below ? job.held && <p className="job-why">{heldFromLine(job)}</p> : <StepAsk key={job.card.id} job={job} busy={busy} act={act} /> : job.state === "needs_you" && question && (
				<div ref={standsRef} className="job-ask">
					<p className="ask-title">{question.text}</p>
					{question.why && <p className="ask-line">{question.why}</p>}
					{sent !== null && lost && <p className="ask-line" role="status">Your answer “{sent}” waits for the connection.</p>}
					{may && question.options && <Options key={question.askedAt} options={question.options} busy={busy} onPick={(option) => void answer(option)}>{ownWords}</Options>}
					{may && !question.options && ownWords && <div className="job-options">{ownWords}</div>}
					{may && below && !(sent !== null && lost) && (below.box || !below.pick) && <p className="job-below">{below.box ? "Write your answer in the box below." : "Answer the question below first to write your own answer."}</p>}
					{may && !below && <Reply key={`own ${question.askedAt}`} label="Your answer" placeholder={question.options ? "Or write your own answer" : "Write your answer"} button="Answer" busy={busy} onSend={answer} draft={{ words: begun.get(job.id)?.askedAt === question.askedAt ? begun.get(job.id)!.words : "", keep: (words) => { if (words) begun.set(job.id, { askedAt: question.askedAt, question: question.text, words }); else begun.delete(job.id); } }} />}
				</div>
			)}
			{job.state === "failed" && <p className="job-why"><SettingsWords words={said(job.problem ?? "")} /></p>}
			{job.result && !done && <JobReport job={job} />}
			{may && !jobActive(job) && (
				<>
					{!done && (
						<div className="job-actions">
							<button type="button" className="rs-btn rs-btn-sm rs-btn-danger" disabled={busy} onClick={drop}>Delete</button>
							<span className="job-gap" />
							<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={() => void act({ do: "again" })}>{job.unstarted ? SHOW_PLAN : job.state === "failed" ? "Try again" : "Carry on"}</button>
						</div>
					)}
				</>
			)}
			{problem && <p className="job-problem" role="alert">{problem}</p>}
		</div>
	);
}

/** How far it is: the step it is on, and of how many. */
function Steps({ job }: { job: RoomJob }) {
	if (!jobActive(job) || job.steps.length === 0) return null;
	const done = job.steps.filter((step) => step.state === "done").length, words = job.steps.length === 1 ? `${done} of 1 step done` : `${done} of ${job.steps.length} steps done`;
	return <span className="job-bars" role="img" aria-label={words} title={words}>{t("{count} of {all}", { count: Math.min(done + 1, job.steps.length), all: job.steps.length })}</span>;
}

/** What a job is, for whoever meets one for the first time. */
const BACKGROUND_WORDS = "The room works on this by itself, beside the chat, with the same AI. You can go on chatting.";

const LIGHTS: Partial<Record<RoomJob["state"], RoomDoorLight>> = { working: "answering", needs_you: "input-needed", done: "answer-ready" };

const momentOf = (at: number): string => `${new Date(at).toDateString() === new Date().toDateString() ? "" : `${dayInWords(at, "en-GB", { day: "numeric", month: "short" })}, `}${clockTime(at)}`;

/** Brings an opened row into view: whole where it fits, else from its top. */
function showOpened(row: HTMLElement): void {
	let scroller = row.parentElement;
	while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
	const fits = row.offsetHeight < (scroller?.clientHeight ?? window.innerHeight) - 32;
	row.scrollIntoView?.({ block: fits ? "nearest" : "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
/** Under the room's jobs stand the card for a yes (job-ask-panel.tsx) and the message box, the one box there is: `box` says that it takes this job's answer now, `pick` turns it to this job, and with neither another question is first. */
interface Below { box: boolean; pick?: () => void }

/** One job: its line, and what it opens to. `side`: what the place it stands in adds at the end. */
export function JobRow({ job, room, may, open, onToggle, side, below, inChat = false }: { /** It stands in the chat, which has a message box of its own. */ inChat?: boolean; /** What right under the row takes its answer, where something does. */ below?: Below; job: RoomJob; /** The room's name, where more rooms than one show. */ room?: string; may: boolean; open: boolean; onToggle: () => void; side?: ReactNode }) {
	const { busy, problem, act } = useJobDo(job);
	const taken = takenNow(job);
	// Answered here already: the answer only waits for the connection.
	const sentAway = useAnswersWaiting().has(job.id);
	const opens = !job.scheduled && (job.state !== "waiting" || job.steps.length > 0);
	const { endedAt } = job;
	// Another with its name in the same room: when each began, and what the person wrote, tell them apart.
	const others = useRoomJobs()?.jobs.filter((other) => other.id !== job.id && other.roomId === job.roomId) ?? [];
	const twin = others.some((other) => jobName(other) === jobName(job));
	const heldTwin = !!job.held && others.some((other) => other.held && toWhom(other.held) === toWhom(job.held!));
	const row = useRef<HTMLLIElement>(null);
	const pressed = useRef(false);
	const toggle = () => {
		pressed.current = !open && !jobActive(job);
		onToggle();
	};
	// Folded in its own room, a question shows the way to its answers in Stop's place: Stop is there once it is open. In a
	// list the way leads to the room (leads, below).
	const answers = may && opens && !open && !below && room === undefined && job.state === "needs_you" && !sentAway;
	const toAnswer = () => {
		toggle();
		// The button goes with the press: the keys stay on this job.
		row.current?.querySelector<HTMLElement>(".job-name")?.focus();
	};
	// A step a task left keeps saying what it is: more than one of them may wait under the same card.
	const saysState = (open && job.state !== "working" && !(below && job.held)) || (below !== undefined && job.card != null && !job.held);
	// Beside other rooms' jobs, one that asks leads with its question, and its answer is given in its room, under all that
	// was said there: from a list the press only goes to it.
	const leads = room !== undefined && job.state === "needs_you" && !open && !sentAway;
	const unchanged = leftAsItWas(job), left = fileLeftWords(job);
	const unseen = useConnectionSaid() && job.state === "working";
	const mark = <Mark state={unseen ? "unsaid" : left ? "needs_you" : unchanged ? "stopped" : sentAway ? "waiting" : job.state} said={saysState} {...(left ?? unchanged ? { words: left ?? UNCHANGED } : {})} />;
	const second = (
		<div className="job-second">
			{room !== undefined && mark}
			{room === undefined && !job.held && !job.scheduled && !job.unstarted && <span className="job-kind" title={BACKGROUND_WORDS}>Background job</span>}
			<span className="job-now">{below && job.card && !job.held ? INPUT_NEEDED_MARK : sentAway ? ANSWER_WAITS : saysState ? left ?? (unchanged ? UNCHANGED : job.state === "stopped" ? stoppedWords(job) : STATE_WORDS[job.state]) : unseen ? CANT_SEE_WORK : lineOf(job)}</span>
		</div>
	);
	// A press shows its result: what came of the job opens downwards, under the message box, so its top comes up to be read.
	useLayoutEffect(() => {
		if (!open || !pressed.current || !row.current) return;
		pressed.current = false;
		showOpened(row.current);
	}, [open]);
	return (
		<li ref={row} className={`job-row is-${sentAway ? "waiting" : job.state}${leads ? " leads" : ""}`} data-open={open || undefined}>
			<div className="job-line">
				{room !== undefined ? <RoomDoor id={job.roomId} name={room} size={28} light={(job.state === "done" && job.seen) || sentAway || unseen ? null : LIGHTS[job.state] ?? null} /> : mark}
				<div className="job-text">
					{leads && second}
					<div className="job-title">
						<button type="button" className="job-name" aria-expanded={opens ? open : undefined} disabled={!opens} onClick={toggle}>{jobName(job)}</button>
						{room && <span className="job-room">{room}</span>}
					</div>
					{!leads && second}
					{/* Open, a change to a report says so over the report itself. */}
					{taken && !(open && job.result) && <div className="job-apart">You added <q>{taken}</q></div>}
					{heldTwin && <div className="job-apart">{t("Written {when}", { when: momentOf(job.createdAt) })}{beginsWith(job.held!) && <>, <q>{beginsWith(job.held!)}</q></>}</div>}
					{twin && !job.held && <div className="job-apart">{job.unstarted ? t("Planned {when}", { when: momentOf(job.createdAt) }) : t("Started {when}", { when: momentOf(job.createdAt) })}{job.asked && <>, <q>{job.asked}</q></>}</div>}
				</div>
				<Steps job={job} />
				{endedAt !== undefined && <time className="job-ended" dateTime={new Date(endedAt).toISOString()}>{agoOf(endedAt)}</time>}
				<span className="job-side">
					{answers && <button type="button" className="rs-btn rs-btn-sm" aria-label={`Answer “${jobName(job)}”`} onClick={toAnswer}>Answer</button>}
					{may && jobActive(job) && !job.held && !answers && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" aria-label={`Stop “${jobName(job)}”`} disabled={busy} onClick={() => void act({ do: "stop" })}>Stop</button>}
					{leads && <a className="rs-btn rs-btn-sm" role="link" aria-label={may ? `Answer “${jobName(job)}”` : `Open ${room}`} href={appRouteHash({ screen: "room", agentId: job.roomId })}>{may ? "Answer" : "Open"}</a>}
					{hasReport(job) && !open && <button type="button" className="rs-btn rs-btn-sm job-open" data-opens-report={job.id} aria-label={`Open the report “${jobName(job)}”`} onClick={() => openReport(job)}>Open</button>}
					{side}
				</span>
			</div>
			{problem && <p className="job-problem" role="alert">{problem}</p>}
			{may && <Overtaken job={job} />}
			{open && opens && <JobBody job={job} may={may} inChat={inChat} below={below} />}
		</li>
	);
}

/** Which jobs are open. With `openAsks` the one whose question has waited longest opens by itself, once for each; the next opens when it is answered. A step it only needs a yes for has a card of its own under the jobs, whole without the rest. */
export function useOpenJobs(jobs: readonly RoomJob[], openAsks: boolean) {
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	const asked = useRef(new Set<string>());
	const waits = openAsks ? jobs.filter((job) => job.question || job.held).filter((job) => job.state === "needs_you").sort((a, b) => askedAt(a) - askedAt(b))[0] : undefined;
	const asks = waits ? `${waits.id} ${waits.card?.id ?? waits.question?.askedAt}` : "";
	useEffect(() => {
		if (!asks || asked.current.has(asks)) return;
		asked.current.add(asks);
		setOpen((now) => new Set([...now, asks.split(" ")[0]!]));
	}, [asks]);
	return { open, toggle: (id: string) => setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; }) };
}

const askedAt = (job: RoomJob): number => Number(job.card?.askedAt ?? job.question?.askedAt ?? 0);

/** A report has no other way out: a job that failed or was stopped has its Delete where it is opened. */
export function DeleteReport({ job }: { job: RoomJob }) {
	return <RoomMenu label="More" items={[{ label: "Delete report", icon: <TrashIcon />, danger: true, onPick: () => void deleteJob(job).catch(() => {}) }]} />;
}

/** A job that ended is news until it is read. */
export const isNews = (job: RoomJob): boolean => jobActive(job) || !job.seen;
const RANK: Record<RoomJob["state"], number> = { needs_you: 0, working: 1, waiting: 2, failed: 3, done: 3, stopped: 3 };
const byNeed = (a: RoomJob, b: RoomJob): number => RANK[a.state] - RANK[b.state] || (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt);

/** How many jobs that ended stand in a chat nobody wrote in yet. */
const ENDED_IN_NEW_CHAT = 3;

/** The room's jobs right above the message box: what works and what asks. One that ended stands in the chat (job-in-chat.tsx), and here only while the chat has no place for it, as before its first message. */
export function RoomJobsDock({ roomId, roomName, roomAsks, queued, onCall = false, empty = false }: { /** Nothing was said in this chat yet, so it has no place for a job that ended. */ empty?: boolean; roomId: string; /** The person talks with the room. */ onCall?: boolean; roomName: string; /** The room's own answer asks something right here: a job's question waits for its place. */ roomAsks: boolean; /** A message waits to be sent. */ queued: boolean }) {
	const readOnly = useRoomReadOnly();
	const all = useRoomJobs()?.jobs.filter((job) => job.roomId === roomId && !job.scheduled) ?? [];
	const { open: own, toggle: toggleOwn } = useOpenJobs(all, true);
	// Beside the room's own question a waiting one folds to its line, or the two together push the buttons off the screen. A press still opens it.
	// So does one on a phone while the person writes to the room, or the chat they write in is out of sight.
	const chosen = useChosenQuestion();
	const boxEmpty = useComposerEmpty();
	const phone = usePhoneWidth();
	const writes = phone && !boxEmpty && !chosen;
	const aside = roomAsks || writes;
	const [beside, setBeside] = useState<ReadonlySet<string>>(new Set());
	useEffect(() => { if (!aside) setBeside((now) => (now.size > 0 ? new Set() : now)); }, [aside]);
	const folds = new Set(aside ? all.filter((job) => job.state === "needs_you" && !beside.has(job.id)).map((job) => job.id) : []);
	const open = new Set([...own, ...beside].filter((id) => !folds.has(id)));
	const toggle = (id: string) => {
		if (aside && all.some((job) => job.id === id && job.state === "needs_you")) setBeside((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
		else toggleOwn(id);
	};
	// One read here stays until it is closed.
	const [reading, setReading] = useState<ReadonlySet<string>>(new Set());
	useRoomOfJobs(roomId);
	useTalking(onCall);
	const placed = usePlacedJobs();
	// A chat just begun shows the newest few of those that ended before it. An older one is found by the search.
	const before = new Set(empty && !onCall ? all.filter((job) => !jobActive(job)).sort(byNeed).slice(0, ENDED_IN_NEW_CHAT).map((job) => job.id) : []);
	const jobs = all.filter((job) => jobActive(job) || (!placed.has(job.id) && (isNews(job) || reading.has(job.id) || before.has(job.id)))).sort(byNeed);
	const asking = jobs.filter((job) => job.card && !readOnly && !roomAsks).sort((a, b) => askedAt(a) - askedAt(b));
	// The box takes one question at a time: the one the person turned it to, else the one that has waited longest.
	const [picked, setPicked] = useState<string | null>(null);
	const free = asking.length === 0 && !roomAsks && !readOnly;
	// One whose answer waits for the connection has it: what is written next is the room's.
	const answerSent = useAnswersSent();
	const questions = jobs.filter((job) => job.question && !job.card && (open.has(job.id) || (writes && own.has(job.id))) && answerSent(job) === null).sort((a, b) => askedAt(a) - askedAt(b));
	const standing = free ? questions.find((job) => job.id === picked) ?? questions[0] : undefined;
	useLayoutEffect(() => { setStandingQuestion(standing ? questionOf(standing) : null); });
	useLayoutEffect(() => () => setStandingQuestion(null), []);
	const pointer = <ReportPointer jobs={all} />;
	const working = jobs.filter((job) => job.state === "working");
	// A plan's card is all there is of its job: a line of its own over it would say the name twice.
	const rows = jobs.filter((job) => !(job.card?.kind === "plan" && asking.includes(job)));
	if (jobs.length === 0) return pointer;
	const close = (job: RoomJob) => {
		setReading((now) => new Set([...now].filter((id) => id !== job.id)));
		if (open.has(job.id)) toggle(job.id);
		if (!job.seen) void doWithJob(job, { do: "seen" }).catch(() => {});
	};
	const press = (job: RoomJob) => {
		if (!jobActive(job) && !open.has(job.id)) {
			setReading((now) => new Set([...now, job.id]));
			if (!job.seen && !readOnly) void doWithJob(job, { do: "seen" }).catch(() => {});
		}
		toggle(job.id);
	};
	return (
		<>
		{pointer}
		{rows.length > 0 && <section className="jobs-dock" aria-label="Jobs">
			<ul>
				{rows.map((job) => (
					<JobRow key={job.id} job={job} may={!readOnly} open={open.has(job.id)} onToggle={() => press(job)} below={asking.includes(job) || job.question ? { box: chosen !== null && chosen.jobId === job.id && chosen.askedAt === job.question?.askedAt, ...(free && job.question ? { pick: () => { setPicked(job.id); answerInBox(questionOf(job)!); composerTextarea()?.focus(); } } : {}) } : undefined}
						side={!jobActive(job) && !readOnly && !(empty && job.seen && !open.has(job.id)) && <button type="button" className="rs-btn rs-btn-sm rs-btn-icon" aria-label={`Close “${jobName(job)}”`} title="Close" onClick={() => close(job)}><CloseIcon size={13} /></button>} />
				))}
			</ul>
			{working.length > 0 && <AwakeLine brief={!working.some((job) => open.has(job.id))} />}
		</section>}
		{asking.length > 0 && <JobAskPanel jobs={asking} roomName={roomName} queued={queued} />}
		</>
	);
}

/** A step a scheduled task left for the person, and not one the room wrote in its chat. */
const ofTask = (job: RoomJob): boolean => !!job.held && !job.held.from;
/** What waits for the person's yes, or couldn't go after it: to try again or to let it go. */
export const taskStepsWaiting = (jobs: readonly RoomJob[]): RoomJob[] => jobs.filter((job) => ofTask(job) && (jobActive(job) || job.state === "failed")).sort(byNeed);
/** A no stands here for a week, with its way to be asked again. In its room it stays. */
const NOT_DONE_STAYS_MS = 7 * 86_400_000;
export const taskStepsRefused = (jobs: readonly RoomJob[]): RoomJob[] => jobs.filter((job) => ofTask(job) && job.state === "stopped" && Date.now() - (job.endedAt ?? job.createdAt) < NOT_DONE_STAYS_MS).sort(byNeed);

/** On Scheduled: the steps the scheduled tasks left for the person. A job from a chat has no time, so it is in its room and on All rooms only. */
export function TaskSteps({ title, asks = false, jobs, may, onOpenRoom }: { title: string; asks?: boolean; jobs: readonly RoomJob[]; may: (roomId: string) => boolean; onOpenRoom: (roomId: string) => void }) {
	const names = useRoomJobs()?.roomNames;
	const { open, toggle } = useOpenJobs(jobs, false);
	if (jobs.length === 0) return null;
	const press = (job: RoomJob) => {
		if (!jobActive(job) && !job.seen && !open.has(job.id) && may(job.roomId)) void doWithJob(job, { do: "seen" }).catch(() => {});
		toggle(job.id);
	};
	return (
		<section className={`task-steps${asks ? " is-asking" : ""}`} aria-label={title}>
			<h2>{title}</h2>
			<ul>
				{jobs.map((job) => (
					<JobRow key={job.id} job={job} room={names?.get(job.roomId)} may={may(job.roomId)} open={open.has(job.id)} onToggle={() => press(job)}
						side={<RoomMenu label="More" items={[{ label: "Open room", icon: <ChatIcon />, onPick: () => onOpenRoom(job.roomId) }, ...(may(job.roomId) && !jobActive(job) ? [{ label: "Delete", icon: <TrashIcon />, danger: true, onPick: () => void deleteJob(job).catch(() => {}) }] : [])]} />} />
				))}
			</ul>
		</section>
	);
}
