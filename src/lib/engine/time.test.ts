import { describe, expect, it } from 'vitest';
import { TimeConverter, normalizeTempoMap } from './time';

describe('normalizeTempoMap', () => {
	it('inserts default 120 BPM at beat 0 when empty', () => {
		const map = normalizeTempoMap([]);
		expect(map).toEqual([{ beat: 0, microsecondsPerQuarter: 500_000 }]);
	});

	it('inserts default at beat 0 when the first event is later', () => {
		const map = normalizeTempoMap([{ beat: 4, microsecondsPerQuarter: 400_000 }]);
		expect(map[0]).toEqual({ beat: 0, microsecondsPerQuarter: 500_000 });
		expect(map[1].beat).toBe(4);
	});

	it('last event wins for duplicates at the same beat', () => {
		const map = normalizeTempoMap([
			{ beat: 0, microsecondsPerQuarter: 500_000 },
			{ beat: 0, microsecondsPerQuarter: 600_000 }
		]);
		expect(map).toHaveLength(1);
		expect(map[0].microsecondsPerQuarter).toBe(600_000);
	});
});

describe('TimeConverter', () => {
	it('converts at constant 120 BPM (0.5 s per beat)', () => {
		const tc = new TimeConverter([]);
		expect(tc.beatToSeconds(0)).toBe(0);
		expect(tc.beatToSeconds(1)).toBeCloseTo(0.5, 10);
		expect(tc.beatToSeconds(4)).toBeCloseTo(2, 10);
	});

	it('handles a tempo change mid-song', () => {
		// 120 BPM for beats 0–4, then 60 BPM
		const tc = new TimeConverter([
			{ beat: 0, microsecondsPerQuarter: 500_000 },
			{ beat: 4, microsecondsPerQuarter: 1_000_000 }
		]);
		expect(tc.beatToSeconds(4)).toBeCloseTo(2, 10);
		expect(tc.beatToSeconds(6)).toBeCloseTo(2 + 2 * 1, 10); // 2 beats at 1 s/beat
	});

	it('secondsToBeat is the exact inverse of beatToSeconds', () => {
		const tc = new TimeConverter([
			{ beat: 0, microsecondsPerQuarter: 500_000 },
			{ beat: 3, microsecondsPerQuarter: 750_000 },
			{ beat: 10, microsecondsPerQuarter: 250_000 }
		]);
		for (const beat of [0, 0.1, 2.99, 3, 3.5, 9.999, 10, 42.42]) {
			expect(tc.secondsToBeat(tc.beatToSeconds(beat))).toBeCloseTo(beat, 9);
		}
	});

	it('speedFactor scales wall-clock uniformly without touching relative tempo', () => {
		const tc = new TimeConverter([
			{ beat: 0, microsecondsPerQuarter: 500_000 },
			{ beat: 4, microsecondsPerQuarter: 1_000_000 }
		]);
		// half speed → everything takes twice as long
		expect(tc.beatToSeconds(6, 0.5)).toBeCloseTo(2 * (2 + 2), 10);
		// round-trip holds at any speed
		expect(tc.secondsToBeat(tc.beatToSeconds(5.5, 0.5), 0.5)).toBeCloseTo(5.5, 9);
	});

	it('beatsToLocalMs uses the LOCAL tempo, not song average (spec §1.4)', () => {
		const tc = new TimeConverter([
			{ beat: 0, microsecondsPerQuarter: 500_000 }, // 120 BPM
			{ beat: 4, microsecondsPerQuarter: 1_000_000 } // 60 BPM
		]);
		// 0.06 beats: ±30 ms at 120 BPM, ±60 ms at 60 BPM
		expect(tc.beatsToLocalMs(0.06, 2)).toBeCloseTo(30, 6);
		expect(tc.beatsToLocalMs(0.06, 5)).toBeCloseTo(60, 6);
		// slow practice widens the wall-clock window (spec §4.2 — do not compensate)
		expect(tc.beatsToLocalMs(0.06, 2, 0.5)).toBeCloseTo(60, 6);
	});
});
