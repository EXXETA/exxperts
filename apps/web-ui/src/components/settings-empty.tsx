import type { ReactNode } from "react";

/** A settings page with nothing on it yet: what the thing is good for, and the first step. */
export function SettingsEmpty({ icon, line, children }: { icon: ReactNode; line: ReactNode; children?: ReactNode }) {
	return (
		<div className="settings-nothing">
			<span className="settings-nothing-icon" aria-hidden="true">{icon}</span>
			<p>{line}</p>
			{children}
		</div>
	);
}
