/**
 * How a job's steps stand once its report is written. An AI writes its report without a last word on its steps, so a job
 * read as done beside steps that looked untouched. What it didn't tick is asked of it once, and what it doesn't answer
 * for is shown as not known: the app never ticks a step by itself, but for the one the job was at as it ended.
 */
import type { AgentSession } from "@exxeta/exxperts-runtime";
import type { RoomJobStep } from "./job-view.js";

/** The one tool a job may use while it is asked, so that nothing else happens after its report. */
export const STEPS_TOOL = "job_progress";
const ANSWER_MS = 30_000;
const ABORT_MS = 5_000;

const open = (step: RoomJobStep): boolean => step.state === "now" || step.state === "next";

/** Whether its steps say less than its report does: one was still to come as it ended. */
export const stepsLeftOpen = (steps: readonly RoomJobStep[]): boolean => steps.some((step) => step.state === "next");

/** With nothing after it, the step a job was at is the one its report ended. Otherwise what was open stays as it is. */
export const stepsAtEnd = (steps: readonly RoomJobStep[]): RoomJobStep[] => (stepsLeftOpen(steps) ? [...steps] : steps.map((step) => (step.state === "now" ? { ...step, state: "done" } : step)));

/** The steps of a job that is done, as the person sees them: also of one that ended before a job was asked. */
export const stepsShownDone = (steps: readonly RoomJobStep[]): RoomJobStep[] => steps.map((step) => (open(step) ? { ...step, state: "unsaid" } : step));

/** The same steps with what the job answered for each. One it left out of its answer, or still calls open, isn't settled by it. */
export const stepsAnswered = (steps: readonly RoomJobStep[], answer: readonly RoomJobStep[]): RoomJobStep[] => steps.map((step) => {
	if (!open(step)) return step;
	const said = answer.find((each) => each.text === step.text)?.state;
	return { ...step, state: said === "done" || said === "left_out" ? said : "next" };
});

export const STEPS_QUESTION = "Your result is kept as you wrote it. The person's card still shows these steps open:";
const question = (steps: readonly RoomJobStep[]): string => `${STEPS_QUESTION}\n${steps.filter(open).map((step) => `- ${step.text}`).join("\n")}\n\nSend the whole list once more with ${STEPS_TOOL}: \`done\` only for a step you did, \`left_out\` for one you didn't do or did only in part. Do no more work and write nothing.`;

/** Asks the job's AI once which of its steps it did. Whatever comes of it, the report stands. */
export async function askForSteps(session: AgentSession, steps: readonly RoomJobStep[], race: <T>(work: Promise<T>) => Promise<T>): Promise<void> {
	let late: ReturnType<typeof setTimeout> | undefined;
	let gone: ReturnType<typeof setTimeout> | undefined;
	try {
		await race(Promise.race([
			session.prompt(question(steps)),
			new Promise<void>((resolve) => {
				late = setTimeout(() => {
					void Promise.resolve(session.abort()).catch(() => {});
					gone = setTimeout(resolve, ABORT_MS);
				}, ANSWER_MS);
			}),
		]));
	} finally {
		clearTimeout(late);
		clearTimeout(gone);
	}
}
