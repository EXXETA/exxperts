// The small pictures over what a big release brings, by the subject its notes name (whats-new-dialog.tsx). Each shows the
// place where the person meets it, drawn from the app's own doors, notes and marks. A subject without one is a line.

import type { ReactNode } from "react";
import { withHue, type RoomLook } from "../../../web-server/src/room-look-choice";
import { BrainIcon, CalendarIcon, ClockIcon, LockIcon, MailIcon, UndoIcon } from "./icons";
import { CONNECTOR_ICONS } from "../connector-icons";
import { RoomDoor } from "./room-door";

const door = (colour: string, text: string): RoomLook => withHue({ colour, sign: { is: "letters", text } });
const HOUSE = door("#4a63d8", "HM"), CLIENT = door("#cc3f55", "CL"), TRIP = door("#d2691e", "TR");
const Door = ({ look, size }: { look: RoomLook; size: number }) => <RoomDoor id="" name="" look={look} size={size} />;

/** Each app's own mark, as its row in Connectors has it. */
const AppMark = ({ of }: { of: string }) => <svg viewBox="0 0 24 24" width={18} height={18} fill="currentColor"><path d={CONNECTOR_ICONS[of]} /></svg>;

/** How loud a voice is from moment to moment, as the call's line draws it. */
const LOUD = [6, 12, 22, 14, 30, 38, 24, 34, 16, 26, 12, 18, 8];

export const SCENES: Readonly<Record<string, () => ReactNode>> = {
	Browser: () => (
		<div className="new-site">
			<span className="new-address"><LockIcon size={11} />restaurant.example</span>
			<div className="how-ask"><span>A table for two at 19:30?</span><i>Not now</i><i className="is-main">Book</i></div>
		</div>
	),
	Scheduled: () => <div className="how-notes"><b className="how-said">Every weekday at 7:30</b><div className="how-task"><Door look={CLIENT} size={28} /><span>News about the client<small>Next run tomorrow</small></span><ClockIcon size={16} /></div></div>,
	Memory: () => <div className="new-notes"><span className="how-line"><BrainIcon size={14} />Keys on 9 January<UndoIcon size={14} /></span><span className="how-line"><BrainIcon size={14} />Movers cost 1,450<UndoIcon size={14} /></span></div>,
	"Everyday apps": () => <div className="new-apps"><i><MailIcon size={18} /></i><i><CalendarIcon size={18} /></i><i><AppMark of="slack" /></i><i><AppMark of="google-drive" /></i></div>,
	Voice: () => <div className="new-voice">{LOUD.map((height, at) => <i key={at} style={{ height }} />)}</div>,
	Phone: () => <div className="new-phone">{([["Client", CLIENT], ["House move", HOUSE], ["Trip", TRIP]] as const).map(([name, look]) => <span key={name}><Door look={look} size={22} />{name}</span>)}</div>,
};
