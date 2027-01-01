import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import type { CameRoom, ComingRoom, CopyNow, CopyWhat, Incoming, LastCopy, Saving, StaysOut } from "../../../web-server/src/copy-shapes";
import { downloadsAreTold } from "../desktop/shell";
import { ApiRequestError, fetchJson, serviceUnreachableSentence, serverSentence } from "../api";
import { pageKey } from "../page-key";
import { updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { pollWhileShown } from "../visible-poll";
import { DoorPicture } from "./door-picture";
import { GroupHeader, PaneHeader } from "./pane-header";
import { RoomDoor } from "./room-door";
import { RoomDoors } from "./settings-marks";
import { listOf, plural, said, t } from "../words";
import { dayLocale } from "../person-locale";

const LOOK_EVERY_MS = 700;
const FILE_KIND = "application/x-exxperts-copy";

const size = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const day = (at: string | number): string => new Date(at).toLocaleDateString(dayLocale(), { day: "numeric", month: "long", year: "numeric" });
const words = (error: unknown): string => (error instanceof Error && error.message ? error.message : "That didn't work. Try again.");

/** What a room brings, in a line. */
function holds({ notes, files, folderFiles, tasks, bytes }: Pick<ComingRoom, "notes" | "files" | "folderFiles" | "tasks" | "bytes">): string {
	const parts = [notes && plural(notes, "{n} note|{n} notes"), files + folderFiles && plural(files + folderFiles, "{n} file|{n} files"), tasks && plural(tasks, "{n} scheduled task|{n} scheduled tasks")].filter((part): part is string => !!part);
	return [...parts, size(bytes)].join(" · ");
}

function Bar({ label, done, of }: { label: string; done: number; of: number }) {
	const share = of > 0 ? Math.min(100, Math.round((done / of) * 100)) : 0;
	return <span className="voice-progress copy-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><span style={{ width: `${share}%` }} /></span>;
}

/** A door for a room that isn't here, as it looks where it comes from. */
function ComingDoor({ room }: { room: ComingRoom }) {
	const look = room.look as RoomLook | null;
	// One with a picture that didn't come gets another door here too.
	return look && (look.sign.is !== "picture" || room.picture) ? <span className="room-mark copy-door" aria-hidden="true"><DoorPicture look={look} name={room.name} size={28} picture={room.picture ?? undefined} /></span> : <RoomDoor id={`copy-${room.id}`} name={room.name} size={28} />;
}

/** Sends the file from the disk, as it is, and says how far it is; fetch can't say that. */
function send(file: File, onPart: (part: number) => void, stop: AbortSignal): Promise<Incoming> {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.open("POST", "/api/copy/in");
		request.setRequestHeader("content-type", FILE_KIND);
		const key = pageKey();
		if (key !== null) request.setRequestHeader("x-exxperts-page-key", key);
		request.upload.onprogress = (event) => onPart(event.total > 0 ? event.loaded / event.total : 0);
		request.onload = () => {
			let body: Incoming | null = null;
			try {
				body = JSON.parse(request.responseText) as Incoming;
			} catch { /* said below */ }
			if (request.status === 200 && body) resolve(body);
			else reject(new ApiRequestError(serverSentence(body) ?? "This file couldn't be read. Try again.", request.status));
		};
		request.onerror = () => reject(new Error(serviceUnreachableSentence()));
		request.onabort = () => reject(new DOMException("stopped", "AbortError"));
		stop.addEventListener("abort", () => request.abort(), { once: true });
		request.send(file);
	});
}

/** Settings, Privacy and data, Copy and move: every room in one file, and such a file brought in, looked at first. */
export function CopySection({ onRoomsCame, onOpenRoom, onOpenAccounts }: { onRoomsCame: () => void; onOpenRoom: (id: string) => void; onOpenAccounts: () => void }) {
	const [now, setNow] = useState<Extract<CopyNow, { offered: true }> | null>(null);
	const [what, setWhat] = useState<CopyWhat | null>(null);
	const [error, setError] = useState<string | null>(null);
	const read = useCallback(() => fetchJson<CopyNow>("/api/copy").then((next) => { if (next.offered) { setNow(next); setError(null); } }, (why: unknown) => setError(words(why))), []);
	useEffect(() => {
		void read();
		void fetchJson<CopyWhat>("/api/copy/what").then(setWhat, () => {});
	}, [read]);
	const under = now?.saving?.state === "waiting" || now?.saving?.state === "saving" || (now?.saving?.state === "sent" && now.saving.told) || now?.incoming?.state === "bringing";
	useEffect(() => (under ? pollWhileShown(() => void read(), LOOK_EVERY_MS) : undefined), [under, read]);
	const came = now?.incoming?.state === "done" || (now?.incoming?.state === "failed" && now.incoming.came.length > 0) ? now.incoming.id : null;
	const tell = useRef(onRoomsCame);
	tell.current = onRoomsCame;
	useEffect(() => { if (came) tell.current(); }, [came]);

	return (
		<div className="landing ai-setup-page settings-copy">
			<PaneHeader title="Copy and move" />
			{error && <div className="workspaces-error archived-rooms-note" role="alert"><span>{error}</span><button className="rs-btn" type="button" onClick={() => void read()}>Try again</button></div>}
			{!now && !error && <p className="ai-setup-copy loads-late" role="status">Loading…</p>}
			{now && (now.incoming && now.incoming.state !== "receiving" && now.incoming.state !== "looking"
				? <Coming key={now.incoming.id} copy={now.incoming} onChange={(incoming) => setNow({ ...now, incoming })} onRead={read} onOpenRoom={onOpenRoom} onOpenAccounts={onOpenAccounts} />
				: <>
					{/* Before the first room only a copy brought in has something to give. */}
					{what?.rooms.length !== 0 && <Save now={now} what={what} onSaving={(saving) => setNow({ ...now, saving })} />}
					<Choose onLooked={(incoming) => setNow({ ...now, incoming })} />
					<GoodToKnow what={what} out={now.saving?.staysOut ?? what?.staysOut} />
				</>)}
		</div>
	);
}

// --- Save a copy ----------------------------------------------------------------------------------

function savingLine(saving: Saving | null, last: LastCopy | null): string | null {
	const missed = saving ? [
		saving.missed > 0 && plural(saving.missed, "{n} file couldn't be read and is not in it.|{n} files couldn't be read and are not in it."),
		saving.staysOut.rooms.length + saving.staysOut.files.length > 0 && "Not everything is in it: see Good to know.",
	] : [];
	switch (saving?.state) {
		case "waiting": return "Choose where to keep it.";
		case "saving": return `Saving ${saving.room ?? "your rooms"}, ${saving.roomNumber || 1} of ${saving.rooms}. ${size(saving.read)} of ${size(saving.bytes)}.`;
		case "stopped": return "Stopped. The file isn't whole, so delete it if it is there.";
		case "failed": return "The copy couldn't be finished. The file isn't whole, so delete it if it is there.";
		case "cancelled": return "Cancelled. Nothing was saved.";
		// In the desktop app the save window is still open. In a browser nobody hears whether the file was kept.
		case "sent": return saving.told ? "Choose where to keep it." : [`The copy is made, ${size(saving.size)}. See that the file is with your downloads, or where you chose to keep it.`, ...missed].filter(Boolean).join(" ");
		case "saved": return [`Saved, ${size(saving.size)}. It is where you chose to keep it.`, ...missed].filter(Boolean).join(" ");
		default: return !last ? null : last.kept ? `Last saved on ${day(last.at)}, ${size(last.size)}.` : `A copy was last made on ${day(last.at)}, ${size(last.size)}.`;
	}
}

function Save({ now, what, onSaving }: { now: Extract<CopyNow, { offered: true }>; what: CopyWhat | null; onSaving: (saving: Saving) => void }) {
	const [error, setError] = useState<string | null>(null), [asking, setAsking] = useState(false);
	const { saving, last } = now, under = asking || saving?.state === "saving" || saving?.state === "waiting";
	const save = async () => {
		setError(null);
		setAsking(true);
		try {
			const asked = await fetchJson<Saving>("/api/copy/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ told: downloadsAreTold() }) });
			const link = document.createElement("a");
			link.href = `/api/copy/save/${encodeURIComponent(asked.id)}`;
			link.download = "";
			document.body.append(link);
			link.click();
			link.remove();
			onSaving(asked);
		} catch (why) {
			setError(words(why));
		} finally {
			setAsking(false);
		}
	};
	const line = savingLine(saving, last);
	return (
		<section className="ai-setup-section" aria-label="Save a copy">
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">Save a copy</span>
						<span className="settings-row-sub">One file with all your rooms: what they remember, their files, chats and scheduled tasks.</span>
						{what && what.rooms.length > 0 && <span className="copy-rooms"><RoomDoors rooms={what.rooms} /><span className="settings-row-sub">{plural(what.rooms.length, "{n} room|{n} rooms")}, {size(what.bytes)}</span></span>}
						{saving?.state === "saving" && <Bar label="Saving a copy" done={saving.read} of={saving.bytes} />}
						{(error ?? line) && <span className={`settings-row-sub copy-line${error || saving?.state === "failed" || saving?.state === "stopped" ? " also-allowed-failed" : saving?.state === "saved" ? " is-done" : ""}`} role="status">{error ?? line}</span>}
					</div>
					<button className="rs-btn" type="button" disabled={under} onClick={() => void save()}>{under ? "Saving…" : "Save"}</button>
				</div>
			</div>
		</section>
	);
}

/** What a copy leaves out, and who can read it. */
function GoodToKnow({ what, out }: { what: CopyWhat | null; out: StaysOut | undefined }) {
	const left = what?.leftHere, names = out?.files.map(({ room, place }) => (room === null ? place : t("{file} in {room}", { file: place, room }))) ?? [];
	return (
		<section className="ai-setup-section settings-group" aria-label="Good to know">
			<GroupHeader kicker="Good to know" />
			<ul className="copy-points">
				{out && out.rooms.length > 0 && <li><strong>{t("Can't be copied: {rooms}.", { rooms: listOf(out.rooms) })}</strong> {out.rooms.length === 1 ? "A file this room needs is missing or damaged on this computer." : "A file each of these rooms needs is missing or damaged on this computer."}</li>}
				{out && names.length > 0 && <li><strong>Not everything can be copied.</strong> {t("A name no other computer takes, or a file or folder that is damaged or can't be read: {files}.", { files: out.more > 0 ? plural(out.more, "{names} and {n} more|{names} and {n} more", { names: names.join(", ") }) : listOf(names) })}</li>}
				<li><strong>Not in it: sign-ins, keys and passwords.</strong> On the other computer you sign in to your AI, apps and websites again, and choose again what each room may do.</li>
				<li><strong>Your chats are in it as you wrote them,</strong> including any password you typed there. Anyone who has the file can read it.</li>
				<li><strong>Files are in it as they are now.</strong> Earlier versions, and files you deleted, stay on this computer.</li>
				{left && left.otherFolders > 0 && <li><strong>{left.otherFolders === 1 ? "One room works in a folder you chose." : `${left.otherFolders} rooms work in folders you chose.`}</strong> {left.otherFolders === 1 ? "That folder isn't" : "Those folders aren't"} in it. Copy {left.otherFolders === 1 ? "it" : "them"} over yourself.</li>}
				{!!left?.waits && <li><strong>{plural(left.waits, "{n} task that starts when a file or a mail comes isn't in it.|{n} tasks that start when a file or a mail comes aren't in it.")}</strong> {plural(left.waits, "Make it again on the other computer.|Make them again on the other computer.")}</li>}
				{left && left.keys + left.links > 0 && <li>{t("Not copied from your rooms' folders: {things}.", { things: listOf([left.keys > 0 && plural(left.keys, "{n} file that usually holds keys, such as .env|{n} files that usually hold keys, such as .env"), left.links > 0 && plural(left.links, "{n} link|{n} links")].filter((part): part is string => !!part)) })}</li>}
			</ul>
		</section>
	);
}

// --- Bring in a copy ------------------------------------------------------------------------------

function Choose({ onLooked }: { onLooked: (copy: Incoming) => void }) {
	const input = useRef<HTMLInputElement>(null), stop = useRef<AbortController | null>(null);
	const [part, setPart] = useState<number | null>(null), [error, setError] = useState<string | null>(null);
	useEffect(() => () => stop.current?.abort(), []);
	const choose = async (file: File | undefined) => {
		if (!file) return;
		const mine = new AbortController();
		stop.current = mine;
		setError(null);
		setPart(0);
		try {
			onLooked(await send(file, setPart, mine.signal));
		} catch (why) {
			if (!mine.signal.aborted) setError(words(why));
		} finally {
			if (!mine.signal.aborted || stop.current === mine) setPart(null);
		}
	};
	return (
		<section className="ai-setup-section" aria-label="Bring in a copy">
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">Bring in a copy</span>
						<span className="settings-row-sub">Choose a file you saved here or on another computer. You see what is in it first, and the rooms you have stay as they are.</span>
						{part !== null && <Bar label="Reading the file" done={part} of={1} />}
						{part !== null && <span className="settings-row-sub copy-line" role="status">{part < 1 ? `Reading the file, ${Math.round(part * 100)}%.` : "Looking at what is in it…"}</span>}
						{error && <span className="settings-row-sub copy-line also-allowed-failed" role="alert">{error}</span>}
					</div>
					{part === null ? <button className="rs-btn" type="button" onClick={() => input.current?.click()}>Choose a file</button> : <button className="rs-btn" type="button" onClick={() => stop.current?.abort()}>Cancel</button>}
					<input ref={input} type="file" accept=".exxperts,.zip" hidden aria-label="A copy of exxperts" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void choose(file); }} />
				</div>
			</div>
		</section>
	);
}

const SHARED_WORDS: Record<Incoming["shared"][number], string> = { "all-rooms/instructions.md": "instructions for all rooms", "all-rooms/your-name.json": "your name", "all-rooms/ask-your-rooms.json": "your questions to all rooms", "all-rooms/saved-prompts.json": "your saved prompts" };

function Coming({ copy, onChange, onRead, onOpenRoom, onOpenAccounts }: { copy: Incoming; onChange: (copy: Incoming | null) => void; onRead: () => Promise<void>; onOpenRoom: (id: string) => void; onOpenAccounts: () => void }) {
	const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(copy.rooms.filter((room) => room.here === null).map((room) => room.id)));
	const [shared, setShared] = useState(copy.shared.length > 0), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
	const away = async () => {
		setBusy(true);
		await fetchJson(`/api/copy/in/${encodeURIComponent(copy.id)}`, { method: "DELETE" }).catch(() => {});
		onChange(null);
		void onRead();
	};
	const bring = async () => {
		setBusy(true);
		setError(null);
		try {
			onChange(await fetchJson<Incoming>(`/api/copy/in/${encodeURIComponent(copy.id)}/bring`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rooms: [...picked], shared }) }));
		} catch (why) {
			setError(words(why));
			void onRead();
		} finally {
			setBusy(false);
		}
	};
	if (copy.state === "done" || copy.state === "failed") return <Came copy={copy} onAway={() => void away()} onOpenRoom={onOpenRoom} onOpenAccounts={onOpenAccounts} busy={busy} />;
	const under = copy.state === "bringing", allHere = copy.rooms.every((room) => room.here !== null);
	const toggle = (id: string) => setPicked((before) => { const next = new Set(before); if (!next.delete(id)) next.add(id); return next; });
	const bytes = copy.rooms.reduce((sum, room) => sum + (picked.has(room.id) ? room.bytes : 0), 0);
	return (
		<section className="ai-setup-section settings-group" aria-label="What is in this copy">
			<GroupHeader kicker={copy.madeAt ? `Copy from ${day(copy.madeAt)}` : "Copy from another day"} line={allHere ? "All of these rooms are here already." : "Choose the rooms to bring in. Nothing is here yet."} />
			<div className="settings-rows copy-list">
				{copy.rooms.map((room) => (
					<label className="settings-row" key={room.id}>
						<input type="checkbox" checked={picked.has(room.id)} disabled={under} onChange={() => toggle(room.id)} />
						<ComingDoor room={room} />
						<span className="settings-row-main">
							<span className="settings-row-label">{room.name}{room.archived && <span className="copy-tag">Archived</span>}{room.here !== null && <span className="copy-tag">Here already</span>}</span>
							<span className="settings-row-sub">{holds(room)}</span>
							{picked.has(room.id) && room.becomes && <span className="settings-row-sub">{/^(?:#|<!--)/.test(room.name) ? `It comes in as ${room.becomes}.` : room.here === null ? `You have a room called ${room.name}. This one comes in beside it as ${room.becomes}.` : `It comes in once more, beside the one you have, as ${room.becomes}.`}</span>}
						</span>
					</label>
				))}
				{copy.shared.length > 0 && (
					<label className="settings-row">
						<input type="checkbox" checked={shared} disabled={under} onChange={() => setShared(!shared)} />
						<span className="settings-row-main">
							<span className="settings-row-label">For all rooms</span>
							<span className="settings-row-sub">{listOf(copy.shared.map((file) => SHARED_WORDS[file])).replace(/^./, (first) => first.toUpperCase())}. You have none here.</span>
						</span>
					</label>
				)}
			</div>
			{copy.unknown > 0 && <p className="cli-note">{plural(copy.unknown, "{n} file in it is not brought in: this exxperts doesn't take it from a copy.|{n} files in it are not brought in: this exxperts doesn't take them from a copy.")}</p>}
			{!under && <p className="cli-note">Only bring in a copy you saved yourself. What rooms remember comes along, and they act on it.</p>}
			{under && <div className="copy-under"><Bar label="Bringing in a copy" done={copy.done} of={copy.bytes} /><span className="settings-row-sub" role="status">{copy.room ? `Bringing in ${copy.room}. ${size(copy.done)} of ${size(copy.bytes)}.` : "Putting the rooms in place…"}</span></div>}
			{error && <p className="settings-row-sub also-allowed-failed" role="alert">{error}</p>}
			{!under && (
				<div className="copy-actions">
					<button className="rs-btn rs-btn-primary" type="button" disabled={busy || (picked.size === 0 && !shared)} onClick={() => void bring()}>{picked.size > 0 ? plural(picked.size, "Bring in {n} room|Bring in {n} rooms") : "Bring in"}</button>
					<button className="rs-btn" type="button" disabled={busy} onClick={() => void away()}>Cancel</button>
					{picked.size > 0 && <span className="settings-row-sub">{size(bytes)}</span>}
				</div>
			)}
		</section>
	);
}

function Came({ copy, onAway, onOpenRoom, onOpenAccounts, busy }: { copy: Incoming; onAway: () => void; onOpenRoom: (id: string) => void; onOpenAccounts: () => void; busy: boolean }) {
	const top = useRef<HTMLElement>(null);
	useEffect(() => { top.current?.closest(".settings-dialog-pane")?.scrollTo(0, 0); }, []);
	const withTasks = copy.came.filter((room) => room.tasks.length > 0 && !room.archived), failed = copy.state === "failed";
	return (
		<section className="ai-setup-section settings-group" aria-label="Brought in" ref={top}>
			{failed && <div className="workspaces-error archived-rooms-note" role="alert"><span>{copy.error && said(copy.error)}</span></div>}
			{copy.notIn.length > 0 && (copy.came.length > 0 || !failed) && <div className="workspaces-error archived-rooms-note" role="alert"><span>{t("Not brought in: {things}. Choose the file again to try once more.", { things: listOf(copy.notIn.map((file) => SHARED_WORDS[file])) })}</span></div>}
			{copy.came.length > 0 && <>
				<GroupHeader kicker={plural(copy.came.length, "One room is here|{n} rooms are here")} line="They remember what they knew and go on where you stopped." />
				<div className="settings-rows copy-list">
					{copy.came.map((room) => (
						<div className="settings-row" key={room.id}>
							<RoomDoor id={room.id} name={room.name} size={28} />
							<span className="settings-row-main"><span className="settings-row-label">{room.name}{room.archived && <span className="copy-tag">Archived</span>}</span></span>
							{!room.archived && <button className="rs-btn" type="button" aria-label={`Open ${room.name}`} onClick={() => onOpenRoom(room.id)}>Open</button>}
						</div>
					))}
				</div>
			</>}
			{withTasks.length > 0 && <>
				<GroupHeader kicker="Scheduled tasks are off" line="They may still run on your other computer. Turn on what should run here, and turn it off there." />
				<div className="settings-rows">{withTasks.flatMap((room) => room.tasks.map((task) => <Task key={`${room.id}-${task.id}`} room={room} task={task} />))}</div>
			</>}
			{copy.damagedChats.map(({ room, chats }, at) => <p className="cli-note" key={at}>{plural(chats, "{n} chat of {room} is damaged in the copy, so it stayed out.|{n} chats of {room} are damaged in the copy, so they stayed out.", { room })}</p>)}
			{copy.withoutFolder > 0 && <p className="cli-note">{plural(copy.withoutFolder, "One room's own folder stayed in the copy, since rooms have no folder of their own here. Open the file with a zip program to get at it.|{n} rooms' own folder stayed in the copy, since rooms have no folder of their own here. Open the file with a zip program to get at it.")}</p>}
			{copy.came.length > 0 && <p className="cli-note">Rooms answer once you are signed in to an AI here. What each room may do starts as in a new room.</p>}
			<div className="copy-actions">
				<button className="rs-btn rs-btn-primary" type="button" disabled={busy} onClick={onAway}>{copy.came.length > 0 || !failed ? "Done" : "Back"}</button>
				{copy.came.length > 0 && <button className="rs-btn" type="button" onClick={onOpenAccounts}>AI models</button>}
			</div>
		</section>
	);
}

function Task({ room, task }: { room: CameRoom; task: CameRoom["tasks"][number] }) {
	const [on, setOn] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
	const turn = (enabled: boolean) => {
		setBusy(true);
		setError(null);
		void updatePersistentRoomSchedule(room.id, task.id, { enabled }).then(() => setOn(enabled), (why: unknown) => setError(words(why))).finally(() => setBusy(false));
	};
	return (
		<label className="settings-row">
			<span className="settings-row-main">
				<span className="settings-row-label">{task.name}</span>
				<span className={`settings-row-sub${error ? " also-allowed-failed" : ""}`}>{error ?? room.name}</span>
			</span>
			<input className="workspaces-tool-switch" type="checkbox" role="switch" aria-label={`${task.name}, ${room.name}`} checked={on} disabled={busy} onChange={(event) => turn(event.target.checked)} />
		</label>
	);
}
