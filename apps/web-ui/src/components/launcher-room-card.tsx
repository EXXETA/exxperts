import { dayInWords } from "../message-time";
import { clockTime } from "../clock";
import type { RoomActivityMark } from "../room-row-words";
import type { HTMLAttributes } from "react";
import { NOTHING_TO_MAINTAIN_SENTENCE, nothingToMaintain } from "../memory-surface-copy";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import { roomControls } from "../../../web-server/src/shared-room-label";
import { plural } from "../words";

export type { RoomActivityMark };
export type LauncherRoomMaintainTarget = { agentId: PersistentAgentId; displayName: string };

function compactDateTime(value: string | null | undefined): string {
	if (!value) return "none yet";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	const day = dayInWords(date, undefined, { month: "short", day: "numeric" });
	return `${day}, ${clockTime(date)}`;
}

function checkpointAgo(value: string | null | undefined): { label: string; title: string } | null {
	if (!value) return null;
	const then = new Date(value).getTime();
	if (Number.isNaN(then)) return null;
	const s = Math.max(0, Math.round((Date.now() - then) / 1000));
	const label = s < 45 ? "just now" : s < 3600 ? plural(Math.round(s / 60), "{n}m ago|{n}m ago") : s < 86400 ? plural(Math.round(s / 3600), "{n}h ago|{n}h ago") : plural(Math.round(s / 86400), "{n}d ago|{n}d ago");
	return { label, title: compactDateTime(value) };
}

/** The memory line's count, in Maintain's own word: what the person can do next. */
function toMemorizeLabel(count: number): string {
	return count === 0 ? "nothing to memorize" : `${count} to memorize`;
}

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

/** The first page's heading while no AI is set up, above noModelSentence's line: a shared server's member can't connect one. */
export function connectCardHeading(role: "member" | "admin" | null): string {
	return role === "member" ? "No AI is set up yet" : "Connect an AI to get started";
}

/** Where the room's live session is, as its tile and the sidebar's row read it. */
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

/** A room as it is known without its server: what it was at when last read may be over, or go on. Its turn stays in flight, or a task cut off here would read as one that didn't finish. */
export function withoutWork(status: PersistentAgentStatus): PersistentAgentStatus {
	const works = status.activeThread?.working === true || status.longJob?.is === "works" || !!status.activeLock;
	if (!works) return status;
	return { ...status, activeLock: null, activeThread: status.activeThread && { ...status.activeThread, working: false }, longJob: status.longJob?.is === "works" ? undefined : status.longJob, stepNow: undefined };
}

/** The tile's mark, read by the sidebar's row too, so both always say the same of a room. */
export function roomActivityMark(status: PersistentAgentStatus | null | undefined, backgroundReady: boolean, sharedServer: boolean): RoomActivityMark | null {
	// Only the person who can answer is told; everyone else in the room still reads Answering.
	if (status?.waitsForYou === true) return "input-needed";
	const { lockedElsewhere, answeringInBackground } = roomActivity(status, sharedServer);
	if (answeringInBackground) return "answering";
	// A long job works and ends without the room's chat: its row says so as it does for an answer.
	if (status?.longJob?.is === "works") return "answering";
	if (lockedElsewhere) return "locked";
	return backgroundReady || status?.longJob ? "answer-ready" : null;
}

/** The conversation left open in the room, which Memorize doesn't wait for. */
const hasOpenConversation = (status: PersistentAgentStatus): boolean =>
	!(status.activeThread?.preparedByBoundary ?? status.activeThread?.preparedByCheckpoint) && (status.runtime.state === "standby" || status.runtime.state === "active") && !!status.runtime.activeThreadId;

/** A room that holds as many remembered conversations as it can starts no new one before Memorize; one with messages still resumes. */
export const memoryIsFull = (status: PersistentAgentStatus): boolean =>
	status.status === "needs_absorb" && (status.recentContext?.fullEntries ?? 0) >= (status.recentContext?.blockCap ?? 20) && !(hasOpenConversation(status) && (status.activeThread?.hasUserVisibleTurns ?? true));

/** On a shared server a room's memory is kept up by hand: what waits to be memorized, and Maintain. */
export function MemoryByHand({ status, label, full, purging, inert, onMaintain }: { status: PersistentAgentStatus; label: string; full: boolean; purging: boolean; inert: HTMLAttributes<HTMLElement>; onMaintain: (target: LauncherRoomMaintainTarget) => void }) {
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
