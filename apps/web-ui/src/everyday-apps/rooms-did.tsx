import { useEffect, useId, useState } from "react";
import { appRouteHash } from "../app-route";
import { ChevronDownIcon } from "../components/icons";
import { GroupHeader } from "../components/pane-header";
import { formatAbsoluteTime } from "../message-time";
import { fetchRoomsDid, type RoomDid, type RoomsDid } from "./api";
import { EverydayCall, EverydayWho } from "./call-parts";
import { OpenRoomFile } from "./mail-files";
import { didWords } from "./step-words";
import type { EverydayApp } from "./connect-store";
import { withParts } from "../words-with-parts";

const SHOWN_FIRST = 5;
/** The list is read from the chats and goes with them, so an empty one can't say that nothing was ever sent. */
const EMPTY = "Nothing in your rooms' chats now.";
const FROM_CHATS: Readonly<Record<EverydayApp, string>> = {
	mail: "This list is read from your rooms' chats. What went out in a conversation you deleted isn't in it, but stays in your Sent folder.",
	calendar: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it.",
	google: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it. A mail that was sent stays in your Sent folder.",
	microsoft: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it. A mail that was sent stays in your Sent folder.",
	slack: "This list is read from your rooms' chats. What was written in a conversation you deleted isn't in it, but stays in Slack.",
	drive: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it.",
	notion: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it.",
	linear: "This list is read from your rooms' chats. What was changed in a conversation you deleted isn't in it.",
};

/** What every room sent and changed with this account, newest first; a line opens to the whole letter or event as the person saw it before their yes. */
export function WhatRoomsDid({ name, app, onOpenRoom }: { name: string; app: EverydayApp; onOpenRoom?: (roomId: string) => void }) {
	const [answer, setAnswer] = useState<RoomsDid | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [all, setAll] = useState(false);
	const [tries, setTries] = useState(0);
	useEffect(() => {
		let gone = false;
		setError(null);
		fetchRoomsDid(name).then((read) => { if (!gone) setAnswer(read); }, (failure: Error) => { if (!gone) setError(failure.message); });
		return () => { gone = true; };
	}, [name, tries]);
	const did = answer?.did ?? [];
	const shown = all ? did : did.slice(0, SHOWN_FIRST);
	return (
		<section className="settings-group everyday-did" aria-label="What your rooms did">
			<GroupHeader kicker="What your rooms did" />
			{error && <p className="connector-row-error" role="alert">{error} <button type="button" className="rs-btn rs-btn-sm" onClick={() => setTries((now) => now + 1)}>Try again</button></p>}
			{!answer && !error && <p className="cli-note">Loading…</p>}
			{answer && did.length === 0 && <p className="cli-note">{EMPTY}</p>}
			{shown.length > 0 && <ul className="settings-rows">{shown.map((one) => <Did key={`${one.room.id} ${one.id}`} one={one} onOpenRoom={onOpenRoom} />)}</ul>}
			{did.length > shown.length && <button type="button" className="rs-btn rs-btn-sm" onClick={() => setAll(true)}>Show all {did.length}</button>}
			{answer?.more && shown.length === did.length && <p className="cli-note">Older ones are in the rooms' chats.</p>}
			{answer && <p className="cli-note">{FROM_CHATS[app]}</p>}
		</section>
	);
}

function Did({ one, onOpenRoom }: { one: RoomDid; onOpenRoom?: (roomId: string) => void }) {
	const [open, setOpen] = useState(false);
	const body = useId();
	const { verb, name } = didWords(one);
	const subject = one.step.parts?.find((part) => part.kind === "line" && part.label === "Subject");
	return (
		<li className="everyday-did-one">
			<button type="button" className="everyday-did-head" aria-expanded={open} aria-controls={open ? body : undefined} onClick={() => setOpen(!open)}>
				<span className="settings-row-main">
					<span className="settings-row-label">{verb} <bdi>{name}</bdi></span>
					<span className="settings-row-sub">{subject?.kind === "line" && subject.value && <><bdi>{subject.value}</bdi> · </>}{one.room.name}{one.task && <>, {withParts("task {name}", { name: <bdi>{one.task}</bdi> })}</>} · <time dateTime={new Date(one.at).toISOString()}>{formatAbsoluteTime(one.at)}</time></span>
				</span>
				<ChevronDownIcon />
			</button>
			{open && one.step.parts && (
				<div id={body} className="everyday-step everyday-did-body">
					{one.unsure && <p className="everyday-step-when">The service didn't say whether this went through.</p>}
					{one.step.changed && <p className="everyday-step-when">You changed it first.</p>}
					<EverydayWho parts={one.step.parts} done={!one.unsure} />
					{/* Another room may be open behind this page, and its file of the same name is not the one that went. */}
					<OpenRoomFile.Provider value={null}><EverydayCall parts={one.step.parts} /></OpenRoomFile.Provider>
					<a className="rs-btn rs-btn-sm" href={appRouteHash({ screen: "room", agentId: one.room.id })} onClick={(event) => {
						if (!onOpenRoom || event.metaKey || event.ctrlKey || event.shiftKey) return;
						event.preventDefault();
						onOpenRoom(one.room.id);
					}}>Open {one.room.name}</a>
				</div>
			)}
		</li>
	);
}
