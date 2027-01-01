import type { EverydayApp } from "./everyday-apps/everyday-tools.js";

/** What the rooms hold open and which apps they may use (GET /api/home, home-api.ts), for All rooms and the window that asks them all. Types only, so the page's check never follows the server's code. */
export interface HomeView {
	/** The rooms with something open, in the list's order; a room whose memory can't be read is left out. */
	open: Array<{ roomId: string; items: Array<{ id: string; text: string; /** The note as it is written, for changing it, where that differs from its plain words. */ written?: string }> }>;
	/** What the person is called, for notes that name them (notes-to-you.ts). */
	you?: { name: string; calledBy: string };
	/** The person's mail, calendar, Slack and Google Drive that are connected, each with the rooms that may use it; absent on a shared server, where nobody connects one of their own. */
	apps?: Array<{ app: EverydayApp; rooms: string[] }>;
}
