import { ONLY_READ, ROOM_FOLDER } from "../../../web-server/src/room-box/card-text";
import type { FoldersShown } from "../../../web-server/src/room-folder-shapes";
import { said } from "../words";
import { folderNamed } from "../folder-named";

/**
 * Over the files of the folder the room works in: a folder the person chose by its name; without one
 * that the app keeps its files. Going to another is under the message box.
 */
export function RoomFolderLine({ room, others }: { room: Extract<FoldersShown["room"], { state: "open" }>; others: FoldersShown["alsoAllowed"] }) {
	return (
		<h3 className="att-section-title ff-room" title={room.own ? undefined : room.path}>
			<span className="ff-name">{room.own ? said(ROOM_FOLDER) : folderNamed(room.name, room.path, others.filter((each) => !each.own))}</span>{room.readsOnly && <span className="ff-path">{said(ONLY_READ)}</span>}
		</h3>
	);
}
