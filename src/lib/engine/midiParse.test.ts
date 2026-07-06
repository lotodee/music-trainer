import { describe, expect, it } from 'vitest';
import { writeMidi, type MidiData } from 'midi-file';
import { parseMidiFile } from './midiParse';

/** Build a two-track piano MIDI: RH melody C4-E4-G4 chord + LH bass C2. */
function twoHandMidi(): Uint8Array {
	const ppq = 480;
	const data: MidiData = {
		header: { format: 1, numTracks: 2, ticksPerBeat: ppq },
		tracks: [
			[
				{ deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 500_000 },
				{ deltaTime: 0, type: 'timeSignature', numerator: 4, denominator: 4, metronome: 24, thirtyseconds: 8 },
				// C major chord at beat 0, slightly rolled (10 ticks ≈ 0.02 beats)
				{ deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 60, velocity: 90 },
				{ deltaTime: 10, type: 'noteOn', channel: 0, noteNumber: 64, velocity: 90 },
				{ deltaTime: 10, type: 'noteOn', channel: 0, noteNumber: 67, velocity: 90 },
				{ deltaTime: 460, type: 'noteOff', channel: 0, noteNumber: 60, velocity: 0 },
				{ deltaTime: 0, type: 'noteOff', channel: 0, noteNumber: 64, velocity: 0 },
				{ deltaTime: 0, type: 'noteOff', channel: 0, noteNumber: 67, velocity: 0 },
				// melody note at beat 2
				{ deltaTime: 480, type: 'noteOn', channel: 0, noteNumber: 72, velocity: 80 },
				{ deltaTime: 480, type: 'noteOff', channel: 0, noteNumber: 72, velocity: 0 },
				{ deltaTime: 0, type: 'endOfTrack' }
			],
			[
				// bass C2 at beat 0 for 4 beats
				{ deltaTime: 0, type: 'noteOn', channel: 1, noteNumber: 36, velocity: 70 },
				{ deltaTime: 1920, type: 'noteOff', channel: 1, noteNumber: 36, velocity: 0 },
				{ deltaTime: 0, type: 'endOfTrack' }
			]
		]
	};
	return new Uint8Array(writeMidi(data));
}

describe('parseMidiFile', () => {
	it('parses notes with beat onsets and durations', () => {
		const ref = parseMidiFile(twoHandMidi(), 'Test');
		expect(ref.notes).toHaveLength(5);
		const c4 = ref.notes.find((n) => n.pitch === 60)!;
		expect(c4.onsetBeat).toBeCloseTo(0, 6);
		expect(c4.durationBeats).toBeCloseTo(1, 6);
		const c5 = ref.notes.find((n) => n.pitch === 72)!;
		expect(c5.onsetBeat).toBeCloseTo(2, 6);
	});

	it('assigns hands by track average pitch (two-track convention, spec §7.2)', () => {
		const ref = parseMidiFile(twoHandMidi());
		expect(ref.notes.find((n) => n.pitch === 36)!.hand).toBe('L');
		for (const pitch of [60, 64, 67, 72]) {
			expect(ref.notes.find((n) => n.pitch === pitch)!.hand).toBe('R');
		}
		expect(ref.notes.every((n) => !n.handInferred)).toBe(true);
	});

	it('groups the rolled chord + simultaneous bass into one chord event', () => {
		const ref = parseMidiFile(twoHandMidi());
		// C4+E4+G4 rolled within 20 ticks (~0.04 beats) + bass at 0 → one chord
		const first = ref.chords[0];
		expect(first.noteIds).toHaveLength(4);
		expect(ref.chords).toHaveLength(2); // chord at 0, melody note at 2
	});

	it('reads tempo and time-signature maps and computes bars', () => {
		const ref = parseMidiFile(twoHandMidi());
		expect(ref.tempoMap[0]).toEqual({ beat: 0, microsecondsPerQuarter: 500_000 });
		expect(ref.timeSigMap[0]).toMatchObject({ numerator: 4, denominator: 4 });
		expect(ref.bars[0]).toMatchObject({ barNumber: 1, startBeat: 0, lengthBeats: 4 });
	});

	it('produces deterministic note IDs across re-parses (spec §7.4)', () => {
		const a = parseMidiFile(twoHandMidi());
		const b = parseMidiFile(twoHandMidi());
		expect(a.notes.map((n) => n.id)).toEqual(b.notes.map((n) => n.id));
	});

	it('rejects note-free files with a clear error', () => {
		const data: MidiData = {
			header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
			tracks: [[{ deltaTime: 0, type: 'endOfTrack' }]]
		};
		expect(() => parseMidiFile(new Uint8Array(writeMidi(data)))).toThrow(/No notes/);
	});
});
