// What the room answers when asked how its learning stands (memory-learn-status.ts), for the page too: types alone.

/** "soon": there is something new, learned at the chat's next pause. "paused": the last one stopped part way and goes on after the next answer, or on her press. "none": nothing new to learn. */
export type LearnStatus = { state: "now" | "soon" | "paused" | "none" };

/** A model by the names a person knows it by; `on`: the AI it is reached through. */
export interface NotesModel {
	provider: string;
	model: string;
	name: string;
	on: string;
	/** It kept as much as any in our own tests (memory-learn-small-model.ts). */
	tested?: true;
	/** So small that it writes down things nobody said (tooWeakForNotes). */
	weak?: true;
}
/** Who takes the notes of the rooms that chat on one AI, or of one room (memory-learn-small-model.ts). */
export interface NotesByView {
	/** The provider those chats run on, and its name. */
	beside: string;
	on: string;
	/** What was picked here: the chat's own model, another, or null where nothing was. */
	pick: "chat" | NotesModel | null;
	/** Who takes the notes now; null: the chat's own model. */
	now: NotesModel | null;
	/** Picked, and it can't run now, so `now` takes the notes meanwhile. */
	gone?: NotesModel;
	/** The app takes this one where nothing was picked; or one to suggest, which is used only once picked. */
	byDefault?: NotesModel;
	suggested?: NotesModel;
	/** One room's: its chat's own model, and what it follows where it picked nothing (null: the chat's own model). */
	room?: { chat: string; weak?: true; follows: NotesModel | null };
}
/** Refused without `alsoTo`: the pick is another company's AI than the chat's, and what is said there then goes to both. */
export const NOTES_BY_ELSEWHERE = "notes_by_elsewhere";
