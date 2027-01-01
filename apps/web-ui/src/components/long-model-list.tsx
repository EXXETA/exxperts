import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { wayOf, waysToSay } from "../model-way";
import type { RoomModelLock } from "../types";
import type { OfferedModelGroup } from "./room-model-picker";
import { ProviderTile } from "./settings-marks";

/**
 * A model list as every menu has it: the accounts, and under each its models,
 * the newest first and the older versions behind a row of their own. One too
 * long to look through has a search over it and each account folded behind its
 * name; the account of the model in use stands open.
 */
const LONG_FROM = 13;
/** So many older versions get a row of their own to stand behind; fewer stay in the list. */
const OLDER_FROM = 3;
const olderKey = (account: string) => `${account} older`;
export type ModelListRow = OfferedModelGroup["rows"][number] & { provider: OfferedModelGroup["provider"]; way?: string };
export interface ModelListSection {
	key: string;
	label: string;
	rows: ModelListRow[];
	/** An account that opens and closes, and whether its models show. */
	fold?: { open: boolean };
	/** Older versions of the models above, and whether they show. */
	older?: { open: boolean };
}

const lockKeyOf = (lock: RoomModelLock) => `${lock.provider}/${lock.model}`;
/** Words to compare; a version stays one word, so that "5.5" doesn't find 4.5. */
const plain = (words: string) => words.toLowerCase().normalize("NFKD").replace(/(?!(?<=\d)\.\d)[^\p{L}\p{N}]/gu, " ").replace(/ +/g, " ").trim();

/** Whether a row answers a search: every word of it, wherever it stands in the model's name, id, company or way. */
export function finds(query: string, said: readonly string[]): boolean {
	const words = plain(said.join(" "));
	const joined = words.replace(/ /g, "");
	return plain(query).split(" ").every((word) => words.includes(word) || joined.includes(word)) || joined.includes(plain(query).replace(/ /g, ""));
}

export function useModelList(groups: OfferedModelGroup[], chosen: RoomModelLock | null, shown: boolean, listRef: RefObject<HTMLElement | null>) {
	const [query, setQuery] = useState("");
	const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
	const searchRef = useRef<HTMLInputElement>(null);
	const ways = useMemo(() => waysToSay(groups), [groups]);
	const chosenKey = chosen && lockKeyOf(chosen);
	const chosenAccount = chosen?.provider;
	// The account in use stands open as the menu opens, and its models are what a person sees first.
	useEffect(() => { setQuery(""); setOpened(new Set(shown && chosenAccount ? [chosenAccount] : [])); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shown]);

	// The menu keeps the tallest its list was while it is open; the most it may be is the stylesheet's.
	const tallest = useRef<{ menu: HTMLElement; height: number } | null>(null);
	useLayoutEffect(() => {
		const menu = listRef.current?.closest<HTMLElement>(".model-pick-panel, .room-model-menu") ?? null;
		if (tallest.current?.menu !== menu) {
			tallest.current?.menu.style.removeProperty("--list-was");
			tallest.current = menu && { menu, height: 0 };
		}
		if (!menu || !tallest.current || menu.offsetHeight <= tallest.current.height) return;
		tallest.current.height = menu.offsetHeight;
		menu.style.setProperty("--list-was", `${menu.offsetHeight}px`);
	});

	const long = groups.reduce((sum, { rows }) => sum + rows.length, 0) >= LONG_FROM;
	// Inside its account a model needs no word on the way it goes: the heading says it.
	const sections = useMemo((): ModelListSection[] => {
		const all = groups.map(({ provider, rows }) => ({ key: provider.id, label: wayOf(provider), rows: rows.map((row): ModelListRow => ({ ...row, provider })) }));
		if (long && query.trim()) return all.map((section) => ({ ...section, rows: section.rows.filter(({ option, name, provider }) => finds(query, [name, option.model, provider.label, wayOf(provider)])) })).filter(({ rows }) => rows.length > 0);
		return all.map((section): ModelListSection => {
			const fold = long && all.length > 1 ? { open: opened.has(section.key) } : undefined;
			if (fold && !fold.open) return { ...section, rows: [], fold };
			// The one in use is never put away.
			const older = section.rows.filter((row) => row.older && lockKeyOf(row.option) !== chosenKey);
			if (older.length < OLDER_FROM) return { ...section, fold };
			const open = opened.has(olderKey(section.key));
			return { ...section, fold, rows: open ? section.rows.filter((row) => !older.includes(row)).concat(older) : section.rows.filter((row) => !older.includes(row)), older: { open } };
		});
	}, [groups, long, query, chosenKey, opened]);

	function toggle(key: string): void {
		const opens = !opened.has(key);
		setOpened(new Set(opens ? [...opened, key] : [...opened].filter((one) => one !== key)));
		// A company near the foot would open out of sight: its name goes to the top.
		if (opens) window.requestAnimationFrame(() => {
			const list = listRef.current, head = list?.querySelector(`[data-company="${CSS.escape(key)}"]`);
			if (list && head) list.scrollTop += head.getBoundingClientRect().top - list.getBoundingClientRect().top - 4;
		});
	}

	/** The heading over a section's rows: an account's name, which on a long list opens and closes it. `stop`: the Tab key reaches it too, not the arrows alone. */
	const head = (section: ModelListSection, stop = false): ReactNode => (section.fold ? (
		<button type="button" className="model-list-fold" data-company={section.key} data-list-stop aria-expanded={section.fold.open} tabIndex={stop ? 0 : -1} onClick={() => toggle(section.key)}>
			<ProviderTile id={section.key} name={section.label} />
			<span className="model-list-fold-name">{section.label}</span>
			<span className="disclosure-chevron" aria-hidden="true" />
		</button>
	) : groups.length === 1 ? null : <p className="model-list-account"><ProviderTile id={section.key} name={section.label} /><span className="model-list-fold-name">{section.label}</span></p>);

	/** Under a section's rows, the way to its older versions; once open, a heading over them. */
	const olderRow = (section: ModelListSection): ReactNode => section.older && !section.older.open && (
		<button type="button" className="model-list-older" data-list-stop aria-label={`Older models, ${section.label}`} tabIndex={-1} onClick={() => {
			setOpened(new Set([...opened, olderKey(section.key)]));
			// The keys go on at the first of them, which stands where this row stood.
			const at = stops().indexOf(document.activeElement as HTMLElement);
			if (at >= 0) window.requestAnimationFrame(() => stops()[at]?.focus());
		}}>
			<span>Older models</span>
			<span className="disclosure-chevron" aria-hidden="true" />
		</button>
	);

	const stops = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"], [data-list-stop]') ?? []);
	/** Up, Down, Home and End move through the list; from its first row Up goes back to the search, and so does typing. */
	function onListKeyDown(event: ReactKeyboardEvent): void {
		const all = stops(), at = all.indexOf(document.activeElement as HTMLElement);
		if (long && searchRef.current && (event.key === "ArrowUp" && at <= 0 || (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey))) {
			if (event.key === "ArrowUp") event.preventDefault();
			searchRef.current.focus();
			return;
		}
		const target = event.key === "ArrowDown" ? all[Math.min(all.length - 1, at + 1)] : event.key === "ArrowUp" ? all[Math.max(0, at - 1)] : event.key === "Home" ? all[0] : event.key === "End" ? all[all.length - 1] : undefined;
		if (!target) return;
		event.preventDefault();
		target.focus();
	}

	const search = long ? (
		<div className="model-list-search">
			<input
				ref={searchRef}
				type="search"
				aria-label="Search models"
				placeholder="Search models"
				autoComplete="off"
				spellCheck={false}
				value={query}
				onChange={(event) => { setQuery(event.target.value); if (listRef.current) listRef.current.scrollTop = 0; }}
				onKeyDown={(event) => {
					// Enter goes to the first find and picks nothing: which way an AI goes is to be read before it is taken.
					if (event.key !== "ArrowDown" && event.key !== "Enter") return;
					event.preventDefault();
					stops()[0]?.focus();
				}}
			/>
		</div>
	) : null;

	return {
		long, searching: long && query.trim() !== "", ways, sections, head, olderRow, search, searchRef, onListKeyDown,
		/** A search that finds nothing says so in the list's place. */
		nothing: long && query.trim() && sections.length === 0 ? `No model called “${query.trim()}” here.` : null,
		/** Escape empties a search before it closes anything. */
		clearSearch: (): boolean => { if (!query) return false; setQuery(""); searchRef.current?.focus(); return true; },
	};
}
