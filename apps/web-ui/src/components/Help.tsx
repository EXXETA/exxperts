import { useEffect, useRef } from "react";
import { sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { ClockIcon, CloseIcon, GearIcon, HomeIcon, MemoryIcon, RoomsIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { GOOD_TO_KNOW, type HelpStep as Step, SHARED_FIRST_STEP } from "../help-copy";

interface Props {
	onClose: () => void;
}

type Role = "member" | "admin";

const CREATE_STEP: Step = { lead: "Make a room.", body: "One room per project or topic. Press + next to Rooms, give it a name and start talking: ask questions, share files, work things through." };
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
	{ name: "Talk", line: "in a room" },
	{ name: "Remember", line: "keeps what matters" },
	{ name: "Memorize", line: "turns it into notes" },
	{ name: "Review", line: "tidies the notes" },
];

/** The desktop's guide: one line for each thing a person can do, with the sign it has in the app. */
const GUIDE = [
	{ icon: RoomsIcon, lead: "A room for each project or topic", body: "Talk, add files and work things through." },
	{ icon: MemoryIcon, lead: "It remembers", body: "The room makes notes of what matters. Open Memory at the top of the room to see, change or delete them." },
	{ icon: HomeIcon, lead: "Ask all your rooms at once", body: "On Home, the answer comes from what your rooms remember." },
	{ icon: ClockIcon, lead: "It works while you're away", body: "Plan something in Room settings, Scheduled, like a news summary every morning." },
	{ icon: GearIcon, lead: "Your choice of AI", body: "Sign in or add a key in Settings, AI models." },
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

/** The one user guide, behind Help › How it works in the gear menu (on a phone too): guidance for a new user, not a manual. Home itself takes a new person through the first steps. */
export function Help({ onClose }: Props) {
	useEscapeKey(onClose);
	const role = sharedServerRole(useRemoteClientContext());
	const bodyRef = useRef<HTMLDivElement>(null);
	// The focus takes a screen reader into it, and the arrow keys scroll it.
	useEffect(() => { bodyRef.current?.focus(); }, []);
	return (
		<div className="help-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="How exxperts works">
			<div className="help-modal" onClick={(e) => e.stopPropagation()}>
				<div className="help-head">
					<h2>How exxperts works</h2>
					<button className="rs-btn rs-btn-icon" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
				</div>
				<div className="help-body" ref={bodyRef} tabIndex={-1}>
					{role ? <SharedServerGuide role={role} /> : (
						<ul className="help-guide">
							{GUIDE.map(({ icon: Icon, lead, body }) => <li key={lead}><Icon size={18} /><p><strong>{lead}</strong>{body}</p></li>)}
						</ul>
					)}
				</div>
			</div>
		</div>
	);
}
