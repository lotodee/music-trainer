/**
 * Starter song library — public-domain pieces, authored programmatically
 * (melody + simple left-hand roots) and run through the real MIDI parse
 * pipeline so they behave exactly like uploaded files.
 */
import type { Reference } from '$lib/engine/types';
import { parseMidiFile } from '$lib/engine/midiParse';
import { buildMidi, type SimpleNote } from './builder';

export interface SongEntry {
	id: string;
	title: string;
	composer: string;
	bpm: number;
	load: () => Reference;
}

// --- Ode to Joy (Beethoven, 9th Symphony theme) — 8 bars, C major ---
// Right hand: the melody in quarter notes; bars 4/8 use dotted rhythm.
const q = 1; // quarter
function seq(startBeat: number, pitches: number[], dur = q): SimpleNote[] {
	return pitches.map((pitch, i) => ({ pitch, startBeat: startBeat + i * dur, durationBeats: dur }));
}

// Bass stays within G3–C3 so the whole song fits a computer keyboard's
// two-row range (C3–E5) without octave shifting.
const E4 = 64, F4 = 65, G4 = 67, D4 = 62, C4 = 60;
const C3 = 48, G3 = 55;

const odeMelody: SimpleNote[] = [
	...seq(0, [E4, E4, F4, G4]), // bar 1
	...seq(4, [G4, F4, E4, D4]), // bar 2
	...seq(8, [C4, C4, D4, E4]), // bar 3
	{ pitch: E4, startBeat: 12, durationBeats: 1.5 }, // bar 4: E. D D—
	{ pitch: D4, startBeat: 13.5, durationBeats: 0.5 },
	{ pitch: D4, startBeat: 14, durationBeats: 2 },
	...seq(16, [E4, E4, F4, G4]), // bar 5
	...seq(20, [G4, F4, E4, D4]), // bar 6
	...seq(24, [C4, C4, D4, E4]), // bar 7
	{ pitch: D4, startBeat: 28, durationBeats: 1.5 }, // bar 8: D. C C—
	{ pitch: C4, startBeat: 29.5, durationBeats: 0.5 },
	{ pitch: C4, startBeat: 30, durationBeats: 2 }
];

const odeBass: SimpleNote[] = [
	{ pitch: C3, startBeat: 0, durationBeats: 4 },
	{ pitch: G3, startBeat: 4, durationBeats: 4 },
	{ pitch: C3, startBeat: 8, durationBeats: 4 },
	{ pitch: G3, startBeat: 12, durationBeats: 4 },
	{ pitch: C3, startBeat: 16, durationBeats: 4 },
	{ pitch: G3, startBeat: 20, durationBeats: 4 },
	{ pitch: C3, startBeat: 24, durationBeats: 4 },
	{ pitch: G3, startBeat: 28, durationBeats: 2 },
	{ pitch: C3, startBeat: 30, durationBeats: 2 }
];

const cache = new Map<string, Reference>();

function makeLoader(id: string, title: string, build: () => Uint8Array): () => Reference {
	return () => {
		if (!cache.has(id)) cache.set(id, parseMidiFile(build(), title));
		return cache.get(id)!;
	};
}

export const SONGS: SongEntry[] = [
	{
		id: 'ode-to-joy',
		title: 'Ode to Joy',
		composer: 'Beethoven',
		bpm: 108,
		load: makeLoader('ode-to-joy', 'Ode to Joy', () =>
			buildMidi([odeMelody, odeBass], { bpm: 108 })
		)
	}
];

export function getSong(id: string): SongEntry | undefined {
	return SONGS.find((s) => s.id === id);
}
