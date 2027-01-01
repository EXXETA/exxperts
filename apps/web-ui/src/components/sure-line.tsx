import { useState } from "react";
import { useEscapeKey } from "./use-escape-key";

/** Under a row whose bin was pressed: the question, with Keep under the fingers. Escape keeps too. */
export function SureLine({ question, does = "Delete", onKeep, onSure }: { question: string; /** The word on the button that does it. */ does?: string; onKeep: () => void; onSure: () => unknown }) {
	const [busy, setBusy] = useState(false);
	useEscapeKey(onKeep, !busy);
	return (
		<div className="sched-sure" role="group" aria-label={question}>
			<span>{question}</span>
			<button type="button" className="rs-btn rs-btn-sm" disabled={busy} autoFocus onClick={onKeep}>Keep</button>
			<button type="button" className="rs-btn rs-btn-sm rs-btn-primary rs-btn-danger" disabled={busy} onClick={() => { setBusy(true); void Promise.resolve(onSure()).then(onKeep); }}>{does}</button>
		</div>
	);
}
