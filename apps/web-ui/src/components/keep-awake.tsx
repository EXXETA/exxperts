import { useKeptState } from "./kept-state";
import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "../api";
import { NOT_SAVED } from "../memory-import-words";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { pollWhileShown } from "../visible-poll";
import { Choices } from "./choices";
import { said, t } from "../words";

type KeepAwake = {
	whileWorking: boolean;
	onBattery: boolean;
	/** What the computer does now: `battery` when a room works and it may go to sleep all the same, `cannot` when this system has no way to stay awake. */
	now: "resting" | "awake" | "battery" | "cannot";
};
type Choice = Partial<Pick<KeepAwake, "whileWorking" | "onBattery">>;

const READ_EVERY_MS = 10_000;

function useKeepAwake(): { view: KeepAwake | null; saving: Choice | null; failed: boolean; choose: (what: Choice) => void } {
	const { sharedServer } = useRemoteClientContext();
	const [view, setView] = useKeptState<KeepAwake | null>("keep-awake", null);
	const [saving, setSaving] = useState<Choice | null>(null);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (sharedServer) return;
		let here = true;
		const stop = pollWhileShown(() => void fetchJson<KeepAwake>("/api/keep-awake").then((read) => { if (here) setView(read); }, () => {}), READ_EVERY_MS);
		return () => { here = false; stop(); };
	}, [sharedServer]);
	const choose = useCallback((what: Choice) => {
		setSaving(what);
		setFailed(false);
		// The choice moves under the finger, and back when it can't be saved.
		let before: KeepAwake | null = null;
		setView((shown) => { before = shown; return shown && { ...shown, ...what }; });
		void fetchJson<KeepAwake>("/api/keep-awake", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(what) })
			.then(setView, () => {
				setView(before);
				setFailed(true);
			}).finally(() => setSaving(null));
	}, []);
	return { view, saving, failed, choose };
}

/** Under what works now: whether the computer stays awake for it, and the one press that helps where it may not. `brief` keeps to the one that asks something of the person: that it runs on battery. */
export function AwakeLine({ brief = false }: { brief?: boolean }) {
	const context = useRemoteClientContext();
	const { view, saving, failed, choose } = useKeepAwake();
	if (!view || view.now === "resting" || (brief && view.now !== "battery")) return null;
	if (view.now === "awake") return <p className="awake-line">{context.remote ? t("Your computer stays awake until it's done. On a laptop, leave the lid open.") : t("This computer stays awake until it's done. On a laptop, leave the lid open.")}</p>;
	const mayPress = view.now === "battery" && showsComputerOnlyControls(context);
	return (
		<p className="awake-line">
			<span>{view.now === "battery"
				? context.remote ? t("Your computer runs on battery, so it may go to sleep. What works now then goes on when it wakes.") : t("This computer runs on battery, so it may go to sleep. What works now then goes on when it wakes.")
				: context.remote ? t("Your computer may go to sleep by itself. What works now then goes on when it wakes.") : t("This computer may go to sleep by itself. What works now then goes on when it wakes.")}</span>
			{mayPress && <button type="button" className="rs-btn rs-btn-sm" disabled={saving !== null} onClick={() => choose({ onBattery: true })}>{t("Stay awake on battery")}</button>}
			{failed && <span role="alert">{said(NOT_SAVED)}</span>}
		</p>
	);
}

const LEVELS: ReadonlyArray<{ label: string; whileWorking: boolean; onBattery: boolean }> = [
	{ label: t("Never"), whileWorking: false, onBattery: false },
	{ label: t("Plugged in"), whileWorking: true, onBattery: false },
	{ label: t("Always"), whileWorking: true, onBattery: true },
];

/** Settings, General: when this computer stays awake for its rooms. */
export function KeepAwakeRows() {
	const context = useRemoteClientContext();
	const { view, failed, choose } = useKeepAwake();
	if (!view) return null;
	const now = LEVELS.find(({ whileWorking, onBattery }) => whileWorking === view.whileWorking && (!whileWorking || onBattery === view.onBattery))!;
	const words = (
		<span className="settings-row-main">
			<span className="settings-row-label">Stay awake while a room works</span>
			<span className="settings-row-sub">{failed ? NOT_SAVED : showsComputerOnlyControls(context) ? "Closing the lid still puts it to sleep." : `${now.whileWorking && !now.onBattery ? "While it is plugged in" : now.label}. You choose this at the computer.`}</span>
		</span>
	);
	if (!showsComputerOnlyControls(context)) return <div className="settings-row">{words}</div>;
	return (
		<div className="settings-row">
			{words}
			<Choices className="settings-segments" role="group" aria-label={t("Stay awake while a room works")}>
				{LEVELS.map((level) => <button key={level.label} type="button" className={`settings-segment${level === now ? " active" : ""}`} aria-pressed={level === now} onClick={() => choose({ whileWorking: level.whileWorking, onBattery: level.onBattery })}>{level.label}</button>)}
			</Choices>
		</div>
	);
}
