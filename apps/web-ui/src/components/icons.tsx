/**
 * Monochrome line icons for the room chrome.
 *
 * One family, one geometry: a 16 unit box, 1.5 stroke in currentColor, no
 * fill, round caps and joins. They inherit color from the button they sit in,
 * so hover and disabled states need no icon-specific rules, and they keep the
 * same optical weight beside each other in the top bar and the composer.
 */
import type { ReactNode } from "react";

export function Icon({ size = 16, strokeWidth = 1.5, children }: { size?: number; strokeWidth?: number; children: ReactNode }) {
	return (
		<svg
			className="ui-icon"
			width={size}
			height={size}
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>{children}</svg>
	);
}

export function TrashIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.6 4.4h10.8" />
			<path d="M6.2 4.4V3.2c0-.44.36-.8.8-.8h2c.44 0 .8.36.8.8v1.2" />
			<path d="M4.2 4.4l.55 8.5c.03.5.44.9.95.9h4.6c.51 0 .92-.4.95-.9l.55-8.5" />
			<path d="M6.7 7v4.3" />
			<path d="M9.3 7v4.3" />
		</Icon>
	);
}

/** A lighter `strokeWidth` matches the gear to a neighbour drawn thinner. */
export function GearIcon({ size, strokeWidth }: { size?: number; strokeWidth?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={strokeWidth}>
			<circle cx="8" cy="8" r="5.3" />
			<circle cx="8" cy="8" r="1.9" />
			<path d="M13.3 8h1.7" />
			<path d="M1 8h1.7" />
			<path d="M8 13.3V15" />
			<path d="M8 1v1.7" />
			<path d="M11.75 11.75l1.2 1.2" />
			<path d="M3.05 3.05l1.2 1.2" />
			<path d="M4.25 11.75l-1.2 1.2" />
			<path d="M12.95 3.05l-1.2 1.2" />
		</Icon>
	);
}

/** Three dots: more to do here. */
export function MoreIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			{[4.2, 8, 11.8].map((x) => <circle key={x} cx={x} cy="8" r="0.95" fill="currentColor" stroke="none" />)}
		</Icon>
	);
}

export function PaperclipIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M14.29 7.37l-6.13 6.13a4 4 0 0 1-5.66-5.66l6.13-6.13a2.67 2.67 0 0 1 3.77 3.77l-6.13 6.13a1.33 1.33 0 0 1-1.89-1.89l5.65-5.65" />
		</Icon>
	);
}

/**
 * The effort pill's glyph: a speedometer with its needle toward "more".
 *
 * It has to FILL the box like its siblings do. The earlier half-arc drew
 * across barely five of the sixteen units, so at pill size the glyph was a
 * four-pixel scratch that read as something clipped rather than as a dial.
 * This is a near-complete ring left open at the bottom, spanning about eleven
 * units, with a needle and a round-capped pivot dot at its centre.
 */
export function GaugeIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M3.4 13.1a6.5 6.5 0 1 1 9.2 0" />
			<path d="M8 8.5l3-3" />
			<path d="M8 8.5h0" />
		</Icon>
	);
}

/** Opens the menu beside a split button. */
export function ChevronLeftIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M9.8 4.2L6 8l3.8 3.8" />
		</Icon>
	);
}

export function ChevronRightIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M6.2 4.2L10 8l-3.8 3.8" />
		</Icon>
	);
}

export function ChevronDownIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M4.2 6.4L8 10.2l3.8-3.8" />
		</Icon>
	);
}

/** The one spinner: a quarter arc turning on a faint track, drawn as SVG. */
export function SpinnerIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<svg className="ui-icon ui-spinner" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true" focusable="false">
			<circle cx="8" cy="8" r="6" opacity="0.25" />
			<path d="M8 2a6 6 0 0 1 6 6" />
		</svg>
	);
}


/** Back: a viewer to the Attachments it opened from, the gallery to the panel. */
export function BackArrowIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<svg className="ui-icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d="M13 8H3M7 4 3 8l4 4" />
		</svg>
	);
}

/** Load the page again. */
export function ReloadIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M13 8a5 5 0 1 1-1.5-3.6L13 5.9" />
			<path d="M13 2.9v3h-3" />
		</Icon>
	);
}

/** An address whose line is private. */
export function LockIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="3.5" y="7.2" width="9" height="6.3" rx="1.5" />
			<path d="M5.5 7V5.3a2.5 2.5 0 0 1 5 0V7" />
		</Icon>
	);
}

/** Close: dialogs, panes and removable rows. */
export function CloseIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M4 4l8 8" />
			<path d="M12 4l-8 8" />
		</Icon>
	);
}

/** Rename, and edit the newest message. */
export function PencilIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M10.6 2.6l2.8 2.8-7.9 7.9H2.7v-2.8z" />
			<path d="M9.2 4l2.8 2.8" />
		</Icon>
	);
}

/** Download a copy. */
export function ReplyIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M6.4 3.6 2.8 7.2l3.6 3.6" />
			<path d="M2.8 7.2h6.1a4.3 4.3 0 0 1 4.3 4.3v1.1" />
		</Icon>
	);
}

/** Take it back: turns the whole way round, so nobody reads it as Reply. The other way round, ReloadIcon, puts it back. */
export function UndoIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M3 8a5 5 0 1 0 1.5-3.6L3 5.9" />
			<path d="M3 2.9v3h3" />
		</Icon>
	);
}

export function DownloadIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M8 2.4v8" />
			<path d="M4.8 7.4L8 10.6l3.2-3.2" />
			<path d="M2.8 13.4h10.4" />
		</Icon>
	);
}

/** Open in the file's own program, outside the app. */
export function OpenInProgramIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M7 3H3.6a.8.8 0 0 0-.8.8v8.6c0 .44.36.8.8.8h8.6a.8.8 0 0 0 .8-.8V9" />
			<path d="M9.6 2.8h3.6v3.6" />
			<path d="M13.2 2.8L7.6 8.4" />
		</Icon>
	);
}

/** Save a copy into a folder the person picks: the save disk, beside Download. */
export function SaveIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.8 2.8h8.2l2.2 2.2v8.2H2.8z" />
			<path d="M5.4 2.8v3h4.6v-3" />
			<path d="M5.2 13.2V9.6h5.6v3.6" />
		</Icon>
	);
}

export function FileIcon({ size = 16 }: { size?: number } = {}) {
	return <Icon size={size}><path d="M9.25 1.75H4.5a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5L9.25 1.75Z" /><path d="M9 2v3.25h3.25" /></Icon>;
}

export function PictureIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<rect x="2" y="2.75" width="12" height="10.5" rx="1.75" />
			<circle cx="5.6" cy="6.1" r="1.1" />
			<path d="M2.6 11.6l3.4-3.2 2.4 2.2 2-2 3 2.8" />
		</svg>
	);
}

export function FolderIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2 4.5c0-.83.67-1.5 1.5-1.5h2.6l1.5 1.6h4.9c.83 0 1.5.67 1.5 1.5v5.4c0 .83-.67 1.5-1.5 1.5h-9c-.83 0-1.5-.67-1.5-1.5z" />
		</Icon>
	);
}

/** Commands a room runs. */
export function TerminalIcon({ size = 16 }: { size?: number } = {}) {
	return <Icon size={size}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M5 7l2 1.5L5 10M8.5 10H11" /></Icon>;
}

export function MailIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="2" y="3.5" width="12" height="9" rx="1.5" />
			<path d="M2.5 4.5L8 8.7l5.5-4.2" />
		</Icon>
	);
}

export function CalendarIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
			<path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
		</Icon>
	);
}

/** Another name for a file: a field with the cursor in it. A pencil beside Edit read as writing in the file. */
export function RenameIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M7.4 4.8H3.6C2.7 4.8 2 5.5 2 6.4v3.2c0 .9.7 1.6 1.6 1.6h3.8M12.6 4.8c.9 0 1.4.7 1.4 1.6v3.2c0 .9-.5 1.6-1.4 1.6" />
			<path d="M8.4 2.5c.9 0 1.6.5 1.6 1.2v8.6c0 .7-.7 1.2-1.6 1.2M11.6 2.5c-.9 0-1.6.5-1.6 1.2v8.6c0 .7.7 1.2 1.6 1.2" />
		</Icon>
	);
}

export function BookIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M8 4.5C6.6 3.4 4.6 3 2.5 3v9.5c2.1 0 4.1.4 5.5 1.5 1.4-1.1 3.4-1.5 5.5-1.5V3c-2.1 0-4.1.4-5.5 1.5zM8 4.5V14" />
		</Icon>
	);
}

const BRAIN_HALF = "M8 3.4C7.7 2 6.4 1.4 5.3 1.9 4.4 2.3 4 3.1 4.1 3.9 2.7 4 1.9 5.2 2.3 6.5 1.2 7.3 1.1 8.9 2.2 9.8 2 11.3 3 12.5 4.4 12.4 4.8 13.8 6.2 14.5 7.3 13.8 7.8 13.5 8 13 8 12.4M4.1 3.9c0 .8.5 1.4 1.3 1.6M2.2 9.8c.5-.8 1.4-1.2 2.4-.9";
/** The drawing alone, for the marks in the chat, which have a frame of their own. */
export const BrainLines = () => <><path d={`${BRAIN_HALF}M8 3.4v9`} /><path d={BRAIN_HALF} transform="matrix(-1 0 0 1 16 0)" /></>;
/** What a room remembers: a brain from above, its two halves the same drawing. */
export function BrainIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={1.35}>
			<BrainLines />
		</Icon>
	);
}

/** A note: a small sheet with its corner turned. */
export function NoteIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={1.35}>
			<path d="M4.2 2.8h7.6c.77 0 1.4.63 1.4 1.4v5.2l-3.8 3.8H4.2c-.77 0-1.4-.63-1.4-1.4V4.2c0-.77.63-1.4 1.4-1.4z" />
			<path d="M9.4 13.2v-2.4c0-.77.63-1.4 1.4-1.4h2.4" />
		</Icon>
	);
}

/** The corners of a frame and a pointer: something on the screen is picked. */
export function PointIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5M11 2h1.5A1.5 1.5 0 0 1 14 3.5V5M5 14H3.5A1.5 1.5 0 0 1 2 12.5V11" />
			<path d="m7 7 6.5 2.4-2.9 1.2-1.2 2.9z" />
		</Icon>
	);
}

export function GlobeIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<circle cx="8" cy="8" r="6" />
			<path d="M2 8h12" />
			<path d="M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14C6.3 12.3 5.5 10.3 5.5 8S6.3 3.7 8 2z" />
		</Icon>
	);
}

export function OpenFolderIcon({ size = 16 }: { size?: number } = {}) {
	return <Icon size={size}><path d="M2 11.6V4.5C2 3.67 2.67 3 3.5 3h2.6l1.5 1.6h3.9c.83 0 1.5.67 1.5 1.5v.9" /><path d="M4.3 7h10.2l-1.6 5.1a1.3 1.3 0 0 1-1.24.9H3.3A1.3 1.3 0 0 1 2.06 11.3z" /></Icon>;
}

export function StopUsingIcon({ size = 16 }: { size?: number } = {}) {
	return <Icon size={size}><circle cx="8" cy="8" r="5.8" /><path d="M5.6 8h4.8" /></Icon>;
}

export function MinusIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M3 8h10" />
		</Icon>
	);
}

export function PlusIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M7.5 2.5v10M2.5 7.5h10" />
		</Icon>
	);
}

export function CheckIcon({ size = 14 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M3.5 8.5l3 3 6-7" />
		</Icon>
	);
}

export function LaptopIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.9 3.6h10.2v7H2.9zM1.4 12.7h13.2" />
		</Icon>
	);
}

/** A small computer inside this one: a room's own. */
export function OwnComputerIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="1.8" y="2.5" width="12.4" height="8.7" rx="1.3" />
			<rect x="4.9" y="4.9" width="6.2" height="3.9" rx="0.7" />
			<path d="M5.5 13.5h5" />
		</Icon>
	);
}

export function ScreenIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="1.8" y="2.5" width="12.4" height="8.5" rx="1.2" />
			<path d="M8 11v2.5M5.5 13.5h5" />
		</Icon>
	);
}

export function SunIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<circle cx="8" cy="8" r="2.8" />
			<path d="M8 1.6v1.3M8 13.1v1.3M1.6 8h1.3M13.1 8h1.3M3.5 3.5l.9.9M11.6 11.6l.9.9M3.5 12.5l.9-.9M11.6 4.4l.9-.9" />
		</Icon>
	);
}

export function MoonIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M13.6 9.6A5.9 5.9 0 1 1 6.4 2.4a4.6 4.6 0 0 0 7.2 7.2z" />
		</Icon>
	);
}

/** Information: the mark after a setting's name that opens its explanation. */
export function InfoIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<circle cx="8" cy="8" r="6" />
			<path d="M8 7.25V11" />
			<path d="M8 5h.01" />
		</Icon>
	);
}

/** Something the person should know before they go on: over a list, beside the words that say it. */
export function WarningIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M8 2.5 14.2 13.2H1.8z" />
			<path d="M8 6.5v3" />
			<path d="M8 11.4h.01" />
		</Icon>
	);
}

/** GitHub's own mark, for the link to the app's page there: filled, as its owner draws it (their Octicons, MIT). */
export function GitHubMark({ size = 16 }: { size?: number } = {}) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
			<path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
		</svg>
	);
}

/** All rooms, at the sidebar's foot: four rooms side by side. */
export function RoomsIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
			<rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
			<rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
			<rect x="9" y="9" width="4.5" height="4.5" rx="1" />
		</Icon>
	);
}

/** A clock: Scheduled in the sidebar, and the history of the room's memory. */
export function ClockIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<circle cx="8" cy="8" r="5.75" />
			<path d="M8 4.9V8l2.1 1.4" />
		</Icon>
	);
}

/** Usage, in the sidebar. */
export function WalletIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M12 4.5V3.8c0-.7-.6-1.3-1.3-1.2L3.6 3.6C2.9 3.7 2.5 4.2 2.5 4.9" />
			<rect x="2.5" y="4.5" width="11" height="9" rx="1.5" />
			<path d="M13.5 8h-2.3a1 1 0 0 0 0 2h2.3" />
		</Icon>
	);
}

/** Thinner than the family, as both lists of rooms draw it. */
export function SortIcon() {
	return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>;
}
/** Files people know by their kind's colour; any other is grey. */
const FILE_KINDS: readonly [string, RegExp][] = [["word", /\.(docx?|odt|rtf)$/i], ["excel", /\.(xlsx?|xlsm|csv|ods)$/i], ["slides", /\.(pptx?|potx|odp|key)$/i], ["pdf", /\.pdf$/i], ["picture", /\.(png|jpe?g|gif|webp|svg|heic)$/i]];

/** A file's icon, whatever its kind; with its name, in its kind's colour. */
export function FileGlyph({ name }: { name?: string } = {}) {
	const kind = name ? FILE_KINDS.find(([, pattern]) => pattern.test(name))?.[0] : undefined;
	return (
		<svg className={`file-glyph${kind ? ` is-${kind}` : ""}`} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d="M4 1.8h5l3 3v9.4H4z" />
			<path d="M9 1.8v3h3" />
		</svg>
	);
}

/** Makes the panel fill the window; `back` draws the way back. */
export function ExpandIcon({ size = 16, back = false }: { size?: number; back?: boolean } = {}) {
	return (
		<Icon size={size}>
			{back ? <path d="M13 6.5H9.5V3M3 9.5h3.5V13M9.5 6.5l4-4M2.5 13.5l4-4" /> : <path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5l-4 4M2.5 13.5l4-4" />}
		</Icon>
	);
}

export function SearchIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<circle cx="7.1" cy="7.1" r="4.35" />
			<path d="M10.4 10.4l3 3" />
		</Icon>
	);
}

/** The app's menus. */
export function MenuIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.5 3.5h11M2.5 7.5h11M2.5 11.5h11" />
		</Icon>
	);
}

export function PinIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M5.6 2.5h4.8M6.3 2.5v4.1L4.2 9.3h7.6L9.7 6.6V2.5M8 9.3v4.2" />
		</Icon>
	);
}

export function ArchiveIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.5 3.2h11v2.9h-11zM3.5 6.1v6c0 .4.3.7.7.7h7.6c.4 0 .7-.3.7-.7v-6M6.5 8.6h3" />
		</Icon>
	);
}

export function BringBackIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M5.6 3.2L2.9 5.9l2.7 2.7M3.1 5.9h6.3a3.6 3.6 0 0 1 0 7.2H6.6" />
		</Icon>
	);
}

/** A message in a chat. */
export function MessageIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M4.2 3h7.6c.9 0 1.7.8 1.7 1.7v4.6c0 .9-.8 1.7-1.7 1.7H7.6l-3 2.5V11h-.4c-.9 0-1.7-.8-1.7-1.7V4.7c0-.9.8-1.7 1.7-1.7z" />
		</Icon>
	);
}

/** A question the room puts to the person. */
export function QuestionIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={1.4}>
			<path d="M4.2 2.2h7.6c.9 0 1.7.8 1.7 1.7v5.9c0 .9-.8 1.7-1.7 1.7H7.6L4.6 14v-2.5h-.4c-.9 0-1.7-.8-1.7-1.7V3.9c0-.9.8-1.7 1.7-1.7z" />
			<path d="M6.6 5.5c.1-.8.7-1.3 1.4-1.3.8 0 1.5.5 1.5 1.3 0 1-1.5 1-1.5 2M8 9.4v.01" />
		</Icon>
	);
}

export function MicrophoneIcon({ size, off = false }: { size?: number; off?: boolean } = {}) {
	return (
		<Icon size={size}>
			<rect x="5.7" y="1.6" width="4.6" height="7.8" rx="2.3" />
			<path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2" />
			{off && <path d="M2.6 2.2 13.4 13.8" />}
		</Icon>
	);
}

export function KeyboardIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="1.6" y="4" width="12.8" height="8" rx="1.8" />
			<path d="M4.4 6.8h.01M6.8 6.8h.01M9.2 6.8h.01M11.6 6.8h.01M5.6 9.4h4.8" />
		</Icon>
	);
}

/** A voice, heard and answered. */
export function SoundWaveIcon({ size = 18 }: { size?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={1.7}>
			<path d="M2.4 6.7v2.6M5.2 4.4v7.2M8 2.4v11.2M10.8 5v6M13.6 6.7v2.6" />
		</Icon>
	);
}

/** Read it to me. */
export function SpeakerIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.2 6.2v3.6h2.3l3.3 2.8V3.4L4.5 6.2z" />
			<path d="M10.4 6a2.9 2.9 0 0 1 0 4M12.4 4.2a5.5 5.5 0 0 1 0 7.6" />
		</Icon>
	);
}

/** The same, silent. */
export function SpeakerOffIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.2 6.2v3.6h2.3l3.3 2.8V3.4L4.5 6.2z" />
			<path d="m10.6 6.2 3.6 3.6M14.2 6.2l-3.6 3.6" />
		</Icon>
	);
}

/** Send. */
export function ArrowUpIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size} strokeWidth={1.8}>
			<path d="M8 13V3.4M3.8 7.4 8 3.2l4.2 4.2" />
		</Icon>
	);
}

/** Be quiet. */
export function StopIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="3.8" y="3.8" width="8.4" height="8.4" rx="1.6" />
		</Icon>
	);
}

/** Words said to someone: a chat. */
export function ChatIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M2.7 4.6c0-1 .8-1.9 1.9-1.9h6.8c1 0 1.9.8 1.9 1.9v4.8c0 1-.8 1.9-1.9 1.9H7.2L4.4 13.6v-2.3c-1 0-1.7-.8-1.7-1.9z" />
		</Icon>
	);
}

/** What was done, one after the other. */
export function StepsIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M6.2 4h6.8M6.2 8h6.8M6.2 12h6.8M3 4h.01M3 8h.01M3 12h.01" />
		</Icon>
	);
}

/** A small talk beside the chat: a bubble with another one starting at its side. */
export function SideChatIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M9.6 9.2H5.6L3.4 11V9.2c-.9 0-1.6-.7-1.6-1.6V4.3c0-.9.7-1.6 1.6-1.6h6.2c.9 0 1.6.7 1.6 1.6" />
			<path d="M9.3 6.9h3.3c.9 0 1.6.7 1.6 1.6v2.2c0 .9-.7 1.6-1.6 1.6v1.6l-2-1.6H9.3c-.9 0-1.6-.7-1.6-1.6V8.5c0-.9.7-1.6 1.6-1.6z" />
		</Icon>
	);
}

/** Press to hear it. */
export function PlayIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M5 3.3v9.4c0 .5.5.8.9.5l7-4.7a.6.6 0 0 0 0-1l-7-4.7a.6.6 0 0 0-.9.5z" />
		</Icon>
	);
}

export function ArrowDownIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M8 2.8v10.4M3.6 8.8 8 13.2l4.4-4.4" />
		</Icon>
	);
}

/** Hang up: the handset put down. */
export function HangUpIcon({ size = 20 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M1.9 7.7C5.4 4.6 10.6 4.6 14.1 7.7c.5.5.5 1.2.1 1.7l-.9 1c-.4.4-1 .5-1.5.2L10.3 9.7a1 1 0 0 1-.5-.9V7.4a6.4 6.4 0 0 0-3.6 0v1.4a1 1 0 0 1-.5.9l-1.5.9c-.5.3-1.1.2-1.5-.2l-.9-1c-.4-.5-.4-1.2.1-1.7z" />
		</Icon>
	);
}

export function PauseIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M5.7 3.6v8.8M10.3 3.6v8.8" />
		</Icon>
	);
}

export function ArrowRightIcon({ size = 16 }: { size?: number } = {}) {
	return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h9.5M8.5 4l4 4-4 4" /></svg>;
}

/** Works by itself. */
export function BoltIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<path d="M9 2 3.6 9.2h3.9L7 14l5.4-7.2H8.5z" />
		</Icon>
	);
}

export function OpenLockIcon({ size }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="3.5" y="7.2" width="9" height="6.3" rx="1.5" />
			<path d="M5.5 7V4.7a2.5 2.5 0 0 1 4.8-1" />
		</Icon>
	);
}
