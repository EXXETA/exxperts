import { type KeyboardEvent as ReactKeyboardEvent, useRef, useState } from "react";
import { foldedText } from "../../../web-server/src/find-words";
import { apiFetch } from "../api";
import { fileToBase64, roomFileUrl, uploadRoomFile } from "../room-files-api";
import { containTab } from "./contain-tab";
import { shownFileName } from "./file-line";
import { RoomDoor } from "./room-door";
import { useEscapeKey } from "./use-escape-key";

export interface RoomToPick { id: string; name: string }

/** From so many rooms on, the list has a field to find one by its name. */
const FIELD_FROM = 7;

/** Puts one of a room's files among another room's, and says the name it has there, as that room may have one of its name, and which version was copied. The file it came from stays. */
export async function copyFileToRoom(from: string, name: string, to: string): Promise<{ as: string; version: string }> {
	const answer = await apiFetch(roomFileUrl(from, name, { download: true }));
	if (!answer.ok) throw new Error("The file couldn't be read. It is still here.");
	const put = await uploadRoomFile(to, name, await fileToBase64(new File([await answer.blob()], name)));
	return { as: put.name, version: put.version };
}

/** Which room a file goes to: one is picked, then Move. Kept here too, it is a copy. */
export function FileToRoomDialog({ fileName, rooms, onPut, onCancel }: { fileName: string; rooms: readonly RoomToPick[]; onPut: (room: RoomToPick, keep: boolean) => void; onCancel: () => void }) {
	const [words, setWords] = useState("");
	const [picked, setPicked] = useState<string | null>(null);
	const [keep, setKeep] = useState(false);
	const card = useRef<HTMLElement | null>(null);
	useEscapeKey(onCancel, true);
	const typed = foldedText(words).trim();
	const shown = typed ? rooms.filter((room) => ` ${foldedText(room.name)}`.includes(` ${typed}`)) : rooms;
	// The one room left by what was typed is the one meant.
	const room = shown.find((each) => each.id === picked) ?? (typed && shown.length === 1 ? shown[0] : undefined);
	const put = () => { if (room) onPut(room, keep); };
	const onKeyDown = (event: ReactKeyboardEvent) => {
		if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) {
			event.preventDefault();
			put();
			return;
		}
		containTab(event as ReactKeyboardEvent<HTMLDivElement>, card.current);
	};
	return (
		<div className="checkpoint-preview-backdrop maintain-confirm-backdrop" role="dialog" aria-modal="true" aria-label="Move to another room" onKeyDown={onKeyDown} onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
			<section className="checkpoint-input-card maintain-confirm-card file-to-room" ref={card} tabIndex={-1}>
				<h2>Move “{shownFileName(fileName)}” to</h2>
				{rooms.length >= FIELD_FROM && <input type="text" value={words} placeholder="Find a room" aria-label="Find a room" autoFocus autoComplete="off" onChange={(event) => { setWords(event.target.value); setPicked(null); }} />}
				<div className="file-to-room-list" role="group" aria-label="Rooms">
					{shown.map((each, index) => (
						<button key={each.id} type="button" aria-pressed={each.id === room?.id} autoFocus={index === 0 && rooms.length < FIELD_FROM} onClick={() => setPicked(each.id)}>
							<RoomDoor id={each.id} name={each.name} size={28} /><span>{each.name}</span>
						</button>
					))}
					{shown.length === 0 && <p>No room of that name.</p>}
				</div>
				<label className="confirm-check"><input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} /><span>Keep a copy in this room</span></label>
				<div className="checkpoint-preview-actions">
					<button type="button" className="rs-btn" onClick={onCancel}>Cancel</button>
					<button type="button" className="rs-btn rs-btn-primary" disabled={!room} onClick={put}>{keep ? "Copy" : "Move"}</button>
				</div>
			</section>
		</div>
	);
}
