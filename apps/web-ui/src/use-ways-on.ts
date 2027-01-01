// A room's ways on when its AI didn't answer, held together for the page: what the failed line and the notice above the box
// offer (ways-on.ts), what goes out by itself (goes-on.ts), and the way back to the room's own AI (for-now.ts).

import { useRef, useState } from "react";
import { type GoesOnHost, useGoesOn } from "./goes-on";
import { type ForNow, mayAskAgain, useForNow } from "./for-now";
import { otherAiFor, otherAiLabel, otherAiCosts, type OtherAi } from "./other-ai";
import { goesOutCaption, waysOn, type WayOn, type WaysOn } from "./ways-on";
import { fetchPersistentRoomBackgroundRuns } from "./persistent-room-background-runs-api";
import { taskFailureWords, taskWaysOn } from "./task-ways";
import { defaultGoesAlong } from "./room-models-api";
import type { FailureCause, QuotaWay } from "./turn-failure-line";
import type { OutgoingMessage } from "./outgoing-messages";
import type { AuthStatusResponse, PersistentAgentAiProfileSelectionStatus, PersistentRoomBackgroundRunView, RoomModelLock, RoomModelProviderView } from "./types";

type FailedLine = { failure?: FailureCause; quotaWay?: QuotaWay; provider?: string; messageHeld?: true; returnedId?: string; task?: string };

export interface WaysOnHost extends Omit<GoesOnHost, "signedOut"> {
	readonly has: { readonly providers: readonly RoomModelProviderView[] | undefined; readonly auth: AuthStatusResponse | null; readonly profiles: PersistentAgentAiProfileSelectionStatus | null };
	/** The provider whose sign-in or key stopped the room, and whether it signs in. */
	readonly stopped: string | null;
	readonly signsIn: boolean;
	/** Off on a shared server, and for someone who may not choose the room's AI: no other one is offered. */
	readonly may: boolean;
	readonly mayChoose: boolean;
	readonly remote: boolean;
	/** A press that could not be done, said by the box. */
	readonly say: (words: string) => void;
	readonly nameOf: (lock: RoomModelLock) => string;
	/** Moves the chat to another AI, as a pick in its panel does. */
	readonly pick: (lock: RoomModelLock) => void;
}

const backWords = (back: ForNow) => ({ name: back.name, toName: back.toName, sure: back.sure === true || back.at === undefined });

export function useWaysOn(host: WaysOnHost) {
	const { chat, outgoing, has, stopped, may, remote, switching } = host;
	const [runs, setRuns] = useState<ReadonlyMap<string, PersistentRoomBackgroundRunView>>(new Map());
	const goesOn = useGoesOn({ ...host, signedOut: stopped !== null });
	const ready = (lock: RoomModelLock) => {
		const profile = has.profiles?.profiles.find((one) => one.provider.id === lock.provider)?.provider;
		return has.providers?.find((provider) => provider.id === lock.provider)?.ready === true && !profile?.keyRefused && !profile?.closed;
	};
	const forNow = useForNow(chat, switching, ready);
	const notSent = outgoing.filter((message) => message.notSent);
	const other = (cause: FailureCause | "signed-out", lock = host.mayChoose ? chat?.model : undefined): OtherAi | undefined => (may && lock ? otherAiFor(lock, cause, has) : undefined);

	/** The chat goes on with it, and the message with the chat. `at`: when its own AI may be asked again. */
	function use(to: OtherAi, message: OutgoingMessage | undefined, at: { at?: number; sure?: true }): void {
		if (!chat) return;
		if (to.sameCompany) void defaultGoesAlong(chat.model, to.lock);
		else forNow.wentOn({ conversation: chat.conversationId, from: { provider: chat.model.provider, model: chat.model.model }, name: host.nameOf(chat.model), to: to.lock, toName: to.name, ...at });
		host.pick(to.lock);
		if (message) goesOn.goesOnce(message, { on: "model" }, to.lock);
	}

	// A task's line is the run's: when it runs again, and its task, are read as the line is drawn.
	const asked = useRef(new Set<string>());
	function ofTask(runId: string): WaysOn | undefined {
		const run = runs.get(runId);
		if (!chat || !may) return undefined;
		const read = (again = false) => {
			if (asked.current.has(runId) && !again) return;
			asked.current.add(runId);
			void fetchPersistentRoomBackgroundRuns(chat.agentId, { limit: 20 }).then(({ runs: read }) => setRuns(new Map(read.map((one) => [one.runId, one])))).catch(() => {});
		};
		if (!run) { read(); return {}; }
		const jobId = run.source.scheduleId;
		const cause = taskFailureWords(run) ?? undefined;
		// The notice above the box says the same, with the same buttons.
		if (stopped !== null && run.error?.ai?.key) return { cause, rest: "" };
		return jobId ? { ...taskWaysOn(chat.agentId, jobId, run, () => read(true), host.say), cause, rest: "" } : {};
	}

	return {
		wentOn: forNow.wentOn,
		elsewhere: goesOn.elsewhere,
		taken: goesOn.stays,
		/** A failed line's buttons. */
		ofLine(line: FailedLine): WaysOn | undefined {
			if (line.task) return ofTask(line.task);
			if (!may || !chat || !line.messageHeld || (line.provider && line.provider !== chat.model.provider)) return undefined;
			const message = notSent.find((one) => one.id === line.returnedId || one.from === line.returnedId);
			if (!message) return undefined;
			const way = line.quotaWay;
			return waysOn({
				cause: line.failure, quotaWay: way, provider: line.provider, other: line.failure ? other(line.failure) : undefined, message: true, waits: goesOn.waitsFor(message.id), remote,
				offline: !remote && !navigator.onLine,
				goesOnce: (once) => goesOn.goesOnce(message, once, chat.model),
				stays: () => goesOn.stays(message.id),
				use: (to) => use(to, message, mayAskAgain(line.failure, way)),
			});
		},
		/** Beside Sign in, Replace key and a model that is gone: another AI, and what it costs. `opening`: the AI of a room still on its way, where it is pressed once the room is there. */
		ofNotice(cause: "signed-out" | "not-offered", opening?: RoomModelLock): { useOther: WayOn; note?: string } | undefined {
			const to = other(cause, opening);
			const note = to && otherAiCosts(to);
			return to && { useOther: { label: otherAiLabel(to), onPress: () => { if (!opening) use(to, notSent.at(-1), mayAskAgain(cause)); } }, ...(note ? { note } : {}) };
		},
		/** Sign in or Replace key pressed: the message that failed on it goes once it is given. */
		afterSignIn(): void {
			const message = notSent.at(-1);
			if (may && message && chat) goesOn.goesOnce(message, { on: "sign-in" }, chat.model);
		},
		/** Under a message that goes by itself, in place of "Not sent". */
		caption(id: string): string | undefined {
			const once = goesOn.waitsFor(id);
			return once && goesOutCaption(once, host.signsIn);
		},
		back: forNow.back && { ...backWords(forNow.back), onBack: () => { const { from } = forNow.back!; forNow.drop(); host.pick(from); }, onDismiss: forNow.drop },
		/** The same line for a room still on its way, only to look at. */
		backIn(conversation: string, model: RoomModelLock) {
			const back = forNow.backOf(conversation, model);
			return back && { ...backWords(back), onBack: () => {}, onDismiss: () => {} };
		},
	};
}
