// The room's hand on its page, played so that a person can follow it. The room
// doesn't wait for its pointer where it only fills something in, so the page
// can show what was typed before the pointer has got there. Here the order is
// put right for the eye: the pointer arrives, it presses, and only then comes
// the picture of what that did. The room is never held up by it.

import type { RoomPointer } from "../../web-server/src/room-browser/room-browser";

/** The pointer is shown a little slower than the room counts: it lands about as the press happens. */
const SLOWER = 1.6;
/** With this many moves still to show, each takes half its time, so what is seen never falls far behind. */
const MANY = 2;

export interface MovesShown {
	/** The pointer goes here within `ms`; null: there is none. */
	pointer(pointer: RoomPointer | null, ms: number): void;
	picture(jpeg: Blob): void;
}
type Item = { move: RoomPointer } | { press: RoomPointer } | { picture: Blob };

/** Takes what the live line brings, as it comes, and shows it in the order a person can follow. */
export function playMoves(to: MovesShown): { pointer(next: RoomPointer | null): void; picture(jpeg: Blob): void; stop(): void } {
	let waiting: Item[] = [];
	let last: RoomPointer | null = null;
	const frame = (pointer: RoomPointer | null) => JSON.stringify(pointer?.box ?? null);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let moving = false;
	const play = () => {
		moving = false;
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			if ("picture" in next) {
				to.picture(next.picture);
				continue;
			}
			if ("press" in next) {
				to.pointer(next.press, 0);
				continue;
			}
			const ms = Math.round(next.move.ms * SLOWER * (waiting.filter((item) => "move" in item).length >= MANY ? 0.5 : 1));
			to.pointer(next.move, ms);
			moving = true;
			timer = setTimeout(play, ms);
			return;
		}
	};
	const add = (item: Item) => {
		waiting.push(item);
		if (!moving) play();
	};
	/** Shows the newest picture at once and forgets every move: the page is someone else's now, or another one. */
	const clear = () => {
		clearTimeout(timer);
		moving = false;
		const newest = waiting.reverse().find((item): item is { picture: Blob } => "picture" in item);
		waiting = [];
		if (newest) to.picture(newest.picture);
	};
	return {
		pointer(next) {
			const from = last;
			last = next;
			if (!next) {
				if (!from) return;
				clear();
				to.pointer(null, 0);
				return;
			}
			const moved = !from || from.x !== next.x || from.y !== next.y;
			if (moved) add({ move: { ...next, presses: from?.presses ?? 0 } });
			if (next.presses > (from?.presses ?? 0) || (!moved && frame(from) !== frame(next))) add({ press: next });
		},
		picture(jpeg) {
			// Only what a press did waits for that press to be seen: a film on the page goes on while the pointer moves.
			if (!waiting.some((item) => "press" in item)) return to.picture(jpeg);
			const before = waiting.at(-1);
			if (before && "picture" in before) before.picture = jpeg;
			else waiting.push({ picture: jpeg });
		},
		stop() {
			clearTimeout(timer);
			waiting = [];
		},
	};
}
