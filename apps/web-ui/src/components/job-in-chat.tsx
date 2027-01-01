import { createContext, Fragment, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { doWithJob, jobActive, readRoomJobs, type RoomJob, useRoomJobs } from "../room-jobs";
import { useRoomReadOnly } from "../room-read-only";
import type { ChatItem } from "../types";
import { tasksLeft } from "../nothing-opened";
import { stepOfAsked, type TaskLeft } from "../../../web-server/src/room-jobs/left-unset";
import { TASK_OFFER_TOOL } from "../../../web-server/src/room-jobs/task-offer";
import { ROOM_OFFER_TOOL } from "../../../web-server/src/room-jobs/room-offer";
import type { WrittenWhen } from "../../../web-server/src/room-jobs/task-from-words";
import { behind } from "../voice/call-fold";
import { eventOffers } from "../everyday-apps/event-offer";
import { MailWaitCard } from "../everyday-apps/mail-wait-card";
import { WHEN_MAIL_COMES } from "../../../web-server/src/everyday-apps/mail-wait-offer";
import { FolderWaitCard } from "../folder-waits/folder-wait-card";
import { WHEN_FILE_ARRIVES } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { CheckIcon } from "./icons";
import { CarryOn, DeleteReport, hasReport, JobRow } from "./room-jobs";
import { reminderCame } from "./scheduled-prompt-line";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { TaskOfferCard } from "./task-offer";
import { TaskChangeCard, type Undoes } from "./task-change";
import { RoomOfferCard } from "./room-offer";
import { TASK_CHANGE_TOOL } from "../../../web-server/src/scheduled-task-change";

/* A long job that ended stands in the chat at the moment it ended, as an answer does: at the bottom when it is news, and there
   for good once read. The place comes from the clock, so a job started on Scheduled has one too, and nothing is saved in the chat. */

/** What the parts of one chat on screen tell each other. */
const listeners = new Set<() => void>();
let room: string | null = null;
/** When each part of the chat on screen begins: an older part drawn above ends where the next one starts. */
let begins: readonly number[] = [];
let placed: ReadonlySet<string> = new Set();
const changed = () => { for (const listener of listeners) listener(); };
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Whose messages these are, where that room isn't open yet: while it opens, the room left still is, and its tasks say nothing about these. */
export const RoomOfMessages = createContext<string | undefined>(undefined);
const useRoomHere = (): string | null => {
	const open = useSyncExternalStore(watch, () => room);
	// The open chat's files name its room from the first moment on, and as long as it stands: `open` alone comes a moment later, and is gone while the page is busy.
	const chat = useContext(OpenRoomFile)?.roomId;
	return useContext(RoomOfMessages) ?? chat ?? open;
};

/** Says which room's chat is on screen. */
export function useRoomOfJobs(roomId: string): void {
	useLayoutEffect(() => {
		room = roomId;
		changed();
		return () => { if (room === roomId) room = null; seenAtWork.clear(); };
	}, [roomId]);
}

/** The jobs that stand in the chat now. */
export const usePlacedJobs = (): ReadonlySet<string> => useSyncExternalStore(watch, () => placed);

/** When a job has its place in the chat: as it ended, or as the change it works on was asked for. None while its first result is still to come. */
const placeOf = (job: RoomJob): number | undefined => job.endedAt ?? (jobActive(job) && job.result ? job.said?.at(-1)?.at : undefined);

// The jobs seen at work on this page: one of them that has its place in the chat now has just ended.
const seenAtWork = new Set<string>();
type Landed = (card: HTMLElement, whole: boolean) => void;
const landings = new Set<Landed>();
/** Told the card of a job that ended while its chat is on screen, and that of a task under an answer that just ended: `whole`, because its buttons stand at its foot. */
export const onJobLanded = (listener: Landed) => { landings.add(listener); return () => { landings.delete(listener); }; };

// Whether the person talks with the room now: they listen, so what stands on the screen isn't read by that.
let talking = false;
export function useTalking(now: boolean): void {
	useLayoutEffect(() => {
		talking = now;
		changed();
		return () => { talking = false; };
	}, [now]);
}
/** The cards out of sight, by their job's id: a report among them that nobody has read is pointed to (ReportPointer). */
let outOfSight: ReadonlySet<string> = new Set();
const setOutOfSight = (id: string, out: boolean) => {
	if (outOfSight.has(id) === out) return;
	outOfSight = new Set(out ? [...outOfSight, id] : [...outOfSight].filter((one) => one !== id));
	changed();
};
/** A report that comes in glides into view: only one still out of sight after that is. */
const SETTLES_MS = 700;

/** Right above the message box, and above a call: a report that is ready while its card is out of sight, and the way to it. */
export function ReportPointer({ jobs }: { jobs: readonly RoomJob[] }) {
	const hidden = useSyncExternalStore(watch, () => outOfSight);
	const readOnly = useRoomReadOnly();
	const ready = readOnly ? [] : jobs.filter((job) => !job.seen && hasReport(job) && hidden.has(job.id)).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
	const first = ready[0];
	if (!first) return null;
	const show = () => document.querySelector(`.job-in-chat[data-job="${CSS.escape(first.id)}"]`)?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
	return (
		<div className="job-pointer" role="status">
			<CheckIcon size={14} />
			<span>{ready.length > 1 ? `${ready.length} reports are ready` : <>The report “{first.name}” is ready</>}</span>
			<button type="button" className="rs-btn rs-btn-sm" onClick={show}>Show</button>
		</div>
	);
}

// Whether the person or its news opened each, kept as the chat is drawn anew.
const opened = new Map<string, boolean>();

function JobHere({ job, news }: { job: RoomJob; news: boolean }) {
	const readOnly = useRoomReadOnly();
	const at = useRef<HTMLUListElement>(null);
	const key = `${job.id} ${job.endedAt ?? ""}`;
	const [open, setOpen] = useState(() => opened.get(key) ?? (news && job.state !== "stopped"));
	useEffect(() => { opened.set(key, open); }, [key, open]);
	// Opened by a press low on the screen, it would open out of sight, behind the message box: its first line comes to the top.
	const pressed = useRef(false);
	useLayoutEffect(() => {
		if (!open || !pressed.current) return;
		pressed.current = false;
		const row = at.current?.getBoundingClientRect(), box = document.querySelector(".composer-box")?.getBoundingClientRect();
		if (row && row.bottom > (box?.top ?? window.innerHeight)) at.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
	}, [open]);
	useLayoutEffect(() => {
		placed = new Set([...placed, job.id]);
		changed();
		return () => {
			placed = new Set([...placed].filter((id) => id !== job.id));
			changed();
		};
	}, [job.id]);
	const works = jobActive(job);
	useEffect(() => {
		if (works || !seenAtWork.delete(job.id) || !at.current) return;
		for (const landed of landings) landed(at.current, false);
	}, [works, job.id]);
	// Read once it was on screen for a moment, in a window the person looks at.
	const unread = !job.seen && !jobActive(job) && !readOnly;
	const listens = useSyncExternalStore(watch, () => talking);
	useEffect(() => {
		if (!unread || !at.current) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const watcher = new IntersectionObserver(([entry]) => {
			clearTimeout(timer);
			if (entry?.isIntersecting) setOutOfSight(job.id, false);
			else timer = setTimeout(() => setOutOfSight(job.id, true), SETTLES_MS);
		});
		watcher.observe(at.current);
		return () => {
			clearTimeout(timer);
			watcher.disconnect();
			setOutOfSight(job.id, false);
		};
	}, [unread, job.id]);
	const newest = useRef(job);
	newest.current = job;
	useEffect(() => {
		if (!unread || listens || !at.current) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const watcher = new IntersectionObserver(([entry]) => {
			clearTimeout(timer);
			if (entry?.isIntersecting) timer = setTimeout(() => { if (!document.hidden) void doWithJob(newest.current, { do: "seen" }).catch(() => {}); }, 1_000);
		});
		const look = () => { watcher.disconnect(); if (at.current) watcher.observe(at.current); };
		look();
		document.addEventListener("visibilitychange", look);
		return () => {
			clearTimeout(timer);
			watcher.disconnect();
			document.removeEventListener("visibilitychange", look);
		};
	}, [unread, listens]);
	return <ul ref={at} className="job-in-chat" data-job={job.id}><JobRow job={job} may={!readOnly} open={open} onToggle={() => { pressed.current = !open; setOpen(!open); }} side={readOnly ? undefined : hasReport(job) ? <DeleteReport job={job} /> : (job.held || job.unstarted) && job.state === "stopped" && !open && <CarryOn job={job} />} inChat /></ul>;
}

/** What the person answered a job, in their own place in the chat: a word of theirs that went elsewhere has to be found again, above all one that went there by mistake. */
function AnswerHere({ job, said }: { job: RoomJob; said: NonNullable<RoomJob["said"]>[number] }) {
	return (
		<div className="bubble-row user job-answer">
			<div className="bubble-col user">
				<div className="bubble user">{said.words}</div>
				<p className="job-answer-to">Your answer to “{job.name}”: {said.question}</p>
			</div>
		</div>
	);
}

/** The jobs that ended in one turn of the chat: after `from`, and before `to`, or before the next part of the chat where it is the last turn of its own. */
function JobsHere({ from, to, first }: { from: number; to?: number; first: boolean }) {
	const starts = useSyncExternalStore(watch, () => begins);
	const roomId = useRoomHere();
	const shown = useRoomJobs();
	useLayoutEffect(() => {
		if (!first) return;
		begins = [...begins, from];
		changed();
		return () => {
			begins = begins.filter((_, at) => at !== begins.indexOf(from));
			changed();
		};
	}, [first, from]);
	useEffect(() => {
		for (const job of shown?.jobs ?? []) if (job.roomId === roomId && jobActive(job)) seenAtWork.add(job.id);
	}, [shown, roomId]);
	const until = to ?? Math.min(...starts.filter((start) => start > from), Number.POSITIVE_INFINITY);
	const jobs = (shown?.jobs ?? []).filter((job) => {
		const place = job.roomId === roomId && !job.scheduled ? placeOf(job) : undefined;
		return place !== undefined && place >= from && place < until;
	});
	const answers = (shown?.jobs ?? []).filter((job) => job.roomId === roomId && !job.scheduled).flatMap((job) => (job.said ?? []).filter((said) => said.question && !said.inRoom && said.at >= from && said.at < until).map((said) => ({ job, said })));
	const all = [...jobs.map((job) => ({ at: placeOf(job)!, node: <JobHere key={job.id} job={job} news={until === Number.POSITIVE_INFINITY || !job.seen} /> })), ...answers.map(({ job, said }) => ({ at: said.at, node: <AnswerHere key={`${job.id} ${said.at}`} job={job} said={said} /> }))];
	return <>{all.sort((a, b) => a.at - b.at).map(({ node }) => node)}</>;
}

/** Reads the jobs again as the chat starts or tells one, so its line shows at once. */
function JobStarted({ step }: { step: string }) {
	useEffect(() => { void readRoomJobs(); }, [step]);
	return null;
}

/** A scheduled task the room filled in for the person, under the answer that says so. */
function OfferHere({ offer, moved, stopped, saidBelow, replaced }: { /** The tasks a line further down was asked to switch off. */ stopped: ReadonlySet<unknown>; moved: ReadonlyMap<unknown, unknown>; /** The reminder came since, further down. */ saidBelow: boolean; /** A later card holds the change to this one, or the person took it away. */ replaced?: "changed" | "away"; offer: Extract<ChatItem, { kind: "tool" }> }) {
	const roomId = useRoomHere();
	const names = useRoomJobs()?.roomNames;
	const repeat = (offer.args as { repeat?: unknown } | undefined)?.repeat;
	const Card = repeat === WHEN_MAIL_COMES ? MailWaitCard : repeat === WHEN_FILE_ARRIVES ? FolderWaitCard : TaskOfferCard;
	// What the call left out and the server read in the person's words stands beside it (web-server task-offer-tool.ts).
	// A plain reminder is set already, in the person's own words, which stand here in place of the AI's.
	const set = offer.details?.set as { id: string } | undefined;
	// "Better on Thursday" before Create was pressed: the changed card in place of the one that waits.
	const instead = offer.details?.offer as object | undefined;
	const args = set ?? instead ?? (offer.details?.filled ? { ...(offer.args as object), ...offer.details.filled } : offer.args);
	// "Better on Thursday" for a task that is there: the card changes that one. A plain reminder is moved already, with `was` to undo it by.
	const change = offer.details?.change as { args: unknown; taskId: string; name: string; updatedAt: string; was?: Undoes } | undefined;
	if (offer.name === ROOM_OFFER_TOOL) return roomId && <RoomOfferCard key={roomId} step={offer.callId ?? offer.id} args={offer.args} made={offer.details?.made === true} replaced={replaced !== undefined} roomId={roomId} />;
	if (offer.details?.away !== undefined) return null;
	// With its own key no card goes on with what another room's tasks said.
	if (change) return roomId && <TaskChangeCard key={roomId} step={offer.callId ?? offer.id} args={change.args} moves task={change} was={change.was} roomId={roomId} roomName={names?.get(roomId) ?? "This room"} />;
	if (offer.name === TASK_CHANGE_TOOL && !instead) return roomId && <TaskChangeCard key={roomId} step={offer.callId ?? offer.id} args={offer.details?.args ?? offer.args} task={offer.details ?? {}} roomId={roomId} roomName={names?.get(roomId) ?? "This room"} />;
	return roomId && <Card key={roomId} step={offer.callId ?? offer.id} args={args} setAs={set?.id} movedAt={set && moved.get(set.id)} offBelow={set && stopped.has(set.id)} saidBelow={saidBelow} replaced={replaced} wrote={offer.details?.wrote as WrittenWhen | undefined} roomId={roomId} roomName={names?.get(roomId) ?? "This room"} />;
}

/** A reminder or a task the person asked for and the room set nothing up for: the same card, filled in by the app. */
function LeftToSet({ asked, left }: { asked: number; left: TaskLeft }) {
	const roomId = useRoomHere();
	const names = useRoomJobs()?.roomNames;
	return roomId && <TaskOfferCard key={roomId} step={stepOfAsked(asked)} args={null} left={left} roomId={roomId} roomName={names?.get(roomId) ?? "This room"} />;
}

/** What the room noted from the chat. */
const isNote = (item: ChatItem | undefined): boolean => item?.kind === "system" && item.learned !== undefined;

/** A task's card stands under words that tell the person to press it, and would else end up behind the message box as they are written. */
function OfferLands({ done, card }: { done: boolean; card: boolean }) {
	const at = useRef<HTMLSpanElement>(null);
	// Only an answer seen being written: a chat that is opened stands where it was left.
	const written = useRef(false);
	useEffect(() => {
		if (!done) { written.current = true; return; }
		if (!written.current || !card) return;
		written.current = false;
		// Once the answer's last words are laid out.
		const frame = requestAnimationFrame(() => {
			const offers = at.current?.parentElement?.querySelectorAll<HTMLElement>(":is(.task-offer, .task-line)");
			const last = offers?.[offers.length - 1];
			if (last) for (const landed of landings) landed(last, true);
		});
		return () => cancelAnimationFrame(frame);
	}, [done, card]);
	// Before the cards and only with one: what stands last in a turn is what the chat measures and spaces.
	return card ? <span ref={at} hidden /> : null;
}

/** Gives each turn of the chat its place for the jobs that ended in it, after everything else in the turn. `whole`: the chat with what its calls hold. */
export function placeJobs(items: readonly ChatItem[], whole: readonly ChatItem[], rendered: Array<{ index: number; node: ReactNode }>, finished: { has(id: string): boolean }, busy: boolean): void {
	const left = tasksLeft(whole, finished);
	const turns: Array<{ from: number; at: number }> = [];
	items.forEach((item, at) => {
		if (((item.kind === "user" && !item.steered) || (item.kind === "system" && item.call?.said)) && item.ts !== undefined) turns.push({ from: item.ts, at });
	});
	const replaced = new Map(items.flatMap(behind).flatMap((item) => (item.kind === "tool" && item.status === "done" && typeof item.details?.replaces === "string" ? [[item.details.replaces, item.details.away === undefined ? "changed" as const : "away" as const] as const] : [])));
	// Where a task stands since it was changed at once, by its id: the line of that change offers Undo, the one it was set on no more.
	const moved = new Map(items.flatMap(behind).flatMap((item) => {
		const change = item.kind === "tool" && item.status === "done" ? item.details?.change as { taskId?: unknown; updatedAt?: unknown; was?: unknown } | undefined : undefined;
		return change?.was ? [[change.taskId, change.updatedAt] as const] : [];
	}));
	const stopped = new Set(items.flatMap(behind).flatMap((item) => {
		const change = item.kind === "tool" && item.name === TASK_CHANGE_TOOL && item.status === "done" ? (item.details?.change ?? item.details) as { taskId?: unknown; args?: { stop?: unknown } } | undefined : undefined;
		return change?.args?.stop === true ? [change.taskId] : [];
	}));
	// Where each reminder came last, by its name.
	const came = new Map<unknown, number>(items.flatMap((item, at) => (reminderCame(item) ? [[item.task!.name, at] as const] : [])));
	turns.forEach(({ from, at }, turn) => {
		const next = turns[turn + 1];
		const end = next?.at ?? items.length;
		let host = rendered.length - 1;
		while (host >= 0 && rendered[host]!.index >= end) host -= 1;
		if (host < 0) return;
		// What a call set up stands under its line.
		const turnItems = items.slice(at, end).flatMap(behind);
		const unset = turnItems.filter((item) => item.kind === "user" && left.has(item.id)).at(-1) as Extract<ChatItem, { kind: "user" }> | undefined;
		const told = next ? undefined : [...turnItems].reverse().find((item) => item.kind === "tool" && (item.name === "start_job" || item.name === "check_jobs") && item.status === "done");
		// A node of its own, between the turn's last item and the next turn: inside the last item's node it would move on with
		// each new one, and a card it left would start over, folding every step the person had opened.
		const joins = items.flatMap((item, index) => (index > at && index < end && item.kind === "user" && item.steered ? [index] : []));
		const offersIn = (from: number, to: number) => items.slice(from, to).flatMap(behind).filter((item): item is Extract<ChatItem, { kind: "tool" }> => item.kind === "tool" && (item.name === TASK_OFFER_TOOL || item.name === TASK_CHANGE_TOOL || item.name === ROOM_OFFER_TOOL) && item.status === "done");
		const cards = (offers: ReturnType<typeof offersIn>) => offers.map((offer) => <OfferHere key={offer.id} offer={offer} moved={moved} stopped={stopped} saidBelow={(came.get((offer.details?.set as { name?: unknown } | undefined)?.name) ?? -1) > at} replaced={replaced.get(offer.callId ?? offer.id)} />);
		const offers = offersIn(joins.at(-1) ?? at, end);
		const last = turnItems.filter((item) => item.kind === "assistant" && item.text.trim() !== "").at(-1);
		// First what the room says, then what stands under it: a card that came before the words was pushed down by each of them.
		const said = next !== undefined || !busy || (last !== undefined && finished.has(last.id));
		// A card belongs to the answer that made it, so what was noted meanwhile stands under it.
		let answer = host;
		while (answer > 0 && isNote(items[rendered[answer]!.index]) && rendered[answer]!.index > at) answer -= 1;
		rendered.splice(answer + 1, 0, { index: Math.floor(rendered[answer]!.index) + 0.5, node: <Fragment key={`cards-of-${items[at]!.id}`}>{!next && <OfferLands done={last !== undefined && finished.has(last.id)} card={offers.length > 0 || !!unset} />}{said && eventOffers(turnItems)}{said && cards(offers)}{unset && <LeftToSet asked={unset.ts ?? from} left={left.get(unset.id)!} />}</Fragment> });
		rendered.splice(host + 2, 0, { index: end - 0.5, node: <Fragment key={`jobs-${items[at]!.id}`}><JobsHere key={from} from={from} to={next?.from} first={turn === 0} />{told && <JobStarted step={told.id} />}</Fragment> });
		// What the person added while the room answered stands under the cards that were there before it.
		joins.forEach((to, index) => {
			const before = offersIn(joins[index - 1] ?? at, to);
			if (before.length === 0) return;
			let place = rendered.length - 1;
			while (place >= 0 && rendered[place]!.index >= to) place -= 1;
			if (place >= 0) rendered.splice(place + 1, 0, { index: to - 0.5, node: <Fragment key={`cards-${items[to]!.id}`}>{cards(before)}</Fragment> });
		});
	});
}
