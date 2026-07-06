import { describe, expect, it } from 'vitest';
import { PracticeSession } from './practice';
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

/** Reference: C4 alone at beat 0 → C4+E4+G4 chord at beat 1 → C4 again at beat 2. */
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

describe('PracticeSession', () => {
	it('advances on a correct single note', () => {
		const s = new PracticeSession(makeRef());
		const r = s.noteOn(60);
		expect(r).toMatchObject({ advanced: true, wrongPitch: false });
		expect(s.chordIndex).toBe(1);
	});

	it('requires the full chord to be held simultaneously', () => {
		const s = new PracticeSession(makeRef());
		s.noteOn(60);
		s.noteOff(60);
		expect(s.noteOn(60).advanced).toBe(false); // re-struck C alone
		expect(s.noteOn(64).advanced).toBe(false); // two of three
		s.noteOff(60); // released one member — holding E only
		expect(s.noteOn(67).advanced).toBe(false); // E+G but no C
		s.noteOn(60);
		expect(s.chordIndex).toBe(2); // all three held → advanced
	});

	it('flags wrong notes without blocking (spec §6.2)', () => {
		const s = new PracticeSession(makeRef());
		expect(s.noteOn(61).wrongPitch).toBe(true);
		expect(s.chordIndex).toBe(0); // not blocked, still waiting
		expect(s.noteOn(60).advanced).toBe(true); // correct note still works
	});

	it('does not accept octave-displaced notes (spec §6.1)', () => {
		const s = new PracticeSession(makeRef());
		const r = s.noteOn(72); // C5 for C4
		expect(r.wrongPitch).toBe(true);
		expect(s.chordIndex).toBe(0);
	});

	it('requires release + re-strike for a repeated pitch (spec §6.3)', () => {
		const s = new PracticeSession(makeRef());
		s.noteOn(60); // step 1 done; C still held
		s.noteOn(64);
		s.noteOn(67); // chord needs C again — held C was consumed by step 1
		expect(s.chordIndex).toBe(1);
		s.noteOff(60);
		expect(s.noteOn(60).advanced).toBe(true); // re-struck → chord completes
		expect(s.chordIndex).toBe(2);
	});

	it('lets unrelated held notes carry over between steps', () => {
		const s = new PracticeSession(makeRef());
		s.noteOn(60);
		s.noteOff(60);
		// hold a bass drone not in any chord — must not interfere
		s.noteOn(36);
		s.noteOn(60);
		s.noteOn(64);
		expect(s.noteOn(67).advanced).toBe(true);
		expect(s.chordIndex).toBe(2);
	});

	it('reports done at the end', () => {
		const s = new PracticeSession(makeRef());
		s.noteOn(60);
		s.noteOff(60);
		s.noteOn(60);
		s.noteOn(64);
		s.noteOn(67);
		s.noteOff(60);
		const r = s.noteOn(60);
		expect(r.advanced).toBe(true);
		expect(r.done).toBe(true);
		expect(s.currentChord).toBeNull();
	});

	it('seek + chordIndexAtBeat support bar loops', () => {
		const s = new PracticeSession(makeRef());
		expect(s.chordIndexAtBeat(1)).toBe(1);
		expect(s.chordIndexAtBeat(5)).toBe(3);
		s.noteOn(60); // advance past step 0, C held
		s.seek(0);
		// after seek, held C must be re-struck to count
		expect(s.chordIndex).toBe(0);
		expect(s.noteOn(64).advanced).toBe(false);
		s.noteOff(60);
		expect(s.noteOn(60).advanced).toBe(true);
	});
});
