import { useEffect, useState } from "react";
import { refreshRemoteClientContext, useRemoteClientContext } from "../remote-client-context";
import { addToHomeScreen, useHomeScreenWay } from "./home-screen";
import { PhoneNoticesRow } from "./notifications";

/** The Phone access page as a paired phone shows it: what this phone may do and has, and what is changed at the computer. */
export function ThisPhone() {
	const { capability, deviceName } = useRemoteClientContext();
	// A new name given at the computer ends no connection, so nothing told this page.
	useEffect(() => { void refreshRemoteClientContext(); }, []);
	const way = useHomeScreenWay();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	async function add() {
		setBusy(true);
		setFailed(!(await addToHomeScreen()));
		setBusy(false);
	}
	return (
		<section className="ai-setup-section this-phone" aria-label="This phone">
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">{capability === "full" ? "Full access" : "Viewing only"}</span>
						<span className="settings-row-sub">{capability === "full" ? "This phone can chat, give rooms work and answer what they ask" : "This phone can read your rooms. It can't write to them, answer their questions or open files"}</span>
					</div>
				</div>
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">Home Screen</span>
						<span className="settings-row-sub">{way === "added" ? "exxperts is on it" : way === "menu" ? "Choose “Add to Home screen” in your browser's menu" : "Open exxperts like any other app"}</span>
						{failed && <span className="settings-row-sub remote-hint-degraded" role="alert">Your computer didn't answer. Try again.</span>}
					</div>
					{(way === "guide" || way === "ask") && <button type="button" className="rs-btn" disabled={busy} onClick={() => void add()}>Add</button>}
				</div>
				<PhoneNoticesRow />
			</div>
			<p className="this-phone-note">What this phone may do, which rooms it shows and removing it are set at your computer, in Settings, Phone access.{deviceName ? ` There it is called “${deviceName}”.` : ""}</p>
		</section>
	);
}
