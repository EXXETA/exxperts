import { useEffect, useState } from "react";
import { roomNameOf } from "../home-rooms";
import { fetchPersistentAgentStatuses } from "../room-list-api";
import { CheckIcon } from "./icons";
import { usePickMenu } from "./pick";
import { RoomDoor } from "./room-door";

export interface ChosenRoom { id: string; name: string; /** Said beside the name where only part of it counts there. */ part?: string }

/** A refusal whose words are for the person. */
export class SwitchFailed extends Error {}

/**
 * The rooms something counts for, chosen where it says that it has none: a connector or a skill just added is on in no
 * room, and its own page is where people look for the next step. Each press is saved at once, as the switch in that
 * room's settings is.
 */
export function ChooseRooms({ what, rooms: usedIn, onSwitch }: { /** Its name, for what is read aloud. */ what: string; rooms: readonly ChosenRoom[]; /** Saves one room's switch; a refusal is said here, in its own words if it has any. */ onSwitch: (room: ChosenRoom, on: boolean) => Promise<unknown> }) {
	const [all, setAll] = useState<ChosenRoom[] | null>(null);
	const [saving, setSaving] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	useEffect(() => {
		let gone = false;
		void fetchPersistentAgentStatuses().then((statuses) => { if (!gone) setAll(statuses.filter((status) => status.exists).map((status) => ({ id: status.id, name: roomNameOf(status) }))); }, () => {});
		return () => { gone = true; };
	}, []);
	const { root, open, toggle, onButtonKeyDown, menuProps } = usePickMenu((all ?? []).map((room) => room.name), false, "end");
	if (!all?.length) return null;
	const choose = async (room: ChosenRoom, on: boolean) => {
		if (saving !== null) return;
		setSaving(room.id);
		setProblem(null);
		await onSwitch(room, on).catch((e: unknown) => setProblem((e instanceof SwitchFailed && e.message) || `${room.name} couldn't be changed. Try again.`));
		setSaving(null);
	};
	return (
		<div className="sched-pick-root choose-rooms" ref={root}>
			<button type="button" className="rs-btn rs-btn-sm" aria-haspopup="menu" aria-expanded={open} aria-label={`Choose rooms for ${what}`} onClick={toggle} onKeyDown={onButtonKeyDown}>Choose rooms</button>
			{open && (
				<div className="room-menu sched-menu" role="menu" aria-label={`Rooms that use ${what}`} {...menuProps}>
					{all.map((room) => {
						const used = usedIn.find((one) => one.id === room.id), on = used !== undefined;
						return <button key={room.id} type="button" role="menuitemcheckbox" aria-checked={used?.part ? "mixed" : on} aria-busy={saving === room.id || undefined} tabIndex={-1} onClick={() => void choose(room, !on)}><RoomDoor id={room.id} name={room.name} size={22} /><span>{room.name}</span>{used?.part && <span className="room-part">{used.part}</span>}{on && !used.part && <CheckIcon size={16} />}</button>;
					})}
				</div>
			)}
			{problem && <p className="choose-rooms-problem" role="alert">{problem}</p>}
		</div>
	);
}
