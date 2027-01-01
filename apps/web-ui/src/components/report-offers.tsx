import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { ReportOffer, ReportOfferAnswer } from "../../../web-server/src/scheduled-report-offers-view";
import { answerReportOffer, readReportOffers } from "../report-offers-api";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import { pollWhileShown } from "../visible-poll";
import { keepNow, useKeptState } from "./kept-state";
import { timingHere, whenWords } from "./scheduled-tasks";
import { dayLocale } from "../person-locale";
import { small } from "../words";

/* WHAT A ROOM OFFERS ABOUT A SCHEDULED TASK: its reports lie unopened, or what it was for is over. Under the task
   on Scheduled and above the room's message box, each with the same words and presses. The task goes on until one is pressed. */

const READ_EVERY_MS = 60_000;
const keyOf = (offer: ReportOffer): string => `${offer.roomId} ${offer.jobId} ${offer.why}`;

export interface ReportOffers { list: ReportOffer[]; timeZone?: string; /** Keeps an answered one here, with its Undo, through later reads. */ keep: (offer: ReportOffer, kept: boolean) => void }

/** Every room's, or one room's. None for someone who may not change a task. `still`: as last read, in the frame of a room that opens. */
export function useReportOffers(room?: string, still = false): ReportOffers {
	const off = useRoomReadOnly();
	const kept = `report offers ${room ?? ""}`, [view, setView] = useKeptState<{ list: ReportOffer[]; timeZone?: string }>(kept, { list: [] });
	const shown = useRef(view);
	shown.current = view;
	const answered = useRef(new Set<string>());
	useEffect(() => {
		if (off || still) return;
		let here = true, reads = 0;
		answered.current.clear();
		const read = async () => {
			const turn = ++reads, next = await readReportOffers(room).catch(() => null);
			if (!here || turn !== reads || !next) return;
			const now = new Map(next.offers.map((offer) => [keyOf(offer), offer]));
			setView((was) => {
				const stay = was.list.filter((offer) => now.has(keyOf(offer)) || answered.current.has(keyOf(offer))), there = new Set(stay.map(keyOf));
				return { timeZone: next.timeZone, list: [...stay.map((offer) => now.get(keyOf(offer)) ?? offer), ...next.offers.filter((offer) => !there.has(keyOf(offer)))] };
			});
		};
		const again = () => void read();
		const stop = pollWhileShown(again, READ_EVERY_MS);
		window.addEventListener(ROOMS_CHANGED_EVENT, again);
		return () => {
			here = false; stop(); window.removeEventListener(ROOMS_CHANGED_EVENT, again);
			// One answered here isn't asked again on coming back.
			keepNow(kept, { ...shown.current, list: shown.current.list.filter((offer) => !answered.current.has(keyOf(offer))) });
		};
	}, [room, off, still]);
	const keep = useCallback((offer: ReportOffer, kept: boolean) => { if (kept) answered.current.add(keyOf(offer)); else answered.current.delete(keyOf(offer)); }, []);
	return { list: off ? [] : view.list, timeZone: view.timeZone, keep };
}

/** "every Monday at 07:00", on this person's own clock. */
const slowerWords = ({ less }: ReportOffer, zone: string | undefined): string => (less ? small(whenWords(timingHere(less, zone))) : "");

function whyWords(offer: ReportOffer, zone: string | undefined): string {
	if (offer.why === "over") return `The last day it was for, ${new Date(`${offer.day}T12:00`).toLocaleDateString(dayLocale(), { day: "numeric", month: "long" })}, has passed. It still runs.`;
	return `You haven't opened its last ${offer.count} reports.${offer.less ? ` It could come ${slowerWords(offer, zone)} instead.` : ""}`;
}

/** Its words and presses, or what became of it. */
function Offer({ offer, offers, lead }: { offer: ReportOffer; offers: ReportOffers; /** What stands before the words. */ lead?: ReactNode }) {
	const [said, setSaid] = useState<ReportOfferAnswer | "gone" | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const undo = useRef<HTMLButtonElement>(null);
	// The pressed button is gone: the keyboard goes on at what took its place.
	useEffect(() => { if (said && said !== "gone") undo.current?.focus(); }, [said]);
	const send = async (answer: ReportOfferAnswer | null) => {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		// Kept before it is sent: a read that comes between must not take the line away.
		if (answer) offers.keep(offer, true);
		try {
			const { ok } = await answerReportOffer(offer, answer ? { said: answer } : { undo: true });
			setSaid(!ok ? "gone" : answer);
			if (!answer && ok) offers.keep(offer, false);
			window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
		} catch {
			if (answer) offers.keep(offer, false);
			setFailed(true);
		}
		setBusy(false);
	};
	const became = said === "less" ? `OK, it comes ${slowerWords(offer, offers.timeZone)} now.` : said === "stop" ? "Switched off. Scheduled keeps it." : said === "keep" ? "OK, it stays as it is." : "This task has changed, so this is gone.";
	return (
		<>
			<p className="report-offer-words">{lead}<span role={said ? "status" : undefined}>{said ? became : whyWords(offer, offers.timeZone)}</span></p>
			<div className="report-offer-buttons">
				{said === null ? (
					<>
						{offer.less && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Less often: ${offer.name}`} onClick={() => void send("less")}>Less often</button>}
						<button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Switch off: ${offer.name}`} onClick={() => void send("stop")}>Switch off</button>
						<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} aria-label={`Keep as it is: ${offer.name}`} onClick={() => void send("keep")}>Keep</button>
					</>
				) : said !== "gone" && <button type="button" ref={undo} className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={() => void send(null)}>Undo</button>}
			</div>
			{failed && <p className="job-failed" role="alert">That didn't save. Try again.</p>}
		</>
	);
}

/** Under a task's row on Scheduled. */
export function TaskReportOffer({ jobId, offers }: { jobId: string; offers: ReportOffers }) {
	const offer = offers.list.find((one) => one.jobId === jobId);
	return offer ? <div className="task-closed report-offer"><Offer key={keyOf(offer)} offer={offer} offers={offers} /></div> : null;
}

/** Above the message box of its room. */
export function ReportOfferLine({ roomId, still = false }: { roomId: string; /** In the frame of a room that opens: as last read. */ still?: boolean }) {
	const offers = useReportOffers(roomId, still), [offer] = offers.list;
	return offer ? <div className="room-workspace-nudge report-offer" role="note" aria-label="About a scheduled task"><Offer key={keyOf(offer)} offer={offer} offers={offers} lead={<strong>{offer.name}</strong>} /></div> : null;
}
