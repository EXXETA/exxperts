// Where a room works: on the person's own computer, or in a small Linux computer
// of its own inside it. One row of what it may do (room-rights.tsx) says it, and
// the choice is made there and nowhere else. The server's side is room-computer-routes.ts.

import { type ReactNode, useState } from "react";
import type { RoomComputer } from "../../../web-server/src/room-computer-shapes";
import { GIVE_COMPUTER, LINUX_MISS_LINES, megabytes, ROOM_ANSWERING_CHANGE_LINE, WHERE_IT_WORKS } from "../../../web-server/src/room-box/card-text";
import { fetchJson } from "../api";
import { said, t } from "../words";
import { confirmDialog } from "./confirm-dialog";
import { LOCAL_ACTION } from "./folder-files";
import { ChevronRightIcon, CloseIcon, LaptopIcon, OwnComputerIcon, ScreenIcon } from "./icons";
import { ListRow } from "./list-row";
import { SmallWindow } from "./small-window";

/** The person's own computer, by the name they have for it. */
export const THIS_COMPUTER: Record<RoomComputer["on"], string> = { mac: "your Mac", windows: "your Windows PC", other: "your computer" };

type Settled = Omit<RoomComputer, "runs" | "now">;

const tell = (roomId: string, what: "own" | "back"): Promise<RoomComputer> =>
	fetchJson<RoomComputer>(`/api/persistent-agents/${encodeURIComponent(roomId)}/computer/linux`, { method: "POST", headers: { ...LOCAL_ACTION, "Content-Type": "application/json" }, body: JSON.stringify({ do: what }) });

/** The window behind Change. Where the room works now is marked and nothing is chosen beforehand: there is one other place, and its button goes there. */
function WhereWindow({ name, computer, linux, onMove, onClose }: { name: string; computer: Settled; linux: Extract<RoomComputer["linux"], { is: "offered" | "cannot" | "used" }>; onMove: () => void; onClose: () => void }) {
	const here = THIS_COMPUTER[computer.on];
	const inOwn = linux.is === "used";
	const place = (icon: ReactNode, title: string, now: boolean, ...lines: string[]) => (
		<li className="place-row" data-now={now ? "" : undefined}>
			{icon}
			<div><b>{title}</b>{lines.map((line) => <p key={line}>{line}</p>)}</div>
			{now && <span className="place-now">Now</span>}
		</li>
	);
	const goes = inOwn ? "Moving back removes the small computer and the programs in it."
		: linux.is === "cannot" ? said(linux.why)
		: linux.downloadBytes > 0 ? `Linux inside ${here}, only for this room: ${megabytes(linux.downloadBytes)} MB to download, once.`
		: `Linux inside ${here}, only for this room. Nothing to download.`;
	// The room asks by itself only where its commands run and are held.
	const asks = linux.is === "offered" && computer.commands === "on" && computer.protection.state === "on";
	const mine = place(computer.on === "mac" ? <LaptopIcon size={20} /> : <ScreenIcon size={20} />, `On ${here}`, !inOwn, "Right for almost every job: lists, charts, documents, websites. Nothing extra has to run.", ...(inOwn ? [goes] : []));
	const own = place(<OwnComputerIcon size={20} />, "In its own small computer", inOwn, `For jobs that need a program ${here} doesn't have, such as converting videos.`, "It uses about 350 MB of memory while it works, and none from a minute after.", ...(inOwn ? [] : [goes]));
	return (
		<SmallWindow title={`Where ${name} works`} className="place-window" onClose={onClose}>
			<ul className="place-rows">{inOwn ? <>{own}{mine}</> : <>{mine}{own}</>}</ul>
			<p className="place-same">{`Either way, its files stay in its folder on ${here}.`}</p>
			{asks && <p className="place-same">Not sure? Leave it as it is. The room asks when a job needs its own computer.</p>}
			<div className="checkpoint-preview-actions">
				<button type="button" className="rs-btn" onClick={onClose}>{linux.is === "cannot" ? "Close" : "Cancel"}</button>
				{linux.is !== "cannot" && <button type="button" className="rs-btn rs-btn-primary" onClick={onMove}>{inOwn ? `Work on ${here}` : said(GIVE_COMPUTER)}</button>}
			</div>
		</SmallWindow>
	);
}

/** One row, for a list. Where this computer has nothing to choose there is none. `onChanged` gets the answer of a change, which is how the room stands from then on. */
export function WhereItWorks({ roomId, name, computer, answering, onChanged }: { roomId: string; name: string; computer: Settled; answering: boolean; onChanged: (now: RoomComputer) => void }) {
	const { linux, on } = computer;
	const [choosing, setChoosing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const here = THIS_COMPUTER[on];
	const change = (what: "own" | "back") => {
		setChoosing(false);
		setBusy(true);
		setFailed(null);
		void tell(roomId, what).then(onChanged, (error: { code?: unknown } | null) => setFailed(error?.code === "active_turn_in_flight" ? said(ROOM_ANSWERING_CHANGE_LINE) : "That didn't work. Try again.")).finally(() => setBusy(false));
	};
	const back = async () => {
		const own = await confirmDialog({ title: `Let ${name} work on ${here} again?`, body: "Its small computer goes, with the programs it installed there. Its files stay in its folder.", confirmLabel: `Work on ${here}` });
		if (own) change("back");
	};
	const button = (label: string, press: () => void) => <button type="button" className="rs-btn rs-btn-sm" disabled={busy || answering} title={answering ? said(ROOM_ANSWERING_CHANGE_LINE) : undefined} onClick={press}>{label}</button>;
	const own = <OwnComputerIcon size={16} />;
	const mine = on === "mac" ? <LaptopIcon size={16} /> : <ScreenIcon size={16} />;
	const failure = failed && <span role="alert" className="pc-failed">{failed}</span>;
	/** Settled: where it is stands at the end, and a press opens the choice. */
	const settled = (lead: ReactNode, end: string, second: ReactNode = failure, press: () => void = () => setChoosing(true)) =>
		<ListRow whole className="rights-row" lead={lead} title={said(WHERE_IT_WORKS)} second={second} pressLabel={`${said(WHERE_IT_WORKS)}: ${end}`} onPress={() => { if (busy) return; if (answering) setFailed(said(ROOM_ANSWERING_CHANGE_LINE)); else press(); }}
			end={<>{end}<span className="rights-arrow" aria-hidden="true"><ChevronRightIcon size={14} /></span></>} />;
	const row = () => {
		switch (linux?.is) {
			case "used": return settled(own, "Its own computer");
			case "getting": {
				const share = Math.min(100, Math.round((linux.have / linux.downloadBytes) * 100));
				return (
					<ListRow whole lead={own} title="Getting its own small computer" control={button("Stop", () => change("back"))} second={<>
						<span className="place-bar" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><span style={{ width: `${share}%` }} /></span>
						{failure || t("{count} of {all} MB. Until then it works on {here}.", { count: megabytes(linux.have), all: megabytes(linux.downloadBytes), here })}
					</>} />
				);
			}
			case "setting-up": return <ListRow whole lead={own} title="Setting up its own small computer" second={failure || `This takes a minute or two, once. Until then it works on ${here}.`} control={button("Stop", () => change("back"))} />;
			case "failed": return <ListRow whole lead={mine} title={`On ${here}`} second={failure || <span role="alert">{said(LINUX_MISS_LINES[linux.why])}</span>} marks={[{ label: `Stay on ${here}`, icon: <CloseIcon size={14} />, disabled: busy || answering, onPick: () => change("back") }]} control={button("Try again", () => change("own"))} />;
			case "not-here": return settled(mine, `On ${here}`, failure || said(linux.why), () => void back());
			default: return settled(mine, `On ${here}`);
		}
	};
	if (!linux) return null;
	return (
		<>
			{row()}
			{choosing && (linux.is === "offered" || linux.is === "cannot" || linux.is === "used") && <WhereWindow name={name} computer={computer} linux={linux} onMove={() => change(linux.is === "used" ? "back" : "own")} onClose={() => setChoosing(false)} />}
		</>
	);
}
