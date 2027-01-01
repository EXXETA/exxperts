import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { apiFetch, fetchJson } from "../api";
import { offerCardId } from "../../../web-server/src/offer-card-id";
import type { RoomOfCard } from "../../../web-server/src/room-from-room";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { FIRST_JOB_MAX, readRoomOffer, type RoomOffer } from "../../../web-server/src/room-jobs/room-offer";
import * as copy from "../new-room-from-room-copy";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import { useGrowingBox } from "./create-room-panel";
import { whenForgotten } from "./kept-state";
import { refusalOf, RoomLinesContext } from "./new-room-from-room";
import { RoomDoor } from "./room-door";
import { TaskLine } from "./task-line";
import { useStaysAtTheEnd } from "./task-offer";

/* A NEW ROOM SAID IN THE CHAT. Asked for plainly, it is made already and stands here as a line that opens it. Else the room
   fills in its name and first job, whole and in sight, and one press makes it, as "Copy this room" does with nothing
   ticked. The first job then waits in the new room's box: its person sends it. */

const url = (roomId: string, tail = "") => `/api/persistent-agents/${encodeURIComponent(roomId)}/new-room${tail}`;

type Stands = RoomOfCard & { look?: RoomLook };
/** How each card stood, as last read: the chat drawn again has it at once, and nothing else first. */
const lastStood = new Map<string, Stands>();
whenForgotten(() => lastStood.clear());

export function RoomOfferCard({ step, args, made: madeNow, replaced = false, roomId }: { step: string; args: unknown; /** The server made it as the person asked. */ made: boolean; /** A later card holds a change to this one. */ replaced?: boolean; roomId: string }) {
	const readOnly = useRoomReadOnly();
	const actions = useContext(RoomLinesContext);
	const asked = readRoomOffer(args);
	const offerId = offerCardId(step), key = `${roomId} ${offerId}`;
	const [stands, setStands] = useState<Stands | null>(() => lastStood.get(key) ?? null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [changing, setChanging] = useState(false);
	const card = useStaysAtTheEnd(`${roomId} ${step}`);
	const read = () => fetchJson<Stands>(url(roomId, `/card?card=${encodeURIComponent(offerId)}`)).then((now) => { lastStood.set(key, now); return now; });
	useEffect(() => {
		let open = true;
		const again = () => void read().then((now) => { if (open) setStands(now); }).catch(() => { if (open) setStands((now) => now ?? { is: "waits" }); });
		again();
		// Made, used, renamed or deleted elsewhere: the card says how it stands.
		window.addEventListener(ROOMS_CHANGED_EVENT, again);
		window.addEventListener("focus", again);
		return () => { open = false; window.removeEventListener(ROOMS_CHANGED_EVENT, again); window.removeEventListener("focus", again); };
	}, [roomId, offerId]);
	// The list of rooms hears of one that was made just now.
	const madeAt = stands?.is === "made" ? stands.made : undefined;
	useEffect(() => {
		if (madeAt && Date.now() - Date.parse(madeAt) < 30_000) actions?.made?.();
	}, [madeAt]);
	if ("problem" in asked) return null;
	const create = async (offer: RoomOffer) => {
		setBusy(true);
		setProblem(null);
		try {
			const response = await apiFetch(url(roomId), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: offer.name, firstJob: offer.job, requestId: offerId }) });
			if (response.ok) {
				setStands(await read());
				setChanging(false);
			} else {
				setProblem(await refusalOf(response));
				// Another name is all it takes.
				if (response.status === 409) setChanging(true);
			}
		} catch {
			setProblem(copy.NEW_ROOM_FAILED);
		}
		setBusy(false);
	};
	const trouble = problem && <p className="job-problem" role="alert">{problem}</p>;
	if (stands?.is === "made" || (madeNow && !stands)) {
		const room = stands?.is === "made" && stands.room.is === "room" ? stands.room : null, name = room?.name ?? asked.name, firstJob = stands?.is === "made" ? stands.firstJob : undefined;
		return (
			<TaskLine at={card} label={`New room: ${name}`} made sign={<RoomDoor id={room?.id ?? ""} name={name} look={stands?.look} size={16} />}
				said={<>New room: {name}{firstJob && <>. Its first job waits in its message box.</>}</>} opens={room && actions?.openRoom ? () => actions.openRoom!(room.id) : undefined}>
				{trouble}
			</TaskLine>
		);
	}
	const over = stands?.is === "deleted" ? "Created, and deleted since" : replaced ? "Changed below" : null;
	if (over) return <TaskLine at={card} label={`${over}: ${asked.name}`} sign={<RoomDoor id="" name={asked.name} size={16} />} said={<>{over}: <b>{asked.name}</b></>} />;
	// Not known yet whether it is made: no card that is a line a moment later.
	if (!stands) return <TaskLine at={card} label={`New room: ${asked.name}`} sign={<RoomDoor id="" name={asked.name} size={16} />} said={<>New room: <b>{asked.name}</b></>} />;
	return (
		<section ref={card} className="task-offer" aria-label={`New room: ${asked.name}`}>
			<header>
				<h3>{asked.name}</h3>
				<p>New room</p>
			</header>
			{changing ? <RoomForm start={asked} busy={busy} onCreate={create} onClose={() => { setChanging(false); setProblem(null); }} /> : <>
				{asked.job && <p className="task-offer-words">{asked.job}</p>}
				<p className="task-offer-note">{asked.job ? "These words wait in its message box. No notes or files go along." : "No notes or files go along."}</p>
				{!readOnly && <footer>
					<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={() => void create(asked)}>Create</button>
					<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => setChanging(true)}>Change</button>
				</footer>}
			</>}
			{trouble}
		</section>
	);
}

function RoomForm({ start, busy, onCreate, onClose }: { start: RoomOffer; busy: boolean; onCreate: (offer: RoomOffer) => Promise<void>; onClose: () => void }) {
	const [draft, setDraft] = useState(start);
	const [missing, setMissing] = useState(false);
	const name = useRef<HTMLInputElement>(null), job = useRef<HTMLTextAreaElement>(null);
	useEffect(() => { name.current?.focus(); }, []);
	useGrowingBox(job, draft.job, 220);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		const offer = readRoomOffer(draft);
		if ("problem" in offer) { setMissing(true); name.current?.focus(); } else if (!busy) void onCreate(offer);
	};
	return (
		<form className="reminder-form room-offer-form" noValidate onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onClose(); } }}>
			<label className="sched-field"><span>Room name</span><input ref={name} className="sched-input" type="text" autoComplete="off" maxLength={60} aria-invalid={missing} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); setMissing(false); }} /></label>
			<label className="sched-field"><span>First job</span><textarea ref={job} className="sched-input" rows={2} maxLength={FIRST_JOB_MAX} value={draft.job} onChange={(event) => setDraft({ ...draft, job: event.target.value })} /></label>
			<div className="reminder-form-end">
				<button type="submit" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy}>Create</button>
				<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
			</div>
			{missing && <p className="job-problem" role="alert">Give it a name.</p>}
		</form>
	);
}
