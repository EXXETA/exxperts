// The one button that opens and closes the panel beside a room's chat. With the panel closed it stands in the room's bar,
// with it open in the panel's head, at the same spot, so it never moves.

import type { ButtonHTMLAttributes } from "react";
import { PanelIcon } from "../sidebar-collapse";
import { said, t } from "../words";

export function SideButton({ open, working, ...rest }: { open: boolean; /** What the room does in it now, in words. */ working?: string | undefined } & ButtonHTMLAttributes<HTMLButtonElement>) {
	const name = open ? t("Hide panel") : t("Show panel");
	return (
		<button type="button" className="side-button" aria-label={name} aria-expanded={open} aria-description={working} title={working ?? name} {...rest}>
			<span className="panel-right"><PanelIcon /></span>
			{working && <i className="panel-tab-runs" aria-hidden="true" />}
		</button>
	);
}

export const closeWords = (name: string): string => ({ Files: t("Close files"), Memory: t("Close memory"), Browser: t("Close browser"), Notes: t("Close notes") } as Record<string, string>)[name] ?? t("Close {name}", { name: said(name) });
