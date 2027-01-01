import { type AnchorHTMLAttributes, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { readConnectorList } from "../connectors-list-kept";
import { fetchPersistentRoomMcpConnectors } from "../persistent-room-management-api";
import { type EverydayApp, givesApp, onEverydayAppsChanged, useOpenRoom, waitsForSignIn } from "./connect-store";
import { APPS } from "./words";

/** The accounts of an app that are on in a room, and the others. One whose sign-in was never finished is neither: nothing can be read there yet. */
export async function accountsOnIn(roomId: string, app: EverydayApp) {
	const [list, own] = await Promise.all([readConnectorList(), fetchPersistentRoomMcpConnectors(roomId)]);
	const on = new Set(own.granted.map((one) => one.name));
	const all = list.servers.filter((server) => givesApp(server, app) && !waitsForSignIn(server));
	return { on: all.filter((server) => on.has(server.name)), off: all.filter((server) => !on.has(server.name)) };
}

/** The link a room writes to connect an app. The answer stays as it was written, so once the app is on here the link itself says so. */
export function ConnectLink({ app, children, ...props }: { app: EverydayApp; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
	const roomId = useOpenRoom();
	const [on, setOn] = useState(false);
	useEffect(() => {
		if (!roomId) return setOn(false);
		let gone = false;
		const read = () => void accountsOnIn(roomId, app).then((accounts) => { if (!gone) setOn(accounts.on.length > 0); }, () => undefined);
		read();
		const stop = onEverydayAppsChanged(read);
		return () => { gone = true; stop(); };
	}, [roomId, app]);
	// A button where it stands by itself; inside a sentence it is a link like any other, or it breaks the line apart.
	const link = useRef<HTMLAnchorElement>(null);
	const [inWords, setInWords] = useState(false);
	useLayoutEffect(() => {
		const line = link.current?.closest("p, li, td");
		const links = [...(line?.querySelectorAll('a[href^="#connect-"]') ?? [])];
		setInWords(!!line && links.reduce((words, one) => words.replace(one.textContent ?? "", ""), line.textContent ?? "").trim() !== "");
	});
	return <a {...props} ref={link} href={`#connect-${app}`} data-on={on || undefined} data-in-words={inWords || undefined}>{on ? `${APPS[app].name} is on in this room` : children}</a>;
}

/** What the person had asked when the room wrote this link: the last words of theirs above it. */
export function questionBefore(link: Element): string | null {
	const above = [...document.querySelectorAll(".user-message-content")].filter((words) => words.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING);
	return above.at(-1)?.textContent?.trim() || null;
}
