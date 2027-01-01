// Room settings, Memory: whether this room notes health, religion, politics and the like without being asked
// (web-server/src/sensitive-notes.ts). Off in every room until the person turns it on.

import { useEffect, useState } from "react";
import { fetchJson } from "../api";

const LABEL = "Note sensitive topics without being asked";

export function SensitiveNotesRow({ roomId, readOnly }: { roomId: string; readOnly: boolean }) {
	const [on, setOn] = useState<boolean | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const url = `/api/persistent-agents/${encodeURIComponent(roomId)}/memory/sensitive-topics`;
	useEffect(() => {
		let live = true;
		setOn(null);
		setError(null);
		void fetchJson<{ on: boolean }>(url).then((found) => { if (live) setOn(found.on); }).catch(() => {});
		return () => { live = false; };
	}, [url]);
	if (on === null) return null;
	const save = async (next: boolean) => {
		setSaving(true);
		setError(null);
		try {
			setOn((await fetchJson<{ on: boolean }>(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: next }) })).on);
		} catch (cause) {
			setError((cause as Error).message);
		} finally {
			setSaving(false);
		}
	};
	return (
		<label className="settings-row">
			<div className="settings-row-main">
				<span className="settings-row-label">{LABEL}</span>
				<span className="settings-row-sub">Health, religion, politics, sexuality, origin and criminal records. When this is off, the room notes them only when you ask it to.</span>
				{error && <span className="settings-row-sub" role="alert">{error}</span>}
			</div>
			<input className="workspaces-tool-switch" type="checkbox" role="switch" aria-label={LABEL} checked={on} disabled={readOnly || saving} onChange={(event) => void save(event.target.checked)} />
		</label>
	);
}
