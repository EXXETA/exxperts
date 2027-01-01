import type { ReactNode } from "react";

/** A settings page with nothing on it yet: what the thing is good for, and the first step, where its list would begin. */
export function SettingsEmpty({ line, children }: { line: ReactNode; children?: ReactNode }) {
	return (
		<div className="settings-nothing">
			<p>{line}</p>
			{children}
		</div>
	);
}
