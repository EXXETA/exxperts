/**
 * The tools of long jobs: what the chat starts and reads them with, and what a job says how it goes and asks with.
 */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { oneOf } from "../tool-choices.js";
import { PERSISTENT_ROOM_JOB_TOOL_NAMES } from "../persistent-room-tool-policy.js";
import type { PersistentAgentModelLock } from "../persistent-agents.js";
import { changeRoomJob, fileLeft, JOB_ANSWER_MAX, JOB_STEP_MAX, JOB_STEPS_MAX, jobEnded, jobLine, listRoomJobs, readRoomJob, type RoomJob, unfinishedRoomJobs } from "./jobs-store.js";
import { everydayCallText, partsThatGo } from "../everyday-apps/call-shown.js";
import { writtenIn, yearsLeftOut } from "../named-days.js";
import { lastOwnWords, ownWordsOf, personsOwnText } from "../room-web-reader.js";
import { NOT_SO } from "../said-done-items.js";
import { fileForJob, isFileKind, JOB_FILE_KINDS } from "./job-file.js";
import { givenPages } from "./job-words.js";
import { chatBefore } from "../carried-words.js";
import { roomSkillFolders } from "../skills-executable.js";
import { answerRoomJob, heldStands, PLAN_STANDS, startPlannedJob, startRoomJob, tellRoomJob, UNFINISHED_JOBS_MAX } from "./jobs.js";
import { firstLimit } from "./job-limit.js";
import { levelIn, planInWords, planOf, planWaits } from "./job-plan.js";
import { PLAN_QUESTIONS_MAX } from "./job-plan-words.js";
import { deleteRoomJob, running, stopRoomJob } from "./jobs-running.js";
import { stepsAnswered, stepsShownDone } from "./steps-at-end.js";
import { createTaskOfferTool } from "./task-offer-tool.js";
import { createRoomOfferTool, type MakeRoom } from "./room-offer-tool.js";
import { isTemporaryRoom } from "../temporary-room.js";
import { createTaskChangeTool } from "../scheduled-task-change-tool.js";

const [START_JOB, CHECK_JOBS] = PERSISTENT_ROOM_JOB_TOOL_NAMES;
const OPTION_MAX = 120;
const QUESTION_MAX = 600;

const said = (text: string, details: Record<string, unknown> = {}) => ({ content: [{ type: "text" as const, text }], details });

/** A job's own two tools: its steps, and its one question at a time. */
export function createJobTools(roomId: string, jobId: string): ToolDefinition<any, any>[] {
	const progress: ToolDefinition<any, any> = {
		name: "job_progress",
		label: "job progress",
		description: "Show the person how this job goes: all its steps, each with where it stands. Send the whole list each time, at the start and when a step is done, in one go with the next step's own tools. As you write the result, only the last step may still be open: it is marked done when you end. `left_out`: not done, or only in part. Short steps in the person's words, two to eight of them, one of them now.",
		parameters: Type.Object({
			steps: Type.Array(Type.Object({ text: Type.String({ description: "The step in a few words" }), state: oneOf(["done", "now", "next", "left_out"]) }), { minItems: 1, maxItems: JOB_STEPS_MAX }),
		}),
		execute: async (_id: string, params: { steps: RoomJob["steps"] }) => {
			const steps = params.steps.map((step) => ({ text: jobLine(step.text, JOB_STEP_MAX), state: step.state })).filter((step) => step.text);
			const settling = running.get(jobId)?.settling === true;
			changeRoomJob(roomId, jobId, (job) => (jobEnded(job) ? null : { ...job, steps: settling ? stepsAnswered(job.steps, steps) : steps }));
			// Asked for by itself after the result, it is all there was to say.
			return { ...said("Shown on the card."), ...(settling ? { terminate: true } : {}) };
		},
	};
	const ask: ToolDefinition<any, any> = {
		name: "ask_person",
		label: "ask the person",
		description: "Ask the person one question on this job's card, when only they can answer it and the answer changes the result. Say in `why` what hangs on it. The job rests until they answer, minutes or days later, so do everything that doesn't depend on it first, and call no other tool beside it. Never for a page that checks for robots: finish without it.",
		parameters: Type.Object({
			question: Type.String({ description: "One short question that can be answered without reading anything else" }),
			options: Type.Optional(Type.Array(Type.String(), { maxItems: 4, description: "The likely answers, a few words each, the one you would pick first" })),
			why: Type.Optional(Type.String({ description: "One sentence: what depends on the answer" })),
		}),
		execute: async (_id: string, params: { question: string; options?: string[]; why?: string }) => {
			const text = jobLine(params.question, QUESTION_MAX);
			if (!text) return said("The question is empty. Ask it in words, or go on without it.");
			const options = [...new Set((params.options ?? []).map((option) => jobLine(option, OPTION_MAX)).filter(Boolean))].slice(0, 4);
			const why = jobLine(params.why, QUESTION_MAX);
			const asked = changeRoomJob(roomId, jobId, (job) => (jobEnded(job) ? null : { ...job, question: { text, ...(why ? { why } : {}), ...(options.length > 0 ? { options } : {}), askedAt: Date.now() } }));
			// The turn ends here, and the answer starts the next one.
			return { ...said(asked ? "Asked. The job goes on when they answer." : "The job has ended."), terminate: true };
		},
	};
	return [progress, ask];
}

const STANDS: Record<RoomJob["state"], string> = { queued: "waits for its turn", working: "working", needs_you: "waits for the person's answer", done: "done", failed: "could not go on", stopped: "stopped" };

function jobInWords(job: RoomJob, whole: boolean): string {
	if (planWaits(job)) return [`“${job.name}” (${job.id}): ${PLAN_STANDS}`, ...(whole ? [planInWords(job)] : [])].join("\n");
	const lines = [`“${job.name}” (${job.id}): ${job.limitReached && job.state === "done" ? "done as far as its limit went" : job.held ? heldStands(job) ?? STANDS[job.state] : STANDS[job.state]}`];
	if (job.held) lines.push(`${job.held.card.title}${whole ? ` What goes: ${(job.held.card.parts ? everydayCallText(partsThatGo(job.held.card.parts)) : job.held.card.sent).slice(0, JOB_ANSWER_MAX)}` : ""}`);
	const steps = job.state === "done" ? stepsShownDone(job.steps) : job.steps;
	const done = steps.filter((step) => step.state === "done").length;
	if (job.steps.length > 0) lines.push(whole ? steps.map((step) => `- [${step.state}] ${step.text}`).join("\n") : `${done} of ${job.steps.length} steps done`);
	if (fileLeft(job)) lines.push(`The ${fileLeft(job)} file isn't made. When they want it, make it here from the result.`);
	else if (job.noFile) lines.push("It made no file, whatever its result says. When they want one, make it here from the result.");
	if (job.notDone) lines.push(`${NOT_SO[job.notDone]}, whatever its result says: no step of the job did it. When they still want it, do it here.`);
	if (job.question) lines.push(`It asks: ${job.question.text}`);
	if (job.problem) lines.push(job.problem);
	if (whole && job.result) lines.push(`Its result:\n${job.result.slice(0, JOB_ANSWER_MAX)}`);
	return lines.join("\n");
}

type ChatContext = { sessionManager?: { getBranch?(): Parameters<typeof givenPages>[1] } } | undefined;
/** The chat as it is saved, which says what the person wrote in it themselves. */
const chatOf = (ctx: ChatContext) => ctx?.sessionManager?.getBranch?.() ?? [];
/** All the person wrote in this chat. */
const ownWordsIn = (chat: ReturnType<typeof chatOf>): string => chat.flatMap(({ message }) => (message?.role !== "user" ? [] : [personsOwnText(typeof message.content === "string" ? message.content : ((message.content ?? []) as Array<{ text?: string }>).map((part) => part?.text ?? "").join("\n"))])).join("\n");
/** Whether the person wrote or said anything in this chat since then; what the app sent for itself doesn't count. */
function wroteSince(chat: ReturnType<typeof chatOf>, at: number): boolean {
	const own = ownWordsOf(chat), sent = chat.filter(({ type, message }) => type === "message" && message?.role === "user");
	return sent.some(({ message }, index) => (message?.timestamp ?? 0) > at && !!own[index]?.trim());
}
/** The words for a job, which doesn't see the chat, with the year of a day where only the chat says it. */
const withYears = (words: string, ctx: ChatContext) => `${words}${yearsLeftOut(words, writtenIn(chatOf(ctx).map((entry) => entry.message), ["user", "assistant"]), new Date())}`;

const MAKES_FILES = "It runs commands in a folder of its own without internet, so it makes a Word, Excel, PowerPoint or PDF file itself: name the kind in `file`. A quick one you make here.";
const MAKES_SHEETS = "It makes an Excel file itself: name it in `file`. It runs no commands, so it can't make a Word, PowerPoint or PDF file: make a quick one here; for one that needs long work first, name its kind in `file`.";
const MAKES_NO_FILES = "It runs no commands, so it can't make a Word, Excel, PowerPoint or PDF file: make a quick one here; for one that needs long work first, name its kind in `file`.";

/** A plan of this room's that waits, by its id. */
const readPlanWaiting = (roomId: string, id: string): RoomJob | null => listRoomJobs(roomId).find((job) => job.id === id && planWaits(job)) ?? null;
/** The plan of this name that waits in this chat. An AI that changes a plan often leaves `replaces` out and gives the same name again, and two cards stood there for one wish. */
const samePlanWaiting = (roomId: string, conversationId: string, name: string): RoomJob | null => listRoomJobs(roomId).find((job) => job.conversationId === conversationId && planWaits(job) && job.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null;

/**
 * A plan as an AI may write it: with its places as a list, or without saying `web`, though only a job for the web has one. The first was
 * refused and written again, the second started at once without the plan it had written.
 */
export function readyJobArguments(args: unknown): any {
	const { plan, web } = (args ?? {}) as { plan?: { places?: unknown }; web?: unknown };
	if (typeof plan !== "object" || plan === null) return args;
	return { ...(args as object), web: web ?? true, plan: Array.isArray(plan.places) ? { ...plan, places: plan.places.filter((each) => typeof each === "string").join(", ") } : plan };
}

/** What the chat has: starting a job, and reading, telling or stopping one of this room's. */
export function createChatJobTools(input: { roomId: string; conversationId: string; model: () => PersistentAgentModelLock; /** This room's jobs run commands now, or put a spreadsheet of their own into its folder (job-box.ts). */ commands: boolean; sheets: boolean; /** Makes a room the person asked for; null where only their press does. */ makeRoom: MakeRoom | null }): ToolDefinition<any, any>[] {
	const before = (words: string, ctx: ChatContext) => chatBefore(words, chatOf(ctx), roomSkillFolders(input.roomId).map((skill) => skill.skillDir));
	const start: ToolDefinition<any, any> = {
		name: START_JOB,
		label: "start a long job",
		description: `Start a long job beside this chat: what the person asks to have done in the background, or research they call deep or thorough. All else you do yourself in this chat, a report from the web too. For a job don't search or ask back first: it does the searching, and what they left open you assume in its plan, which they can change. Its card shows steps, questions and result. It has the room's memory, files, web and connectors, but doesn't see this chat. ${input.commands ? MAKES_FILES : input.sheets ? MAKES_SHEETS : MAKES_NO_FILES}`,
		promptSnippet: "Do work in the background, or deep research, beside this chat",
		prepareArguments: readyJobArguments,
		parameters: Type.Object({
			name: Type.String({ description: "Three to six words the person would use" }),
			instructions: Type.String({ description: "The whole assignment: goal, all that matters from this chat, days with their year, limits, form of the result" }),
			steps: Type.Optional(Type.Array(Type.String(), { maxItems: 8, description: "Expected steps, a few words each" })),
			web: Type.Optional(Type.Boolean({ description: "True when it will read web pages. The person sees its plan first and starts it" })),
			plan: Type.Optional(Type.Object({ questions: Type.Array(Type.String(), { maxItems: PLAN_QUESTIONS_MAX, description: "Two to five that the pages can answer, each under twelve words" }), places: Type.String({ description: "The kinds of pages, under ten words, no list of names" }) }, { description: "With web" })),
			start_now: Type.Optional(Type.Boolean({ description: "Only when they want no plan" })),
			replaces: Type.Optional(Type.String({ description: "Id of the waiting plan they want different" })),
			file: Type.Optional(oneOf(JOB_FILE_KINDS, { description: input.commands ? "The kind of file they asked for; leave it out where they asked for none" : `The file they asked for; leave it out where they asked for none. The job writes what goes into it; its card then has a button that makes the file${input.sheets ? ", but for Excel, which the job makes itself" : ""}` })),
		}),
		execute: async (_id: string, params: { name: string; instructions: string; steps?: string[]; web?: boolean; file?: unknown; plan?: { questions?: unknown; places?: unknown }; start_now?: boolean; replaces?: string }, _signal: unknown, _onUpdate: unknown, ctx: ChatContext) => {
			if (!params.instructions.trim()) return said("The instructions are empty, so nothing was started.");
			const old = params.replaces ? readPlanWaiting(input.roomId, params.replaces) : samePlanWaiting(input.roomId, input.conversationId, params.name);
			if (params.replaces && !old) return said("That plan doesn't wait any more: read the jobs again before you start one in its place.");
			if (unfinishedRoomJobs(input.roomId) - (old ? 1 : 0) >= UNFINISHED_JOBS_MAX) return said(`This room already has ${UNFINISHED_JOBS_MAX} unfinished jobs, so nothing was started. Tell the person.`);
			const file = fileForJob({ ...(isFileKind(params.file) ? { named: params.file } : {}), name: params.name, instructions: params.instructions, asked: lastOwnWords(chatOf(ctx)), own: ownWordsIn(chatOf(ctx)) });
			const plan = params.web === true && params.start_now !== true ? planOf(params.plan, params.steps, params.name) : undefined;
			const model = input.model();
			const job = startRoomJob({ ...(plan ? { plan, limit: old?.limit ?? firstLimit(model, plan.questions.length, levelIn(input.roomId, input.conversationId), input.roomId) } : {}), roomId: input.roomId, conversationId: input.conversationId, name: params.name, instructions: withYears(params.instructions, ctx), steps: params.steps, file: file ?? null, model, typed: false, given: givenPages(params.instructions, chatOf(ctx)), before: before([params.name, params.instructions, ...(plan ? [...plan.questions, plan.places] : [])].join("\n"), ctx), needsPages: params.web === true, asked: lastOwnWords(chatOf(ctx)) });
			if (old) deleteRoomJob(input.roomId, old.id);
			if (plan) return said(`Not started yet (${job.id}): its plan stands above the message box, where the person starts it or changes it. Answer with two short sentences at most: that the plan is there, and what you assumed. Don't repeat it, and don't do its work here.`, { jobId: job.id, name: job.name, plan: true });
			return said(`Started (${job.id}). The person sees its card above the message box. Say in one short sentence what you started. Don't do its work here and don't wait for it.${job.file && !input.commands && !(input.sheets && job.file.kind === "Excel") ? ` Say also that it brings the text, and a button on its card then makes the ${job.file.kind} file.` : ""}`, { jobId: job.id, name: job.name });
		},
	};
	const check: ToolDefinition<any, any> = {
		name: CHECK_JOBS,
		label: "check the long jobs",
		description: "Read this room's long jobs: all in short, or one with its whole result. `tell` passes on a change or more from the person, also to one that asks or has ended. `answer` only when their words answer what it asks. `stop` only when they ask. `start` for a plan that waits, only when they say so.",
		promptSnippet: "Read, tell, answer or stop this room's long jobs",
		parameters: Type.Object({
			job: Type.Optional(Type.String({ description: "Its id" })),
			action: Type.Optional(oneOf(["read", "tell", "answer", "stop", "start"])),
			message: Type.Optional(Type.String({ description: "For tell and answer, whole: it doesn't see this chat" })),
		}),
		execute: async (_id: string, params: { job?: string; action?: "read" | "tell" | "answer" | "stop" | "start"; message?: string }, _signal: unknown, _onUpdate: unknown, ctx: ChatContext) => {
			const jobs = listRoomJobs(input.roomId);
			if (!params.job) return said(jobs.length === 0 ? "This room has no long jobs." : jobs.slice(0, 20).map((job) => jobInWords(job, false)).join("\n\n"));
			const job = jobs.find((each) => each.id === params.job);
			if (!job) return said("There is no such job. Read the list without a job.");
			const details = { jobId: job.id, name: job.name };
			// `did` says on the step what came of it, since "checked" says nothing to someone who asked for a change.
			if (params.action === "stop") return stopRoomJob(input.roomId, job.id) ? said("Stopped.", { ...details, did: "stopped" }) : said("It had already ended.", details);
			// The yes is the person's: an AI may take its own plan for one in the same answer.
			if (params.action === "start" && planWaits(job) && !wroteSince(chatOf(ctx), job.plan!.askedAt)) return said("Not started: they have written nothing since this plan was made, so they haven't said yes to it. It waits on its card, where they press Start.", details);
			// A change isn't a yes to the plan as it stands, which would start without it.
			if (params.action === "start" && planWaits(job) && params.message?.trim()) return said("Nothing was started: start takes no message, and this plan doesn't hold what yours says. A change goes into a new plan, start_job with `replaces`. If they said yes to this plan as it is, call start without a message.", details);
			if (params.action === "start") return startPlannedJob(input.roomId, job.id) ? said("Started. The person sees its card above the message box.", { ...details, did: "started" }) : said("It isn't a plan that waits, so nothing was started.", details);
			if (planWaits(job) && params.action !== undefined && params.action !== "read") return said(`Nothing was passed on: it is ${PLAN_STANDS}.`, details);
			if (params.action === "tell" || params.action === "answer") {
				const message = params.message?.trim().slice(0, JOB_ANSWER_MAX), words = message && withYears(message, ctx);
				if (!message || !words) return said("Say in message what the job should know.");
				const given = givenPages(words, chatOf(ctx)), shown = lastOwnWords(chatOf(ctx)) || message;
				if (params.action === "answer" && !job.held) {
					const answered = answerRoomJob(input.roomId, job.id, { text: words }, { shown, given, before: before(words, ctx) });
					if (answered) return said(`It took that as the answer to: ${job.question?.text ?? "its question"}`, { ...details, did: "answered" });
					return said("It asks nothing now, so nothing was passed on. Use tell for a change.", details);
				}
				const told = tellRoomJob(input.roomId, job.id, { text: words }, given, shown, before(words, ctx));
				if (told?.question) return said(`Noted for it. It still waits for their answer to: ${told.question.text}`, { ...details, did: "told" });
				if (told) return said("Told. It goes on with that.", { ...details, did: "told" });
				return said(job.held ? "This is one step that waits for the person's yes, so it can't be told anything. If they want it different, do it here, and they say no to this one." : "The job is gone.", details);
			}
			return said(jobInWords(readRoomJob(input.roomId, job.id) ?? job, true), details);
		},
	};
	// A temporary chat goes again, and leaves no room behind it.
	return [start, check, createTaskOfferTool(input), createTaskChangeTool(input), ...(isTemporaryRoom(input.roomId) ? [] : [createRoomOfferTool(input.makeRoom)])];
}
