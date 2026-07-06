/**
 * Chord grouping (spec §3.1) and bar computation (spec §8).
 * Both run once at parse time; consumers never re-derive them.
 */
import type { Bar, ChordEvent, ReferenceNote, TimeSigEvent } from './types';
import { CHORD_GROUP_WINDOW_BEATS, DEFAULT_TIME_SIG } from './types';

/**
 * Group notes into chord events. Notes join a group when their onset is
 * within `windowBeats` of the group's FIRST note (anchored, not chained).
 * Mutates each note's chordId. Returns chords sorted by onset.
 */
export function groupChords(
	notes: ReferenceNote[],
	windowBeats = CHORD_GROUP_WINDOW_BEATS
): ChordEvent[] {
	const sorted = [...notes].sort((a, b) => a.onsetBeat - b.onsetBeat);
	const chords: ChordEvent[] = [];
	let current: ChordEvent | null = null;
	for (const note of sorted) {
		if (current === null || note.onsetBeat - current.onsetBeat > windowBeats) {
			current = {
				id: `ch-${chords.length}`,
				onsetBeat: note.onsetBeat,
				noteIds: []
			};
			chords.push(current);
		}
		current.noteIds.push(note.id);
		note.chordId = current.id;
	}
	return chords;
}

/** Ensure sorted time-sig map with an entry at beat 0 (spec §8.1: default 4/4). */
export function normalizeTimeSigMap(map: TimeSigEvent[]): TimeSigEvent[] {
	const sorted = [...map].sort((a, b) => a.beat - b.beat);
	if (sorted.length === 0 || sorted[0].beat > 0) sorted.unshift(DEFAULT_TIME_SIG);
	const out: TimeSigEvent[] = [];
	for (const e of sorted) {
		if (out.length && out[out.length - 1].beat === e.beat) out[out.length - 1] = e;
		else out.push(e);
	}
	return out;
}

/** Bar length in quarter-note beats: numerator × (4 / denominator) (spec §8.2). */
export function barLengthBeats(sig: TimeSigEvent): number {
	return sig.numerator * (4 / sig.denominator);
}

/**
 * Compute the bar index up to `lengthBeats`. Each time-sig segment is divided
 * into bars starting exactly at the segment's start beat.
 */
export function computeBars(timeSigMap: TimeSigEvent[], lengthBeats: number): Bar[] {
	const map = normalizeTimeSigMap(timeSigMap);
	const bars: Bar[] = [];
	let barNumber = 1;
	for (let i = 0; i < map.length; i++) {
		const segStart = map[i].beat;
		const segEnd = i + 1 < map.length ? map[i + 1].beat : Math.max(lengthBeats, segStart);
		const len = barLengthBeats(map[i]);
		for (let b = segStart; b < segEnd || (i === map.length - 1 && b < lengthBeats); b += len) {
			bars.push({ barNumber: barNumber++, startBeat: b, lengthBeats: len });
			if (bars.length > 100_000) throw new Error('bar computation runaway');
		}
	}
	return bars;
}
