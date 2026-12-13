// A summary the runtime writes past a scheduled run's end is waited for before the part closes: written once, on the
// new file's path. A page that leaves mid-summary stops it, and the next page closes the part with one summary written.
// A message while Remember reads a chat at the net changes nothing. A second end of one session hears the summary end.
// A delete while a summary is written waits for it, also once the page has left, and for the run the runtime starts after
// it, which past the ceiling it cancels first.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-summary-wait-smoke.ts
process.env.ROOM_SHORTENING_SMOKE = "room-summary-wait-smoke";
process.env.ROOM_SHORTENING_ROWS = "16,17,18,19,20,26,29,30,31,32,33";
// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
await import("./room-shortening-rows.js");
export {};
