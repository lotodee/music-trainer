/**
 * EXPERIMENTAL: audio file → Reference via Spotify basic-pitch (TF.js).
 *
 * The model listens to the recording and estimates note events — this is
 * approximate by nature: good on clean solo piano/melody, rough on full
 * mixes (vocals/drums confuse it). The UI must label results accordingly.
 *
 * Pipeline: decode → mono/22050 Hz resample (OfflineAudioContext) →
 * basic-pitch inference → note events (seconds) → beats at a user-chosen
 * BPM → real MIDI bytes → the exact same parseMidiFile pipeline as uploads.
 */
import type { Reference } from '$lib/engine/types';
import { parseMidiFile } from '$lib/engine/midiParse';
import { buildMidi, type SimpleNote } from '$lib/songs/builder';

export interface TranscribeProgress {
	stage: 'decoding' | 'loading-model' | 'transcribing' | 'building';
	/** 0–1 within the transcribing stage. */
	percent: number;
}

const TARGET_SR = 22050; // basic-pitch's expected sample rate

export async function transcribeAudioFile(
	file: File,
	bpm: number,
	onProgress: (p: TranscribeProgress) => void
): Promise<Reference> {
	onProgress({ stage: 'decoding', percent: 0 });
	const arrayBuffer = await file.arrayBuffer();
	const ctx = new AudioContext();
	let decoded: AudioBuffer;
	try {
		decoded = await ctx.decodeAudioData(arrayBuffer);
	} finally {
		void ctx.close();
	}

	// Downmix + resample in one native pass.
	const frames = Math.ceil(decoded.duration * TARGET_SR);
	const offline = new OfflineAudioContext(1, frames, TARGET_SR);
	const src = offline.createBufferSource();
	src.buffer = decoded;
	src.connect(offline.destination);
	src.start();
	const resampled = await offline.startRendering();

	onProgress({ stage: 'loading-model', percent: 0 });
	const bp = await import('@spotify/basic-pitch');
	const model = new bp.BasicPitch('/basic-pitch-model/model.json');

	const frameData: number[][] = [];
	const onsetData: number[][] = [];
	const contourData: number[][] = [];
	await model.evaluateModel(
		resampled,
		(f, o, c) => {
			frameData.push(...f);
			onsetData.push(...o);
			contourData.push(...c);
		},
		(percent) => onProgress({ stage: 'transcribing', percent })
	);

	onProgress({ stage: 'building', percent: 1 });
	const events = bp.noteFramesToTime(
		bp.outputToNotesPoly(frameData, onsetData, 0.5, 0.3, 5)
	);
	if (events.length === 0) {
		throw new Error(
			'No notes detected. This works best with clean solo piano or melody recordings.'
		);
	}

	// Seconds → beats at the assumed BPM (fixed tempo — transcription has no
	// tempo map; the user can re-import at a different BPM if pacing feels off).
	const beatsPerSecond = bpm / 60;
	const notes: SimpleNote[] = events
		.filter((e) => e.pitchMidi >= 21 && e.pitchMidi <= 108)
		.map((e) => ({
			pitch: e.pitchMidi,
			startBeat: e.startTimeSeconds * beatsPerSecond,
			durationBeats: Math.max(0.125, e.durationSeconds * beatsPerSecond),
			velocity: Math.max(20, Math.min(127, Math.round(e.amplitude * 127)))
		}));

	const title = file.name.replace(/\.[a-z0-9]+$/i, '');
	return parseMidiFile(buildMidi([notes], { bpm }), `${title} (transcribed)`);
}
