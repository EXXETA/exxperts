// What the import's routes answer (memory-import.ts), for the page too, which can't read the server's own modules.

import type { ImportSource } from "./memory-import-check.js";

/** How full the room's memory is. */
export interface ImportBudget {
	reviewTargetTokens: number;
	budgetTokens: number;
	overBudget: boolean;
}

/** What the room has already beside one imported note. */
export interface ImportNoteCheck {
	/**
	 * `here`: the room has it. `differs`: notes of the room can't be true together with it. `like`: the room says it in
	 * other words. `twin`: an earlier note of this list does. `gone`: it was brought in before, and the person changed or
	 * removed it since. `left`: they left it out the last time. `part`: the room knows a part of it. Absent: nothing of it.
	 */
	is?: "here" | "differs" | "like" | "twin" | "gone" | "left" | "part";
	/** The notes that say so: the room's own with their ids, or the list's. */
	notes?: Array<{ id?: string; text: string }>;
	/** How much of the room's memory it takes. */
	tokens: number;
}

export interface ImportCheckAnswer {
	agentId: string;
	notes: ImportNoteCheck[];
	budget: ImportBudget;
	/** The room's notes are being updated for a new version: nothing can be saved until that is done. */
	updating?: true;
}

export interface ImportSaveAnswer {
	agentId: string;
	/** What Undo names. Null when every note was there already. */
	saveId: string | null;
	saved: number;
	/** The room's notes that went to its archive, since the person took a brought one in their place. */
	replaced: number;
	/** Ticked notes that were not saved: the room had them, or they did not pass the check. */
	here: number;
	refused: number;
	budget: ImportBudget;
	alreadySaved?: true;
}

/** The room's newest import, which can be taken back from the import's own window too. */
export interface LastImport {
	saveId: string;
	source: ImportSource;
	count: number;
	at: string;
	undone: boolean;
}
