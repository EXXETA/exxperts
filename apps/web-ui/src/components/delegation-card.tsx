import { useState, type ReactNode } from "react";
import { MarkdownRenderer } from "./Markdown";
import { CONSULT_ALREADY_RUNNING } from "../../../web-server/src/consult";
import { askAgainOf, canFollowUp, canTransferConsult, consultHasDrift, type ConsultExchange, type ConsultState } from "../consult-stream";
import { ANOTHER_ROOM, ROOM_GONE } from "../mention-popover";
import { personLocale } from "../person-locale";
import { language, said } from "../words";

/**
 * The DelegationCard family (Consult MR-4). One base component with slots;
 * "consult" is the first variant, the Phase-2 specialist-task card will be the
 * second. The base only arranges the slots — a header row (speaker chip +
 * status subline + header tools), a question line, a status-stream slot, a
 * body/result area, an artifact-strip slot, and a footer (provenance meta +
 * right-aligned actions). Consult leaves the status-stream and artifact slots
 * empty; they exist as optional props so the Phase-2 variant can fill them
 * without a second layout. All state lives in the host (App) via the
 * consult-stream reducer — this file is purely presentational.
 *
 * Class names are the mockup's verbatim `.consult-*` names (see
 * consult-ui-mockups.html and the matching block in styles/28-consult.css).
 */

export interface DelegationCardProps {
	/** Speaker element. Consult passes its lila @room chip (the visitor accent,
	 * never the assistant's voice); tasks pass a plain grey label. */
	speaker: ReactNode;
	/** Status subline (e.g. "From euler's memory · 1 Nov"). */
	subline?: ReactNode;
	/** Header tools, right-aligned (e.g. the minimize control). */
	headerTools?: ReactNode;
	/** Uppercase micro-label + question text. */
	question?: { label?: string; text: string };
	/** Stacked-consult history (§8.4): earlier exchanges, above the current question. */
	historySlot?: ReactNode;
	/** Reserved for the Phase-2 status-stream area — consult leaves it empty. */
	statusStreamSlot?: ReactNode;
	/** Answer / result area. */
	body?: ReactNode;
	/** Reserved for the Phase-2 artifact strip — consult leaves it empty. */
	artifactStripSlot?: ReactNode;
	/** An inline notice above the footer (e.g. a memory-lag warning). */
	notice?: ReactNode;
	/** Stacked-consult follow-up input (§8.2), just above the footer actions. */
	followUpSlot?: ReactNode;
	/** Footer provenance meta (mono, muted) or a live status. */
	footerMeta?: ReactNode;
	/** Footer actions, right-aligned. */
	footerActions?: ReactNode;
}

export function DelegationCard({ speaker, subline, headerTools, question, historySlot, statusStreamSlot, body, artifactStripSlot, notice, followUpSlot, footerMeta, footerActions }: DelegationCardProps) {
	return (
		<div className="consult-card">
			<div className="head-row">
				{speaker}
				{subline && <span className="consult-sub">{subline}</span>}
				{headerTools && <div className="head-tools">{headerTools}</div>}
			</div>
			{historySlot}
			{question && (
				<div className="consult-q">
					{question.label && <span className="q-label">{question.label}</span>}
					{question.text}
				</div>
			)}
			{statusStreamSlot}
			{body}
			{artifactStripSlot}
			{notice}
			{followUpSlot}
			{(footerMeta || footerActions) && (
				<div className="consult-foot">
					{footerMeta}
					{footerActions && <div className="consult-actions">{footerActions}</div>}
				</div>
			)}
		</div>
	);
}

export interface ConsultDockProps {
	state: ConsultState;
	/** The asked room is archived or deleted: the card says "another room", never its name or id. */
	roomGone?: boolean;
	onMinimize: () => void;
	onOpen: () => void;
	onStop: () => void;
	onDismiss: () => void;
	/** Transfers the answer into the conversation through the pending-transfer queue. */
	onTransfer: () => void;
	/** Stacked consult (§8.2): ask the same room a follow-up from the done card.
	 * Returns whether it was accepted (false → socket down / rejected: draft kept). */
	onFollowUp: (question: string) => boolean;
	/** A card cut by the time limit: asks the same question again (askAgainOf says how). */
	onAskAgain: () => void;
}

/** "8 Jul 2026": the consulted room's memory-write date for the history's "as of" line. */
function formatAsOfDate(iso: string | null): string | null {
	if (!iso) return null;
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return null;
	return new Date(ms).toLocaleDateString(personLocale(), { day: "numeric", month: "short", year: "numeric" });
}

/**
 * The card's source line: "From Client Contracts' memory · 1 Nov". A name
 * ending in s takes only the apostrophe; the year shows only when it is not
 * this year. The @ list already says the memory is only read, so the card does
 * not say it again.
 */
export function consultSourceLine(owner: string, asOfIso: string | null, now: number = Date.now()): string {
	// Only English puts something behind the name.
	const possessive = language() !== "en" ? owner : /s$/i.test(owner) ? `${owner}'` : `${owner}'s`;
	const ms = asOfIso ? Date.parse(asOfIso) : Number.NaN;
	if (Number.isNaN(ms)) return `From ${possessive} memory`;
	const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
	const day = new Date(ms).toLocaleDateString(personLocale(), sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
	return `From ${possessive} memory · ${day}`;
}

function consultSpeaker(state: ConsultState, roomGone: boolean): string {
	return roomGone || !state.targetDisplayName ? ANOTHER_ROOM : `@${state.targetDisplayName}`;
}

/** The consulted room's name for the source line ("euler's memory …"). */
function consultOwner(state: ConsultState, roomGone: boolean): string {
	return roomGone || !state.targetDisplayName ? ANOTHER_ROOM : state.targetDisplayName;
}

function ConsultAnswer({ state }: { state: ConsultState }) {
	const streaming = state.phase === "streaming";
	const halted = state.phase === "stopped" || state.phase === "failed";
	if (!state.text && streaming) {
		// Nothing revealed yet — just the blinking caret so the card reads as live.
		return (
			<div className="consult-answer">
				<span className="caret" />
			</div>
		);
	}
	if (!state.text) return null;
	return (
		<div className={`consult-answer${halted ? " is-halted" : ""}`}>
			<div className="md">
				<MarkdownRenderer answer streaming={streaming}>{state.text}</MarkdownRenderer>
			</div>
			{streaming && <span className="caret" />}
		</div>
	);
}

/** "8 Jul 2026" from an ISO string, or null. */
function formatIsoDate(iso: string | null): string | null {
	return formatAsOfDate(iso);
}

/**
 * Stacked-consult history (§8.4): the earlier COMPLETED exchanges, oldest-first,
 * each a collapsed disclosure of its question + answer. The latest (current)
 * exchange stays expanded in the card body below — these are the context above
 * it. A per-exchange "as of" date shows when it differs from its neighbour (drift,
 * §8.5). Renders nothing when there is no prior exchange.
 */
function ConsultHistory({ exchanges }: { exchanges: ConsultExchange[] }) {
	if (exchanges.length === 0) return null;
	return (
		<div className="consult-history">
			{exchanges.map((exchange, index) => {
				const prev = index > 0 ? exchanges[index - 1] : null;
				const fpr = exchange.l1bFingerprint ? `${exchange.l1bFingerprint.algorithm}:${exchange.l1bFingerprint.value}` : null;
				const prevFpr = prev?.l1bFingerprint ? `${prev.l1bFingerprint.algorithm}:${prev.l1bFingerprint.value}` : null;
				const drifted = index > 0 && fpr !== prevFpr;
				const asOf = drifted ? formatIsoDate(exchange.asOfCheckpointAt) : null;
				return (
					<details className="consult-history-item" key={index}>
						<summary>
							<span className="hx-num">Exchange {index + 1}</span>
							<span className="hx-q">{exchange.question}</span>
							{asOf && <span className="hx-asof">memory updated · as of {asOf}</span>}
						</summary>
						<div className="consult-answer">
							<div className="md">
								<MarkdownRenderer answer>{exchange.answer}</MarkdownRenderer>
							</div>
						</div>
					</details>
				);
			})}
		</div>
	);
}

/**
 * The done-card follow-up input (§8.2): "the CARD is the conversation with the
 * room." Submitting asks the SAME room a follow-up that builds on the stack. A
 * composer @-mention, by contrast, always starts a fresh consult (§8.2/§8.3).
 */
function ConsultFollowUp({ speaker, onFollowUp }: { speaker: string; onFollowUp: (question: string) => boolean }) {
	const [draft, setDraft] = useState("");
	const submit = () => {
		const question = draft.trim();
		if (!question) return;
		// Only clear the draft when the follow-up was accepted — a rejection
		// (socket down, reducer refused) must not eat the user's typed question
		// (same rule as the composer's consult path).
		if (onFollowUp(question)) setDraft("");
	};
	return (
		<div className="consult-followup">
			<input
				className="consult-followup-input"
				type="text"
				value={draft}
				placeholder="Your question…"
				aria-label={`Follow up with ${speaker}`}
				onChange={(e) => setDraft(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && !e.shiftKey) {
						e.preventDefault();
						submit();
					}
				}}
			/>
			<button className="rs-btn btn" type="button" onClick={submit} disabled={!draft.trim()}>
				Ask a follow-up
			</button>
		</div>
	);
}

/**
 * The docked consult surface (variant A): the expanded card, or — when
 * minimized — the folded pill. Renders nothing when there is no consult.
 */
export function ConsultDock({ state, roomGone = false, onMinimize, onOpen, onStop, onDismiss, onTransfer, onFollowUp, onAskAgain }: ConsultDockProps) {
	if (state.phase === "none") return null;

	const speaker = consultSpeaker(state, roomGone);
	const owner = consultOwner(state, roomGone);

	if (state.minimized) {
		let pill: ReactNode;
		if (state.phase === "streaming") {
			pill = (
				<>
					<span className="spin" /> <span className="who">{speaker}</span> consulting…
				</>
			);
		} else if (state.phase === "done") {
			// The pulsing lila dot IS the ready signal — no "answer ready" text.
			pill = (
				<>
					<span className="ready-dot" /> <span className="who">{speaker}</span> <span className="open-hint">Open</span>
				</>
			);
		} else if (state.phase === "stopped") {
			pill = (
				<>
					<span className="who">{speaker}</span> consult stopped
				</>
			);
		} else {
			pill = (
				<>
					<span className="who">{speaker}</span> consult failed <span className="open-hint">Open</span>
				</>
			);
		}
		return (
			<div className="consult-dock consult-fold">
				<button className="fold-pill" type="button" onClick={onOpen} title="Open the consult">
					{pill}
				</button>
			</div>
		);
	}

	const headerTools = (
		<button className="rs-btn rs-btn-icon rs-btn-sm mini-btn" type="button" onClick={onMinimize} title="Minimize. The consult keeps running." aria-label="Minimize consult">
			–
		</button>
	);

	// Stacked consult (§8.1): the completed-and-superseded earlier exchanges shown
	// as history above the current one; whether follow-up / transfer are offered.
	const showFollowUp = canFollowUp(state);
	const showTransfer = canTransferConsult(state);
	const hasDrift = consultHasDrift(state);

	let subline: ReactNode;
	let footerMeta: ReactNode;
	let footerActions: ReactNode;
	const notices: ReactNode[] = [];

	if (state.phase === "streaming") {
		subline = consultSourceLine(owner, state.asOfCheckpointAt);
		footerMeta = (
			<span className="consult-status">
				<span className="spin" /> consulting…
			</span>
		);
		footerActions = (
			<button className="rs-btn rs-btn-sm btn" type="button" onClick={onStop} title="Stop the answer: what has arrived stays">
				Stop
			</button>
		);
	} else if (state.phase === "done") {
		// The as-of date lives in the subline ONLY: the
		// header already carries the source line, so the footer
		// repeats nothing. The raw L1b fingerprint is machine provenance — it
		// stays in state for the MR-5 handoff block but is not rendered. §8.5: the
		// subline always shows the LATEST as-of (the current exchange's).
		subline = consultSourceLine(owner, state.asOfCheckpointAt);
		footerMeta = undefined;
		footerActions = (
			<>
				<button className="rs-btn rs-btn-sm btn" type="button" onClick={onDismiss} title="Discard this consult: nothing enters the conversation">
					Dismiss
				</button>
				<button className="rs-btn rs-btn-primary rs-btn-sm btn" type="button" onClick={onTransfer} title="Bring this exchange into the room's conversation">
					Add to this conversation
				</button>
			</>
		);
		if (state.warnings.length > 0) {
			// Deliberate deviation from spec §4.3 ("warning surfaces on the card
			// subline"): a room-specific warning (e.g. the needs_absorb memory-lag
			// note) reads more clearly as a standalone ⚠ notice than appended to the
			// provenance subline, which is already a full sentence. Same information,
			// clearer placement.
			notices.push(
				<div className="consult-warning" role="status" key="warnings">
					{state.warnings.map((w, i) => (
						<div key={i}>⚠ {said(w)}</div>
					))}
				</div>,
			);
		}
	} else {
		// stopped / failed — subline names it plainly; body keeps partial text
		// greyed. §8.1: a failed/stopped FOLLOW-UP preserves the stack, so Transfer
		// is still offered (footer below) and the follow-up input re-enables; only
		// exchange 1 failing (empty stack) keeps the dismiss-only footer.
		// A room gone meanwhile: the server's words for it name the room's id, so they wait for the list to have the room.
		if (state.phase === "failed") subline = roomGone ? `${ROOM_GONE}.` : state.failureRead === "listed" && state.errorMessage ? said(state.errorMessage) : "Consult failed.";
		else subline = state.errorMessage ? said(state.errorMessage) : "Consult stopped.";
		// A card cut by the time limit says to ask again: its button does, and is the one to press.
		const askAgain = askAgainOf(state, roomGone) !== null;
		footerActions = (
			<>
				<button className="rs-btn rs-btn-sm btn" type="button" onClick={onDismiss} title="Discard this consult: nothing enters the conversation">
					Dismiss
				</button>
				{showTransfer && (
					<button className={`rs-btn${askAgain ? "" : " rs-btn-primary"} rs-btn-sm btn`} type="button" onClick={onTransfer} title="Bring this exchange into the room's conversation">
						Add to this conversation
					</button>
				)}
				{askAgain && (
					<button className="rs-btn rs-btn-primary rs-btn-sm btn" type="button" onClick={onAskAgain} disabled={state.runningElsewhere !== null} title={state.runningElsewhere !== null ? said(CONSULT_ALREADY_RUNNING) : "Ask the same question again"}>
						Ask again
					</button>
				)}
			</>
		);
	}

	// §8.5: when fingerprints differ across the stack, one inline drift notice
	// (verbatim wording). Shown once, above the follow-up input / footer.
	if (hasDrift) {
		notices.unshift(
			<div className="consult-warning consult-drift" role="status" key="drift">
				{speaker}'s memory changed between your questions. Later answers read the updated memory.
			</div>,
		);
	}
	const notice = notices.length ? <>{notices}</> : undefined;

	// §8.2/§8.6: the follow-up input (above Dismiss/Transfer). When the budget
	// ceiling is hit (§8.6) the input is replaced by the "no longer fits" state.
	// A FRESH consult can also overflow (B's memory alone exceeds the budget) —
	// there is no conversation and nothing to transfer, so the copy must not
	// promise either.
	let followUpSlot: ReactNode;
	if (state.overflow) {
		followUpSlot = (
			<div className="consult-overflow" role="status">
				{state.exchanges.length > 0
					? <>these questions no longer fit in {speaker}'s context: add what you have to this conversation and start fresh</>
					: <>this consult doesn't fit in {speaker}'s context: {speaker}'s memory is too large to consult right now</>}
			</div>
		);
	} else if (showFollowUp) {
		followUpSlot = <ConsultFollowUp speaker={speaker} onFollowUp={onFollowUp} />;
	}

	return (
		<div className="consult-dock">
			<DelegationCard
				speaker={<span className="consult-chip">{speaker}</span>}
				subline={subline}
				headerTools={headerTools}
				historySlot={<ConsultHistory exchanges={state.exchanges} />}
				question={state.question ? { label: "Question", text: state.question } : undefined}
				body={<ConsultAnswer state={state} />}
				notice={notice}
				followUpSlot={followUpSlot}
				footerMeta={footerMeta}
				footerActions={footerActions}
			/>
		</div>
	);
}
