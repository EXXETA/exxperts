/**
 * Whose clock "tomorrow at 9" means: that of the computer or phone the room's newest message was written on, which may be
 * in another time zone than this computer. Its page sends the zone with the message; kept in memory only, so after a
 * restart, until the next message, it is this computer's own.
 */
import { isTimeZone, serverTimeZone } from "../../../../pi-package/extensions/schedule-prompt/index.js";

const zones = new Map<string, string>();

export function noteWritersZone(roomId: string, timeZone: unknown): void {
	if (typeof timeZone === "string" && isTimeZone(timeZone) && timeZone !== serverTimeZone()) zones.set(roomId, timeZone);
	else zones.delete(roomId);
}

/** Its clock stands otherwise than this computer's, so what is said for a time there has to be reckoned there. */
export const writtenElsewhere = (roomId: string): boolean => zones.has(roomId);

/** A moment as a clock there shows it: its day and hour are read off as this computer's are. */
export function clockThere(roomId: string, at: Date): Date {
	const timeZone = zones.get(roomId);
	return timeZone ? new Date(at.toLocaleString("en-US", { timeZone })) : at;
}
