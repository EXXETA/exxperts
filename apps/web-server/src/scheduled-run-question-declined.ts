// On a scheduled run's record, among its warnings: a question came up in the run and nobody could answer it. The Scheduled
// page reads it; the conversation says which question it was.
export const RUN_QUESTION_DECLINED = "question_declined";

/** And: a step was kept for the person's yes (room-jobs/held-step.ts). What became of it stands with the room's jobs, until that is deleted or the next run asks the same. */
export const RUN_STEP_KEPT = "step_kept";

/** And: the person's mail or calendar couldn't be reached at the end, so what the run says rests on less than it should. */
export const RUN_AWAY = { mail: "mail_away", calendar: "calendar_away" } as const;

/** What the model reads instead of an answer. The gate adds that nothing was sent, and to leave it undone and say so. The page knows such a step by these words. */
export const HELD_FOR_THE_PERSON = "Nobody is here now, so this has not been done. It is kept as you wrote it and waits for the person's yes.";
/** After that, so what the model says fits the question that stands below it: a kept mail is no matter closed. */
export const HELD_SAY_SO = "They see it with a button to say yes, right below what you write now. So say that it is ready and waits for their yes, and don't ask what to change.";
