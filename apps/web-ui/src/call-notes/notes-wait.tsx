import type { NotesMark, WaitingNotes } from "../../../web-server/src/call-notes/shapes";
import { CloseIcon } from "../components/icons";
import { clockTime } from "../clock";
import type { VoiceFailure } from "../voice/microphone";
import { said } from "../words";
import { NotesCard } from "./notes-entry";

const from = (one: WaitingNotes): string => (one.from === "recording" ? `Notes from ${one.file ?? "a recording"}` : `Notes from your call at ${clockTime(new Date(one.since).toISOString())}`);

/** On the message box of a room: notes that aren't saved yet, and why a recording couldn't be read. */
export function NotesWait({ trouble, saved, waits, onOpen, onTrouble }: { trouble: VoiceFailure | null; saved: { mark: NotesMark; close(): void } | null; waits: readonly WaitingNotes[]; onOpen(id: string): void; onTrouble(): void }) {
	return (
		<div role="region" aria-label="Notes from recordings" className="voice-panel call-notes-panel">
			{trouble && (
				<div className="call-strip is-bad" role="alert">
					<span className="call-word">{said(trouble.message)} {trouble.fix}</span>
					<button type="button" className="icon-btn call-btn" aria-label="Close" title="Close" onClick={onTrouble}><CloseIcon size={16} /></button>
				</div>
			)}
			{saved && <NotesCard mark={saved.mark} onClose={saved.close} />}
			{waits.map((one) => (
				<div key={one.id} className="call-strip">
					<span className="call-word" role="status">{one.away ? `${from(one)} can't be read right now` : one.step === "writing" ? `${from(one)} are being written…` : one.step === "failed" ? `${from(one)} couldn't be written` : `${from(one)} aren't saved yet`}</span>
					{!one.away && <div className="call-btns"><button type="button" className="rs-btn rs-btn-sm" onClick={() => onOpen(one.id)}>{one.step === "writing" ? "What was said" : "Look at them"}</button></div>}
				</div>
			))}
		</div>
	);
}
