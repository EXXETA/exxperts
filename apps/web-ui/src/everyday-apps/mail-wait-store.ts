import type { MailWaitAsk } from "../../../web-server/src/everyday-apps/mail-wait-offer";
import { apiFetch } from "../api";
import { listOf, said } from "../words";

export type { MailWaitAsk };
/** What a room does when a mail comes, as the server keeps it (everyday-apps/mail-wait-routes.ts). */
export interface MailWaitShown extends MailWaitAsk { id: string; createdAt: number; paused?: true; lastAt?: number; requestId?: string; /** The room is at what came, or will be once the person has left it. */ works?: "now" | "soon" }
export interface RoomMailWaits { waits: MailWaitShown[]; /** Mail is on in the room. */ mail: boolean; /** Why the last look at the mailbox failed. */ failed?: string }
export interface WaitingRoom extends RoomMailWaits { id: string; name: string }

async function asked<T>(path: string, method = "GET", body?: unknown): Promise<T> {
	const answer = await apiFetch(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null) as (T & { error?: string }) | null;
	if (!answer.ok || read === null) throw Object.assign(new Error(read?.error ?? ""), { status: answer.status });
	return read;
}
const at = (roomId: string, id?: string): string => `/api/persistent-agents/${encodeURIComponent(roomId)}/mail-waits${id === undefined ? "" : `/${encodeURIComponent(id)}`}`;

export const everyMailWait = () => asked<{ rooms: WaitingRoom[] }>("/api/mail-waits");
export const roomMailWaits = (roomId: string) => asked<RoomMailWaits>(at(roomId));
export const makeMailWait = (roomId: string, ask: MailWaitAsk, requestId: string) => asked<RoomMailWaits & { wait: MailWaitShown }>(at(roomId), "POST", { ...ask, requestId });
export const changeMailWait = (roomId: string, id: string, change: MailWaitAsk | { paused: boolean }) => asked<RoomMailWaits>(at(roomId, id), "PATCH", change);
export const deleteMailWait = (roomId: string, id: string) => asked<RoomMailWaits>(at(roomId, id), "DELETE");

/** What it waits for, as mailWaitWords() says it to a room. */
export function mailWaitSaid({ from, subject }: Pick<MailWaitAsk, "from" | "subject">): string {
	const who = listOf(from, "or");
	if (who && subject) return `When a mail comes from ${who} with “${subject}” in its subject`;
	return who ? `When a mail comes from ${who}` : subject ? `When a mail comes with “${subject}” in its subject` : "When a mail comes";
}
/** The same under a heading that says "When a mail comes". */
export function mailFromSaid({ from, subject }: Pick<MailWaitAsk, "from" | "subject">): string {
	const who = listOf(from, "or");
	if (who && subject) return `From ${who} with “${subject}” in its subject`;
	return who ? `From ${who}` : subject ? `With “${subject}” in its subject` : "When a mail comes";
}

/** What went wrong, in the server's words where it answered. */
export const troubleOf = (error: unknown): string => (error instanceof Error && error.message && "status" in error ? said(error.message) : "That didn't go through. Try again.");
/** Why no mail is seen now; the reasons a person can do something about have their own words. */
export const lookTrouble = (failed: string): string => (failed === "password" || failed === "settings" ? "Your mail didn't accept the password. Renew it in Settings, Connectors" : "Your mail didn't answer. It is tried again");
