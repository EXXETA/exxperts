import { useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { SPEAKERS } from "../voice/speakers";
import { useEscapeKey } from "./use-escape-key";

const SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3];

/**
 * What is changed in the middle of a call, over its strip: the call goes on,
 * and the next sentence is already said the new way. Everything else about the
 * voice is in Settings. On a phone only the pauses: the voice is the computer's.
 */
export function CallSettings({ remote, moreTime, onMoreTime, onAll, onClose }: { remote: boolean; moreTime: boolean; onMoreTime(on: boolean): void; onAll?(): void; onClose(): void }) {
	const [now, setNow] = useState<{ speaker: number; speed: number } | null>(null);
	const [failed, setFailed] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	useEscapeKey(onClose);
	useEffect(() => {
		if (!remote) void fetchJson<{ settings: { speaker: number; speed: number } }>("/api/voice/settings").then(({ settings }) => setNow(settings), () => setFailed(true));
	}, [remote]);
	useEffect(() => {
		const pressed = (event: PointerEvent) => { if (event.target instanceof Element && !ref.current?.contains(event.target) && !event.target.closest(".call-settings-btn")) onClose(); };
		document.addEventListener("pointerdown", pressed, true);
		return () => document.removeEventListener("pointerdown", pressed, true);
	}, [onClose]);
	async function save(patch: { speaker?: number; speed?: number }): Promise<void> {
		const before = now;
		setNow((was) => was && { ...was, ...patch });
		setFailed(false);
		try { await fetchJson("/api/voice/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) }); }
		catch { setNow(before); setFailed(true); }
	}
	return (
		<div ref={ref} className="call-settings" role="group" aria-label="Voice in this call">
			{!remote && (
				<>
					<label><span>Voice</span>
						<select value={now?.speaker ?? ""} disabled={!now} onChange={(event) => void save({ speaker: Number(event.target.value) })}>{SPEAKERS.map((speaker) => <option key={speaker.id} value={speaker.id}>{speaker.name}</option>)}</select>
					</label>
					<label><span>Speed</span>
						<select value={now ? String(now.speed) : ""} disabled={!now} onChange={(event) => void save({ speed: Number(event.target.value) })}>{SPEEDS.map((speed) => <option key={speed} value={String(speed)}>{speed.toFixed(1)}×</option>)}</select>
					</label>
				</>
			)}
			<label><span>More time when I pause</span><input type="checkbox" role="switch" className="workspaces-tool-switch" checked={moreTime} onChange={(event) => onMoreTime(event.target.checked)} /></label>
			{failed && <p role="alert">That could not be saved.</p>}
			{onAll && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={onAll}>All voice settings</button>}
		</div>
	);
}
