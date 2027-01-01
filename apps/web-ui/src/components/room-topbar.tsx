// The room's top bar: its door, always shut, and its name, which open its settings, and what it does right now in words. On a phone the
// way back to the list comes first, with how many other rooms wait for an answer.

import type { ReactNode } from "react";
import { BACK_TO_ROOMS_LABEL } from "../back-to-rooms-label";
import { ROOM_SETTINGS_LABEL } from "../memory-surface-copy";
import { roomSettingsChordHint } from "../platform";
import { useNoConnection } from "../phone/connection";
import { NoConnection } from "../phone/no-connection";
import { usePhoneBack } from "../phone/phone-bar";
import { ANSWERING_MARK, INPUT_NEEDED_MARK, YOUR_TURN_MARK } from "../turn-running-words";
import { BackArrowIcon, GearIcon } from "./icons";
import { usePageMark } from "../page-marks";
import { RoomDoor } from "./room-door";
import { WayBack } from "./way-back";

/** What the room does now, said beside its name and by its door: it waits for this person, or it works. */
export type RoomNow = "waits" | "yours" | "yours-beside" | "works" | null;

/**
 * The way back to the rooms, on a phone alone (38-phone.css): there the list is a screen of its own. The phone app has
 * no such list, so there it goes back to the page the room was opened from; and a connection it lost is said here.
 */
export function TopbarHomeButton({ onHome, waiting = 0 }: { onHome: () => void; /** Other rooms that wait for this person. */ waiting?: number }) {
	const phone = usePhoneBack();
	const back = phone?.label ?? BACK_TO_ROOMS_LABEL, others = phone?.waiting ?? waiting;
	return (
		<>
			<button type="button" className="topbar-home-btn" aria-label={others > 0 ? `${back}. ${others === 1 ? "Another room waits" : `${others} other rooms wait`} for you` : back} title={back} onClick={onHome}>
				<BackArrowIcon size={18} />
				{others > 0 && <span className="topbar-waiting" aria-hidden="true">{others}</span>}
			</button>
			{phone && <NoConnection />}
		</>
	);
}

export function RoomTopbar({ id, name, now, onHome, waiting, onSettings, children, slowSign = false, nameOpens = false }: { /** The name opens the settings once the room is there: it stands as it will then. */ nameOpens?: boolean; id: string | null; name: string; now: RoomNow; onHome?: () => void; waiting?: number; /** Opens the room's settings; none where this person can only look or write in the room. */ onSettings?: () => void; children?: ReactNode; /** The room is still opening, for longer than a quick switch. */ slowSign?: boolean }) {
	// The line above says that the phone has no connection, and what the room does now it can't know.
	const lost = useNoConnection();
	const markRef = usePageMark("bar");
	return (
		<div className="topbar" ref={markRef}>
			<div className="left">
				{onHome && <TopbarHomeButton onHome={onHome} waiting={waiting} />}
				{id && name && <RoomDoor id={id} name={name} size={28} />}
				<div className="title-stack">
					<div className="title-row">
						{onSettings
							? <span className="room-name-holder"><button type="button" className="rs-btn rs-btn-quiet room-name-button" title={`${ROOM_SETTINGS_LABEL}: ${roomSettingsChordHint()}`} aria-haspopup="dialog" onClick={onSettings}><span className="title">{name || "…"}</span><span className="room-name-more"><GearIcon size={20} /></span></button></span>
							: nameOpens
								? <span className="room-name-holder"><span className="rs-btn rs-btn-quiet room-name-button is-still"><span className="title">{name || "…"}</span><span className="room-name-more"><GearIcon size={20} /></span></span></span>
								: <span className="title">{name || "…"}</span>}
						{/* What it asks stands in its question and what it does in its chat, both below: here words say it for who can't see that. */}
						{now === "waits" ? <span className="sr-only" role="status">{INPUT_NEEDED_MARK}</span> : now === "yours" || now === "yours-beside" ? <span className={now === "yours" ? "room-now is-waits" : "sr-only"} role="status">{YOUR_TURN_MARK}</span> : now === "works" && !lost ? <span className="sr-only room-now is-works" role="status">{ANSWERING_MARK}</span> : slowSign ? <span className="room-opens"><span className="spinner" /><span>Opening…</span></span> : null}
					</div>
				</div>
			</div>
			<div className="topbar-actions"><WayBack here={id} />{children}</div>
		</div>
	);
}
