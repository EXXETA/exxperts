import { alsoCovers } from "./everyday-apps/everyday-rights.js";
import { everydayAppOf } from "./everyday-apps/everyday-tools.js";
import type { HomeView } from "./home-view.js";
import { ownConnectorEntries } from "./mcp-admin.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { noteInWords } from "./memory-shown-words.js";
import { noteWords, openItemsOf } from "./open-items.js";
import { listPersistentAgents, type RoomViewer } from "./persistent-agents.js";
import { readPersistentRoomMcpSettings, roomUsableMcpConnectors } from "./persistent-room-mcp-settings.js";
import { isSharedServer } from "./server-hooks.js";
import { youOf } from "./your-name.js";

type Rooms = ReturnType<typeof listPersistentAgents>;

/** The connected everyday apps, each with the rooms it is switched on in: what each room may use, never what is in it. */
async function appsIn(rooms: Rooms): Promise<NonNullable<HomeView["apps"]>> {
	const apps: NonNullable<HomeView["apps"]> = [];
	for (const [connector, entry] of Object.entries(await ownConnectorEntries())) {
		const app = everydayAppOf(entry);
		if (!app) continue;
		const uses = rooms.filter((room) => {
			try { return roomUsableMcpConnectors(room.id, readPersistentRoomMcpSettings(room.id).grantedConnectors).includes(connector); } catch { return false; }
		}).map((room) => room.id);
		for (const each of [app, ...alsoCovers(entry)]) {
			const known = apps.find((one) => one.app === each);
			if (known) known.rooms = [...new Set([...known.rooms, ...uses])];
			else apps.push({ app: each, rooms: uses });
		}
	}
	return apps;
}

/** The open items of every room `sees` lets through: no model is asked, and a room's files are read only when its row counts something in them. */
export async function buildHome(viewer: RoomViewer, sees: (roomId: string) => boolean = () => true): Promise<HomeView> {
	const rooms = listPersistentAgents(viewer).filter((room) => sees(room.id));
	const open = rooms.filter((room) => room.openItems).flatMap((room): HomeView["open"] => {
		try {
			const items = openItemsOf(loadMemoryDocument(room.id, { migrate: "in-memory" }).doc);
			return items.length ? [{ roomId: room.id, items: items.map((item) => { const text = noteInWords(item.text), written = noteWords(item.text); return { id: item.id, text, ...(written === text ? {} : { written }) }; }) }] : [];
		} catch {
			// The room itself says what is wrong with its files.
			return [];
		}
	});
	return { ...(isSharedServer() ? {} : { apps: await appsIn(rooms) }), open, ...(open[0] ? youOf(open[0].roomId) : {}) };
}
