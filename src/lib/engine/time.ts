/**
 * Musical time ↔ wall-clock conversion (spec §1).
 *
 * A precomputed monotonic table of (beat, cumulativeRawSeconds) breakpoints —
 * one per tempo event — makes both directions a binary search + linear
 * interpolation. beatToSeconds and secondsToBeat are exact inverses because
 * both read the same table. The user speedFactor divides at the boundary only.
 */
import type { TempoEvent } from './types';
import { DEFAULT_MICROSECONDS_PER_QUARTER } from './types';

interface Breakpoint {
	beat: number;
	rawSeconds: number; // cumulative seconds at speedFactor = 1
	secondsPerBeat: number; // for the segment starting here
}

export class TimeConverter {
	#table: Breakpoint[];

	constructor(tempoMap: TempoEvent[]) {
		const map = normalizeTempoMap(tempoMap);
		this.#table = [];
		let rawSeconds = 0;
		for (let i = 0; i < map.length; i++) {
			const spb = map[i].microsecondsPerQuarter / 1_000_000;
			if (i > 0) {
				const prev = this.#table[i - 1];
				rawSeconds = prev.rawSeconds + (map[i].beat - prev.beat) * prev.secondsPerBeat;
			}
			this.#table.push({ beat: map[i].beat, rawSeconds, secondsPerBeat: spb });
		}
	}

	/** Wall-clock seconds for a beat position at the given speed factor. */
	beatToSeconds(beat: number, speedFactor = 1): number {
		const bp = this.#segmentForBeat(beat);
		return (bp.rawSeconds + (beat - bp.beat) * bp.secondsPerBeat) / speedFactor;
	}

	/** Beat position for wall-clock seconds at the given speed factor. */
	secondsToBeat(seconds: number, speedFactor = 1): number {
		const raw = seconds * speedFactor;
		const bp = this.#segmentForRawSeconds(raw);
		return bp.beat + (raw - bp.rawSeconds) / bp.secondsPerBeat;
	}

	/** Local tempo (seconds per beat) at a beat position, before speedFactor. */
	secondsPerBeatAt(beat: number): number {
		return this.#segmentForBeat(beat).secondsPerBeat;
	}

	/**
	 * Convert a tolerance window in beats to local wall-clock milliseconds at
	 * a given position (spec §1.4: local tempo, never song-average).
	 */
	beatsToLocalMs(beats: number, atBeat: number, speedFactor = 1): number {
		return (beats * this.secondsPerBeatAt(atBeat) * 1000) / speedFactor;
	}

	#segmentForBeat(beat: number): Breakpoint {
		return this.#table[bisect(this.#table, beat, (bp) => bp.beat)];
	}

	#segmentForRawSeconds(raw: number): Breakpoint {
		return this.#table[bisect(this.#table, raw, (bp) => bp.rawSeconds)];
	}
}

/** Ensure sorted map with an entry at beat 0 (spec §1.1). */
export function normalizeTempoMap(tempoMap: TempoEvent[]): TempoEvent[] {
	const sorted = [...tempoMap].sort((a, b) => a.beat - b.beat);
	if (sorted.length === 0 || sorted[0].beat > 0) {
		sorted.unshift({ beat: 0, microsecondsPerQuarter: DEFAULT_MICROSECONDS_PER_QUARTER });
	}
	// collapse duplicates at the same beat: last one wins (MIDI semantics)
	const out: TempoEvent[] = [];
	for (const e of sorted) {
		if (out.length && out[out.length - 1].beat === e.beat) out[out.length - 1] = e;
		else out.push(e);
	}
	return out;
}

/** Index of the last element whose key ≤ x (table is sorted ascending, first key ≤ 0). */
function bisect<T>(arr: T[], x: number, key: (t: T) => number): number {
	let lo = 0;
	let hi = arr.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (key(arr[mid]) <= x) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}
