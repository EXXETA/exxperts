const SENDS = /\b(?:send|sends|sending|reply|replies|answer|answers|respond|forward|write|tell|schick\w*|sende\w*|antworte\w*|beantworte\w*|schreib\w*)\b/i;
const MAIL = /\b(?:e-?mails?|mails?)\b|[^\s@]@[^\s@]/i;

/** Under a task's instructions that may end in a mail: it is said before the task is made that no mail goes out without the person (room-jobs/held-step.ts). */
export function TaskWaits({ prompt }: { prompt: string }) {
	if (!SENDS.test(prompt) || !MAIL.test(prompt)) return null;
	return <span className="sched-line" role="status">A mail it writes to someone waits until you press Send.</span>;
}
