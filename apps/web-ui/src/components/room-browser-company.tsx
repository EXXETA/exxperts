// Pages in the person's own network, such as a company's intranet: the question before the first one opens in a room, and
// the list of those it may open, among the sites behind the ⋯.

import { useEffect, useRef } from "react";
import type { ChangeKept } from "./room-browser-kept";

/** An address the person wrote that only their own network has. `guessed`: they wrote no https before it. */
export interface CompanyOffer { host: string; address: string; moved: boolean; guessed: boolean }

export function CompanyQuestion({ offer, busy, onOpen, onDrop }: { offer: CompanyOffer; busy: boolean; onOpen: () => void; onDrop: () => void }) {
	const card = useRef<HTMLElement>(null);
	// Read out as it comes, with neither button under an Enter that was meant for the address.
	useEffect(() => card.current?.focus({ preventScroll: true }), [offer]);
	return (
		<section ref={card} tabIndex={-1} className="browser-company" role="group" aria-labelledby="browser-company-asks" aria-describedby="browser-company-says" onKeyDown={(event) => { if (event.key !== "Escape") return; event.stopPropagation(); onDrop(); }}>
			<h2 id="browser-company-asks">Open {offer.host} in this room?</h2>
			<div id="browser-company-says">
				<p>{offer.moved ? "You allowed this address before, but it now leads to another network." : "This address is only in your own network."} The room can read and use it while you write to it at this computer. The rest of your network stays closed.</p>
				<p>What the room reads there goes to the AI it works with.</p>
			</div>
			<div className="browser-card-actions">
				<button type="button" className="rs-btn rs-btn-sm" onClick={onDrop}>Not now</button>
				<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={onOpen}>Open it in this room</button>
			</div>
		</section>
	);
}

export const shownPlace = ({ host, port }: { host: string; port: number }): string => (port === 443 ? host : `${host}:${port}`);

export function CompanyAddresses({ addresses, mayChange, change }: { addresses: ReadonlyArray<{ host: string; port: number }>; /** At the computer only. */ mayChange: boolean; change: ChangeKept }) {
	return (
		<>
			<h3 className="browser-heading">In your own network</h3>
			<p className="browser-note">{addresses.length > 0 ? "This room may open these while you write to it at the computer. Remove one and all of these pages close here, with their sign-ins: sign in again on those that stay." : "None. To allow a page only your company's network has, such as its intranet, write its address above the page."}</p>
			{addresses.length > 0 && <ul className="browser-list">{addresses.map((each) => <li key={shownPlace(each)}><div><b>{shownPlace(each)}</b></div>{mayChange && <button type="button" className="rs-btn rs-btn-sm" aria-label={`Remove ${shownPlace(each)}`} onClick={() => void change<"companyAddresses">("DELETE", `company/${encodeURIComponent(`${each.host}:${each.port}`)}`)}>Remove</button>}</li>)}</ul>}
		</>
	);
}
