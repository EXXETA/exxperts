import { type RefObject, useEffect, useRef } from "react";

/** Something small that lies open on the page closes at a press anywhere but on `inside`. */
export function usePressElsewhere(inside: RefObject<HTMLElement | null>, onPress: () => void, open: boolean): void {
	const press = useRef(onPress);
	press.current = onPress;
	useEffect(() => {
		if (!open) return;
		const pressed = (event: PointerEvent) => { if (!inside.current?.contains(event.target as Node)) press.current(); };
		document.addEventListener("pointerdown", pressed);
		return () => document.removeEventListener("pointerdown", pressed);
	}, [open, inside]);
}
