// A summary still running past the ceiling when a turn ends at the item cap is stopped before the part closes, and no
// closed part ever holds it; the next message is answered. About five minutes: the ceiling is four.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-summary-ceiling-smoke.ts
process.env.ROOM_SHORTENING_SMOKE = "room-summary-ceiling-smoke";
process.env.ROOM_SHORTENING_ROWS = "15";
await import("./room-shortening-rows.js");
export {};
