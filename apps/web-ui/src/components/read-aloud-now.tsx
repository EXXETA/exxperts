import { useSyncExternalStore } from "react";
import type { ReadAloud } from "../voice/read-aloud";
import { SoundWaveIcon, SpinnerIcon, StopIcon } from "./icons";

/** An answer is read aloud, started from its ⋯ (message-marks.tsx): what happens and Stop, over the chat's foot wherever one has scrolled to. */
export function ReadAloudNow({ reader }: { reader: ReadAloud }) {
	const now = useSyncExternalStore(reader.subscribe, () => reader.reading);
	return now && (
		<div className="message-aloud-state">
			{now.step === "reading" ? <SoundWaveIcon size={14} /> : <SpinnerIcon />}
			{/* The percent changes too often to be listened to, and what is heard needs no telling. */}
			{now.step === "getting"
				? <><span role="status">Getting the voice, just this once</span><span className="message-aloud-share" aria-hidden="true">{Math.floor((now.progress?.share ?? 0) * 100)}%</span></>
				: now.step === "starting" ? <span role="status">Getting ready…</span> : <span aria-hidden="true">Reading aloud</span>}
			<button type="button" title="Stop reading" aria-label="Stop reading" onClick={() => reader.stop("cancel")}><StopIcon size={14} /></button>
		</div>
	);
}
