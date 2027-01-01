import { CloseIcon } from "../components/icons";
import { RoomDoor, roomColour } from "../components/room-door";
import { Progress } from "../components/voice-composer";
import { setupLine, STAYS_HERE } from "../voice/setup";
import type { NotesNow } from "./session";

const readPart = ({ at, length }: Extract<NotesNow, { is: "reading" }>): string => `${length > 0 ? Math.min(99, Math.floor((at / length) * 100)) : 0}%`;

/** The strip on the message box of the room a recording is read for: how far it is, and Cancel. */
export function NotesStrip({ now, onCancel }: { now: Exclude<NotesNow, { is: "off" }>; onCancel(): void }) {
	return (
		<div role="region" aria-label="Notes from a recording" style={roomColour(now.roomId)} className="voice-panel call-notes-panel has-room-colour">
			{now.is === "setup" && <p className="call-note">{STAYS_HERE}</p>}
			<div className="call-strip" onMouseDown={(event) => event.preventDefault()}>
				<RoomDoor id={now.roomId} name={now.roomName} size={28} />
				<span className="call-word" role="status">{now.is === "reading" ? `Reading ${now.file}` : now.is !== "setup" ? "Writing the notes…" : now.progress ? "Getting ready, just this once" : "Starting…"}</span>
				{now.is === "setup" && now.progress && <><Progress progress={now.progress} /><span className="voice-bar-status">{setupLine(now.progress)}</span></>}
				{now.is === "reading" && <span className="call-clock">{readPart(now)}</span>}
				<div className="call-btns" role="group" aria-label="Notes">
					{(now.is === "setup" || now.is === "reading") && <button type="button" className="icon-btn call-btn" aria-label="Cancel" title="Cancel" onClick={onCancel}><CloseIcon size={16} /></button>}
				</div>
			</div>
		</div>
	);
}

/** The same while another page is open: a small sign that leads back (the look of components/call-elsewhere.tsx). */
export function NotesElsewhere({ now, onBack }: { now: Exclude<NotesNow, { is: "off" }>; onBack(): void }) {
	return (
		<div role="region" aria-label={`Notes from a recording for ${now.roomName}`} style={roomColour(now.roomId)} className="call-elsewhere has-room-colour">
			<button type="button" className="call-elsewhere-back" title={`Back to ${now.roomName}`} onClick={onBack}>
				<RoomDoor id={now.roomId} name={now.roomName} size={20} />
				<span className="call-elsewhere-name">{now.is === "setup" ? "Starting…" : now.is === "reading" ? `Reading a recording, ${readPart(now)}` : now.is === "written" ? "Your notes are ready" : "Writing the notes…"}</span>
			</button>
		</div>
	);
}
