// A summary that never comes when a turn ends at the item cap is given up in time (summary-writers.ts WRITER_TIME_MS), and
// the app's own shortening takes its place: the part closes, the new file carries it, and the next message asks for no
// other. An AI has four seconds here and a minute and a quarter in the app; the held summary would land after twenty.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-summary-ceiling-smoke.ts
process.env.EXXPERTS_TEST_WRITER_TIME_MS = "4000";
process.env.ROOM_SHORTENING_SMOKE = "room-summary-ceiling-smoke";
process.env.ROOM_SHORTENING_ROWS = "15";
await import("./room-shortening-rows.js");
export {};
