import type { ReactNode } from "react";
import { type SkillKind, skillKind } from "../skill-kind";
import { BookIcon, CalendarIcon, FolderIcon, GlobeIcon, MailIcon, MicrophoneIcon, PencilIcon } from "./icons";
import { nameColour } from "./settings-marks";

/** In the icons' own geometry (icons.tsx): a 16 unit box, 1.5 stroke, round ends. */
const draw = (children: ReactNode): ReactNode => <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" focusable="false">{children}</svg>;

const PICTURES: Record<SkillKind, ReactNode> = {
	mail: <MailIcon size={20} />,
	calendar: <CalendarIcon size={20} />,
	web: <GlobeIcon size={20} />,
	folder: <FolderIcon size={20} />,
	sound: <MicrophoneIcon size={20} />,
	write: <PencilIcon size={20} />,
	"know-how": <BookIcon size={20} />,
	money: draw(<><path d="M3.5 2.2h9v11.6l-1.8-1.2-1.35 1.2L8 12.6l-1.35 1.2-1.35-1.2-1.8 1.2z" /><path d="M6 5.6h4M6 8.5h4" /></>),
	slides: draw(<><rect x="2" y="2.8" width="12" height="8" rx="1.2" /><path d="M8 10.8v2.7M5.5 13.5h5M5.2 8V6.8M8 8V5.2M10.8 8V6" /></>),
	table: draw(<><rect x="2" y="2.8" width="12" height="10.4" rx="1.4" /><path d="M2 6.3h12M2 9.7h12M6.3 6.3v6.9" /></>),
	chart: draw(<path d="M2.5 2.5v10c0 .55.45 1 1 1h10M5.8 10.7V8.2M8.9 10.7V5M12 10.7V6.8" />),
	law: draw(<><path d="M8 2.2v11.3M5.3 13.5h5.4M3 4.3h10" /><path d="M3.7 4.3 2 8.7c.9.9 2.6.9 3.5 0zM12.3 4.3l-1.7 4.4c.9.9 2.6.9 3.5 0z" /></>),
	language: draw(<><path d="M1.8 4h7M5.3 2.5V4M7.4 4c-.6 2.5-2.7 4.6-5.3 5.5M3.3 4c.6 2 2.2 3.9 4.2 4.8" /><path d="m7.8 13.5 3-7 3 7M8.8 11.3h4" /></>),
	code: draw(<path d="m5 4.5-3.3 3.5L5 11.5M11 4.5l3.3 3.5L11 11.5M9.2 3.2 6.8 12.8" />),
	picture: draw(<><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><circle cx="5.6" cy="6" r="1.1" /><path d="m2.5 12 3.3-3 2.2 1.9 2.7-3 3 3.1" /></>),
	people: draw(<><circle cx="6" cy="5.4" r="2.3" /><path d="M1.9 13c.4-2.3 2-3.6 4.1-3.6s3.7 1.3 4.1 3.6M10.6 3.3a2.2 2.2 0 0 1 0 4.2M12 9.8c1.2.5 1.9 1.6 2.1 3.2" /></>),
	loud: draw(<><path d="M2.3 6.5v3l1.7.3 7.5 2.9V3.3L4 6.2z" /><path d="M5 10.2l.7 2.9h1.9l-.7-2.2M13.7 6.8v2.4" /></>),
	place: draw(<><path d="M8 14c3-3 4.5-5.3 4.5-7.3a4.5 4.5 0 0 0-9 0C3.5 8.7 5 11 8 14z" /><circle cx="8" cy="6.6" r="1.6" /></>),
	health: draw(<path d="M8 13.3C4.3 10.7 2.2 8.6 2.2 6.2a3 3 0 0 1 5.8-1.2 3 3 0 0 1 5.8 1.2c0 2.4-2.1 4.5-5.8 7.1z" />),
	check: draw(<><path d="m2.3 4.4 1.2 1.2 2-2.2M2.3 10.9l1.2 1.2 2-2.2" /><path d="M8.3 4.7h5.4M8.3 11.2h5.4" /></>),
	talk: draw(<><path d="M3.5 2.8h9c.8 0 1.5.7 1.5 1.5v5.2c0 .8-.7 1.5-1.5 1.5H7.5l-3.2 2.5V11h-.8c-.8 0-1.5-.7-1.5-1.5V4.3c0-.8.7-1.5 1.5-1.5z" /><path d="M5.3 5.7h5.4M5.3 8.1h3.4" /></>),
	idea: draw(<><path d="M5.9 10.8C4.5 10 3.7 8.6 3.7 6.9a4.3 4.3 0 0 1 8.6 0c0 1.7-.8 3.1-2.2 3.9v1.1H5.9z" /><path d="M6.6 13.9h2.8" /></>),
};

/** What stands before a skill's name: a picture of what it is about, in a colour of its own, so two of a kind differ. */
export function SkillTile({ name, description }: { name: string; description?: string | null }) {
	const kind = skillKind(name, description);
	return <span className="name-tile has-room-colour" data-kind={kind} style={nameColour(name)} aria-hidden="true">{PICTURES[kind]}</span>;
}
