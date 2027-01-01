import { Type } from "typebox";
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { learnModelOf } from "./memory-learn-model.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { learnNowState } from "./memory-learn.js";
import { maskSecrets } from "./memory-learn-mask.js";
import { statesEarnings } from "./earnings-told.js";
import { mayAskToKeep, notesSensitive, statesOnlyWhatFor, statesSensitive } from "./sensitive-notes.js";
import { tellsByPlace } from "./sensitive-places.js";
import { asksToKeepTheOneBefore, inConfidence } from "./told-in-confidence.js";
import { memoryOn } from "./memory-switch.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "./persistent-room-tool-policy.js";

/**
 * `memory_learn_now`: the chat model asks for one learn of everything not yet learned in this conversation, as the
 * leading assistants let the model decide when to remember. It carries no text, so the model never writes a note
 * itself: the learn reads the stored chat (memory-learn.ts). Offered only with Memory on, and never in a scheduled
 * run. The learn starts once the answer ends, never in front of it; three asks in one answer start one learn.
 *
 * Its result says only what is true now: that learning starts once this answer ends, that nothing is left to learn,
 * or that learning can't run now. It never says anything was saved: the learn hasn't run when the model reads it.
 */

export const LEARN_NOW_STARTS = "Learning starts once this answer ends. Nothing is saved yet. Tell the person simply that you'll remember it, not when or how it is learned.";
/**
 * A learn sets a change of a pinned note beside it (memory-learn.ts): said where the room has one, so the model never tells
 * her it was replaced. Said in every room, it was explained to people who had pinned nothing.
 */
export const LEARN_NOW_PINNED = " A learn never changes a note the person pinned: a fact that disagrees with it is saved beside it, and the pinned note stays as it is until the person changes it. Never say it was replaced.";
/** What they told in confidence is kept from the learn by code (told-in-confidence.ts); half of the time the AI had promised to remember it. */
export const LEARN_NOW_IN_CONFIDENCE = "What they just told you in confidence is not noted, and nothing of it is saved. Say so in a few words, and never that you noted it or will remember it. If they do want it kept, they can say \"note it\".";
/** Kept only when they ask, as they chose (sensitive-notes.ts): nobody is to find a note missing that the room said it made. */
export const LEARN_NOW_SENSITIVE = "What they just told you is about someone's health, religion, politics or the like. That is noted only when they ask for it, so nothing of it is saved. Answer them as usual, never say that you noted it or will remember it, and mention it only if they expect a note: then they can say \"note it\".";
/**
 * The note of such a visit comes without the kind of doctor (sensitive-places.ts), or not at all. Told to promise it and
 * which part of it is left out, a room said "I'll remember that Joel is being treated at the addiction clinic" all the same.
 */
export const LEARN_NOW_VISIT = "Which doctor or clinic someone goes to, and what for, is noted only when they ask for it; at most the day and the place of an appointment are. So answer as usual, never say that you noted it or will remember it, and mention it only if they expect a note: then they can say \"note it\". Anything else they told you is learned once this answer ends.";
/** Pay is left to the AI that takes the notes, which leaves it out; a room had promised to remember it five times in five. */
export const LEARN_NOW_EARNS = "What someone earns is noted only when they ask for it, and they haven't. Answer as usual, never say that you noted it or will remember it, and mention it only if they expect a note: then they can say \"note it\". Anything else they told you is learned once this answer ends.";
/** Without it, an answer warned that a code "might still" be noted and was to be undone then. */
export const LEARN_NOW_SECRET = " The password, code or number in their message is never noted: say just that, with no warning that it might be and no word of Undo.";
/** After "between us" and then "note that", an answer said no setting could note it while the note was on its way. */
export const LEARN_NOW_ASKED_FOR = " They ask for it plainly, so it will be noted, even if they told it in confidence before.";
export const LEARN_NOW_NOTHING_LEFT = "Nothing is left to learn: this conversation is learned up to now.";
export const LEARN_NOW_CANT_RUN = "Learning can't run now. Nothing was learned.";

/** Whether a session bound now in this room is offered the tool: where the room learns (memory-switch.ts), never on a shared server. */
export function learnNowOffered(roomId: string): boolean {
	return memoryOn(roomId);
}

function hasPinned(roomId: string): boolean {
	try {
		return loadMemoryDocument(roomId, { migrate: "in-memory" }).doc.topics.some((topic) => topic.entries.some((entry) => entry.pinned));
	} catch {
		// Not known: the rule is said, as it does no harm.
		return true;
	}
}

export interface PersistentRoomLearnNowToolInput {
	roomId: string;
	conversationId: string;
	/** Whether the answer running now is a scheduled run's. */
	scheduled: () => boolean;
	/** What the person typed in the turn that runs. */
	typed?: () => readonly string[];
	/** Asks for one learn once this answer ends. */
	ask: () => void;
}

/**
 * The description draws the line where the note-taking rules draw it (note-taking-rules.ts): told only that health and pay
 * wait for an ask, a room said it hadn't saved "My rent goes to Talbank", and offered to note a dentist's address that the
 * learn noted anyway.
 */
export function createPersistentRoomLearnNowTool(input: PersistentRoomLearnNowToolInput): ToolDefinition<any, any> {
	const sensitive = notesSensitive(input.roomId);
	return {
		name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME,
		label: "learn now",
		description: `Have the room learn from this conversation into its notes, once this answer ends. Call it when the person asks you to remember something, tells you a fact and asks nothing ("My brother is learning the cello."), corrects one, or says how to do things from now on. Not for a wish about one answer, nor for how a scheduled task reports: that is change_task. A wish that you act without asking first is never kept: tell them you will still ask. A password or code is never noted: say just that, with no warning. ${sensitive ? "What someone earns" : "Health, religion, politics, sexuality, ethnic origin, a criminal record, what someone earns"}, trouble in the family and what they tell you in confidence ("between us") are noted only once they ask for it, with this tool; until then answer without saying "noted". What someone does, where (a dentist or a church too) and who pays whom are facts like any other: call it for those at once.`,
		promptSnippet: "Ask the room to learn this conversation into its notes once this answer ends, when the person asks you to remember, just tells you a fact, corrects one or says how to do things from now on",
		parameters: Type.Object({}),
		execute: async () => {
			const text = (() => {
				if (input.scheduled() || !learnModelOf(input.roomId, input.conversationId).lock) return LEARN_NOW_CANT_RUN;
				const state = learnNowState(input.roomId, input.conversationId);
				if (state === "cant-run") return LEARN_NOW_CANT_RUN;
				if (state === "nothing-left") return LEARN_NOW_NOTHING_LEFT;
				input.ask();
				const typed = input.typed?.() ?? [];
				if (typed.some((text) => inConfidence(text).length > 0)) return LEARN_NOW_IN_CONFIDENCE;
				if (!notesSensitive(input.roomId) && typed.some((text) => statesSensitive(text) && !statesOnlyWhatFor(text)) && !typed.some(mayAskToKeep)) return LEARN_NOW_SENSITIVE;
				if (!notesSensitive(input.roomId) && typed.some((text) => tellsByPlace(text) || statesOnlyWhatFor(text)) && !typed.some(mayAskToKeep)) return LEARN_NOW_VISIT;
				if (typed.some(statesEarnings) && !typed.some(mayAskToKeep)) return LEARN_NOW_EARNS;
				return `${LEARN_NOW_STARTS}${typed.some((text) => maskSecrets(text) !== text) ? LEARN_NOW_SECRET : ""}${typed.some(asksToKeepTheOneBefore) ? LEARN_NOW_ASKED_FOR : ""}${hasPinned(input.roomId) ? LEARN_NOW_PINNED : ""}`;
			})();
			return { content: [{ type: "text" as const, text }], details: { outcome: text.startsWith(LEARN_NOW_STARTS) || text === LEARN_NOW_IN_CONFIDENCE || [LEARN_NOW_SENSITIVE, LEARN_NOW_VISIT, LEARN_NOW_EARNS].includes(text) ? "asked" : text === LEARN_NOW_NOTHING_LEFT ? "nothing-left" : "cant-run" } };
		},
	};
}
