// The monthly spending limit: its list on the Usage page, where it is set, and a room's notice once most of it is
// used or all of it.

import { useKeptState } from "./kept-state";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { MonthPace } from "../../../web-server/src/spending-pace";
import { limitMoney, SPENDING_NEAR } from "../../../web-server/src/spending-limit-words";
import { apiFetch, COMES_LAST, serverSentence } from "../api";
import { appRouteHash } from "../app-route";
import { usePageMark } from "../page-marks";
import { useRemoteClientContext } from "../remote-client-context";
import { type Guessed, guessedLine, sumWords } from "../usage-words";
import { pollWhileShown } from "../visible-poll";
import { CloseIcon, RoomsIcon } from "./icons";
import { List, ListRow } from "./list-row";
import { Pick } from "./pick";
import { RoomDoor } from "./room-door";
import { listOf, plural, said, t } from "../words";
import { dayLocale } from "../person-locale";

interface Spent { cost: number; about: boolean; unpriced: string[]; guessed?: Guessed[] }
interface LimitRow { id: string | null; name: string; limit: number | null; spent: Spent | null }
type LimitAnswer =
	| { state: "limit-unreadable" }
	| { state: "ok" | "usage-unreadable"; resets: number | null; unknownBilling: boolean; pace: MonthPace | null; plan: boolean; payable: boolean; suggested: number | null; all: Omit<LimitRow, "id" | "name">; rooms: (LimitRow & { id: string })[] };

export const LIMIT_COUNTS_LINE = "Once it is reached, what is paid per use waits until next month. Monthly plans don't count.";
export const LIMIT_UNREADABLE_LINE = "Your limits can't be read, so nothing that costs money runs. Setting or removing one starts all over: any limit you had for a room is gone then.";
export const LIMIT_USAGE_UNREADABLE_LINE = "What you spent this month can't be read, so nothing that costs money runs while a limit is set.";
export const LIMIT_AT_COMPUTER_LINE = "You can change the limit on your computer.";

const levelOf = (spent: Spent | null, limit: number | null): "" | "is-near" | "is-reached" => {
	const part = spent && limit ? spent.cost / limit : 0;
	return part >= 1 ? "is-reached" : part >= SPENDING_NEAR ? "is-near" : "";
};

/** "exxperts can't see what Kimi K2.5 costs": what the total leaves out, never shown as free. With a limit set it says too what that means for it; `only`: nothing used has a price. */
export function unpricedLine(names: readonly string[], limited: boolean, only = false): string {
	const shown = listOf(names.length > 2 ? [...names.slice(0, 2), plural(names.length - 2, "{n} more|{n} more")] : names);
	const one = names.length === 1;
	if (only) return one ? `exxperts can't see what ${shown} costs, so a limit can't count it.` : `exxperts can't see what ${shown} cost, so a limit can't count them.`;
	return one
		? `exxperts can't see what ${shown} costs, so it isn't counted here.${limited ? " It waits only once other paid use reaches the limit." : ""}`
		: `exxperts can't see what ${shown} cost, so they aren't counted here.${limited ? " They wait only once other paid use reaches the limit." : ""}`;
}

function spentWords(spent: Spent | null, limit: number): string {
	if (!spent) return `Limit ${limitMoney(limit)}`;
	const unpriced = spent.unpriced.length > 0;
	// Nothing with a price was used, or next to nothing: no sum to hold against the limit, and the line under the list says why.
	if (spent.cost < 0.01 && unpriced) return `Limit ${limitMoney(limit)}`;
	return t("{spent} of {limit}", { spent: sumWords({ cost: spent.cost, told: !spent.about, unpriced, guessed: spent.guessed }), limit: limitMoney(limit) });
}

/** An amount as people type it: "20", "$20" or "12,50". */
export function typedAmount(text: string): number | null {
	const plain = text.trim().replace(/^\$\s*|\s*\$$/g, "").replace(/^(\d+),(\d{1,2})$/, "$1.$2").replace(/,(?=\d{3}(?:\D|$))/g, "");
	const amount = /^\d+(?:\.\d{1,2})?$/.test(plain) ? Number(plain) : NaN;
	return amount >= 0.01 && amount <= 1_000_000 ? amount : null;
}

/** The amount to type, with its ways on; the row it stands in goes back to its words after. */
function AmountForm({ label, limit, suggested, onSave, onCancel }: { label: string; limit: number | null; /** A round sum an ordinary month stays under: there to be kept or typed over. */ suggested: number | null; onSave: (limit: number | null) => Promise<string | null>; onCancel: () => void }) {
	const [text, setText] = useState(limit === null ? (suggested === null ? "" : String(suggested)) : String(limit));
	const [saving, setSaving] = useState(false);
	const [refused, setRefused] = useState<string | null>(null);
	const save = async (next: number | null) => {
		setSaving(true);
		const why = await onSave(next);
		setSaving(false);
		setRefused(why);
	};
	const submit = (event: FormEvent) => {
		event.preventDefault();
		const amount = typedAmount(text);
		if (amount === null) return setRefused("Type an amount above zero, such as 20.");
		void save(amount);
	};
	return (
		<form className="usage-limit-form" onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
			<label><span aria-hidden="true">$</span><input type="text" inputMode="decimal" autoFocus onFocus={(event) => event.target.select()} value={text} aria-label={label} aria-invalid={refused !== null} placeholder="20" onChange={(event) => { setText(event.target.value); setRefused(null); }} /></label>
			<button type="submit" className="rs-btn rs-btn-sm rs-btn-primary" disabled={saving}>Save</button>
			{limit !== null && <button type="button" className="rs-btn rs-btn-sm" disabled={saving} onClick={() => void save(null)}>Remove limit</button>}
			<button type="button" className="rs-btn rs-btn-sm" disabled={saving} onClick={onCancel}>Cancel</button>
			{refused && <p role="alert">{refused}</p>}
		</form>
	);
}

/** The month's paid use and its limits, and the way to save one: null once it is saved, else why it isn't. */
export interface MonthLimits { answer: LimitAnswer | null; /** It answered once, or failed to. */ asked: boolean; save: (room: string | null, limit: number | null) => Promise<string | null> }

/** The room under Settings asks again once a limit was set there: its notice may no longer hold. */
const onLimitSaved = new Set<() => void>();

/** Read once for the page: an AI's tab and the list of limits say the same. */
export function useMonthLimits(): MonthLimits {
	const [answer, setAnswer] = useKeptState<LimitAnswer | null>("month-limits", null);
	const [done, setDone] = useState(answer !== null);
	const asked = useRef(0);
	const read = useCallback(async () => {
		const mine = ++asked.current;
		const response = await apiFetch("/api/usage/limit").catch(() => null);
		const next = response?.ok ? await response.json() as LimitAnswer : null;
		if (mine !== asked.current) return;
		if (next) setAnswer(next);
		setDone(true);
	}, []);
	useEffect(() => {
		const stop = pollWhileShown(() => void read(), 15_000);
		return () => { asked.current += 1; stop(); };
	}, [read]);
	// Only where the page has said that the limits can't be read, and that a new one starts all over.
	const unreadable = answer?.state === "limit-unreadable";
	const save = useCallback(async (room: string | null, limit: number | null): Promise<string | null> => {
		const response = await apiFetch("/api/usage/limit", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ room, limit, ...(unreadable ? { startOver: true } : {}) }) }).catch(() => null);
		if (!response?.ok) return serverSentence(await response?.json().catch(() => null)) ?? "The limit could not be saved. Try again.";
		for (const ask of onLimitSaved) ask();
		await read();
		return null;
	}, [read, unreadable]);
	return { answer, asked: done, save };
}

/** Whether a limit, of all rooms or of one, is near or reached. */
export function limitLevel(answer: LimitAnswer | null): "" | "near" | "reached" {
	if (!answer) return "";
	if (answer.state !== "ok") return "reached";
	const levels = [answer.all, ...answer.rooms].map(({ spent, limit }) => levelOf(spent, limit));
	return levels.includes("is-reached") ? "reached" : levels.includes("is-near") ? "near" : "";
}

/** No limit is set and nothing used so far has a price: a limit is the last thing to know then, not the first. */
export const countsNothing = (answer: LimitAnswer | null): boolean =>
	answer?.state === "ok" && [answer.all, ...answer.rooms].every(({ limit }) => limit === null) && answer.all.spent?.cost === 0 && answer.all.spent.unpriced.length > 0;

/**
 * The Usage page's list of limits: what paid use cost this month against each, and where they are set.
 * `said`: the words over it, which it doesn't say again. `only`: with nothing paid per use yet, it stands only where something could be, a limit is set, or it can't be read.
 */
export function MonthlyLimit({ limits, only, said: above = "" }: { limits: MonthLimits; only?: "wanted"; said?: string }) {
	const { answer } = limits;
	const [editing, setEditing] = useState<string | null | undefined>(undefined);
	// The keys go back to the button that opened the amount.
	const [edited, setEdited] = useState<string | null | undefined>(undefined);
	const close = () => { setEdited(editing); setEditing(undefined); };
	const readOnly = useRemoteClientContext().remote;
	if (!answer) return null;
	const known = answer.state === "limit-unreadable" ? null : answer;
	const all: LimitRow = { id: null, name: t("All rooms"), limit: known?.all.limit ?? null, spent: known?.all.spent ?? null };
	const rooms = known?.rooms ?? [];
	// A room being given its first limit has its row already.
	const rows = [all, ...rooms.filter((room) => room.limit !== null || room.id === editing)];
	const isSet = rows.some((row) => row.limit !== null);
	if (only === "wanted" && known && !isSet && !known.payable) return null;
	const save = async (room: string | null, limit: number | null): Promise<string | null> => {
		const why = await limits.save(room, limit);
		if (why === null) close();
		return why;
	};
	const free = rooms.filter((room) => !rows.includes(room)).sort((a, b) => a.name.localeCompare(b.name));
	const atLimit = rows.filter((row) => levelOf(row.spent, row.limit) === "is-reached");
	const resets = known?.resets ? new Date(known.resets).toLocaleDateString(dayLocale(), { day: "numeric", month: "long" }) : null;
	const unpriced = [...new Set((all.spent ? [all] : rows).flatMap((row) => row.spent?.unpriced ?? []))];
	const guessed = (all.spent ? [all] : rows).flatMap((row) => row.spent?.guessed ?? []);
	const wrong = !known ? LIMIT_UNREADABLE_LINE : known.state === "usage-unreadable" && isSet ? LIMIT_USAGE_UNREADABLE_LINE : null;
	// Nothing used has a price: the one thing to know about a limit here is that it can't count this.
	const uncounted = !isSet && editing === undefined && unpriced.length > 0 && all.spent?.cost === 0;
	const line = wrong ?? (atLimit.length > 0
		? atLimit.some((row) => row.id === null) ? t("Your limit is reached. What costs money waits until {day}, or until you raise it.", { day: resets ?? "" })
			: atLimit.length === 1 ? t("The limit of {name} is reached. What costs money there waits until {day}, or until you raise it.", { name: atLimit[0]!.name, day: resets ?? "" })
			: t("The limit of {count} rooms is reached. What costs money there waits until {day}, or until you raise it.", { count: atLimit.length, day: resets ?? "" })
		: uncounted ? unpricedLine(unpriced, false, true) : LIMIT_COUNTS_LINE);
	const guess = guessed.length > 0 ? guessedLine(guessed) : "";
	const notes = [!above.includes(guess) && guess, unpriced.length > 0 && !uncounted && unpricedLine(unpriced, isSet), known?.unknownBilling && "Some of this month's use doesn't say how it was paid, so it isn't counted.", readOnly && LIMIT_AT_COMPUTER_LINE].filter(Boolean).join(" ");
	const side = !readOnly && free.length > 0 && <Pick label="Limit one room" value={null} empty="Limit one room" choices={free.map((room) => ({ value: room.id!, label: room.name, mark: <RoomDoor id={room.id!} name={room.name} size={16} /> }))} onPick={setEditing} />;
	return (
		<List className="use-limit" label="Monthly limit" side={side}>
			{rows.map((row) => {
				const level = levelOf(row.spent, row.limit), whose = row.id === null ? "all rooms" : row.name, part = row.limit !== null && row.spent ? row.spent.cost / row.limit : null;
				return (
					<ListRow
						key={row.id ?? ""}
						className={level || undefined}
						lead={row.id === null ? <span className="use-lead"><RoomsIcon /></span> : <RoomDoor id={row.id} name={row.name} size={20} />}
						title={row.name}
						end={editing === row.id ? undefined : <>
							{part !== null && <span className={`use-full${level ? " is-near" : ""}`} role="progressbar" aria-label={`${row.name}: used of the limit`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.floor(part * 100))}><i style={{ width: `${Math.min(100, part * 100)}%` }} /></span>}
							<span className="use-of">{row.limit === null ? "None" : spentWords(row.spent, row.limit)}</span>
						</>}
						control={!readOnly && editing !== row.id && <>
							{!known && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void save(null, null)}>Remove limit</button>}
							<button type="button" className="rs-btn rs-btn-sm" autoFocus={row.id === edited} aria-label={row.limit === null ? `Set a limit for ${whose}` : `Change the limit for ${whose}`} onClick={() => setEditing(row.id)}>{row.limit === null ? "Set a limit" : "Change"}</button>
						</>}
					>
						{editing === row.id && <AmountForm label={`Monthly limit for ${whose}, in dollars`} limit={known ? row.limit : null} suggested={row.id === null && known ? known.suggested : null} onSave={(limit) => save(row.id, limit)} onCancel={close} />}
					</ListRow>
				);
			})}
			<li className={`use-note${wrong || atLimit.length > 0 ? " is-near" : ""}`} role={wrong || atLimit.length > 0 ? "status" : undefined}>{line}{notes && ` ${notes}`}</li>
		</List>
	);
}

interface Notice { level: "near" | "reached"; key: string; text: string }
const DISMISSED = "exxperts.spending-notice-dismissed";

function dismissedKey(): string | null {
	try { return localStorage.getItem(DISMISSED); } catch { return null; }
}

/** Above a room's message box: most of a limit is used, or all of it. Asked as the room opens, after each answer, and now and then. */
export function SpendingNotice({ roomId, answering = false, refused = null, still = false }: { roomId: string; answering?: boolean; /** A message the limit just held back: said at once, until the server is asked again. */ refused?: { text: string; at: number } | null; /** In the frame of a room that opens: as last read. */ still?: boolean }) {
	const { remote, sharedServer } = useRemoteClientContext();
	const [notice, setNotice] = useKeptState<Notice | null>(`spending notice ${roomId}`, null);
	const [dismissed, setDismissed] = useState(dismissedKey);
	const markRef = usePageMark("limit");
	useEffect(() => {
		if (sharedServer || answering || still) return;
		let current = true;
		const ask = () => {
			apiFetch(`/api/persistent-agents/${encodeURIComponent(roomId)}/spending`, COMES_LAST)
				.then(async (response) => (response.ok ? await response.json() as { notice: Notice | null } : null))
				.then((next) => { if (current && next) setNotice(next.notice); })
				.catch(() => {});
		};
		const stop = pollWhileShown(ask, 60_000);
		onLimitSaved.add(ask);
		return () => { current = false; stop(); onLimitSaved.delete(ask); };
	}, [roomId, answering, sharedServer, still]);
	useEffect(() => { if (refused) setNotice({ level: "reached", key: refused.text, text: refused.text }); }, [refused]);
	// A reached limit stays said until it is raised; the warning goes for the month once it is read.
	if (!notice || sharedServer || (notice.level === "near" && dismissed === notice.key)) return null;
	const dismiss = () => {
		setDismissed(notice.key);
		try { localStorage.setItem(DISMISSED, notice.key); } catch { /* it comes back with the next visit */ }
	};
	return (
		<div ref={markRef} className={`room-workspace-nudge spending-notice is-${notice.level}`} role="status">
			<span className="room-workspace-nudge-text">{said(notice.text)}{remote ? ` ${LIMIT_AT_COMPUTER_LINE}` : ""}</span>
			<div className="room-workspace-nudge-actions">
				{!remote && <a className="rs-btn rs-btn-sm" href={appRouteHash({ screen: "dashboard" })}>{notice.level === "reached" ? "Raise the limit" : "See usage"}</a>}
				{notice.level === "near" && <button className="rs-btn rs-btn-icon rs-btn-sm room-workspace-nudge-dismiss" type="button" aria-label="Dismiss" title="Dismiss" onClick={dismiss}><CloseIcon size={14} /></button>}
			</div>
		</div>
	);
}
