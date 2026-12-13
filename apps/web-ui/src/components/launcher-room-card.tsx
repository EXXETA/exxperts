import type { HTMLAttributes } from "react";
import { appRouteHash, followLink } from "../app-route";
import { ROOM_ARRANGE_MOVE_EARLIER, ROOM_ARRANGE_MOVE_LATER } from "../home-room-arrange";
import { NOTHING_TO_MAINTAIN_SENTENCE, nothingToMaintain, rememberGone } from "../memory-surface-copy";
import { useRemoteClientContext } from "../remote-client-context";
import { ANSWER_READY_MARK, ANSWERING_MARK, INPUT_NEEDED_MARK } from "../turn-running-words";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import { shownRoomName } from "../../../web-server/src/room-name";
import { MENTIONED_MARK, roomControls, sharedRoomLabel } from "../../../web-server/src/shared-room-label";
import { agoOf } from "../home-rooms";
import { ChevronDownIcon, GearIcon } from "./icons";

export type LauncherRoomMaintainTarget = { agentId: PersistentAgentId; displayName: string };

function compactDateTime(value: string | null | undefined): string {
	if (!value) return "none yet";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
	const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
	return `${day}, ${time}`;
}

function checkpointAgo(value: string | null | undefined): { label: string; title: string } | null {
	if (!value) return null;
	const t = new Date(value).getTime();
	if (Number.isNaN(t)) return null;
	const s = Math.max(0, Math.round((Date.now() - t) / 1000));
	const label = s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
	return { label, title: compactDateTime(value) };
}

/** When the room was last used, under its name on its door; a room never used has no line. */
export function usedLine(lastUsedAt: string | null | undefined): string | null {
	if (!lastUsedAt) return null;
	const ago = agoOf(lastUsedAt);
	return `Used ${ago.charAt(0).toLowerCase()}${ago.slice(1)}`;
}

/** The memory line's count, in Maintain's own word: what the person can do next. */
function toMemorizeLabel(count: number): string {
	return count === 0 ? "nothing to memorize" : `${count} to memorize`;
}

export type PersistentAgentCardProps = {
	status: PersistentAgentStatus;
	duplicateDisplayName?: boolean;
	/** Opens the room as its row in the sidebar does: where it can't open, the app says why. */
	onOpen: (roomId: PersistentAgentId) => void;
	onMaintain: (target: LauncherRoomMaintainTarget) => void;
	onOpenSettings: () => void;
	/** A response finished in this room after the user left it. */
	backgroundReady?: boolean;
	/** A purge for this room is in flight: every door into the room closes until it resolves. */
	purging?: boolean;
	/** All rooms is in arrange mode: nothing on the card can be pressed or reached, and it is moved as a whole by the grid. */
	arranging?: boolean;
	/**
	 * While arranging, the card's two arrows: each moves the room one place,
	 * null where it cannot (an end, a save in flight). They sit outside the
	 * inert part, each with its name, and are for a pointer or a finger: not
	 * Tab stops (the card is one, moved by the arrow keys), and a press on them
	 * never starts a carry.
	 */
	arrangeArrows?: { onEarlier: (() => void) | null; onLater: (() => void) | null };
};

/** The words for a room state, on Room settings' status pill. */
export const ROOM_STATE_BADGE: Record<"standby" | "live" | PersistentAgentStatus["status"], string> = {
	standby: "Standby",
	live: "Live",
	missing: "Missing",
	ready: "Ready",
	needs_absorb: "Memorize due",
	error: "Error",
};

/** Maintain is open whenever the room is ready and has something to maintain: an open conversation, here or elsewhere, never locks it. */
export function roomCanMaintain(status: PersistentAgentStatus | null | undefined, purging = false): boolean {
	return !!status && status.exists && !purging && (status.status === "ready" || status.status === "needs_absorb") && !nothingToMaintain(status.memoryStatus);
}

/** What a room with no model to run asks for, by who is asking: on a shared server nobody signs in, and only the admin adds a model. */
export function noModelSentence(role: "member" | "admin" | null): string {
	return role === "member" ? "Ask your admin to add a model in Settings, AI models." : role === "admin" ? "Add an API key or a gateway in Settings, AI models." : "Sign in to an AI provider in Settings, AI models.";
}

/** Empty Home's heading while no AI is set up, above noModelSentence's line: a shared server's member can't connect one. */
export function connectCardHeading(role: "member" | "admin" | null): string {
	return role === "member" ? "No AI is set up yet" : "Connect an AI to get started";
}

/** Where the room's live session is, as the card and the sidebar's row read it. */
export function roomActivity(status: PersistentAgentStatus | null | undefined, sharedServer: boolean): { lockedByScheduler: boolean; lockedElsewhere: boolean; answeringInBackground: boolean } {
	const lockSurface = status?.activeLock?.surface;
	const lockedByScheduler = lockSurface === "scheduler";
	// On a shared server every page on a room shares its one live session: only a scheduled task keeps a page out.
	const lockedElsewhere = !!status?.activeLock && (!sharedServer || lockedByScheduler);
	// A web lock plus a running turn means the response is still being written
	// (left mid-generation, or live in another window) — either way it lands in
	// the conversation, so the badge and note say that instead of "open in
	// another browser session".
	const answeringInBackground = sharedServer ? !lockedByScheduler && !!status?.activeThread?.working : lockedElsewhere && lockSurface === "web" && !!status?.activeThread?.working;
	return { lockedByScheduler, lockedElsewhere, answeringInBackground };
}

/** The one mark a room's card shows about what it is doing, first that applies: the person's answer is waiting, it is answering, it is held elsewhere, or an answer finished after they left. */
export type RoomActivityMark = "input-needed" | "answering" | "locked" | "answer-ready";

/** The card's mark, read by the sidebar's row too, so both always say the same of a room. */
export function roomActivityMark(status: PersistentAgentStatus | null | undefined, backgroundReady: boolean, sharedServer: boolean): RoomActivityMark | null {
	// Only the person who can answer is told; everyone else in the room still reads Answering.
	if (status?.waitsForYou === true) return "input-needed";
	const { lockedElsewhere, answeringInBackground } = roomActivity(status, sharedServer);
	if (answeringInBackground) return "answering";
	if (lockedElsewhere) return "locked";
	return backgroundReady ? "answer-ready" : null;
}

/**
 * A room as a door with its name on it. What waits inside is its light: the
 * door stands ajar when an answer or a question is there (07-room-cards.css).
 * One link over the whole door opens it.
 */
export function PersistentAgentCard({ status, duplicateDisplayName = false, onOpen, onMaintain, onOpenSettings, backgroundReady = false, purging = false, arranging = false, arrangeArrows }: PersistentAgentCardProps) {
	// React 18 knows no `inert` prop: the attribute is passed as a string.
	const inertWhileArranging = arranging ? ({ inert: "", "aria-hidden": true } as HTMLAttributes<HTMLElement>) : {};
	const remoteContext = useRemoteClientContext();
	const onSharedServer = remoteContext.sharedServer;
	const label = shownRoomName(status.displayName) || status.id;
	const broken = !status.exists || status.status === "missing" || status.status === "error" || status.errors.length > 0;
	const mark = roomActivityMark(status, backgroundReady, onSharedServer);
	const { lockedByScheduler } = roomActivity(status, onSharedServer);
	const markWords = !mark ? undefined : mark === "input-needed" ? INPUT_NEEDED_MARK : mark === "answering" ? ANSWERING_MARK : mark === "answer-ready" ? ANSWER_READY_MARK : lockedByScheduler ? "Working on a task" : "Open elsewhere";
	const full = !rememberGone(remoteContext) && memoryIsFull(status);
	const shut = purging || full;
	// A door that may not open, its files damaged or its model unable to answer, does not swing open when pointed at.
	const cantOpen = status.exists && (broken || (!!status.models && !status.models.conversation.effective));
	const used = usedLine(status.lastUsedAt);
	return (
		<article className={`persistent-agent-card room-door${arranging ? " arranging" : ""}${cantOpen ? " cant-open" : ""}`}>
			{!broken && <a className="door-link" {...inertWhileArranging} draggable={false} role="link" aria-label={`Open ${label}`} aria-disabled={shut || undefined} title={purging ? "This room is being deleted." : [markWords, duplicateDisplayName && `Room id ${status.id}`].filter(Boolean).join(", ") || undefined} href={shut ? undefined : appRouteHash({ screen: "room", agentId: status.id })} onClick={shut ? undefined : (event) => followLink(event, () => onOpen(status.id))} />}
			<div className="door-leaf">
				<h2>{sharedRoomLabel(label, status.sharing)}</h2>
				{used && <p className="door-used">{used}</p>}
				{status.sharing?.isNew && <span className="persistent-agent-badge room-new-mark">New</span>}
				{status.sharing?.mentioned && <span className="persistent-agent-badge room-new-mark room-mentioned-mark">{MENTIONED_MARK}</span>}
				{broken ? <p className="door-broken">This room can't be opened: its files are missing or damaged.</p> : (
					<>
						<span className={`door-handle${mark ? ` is-${mark === "locked" && lockedByScheduler ? "answering" : mark}` : ""}`}>{markWords && <span className="sr-only">{markWords}</span>}</span>
						{!rememberGone(remoteContext) && <MemoryByHand status={status} label={label} full={full} purging={purging} inert={inertWhileArranging} onMaintain={onMaintain} />}
					</>
				)}
				{/* Every room's settings are on its door, for every role: each pane says what this person may change. */}
				{status.exists && <button type="button" {...inertWhileArranging} className="rs-btn rs-btn-icon rs-btn-sm card-gear-btn" aria-label="Room settings" title="Room settings" disabled={purging} onClick={onOpenSettings}><GearIcon size={15} /></button>}
			</div>
			{arrangeArrows && (
				// The press stops here: the slot around the card would take it as the start of a carry.
				<div className="room-arrange-arrows" onPointerDown={(event) => event.stopPropagation()}>
					<button type="button" tabIndex={-1} className="rs-btn rs-btn-icon rs-btn-sm room-arrange-arrow is-earlier" aria-label={ROOM_ARRANGE_MOVE_EARLIER} title={ROOM_ARRANGE_MOVE_EARLIER} disabled={!arrangeArrows.onEarlier} onClick={arrangeArrows.onEarlier ?? undefined}><ChevronDownIcon /></button>
					<button type="button" tabIndex={-1} className="rs-btn rs-btn-icon rs-btn-sm room-arrange-arrow is-later" aria-label={ROOM_ARRANGE_MOVE_LATER} title={ROOM_ARRANGE_MOVE_LATER} disabled={!arrangeArrows.onLater} onClick={arrangeArrows.onLater ?? undefined}><ChevronDownIcon /></button>
				</div>
			)}
		</article>
	);
}

/** The conversation left open in the room, which Memorize doesn't wait for. */
const hasOpenConversation = (status: PersistentAgentStatus): boolean =>
	!(status.activeThread?.preparedByBoundary ?? status.activeThread?.preparedByCheckpoint) && (status.runtime.state === "standby" || status.runtime.state === "active") && !!status.runtime.activeThreadId;

/** A room that holds as many remembered conversations as it can starts no new one before Memorize; one with messages still resumes. */
const memoryIsFull = (status: PersistentAgentStatus): boolean =>
	status.status === "needs_absorb" && (status.recentContext?.fullEntries ?? 0) >= (status.recentContext?.blockCap ?? 20) && !(hasOpenConversation(status) && (status.activeThread?.hasUserVisibleTurns ?? true));

/** On a shared server a room's memory is kept up by hand: what waits to be memorized, and Maintain. */
function MemoryByHand({ status, label, full, purging, inert, onMaintain }: { status: PersistentAgentStatus; label: string; full: boolean; purging: boolean; inert: HTMLAttributes<HTMLElement>; onMaintain: PersistentAgentCardProps["onMaintain"] }) {
	const memory = status.memoryStatus, waiting = memory?.recentContextCount ?? 0, cap = status.recentContext?.blockCap ?? 20;
	const level = memory?.recentContextLevel ?? "unknown";
	const due = level === "hard_cap" || level === "approaching_soft_cap" || level === "at_soft_cap" || status.status === "needs_absorb";
	const severity = full ? "hard" : due ? "soft" : "none";
	const saved = checkpointAgo(memory?.lastCheckpointAt);
	const savedWords = saved ? `memory saved ${saved.label}` : "no memories saved yet";
	const canMaintain = roomCanMaintain(status, purging);
	return (
		<div className={`door-memory mem-${severity}`}>
			{severity !== "none" && !hasOpenConversation(status) && <span className={`persistent-agent-badge mem-${severity}`}>{full ? "Memorize now" : level === "hard_cap" ? "Memorize due" : "Memorize soon"}</span>}
			{!memory ? <div>Memory status unavailable</div> : typeof memory.recentContextHardCap === "number" && memory.recentContextHardCap > 0 ? (
				<div className="memory-meter" title={`Conversations you remembered but have not memorized yet: ${waiting} of the ${cap} this room can hold. Memorize turns them into lasting notes.`}>
					<span className="memory-meter-checkpoint" title={saved?.title}>{savedWords}</span>
					<span className="memory-meter-label">{toMemorizeLabel(waiting)}</span>
					<div className="memory-meter-track" role="progressbar" aria-valuemin={0} aria-valuemax={cap} aria-valuenow={waiting} aria-label={`Conversations to memorize: ${waiting} of ${cap}`}>
						<div className="memory-meter-fill" style={{ width: `${Math.min(waiting / cap, 1) * 100}%` }} />
					</div>
				</div>
			) : <div className="memory-meter-checkpoint" title={saved?.title}>{toMemorizeLabel(waiting)} · {savedWords}</div>}
			{full && <p className="persistent-agent-full-line">Memorize from Maintain to start a new conversation.</p>}
			{roomControls(status.sharing).changes && <button type="button" {...inert} className="rs-btn rs-btn-quiet rs-btn-sm inline-action" disabled={!canMaintain} title={canMaintain ? `Memorize the remembered conversations, or tidy what ${label} knows.` : nothingToMaintain(memory) ? NOTHING_TO_MAINTAIN_SENTENCE : undefined} onClick={() => onMaintain({ agentId: status.id, displayName: label })}>Maintain</button>}
		</div>
	);
}
