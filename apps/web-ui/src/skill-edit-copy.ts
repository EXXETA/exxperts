/** Words of changing a skill in the app that its checks read too. */
import { joinWithAnd } from "./skill-source-copy";
import { plural } from "./words";

export const EDIT_SKILL = "Edit";
/** On a skill the app doesn't own, such as one that comes with it. */
export const EDIT_SKILL_COPY = "Edit a copy";
export const SAVE_SKILL = "Save";
export const DISCARD_SKILL_CHANGES = "Discard";
export const SKILL_NOT_SAVED_YET = "Not saved yet";
export const SKILL_NOT_KEPT_YET = "Not kept yet, trying again";
/** In the place of Edit, while something typed waits to be saved. */
export const KEEP_EDITING = "Keep editing";
export const SKILL_UNSAVED_LINE = "You have changes that aren't saved yet. Rooms don't use them.";
/** On the skill's row in the library. */
export const SKILL_UNSAVED_ROW = "Changes not saved yet";
export const SKILL_SAVED_LINE = "Saved. Rooms use it from their next message.";
export const SKILL_SAVED_TOGETHER_LINE = "Saved. It was also changed somewhere else, and both changes are in it.";
export const SKILL_OTHER_TAKEN_LINE = "You took the other text. Yours stays among its earlier versions.";
export const SKILL_SAVE_FAILED_LINE = "This couldn't be saved. Your text is still here. Try again.";
export const SKILL_NOT_OPENED_LINE = "This skill couldn't be opened for writing. Try again.";
export const SKILL_INSTRUCTIONS_NEEDED_LINE = "Write what the room should do.";
export const SKILL_CLASH_LINE = "This skill was also changed somewhere else, in the same lines. Which text should it have? The other one stays among its earlier versions.";
export const TAKE_THE_OTHER = "Take the other";
export const KEEP_MINE = "Keep mine";
export const COPY_MY_TEXT = "Copy my text";
export const SKILL_ONLY_HERE_LINE = "Your text couldn't be kept among the skill's earlier versions. Copy it first if you may still need it.";
export const SKILL_LOOSE_LINE = "Your text can't be kept right now, and this browser has no room for it either, so it stands only on this page. Leave the page open, or copy the text to a safe place.";
export const SKILL_GONE_LINE = "This skill was deleted meanwhile. Your text is still here.";
export const SAVE_AS_NEW_SKILL = "Save as a new skill";
export const DISCARD_QUESTION = { title: "Discard your changes?", body: "The skill stays as it was last saved.", confirmLabel: DISCARD_SKILL_CHANGES, cancelLabel: "Keep them", danger: true } as const;

/** The top of a SKILL.md holds its name and its description between two lines of dashes. */
export const SKILL_DAMAGED_LINE = "The top of this skill's file is damaged, so rooms may not know when to use it. Press Edit to mend it.";
export const SKILL_DAMAGED_EDIT_LINE = "The top of this skill's file is damaged, and this is how it reads mended. Check it, then save. The damaged file stays among its earlier versions.";

/** Under the title while it is changed: who goes on with the saved text meanwhile. */
export function skillEditLead(rooms: readonly string[], company: boolean, otherFiles: number): string {
	const who = company || rooms.length === 0 ? "Rooms use what you change once you save it."
		: rooms.length > 3 ? `Used in ${rooms.length} rooms. Nothing changes there until you save.` : `Used in ${joinWithAnd([...rooms])}. Nothing changes there until you save.`;
	return otherFiles > 0 ? `${who} ${plural(otherFiles, "Its other file stays as it is.|Its {n} other files stay as they are.")}` : who;
}

export const skillCopiedLine = (name: string): string => `This copy is yours. Rooms go on with “${name}” until you switch the copy on there.`;

export const EARLIER_VERSIONS = "Earlier versions";
export const UNDO_SKILL_CHANGE = "Undo this change";
export const GO_BACK_BEFORE = "Go back to before this";
export const SKILL_WENT_BACK_LINE = "The skill is as it was before that change. Rooms use it from their next message.";
export const SKILL_AUTO_UPDATE_OFF_LINE = "Update automatically is off now, so that it stays this way.";
export const SKILL_WORDS_ONLY_LINE = "Its other files from then aren't kept. Going back brings its words only.";
export const SKILL_VERSION_DID = { you: "You changed it", update: "Updated from its repository", replace: "You replaced it", back: "You went back", outside: "Changed outside the app" } as const;
