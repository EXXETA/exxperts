import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { defaultTalkKey, formatModifiers, formatTalkKey, isModifierEvent, modifiersOf, modifiersOnlyTalkKey, NO_MODIFIERS, talkKeyFromEvent, unionModifiers } from "../voice/talk-key";
import { SPOKEN_LANGUAGES, type SpokenLanguage } from "../../../web-server/src/voice-language";
import { WORDS_GO } from "../voice/setup";
import { SPEAKERS, speakerName, speakerSample } from "../voice/speakers";
import { apiFetch, fetchJson, SERVER_STUMBLED, serverSentence } from "../api";
import { useKeptState } from "./kept-state";
import { isMacPlatform } from "../platform";
import { useRemoteClientContext } from "../remote-client-context";
import { CheckIcon, PlayIcon, SoundWaveIcon, SpinnerIcon } from "./icons";
import { GroupHeader, PageRow, PaneBack, PaneFoot, PaneHeader } from "./pane-header";
import { asItCame, said } from "../words";

/**
 * Settings, Voice: who a room speaks as, how, and at the very end what was
 * downloaded for it.
 *
 * The voices have a page of their own behind the first row, so that everything
 * else is seen without scrolling. One press on a voice chooses it and lets it
 * be heard, so ten of them are tried with ten presses. A press on one that
 * speaks stops it.
 *
 * Nobody has to come here first: the buttons in the message box get what they
 * need by themselves (voice/setup.ts), and so does the first press on a voice
 * here. Looking at the page fetches nothing.
 *
 * Every control but the voices takes its value from the server's answer and
 * shows a pending state until then. A voice is shown as chosen at once, as the
 * arrow keys walk through them faster than the server answers, and goes back
 * when it could not be saved.
 */

type VoiceLanguage = "auto" | SpokenLanguage;
type VoiceDownload = {
	phase: "idle" | "downloading" | "verifying" | "extracting" | "ready" | "error";
	receivedBytes: number;
	totalBytes: number;
	message: string | null;
	running: boolean;
};
type VoiceModelRow = {
	id: string;
	name: string;
	blurb: string;
	kind: keyof typeof MODEL_LABEL;
	languages: number;
	bytes: number;
	installed: boolean;
	/** Why the better listening isn't used although it is here. */
	trouble?: "slow" | "failed" | null;
	download: VoiceDownload;
};
type VoicePayload = {
	/** `talkKey` is empty while nobody chose one. */
	settings: { speaker: number; speed: number; language: VoiceLanguage; talkKey: string; pauses: string };
	engine: { available: boolean; message: string | null };
	speakers: number;
	models: VoiceModelRow[];
};

const LANGUAGES: { id: VoiceLanguage; label: string }[] = [{ id: "auto", label: "The language of the chat" }, { id: "de", label: "Deutsch" }, { id: "en", label: "English" }, { id: "fr", label: "Français" }, { id: "es", label: "Español" }];
const PAUSES = [{ id: "quick", label: "Quick" }, { id: "normal", label: "Normal" }, { id: "patient", label: "Patient" }];
const SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3];
/** Arrow keys may only be passing a voice: this long it waits for the next one before it speaks. */
const PASSING_MS = 300;
const MODEL_LABEL = { "speech-in": "Understands you", "speech-in-better": "Understands you better", "speech-out": "Speaks to you", "voices-apart": "Tells voices apart" } as const;
const isMac = isMacPlatform();

function megabytes(bytes: number): string {
	return `${Math.round(bytes / 1_000_000)} MB`;
}

const FROM = {
	"speech-in": "from the sherpa-onnx releases on GitHub",
	"speech-out": "from the sherpa-onnx releases on GitHub",
	"voices-apart": "from the sherpa-onnx releases on GitHub",
	"speech-in-better": "from Hugging Face, with the program that runs it from npm",
} as const;

/** What the row says of a model that is here, or could be. */
function modelLine({ kind, installed, bytes, trouble }: VoiceModelRow): string {
	if (!installed) return kind === "speech-in-better" ? `Gets fewer words wrong, ${megabytes(bytes)}` : kind === "voices-apart" ? `For who said what in a recording, ${megabytes(bytes)}` : `Not downloaded, ${megabytes(bytes)}`;
	if (trouble === "slow") return `Too slow on this computer, so “${MODEL_LABEL["speech-in"]}” listens, ${megabytes(bytes)}`;
	if (trouble) return `Didn't work on this computer, so “${MODEL_LABEL["speech-in"]}” listens, ${megabytes(bytes)}`;
	return `Downloaded, ${megabytes(bytes)}`;
}

/** What the row says while a download runs or after it stopped. */
function downloadLine(download: VoiceDownload): string | null {
	switch (download.phase) {
		case "downloading":
			return download.totalBytes ? `Downloading, ${megabytes(download.receivedBytes)} of ${megabytes(download.totalBytes)}.` : "Downloading…";
		case "verifying":
			return "Checking the download.";
		case "extracting":
			return "Unpacking.";
		case "error":
			return download.message ? said(download.message) : "The download failed.";
		default:
			return null;
	}
}

const VOICES_LINE = "Press one to hear it. Rooms speak with the last one you pressed.";

export function VoiceSettingsSection({ onTalkKeyChange, toFirst = 0 }: { onTalkKeyChange?: (talkKey: string) => void; /** Counts the presses on this page's name while it is open: from the voices they lead back. */ toFirst?: number } = {}) {
	const remoteClient = useRemoteClientContext();
	const [data, setData] = useKeptState<VoicePayload | null>("voice-settings", null);
	const [loading, setLoading] = useState(data === null);
	const [loadError, setLoadError] = useState<string | null>(null);
	/** Which control is mid-request, so only that one shows as busy. */
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	/** The voice pressed last while the server doesn't have it yet. */
	const [wanted, setWanted] = useState<number | null>(null);
	const wantedNow = useRef<number | null>(null);
	const saving = useRef(false);
	const chosenNow = useRef(0);
	/** The voice that is heard now, or about to be. */
	const [heard, setHeard] = useState<{ speaker: number; playing: boolean } | null>(null);
	/** What went wrong with a voice, said under the voices. */
	const [voiceError, setVoiceError] = useState<string | null>(null);
	/** Recording a new talk key: the next combination pressed becomes it. */
	const [recordingKey, setRecordingKey] = useState(false);
	const [keyHint, setKeyHint] = useState<string | null>(null);
	// One audio context for the tab; browsers cap how many a page may open.
	const audioContext = useRef<AudioContext | null>(null);
	const source = useRef<AudioBufferSourceNode | null>(null);
	/** Counts the presses, so a sound that arrives late never talks into a newer one. */
	const turn = useRef(0);
	/** Samples already made, by voice, language and speed: comparing two voices goes back and forth. */
	const samples = useRef(new Map<string, AudioBuffer>());
	/** The voice pressed before the speaking model was there; it is heard when the model is. */
	const heardWhenReady = useRef<number | null>(null);
	const arrowPressed = useRef(false);
	/** The voices are shown, in place of the page they belong to. */
	const [choosing, setChoosing] = useState(false);
	const pageRef = useRef<HTMLDivElement>(null);

	async function load(): Promise<void> {
		try {
			setData(await fetchJson<VoicePayload>("/api/voice/settings"));
			setLoadError(null);
		} catch (e) {
			const message = (e as Error).message;
			setLoadError(/\(404\)/.test(asItCame(message)) ? "This server does not offer voice yet. Update it to use voice from here." : message);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => { void load(); }, []);

	// Polled only while a download is actually running. A download started before
	// this screen was opened is picked up the same way.
	const downloading = data?.models.some((model) => model.download.running) ?? false;
	useEffect(() => {
		if (!downloading) return;
		const timer = window.setInterval(() => void load(), 1000);
		return () => window.clearInterval(timer);
	}, [downloading]);

	async function request(kind: string, run: () => Promise<VoicePayload | void>): Promise<void> {
		setBusy(kind);
		setError(null);
		try {
			const next = await run();
			if (next) setData(next);
			else await load();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(null);
		}
	}

	const saveSettings = (patch: Partial<VoicePayload["settings"]>) =>
		request("settings", async () => {
			const next = await fetchJson<VoicePayload>("/api/voice/settings", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(patch),
			});
			if (patch.talkKey) onTalkKeyChange?.(next.settings.talkKey);
			return next;
		});

	// While recording, a key pressed with a modifier becomes the talk key at
	// once. Modifiers on their own are gathered while held and become the key
	// when the first of them is released, so "Ctrl+Alt" or "Fn+Shift" can be
	// recorded without any other key. Escape gives up; a single modifier is
	// refused with a hint, since a lone Shift must stay a Shift.
	useEffect(() => {
		if (!recordingKey) return;
		let held = NO_MODIFIERS;
		let fnDown = false;
		const finish = (text: string) => {
			setRecordingKey(false);
			setKeyHint(null);
			void saveSettings({ talkKey: text });
		};
		const onKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === "Escape") { setRecordingKey(false); setKeyHint(null); return; }
			if (event.code === "Fn" || event.key === "Fn") fnDown = true;
			if (isModifierEvent(event)) {
				held = unionModifiers(held, modifiersOf(event, fnDown));
				setKeyHint(`Holding ${formatModifiers(held, isMac)}. Add a key, or let go to keep just the modifiers.`);
				return;
			}
			const text = talkKeyFromEvent(event, fnDown);
			if (!text) { setKeyHint(`Add a modifier, for example ${isMac ? "⌥" : "Alt"}, so typing keeps working.`); return; }
			finish(text);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			event.stopPropagation();
			if (!isModifierEvent(event)) return;
			const text = modifiersOnlyTalkKey(held);
			if (text) { finish(text); return; }
			held = NO_MODIFIERS;
			fnDown = false;
			setKeyHint("Two modifiers together, or one modifier and a key.");
		};
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("keyup", onKeyUp, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("keyup", onKeyUp, true);
		};
	}, [recordingKey]);

	const download = (id: string) => request(id, async () => { await fetchJson(`/api/voice/models/${id}/download`, { method: "POST" }); });
	const cancelDownload = (id: string) => {
		if (heardWhenReady.current !== null) { heardWhenReady.current = null; hush(); }
		return request(id, async () => { await fetchJson(`/api/voice/models/${id}/download`, { method: "DELETE" }); });
	};
	const remove = (model: VoiceModelRow) => {
		if (model.kind === "speech-out") { hush(); samples.current.clear(); }
		return request(model.id, () => fetchJson<VoicePayload>(`/api/voice/models/${model.id}`, { method: "DELETE" }));
	};

	const speaking = data?.models.find((model) => model.kind === "speech-out");
	const canSpeak = !!data?.engine.available && !!speaking?.installed;

	function hush(): void {
		turn.current += 1;
		source.current?.stop();
		source.current = null;
		setHeard(null);
	}

	// Leaving the page ends its sound.
	useEffect(() => () => {
		turn.current += 1;
		source.current?.stop();
		void audioContext.current?.close();
		audioContext.current = null;
	}, []);

	/** Back from the voices: what was asked to be heard there isn't wanted any more. */
	function showFirst(): void {
		heardWhenReady.current = null;
		hush();
		setChoosing(false);
	}
	const firstShown = useRef(toFirst);
	useEffect(() => {
		if (firstShown.current === toFirst) return;
		firstShown.current = toFirst;
		showFirst();
	}, [toFirst]);
	// The keys go with the page: to the way back, and from there to the row again.
	const wasChoosing = useRef(false);
	useLayoutEffect(() => {
		if (wasChoosing.current === choosing) return;
		wasChoosing.current = choosing;
		setVoiceError(null);
		const page = pageRef.current;
		page?.closest(".settings-dialog-pane")?.scrollTo(0, 0);
		page?.querySelector<HTMLElement>(choosing ? ".pane-head-back" : "[data-opens='voices']")?.focus({ preventScroll: true });
	}, [choosing]);

	async function hear(speaker: number, wait = 0, speed = data?.settings.speed ?? 1): Promise<void> {
		if (!data) return;
		hush();
		const mine = turn.current;
		const over = () => turn.current !== mine;
		setHeard({ speaker, playing: false });
		try {
			if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
			if (over()) return;
			const language = data.settings.language === "auto" ? (SPOKEN_LANGUAGES.find((known) => navigator.language.toLowerCase().startsWith(known)) ?? "en") : data.settings.language;
			const context = (audioContext.current ??= new AudioContext());
			const key = `${speaker} ${language} ${speed}`;
			let sound = samples.current.get(key);
			if (!sound) {
				const res = await apiFetch("/api/voice/tts", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ text: speakerSample(speaker, language), speaker, speed, language }),
				});
				if (!res.ok) {
					const body = await res.json().catch(() => ({}));
					throw new Error(serverSentence(body) ?? SERVER_STUMBLED);
				}
				// Played through the audio graph, not a media element: the bytes came
				// over fetch, so no media source has to be allowed anywhere.
				const bytes = await res.arrayBuffer();
				if (context.state === "closed") return;
				sound = await context.decodeAudioData(bytes);
				samples.current.set(key, sound);
			}
			if (over()) return;
			await context.resume();
			if (over()) return;
			const node = context.createBufferSource();
			node.buffer = sound;
			node.connect(context.destination);
			node.onended = () => { if (!over()) hush(); };
			node.start();
			source.current = node;
			setHeard({ speaker, playing: true });
		} catch (e) {
			if (over()) return;
			setVoiceError((e as Error).message);
			hush();
		}
	}

	/** A speed is a thing to hear, not a number to know. */
	async function changeSpeed(speed: number): Promise<void> {
		// Made in the press: a browser may keep one silent that was made later.
		if (canSpeak) audioContext.current ??= new AudioContext();
		await saveSettings({ speed });
		// Keys may only be passing a speed, as they do a voice.
		if (canSpeak) void hear(chosenNow.current, PASSING_MS, speed);
	}

	/** Saves the voice pressed last; those pressed while a save runs are passed over. */
	async function choose(speaker: number): Promise<void> {
		wantedNow.current = speaker;
		setWanted(speaker);
		if (saving.current) return;
		saving.current = true;
		while (wantedNow.current !== null) {
			const sent: number = wantedNow.current;
			try {
				setData(await fetchJson<VoicePayload>("/api/voice/settings", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ speaker: sent }),
				}));
			} catch (e) {
				if (wantedNow.current === sent) setVoiceError((e as Error).message);
			}
			if (wantedNow.current === sent) wantedNow.current = null;
		}
		saving.current = false;
		setWanted(null);
	}

	/** A press on a voice, or an arrow key that came to it. */
	function press(speaker: number): void {
		const passing = arrowPressed.current;
		arrowPressed.current = false;
		setVoiceError(null);
		if (!data?.engine.available || !speaking) return;
		if (heard?.speaker === speaker) { heardWhenReady.current = null; hush(); return; }
		if (canSpeak) { void hear(speaker, passing ? PASSING_MS : 0); return; }
		// An arrow key only looks around; a press asks for the sound, and so for the model.
		if (passing && !speaking.download.running) return;
		// Made in the press: a browser may keep one silent that was made later.
		audioContext.current ??= new AudioContext();
		heardWhenReady.current = speaker;
		setHeard({ speaker, playing: false });
		if (speaking.download.running) return;
		void fetchJson(`/api/voice/models/${speaking.id}/download`, { method: "POST" }).then(load).catch((e: Error) => {
			heardWhenReady.current = null;
			hush();
			setVoiceError(e.message);
		});
	}

	const fetchFailed = speaking?.download.phase === "error";
	useEffect(() => {
		const speaker = heardWhenReady.current;
		if (speaker === null || (!canSpeak && !fetchFailed)) return;
		heardWhenReady.current = null;
		if (canSpeak) void hear(speaker);
		else hush();
	}, [canSpeak, fetchFailed]);

	const page = (content: ReactNode) => (
		<div className="landing ai-setup-page settings-voice" ref={pageRef}>
			{choosing
				? <PaneHeader back={<PaneBack aria-label="Back to Voice" onClick={showFirst} />} title="Voices" />
				: <PaneHeader title="Voice" />}
			<section className="ai-setup-section" aria-label="Voice">{content}</section>
		</div>
	);

	if (loading) return page(<p className="ai-setup-copy loads-late" role="status">Loading…</p>);

	if (loadError || !data) {
		return page(
			<div className="workspaces-error archived-rooms-note" role="alert"><span>{loadError ?? "Could not read the voice settings."}</span><button className="rs-btn" type="button" onClick={() => void load()}>Try again</button></div>,
		);
	}

	const settingsBusy = busy === "settings";
	const { settings } = data;
	const language = LANGUAGES.find((choice) => choice.id === settings.language)!.label;
	const chosen = wanted ?? settings.speaker;
	chosenNow.current = chosen;
	// What people do with the voice comes before what the voice needs to do it.
	const models = [...data.models].sort((a, b) => Number(a.kind === "speech-out") - Number(b.kind === "speech-out"));

	const bar = ({ running, receivedBytes, totalBytes }: VoiceDownload) => running && totalBytes > 0 && (
		<span className="voice-progress" aria-hidden="true"><span style={{ width: `${Math.round(Math.min(1, receivedBytes / totalBytes) * 100)}%` }} /></span>
	);
	const cancelButton = (model: VoiceModelRow) => (
		<button className="rs-btn" type="button" disabled={busy !== null} aria-label={`Cancel the download, ${MODEL_LABEL[model.kind]}`} onClick={() => void cancelDownload(model.id)}>Cancel</button>
	);

	const unavailable = !data.engine.available && (
		<div className="workspaces-error archived-rooms-note" role="alert">Voice is unavailable on this system. {said(data.engine.message ?? "")}</div>
	);
	const voiceTrouble = voiceError && <div className="workspaces-error archived-rooms-note" role="alert">{voiceError}</div>;

	if (choosing) {
		return page(
			<>
				{unavailable}
				<div className="voice-speakers" role="radiogroup" aria-label="Voice" onKeyDown={(event) => { arrowPressed.current = event.key.startsWith("Arrow"); }} onPointerDown={() => { arrowPressed.current = false; }}>
					{SPEAKERS.filter((speaker) => speaker.id < data.speakers).map((speaker) => {
						const playing = heard?.speaker === speaker.id && heard.playing;
						return (
							<label key={speaker.id} className={`settings-row settings-row-choice voice-speaker${heard?.speaker === speaker.id ? " is-heard" : ""}${playing ? " is-playing" : ""}`}>
								<input type="radio" name="voice-speaker" checked={chosen === speaker.id} onChange={() => void choose(speaker.id)} onClick={() => press(speaker.id)} />
								<span className="settings-row-label">{speaker.name}</span>
								<span className="settings-row-sub">{said(speaker.about)}</span>
								{chosen === speaker.id && <span className="voice-speaker-mark" aria-hidden="true"><CheckIcon size={16} /></span>}
								{data.engine.available && <span className="voice-speaker-mark voice-speaker-sound" aria-hidden="true">{playing ? <SoundWaveIcon size={16} /> : heard?.speaker === speaker.id ? <SpinnerIcon size={16} /> : <PlayIcon />}</span>}
							</label>
						);
					})}
				</div>
				<PaneFoot>{VOICES_LINE}</PaneFoot>
				{data.engine.available && speaking && !speaking.installed && (speaking.download.running || !voiceError) && (
					<div className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-sub" role="status">{downloadLine(speaking.download) ?? `The voices are fetched the first time you press one, ${megabytes(speaking.bytes)}.`}</span>
							{bar(speaking.download)}
						</div>
						{speaking.download.running && cancelButton(speaking)}
					</div>
				)}
				{voiceTrouble}
			</>,
		);
	}

	return page(
		<>
			{unavailable}

			{remoteClient.remote ? (
				<p className="cli-note">
					{speakerName(settings.speaker)} at {settings.speed.toFixed(1)}×, language {language}, dictation key {formatTalkKey(settings.talkKey || defaultTalkKey(isMac), isMac)}. Voice is set up on the computer itself.
				</p>
			) : (
				<>
					<div className="settings-group">
						<div className="settings-rows">
							<PageRow opens="voices" label="Voice" value={speakerName(chosen)} onOpen={() => { hush(); setChoosing(true); }} />
							<label className="settings-row">
								<div className="settings-row-main"><span className="settings-row-label">Speed</span></div>
								<select value={String(settings.speed)} disabled={settingsBusy} onChange={(e) => void changeSpeed(Number(e.target.value))}>
									{SPEEDS.map((speed) => <option key={speed} value={String(speed)}>{speed.toFixed(1)}×</option>)}
								</select>
							</label>
							<label className="settings-row">
								<div className="settings-row-main"><span className="settings-row-label">Rooms speak</span></div>
								<select value={settings.language} disabled={settingsBusy} onChange={(e) => void saveSettings({ language: e.target.value as VoiceLanguage })}>
									{LANGUAGES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
								</select>
							</label>
							<label className="settings-row">
								<div className="settings-row-main">
									<span className="settings-row-label">Pauses</span>
									<span className="settings-row-sub">How long a room waits for you to go on</span>
								</div>
								<select value={settings.pauses} disabled={settingsBusy} onChange={(e) => void saveSettings({ pauses: e.target.value })}>
									{PAUSES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
								</select>
							</label>
							<div className={`settings-row${settingsBusy ? " pending" : ""}`}>
								<div className="settings-row-main">
									<span className="settings-row-label">Dictation key</span>
									<span className="settings-row-sub" role={keyHint ? "status" : undefined}>{keyHint ?? "Tap it, or hold it while you speak"}</span>
								</div>
								<button
									type="button"
									className="rs-btn"
									disabled={settingsBusy}
									aria-label={recordingKey ? "Press the new dictation key" : `Change the dictation key, now ${formatTalkKey(settings.talkKey || defaultTalkKey(isMac), isMac)}`}
									onClick={() => { setKeyHint(null); setRecordingKey(true); }}
								>
									{recordingKey ? "Press a combination…" : formatTalkKey(settings.talkKey || defaultTalkKey(isMac), isMac)}
								</button>
							</div>
						</div>
					</div>
					{voiceTrouble}
				</>
			)}

			<div className="settings-group">
				<GroupHeader kicker="On this computer" />
				<div className="settings-rows">
					{models.map((model) => {
						const { running } = model.download;
						const label = MODEL_LABEL[model.kind];
						return (
							<div key={model.id} className="settings-row">
								<div className="settings-row-main">
									<span className="settings-row-label">{label}</span>
									<span className="settings-row-sub" role="status">{(model.installed ? null : downloadLine(model.download)) ?? modelLine(model)}</span>
									{bar(model.download)}
								</div>
								{!remoteClient.remote && (model.installed ? (
									<button className="rs-btn" type="button" disabled={busy !== null} aria-label={`Delete the files for “${label}”`} onClick={() => void remove(model)}>{busy === model.id ? "Deleting…" : "Delete"}</button>
								) : running ? cancelButton(model) : (
									<button
										className="rs-btn"
										type="button"
										disabled={busy !== null || !data.engine.available}
										aria-label={`Download the files for “${label}”`}
										title={`${model.name}, ${megabytes(model.bytes)}, ${FROM[model.kind]}, checked against a known checksum before use`}
										onClick={() => void download(model.id)}
									>
										{busy === model.id ? "Downloading…" : "Download"}
									</button>
								))}
							</div>
						);
					})}
				</div>
				<PaneFoot>{WORDS_GO}</PaneFoot>
			</div>
			{error && <div className="workspaces-error archived-rooms-note" role="alert">{error}</div>}
		</>,
	);
}
