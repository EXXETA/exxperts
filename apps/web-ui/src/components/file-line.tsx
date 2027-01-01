import { fmtMemoryMoment, lineDay } from "../memory-surface-copy";
import { clockTime } from "../clock";
import { plural, t } from "../words";

export function humanSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A room's file as its row and its viewer name it: ".md" says nothing to most people, and the file keeps it. */
export const shownFileName = (name: string): string => name.replace(/^(.+)\.md$/i, "$1");

/** A file's name on one line. Where it is too long its middle goes: the last letters and the ending often tell two versions apart. */
export function CutName({ name: whole, className, title }: { name: string; className: string; title?: string }) {
	const name = shownFileName(whole), dot = name.lastIndexOf("."), at = (dot > 0 && name.length - dot < 7 ? dot : name.length) - 4;
	if (name.length < 20) return <span className={className} title={title}>{name}</span>;
	return <span className={`${className} name-cut`} title={title}><span>{name.slice(0, at)}</span><span>{name.slice(at)}</span></span>;
}

const dayKey = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

/** A file's second line: its size, then who made or added it and the day, whichever of them is known; the minute on hover. */
export function FileLine({ bytes, count = 1, did, at, timed = false, short = false, className }: { bytes?: number; /** How many files the row stands for. */ count?: number; /** "Added by you", "Made by the room"; the day alone without it. */ did?: string; at?: number; /** With the minute for today's, where the newest is looked for. */ timed?: boolean; /** At a row's end the hour alone, or the day: the rest on hover, and for who can't see it. */ short?: boolean; className?: string }) {
	const when = at !== undefined && Number.isFinite(at) ? new Date(at) : null;
	const named = when ? lineDay(dayKey(when)) : "";
	const isToday = named === t("today");
	const day = when && timed && isToday ? t("today {time}", { time: clockTime(when.toISOString()) }) : named;
	const said = did ? (day ? `${did}, ${day}` : did) : day.charAt(0).toUpperCase() + day.slice(1);
	const parts = [count > 1 ? plural(count, "{n} file|{n} files") : "", bytes === undefined ? "" : humanSize(bytes), said].filter(Boolean);
	if (parts.length === 0) return null;
	if (short && when) {
		const all = parts.join(" · ");
		return <span className="file-line" title={[all, fmtMemoryMoment(when.getTime())].join("\n")}><span aria-hidden="true">{isToday ? clockTime(when.toISOString()) : day.charAt(0).toUpperCase() + day.slice(1)}</span><span className="sr-only">{all}</span></span>;
	}
	return <span className={`file-line${className ? ` ${className}` : ""}`} title={when ? fmtMemoryMoment(when.getTime()) : undefined}>{parts.join(" · ")}</span>;
}
