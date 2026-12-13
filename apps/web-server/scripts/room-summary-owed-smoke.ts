// The close a shortening owes is read from the file: a run starting within a departed page's settle, an owed close
// under Remember, after a stop with a run next, none for a summary from before the room became one chat, and a
// message sent while the runtime asks again waits for that answer before the part closes.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-summary-owed-smoke.ts
process.env.ROOM_SHORTENING_SMOKE = "room-summary-owed-smoke";
process.env.ROOM_SHORTENING_ROWS = "21,22,23,24,25,28";
// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
await import("./room-shortening-rows.js");
export {};
