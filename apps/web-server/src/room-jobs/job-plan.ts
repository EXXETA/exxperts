/**
 * The plan of a research job, which the person sees before anything runs: what it answers, where it looks, about how long,
 * and the most it may use (job-limit.ts). The chat's AI writes it as it makes the job, so it costs no call of its own. The
 * job waits with it like a question, and one press starts it.
 *
 * That press is also the yes to the public pages the job finds, in place of the question it would ask a moment later
 * (job-pages.ts), and the card says so in the same words. Like that yes it is only in memory: after a restart, or a change
 * of what the room may do, the job asks. Only a press on the card gives it. A job the chat's AI starts at the person's word
 * asks for its pages as any other.
 */
import { aiSearchesItself } from "../../../../pi-package/extensions/web-search/native-provider-search.js";
import { effectiveConversationEffortChoice } from "../persistent-room-effort-settings.js";
import { firstLimit, limitKind, limitsFor, modelOf } from "./job-limit.js";
import { planPagesReach } from "./job-pages-words.js";
import { isMoney, type JobLimit, type JobPlanStart, type JobPlanView, limitsLike, limitWords, PLAN_PLACES_MAX, PLAN_QUESTION_MAX, PLAN_QUESTIONS_MAX, PLAN_READY, sameLimit } from "./job-plan-words.js";
import { roomRightsNow } from "./job-rights.js";
import { answersHoldWith, openPagesFor } from "./jobs-running.js";
import { changeRoomJob, jobLine, type RoomJob } from "./jobs-store.js";

/** As it is kept with the job. */
export interface JobPlan {
	questions: string[];
	places: string;
	/** When the person was asked, which is also what a press on this card is held against. */
	askedAt: number;
	/** When it was started; none while it waits. */
	startedAt?: number;
	/** The person changed it before they started it. */
	changed?: true;
}

const DEFAULT_PLACES = "Public websites";
const listed = (questions: unknown): string[] => [...new Set((Array.isArray(questions) ? questions : []).map((each) => jobLine(each, PLAN_QUESTION_MAX)).filter(Boolean))].slice(0, PLAN_QUESTIONS_MAX);

/** The plan as the chat's AI wrote it. One it left out is made of the job's steps, so that the person sees one all the same. */
export function planOf(written: { questions?: unknown; places?: unknown } | undefined, steps: readonly string[] | undefined, name: string): JobPlan {
	const questions = listed(written?.questions), instead = questions.length > 0 ? questions : listed(steps);
	return { questions: instead.length > 0 ? instead : [jobLine(name, PLAN_QUESTION_MAX)], places: jobLine(written?.places, PLAN_PLACES_MAX) || DEFAULT_PLACES, askedAt: Date.now() };
}

/** Whether the job waits for the person to start it. */
export const planWaits = (job: Pick<RoomJob, "plan" | "state">): boolean => job.state === "needs_you" && job.plan !== undefined && job.plan.startedAt === undefined;
/** Whether nothing of it has run, also where the person put it aside. */
export const planUnstarted = (job: Pick<RoomJob, "plan">): boolean => job.plan !== undefined && job.plan.startedAt === undefined;

/** About how long research of this size works, in minutes. */
export const aboutMinutes = (questions: number): number => (questions <= 2 ? 5 : questions <= 5 ? 10 : 15);

const threadOf = (job: RoomJob): string => job.conversationId ?? job.id;
/** How long its AI thinks, as chosen in its chat; about the middle where nothing was. */
export const levelIn = (roomId: string, threadId: string): string => effectiveConversationEffortChoice(roomId, threadId) ?? "medium";
const levelOf = (job: RoomJob): string => levelIn(job.roomId, threadOf(job));
/** Whether Start is a yes to its pages too: only where the job would ask for them. */
const asksPages = (job: RoomJob): boolean => !job.asksForPages && !(job.refused?.length) && !roomRightsNow(job.roomId, threadOf(job)).free;

const planCardId = (plan: JobPlan): string => `plan_${plan.askedAt}`;

/** The plan as the page draws it, among the room's other questions. */
export function planCard(job: RoomJob): { id: string } & Record<string, unknown> {
	const plan = job.plan!, model = modelOf(job.model);
	const aiSearches = !!model && aiSearchesItself(model);
	const view: JobPlanView = { questions: plan.questions, places: plan.places, about: aboutMinutes(plan.questions.length), limit: limitNow(job), limits: limitsFor(job.model, levelOf(job)), ...(asksPages(job) ? { pages: planPagesReach(aiSearches) } : {}) };
	return { id: planCardId(plan), kind: "plan", title: PLAN_READY, askedAt: plan.askedAt, plan: view, lasting: false };
}

/** The limit it has, or the usual one for how its AI is paid now. */
const limitNow = (job: RoomJob): JobLimit => (job.limit && isMoney(job.limit) === (limitKind(job.model) === "dollars") ? job.limit : firstLimit(job.model, job.plan!.questions.length, levelOf(job), job.roomId));

/** What the person sent with Start; null where it isn't a plan. */
export function readPlanStart(value: unknown): JobPlanStart | null {
	const sent = value as Partial<JobPlanStart> | null;
	const questions = listed(sent?.questions), limit = sent?.limit;
	if (questions.length === 0 || !limit || typeof limit !== "object") return null;
	const known = limitsLike(limit as JobLimit).find((each) => sameLimit(each, limit as JobLimit));
	return known ? { questions, places: jobLine(sent?.places, PLAN_PLACES_MAX) || DEFAULT_PLACES, limit: known, ...(sent?.askForPages === true ? { askForPages: true as const } : {}) } : null;
}

/** What the plan tells the job, after its assignment. */
export function planInWords({ plan, limit }: Pick<RoomJob, "plan" | "limit">): string {
	if (!plan) return "";
	return [...(plan.startedAt ? ["The person has read this plan and started it, so keep to it."] : []), ...(plan.changed ? ["They changed it: where it differs from the assignment above, the plan counts."] : []), "", "Questions to answer:", ...plan.questions.map((question) => `- ${question}`), "", `Where to look: ${plan.places}`, ...(limit && !plan.startedAt ? ["", `At most: ${limitWords(limit)}`] : limit ? ["", "Its time and cost have a limit, and once that is near you are asked for the result right away. So begin with what matters most, and don't open what won't change an answer."] : [])].join("\n");
}

/**
 * Starts a job whose plan waits. `card`: the one the person pressed; an older one counts for nothing, so neither a page left
 * open nor a second device starts a plan as it was. Without `press` the chat's AI passes the person's word on, and nothing
 * is opened by it.
 */
export function startPlan(roomId: string, jobId: string, begin: (job: RoomJob) => RoomJob, press?: { card: string; start: JobPlanStart }): RoomJob | null {
	const job = changeRoomJob(roomId, jobId, (now) => {
		if (!planWaits(now) || (press && planCardId(now.plan!) !== press.card)) return null;
		const plan = now.plan!, start = press?.start;
		const changed = start && (JSON.stringify(start.questions) !== JSON.stringify(plan.questions) || start.places !== plan.places);
		const kind = limitKind(now.model);
		// Paid otherwise since the card was drawn: the usual limit of the right kind.
		const limit = start && isMoney(start.limit) === (kind === "dollars") ? start.limit : limitNow(now);
		return begin({ ...now, plan: { ...plan, ...(start ? { questions: start.questions, places: start.places } : {}), ...(changed ? { changed: true as const } : {}), startedAt: Date.now() }, limit, ...(changed && now.before ? { before: { ...now.before, own: [now.before.own, ...start.questions.filter((each) => !plan.questions.includes(each)), ...(start.places === plan.places ? [] : [start.places])].join("\n") } } : {}), ...(start?.askForPages ? { asksForPages: true as const } : {}) });
	});
	if (job && press && !press.start.askForPages && asksPages(job)) {
		// The rights first: what is allowed holds with them, and a change of them until its turn begins takes it back.
		answersHoldWith(jobId, roomRightsNow(roomId, threadOf(job)));
		openPagesFor(jobId);
	}
	return job;
}

/** Puts a plan the person had put aside before them again. */
export const askPlanAgain = (roomId: string, jobId: string): RoomJob | null => changeRoomJob(roomId, jobId, (now) => (now.state === "stopped" && planUnstarted(now) ? { ...now, state: "needs_you", problem: undefined, endedAt: undefined, seenAt: undefined, roomOpenedAt: undefined, unanswered: undefined, plan: { ...now.plan!, askedAt: Date.now() } } : null));
