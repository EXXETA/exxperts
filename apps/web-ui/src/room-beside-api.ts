import { fetchJson } from "./api";
import type { RoomScreen } from "./types";

/** What runs in the room on the screen that took it from this one: null once nothing does. */
export interface RoomBeside {
	beside: { screen: RoomScreen; queued: unknown } | null;
	/** What the room's browser waits for the person to do, "" once they took it over; null while it waits for nothing. */
	waitsInBrowser: string | null;
}

const base = (agentId: string) => `/api/persistent-agents/${encodeURIComponent(agentId)}/beside`;

export const fetchRoomBeside = (agentId: string, conversationId: string): Promise<RoomBeside> => fetchJson(`${base(agentId)}?conversationId=${encodeURIComponent(conversationId)}`);

export const stopRoomBeside = (agentId: string, conversationId: string): Promise<unknown> =>
	fetchJson(`${base(agentId)}/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId }) });
