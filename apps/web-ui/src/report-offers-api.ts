import { fetchJson } from "./api";
import type { ReportOffer, ReportOfferAnswer, ReportOffersView } from "../../web-server/src/scheduled-report-offers-view";

/** What rooms offer about their scheduled tasks: every room's, or one room's. */
export const readReportOffers = (room?: string): Promise<ReportOffersView> => fetchJson<ReportOffersView>(`/api/report-offers${room ? `?room=${encodeURIComponent(room)}` : ""}`);

/** The person's answer to one, or that answer taken back; `ok` false when the task changed meanwhile. */
export const answerReportOffer = ({ roomId, jobId, updatedAt }: ReportOffer, answer: { said: ReportOfferAnswer } | { undo: true }): Promise<{ ok: boolean }> => fetchJson<{ ok: boolean }>(`/api/report-offers/${encodeURIComponent(roomId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: jobId, updatedAt, ...answer }) });
