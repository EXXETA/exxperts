import { SmallWindow } from "../components/small-window";
import { callLength } from "../voice/call-line";
import type { Recording } from "./recording";

/** Said before anything is read: the words leave this computer. */
const textGoes = (service: string): string => (service ? `Then the text goes to ${service}, where this room's AI writes the notes.` : "Then the text goes to the company of this room's AI, which writes the notes.");

/** Before a recording is read: which one, how long it is, and what happens with it. */
export function StartRecording({ recording, service, onStart, onAttach, onClose }: { recording: Recording; service: string; onStart(): void; /** Adds it to the message as a file. */ onAttach(): void; onClose(): void }) {
	return (
		<SmallWindow title="Notes from a recording" className="call-notes-start" onClose={onClose}>
			<p className="call-notes-file">{recording.name}, {callLength(recording.length)}</p>
			<p>What is said in it becomes text on this computer, in English, German, French or Spanish. The recording stays where it is.</p>
			<p>{textGoes(service)} You correct them before the room remembers anything.</p>
			<p>In many countries a call may only be recorded, and its recording used, if everyone in it agreed.</p>
			<div className="checkpoint-preview-actions">
				<button type="button" className="rs-btn" onClick={onClose}>Cancel</button>
				<button type="button" className="rs-btn" onClick={onAttach}>Only add the file</button>
				<button type="button" className="rs-btn rs-btn-primary" onClick={onStart}>Write the notes</button>
			</div>
		</SmallWindow>
	);
}
