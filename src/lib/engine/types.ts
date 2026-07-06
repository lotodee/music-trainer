/**
 * Core domain model. See docs/musicality-spec.md — this file implements §1–§3, §7, §8.
 *
 * Three strictly separated concepts:
 *  - Reference:   the correct version of a song (the answer key). Immutable once parsed.
 *  - Performance: what the learner actually plays. Append-only event log.
 *  - Score:       derived comparison of the two. Recomputable, never mutates either.
 *
 * All musical time is in float64 quarter-note beats. Milliseconds exist only at
 * the wall-clock boundary (input capture, scheduling).
 */

export type Hand = 'L' | 'R';

export interface ReferenceNote {
	/** Stable, deterministic across re-parses: hash of track/channel/onsetTick/pitch (spec §7.4). */
	id: string;
	/** MIDI note number 0–127. Sole pitch identity for matching (spec §2.2). */
	pitch: number;
	onsetBeat: number;
	durationBeats: number;
	/** 0–127 from the source file. */
	velocity: number;
	hand: Hand | null;
	/** True when hand came from the single-track pitch-threshold fallback (spec §7.2). */
	handInferred: boolean;
	/** 1 = thumb … 5 = pinky, hand-relative. Only ever hand-authored in v1 (spec §7.3). */
	finger: 1 | 2 | 3 | 4 | 5 | null;
	chordId: string;
	voice: number | null;
}

/** Notes grouped at parse time; single notes are chords of size 1 (spec §3.1). */
export interface ChordEvent {
	id: string;
	/** Earliest member onset — when this event is "due". */
	onsetBeat: number;
	noteIds: string[];
}

export interface TempoEvent {
	beat: number;
	microsecondsPerQuarter: number;
}

export interface TimeSigEvent {
	beat: number;
	numerator: number;
	denominator: number;
}

export interface Bar {
	/** 1-based bar number. */
	barNumber: number;
	startBeat: number;
	lengthBeats: number;
}

/** The parsed, immutable answer key. */
export interface Reference {
	title: string;
	notes: ReferenceNote[]; // sorted by onsetBeat
	chords: ChordEvent[]; // sorted by onsetBeat
	tempoMap: TempoEvent[]; // sorted by beat; always has an entry at beat 0
	timeSigMap: TimeSigEvent[]; // sorted by beat; always has an entry at beat 0
	bars: Bar[];
	/** Total length in beats (end of the last note). */
	lengthBeats: number;
}

/** One captured input event; timestamps are ms in the performance clock. */
export interface PerformanceEvent {
	kind: 'noteon' | 'noteoff';
	pitch: number;
	velocity: number; // 0–1 normalized
	timeMs: number;
}

/** Hand-authored fingering/hand override, merged on top of inference (spec §7.4). */
export interface FingeringOverride {
	noteId: string;
	hand?: Hand;
	finger?: 1 | 2 | 3 | 4 | 5;
}

export const DEFAULT_MICROSECONDS_PER_QUARTER = 500_000; // 120 BPM (spec §1.1)
export const DEFAULT_TIME_SIG: TimeSigEvent = { beat: 0, numerator: 4, denominator: 4 };
/** Chord grouping window, beats, anchored to the group's first onset (spec §3.1). */
export const CHORD_GROUP_WINDOW_BEATS = 0.06;
