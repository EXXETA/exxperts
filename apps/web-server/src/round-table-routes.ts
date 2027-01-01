import { PassThrough } from "node:stream";
import type { FastifyRequest } from "fastify";
import { ASK_QUESTION_CHARS } from "./ask-chat.js";
import { type AskOutcome, endAskExchange, startAskExchange } from "./ask-chat-store.js";
import { askModelSent, whoAnswers } from "./ask-model.js";
import { remoteRoomExposure } from "./request-checks.js";
import { createRoomModelCatalog } from "./room-models.js";
import { comparisonText, NOBODY_ANSWERED, roundTableText, type RoundTable } from "./round-table.js";
import { roundTableRefusal, roundTableRuns, runRoundTable, skipAtRoundTable } from "./round-table-run.js";
import { app } from "./server-app.js";
import { SERVER_STOPPING_SENTENCE, serverStopping, trackRunningWork } from "./server-stop.js";

/**
 * Ask your rooms, side by side: each room picked answers by itself (round-table-run.ts), and the table stands in the
 * same kept chat as the one-answer questions. Its exchange's `answer` is the comparison alone, by the model that wrote
 * it, so a follow-up sends no room's whole answer on.
 */

/** The tables the window that asks all rooms started that are running, each with its Stop, by the id its page gave it and by its exchange in the kept chat. */
/** What runs for Ask your rooms, by the ids its Stop names: a table, or one answer from all rooms (memory-routes.ts). */
export const stops = new Map<string, AbortController>();

const TABLE_ID = /^[\w-]{8,80}$/;

export function registerRoundTableRoutes(of: { chatFolder: (req: FastifyRequest) => string | null; words: { modelGone: string; pickModel: string; noModel: string; notKept: string } }): void {
	app.post("/api/round-table", async (req, reply) => {
		const body = (req.body ?? {}) as { id?: unknown; question?: unknown; rooms?: unknown; chatId?: unknown; model?: unknown; modelPicked?: unknown };
		const id = String(body.id ?? "");
		const question = String(body.question ?? "").trim().slice(0, ASK_QUESTION_CHARS);
		if (!question || !TABLE_ID.test(id) || roundTableRuns(id) || stops.has(id)) return reply.code(400).send({ ok: false, reason: "error", message: "Ask a question." });
		const roomIds = Array.isArray(body.rooms) ? [...new Set(body.rooms.map((room) => String(room).trim()).filter(Boolean))] : [];
		const refusal = serverStopping() ? SERVER_STOPPING_SENTENCE : roundTableRefusal(roomIds);
		if (refusal) return { ok: false, reason: "error", message: refusal };

		// The model shown under the box compares, as it answers there (memory-routes.ts).
		const catalog = createRoomModelCatalog();
		const answers = whoAnswers(roomIds, askModelSent(body), catalog);
		if (answers.is === "to pick") return { ok: false, reason: "no-model", message: of.words.pickModel };
		if (answers.is === "picked" && !catalog.availability(answers.model, "memory").ok) return { ok: false, reason: "no-model", message: of.words.modelGone };
		const compareOn = answers.is === "picked" ? answers.model : answers.model.effective;
		if (!compareOn) return { ok: false, reason: "no-model", message: of.words.noModel };

		const notKept = (error: unknown) => app.log.warn({ code: String((error as { code?: unknown } | null)?.code ?? "unknown") }, "ask chat write failed");
		let folder: string | null = null;
		let exchangeId: string | undefined;
		const chatId = typeof body.chatId === "string" ? body.chatId : null;
		try {
			folder = of.chatFolder(req);
			if (folder && chatId !== null) {
				const start = startAskExchange(folder, chatId, roomIds, question, undefined, Date.now(), true);
				if (start.is === "stale") return { ok: false, reason: "stale-chat", chat: start.chat };
				if (start.is === "full") return { ok: false, reason: "chat-full" };
				if (start.is === "unreadable") return { ok: false, reason: "chat-unreadable" };
				exchangeId = start.exchangeId;
			}
		} catch (error) {
			notKept(error);
			return { ok: false, reason: "error", message: of.words.notKept };
		}
		const end = (outcome: AskOutcome) => {
			let chat = null;
			if (folder && chatId !== null && exchangeId) try { chat = endAskExchange(folder, chatId, exchangeId, outcome); } catch (error) { notKept(error); }
			const { state, ...rest } = outcome;
			return { ok: state === "answered", ...rest, ...(chat ? { chat } : {}) };
		};

		const lines = new PassThrough();
		// The page may have gone; the table runs on and is kept all the same.
		lines.on("error", () => {});
		const write = (line: unknown) => { if (!lines.destroyed) lines.write(`${JSON.stringify(line)}\n`); };
		const stop = new AbortController();
		// A page opened while it runs knows it by its place in the chat.
		const names = [id, ...(exchangeId ? [exchangeId] : [])];
		for (const name of names) stops.set(name, stop);
		const release = trackRunningWork("consult", () => stop.abort());
		// A hidden room answers a paired device as a missing one does.
		const remote = (req as { exxRemoteDevice?: unknown }).exxRemoteDevice;
		void runRoundTable({
			id,
			question,
			roomIds,
			compareOn: { provider: compareOn.provider, model: compareOn.model },
			bill: { agent: "hivemind:memory", kind: "hivemind" },
			...(remote ? { hidden: (roomId: string) => remoteRoomExposure.isHidden(roomId) } : {}),
			signal: stop.signal,
			onTable: (table) => write({ table }),
		})
			.then((table) => end(stop.signal.aborted ? { state: "failed", message: "Stopped." } : outcomeOf(table, compareOn.provider)))
			.catch((error) => {
				app.log.warn({ err: (error as Error).message }, "a round table failed");
				return end({ state: "failed", message: NOBODY_ANSWERED });
			})
			.then(write)
			.finally(() => {
				release();
				for (const name of names) stops.delete(name);
				lines.end();
			});
		return reply.type("application/x-ndjson").send(lines);
	});

	// Stop, or with `skip` (a room, or the comparison) go on without it.
	app.post("/api/round-table/stop", async (req) => {
		const body = (req.body ?? {}) as { id?: unknown; skip?: unknown };
		const id = String(body.id ?? "");
		if (typeof body.skip === "string") return { ok: stops.has(id) && skipAtRoundTable(id, body.skip) };
		stops.get(id)?.abort();
		return { ok: stops.has(id) };
	});
}

function outcomeOf(table: RoundTable, comparedBy: string): AskOutcome {
	const answered = table.seats.filter((seat) => seat.state === "answered");
	if (answered.length === 0) return { state: "failed", message: [NOBODY_ANSWERED, ...table.seats.map((seat) => `${seat.name}: ${seat.line ?? "It couldn't answer."}`)].join(" ") };
	const comparison = comparisonText(table);
	// Without a comparison the words are the rooms' own, from their providers: with none named, a follow-up never sends them on.
	return { state: "answered", answer: comparison || roundTableText(table), sources: answered.map((seat) => seat.roomId), provider: comparison ? comparedBy : "", table };
}
