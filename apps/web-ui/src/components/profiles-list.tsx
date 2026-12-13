import { useEffect, useRef, useState } from "react";
import { AiProfileRowMenu } from "./ai-profile-switcher";
import { confirmDialog } from "./confirm-dialog";
import { PlusIcon } from "./icons";
import { PaneHeader } from "./pane-header";
import { useEscapeKey } from "./use-escape-key";

type Home = { dir: string; canMove: boolean; reason?: string };
type Plan = { dir: string; mode: "migrate" | "adopt"; moving: string[] };

/** A profile with no name of its own: the one exxperts starts with. */
const STANDARD = "Standard profile";
const lastPart = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;

function Initial({ name, on }: { name: string; on?: boolean }) {
	return <span className={`profile-initial${on ? " is-on" : ""}`} aria-hidden="true">{[...name.trim()][0]?.toLocaleUpperCase() ?? ""}</span>;
}

/** Settings, Profiles: who is in use, the others to switch to, and a line for a new one once it is asked for. */
export function ProfilesList({ active, profiles, home, busy, problem, onSwitch, onDelete, draft, onDraft, creating, createProblem, onCreate, move }: {
	active: string | null;
	profiles: ReadonlyArray<{ name: string }>;
	home?: Home;
	busy: boolean;
	problem: string | null;
	onSwitch: (name: string | null) => void;
	onDelete: (name: string) => void;
	draft: string;
	onDraft: (name: string) => void;
	creating: boolean;
	createProblem: string | null;
	/** Whether it was made. */
	onCreate: () => Promise<boolean>;
	move: { plan: Plan | null; busy: boolean; problem: string | null; typing: boolean; typed: string; onTyped: (dir: string) => void; onCheck: () => void; onPick: () => void; onApply: () => void; onDrop: () => void };
}) {
	const [adding, setAdding] = useState(false);
	const [menu, setMenu] = useState<string | null>(null);
	const anchor = useRef<HTMLElement | null>(null);
	const asked = useRef<Plan | null>(null);
	useEscapeKey(() => setMenu(null), menu !== null);
	const stop = () => { setAdding(false); onDraft(""); };
	useEscapeKey(stop, adding && menu === null);
	const { plan } = move;
	useEffect(() => {
		if (!plan || asked.current === plan) return;
		asked.current = plan;
		void confirmDialog({
			title: plan.mode === "migrate" ? "Move your data folder?" : "Use the data in this folder?",
			body: plan.mode === "migrate"
				? `${plan.moving.length > 0 ? `${plan.moving.join(", ")} move to “${plan.dir}”.` : `“${plan.dir}” becomes the new data folder.`} Nothing is deleted, nothing changes inside your profiles.`
				: `“${plan.dir}” already holds exxperts data. What you see right now stays behind, unchanged, at “${home?.dir}”: nothing is moved or merged.`,
			confirmLabel: plan.mode === "migrate" ? "Move and reload" : "Use it and reload",
			cancelLabel: "Cancel",
		}).then((ok) => (ok ? move.onApply() : move.onDrop()));
	});
	const askSwitch = async (name: string | null) => {
		if (await confirmDialog({ title: `Switch to ${name ?? STANDARD}?`, body: "exxperts reloads and shows that profile.", confirmLabel: "Switch", cancelLabel: "Cancel" })) onSwitch(name);
	};
	const askDelete = async (name: string) => {
		setMenu(null);
		if (await confirmDialog({ title: `Delete ${name}?`, body: "Everything in it is deleted from this computer, forever.", confirmLabel: "Delete profile", cancelLabel: "Cancel", danger: true })) onDelete(name);
	};
	const create = async () => { if (await onCreate()) setAdding(false); };
	// Every row keeps the menu's place once one has a menu, so the buttons stand under each other.
	const moreSlot = profiles.length > 0 && <span className="profile-more-slot" />;
	const others = [...(active === null ? [] : [null]), ...profiles.map(({ name }) => name)];
	return (
		<>
			<PaneHeader title="Profiles" line="Keep work and private apart. Each profile has its own rooms and memory." actions={!adding && <button type="button" className="rs-btn" onClick={() => setAdding(true)}><PlusIcon size={14} /> New profile</button>} />
			<div className="settings-rows profile-rows">
				<div className="settings-row">
					<Initial name={active ?? STANDARD} on />
					<span className="settings-row-main settings-row-label">{active ?? STANDARD}</span>
					<span className="profile-in-use">In use</span>
					{moreSlot}
				</div>
				{others.map((name) => (
					<div key={name ?? ""} className="settings-row">
						<Initial name={name ?? STANDARD} />
						<span className="settings-row-main settings-row-label">{name ?? STANDARD}</span>
						<button type="button" className="rs-btn" disabled={busy} aria-label={`Switch to ${name ?? STANDARD}`} onClick={() => void askSwitch(name)}>Switch</button>
						{name === null ? moreSlot : (
							<button type="button" className="rs-btn rs-btn-icon rs-btn-sm ai-profile-menu-btn" disabled={busy} aria-haspopup="menu" aria-expanded={menu === name} aria-label={`More for ${name}`} onClick={(event) => { anchor.current = event.currentTarget; setMenu((open) => (open === name ? null : name)); }}>···</button>
						)}
						{menu === name && name !== null && (
							<AiProfileRowMenu anchorRef={anchor} onDismiss={() => setMenu(null)}>
								<button type="button" className="ai-profile-menu-item danger" role="menuitem" onClick={() => void askDelete(name)}>Delete</button>
							</AiProfileRowMenu>
						)}
					</div>
				))}
				{adding && (
					<div className="settings-row">
						<Initial name={draft} />
						<span className="settings-row-main">
							<input className="launcher-path-input" type="text" autoFocus value={draft} placeholder="Name" aria-label="Name of the new profile" aria-invalid={createProblem ? true : undefined} readOnly={creating} onChange={(event) => onDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !creating) void create(); }} />
							{createProblem && <span className="settings-row-sub workspaces-error" role="alert">{createProblem}</span>}
						</span>
						<button type="button" className="rs-btn rs-btn-primary" disabled={creating} onClick={() => void create()}>Create</button>
						<button type="button" className="rs-btn" disabled={creating} onClick={stop}>Cancel</button>
					</div>
				)}
			</div>
			{problem && <div className="workspaces-error archived-rooms-note" role="alert">{problem}</div>}
			{home && (
				<div className="profile-folder">
					<span>Data folder</span>
					<span className="profile-folder-name" title={home.dir}>{lastPart(home.dir)}</span>
					{home.canMove && !move.typing && <button type="button" className="rs-btn" disabled={move.busy} onClick={move.onPick}>Move</button>}
				</div>
			)}
			{home && !home.canMove && home.reason && <p className="profile-folder-reason">{home.reason}</p>}
			{home && move.typing && !plan && (
				<div className="profile-folder">
					<input className="launcher-path-input" type="text" autoFocus value={move.typed} placeholder="Where the new folder is" aria-label="Where the new data folder is" disabled={move.busy} onChange={(event) => move.onTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && move.typed.trim()) move.onCheck(); }} />
					<button type="button" className="rs-btn" disabled={move.busy || !move.typed.trim()} onClick={move.onCheck}>Move</button>
				</div>
			)}
			{move.problem && <div className="workspaces-error archived-rooms-note" role="alert">{move.problem}</div>}
		</>
	);
}
