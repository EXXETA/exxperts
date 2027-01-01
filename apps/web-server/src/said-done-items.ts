// The same as said-done.ts, read from a chat as the page holds it: which answers say that something was done with no step
// behind it. For the line over such an answer, and for the lists of rooms, which would say "I've sent the email" under the
// room's name. Read by the page and by the server, so nothing here needs either.

import { mayBeDone } from "./connector-call-open.js";
import { onceByText } from "./read-once.js";
import { answerRead, askedRead, CARD_WAITS, type Deed, filesChanged, saidNotDone, type StepTaken, taskNotDone } from "./said-done.js";

/** What is so, in the words of what was said. */
export const NOT_SO: Readonly<Record<Deed, string>> = {
	sent: "Nothing was sent",
	calendar: "No calendar was changed",
	booked: "Nothing was booked, bought or paid",
	task: "No reminder or task was changed",
	file: "No file was changed",
	picture: "No picture was made",
	"goes on": "Nothing is running",
	looked: "No calendar or mailbox was opened",
	announced: "Stopped before it was done",
};

/** What stands in a chat, as far as this reads it. */
interface Item { kind?: unknown; id?: unknown; text?: unknown; streaming?: unknown; stoppedAt?: unknown; task?: unknown; attachments?: unknown; name?: unknown; args?: unknown; result?: unknown; status?: unknown; details?: unknown }

const stepOf = ({ name, args, result, status, details }: Item): StepTaken => ({ tool: String(name), args, files: filesChanged(details), failed: (status === "error" || typeof (details as { error?: unknown } | null | undefined)?.error === "string") && !(name === "mcp" && mayBeDone({ content: [{ type: "text", text: result }], isError: status === "error", ...(details && typeof details === "object" ? { details: details as Record<string, unknown> } : {}) })), ...(typeof result === "string" ? { result } : {}) });

/** The texts of a chat, each read once for as long as the chat holds it. */
const answerOnce = onceByText(answerRead);
const askedOnce = onceByText(askedRead);

/**
 * The answers that end a turn and say what isn't so, by their ids, and those said before them in the same turn, which the
 * room was sent back for (not-done-told.ts): the next answer stands in their place. A task on a card that waits for a press
 * is told there, so such an answer isn't among them. `from`: only what stands from this item on is looked at.
 */
export function saidWithoutDoing(items: readonly unknown[], from = 0): { ends: ReadonlyMap<string, Deed>; takenBack: ReadonlySet<string> } {
	const ends = new Map<string, Deed>(), takenBack = new Set<string>();
	let asked: Item | null = null, before: StepTaken[] = [], since: StepTaken[] = [], last: { id: string; deed: Deed | null } | null = null;
	const close = () => {
		if (last?.deed && !since.some((step) => CARD_WAITS.test(step.result ?? ""))) ends.set(last.id, last.deed);
		last = null;
	};
	for (const [at, each] of items.entries()) {
		const item = (each ?? {}) as Item;
		if (item.kind === "user") {
			close();
			// A file they attached was read with the message.
			[asked, before, since] = [item, [...before, ...since], Array.isArray(item.attachments) && item.attachments.length > 0 ? [{ tool: "read_file" }] : []];
		} else if (item.kind === "tool") {
			since.push(stepOf(item));
			last = null;
		} else if (item.kind === "assistant") {
			if (at < from || typeof item.text !== "string" || !item.text.trim() || !asked || item.streaming) continue;
			// Stopped by the person: they know that it isn't done.
			if (item.stoppedAt !== undefined) { last = null; continue; }
			if (last?.deed) takenBack.add(last.id);
			const words = String(asked.text ?? ""), read = answerOnce(item, item.text), wants = askedOnce(asked, words);
			last = { id: String(item.id), deed: asked.task ? taskNotDone(words, item.text, since, read, wants) : saidNotDone(words, item.text, since, before, read, wants) };
		} else if (item.kind !== "thinking" && item.kind !== "system") last = null;
	}
	close();
	return { ends, takenBack };
}
