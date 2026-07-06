/**
 * Computer-keyboard piano simulator with two layouts:
 *
 * "dual" (default) — FL Studio / DAW two-row convention, ~2.3 octaves at once:
 *   Z X C V B N M , . /   → white keys from C (base octave), S D G H J L ; blacks
 *   Q W E R T Y U I O P   → white keys from C (base octave + 1), 2 3 5 6 7 9 0 blacks
 *
 * "single" — one row (Ableton-style), ~1.5 octaves:
 *   A S D F G H J K L ;  '  → white keys from C, W E T Y U O P blacks
 *
 * Octave shift: - / = in both layouts (Z/X also work in "single").
 */
import type { InputBus } from './events';

export type SimLayout = 'dual' | 'single';

const SINGLE_MAP: Record<string, number> = {
	KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
	KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14,
	KeyP: 15, Semicolon: 16, Quote: 17
};

// Lower zone first, upper zone second: for overlapping pitches (12–16) the
// upper zone wins in the displayed mapping (Map.set overwrites).
const DUAL_MAP: Record<string, number> = {
	KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7,
	KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12, KeyL: 13, Period: 14,
	Semicolon: 15, Slash: 16,
	KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18,
	KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25,
	KeyO: 26, Digit0: 27, KeyP: 28
};

const SPECIAL_LABELS: Record<string, string> = {
	Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/'
};

function keyLabel(code: string): string {
	if (code.startsWith('Key')) return code.slice(3);
	if (code.startsWith('Digit')) return code.slice(5);
	return SPECIAL_LABELS[code] ?? code;
}

const LAYOUTS: Record<SimLayout, { map: Record<string, number>; defaultOctave: number }> = {
	dual: { map: DUAL_MAP, defaultOctave: 3 },
	single: { map: SINGLE_MAP, defaultOctave: 4 }
};

const MIN_OCTAVE = 0;
const MAX_OCTAVE = 7;

export class KeyboardSim {
	#bus: InputBus;
	#layout: SimLayout = 'dual';
	octave = LAYOUTS.dual.defaultOctave;
	#down = new Map<string, number>(); // code -> emitted midi note
	#listeners = new Set<() => void>();
	#attached = false;

	constructor(bus: InputBus) {
		this.#bus = bus;
	}

	get layout(): SimLayout {
		return this.#layout;
	}

	setLayout(layout: SimLayout): void {
		if (layout === this.#layout) return;
		this.#layout = layout;
		this.octave = LAYOUTS[layout].defaultOctave;
		this.#notify();
	}

	/** Current pitch → keyboard-key label map (for on-key hints). */
	mapping(): Map<number, string> {
		const base = 12 * (this.octave + 1);
		const out = new Map<number, string>();
		for (const [code, semitone] of Object.entries(LAYOUTS[this.#layout].map)) {
			const note = base + semitone;
			if (note >= 0 && note <= 127) out.set(note, keyLabel(code));
		}
		return out;
	}

	/** Notified on octave or layout changes. */
	onChange(fn: () => void): () => void {
		this.#listeners.add(fn);
		fn();
		return () => this.#listeners.delete(fn);
	}

	#notify(): void {
		for (const fn of this.#listeners) fn();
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

	#shift(delta: number): void {
		this.octave = Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, this.octave + delta));
		this.#notify();
	}

	#handleDown(e: KeyboardEvent): void {
		if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
		if (isTextInput(e.target)) return;

		if (e.code === 'Minus') return this.#shift(-1);
		if (e.code === 'Equal') return this.#shift(1);
		if (this.#layout === 'single' && (e.code === 'KeyZ' || e.code === 'KeyX')) {
			return this.#shift(e.code === 'KeyZ' ? -1 : 1);
		}

		const semitone = LAYOUTS[this.#layout].map[e.code];
		if (semitone === undefined || this.#down.has(e.code)) return;
		const note = 12 * (this.octave + 1) + semitone;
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
