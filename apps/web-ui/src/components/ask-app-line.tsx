import { useContext, useEffect, useState } from "react";
import { fetchJson } from "../api";
import { APP_IN_WORDS, askedApp } from "../asked-app";
import { onEverydayAppsChanged, openConnectWindow } from "../everyday-apps/connect-store";
import { HomeRooms, roomNameOf } from "../home-rooms";
import type { HomeView } from "../../../web-server/src/home-view";
import { RoomDoor } from "./room-door";
import { said, t } from "../words";
import { withParts } from "../words-with-parts";

/** The most rooms offered, the ones used last. */
const SHOWN = 2;

/**
 * Under a question to all rooms that is about the person's calendar or mail: the answer comes from notes alone, so "nothing"
 * is no answer there. It names the rooms that can look, and one press asks there. The window itself never looks: the room has
 * the person's yes for the app, and the model picked here may be another one.
 */
export function AskAppLine({ question }: { question: string }) {
	const { statuses, write } = useContext(HomeRooms);
	const app = askedApp(question);
	const [apps, setApps] = useState<HomeView["apps"]>();
	useEffect(() => {
		if (!app) return;
		let current = true;
		const read = () => void fetchJson<HomeView>("/api/home").then((home) => { if (current) setApps(home.apps); }, () => {});
		read();
		const stop = onEverydayAppsChanged(read);
		return () => { current = false; stop(); };
	}, [app]);
	if (!app || !apps) return null;
	const connected = apps.find((one) => one.app === app);
	const rooms = statuses.filter((status) => status.exists && connected?.rooms.includes(status.id)).sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "")).slice(0, SHOWN);
	const name = APP_IN_WORDS[app];
	return (
		<div className="ask-app" role="note">
			<p>Your rooms answer from their notes. {rooms.length > 0 ? withParts("{rooms} can look in your {name}.|{rooms} can look in your {name}.", { rooms: <>{rooms.map((room, at) => <span key={room.id}>{at > 0 && ` ${t("and")} `}<strong>{roomNameOf(room)}</strong></span>)}</>, name: said(name) }, rooms.length) : connected ? `Your ${name} is connected, but no room uses it yet. You can switch it on in a room's settings, under Connectors.` : `None of them can look in your ${name} yet.`}</p>
			{rooms.map((room) => <button key={room.id} type="button" className="rs-btn rs-btn-sm" onClick={() => write(room.id, question, true)}><RoomDoor id={room.id} name={roomNameOf(room)} size={16} />Ask {roomNameOf(room)}</button>)}
			{!connected && <button type="button" className="rs-btn rs-btn-sm" onClick={() => openConnectWindow(app)}>Connect {name}</button>}
		</div>
	);
}
