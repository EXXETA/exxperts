import { useEffect, useState } from "react";
import { folderName, readFolderOffer } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { FolderIcon } from "../components/icons";
import { whenForgotten } from "../components/kept-state";
import { named, openScheduled, TaskLine } from "../components/task-line";
import { useStaysAtTheEnd } from "../components/task-offer";
import { TaskWaits } from "../components/task-waits";
import { TaskNeeds } from "../everyday-apps/task-needs";
import { useRemoteClientContext } from "../remote-client-context";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import { type FolderWaitAsk, type FolderWaitShown, makeFolderWait, roomFolderWaits, wantedSaid } from "./folder-wait-store";
import { FolderWaitWindow } from "./folder-wait-window";

/* "WHEN AN INVOICE LANDS IN DOWNLOADS", said in the chat. The room fills in what to do; which folder is watched, the person
   chooses, so the card's one button opens the window. */

/** What each card made, as last read: the chat drawn again has its line at once, and no card first. */
const lastMade = new Map<string, FolderWaitShown | null>();
whenForgotten(() => lastMade.clear());

export function FolderWaitCard({ step, args, roomId, roomName }: { step: string; args: unknown; roomId: string; roomName: string }) {
	const readOnly = useRoomReadOnly(), { remote } = useRemoteClientContext();
	const offer = readFolderOffer(args);
	// Every Create of one card carries this, so the server makes one for it, however often it is pressed.
	const requestId = `offer-${step.replace(/[^A-Za-z0-9_-]/g, "").slice(-60)}`;
	const [made, setMade] = useState<FolderWaitShown | null>(() => lastMade.get(`${roomId} ${requestId}`) ?? null);
	const [ready, setReady] = useState(() => lastMade.has(`${roomId} ${requestId}`)), [choosing, setChoosing] = useState(false);
	useEffect(() => {
		let open = true;
		const read = () => void roomFolderWaits(roomId).then(({ waits }) => { const mine = waits.find((wait) => wait.requestId === requestId) ?? null; lastMade.set(`${roomId} ${requestId}`, mine); if (open) setMade(mine); }, () => undefined).finally(() => { if (open) setReady(true); });
		read();
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => { open = false; window.removeEventListener(ROOMS_CHANGED_EVENT, read); };
	}, [roomId, requestId]);
	const card = useStaysAtTheEnd(`${roomId} ${step}`);
	if (!offer || "problem" in offer) return null;
	const make = async (ask: FolderWaitAsk, start: boolean) => {
		setMade((await makeFolderWait(roomId, ask, start, requestId)).wait);
		window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
	};
	const label = `Task when a file arrives: ${(made ?? offer).name}`;
	if (made) return (
		<TaskLine at={card} label={label} made sign={<FolderIcon size={15} />} said={made.paused ? <>Paused: {named(made.name)}</> : <>Created: {named(made.name)}. {`When a file arrives: ${wantedSaid(made)}, in ${folderName(made.folder)}`}</>} opens={openScheduled}>
			<TaskNeeds prompt={made.instructions} roomId={roomId} roomName={roomName} />
		</TaskLine>
	);
	// Not known yet whether it is made: no card that is a line a moment later.
	if (!ready) return <TaskLine at={card} label={label} sign={<FolderIcon size={15} />} said={named(offer.name)} />;
	return (
		<section ref={card} className="task-offer" aria-label={label}>
			<header>
				<h3>{offer.name}</h3>
				<p>{`When a file arrives: ${wantedSaid(offer)}`}</p>
			</header>
			<p className="task-offer-words">{offer.instructions}</p>
			<TaskWaits prompt={offer.instructions} />
			<TaskNeeds prompt={offer.instructions} roomId={roomId} roomName={roomName} />
			<p className="task-offer-note">{readOnly ? "Not created yet." : remote ? "Choose its folder at your computer, on this card." : "Nothing starts before you create it."}</p>
			{!readOnly && !remote && <footer><button type="button" className="rs-btn rs-btn-sm rs-btn-primary" onClick={() => setChoosing(true)}>Choose the folder</button></footer>}
			{choosing && <FolderWaitWindow start={offer} roomId={roomId} roomName={roomName} onSave={make} onClose={() => setChoosing(false)} />}
		</section>
	);
}
