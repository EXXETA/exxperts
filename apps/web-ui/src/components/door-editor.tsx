import { type FormEvent, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lch } from "../../../web-server/src/room-doors/door-colour";
import { DOOR_COLOURS, seenOn } from "../../../web-server/src/room-doors/door-suggest";
import { signText, withHue, type RoomLook, type Sign } from "../../../web-server/src/room-look-choice";
import { shownRoomName } from "../../../web-server/src/room-name";
import { roomPictureOf, strongestColour } from "../door-picture-file";
import { useDoorSymbols } from "../door-symbols";
import { saveRoomLook } from "../persistent-room-management-api";
import { newRoomLook, roomLook, signLetters } from "../room-look";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import { containTab } from "./contain-tab";
import { CloseIcon } from "./icons";
import { lookColour, pictureOf, RoomDoor } from "./room-door";
import { useEscapeKey } from "./use-escape-key";
import { said } from "../words";

/* WHICH ROOM'S PICTURE IS BEING CHANGED, its door or one of the person's own: one window for the whole app, opened from the room's name and from its settings. */
let editing: PersistentAgentId | null = null;
const heard = new Set<() => void>();
export function editDoor(id: PersistentAgentId | null): void {
	editing = id;
	for (const tell of heard) tell();
}
const listen = (tell: () => void) => { heard.add(tell); return () => { heard.delete(tell); }; };

export function DoorEditorHost({ rooms, onSaved }: { rooms: readonly PersistentAgentStatus[]; onSaved: () => Promise<unknown> | void }) {
	const id = useSyncExternalStore(listen, () => editing), room = rooms.find((each) => each.id === id);
	// In the page itself: it stands over the room's settings it was opened from.
	return room ? createPortal(<DoorEditor key={room.id} id={room.id} name={shownRoomName(room.displayName) || room.id} onClose={() => editDoor(null)} onSaved={onSaved} />, document.body) : null;
}

const KINDS = [["door", "Door"], ["picture", "Your picture"]] as const;
type Kind = (typeof KINDS)[number][0];

/** What the room looks like while it is changed. `picture`: a new picture that only this window has yet. */
interface Draft { look: RoomLook; picture?: string }
const same = (a: Draft, b: Draft) => a.picture === b.picture && JSON.stringify(a.look) === JSON.stringify(b.look);

function DoorEditor({ id, name, onClose, onSaved }: { id: PersistentAgentId; name: string; onClose: () => void; onSaved: () => Promise<unknown> | void }) {
	const window_ = useRef<HTMLFormElement>(null), titleId = useId();
	const [openedBy] = useState(() => document.activeElement);
	const [first] = useState<Draft>(() => ({ look: roomLook(id, name) }));
	const [draft, setDraft] = useState(first), [before, setBefore] = useState<Draft[]>([]);
	const [turn, setTurn] = useState(0);
	const [saving, setSaving] = useState(false), [problem, setProblem] = useState<string | null>(null), [leaving, setLeaving] = useState(false);
	/** A door, or a picture of the person's own: the parts of a door show only for one. */
	const [kind, setKind] = useState<Kind>(() => (first.look.sign.is === "picture" ? "picture" : "door"));
	const { look, picture } = draft, changed = !same(draft, first);
	useEffect(() => setKind(look.sign.is === "picture" ? "picture" : "door"), [look.sign.is]);
	/** What was there before of the other kind comes back as it was. */
	const lastSign = (wanted: Kind) => [draft, ...[...before].reverse(), first].map((each) => each.look.sign).find((sign) => (sign.is === "picture") === (wanted === "picture"));
	const pickKind = (next: Kind) => {
		setKind(next);
		const sign = lastSign(next);
		if ((look.sign.is === "picture") !== (next === "picture") && (sign || next === "door")) change({ sign: sign ?? { is: "letters" } });
	};

	useEffect(() => {
		window_.current?.focus();
		return () => { if (openedBy instanceof HTMLElement && openedBy.isConnected) openedBy.focus({ preventScroll: true }); };
	}, [openedBy]);
	/** What was changed last, and when: a colour dragged across, or a word typed, is one step for Undo. */
	const last = useRef({ what: "", at: 0 });
	const change = (part: Partial<RoomLook>, file: string | undefined = picture) => {
		const next: Draft = { look: withHue({ ...look, ...part }), ...(file ? { picture: file } : {}) };
		setLeaving(false);
		if (same(next, draft)) return;
		const { sign } = part, what = part.colour ? "colour" : sign?.is === "letters" && sign.text !== undefined ? "letters" : sign?.is === "picture" && sign.zoom ? "size" : "", now = Date.now();
		if (before.length === 0 || !what || what !== last.current.what || now - last.current.at > 700) setBefore([...before.slice(-49), draft]);
		last.current = { what, at: now };
		setDraft(next);
	};
	const close = () => { if (saving) return; if (changed && !leaving) setLeaving(true); else onClose(); };
	useEscapeKey(close);
	const save = async () => {
		if (saving) return;
		if (!changed) return onClose();
		setSaving(true);
		setProblem(null);
		try {
			await saveRoomLook(id, look, look.sign.is === "picture" ? picture : undefined);
			await onSaved();
			onClose();
		} catch (error) {
			setProblem((error as Error).message);
			setSaving(false);
		}
	};
	const another = () => {
		// One that looks as the door does now is no other one.
		const shown = (each: RoomLook) => `${each.colour} ${seenOn({ name, look: each })}`;
		let next = look, at = turn;
		do next = newRoomLook(name, ++at, id); while (shown(next) === shown(look) && at < turn + 8);
		setTurn(at);
		setLeaving(false);
		setBefore([...before.slice(-49), draft]);
		setDraft({ look: next, ...(picture ? { picture } : {}) });
	};
	const undo = () => { const one = before.at(-1); last.current = { what: "", at: 0 }; if (one) { setDraft(one); setBefore(before.slice(0, -1)); setLeaving(false); } };
	/** The room's door with other parts, as the choices show it. */
	const door = (part: Partial<RoomLook>, size: number) => { const other = withHue({ ...look, ...part }); return <RoomDoor id={id} name={name} look={other} size={size} picture={picture ?? pictureOf(id, other)} />; };
	return (
		<div className="room-settings-overlay sched-overlay door-editor-veil" onPointerDown={(event) => { if (event.target === event.currentTarget && !changed) onClose(); }}>
			<form ref={window_} className="sched-dialog door-editor" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={(event) => containTab(event, window_.current)} onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}>
				<header>
					<h2 id={titleId}>The picture of {name}</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={saving} onClick={close}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields door-editor-body">
					<div className="door-stand has-room-colour" style={lookColour(look)}>
						{door({}, 148)}
						{/* As small as it is seen all day. */}
						<div className="door-in-list">{door({}, 36)}<span>{name}</span></div>
						<div className="door-stand-do">
							{kind === "door" && <button type="button" className="rs-btn rs-btn-sm" onClick={another}>Suggest another</button>}
							<button type="button" className="rs-btn rs-btn-sm" disabled={before.length === 0} onClick={undo}>Undo</button>
						</div>
					</div>
					<div className="door-parts">
						<div className="door-kinds is-first" role="group" aria-label="What the room shows">{KINDS.map(([each, label]) => <button key={each} type="button" aria-pressed={kind === each} onClick={() => pickKind(each)}>{label}</button>)}</div>
						{kind === "picture" && <div className="door-panel"><OwnPicture look={look} shown={look.sign.is === "picture" ? picture ?? pictureOf(id, look) : undefined} onPick={(part, file) => change(part, file)} /></div>}
						{kind === "door" && <div className="door-panel">
							<section className="door-part"><h3>Colour</h3><Colours look={look} onPick={(colour) => change({ colour })} /></section>
							<section className="door-part"><h3>On the door</h3><OnTheDoor sign={look.sign} name={name} onPick={(sign) => change({ sign })} /></section>
						</div>}
					</div>
				</div>
				<footer>
					{problem ? <p className="sched-line is-bad" role="alert">{problem}</p> : leaving ? <p className="sched-line" role="status">This isn't saved. Press Cancel again to leave it.</p> : null}
					<button type="button" className="rs-btn" disabled={saving} onClick={close}>Cancel</button>
					<button type="submit" className="rs-btn rs-btn-primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
				</footer>
			</form>
		</div>
	);
}

function Colours({ look, picture, onPick }: { look: RoomLook; /** One to take the colour from. */ picture?: string | undefined; onPick: (colour: string) => void }) {
	return (
		<>
			<div className="door-colours">{DOOR_COLOURS.map(({ name, hex }) => <button key={hex} type="button" style={{ background: hex }} aria-label={said(name)} title={said(name)} aria-pressed={look.colour === hex} onClick={() => onPick(hex)} />)}</div>
			<div className="door-line">
				<label className="door-any"><input type="color" value={look.colour} onChange={(event) => onPick(event.target.value)} />Any colour</label>
				{picture && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void strongestColour(picture).then((colour) => { if (colour) onPick(colour); })}>Take it from the picture</button>}
			</div>
		</>
	);
}

const SIGNS = [["letters", "Letters"], ["symbol", "Symbol"], ["none", "Nothing"]] as const;
/** A word as it is looked for: small, without accents, so "Flugzeug", "île" and "ile" all find theirs. */
const plainWord = (words: string): string => words.toLowerCase().replace(/ß/g, "ss").replace(/œ/g, "oe").normalize("NFD").replace(/\p{M}/gu, "").replace(/[-\s]+/g, " ").trim();
/** Before a picture is saved it has no name yet; the server gives it one. */
const UNNAMED = "0000000000000000";

/** A picture of the person's own, which is the room's by itself, and the colour the room has beside it. */
function OwnPicture({ look, shown, onPick }: { look: RoomLook; /** The picture there is. */ shown: string | undefined; onPick: (part: Partial<RoomLook>, picture?: string) => void }) {
	const file = useRef<HTMLInputElement>(null), [problem, setProblem] = useState<string | null>(null), { sign } = look;
	const take = async (chosen: File | undefined) => {
		if (!chosen) return;
		setProblem(null);
		const made = await roomPictureOf(chosen);
		if (!made) return setProblem("This picture couldn't be opened. Try a PNG, JPG or SVG.");
		const colour = await strongestColour(made);
		// The room's colour goes with its picture; a grey one leaves it as it is.
		onPick({ sign: { is: "picture", at: UNNAMED, fill: true }, ...(colour && lch(colour).c > 0.04 ? { colour } : {}) }, made);
	};
	return (
		<>
			<div className="door-line">
				<button type="button" className="rs-btn" onClick={() => file.current?.click()}>{shown ? "Choose another" : "Choose a picture"}</button>
				<input ref={file} type="file" accept="image/*" hidden onChange={(event) => { void take(event.target.files?.[0]); event.target.value = ""; }} />
				{shown && sign.is === "picture" && <label className="door-zoom"><span>Size</span><input type="range" min="1" max="3" step="0.05" value={sign.zoom ?? 1} onChange={(event) => { const { zoom: _, ...rest } = sign, zoom = Number(event.target.value); onPick({ sign: zoom > 1 ? { ...rest, zoom } : rest }); }} /></label>}
			</div>
			<p className="sched-hint">It stays on this computer. No AI sees it.</p>
			{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
			{shown && <section className="door-part"><h3>Colour in the room</h3><Colours look={look} picture={shown} onPick={(colour) => onPick({ colour })} /></section>}
		</>
	);
}

function OnTheDoor({ sign, name, onPick }: { sign: Sign; name: string; onPick: (sign: Sign) => void }) {
	// Going to a symbol changes nothing on the door until one is picked.
	const [kind, setKind] = useState<Sign["is"]>(sign.is), [asked, setAsked] = useState("");
	useEffect(() => setKind(sign.is), [sign.is]);
	const pick = (next: Sign["is"]) => {
		setKind(next);
		if (next === "letters" && sign.is !== "letters") onPick({ is: "letters" });
		if (next === "none") onPick({ is: "none" });
	};
	const [called, setCalled] = useState<Readonly<Record<string, string>>>({});
	// Without them the English words still find.
	useEffect(() => { if (kind === "symbol") void import("../door-symbol-words").then((all) => setCalled(all.SYMBOL_WORDS), () => undefined); }, [kind]);
	const words = plainWord(asked), symbols = useDoorSymbols(kind === "symbol"), found = (symbols ?? []).filter(([symbol, tags]) => {
		// A short word only where one begins: "île" is not in "file", nor "bici" in "forbici".
		const all = ` ${symbol} ${tags} ${plainWord(called[symbol] ?? "")} ${plainWord(said(symbol))}`;
		return words.split(" ").every((word) => all.includes(word.length > 4 ? word : ` ${word}`));
	});
	return (
		<>
			<div className="door-kinds" role="group" aria-label="What is on the door">{SIGNS.map(([is, label]) => <button key={is} type="button" aria-pressed={kind === is} onClick={() => pick(is)}>{label}</button>)}</div>
			{kind === "letters" && <label className="sched-field door-letters"><span>Up to three letters. Leave it empty to take them from the room's name.</span><input className="sched-input" type="text" value={(sign.is === "letters" ? sign.text : undefined) ?? signLetters(sign, name)} maxLength={6} autoComplete="off" onChange={(event) => onPick({ is: "letters", text: signText(event.target.value) })} /></label>}
			{kind === "symbol" && <>
				<input className="sched-input" type="search" aria-label="Find a symbol" placeholder="Find a symbol, such as tooth or plane" value={asked} onChange={(event) => setAsked(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
				<div className="door-symbols">{found.map(([symbol, , path]) => <button key={symbol} type="button" aria-label={said(symbol)} title={said(symbol)} aria-pressed={sign.is === "symbol" && sign.name === symbol} onClick={() => onPick({ is: "symbol", name: symbol })}><svg viewBox="0 0 256 256" aria-hidden="true"><path d={path} fill="currentColor" /></svg></button>)}</div>
				{symbols && found.length === 0 && <p className="sched-hint">No symbol for that. Try another word, or use letters.</p>}
			</>}
		</>
	);
}
