import { useState } from "react";

/** Tailscale's own reasons (remote-tls.ts) that the person can do something about, in words for them. */
function notYet(reason: string | null): string {
	if (reason?.includes("MagicDNS")) return "Not yet: this computer has no name in Tailscale. Switch on MagicDNS there, then press “It's on” again.";
	if (reason?.includes("command-line tool")) return "exxperts can't ask Tailscale on this computer. Everything else on your phone works without it.";
	return "Not yet: Tailscale has no certificate for this computer. Press “Enable HTTPS” there, then “It's on” again.";
}

/**
 * The one thing on Phone access that needs a setting in Tailscale. A phone pairs and works without it, so it stands
 * after the code and is folded: a person who reads "certificate" before they see the code gives up on their phone.
 */
export function SecureAddressRow({ checking, refused, reason, paired, onCheck }: { checking: boolean; /** The last check found none. */ refused: boolean; reason: string | null; /** A phone keeps the address it was paired on. */ paired: boolean; onCheck: () => void }) {
	const [open, setOpen] = useState(false);
	return (
		<div className="settings-row remote-secure-row">
			<div className="settings-row-main">
				<span className="settings-row-label">Notifications and speaking on your phone</span>
				<span className="settings-row-sub">Optional. They need one setting in Tailscale. Everything else works without it.</span>
			</div>
			<button type="button" className="rs-btn rs-btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : "Set up"}</button>
			{open && (
				<div className="remote-secure-steps">
					<ol className="remote-pairing-steps">
						<li>Open <a href="https://login.tailscale.com/admin/dns" target="_blank" rel="noopener noreferrer">Tailscale's DNS page</a> and sign in. If MagicDNS is off there, switch it on.</li>
						<li>Under “HTTPS Certificates”, press “Enable HTTPS”. The names of your computers in Tailscale then stand in a public list; Tailscale asks you about that.</li>
						<li>Come back here and press “It's on”.</li>
						{paired && <li>Scan the code on this page once more with your phone, because its address changes. If exxperts is on its Home Screen, add it there again.</li>}
					</ol>
					<div className="remote-secure-check">
						{refused && !checking && <span className="settings-row-sub remote-hint-degraded" role="alert">{notYet(reason)}</span>}
						{checking && <span className="settings-row-sub" role="status">Asking Tailscale. The first time can take a minute or two.</span>}
						<button type="button" className="rs-btn rs-btn-sm" disabled={checking} onClick={onCheck}>{checking ? "Checking…" : "It's on"}</button>
					</div>
				</div>
			)}
		</div>
	);
}
