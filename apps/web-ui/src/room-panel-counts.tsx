import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

/** How many files and notes the panel beside the chat holds, for the small numbers on its tabs whichever of them is up. */
interface PanelCounts {
	files?: number;
	notes?: number;
	/** The Memory tab says what it shows: it knows before the room's status is read again. */
	sayNotes?: (count: number) => void;
}

const Counts = createContext<PanelCounts>({});
export const usePanelCounts = (): PanelCounts => useContext(Counts);

export function PanelCountsOf({ roomId, files, notes, children }: { roomId?: string; files?: number; notes?: number; children: ReactNode }) {
	const [said, sayNotes] = useState<number | null>(null);
	// What the tab said holds until the room's own count changes.
	useEffect(() => sayNotes(null), [roomId, notes]);
	const say = useCallback((count: number) => sayNotes(count), []);
	const value = useMemo(() => ({ files, notes: said ?? notes, sayNotes: say }), [files, notes, said, say]);
	return <Counts.Provider value={value}>{children}</Counts.Provider>;
}
