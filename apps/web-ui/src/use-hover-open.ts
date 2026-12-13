import { useEffect, useRef } from "react";

/** What opens under the pointer waits a moment, so passing over it opens nothing, and stays while the pointer crosses the gap to it.
 *  Null drops what is still waiting: a key or a click has decided. */
export function useHoverOpen(setOpen: (open: boolean) => void): (over: boolean | null) => void {
	const timer = useRef<number>(undefined);
	useEffect(() => () => window.clearTimeout(timer.current), []);
	return (over) => {
		window.clearTimeout(timer.current);
		if (over !== null) timer.current = window.setTimeout(() => setOpen(over), over ? 120 : 240);
	};
}
