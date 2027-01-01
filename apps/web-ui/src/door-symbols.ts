import { useEffect, useSyncExternalStore } from "react";
import type { DOOR_SYMBOLS } from "../../web-server/src/room-doors/door-symbols";

/* The symbols doors can carry, loaded once and only when a door has one or its person picks one: they are 36 KB on the line. */
let symbols: typeof DOOR_SYMBOLS | null = null;
let asked: Promise<void> | null = null;
const heard = new Set<() => void>();
const listen = (tell: () => void) => { heard.add(tell); return () => { heard.delete(tell); }; };

export function loadDoorSymbols(): Promise<void> {
	return asked ??= import("../../web-server/src/room-doors/door-symbols").then(
		(all) => { symbols = all.DOOR_SYMBOLS; for (const tell of heard) tell(); },
		// The line was gone: the next door that needs them asks again.
		() => { asked = null; },
	);
}

/** Null until they are there, and always while they aren't `needed`. */
export function useDoorSymbols(needed: boolean): typeof DOOR_SYMBOLS | null {
	const now = useSyncExternalStore(listen, () => symbols);
	useEffect(() => { if (needed && !now) void loadDoorSymbols(); }, [needed, now]);
	return needed ? now : null;
}
