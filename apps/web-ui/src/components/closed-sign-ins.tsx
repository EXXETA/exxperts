import { useState } from "react";
import { allClosedLine } from "../../../web-server/src/saved-sign-ins/closed-words";
import { fetchJson } from "../api";
import type { PersistentAgentAiProfileSelectionStatus } from "../types";
import { said } from "../words";

/** Asks the computer's key store once more. Where it stays closed, it fails with why, in the person's words. */
export const openSavedSignIns = (inSettings = false): Promise<unknown> => fetchJson("/api/auth/open-saved", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inSettings }) });

/** Whether every AI that is set up has a saved key or sign-in that can't be opened now, so no room can answer. */
export function everyAiClosed(status: PersistentAgentAiProfileSelectionStatus | null): boolean {
	const setUp = (status?.profiles ?? []).filter((profile) => profile.ready);
	return setUp.length > 0 && setUp.every((profile) => profile.provider.closed);
}

/** That, on All rooms. `away`: on a phone, where only its line helps, as the key store is the computer's. */
export function ClosedSignInsNotice({ away, onOpened, onSettings }: { away: boolean; onOpened: () => void; onSettings: () => void }) {
	const [trying, setTrying] = useState(false), [why, setWhy] = useState<string | null>(null);
	async function tryAgain() {
		setTrying(true);
		try {
			await openSavedSignIns();
			onOpened();
		} catch (error) {
			setWhy((error as Error).message);
		} finally {
			setTrying(false);
		}
	}
	return (
		<div className="home-resume-status is-needed" role="status">
			<span>{why ?? said(allClosedLine(away))}</span>
			{!away && <button type="button" className="rs-btn" disabled={trying} onClick={() => void tryAgain()}>{trying ? "Trying…" : "Try again"}</button>}
			{!away && <button type="button" className="rs-btn" onClick={onSettings}>See AI models</button>}
		</div>
	);
}
