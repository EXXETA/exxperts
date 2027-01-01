import type { Deed } from "../../web-server/src/said-done";
import { saidWithoutDoing } from "../../web-server/src/said-done-items";
import { filesNeverMade } from "./nothing-opened";
import type { ChatItem } from "./types";
import { t } from "./words";

const OVER_ANSWER: Readonly<Record<Deed, string>> = {
	sent: t("Nothing was sent for this answer"),
	calendar: t("No calendar was changed for this answer"),
	booked: t("Nothing was booked, bought or paid for this answer"),
	task: t("No reminder or task was changed for this answer"),
	file: t("No file was changed for this answer"),
	picture: t("No picture was made for this answer"),
	"goes on": t("Nothing is running for this answer"),
	looked: t("No calendar or mailbox was opened for this answer"),
	announced: t("Stopped before it was done"),
};

/**
 * The line over each finished answer that says it did what no step did, by the answer's id, and the answers of the same
 * turn that the next one stands for. A file that is missing has its own row under the answer, with a button that has it made.
 */
export function notSoLines(items: readonly ChatItem[], finished: { has(id: string): boolean }): { lines: ReadonlyMap<string, string>; takenBack: ReadonlySet<string> } {
	const { ends, takenBack } = saidWithoutDoing(items);
	const missing = ends.size > 0 ? filesNeverMade(items, finished) : new Map();
	return { lines: new Map([...ends].flatMap(([id, deed]) => (finished.has(id) && !missing.has(id) ? [[id, OVER_ANSWER[deed]] as const] : []))), takenBack };
}
