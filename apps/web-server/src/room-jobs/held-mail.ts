/**
 * A mail that waits for the person's yes (held-step.ts) can wait for hours. They may want another word in it, and they may
 * have written to the same people meanwhile: from a room, or from their phone. Either changes its card, and a yes to the card
 * as it was before counts for nothing.
 */
import { heldCallShown, withHiddenCharactersShown } from "../../../../pi-package/extensions/mcp/room-scope.js";
import { besideFor, besideOf } from "../everyday-apps/call-shown.js";
import { shownWithWords, subjectTrouble, wordsLeft } from "../everyday-apps/card-mail.js";
import { type CardWords, cardWordsOf, fitsCard, rewordsCard, withCardWords } from "../everyday-apps/card-words.js";
import { everydayAppOf, kindOfTool } from "../everyday-apps/everyday-tools.js";
import { mailIsFor, readWrittenSince, withWritten, type WrittenSince, writtenTo } from "../everyday-apps/mail-on-card.js";
import { onMailSent } from "../everyday-apps/mail-sent.js";
import { WRITTEN_SINCE } from "../everyday-apps/mail-settings.mjs";
import { listPersistentAgents } from "../persistent-agents.js";
import { heldCardId } from "./held-step.js";
import { changeRoomJob, type HeldStep, listRoomJobs, type RoomJob } from "./jobs-store.js";

const asks = (job: RoomJob, card: string): job is RoomJob & { held: HeldStep } => job.state === "needs_you" && job.held !== undefined && heldCardId(job.held) === card;
const later = (held: HeldStep): number => (held.version ?? 0) + 1;

/** The person's own words for it. The card is made from the call that will run, never from what the page sent. */
export async function changeHeldWords(roomId: string, job: RoomJob, card: string, written: CardWords, leaving = false): Promise<RoomJob | { trouble: string } | null> {
	if (!asks(job, card)) return null;
	const { call } = job.held;
	const before = cardWordsOf(call.tool, call.args, job.held.card.parts);
	if (!before) return null;
	if (!fitsCard(before, written)) return { trouble: "That can't be changed here." };
	const words = leaving ? wordsLeft(call.tool, call.args, job.held.card.parts, written, withHiddenCharactersShown) : written;
	const other = subjectTrouble(call.args, words);
	if (other) return { trouble: other };
	const args = withCardWords(call.tool, call.args, words);
	const shown = await heldCallShown(roomId, { ...call, args }, besideFor(besideOf(job.held.card.parts), call.args, args)).catch(() => null);
	if (!shown) return { trouble: `${job.held.card.connector} can't be read now, so nothing was changed.` };
	const next = shownWithWords(call.tool, args, words, shown);
	if ("trouble" in next) return next;
	return changeRoomJob(roomId, job.id, (now) => (asks(now, card) ? { ...now, held: { ...now.held, version: later(now.held), ...(rewordsCard(before, words) ? { changed: true as const } : {}), call: { ...now.held.call, args }, card: { ...now.held.card, sent: next.sent, parts: next.parts } } } : null));
}

const noted = (held: HeldStep, written: readonly WrittenSince[]): HeldStep => ({ ...held, version: later(held), since: withWritten(held.since, ...written) });

/** Every mail that waits for one of the people `sent` went to, in any room, says so from now on. One that got a no can be asked about again, so it hears of it too. */
function noteOnWaiting(sent: WrittenSince): void {
	for (const room of listPersistentAgents("every room")) {
		for (const job of listRoomJobs(room.id)) {
			if (job.held?.call.tool !== "send_mail" || job.state === "working" || job.state === "done") continue;
			const written = writtenTo(mailIsFor(job.held.card.parts ?? []), sent);
			if (written) changeRoomJob(room.id, job.id, (now) => (now.held && now.state === job.state ? { ...now, held: noted(now.held, [written]) } : null));
		}
	}
}
onMailSent(noteOnWaiting);

/** For our own mail program, with the yes: since when it should look into Sent, and what the person has been told of. Null for any other call. */
export function lookAgainNote({ createdAt }: RoomJob, held: HeldStep, entry: unknown): Record<string, unknown> | null {
	if (kindOfTool(everydayAppOf(entry), held.call.tool) !== "mail" || held.call.tool !== "send_mail") return null;
	return { [WRITTEN_SINCE]: { since: held.lookedAt ?? createdAt, known: (held.since ?? []).map(({ at, subject }) => ({ at, subject })) } };
}

/** It found one: nothing went, and the question stands again with what it found. Null for an answer that is about something else. */
export function wroteMeanwhile(meta: unknown): ((job: RoomJob) => RoomJob) | null {
	const written = readWrittenSince((meta as Record<string, unknown> | undefined)?.[WRITTEN_SINCE]);
	if (written.length === 0) return null;
	return (job) => (job.held ? { ...job, worker: undefined, state: "needs_you", startedAt: undefined, held: { ...noted(job.held, written), lookedAt: Math.max(...written.map((each) => each.at)) } } : job);
}
