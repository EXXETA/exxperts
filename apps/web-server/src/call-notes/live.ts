// The one recording that is read now. Small and by itself, so that a room that is archived or deleted can end it without
// loading what listens.

export interface LiveNotes {
	roomId: string;
	/** "" while what understands speech is still loading. */
	id: string;
	/** Its room goes away: nothing more is read, and nothing of it stays. */
	roomGoes(): void;
}

let now: LiveNotes | null = null;

export const liveNotes = (): LiveNotes | null => now;
export function beginLive(notes: LiveNotes): void { now = notes; }
export function endLive(notes: LiveNotes): void { if (now === notes) now = null; }

/** Called before a room is archived or deleted. */
export function endNotesOf(roomId: string): void {
	if (now?.roomId === roomId) now.roomGoes();
}
