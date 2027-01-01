// The Memorize v2 screens: the room reads its conversations one at a time and
// reports each outcome as it lands, then the card states exactly what the room
// will remember, what would move to the archive, and where that leaves the
// memory limit. Nothing on either screen is computed here: the run carries the
// numbers, this file words them.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { AbsorbRun, AbsorbRunSession, ArchiveRow, EntryCard, MaintenanceWorkerModelStatus, PersistentAgentId, RunBudget, RunDemotion } from "../types";
import { MarkdownRenderer } from "./Markdown";
import { fmtMemoryDay, keptLine, protectedOpenItemsSentence } from "../memory-surface-copy";
import { MemoryWaysOnButtons, modelWaitLine, useMemoryWaysOn } from "./model-notice";
import { askUntilAnswered, noteLimitLine, SAVE_ANSWER_LOST_SENTENCE, SAVE_NOT_LANDED_SENTENCE, saveAnswerLost } from "../memory-save-answer";
import { fetchMemoryEntries, updateMemoryEntry } from "../memory-entries-api";
import { TopicMove } from "./topic-move";
import { MEMORY_CARD_NOTE_MAX_CHARS } from "../../../web-server/src/memory-typed-text";
import { absorbRunAddedNotes, SAVED_ADDED_NOTES_HEADING, ABSORB_REREAD_ROW_LABEL, absorbRunSortedRows, absorbRunSortedTitle, absorbRunAllSummarizedSentence, ABSORB_NOTHING_READ_SAVE_TITLE, ABSORB_NOTHING_READ_SENTENCE, absorbRunNothingRead, absorbRunNothingToSave, ABSORB_CHOOSE_MODEL_LABEL, absorbRunAllSummarized, absorbRunOutageModelName, absorbRunOutageSentence, absorbRunPausedSentence, absorbRunRows, absorbRunWaitingCount, ARCHIVE_EXPLANATION, absorbRunFailedSessionNote, absorbRunGuidanceSummary, absorbRunNotDoneSentence, absorbRunNotesChanged, absorbRunProgressLine, absorbRunReadCount, archiveHeading, archiveLimitSummary, archiveRowTag, archiveTopicGroupSummary, automaticApplyNeedsReviewSentence, changeBesideTag, changeKindLabel, entryFirstLine, reviewedNote, HISTORY_ROW_LINE, KEEP_BOTH_LABEL, entryGroupPage, entryKindLabel, entryOriginSentence, filterEntriesByText, groupEntriesByTopic, KEEP_NOTE_HINT, KEEP_TOPIC_LABEL, MEMORY_LIMIT_BAR_LABEL, NEW_TOPIC_TAG, showMoreLabel, topicKept, topicLabel } from "../memory-v2-copy";
import { said, t } from "../words";

/** The words of a note, editable in place: the textarea holds the text without its bullet marker. */
/** A card's Move: rejects with the server's refusal; `onLost` shows the lost-answer line while the page finds out. */
export type SortedMove = (entryId: string, topic: string, onLost: (line: string) => void) => Promise<void>;

/** A note the one-time sort placed: its first line, its topic, and Move, which lists the topics this update saves. */
function SortedRow({ row, topics, onMove }: { row: NonNullable<AbsorbRun["sorted"]>[number]; topics: string[]; onMove?: SortedMove }) {
	const [moving, setMoving] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const save = async (topic: string) => {
		if (!onMove) return;
		if (topic === row.topic) { setMoving(false); return; }
		setBusy(true);
		setError(null);
		try {
			await onMove(row.id, topic, setError);
			setMoving(false);
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	return (
		<li className="absorb-run-sorted-row">
			<span>{entryFirstLine(row.text)}</span> <span className="absorb-run-sorted-topic">under {topicLabel(row.topic)}</span>
			{onMove && !moving && <> <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" onClick={() => setMoving(true)}>Move</button></>}
			{moving && <TopicMove topics={topics} current={row.topic} busy={busy} onMove={(topic) => void save(topic)} onCancel={() => { setMoving(false); setError(null); }} />}
			{error && <p className="checkpoint-proposal-error" role="alert">{error}</p>}
		</li>
	);
}

/** A card's Edit: rejects with the server's refusal; `onLost` shows the lost-answer line while the page finds out. */
export type NoteEdit = (entryId: string, text: string, onLost: (line: string) => void) => Promise<void>;

export function NoteEditor({ text, busy, onSave, onCancel }: { text: string; busy: boolean; onSave: (text: string) => void; onCancel: () => void }) {
	const [draft, setDraft] = useState(text.replace(/^[-*]\s+/, ""));
	// The card's limit, counted as the server counts the note: said near it, and Save waits past it.
	const limit = noteLimitLine(draft, MEMORY_CARD_NOTE_MAX_CHARS, "Write the note before saving.");
	return (
		<div className="absorb-run-note-editor">
			<textarea value={draft} rows={4} autoFocus aria-label="Note text" onChange={(event) => setDraft(event.target.value)} />
			{limit.line && <p className="memory-editor-limit" role="status">{limit.line}</p>}
			<div className="memory-entry-actions">
				<button className="rs-btn" type="button" disabled={busy || !limit.canSave} onClick={() => onSave(draft.trim())}>{busy ? "Saving…" : "Save"}</button>
				<button className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
			</div>
		</div>
	);
}

function ChangeRow({ change, onEdit, onChoose }: { change: NonNullable<AbsorbRunSession["changes"]>[number]; onEdit?: NoteEdit; onChoose?: (entryId: string, choice: "replace" | "keep-both") => Promise<void> }) {
	const label = changeKindLabel(change.kind);
	const [editing, setEditing] = useState(false);
	const [saving, setSaving] = useState(false);
	const [editError, setEditError] = useState<string | null>(null);
	const [choosing, setChoosing] = useState(false);
	// A refusal shows as the card's own error, as an edit's does.
	async function choose(choice: "replace" | "keep-both"): Promise<void> {
		if (!onChoose) return;
		setChoosing(true);
		try {
			await onChoose(change.id, choice);
		} finally {
			setChoosing(false);
		}
	}
	const editable = Boolean(onEdit) && (change.kind === "added" || change.kind === "updated" || change.kind === "superseded");
	async function save(text: string): Promise<void> {
		if (!onEdit) return;
		setSaving(true);
		setEditError(null);
		try {
			// A lost answer says so under the note while the page finds out; a refusal stays there, the editor open.
			await onEdit(change.id, text, setEditError);
			setEditing(false);
			setEditError(null);
		} catch (e) {
			setEditError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}
	const editControls = editable && !editing && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet absorb-run-change-edit" onClick={() => setEditing(true)}>Edit</button>;
	const editor = editing && <NoteEditor text={change.after ?? ""} busy={saving} onSave={(text) => void save(text)} onCancel={() => { setEditing(false); setEditError(null); }} />;
	const errorLine = editError && <p className="checkpoint-proposal-error" role="alert">{editError}</p>;
	// A topic this update created is said next to its name, so a new heading in
	// memory is never a surprise on the saved screen.
	const newTopicTag = change.newTopic && <span className="absorb-run-change-tag">{NEW_TOPIC_TAG}</span>;
	// A new note beside a pinned note, or one that may disagree with memory, says
	// so, names the other note in a line always in view, and offers to keep both
	// or to put this one in the other's place at the save.
	const beside = changeBesideTag(change);
	const besideTag = beside && <span className="absorb-run-change-tag">{beside.tag}</span>;
	const lineId = `beside-line-${change.id}`;
	const besideBlock = beside && (
		<div className="absorb-run-change-beside">
			<p className="absorb-run-change-beside-line" id={lineId}>{beside.line}</p>
			{beside.replaceLabel && onChoose && (
				<div className="absorb-run-change-beside-choice" role="group" aria-label={`${KEEP_BOTH_LABEL} or replace`}>
					<button type="button" aria-pressed={change.choice !== "replace"} aria-describedby={lineId} disabled={choosing} onClick={() => void choose("keep-both")}>{KEEP_BOTH_LABEL}</button>
					<button type="button" aria-pressed={change.choice === "replace"} aria-describedby={lineId} disabled={choosing} onClick={() => void choose("replace")}>{beside.replaceLabel}</button>
				</div>
			)}
		</div>
	);
	if (change.kind === "updated" || change.kind === "superseded") {
		return (
			<details className="absorb-run-change absorb-candidate-disclosure absorb-detail-disclosure">
				<summary>{label} · {topicLabel(change.topic)}</summary>
				<div className="absorb-run-change-diff">
					<div className="absorb-run-change-side">
						<span className="absorb-run-change-side-label">Before</span>
						<MarkdownRenderer>{reviewedNote(change.before, "Not recorded.")}</MarkdownRenderer>
					</div>
					<div className="absorb-run-change-side">
						<span className="absorb-run-change-side-label">After</span>
						{editing ? editor : <MarkdownRenderer>{reviewedNote(change.after, "Not recorded.")}</MarkdownRenderer>}
						{editControls}
						{errorLine}
					</div>
				</div>
				{change.reason && <p className="absorb-run-change-reason">{said(change.reason)}</p>}
			</details>
		);
	}
	if (change.kind === "pinned" || change.kind === "closed" || change.kind === "history") {
		return (
			<div className="absorb-run-change compact">
				<span className="absorb-run-change-label">{label}</span>
				<span className="absorb-run-change-topic">{topicLabel(change.topic)}</span>
				{(change.after || change.before) && <span className="absorb-run-change-line">{entryFirstLine(change.after || change.before || "")}</span>}
				{change.kind === "history" && <p className="absorb-run-change-reason">{HISTORY_ROW_LINE}</p>}
			</div>
		);
	}
	return (
		<div className="absorb-run-change">
			<span className="absorb-run-change-label">{label}</span>
			<span className="absorb-run-change-topic">{topicLabel(change.topic)}{newTopicTag && " "}{newTopicTag}{besideTag && " "}{besideTag}</span>
			{editing ? editor : change.after && <div className="absorb-run-change-text"><MarkdownRenderer>{reviewedNote(change.after)}</MarkdownRenderer></div>}
			{besideBlock}
			{editControls}
			{errorLine}
		</div>
	);
}

/**
 * One row of the archive list. Its text opens to the whole note on a click;
 * the checkbox stays where it is. A kept row is dimmed, a replacement carries
 * its tag, and a row that stopped leaving says so and offers no checkbox.
 */
function EntryRow({ row, keptById, keptByTopic, onToggleKeep }: { row: ArchiveRow; keptById: boolean; keptByTopic: boolean; onToggleKeep: (next: boolean) => void }) {
	const [open, setOpen] = useState(false);
	const origin = entryOriginSentence(row);
	const kept = keptById || keptByTopic;
	const tag = kept ? null : archiveRowTag({ leaving: row.leaving, kept, instead: row.instead });
	const keepable = kept || row.leaving;
	return (
		<li className={`absorb-run-entry${kept ? " kept" : ""}${open ? " open" : ""}`}>
			<div className="absorb-run-entry-main">
				<button type="button" className="absorb-run-entry-open" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
					<span className="absorb-run-entry-meta">
						<span className="memory-entry-kind">{entryKindLabel(row.kind)}</span>
						<span className="absorb-run-entry-date">{origin ?? t("saved {day}", { day: row.saved })}</span>
						{tag && <span className="absorb-run-entry-tag">{tag}</span>}
					</span>
					{row.reason && <span className="absorb-run-entry-reason">{said(row.reason)}</span>}
					{!open && <span className="absorb-run-entry-line">{entryFirstLine(row.text)}</span>}
				</button>
				{open && <div className="absorb-run-entry-full"><MarkdownRenderer>{reviewedNote(row.text)}</MarkdownRenderer></div>}
			</div>
			{keepable && (
				<label className="absorb-run-entry-keep" title={keptByTopic && !keptById ? "Kept with its topic" : KEEP_NOTE_HINT}>
					<input type="checkbox" checked={kept} disabled={keptByTopic && !keptById} onChange={(event) => onToggleKeep(event.target.checked)} />
					<span>Keep</span>
				</label>
			)}
		</li>
	);
}

/**
 * The archive list. A room at its limit archives hundreds of notes at once,
 * so the list opens as its topics: each closed, counted, and keepable whole.
 * A search box reaches a single note without opening anything, and a topic in
 * a very long list hands out its rows a page at a time. The list is the run's
 * stable one: rows are never dropped from it, only re-tagged.
 */
export function EntryList({ entries, keepIds, keepTopics, listId, busy, onToggleKeep, onToggleKeepTopic }: {
	entries: ArchiveRow[];
	/** The keep set as the person left it: the rows answer a toggle before the server does. */
	keepIds: string[];
	/** Topics protected for this run, as the run reports them; never derived from the rows. */
	keepTopics: string[];
	listId: string;
	busy: boolean;
	onToggleKeep: (entryIds: string[], next: boolean) => void;
	onToggleKeepTopic: (section: ArchiveRow["section"], topic: string, next: boolean) => void;
}) {
	const [query, setQuery] = useState("");
	const [opened, setOpened] = useState<Record<string, boolean>>({});
	const [showAll, setShowAll] = useState<Record<string, boolean>>({});
	// A topic keep answers at once on screen and follows the server's answer when it lands.
	const [pendingTopics, setPendingTopics] = useState<Record<string, boolean>>({});
	useEffect(() => setPendingTopics({}), [keepTopics]);
	const searching = query.trim().length > 0;
	const matches = useMemo(() => filterEntriesByText(entries, query), [entries, query]);
	const groups = useMemo(() => groupEntriesByTopic(matches), [matches]);
	return (
		<div className="absorb-run-entry-list">
			<input
				className="launcher-path-input create-room-input absorb-run-entry-search"
				type="search"
				value={query}
				placeholder="Search these notes"
				aria-label={`Search these notes (${listId})`}
				onChange={(event) => setQuery(event.target.value)}
			/>
			{searching && groups.length === 0 && <p className="absorb-help-note">No note here matches that.</p>}
			{groups.map((group) => {
				const key = `${group.section} ${group.topic}`;
				// A search is a question about single rows: the topics that answer
				// it open themselves, so nothing has to be hunted for twice.
				const isOpen = searching || opened[key] === true;
				const page = entryGroupPage(group.entries, matches.length, showAll[key] === true);
				const topicIsKept = pendingTopics[key] ?? topicKept(keepTopics, group.section, group.topic);
				return (
					<section className="absorb-run-entry-group" key={key}>
						<div className="absorb-run-entry-group-head">
							<button
								type="button"
								className="absorb-run-entry-group-toggle"
								aria-expanded={isOpen}
								onClick={() => setOpened((current) => ({ ...current, [key]: !isOpen }))}
							>
								<span className="absorb-run-entry-group-caret">{isOpen ? "Hide" : "Show"}</span>
								<span>{archiveTopicGroupSummary(group)}</span>
							</button>
							<label className="absorb-run-entry-keep">
								<input type="checkbox" checked={topicIsKept} disabled={busy} onChange={(event) => { setPendingTopics((current) => ({ ...current, [key]: event.target.checked })); onToggleKeepTopic(group.section, group.topic, event.target.checked); }} />
								<span>{KEEP_TOPIC_LABEL}</span>
							</label>
						</div>
						{isOpen && (
							<>
								<ul className="absorb-run-entries">
									{page.visible.map((row) => (
										<EntryRow key={row.id} row={row} keptById={keepIds.includes(row.id)} keptByTopic={topicIsKept} onToggleKeep={(next) => onToggleKeep([row.id], next)} />
									))}
								</ul>
								{page.hidden > 0 && (
									<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet absorb-run-entry-more" onClick={() => setShowAll((current) => ({ ...current, [key]: true }))}>
										{showMoreLabel(page.hidden)}
									</button>
								)}
							</>
						)}
					</section>
				);
			})}
		</div>
	);
}

/**
 * The limit bar: the filled part is the limit, the grey part is what leaves
 * because of it, drawn to the same scale and capped at the limit's own width.
 * The only meter on either card, and the only place tokens are written: inside
 * the button that sets them.
 */
export function ArchiveLimitBar({ budget, demotion, busy, onRaiseBudget }: { budget: RunBudget; demotion: RunDemotion; busy: boolean; onRaiseBudget: (budgetTokens: number) => void }) {
	const summary = archiveLimitSummary({ budget, demotion });
	const raise = summary.raise;
	return (
		<div className={`archive-limit-bar${summary.fits ? " fits" : ""}`}>
			<span className="archive-limit-bar-label">{MEMORY_LIMIT_BAR_LABEL}</span>
			<div
				className="archive-limit-bar-track"
				role="img"
				aria-label={summary.fits ? `${MEMORY_LIMIT_BAR_LABEL}: ${summary.fillLabel}` : `${MEMORY_LIMIT_BAR_LABEL}: ${summary.fillLabel}, ${summary.overflowLabel}`}
				style={{ "--archive-over": summary.overflowRatio, "--archive-level": Math.min(100, Math.max(0, summary.percent)) } as CSSProperties}
			>
				<div className="archive-limit-bar-fill">
					<span className="archive-limit-bar-level" aria-hidden="true" />
					<span className="archive-limit-bar-text">{summary.fillLabel}</span>
				</div>
				{!summary.fits && (
					<div className="archive-limit-bar-over">
						<span className="archive-limit-bar-text">{summary.overflowLabel}</span>
					</div>
				)}
			</div>
			<p className="archive-limit-bar-counts">{summary.fitsSentence ?? summary.countsLine}</p>
			{raise && (
				<div className="absorb-run-budget-actions">
					{raise.ceilingSentence && <span className="archive-limit-bar-ceiling">{raise.ceilingSentence}</span>}
					<button className="rs-btn" disabled={busy || raise.target <= budget.budgetTokens} onClick={() => onRaiseBudget(raise.target)}>
						{raise.label}
					</button>
				</div>
			)}
		</div>
	);
}

/**
 * The archive section both cards share: the heading, the limit bar, one
 * explanation, the search box and the topics. Closed by default; its one line
 * of counts shows on the closed summary and moves into the bar when opened.
 */
export function ArchiveSection({ budget, demotion, keepIds, keepTopics, busy, onToggleKeep, onToggleKeepTopic, onRaiseBudget }: {
	budget: RunBudget;
	demotion: RunDemotion;
	keepIds: string[];
	keepTopics: string[];
	busy: boolean;
	onToggleKeep: (entryIds: string[], next: boolean) => void;
	onToggleKeepTopic: (section: ArchiveRow["section"], topic: string, next: boolean) => void;
	onRaiseBudget: (budgetTokens: number) => void;
}) {
	if (demotion.entries.length === 0) return null;
	const summary = archiveLimitSummary({ budget, demotion });
	// Nothing leaves and nothing kept pushes past the limit: the heading says
	// so, the bar shows where the limit sits, and the rows that would all read
	// "stays" are not listed. A kept row stays kept on the server, harmlessly.
	const nothingLeaves = demotion.counts.leaving === 0 && demotion.overageTokens <= 0;
	// Open items never leave on their own. When the limit is still not met
	// after everything else went, the card says what their protection cost.
	const protectedOpenItems = demotion.overageTokens > 0 ? protectedOpenItemsSentence(demotion.protectedOpenItems) : "";
	return (
		<details className="absorb-proposal-section absorb-run-archive">
			<summary>
				<h3>{archiveHeading(demotion.counts.leaving)}</h3>
				<span className="absorb-run-archive-toggle">Show</span>
				<span className="absorb-run-archive-summary-line">{summary.fitsSentence ?? summary.countsLine}</span>
			</summary>
			<ArchiveLimitBar budget={budget} demotion={demotion} busy={busy} onRaiseBudget={onRaiseBudget} />
			{protectedOpenItems && <p className="absorb-run-archive-explanation">{protectedOpenItems}</p>}
			{!nothingLeaves && <p className="absorb-run-archive-explanation">{ARCHIVE_EXPLANATION}</p>}
			{!nothingLeaves && <EntryList entries={demotion.entries} keepIds={keepIds} keepTopics={keepTopics} listId="going to the archive" busy={busy} onToggleKeep={onToggleKeep} onToggleKeepTopic={onToggleKeepTopic} />}
		</details>
	);
}

/**
 * The card before the run exists: the conversations the first read listed, all
 * waiting, under a headline for the step in hand ("Reading the discussion
 * back…", "Starting…"). One screen from Continue to Save, no loading screen in
 * between.
 */
export function placeholderAbsorbRun(agentId: AbsorbRun["agentId"], sessions: { id: string; title: string; date: string }[]): AbsorbRun {
	const now = new Date().toISOString();
	return {
		runId: "",
		agentId,
		state: "prepass",
		startedAt: now,
		updatedAt: now,
		progress: { folded: 0, total: sessions.length },
		sessions: sessions.map((session) => ({ id: session.id, title: session.title, date: session.date, outcome: "pending" as const, attempts: 0 })),
		prepass: { demoted: [] },
		budget: { before: 0, after: 0, budgetTokens: 0, savedBudgetTokens: 0, overBudgetAfter: false, ceilingTokens: 0 },
		demotion: { entries: [], keepIds: [], keepTopics: [], overageTokens: 0, protectedOpenItems: 0, counts: { leaving: 0, kept: 0, instead: 0 } },
		candidate: null,
		guidance: null,
		migration: null,
		warnings: [],
	};
}

/**
 * The card: what the room will remember, conversation by conversation, then
 * what would leave for the archive and where the limit lands. Save is the only
 * thing on this screen that writes.
 */
export function AbsorbRunCard({ run, roomName, memoryModel, working = false, headline, fastPathBlockedReasons, keepIds, busy, error, onToggleKeep, onToggleKeepTopic, onRaiseBudget, onEditEntry, onChooseBeside, onMoveSorted, onApprove, onCancel, onBackToAssessment, onResume, onChooseModel, onSignIn }: {
	run: AbsorbRun;
	roomName: string;
	/** The room's Memory model as last read; it lends its label to the outage notice only when it is the model that stopped. */
	memoryModel?: MaintenanceWorkerModelStatus | null;
	/** Try again, on a run that stopped because its model is not answering: the same run reads the conversations still waiting. */
	onResume?: () => void;
	/** Room settings at the Memory model. */
	onChooseModel?: () => void;
	/** AI setup at the provider, when the run stopped because it is signed out. */
	onSignIn?: (provider: string) => void;
	/** The run is still reading conversations: the card fills in as they land and cannot be saved yet. */
	working?: boolean;
	/** Working only: the headline for a step before the run reports progress. */
	headline?: string;
	/** The person's words for a note this update adds or rewrites; resolves with the run refreshed. */
	onEditEntry?: NoteEdit;
	onChooseBeside?: (entryId: string, choice: "replace" | "keep-both") => Promise<void>;
	/** Moves a note the one-time sort placed to another topic. */
	onMoveSorted?: SortedMove;
	fastPathBlockedReasons?: string[];
	/** The keep set as the person left it: the card answers a toggle before the server does. */
	keepIds: string[];
	busy: boolean;
	error: string | null;
	onToggleKeep: (entryIds: string[], next: boolean) => void;
	onToggleKeepTopic: (section: ArchiveRow["section"], topic: string, next: boolean) => void;
	onRaiseBudget: (budgetTokens: number) => void;
	onApprove: () => void;
	onCancel: () => void;
	onBackToAssessment: () => void;
}) {
	const overBudget = run.demotion.overageTokens > 0;
	const failedNote = absorbRunFailedSessionNote(run);
	const guidance = absorbRunGuidanceSummary(run);
	// While the run works every conversation has a row, so the list fills in as
	// they are read; once it is done only the ones that changed memory stay.
	const rows = absorbRunRows(run, working);
	// A conversation holding a tagged note opens by itself, so the tag and its
	// choice are seen; once the person closes it, it stays closed.
	const [closedTagged, setClosedTagged] = useState<Record<string, boolean>>({});
	const total = run.progress.total;
	const notesChanged = absorbRunNotesChanged(run);
	const readCount = absorbRunReadCount(run);
	const nothingRead = !working && absorbRunNothingRead(run);
	const nothingToSave = !working && absorbRunNothingToSave(run);
	// A run with no conversation to read (one that only sorts notes, or reads notes again) has no conversation count to show.
	const noConversation = total === 0;
	// One notice with the ways out: a run the model stopped answering, or else
	// a run whose every conversation was kept whole as its summary.
	const outage = !working && run.stop ? run.stop : null;
	// Stopped with nothing to save: the card is paused, as Review's is, its sentence and ways on standing alone.
	const paused = outage !== null && nothingToSave;
	const ways = useMemoryWaysOn(outage?.cause, outage?.quotaWay, { onTryAgain: onResume, onChooseModel, onSignIn, provider: outage?.model.provider ?? "", key: outage?.key, gatewayFind: outage?.gatewayFind });
	const outageName = outage ? absorbRunOutageModelName(outage.model, memoryModel) : "";
	const outageSentence = !outage ? null : paused
		? absorbRunPausedSentence(outageName, outage.cause, outage.model.provider, outage.key, outage.unreached, outage.quotaWay, outage.gateway, outage.gatewayFind)
		: absorbRunOutageSentence(outageName, outage.cause, absorbRunWaitingCount(run), outage.model.provider, outage.key, outage.unreached, outage.quotaWay, outage.gateway, nothingRead, outage.gatewayFind);
	const allSummarized = !working && !outage && absorbRunAllSummarized(run);
	const fastPathReasons = fastPathBlockedReasons ?? [];
	return (
		<div className="checkpoint-proposal-page absorb-proposal-page absorb-run-card">
			<div className="checkpoint-input-heading checkpoint-proposal-heading">
				{working ? (
					<h2 className="absorb-run-card-working"><span className="spinner" aria-hidden="true" /> {headline ?? absorbRunProgressLine(run)}</h2>
				) : (
					<h2>{paused ? "Memorize paused." : `What ${roomName} will keep`}</h2>
				)}
				{working
					? <p>Each conversation is read on its own and turned into notes. The rows below fill in as they are read.</p>
					: paused ? <p role="status">{outageSentence}</p>
					: !nothingRead && <p>{total === 0 ? "Read it, keep anything the room should not let go, then save." : `From ${total} ${total === 1 ? "conversation" : "conversations"}. Read it, keep anything the room should not let go, then save.`}</p>}
			</div>
			{!(noConversation && notesChanged === 0) && (
				<div className="absorb-review-strip">
					{!noConversation && <div className="absorb-review-status"><span>Conversations</span><strong>{readCount} of {total} read</strong></div>}
					<div className="absorb-review-status"><span>Notes</span><strong>{notesChanged} added or updated</strong></div>
				</div>
			)}
			{error && <div className="checkpoint-proposal-error" role="alert">{error}</div>}
			{run.wait && <p className="checkpoint-read-note" role="status">{modelWaitLine(run.wait)}</p>}
			{outage && !paused && (
				<div className="memory-action-note absorb-run-stop-note" role="status">
					<p>{outageSentence}</p>
					<div className="absorb-run-note-actions">
						<MemoryWaysOnButtons ways={ways} cause={outage.cause} credentialKey={outage.key} busy={busy} />
					</div>
				</div>
			)}
			{allSummarized && (
				<div className="memory-action-note absorb-run-summaries-note" role="status">
					<p>{absorbRunAllSummarizedSentence(memoryModel ? absorbRunOutageModelName(memoryModel, memoryModel) : "The Memory model")}</p>
					{onChooseModel && <div className="absorb-run-note-actions"><button className="rs-btn" disabled={busy} onClick={onChooseModel}>{ABSORB_CHOOSE_MODEL_LABEL}</button></div>}
				</div>
			)}
			{fastPathReasons.length > 0 && (
				<div className="memory-action-note fast-path-blocked-note">
					{automaticApplyNeedsReviewSentence(fastPathReasons)}
				</div>
			)}
			<div className="absorb-proposal-sections">
				{absorbRunSortedRows(run).length > 0 && (
					<section className="absorb-proposal-section absorb-run-sorted">
						<h3>{absorbRunSortedTitle(absorbRunSortedRows(run).length)}</h3>
						<ul>{absorbRunSortedRows(run).map((row) => <SortedRow key={row.id} row={row} topics={run.topics ?? []} onMove={working ? undefined : onMoveSorted} />)}</ul>
					</section>
				)}
				{guidance && (guidance.pins.length + guidance.drops.length + guidance.corrections.length + guidance.topics.length + guidance.removed.length + guidance.notDone.length) > 0 && (
					<section className="absorb-proposal-section absorb-run-guidance">
						<h3>What you asked for</h3>
						{guidance.pins.length > 0 && (
							<div className="absorb-run-guidance-block">
								<strong>Keep these</strong>
								<ul>{guidance.pins.map((pin) => <li key={pin}>{pin}</li>)}</ul>
							</div>
						)}
						{guidance.drops.length > 0 && (
							<div className="absorb-run-guidance-block">
								<strong>Conversations to leave out</strong>
								<ul>{guidance.drops.map((drop) => (
									<li key={drop.text}>
										{drop.text}
										{drop.leftOut && <span className="absorb-run-guidance-tag">Left out</span>}
									</li>
								))}</ul>
							</div>
						)}
						{guidance.corrections.length > 0 && (
							<div className="absorb-run-guidance-block">
								<strong>Corrections</strong>
								<ul>{guidance.corrections.map((correction) => <li key={correction}>{correction}</li>)}</ul>
							</div>
						)}
						{guidance.topics.length > 0 && (
							<div className="absorb-run-guidance-block">
								<strong>Topics</strong>
								<ul>{guidance.topics.map((topic) => <li key={topic}>{topic}</li>)}</ul>
							</div>
						)}
						{guidance.removed.length > 0 && (
							<div className="absorb-run-guidance-block">
								<strong>Removed</strong>
								<ul>{guidance.removed.map((text) => <li key={text}>{text}</li>)}</ul>
							</div>
						)}
						{guidance.notDone.map(({ text, several }) => <p key={text} className="absorb-run-guidance-not-done" role="status">{absorbRunNotDoneSentence(text, several)}</p>)}
					</section>
				)}
				{guidance && guidance.instructions.length > 0 && (
					<section className="absorb-proposal-section absorb-run-guidance">
						<h3>What you told the Memory model</h3>
						<ul>{guidance.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}</ul>
					</section>
				)}
				{!((paused || noConversation) && rows.length === 0) && <section className="absorb-proposal-section">
					{/* Rows that all kept nothing are not new in memory. */}
					{(working || rows.length === 0 || rows.some(({ session }) => (session.changes?.length ?? 0) > 0)) && <h3>New in memory</h3>}
					{rows.length === 0 ? <p>{nothingRead ? ABSORB_NOTHING_READ_SENTENCE : "Nothing in these conversations changed memory."}</p> : (
						<div className="absorb-run-change-groups">
							{rows.map(({ session, line, note }) => {
								const tagged = (session.changes ?? []).some((change) => changeBesideTag(change) !== null);
								return (session.changes?.length ?? 0) > 0 ? (
									<details
										className="absorb-run-change-group absorb-run-conversation"
										key={session.id}
										open={tagged ? !closedTagged[session.id] : undefined}
										onToggle={tagged ? (event) => {
											const closed = !event.currentTarget.open;
											setClosedTagged((current) => (current[session.id] === closed ? current : { ...current, [session.id]: closed }));
										} : undefined}
									>
										<summary>
											<span className="absorb-run-session-head">
												<strong>{session.title}</strong>
												<span className="absorb-run-session-date">{note ? ABSORB_REREAD_ROW_LABEL : fmtMemoryDay(session.date)}</span>
											</span>
											<span className="absorb-run-session-state">{line}</span>
										</summary>
										<div className="absorb-run-conversation-body">
											{session.changes?.map((change, index) => <ChangeRow key={`${change.id}-${index}`} change={change} onEdit={onEditEntry} onChoose={onChooseBeside} />)}
										</div>
									</details>
								) : (
									<div className="absorb-run-change-group absorb-run-conversation plain" key={session.id}>
										<span className="absorb-run-session-head">
											<strong>{session.title}</strong>
											<span className="absorb-run-session-date">{note ? ABSORB_REREAD_ROW_LABEL : fmtMemoryDay(session.date)}</span>
										</span>
										<span className="absorb-run-session-state">{line}</span>
									</div>
								);
							})}
						</div>
					)}
					{failedNote && <p className="memory-action-note">{failedNote}</p>}
				</section>}
				{!working && (
					<ArchiveSection budget={run.budget} demotion={run.demotion} keepIds={keepIds} keepTopics={run.demotion.keepTopics} busy={busy} onToggleKeep={onToggleKeep} onToggleKeepTopic={onToggleKeepTopic} onRaiseBudget={onRaiseBudget} />
				)}
			</div>
			{paused && outage ? (
				// Paused with nothing to save: the sentence above, its ways on in this one row, as on Review's card.
				<div className="checkpoint-preview-actions">
					<button className="rs-btn" disabled={busy} onClick={onCancel} title="Stop this update. Nothing is saved.">Cancel</button>
					<MemoryWaysOnButtons ways={ways} cause={outage.cause} credentialKey={outage.key} row busy={busy} />
				</div>
			) : (
				<div className="checkpoint-preview-actions">
					<button className="rs-btn" disabled={busy} onClick={onCancel} title="Stop this update. Nothing is saved.">Cancel</button>
					{!working && <button className="rs-btn" disabled={busy} onClick={onBackToAssessment} title="Return to the first read. This update is dropped and nothing is saved.">Back</button>}
					<button className="rs-btn rs-btn-primary" disabled={busy || working || nothingToSave} onClick={onApprove} title={working ? "Save turns on once every conversation has been read" : nothingToSave ? ABSORB_NOTHING_READ_SAVE_TITLE : overBudget ? "Save this update and leave memory above its budget" : "Save this update to memory"}>
						{overBudget && !working ? "Save over the budget" : "Save to memory"}
					</button>
				</div>
			)}
			{working && <p className="checkpoint-footnote">Nothing is saved until you press Save to memory.</p>}
		</div>
	);
}

/** A Pin on a note just added, and what the notes say after it: kept as hers, or why not. */
function usePinNote(agentId: PersistentAgentId, noteId: string, pinned: EntryCard | null, onPinned?: () => void) {
	const [kept, setKept] = useState<EntryCard | null>(pinned);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const pin = async () => {
		setBusy(true);
		setError(null);
		try {
			setKept((await updateMemoryEntry(agentId, noteId, { pinned: true })).entry);
			onPinned?.();
		} catch (e) {
			if (!saveAnswerLost(e)) {
				setError((e as Error).message);
				return;
			}
			// A lost answer: the notes as saved say whether the pin landed.
			setError(SAVE_ANSWER_LOST_SENTENCE);
			try {
				const saved = (await askUntilAnswered(() => fetchMemoryEntries(agentId))).topics.flatMap((topic) => topic.entries).find((entry) => entry.id === noteId);
				if (saved?.pinned) {
					setKept(saved);
					setError(null);
					onPinned?.();
				} else setError(SAVE_NOT_LANDED_SENTENCE);
			} catch (reloadError) {
				setError((reloadError as Error).message);
			}
		} finally {
			setBusy(false);
		}
	};
	return { kept, busy, error, pin };
}

/** A note a saved update added, with Pin: one click keeps it as hers, and the row then says so. */
function SavedAddedNote({ agentId, note, onPinned }: { agentId: PersistentAgentId; note: EntryCard; onPinned: () => void }) {
	const { kept, busy, error, pin } = usePinNote(agentId, note.id, note.pinned ? note : null, onPinned);
	return (
		<li className="absorb-saved-added-row">
			<span className="absorb-saved-added-words">
				<span>{entryFirstLine(note.text)}</span>
				<span className="absorb-run-sorted-topic">under {topicLabel(note.topic)}{kept && <> · <span className="absorb-saved-added-kept">{keptLine(kept)}</span></>}</span>
			</span>
			{!kept && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" disabled={busy} onClick={() => void pin()}>Pin</button>}
			{error && <p className="checkpoint-proposal-error" role="alert">{error}</p>}
		</li>
	);
}

/**
 * The notes a saved update added, each with its own Pin, read back from memory as saved so each row pins the words it
 * shows; none, or memory not read, nothing shown. `onPinned` tells the screen a pin landed after the save.
 */
export function SavedAddedNotes({ run, onPinned }: { run: AbsorbRun; onPinned: () => void }) {
	const [saved, setSaved] = useState<EntryCard[] | null>(null);
	useEffect(() => {
		let live = true;
		// Leaving the screen stops the asking, so no read outlives it.
		askUntilAnswered(() => fetchMemoryEntries(run.agentId), { stopped: () => !live }).then(
			(memory) => { if (live) setSaved(memory.topics.flatMap((topic) => topic.entries)); },
			(error) => { if (live) console.warn("the saved notes could not be read", error); },
		);
		return () => { live = false; };
	}, [run.agentId, run.runId]);
	const notes = saved ? absorbRunAddedNotes(run, saved) : [];
	if (notes.length === 0) return null;
	return (
		<section className="absorb-proposal-section absorb-saved-added" aria-label={SAVED_ADDED_NOTES_HEADING}>
			<h3>{SAVED_ADDED_NOTES_HEADING}</h3>
			<ul>{notes.map((note) => <SavedAddedNote key={note.id} agentId={run.agentId} note={note} onPinned={onPinned} />)}</ul>
		</section>
	);
}

/** A run that stopped on its own: what happened, and two ways on. Its cause goes to the console, never the screen. */
export function AbsorbRunFailedScreen({ onBackToAssessment, onRetry }: { onBackToAssessment: () => void; onRetry: () => void }) {
	return (
		<div className="checkpoint-proposal-page absorb-error-state">
			<div className="checkpoint-input-heading" role="alert">
				<h2>The update stopped</h2>
				<p>Nothing was saved. Your conversations are still waiting.</p>
			</div>
			<div className="checkpoint-preview-actions">
				<button className="rs-btn" onClick={onBackToAssessment}>Back</button>
				<button className="rs-btn rs-btn-primary" onClick={onRetry}>Try again</button>
			</div>
		</div>
	);
}
