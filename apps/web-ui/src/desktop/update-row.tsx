import { useEffect, useState } from "react";
import { requestUpdate, useUpdateNotice } from "../update-notice";
import { shell } from "./shell";

type Said = "" | "newest" | "looking" | "failed";
const WORDS: Record<Said, string> = {
	"": "exxperts looks for a new version by itself.",
	newest: "You have the newest version.",
	looking: "Looking…",
	failed: "Couldn't look just now. Check your internet connection.",
};

/** Settings, General, in the desktop app: whether there is a newer version, and the way to it. */
export function UpdateRow() {
	const { available } = useUpdateNotice();
	const [said, setSaid] = useState<Said>("");
	useEffect(() => { void shell()?.settings().then(({ newest }) => { if (newest) setSaid((now) => now || "newest"); }, () => {}); }, []);
	const look = () => {
		setSaid("looking");
		void shell()!.lookForUpdate().then((found) => setSaid(found === "error" ? "failed" : "newest"), () => setSaid("failed"));
	};
	return (
		<div className="settings-rows">
			<div className="settings-row update-row">
				<span className="settings-row-main">
					<span className="settings-row-label">Updates</span>
					<span className="settings-row-sub" role="status">{available ? `exxperts ${available} is here` : WORDS[said]}</span>
				</span>
				{available
					? <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" aria-label={`Update exxperts to ${available}`} onClick={requestUpdate}>Update</button>
					: <button type="button" className="rs-btn rs-btn-sm" aria-disabled={said === "looking" || undefined} onClick={() => { if (said !== "looking") look(); }}>Check now</button>}
			</div>
		</div>
	);
}
