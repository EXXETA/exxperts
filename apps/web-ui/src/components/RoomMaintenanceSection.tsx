import { useEffect, useRef, useState } from "react";
import type { MemoryEntriesResponse, PersistentAgentStatus } from "../types";
import { checkPersistentRoomMemoryBudget, fetchPersistentRoomMaintenanceSettings, updatePersistentRoomMaintenanceSettings } from "../persistent-room-management-api";
import { AUTOMATIC_APPLY_SETTING_LABEL, roomSettingsBudgetRefusal } from "../memory-v2-copy";
import {
	AUTOMATIC_APPLY_INFO,
	budgetSettledHint,
	memoryPercentFull,
	REMEMBER_WITHOUT_PREVIEW_INFO,
	REMEMBER_WITHOUT_PREVIEW_LABEL,
	ROOM_MEMORY_TOGGLES_FOOTNOTE,
	ROOM_MEMORY_TOGGLES_TITLE,
	rememberGone,
} from "../memory-surface-copy";
import { RsInfoLabel } from "./rs-info";
import { useRemoteClientContext } from "../remote-client-context";
import { fetchMemoryEntries, onMemoryChanged } from "../memory-entries-api";
import { PaneHeader } from "./pane-header";
import { RoomNotesByRow } from "./notes-by-row";
import { SensitiveNotesRow } from "./sensitive-notes-row";
import { RoomMemoryGlance } from "./room-memory-glance";
import { useRoomReadOnly } from "../room-read-only";

const MEMORY_BUDGET_MIN_TOKENS = 10_000;
/** What a room has until its person chooses (persistent-room-maintenance-settings.ts). */
const MEMORY_BUDGET_DEFAULT_TOKENS = 20_000;
// The ceiling the server enforces on every memory write. It rose with the
// entry model: a large room can now choose to carry its memory instead of
// watching two thirds of it move to the archive on the first update.
const MEMORY_BUDGET_MAX_TOKENS = 80_000;

export function fmtTokensK(value: number): string {
	// Tiny values must not read as "0k": show them plainly.
	if (value < 950) return `${Math.max(0, Math.round(value))}`;
	if (value < 9_500) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
	return `${Math.round(value / 1000)}k`;
}

export function RoomMaintenanceSection({ status, onRefresh }: { status: PersistentAgentStatus; /** Re-reads the room for the screen beneath (All rooms), after a change to memory here. */ onRefresh?: () => void }) {
	const readOnly = useRoomReadOnly();
	const remoteContext = useRemoteClientContext();
	const learns = rememberGone(remoteContext);
	const [fastPath, setFastPath] = useState<boolean | null>(null);
	const [quickApply, setQuickApply] = useState<boolean | null>(null);
	const [budget, setBudget] = useState<number | null>(null);
	const [savedBudget, setSavedBudget] = useState<number | null>(null);
	// The budget the settle chose when this room came to 0.12, when it resized
	// it; the hint under the slider shows only while the budget still is that.
	const [budgetSettledTo, setBudgetSettledTo] = useState<number | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [loadAttempt, setLoadAttempt] = useState(0);
	// The last refused budget, the server's refusal and the Memory model it was
	// refused for. It shows only while it is still true: a move of the slider or
	// a saved budget ends it, and another Memory model asks the server again.
	const [budgetRefusal, setBudgetRefusal] = useState<{ budget: number; text: string; model: string } | null>(null);
	const memoryModel = status.models?.memory.chosen ? `${status.models.memory.chosen.provider}/${status.models.memory.chosen.model}` : "";
	const budgetSaveTimer = useRef<number | null>(null);
	// What the room's memory measures right now. The room status carries it too,
	// but that arrives on a poll; the notes are read when the pane opens and each
	// time the room's memory changes, the newest read's answer shown, so the line
	// never lags a note added or archived anywhere. A failed read keeps the last.
	const [memory, setMemory] = useState<MemoryEntriesResponse | null>(null);
	const liveTokens = memory?.budget.reviewTargetTokens ?? null;
	useEffect(() => {
		let latest = 0;
		const readTokens = () => {
			const read = ++latest;
			fetchMemoryEntries(status.id).then((response) => {
				if (read === latest) setMemory(response);
			}).catch(() => {});
		};
		setMemory(null);
		readTokens();
		const stop = onMemoryChanged((agentId) => { if (agentId === status.id) readTokens(); });
		return () => { latest = -1; stop(); };
	}, [status.id]);

	useEffect(() => {
		let cancelled = false;
		setFastPath(null);
		setQuickApply(null);
		setBudget(null);
		setSavedBudget(null);
		setBudgetSettledTo(null);
		setError(null);
		setBudgetRefusal(null);
		fetchPersistentRoomMaintenanceSettings(status.id)
			.then((response) => {
				if (cancelled) return;
				setFastPath(response.settings.fastPathSecondApproval);
				setQuickApply(response.settings.quickCheckpointAutoApply);
				setBudget(response.settings.memoryBudgetTokens);
				setSavedBudget(response.settings.memoryBudgetTokens);
				setBudgetSettledTo(typeof response.settings.memoryBudgetSettledTo === "number" ? response.settings.memoryBudgetSettledTo : null);
			})
			.catch((e) => {
				if (!cancelled) setError((e as Error).message);
			});
		return () => {
			cancelled = true;
		};
	}, [status.id, loadAttempt]);

	// Debounced budget save: the slider updates locally on every tick and
	// persists once the user settles for half a second.
	useEffect(() => {
		if (budget === null || savedBudget === null || budget === savedBudget) return;
		if (budgetSaveTimer.current !== null) window.clearTimeout(budgetSaveTimer.current);
		budgetSaveTimer.current = window.setTimeout(() => {
			budgetSaveTimer.current = null;
			updatePersistentRoomMaintenanceSettings(status.id, { memoryBudgetTokens: budget })
				.then((response) => {
					setSavedBudget(response.settings.memoryBudgetTokens);
					setBudget((current) => (current === budget ? response.settings.memoryBudgetTokens : current));
					setError(null);
					setBudgetRefusal(null);
					// Which Memory models hold this room's memory follows the budget: the Model pane reads the room again.
					onRefresh?.();
				})
				.catch((e) => {
					// A refused budget is not the room's budget: the slider goes back to the saved one, the refusal stays under it.
					setBudget((current) => (current === budget ? savedBudget : current));
					setBudgetRefusal({ budget, text: roomSettingsBudgetRefusal((e as Error).message), model: memoryModel });
				});
		}, 500);
		return () => {
			if (budgetSaveTimer.current !== null) window.clearTimeout(budgetSaveTimer.current);
		};
	}, [budget, savedBudget, status.id]);

	// The room's Memory model changed since the refusal (in Model, or a default
	// that moved): the server says whether the new one holds the refused budget.
	// It does, the line goes; it does not, the line names the new model.
	useEffect(() => {
		if (!budgetRefusal || budgetRefusal.model === memoryModel) return;
		let cancelled = false;
		const refused = budgetRefusal.budget;
		checkPersistentRoomMemoryBudget(status.id, refused)
			.then((refusal) => {
				if (cancelled) return;
				setBudgetRefusal((current) => (current?.budget !== refused ? current : refusal ? { budget: refused, text: roomSettingsBudgetRefusal(refusal), model: memoryModel } : null));
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [budgetRefusal, memoryModel, status.id]);

	async function toggleFastPath(next: boolean) {
		if (saving || fastPath === null) return;
		setSaving(true);
		setError(null);
		const previous = fastPath;
		setFastPath(next);
		try {
			const response = await updatePersistentRoomMaintenanceSettings(status.id, { fastPathSecondApproval: next });
			setFastPath(response.settings.fastPathSecondApproval);
		} catch (e) {
			setFastPath(previous);
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	async function toggleQuickApply(next: boolean) {
		if (saving || quickApply === null) return;
		setSaving(true);
		setError(null);
		const previous = quickApply;
		setQuickApply(next);
		try {
			const response = await updatePersistentRoomMaintenanceSettings(status.id, { quickCheckpointAutoApply: next });
			setQuickApply(response.settings.quickCheckpointAutoApply);
		} catch (e) {
			setQuickApply(previous);
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	const currentMemoryTokens = liveTokens ?? status.memoryBudget?.reviewTargetEstimatedTokens ?? null;
	const usagePercent = budget !== null && currentMemoryTokens !== null ? memoryPercentFull(currentMemoryTokens, budget) : null;
	// The standard size suits a room until its notes fill it, so it is asked about only then, or where the person has chosen another.
	const sizeMatters = (savedBudget !== null && savedBudget !== MEMORY_BUDGET_DEFAULT_TOKENS) || (usagePercent !== null && usagePercent >= 60);
	const sizeShown = useRef(false);
	if (sizeMatters) sizeShown.current = true;
	const showsSize = !learns || sizeShown.current;

	const budgetRow = (
		<div className="settings-row memory-budget-row">
			<div className="settings-row-main">
				<span className="settings-row-label">Memory size</span>
				{budgetSettledTo !== null && savedBudget === budgetSettledTo && (
					<span className="settings-row-sub">{budgetSettledHint(savedBudget)}</span>
				)}
			</div>
			<div className="settings-row-value memory-budget-control">
				<input
					className="memory-budget-slider"
					type="range"
					min={MEMORY_BUDGET_MIN_TOKENS}
					max={MEMORY_BUDGET_MAX_TOKENS}
					step={1000}
					value={budget ?? MEMORY_BUDGET_MIN_TOKENS}
					disabled={readOnly || budget === null}
					onChange={(e) => {
						setBudget(Number(e.target.value));
						setBudgetRefusal(null);
					}}
					aria-label="Memory size"
				/>
				<strong className="memory-budget-value">{budget === null ? "…" : `About ${(Math.round((budget * 0.75) / 500) * 500).toLocaleString("en")} words`}</strong>
			</div>
		</div>
	);

	return (
		<div className="room-maintenance-section">
			<PaneHeader title="Memory" />
			{/* Where the room learns from the chat, Memorize and Remember are gone, and their two switches with them. */}
			{!learns && <div className="settings-group">
				<p className="settings-group-kicker">{ROOM_MEMORY_TOGGLES_TITLE}</p>
				<div className="settings-rows">
					<label className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-label">
								<RsInfoLabel label={AUTOMATIC_APPLY_SETTING_LABEL} info={AUTOMATIC_APPLY_INFO} />
							</span>
							<span className="settings-row-sub">{ROOM_MEMORY_TOGGLES_FOOTNOTE}</span>
						</div>
						<input
							className="workspaces-tool-switch"
							type="checkbox"
							checked={fastPath === true}
							disabled={readOnly || fastPath === null || saving}
							onChange={(e) => void toggleFastPath(e.target.checked)}
							aria-label={AUTOMATIC_APPLY_SETTING_LABEL}
						/>
					</label>
					<label className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-label">
								<RsInfoLabel label={REMEMBER_WITHOUT_PREVIEW_LABEL} info={REMEMBER_WITHOUT_PREVIEW_INFO} />
							</span>
						</div>
						<input
							className="workspaces-tool-switch"
							type="checkbox"
							checked={quickApply === true}
							disabled={readOnly || quickApply === null || saving}
							onChange={(e) => void toggleQuickApply(e.target.checked)}
							aria-label={REMEMBER_WITHOUT_PREVIEW_LABEL}
						/>
					</label>
				</div>
			</div>}
			<div className="settings-rows">{memory && <RoomMemoryGlance memory={memory} limitTokens={budget} />}{showsSize && budgetRow}{learns && <RoomNotesByRow roomId={status.id} readOnly={readOnly} />}{learns && <SensitiveNotesRow roomId={status.id} readOnly={readOnly} />}</div>
			{budgetRefusal && <div className="room-maintenance-error">{budgetRefusal.text}</div>}
			{error && <div className="room-maintenance-error"><span>{error}</span>{savedBudget === null && <button type="button" className="rs-btn" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button>}</div>}
		</div>
	);
}
