import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { NOT_COMPARED, nothingToCompare, ONE_ROOM_SAYS, type RoundTable, type RoundTablePoint, type RoundTableSeat, roundTableText, seatName, THE_COMPARISON, THEY_AGREE, THEY_DISAGREE } from "../../../web-server/src/round-table";
import { showWords } from "../show-words";
import { CopyButton } from "./CopyButton";
import { MarkdownRenderer } from "./Markdown";
import { listOf, said, t } from "../words";

/** From this height an answer folds, so the rooms stay side by side and what they say together stays near. */
const FOLD_PX = 260;

/**
 * Several rooms' answers to one question, side by side, and under them where they agree, where they disagree and who
 * said what (round-table.ts). A room named there is a way to its answer, with the words it says so in marked.
 */
export function RoundTableView({ table, onSkip, onOpenRoom }: { table: RoundTable; onSkip?: (what: string) => void; onOpenRoom?: (roomId: string) => void }) {
	const [shown, setShown] = useState<{ roomId: string; words: string; at: number } | null>(null);
	const show = useCallback((roomId: string, words: string) => setShown((was) => ({ roomId, words, at: (was?.at ?? 0) + 1 })), []);
	const ended = !table.seats.some((seat) => seat.state === "asking") && table.comparing !== "running" && table.comparing !== "waiting";
	return (
		<div className="round-table">
			<div className="round-table-seats" data-wide={table.seats.length === 2 || table.seats.length === 4 || undefined}>
				{table.seats.map((seat) => <Seat key={seat.roomId} seat={seat} shown={shown?.roomId === seat.roomId ? shown : null} onSkip={onSkip} onOpenRoom={onOpenRoom} />)}
			</div>
			<Comparison table={table} onShow={show} onSkip={onSkip} />
			{ended && table.seats.some((seat) => seat.state === "answered") && <div className="round-table-foot"><CopyButton text={roundTableText(table)} what="all answers" /></div>}
		</div>
	);
}

function Seat({ seat, shown, onSkip, onOpenRoom }: { seat: RoundTableSeat; shown: { words: string; at: number } | null; onSkip?: (what: string) => void; onOpenRoom?: (roomId: string) => void }) {
	const card = useRef<HTMLElement>(null), words = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);
	useEffect(() => {
		const node = words.current;
		if (!node) return;
		const measure = () => setLong(node.scrollHeight > FOLD_PX + 40);
		measure();
		const sizes = new ResizeObserver(measure);
		for (const child of [node, ...node.children]) sizes.observe(child);
		return () => sizes.disconnect();
	}, [seat.text !== ""]);
	// The comparison names this room: its answer opens whole, and the words show in it.
	useEffect(() => {
		if (!shown) return;
		setOpen(true);
		const frame = requestAnimationFrame(() => { if (card.current && words.current) showWords(card.current, words.current, shown.words); });
		return () => cancelAnimationFrame(frame);
	}, [shown]);
	const asking = seat.state === "asking";
	const folded = long && !open;
	return (
		<section className={`round-table-seat is-${seat.state}`} aria-label={seat.name} aria-busy={asking} ref={card}>
			<header>
				{onOpenRoom ? <button type="button" className="round-table-name" title={`Open ${seat.name}`} onClick={() => onOpenRoom(seat.roomId)}>{seat.name}</button> : <span className="round-table-name">{seat.name}</span>}
				{asking && onSkip && <button type="button" className="round-table-skip" title={`Go on without ${seat.name}`} aria-label={`Skip ${seat.name}`} onClick={() => onSkip(seat.roomId)}>Skip</button>}
			</header>
			{seat.text ? (
				<div className={`round-table-words${folded ? (asking ? " is-writing" : " is-folded") : ""}`} ref={words}><div className="md"><MarkdownRenderer answer>{seat.text}</MarkdownRenderer></div></div>
			) : asking && <div className="round-table-waits"><p className="round-table-line">Reading its memory</p><i /><i /><i /></div>}
			{seat.line && <p className="round-table-line">{said(seat.line)}</p>}
			{long && !asking && <button type="button" className="round-table-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>}
		</section>
	);
}

function Comparison({ table, onShow, onSkip }: { table: RoundTable; onShow: (roomId: string, words: string) => void; onSkip?: (what: string) => void }) {
	const { summary, comparing } = table;
	const line = said(comparing === "failed" ? NOT_COMPARED : nothingToCompare(table) ?? "");
	if (comparing === "running") return <p className="round-table-line is-comparing" role="status"><span>Comparing the answers</span>{onSkip && <button type="button" className="round-table-skip" aria-label="Skip comparing" onClick={() => onSkip(THE_COMPARISON)}>Skip</button>}</p>;
	if (!summary) return line ? <p className="round-table-line" role="status">{line}</p> : null;
	const room = (one: RoundTablePoint["said"][number]) => <button key={one.roomId} type="button" className="round-table-who" title={one.words ? `"${one.words}"` : `Show what ${seatName(table, one.roomId)} says`} onClick={() => onShow(one.roomId, one.words)}>{seatName(table, one.roomId)}</button>;
	const part = (title: string, kind: string, points: readonly RoundTablePoint[], body: (point: RoundTablePoint) => ReactNode) => points.length > 0 && (
		<div className={`round-table-part is-${kind}`}>
			<h4>{said(title)}</h4>
			<ul>{points.map((point, at) => <li key={at}>{body(point)}</li>)}</ul>
		</div>
	);
	const named = (point: RoundTablePoint) => <>{point.text} <span className="round-table-whos">{point.said.map(room)}</span></>;
	return (
		<section className="round-table-summary" aria-label={t("{rooms}, compared", { rooms: listOf(table.seats.filter((seat) => seat.state === "answered").map((seat) => seat.name)) })}>
			{summary.short && <p className="round-table-short">{summary.short}</p>}
			{/* Where they differ needs the person; where they agree doesn't. */}
			{part(THEY_DISAGREE, "differ", summary.differ, (point) => (
				<>
					<b>{point.text}</b>
					<dl>{point.said.map((one) => <div key={one.roomId}><dt>{room(one)}</dt>{one.words && <dd>“{one.words}”</dd>}</div>)}</dl>
				</>
			))}
			{part(THEY_AGREE, "agree", summary.agree, named)}
			{part(ONE_ROOM_SAYS, "alone", summary.alone, named)}
			{summary.silent.length > 0 && <p className="round-table-line">{`Nothing on this: ${listOf(summary.silent.map((id) => seatName(table, id)))}.`}</p>}
		</section>
	);
}
