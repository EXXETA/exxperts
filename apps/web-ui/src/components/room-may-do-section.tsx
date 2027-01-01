// Room settings, What it may do: the room's rights in one list, which reads and saves by itself.
import { MAY_DO } from "../../../web-server/src/room-box/card-text";
import { PaneHeader } from "./pane-header";
import { useEffect } from "react";
import { readRightsAhead, RoomRights } from "./room-rights";
import { said } from "../words";

export function RoomMayDoSection({ roomId, name, answering, visible, typesPath = 0, onChanged }: { roomId: string; name: string; answering: boolean; visible: boolean; /** As the list takes it: each press that asks for the folder's path counts on. */ typesPath?: number; onChanged?: () => void }) {
	// Read as the window opens, so the page comes whole.
	useEffect(() => readRightsAhead(roomId), [roomId]);
	return (
		<>
			<PaneHeader title={said(MAY_DO)} />
			{visible && <RoomRights roomId={roomId} name={name} answering={answering} typesPath={typesPath} onChanged={onChanged} />}
		</>
	);
}
