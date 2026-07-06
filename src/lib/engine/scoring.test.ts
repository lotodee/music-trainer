import { describe, expect, it } from 'vitest';
import { scorePerformance } from './scoring';
import { groupChords } from './structure';
import type { Reference, ReferenceNote } from './types';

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

/** C4 at 0 · C-major chord (C4 E4 G4) at 1 · C4 at 2. */
function makeRef(): Reference {
	const notes = [
		note('a', 60, 0),
		note('b', 60, 1),
		note('c', 64, 1),
		note('d', 67, 1),
		note('e', 60, 2)
	];
	const chords = groupChords(notes);
	return {
		title: 'test',
		notes,
		chords,
		tempoMap: [{ beat: 0, microsecondsPerQuarter: 500_000 }],
		timeSigMap: [{ beat: 0, numerator: 4, denominator: 4 }],
		bars: [],
		lengthBeats: 3
	};
}

describe('scorePerformance', () => {
	it('scores a perfect performance 100', () => {
		const r = scorePerformance(makeRef(), [
			{ pitch: 60, beat: 0 },
			{ pitch: 60, beat: 1 },
			{ pitch: 64, beat: 1 },
			{ pitch: 67, beat: 1 },
			{ pitch: 60, beat: 2 }
		]);
		expect(r.total).toBe(100);
		expect(r.gradeCounts).toEqual({ perfect: 3, good: 0, okay: 0, miss: 0 });
		expect(r.extras).toHaveLength(0);
	});

	it('grades timing bands per spec §4.1 (0.06/0.15/0.30 beats)', () => {
		const r = scorePerformance(makeRef(), [
			{ pitch: 60, beat: 0.05 }, // perfect
			{ pitch: 60, beat: 1.1 }, // good
			{ pitch: 64, beat: 1.1 },
			{ pitch: 67, beat: 1.1 },
			{ pitch: 60, beat: 2.25 } // okay
		]);
		expect(r.chords.map((c) => c.timingGrade)).toEqual(['perfect', 'good', 'okay']);
	});

	it('a note beyond ±0.30 beats is a miss, and the hit becomes an extra', () => {
		const r = scorePerformance(makeRef(), [{ pitch: 60, beat: 0.5 }]);
		expect(r.chords[0].timingGrade).toBe('miss');
		expect(r.chords[0].score).toBe(0);
		// beat 0.5 is 0.5 from both chord 0 and chord 1 → unmatched
		expect(r.extras).toHaveLength(1);
	});

	it('gives 50% credit for octave errors with specific status (spec §2.4)', () => {
		const r = scorePerformance(makeRef(), [{ pitch: 72, beat: 0 }]); // C5 for C4
		const c0 = r.chords[0];
		expect(c0.noteResults[0].status).toBe('octave');
		expect(c0.noteResults[0].credit).toBe(0.5);
		expect(c0.timingGrade).toBe('perfect'); // timing still graded from the hit
	});

	it('reports missing chord members with partial credit (spec §3.2)', () => {
		const r = scorePerformance(makeRef(), [
			{ pitch: 60, beat: 0 },
			{ pitch: 60, beat: 1 },
			{ pitch: 67, beat: 1 }, // E4 missing
			{ pitch: 60, beat: 2 }
		]);
		const chord = r.chords[1];
		const missing = chord.noteResults.filter((n) => n.status === 'missing');
		expect(missing).toHaveLength(1);
		expect(missing[0].pitch).toBe(64);
		expect(chord.score).toBeCloseTo(1 * (2 / 3), 10);
	});

	it('penalizes extras mildly without diluting matched credit (spec §4.3)', () => {
		const perfect = scorePerformance(makeRef(), [
			{ pitch: 60, beat: 0 },
			{ pitch: 60, beat: 1 },
			{ pitch: 64, beat: 1 },
			{ pitch: 67, beat: 1 },
			{ pitch: 60, beat: 2 }
		]);
		const withExtra = scorePerformance(makeRef(), [
			{ pitch: 60, beat: 0 },
			{ pitch: 60, beat: 1 },
			{ pitch: 64, beat: 1 },
			{ pitch: 67, beat: 1 },
			{ pitch: 65, beat: 1 }, // extra F4 inside the chord window
			{ pitch: 60, beat: 2 }
		]);
		expect(withExtra.total).toBeLessThan(perfect.total);
		expect(withExtra.total).toBeGreaterThan(90); // mild, not devastating
		expect(withExtra.chords[1].score).toBeCloseTo(1, 10); // matched credit undiluted
	});

	it('never lets one hit satisfy two reference notes (spec §5.2)', () => {
		// only one C4 played between two reference C4s — nearest (chord 0) wins
		const r = scorePerformance(makeRef(), [{ pitch: 60, beat: 0.2 }]);
		expect(r.chords[0].timingGrade).not.toBe('miss');
		expect(r.chords[2].timingGrade).toBe('miss');
	});

	it('classifies adjacent-semitone extras with intended pitch (spec §5.3)', () => {
		const r = scorePerformance(makeRef(), [{ pitch: 61, beat: 0 }]); // C#4 for C4
		expect(r.extras).toHaveLength(1);
		expect(r.extras[0].hint).toBe('adjacent');
		expect(r.extras[0].intended).toBe(60);
		// C#4 shares no pitch class → chord 0 fully missed
		expect(r.chords[0].timingGrade).toBe('miss');
	});

	it('accepts early anticipatory hits within the window (spec §4.4)', () => {
		const r = scorePerformance(makeRef(), [{ pitch: 60, beat: -0.1 }]);
		expect(r.chords[0].timingGrade).toBe('good');
		expect(r.chords[0].deltaBeats).toBeCloseTo(-0.1, 10);
	});

	it('leaves a candidate for the closer next chord in dense passages (spec §5.4)', () => {
		const notes = [note('x', 60, 0), note('y', 60, 0.4)];
		const chords = groupChords(notes);
		const ref: Reference = { ...makeRef(), notes, chords, lengthBeats: 1 };
		// single hit at 0.3: within both windows, closer to the second (0.1 vs 0.3)
		const r = scorePerformance(ref, [{ pitch: 60, beat: 0.3 }]);
		expect(r.chords[0].timingGrade).toBe('miss');
		expect(r.chords[1].timingGrade).toBe('good');
	});

	it('clamps the total at 0 with many extras', () => {
		const extras = Array.from({ length: 100 }, (_, i) => ({ pitch: 30, beat: i * 0.01 }));
		const r = scorePerformance(makeRef(), extras);
		expect(r.total).toBe(0);
	});
});
