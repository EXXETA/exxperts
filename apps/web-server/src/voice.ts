import { type ChildProcess, execFile, spawn, type StdioOptions } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import type { FastifyInstance } from "fastify";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { SPOKEN_LANGUAGES, guessLanguage, type SpokenLanguage } from "./voice-language.js";
import { BETTER_LISTENING, betterListeningFits, betterTrouble, giveUpOnBetter, tryBetterAgain, unpackEngine } from "./voice-better.js";
import { VOICES_APART } from "./call-notes/voices-model.js";
import type { VoicePart } from "./call-notes/who-spoke.js";
import { endModels, hearWith, holdModels, loadModel, speakWith, tellApartWith } from "./voice-models.js";
import { sayNumbers } from "./voice-numbers.js";
import { asWritten } from "./voice-written.js";
import { LISTENING_RATE, Listener, MORE_TIME, type ListeningEvent, type ListeningMode } from "./voice-listening.js";

/**
 * Voice: the models exxperts talks with, and the routes that serve them.
 *
 * Nothing here uses the operating system's speech or a speech service. Both
 * directions run on this computer from two models, fetched the first time the
 * person presses the microphone or the voice button; Settings, Voice lists
 * them with their sizes and a delete, and offers a fast enough computer a
 * better one for listening (voice-better.ts). The same files behave the same on every platform the server
 * runs on, and a paired phone gets the same voice because the audio is made
 * here and only played there.
 *
 * Both models run through one optional native dependency, sherpa-onnx-node.
 * It is loaded lazily and behind a try/catch, like the image renderer: a
 * machine without the platform binary keeps every other feature and the Voice
 * tab says so in words.
 */

export type VoiceModelId = "supertonic-3" | "fast-conformer" | "parakeet-ultra" | "voices-apart";
type PinnedFile = { url: string; sha256: string; bytes: number };

export type VoiceModel = {
	id: VoiceModelId;
	name: string;
	/** What it does, in the user's terms. */
	blurb: string;
	/** "speech-in-better" is an extra beside "speech-in", and nothing waits for it. "voices-apart" is for the notes of calls. */
	kind: "speech-out" | "speech-in" | "speech-in-better" | "voices-apart";
	languages: number;
	url: string;
	sha256: string;
	bytes: number;
	/** Its folder under the models root, as the archive names it. */
	dir: string;
	/** Files that must exist for the model to count as installed. */
	files: string[];
	/** A small file the model needs beside its archive, saved into its folder. */
	beside?: PinnedFile & { file: string; /** It isn't small, so it is part of the size and of the progress. */ counts?: true };
	/** The name its one file gets, where the download is no archive. */
	single?: string;
	/** npm packages that run it, unpacked into its folder. */
	engine?: (PinnedFile & { name: string })[];
};

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

export const VOICE_MODELS: readonly VoiceModel[] = [
	{
		id: "supertonic-3",
		name: "Supertonic 3",
		blurb: "The voice a room speaks with, in a conversation. Ten speakers.",
		kind: "speech-out",
		languages: 31,
		url: `${RELEASES}/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2`,
		sha256: "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427",
		bytes: 128774318,
		dir: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11",
		files: ["duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin"],
	},
	{
		id: "fast-conformer",
		name: "FastConformer",
		blurb: "Turns what you say into text, for dictation and conversations: English, German, French and Spanish.",
		kind: "speech-in",
		languages: 4,
		url: `${RELEASES}/asr-models/sherpa-onnx-nemo-fast-conformer-transducer-en-de-es-fr-14288-int8.tar.bz2`,
		sha256: "69416bd0845a8c1e78a110e7a6434fcf94af0c0c905d4d4d288e42d7b013af74",
		bytes: 106902947,
		dir: "sherpa-onnx-nemo-fast-conformer-transducer-en-de-es-fr-14288-int8",
		files: ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"],
		// Tells a voice from other sound, so a conversation knows when someone speaks and stops.
		beside: {
			file: "silero_vad.onnx",
			url: `${RELEASES}/asr-models/silero_vad.onnx`,
			sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
			bytes: 643854,
		},
	},
];

/** The models this computer can use. */
function offeredVoiceModels(): readonly VoiceModel[] {
	return [...VOICE_MODELS, ...(betterListeningFits() ? [BETTER_LISTENING] : []), VOICES_APART];
}

export function findVoiceModel(id: string): VoiceModel | null {
	return offeredVoiceModels().find((model) => model.id === id) ?? null;
}

/** All that is fetched for a model, but the small file beside it. */
function downloadBytes(model: VoiceModel): number {
	return (model.engine ?? []).reduce((sum, file) => sum + file.bytes, model.bytes + (model.beside?.counts ? model.beside.bytes : 0));
}

function modelsRoot(): string {
	return productAppStatePath("voice", "models");
}

function modelDir(model: VoiceModel): string {
	return path.join(modelsRoot(), model.dir);
}

export function isVoiceModelInstalled(model: VoiceModel): boolean {
	const dir = modelDir(model);
	return [...model.files, ...(model.beside ? [model.beside.file] : [])].every((file) => fs.existsSync(path.join(dir, file)));
}

// ── Settings ────────────────────────────────────────────────────────────────

export type VoiceLanguage = "auto" | SpokenLanguage;
/** How long a conversation waits when the person pauses (voice-listening.ts), against the normal wait. */
const PAUSES = { quick: 0.7, normal: 1, patient: MORE_TIME } as const;
export type VoicePauses = keyof typeof PAUSES;
/** `talkKey` is empty until one is chosen: the page then takes the one that suits the computer it is on. */
export type VoiceSettings = { speaker: number; speed: number; language: VoiceLanguage; talkKey: string; pauses: VoicePauses };

/** Supertonic 3 ships ten voice styles; the engine reports the same number. */
export const SPEAKER_COUNT = 10;
const SPEEDS = { min: 0.7, max: 1.4 };
const SETTINGS_FILE = "voice.json";
const DEFAULT_SETTINGS: VoiceSettings = { speaker: 3, speed: 1, language: "auto", talkKey: "", pauses: "normal" };

/**
 * The talk key as the client stores it: modifiers, then the key's code if
 * there is one, "Alt+Space", "Ctrl+Alt" or "Fn+Shift". A key needs at least
 * one modifier, so a plain letter can never be taken away from typing;
 * modifiers on their own need at least two, so a lone Shift stays a Shift.
 */
const TALK_KEY_MODIFIERS = new Set(["Ctrl", "Alt", "Shift", "Meta", "Fn"]);
export function isValidTalkKey(text: string): boolean {
	if (text.length > 60) return false;
	const parts = text.split("+");
	if (parts.some((part) => !part)) return false;
	const modifiers = new Set<string>();
	let code: string | null = null;
	for (const [index, part] of parts.entries()) {
		if (TALK_KEY_MODIFIERS.has(part)) {
			if (modifiers.has(part) || code) return false;
			modifiers.add(part);
		} else if (index === parts.length - 1 && /^[A-Za-z0-9]{1,20}$/.test(part)) {
			code = part;
		} else {
			return false;
		}
	}
	return code ? modifiers.size >= 1 : modifiers.size >= 2;
}

export class VoiceSettingsError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "VoiceSettingsError";
	}
}

/** The voice model needed for this request is not downloaded. */
export class VoiceModelMissingError extends Error {
	constructor(public readonly model: VoiceModel) {
		super(`${model.kind === "speech-in" ? "The listening model" : "The speaking model"} is not downloaded yet.`);
		this.name = "VoiceModelMissingError";
	}
}

/** The native speech runtime could not be loaded on this system. */
export class VoiceUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "VoiceUnavailableError";
	}
}

export function readVoiceSettings(): VoiceSettings {
	// ponytail: three cosmetic values; a broken file falls back to defaults and
	// the next save replaces it, unlike the search settings that refuse to save.
	try {
		const raw = JSON.parse(fs.readFileSync(productAppStatePath(SETTINGS_FILE), "utf8"));
		return normalizeSettings({ ...DEFAULT_SETTINGS, ...raw });
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

function normalizeSettings(input: Record<string, unknown>): VoiceSettings {
	const speaker = Number(input.speaker);
	if (!Number.isInteger(speaker) || speaker < 0 || speaker >= SPEAKER_COUNT) {
		throw new VoiceSettingsError(`The speaker must be one of the ${SPEAKER_COUNT} voices.`);
	}
	const speed = Number(input.speed);
	if (!Number.isFinite(speed) || speed < SPEEDS.min || speed > SPEEDS.max) {
		throw new VoiceSettingsError(`The speed must be between ${SPEEDS.min} and ${SPEEDS.max}.`);
	}
	const language = String(input.language ?? "") as VoiceLanguage;
	if (language !== "auto" && !SPOKEN_LANGUAGES.includes(language)) {
		throw new VoiceSettingsError(`The language must be auto, ${SPOKEN_LANGUAGES.join(", ")}.`);
	}
	const talkKey = String(input.talkKey ?? "");
	if (talkKey && !isValidTalkKey(talkKey)) {
		throw new VoiceSettingsError("The dictation key must be a key with a modifier, or two or more modifiers together, for example Ctrl+Space or Ctrl+Alt.");
	}
	const pauses = String(input.pauses ?? "") as VoicePauses;
	if (!Object.hasOwn(PAUSES, pauses)) throw new VoiceSettingsError(`Pauses must be ${Object.keys(PAUSES).join(", ")}.`);
	return { speaker, speed: Math.round(speed * 100) / 100, language, talkKey, pauses };
}

export function writeVoiceSettings(patch: Partial<Record<keyof VoiceSettings, unknown>>): VoiceSettings {
	const next = normalizeSettings({ ...readVoiceSettings(), ...definedOnly(patch) });
	const filePath = productAppStatePath(SETTINGS_FILE);
	fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
	writeFileAtomic(filePath, `${JSON.stringify(next, null, 2)}\n`);
	return next;
}

function definedOnly<T extends object>(input: T): Partial<T> {
	return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as Partial<T>;
}

// ── Downloads ───────────────────────────────────────────────────────────────

export type VoiceDownloadPhase = "idle" | "downloading" | "verifying" | "extracting" | "ready" | "error";
export type VoiceDownload = {
	phase: VoiceDownloadPhase;
	receivedBytes: number;
	totalBytes: number;
	/** How much of the archive is unpacked: on a fast connection that takes longer than the download. */
	unpackedBytes: number;
	/** Why it stopped, in the phases that stopped. */
	message: string | null;
	/** True while work is in flight, so the screen knows to keep polling. */
	running: boolean;
};

const downloads = new Map<VoiceModelId, VoiceDownload>();
/** The running ones, to stop them by. */
const stops = new Map<VoiceModelId, AbortController>();

function downloadState(model: VoiceModel): VoiceDownload {
	return downloads.get(model.id) ?? { phase: "idle", receivedBytes: 0, totalBytes: downloadBytes(model), unpackedBytes: 0, message: null, running: false };
}

/** A dropped connection is picked up again this often before the download gives up. */
const DOWNLOAD_TRIES = 4;

/**
 * Start fetching a model. Returns immediately with the state; the screen polls
 * the settings payload. Asking twice while one runs reports the run, never a
 * second one. A download that broke off goes on from where it stopped, also
 * after a restart. It is unpacked only when its digest matches the pinned one, never
 * while it arrives: a download that started over could hand the unpacker other
 * bytes than the ones that were checked.
 */
export function startVoiceModelDownload(model: VoiceModel): VoiceDownload {
	const current = downloads.get(model.id);
	if (current?.running) return current;
	if (isVoiceModelInstalled(model)) {
		const ready: VoiceDownload = { phase: "ready", receivedBytes: downloadBytes(model), totalBytes: downloadBytes(model), unpackedBytes: downloadBytes(model), message: null, running: false };
		downloads.set(model.id, ready);
		return ready;
	}
	const state: VoiceDownload = { phase: "downloading", receivedBytes: 0, totalBytes: downloadBytes(model), unpackedBytes: 0, message: null, running: true };
	downloads.set(model.id, state);
	const stop = new AbortController();
	stops.set(model.id, stop);
	void runDownload(model, state, stop.signal).finally(() => { if (stops.get(model.id) === stop) stops.delete(model.id); });
	return state;
}

/** The person changed their mind. What was fetched stays, so the next ask goes on from there; only the large extra, which nothing else asks for, leaves nothing behind. */
export function stopVoiceModelDownload(model: VoiceModel): VoiceDownload {
	stops.get(model.id)?.abort();
	return downloadState(model);
}

const partOf = (model: VoiceModel) => path.join(modelsRoot(), `${model.dir}${model.single ? "" : ".tar.bz2"}.part`);

async function runDownload(model: VoiceModel, state: VoiceDownload, stop: AbortSignal): Promise<void> {
	const root = modelsRoot();
	const partPath = partOf(model);
	try {
		fs.mkdirSync(root, { recursive: true, mode: 0o700 });
		if (!model.files.every((file) => fs.existsSync(path.join(modelDir(model), file)))) {
			// Beside its place first: a model half unpacked must never look like a whole one.
			const unpacking = path.join(root, `.unpacking-${model.id}`);
			const fresh = () => {
				fs.rmSync(unpacking, { recursive: true, force: true });
				fs.mkdirSync(path.join(unpacking, model.dir), { recursive: true, mode: 0o700 });
			};
			let before = 0;
			const got = (received: number) => { state.receivedBytes = before + received; };
			try {
				fresh();
				for (const file of model.engine ?? []) {
					const archive = path.join(unpacking, "engine.tgz");
					await fetchChecked(file, archive, got, () => {}, stop);
					const into = path.join(unpacking, model.dir, "engine", "node_modules", ...file.name.split("/"));
					fs.mkdirSync(into, { recursive: true });
					await unpackEngine(archive, into, stop);
					fs.rmSync(archive);
					before += file.bytes;
				}
				await fetchChecked(model, partPath, got, () => { state.phase = "verifying"; }, stop);
				state.phase = "extracting";
				if (model.single) fs.renameSync(partPath, path.join(unpacking, model.dir, model.single));
				else await extractTarBz2(partPath, unpacking, (bytes) => { state.unpackedBytes = bytes; }, stop);
				fs.rmSync(modelDir(model), { recursive: true, force: true });
				fs.renameSync(path.join(unpacking, model.dir), modelDir(model));
			} finally {
				fs.rmSync(unpacking, { recursive: true, force: true });
			}
			fs.rmSync(partPath, { force: true });
		}
		if (model.beside) {
			const file = path.join(modelDir(model), model.beside.file);
			if (model.beside.counts) state.phase = "downloading";
			await fetchChecked(model.beside, `${file}.part`, (received) => { if (model.beside?.counts) state.receivedBytes = model.bytes + received; }, () => {}, stop);
			fs.renameSync(`${file}.part`, file);
		}
		if (!isVoiceModelInstalled(model)) throw new Error("The archive did not contain the expected model files.");
		state.phase = "ready";
	} catch (error) {
		if (stop.aborted) {
			state.phase = "idle";
			if (model.kind === "speech-in-better") fs.rmSync(partPath, { force: true });
		}
		else {
			state.phase = "error";
			state.message = (error as Error).message;
		}
	} finally {
		state.running = false;
	}
}

/** Fetches a file, going on from what is already there, and keeps it only when its digest is the pinned one. */
async function fetchChecked(file: PinnedFile, partPath: string, onProgress: (received: number) => void, onComplete: () => void, stop: AbortSignal): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			let have = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
			if (have < file.bytes) {
				const res = await fetch(file.url, { redirect: "follow", signal: stop, ...(have > 0 ? { headers: { range: `bytes=${have}-` } } : {}) });
				if (!res.ok || !res.body) throw new Error(`The download answered ${res.status}. Try again in a moment.`);
				// A server that sends the whole file again starts it over.
				if (res.status !== 206) have = 0;
				const count = async function* (chunks: AsyncIterable<Uint8Array>) {
					for await (const chunk of chunks) {
						have += chunk.length;
						onProgress(have);
						yield chunk;
					}
				};
				await pipeline(res.body as unknown as AsyncIterable<Uint8Array>, count, fs.createWriteStream(partPath, { mode: 0o600, flags: have > 0 ? "a" : "w" }));
				if (have < file.bytes) throw new Error("The download broke off. Try again, and it goes on from there.");
			}
			break;
		} catch (error) {
			if (stop.aborted) throw error;
			if (attempt >= DOWNLOAD_TRIES) throw (error as { code?: string }).code === "ENOSPC" ? new Error("The disk is full. Make some room and try again; it goes on from there.") : (error as { cause?: unknown }).cause ? new Error("exxperts needs the internet once to get the voice. Connect and try again.") : error;
			await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
		}
	}
	onComplete();
	const hash = crypto.createHash("sha256");
	for await (const chunk of fs.createReadStream(partPath)) hash.update(chunk as Buffer);
	if (hash.digest("hex") !== file.sha256) {
		fs.rmSync(partPath, { force: true });
		throw new Error("The downloaded file did not match its published checksum, so it was discarded. Try again.");
	}
}

/** Windows' own, by its place: one that came with another program can stand before it on the PATH. */
const tarProgram = () => (process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar");

/** Whether this tar unpacks bzip2 itself. macOS and Linux always can; the one of older Windows versions can't, and its version line then doesn't name the library. */
export function tarKnowsBzip2(tar: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
	if (platform !== "win32") return Promise.resolve(true);
	return new Promise((resolve) => execFile(tar, ["--version"], { timeout: 10_000, windowsHide: true, encoding: "utf8" }, (error, printed) => resolve(!error && /bz2lib/i.test(printed))));
}

// Node has no bzip2, and every platform the server ships for has a tar (bsdtar
// on macOS and Windows 10+, GNU tar on Linux). Where that tar knows no bzip2,
// voice-unbzip.mjs unpacks that part before it, which takes about half a minute a model.
export async function extractTarBz2(archive: string, destination: string, onProgress: (unpacked: number) => void, stop: AbortSignal, tar = tarProgram(), knowsBzip2 = tarKnowsBzip2(tar)): Promise<void> {
	const alone = await knowsBzip2;
	const children: ChildProcess[] = [];
	const start = (program: string, args: string[], stdio: StdioOptions, missing: string) => {
		const child = spawn(program, args, { stdio, windowsHide: true, signal: stop });
		children.push(child);
		let stderr = "";
		child.stderr!.on("data", (data) => { stderr += String(data); });
		const ended = new Promise<void>((resolve, reject) => {
			child.on("error", (error) => { if (!stop.aborted) reject(new Error(missing, { cause: error })); });
			child.on("close", (code) => (code === 0 ? resolve() : reject(stop.aborted ? stop.reason : new Error(`Unpacking failed: ${stderr.trim() || `${path.basename(program)} exited with ${code}`}`))));
		});
		return { child, ended };
	};
	// The archive goes in through a pipe, so what was taken shows how far it is.
	const unpacker = start(tar, [alone ? "-xjf" : "-xf", "-", "-C", destination], ["pipe", "ignore", "pipe"], "This system has no tar command to unpack the model with.");
	const before = alone ? null : start(process.execPath, [fileURLToPath(new URL("./voice-unbzip.mjs", import.meta.url))], ["pipe", "pipe", "pipe"], "The model could not be unpacked on this computer.");
	let taken = 0;
	const count = async function* (chunks: AsyncIterable<Buffer>) {
		for await (const chunk of chunks) {
			yield chunk;
			taken += chunk.length;
			onProgress(taken);
		}
	};
	try {
		// When a program gives up, its own words say more than the pipe that broke.
		await Promise.all([
			unpacker.ended,
			before?.ended,
			before && pipeline(before.child.stdout!, unpacker.child.stdin!, { signal: stop }).catch(() => {}),
			pipeline(fs.createReadStream(archive), count, (before ?? unpacker).child.stdin!, { signal: stop }).catch(() => {}),
		]);
	} catch (error) {
		// The other one would go on writing into the folder that is cleared next.
		for (const child of children) child.kill();
		throw error;
	}
}

export function deleteVoiceModel(model: VoiceModel): void {
	endModels();
	// Windows may hold the files a moment longer than the process that read them.
	fs.rmSync(modelDir(model), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	fs.rmSync(partOf(model), { force: true });
	downloads.delete(model.id);
	if (model.kind === "speech-in-better") tryBetterAgain();
}

// ── Engines ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sherpa = any;
let sherpa: Sherpa | null | undefined;
let sherpaMessage: string | null = null;

async function loadSherpa(): Promise<Sherpa | null> {
	if (sherpa !== undefined) return sherpa;
	try {
		const mod = await import("sherpa-onnx-node");
		sherpa = (mod as { default?: Sherpa }).default ?? mod;
	} catch (error) {
		sherpa = null;
		sherpaMessage = `The speech runtime could not be loaded on this system (${(error as Error).message.split("\n")[0]}).`;
	}
	return sherpa;
}

export async function voiceEngineStatus(): Promise<{ available: boolean; message: string | null }> {
	return { available: (await loadSherpa()) !== null, message: sherpaMessage };
}

async function requireEngine(id: VoiceModelId): Promise<{ s: Sherpa; dir: string }> {
	const s = await loadSherpa();
	if (!s) throw new VoiceUnavailableError(sherpaMessage ?? "The speech runtime is unavailable.");
	const model = findVoiceModel(id)!;
	if (!isVoiceModelInstalled(model)) throw new VoiceModelMissingError(model);
	return { s, dir: modelDir(model) };
}

// ── Speech out ──────────────────────────────────────────────────────────────

export const MAX_TTS_CHARS = 2000;

/** Passes over a sentence's sound: more is finer and slower. The first words of an answer take fewer, so they come sooner. */
const SPEECH_STEPS = 5;
const FIRST_SPEECH_STEPS = 4;

export async function synthesizeSpeech(text: string, overrides: Partial<VoiceSettings> = {}, options: { first?: boolean; conversation?: SpokenLanguage } = {}): Promise<{ wav: Buffer; seconds: number; samples: Float32Array; sampleRate: number }> {
	const { dir } = await requireEngine("supertonic-3");
	const settings = normalizeSettings({ ...readVoiceSettings(), ...definedOnly(overrides) });
	const lang = settings.language === "auto" ? guessLanguage(text, options.conversation) : settings.language;
	const audio = await speakWith(dir, sayNumbers(text, lang), { sid: settings.speaker, speed: settings.speed, numSteps: options.first ? FIRST_SPEECH_STEPS : SPEECH_STEPS, extra: { lang } });
	const samples = withoutSilentEnds(audio.samples, audio.sampleRate);
	return { wav: wavFromFloat32(samples, audio.sampleRate), seconds: samples.length / audio.sampleRate, samples, sampleRate: audio.sampleRate };
}

/**
 * The model puts a third of a second of silence before each sentence and half
 * a second after it. Cut to a breath, the answer starts that much sooner, and
 * the player sets the pauses between sentences.
 */
export function withoutSilentEnds(samples: Float32Array, sampleRate: number): Float32Array {
	const loud = (at: number) => Math.abs(samples[at]) >= 0.01;
	let from = 0;
	while (from < samples.length && !loud(from)) from++;
	if (from === samples.length) return samples;
	let to = samples.length - 1;
	while (to > from && !loud(to)) to--;
	return samples.slice(Math.max(0, from - Math.round(sampleRate * 0.03)), Math.min(samples.length, to + Math.round(sampleRate * 0.08)));
}

/** 16-bit mono PCM in a RIFF container: what every browser decodes without a codec. */
export function wavFromFloat32(samples: Float32Array, sampleRate: number): Buffer {
	const data = Buffer.alloc(samples.length * 2);
	for (let i = 0; i < samples.length; i++) {
		const clamped = Math.max(-1, Math.min(1, samples[i]));
		data.writeInt16LE(Math.round(clamped * 32767), i * 2);
	}
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + data.length, 4);
	header.write("WAVE", 8);
	header.write("fmt ", 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(sampleRate, 24);
	header.writeUInt32LE(sampleRate * 2, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36);
	header.writeUInt32LE(data.length, 40);
	return Buffer.concat([header, data]);
}

// ── Speech in ───────────────────────────────────────────────────────────────

/**
 * Who hears: the better model where it is here and works, else the usual one,
 * whose folder is `dir`. When the better one breaks off, the usual one hears
 * the same sound again and stays, so the person loses no word.
 */
function hearing(dir: string): { ready(): Promise<void>; hear(samples: Float32Array): Promise<string> } {
	let better = betterListeningFits() && !betterTrouble() && isVoiceModelInstalled(BETTER_LISTENING);
	const withBetter = async <T>(how: (dir: string) => Promise<T>, usual: () => Promise<T>): Promise<T> => {
		if (better && !betterTrouble()) {
			try {
				return await how(modelDir(BETTER_LISTENING));
			} catch (error) {
				better = false;
				// Deleted in the middle of a call, it didn't fail.
				if (isVoiceModelInstalled(BETTER_LISTENING)) giveUpOnBetter(error);
			}
		}
		return usual();
	};
	return {
		ready: () => withBetter((at) => loadModel("listen-better", at), () => loadModel("listen", dir)),
		hear: (samples) => withBetter((at) => hearWith("listen-better", at, samples), () => hearWith("listen", dir, samples)),
	};
}

/**
 * What hears words, and what tells a voice from other sound: from a microphone, or in a recording (call-notes/listening.ts).
 * The models stay loaded until it is released.
 */
export async function createEars(): Promise<{ hear(samples: Float32Array): Promise<string>; voiced(samples: Float32Array): boolean; /** Tells voices apart; null where that model isn't here. */ apart: ((samples: Float32Array) => Promise<VoicePart[]>) | null; release(): void }> {
	const { s, dir } = await requireEngine("fast-conformer");
	const letGo = holdModels();
	const { ready, hear } = hearing(dir);
	try {
		await ready();
	} catch (error) {
		letGo();
		throw error;
	}
	const detector = new s.Vad({
		sileroVad: { model: path.join(dir, "silero_vad.onnx"), threshold: 0.5, minSilenceDuration: 0.1, minSpeechDuration: 0.1, maxSpeechDuration: 60, windowSize: 512 },
		sampleRate: LISTENING_RATE,
		numThreads: 1,
		debug: false,
	}, 70);
	const voiced = (samples: Float32Array): boolean => {
		detector.acceptWaveform(samples);
		// Its own cut pieces are not used, only whether it hears a voice now.
		while (!detector.isEmpty()) detector.pop();
		return detector.isDetected();
	};
	const apart = isVoiceModelInstalled(VOICES_APART) ? (samples: Float32Array) => tellApartWith(modelDir(VOICES_APART), samples) : null;
	return { hear, voiced, apart, release: letGo };
}

/** How many talk with a room or dictate now, and what waits until nobody does. */
let talking = 0;
const quiet = new Set<() => void>();

/** Resolves while nobody talks. There is one voice process, and a long piece of a recording would keep a person waiting in it. */
export async function whenNobodyTalks(): Promise<void> {
	while (talking > 0) await new Promise<void>((resolve) => { quiet.add(resolve); });
}

/** A microphone stream's listener (voice-listening.ts) on this computer's models. */
export async function createListener(mode: ListeningMode, onEvent: (event: ListeningEvent) => void, onError: (error: Error) => void): Promise<Listener & { release(): void }> {
	const { hear, voiced, release } = await createEars();
	const listener = new Listener({
		mode,
		hear,
		voiced,
		onEvent,
		onError,
		patience: () => PAUSES[readVoiceSettings().pauses],
	});
	talking += 1;
	let released = false;
	return Object.assign(listener, {
		release() {
			if (released) return;
			released = true;
			listener.close();
			release();
			talking -= 1;
			if (talking > 0) return;
			for (const go of quiet) go();
			quiet.clear();
		},
	});
}

/** The conversations that listen now, each told how the app's own voice sounds to it, with the paired device it runs on (undefined: this computer). */
const conversations = new Map<(text: string, heard: string) => void, string | undefined>();

/** The paired device a request comes from; undefined for one at the computer. */
const deviceOf = (req: unknown): string | undefined => (req as { exxRemoteDevice?: { id: string } }).exxRemoteDevice?.id;

/**
 * A sentence the voice says, heard once by the model that listens. Through the
 * loudspeaker it comes back as these words and not as the written ones: "4,500"
 * as "four five hundred". The page needs them to know its own voice again.
 * Only the device that asked for the sentence is told: another one can't hear
 * it, and must not read what is said in a room that may be hidden from it.
 */
export async function tellHowItSounds(text: string, samples: Float32Array, sampleRate: number, device?: string): Promise<void> {
	const listening = () => [...conversations].filter(([, on]) => on === device).map(([tell]) => tell);
	if (listening().length === 0) return;
	const { dir } = await requireEngine("fast-conformer");
	const ratio = sampleRate / LISTENING_RATE;
	const heard = await hearing(dir).hear(Float32Array.from({ length: Math.floor(samples.length / ratio) }, (_, i) => {
		const at = Math.floor(i * ratio);
		return samples[at] + ((samples[at + 1] ?? 0) - samples[at]) * (i * ratio - at);
	}));
	// The page gets the words while they are said and figures once they are whole: its voice is known by either.
	const written = asWritten(heard);
	for (const tell of listening()) tell(text, written === heard ? heard : `${heard} ${written}`);
}

/** The page's sound: 16-bit little-endian samples at 16 kHz. */
export function samplesFromPcm16(frame: Buffer): Float32Array {
	const samples = new Float32Array(frame.length >> 1);
	for (let i = 0; i < samples.length; i++) samples[i] = frame.readInt16LE(i * 2) / 32768;
	return samples;
}

// ── Routes ──────────────────────────────────────────────────────────────────

/** The routes below, for the remote policy coverage smoke. */
export const VOICE_ROUTE_KEYS = [
	"GET /api/voice/settings",
	"PUT /api/voice/settings",
	"POST /api/voice/models/:id/download",
	"DELETE /api/voice/models/:id/download",
	"DELETE /api/voice/models/:id",
	"POST /api/voice/tts",
	"GET /ws/voice",
] as const;

export async function voiceSettingsPayload() {
	return {
		settings: readVoiceSettings(),
		engine: await voiceEngineStatus(),
		speakers: SPEAKER_COUNT,
		models: offeredVoiceModels().map((model) => ({
			id: model.id,
			name: model.name,
			blurb: model.blurb,
			kind: model.kind,
			languages: model.languages,
			bytes: downloadBytes(model),
			installed: isVoiceModelInstalled(model),
			...(model.kind === "speech-in-better" ? { trouble: betterTrouble() } : {}),
			download: downloadState(model),
		})),
	};
}

export function registerVoiceApi(app: FastifyInstance): void {
	app.get("/api/voice/settings", async () => voiceSettingsPayload());

	app.put("/api/voice/settings", async (req, reply) => {
		const body = (req.body ?? {}) as Record<string, unknown>;
		try {
			writeVoiceSettings({ speaker: body.speaker, speed: body.speed, language: body.language, talkKey: body.talkKey, pauses: body.pauses });
		} catch (error) {
			if (error instanceof VoiceSettingsError) return reply.code(400).send({ error: error.message });
			return reply.code(500).send({ error: (error as Error).message });
		}
		return voiceSettingsPayload();
	});

	app.post("/api/voice/models/:id/download", async (req, reply) => {
		const model = findVoiceModel(String((req.params as { id: string }).id));
		if (!model) return reply.code(404).send({ error: "No such voice model." });
		return startVoiceModelDownload(model);
	});

	app.delete("/api/voice/models/:id/download", async (req, reply) => {
		const model = findVoiceModel(String((req.params as { id: string }).id));
		if (!model) return reply.code(404).send({ error: "No such voice model." });
		return stopVoiceModelDownload(model);
	});

	app.delete("/api/voice/models/:id", async (req, reply) => {
		const model = findVoiceModel(String((req.params as { id: string }).id));
		if (!model) return reply.code(404).send({ error: "No such voice model." });
		if (downloadState(model).running) return reply.code(409).send({ error: "It is still downloading. Cancel that first." });
		deleteVoiceModel(model);
		return voiceSettingsPayload();
	});

	// One sentence in, a WAV out. The client asks per sentence and prefetches
	// the next while one plays, which is why this is a plain request and not a
	// stream.
	app.post("/api/voice/tts", async (req, reply) => {
		const body = (req.body ?? {}) as Record<string, unknown>;
		const text = String(body.text ?? "").trim();
		if (!text) return reply.code(400).send({ error: "Nothing to say." });
		if (text.length > MAX_TTS_CHARS) return reply.code(400).send({ error: `Speak at most ${MAX_TTS_CHARS} characters at a time.` });
		try {
			const { wav, seconds, samples, sampleRate } = await synthesizeSpeech(text, {
				speaker: body.speaker as number | undefined,
				speed: body.speed as number | undefined,
				language: body.language as VoiceLanguage | undefined,
			}, { first: body.first === true, ...(SPOKEN_LANGUAGES.includes(body.conversation as SpokenLanguage) ? { conversation: body.conversation as SpokenLanguage } : {}) });
			// After the sound is on its way, so the voice never waits for it.
			reply.raw.once("finish", () => void tellHowItSounds(text, samples, sampleRate, deviceOf(req)).catch(() => {}));
			return reply.type("audio/wav").header("cache-control", "no-store").header("x-voice-seconds", seconds.toFixed(2)).send(wav);
		} catch (error) {
			if (error instanceof VoiceSettingsError) return reply.code(400).send({ error: error.message });
			if (error instanceof VoiceModelMissingError) return reply.code(409).send({ error: error.message, code: "model_missing", model: error.model.id });
			if (error instanceof VoiceUnavailableError) return reply.code(503).send({ error: error.message, code: "voice_unavailable" });
			return reply.code(500).send({ error: (error as Error).message });
		}
	});

	// 16 kHz sound in; what was heard goes back as JSON (voice-listening.ts).
	// Beside sound the page sends {type:"hold", on} to keep a turn open while
	// a key is held, {type:"drop"} when what was heard was the room's own voice,
	// {type:"wentOn"} when a turn that had ended was only a pause,
	// {type:"moreTime", on} to wait longer in every pause of this call,
	// and {type:"finish"} when dictation is done. It waits for {type:"ready"}
	// before it sends sound, as the model may still be loading.
	app.get("/ws/voice", { websocket: true, exposeHeadRoute: false }, async (socket, req) => {
		const params = new URLSearchParams(String((req as { url?: string }).url ?? "").split("?")[1] ?? "");
		const mode: ListeningMode = params.get("mode") === "conversation" ? "conversation" : "dictation";
		const send = (payload: unknown) => { try { socket.send(JSON.stringify(payload)); } catch {} };
		const fail = (error: Error) => {
			const code = error instanceof VoiceModelMissingError ? "model_missing" : error instanceof VoiceUnavailableError ? "voice_unavailable" : "error";
			send({ type: "error", code, message: error.message });
			socket.close();
		};
		let gone = false;
		socket.on("close", () => { gone = true; });
		// The first answer finds its voice loaded.
		if (mode === "conversation") void requireEngine("supertonic-3").then(({ dir }) => loadModel("speak", dir)).catch(() => {});
		let listener: Awaited<ReturnType<typeof createListener>>;
		try {
			listener = await createListener(mode, send, fail);
		} catch (error) {
			fail(error as Error);
			return;
		}
		if (gone) { listener.release(); return; }
		const own = (text: string, heard: string) => send({ type: "own", text, heard });
		if (mode === "conversation") conversations.set(own, deviceOf(req));
		socket.on("close", () => { conversations.delete(own); listener.release(); });
		socket.on("message", (raw: Buffer, isBinary: boolean) => {
			if (isBinary) {
				listener.push(samplesFromPcm16(raw));
				return;
			}
			let msg: { type?: string; on?: boolean } | null = null;
			try { msg = JSON.parse(raw.toString()); } catch { return; }
			if (msg?.type === "hold") listener.hold(msg.on === true);
			else if (msg?.type === "drop") listener.drop();
			else if (msg?.type === "wentOn") listener.wentOn();
			else if (msg?.type === "moreTime") listener.giveTime(msg.on === true);
			else if (msg?.type === "finish") void listener.finish().catch(fail);
		});
		send({ type: "ready" });
	});
}
