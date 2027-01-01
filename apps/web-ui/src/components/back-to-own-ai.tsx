/** The way back to the AI a chat left when it didn't answer (for-now.ts): offered once that one can be asked again. */
export function BackToOwnAi({ name, toName, sure, onBack, onDismiss }: { name: string; toName: string; sure: boolean; onBack: () => void; onDismiss: () => void }) {
	return (
		<div className="room-workspace-nudge back-to-own-ai" role="note">
			<span className="room-workspace-nudge-text">{sure ? `${name} can answer again.` : `${toName} answers here for now.`}</span>
			<div className="room-workspace-nudge-actions">
				<button type="button" className="rs-btn rs-btn-sm" onClick={onBack}>Go back to {name}</button>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm room-workspace-nudge-dismiss" aria-label={`Stay with ${toName}`} title={`Stay with ${toName}`} onClick={onDismiss}>✕</button>
			</div>
		</div>
	);
}
