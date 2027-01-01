import { useCallback, useEffect, useState } from "react";
import { folderName } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { ChatIcon, PauseIcon, PlayIcon, TrashIcon } from "../components/icons";
import { List, ListRow } from "../components/list-row";
import { RoomDoor } from "../components/room-door";
import { SureLine } from "../components/sure-line";
import { formatRelativeTime } from "../message-time";
import { useRemoteClientContext } from "../remote-client-context";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import type { PersistentAgentId } from "../types";
import { pollWhileShown } from "../visible-poll";
import { changeFolderWait, deleteFolderWait, everyFolderWait, type FolderWaitRoom, type FolderWaitShown, pauseFolderWait, troubleOf, wantedSaid } from "./folder-wait-store";
import { FolderWaitWindow } from "./folder-wait-window";
import { t } from "../words";

/* What the rooms do when a file arrives, on Scheduled beside the mails they wait for. */

/** "PDFs with “invoice” in the name, in Downloads". */
const whatWords = (wait: FolderWaitShown): string => t("{what}, in {folder}", { what: wantedSaid(wait), folder: folderName(wait.folder) });

/** Why nothing starts now, short enough for a row; the window says what to do. */
function stoppedWords(wait: FolderWaitShown): string | null {
	const folder = folderName(wait.folder);
	if (wait.paused) return "Paused";
	if (wait.trouble === "gone") return `${folder} isn't there now`;
	if (wait.trouble) return `exxperts may not open ${folder}`;
	if (wait.full) return "As often as it may today, the rest comes tomorrow";
	return wait.tooLarge ? `“${wait.tooLarge}” is too large for a room` : null;
}
/** What it does now, or when it last did. */
const lastTime = (wait: FolderWaitShown): string => (wait.works === "now" ? "At work now" : wait.works === "soon" ? "Starts next" : wait.ran[0] ? `Last ${formatRelativeTime(wait.ran[0].at)}` : "None yet");

export function FolderWaits({ may, onOpenRoom }: { may: (roomId: string) => boolean; onOpenRoom: (roomId: PersistentAgentId) => void }) {
	const { remote } = useRemoteClientContext();
	const [rooms, setRooms] = useState<FolderWaitRoom[]>([]);
	const [open, setOpen] = useState<{ room: FolderWaitRoom; wait: FolderWaitShown } | null>(null);
	const [problem, setProblem] = useState<string | null>(null), [sure, setSure] = useState<string | null>(null);
	const read = useCallback(() => everyFolderWait().then((answer) => setRooms(answer.rooms), () => undefined), []);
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
			<List label="When a file arrives">
				{all.map(({ room, wait }) => {
					const stopped = stoppedWords(wait);
					return (
						<ListRow key={wait.id} lead={<RoomDoor id={room.id as PersistentAgentId} name={room.name} size={28} />} title={wait.name} pressLabel={wait.name} onPress={may(room.id) && !remote ? () => setOpen({ room, wait }) : undefined}
							second={[whatWords(wait), ...(stopped ? [stopped] : []), room.name].join(" · ")} end={wait.paused || wait.trouble ? null : lastTime(wait)}
							marks={[
								{ label: "Open room", icon: <ChatIcon size={14} />, onPick: () => onOpenRoom(room.id as PersistentAgentId) },
								...(may(room.id) ? [
									{ label: wait.paused ? "Resume" : "Pause", icon: wait.paused ? <PlayIcon size={14} /> : <PauseIcon size={14} />, onPick: () => void act(pauseFolderWait(room.id, wait.id, !wait.paused)) },
									{ label: "Delete", icon: <TrashIcon size={14} />, danger: true, onPick: () => setSure(wait.id) },
								] : []),
							]}>
							{sure === wait.id && <SureLine question={`Delete “${wait.name}”?`} onKeep={() => setSure(null)} onSure={() => act(deleteFolderWait(room.id, wait.id))} />}
						</ListRow>
					);
				})}
			</List>
			{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
			{open && <FolderWaitWindow start={open.wait} made={open.wait} roomId={open.room.id} roomName={open.room.name} onSave={async (ask) => { await changeFolderWait(open.room.id, open.wait.id, ask); void read(); }} onClose={() => setOpen(null)} />}
		</div>
	);
}
