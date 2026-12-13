import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { apiFetch } from "../api";
import { shownRoomName } from "../../../web-server/src/room-name";
import { appRouteHash } from "../app-route";
import { modelDisplayName, providerDisplayName, splitProviderLabel } from "../model-names";
import { costWords, priceWords, SHARED_USAGE_EMPTY, SHARED_USAGE_UNREADABLE, type CostOf } from "../usage-words";
import { pollWhileShown } from "../visible-poll";
import { Choices } from "./choices";
import { ChevronDownIcon } from "./icons";

/** What answered, as the server lists it: the account and the model. */
interface SourceAnswer { provider?: string; authType?: "oauth" | "api_key"; model?: string; modelLabel?: string; modelName?: string }
/** The server's sums: the start of the hour, the place of its room and of its source, answers, tokens, and the cost of what is paid per use and where its price is from. */
type SumAnswer = [hour: number, room: number, source: number, answers: number, tokens: number, cost?: number, pricedAt?: "turn" | "today" | "none"];
interface UsageAnswer { at: string; rooms: { id: string; name: string | null }[]; sources: SourceAnswer[]; sums: SumAnswer[] }

/** What answered, with its account. */
interface Source { key: string; provider: string; paid: Account["paid"]; label?: string; group: string; model: string }
/** A room's use of one model in one hour. */
interface Sum { hour: number; day: number; room: string; source: Source; answers: number; tokens: number; cost: number; about: boolean; unpriced: boolean }
/** Oldest first. `rooms`: the names of the rooms there are. */
interface Usage { at: string; rooms: ReadonlyMap<string, string>; sums: Sum[] }

/** The days shown: a number of days up to today, all of them, or two days picked in the calendar, both included. */
type Time = "7" | "30" | "all" | { from: number; to: number };
const TIMES: Record<"7" | "30" | "all", string> = { "7": "7 days", "30": "30 days", all: "All time" };
const DAY = 86_400_000;
const SHOWN = 5;
/** The log's name for questions over all rooms: they belong to none. */
const ASK_YOUR_ROOMS = "hivemind:memory";

const answersOf = (count: number) => `${count.toLocaleString()} ${count === 1 ? "answer" : "answers"}`;
const midnight = (ts: number, daysBack = 0) => { const day = new Date(ts); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - daysBack); return day.getTime(); };

// ChatGPT and Copilot are only ever subscriptions, so their older lines are too; how any other older line was paid is unknown.
const SUBSCRIPTION_BY_LABEL: Record<string, string> = { "ChatGPT Plus/Pro": "openai-codex", "OpenAI / ChatGPT subscription": "openai-codex", "GitHub Copilot": "github-copilot" };
const SUBSCRIPTIONS = new Set(Object.values(SUBSCRIPTION_BY_LABEL));

interface Account extends CostOf { key: string; name: string; answers: number }

/** The account that answered: its key, how it is paid, and whose it is. */
function sourceOf(answer: SourceAnswer): Source {
	const label = splitProviderLabel(answer.modelLabel ?? "")?.provider;
	const provider = answer.provider ?? SUBSCRIPTION_BY_LABEL[label ?? ""] ?? "";
	const paid = answer.authType === "api_key" ? "use" : answer.authType === "oauth" || SUBSCRIPTIONS.has(provider) ? "subscription" : "unknown";
	// A gateway removed and added again is still the same one to the person: they count together, by name.
	const own = provider === "openai-compatible" || provider.startsWith("gateway-");
	return { key: paid === "unknown" ? paid : `${paid} ${own && label ? label : provider}`, provider, paid, ...(label ? { label } : {}), group: groupOf(provider, paid, label), model: answer.modelName || modelDisplayName(answer) };
}

/** Whose account it is: OpenAI's, Claude's, or a gateway; a subscription and a key there belong together. */
function groupOf(provider: string, paid: Account["paid"], label: string | undefined): string {
	if (paid === "unknown") return "";
	// A provider the app has no name for was added by the person: a gateway.
	if (provider === "openai-compatible" || provider.startsWith("gateway-") || providerDisplayName(provider) === provider) return "Gateways";
	if (provider === "openai" || provider === "openai-codex") return "OpenAI";
	if (provider === "anthropic") return "Claude";
	return providerDisplayName(provider) || label || provider;
}

function usageOf({ at, rooms, sources, sums }: UsageAnswer): Usage {
	const from = sources.map(sourceOf), days = new Map<number, number>();
	const dayOf = (hour: number) => { let day = days.get(hour); if (day === undefined) days.set(hour, (day = midnight(hour))); return day; };
	return {
		at,
		rooms: new Map(rooms.flatMap(({ id, name }) => (name === null ? [] : [[id, shownRoomName(name) || id] as const]))),
		sums: sums.map(([hour, room, source, answers, tokens, cost = 0, pricedAt]) => ({ hour, day: dayOf(hour), room: rooms[room]!.id, source: from[source]!, answers, tokens, cost, about: pricedAt === "today", unpriced: pricedAt === "none" })).sort((a, b) => a.hour - b.hour),
	};
}

const isAccount = ({ source }: Sum, picked: string): boolean => picked === source.key || picked === `group ${source.group}`;
const answersIn = (sums: readonly Sum[]): number => sums.reduce((count, sum) => count + sum.answers, 0);

interface AccountOption { key: string; name: string; under?: boolean }

/** The accounts to choose from: a group with more than one gets a row of its own, so deleted keys and gateways never pile up at the top. */
function accountChoices(sums: readonly Sum[]): AccountOption[] {
	const groups = new Map<string, Set<string>>();
	for (const { source } of sums) if (source.group) groups.set(source.group, (groups.get(source.group) ?? new Set()).add(source.key));
	const used = accountsOf(sums);
	const placed = new Set<string>();
	const options: AccountOption[] = [];
	for (const account of used) {
		if (placed.has(account.key)) continue;
		const [group, keys] = [...groups].find(([, all]) => all.has(account.key)) ?? ["", new Set([account.key])];
		const inside = used.filter((one) => keys.has(one.key));
		inside.forEach((one) => placed.add(one.key));
		if (inside.length < 2) { options.push({ key: account.key, name: account.name }); continue; }
		options.push({ key: `group ${group}`, name: group });
		for (const one of inside) {
			const twins = inside.filter((other) => other.name === one.name).length > 1;
			options.push({ key: one.key, name: twins ? (one.paid === "subscription" ? "Subscription" : "API key") : one.name, under: true });
		}
	}
	return options;
}

/** The accounts shown: those of unknown billing only when no other answered. */
function accountsOf(sums: readonly Sum[]): Account[] {
	const all = everyAccount(sums);
	const known = all.filter((account) => account.paid !== "unknown");
	return (known.length ? known : all).sort((a, b) => b.answers - a.answers || b.cost - a.cost);
}

function everyAccount(sums: readonly Sum[]): Account[] {
	const accounts = new Map<string, Account>();
	for (const sum of sums) {
		const { key, provider, paid, label } = sum.source;
		let account = accounts.get(key);
		if (!account) accounts.set(key, (account = { key, name: "", paid, answers: 0, cost: 0, about: false, unpriced: false }));
		// A gateway goes by the name its owner gave it, which only its models' labels hold.
		const known = provider === "openai-compatible" ? provider : providerDisplayName(provider);
		account.name ||= paid === "unknown" ? "Earlier use" : known !== provider ? known : label ?? "";
		account.answers += sum.answers;
		account.cost += sum.cost;
		account.about ||= sum.about;
		account.unpriced ||= sum.unpriced;
	}
	return [...accounts.values()].map((account) => ({ ...account, name: account.name || account.key.split(" ")[1] || "Other" }));
}

/** One card: what it is about, the one thing to know, a line about it, and the picture. */
function Card({ about, figure, line, className, children }: { about: string; figure: ReactNode; line?: ReactNode; className?: string; children: ReactNode }) {
	return (
		<section className={`usage-card${className ? ` ${className}` : ""}`}>
			<h2>{about}</h2>
			<p className="usage-figure">{figure}</p>
			{line && <p className="usage-line">{line}</p>}
			{children}
		</section>
	);
}

interface Bar { start: number; name: string; short: string; count: number }
interface Bars { weekly: boolean; bars: Bar[] }

/** The bars from one day to another: a day each, or a week each once that many days no longer fit. */
function barsOf(sums: readonly Sum[], from: number, to: number): Bars {
	const today = midnight(Date.now()), back = (day: number) => Math.round((to - day) / DAY);
	const days = back(from) + 1, step = days > 190 ? 7 : 1, count = Math.ceil(days / step);
	const date = (ts: number, month: "long" | "short") => new Date(ts).toLocaleDateString([], { day: "numeric", month });
	const bars = Array.from({ length: count }, (_, i): Bar => {
		const daysBack = (count - i) * step - 1, start = midnight(to, daysBack), ago = Math.round((today - start) / DAY);
		const name = step > 1 ? `${date(start, "short")} to ${date(midnight(to, daysBack - step + 1), "short")}` : ago === 0 ? "Today" : ago === 1 ? "Yesterday" : `${new Date(start).toLocaleDateString([], { weekday: "long" })}, ${date(start, "long")}`;
		return { start, name, short: step === 1 && ago === 0 ? "Today" : days <= 7 ? new Date(start).toLocaleDateString([], { weekday: "short" }) : date(start, "short"), count: 0 };
	});
	for (const { day, answers } of sums) {
		const bar = bars[count - 1 - Math.floor(back(day) / step)];
		if (bar) bar.count += answers;
	}
	return { weekly: step > 1, bars };
}

/** The next round number above the tallest bar, so the lines behind the bars stand at numbers people read. */
function topOf(most: number): number {
	const step = Math.max(2, 2 * 10 ** (Math.floor(Math.log10(Math.max(1, most))) - 1) * (most >= 10 ? 1 : 10));
	return Math.ceil(most / step) * step;
}

function AnswersChart({ bars }: { bars: readonly Bar[] }) {
	const [shown, setShown] = useState<number | null>(null);
	const top = topOf(Math.max(...bars.map((bar) => bar.count)));
	const every = bars.length <= 8 ? 1 : bars.length <= 31 ? 7 : Math.ceil(bars.length / 5);
	const tip = shown === null ? undefined : bars[shown];
	const at = shown === null ? 0 : ((shown + 0.5) / bars.length) * 100;
	const onKeyDown = (event: KeyboardEvent) => {
		const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
		if (!by) return;
		event.preventDefault();
		setShown((now) => Math.min(bars.length - 1, Math.max(0, (now ?? bars.length - 1) + by)));
	};
	return (
		<div className="usage-chart" role="group" aria-label="Answers" tabIndex={0} onKeyDown={onKeyDown} onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setShown(bars.length - 1); }} onBlur={() => setShown(null)} onPointerLeave={(event) => { if (event.pointerType !== "touch") setShown(null); }}>
			<div className="usage-lines" aria-hidden="true">{[top, top / 2, 0].map((value) => <span key={value}>{value.toLocaleString()}</span>)}</div>
			<div className="usage-bars">
				{tip && <div className="usage-tip" role="status" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}><strong>{answersOf(tip.count)}</strong> {tip.name}</div>}
				<ol>
					{bars.map((bar, i) => (
						<li key={bar.start} className={shown === i ? "is-shown" : undefined} onPointerEnter={() => setShown(i)}>
							{bar.count > 0 && <span className="usage-bar" style={{ height: `${(bar.count / top) * 100}%`, animationDelay: `${Math.round((i / bars.length) * 260)}ms` }} />}
							{(bars.length - 1 - i) % every === 0 && <span className="usage-day" aria-hidden="true">{bar.short}</span>}
							<span className="sr-only">{`${bar.name}: ${answersOf(bar.count)}`}</span>
						</li>
					))}
				</ol>
			</div>
		</div>
	);
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hourOf = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;

/** When the answers came: a row per weekday, a square per hour. */
function weekOf(sums: readonly Sum[]): number[][] {
	const week = WEEKDAYS.map(() => new Array<number>(24).fill(0));
	for (const { hour, answers } of sums) { const when = new Date(hour); week[(when.getDay() + 6) % 7]![when.getHours()]! += answers; }
	return week;
}

function Rhythm({ week }: { week: readonly number[][] }) {
	const [at, setAt] = useState<{ day: number; hour: number } | null>(null);
	// Judged by the busy hours, not the single busiest: one wild hour doesn't turn all others grey.
	const busy = week.flat().filter((count) => count > 0).sort((a, b) => a - b), most = Math.max(1, busy[Math.floor(busy.length * 0.96)] ?? 1);
	const x = at ? ((at.hour + 0.5) / 24) * 100 : 0;
	return (
		<div className="usage-rhythm" aria-hidden="true" onPointerLeave={() => setAt(null)}>
			{week.map((hours, day) => (
				<div className="usage-rhythm-day" key={day}>
					<span className="usage-rhythm-name">{WEEKDAYS[day]!.slice(0, 3)}</span>
					<div className="usage-rhythm-hours">
						{hours.map((count, hour) => <i key={hour} className={at?.day === day && at.hour === hour ? "is-shown" : undefined} style={count ? { background: `color-mix(in srgb, var(--exx-plan-shape) ${Math.round(14 + 86 * Math.min(1, count / most))}%, transparent)` } : undefined} onPointerEnter={() => setAt({ day, hour })} />)}
						{at?.day === day && <div className="usage-tip" style={{ left: `${x}%`, transform: `translateX(-${x}%)` }}><strong>{answersOf(week[day]![at.hour]!)}</strong> {`${WEEKDAYS[day]}, ${hourOf(at.hour)} to ${hourOf(at.hour + 1)}`}</div>}
					</div>
				</div>
			))}
			<div className="usage-rhythm-day usage-rhythm-axis"><span className="usage-rhythm-name" /><div>{[0, 6, 12, 18].map((hour) => <span key={hour}>{hourOf(hour)}</span>)}</div></div>
		</div>
	);
}

interface Share { key: string; name: string; tokens: number; href?: string }

/** Added up by name, the biggest first. */
function sharesOf(sums: readonly Sum[], of: (sum: Sum) => Omit<Share, "tokens"> | null): Share[] {
	const shares = new Map<string, Share>();
	for (const sum of sums) {
		const one = of(sum);
		if (!one) continue;
		const share = shares.get(one.key);
		if (share) share.tokens += sum.tokens;
		else shares.set(one.key, { ...one, tokens: sum.tokens });
	}
	return [...shares.values()].filter((share) => share.tokens > 0).sort((a, b) => b.tokens - a.tokens);
}

/** The biggest first, each with its part of the whole. */
function ShareList({ shares }: { shares: readonly Share[] }) {
	const [all, setAll] = useState(false);
	const total = shares.reduce((sum, share) => sum + share.tokens, 0);
	const row = (share: Share) => {
		const percent = (share.tokens / total) * 100;
		return (
			<>
				<span className="usage-share-name">{share.name}</span>
				<span className="usage-share-percent">{percent < 1 ? "<1%" : `${Math.round(percent)}%`}</span>
				<span className="usage-share-track"><span style={{ width: `${percent}%` }} /></span>
			</>
		);
	};
	return (
		<>
			<ul className="usage-shares">{(all ? shares : shares.slice(0, SHOWN)).map((share) => <li key={share.key}>{share.href ? <a className="usage-share" href={share.href}>{row(share)}</a> : <div className="usage-share">{row(share)}</div>}</li>)}</ul>
			{shares.length > SHOWN && !all && <button type="button" className="usage-more" onClick={() => setAll(true)}>{`Show all ${shares.length}`}</button>}
		</>
	);
}

/** What each account cost, or that its subscription covered it. */
function Accounts({ accounts }: { accounts: readonly Account[] }) {
	return (
		<ul className="usage-shares">
			{accounts.map(({ key, name, paid, answers, cost, about, unpriced }) => (
				<li className="usage-account" key={key}>
					<span className="usage-share-name">{name}</span>
					<span>{paid === "subscription" ? "Included" : paid === "use" ? priceWords({ cost, about, unpriced }) : ""}</span>
					<span className="usage-share-line">{answersOf(answers)}</span>
				</li>
			))}
		</ul>
	);
}

const CalendarIcon = () => (
	<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2.4" y="3.4" width="11.2" height="10.2" rx="2" /><path d="M2.4 6.8h11.2M5.4 2v2.6M10.6 2v2.6" /></svg>
);
const shortDay = (ts: number) => new Date(ts).toLocaleDateString([], { day: "numeric", month: "short", ...(new Date(ts).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const spanOf = (from: number, to: number) => (from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`);

/** The calendar: the first click is one end, the second the other. Days with answers carry a mark, the fuller the more. */
function Calendar({ picked, counts, first, onPick, onClose }: { picked: { from: number; to: number } | null; counts: ReadonlyMap<number, number>; first: number; onPick: (from: number, to: number) => void; onClose: () => void }) {
	const today = midnight(Date.now());
	const [month, setMonth] = useState(() => { const day = new Date(picked?.to ?? today); return new Date(day.getFullYear(), day.getMonth(), 1).getTime(); });
	const [start, setStart] = useState<number | null>(null);
	const [over, setOver] = useState<number | null>(null);
	const root = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const away = (event: Event) => { if (event instanceof globalThis.KeyboardEvent ? event.key === "Escape" : !root.current?.parentElement?.contains(event.target as Node)) onClose(); };
		document.addEventListener("pointerdown", away); document.addEventListener("keydown", away);
		return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", away); };
	}, [onClose]);
	const move = (by: number) => setMonth((now) => { const day = new Date(now); return new Date(day.getFullYear(), day.getMonth() + by, 1).getTime(); });
	const at = new Date(month), blank = (at.getDay() + 6) % 7, length = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
	const most = Math.max(1, ...counts.values());
	const ends = start !== null ? [start, over ?? start].sort((a, b) => a - b) : picked ? [picked.from, picked.to] : null;
	const choose = (day: number) => { if (start === null) setStart(day); else { const [from, to] = [start, day].sort((a, b) => a - b); setStart(null); onPick(from!, to!); } };
	return (
		<div className="usage-calendar" ref={root} role="dialog" aria-label="Pick the days">
			<div className="usage-calendar-head">
				<button type="button" aria-label="Earlier month" disabled={month <= first} onClick={() => move(-1)}>‹</button>
				<strong>{at.toLocaleDateString([], { month: "long", year: "numeric" })}</strong>
				<button type="button" aria-label="Later month" disabled={new Date(month).getMonth() === new Date(today).getMonth() && at.getFullYear() === new Date(today).getFullYear()} onClick={() => move(1)}>›</button>
			</div>
			<div className="usage-calendar-days" onPointerLeave={() => setOver(null)}>
				{WEEKDAYS.map((name) => <span key={name} aria-hidden="true">{name.slice(0, 2)}</span>)}
				{Array.from({ length: blank }, (_, i) => <i key={`b${i}`} />)}
				{Array.from({ length }, (_, i) => {
					const day = new Date(at.getFullYear(), at.getMonth(), i + 1).getTime(), count = counts.get(day) ?? 0;
					const inside = !!ends && day >= ends[0]! && day <= ends[1]!, end = !!ends && (day === ends[0] || day === ends[1]);
					return <button key={day} type="button" disabled={day > today} className={`${inside ? "is-inside" : ""}${end ? " is-end" : ""}`} aria-label={`${shortDay(day)}, ${answersOf(count)}`} aria-pressed={end} onPointerEnter={() => setOver(day)} onClick={() => choose(day)}>{i + 1}{count > 0 && <b style={{ opacity: 0.3 + 0.7 * (count / most) }} />}</button>;
				})}
			</div>
			<p>{start === null ? "Pick the first day, then the last" : "Now the last day"}</p>
		</div>
	);
}

/** A filter: all of them, or the one picked. */
function Filter({ all, options, value, onPick }: { all: string; options: readonly { key: string; name: string; under?: boolean }[]; value: string | null; onPick: (key: string | null) => void }) {
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const root = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) { setSearch(""); return; }
		const away = (event: Event) => { if (event instanceof globalThis.KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false); };
		document.addEventListener("pointerdown", away); document.addEventListener("keydown", away);
		return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", away); };
	}, [open]);
	if (options.length < 2 && value === null) return null;
	const found = options.filter((option) => option.name.toLowerCase().includes(search.trim().toLowerCase()));
	const row = (key: string | null, name: string, under?: boolean) => <button key={key ?? ""} className={under ? "is-under" : undefined} type="button" role="menuitemradio" aria-checked={key === value} onClick={() => { onPick(key); setOpen(false); }}><span>{name}</span>{key === value && <span aria-hidden="true">✓</span>}</button>;
	return (
		<div className="usage-filter" ref={root}>
			<button type="button" className={value === null ? undefined : "is-set"} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((now) => !now)}><span>{options.find((option) => option.key === value)?.name ?? all}</span><ChevronDownIcon size={13} /></button>
			{open && (
				<div className="usage-filter-menu" role="menu" aria-label={all}>
					{options.length > 8 && <input type="text" value={search} autoFocus placeholder="Search" aria-label="Search" onChange={(event) => setSearch(event.target.value)} />}
					<div>{!search && row(null, all)}{found.map((option) => row(option.key, option.name, option.under))}{found.length === 0 && <p>Nothing found</p>}</div>
				</div>
			)}
		</div>
	);
}

/** The heading alone while the usage is on its way. */
export function UsageWaiting() {
	return <div className="usage-page"><header className="usage-head"><h1>Usage</h1></header></div>;
}

/** Usage: how much was used and when, by which rooms and models, and what it cost. */
export function UsagePage() {
	const [usage, setUsage] = useState<Usage | "unreadable" | null>(null);
	const [time, setTime] = useState<Time>("30");
	const [room, setRoom] = useState<string | null>(null);
	const [account, setAccount] = useState<string | null>(null);
	const [calendar, setCalendar] = useState(false);
	const closeCalendar = useMemo(() => () => setCalendar(false), []);
	useEffect(() => {
		let current = true, asked = 0, seen = "";
		const stop = pollWhileShown(() => {
			const mine = ++asked;
			apiFetch(`/api/usage/sums?seen=${seen}`)
				.then(async (answer): Promise<UsageAnswer | { at: string } | null> => (answer.ok ? await answer.json() : null))
				.then((next) => {
					if (!current || mine !== asked) return;
					// With nothing new, the server answers with how far it has read alone.
					if (next && !("sums" in next)) return;
					seen = next?.at ?? "";
					setUsage(next ? usageOf(next) : "unreadable");
				})
				.catch(() => {});
		}, 15_000);
		return () => { current = false; stop(); };
	}, []);
	const shown = useMemo(() => {
		if (!usage || usage === "unreadable") return null;
		const today = midnight(Date.now()), oldest = usage.sums[0]?.day ?? today;
		// A short history still gets a month of days, so two days are never two blocks.
		const [from, to] = typeof time === "object" ? [time.from, time.to] : [time === "all" ? Math.min(oldest, midnight(today, 29)) : midnight(today, Number(time) - 1), today];
		const days = Math.round((to - from) / DAY) + 1, end = midnight(to, -1);
		// A room no longer listed counts among the archived and deleted ones, here as in the card.
		const roomOf = (sum: Sum) => (sum.room === ASK_YOUR_ROOMS || usage.rooms.has(sum.room) ? sum.room : "gone");
		const wanted = usage.sums.filter((sum) => (room === null || roomOf(sum) === room) && (account === null || isAccount(sum, account)));
		const sums = wanted.filter((sum) => sum.hour >= from && sum.hour < end);
		const roomOptions = [...new Set(usage.sums.map(roomOf))].map((key) => ({ key, name: key === "gone" ? "Archived and deleted rooms" : key === ASK_YOUR_ROOMS ? "Ask your rooms" : usage.rooms.get(key)! })).sort((a, b) => a.name.localeCompare(b.name));
		const accountOptions = accountChoices(usage.sums.filter((sum) => (sum.hour >= from && sum.hour < end) || isAccount(sum, account ?? "")));
		const perDay = new Map<number, number>();
		for (const { day, answers } of wanted) if (answers) perDay.set(day, (perDay.get(day) ?? 0) + answers);
		const rooms = sharesOf(sums, (sum) => sum.room === ASK_YOUR_ROOMS ? { key: sum.room, name: "Ask your rooms", href: appRouteHash({ screen: "memory" }) }
			: usage.rooms.has(sum.room) ? { key: sum.room, name: usage.rooms.get(sum.room)!, href: appRouteHash({ screen: "room", agentId: sum.room }) }
			: { key: "", name: "Archived and deleted rooms" });
		const models = sharesOf(sums, ({ source: { model } }) => (model ? { key: model, name: model } : null));
		const count = answersIn(sums);
		// The time before, as long, up to the same hour; only where the history reaches that far back.
		const earlier = midnight(from, days), until = Math.min(from, Date.now() - days * DAY);
		const before = time !== "all" && oldest <= earlier ? answersIn(wanted.filter((sum) => sum.hour >= earlier && sum.hour < until)) : 0;
		const week = weekOf(sums);
		const busiest = week.flatMap((hours, day) => hours.map((of, hour) => ({ day, hour, of }))).reduce((a, b) => (b.of > a.of ? b : a));
		return { used: sums.length > 0, roomOptions, accountOptions, count, before, days, perDay, oldest, week, busiest, accounts: accountsOf(sums), everyAccount: everyAccount(sums), ...barsOf(sums, from, to), rooms, models };
	}, [usage, time, room, account]);
	if (!usage) return <UsageWaiting />;
	const change = shown && shown.before > 0 ? Math.round((shown.count / shown.before - 1) * 100) : null;
	const cost = costWords(shown?.everyAccount ?? []);
	const top = shown?.bars.reduce((a, b) => (b.count > a.count ? b : a));
	return (
		<div className="usage-page">
			<header className="usage-head">
				<h1>Usage</h1>
				{shown && usage !== "unreadable" && usage.sums.length > 0 && (
					<div className="usage-filters">
					<Filter all="All rooms" options={shown.roomOptions} value={room} onPick={setRoom} />
					<Filter all="All accounts" options={shown.accountOptions} value={account} onPick={setAccount} />
					<Choices className="usage-times" role="group" aria-label="Time">
						{(["7", "30", "all"] as const).map((one) => <button key={one} type="button" aria-pressed={one === time} onClick={() => { setTime(one); setCalendar(false); }}>{TIMES[one]}</button>)}
						<button type="button" className="usage-days" aria-pressed={typeof time === "object"} aria-haspopup="dialog" aria-expanded={calendar} aria-label="Pick the days" onClick={() => setCalendar((now) => !now)}><CalendarIcon />{typeof time === "object" && spanOf(time.from, time.to)}</button>
						{calendar && <Calendar picked={typeof time === "object" ? time : null} counts={shown.perDay} first={shown.oldest} onClose={closeCalendar} onPick={(from, to) => { setTime({ from, to }); setCalendar(false); }} />}
					</Choices>
					</div>
				)}
			</header>
			{!shown ? <p className="usage-empty">{SHARED_USAGE_UNREADABLE}</p>
				: !shown.used ? <p className="usage-empty">{usage === "unreadable" || usage.sums.length === 0 ? SHARED_USAGE_EMPTY : room !== null || account !== null ? "Nothing used here in this time." : typeof time === "object" ? `Nothing used on ${spanOf(time.from, time.to)}.` : `Nothing used in the last ${TIMES[time]}.`}</p>
				: (
					<div className="usage-cards" key={JSON.stringify([time, room, account])}>
						<Card about="Answers" className="is-wide" figure={shown.count.toLocaleString()} line={change === null ? (time === "all" ? "since you started" : typeof time === "object" ? spanOf(time.from, time.to) : `in the last ${TIMES[time]}`) : `${change === 0 ? "as many as" : `${Math.abs(change)}% ${change > 0 ? "more" : "fewer"} than`} ${shown.days === 1 ? "the day" : `in the ${shown.days} days`} before`}>
							{top && top.count > 0 && <dl className="usage-facts"><div><dt>{shown.weekly ? "Busiest week" : "Busiest day"}</dt><dd>{top.name.replace(/^\w+, /, "")}</dd></div><div><dt>{shown.weekly ? "Answers that week" : "Answers that day"}</dt><dd>{top.count.toLocaleString()}</dd></div></dl>}
							<AnswersChart bars={shown.bars} />
						</Card>
						<Card about="Rhythm" className="is-rhythm" figure={shown.busiest.of > 0 ? `${WEEKDAYS[shown.busiest.day]}s at ${hourOf(shown.busiest.hour)}` : "Nothing yet"} line="is when you ask the most">
							<Rhythm week={shown.week} />
						</Card>
						<Card about="Cost" figure={cost.figure} line={cost.line}>
							<Accounts accounts={shown.accounts} />
						</Card>
						{room === null && <Card about="Rooms" className="is-half" figure={shown.rooms[0]?.name} line="is used the most"><ShareList shares={shown.rooms} /></Card>}
						<Card about="Models" className={room === null ? "is-half" : "is-wide is-plain"} figure={shown.models[0]?.name} line="does most of the work"><ShareList shares={shown.models} /></Card>
						<a className="usage-more usage-download" href="/api/usage/export.csv" download>Download as a spreadsheet</a>
					</div>
				)}
		</div>
	);
}
