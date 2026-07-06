/**
 * Instrument-agnostic input events.
 *
 * Every input source (Web MIDI device, computer-keyboard simulator,
 * on-screen piano clicks — and later, microphone pitch detection)
 * emits the exact same event shape, so everything downstream
 * (display, practice mode, scoring) is source-agnostic.
 */

export type InputSource = 'midi' | 'keyboard-sim' | 'onscreen' | 'mic' | 'replay';

export interface NoteInputEvent {
	kind: 'noteon' | 'noteoff';
	/** MIDI note number, 0–127 (middle C = 60). */
	note: number;
	/** Normalized velocity 0–1 (sources without velocity report 0.8). */
	velocity: number;
	/** High-resolution timestamp in ms (performance.now() timebase). */
	timeMs: number;
	source: InputSource;
}

export type NoteListener = (e: NoteInputEvent) => void;

/** Tiny synchronous pub/sub bus merging all input sources. */
export class InputBus {
	#listeners = new Set<NoteListener>();

	subscribe(fn: NoteListener): () => void {
		this.#listeners.add(fn);
		return () => this.#listeners.delete(fn);
	}

	emit(e: NoteInputEvent): void {
		for (const fn of this.#listeners) fn(e);
	}

	noteOn(note: number, velocity: number, source: InputSource, timeMs = performance.now()): void {
		this.emit({ kind: 'noteon', note, velocity, timeMs, source });
	}

	noteOff(note: number, source: InputSource, timeMs = performance.now()): void {
		this.emit({ kind: 'noteoff', note, velocity: 0, timeMs, source });
	}
}
