// The sentences of Forget on a note that both the server and the page say, in one place. No imports: the page reads it too.

/** A Memorize, Review or Remember that a Forget or the archive's Delete discarded: what its card and its refused save say. */
export const MEMORY_RUN_FORGOTTEN_SENTENCE = "A note was deleted while this ran, so nothing from it was saved.";

/** A Remember or a memory update that a message's delete threw away: the same card and refused save, for a message. */
export const MESSAGE_DELETED_RUN_SENTENCE = "A message was deleted while this ran, so nothing from it was saved.";

/** A Forget with more places ticked than one request takes: nothing was forgotten. */
export const FORGET_TOO_MANY_SENTENCE = "Too many places are ticked to forget at once, so nothing was forgotten.";

/** A Forget that could not take the note's words out of every place: the note is not forgotten yet. */
export const FORGET_NOT_FINISHED_SENTENCE = "This note couldn't be forgotten completely. Try Forget again.";

/** Any memory save, a Forget included, while an earlier Forget on a note has not finished: nothing was changed. */
export const FORGET_WAITS_SENTENCE = "A note you forgot isn't gone yet, so memory can't change. Try Forget on it again.";

/** A Forget refused before anything was erased: an earlier conversation holds the note in a part Forget can't change. */
export const FORGET_EARLIER_CONVERSATION_SENTENCE = "This note can't be forgotten: an earlier conversation still holds it, and Forget can't change that one.";

// The archive's Delete erases as Forget does, and says so in its own words where it is refused.
/** An archive Delete that could not take the note's words out of every place: the note is not gone yet. */
export const DELETE_NOT_FINISHED_SENTENCE = "This note couldn't be deleted completely. Try Delete again.";
/** Any memory save while an archive Delete has not finished: nothing was changed. */
export const DELETE_WAITS_SENTENCE = "A note you deleted isn't gone yet, so memory can't change. Try again.";
/** An archive Delete refused before anything was erased: an earlier conversation holds the note in a part the erase can't change. */
export const DELETE_EARLIER_CONVERSATION_SENTENCE = "This note can't be deleted: an earlier conversation still holds it.";
/** An archive Delete refused because what it takes changed after its question was asked: nothing was deleted. */
export const DELETE_CHANGED_SENTENCE = "This note changed meanwhile, so nothing was deleted. Try Delete again.";
