/**
 * Scored (test) mode — matching + grading. Spec §2.4, §3.2, §4, §5.
 *
 * Pure function: (reference, performed onsets in beats) → score. No wall-clock
 * anywhere; the caller converts performance timestamps to beats first.
 */
import type { ChordEvent, Reference, ReferenceNote } from './types';

export interface ScoringConfig {
	/** Symmetric onset windows, in beats (spec §4.1). */
	windows: { perfect: number; good: number; okay: number };
	timingCredit: { perfect: number; good: number; okay: number };
	/** Credit for right pitch class, wrong octave (spec §2.4). */
	octaveCredit: number;
	/** Penalty per extra note, as a fraction of one chord-event's credit (spec §4.3). */
	extraPenaltyFrac: number;
}

export const DEFAULT_SCORING: ScoringConfig = {
	windows: { perfect: 0.06, good: 0.15, okay: 0.3 },
	timingCredit: { perfect: 1, good: 0.85, okay: 0.6 },
	octaveCredit: 0.5,
	extraPenaltyFrac: 0.05
};

export interface PerformedNote {
	pitch: number;
	beat: number;
}

export type NoteStatus = 'matched' | 'octave' | 'missing';
export type TimingGrade = 'perfect' | 'good' | 'okay' | 'miss';

export interface NoteResult {
	noteId: string;
	pitch: number;
	status: NoteStatus;
	credit: number;
}

export interface ChordResult {
	chordId: string;
	onsetBeat: number;
	timingGrade: TimingGrade;
	timingCredit: number;
	/** Onset offset in beats of the earliest matched hit (null if fully missed). */
	deltaBeats: number | null;
	noteResults: NoteResult[];
	/** timingCredit × mean(note credits) — spec §4.5. */
	score: number;
}

export type ExtraHint = 'adjacent' | 'octave-duplicate' | 'generic';

export interface ExtraNote {
	pitch: number;
	beat: number;
	hint: ExtraHint;
	/** The reference pitch this was probably meant to be, when inferable. */
	intended: number | null;
}

export interface ScoreResult {
	/** 0–100, clamped (spec §4.5). */
	total: number;
	chords: ChordResult[];
	extras: ExtraNote[];
	gradeCounts: Record<TimingGrade, number>;
}

interface Candidate extends PerformedNote {
	consumed: boolean;
}

export function scorePerformance(
	reference: Reference,
	performed: PerformedNote[],
	cfg: ScoringConfig = DEFAULT_SCORING
): ScoreResult {
	const noteById = new Map(reference.notes.map((n) => [n.id, n]));
	const pool: Candidate[] = performed
		.map((p) => ({ ...p, consumed: false }))
		.sort((a, b) => a.beat - b.beat);
	const W = cfg.windows.okay;

	const chordResults: ChordResult[] = [];
	const gradeCounts: Record<TimingGrade, number> = { perfect: 0, good: 0, okay: 0, miss: 0 };

	for (let i = 0; i < reference.chords.length; i++) {
		const chord = reference.chords[i];
		const next: ChordEvent | undefined = reference.chords[i + 1];
		const nextPitches = next
			? new Set(next.noteIds.map((id) => noteById.get(id)!.pitch))
			: new Set<number>();
		const members = chord.noteIds.map((id) => noteById.get(id)!);
		const inWindow = pool.filter((c) => !c.consumed && Math.abs(c.beat - chord.onsetBeat) <= W);

		/**
		 * Dense-passage guard (spec §5.4): don't claim a candidate that is
		 * strictly closer to the NEXT chord's onset and also playable there.
		 */
		const stealableByNext = (c: Candidate, pitchTest: (p: number) => boolean) =>
			next !== undefined &&
			Math.abs(c.beat - next.onsetBeat) < Math.abs(c.beat - chord.onsetBeat) &&
			Math.abs(c.beat - next.onsetBeat) <= W &&
			pitchTest(c.pitch);

		const claim = (member: ReferenceNote, match: (c: Candidate) => boolean): Candidate | null => {
			let best: Candidate | null = null;
			for (const c of inWindow) {
				if (c.consumed || !match(c)) continue;
				if (best === null) {
					best = c;
					continue;
				}
				const d = Math.abs(c.beat - chord.onsetBeat);
				const bd = Math.abs(best.beat - chord.onsetBeat);
				// nearest-in-time; equidistant tie → earlier hit wins (spec §5.2)
				if (d < bd || (d === bd && c.beat < best.beat)) best = c;
			}
			if (best) best.consumed = true;
			return best;
		};

		const noteResults: NoteResult[] = [];
		const hits: Candidate[] = [];

		// pass 1: exact pitch (spec §5.1 step 3)
		const unmatched: ReferenceNote[] = [];
		for (const m of members) {
			const c = claim(m, (c) => c.pitch === m.pitch && !stealableByNext(c, (p) => nextPitches.has(p)));
			if (c) {
				hits.push(c);
				noteResults.push({ noteId: m.id, pitch: m.pitch, status: 'matched', credit: 1 });
			} else unmatched.push(m);
		}
		// pass 2: octave near-miss (spec §5.1 step 4)
		for (const m of unmatched) {
			const c = claim(
				m,
				(c) =>
					c.pitch !== m.pitch &&
					c.pitch % 12 === m.pitch % 12 &&
					!stealableByNext(c, (p) => nextPitches.has(p))
			);
			if (c) {
				hits.push(c);
				noteResults.push({ noteId: m.id, pitch: m.pitch, status: 'octave', credit: cfg.octaveCredit });
			} else {
				noteResults.push({ noteId: m.id, pitch: m.pitch, status: 'missing', credit: 0 });
			}
		}

		// timing: one grade per chord from the earliest hit (spec §3.2)
		let timingGrade: TimingGrade = 'miss';
		let timingCredit = 0;
		let deltaBeats: number | null = null;
		if (hits.length > 0) {
			const earliest = hits.reduce((a, b) => (a.beat <= b.beat ? a : b));
			deltaBeats = earliest.beat - chord.onsetBeat;
			const d = Math.abs(deltaBeats);
			if (d <= cfg.windows.perfect) timingGrade = 'perfect';
			else if (d <= cfg.windows.good) timingGrade = 'good';
			else timingGrade = 'okay';
			timingCredit = cfg.timingCredit[timingGrade];
		}
		gradeCounts[timingGrade]++;

		const noteCompleteness =
			noteResults.reduce((s, r) => s + r.credit, 0) / Math.max(1, noteResults.length);
		chordResults.push({
			chordId: chord.id,
			onsetBeat: chord.onsetBeat,
			timingGrade,
			timingCredit,
			deltaBeats,
			noteResults,
			score: timingCredit * noteCompleteness
		});
	}

	// leftovers → extras with feedback hints (spec §4.3, §5.3)
	const extras: ExtraNote[] = pool
		.filter((c) => !c.consumed)
		.map((c) => classifyExtra(c, reference, noteById, W));

	const n = Math.max(1, reference.chords.length);
	const rawSum = chordResults.reduce((s, r) => s + r.score, 0);
	const total = Math.max(
		0,
		Math.min(100, (100 / n) * Math.max(0, rawSum - cfg.extraPenaltyFrac * extras.length))
	);

	return { total, chords: chordResults, extras, gradeCounts };
}

function classifyExtra(
	c: PerformedNote,
	reference: Reference,
	noteById: Map<string, ReferenceNote>,
	window: number
): ExtraNote {
	// nearest chord within a doubled window is the plausible intent
	let nearest: ChordEvent | null = null;
	let nearestD = Infinity;
	for (const chord of reference.chords) {
		const d = Math.abs(chord.onsetBeat - c.beat);
		if (d < nearestD) {
			nearest = chord;
			nearestD = d;
		}
	}
	if (nearest && nearestD <= window * 2) {
		const pitches = nearest.noteIds.map((id) => noteById.get(id)!.pitch);
		const adjacent = pitches.find((p) => Math.abs(p - c.pitch) <= 2 && p !== c.pitch);
		if (adjacent !== undefined) {
			return { pitch: c.pitch, beat: c.beat, hint: 'adjacent', intended: adjacent };
		}
		const sameClass = pitches.find((p) => p % 12 === c.pitch % 12 && p !== c.pitch);
		if (sameClass !== undefined) {
			return { pitch: c.pitch, beat: c.beat, hint: 'octave-duplicate', intended: sameClass };
		}
	}
	return { pitch: c.pitch, beat: c.beat, hint: 'generic', intended: null };
}
