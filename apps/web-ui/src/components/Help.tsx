import { useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { HowItWorks } from "./how-it-works";
import { CloseIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { WhatsNewDialog, type WhatsNewSections } from "./whats-new-dialog";
import { GOOD_TO_KNOW, type HelpStep as Step, SHARED_FIRST_STEP } from "../help-copy";
import { t } from "../words";

interface Props {
	onClose: () => void;
}

type Role = "member" | "admin";

const CREATE_STEP: Step = { lead: "Create a room.", body: "One room per project or topic. Press + next to Rooms, give it a name and start talking: ask questions, share files, work things through." };
const REMEMBER_STEP: Step = { lead: "Remember what matters.", body: "When a conversation is worth keeping, press Remember. You see what the room will keep before anything is saved, unless you switched that preview off in Room settings, Memory. Forget closes a conversation without keeping it." };
const COME_BACK_STEP: Step = { lead: "Come back any time.", body: "A room rests fully saved. Press Resume to continue where you left off." };
const TIDY_STEP: Step = { lead: "Keep the memory tidy.", body: "When conversations pile up, press Maintain on the room's card. Memorize turns them into notes, and Review tidies the notes. Nothing changes without your approval, unless you let Memorize apply by itself in Room settings, Memory." };
/** The steps grouped by when a person takes them, numbered straight through. */
function stepGroups(role: Role): { title: string; steps: Step[] }[] {
	return [
		{ title: "Set up once", steps: [SHARED_FIRST_STEP[role], CREATE_STEP] },
		{ title: "Every conversation", steps: [REMEMBER_STEP, COME_BACK_STEP] },
		{ title: "Now and then", steps: [TIDY_STEP] },
	];
}

const FLOW = [
	{ name: t("Talk"), line: t("in a room") },
	{ name: t("Remember"), line: t("keeps what matters") },
	{ name: t("Memorize"), line: t("turns it into notes") },
	{ name: t("Review"), line: t("tidies the notes") },
];

/** A shared server's rooms are told what to remember, so its guide still has those steps. */
function SharedServerGuide({ role }: { role: Role }) {
	let stepNumber = 0;
	return (
		<>
			<p className="help-lede">Your rooms remember your work, and you decide what they keep.</p>
			<ol className="help-flow" aria-label="How a conversation becomes memory">
				{FLOW.map((stage) => (
					<li key={stage.name}><strong>{stage.name}</strong><span>{stage.line}</span></li>
				))}
			</ol>
			{stepGroups(role).map((group) => (
				<section key={group.title}>
					<h3>{group.title}</h3>
					<ol className="help-steps">
						{group.steps.map((step) => (
							<li key={step.lead}>
								<span className="help-step-number">{(stepNumber += 1)}</span>
								<p><strong>{step.lead}</strong> {step.body}</p>
							</li>
						))}
					</ol>
				</section>
			))}
			<h3>Good to know</h3>
			<ul className="help-tiles">
				{GOOD_TO_KNOW.map((note) => <li key={note}>{note}</li>)}
			</ul>
		</>
	);
}

/** The one user guide, behind How it works at the foot of Settings' list, and under More on a phone: guidance for a new user, not a manual. The first page takes a new person through the first steps. */
export function Help({ onClose }: Props) {
	const role = sharedServerRole(useRemoteClientContext());
	const bodyRef = useRef<HTMLDivElement>(null), newsRef = useRef<HTMLButtonElement>(null), cameBack = useRef(false);
	const [news, setNews] = useState<{ sections: WhatsNewSections | null } | null>(null);
	useEscapeKey(onClose, news === null);
	// The focus takes a screen reader into it, and the arrow keys scroll it. Back from What's new it is on its button again.
	useEffect(() => { if (!news) (cameBack.current ? newsRef : bodyRef).current?.focus(); }, [news]);
	if (news) return <WhatsNewDialog sections={news.sections} onClose={() => { cameBack.current = true; setNews(null); }} />;
	const openNews = () => void fetchJson<{ sections: WhatsNewSections | null }>("/api/whats-new?again").catch(() => ({ sections: null })).then(setNews);
	return (
		<div className="help-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="How exxperts works">
			<div className="help-modal" onClick={(e) => e.stopPropagation()}>
				<div className="help-head">
					<h2>How exxperts works</h2>
					{/* A shared server has no notes of its own yet (sharedServerReleases). */}
					{!role && <button type="button" ref={newsRef} className="rs-btn rs-btn-sm help-news" onClick={openNews}>What's new</button>}
					<button className="rs-btn rs-btn-icon" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
				</div>
				<div className="help-body" ref={bodyRef} tabIndex={-1}>
					{role ? <SharedServerGuide role={role} /> : <HowItWorks />}
				</div>
			</div>
		</div>
	);
}
