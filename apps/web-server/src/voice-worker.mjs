// The voice models' own process (voice-models.ts forks it).
//
// The models take several hundred megabytes, and a process that has loaded and
// dropped them doesn't get rid of that memory: part of it waits for a garbage
// collection that an idle server never runs, and the allocator keeps the rest,
// so each later call took more on top. Ending this process gives all of it
// back, on every system. It also keeps a crash in the native library away from
// the server.
//
// Plain .mjs, so fork() with a bare node works the same under tsx and in the
// shipped app. It gets sound and text over IPC and answers over IPC, and uses
// neither the network nor any file but the models.
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const RATE = 16_000;
/** Someone who speaks is heard three times a second, and an answer is waited for. Two threads hear and speak as fast as four and keep half as many cores busy. */
const threads = Math.min(2, os.availableParallelism());

const sherpa = await import("sherpa-onnx-node").then((mod) => mod.default ?? mod);

/** Longer than this for a hearing, and the words lag behind someone who speaks: three times a second is what a call asks for. */
const SLOW_MS = 320;

/** Parakeet Ultra on the graphics chip (voice-better.ts), by the engine that was downloaded with it. */
async function betterListening(dir) {
	const { TranscribeModel } = await import(pathToFileURL(path.join(dir, "engine", "node_modules", "transcribe-cpp", "dist", "index.js")).href);
	const model = await TranscribeModel.load(path.join(dir, "parakeet-ultra-Q8_0.gguf"), { backend: "metal" });
	const session = model.createSession({ nThreads: threads });
	// It refuses a second sound while it hears one, and the app's own voice is heard beside the person's.
	let last = Promise.resolve();
	const hear = (samples) => {
		const heard = last.then(() => session.run(samples, { timestamps: "none" }));
		last = heard.catch(() => {});
		return heard.then((result) => String(result.text ?? "").trim());
	};
	try {
		// The first hearing also prepares the chip. The later ones show whether this computer can keep up; one of them may meet the voice, which loads beside it.
		const sound = Float32Array.from({ length: RATE * 8 }, () => (Math.random() - 0.5) / 100);
		await hear(sound);
		let best = Infinity;
		for (let i = 0; i < 3 && best > SLOW_MS; i++) {
			const from = performance.now();
			await hear(sound);
			best = Math.min(best, performance.now() - from);
		}
		if (best > SLOW_MS) throw new Error("too slow");
	} catch (error) {
		session.dispose();
		model.dispose();
		throw error;
	}
	return { hear };
}

/** A part of a voice ends where it is this quiet, against its loud moments, for so long. Someone else often begins right there. */
const QUIET = 0.003;
const QUIET_STEPS = 6;
const STEP = RATE / 50;
/** Shorter than this nothing is known of a voice. */
const PART = RATE / 4;

/** Where the sound may be parted: in the middle of its short silences. */
function quietPlaces(samples) {
	const power = Array.from({ length: Math.floor(samples.length / STEP) }, (_, at) => {
		let sum = 0;
		for (let i = at * STEP; i < (at + 1) * STEP; i++) sum += samples[i] * samples[i];
		return sum;
	});
	const quiet = ([...power].sort((a, b) => b - a)[Math.floor(power.length / 10)] ?? 0) * QUIET;
	const places = [];
	let since = 0;
	for (const [at, value] of power.entries()) {
		if (value < quiet) continue;
		if (since > 0 && at - since >= QUIET_STEPS) places.push(Math.round(((since + at) / 2) * STEP));
		since = at + 1;
	}
	return places;
}

/** Tells voices apart (call-notes/who-spoke.ts): the parts of a sound where one voice speaks, each with that voice's marks. */
async function tellingApart(dir) {
	const marks = { model: path.join(dir, "voice-marks.onnx"), numThreads: 1, provider: "cpu", debug: false };
	const changes = new sherpa.OfflineSpeakerDiarization({
		segmentation: { pyannote: { model: path.join(dir, "model.int8.onnx") }, numThreads: 1, provider: "cpu", debug: false },
		embedding: marks,
		// Rather a change too many: parts of the same voice find each other again.
		clustering: { numClusters: -1, threshold: 0.3 },
		minDurationOn: 0.3,
		minDurationOff: 0.5,
	});
	const extractor = new sherpa.SpeakerEmbeddingExtractor(marks);
	const marksOf = (samples) => {
		const stream = extractor.createStream();
		stream.acceptWaveform({ sampleRate: RATE, samples });
		stream.inputFinished();
		const values = extractor.compute(stream, false);
		const length = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
		return Float32Array.from(values, (value) => value / length);
	};
	const apart = async (samples) => {
		const found = samples.length < RATE ? [] : changes.process(samples);
		const parts = [];
		for (const { start, end } of found.length > 0 ? found : [{ start: 0, end: samples.length / RATE }]) {
			const from = Math.round(start * RATE), piece = samples.slice(from, Math.round(end * RATE));
			const places = [0, ...quietPlaces(piece), piece.length];
			for (let at = 1; at < places.length; at++) {
				if (places[at] - places[at - 1] < PART) continue;
				parts.push({ from: (from + places[at - 1]) / RATE, to: (from + places[at]) / RATE, marks: marksOf(piece.slice(places[at - 1], places[at])) });
				// A long piece keeps nobody waiting who dictates meanwhile.
				await new Promise((resolve) => setImmediate(resolve));
			}
		}
		return parts;
	};
	return { apart };
}

const load = {
	apart: tellingApart,
	"listen-better": betterListening,
	listen: (dir) => sherpa.OfflineRecognizer.createAsync({
		featConfig: { sampleRate: RATE, featureDim: 80 },
		modelConfig: {
			transducer: { encoder: path.join(dir, "encoder.int8.onnx"), decoder: path.join(dir, "decoder.int8.onnx"), joiner: path.join(dir, "joiner.int8.onnx") },
			modelType: "nemo_transducer",
			tokens: path.join(dir, "tokens.txt"),
			numThreads: threads,
			provider: "cpu",
			debug: false,
		},
	}),
	speak: (dir) => sherpa.OfflineTts.createAsync({
		model: {
			supertonic: {
				durationPredictor: path.join(dir, "duration_predictor.int8.onnx"),
				textEncoder: path.join(dir, "text_encoder.int8.onnx"),
				vectorEstimator: path.join(dir, "vector_estimator.int8.onnx"),
				vocoder: path.join(dir, "vocoder.int8.onnx"),
				ttsJson: path.join(dir, "tts.json"),
				unicodeIndexer: path.join(dir, "unicode_indexer.bin"),
				voiceStyle: path.join(dir, "voice.bin"),
			},
			numThreads: threads,
			provider: "cpu",
			debug: false,
		},
		maxNumSentences: 1,
	}),
};

/** One load at a time: a second ask while a model loads waits for the same one. A load that failed is tried again by the next ask. */
const models = new Map();
function model(kind, dir) {
	if (!models.has(kind)) {
		const loading = load[kind](dir);
		models.set(kind, loading);
		loading.catch(() => models.delete(kind));
	}
	return models.get(kind);
}

async function answer({ kind, dir, samples, text, how }) {
	const engine = await model(kind, dir);
	if (samples && engine.hear) return engine.hear(samples);
	if (samples && engine.apart) return engine.apart(samples);
	if (samples) {
		const stream = engine.createStream();
		stream.acceptWaveform({ sampleRate: RATE, samples });
		await engine.decodeAsync(stream);
		return String(engine.getResult(stream).text ?? "");
	}
	if (text !== undefined) {
		const audio = await engine.generateAsync({ text, generationConfig: new sherpa.GenerationConfig(how) });
		return { samples: audio.samples, sampleRate: audio.sampleRate };
	}
	return null;
}

process.on("message", (ask) => {
	answer(ask).then(
		(result) => process.send({ id: ask.id, result }),
		(error) => process.send({ id: ask.id, error: String(error?.message ?? error) }),
	);
});
// The server is gone.
process.on("disconnect", () => process.exit(0));
