import { useState } from "react";

/**
 * How far a file on show is open for writing. It belongs to that file while it is on show and may be written in: once
 * another one was in its place it is read from the disk again, and never shown as it was read back then.
 */
export function useHeldPhase<Phase extends { at: string }>(key: string, may: boolean, shown: Phase) {
	const [held, setHeld] = useState<{ key: string; phase: Phase }>({ key, phase: shown });
	const stands = held.key === key && (may || held.phase.at === "shown");
	if (!stands) setHeld({ key, phase: shown });
	return [stands ? held.phase : shown, setHeld] as const;
}
