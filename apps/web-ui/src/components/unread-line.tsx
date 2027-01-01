/** In place of what couldn't be read: one line that says so, and the way to read it again. `late`: it may still come, so the line waits a moment. */
export function UnreadLine({ line, onAgain, late = false }: { line: string; onAgain: () => void; late?: boolean }) {
	return (
		<p className={`unread-line${late ? " is-late" : ""}`} role={late ? "status" : "alert"}>
			<span>{line}</span> <button type="button" className="rs-btn rs-btn-sm" onClick={onAgain}>Try again</button>
		</p>
	);
}
