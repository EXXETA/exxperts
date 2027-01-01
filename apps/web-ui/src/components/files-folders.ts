import { CHANGE_SAVE_FAILED, folderRemovedLine, folderStillReadLine, ROOM_ANSWERING_CHANGE_LINE, UNDO } from "../../../web-server/src/room-box/card-text";
import { letThere, removeAlsoAllowed, restoreAlsoAllowed } from "../persistent-room-workspace-api";
import { showFolderNotice } from "../room-folder-choice";
import { said, t } from "../words";
import { notOpenedLine, takeAction } from "./folder-files";

export const changeFailed = (error: unknown) => showFolderNotice({ text: said((error as { code?: unknown } | null)?.code === "active_turn_in_flight" ? ROOM_ANSWERING_CHANGE_LINE : CHANGE_SAVE_FAILED), failed: true });
const changing = (run: () => Promise<void>, onChanged: () => void) => { showFolderNotice(null); void run().catch(changeFailed).finally(onChanged); };
/** A folder the room may use leaves its list, with a way back in the line that says so. */
export const stopUsingFolder = (roomId: string, folder: string, onChanged: () => void): void => changing(async () => {
	const { stillReadThrough, removed, ends } = await removeAlsoAllowed(roomId, { path: folder });
	const name = removed.kind === "folder" ? removed.name : folder;
	showFolderNotice({ text: said(ends ? t("This room stops using {folder} after this answer.", { folder: name }) : stillReadThrough ? folderStillReadLine(name, stillReadThrough) : folderRemovedLine(name)), action: { label: said(UNDO), run: () => changing(async () => { await restoreAlsoAllowed(roomId, { path: folder }); }, onChanged) } });
}, onChanged);
export const letInFolder = (roomId: string, folder: string, access: "read" | "write", onChanged: () => void): void => changing(() => letThere(roomId, folder, access), onChanged);
export const showFolder = (roomId: string, folder: string, label: string): void => { takeAction(roomId, folder, "show").catch(() => showFolderNotice({ text: notOpenedLine("show", label.replace("Show in ", "")), failed: true })); };
