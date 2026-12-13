/**
 * The local calendar day as YYYY-MM-DD: the date the room-state message, the
 * boot envelope and an asked room's envelope give. It imports nothing, so the
 * page can bundle a module that uses it, and smokes import it before they set
 * their home folder.
 */
export function localDateStamp(now: Date): string {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** The local date and time to the minute, as YYYY-MM-DD HH:MM: the time a consult handoff says it was asked. */
export function localTimeStamp(now: Date): string {
	const hours = String(now.getHours()).padStart(2, "0");
	const minutes = String(now.getMinutes()).padStart(2, "0");
	return `${localDateStamp(now)} ${hours}:${minutes}`;
}
