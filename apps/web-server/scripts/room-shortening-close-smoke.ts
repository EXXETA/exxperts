// A one-chat room's close around a shortening: a close at a turn's end moves the page's session to the new file before
// its next message, a failed message going back settles there, a half-done close is finished before a message or a
// run, a failed run still closes, and a summary 3 s late at the item cap goes on in the new file.
// The rows live in room-shortening-rows.ts, with what they share.
//
// Run alone, from apps/web-server:
//   npx --no tsx scripts/room-shortening-close-smoke.ts
process.env.ROOM_SHORTENING_SMOKE = "room-shortening-close-smoke";
process.env.ROOM_SHORTENING_ROWS = "8,9,10,11,12,13,14";
await import("./room-shortening-rows.js");
export {};
