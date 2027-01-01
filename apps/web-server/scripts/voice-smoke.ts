// Smoke for the voice engine (apps/web-server/src/voice.ts): settings, the
// model catalogue, the remote route policy, the WAV encoder and the language
// guess run everywhere. The round trip, one sentence spoken by Supertonic 3
// and heard back, runs only when both models are downloaded
// on this machine (Settings, Voice) and says so when it is skipped.
//
// Run: npm run smokes -- voice   (or tsx this file)

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// The real models, if the developer downloaded them, before HOME moves.
const realModelsRoot = path.join(os.homedir(), ".exxperts", "app", "voice", "models");

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-voice-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;

const voice = await import("../src/voice.js");
const { VOICES_APART } = await import("../src/call-notes/voices-model.js");
const { betterListeningFits } = await import("../src/voice-better.js");
const { guessLanguage } = await import("../src/voice-language.js");
const { sayNumbers } = await import("../src/voice-numbers.js");
const { cleanForSpeech } = await import("../../web-ui/src/voice/spoken-text.js");
const { linesToRead } = await import("../../web-ui/src/voice/read-aloud-lines.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");

try {
	// Settings: defaults without a file, validation, persistence.
	assert(JSON.stringify(voice.readVoiceSettings()) === JSON.stringify({ speaker: 3, speed: 1, language: "auto", talkKey: "", pauses: "normal" }), "defaults without a file");
	for (const bad of [{ speaker: 12 }, { speaker: -1 }, { speaker: 1.5 }, { speed: 5 }, { speed: "fast" }, { language: "xx" }, { pauses: "endless" }, { pauses: "toString" }, { talkKey: "Space" }, { talkKey: "Alt+" }, { talkKey: "Alt" }, { talkKey: "Alt+Alt" }, { talkKey: "Alt+Space; drop" }]) {
		let threw = false;
		try { voice.writeVoiceSettings(bad as never); } catch (e) { threw = e instanceof voice.VoiceSettingsError; }
		assert(threw, `must refuse ${JSON.stringify(bad)}`);
	}
	assert(!fs.existsSync(path.join(tempHome, ".exxperts", "app", "voice.json")), "a refused save writes nothing");
	const saved = voice.writeVoiceSettings({ speaker: 5, language: "de", talkKey: "Ctrl+Shift+KeyV" });
	assert(saved.speaker === 5 && saved.speed === 1 && saved.language === "de" && saved.talkKey === "Ctrl+Shift+KeyV", "a patch keeps the untouched values");
	assert(JSON.stringify(voice.readVoiceSettings()) === JSON.stringify(saved), "what was written is what is read");
	assert(voice.writeVoiceSettings({ talkKey: "Ctrl+Alt" }).talkKey === "Ctrl+Alt" && voice.writeVoiceSettings({ talkKey: "Fn+Shift" }).talkKey === "Fn+Shift", "two modifiers on their own are a talk key");
	assert(fs.existsSync(path.join(tempHome, ".exxperts", "app", "voice.json")), "settings live in ~/.exxperts/app/voice.json");

	// Catalogue: pinned, checksummed, from one origin.
	assert(voice.VOICE_MODELS.length === 2, "two models");
	assert(new Set(voice.VOICE_MODELS.map((m) => m.id)).size === 2, "ids are unique");
	for (const model of [...voice.VOICE_MODELS, VOICES_APART]) {
		assert(/^[0-9a-f]{64}$/.test(model.sha256), `${model.id} has a sha256`);
		assert(model.url.startsWith("https://github.com/k2-fsa/sherpa-onnx/releases/download/"), `${model.id} downloads from the sherpa-onnx releases`);
		assert(model.bytes > 1_000_000 && model.files.length > 0 && model.dir.length > 0, `${model.id} has a size, files and a folder`);
		assert(!voice.isVoiceModelInstalled(model), `${model.id} is not installed in a fresh home`);
	}
	assert(voice.findVoiceModel("nope") === null, "unknown ids resolve to null");

	// Payload: what the Voice tab draws.
	const payload = await voice.voiceSettingsPayload();
	assert(payload.models.length === (betterListeningFits() ? 4 : 3) && payload.models.every((m) => !m.installed && m.download.phase === "idle" && !m.download.running), "fresh payload: nothing installed, nothing running");
	assert(typeof payload.engine.available === "boolean", "engine availability is a boolean");
	assert(payload.speakers === 10, "ten speakers");

	// Remote route policy: every voice route classified, with the intended class.
	const expected: Record<string, string> = {
		"GET /api/voice/settings": "read",
		"PUT /api/voice/settings": "local",
		"POST /api/voice/models/:id/download": "local",
		"DELETE /api/voice/models/:id/download": "local",
		"DELETE /api/voice/models/:id": "local",
		"POST /api/voice/tts": "read",
		"GET /ws/voice": "write",
	};
	assert(voice.VOICE_ROUTE_KEYS.length === Object.keys(expected).length, "route key list matches");
	for (const key of voice.VOICE_ROUTE_KEYS) {
		const [method, url] = key.split(" ");
		assert(classifyRemoteRoute(method, url) === expected[key], `${key} must be classified ${expected[key]}, got ${classifyRemoteRoute(method, url)}`);
	}

	// WAV: a RIFF header a browser decodes, 16-bit samples, clamped.
	// 0.25 scales to exactly 8191.75 either way; a half like 0.5 would round
	// differently for the negative sample and test JS rounding, not the encoder.
	const wav = voice.wavFromFloat32(new Float32Array([0, 0.25, -0.25, 2, -2]), 16000);
	assert(wav.length === 44 + 10, "44-byte header plus two bytes per sample");
	assert(wav.toString("ascii", 0, 4) === "RIFF" && wav.toString("ascii", 8, 12) === "WAVE" && wav.toString("ascii", 36, 40) === "data", "RIFF/WAVE/data markers");
	assert(wav.readUInt32LE(24) === 16000 && wav.readUInt16LE(22) === 1 && wav.readUInt16LE(34) === 16, "16 kHz mono 16-bit");
	assert(wav.readUInt32LE(40) === 10 && wav.readUInt32LE(4) === 36 + 10, "sizes");
	assert(wav.readInt16LE(44) === 0 && wav.readInt16LE(46) === 8192 && wav.readInt16LE(48) === -8192, "sample scaling");
	assert(wav.readInt16LE(50) === 32767 && wav.readInt16LE(52) === -32767, "out-of-range samples clamp");

	// Silence around a sentence is cut, so it starts at once; silence alone stays as it is.
	const quiet = new Float32Array(16_000);
	const loud = Float32Array.from(quiet);
	loud.fill(0.5, 6000, 8000);
	const cut = voice.withoutSilentEnds(loud, 16_000);
	assert(cut.length === 2000 + 480 + 1279 && cut[480] === 0.5, `a breath stays before and after, got ${cut.length}`);
	assert(voice.withoutSilentEnds(quiet, 16_000).length === quiet.length, "nothing to cut to");

	// Downloads, from a server of this smoke's own: one that was stopped goes on from there, and a file that isn't the published one is never unpacked.
	{
		const packed = path.join(tempHome, "pack");
		fs.mkdirSync(path.join(packed, "small-model"), { recursive: true });
		fs.writeFileSync(path.join(packed, "small-model", "weights.bin"), crypto.randomBytes(300_000));
		const archive = path.join(packed, "small.tar.bz2");
		if (spawnSync("tar", ["-cjf", archive, "-C", packed, "small-model"]).status !== 0) console.log("voice-smoke: downloads skipped (no tar with bzip2 here)");
		else {
			const bytes = fs.readFileSync(archive);
			const ranges: (string | undefined)[] = [];
			let slow = true;
			let damaged = false;
			let swapped: Buffer | null = null;
			const files = http.createServer((req, res) => {
				ranges.push(req.headers.range);
				if (swapped && !req.headers.range) { res.writeHead(200, { "content-length": bytes.length }); res.write(swapped, () => setTimeout(() => res.destroy(), 200)); return; }
				if (swapped) { res.writeHead(200); res.end(bytes); return; }
				const from = Number(/^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
				res.writeHead(from > 0 ? 206 : 200);
				if (slow) res.write(bytes.subarray(from, from + 100_000));
				else if (damaged) res.end(Buffer.concat([bytes.subarray(0, 50_000), Buffer.alloc(100), bytes.subarray(50_100)]));
				else res.end(bytes.subarray(from));
			});
			await new Promise<void>((resolve) => files.listen(0, "127.0.0.1", resolve));
			const model = { ...voice.VOICE_MODELS[0], id: "small" as never, dir: "small-model", files: ["weights.bin"], bytes: bytes.length, url: `http://127.0.0.1:${(files.address() as AddressInfo).port}/small.tar.bz2`, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
			const settled = async (state: { running: boolean }) => { for (let i = 0; i < 400 && state.running; i++) await new Promise((resolve) => setTimeout(resolve, 25)); };
			const first = voice.startVoiceModelDownload(model);
			for (let i = 0; i < 400 && first.receivedBytes < 100_000; i++) await new Promise((resolve) => setTimeout(resolve, 25));
			voice.stopVoiceModelDownload(model);
			await settled(first);
			assert(first.phase === "idle" && first.message === null && !voice.isVoiceModelInstalled(model), `cancelled is no error, got ${JSON.stringify(first)}`);
			slow = false;
			const second = voice.startVoiceModelDownload(model);
			await settled(second);
			assert(second.phase === "ready" && voice.isVoiceModelInstalled(model), `the next ask finishes it, got ${JSON.stringify(second)}`);
			assert(ranges.length === 2 && ranges[1] === "bytes=100000-", `and goes on from where it stopped, got ${JSON.stringify(ranges)}`);
			voice.deleteVoiceModel(model);
			const wrong = voice.startVoiceModelDownload({ ...model, sha256: "0".repeat(64) });
			await settled(wrong);
			assert(wrong.phase === "error" && /checksum/.test(wrong.message ?? "") && !voice.isVoiceModelInstalled(model), `a file with another digest is refused, got ${JSON.stringify(wrong)}`);
			damaged = true;
			const broken = voice.startVoiceModelDownload(model);
			await settled(broken);
			assert(broken.phase === "error" && /checksum/.test(broken.message ?? ""), `a damaged file is called that, got ${JSON.stringify(broken)}`);
			// A server that sends another archive first, drops the line, and then the right file from its start.
			damaged = false;
			fs.writeFileSync(path.join(packed, "small-model", "weights.bin"), "other");
			assert(spawnSync("tar", ["-cjf", archive, "-C", packed, "small-model"]).status === 0, "the other archive is made");
			swapped = fs.readFileSync(archive);
			const restarted = voice.startVoiceModelDownload(model);
			await settled(restarted);
			assert(restarted.phase === "ready" && fs.statSync(path.join(tempHome, ".exxperts", "app", "voice", "models", model.dir, "weights.bin")).size === 300_000, `only the bytes that were checked are unpacked, got ${JSON.stringify(restarted)}`);
			voice.deleteVoiceModel(model);
			assert(fs.readdirSync(path.join(tempHome, ".exxperts", "app", "voice", "models")).length === 0, "and nothing of it is left");
			files.closeAllConnections();
			await new Promise<void>((resolve) => files.close(() => resolve()));

			// A tar that knows no bzip2, as older Windows versions have: the app unpacks that part itself.
			const unpack = async (from: string, stop = new AbortController().signal) => {
				const into = fs.mkdtempSync(path.join(packed, "into-"));
				let taken = 0;
				await voice.extractTarBz2(from, into, (sofar) => { taken = sofar; }, stop, "tar", Promise.resolve(false));
				return { into, taken };
			};
			const mixed = Buffer.concat([crypto.randomBytes(1_200_000), Buffer.alloc(700_000, 7), Buffer.from("the same words over and over, ".repeat(20_000))]);
			fs.writeFileSync(path.join(packed, "small-model", "weights.bin"), mixed);
			assert(spawnSync("tar", ["-cjf", archive, "-C", packed, "small-model"]).status === 0, "a larger archive is made");
			const { into, taken } = await unpack(archive);
			assert(fs.readFileSync(path.join(into, "small-model", "weights.bin")).equals(mixed) && taken === fs.statSync(archive).size, "every byte comes out as it went in, without tar's own bzip2");
			const cut = path.join(packed, "cut.tar.bz2");
			fs.writeFileSync(cut, fs.readFileSync(archive).subarray(0, 600_000));
			const refused = await unpack(cut).then(() => "", (error: Error) => error.message);
			assert(/^Unpacking failed: /.test(refused), `half an archive is no archive, got ${JSON.stringify(refused)}`);
			const stopped = new AbortController();
			stopped.abort(new Error("stopped"));
			assert(await unpack(archive, stopped.signal).then(() => false, () => true), "and it stops when it is told to");
		}
	}

	// "<" and ">" before a figure are said; what stands between two of them is no tag.
	for (const [language, line, said] of [
		["de", "Kosten < 500 € sind frei, Kosten > 1.000 € nicht.", "Kosten unter fünfhundert Euro sind frei, Kosten über eintausend Euro nicht."],
		["en", "It is free if the cost is <$500 and not >$1,000.", "It is free if the cost is less than five hundred dollars and not more than one thousand dollars."],
		["fr", "C'est gratuit si le prix est < 50 €.", "C'est gratuit si le prix est moins de cinquante euros."], ["es", "Es gratis para > 20 personas.", "Es gratis para más de 20 personas."], ["en", "Thanks <3", "Thanks <3"], ["en", "Fees are <3 % there.", "Fees are less than three percent there."],
		["en", "This is <b>bold</b><!-- not --> and <br/> new, from 100 -> 200.", "This is bold and new, from one hundred - two hundred."],
	] as const) for (const text of [line, `- ${line}`]) assert(sayNumbers(linesToRead(text, language).lines.map((one) => one.text).join(" "), language) === said, `read out: ${text}: ${sayNumbers(linesToRead(text, language).lines.map((one) => one.text).join(" "), language)}`);
	assert(linesToRead("- > 1.000 €: 5 %", "de").lines[0]!.text === "> 1.000 €: 5 %" && cleanForSpeech("- > 1.000 €: 5 %") === "> 1.000 €: 5 %" && cleanForSpeech("> Said by Anna.\n> 20 came.") === "Said by Anna. 20 came.", "a limit in a list is no quote");

	// An amount written the other country's way is that amount; a price for one of something keeps its three figures.
	for (const [language, line, said] of [
		["en", "It is 1.250 € or €1.234,56.", "It is one thousand two hundred fifty euros or one thousand two hundred thirty-four euros fifty-six."], ["en", "It is $1,250.50 for 3.125 kilos.", "It is one thousand two hundred fifty dollars fifty for three point one two five kilos."],
		["es", "Cuesta $1,250.50 o $1,250.", "Cuesta mil doscientos cincuenta dólares con cincuenta o mil doscientos cincuenta dólares."], ["de", "Das kostet $1,250 oder 1.250 €.", "Das kostet eintausendzweihundertfünfzig Dollar oder eintausendzweihundertfünfzig Euro."],
	] as const) assert(sayNumbers(line, language) === said, `${line}: ${sayNumbers(line, language)}`);
	for (const [language, line] of [["en", "Petrol is €1.259 per litre."], ["de", "Benzin kostet 1,259 €."], ["de", "Strom kostet 0,259 €."],
		["en", "Diesel is €1.789 at the pump."], ["en", "1 GBP is 1.195 EUR."], ["en", "The exchange rate went to 1.092 EUR."], ["en", "The debt rose to €1.125 billion."], ["en", "The debt rose to 1.125 billion euros."], ["de", "Der Umsatz lag bei $1,250 Milliarden."], ["fr", "Le chiffre est de $1,250 milliard."]] as const) assert(!/thousand|tausend/.test(sayNumbers(line, language)), `${line}: ${sayNumbers(line, language)}`);

	// Language guess: the pronunciation hint for the speaker.
	assert(guessLanguage("Der Termin ist morgen und wir sind nicht da.") === "de", "German is German");
	assert(guessLanguage("The meeting is tomorrow and we are not there.") === "en", "English is English");
	assert(guessLanguage("Le rendez-vous est demain et nous ne sommes pas là.") === "fr" && guessLanguage("La reunión es mañana y no estamos.") === "es", "French and Spanish too");
	assert(guessLanguage("Okay.") === "en" && guessLanguage("Okay.", "de") === "de", "no signal follows the conversation, English without one");
	for (const [language, lines] of [
		["de", ["Zwei Tage in Paris kosten rund 1.250 €.", "Ankunft in Basel um 9:30 Uhr.", "Zeig Termine in Zürich.", "Ruf Anna an."]],
		["fr", ["On arrive à 9:30.", "On peut commencer demain.", "Réunion à Lyon, salle 4."]], ["es", ["Ana va a pagar 3.450 € mañana.", "Llega a Sevilla a las 9:30."]],
	] as const) for (const line of lines) assert(guessLanguage(line, language) === language, `a word that English has too makes no English: ${line}`);
	for (const line of ["It was in Berlin.", "We arrive on Friday.", "Come in and take a seat."]) assert(guessLanguage(line, "de") === "en" && guessLanguage(line, "fr") === "en" && guessLanguage(line, "es") === "en", `English stays English in any call: ${line}`);

	// Round trip through both models, when they are on this machine.
	const installedForReal = voice.VOICE_MODELS.every((model) => fs.existsSync(path.join(realModelsRoot, model.dir, model.files[0])));
	if (!installedForReal || !payload.engine.available) {
		console.log(`voice-smoke: round trip skipped (${payload.engine.available ? "models not downloaded in Settings, Voice" : payload.engine.message})`);
	} else {
		const tempModels = path.join(tempHome, ".exxperts", "app", "voice", "models");
		fs.mkdirSync(tempModels, { recursive: true });
		for (const model of voice.VOICE_MODELS) fs.symlinkSync(path.join(realModelsRoot, model.dir), path.join(tempModels, model.dir), "junction");
		assert((await voice.voiceSettingsPayload()).models.every((m) => m.installed || m.id === VOICES_APART.id), "symlinked models count as installed");

		const sentence = "Guten Morgen, das ist ein Test.";
		const t0 = Date.now();
		const spoken = await voice.synthesizeSpeech(sentence, { language: "de", speaker: 3 });
		const synthMs = Date.now() - t0;
		assert(spoken.wav.length > 44 && spoken.seconds > 0.8 && spoken.seconds < 6, `a short sentence is a short clip (${spoken.seconds.toFixed(2)} s)`);

		// What a microphone would send: 16 kHz samples, 40 ms at a time.
		const samplesOf = async (say: string): Promise<Float32Array> => {
			const { wav } = await voice.synthesizeSpeech(say, { language: "de", speaker: 3 });
			const source = voice.samplesFromPcm16(wav.subarray(44));
			const ratio = wav.readUInt32LE(24) / 16_000;
			return Float32Array.from({ length: Math.floor(source.length / ratio) }, (_, i) => {
				const at = Math.floor(i * ratio);
				return source[at] + ((source[at + 1] ?? 0) - source[at]) * (i * ratio - at);
			});
		};
		const events: { type: string; text?: string }[] = [];
		const listen = async (mode: "dictation" | "conversation") => {
			events.length = 0;
			return voice.createListener(mode, (event) => events.push(event), (error) => { throw error; });
		};
		const frame = 640;
		const push = async (listener: { push(samples: Float32Array): void }, samples: Float32Array) => {
			for (let at = 0; at < samples.length; at += frame) {
				listener.push(samples.subarray(at, at + frame));
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
		};
		const until = async (type: string) => {
			for (let i = 0; i < 400 && !events.some((event) => event.type === type); i++) await new Promise((resolve) => setTimeout(resolve, 25));
			return events.find((event) => event.type === type)?.text ?? "";
		};

		const talk = await listen("conversation");
		let quiet = false;
		void voice.whenNobodyTalks().then(() => { quiet = true; });
		await push(talk, await samplesOf(sentence));
		await push(talk, new Float32Array(16_000 * 3));
		const turn = await until("turn");
		assert(events[0]?.type === "speech" && events.some((event) => event.type === "partial"), "a voice is noticed and its words come while it speaks");
		// The made voice differs a little each time, and so do single words.
		assert(/test|morgen/i.test(turn), `a pause ends the turn, and the sentence comes back (heard: ${JSON.stringify(turn)})`);
		const beside = await listen("dictation");
		talk.release();
		talk.release();
		await new Promise((resolve) => setImmediate(resolve));
		assert(!quiet, "a recording waits while somebody talks, and as long as anybody does");
		beside.release();
		await new Promise((resolve) => setImmediate(resolve));
		assert(quiet, "and goes on once nobody does");

		const dictation = await listen("dictation");
		await push(dictation, await samplesOf("Ich glaube, wir sollten das Budget erhöhen."));
		await push(dictation, new Float32Array(16_000 * 3));
		await push(dictation, await samplesOf("Danach treffen wir uns am Freitag."));
		assert(!events.some((event) => event.type === "turn"), "no pause ends a dictation");
		await dictation.finish();
		const text = await until("final");
		assert(/budget/i.test(text) && /freitag/i.test(text), `and both sentences are in it: ${JSON.stringify(text)}`);
		dictation.release();

		// The models are in a process of their own: a computer that nobody talks to gets their memory back.
		const { holdModels, modelsProcess } = await import("../src/voice-models.js");
		const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
		let first = 0;
		mock.timers.enable({ apis: ["setTimeout"] });
		try {
			const letGo = holdModels();
			await voice.synthesizeSpeech("Eins.", { language: "de" });
			first = modelsProcess()!;
			mock.timers.tick(60 * 60_000);
			assert(modelsProcess() === first && alive(first), "an open microphone keeps the models through a long silence");
			letGo();
			mock.timers.tick(60_000);
			assert(modelsProcess() === first, "and they stay a while after it");
			mock.timers.tick(61_000);
			assert(modelsProcess() === undefined, "two minutes after the last use they are let go");
		} finally {
			mock.timers.reset();
		}
		for (let i = 0; i < 100 && alive(first); i++) await new Promise((resolve) => setTimeout(resolve, 20));
		assert(!alive(first), "and their process has ended");
		await voice.synthesizeSpeech("Zwei.", { language: "de" });
		const second = modelsProcess()!;
		const cutOff = voice.synthesizeSpeech("Dieser Satz wird nie fertig, weil der Prozess vorher endet.", { language: "de" }).then(() => "spoken", (error: Error) => error.message);
		await new Promise((resolve) => setTimeout(resolve, 50));
		process.kill(second, "SIGKILL");
		assert(/stopped unexpectedly/.test(await cutOff), "a sentence the process took with it says so");
		assert((await voice.synthesizeSpeech("Drei.", { language: "de" })).wav.length > 44 && modelsProcess() !== second, "and the next one starts it again");
		console.log(`voice-smoke: round trip OK, spoke ${spoken.seconds.toFixed(1)} s in ${synthMs} ms, heard ${JSON.stringify(turn)} and ${JSON.stringify(text)}`);
	}

	// Last, as the switch stays on once set: a shared server, which is no one's own computer, has no voice routes.
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
	app.log.level = "silent";
	await import("../src/voice-routes.js");
	await app.ready();
	for (const [method, url] of [["GET", "/api/voice/settings"], ["POST", "/api/voice/tts"], ["POST", "/api/voice/models/supertonic-3/download"]] as const) {
		const refused = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		assert(refused.statusCode === 404, `a shared server has no ${method} ${url}, got ${refused.statusCode}`);
	}

	console.log("voice-smoke: OK");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
