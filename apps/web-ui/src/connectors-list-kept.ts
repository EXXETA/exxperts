// What the Connectors pages last read, so one opened again shows it at once
// and brings it up to date behind. In this page's memory alone: nothing is
// written to the computer or the browser's storage, and a reload, which is
// also what another person's sign-in brings, starts with nothing.
import { fetchEverydayAccounts } from "./everyday-apps/api";
import { fetchMcpConnectorsStatus, type McpConnectorsStatusResponse } from "./mcp-api";
import type { PersistentRoomMcpConnectorsResponse } from "./persistent-room-management-api";
import { mayBeOnSharedServer } from "./remote-client-context";

let list: McpConnectorsStatusResponse | null = null;
/** Whose each mail and calendar is, by its connector's name. */
let accounts: ReadonlyMap<string, string> = new Map();
let started = 0;
let listFrom = 0;
const rooms = new Map<string, PersistentRoomMcpConnectorsResponse>();

/** Settings' list of connectors, read and kept. An answer to an older read, such as one a page closed since was waiting for, never replaces a newer one. */
export async function readConnectorList(): Promise<McpConnectorsStatusResponse> {
	const mine = ++started;
	// With the list, so a row comes with its account at once. A list without them is a whole list too.
	const [read, whose] = await Promise.all([fetchMcpConnectorsStatus(), fetchEverydayAccounts().then(({ accounts }) => new Map(accounts.map((one) => [one.name, one.account] as const)), () => null)]);
	if (mine > listFrom) {
		listFrom = mine;
		list = read;
		if (whose) accounts = whose;
	}
	return read;
}

/** The list as last read; null before the first. */
export function keptConnectorList(): McpConnectorsStatusResponse | null {
	return list;
}

/** Whose mail or calendar this connector is, as last read with the list: its address, or for a private link its site. */
export const accountOfConnector = (name: string): string | null => accounts.get(name) ?? null;

/** A room's connectors as last read; null before the first, and always where the page may be on a shared server, where who may see a room can change. */
export function keptRoomConnectors(roomId: string): PersistentRoomMcpConnectorsResponse | null {
	return rooms.get(roomId) ?? null;
}

/** Keeps a room's connectors as the server just answered; null forgets them (an archived room). */
export function keepRoomConnectors(roomId: string, read: PersistentRoomMcpConnectorsResponse | null): void {
	if (read && !mayBeOnSharedServer()) rooms.set(roomId, read);
	else rooms.delete(roomId);
}
