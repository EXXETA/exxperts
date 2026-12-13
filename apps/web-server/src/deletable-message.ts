// Which of the chat's screen items a delete takes on its own: a message she typed. A reply, a scheduled run's message
// or its answer, another room's answer that joined the chat, a message of hers that carried such an answer to the
// model, and a message taken into a running answer at a step, with the message whose answer took it, are not. Pure, so the page
// shows the bin by the same rule (Message.tsx) that the server refuses the rest by (forget-messages.ts), which also
// reads the message's own entry for an answer it carried.

// A scheduled run's items: `scheduled-user-<run>` and its answer's for a run on its own, `sched_<key>` and its parts'
// through the room's live session (persistent-room-background-execution.ts names them).
const SCHEDULED = /^(?:scheduled-|sched_)/;

/** Whether an item is a scheduled run's: its message, its answer or its failure line. A delete never takes one. */
export function isScheduledItem(item: unknown): boolean {
	const { id } = (item ?? {}) as { id?: unknown };
	return typeof id === "string" && SCHEDULED.test(id);
}

/**
 * The messages she typed among these items, oldest first, that carry no other room's answer. An answer's card joins
 * the chat when it lands, and her next typed message takes every answer waiting to the model; a scheduled run's
 * message takes none of them, so they wait on past it. A message taken into a running answer (`steered`) sits inside
 * that answer, which goes on after it and answers it too: neither it nor the message whose answer took it can go without
 * cutting the other's answer in two. Only the room's mark that it went in once the answer's last message asked for no
 * step (`afterAnswer`, persistent-room-turn-steps.ts) makes it a message of its own, as one sent after the answer would be:
 * what the chat shows can't tell, since a step may show no card.
 */
export function deletableMessages<Item>(items: readonly Item[]): Set<Item> {
	const typed = new Set<Item>();
	let waiting = false;
	let asked: Item | undefined;
	for (const item of items) {
		const { kind, id, steered, afterAnswer } = (item ?? {}) as { kind?: unknown; id?: unknown; steered?: unknown; afterAnswer?: unknown };
		if (kind === "consult") waiting = true;
		if (kind !== "user") continue;
		if (steered === true && afterAnswer !== true) {
			if (asked !== undefined) typed.delete(asked);
			waiting = false;
			continue;
		}
		asked = item;
		if (typeof id !== "string" || isScheduledItem(item)) continue;
		if (!waiting) typed.add(item);
		waiting = false;
	}
	return typed;
}
