// A one-chat room's shortening at the net (room-shortening.ts): shorteningDue's cases, the room's tail on wide windows,
// learned and unlearned cuts at the net, a dropped summary, a scheduled run's own net, the meter after the room's cut,
// and a 32K room whose notes are cut so its chat keeps its room, reaching the net and answering after.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-shortening-smoke.ts
process.env.ROOM_SHORTENING_SMOKE = "room-shortening-smoke";
process.env.ROOM_SHORTENING_ROWS = "1,2,3,4,5,6,7,27";
// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
await import("./room-shortening-rows.js");
export {};
