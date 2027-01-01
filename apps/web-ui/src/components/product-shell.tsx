import { readSettingsAhead } from "../settings-ahead";
import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { apiFetch, holdSignInRedirect } from "../api";
import { useRemoteAccessStatus } from "../remote-access-api";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { requestUpdate, useUpdateNotice } from "../update-notice";
import { GearIcon } from "./icons";
import { forgetKeptState } from "./kept-state";
import { clearBegunRoom } from "./create-room-panel";
import { clearMemoryDrafts } from "../memory-drafts-store";
import { t } from "../words";

export type ThemeMode = "dark" | "light";
/** What the user picked for the theme; "system" resolves to a ThemeMode via prefers-color-scheme. */
export type AppearancePreference = ThemeMode | "system";

/** The theme's three choices and their words, in the phone app's More (as icons) and in Settings, General. */
export const THEME_CHOICES: { id: AppearancePreference; label: string }[] = [
	{ id: "system", label: t("System") },
	{ id: "light", label: t("Light") },
	{ id: "dark", label: t("Dark") },
];

/** Settings, the last line at the foot of the one sidebar (rooms-sidebar.tsx). A newer version puts "Update" at its end; where the line is only its icon, a dot. */
export function SettingsLine({ folded, keys, on, onOpen }: { folded: boolean; keys?: string; /** The page shown was opened from here: Usage. */ on?: boolean; onOpen: () => void }) {
	// Desktop only: in a browser tab nothing offers an update.
	const { available, putOff } = useUpdateNotice();
	const offered = available !== null && !putOff;
	const name = offered && folded ? "Settings, update available" : "Settings";
	return (
		<div className="sidebar-config">
			<button
				type="button"
				className="side-line sidebar-config-gear"
				aria-current={on ? "true" : undefined}
				aria-label={folded ? name : undefined}
				title={keys ? `${name}: ${keys}` : folded ? name : undefined}
				// What the window shows is on its way before the press.
				onPointerEnter={() => void readSettingsAhead()}
				onFocus={() => void readSettingsAhead()}
				onClick={onOpen}
			>
				<span className="side-icon"><GearIcon size={16} /></span>
				<span className="side-words">Settings</span>
				{offered && <span className="sidebar-config-dot" aria-hidden="true" />}
			</button>
			{offered && !folded && <button type="button" className="sidebar-update" aria-label={`Update exxperts to ${available}`} title={`exxperts ${available} is here`} onClick={requestUpdate}>Update</button>}
		</div>
	);
}

/**
 * The standing "remote is on" signal, anchored at the app's bottom left on
 * its own line above the foot's row: as long as the tunnel listener is meant
 * to be up, the fact is one glance away without crowding it. "VPN off"
 * = remote stays enabled but the tunnel address is gone — a deliberate state,
 * so it renders calm grey, not amber. Renders nothing on remote devices, on a
 * shared server and while remote access is off.
 */
export function RemoteOnPill({ onSettings }: { onSettings: (section?: "remote") => void }) {
	const clientContext = useRemoteClientContext();
	const remoteStatus = useRemoteAccessStatus();
	const showRemote = showsComputerOnlyControls(clientContext);
	const remoteOn = showRemote && remoteStatus?.enabled === true;
	const remotePaused = showRemote && !remoteStatus?.enabled && remoteStatus?.stateFile === "valid";
	if (!remoteOn && !remotePaused) return null;
	return (
		<button
			className={`remote-on-pill${remotePaused ? " paused" : ""}`}
			type="button"
			title={remotePaused ? "Remote stays available again when your VPN is back on" : "Phone access is on; paired devices can reach this app"}
			onClick={() => onSettings("remote")}
		>
			<span className="remote-on-dot" aria-hidden="true" />
			{remotePaused ? "VPN off" : "Phone access on"}
		</button>
	);
}

/**
 * Who is signed in, on a shared server only. The name is text (isolated for
 * right-to-left names), never markup; "Sign out" is offered only when the
 * server gave its link.
 */
export function SignedInAs() {
	const { sharedServer, person, signOut } = useRemoteClientContext();
	if (!sharedServer || !person || (person.name === "" && !signOut)) return null;
	return (
		<div className="signed-in-as">
			{person.name !== "" && (
				<span className="signed-in-as-line">
					Signed in as <bdi className="signed-in-as-name">{person.name}</bdi>
					{person.admin && <span className="signed-in-as-tag">Admin</span>}
				</span>
			)}
			{signOut && <SignOutEverywhere signOut={signOut} />}
		</div>
	);
}

/** How long the sign-out may take before the page says it did not come. */
export const SIGN_OUT_WAIT_MS = 10_000;

// The server's own sign-out: it ends every session of the person that signed in before it.
const SIGN_OUT_ROUTE = "/api/session/sign-out";

// "failed" and "retrying" show the failure line and its two choices; "retrying" while Try again's request is out.
type SignOutState = "ready" | "sending" | "failed" | "retrying";

// The page's one sign-out, read by every footer that shows Sign out (All rooms', a room's, Memory's), so moving between
// screens keeps where it stands, and by the signed-out banner. A reload starts it afresh, as it does the page.
let signOutState: SignOutState = "ready";
const signOutListeners = new Set<() => void>();

function setSignOutState(next: SignOutState): void {
	signOutState = next;
	for (const listener of signOutListeners) listener();
}

function useSignOutState(): SignOutState {
	return useSyncExternalStore(
		(listener) => { signOutListeners.add(listener); return () => { signOutListeners.delete(listener); }; },
		() => signOutState,
	);
}

/** Whether the page's own Sign out was pressed: from then on the footer's line says where things stand. */
export function useOwnSignOutPressed(): boolean {
	return useSignOutState() !== "ready";
}

function sendSignOut(signOut: string, sending: "sending" | "retrying"): void {
	// From here on only this sign-out moves the page, whatever else answers 401 meanwhile.
	holdSignInRedirect();
	forgetKeptState();
	// Drawn before the request goes, so a second press finds the button already disabled.
	flushSync(() => setSignOutState(sending));
	void signOutConfirmed().then((confirmed) => {
		if (confirmed) leaveSignedOut(signOut);
		else setSignOutState("failed");
	});
}

// Confirmed by the route's own success, { ok: true }: the record written and the open connections closed; or by the
// edge's 401 session_signed_out, which a stored record already ending this session answers (an earlier try whose
// answer was lost), so every session from before it is ended too. Any other status, no answer, or none within
// SIGN_OUT_WAIT_MS is not.
async function signOutConfirmed(): Promise<boolean> {
	try {
		const res = await apiFetch(SIGN_OUT_ROUTE, { method: "POST", signal: AbortSignal.timeout(SIGN_OUT_WAIT_MS) });
		const body: unknown = await res.json().catch(() => null);
		const fields = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
		return (res.ok && fields.ok === true) || (res.status === 401 && fields.code === "session_signed_out");
	} catch {
		return false;
	}
}

// Signed out, the page keeps none of the person's words not yet saved, then follows the server's link.
function leaveSignedOut(signOut: string): void {
	clearMemoryDrafts();
	clearBegunRoom();
	location.assign(signOut);
}

// Sign out first ends the person's sessions on the server, then follows the server's link, which ends this
// browser's. Nothing is followed while the answer is out, or when it fails: the person chooses.
function SignOutEverywhere({ signOut }: { signOut: string }) {
	const state = useSignOutState();
	const scopeId = useId();
	const tryAgainRef = useRef<HTMLButtonElement>(null);
	// The pressed button is gone or disabled, so focus comes to Try again unless the person has moved it elsewhere.
	useEffect(() => {
		if (state === "failed" && (document.activeElement === null || document.activeElement === document.body)) tryAgainRef.current?.focus();
	}, [state]);
	if (state === "ready" || state === "sending") {
		return (
			<span className="signed-in-as-out-row">
				<button type="button" className="signed-in-as-out" disabled={state === "sending"} aria-describedby={scopeId} onClick={() => sendSignOut(signOut, "sending")}>Sign out</button>
				<span id={scopeId} className="signed-in-as-scope">This signs you out on every device.</span>
			</span>
		);
	}
	return (
		<span className="signed-in-as-out-failed" role="alert">
			<span className="signed-in-as-scope">Your other devices may still be signed in.</span>
			<span className="signed-in-as-out-row">
				<button type="button" className="signed-in-as-out" ref={tryAgainRef} disabled={state === "retrying"} onClick={() => sendSignOut(signOut, "retrying")}>Try again</button>
				<button type="button" className="signed-in-as-out" onClick={() => leaveSignedOut(signOut)}>Sign out of this browser only</button>
			</span>
		</span>
	);
}
