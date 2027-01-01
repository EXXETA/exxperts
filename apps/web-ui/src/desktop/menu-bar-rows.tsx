import { useEffect, useRef, useState } from "react";
import { goodToHold, heldKeys, keysAsWritten, keysPressed, whyNot } from "./ask-keys";
import { shell, type ShellSettings } from "./shell";
import { t } from "../words";

/** One pair of keys that works in every program: off until the person turns it on, as it is taken from all the others. */
function KeysRow({ id, label, does, withThem, keys, lost = null, suggested, mac, set, after }: { id: string; label: string; /** What the keys do, and the same said with those they would be. */ does: string; withThem: string; keys: string | null; /** The ones chosen before, where another program has them now. */ lost?: string | null | undefined; suggested: string; mac: boolean; set: (keys: string | true | null) => Promise<boolean>; after: () => Promise<string | null> }) {
	const [choosing, setChoosing] = useState(false);
	const [held, setHeld] = useState("");
	// What the last press led to: why it can't be the keys, or that others were taken in place of the suggested ones.
	const [says, setSays] = useState<string | null>(null);
	const button = useRef<HTMLButtonElement>(null);
	const written = (some: string) => keysAsWritten(some, mac);
	/** Takes the pressed keys, true for the first that are free, or none. Where that fails the person can press others at once. */
	const take = async (next: string | true | null) => {
		setSays(null);
		try {
			const took = await set(next), has = await after();
			if (!took) setSays(t("{keys} is taken. Choose other keys.", { keys: written(next === true ? suggested : next!) }));
			else if (next === true && has && has !== suggested) setSays(t("Another program has {taken}. {keys} is free and works now.", { taken: written(suggested), keys: written(has) }));
			setChoosing(!took);
		} catch {
			setSays(t("That didn't work. Try again."));
			setChoosing(false);
		}
	};
	const taking = useRef(take);
	taking.current = take;
	useEffect(() => {
		if (!choosing) return;
		button.current?.focus();
		let holding = "";
		const hold = (event: KeyboardEvent) => { holding = heldKeys(event); setHeld(holding); };
		// Keys that another program has never get here: only the held ones do.
		const nothingCame = () => { if (holding.includes("+")) setSays(t("Nothing came with {keys}. If you pressed one more key, another program has it: try a different one.", { keys: keysAsWritten(holding, mac) })); };
		// Before every other listener: Alt let go opens no menu, and Esc closes nothing but this.
		const down = (event: KeyboardEvent) => {
			if (event.key === "Tab") return setChoosing(false);
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event.repeat || event.isComposing) return;
			if (event.key === "Escape") { setSays(null); return setChoosing(false); }
			if (/^(?:Control|Shift|Alt|AltGraph|Meta|OS|CapsLock|Fn|FnLock)$/.test(event.key)) return hold(event);
			const pressed = keysPressed(event, mac);
			holding = "";
			if (pressed) void taking.current(pressed);
			else setSays(whyNot(event, mac));
		};
		const up = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopImmediatePropagation();
			setHeld(heldKeys(event));
			if (heldKeys(event)) return;
			nothingCame();
			holding = "";
		};
		const away = () => { nothingCame(); holding = ""; setHeld(""); };
		window.addEventListener("keydown", down, true);
		window.addEventListener("keyup", up, true);
		window.addEventListener("blur", away);
		return () => {
			setHeld("");
			window.removeEventListener("keydown", down, true);
			window.removeEventListener("keyup", up, true);
			window.removeEventListener("blur", away);
		};
	}, [choosing, mac]);
	return (
		<div className="settings-row">
			<label className="settings-row-main" htmlFor={id}>
				<span className="settings-row-label">{label}</span>
				<span className="settings-row-sub" role={says ? "alert" : undefined}>{says ?? (choosing ? t("Hold {hold} and press a letter, a number or Space", { hold: goodToHold(mac) }) : keys ? does : lost ? t("{keys} is taken. Choose other keys.", { keys: written(lost) }) : withThem)}</span>
			</label>
			{(keys || choosing || lost) && <button ref={button} type="button" className="rs-btn rs-btn-sm" aria-label={keys ? t("Change the keys, now {keys}", { keys: written(keys) }) : t("Change the keys")} onClick={() => { setSays(null); setChoosing(!choosing); }} onBlur={(event) => { if (document.activeElement !== event.currentTarget) setChoosing(false); /* else only the window lost the keys */ }}>{choosing ? held ? `${written(held)} …` : t("Press the keys…") : keys ? written(keys) : t("Change the keys")}</button>}
			<input id={id} className="workspaces-tool-switch" type="checkbox" role="switch" aria-label={label} checked={keys !== null} onChange={(event) => void take(event.target.checked ? true : null)} />
		</div>
	);
}

/**
 * Settings, General, in the desktop app: whether it opens with the computer, and the keys that ask a room from anywhere
 * and that point at something on the screen.
 */
export function MenuBarRows() {
	const [now, setNow] = useState<ShellSettings | null>(null);
	useEffect(() => { void shell()?.settings().then(setNow, () => { /* a page beside the app's own window: these rows are not for it */ }); }, []);
	if (!now) return null;
	const after = async () => { const then = await shell()!.settings(); setNow(then); return then; };
	return (
		<div className="settings-rows">
			{now.login !== null && (
				<label className="settings-row">
					<span className="settings-row-main"><span className="settings-row-label">{now.windows ? "Start with Windows" : "Open at login"}</span></span>
					<input className="workspaces-tool-switch" type="checkbox" role="switch" aria-label={now.windows ? "Start with Windows" : "Open at login"} checked={now.login} onChange={(event) => void shell()!.setLogin(event.target.checked).then(setNow)} />
				</label>
			)}
			{now.keysEverywhere && <KeysRow id="ask-from-anywhere" label={t("Ask a room from any program")} does={t("Opens a small window for a question")} withThem={t("{keys} opens a small window for a question", { keys: keysAsWritten(now.suggestedKeys, now.mac) })} keys={now.askKeys} lost={now.lostAskKeys} suggested={now.suggestedKeys} mac={now.mac} set={shell()!.setAskKeys} after={async () => (await after()).askKeys} />}
			{now.keysEverywhere && now.pointKeys !== undefined && <KeysRow id="point-from-anywhere" label={t("From my screen, in any program")} does={t("Lets you point at anything on the screen")} withThem={t("{keys} lets you point at anything on the screen", { keys: keysAsWritten(now.suggestedPointKeys!, now.mac) })} keys={now.pointKeys} lost={now.lostPointKeys} suggested={now.suggestedPointKeys!} mac={now.mac} set={shell()!.setPointKeys!} after={async () => (await after()).pointKeys ?? null} />}
			{now.deskDoor !== undefined && (
				<label className="settings-row">
					<span className="settings-row-main"><span className="settings-row-label">{t("Keep a door on the screen")}</span><span className="settings-row-sub">{t("Press it to ask about your screen")}</span></span>
					<input className="workspaces-tool-switch" type="checkbox" role="switch" aria-label={t("Keep a door on the screen")} checked={now.deskDoor} onChange={(event) => void shell()!.setDeskDoor(event.target.checked).then(setNow)} />
				</label>
			)}
		</div>
	);
}
