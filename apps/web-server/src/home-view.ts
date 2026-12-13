/** Home's answer (GET /api/home), as the server builds it (home-api.ts) and the page reads it: types only, so the page's check never follows the server's code. */
export interface HomeView {
	/** The rooms with something open, in the list's order; a room whose memory can't be read is left out. */
	open: Array<{ roomId: string; items: Array<{ id: string; text: string }> }>;
	/** The next scheduled tasks, soonest first. */
	coming: Array<{ roomId: string; taskId: string; name: string; at: string }>;
}
