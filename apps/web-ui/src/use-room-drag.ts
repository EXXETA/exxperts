import { type DragEvent, type HTMLAttributes, type KeyboardEvent, useState } from "react";
import type { RoomOrderChoice } from "../../web-server/src/room-order";
import type { PersistentAgentStatus } from "./types";

/**
 * A room moved in a list of the person's own rooms, the sidebar's or All rooms':
 * dragged with a mouse, or by Alt, Shift and an arrow on it (Alt and an arrow go to the room above or below). Where several stand beside each other, an arrow up or down goes a row far. It moves at once; let go,
 * the order is saved as the person's own. A touch screen has Arrange….
 */
export function useRoomDrag(rooms: readonly PersistentAgentStatus[], canMove: boolean, onChooseOrder: (choice: RoomOrderChoice) => Promise<boolean>): {
	listed: readonly PersistentAgentStatus[];
	draggedId: string | null;
	/** What the room's item needs to be moved; nothing while it can't be. */
	moves: (id: string) => HTMLAttributes<HTMLElement>;
} {
	const [drag, setDrag] = useState<{ id: string | null; ids: string[] } | null>(null);
	const listed = drag ? drag.ids.flatMap((id) => rooms.find((room) => room.id === id) ?? []) : rooms;
	const save = (ids: string[]) => {
		setDrag({ id: null, ids });
		void onChooseOrder({ mode: "custom", customOrder: ids }).finally(() => setDrag(null));
	};
	const over = (event: DragEvent<HTMLElement>, id: string) => {
		if (!drag?.id) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (id === drag.id) return;
		const from = drag.ids.indexOf(drag.id), to = drag.ids.indexOf(id), box = event.currentTarget.getBoundingClientRect();
		// Past the other's middle, so nothing moves back and forth under a still mouse: down a column, along a row.
		const held = event.currentTarget.parentElement?.querySelector<HTMLElement>("[data-dragged]")?.getBoundingClientRect();
		const past = held && Math.abs(held.top - box.top) < 1 ? event.clientX > box.left + box.width / 2 : event.clientY > box.top + box.height / 2;
		if (from < to ? !past : past) return;
		setDrag({ id: drag.id, ids: movedTo(drag.ids, drag.id, to) });
	};
	// The room keeps the focus.
	const byKey = (event: KeyboardEvent<HTMLElement>, id: string) => {
		// In a text on the door the same keys mark words.
		if (!event.altKey || !event.shiftKey || event.target instanceof HTMLTextAreaElement) return;
		const item = event.currentTarget as HTMLElement, all = [...item.parentElement!.children] as HTMLElement[], across = all.filter((one) => one.offsetTop === all[0]!.offsetTop).length;
		const by = { ArrowUp: -across, ArrowDown: across, ArrowLeft: across > 1 ? -1 : 0, ArrowRight: across > 1 ? 1 : 0 }[event.key];
		if (!by) return;
		event.preventDefault();
		const ids = rooms.map((room) => room.id), to = ids.indexOf(id) + by;
		if (to < 0 || to >= ids.length) return;
		const link = event.currentTarget.querySelector("a");
		save(movedTo(ids, id, to));
		requestAnimationFrame(() => link?.focus());
	};
	const moves = (id: string): HTMLAttributes<HTMLElement> => !canMove || !rooms.some((room) => room.id === id) ? {} : {
		draggable: true,
		...(drag?.id === id ? { "data-dragged": "" } : {}),
		onDragStart: (event) => {
			event.dataTransfer.effectAllowed = "move";
			event.dataTransfer.setData("text/x-exxperts-room", id);
			const ids = rooms.map((room) => room.id);
			// A frame later, or the picture carried is already the faded one.
			requestAnimationFrame(() => setDrag({ id, ids }));
		},
		onDragOver: (event) => over(event, id),
		onDrop: (event) => { event.preventDefault(); if (drag?.id) save(drag.ids); },
		onDragEnd: () => setDrag((now) => (now?.id ? null : now)),
		onKeyDown: (event) => byKey(event, id),
	};
	return { listed, draggedId: drag?.id ?? null, moves };
}

const movedTo = (ids: readonly string[], id: string, to: number): string[] => {
	const rest = ids.filter((one) => one !== id);
	return [...rest.slice(0, to), id, ...rest.slice(to)];
};
