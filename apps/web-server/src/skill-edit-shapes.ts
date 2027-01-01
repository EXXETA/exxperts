/** What the page and the server tell each other while a person changes a skill of their own: no import, so the page reads it as it is. */

/** A kept version of a skill. `by`: who left it so; "outside" is a change made on the computer without the app. */
export interface SkillVersion {
	id: string;
	/** When it became so. */
	at: number;
	bytes: number;
	by: "you" | "update" | "replace" | "back" | "outside";
	/** Its other files, such as scripts, weren't kept: going back brings its words alone. */
	wordsOnly?: true;
}

export interface SkillVersions { versions: SkillVersion[] }

/** A version's text as the page edits it, and what its other files hold, by their hash; `files` is missing where they weren't kept. */
export interface SkillVersionText { text: string; files?: Record<string, string> }

/** What a person can change in a skill: the name it is shown by, the line that says when to use it, and its instructions. */
export interface SkillFields { name: string; line: string; instructions: string }

/** The three as one text, for keeping, comparing and putting together: the first two are one line each. */
export const skillText = ({ name, line, instructions }: SkillFields): string => `${name}\n${line}\n${instructions}`;

export function skillFieldsOf(text: string): SkillFields {
	const [name = "", line = "", ...rest] = text.split("\n");
	return { name, line, instructions: rest.join("\n") };
}

/** A skill's text and its version. */
export interface SkillText { version: string; text: string }

/** A skill open for writing. */
export interface SkillToEdit {
	/** What the page shows: the unsaved text, else the skill's own. Its version is the one the next keep names. */
	now: SkillText;
	/** The skill as it was when the person began to write. */
	base: SkillText;
	/** When the unsaved text was last kept; missing where there is none. */
	unsavedAt?: number;
	/** The top of the file, with its name and line, can't be read. */
	damaged?: true;
}

/** The skill is another by now: what it is, for the page to put both together. */
export const SKILL_CHANGED_MEANWHILE = "skill-changed-meanwhile";
