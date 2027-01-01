import type { ReactNode } from "react";
import type { PersistentAgentId, PersistentAgentLifecycleCounts, PersistentAgentLifecycleCountsResponse, PersistentAgentPurgeResponse } from "./types";
import { confirmDialog } from "./components/confirm-dialog";
import { DELETE_FOREVER_ANSWERS_STAY, DELETE_FOREVER_WHAT_GOES, DELETE_SEVERAL_FOREVER_ANSWERS_STAY, DELETE_SEVERAL_FOREVER_WHAT_GOES } from "./memory-surface-copy";
import { fetchPersistentRoomLifecycleCounts, purgePersistentRoom } from "./persistent-room-management-api";
import { knownRemoteClientContext, mayBeOnSharedServer } from "./remote-client-context";
import { linkedRoomDef } from "./room-additions";
import { listOf, plural, t } from "./words";

/**
 * Deleting rooms for good, asked and done the same way from the room's own settings, from Archived on All rooms and
 * from the list's menu: one question that says in real numbers what goes, then one room after the other.
 */


/** "6 notes, 3 conversations, 2 scheduled tasks and 4 files": what the room holds, and what a delete takes. With `onlyWhatIsThere` what it has none of goes unsaid, and an empty room gives "". */
export function lifecycleCountsList(counts: PersistentAgentLifecycleCounts, onlyWhatIsThere = false): string {
	const held: [number, string, boolean?][] = [
		[counts.memories, plural(counts.memories, "{n} note|{n} notes")],
		[counts.conversations, plural(counts.conversations, "{n} conversation|{n} conversations")],
		[counts.jobs, plural(counts.jobs, "{n} job|{n} jobs"), true],
		[counts.scheduledTasks, plural(counts.scheduledTasks, "{n} scheduled task|{n} scheduled tasks")],
		[counts.files, plural(counts.files, "{n} file|{n} files")],
	];
	// Few rooms have had a job, so a room without one never speaks of them.
	return listOf(held.filter(([count, , seldom]) => count > 0 || (!onlyWhatIsThere && !seldom)).map(([, words]) => words));
}

/** A delete never follows a room into a folder the person linked. */
const LINKED_FOLDER_STAYS = "The folder you linked is not touched.";
const NO_UNDO = "This cannot be undone.";

/**
 * What a delete takes and what it leaves. Where rooms have linked rooms (room-additions.ts), that they go too, the same
 * whether or not the room has any, and never how many; left out only where the page knows it is on this computer, so a
 * page whose read of its server failed never says less than a delete takes.
 */
export function deleteSentence(counts: PersistentAgentLifecycleCounts | null, onThisComputer: boolean, more: { folder?: "linked" | "maybe" | null; rooms?: number; /** What stays stands in a paragraph of its own, as in the question. */ apart?: boolean; /** Files go that the numbers don't hold. */ moreFiles?: boolean } = {}): string {
	const several = (more.rooms ?? 1) > 1;
	const held = counts ? lifecycleCountsList(counts, true) : "";
	const onlyOne = counts !== null && [counts.memories, counts.conversations, counts.jobs, counts.scheduledTasks, counts.files].reduce((sum, count) => sum + (count || 0), 0) === 1;
	const goes = held
		? (onlyOne ? t("{held} is deleted.", { held }) : t("{held} are deleted.", { held }))
		: counts && !more.moreFiles ? (several ? "The rooms are empty." : "The room is empty.")
			: `Everything the ${several ? "rooms hold" : "room holds"}${onThisComputer ? " on this machine" : ""} is deleted.`;
	const knownHere = onThisComputer && knownRemoteClientContext() !== null && !mayBeOnSharedServer();
	const linkedGo = knownHere ? undefined : linkedRoomDef()?.words.roomDeleted;
	const answers = knownHere ? (several ? DELETE_SEVERAL_FOREVER_WHAT_GOES : DELETE_FOREVER_WHAT_GOES) : several ? DELETE_SEVERAL_FOREVER_ANSWERS_STAY : DELETE_FOREVER_ANSWERS_STAY;
	const stays = more.folder === "linked" ? LINKED_FOLDER_STAYS : more.folder === "maybe" ? "A folder you chose yourself is not touched." : null;
	const keptGo = counts && more.moreFiles ? [several ? "The files they keep in exxperts go too." : "The files it keeps in exxperts go too."] : [];
	const go = [goes, ...keptGo, ...(linkedGo ? [linkedGo] : []), answers].join(" ");
	return [go, [...(stays ? [stays] : []), NO_UNDO].join(" ")].join(more.apart ? "\n\n" : " ");
}

export interface RoomToDelete { id: PersistentAgentId; name: string }
type Read = Pick<PersistentAgentLifecycleCountsResponse, "counts" | "ownFolder" | "filesUncounted">;

/** What the rooms hold, read as the question is asked. A room that can't be read has no numbers. */
export async function readRoomsToDelete(rooms: readonly RoomToDelete[]): Promise<Read[]> {
	const read: Read[] = [];
	const left = rooms.map((room, index) => ({ room, index }));
	await Promise.all(Array.from({ length: 4 }, async () => {
		for (let next = left.shift(); next; next = left.shift()) read[next.index] = await fetchPersistentRoomLifecycleCounts(next.room.id).catch(() => ({ counts: null }));
	}));
	return read;
}

/** The rooms' numbers in one, with what each keeps for itself among its files. */
function together(all: readonly Read[]): PersistentAgentLifecycleCounts | null {
	const sum: PersistentAgentLifecycleCounts = { conversations: 0, memories: 0, jobs: 0, scheduledTasks: 0, files: 0, documents: 0 };
	for (const { counts, ownFolder } of all) {
		if (!counts) return null;
		for (const key of Object.keys(sum) as (keyof PersistentAgentLifecycleCounts)[]) sum[key] += counts[key] ?? 0;
		sum.files += ownFolder && !ownFolder.more ? ownFolder.files : 0;
	}
	return sum;
}

/** Files that no number says: too many to count, or none could be read just now. */
const uncounted = (all: readonly Read[]): boolean => all.some(({ ownFolder, filesUncounted }) => ownFolder?.more || filesUncounted);

const NAMED = 4;
const named = (names: readonly string[]): string => listOf(names.length > NAMED + 1 ? [...names.slice(0, NAMED), plural(names.length - NAMED, "{n} more|{n} more")] : names);

/** The question. It starts on the answer that keeps the room. */
export function askToDelete(rooms: readonly RoomToDelete[], read: readonly Read[], words: { title: string; confirmLabel: string; cancelLabel: string; onThisComputer: boolean; folder?: "linked" | "maybe" | null; mark?: ReactNode }): Promise<boolean> {
	const who = rooms.length > 1 ? `${named(rooms.map((room) => room.name))}.\n\n` : "";
	return confirmDialog({
		mark: words.mark,
		title: words.title,
		body: `${who}${deleteSentence(together(read), words.onThisComputer, { folder: words.folder, rooms: rooms.length, apart: true, moreFiles: uncounted(read) })}`,
		confirmLabel: words.confirmLabel,
		cancelLabel: words.cancelLabel,
		danger: true,
	});
}

/** What became of files that could not go with their room, or null where all went. */
export function filesLeftLine({ ownFolder, keptAt }: Pick<PersistentAgentPurgeResponse, "ownFolder" | "keptAt">): string | null {
	if (ownFolder === "later") return "One of its files is still open. To keep it, save it in a folder of yours. They go when exxperts next starts.";
	return ownFolder === "kept" && keptAt ? t("The files it made are still there: {place}", { place: keptAt }) : null;
}

/** Archived rooms deleted for good after the question; null where the person kept them. Words they left unsent go with their room (`purging`). */
export async function deleteArchivedRooms(rooms: readonly RoomToDelete[], { onThisComputer, purging, onDeleting, onGone }: {
	onThisComputer: boolean;
	purging: (id: PersistentAgentId) => () => void;
	/** About to delete this one, of all. */
	onDeleting?: (index: number) => void;
	onGone: (id: PersistentAgentId) => void;
}): Promise<{ words: string; failed: boolean } | null> {
	const read = await readRoomsToDelete(rooms);
	const only = rooms.length === 1 ? rooms[0].name : null;
	if (!(await askToDelete(rooms, read, { title: `Delete ${only ?? `${rooms.length} rooms`} forever?`, confirmLabel: "Delete forever", cancelLabel: only ? "Keep it" : "Keep them", onThisComputer, folder: onThisComputer ? "maybe" : null }))) return null;
	const stay: { name: string; why: string }[] = [];
	let left = 0;
	const files: string[] = [];
	for (const [index, room] of rooms.entries()) {
		onDeleting?.(index);
		try {
			const purged = purging(room.id);
			const answer = await purgePersistentRoom(room.id, `DELETE ${room.id} FOREVER`);
			onGone(room.id);
			purged();
			left += answer.failed.length;
			const line = filesLeftLine(answer);
			if (line) files.push(only ? line : `${room.name}: ${line}`);
		} catch (error) {
			stay.push({ name: room.name, why: error instanceof Error && error.message ? error.message : "Something went wrong. Try again." });
		}
	}
	const gone = rooms.length - stay.length;
	const words = [
		...(gone === 0 ? [] : [only ? `${only} was deleted from this machine.` : `${plural(gone, "{n} room|{n} rooms")} ${gone === 1 ? "was" : "were"} deleted from this machine.`]),
		...files,
		...(left > 0 ? [`${plural(left, "{n} item|{n} items")} on this machine could not be removed.`] : []),
		...(stay.length === 0 ? [] : [only ? stay[0].why : `${listOf(stay.map((room) => room.name))} ${stay.length === 1 ? "is" : "are"} still here: ${stay[0].why}`]),
	].join(" ");
	return { words, failed: stay.length > 0 };
}
