/**
 * Practice (wait) mode — spec §6.
 *
 * Advance when the currently-held note set ⊇ the due chord's pitch set
 * (simultaneous hold; teaches chord shapes). Wrong notes never block.
 * Held notes carry over between steps, but a pitch required AGAIN by a
 * later chord must be released and re-struck (strike-generation tracking).
 * Octave-displaced notes do NOT satisfy practice mode (exact pitch only).
 */
import type { ChordEvent, Reference } from './types';

export interface NoteOnResult {
	/** Step completed and we moved to the next chord. */
	advanced: boolean;
	/** The pitch is not part of the due chord (soft flag, never blocking). */
	wrongPitch: boolean;
	/** The whole song (or the session's range) is finished. */
	done: boolean;
}

export class PracticeSession {
	#ref: Reference;
	#pitchesByChord: Map<string, Set<number>>;
	#chordIndex = 0;
	#strikeSeq = 0;
	/** pitch → strike sequence of the press currently holding it down */
	#held = new Map<number, number>();
	/** pitch → last strike sequence already used to satisfy a chord */
	#consumed = new Map<number, number>();

	constructor(reference: Reference, startChordIndex = 0) {
		this.#ref = reference;
		this.#pitchesByChord = new Map();
		const noteById = new Map(reference.notes.map((n) => [n.id, n]));
		for (const chord of reference.chords) {
			this.#pitchesByChord.set(
				chord.id,
				new Set(chord.noteIds.map((id) => noteById.get(id)!.pitch))
			);
		}
		this.#chordIndex = startChordIndex;
	}

	get chordIndex(): number {
		return this.#chordIndex;
	}

	get done(): boolean {
		return this.#chordIndex >= this.#ref.chords.length;
	}

	get currentChord(): ChordEvent | null {
		return this.done ? null : this.#ref.chords[this.#chordIndex];
	}

	/** Pitches the learner must hold to advance the current step. */
	get duePitches(): Set<number> {
		const chord = this.currentChord;
		return chord ? this.#pitchesByChord.get(chord.id)! : new Set();
	}

	/** Jump to a chord index (used for looping / section restart). */
	seek(chordIndex: number): void {
		this.#chordIndex = Math.max(0, Math.min(chordIndex, this.#ref.chords.length));
		// A seek is a fresh start for consumption bookkeeping: anything currently
		// held must be re-struck to count toward the new position.
		for (const [pitch, seq] of this.#held) this.#consumed.set(pitch, seq);
	}

	/** First chord index at or after the given beat (for bar-aligned loops). */
	chordIndexAtBeat(beat: number): number {
		const idx = this.#ref.chords.findIndex((c) => c.onsetBeat >= beat);
		return idx === -1 ? this.#ref.chords.length : idx;
	}

	noteOn(pitch: number): NoteOnResult {
		this.#strikeSeq++;
		this.#held.set(pitch, this.#strikeSeq);
		if (this.done) return { advanced: false, wrongPitch: false, done: true };

		const due = this.duePitches;
		const wrongPitch = !due.has(pitch);
		const advanced = this.#checkAdvance(due);
		return { advanced, wrongPitch, done: this.done };
	}

	noteOff(pitch: number): void {
		this.#held.delete(pitch);
	}

	#checkAdvance(due: Set<number>): boolean {
		for (const pitch of due) {
			const heldSeq = this.#held.get(pitch);
			if (heldSeq === undefined) return false;
			const consumedSeq = this.#consumed.get(pitch);
			// A pitch already used for an earlier step must have been re-struck
			// (spec §6.3: repeated pitch requires release + re-strike).
			if (consumedSeq !== undefined && heldSeq <= consumedSeq) return false;
		}
		// consume the strikes that satisfied this chord
		for (const pitch of due) this.#consumed.set(pitch, this.#held.get(pitch)!);
		this.#chordIndex++;
		return true;
	}
}
