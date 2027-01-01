// The pages the rooms watch, on Scheduled: what runs without the person stands
// in one place, with its way to pause and stop.

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api";
import { formatRelativeTime } from "../message-time";
import { pollWhileShown } from "../visible-poll";
import { said, t } from "../words";
import type { PersistentAgentId } from "../types";
import { everyWords, pageOf, type ShownWatch } from "./room-browser-kept";
import { RoomDoor } from "./room-door";
import { ChatIcon, PauseIcon, PlayIcon, TrashIcon } from "./icons";
import { List, ListRow } from "./list-row";
import { SureLine } from "./sure-line";

export interface WatchingRoom { id: PersistentAgentId; name: string; on: boolean; watches: ShownWatch[] }

/** Every room that watches a page; none where that can't be read, as on a shared server, which has no room browsers. */
export function useWatchedPages(): { rooms: WatchingRoom[]; change: (room: WatchingRoom, watch: ShownWatch, to: "pause" | "resume" | "stop") => Promise<void> } {
	const [rooms, setRooms] = useState<WatchingRoom[]>([]);
	const read = useCallback(async () => {
		const answer = await apiFetch("/api/page-watches").catch(() => null);
		if (answer?.ok) setRooms((await answer.json() as { rooms: WatchingRoom[] }).rooms);
	}, []);
	useEffect(() => pollWhileShown(() => void read(), 20_000), [read]);
	const change = async (room: WatchingRoom, watch: ShownWatch, to: "pause" | "resume" | "stop") => {
		await apiFetch(`/api/persistent-agents/${encodeURIComponent(room.id)}/browser/watches/${encodeURIComponent(watch.id)}`, to === "stop" ? { method: "DELETE" } : { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ paused: to === "pause" }) }).catch(() => null);
		await read();
	};
	return { rooms, change };
}

export function WatchedPages({ rooms, change, may, onOpenRoom }: ReturnType<typeof useWatchedPages> & { may: (roomId: string) => boolean; onOpenRoom: (roomId: PersistentAgentId) => void }) {
	const [sure, setSure] = useState<string | null>(null);
	const all = rooms.flatMap((room) => room.watches.map((watch) => ({ room, watch })));
	if (all.length === 0) return null;
	return (
		<List label="Watched pages">
			{all.map(({ room, watch }) => {
				const site = pageOf(watch.url), last = watch.failed ? "" : watch.changedAt ? `Changed ${formatRelativeTime(watch.changedAt)}` : watch.checkedAt ? `Looked ${formatRelativeTime(watch.checkedAt)}` : "";
				return (
					<ListRow key={watch.id} lead={<RoomDoor id={room.id} name={room.name} size={28} />} title={watch.near ? t("{site}, near “{near}”", { site, near: watch.near }) : site} end={last || null}
						second={[!room.on ? "Off with this room's browser" : watch.paused ? "Paused" : watch.failed ? said(watch.failed) : `Looks ${everyWords(watch.everyMinutes)}`, room.name].join(" · ")}
						marks={[
							{ label: "Open room", icon: <ChatIcon size={14} />, onPick: () => onOpenRoom(room.id) },
							...(may(room.id) ? [
								{ label: watch.paused ? "Resume" : "Pause", icon: watch.paused ? <PlayIcon size={14} /> : <PauseIcon size={14} />, onPick: () => void change(room, watch, watch.paused ? "resume" : "pause") },
								{ label: "Stop watching", icon: <TrashIcon size={14} />, danger: true, onPick: () => setSure(watch.id) },
							] : []),
						]}>
						{sure === watch.id && <SureLine question={`Stop watching ${site}?`} does="Stop" onKeep={() => setSure(null)} onSure={() => change(room, watch, "stop")} />}
					</ListRow>
				);
			})}
		</List>
	);
}
