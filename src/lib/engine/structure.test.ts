import { describe, expect, it } from 'vitest';
import { barLengthBeats, computeBars, groupChords } from './structure';
import type { ReferenceNote } from './types';

function note(id: string, pitch: number, onsetBeat: number): ReferenceNote {
	return {
		id,
		pitch,
		onsetBeat,
		durationBeats: 1,
		velocity: 80,
		hand: null,
		handInferred: false,
		finger: null,
		chordId: '',
		voice: null
	};
}

describe('groupChords', () => {
	it('groups a rolled chord (onsets within 0.06 beats of the first note)', () => {
		const notes = [note('a', 60, 0), note('b', 64, 0.02), note('c', 67, 0.05)];
		const chords = groupChords(notes);
		expect(chords).toHaveLength(1);
		expect(chords[0].noteIds).toEqual(['a', 'b', 'c']);
		expect(chords[0].onsetBeat).toBe(0);
		expect(notes.every((n) => n.chordId === chords[0].id)).toBe(true);
	});

	it('anchors to the FIRST note, not pairwise chaining (spec §3.1)', () => {
		// each 0.05 apart from the previous, but the third is 0.10 from the first
		const notes = [note('a', 60, 0), note('b', 64, 0.05), note('c', 67, 0.1)];
		const chords = groupChords(notes);
		expect(chords).toHaveLength(2);
		expect(chords[0].noteIds).toEqual(['a', 'b']);
		expect(chords[1].noteIds).toEqual(['c']);
	});

	it('does not group an intentional arpeggio', () => {
		const notes = [note('a', 60, 0), note('b', 64, 1), note('c', 67, 2)];
		expect(groupChords(notes)).toHaveLength(3);
	});

	it('treats single notes as chords of size 1', () => {
		const chords = groupChords([note('a', 60, 0)]);
		expect(chords).toHaveLength(1);
		expect(chords[0].noteIds).toEqual(['a']);
	});
});

describe('bars', () => {
	it('bar lengths: 4/4 → 4 beats, 3/4 → 3, 6/8 → 3', () => {
		expect(barLengthBeats({ beat: 0, numerator: 4, denominator: 4 })).toBe(4);
		expect(barLengthBeats({ beat: 0, numerator: 3, denominator: 4 })).toBe(3);
		expect(barLengthBeats({ beat: 0, numerator: 6, denominator: 8 })).toBe(3);
	});

	it('defaults to 4/4 when the map is empty (spec §8.1)', () => {
		const bars = computeBars([], 16);
		expect(bars).toHaveLength(4);
		expect(bars.map((b) => b.startBeat)).toEqual([0, 4, 8, 12]);
		expect(bars[0].barNumber).toBe(1);
	});

	it('handles a time-signature change at a bar line', () => {
		const bars = computeBars(
			[
				{ beat: 0, numerator: 4, denominator: 4 },
				{ beat: 8, numerator: 3, denominator: 4 }
			],
			17
		);
		// 2 bars of 4/4 (0, 4), then 3/4 bars at 8, 11, 14
		expect(bars.map((b) => b.startBeat)).toEqual([0, 4, 8, 11, 14]);
		expect(bars.map((b) => b.lengthBeats)).toEqual([4, 4, 3, 3, 3]);
	});

	it('emits a final partial-coverage bar up to lengthBeats', () => {
		const bars = computeBars([], 5); // 4/4, 5 beats → 2 bars
		expect(bars).toHaveLength(2);
	});
});
