import { useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { completeAddress, isNearby, NO_KEY } from "../../../web-server/src/typed-address";
import { ChevronDownIcon, CloseIcon, PlusIcon } from "./icons";
import type { ModelsRunIn } from "../types";
import { useEscapeKey } from "./use-escape-key";
import { confirmDroppingForm } from "./unsaved-form";
import { containTab, focusablesIn, focusIntoWindow } from "./contain-tab";
import { isSameAddress, readConnectionNote, readKeyInNote } from "../typed-connection";
import { ApiRequestError, apiFetch, fetchJson, SERVER_STUMBLED, serverSentence } from "../api";
import { distinctModelNames } from "../model-names";
import { finds } from "./long-model-list";
import { gatewayAddressChangedLine, MODELS_RUN_IN_FIELD, SHARED_SERVER_GATEWAY_LINE, SHARED_SERVER_NEW_ADDRESS_LINE, useRemoteClientContext } from "../remote-client-context";
import { applyToApproved, detectionAnswers, draftEffective, isNonChatMode, setAllApproved, trustDetected, type BulkDetection } from "../gateway-model-bulk";
import { asItCame, t } from "../words";

/** One saved gateway's approved model, as the server describes it. */
export type GatewayModelConfig = {
	modelId: string;
	label?: string;
	/** Effective values: override over detection over default, resolved server-side. */
	vision: boolean;
	webSearch: boolean;
	reasoning: boolean;
	contextWindow: number;
	/** The fields the person pinned. Sparse: present means chosen, an explicit false included. */
	overrides?: { vision?: boolean; reasoning?: boolean; contextWindow?: number };
	/** What the gateway last declared, null per field where it did not answer. */
	detected?: BulkDetection;
};

export type GatewayConfig = {
	id: string;
	providerId: string;
	label: string;
	baseUrl: string;
	roomModels: GatewayModelConfig[];
	maintenanceModel: string;
	/** The gateway that existed before the app could hold several. Its ids are frozen. */
	isDefault: boolean;
	/** On a shared server only: where its models run, and whether the install set it up. */
	runsIn?: ModelsRunIn;
	setByInstall?: boolean;
};

export type GatewayListResponse = { gateways: GatewayConfig[]; errors: string[]; unreadable?: boolean; defaultContextWindow: number };
type GatewayDetection = BulkDetection & { id: string };
type GatewayDiscoverResponse = { models: string[]; detected?: GatewayDetection[]; excludedNonChat?: Array<{ id: string; mode: string }> };
type GatewaySaveResponse = { gateway?: GatewayConfig | null; error?: string; code?: string; notice?: string };
const GATEWAY_KEY_FOR_NEW_ADDRESS = "gateway_key_for_new_address";
/** The server's code when a replacement key was typed for an address another save has changed since (apps/web-server/src/gateways.ts). */
const GATEWAY_ADDRESS_CHANGED = "gateway_address_changed";
/** The server's code when the AI at the address refused the key typed for it (apps/web-server/src/gateway-key-check.ts). */
const GATEWAY_KEY_REFUSED = "gateway_key_refused";
/** The server's words for the same refusal (apps/web-server/src/gateways.ts): change both together. */
const KEY_FOR_NEW_ADDRESS_LINE = "Enter the gateway API key to save a new address.";
/** The server part of an address (scheme, host, port), or the text itself when it does not parse. */
function originOf(address: string): string {
	try {
		return new URL(completeAddress(address)).origin;
	} catch {
		return address.trim();
	}
}

// What the runtime falls back to when a gateway model declares no window. Shown
// in the field rather than left blank, so the number driving the context chip
// and auto-compaction is never a secret.
const DEFAULT_CONTEXT_WINDOW = 128000;
// The same bounds the server enforces, so a slip is caught under the field that
// caused it instead of coming back as a refused save.
const MIN_CONTEXT_WINDOW = 4096;
const MAX_CONTEXT_WINDOW = 20000000;

/**
 * A typed context window, read strictly. parseInt would take "1e9" as 1 and
 * "128000abc" as 128000, and either would quietly become the number the room's
 * context chip reads and auto-compaction fires on.
 */
function contextWindowError(value: string): string | null {
	const text = value.trim();
	if (!text) return "Enter a context window in tokens.";
	if (!/^\d+$/.test(text)) return "Context window must be a whole number of tokens, digits only.";
	const parsed = Number(text);
	if (!Number.isSafeInteger(parsed) || parsed < MIN_CONTEXT_WINDOW || parsed > MAX_CONTEXT_WINDOW) {
		return `Context window must be between ${MIN_CONTEXT_WINDOW} and ${MAX_CONTEXT_WINDOW} tokens.`;
	}
	return null;
}

/** The first complaint any approved model's window override has, or null when they are all fine. */
function approvedContextWindowError(drafts: ModelDraft[]): string | null {
	for (const draft of drafts) {
		// Only an override can be mistyped; a field following detection or the
		// default always holds a number the server produced.
		if (!draft.approved || draft.contextWindow === undefined) continue;
		const error = contextWindowError(draft.contextWindow);
		if (error) return `${draft.id}: ${error}`;
	}
	return null;
}

export function gatewaysUrl(gatewayId: string | null, suffix = ""): string {
	return gatewayId
		? `/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(gatewayId)}${suffix}`
		: `/api/persistent-agent-ai-profiles/gateways${suffix}`;
}

/**
 * One row of the approve step. Approval and the web search tick are plain
 * values; images, reasoning and the context window live in two halves, the
 * person's sparse overrides here and the gateway's detection snapshot beside
 * them, resolved for display by draftEffective exactly as the server resolves
 * them for the runtime. Web search is the exception because those searches can
 * bill per use: detection never sets the tick, only the person does.
 */
type ModelDraft = {
	id: string;
	approved: boolean;
	/** The web search tick, effective as it stands. */
	webSearch: boolean;
	/** Override: present only when the person set it. */
	vision?: boolean;
	/** Override: present only when the person set it. */
	reasoning?: boolean;
	/** Override: the window as typed. Present only when the person set it. */
	contextWindow?: string;
	/** What the gateway last declared about this model, from the saved snapshot or the last reload. */
	detected: BulkDetection | null;
	/**
	 * The display name a gateway's model was saved under. Carried through the
	 * form untouched: it is nobody's job here to edit it, but dropping it would
	 * quietly collapse a migrated gateway's model names to raw ids, and there is
	 * no getting them back.
	 */
	label?: string;
};

function draftFromParts(id: string, approved: boolean, saved: GatewayModelConfig | undefined, detected: BulkDetection | undefined): ModelDraft {
	return {
		id,
		approved,
		// Web search is the one capability that can bill the user per use, so a
		// gateway's declaration never pre-ticks it: "can search" is the gateway's
		// statement, "search on my account" stays the user's. The declaration is
		// still one explicit click away through "use detected".
		webSearch: saved?.webSearch ?? false,
		...(saved?.overrides?.vision !== undefined ? { vision: saved.overrides.vision } : {}),
		...(saved?.overrides?.reasoning !== undefined ? { reasoning: saved.overrides.reasoning } : {}),
		...(saved?.overrides?.contextWindow !== undefined ? { contextWindow: String(saved.overrides.contextWindow) } : {}),
		detected: detected ?? saved?.detected ?? null,
		...(saved?.label && saved.label !== id ? { label: saved.label } : {}),
	};
}

/** Whether model ids added by hand, or context windows typed, differ from what the gateway offered and the saved ones. */
function modelWordsTyped(drafts: ModelDraft[], saved: GatewayModelConfig[], offered: string[]): boolean {
	return drafts.some((draft) => draft.approved && !offered.includes(draft.id))
		|| drafts.some((draft) => (draft.contextWindow ?? "") !== String(saved.find((model) => model.modelId === draft.id)?.overrides?.contextWindow ?? ""));
}

function draftsToPayload(drafts: ModelDraft[]): Array<{ modelId: string; webSearch: boolean; overrides: { vision?: boolean; reasoning?: boolean; contextWindow?: number }; detected: BulkDetection | Record<string, never>; label?: string }> {
	return drafts
		.filter((draft) => draft.approved)
		.map((draft) => ({
			modelId: draft.id,
			webSearch: draft.webSearch,
			// Only what the person actually chose travels as an override; the
			// detection snapshot rides along so the store remembers what the
			// gateway said between reloads.
			overrides: {
				...(draft.vision !== undefined ? { vision: draft.vision } : {}),
				...(draft.reasoning !== undefined ? { reasoning: draft.reasoning } : {}),
				// Validated before we get here, so the drop is only ever reached
				// by a caller that skipped the check.
				...(draft.contextWindow !== undefined && !contextWindowError(draft.contextWindow) ? { contextWindow: Number(draft.contextWindow.trim()) } : {}),
			},
			detected: draft.detected ?? {},
			...(draft.label ? { label: draft.label } : {}),
		}));
}

/**
 * Merge what the gateway just said with what is already on screen. The
 * detection snapshot refreshes on every row the reload answered for; the
 * person's overrides survive untouched, which is the whole contract. A model
 * the gateway stopped listing stays visible so saving never drops it behind
 * their back.
 */
function mergeDrafts(current: ModelDraft[], discovered: string[], detections: GatewayDetection[], saved: GatewayModelConfig[]): ModelDraft[] {
	const byId = new Map(current.map((draft) => [draft.id, draft]));
	const detectedById = new Map(detections.map((detection) => [detection.id, detection]));
	const savedById = new Map(saved.map((model) => [model.modelId, model]));
	const ids = [...new Set([...discovered, ...saved.map((model) => model.modelId), ...current.map((draft) => draft.id)])].sort();
	return ids.map((id) => {
		const existing = byId.get(id);
		const detection = detectedById.get(id);
		if (existing) return detection ? { ...existing, detected: detection } : existing;
		return draftFromParts(id, savedById.has(id), savedById.get(id), detection);
	});
}

/** A per-million price for the detected note: cents kept, sub-cent figures shown as published. */
function formatPricePerMillion(price: number): string {
	return `$${Number.isInteger(price * 100) ? price.toFixed(2) : String(price)}`;
}

/**
 * Whether "use detected" would change this row: an override sits on a field
 * the gateway answered, or the tick differs from its declaration.
 */
function rowCanTrustDetection(draft: ModelDraft): boolean {
	const detection = draft.detected;
	if (!detectionAnswers(detection)) return false;
	if (detection!.vision != null && draft.vision !== undefined) return true;
	if (detection!.reasoning != null && draft.reasoning !== undefined) return true;
	if (detection!.contextWindow != null && draft.contextWindow !== undefined) return true;
	if (detection!.webSearch != null && draft.webSearch !== detection!.webSearch) return true;
	return false;
}

/**
 * A shared server's choice of where a gateway's or a key's models run: Unknown
 * until the admin says otherwise, read-only for the install's own gateway.
 */
export function ModelsRunInField({ value, onChange, setByInstall = false }: { value: ModelsRunIn; onChange: (next: ModelsRunIn) => void; setByInstall?: boolean }) {
	return (
		<div className="configure-profile-field models-run-in-field">
			<h3>{MODELS_RUN_IN_FIELD.heading}</h3>
			<select className="configure-profile-select" value={value} disabled={setByInstall} aria-label={MODELS_RUN_IN_FIELD.heading} onChange={(e) => onChange(e.target.value as ModelsRunIn)}>
				{MODELS_RUN_IN_FIELD.choices.map(([choice, label]) => <option key={choice} value={choice}>{label}</option>)}
			</select>
			<p className="cli-note">{setByInstall ? MODELS_RUN_IN_FIELD.setByInstall : MODELS_RUN_IN_FIELD.help}</p>
		</div>
	);
}

/** One row of a model list. `detail` is what its arrow opens; `note` a short word at its end. */
type ModelRow = { id: string; name: string; checked: boolean; note?: string; warning?: string; detail?: () => ReactNode };

const SEARCH_FROM = 8;

/**
 * The list of models to tick, in every provider's window: a search once the list
 * is long, one row for all of them, and what a model can do behind its arrow.
 */
export function ModelTickList({ rows, onToggle, onAll, allDetail, ariaLabel, children }: {
	rows: ModelRow[];
	onToggle: (id: string) => void;
	onAll: (checked: boolean) => void;
	allDetail?: () => ReactNode;
	ariaLabel: string;
	children?: ReactNode;
}) {
	const [search, setSearch] = useState("");
	const [open, setOpen] = useState<string | null>(null);
	// While searching the list keeps its height, so the window stands still.
	const listRef = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number>();
	const chosen = rows.filter((row) => row.checked).length;
	const all = rows.length > 0 && chosen === rows.length;
	const words = search.trim();
	const shown = words ? rows.filter((row) => finds(words, [row.name, row.id, row.note ?? ""])) : rows;
	const row = (key: string, name: string, box: ReactNode, detail?: () => ReactNode, note?: string, warning?: string, title?: string) => (
		<div key={key} className={`model-tick${open === key ? " open" : ""}`}>
			<div className="model-tick-row">
				<label title={title}>{box}<span className="model-tick-words"><span className="model-tick-name">{name}</span>{note && <span className="model-tick-note">{note}</span>}</span></label>
				{detail && (
					<button type="button" className="model-tick-more" aria-expanded={open === key} aria-label={`What ${name} can do`} onClick={() => setOpen(open === key ? null : key)}><ChevronDownIcon size={16} /></button>
				)}
			</div>
			{warning && <p className="model-tick-warning">{warning}</p>}
			{detail && open === key && <div className="model-tick-detail">{detail()}</div>}
		</div>
	);
	return (
		<div className="model-ticks" role="group" aria-label={ariaLabel}>
			{rows.length > SEARCH_FROM && (
				<input className="model-ticks-search" type="search" placeholder={`Search ${rows.length} models`} aria-label="Search models" value={search} onChange={(e) => { if (!search) setHeight(listRef.current?.offsetHeight); setSearch(e.target.value); }} />
			)}
			<div className="model-ticks-list" ref={listRef} style={search && height ? { minHeight: height } : undefined}>
				{rows.length > 1 && !words && row("", "All models", (
					<input type="checkbox" checked={all} ref={(node) => { if (node) node.indeterminate = chosen > 0 && !all; }} onChange={() => onAll(!all)} />
				), allDetail && chosen > 0 ? allDetail : undefined, all || chosen === 0 ? undefined : t("{count} of {all}", { count: chosen, all: rows.length }))}
				{shown.map((entry) => row(entry.id, entry.name, <input type="checkbox" checked={entry.checked} onChange={() => onToggle(entry.id)} />, entry.detail, entry.note, entry.warning, entry.id))}
				{words && shown.length === 0 && <p className="model-ticks-none">No model is called that</p>}
				{!words && children}
			</div>
		</div>
	);
}

/** One thing a model can do, with its switch. `mixed` is a list where only some can. */
function AbilityRow({ label, help, on, onChange }: { label: string; help?: string; on: boolean; onChange: (on: boolean) => void }) {
	return (
		<label className="model-ability">
			<span>{label}{help && <small>{help}</small>}</span>
			<input type="checkbox" role="switch" className="workspaces-tool-switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
		</label>
	);
}

const WEB_SEARCH_HELP = "Your provider may charge for each search";

export function GatewayModelList({ drafts, onChange, startAdding = false, onTyping }: {
	drafts: ModelDraft[];
	onChange: (next: ModelDraft[]) => void;
	/** The gateway named no models: the field for adding one by its ID is open from the start. */
	startAdding?: boolean;
	/** Told what stands in the field for a model's ID, added or not. */
	onTyping?: (typed: string) => void;
}) {
	const [adding, setAdding] = useState(startAdding);
	const [typed, setTypedText] = useState("");
	const setTyped = (text: string) => { setTypedText(text); onTyping?.(text); };
	const update = (id: string, patch: Partial<ModelDraft>) => onChange(drafts.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft)));
	const names = distinctModelNames(drafts.map((draft) => ({ model: draft.id, modelLabel: draft.label })));
	const approved = drafts.filter((draft) => draft.approved);
	// The switch for the whole list counts the models it turns on (applyToApproved): one the gateway says can't do it doesn't hold it back.
	const allCan = (field: "vision" | "reasoning") => {
		const asked = approved.filter((draft) => draft.detected?.[field] !== false);
		return asked.length > 0 && asked.every((draft) => draftEffective(draft, DEFAULT_CONTEXT_WINDOW)[field]);
	};
	function add() {
		const ids = typed.split(/[\n,]/).map((id) => id.trim()).filter(Boolean);
		if (ids.length === 0) return;
		const known = new Set(drafts.map((draft) => draft.id));
		onChange([
			...drafts.map((draft) => (ids.includes(draft.id) ? { ...draft, approved: true } : draft)),
			...[...new Set(ids)].filter((id) => !known.has(id)).map((id) => draftFromParts(id, true, undefined, undefined)),
		]);
		setTyped("");
	}
	const rows: ModelRow[] = drafts.map((draft, index) => {
		const can = draftEffective(draft, DEFAULT_CONTEXT_WINDOW);
		const windowError = draft.approved && draft.contextWindow !== undefined ? contextWindowError(draft.contextWindow) : null;
		const price = draft.detected?.cost;
		return {
			id: draft.id,
			name: names[index] || draft.id,
			checked: draft.approved,
			warning: isNonChatMode(draft.detected?.mode) ? "This model can't chat" : undefined,
			detail: () => (
				<>
					<AbilityRow label="Images" on={can.vision} onChange={(vision) => update(draft.id, { vision })} />
					<AbilityRow label="Thinking" on={can.reasoning} onChange={(reasoning) => update(draft.id, { reasoning })} />
					<AbilityRow label="Web search" help={WEB_SEARCH_HELP} on={draft.webSearch} onChange={(webSearch) => update(draft.id, { webSearch })} />
					<label className="model-ability">
						<span>Reads at once<small>{windowError ?? t("In tokens: 1,000 are about 750 words")}</small></span>
						<input className="model-ability-number" type="text" inputMode="numeric" value={can.contextWindow} aria-invalid={windowError ? true : undefined} onChange={(e) => update(draft.id, { contextWindow: e.target.value })} />
					</label>
					<p className="model-ability-foot">
						<span>{draft.id}{price ? <> · {`${formatPricePerMillion(price.input)} in, ${formatPricePerMillion(price.output)} out per million tokens`}</> : ""}</span>
						{rowCanTrustDetection(draft) && <button type="button" onClick={() => onChange(drafts.map((row) => (row.id === draft.id ? trustDetected([row])[0] : row)))}>Use the AI's own settings</button>}
					</p>
				</>
			),
		};
	});
	return (
		<ModelTickList
			rows={rows}
			onToggle={(id) => update(id, { approved: !drafts.find((draft) => draft.id === id)?.approved })}
			onAll={(checked) => onChange(setAllApproved(drafts, checked))}
			allDetail={() => (
				<>
					<AbilityRow label="Images" on={allCan("vision")} onChange={(vision) => onChange(applyToApproved(drafts, { vision }))} />
					<AbilityRow label="Thinking" on={allCan("reasoning")} onChange={(reasoning) => onChange(applyToApproved(drafts, { reasoning }))} />
					<AbilityRow label="Web search" help={WEB_SEARCH_HELP} on={approved.every((draft) => draft.webSearch)} onChange={(webSearch) => onChange(applyToApproved(drafts, { webSearch }))} />
				</>
			)}
			ariaLabel="Models"
		>
			{adding ? (
				<div className="model-add">
					<input autoFocus={!startAdding || drafts.length === 0} type="text" placeholder="The model's ID, as your AI writes it" aria-label="Model ID" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) add(); if (e.key === "Escape" && !startAdding) { e.stopPropagation(); setAdding(false); } }} />
					<button className="rs-btn" disabled={!typed.trim()} onClick={add}>Add</button>
				</div>
			) : (
				<button type="button" className="model-add-start" onClick={() => setAdding(true)}><PlusIcon size={16} />Add a model by its ID</button>
			)}
		</ModelTickList>
	);
}

/** A shared server's model that writes the rooms' notes, picked among the chosen ones; the desktop keeps the saved one. */
export function MemoryModelField({ models, value, onChange }: { models: Array<{ id: string; name?: string }>; value: string; onChange: (id: string) => void }) {
	const names = distinctModelNames(models.map((model) => ({ model: model.id, modelLabel: model.name })));
	return (
		<label className="provider-memory-model">
			<span>Memory model<small>It makes your rooms' notes. A room can pick its own.</small></span>
			<select className="configure-profile-select" value={value} onChange={(e) => onChange(e.target.value)} disabled={models.length === 0}>
				{models.map((model, index) => <option key={model.id} value={model.id}>{names[index] || model.id}</option>)}
			</select>
		</label>
	);
}

/**
 * The frame of a provider's window: its title, what it holds, and its buttons at the bottom edge.
 * `step` counts a window's steps from 0: a step further on takes the focus to its first control,
 * and a step back puts it on the control the person last used there.
 * `unsaved` names the form while it holds words nobody saved: Escape, a click outside and Close ask
 * first. Cancel and a save close at once.
 */
export function ProviderWindow({ title, step = 0, unsaved, onClose, foot, children }: { title: string; step?: number; unsaved?: string; onClose: () => void; foot: ReactNode; children: ReactNode }) {
	const leave = async () => { if (!unsaved || await confirmDroppingForm(unsaved)) onClose(); };
	useEscapeKey(() => void leave(), true);
	// It opens inside Settings, which keeps Tab in itself: the keyboard comes in with it and stays here.
	const windowRef = useRef<HTMLDivElement>(null);
	useEffect(() => { if (!windowRef.current?.contains(document.activeElement)) focusIntoWindow(windowRef.current); }, []);
	// Read on the person's own keys and clicks only, so a field that takes the focus by itself as its step comes back is never mistaken for theirs.
	// With the step's number of controls: a step that comes back with others (an error line's button gone) starts at its first control instead.
	const usedOnStep = useRef(new Map<number, { at: number; of: number }>());
	const noteUsed = () => {
		const controls = windowRef.current ? focusablesIn(windowRef.current) : [];
		const at = controls.indexOf(document.activeElement as HTMLElement);
		if (at >= 0) usedOnStep.current.set(step, { at, of: controls.length });
	};
	const shownStep = useRef(step);
	useEffect(() => {
		const from = shownStep.current;
		shownStep.current = step;
		const win = windowRef.current;
		if (from === step || !win) return;
		const used = usedOnStep.current.get(step);
		const controls = focusablesIn(win);
		const back = step < from && used?.of === controls.length ? controls[used.at] : undefined;
		const body = win.querySelector<HTMLElement>(".room-settings-body") ?? win;
		if (back) back.focus();
		// A field of the new step that took the focus by itself keeps it.
		else if (!body.contains(document.activeElement)) focusIntoWindow(body);
	}, [step]);
	return (
		<div className="room-settings-overlay configure-profile-overlay" role="dialog" aria-modal="true" aria-label={title} onClick={() => void leave()}>
			<div ref={windowRef} className="room-settings-modal configure-profile-modal provider-window" tabIndex={-1} onClick={(e) => e.stopPropagation()} onKeyDownCapture={noteUsed} onClickCapture={noteUsed} onKeyDown={(e) => containTab(e, e.currentTarget)}>
				<div className="room-settings-head">
					<h2>{title}</h2>
					<button className="rs-btn rs-btn-icon settings-dialog-close" onClick={() => void leave()} aria-label="Close"><CloseIcon size={16} /></button>
				</div>
				<div className="room-settings-body">{children}</div>
				<div className="provider-window-foot">{foot}</div>
			</div>
		</div>
	);
}

/**
 * Whether the window is still open, read when a save it started answers. A window closed meanwhile
 * may have been opened again: the late answer then refreshes the lists only, and never closes or opens
 * a window, so the new one keeps what was typed in it.
 */
function useStillOpen() {
	const open = useRef(true);
	useEffect(() => {
		open.current = true;
		return () => { open.current = false; };
	}, []);
	return open;
}

export const LoadingModels = () => <div className="model-ticks-loading loads-late" role="status" aria-label="Loading models">{[52, 38, 60, 44, 56, 34].map((width) => <i key={width} style={{ width: `${width}%` }} />)}</div>;

/** The gateway's own name when its person gives none: the server part of its address, in words where it is this computer. */
function nameFromAddress(address: string): string {
	try {
		const { hostname } = new URL(completeAddress(address));
		return /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(hostname) ? "AI on this computer" : hostname;
	} catch {
		return "";
	}
}

const KEY_WANTED = "Enter the key you were given. If there is none, type none.";
const KEY_ASKED_FOR = "This AI asks for a key. Enter the one you were given.";

/** What an address is asked with: its key, or nothing where an AI nearby may need none. Elsewhere a missing key is a slip, said before anything is sent. */
function keyFor(address: string, typed: string): string {
	if (typed.trim()) return typed.trim();
	if (!isNearby(address)) throw new Error(KEY_WANTED);
	return NO_KEY;
}

/** The refusal of an AI that was asked without a key says that it wants one. */
const askedWithoutKey = (error: unknown, typed: string): Error => (!typed.trim() && /^The key was refused/.test(asItCame((error as Error).message)) ? new Error(KEY_ASKED_FOR) : error as Error);

/**
 * An address and a key somebody was given, connected in one go: every model it
 * answers with that can chat is allowed, as its window ticks them. Returns its
 * name.
 */
export async function connectAddress(address: string, typedKey: string): Promise<string> {
	const key = keyFor(address, typedKey);
	const send = (path: string, body: object) => fetchJson<GatewayDiscoverResponse>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const baseUrl = completeAddress(address);
	const result = await send(gatewaysUrl(null, "/discover"), { baseUrl, key }).catch((error) => { throw askedWithoutKey(error, typedKey); });
	const drafts = setAllApproved(mergeDrafts([], result.models, result.detected ?? [], []), true).filter((draft) => draft.approved && !isNonChatMode(draft.detected?.mode));
	if (drafts.length === 0) throw new Error("It answered, but names no model that can chat. You can add one by its ID under More ways to connect.");
	const label = nameFromAddress(baseUrl) || "Gateway";
	await send(gatewaysUrl(null), { label, baseUrl, key, roomModels: draftsToPayload(drafts), offered: result.models, maintenanceModel: suggestedMemoryModel(drafts) || drafts[0].id });
	return label;
}

/** The model a new gateway's rooms make notes with, until someone picks: a mid-priced one, where the gateway says its prices. */
function suggestedMemoryModel(drafts: ModelDraft[]): string {
	const priced = drafts.filter((draft) => draft.detected?.cost && draft.detected.cost.input > 0 && !isNonChatMode(draft.detected.mode));
	const far = (draft: ModelDraft) => Math.abs(Math.log(draft.detected!.cost!.input / 2));
	return priced.sort((a, b) => far(a) - far(b))[0]?.id ?? "";
}

/**
 * Add a gateway (its address and key, then its models) or edit a saved one's
 * name, address and key. `gatewayId` is null when a new one is added; a saved
 * one keeps its ids, because every room on it stores them. `forKey`: opened to
 * replace its key, so the keyboard starts there.
 */
export function GatewayConfigModal({ gatewayId, knownLabel, forKey = false, onClose, onSaved }: { gatewayId: string | null; knownLabel?: string; forKey?: boolean; onClose: () => void; onSaved: (gatewayLabel: string, saved: { newAddress?: boolean; newKey?: boolean; notice?: string }) => void }) {
	const isNew = gatewayId === null;
	const [loaded, setLoaded] = useState(isNew);
	const [saved, setSaved] = useState<GatewayConfig | null>(null);
	const [label, setLabel] = useState(isNew ? "" : knownLabel ?? "");
	const [baseUrl, setBaseUrl] = useState("");
	const [token, setToken] = useState("");
	const [drafts, setDrafts] = useState<ModelDraft[]>([]);
	/** What the address answered with, as shown here: saved along, so that a model it adds later counts as new. */
	const [listed, setListed] = useState<string[]>();
	// A new gateway's second page: the models it answered with.
	const [choosing, setChoosing] = useState(false);
	const [maintenanceModel, setMaintenanceModel] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A new address with no key of its own: said at the key field, where the answer goes.
	const [keyError, setKeyError] = useState<string | null>(null);
	// A create that failed after the gateway was written hands back its id, so a second try edits that one.
	const [createdId, setCreatedId] = useState<string | null>(null);
	// Fields the person has touched are never overwritten by the load still under way.
	const dirtyRef = useRef({ label: false, baseUrl: false });
	// The address and key the models on screen came from: a new gateway connected again elsewhere after Back starts its list anew.
	const discoveredFrom = useRef<string | null>(null);
	const keyInputRef = useRef<HTMLInputElement>(null);
	const { sharedServer } = useRemoteClientContext();
	const [confirmAddress, setConfirmAddress] = useState(false);
	const [runsIn, setRunsIn] = useState<ModelsRunIn>("unknown");
	const stillOpen = useStillOpen();
	// On a shared server the key's sentence comes from Save, high in the form: the field takes the focus. On this computer the focus stays where it was.
	useEffect(() => { if (keyError && sharedServer) keyInputRef.current?.focus(); }, [keyError, sharedServer]);

	useEffect(() => {
		if (gatewayId === null) return;
		let stopped = false;
		fetchJson<GatewayConfig>(gatewaysUrl(gatewayId))
			.then((config) => {
				if (stopped) return;
				setSaved(config);
				if (!dirtyRef.current.label) setLabel(config.label);
				if (!dirtyRef.current.baseUrl) setBaseUrl(config.baseUrl ?? "");
				setRunsIn(config.runsIn ?? "unknown");
				setMaintenanceModel(config.maintenanceModel ?? "");
				setDrafts(config.roomModels.map((model) => draftFromParts(model.modelId, true, model, undefined)));
				setLoaded(true);
			})
			.catch((e) => { if (!stopped) setError((e as Error).message); });
		return () => { stopped = true; };
	}, [gatewayId]);

	const addressChanged = saved !== null && baseUrl.trim() !== (saved.baseUrl ?? "").trim();
	// A move to another server needs that server's key: said at the key field, and nothing is sent.
	const addressNeedsKey = addressChanged && !token.trim() && originOf(baseUrl) !== originOf(saved?.baseUrl ?? "");
	const targetGatewayId = gatewayId ?? createdId;
	const name = label.trim() || nameFromAddress(baseUrl) || "Gateway";
	const approvedIds = drafts.filter((draft) => draft.approved).map((draft) => draft.id);
	// A model that can't chat can't write notes either.
	const memoryIds = drafts.filter((draft) => draft.approved && !isNonChatMode(draft.detected?.mode)).map((draft) => draft.id);
	const memoryModel = memoryIds.includes(maintenanceModel) ? maintenanceModel : memoryIds[0] ?? approvedIds[0] ?? "";

	function failed(e: unknown) {
		if (e instanceof ApiRequestError && (e.code === GATEWAY_KEY_FOR_NEW_ADDRESS || e.code === GATEWAY_KEY_REFUSED)) setKeyError(e.message);
		else setError((e as Error).message);
	}

	/** The key a new one is asked and saved with. On a shared server the admin gives one, as ever. */
	const newKey = () => (sharedServer ? token.trim() : keyFor(baseUrl, token));

	async function connect() {
		let key: string;
		try { key = newKey(); } catch (e) { setKeyError((e as Error).message); keyInputRef.current?.focus(); return; }
		// Emptied at the press: a failed read leaves nothing of the last gateway, and models typed in after it stay with the address they were typed for.
		const from = `${baseUrl}\n${token}`;
		const anew = isNew && discoveredFrom.current !== from;
		if (anew) {
			discoveredFrom.current = from;
			setDrafts([]);
			setListed(undefined);
			setMaintenanceModel("");
		}
		setBusy(true);
		setError(null);
		setKeyError(null);
		try {
			const result = await fetchJson<GatewayDiscoverResponse>(gatewaysUrl(targetGatewayId, "/discover"), {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ baseUrl, key }),
			});
			const kept = anew ? [] : drafts;
			// All of them start ticked: whoever adds the company's gateway wants its models. On a shared server each is the admin's own tick.
			const found = mergeDrafts(kept, result.models, result.detected ?? [], []);
			// All that was shown: one that was there a moment ago and is unticked now isn't new when it comes back.
			setListed((before = []) => [...before, ...result.models]);
			setDrafts(kept.length > 0 || sharedServer ? found : setAllApproved(found, true));
			if (anew || !maintenanceModel) setMaintenanceModel(suggestedMemoryModel(found));
			setChoosing(true);
		} catch (e) {
			const asked = askedWithoutKey(e, token);
			if (asked === e) failed(e);
			else { setKeyError(asked.message); keyInputRef.current?.focus(); }
		} finally {
			setBusy(false);
		}
	}

	async function save() {
		const windowError = approvedContextWindowError(drafts);
		if (windowError) { setError(windowError); return; }
		setBusy(true);
		setError(null);
		setKeyError(null);
		try {
			// apiFetch rather than fetchJson: the id the server returns matters even on a failure.
			const response = await apiFetch(gatewaysUrl(targetGatewayId), {
				method: targetGatewayId === null ? "POST" : "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					// On a shared server a saved gateway's name and address go only when changed here:
					// an untouched field would put back what another window has saved since.
					...(!sharedServer || !saved || dirtyRef.current.label ? { label: name } : {}),
					...(!sharedServer || !saved || dirtyRef.current.baseUrl ? { baseUrl } : {}),
					...(sharedServer && runsIn !== (saved?.runsIn ?? "unknown") ? { runsIn } : {}),
					// Edit shows no models, so it sends none: the server keeps the saved ones,
					// never putting back what another window has changed since this one opened.
					...(isNew ? { roomModels: draftsToPayload(drafts), offered: listed, maintenanceModel: memoryModel } : {}),
					// A blank key on an edit leaves the saved one alone. A typed one names the address this form
					// loaded: the server refuses it once another save has moved the gateway since.
					...(isNew && !sharedServer ? { key: newKey() } : token.trim() ? { key: token.trim(), ...(saved ? { loadedBaseUrl: saved.baseUrl ?? "" } : {}) } : {}),
				}),
			});
			const body = await response.json().catch(() => ({})) as GatewaySaveResponse;
			if (body.gateway?.id) setCreatedId(body.gateway.id);
			if (response.status === 409 && body.code === GATEWAY_ADDRESS_CHANGED && body.gateway) {
				// The key was typed for the address this form showed: it goes, and the form shows the address the gateway has now.
				const now = body.gateway.baseUrl ?? "";
				setSaved((before) => before && { ...before, baseUrl: now });
				if (!dirtyRef.current.baseUrl) setBaseUrl(now);
				setToken("");
				setKeyError(gatewayAddressChangedLine(now));
				return;
			}
			if (!response.ok) throw new ApiRequestError(serverSentence(body) ?? SERVER_STUMBLED, response.status, body.code);
			const kept = { newKey: token.trim() !== "", ...(body.notice ? { notice: body.notice } : {}) };
			if (!stillOpen.current) { onSaved(name, kept); return; }
			onSaved(name, { ...kept, newAddress: addressChanged });
			onClose();
		} catch (e) {
			if (isNew && e instanceof ApiRequestError && e.code === GATEWAY_KEY_FOR_NEW_ADDRESS) setChoosing(false);
			failed(e);
		} finally {
			setBusy(false);
		}
	}

	const holdsWords = label.trim() !== (saved?.label ?? knownLabel ?? "") || baseUrl.trim() !== (saved?.baseUrl ?? "") || token.trim() !== "";
	const unsaved = holdsWords ? "gateway" : undefined;
	const canConnect = Boolean(baseUrl.trim() && (token.trim() || !sharedServer)) && !busy;
	const canSave = loaded && Boolean(baseUrl.trim()) && approvedIds.length > 0 && !busy;
	const submit = () => {
		if (isNew) { if (canConnect) void connect(); return; }
		if (!canSave) return;
		if (!sharedServer || !addressChanged) void save();
		else if (addressNeedsKey) setKeyError(KEY_FOR_NEW_ADDRESS_LINE);
		else setConfirmAddress(true);
	};
	// Typed and sent before the saved address had loaded: it goes as soon as that is here.
	const sendOnLoad = useRef(false);
	useEffect(() => { if (loaded && sendOnLoad.current) { sendOnLoad.current = false; submit(); } }, [loaded]);

	/** A whole note, pasted into any of the fields: its address and its key each go where they belong. */
	function pasteNote(event: ClipboardEvent<HTMLElement>) {
		const text = event.clipboardData.getData("text");
		const note = readConnectionNote(text);
		const key = note ? note.key : event.target === keyInputRef.current ? readKeyInNote(text) ?? "" : "";
		if (busy || (!note && !key)) return;
		event.preventDefault();
		setConfirmAddress(false);
		setError(null);
		setKeyError(null);
		if (note && !(saved && isSameAddress(note.address, saved.baseUrl ?? ""))) {
			dirtyRef.current.baseUrl = true;
			setBaseUrl(completeAddress(note.address));
		}
		if (key) setToken(key);
		else keyInputRef.current?.focus();
	}

	if (choosing) return (
		<ProviderWindow title={`Models from ${name}`} step={1} unsaved={unsaved} onClose={onClose} foot={<>
			<button className="rs-btn provider-window-back" disabled={busy} onClick={() => { setChoosing(false); setError(null); }}>Back</button>
			<button className="rs-btn rs-btn-primary" disabled={!canSave} onClick={() => void save()}>{busy ? "Adding…" : "Add AI"}</button>
		</>}>
			<GatewayModelList drafts={drafts} onChange={setDrafts} startAdding={drafts.length === 0} />
			{sharedServer && approvedIds.length > 0 && <MemoryModelField models={memoryIds.map((id) => ({ id }))} value={memoryModel} onChange={setMaintenanceModel} />}
			{error && <p className="provider-window-error" role="alert">{error}</p>}
		</ProviderWindow>
	);

	return (
		<ProviderWindow title={isNew ? "Add an AI by its address" : `Edit ${saved?.label ?? knownLabel ?? "gateway"}`} unsaved={unsaved} onClose={onClose} foot={confirmAddress ? <>
			{/* Keyed apart from Cancel and Save: new buttons, so Keep editing takes the focus and an Enter held on Save never presses Use new address. */}
			<button key="keep-editing" className="rs-btn" autoFocus onClick={() => setConfirmAddress(false)}>Keep editing</button>
			<button key="use-new-address" className="rs-btn rs-btn-primary" disabled={!canSave} onClick={(e) => { if (e.detail > 1) return; setConfirmAddress(false); void save(); }}>Use new address</button>
		</> : <>
			<button key="cancel" className="rs-btn" disabled={busy} onClick={onClose}>Cancel</button>
			<button key="save" className="rs-btn rs-btn-primary" disabled={isNew ? !canConnect : !canSave} onClick={submit}>{isNew ? busy ? "Connecting…" : "Connect" : busy ? "Saving…" : "Save"}</button>
		</>}>
			{/* The address and key stay as sent while Connect or Save runs: the answer is that gateway's, and is saved for it. */}
			<div className="provider-window-fields" onPaste={pasteNote} onKeyDown={(e) => { if (e.key !== "Enter" || (e.target as HTMLElement).tagName !== "INPUT") return; if (loaded) submit(); else sendOnLoad.current = true; }}>
				{isNew && <p className="provider-window-line">An AI somebody runs for you. Enter the address and the key you were given.</p>}
				{sharedServer && <p className="provider-window-line">{SHARED_SERVER_GATEWAY_LINE}</p>}
				<label><span>Address</span>
					<input autoFocus={!forKey} type="text" inputMode="url" spellCheck={false} placeholder="The address you were given" value={baseUrl} readOnly={busy} onChange={(e) => { dirtyRef.current.baseUrl = true; setBaseUrl(e.target.value); setConfirmAddress(false); setError(null); }} onBlur={() => setBaseUrl(completeAddress)} />
				</label>
				<label><span>API key</span>
					<input ref={keyInputRef} autoFocus={forKey} type="password" autoComplete="off" placeholder={isNew ? !sharedServer && !keyError && baseUrl.trim() && isNearby(baseUrl) ? "Leave it empty if it needs none" : "" : forKey ? "The new key" : "Leave it empty to keep the saved one"} value={token} readOnly={busy} aria-invalid={keyError ? true : undefined} onChange={(e) => { setToken(e.target.value); setKeyError(null); setConfirmAddress(false); setError(null); }} />
					{keyError && <small className="provider-window-error" role="alert">{keyError}</small>}
				</label>
				<label><span>Name</span>
					<input type="text" placeholder={nameFromAddress(baseUrl) || "What you call it"} value={label} onChange={(e) => { dirtyRef.current.label = true; setLabel(e.target.value); }} />
				</label>
				{sharedServer && <ModelsRunInField value={runsIn} onChange={setRunsIn} setByInstall={saved?.setByInstall} />}
			</div>
			{error && (
				<p className="provider-window-error" role="alert">{error}{isNew && <button type="button" onClick={() => { setError(null); setChoosing(true); }}>Add its models yourself</button>}</p>
			)}
			{confirmAddress && <p className="provider-window-line">{SHARED_SERVER_NEW_ADDRESS_LINE}</p>}
		</ProviderWindow>
	);
}

/** The models of one saved gateway. Its name, address and key stay as they are. */
export function GatewayApproveModelsModal({ gatewayId, onClose, onSaved }: { gatewayId: string; onClose: () => void; onSaved: () => void }) {
	const [config, setConfig] = useState<GatewayConfig | null>(null);
	const [drafts, setDrafts] = useState<ModelDraft[]>([]);
	/** Whether the address told what it has: only then a model it adds later can be known as new. */
	const [answered, setAnswered] = useState(false);
	const [asking, setAsking] = useState(true);
	const [maintenanceModel, setMaintenanceModel] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// The ids the gateway and the saved list offered, and what stands in the field for one more: a model typed in is words.
	const [offered, setOffered] = useState<string[]>([]);
	const [typedId, setTypedId] = useState("");
	const { sharedServer } = useRemoteClientContext();
	const stillOpen = useStillOpen();

	// The gateway is asked for its models each time the window opens; when it doesn't answer, the chosen ones are shown.
	useEffect(() => {
		let stopped = false;
		void (async () => {
			try {
				const gateway = await fetchJson<GatewayConfig>(gatewaysUrl(gatewayId));
				if (stopped) return;
				const chosen = gateway.roomModels.map((model) => draftFromParts(model.modelId, true, model, undefined));
				setConfig(gateway);
				setDrafts(chosen);
				setOffered(chosen.map((draft) => draft.id));
				setMaintenanceModel(gateway.maintenanceModel ?? "");
				// No key in the body: the server uses the saved one.
				const result = await fetchJson<GatewayDiscoverResponse>(gatewaysUrl(gateway.id, "/discover"), {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ baseUrl: gateway.baseUrl }),
				});
				if (!stopped) {
					setDrafts(mergeDrafts(chosen, result.models, result.detected ?? [], gateway.roomModels));
					setOffered((before) => [...before, ...result.models]);
					setAnswered(true);
				}
			} catch (e) {
				if (!stopped) setError((e as Error).message);
			} finally {
				if (!stopped) setAsking(false);
			}
		})();
		return () => { stopped = true; };
	}, [gatewayId]);

	const approvedIds = drafts.filter((draft) => draft.approved).map((draft) => draft.id);
	const memoryIds = drafts.filter((draft) => draft.approved && !isNonChatMode(draft.detected?.mode)).map((draft) => draft.id);
	const memoryModel = memoryIds.includes(maintenanceModel) ? maintenanceModel : memoryIds[0] ?? approvedIds[0] ?? "";

	async function save() {
		if (!config) return;
		const windowError = approvedContextWindowError(drafts);
		if (windowError) { setError(windowError); return; }
		setSaving(true);
		setError(null);
		try {
			await fetchJson(gatewaysUrl(config.id), {
				method: "PUT",
				headers: { "content-type": "application/json" },
				// On a shared server no name and no address: the server keeps the ones it has.
				body: JSON.stringify({
					...(sharedServer ? {} : { label: config.label, ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}) }),
					roomModels: draftsToPayload(drafts),
					// The saved ones too: one that is away just now and unticked isn't new when it comes back.
					offered: answered ? offered : undefined,
					maintenanceModel: memoryModel,
				}),
			});
			onSaved();
			if (stillOpen.current) onClose();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	const holdsWords = config !== null && (typedId.trim() !== "" || modelWordsTyped(drafts, config.roomModels, offered));

	return (
		<ProviderWindow title={config ? `Models from ${config.label}` : "Models"} unsaved={holdsWords ? "gateway" : undefined} onClose={onClose} foot={<>
			<button className="rs-btn" disabled={saving} onClick={onClose}>Cancel</button>
			<button className="rs-btn rs-btn-primary" disabled={!config || approvedIds.length === 0 || saving || asking} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
		</>}>
			{sharedServer && <p className="provider-window-line">{SHARED_SERVER_GATEWAY_LINE}</p>}
			{asking ? <LoadingModels /> : config && <GatewayModelList drafts={drafts} onChange={setDrafts} onTyping={setTypedId} />}
			{sharedServer && !asking && config && approvedIds.length > 0 && <MemoryModelField models={memoryIds.map((id) => ({ id }))} value={memoryModel} onChange={setMaintenanceModel} />}
			{error && <p className="provider-window-error" role="alert">{error}</p>}
		</ProviderWindow>
	);
}
