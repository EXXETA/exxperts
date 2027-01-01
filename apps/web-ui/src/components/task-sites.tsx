import { useEffect, useState } from "react";
import { namedSites } from "../../../web-server/src/web-names";
import { fetchScheduledSites } from "../persistent-room-schedules-api";
import type { SiteName } from "../types";
import { CheckIcon, PlusIcon } from "./icons";

const bare = (host: string) => host.replace(/^www\./, "");
const siteWords = ({ host, port }: SiteName) => (port === 443 || port === 80 ? bare(host) : `${bare(host)}:${port}`);

/** The sites a task may open: the ones its instructions name, and those the room opened before, each a press away. With none of either, one line says how to give it one, since a task can't ask while nobody is there. */
export function TaskSites({ roomId, prompt, chosen, onChange }: { roomId: string; prompt: string; chosen: readonly SiteName[]; onChange: (sites: SiteName[]) => void }) {
	const [read, setRead] = useState<{ roomId: string; sites: SiteName[] } | null>(null);
	useEffect(() => {
		if (!roomId) return;
		let live = true;
		fetchScheduledSites(roomId).then((sites) => { if (live) setRead({ roomId, sites }); }, () => {});
		return () => { live = false; };
	}, [roomId]);
	const named = [...new Set(namedSites(prompt).map(siteWords))];
	const before = (read?.roomId === roomId ? read.sites : []).filter((site) => !named.includes(siteWords(site)));
	if (named.length === 0 && before.length === 0) return prompt.trim() ? <p className="sched-hint">Name every website it needs. You may not be here to allow one later.</p> : null;
	const has = (site: SiteName) => chosen.some((one) => siteWords(one) === siteWords(site));
	return (
		<div className="sched-field" role="group" aria-label="Websites it may open">
			<span>Websites it may open</span>
			<div className="sched-sites">
				{named.map((name) => <span key={name} className="sched-site"><CheckIcon size={12} />{name}</span>)}
				{before.map((site) => (
					<button key={siteWords(site)} type="button" className="sched-site" aria-pressed={has(site)} onClick={() => onChange(has(site) ? chosen.filter((one) => siteWords(one) !== siteWords(site)) : [...chosen, site])}>
						{has(site) ? <CheckIcon size={12} /> : <PlusIcon size={12} />}{siteWords(site)}
					</button>
				))}
			</div>
			<p className="sched-hint">{before.length > 0 ? "Add the ones this task needs, as you may not be here to ask. They are from this room's chat." : "Your instructions name them. For any other site it needs your yes, and you may not be here to ask."}</p>
		</div>
	);
}
