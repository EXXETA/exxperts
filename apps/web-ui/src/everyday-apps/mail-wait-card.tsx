import { useEffect, useState } from "react";
import { readMailOffer } from "../../../web-server/src/everyday-apps/mail-wait-offer";
import { MailIcon } from "../components/icons";
import { whenForgotten } from "../components/kept-state";
import { named, openScheduled, TaskLine } from "../components/task-line";
import { useStaysAtTheEnd } from "../components/task-offer";
import { TaskWaits } from "../components/task-waits";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import { type MailWaitAsk, type MailWaitShown, mailWaitSaid, makeMailWait, roomMailWaits, troubleOf } from "./mail-wait-store";
import { MailWaitWindow } from "./mail-wait-window";
import { TaskNeeds } from "./task-needs";

/* "TELL ME WHEN THE SCHOOL WRITES", said in the chat. The room fills it in, and one press makes it. Nothing waits before that. */

/** What each card made, as last read: the chat drawn again has its line at once, and no card first. */
const lastMade = new Map<string, MailWaitShown | null>();
whenForgotten(() => lastMade.clear());

export function MailWaitCard({ step, args, roomId, roomName }: { step: string; args: unknown; roomId: string; roomName: string }) {
	const readOnly = useRoomReadOnly();
	const offer = readMailOffer(args);
	// Every Create of one card carries this, so the server makes one for it, however often it is pressed.
	const requestId = `offer-${step.replace(/[^A-Za-z0-9_-]/g, "").slice(-60)}`;
	const [made, setMade] = useState<MailWaitShown | null>(() => lastMade.get(`${roomId} ${requestId}`) ?? null);
	const [state, setState] = useState<"reading" | "ready" | "busy">(() => (lastMade.has(`${roomId} ${requestId}`) ? "ready" : "reading"));
	const [problem, setProblem] = useState<string | null>(null);
	const [changing, setChanging] = useState(false);
	useEffect(() => {
		let open = true;
		const read = () => void roomMailWaits(roomId).then(({ waits }) => { const mine = waits.find((wait) => wait.requestId === requestId) ?? null; lastMade.set(`${roomId} ${requestId}`, mine); if (open) setMade(mine); }, () => undefined).finally(() => { if (open) setState((now) => (now === "reading" ? "ready" : now)); });
		read();
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => { open = false; window.removeEventListener(ROOMS_CHANGED_EVENT, read); };
	}, [roomId, requestId]);
	const card = useStaysAtTheEnd(`${roomId} ${step}`);
	if (!offer || "problem" in offer) return null;
	const make = async (ask: MailWaitAsk) => {
		setMade((await makeMailWait(roomId, ask, requestId)).wait);
		window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
	};
	const create = async () => {
		setState("busy");
		setProblem(null);
		await make(offer).catch((error: unknown) => setProblem(troubleOf(error)));
		setState("ready");
	};
	const label = `Task when a mail comes: ${(made ?? offer).name}`;
	if (made) return (
		<TaskLine at={card} label={label} made sign={<MailIcon size={15} />} said={made.paused ? <>Paused: {named(made.name)}</> : <>Created: {named(made.name)}. {mailWaitSaid(made)}</>} opens={openScheduled}>
			<TaskNeeds mailComes prompt={`mail ${made.instructions}`} roomId={roomId} roomName={roomName} />
		</TaskLine>
	);
	// Not known yet whether it is made: no card that is a line a moment later.
	if (state === "reading") return <TaskLine at={card} label={label} sign={<MailIcon size={15} />} said={named(offer.name)} />;
	return (
		<section ref={card} className="task-offer" aria-label={label}>
			<header>
				<h3>{offer.name}</h3>
				<p>{mailWaitSaid(offer)}</p>
			</header>
			<p className="task-offer-words">{offer.instructions}</p>
			<TaskWaits prompt={offer.instructions} />
			<TaskNeeds mailComes prompt={`mail ${offer.instructions}`} roomId={roomId} roomName={roomName} />
			<p className="task-offer-note">{readOnly ? "Not created yet." : "Looks for new mail while your computer is awake and exxperts is open."}</p>
			{!readOnly && <footer>
				<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={state !== "ready"} onClick={() => void create()}>Create</button>
				<button type="button" className="rs-btn rs-btn-sm" disabled={state !== "ready"} onClick={() => setChanging(true)}>Change</button>
			</footer>}
			{problem && <p className="job-problem" role="alert">{problem}</p>}
			{changing && <MailWaitWindow start={offer} made={false} roomId={roomId} roomName={roomName} onSave={make} onClose={() => setChanging(false)} />}
		</section>
	);
}
