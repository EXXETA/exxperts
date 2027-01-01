import { useEffect, useState } from "react";
import { isTouchScreen } from "../platform";

const two = (n: number) => String(n).padStart(2, "0");

/** "9", "930", "9:30", "9.30 pm" and "21:30" as "09:00" and so on; null where it is no time. */
export function readTime(typed: string): string | null {
	const match = /^\s*(\d{1,2})(?:[:.h ]?(\d{2}))?\s*([ap])?\.?m?\.?\s*$/i.exec(typed);
	if (!match) return null;
	const half = match[3]?.toLowerCase();
	let hour = Number(match[1]);
	const minute = Number(match[2] ?? 0);
	if (half && (hour < 1 || hour > 12)) return null;
	if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
	return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : null;
}

/**
 * A time of day, shown on 24 hours like every value in a field, and read on either clock: the browser's own field follows
 * the computer's language instead. The up and down keys move it by a quarter of an hour. A phone keeps its own wheel.
 */
export function TimeField({ value, onChange, className }: { /** "08:30", or "" while it is no time. */ value: string; onChange: (time: string) => void; className?: string }) {
	const [typed, setTyped] = useState(value);
	// Half a time while it is being typed is not wrong yet.
	const [typing, setTyping] = useState(false);
	useEffect(() => { if (value && value !== readTime(typed)) setTyped(value); }, [value]);
	if (isTouchScreen()) return <input className={className} type="time" aria-label="Time" value={value} onChange={(event) => onChange(event.target.value)} />;
	const step = (by: number) => {
		const [hour, minute] = (value || "00:00").split(":").map(Number);
		const at = ((by > 0 ? Math.floor((hour! * 60 + minute!) / 15) + 1 : Math.ceil((hour! * 60 + minute!) / 15) - 1) * 15 + 1440) % 1440;
		const next = `${two(Math.floor(at / 60))}:${two(at % 60)}`;
		setTyped(next);
		onChange(next);
	};
	return (
		<input className={className} type="text" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="08:00" aria-label="Time" aria-invalid={(!typing && !!typed.trim() && readTime(typed) === null) || undefined} value={typed}
			onChange={(event) => { setTyped(event.target.value); onChange(readTime(event.target.value) ?? ""); }}
			onFocus={(event) => { setTyping(true); event.currentTarget.select(); }}
			onBlur={() => { setTyping(false); if (value) setTyped(value); }}
			onKeyDown={(event) => { if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return; event.preventDefault(); step(event.key === "ArrowUp" ? 1 : -1); }} />
	);
}
