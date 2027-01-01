// The guide's six cards: what a person can do here, each under a small picture of the place where it happens. The
// pictures are drawn from the app's own doors, notes and marks, and say nothing that the words under them don't.

import type { ReactNode } from "react";
import { ALWAYS_ASKS_LINE } from "../../../web-server/src/room-box/card-text";
import { withHue, type RoomLook } from "../../../web-server/src/room-look-choice";
import { BrainIcon, CheckIcon, FolderIcon, RoomsIcon } from "./icons";
import { RoomDoor } from "./room-door";
import { said } from "../words";

const door = (colour: string, text: string): RoomLook => withHue({ colour, sign: { is: "letters", text } });
const HOUSE = door("#4a63d8", "HM"), CLIENT = door("#cc3f55", "CL"), TRIP = door("#d2691e", "TR");
const Door = ({ look, size }: { look: RoomLook; size: number }) => <RoomDoor id="" name="" look={look} size={size} />;

const CARDS: { lead: string; body: string; scene: ReactNode }[] = [
	{
		lead: "A room for each topic",
		body: "Talk there, add files, and let it work. Each room keeps its own notes.",
		scene: <div className="how-doors">{([["Client", CLIENT, 44], ["House move", HOUSE, 56], ["Trip", TRIP, 44]] as const).map(([name, look, size]) => <span key={name}><Door look={look} size={size} />{name}</span>)}</div>,
	},
	{
		lead: "It remembers",
		body: "A room notes what matters. You can see each note, change it or delete it.",
		scene: <div className="how-notes"><b className="how-said">We get the keys on 9 January</b><span className="how-line"><BrainIcon size={14} />Keys on 9 January</span></div>,
	},
	{
		lead: "It asks first where it matters",
		body: `${said(ALWAYS_ASKS_LINE)} What else it may do, you choose in Room settings.`,
		scene: <div className="how-ask"><span>Send this mail to the landlord?</span><i>Not now</i><i className="is-main">Send</i></div>,
	},
	{
		lead: "Ask all rooms at once",
		body: "Open Search and choose Ask all rooms. It answers from what every room has noted.",
		scene: <div className="how-box"><RoomsIcon size={14} />All rooms<b>What comes up next?</b></div>,
	},
	{
		lead: "It works while you're away",
		body: "Under Scheduled, give a room a task and a time. Your computer has to be awake then, with exxperts open.",
		scene: <div className="how-task"><Door look={CLIENT} size={28} /><span>News about the client<small>Every weekday at 08:00</small></span><CheckIcon size={16} /></div>,
	},
	{
		lead: "Your computer, your AI",
		body: "Rooms, notes and files stay on this computer. The AI you choose in Settings reads what a room sends it.",
		scene: <div className="how-task"><FolderIcon size={18} /><span>House move<small>On this computer</small></span></div>,
	},
];

export function HowItWorks() {
	return <ul className="help-guide how-cards">{CARDS.map(({ lead, body, scene }) => <li key={lead}><div className="how-scene" aria-hidden="true">{scene}</div><p><strong>{lead}</strong>{body}</p></li>)}</ul>;
}
