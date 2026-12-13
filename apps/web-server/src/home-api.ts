import { listPersistentRoomScheduleJobs, nextPersistentRoomScheduleRunAt } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { noteWords, openItemsOf } from "./open-items.js";
import type { HomeView } from "./home-view.js";
import { listPersistentAgents, type RoomViewer } from "./persistent-agents.js";

/** The most tasks "Coming up" shows. */
const COMING_SHOWN = 6;

/** What Home shows of every room `sees` lets through: one answer, and no model is asked. A room's files are read only when its row counts something in them. */
export function buildHome(viewer: RoomViewer, sees: (roomId: string) => boolean = () => true, now = new Date()): HomeView {
	const rooms = listPersistentAgents(viewer).filter((room) => sees(room.id));
	const open: HomeView["open"] = [];
	const coming: HomeView["coming"] = [];
	for (const room of rooms) {
		if (room.openItems) {
			try {
				const items = openItemsOf(loadMemoryDocument(room.id, { migrate: "in-memory" }).doc);
				if (items.length) open.push({ roomId: room.id, items: items.map((item) => ({ id: item.id, text: noteWords(item.text) })) });
			} catch { /* the room itself says what is wrong with its files */ }
		}
		if (!room.scheduleSummary.enabledCount) continue;
		try {
			for (const job of listPersistentRoomScheduleJobs(room.id, { now })) {
				const at = nextPersistentRoomScheduleRunAt(job, now);
				if (at) coming.push({ roomId: room.id, taskId: job.id, name: job.name, at });
			}
		} catch { /* as above */ }
	}
	return { open, coming: coming.sort((a, b) => a.at.localeCompare(b.at)).slice(0, COMING_SHOWN) };
}
