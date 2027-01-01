// Where a person stands in a chat, by the turn at the top of what they see, so the place holds when the chat is drawn
// again with messages added above or below it.

/** `turn`: the message that opens the turn (data-turn); `from`: how far its top is from the box's. "end": at the newest. */
export type ChatPlace = "end" | { turn: string; from: number };

const AT_END_PX = 24;

/** The place of the chat's box as it stands; null while it isn't laid out. */
export function placeIn(box: HTMLElement | null): ChatPlace | null {
	if (!box || box.clientHeight === 0) return null;
	if (box.scrollHeight - box.scrollTop - box.clientHeight <= AT_END_PX) return "end";
	return turnAtTop(box) ?? "end";
}

/** The first turn in sight. */
export function turnAtTop(box: HTMLElement | null): Exclude<ChatPlace, "end"> | null {
	const top = box?.getBoundingClientRect().top ?? 0;
	for (const turn of box?.querySelectorAll<HTMLElement>("[data-turn]") ?? []) {
		const edges = turn.getBoundingClientRect();
		if (edges.bottom > top) return { turn: turn.dataset.turn!, from: edges.top - top };
	}
	return null;
}

/** Puts the box at `place`. False when its turn isn't drawn, and the box stays as it is. */
export function goToPlace(box: HTMLElement, place: ChatPlace): boolean {
	if (place === "end") {
		box.scrollTop = box.scrollHeight;
		return true;
	}
	const turn = box.querySelector<HTMLElement>(`[data-turn="${CSS.escape(place.turn)}"]`);
	if (!turn) return false;
	box.scrollTop += turn.getBoundingClientRect().top - box.getBoundingClientRect().top - place.from;
	return true;
}
