/**
 * Computer-keyboard piano simulator.
 *
 * Standard DAW convention (Ableton / GarageBand / FL Studio):
 *   A S D F G H J K L ;  → white keys from C
 *   W E   T Y U   O P    → the black keys between them
 *   Z / X                → octave down / up
 *
 * Lets the whole app be exercised with zero hardware.
 */
import type { InputBus } from './events';

/** Semitone offset from C for each mapped physical key (KeyboardEvent.code). */
const KEY_TO_SEMITONE: Record<string, number> = {
	KeyA: 0, // C
	KeyW: 1, // C#
	KeyS: 2, // D
	KeyE: 3, // D#
	KeyD: 4, // E
	KeyF: 5, // F
	KeyT: 6, // F#
	KeyG: 7, // G
	KeyY: 8, // G#
	KeyH: 9, // A
	KeyU: 10, // A#
	KeyJ: 11, // B
	KeyK: 12, // C (next octave)
	KeyO: 13, // C#
	KeyL: 14, // D
	KeyP: 15, // D#
	Semicolon: 16, // E
	Quote: 17 // F
};

const MIN_OCTAVE = 0; // C0 base (MIDI 12)
const MAX_OCTAVE = 7;

export class KeyboardSim {
	#bus: InputBus;
	/** Octave number for the leftmost 'A' key; 4 = middle C (MIDI 60). */
	octave = 4;
	#down = new Map<string, number>(); // code -> emitted midi note
	#octaveListeners = new Set<(o: number) => void>();
	#attached = false;

	constructor(bus: InputBus) {
		this.#bus = bus;
	}

	onOctaveChange(fn: (o: number) => void): () => void {
		this.#octaveListeners.add(fn);
		fn(this.octave);
		return () => this.#octaveListeners.delete(fn);
	}

	attach(target: Window): () => void {
		if (this.#attached) return () => {};
		this.#attached = true;
		const onDown = (e: KeyboardEvent) => this.#handleDown(e);
		const onUp = (e: KeyboardEvent) => this.#handleUp(e);
		target.addEventListener('keydown', onDown);
		target.addEventListener('keyup', onUp);
		return () => {
			target.removeEventListener('keydown', onDown);
			target.removeEventListener('keyup', onUp);
			this.#attached = false;
		};
	}

	#handleDown(e: KeyboardEvent): void {
		if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
		if (isTextInput(e.target)) return;

		if (e.code === 'KeyZ' || e.code === 'KeyX') {
			const next = this.octave + (e.code === 'KeyZ' ? -1 : 1);
			this.octave = Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, next));
			for (const fn of this.#octaveListeners) fn(this.octave);
			return;
		}

		const semitone = KEY_TO_SEMITONE[e.code];
		if (semitone === undefined || this.#down.has(e.code)) return;
		const note = 12 * (this.octave + 1) + semitone; // C4 = 60 when octave = 4
		if (note < 0 || note > 127) return;
		this.#down.set(e.code, note);
		this.#bus.noteOn(note, 0.8, 'keyboard-sim');
	}

	#handleUp(e: KeyboardEvent): void {
		const note = this.#down.get(e.code);
		if (note === undefined) return;
		this.#down.delete(e.code);
		this.#bus.noteOff(note, 'keyboard-sim');
	}
}

function isTextInput(t: EventTarget | null): boolean {
	return (
		t instanceof HTMLElement &&
		(t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
	);
}
