// What rooms offer about their tasks (scheduled-report-offers.ts), for All rooms, Scheduled and the room, and the person's answer.

import type { FastifyRequest } from "fastify";
import { listPersistentAgents } from "./persistent-agents.js";
import { remoteRoomExposure } from "./request-checks.js";
import { answerReportOffer, reportOffers, undoReportOffer } from "./scheduled-report-offers.js";
import type { ReportOfferAnswer, ReportOffersView } from "./scheduled-report-offers-view.js";
import { app } from "./server-app.js";

/** A paired phone gets nothing of a room hidden from it. */
const seesOf = (req: FastifyRequest) => (roomId: string): boolean => !(req as any).exxRemoteDevice || !remoteRoomExposure.isHidden(roomId);
const SAID: readonly ReportOfferAnswer[] = ["less", "stop", "keep"];

app.get("/api/report-offers", async (req): Promise<ReportOffersView> => {
	const { room } = req.query as { room?: unknown };
	return { offers: reportOffers(seesOf(req), typeof room === "string" && room ? room : undefined), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
});

// `said`: less, stop or keep, with the `updatedAt` the page showed; or `undo`, which takes the last one back.
app.post("/api/report-offers/:id", async (req, reply) => {
	const { id } = req.params as { id: string };
	const body = (req.body ?? {}) as { task?: unknown; said?: unknown; updatedAt?: unknown; undo?: unknown };
	const room = seesOf(req)(id) ? listPersistentAgents("every room").find((one) => one.id === id) : undefined;
	if (!room) return reply.code(404).send({ error: "This is no longer there." });
	if (typeof body.task !== "string" || (body.undo !== true && (typeof body.updatedAt !== "string" || !SAID.includes(body.said as ReportOfferAnswer)))) return reply.code(400).send({ error: "task, updatedAt and said (less, stop or keep) are needed" });
	try {
		return { ok: body.undo === true ? undoReportOffer(room.id, body.task) : answerReportOffer(room.id, body.task, body.said as ReportOfferAnswer, body.updatedAt as string) };
	} catch (error) {
		req.log.warn({ errName: error instanceof Error ? error.name : "Error", roomId: room.id }, "an answer about a scheduled task could not be saved");
		return reply.code(500).send({ error: "That could not be saved. Try again." });
	}
});
