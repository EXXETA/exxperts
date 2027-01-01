/**
 * On a touch screen a room's box takes the keyboard only from a tap, so nothing opens it over the room. A person who
 * tapped the box of the frame a room opens behind has it open already: the box that takes the frame's place takes the
 * keys on, or what they type next goes nowhere.
 */

/** How long the box that comes next may take: it is drawn in the same moment, or a moment later. */
const NEXT_BOX_WITHIN_MS = 1_000;
let leftAt = Number.NEGATIVE_INFINITY;

/** Before the frame goes: whether its box had the keys. */
export function boxLeaves(box: HTMLElement | null): void {
	leftAt = box !== null && document.activeElement === box ? performance.now() : Number.NEGATIVE_INFINITY;
}

/** Whether the box now drawn takes the keys on from the frame before it. Asked once: the next box takes nothing. */
export function takesKeysOn(): boolean {
	const taken = performance.now() - leftAt < NEXT_BOX_WITHIN_MS;
	leftAt = Number.NEGATIVE_INFINITY;
	return taken;
}
