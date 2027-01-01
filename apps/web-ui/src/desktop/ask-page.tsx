import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { wordsSayIt } from "../../../desktop/src/picked";
import { foldedText } from "../../../web-server/src/find-words";
import { RoomDoor, useRoomAccent, type RoomDoorLight } from "../components/room-door";
import type { DoorState } from "../components/door-picture";
import { fitBox, keepDraftOutOfPage } from "../draft-textarea";
import { ArrowUpIcon, MicrophoneIcon, PointIcon, SoundWaveIcon } from "../components/icons";
import { DictationBar, SetupBar } from "../components/voice-composer";
import { fileNotAdded, fileToBase64, uploadRoomFile } from "../room-files-api";
import { lastRoom } from "../open-start";
import { isMacPlatform } from "../platform";
import { dictate, useFieldVoice } from "../voice/dictating";
import { mayListen } from "../voice/phone-voice";
import { keepAsked, lastAskedRoom, type AskedFile } from "./asked";
import { PickedCard, type GoesAs } from "./picked-card";
import { pickedFile } from "./picked-words";
import { roomFace } from "./room-face";
import { shell, type PickedOnScreen } from "./shell";
import { readRoomRows, type RoomRow } from "./shell-rooms";

const LIGHT: Record<DoorState, RoomDoorLight | null> = { quiet: null, works: "answering", news: "answer-ready", waits: "input-needed" };
/** Six lines: a longer question scrolls, so the rooms stay in view. */
const WORDS_HIGH = 142;
/** "@" and what follows it, at the end of the words: a room by its name. */
const NAMES_A_ROOM = /(?:^|\s)@([^\s@][^@\n]{0,40})?$/u;

const named = (rooms: readonly RoomRow[], words: string): RoomRow[] => {
	const typed = foldedText(words).trim();
	return rooms.filter(({ name }) => foldedText(name).split(/\s+/).some((_, at, parts) => parts.slice(at).join(" ").startsWith(typed)));
};

const pictureIn = (data: DataTransfer | null): File | undefined => Array.from(data?.files ?? []).find(({ type }) => /^image\/(?:png|jpeg|gif|webp)$/.test(type));
const asDataUrl = (file: File): Promise<string> => new Promise((done, failed) => {
	const reader = new FileReader();
	reader.onload = () => done(String(reader.result));
	reader.onerror = () => failed(reader.error);
	reader.readAsDataURL(file);
});

/** Why a pasted picture stayed out: on a Mac only one made after the press is what the person pointed at. */
const STAYED_OUT = {
	no: "That picture was copied before you pointed, so it stayed out. Hold ⌃ as well: press ⌃⇧⌘4, drag over it, then press ⌘V. A picture saved as a file can be dropped here.",
	unknown: "Your Mac didn’t say when that picture was copied, so it stayed out. Take one with ⇧⌘4 and drop its file here.",
};
const LOOK_FOR_COPY_MS = 1000;

/** What can be done beside asking, in the place of the words until some are written: each for a while. */
const WAYS = [(room: string) => `Ask ${room} about this`, () => "Tab asks another room", () => `Hold ${isMacPlatform() ? "⌘" : "Ctrl"} to add more`];
const WAY_MS = 3200;
/** Held so long by itself, the key means more to point at, not a shortcut. */
const HELD_MS = 280;

/**
 * A question to a room from anywhere on the computer: the words, and the rooms to ask. Up and Down choose the room, Enter
 * asks it, and the window becomes that room's chat. Its look is the app's (App.tsx puts the same theme on its page).
 */
export function AskPage() {
	const [rooms, setRooms] = useState<RoomRow[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [words, setWords] = useState("");
	const [chosen, setChosen] = useState<string | null>(null);
	const [picks, setPicks] = useState<PickedOnScreen | null>(null);
	/** The words read in each picture, once they are asked for and there. */
	const [readWords, setReadWords] = useState<Readonly<Record<number, string>>>({});
	/** Pointed at, the question is one line under the pointer: its rooms come with "@" or a press on the door. */
	const bar = picks?.framed === true;
	const [listOpen, setListOpen] = useState(false);
	const [way, setWay] = useState(0);
	/** Which of it has the person's own picture. */
	const [own, setOwn] = useState<number | null>(null);
	const [chosenAs, setChosenAs] = useState<GoesAs | null>(null);
	const [refused, setRefused] = useState<string | null>(null);
	/** Something was copied since it was picked: the person's picture, most likely. */
	const [copied, setCopied] = useState(false);
	/** Whom the person called from the door on the screen. */
	const [calling, setCalling] = useState<string | null>(null);
	/** Opened for a call (ask-window.ts), or on its way to the chat: the page shows what the chat shows while it opens, and nothing else in between. */
	const [opens, setOpens] = useState(() => window.location.hash === "#call");
	const page = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), fitted = useRef<ReturnType<typeof fitBox> | null>(null), gone = useRef(false);

	const naming = NAMES_A_ROOM.exec(words);
	const found = naming?.[1] && rooms ? named(rooms, naming[1]) : [];
	// An "@" that names no room is part of the question.
	const picksRoom = found.length > 0;
	const listed = picksRoom ? found : rooms ?? [];
	/** Until one is chosen, the one asked last from here, else the one open last in the app. */
	const starts = chosen ?? lastAskedRoom() ?? lastRoom();
	const at = Math.max(0, listed.findIndex(({ id }) => id === starts));
	const room = listed[at] ?? null;

	const blind = room?.noPictures === true;
	/** Each picked thing as it goes: its words where they say it, else its picture. An AI that sees none gets the words in it, read on this computer. */
	const goes = (picks?.all ?? []).map((each, index) => {
		const clear = wordsSayIt(each.words), said = clear || !each.picture ? each.words : readWords[index] || each.words;
		// The person's own picture is what they mean, also where the AI can't see it: that is said, not mended silently.
		return { each, said, as: (!each.picture ? "words" : !said || index === own ? "picture" : chosenAs ?? (blind || clear ? "words" : "picture")) as GoesAs, reads: !!each.picture && index !== own && blind && !clear && readWords[index] === undefined };
	});
	const reading = goes.some(({ reads }) => reads), unseen = blind && !reading && goes.some(({ as }) => as === "picture");
	const toRead = goes.findIndex(({ reads }) => reads);
	useEffect(() => {
		if (toRead < 0) return;
		let here = true;
		void (shell()?.ask.readPicture(toRead) ?? Promise.resolve("")).catch(() => "").then((got) => { if (here) setReadWords((before) => ({ ...before, [toRead]: got })); });
		return () => { here = false; };
	}, [toRead, picks]);
	const take = useCallback((next: PickedOnScreen | null) => {
		setPicks(next);
		setReadWords({});
		setChosenAs(null);
		setOwn(null);
		setRefused(null);
		setCopied(false);
		setListOpen(false);
		setWay(0);
		box.current?.focus();
	}, []);
	const has = useRef(0);
	useEffect(() => {
		const get = () => {
			void shell()?.ask.picked().then((next) => {
				if (!next) return;
				// Shown again without its frame, it is asked of the room the person turned to since, with the picture they added.
				if (next.which === has.current) return setPicks((before) => before && { ...before, framed: next.framed });
				has.current = next.which;
				take(next);
				if (next.roomId) setChosen(next.roomId);
			});
			void shell()?.ask.callWith().then((id) => { if (!id) return setOpens(false); take(null); setChosen(id); setWords(""); setCalling(id); });
		};
		get();
		shell()?.ask.onPicked(get);
	}, [take]);
	/** Pointed at on a Mac, where the app takes no picture: the person's own goes in its place. */
	const lacks = (picks?.all ?? []).map(({ picture, words: its }) => !picture && !wordsSayIt(its)).lastIndexOf(true);
	const waits = lacks >= 0 && !copied && isMacPlatform();
	useEffect(() => {
		if (!waits) return;
		const look = window.setInterval(() => { void shell()?.ask.pastedIsNew().then((is) => { if (is === "yes") setCopied(true); }, () => undefined); }, LOOK_FOR_COPY_MS);
		return () => window.clearInterval(look);
	}, [waits]);
	/** `dropped`: a file the person brought here with their own hand, so it is the one they mean. */
	async function takePicture(file: File, dropped = false): Promise<void> {
		if (picks) {
			const is = dropped ? "yes" : await (shell()?.ask.pastedIsNew() ?? Promise.resolve("yes" as const)).catch(() => "unknown" as const);
			if (is !== "yes") return setRefused(STAYED_OUT[is]);
			const picture = await asDataUrl(file), index = lacks >= 0 ? lacks : own ?? picks.all.length;
			const all = [...picks.all];
			all[index] = { ...(all[index] ?? { app: "", title: "", name: "", words: "" }), picture };
			setOwn(index);
			setRefused(null);
			return setPicks({ ...picks, all });
		}
		take({ which: 0, all: [{ app: "", title: "", name: "", words: "", picture: await asDataUrl(file) }], framed: false, roomId: null });
		// Only the shell's own pick can be read by it.
		setReadWords({ 0: "" });
	}
	// Pointer, frame and door over the screen are the asked room's.
	const { id: roomId, name: roomName } = room ?? {};
	const accent = useRoomAccent(roomId);
	useEffect(() => {
		if (!roomId || !roomName) return;
		let here = true;
		void roomFace({ id: roomId, name: roomName }).then((face) => { if (here) shell()?.ask.face(face); });
		return () => { here = false; };
	}, [roomId, roomName, accent]);
	const waysShown = bar && !words;
	useEffect(() => {
		if (!waysShown) return;
		const next = window.setInterval(() => setWay((before) => (before + 1) % WAYS.length), WAY_MS);
		return () => window.clearInterval(next);
	}, [waysShown]);

	// The one dictation of a page (voice/dictating.ts), which here has no app around it to say that it may be used.
	const { now: heard, toast } = useFieldVoice();
	useEffect(() => { dictate.set({ offered: mayListen(), toastHere: true }); return () => dictate.leave(); }, []);
	const listens = heard.is !== "off";
	// Nor does it go while the person fetches the file of a picture that didn't come along.
	const stays = listens || Object.values(STAYED_OUT).some((each) => each === refused);
	useEffect(() => { shell()?.ask.listens(stays); }, [stays]);

	const read = useCallback(() => {
		readRoomRows().then((rows) => { setRooms(rows); setFailed(false); }, () => setFailed(true));
	}, []);
	useEffect(() => {
		// Shown again after a while, the rooms may stand otherwise; the keys go to the words each time.
		const shown = () => { read(); box.current?.focus(); };
		shown();
		window.addEventListener("focus", shown);
		return () => window.removeEventListener("focus", shown);
	}, [read]);
	useLayoutEffect(() => { if (box.current) { keepDraftOutOfPage(box.current); fitted.current = fitBox(box.current, fitted.current, WORDS_HIGH); } }, [words]);
	useLayoutEffect(() => { if (page.current && !opens) shell()?.ask.size(page.current.offsetHeight); });
	useLayoutEffect(() => { page.current?.querySelector(".ask-room.is-chosen")?.scrollIntoView({ block: "nearest" }); }, [room?.id]);

	function pick(id: string): void {
		setChosen(id);
		setListOpen(false);
		if (picksRoom) setWords(words.slice(0, naming!.index).trimEnd() + (naming!.index > 0 ? " " : ""));
		box.current?.focus();
	}
	/** `call`: asked aloud, in a call with the room. */
	async function ask(call = false): Promise<void> {
		if (listens && !(await dictate.finish())) return;
		const said = (box.current?.value ?? words).trim();
		if (!room || !(said || call) || gone.current || reading) return;
		gone.current = true;
		const files: AskedFile[] = [];
		for (const { each, said: its, as } of goes) {
			const file = await pickedFile(each, its, as, 1 + goes.slice(0, goes.findIndex((other) => other.each === each)).filter((other) => other.each.title === each.title).length);
			try {
				const { name, bytes, extension, parseNote, kind } = await uploadRoomFile(room.id, file.name, await fileToBase64(file));
				files.push({ name, bytes, extension, parseNote: parseNote ?? (kind === "text" ? "" : kind) });
			} catch (error) {
				gone.current = false;
				setRefused(fileNotAdded(file.name, error));
				return;
			}
		}
		keepAsked({ roomId: room.id, words: said, ...(files.length > 0 ? { files } : {}), ...(call ? { call } : {}) });
		setOpens(true);
		shell()?.ask.chat(room.id);
		window.location.assign(`/?small#/room/${encodeURIComponent(room.id)}`);
	}
	useEffect(() => {
		if (failed && opens && !gone.current) setOpens(false);
		if (!calling || !rooms) return;
		setCalling(null);
		if (room?.id === calling && mayListen()) void ask(true);
		else setOpens(false);
	}, [calling, room, rooms, failed]);
	const more = useRef<number | undefined>(undefined);
	const notMore = () => window.clearTimeout(more.current);
	useEffect(() => { window.addEventListener("blur", notMore); return () => { notMore(); window.removeEventListener("blur", notMore); }; }, []);
	function onKeyDown(event: React.KeyboardEvent): void {
		if (event.nativeEvent.isComposing) return;
		const { key } = event;
		notMore();
		if (bar && !event.repeat && !event.shiftKey && !event.altKey && event.metaKey !== event.ctrlKey && key === (isMacPlatform() ? "Meta" : "Control")) { more.current = window.setTimeout(() => shell()?.ask.point(true), HELD_MS); return; }
		if (key === "Escape" && listens) { event.preventDefault(); dictate.cancel(); dictate.cancelSetup(); return; }
		if (key === "Escape" && bar && listOpen) { event.preventDefault(); setListOpen(false); return; }
		if (key === "Escape") { event.preventDefault(); shell()?.ask.close(); return; }
		if ((key === "ArrowDown" || key === "ArrowUp") && !event.shiftKey && !event.altKey && !words.includes("\n") && listed.length > 0) {
			event.preventDefault();
			setChosen(listed[(at + (key === "ArrowDown" ? 1 : listed.length - 1)) % listed.length]!.id);
			return;
		}
		if (key === "Tab" && bar && !picksRoom && event.target === box.current && rooms && rooms.length > 1) {
			event.preventDefault();
			if (!event.repeat) setChosen(rooms[(at + (event.shiftKey ? rooms.length - 1 : 1)) % rooms.length]!.id);
			return;
		}
		if ((key === "Enter" && !event.shiftKey && event.target === box.current) || (key === "Tab" && picksRoom)) {
			event.preventDefault();
			if (picksRoom && room) pick(room.id);
			else if (key === "Enter") void ask();
		}
	}

	if (opens) return <div className="ask-opens in-room" style={accent} role="status">{room && (rooms?.length ?? 0) > 0 && (gone.current || calling === room.id) && <><RoomDoor id={room.id} name={room.name} size={64} /><p>{`Opening ${room.name}…`}</p></>}</div>;

	const about = goes.length > 0;
	const asks = !room ? "" : about ? `Ask ${room.name} about this` : `Ask ${room.name}`;
	const list = listed.length > 0 && (!bar || picksRoom || listOpen);
	const cantSee = room && `${room.name}’s AI can’t see pictures. ${rooms!.some(({ noPictures }) => !noPictures) ? "Tab asks another room." : "None of your rooms’ AIs can."}`;
	const lacking = lacks < 0 ? null : `${picks!.all[lacks]!.words ? `${room?.name ?? "The room"} gets only a few words of this.` : `${room?.name ?? "The room"} gets no words from this.`} ${blind ? cantSee : !isMacPlatform() ? "For a picture of it, take one yourself and paste it here." : copied ? "Press ⌘V to add the picture you just copied." : "Show it a picture:"}`;
	/** Said key by key: with one of the four missing the Mac puts the picture in a file, and ⌘V has nothing new. */
	const showsHow = lacks >= 0 && !refused && !blind && !copied && isMacPlatform();
	const note = refused ?? (bar && reading ? "Reading the words in it…" : bar && unseen ? cantSee : lacking);
	/** The person's own picture, shown before it goes. */
	const theirs = bar && own !== null && goes[own]?.as === "picture" ? goes[own]!.each.picture : null;
	return (
		<div className={`ask-page in-room${bar ? " is-bar" : ""}`} style={accent} ref={page} onKeyDown={onKeyDown} onKeyUp={notMore} onPaste={(event) => { const file = pictureIn(event.clipboardData); if (file) { event.preventDefault(); void takePicture(file); } }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = pictureIn(event.dataTransfer); if (file) void takePicture(file, true); }}>
			{!bar && goes.map(({ each, said, as, reads }, index) => <PickedCard key={index} picked={each} words={said} as={as} reading={reads} blind={unseen && as === "picture" ? room!.name : null} onAs={setChosenAs} onLeave={() => { shell()?.ask.unpick(index); take(picks!.all.length > 1 ? { ...picks!, all: picks!.all.filter((_, at) => at !== index) } : null); }} />)}
			<div className="ask-line">
				{room && (bar
					? <button type="button" className="ask-door" aria-label={`${room.name}. Choose another room`} title={`${room.name}. Tab asks another room`} aria-expanded={listOpen} onMouseDown={(event) => event.preventDefault()} onClick={() => setListOpen(!listOpen)}><RoomDoor id={room.id} name={room.name} size={28} light={LIGHT[room.door]} /></button>
					: <RoomDoor id={room.id} name={room.name} size={28} light={LIGHT[room.door]} />)}
				<textarea ref={box} className="ask-words" rows={1} value={words} autoFocus spellCheck placeholder={bar && room ? WAYS[rooms!.length > 1 || way !== 1 ? way : 0]!(room.name) : asks} aria-label={asks || "Ask a room"} role="combobox" aria-expanded={list} aria-controls="ask-rooms" aria-activedescendant={list && room ? `ask-${room.id}` : undefined} onChange={(event) => setWords(event.target.value)} />
				{!bar && shell() && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm ask-point" title={about ? "Point at something else" : "Point at something on the screen"} aria-label={about ? "Point at something else" : "Point at something on the screen"} onClick={() => shell()!.ask.point()}><PointIcon /></button>}
				{mayListen() && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm ask-dictate" disabled={listens} title="Dictate: speak, and the text appears here" aria-label="Dictate" onMouseDown={(event) => event.preventDefault()} onClick={() => { if (box.current) void dictate.begin(box.current, false); }}><MicrophoneIcon /></button>}
				{bar && (words.trim() || listens || !mayListen()
					? <button type="button" className="ask-go" disabled={!room || reading || !(words.trim() || listens)} title="Send (Enter)" aria-label="Send" onMouseDown={(event) => event.preventDefault()} onClick={() => void ask()}><ArrowUpIcon /></button>
					: <button type="button" className="ask-go" disabled={!room || reading} title={room ? `Call ${room.name} about this` : undefined} aria-label={room ? `Call ${room.name} about this` : "Call"} onMouseDown={(event) => event.preventDefault()} onClick={() => void ask(true)}><SoundWaveIcon /></button>)}
			</div>
			{heard.is === "on" && <div className="ask-heard"><DictationBar levels={heard.levels} listening={heard.listening} finishing={heard.finishing} keyLabel="" onCancel={() => dictate.cancel()} onDone={() => void dictate.finish()} /></div>}
			{heard.is === "setup" && heard.progress && <div className="ask-heard"><SetupBar progress={heard.progress} onStart={() => dictate.startReady()} onCancel={() => dictate.cancelSetup()} /></div>}
			{toast && <p className="ask-note" role="status"><span>{toast.text}{toast.sub ? ` ${toast.sub}` : ""}</span>{toast.action && <button type="button" className="rs-btn rs-btn-sm" onClick={toast.action.onClick}>{toast.action.label}</button>}</p>}
			{list && (
				<ul className="ask-rooms" id="ask-rooms" role="listbox" aria-label="Rooms">
					{listed.map((each) => (
						<li key={each.id} id={`ask-${each.id}`} className={`ask-room${each === room ? " is-chosen" : ""}`} role="option" aria-selected={each === room} onMouseDown={(event) => { event.preventDefault(); pick(each.id); }}>
							<RoomDoor id={each.id} name={each.name} size={20} light={LIGHT[each.door]} />
							<span className="ask-room-name">{each.name}</span>
							<span className={`ask-room-says${each.door === "waits" ? " is-waits" : ""}`}>{each.says}</span>
						</li>
					))}
				</ul>
			)}
			{theirs && <p className="ask-note" role="status"><img className="ask-theirs" src={theirs} alt="Your picture" draggable={false} /><span>Your picture goes with the question.</span></p>}
			{note && <p className="ask-note" role={refused ? "alert" : "status"}><span>{note}{showsHow && note === lacking && <span className="ask-how" aria-label="Hold Control, Shift and Command, press 4 and drag over it. Then press Command V here."><kbd>⌃</kbd><kbd>⇧</kbd><kbd>⌘</kbd><kbd>4</kbd> and drag over it, then <kbd>⌘</kbd><kbd>V</kbd> here</span>}</span></p>}
			{failed && !rooms && <p className="ask-note" role="alert"><span>Your rooms can’t be read right now.</span><button type="button" className="rs-btn rs-btn-sm" onClick={read}>Try again</button></p>}
			{rooms?.length === 0 && <p className="ask-note"><span>You have no room yet.</span><button type="button" className="rs-btn rs-btn-sm" onClick={() => shell()?.ask.openInApp(null)}>Create one</button></p>}
		</div>
	);
}
