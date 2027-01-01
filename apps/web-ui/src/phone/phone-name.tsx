import { useState } from "react";
import { PencilIcon } from "../components/icons";
import { renameRemoteDevice, type RemoteDeviceRow } from "../remote-access-api";

/** A paired phone's name in the computer's list, which the person may change: browsers name every iPhone alike. */
export function PhoneName({ device, onRenamed }: { device: RemoteDeviceRow; onRenamed: (devices: RemoteDeviceRow[]) => void }) {
	const [draft, setDraft] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	async function save() {
		const name = draft?.trim() ?? "";
		if (busy) return;
		if (!name || name === device.name) return setDraft(null);
		setBusy(true);
		setFailed(false);
		try {
			onRenamed(await renameRemoteDevice(device.id, name));
			setDraft(null);
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	if (draft === null) return (
		<span className="settings-row-label phone-name">
			<span>{device.name}</span>
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={`Rename ${device.name}`} title="Rename" onClick={() => { setFailed(false); setDraft(device.name); }}><PencilIcon size={14} /></button>
		</span>
	);
	return (
		<span className="settings-row-label phone-name">
			<input
				autoFocus
				type="text"
				className="phone-name-input"
				aria-label="Name of this phone"
				aria-invalid={failed || undefined}
				title={failed ? "That wasn't saved. Press Enter to try again." : undefined}
				maxLength={60}
				value={draft}
				readOnly={busy}
				onFocus={(event) => event.currentTarget.select()}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={() => void save()}
				onKeyDown={(event) => {
					if (event.key === "Enter") void save();
					if (event.key !== "Escape") return;
					// The window it stands in closes on Escape too.
					event.nativeEvent.stopImmediatePropagation();
					setDraft(null);
				}}
			/>
			{failed && <span className="phone-name-failed" role="alert">Not saved</span>}
		</span>
	);
}
