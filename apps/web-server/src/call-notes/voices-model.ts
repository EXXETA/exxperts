import type { VoiceModel } from "../voice.js";

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

/**
 * What tells the voices in a recording apart (who-spoke.ts): one model finds where the voice changes, pyannote's segmentation 3.0
 * under the MIT licence, and one the marks of a voice, 3D-Speaker's CAM++ under the Apache License 2.0. Fetched with the
 * first notes; without them the notes are written all the same, and nobody is told apart.
 */
export const VOICES_APART: VoiceModel = {
	id: "voices-apart",
	name: "pyannote segmentation 3.0 and 3D-Speaker CAM++",
	blurb: "Tells apart who speaks, for the notes from a recording.",
	kind: "voices-apart",
	languages: 0,
	url: `${RELEASES}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2`,
	sha256: "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
	bytes: 6958444,
	dir: "sherpa-onnx-pyannote-segmentation-3-0",
	files: ["model.int8.onnx"],
	beside: {
		file: "voice-marks.onnx",
		url: `${RELEASES}/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`,
		sha256: "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b",
		bytes: 28281165,
		counts: true,
	},
};
