import { EXXPERTS_AT_MICROSOFT } from "../../../web-server/src/everyday-apps/microsoft-tools.mjs";
import type { EverydayApp } from "./connect-store";

/**
 * Whether the page speaks of connecting a Microsoft account: not before exxperts is registered there
 * (apps/web-server/src/everyday-apps/microsoft-offered.ts). Until then `localStorage.setItem("exxperts.microsoft", "try")`
 * and a reload show it, with a server that has an app at Microsoft in EXXPERTS_MICROSOFT_APP.
 */
export function microsoftOffered(): boolean {
	if (EXXPERTS_AT_MICROSOFT) return true;
	try {
		return localStorage.getItem("exxperts.microsoft") === "try";
	} catch {
		return false;
	}
}

/** Whether an everyday app can be connected here. One that is connected already keeps its page and its rooms. */
export const canBeConnected = (app: EverydayApp): boolean => app !== "microsoft" || microsoftOffered();
