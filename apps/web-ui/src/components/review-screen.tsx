/**
 * The Review screens a person reads: a first read of what the notes need with
 * the depth to tidy at, the working screen while the tidy runs, the card that
 * shows every change before it is saved, and the saved screen with Undo. The
 * engine's vocabulary (areas, operations, tokens, passes) never reaches these
 * screens: the copy speaks of topics, notes, the archive, and how full memory
 * is.
 */
import { MemoryWaysOnButtons, modelWaitLine, retryCanHelp, useMemoryWaysOn } from "./model-notice";
import { ABSORB_CHOOSE_MODEL_LABEL, ABSORB_TRY_AGAIN_LABEL, HELD_DELETED_SIDE, HELD_KEEP_YOURS_LABEL, HELD_DONE_KICKER, heldDoneHeadline, HELD_KEPT_YOURS_SENTENCE, heldOnlyHeadline, HELD_ONLY_KICKER, heldOnlySentence, heldWaitingSentence, HELD_YOURS_LABEL, heldChangeLine, heldRunSideLabel, heldRunTakesOutSide, HELD_TAKEN_OUT_LABEL, heldTogetherLine, heldUsedRunSentence, heldUseRunLabel, plainFirstReadLine, reviewRunPausedSentence, type HeldRunName } from "../memory-v2-copy";
import { answerHeldChange } from "../memory-entries-api";
import { modelDisplayName } from "../model-names";
import { useState } from "react";
import type { ArchivedEntryCard, ArchiveRow, HeldChange, PersistentAgentId, ReviewAssessmentFields, ReviewAvailability, ReviewDepth, ReviewRun } from "../types";
import { MarkdownRenderer } from "./Markdown";
import { undoLeftLines, undoneSavedSentence, type MemoryUndoLeftNote } from "../memory-surface-copy";
import { ArchiveSection, NoteEditor, type NoteEdit } from "./absorb-run-screen";
import {
	archivedDuplicateReason,
	archiveReasonLabel,
	automaticApplyNeedsReviewSentence,
	entryFirstLine,
	reviewedNote,
	LIMIT_LOWERED_ON_UNDO_SENTENCE,
	LIMIT_RAISED_ON_SAVE_SENTENCE,
	OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE,
	memoryFullPercent,
	REVIEW_DEPTH_ORDER,
	REVIEW_DEPTH_ROWS,
	reviewBudgetSaveSentence,
	reviewCardHeadline,
	reviewCardSentence,
	reviewChangeCounts,
	reviewChangeKindLabel,
	reviewDepthSentence,
	rememberedMeanwhileSentence,
	reviewRunFullPercent,
	reviewRunGuidanceSummary,
	reviewRunProgressLine,
	reviewSavedArchiveSentence,
	reviewSavedHeadline,
	reviewSavedSentence,
	reviewTopicFoldedLine,
	reviewTopicGroupSummary,
	reviewTopicName,
	topicLabel,
	reviewRunNothingToSave,
	REVIEW_STOPPED_REPEATING_SENTENCE,
	reviewRunTopicsLeft,
	type ReviewChange,
	type ReviewChangeCounts,
} from "../memory-v2-copy";
import { listOf, plural, said, t } from "../words";

function Bullets({ items }: { items: string[] }) {
	if (items.length === 0) return <p>None</p>;
	return <ul className="absorb-bullet-list">{items.map((item, index) => <li key={`${index}-${item}`}><MarkdownRenderer>{item}</MarkdownRenderer></li>)}</ul>;
}

function ReadSection({ title, items, wide }: { title: string; items: string[]; wide: boolean }) {
	return (
		<section className={`absorb-assessment-section${wide ? " wide" : ""}`}>
			<h3>{title}</h3>
			<Bullets items={items.map(plainFirstReadLine)} />
		</section>
	);
}

/**
 * The first read: what could be shorter, what looks stale, what says the same
 * twice, which topics look like one, and what the room cannot decide alone.
 * The two machine-found lists are absent on an older server, and absent reads
 * as empty. The notes the app found disagreeing join the model's own stale
 * or contradicting ones, after them, so one section says it.
 */
export function ReviewFirstReadSections({ fields, compact = false, missing = false }: { fields: ReviewAssessmentFields; compact?: boolean; missing?: boolean }) {
	const saysTheSameTwice = (fields.saysTheSameTwice ?? []).map(said);
	const disagree = (fields.disagree ?? []).map(said);
	const topicsThatLookTheSame = (fields.topicsThatLookTheSame ?? []).map(said);
	const waitInUnsorted = (fields.waitInUnsorted ?? []).map(said);
	const stale = [...fields.staleOrContradicts, ...disagree];
	// A missing first read read nothing, so an empty heading of the model's would say "None" for a read that never happened.
	return (
		<>
			{!(missing && fields.couldBeShorter.length === 0) && <ReadSection title="Could be shorter" items={fields.couldBeShorter} wide={!compact} />}
			{!(missing && stale.length === 0) && <ReadSection title="Looks stale or contradicts itself" items={stale} wide={!compact} />}
			{saysTheSameTwice.length > 0 && <ReadSection title="Says the same twice" items={saysTheSameTwice} wide={!compact} />}
			{topicsThatLookTheSame.length > 0 && <ReadSection title="Topics that look the same" items={topicsThatLookTheSame} wide={!compact} />}
			{waitInUnsorted.length > 0 && <ReadSection title="Not sorted into topics yet" items={waitInUnsorted} wide={!compact} />}
			{fields.needsYourCall.length > 0 && <ReadSection title="Needs your call" items={fields.needsYourCall} wide={!compact} />}
		</>
	);
}

/** How much to tidy: two rows in the chooser's shape, one of them the room's own recommendation. */
export function ReviewDepthPicker({ availability, staleFlagged, lookAlike = false, disagreeing = 0, firstReadMissing = false, chosen, onChoose }: { availability: ReviewAvailability; staleFlagged: boolean; lookAlike?: boolean; disagreeing?: number; firstReadMissing?: boolean; chosen: ReviewDepth; onChoose: (depth: ReviewDepth) => void }) {
	const sentence = reviewDepthSentence({
		overBudget: availability.overBudget,
		staleFlagged,
		lookAlike,
		disagreeing,
		firstReadMissing,
		budgetTokens: availability.budgetTokens,
		reviewTargetTokens: availability.reviewTargetTokens,
	});
	return (
		<section className="absorb-assessment-section wide review-depth-section">
			<h3>How much to tidy</h3>
			<p>{sentence}</p>
			<div role="radiogroup" aria-label="How much to tidy" className="maintain-actions review-depth-picker">
				{REVIEW_DEPTH_ORDER.map((depth) => {
					const row = REVIEW_DEPTH_ROWS[depth];
					const recommended = depth === availability.recommendedDepth;
					const selected = depth === chosen;
					return (
						<button key={depth} type="button" role="radio" aria-checked={selected} className={`maintain-action review-depth-option${recommended ? " recommended" : ""}${selected ? " selected" : ""}`} onClick={() => onChoose(depth)}>
							<span className="maintain-action-body">
								<span className="maintain-action-head">
									<span className="maintain-action-title">{row.title}</span>
									{recommended && <span className="maintain-action-tag">Recommended</span>}
								</span>
								<span className="maintain-action-text">{row.text}</span>
							</span>
							<span className="maintain-action-go review-depth-check" aria-hidden="true">{selected ? "✓" : ""}</span>
						</button>
					);
				})}
			</div>
		</section>
	);
}

/** While the tidy works: the one progress line, the topics it is walking, and one way out. */
export function ReviewRunProgressScreen({ run, onCancel }: { run: ReviewRun; onCancel: () => void }) {
	const touched = new Set(run.changes.map((change) => change.topic));
	return (
		<div className="checkpoint-generating-state absorb-loading-state absorb-run-progress review-run-progress">
			<h2>{reviewRunProgressLine(run)}</h2>
			<span className="spinner spinner-lg" />
			{run.wait && <p className="checkpoint-read-note" role="status">{modelWaitLine(run.wait)}</p>}
			<p>The notes are tidied topic by topic. Every note keeps its date and anything you pinned. Nothing is saved until you approve.</p>
			{run.topics.length > 0 && (
				<ul className="absorb-run-sessions review-run-topics">
					{run.topics.map((topic) => (
						<li className={`absorb-run-session ${touched.has(topic) ? "folded" : "pending"}`} key={topic}>
							<div className="absorb-run-session-head"><strong>{topicLabel(topic)}</strong></div>
							<span className="absorb-run-session-state">{touched.has(topic) ? "Tidied" : "Waiting"}</span>
						</li>
					))}
				</ul>
			)}
			<div className="checkpoint-preview-actions">
				<button className="rs-btn" onClick={onCancel} title="Stop this tidy and return to the first read. Nothing is saved.">Cancel</button>
			</div>
		</div>
	);
}

/** The reason an archived note carries, in the person's words. */
function archiveReasonWord(why: string | undefined): string {
	if (!why) return "no longer needed";
	return archiveReasonLabel(why as ArchivedEntryCard["why"]);
}

function ChangeRow({ change, busy, onEditEntry }: { change: ReviewChange; busy: boolean; onEditEntry?: NoteEdit }) {
	const [editing, setEditing] = useState(false);
	const [saving, setSaving] = useState(false);
	const [editError, setEditError] = useState<string | null>(null);
	const label = reviewChangeKindLabel(change.kind);
	const editable = Boolean(onEditEntry) && (change.kind === "shortened" || change.kind === "merged");
	async function save(text: string): Promise<void> {
		if (!onEditEntry) return;
		setSaving(true);
		setEditError(null);
		try {
			// A lost answer says so under the note while the page finds out; a refusal stays there, the editor open.
			await onEditEntry(change.id, text, setEditError);
			setEditing(false);
			setEditError(null);
		} catch (e) {
			setEditError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}
	if (change.kind === "shortened" || change.kind === "merged") {
		return (
			<div className={`absorb-run-change review-change review-change-${change.kind}`}>
				<div className="absorb-run-change-diff">
					<div className="absorb-run-change-side">
						<span className="absorb-run-change-side-label">Before</span>
						<MarkdownRenderer>{reviewedNote(change.before, "Not recorded.")}</MarkdownRenderer>
					</div>
					<div className="absorb-run-change-side">
						<span className="absorb-run-change-side-label">After</span>
						{editing
							? <NoteEditor text={change.after ?? ""} busy={saving} onSave={(text) => void save(text)} onCancel={() => { setEditing(false); setEditError(null); }} />
							: <MarkdownRenderer>{reviewedNote(change.after, "Not recorded.")}</MarkdownRenderer>}
						{editable && !editing && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet absorb-run-change-edit" disabled={busy} onClick={() => setEditing(true)}>Edit</button>}
						{editError && <p className="checkpoint-proposal-error" role="alert">{editError}</p>}
					</div>
				</div>
				{change.kind === "merged" && (change.mergedFrom?.length ?? 0) > 1 && (
					<p className="review-change-note">{change.mergedFrom!.length} notes became this one.</p>
				)}
				{change.kind === "merged" && change.reason && (
					<p className="review-change-note review-change-reason-line">{said(change.reason)}</p>
				)}
			</div>
		);
	}
	if (change.kind === "archived" || change.kind === "closed") {
		return (
			<div className={`absorb-run-change review-change review-change-${change.kind}`}>
				<span className="absorb-run-change-label">{label}</span>
				<span className="review-change-reason">{change.duplicateOf ? archivedDuplicateReason(change.duplicateOf.topic) : archiveReasonWord(change.why)}</span>
				<div className="absorb-run-change-text review-change-leaving"><MarkdownRenderer>{reviewedNote(change.before, "Not recorded.")}</MarkdownRenderer></div>
			</div>
		);
	}
	if (change.kind === "moved") {
		return (
			<div className="absorb-run-change compact review-change review-change-moved">
				<span className="absorb-run-change-label">{label}</span>
				<span className="absorb-run-change-line">{t("moved from {from} to {to}", { from: change.before ? topicLabel(change.before) : t("its topic"), to: change.after ? topicLabel(change.after) : t("another topic") })}</span>
			</div>
		);
	}
	if (change.kind === "topic_folded") {
		return (
			<div className="absorb-run-change compact review-change review-change-topic-folded">
				<span className="absorb-run-change-label">{label}</span>
				<span className="absorb-run-change-line">{reviewTopicFoldedLine(change)}</span>
			</div>
		);
	}
	return (
		<div className="absorb-run-change compact review-change review-change-pinned">
			<span className="absorb-run-change-label">{label}</span>
			<span className="absorb-run-change-line">{entryFirstLine(change.after || change.before || "")}</span>
		</div>
	);
}

/** The changes of one topic, closed until the person opens it. */
function TopicChangeGroup({ topic, changes, busy, onEditEntry }: { topic: string; changes: ReviewChange[]; busy: boolean; onEditEntry?: NoteEdit }) {
	return (
		<details className="absorb-run-change-group absorb-run-conversation review-topic-group">
			<summary>
				<span className="absorb-run-session-head"><strong>{topicLabel(topic)}</strong></span>
				<span className="absorb-run-session-state">{reviewTopicGroupSummary(topic, changes).slice(topicLabel(topic).length + 3)}</span>
			</summary>
			<div className="absorb-run-conversation-body">
				{changes.map((change, index) => <ChangeRow key={`${change.id}-${index}`} change={change} busy={busy} onEditEntry={onEditEntry} />)}
			</div>
		</details>
	);
}

/** Section first, then topic in the order the changes arrive, so the card reads like the memory does. */
function groupChangesByTopic(changes: ReviewChange[]): { key: string; topic: string; changes: ReviewChange[] }[] {
	const groups = new Map<string, { key: string; topic: string; changes: ReviewChange[] }>();
	for (const change of changes) {
		const key = `${change.section} ${change.topic}`;
		let group = groups.get(key);
		if (!group) {
			group = { key, topic: reviewTopicName(change), changes: [] };
			groups.set(key, group);
		}
		group.changes.push(change);
	}
	return [...groups.values()];
}

function GuidanceBlock({ title, items }: { title: string; items: string[] }) {
	if (items.length === 0) return null;
	return (
		<div className="absorb-run-guidance-block">
			<strong>{title}</strong>
			<ul>{items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
		</div>
	);
}

/**
 * The card: every change this tidy makes, what would leave for the archive, and
 * where that leaves the limit. Save is the only thing on this screen that writes.
 */
export function ReviewCard({ run, roomName, keepIds, busy, error, fastPathBlockedReasons, onToggleKeep, onToggleKeepTopic, onRaiseBudget, onEditEntry, onCancel, onBack, backLabel, onSave, onClose, onTryAgain, onChooseModel, onSignIn }: {
	run: ReviewRun;
	roomName: string;
	/** The keep set as the person left it: the card answers a toggle before the server does. */
	keepIds: string[];
	busy: boolean;
	error: string | null;
	fastPathBlockedReasons?: string[];
	onToggleKeep: (entryIds: string[], next: boolean) => void;
	onToggleKeepTopic: (section: ArchiveRow["section"], topic: string, next: boolean) => void;
	onRaiseBudget: (budgetTokens: number) => void;
	/** The person's words for a note this tidy rewrote; resolves with the run refreshed. */
	onEditEntry?: NoteEdit;
	onCancel: () => void;
	onBack: () => void;
	backLabel: string;
	onSave: () => void;
	/** A tidy with nothing to save: leave it. */
	onClose: () => void;
	/** Tidy only the topics left, on this same run, with the Memory model as it is now. */
	onTryAgain?: () => void;
	onChooseModel?: () => void;
	onSignIn?: (provider: string) => void;
}) {
	// Giving notes their ids is bookkeeping a person never needs to weigh, so
	// the server's note about it is not shown on the card at all.
	const counts = reviewChangeCounts(run.changes);
	const groups = groupChangesByTopic(run.changes);
	const guidance = reviewRunGuidanceSummary(run);
	const overBudget = run.demotion.overageTokens > 0;
	const fullPercent = reviewRunFullPercent(run);
	const topicsLeft = reviewRunTopicsLeft(run);
	const nothingToSave = reviewRunNothingToSave(run);
	const nothingTidied = counts.notes === 0;
	const stop = run.stop;
	const stopSentence = !stop ? null : stop.kind === "failing"
		? REVIEW_STOPPED_REPEATING_SENTENCE
		: stop.cause === "restarted"
		? `The app restarted. ${nothingTidied ? "Nothing was lost." : "What was tidied is on this card; the rest is unchanged."}`
		: reviewRunPausedSentence(modelDisplayName({ provider: stop.model.provider, model: stop.model.model }), stop, !nothingTidied);
	// After the same failure twice another model leads, as its sentence names it first.
	const ways = useMemoryWaysOn(stop?.cause, stop?.quotaWay, { onTryAgain, onChooseModel, onSignIn, provider: stop?.model.provider ?? "", key: stop?.key, chooseFirst: stop?.kind === "failing", gatewayFind: stop?.gatewayFind });
	return (
		<div className="checkpoint-proposal-page absorb-proposal-page absorb-run-card review-card">
			<div className="checkpoint-input-heading checkpoint-proposal-heading">
				<h2>{stop && stop.kind !== "failing" && nothingTidied ? "Review paused." : reviewCardHeadline(counts, topicsLeft)}</h2>
				{nothingToSave && stopSentence ? <p role="status">{stopSentence}</p> : !(stop && nothingTidied) ? <p>{reviewCardSentence(counts, fullPercent, run.budget.overBudgetAfter, topicsLeft, run.demotion.counts.leaving)}</p> : run.demotion.counts.leaving > 0 && <p>{reviewBudgetSaveSentence(run.demotion.counts.leaving)}</p>}
			</div>
			<div className="absorb-review-strip">
				<div className="absorb-review-status"><span>Topics</span><strong>{counts.topics} tidied</strong></div>
				<div className="absorb-review-status"><span>Notes</span><strong>{counts.notes} changed</strong></div>
			</div>
			{error && <div className="checkpoint-proposal-error" role="alert">{error}</div>}
			{stop && !nothingToSave && (
				<div className="memory-action-note absorb-run-stop-note" role="status">
					<p>{stopSentence}</p>
					<div className="absorb-run-note-actions">
						<MemoryWaysOnButtons ways={ways} cause={stop.cause} credentialKey={stop.key} busy={busy} />
					</div>
				</div>
			)}
			{(fastPathBlockedReasons?.length ?? 0) > 0 && (
				<div className="memory-action-note fast-path-blocked-note">{automaticApplyNeedsReviewSentence(fastPathBlockedReasons!)}</div>
			)}
			<div className="absorb-proposal-sections">
				{/* Only the topics are applied by code; everything else is what the Memory model was told, and is listed as that. */}
				{guidance && guidance.topics.length > 0 && (
					<section className="absorb-proposal-section absorb-run-guidance">
						<h3>What you asked for</h3>
						<GuidanceBlock title="Topics to go through" items={guidance.topics} />
					</section>
				)}
				{guidance && (guidance.keepAsIs.length + guidance.shorten.length + guidance.remove.length + guidance.removeNotDone.length + guidance.answers.length + guidance.instructions.length) > 0 && (
					<section className="absorb-proposal-section absorb-run-guidance">
						<h3>What you told the Memory model</h3>
						<GuidanceBlock title="Keep as they are" items={guidance.keepAsIs} />
						<GuidanceBlock title="Make shorter" items={guidance.shorten} />
						<GuidanceBlock title="Move to the archive" items={guidance.remove} />
						{guidance.removeNotDone.map((line) => <p key={line} className="absorb-run-guidance-not-done" role="status">{line}</p>)}
						<GuidanceBlock title="Your answers" items={guidance.answers} />
						<GuidanceBlock title="Other instructions" items={guidance.instructions} />
					</section>
				)}
				{!(nothingTidied && topicsLeft.length > 0) && (
					<section className="absorb-proposal-section">
						<h3>Changes</h3>
						{groups.length === 0 ? <p>Nothing in these notes needed changing.</p> : (
							<div className="absorb-run-change-groups">
								{groups.map((group) => <TopicChangeGroup key={group.key} topic={group.topic} changes={group.changes} busy={busy} onEditEntry={onEditEntry} />)}
							</div>
						)}
					</section>
				)}
				<ArchiveSection budget={run.budget} demotion={run.demotion} keepIds={keepIds} keepTopics={run.demotion.keepTopics} busy={busy} onToggleKeep={onToggleKeep} onToggleKeepTopic={onToggleKeepTopic} onRaiseBudget={onRaiseBudget} />
			</div>
			{nothingToSave ? (
				// Could not finish, paused or not: the sentence above, its ways on in this one row.
				<div className="checkpoint-preview-actions">
					<button className="rs-btn" disabled={busy} onClick={onClose}>Close</button>
					<MemoryWaysOnButtons ways={ways} cause={stop?.cause} credentialKey={stop?.key} row busy={busy} />
				</div>
			) : (
				<div className="checkpoint-preview-actions">
					<button className="rs-btn" disabled={busy} onClick={onCancel} title="Stop this tidy. Nothing is saved.">Cancel</button>
					<button className="rs-btn" disabled={busy} onClick={onBack} title="Return to the first read. This tidy is dropped and nothing is saved.">{backLabel}</button>
					{!stop && topicsLeft.length > 0 && onTryAgain && <button className="rs-btn" disabled={busy} onClick={onTryAgain}>{ABSORB_TRY_AGAIN_LABEL}</button>}
					<button className="rs-btn rs-btn-primary" disabled={busy} onClick={onSave} title={overBudget || run.budget.overBudgetAfter ? "Save these changes and leave memory above its budget" : "Save these changes to memory"}>
						{overBudget || run.budget.overBudgetAfter ? "Save over the budget" : "Save to memory"}
					</button>
				</div>
			)}
		</div>
	);
}

/** A tidy that stopped on its own: what happened in plain words, and two ways on. Its cause is for the diagnostics. */
export function ReviewRunFailedScreen({ onBack, onRetry }: { onBack: () => void; onRetry: () => void }) {
	return (
		<div className="checkpoint-proposal-page absorb-error-state">
			<div className="checkpoint-input-heading" role="alert">
				<h2>The tidy stopped</h2>
				<p>Nothing was saved. The notes are as they were.</p>
			</div>
			<div className="checkpoint-preview-actions">
				<button className="rs-btn" onClick={onBack}>Back</button>
				<button className="rs-btn rs-btn-primary" onClick={onRetry}>Try again</button>
			</div>
		</div>
	);
}

export interface ReviewUndoState {
	busy: boolean;
	done: boolean;
	error: string | null;
	/** The undone save had raised the limit and the undo put it back to this. */
	limitLoweredTo?: number;
	/** The save's notes that changed again since, which the undo left as they are. */
	left?: MemoryUndoLeftNote[];
}

/** Under a saved screen's "Undone.": the notes the undo left as they are, quoted. */
export function UndoLeftList({ undo }: { undo: ReviewUndoState | undefined }) {
	if (!undo?.done || !undo.left?.length) return null;
	return <ul className="saved-undo-left">{undoLeftLines(undo.left).map((words, at) => <li key={at}>{words}</li>)}</ul>;
}

/** Where her pick for one held change stands. */
type HeldPick = { state: "open" } | { state: "sending"; pick: "hers" | "run" } | { state: "answered"; pick: "hers" | "run" } | { state: "failed"; message: string };

/** Her picks on a saved screen, by held change id: the heading and the list read the same picks. */
export interface HeldPicks {
	picks: Readonly<Record<string, HeldPick>>;
	pick: (agentId: PersistentAgentId, change: HeldChange, choice: "hers" | "run", siblings?: readonly string[]) => Promise<void>;
}

export function useHeldPicks(): HeldPicks {
	const [picks, setPicks] = useState<Record<string, HeldPick>>({});
	/** `siblings`: the held changes of the same merge, which the server answers with this one. */
	async function pick(agentId: PersistentAgentId, change: HeldChange, choice: "hers" | "run", siblings: readonly string[] = []): Promise<void> {
		setPicks((current) => ({ ...current, [change.id]: { state: "sending", pick: choice } }));
		try {
			await answerHeldChange(agentId, change.id, choice);
			setPicks((current) => ({ ...current, ...Object.fromEntries([change.id, ...siblings].map((id) => [id, { state: "answered" as const, pick: choice }])) }));
		} catch (error) {
			setPicks((current) => ({ ...current, [change.id]: { state: "failed", message: (error as Error).message } }));
		}
	}
	return { picks, pick };
}

/** The held changes still without her pick. */
export function heldStillOpen(held: readonly HeldChange[], picks: HeldPicks["picks"]): number {
	return held.filter((change) => picks[change.id]?.state !== "answered").length;
}

/**
 * The run's changes that met a note she changed while it ran: her version first and chosen, the run's beside it, and
 * a pick for each, sent at once. Her note stays as she left it until she picks the run's.
 */
export function HeldChangeList({ agentId, held, run, heldPicks }: { agentId: PersistentAgentId; held: readonly HeldChange[]; run: HeldRunName; heldPicks: HeldPicks }) {
	const { picks, pick } = heldPicks;
	if (held.length === 0) return null;
	return (
		<ul className="absorb-run-entries held-changes">
			{held.map((change) => {
				const now = picks[change.id] ?? { state: "open" };
				const lineId = `held-line-${change.id}`;
				const together = (change.together ?? []).filter((other) => other.run || other.hers);
				const siblings = held.filter((other) => other.id !== change.id && together.some((note) => note.noteId === other.noteId)).map((other) => other.id);
				return (
					<li key={change.id} className="absorb-run-change held-change">
						<div className="absorb-run-change-beside">
							<p className="absorb-run-change-beside-line" id={lineId}>{heldChangeLine(run, change.hers === null)}</p>
							<div className="absorb-run-change-diff">
								<div className={`absorb-run-change-side${now.state === "answered" && now.pick === "run" ? " held-change-set-aside" : ""}`}>
									<span className="absorb-run-change-side-label">{HELD_YOURS_LABEL}</span>
									{change.hers ? <MarkdownRenderer>{reviewedNote(change.hers.entry.text)}</MarkdownRenderer> : <p>{HELD_DELETED_SIDE}</p>}
									{now.state === "answered" && now.pick === "hers" && <p className="absorb-run-change-beside-line" role="status">{HELD_KEPT_YOURS_SENTENCE}</p>}
								</div>
								<div className={`absorb-run-change-side${now.state === "answered" && now.pick === "hers" ? " held-change-set-aside" : ""}`}>
									<span className="absorb-run-change-side-label">{heldRunSideLabel(run)}</span>
									{change.run ? <MarkdownRenderer>{reviewedNote(change.run.entry.text)}</MarkdownRenderer> : <p>{heldRunTakesOutSide(run)}</p>}
									{together.length > 0 && (
										<div className="held-change-together">
											<p>{heldTogetherLine(run, together.length)}</p>
											{together.map((note) => (note.run ? <MarkdownRenderer key={note.noteId}>{reviewedNote(note.run.entry.text)}</MarkdownRenderer> : <div key={note.noteId}><p>{HELD_TAKEN_OUT_LABEL}</p><MarkdownRenderer>{reviewedNote(note.hers!.entry.text)}</MarkdownRenderer></div>))}
										</div>
									)}
									{now.state === "answered" && now.pick === "run" && <p className="absorb-run-change-beside-line" role="status">{heldUsedRunSentence(run)}</p>}
								</div>
							</div>
							{/* The picks act at once, so they are buttons like the card's others; hers is the one already in place. */}
							{now.state !== "answered" && (
								<div className="held-change-actions" role="group" aria-label={listOf([HELD_KEEP_YOURS_LABEL, heldUseRunLabel(run)], "or")}>
									<button type="button" className="rs-btn" aria-pressed={!(now.state === "sending" && now.pick === "run")} aria-describedby={lineId} disabled={now.state === "sending"} onClick={() => void pick(agentId, change, "hers", siblings)}>{HELD_KEEP_YOURS_LABEL}</button>
									<button type="button" className="rs-btn" aria-pressed={now.state === "sending" && now.pick === "run"} aria-describedby={lineId} disabled={now.state === "sending"} onClick={() => void pick(agentId, change, "run", siblings)}>{heldUseRunLabel(run)}</button>
								</div>
							)}
							{now.state === "failed" && <p className="checkpoint-proposal-error" role="alert">{now.message}</p>}
						</div>
					</li>
				);
			})}
		</ul>
	);
}

/** The saved screen's heading when every change met a note of hers, or null for a save that landed; once each has her pick, the heading is what memory holds now, with no sentence under it. */
export function heldOnlyHeading(heldOnly: boolean | undefined, run: HeldRunName, held: readonly HeldChange[], picks: HeldPicks["picks"]): { kicker: string; headline: string; sentence: string | null } | null {
	if (!heldOnly) return null;
	// A save told again once none wait has no held list left: done too.
	if (heldStillOpen(held, picks) === 0) {
		const usedRun = held.filter((change) => { const now = picks[change.id]; return now?.state === "answered" && now.pick === "run"; }).length;
		return { kicker: HELD_DONE_KICKER, headline: heldDoneHeadline(run, usedRun, held.length), sentence: null };
	}
	return { kicker: HELD_ONLY_KICKER, headline: heldOnlyHeadline(held.length, run), sentence: heldOnlySentence(held.length, run) };
}

export function ReviewSavedScreen({ roomName, agentId, held = [], heldOnly = false, heldPicks, counts, topicsLeft = [], percent, over, archivedEntries, archivedForBudget, limitRaised = false, openConversationKeepsMemory = false, rebasedOnto, warnings, undo, onUndo, onTryAgain, onChooseModel, stop, onReturn, returnLabel }: {
	roomName: string;
	agentId: PersistentAgentId;
	/** The tidy's changes that met a note she changed while it ran. */
	held?: readonly HeldChange[];
	/** Every change met a note of hers: nothing was saved. */
	heldOnly?: boolean;
	heldPicks: HeldPicks;
	counts: ReviewChangeCounts;
	/** The topics the saved tidy left as they were. */
	topicsLeft?: string[];
	percent: number;
	over: boolean;
	archivedEntries: number;
	archivedForBudget: number;
	/** The card raised the limit and this save wrote it to the room. */
	limitRaised?: boolean;
	/** The server says the room's open conversation had started: it keeps the memory it started with. */
	openConversationKeepsMemory?: boolean;
	/** Conversations remembered while the card was open; the save kept them waiting. */
	rebasedOnto?: string[];
	warnings: string[];
	undo: ReviewUndoState;
	onUndo: () => void;
	/** A new Review of only the topics this save left as they were. */
	onTryAgain?: () => void;
	/** Room settings at the Memory model, for the topics left. */
	onChooseModel?: () => void;
	/** The saved run's stop: Try again shows where the card would offer it. */
	stop?: ReviewRun["stop"];
	onReturn: () => void;
	returnLabel: string;
}) {
	// A save that tidied nothing says what left for the budget in its own sentence.
	const budgetLine = counts.notes === 0 ? null : reviewSavedArchiveSentence(archivedForBudget);
	const left = !undo.done && topicsLeft.length > 0;
	const { tryAgain, chooseModel } = useMemoryWaysOn(stop?.cause, stop?.quotaWay, { onTryAgain: left ? onTryAgain : undefined, onChooseModel: left ? onChooseModel : undefined, provider: undefined, gatewayFind: stop?.gatewayFind });
	// A save that only made room, stopped by a cause Try again cannot help: another model is the way on.
	const retryHelps = !stop || retryCanHelp(stop.cause, stop.quotaWay, stop.gatewayFind);
	const chooseLeads = Boolean(chooseModel) && counts.notes === 0 && !retryHelps;
	// The save worked when it changed notes, so Done stays the main button.
	const tryAgainFirst = Boolean(tryAgain) && counts.notes === 0 && !chooseLeads;
	const meanwhileLine = rememberedMeanwhileSentence(rebasedOnto);
	const onlyHeld = heldOnlyHeading(heldOnly, "Review", held, heldPicks.picks);
	const stillOpen = heldOnly ? 0 : heldStillOpen(held, heldPicks.picks);
	return (
		<div className="checkpoint-proposal-page checkpoint-saved-page absorb-saved-state review-saved">
			<div className="checkpoint-input-heading">
				{/* Only held: the title's line already says so. */}
				{(undo.done || !onlyHeld) && <p className="card-kicker">{undo.done ? "Undone" : "Saved"}</p>}
				<h2>{undo.done ? "Undone." : onlyHeld ? onlyHeld.headline : reviewSavedHeadline(roomName, counts, topicsLeft, archivedForBudget)}</h2>
				{(undo.done || !onlyHeld || onlyHeld.sentence) && <p>{undo.done ? undoneSavedSentence(roomName, "tidy", undo.left?.length ?? 0) : onlyHeld ? onlyHeld.sentence : reviewSavedSentence(counts, percent, over, topicsLeft, archivedForBudget, Boolean(tryAgain))}</p>}
				<UndoLeftList undo={undo} />
				{undo.done && undo.limitLoweredTo !== undefined && <p>{LIMIT_LOWERED_ON_UNDO_SENTENCE(undo.limitLoweredTo)}</p>}
				{!undo.done && stillOpen > 0 && <p>{heldWaitingSentence(stillOpen)}</p>}
				{!undo.done && budgetLine && <p>{budgetLine}</p>}
				{!undo.done && limitRaised && <p>{LIMIT_RAISED_ON_SAVE_SENTENCE}</p>}
				{!undo.done && meanwhileLine && <p>{meanwhileLine}</p>}
				{!undo.done && openConversationKeepsMemory && <p className="saved-open-conversation-line">{OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE}</p>}
			</div>
			{!undo.done && !heldOnly && (
				<div className="absorb-review-strip">
					<div className="absorb-review-status"><span>Topics</span><strong>{counts.topics} tidied</strong></div>
					<div className="absorb-review-status"><span>Notes</span><strong>{counts.notes} changed</strong></div>
					{archivedEntries > 0 && <div className="absorb-review-status"><span>Archive</span><strong>{plural(archivedEntries, "{n} note|{n} notes")}</strong></div>}
					<div className="absorb-review-status"><span>Memory</span><strong>{percent}% full</strong></div>
				</div>
			)}
			{!undo.done && <HeldChangeList agentId={agentId} held={held} run="Review" heldPicks={heldPicks} />}
			{over && !undo.done && <div className="memory-action-note memory-budget-nudge" role="status">Memory is still above its budget. Running Review again tidies more, and the budget can be raised in Room settings.</div>}
			{undo.error && <div className="checkpoint-proposal-error" role="alert">{undo.error}</div>}
			{warnings.length > 0 && <div className="checkpoint-proposal-warnings">{warnings.map((warning) => <div key={warning}>{warning}</div>)}</div>}
			<div className="checkpoint-preview-actions">
				{!undo.done && !heldOnly && (counts.notes > 0 || archivedEntries > 0) && <button className="rs-btn" disabled={undo.busy} title={`Undo what this tidy changed in ${roomName}'s memory`} onClick={onUndo}>{undo.busy ? "Undoing…" : "Undo"}</button>}
				<button className={`rs-btn${tryAgainFirst || chooseLeads ? "" : " rs-btn-primary"}`} onClick={onReturn}>{returnLabel}</button>
				{chooseModel && <button className={`rs-btn${chooseLeads ? " rs-btn-primary" : ""}`} disabled={undo.busy} onClick={chooseModel}>{ABSORB_CHOOSE_MODEL_LABEL}</button>}
				{tryAgain && <button className={`rs-btn${tryAgainFirst ? " rs-btn-primary" : ""}`} disabled={undo.busy} onClick={tryAgain}>{ABSORB_TRY_AGAIN_LABEL}</button>}
			</div>
		</div>
	);
}

export function reviewPercent(tokens: number | undefined, budget: number | undefined): number {
	return memoryFullPercent(tokens ?? 0, budget ?? 0);
}
