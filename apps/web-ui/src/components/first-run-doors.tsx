import { withHue, type RoomLook } from "../../../web-server/src/room-look-choice";
import { RoomDoor } from "./room-door";

/**
 * The picture over the first two steps: rooms are doors, each in its own
 * colour, and theirs spell the word. The light around them grows once
 * there is a first job to give.
 */
const door = (colour: string, text: string): RoomLook => withHue({ colour, sign: { is: "letters", text } });
const DOORS: readonly RoomLook[] = [door("#8a55c7", "R"), door("#cc3f55", "O"), door("#4a63d8", "O"), door("#d2691e", "M"), door("#0f8285", "S")];

export function FirstRunDoors({ open }: { open: boolean }) {
	return (
		<div className={`first-run-doors${open ? " is-open" : ""}`} aria-hidden="true">
			{DOORS.map((look, at) => <RoomDoor key={look.colour} id="" name="" look={look} size={at === 2 ? 104 : at === 1 || at === 3 ? 80 : 62} />)}
		</div>
	);
}
