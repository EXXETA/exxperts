// What the kill rows of a new room from this room and their child runs both name.
export const KILL_SOURCE = "kill-source";
/** Whether the kill rows' Create ticks the open items and scheduled tasks too (M18): its child runs inherit it. */
export const killTicked = () => process.env.ROOM_FROM_ROOM_TICKED === "1";
/** What the old room holds that a Create or an Undo must leave as it was. */
export type KillFacts = { notes: string; tasks: string; lines: string[] };
