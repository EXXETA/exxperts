/* The places of the app a guide page can name (`<!-- open: settings/voice -->` under a heading, docs/*.md), and the link a
   room's answer opens one with: [Open Voice settings](#open/settings/voice). It only opens the page; nothing is changed. */

/** Each place and the words of its link. A place missing here is refused by the guide's check. */
export const GUIDE_PLACES = {
	"settings/ai-setup": "Open AI models",
	"settings/instructions": "Open Instructions for all rooms",
	"settings/skills": "Open Skills",
	"settings/connectors": "Open Connectors",
	"settings/notes-by": "Open Taking notes",
	"settings/web-search": "Open Web search settings",
	"settings/privacy": "Open Privacy",
	"settings/your-name": "Open Your name",
	"settings/appearance": "Open Appearance",
	"settings/awake": "Open Staying awake",
	"settings/voice": "Open Voice settings",
	"settings/remote": "Open Phone access",
	"settings/copy": "Open Copy and move",
	"settings/profile": "Open Profiles",
	"settings/rooms-may-do": "Open What rooms may do",
	"room-settings/general": "Open this room's settings",
	"room-settings/may-do": "Open What it may do",
	"room-settings/skills": "Open this room's skills",
	"room-settings/connectors": "Open this room's connectors",
	"room-settings/memory": "Open this room's memory settings",
	"room/memory": "Open Memory",
	"room/files": "Open Files",
	"room/workspace": "Open Browser",
	rooms: "Open Rooms",
	scheduled: "Open Scheduled",
	usage: "Open Usage",
} as const satisfies Record<string, string>;

export type GuidePlace = keyof typeof GUIDE_PLACES;

const LINK = "#open/";
export const guidePlaceLink = (place: GuidePlace): string => `[${GUIDE_PLACES[place]}](${LINK}${place})`;
export const isGuidePlace = (name: string): name is GuidePlace => Object.hasOwn(GUIDE_PLACES, name);
export const guidePlaceOf = (href: string): GuidePlace | null => {
	const name = href.startsWith(LINK) ? href.slice(LINK.length) : "";
	return isGuidePlace(name) ? name : null;
};

let opener: ((place: GuidePlace) => void) | null = null;
/** Said by the page that has the windows and screens to open. */
export function setGuidePlaceOpener(open: (place: GuidePlace) => void): () => void {
	opener = open;
	return () => { if (opener === open) opener = null; };
}
export const openGuidePlace = (place: GuidePlace): void => opener?.(place);
