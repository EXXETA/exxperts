import fs from "node:fs";
import type { FastifyReply, FastifyRequest } from "fastify";

import { requestIdOf } from "../page-request-id.js";
import { openConversation } from "../room-change-line.js";
import { resolveScheduledRoomModel } from "../room-models.js";
import { addAlsoAllowedSite, coversSite, readAlsoAllowed } from "../room-box/also-allowed.js";
import { answererOf, parseScheduledAnswerBody, SCHEDULED_ANSWER_REPLIES } from "../room-schedule-routes.js";
import { listedRoomsFor } from "../room-routes.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "../room-status.js";
import { scheduledRunsNow, stopScheduledRun } from "../scheduled-runs-now.js";
import { answerScheduledQuestion, notNowScheduledQuestion, scheduledQuestionsOf } from "../scheduled-run-questions.js";
import { app } from "../server-app.js";
import { answerHeldStep, askHeldStepAgain, heldCard, heldCardId } from "./held-step.js";
import { isLeaving, readCardChange } from "../everyday-apps/card-words.js";
import { changeHeldWords } from "./held-mail.js";
import { answerWhatIsAllowed, cardSite, notAllowed, pagesAhead, refusedSites, siteWords, titleWith } from "./job-sites.js";
import { markReportOnShelf, resolveShelfFilePath } from "../persistent-room-shelf.js";
import type { RoomJobView } from "./job-view.js";
import { typed } from "./job-words.js";
import { askForPagesAgain } from "./job-pages.js";
import { answerRoomJob, goOnPastLimit, resumeRoomJob, roomJobsOffered, startPlannedJob, startRoomJob, tellRoomJob, UNFINISHED_JOBS_MAX } from "./jobs.js";
import { deleteRoomJob, endIfRightsChanged, openForJob, opensPages, roomJobRunning, running, stopRoomJob } from "./jobs-running.js";
import { askPlanAgain, planCard, planUnstarted, planWaits, readPlanStart } from "./job-plan.js";
import { soundsLikeWeb } from "./job-needs-web.js";
import { stepsShownDone } from "./steps-at-end.js";
import { changeRoomJob, fileLeft, isRoomJobId, JOB_ANSWER_MAX, JOB_INSTRUCTIONS_MAX, jobEnded, listRoomJobs, readRoomJob, type RoomJob, unfinishedRoomJobs } from "./jobs-store.js";

const DOING_WORDS_MAX = 300;

/** A step's own words, cut: a page's text or a file's content is not for a card's one line. */
function shortArgs(args: unknown): unknown {
	if (!args || typeof args !== "object") return {};
	return Object.fromEntries(Object.entries(args).filter(([, value]) => typeof value === "string" || typeof value === "number").map(([key, value]) => [key, typeof value === "string" ? value.slice(0, DOING_WORDS_MAX) : value]));
}

/** What it went on without, less what the room allows by now. */
function refusedWords(job: RoomJob): string[] {
	const allowed = job.refused?.length ? readAlsoAllowed(job.roomId).sites : [];
	return [...new Set((job.refused ?? []).flatMap((each) => ("what" in each ? [`“${each.what}”`] : coversSite(allowed, each) ? [] : [siteWords(each)])))];
}

/** What a no to a search was a no to. */
const searchOf = (card: Record<string, unknown>): string | undefined => (card.kind === "site" && typeof card.detail === "string" ? `Search for ${card.detail}` : undefined);

/** A file of this name is in the room's Files now. */
const inFiles = (roomId: string, name: string): boolean => {
	try {
		resolveShelfFilePath(roomId, name);
		return true;
	} catch {
		return false;
	}
};

function viewOf(job: RoomJob, card: RoomJobView["card"], alsoPages: string[] = []): RoomJobView {
	const refused = refusedWords(job);
	// A job that was stopped asks nothing, though its question is taken back a moment later.
	const asks = jobEnded(job) ? undefined : card;
	const doing = roomJobRunning(job.id)?.doing;
	return {
		id: job.id,
		roomId: job.roomId,
		...(job.conversationId ? { conversationId: job.conversationId } : {}),
		name: job.name,
		state: asks ? "needs_you" : job.state === "queued" ? "waiting" : job.state,
		steps: job.state === "done" ? stepsShownDone(job.steps) : job.steps,
		...(doing && !asks ? { doing: { name: doing.name, args: shortArgs(doing.args) } } : {}),
		...(job.state === "needs_you" && job.question ? { question: job.question } : {}),
		...(asks ? { card: asks } : {}),
		...(asks && alsoPages.length > 0 ? { alsoPages } : {}),
		...(job.asked ? { asked: job.asked } : {}),
		...(job.said?.length ? { said: job.said } : {}),
		...(refused.length > 0 ? { refused } : {}),
		...(refusedSites(job).length > 0 ? { refusedSites: [...new Set(refusedSites(job).map(siteWords))] } : {}),
		...(opensPages(job.id) && !jobEnded(job) ? { opensPages: true as const } : {}),
		...(job.searches?.length ? { searches: job.searches } : {}),
		...(job.robotPages?.length ? { robotPages: job.robotPages } : {}),
		...(job.wentOn ? { wentOn: job.wentOn } : {}),
		...(job.held ? { held: { ...(job.held.from ? { from: job.held.from } : {}), title: job.held.card.title, connector: job.held.card.connector, ...(job.held.newAccount ? { newAccount: true as const } : {}), ...(job.held.changed ? { changed: true as const } : {}), sent: job.held.card.sent, ...(job.held.card.parts ? { parts: job.held.card.parts } : {}) } } : {}),
		...(job.result ? { result: job.result } : {}),
		...(job.saved && job.saved.endedAt === job.endedAt && inFiles(job.roomId, job.saved.name) ? { savedAs: job.saved.name } : {}),
		...(fileLeft(job) ? { fileLeft: fileLeft(job) } : {}),
		...(job.noFile && !fileLeft(job) ? { noFile: true as const } : {}),
		...(job.notDone ? { notDone: job.notDone } : {}),
		...(job.made?.length ? { made: job.made.filter((file) => file.wrote || fs.existsSync(file.path)) } : {}),
		...(job.fileSteps?.length ? { fileSteps: job.fileSteps } : {}),
		...(job.notHandedOver?.length ? { notHandedOver: job.notHandedOver } : {}),
		...(planUnstarted(job) && !planWaits(job) ? { unstarted: true as const } : {}),
		...(job.limitReached && job.limit && jobEnded(job) ? { limitReached: job.limit } : {}),
		...(job.problem ? { problem: job.problem } : {}),
		createdAt: job.createdAt,
		...(job.startedAt ? { startedAt: job.startedAt } : {}),
		...(job.endedAt ? { endedAt: job.endedAt } : {}),
		seen: job.seenAt !== undefined,
	};
}

function viewsOf(req: FastifyRequest, roomId: string): RoomJobView[] {
	const questions = scheduledQuestionsOf(roomId, answererOf(req, roomId)).filter((question) => question.job);
	const cards = new Map([...questions].reverse().map((question) => [question.runId, { ...question.card, askedAt: question.askedAt }]));
	return listRoomJobs(roomId).map((job) => {
		// Its yes is for this once, from any of the person's devices, as a connector's question in the room is.
		const card = job.held ? (job.state === "needs_you" ? heldCard(job.held) : undefined) : planWaits(job) ? planCard(job) : cards.get(job.id);
		const ahead = card ? pagesAhead(job, card) : [];
		const title = card && titleWith(job.id, card, ahead);
		return viewOf(job, card && title ? { ...card, title } : card, ahead.map((page) => page.address));
	});
}

type Handler = (roomId: string, req: FastifyRequest, reply: FastifyReply) => unknown;
/** Every room's route here: the room is one the person may use, and a shared server has no jobs. */
const forRoom = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply) => {
	try {
		if (!roomJobsOffered()) return reply.code(404).send({ error: "Not found" });
		return await handler(getUsablePersistentAgentStatusForNormalUse(String((req.params as { id?: unknown }).id ?? "").trim()).id, req, reply);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
};
const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {});
const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const param = (req: FastifyRequest, name: string): string => String((req.params as Record<string, unknown>)[name] ?? "");

app.get("/api/room-jobs", async (req) => {
	if (!roomJobsOffered()) return { jobs: [] };
	const rooms = (await listedRoomsFor(req)).filter((room) => room.exists);
	const runs = scheduledRunsNow().filter((run) => rooms.some((room) => room.id === run.roomId)).map((run): RoomJobView => ({ id: run.runId, roomId: run.roomId, name: run.name, state: "working", steps: [], createdAt: run.startedAt, startedAt: run.startedAt, seen: true, scheduled: true }));
	return { jobs: [...runs, ...rooms.flatMap((room) => viewsOf(req, room.id))], rooms: rooms.map((room) => ({ id: room.id, displayName: room.displayName })) };
});

app.get("/api/persistent-agents/:id/jobs", forRoom((roomId, req) => ({ jobs: viewsOf(req, roomId) })));

// `typed`: the page says the person wrote these words themselves. Without it they open no address on their own (job-words.ts).
app.post("/api/persistent-agents/:id/jobs", forRoom((roomId, req, reply) => {
	const [name, instructions] = [words(body(req).name), words(body(req).instructions)];
	if (!instructions) return reply.code(400).send({ error: "Say what the job should do." });
	if (instructions.length > JOB_INSTRUCTIONS_MAX) return reply.code(400).send({ error: "That is too long for a job." });
	const requestId = requestIdOf(body(req).requestId), made = requestId && listRoomJobs(roomId).find((job) => job.requestId === requestId);
	if (made) return { job: viewOf(made, undefined) };
	if (unfinishedRoomJobs(roomId) >= UNFINISHED_JOBS_MAX) return reply.code(409).send({ error: `This room already has ${UNFINISHED_JOBS_MAX} unfinished jobs. Stop one first.` });
	const conversation = openConversation(roomId);
	const job = startRoomJob({ roomId, ...(conversation ? { conversationId: conversation.threadId } : {}), name: name || instructions.split("\n")[0]!, instructions, model: conversation?.model ?? resolveScheduledRoomModel(roomId), typed: body(req).typed === true, needsPages: soundsLikeWeb(instructions), ...(requestId ? { requestId } : {}) });
	return reply.code(201).send({ job: viewOf(job, undefined) });
}));

/**
 * What the person does with a job: `answer` its question, `tell` it more, `again` after it failed or was stopped, `more` where it ended at its limit,
 * `stop`, `seen` once they read how it ended, `saved` once its result is a file of the room's, `file` once the file it was asked for is made of it or asked for in the chat, or `card` with the answer to the yes it needs for one step. `alsoPages`: the other
 * pages the card showed beside its own, whose sites a yes covers too, for as long as it covers the card's own.
 */
app.post("/api/persistent-agents/:id/jobs/:jobId", forRoom(async (roomId, req, reply) => {
	const jobId = param(req, "jobId");
	const job = isRoomJobId(jobId) ? readRoomJob(roomId, jobId) : null;
	if (!job) return reply.code(404).send({ error: "This job is gone." });
	const asked = body(req);
	const done = (changed: RoomJob | null) => (changed ? { job: viewOf(changed, undefined) } : reply.code(409).send({ error: "The job has moved on. Here is how it stands now.", job: viewOf(readRoomJob(roomId, jobId) ?? job, undefined) }));
	switch (asked.do) {
		case "answer":
		case "tell": {
			const said = words(asked.words).slice(0, JOB_ANSWER_MAX);
			if (!said) return reply.code(400).send({ error: "Write an answer first." });
			// Spoken, it may be misheard or somebody else's: an address in it is no more the person's than one in a spoken message (room-web-reader.ts).
			const theirs = asked.spoken === true ? { text: said } : typed(said);
			// An answer may come late, from a phone that was without a connection: it answers the question it was given to, and no later one.
			if (asked.do === "answer" && typeof asked.askedAt === "number" && readRoomJob(roomId, jobId)?.question?.askedAt !== asked.askedAt) return done(null);
			return done(asked.do === "answer" ? answerRoomJob(roomId, jobId, theirs) : tellRoomJob(roomId, jobId, theirs));
		}
		// The person takes a no back. The words that open the sites are ours and name only ones this job got a no for, so nothing else is opened by them.
		case "open": {
			const sites = jobEnded(job) && Array.isArray(asked.sites) ? refusedSites(job).filter((site) => (asked.sites as unknown[]).includes(siteWords(site))) : [];
			if (sites.length === 0) return done(null);
			const named = [...new Set(sites.map(siteWords))].join(" and ");
			changeRoomJob(roomId, jobId, (now) => ({ ...now, refused: now.refused?.filter((each) => !("host" in each) || !sites.some((site) => siteWords(site) === siteWords(each))) }));
			return done(tellRoomJob(roomId, jobId, typed(`Open ${named} after all, and bring your result up to date with what you find there.`), undefined, `Open ${named} after all`));
		}
		case "ask-for-pages":
			return done(askForPagesAgain(roomId, jobId));
		case "again":
			return done(job.held ? await askHeldStepAgain(roomId, job) : planUnstarted(job) ? askPlanAgain(roomId, jobId) : resumeRoomJob(roomId, jobId));
		case "more":
			return done(job.limitReached && jobEnded(job) ? goOnPastLimit(roomId, jobId) : null);
		case "stop":
			return done(stopRoomJob(roomId, jobId));
		// The page put the result in Files. Kept with the job, so no screen offers to save the same report again.
		case "saved": {
			const name = words(asked.name), { endedAt } = job;
			const kept = !!name && endedAt !== undefined && !!job.result && inFiles(roomId, name);
			if (kept) markReportOnShelf(roomId, name, job.result!);
			return done(kept ? changeRoomJob(roomId, jobId, (now) => (now.endedAt === endedAt ? { ...now, saved: { name, endedAt } } : null)) : null);
		}
		case "file":
			return done(changeRoomJob(roomId, jobId, (now) => (now.file && fileLeft(now) ? { ...now, file: { ...now.file, asked: true }, noFile: undefined } : now.noFile ? { ...now, noFile: undefined } : null)));
		case "seen":
			return done(changeRoomJob(roomId, jobId, (now) => (jobEnded(now) ? { ...now, seenAt: now.seenAt ?? Date.now() } : null)));
		case "card": {
			const answer = parseScheduledAnswerBody(asked.answer);
			if (job.held) {
				const mine = "value" in answer ? readCardChange(answer.value) : null;
				if (mine) {
					const leaving = "value" in answer && isLeaving(answer.value);
					const changed = await changeHeldWords(roomId, job, words(asked.card), mine, leaving);
					// The no comes with the words: what can't be kept of them doesn't hold it up.
					if (leaving) return done(answerHeldStep(roomId, jobId, changed && !("trouble" in changed) && changed.held ? heldCardId(changed.held) : words(asked.card), false));
					return changed && "trouble" in changed ? reply.code(400).send({ error: changed.trouble }) : done(changed);
				}
				if (!("notNow" in answer) && answer.value !== "once") return reply.code(400).send({ error: "The answer is yes for this once, or no." });
				return done(answerHeldStep(roomId, jobId, words(asked.card), !("notNow" in answer)));
			}
			if (planWaits(job)) {
				if ("notNow" in answer) return done(planCard(job).id === words(asked.card) ? stopRoomJob(roomId, jobId) : null);
				const start = readPlanStart(answer.value);
				if (!start) return reply.code(400).send({ error: "The plan needs a question and a limit." });
				return done(startPlannedJob(roomId, jobId, { card: words(asked.card), start }));
			}
			// A yes to what the job could do before is no yes to what it may do now: it comes back to the step and asks again.
			if (endIfRightsChanged(jobId)) return done(readRoomJob(roomId, jobId));
			const by = answererOf(req, roomId);
			const card = words(asked.card);
			const questions = scheduledQuestionsOf(roomId, by);
			const question = questions.find((each) => each.runId === jobId && each.card.id === card);
			if (!question) return reply.code(404).send(SCHEDULED_ANSWER_REPLIES.gone.body);
			const ahead = Array.isArray(asked.alsoPages) ? pagesAhead(job, question.card) : [];
			// A site counts only when every page of it that would open now was on the card.
			const unseen = ahead.filter((page) => !(asked.alsoPages as unknown[]).includes(page.address)).map((page) => page.site);
			const named = ahead.map((page) => page.site).filter((site) => !coversSite(unseen, site));
			const outcome = "notNow" in answer ? notNowScheduledQuestion(roomId, card, by) : answerScheduledQuestion(roomId, card, answer.value, by);
			const site = cardSite(question.card), run = running.get(jobId);
			const yes = "value" in answer && (answer.value === "once" || answer.value === "room") ? answer.value : undefined;
			if (outcome === "answered" && site && run) {
				run.askedSites = [...(run.askedSites ?? []), site, ...named];
				run.askedPages = [...(run.askedPages ?? []), ...words(question.card.address).split("\n")];
			}
			// “Ask me first” refuses nothing: the job asks for its pages by their addresses (job-pages.ts).
			if (outcome === "answered" && "notNow" in answer && question.card.kind !== "pages") {
				// A no is for every page the card showed, so the sites beside its own don't each ask once more.
				changeRoomJob(roomId, jobId, (now) => notAllowed(now, site ? [site, ...named] : [{ what: searchOf(question.card) ?? (words(question.card.title) || "one step") }]));
			}
			if (outcome === "answered" && yes && site) {
				// Only from the computer does a yes last for the room: from anywhere else, and as Allow this time, it ends with the job.
				if (yes === "room" && question.card.lasting === true) for (const { host, port } of named) addAlsoAllowedSite(roomId, host, port);
				else openForJob(jobId, [site, ...named]);
				answerWhatIsAllowed(roomId, by);
			}
			const { status, body: said } = SCHEDULED_ANSWER_REPLIES[outcome];
			return reply.code(status).send(said);
		}
		default:
			return reply.code(400).send({ error: "do must be answer, tell, open, ask-for-pages, again, more, stop, seen, saved, file or card" });
	}
}));

app.delete("/api/persistent-agents/:id/jobs/:jobId", forRoom(async (roomId, req, reply) => {
	const jobId = param(req, "jobId");
	if (!isRoomJobId(jobId)) return reply.code(404).send({ error: "This job is gone." });
	deleteRoomJob(roomId, jobId);
	return { deleted: jobId };
}));

app.post("/api/persistent-agents/:id/background-runs/:runId/stop", forRoom((roomId, req, reply) => (stopScheduledRun(roomId, param(req, "runId")) ? { stopped: true } : reply.code(409).send({ error: "This run has already ended." }))));
