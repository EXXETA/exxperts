import { useCallback, useEffect, useState } from "react";
import { RoomDoor } from "../components/room-door";
import { ChatIcon, PauseIcon, PlayIcon, TrashIcon } from "../components/icons";
import { List, ListRow } from "../components/list-row";
import { SureLine } from "../components/sure-line";
import { formatRelativeTime } from "../message-time";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import type { PersistentAgentId } from "../types";
import { pollWhileShown } from "../visible-poll";
import { changeMailWait, deleteMailWait, everyMailWait, lookTrouble, mailFromSaid, type MailWaitShown, troubleOf, type WaitingRoom } from "./mail-wait-store";
import { MailWaitWindow } from "./mail-wait-window";

/* What the rooms do when a mail comes, on Scheduled beside the pages they watch. Nothing where no room waits for one. */

export function MailWaits({ may, onOpenRoom }: { may: (roomId: string) => boolean; onOpenRoom: (roomId: PersistentAgentId) => void }) {
	const [rooms, setRooms] = useState<WaitingRoom[]>([]);
	const [open, setOpen] = useState<{ room: WaitingRoom; wait: MailWaitShown } | null>(null);
	const [problem, setProblem] = useState<string | null>(null), [sure, setSure] = useState<string | null>(null);
	const read = useCallback(() => everyMailWait().then((answer) => setRooms(answer.rooms), () => undefined), []);
	useEffect(() => {
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		const stop = pollWhileShown(() => void read(), 20_000);
		return () => { window.removeEventListener(ROOMS_CHANGED_EVENT, read); stop(); };
	}, [read]);
	const all = rooms.flatMap((room) => room.waits.map((wait) => ({ room, wait })));
	if (all.length === 0) return null;
	const act = async (work: Promise<unknown>) => {
		setProblem(null);
		await work.catch((error: unknown) => setProblem(troubleOf(error)));
		await read();
	};
	return (
		<div>
			<List label="When a mail comes">
				{all.map(({ room, wait }) => {
					const goes = room.mail && !wait.paused && !room.failed, change = may(room.id) ? () => setOpen({ room, wait }) : undefined;
					return (
						<ListRow key={wait.id} lead={<RoomDoor id={room.id as PersistentAgentId} name={room.name} size={28} />} title={wait.name} pressLabel={wait.name} onPress={change}
							second={[mailFromSaid(wait), ...(!room.mail ? ["Mail is off in this room"] : wait.paused ? ["Paused"] : room.failed ? [lookTrouble(room.failed)] : []), room.name].join(" · ")}
							end={!goes ? null : wait.works ? (wait.works === "now" ? "Reading one now" : "Reads one next") : wait.lastAt ? `Last ${formatRelativeTime(wait.lastAt)}` : "None yet"}
							marks={[
								{ label: "Open room", icon: <ChatIcon size={14} />, onPick: () => onOpenRoom(room.id as PersistentAgentId) },
								...(may(room.id) ? [
									{ label: wait.paused ? "Resume" : "Pause", icon: wait.paused ? <PlayIcon size={14} /> : <PauseIcon size={14} />, onPick: () => void act(changeMailWait(room.id, wait.id, { paused: !wait.paused })) },
									{ label: "Delete", icon: <TrashIcon size={14} />, danger: true, onPick: () => setSure(wait.id) },
								] : []),
							]}>
							{sure === wait.id && <SureLine question={`Delete “${wait.name}”?`} onKeep={() => setSure(null)} onSure={() => act(deleteMailWait(room.id, wait.id))} />}
						</ListRow>
					);
				})}
			</List>
			{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
			{open && <MailWaitWindow start={open.wait} made roomId={open.room.id} roomName={open.room.name} onSave={async (ask) => { await changeMailWait(open.room.id, open.wait.id, ask); await read(); }} onClose={() => setOpen(null)} />}
		</div>
	);
}
