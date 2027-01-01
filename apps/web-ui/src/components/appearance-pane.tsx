import { useState, type ReactNode } from "react";
import type { RoomColours } from "../../../web-server/src/room-colours-choice";
import { PaneHeader } from "./pane-header";
import { type AppearancePreference, THEME_CHOICES } from "./product-shell";
import { accentOf, PLAIN_COLOURS, RoomDoor } from "./room-door";
import { chooseRoomColours, useRoomColours } from "../room-colours";
import { chooseContrast, useContrast, type Contrast } from "../contrast";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { t } from "../words";

/** The room's reading column: Standard is 720 px, Wide is 960 px (01-base.css). */
type ChatWidth = "standard" | "wide";

/** What is said in a room: Standard is 14 px, Larger is 15 px (01-base.css). */
type TextSize = "standard" | "larger";

const CHAT_WIDTH_KEY = "exxperts.chatWidth", TEXT_SIZE_KEY = "exxperts.textSize";

function saved<Choice extends string>(key: string, other: Choice): Choice | "standard" {
	try {
		return localStorage.getItem(key) === other ? other : "standard";
	} catch {
		return "standard";
	}
}

/** Without storage the choice holds until the page reloads. */
function save(key: string, choice: string): void {
	try {
		localStorage.setItem(key, choice);
	} catch { /* no storage on this page */ }
}

// Set as this file loads, before the first render, so a room never opens at
// one width or size and jumps to the other.
document.documentElement.dataset.chatWidth = saved<ChatWidth>(CHAT_WIDTH_KEY, "wide");
document.documentElement.dataset.textSize = saved<TextSize>(TEXT_SIZE_KEY, "larger");

const CHAT_WIDTHS: { id: ChatWidth; label: string; title: string }[] = [
	{ id: "standard", label: t("Standard"), title: t("Comfortable for reading") },
	{ id: "wide", label: t("Wide"), title: t("More room for tables and code") },
];

const TEXT_SIZES: { id: TextSize; label: string }[] = [
	{ id: "standard", label: t("Standard") },
	{ id: "larger", label: t("Larger") },
];

const CONTRASTS: { id: Contrast; label: string }[] = [
	{ id: "standard", label: "Standard" },
	{ id: "high", label: "High" },
];

/** What stands inside a room (room-colours.ts), each with the colours its picture shows. */
const COLOURS: { id: RoomColours; label: string }[] = [
	{ id: "room", label: t("Room's colour") },
	{ id: "grey", label: t("Grey") },
	{ id: "lilac", label: t("Lilac") },
];

/** Two rooms for the pictures, clearly not the same one. */
const TWO_ROOMS: RoomLook[] = [{ hue: 2, colour: "#1d8a57", sign: { is: "none" } }, { hue: 6, colour: "#c8508f", sign: { is: "none" } }];

/** A little chat in greys: what the person says at the right, the answer as lines at the left. */
function ChatPicture({ className }: { className: string }) {
	return (
		<span className={`look-picture ${className}`} aria-hidden="true">
			<i className="look-said" />
			<span className="look-answer"><i /><i /></span>
			<i className="look-said" />
		</span>
	);
}

/** Two rooms by their doors, each with a message of the person's: in its door's colour, or in one for all. */
function ColourPicture({ id }: { id: RoomColours }) {
	return (
		<span className="look-picture is-here look-rooms" aria-hidden="true">
			{TWO_ROOMS.map((look) => <span key={look.colour}><RoomDoor id="" name="" size={22} look={look} /><i className="look-said in-room" data-colours={id} style={accentOf(id === "room" ? look.colour : PLAIN_COLOURS[id])} /></span>)}
		</span>
	);
}

/** One question: its name, and its answers as pictures of what each does. */
function LookGroup<Id extends string>({ label, line, choices, chosen, onChoose, picture, className = "" }: { label: string; line?: ReactNode; choices: readonly { id: Id; label: string; title?: string }[]; chosen: Id; onChoose: (id: Id) => void; picture: (id: Id) => ReactNode; className?: string }) {
	return (
		<section className={`settings-group look-group ${className}`}>
			<h3 className="settings-group-kicker">{label}</h3>
			<div className="look-choices" role="group" aria-label={label}>
				{choices.map(({ id, label: name, title }) => (
					<button key={id} type="button" className="look-choice" aria-label={name} aria-pressed={id === chosen} title={title} onClick={() => onChoose(id)}>{picture(id)}<span className="look-choice-name">{name}</span></button>
				))}
			</div>
			{line && <p className="look-line">{line}</p>}
		</section>
	);
}

/** Settings, Appearance: the theme, the colour inside rooms, the size of the text, the chat width and the contrast. A phone is offered neither the size nor the width: its text is the larger one already. */
export function AppearancePane({ appearance, onSetAppearance }: { appearance: AppearancePreference; onSetAppearance: (pref: AppearancePreference) => void }) {
	const [chatWidth, setChatWidth] = useState<ChatWidth>(document.documentElement.dataset.chatWidth === "wide" ? "wide" : "standard");
	function chooseChatWidth(next: ChatWidth): void {
		setChatWidth(next);
		document.documentElement.dataset.chatWidth = next;
		save(CHAT_WIDTH_KEY, next);
	}
	const [textSize, setTextSize] = useState<TextSize>(document.documentElement.dataset.textSize === "larger" ? "larger" : "standard");
	function chooseTextSize(next: TextSize): void {
		setTextSize(next);
		document.documentElement.dataset.textSize = next;
		save(TEXT_SIZE_KEY, next);
	}
	const colours = useRoomColours(), [failed, setFailed] = useState(false);
	const chooseColours = (next: RoomColours) => { setFailed(false); void chooseRoomColours(next).then((saved) => setFailed(!saved)); };
	const contrast = useContrast();
	return (
		<div className="landing ai-setup-page">
			<PaneHeader title={t("Appearance")} />
			<LookGroup label={t("Theme")} choices={THEME_CHOICES} chosen={appearance} onChoose={onSetAppearance} picture={(id) => id === "system"
				? <span className="look-both" aria-hidden="true"><ChatPicture className="is-light" /><ChatPicture className="is-dark" /></span>
				: <ChatPicture className={`is-${id}`} />} />
			<LookGroup label="Colour in rooms" choices={COLOURS} chosen={colours} onChoose={chooseColours} picture={(id) => <ColourPicture id={id} />}
				line={failed ? <span role="alert">That didn't save. Try again.</span> : "The colour of your messages and of Send in a room."} />
			<LookGroup className="is-computer" label="Text size in chats" choices={TEXT_SIZES} chosen={textSize} onChoose={chooseTextSize} picture={(id) => <span className={`look-picture is-here look-text is-${id}`} aria-hidden="true">Aa</span>} />
			<LookGroup className="is-computer" label="Chat width" choices={CHAT_WIDTHS} chosen={chatWidth} onChoose={chooseChatWidth} picture={(id) => <span className={`look-picture is-here look-width is-${id}`} aria-hidden="true"><i /><i /><i /><i /></span>} />
			<LookGroup label="Contrast" choices={CONTRASTS} chosen={contrast} onChoose={chooseContrast} picture={(id) => <span className={`look-picture look-contrast is-${id}`} aria-hidden="true">Aa</span>}
				line="High makes grey words and thin edges stronger. It comes on by itself where this device asks for more contrast." />
		</div>
	);
}
