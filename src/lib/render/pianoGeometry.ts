/**
 * Piano keyboard geometry — pure functions, no DOM.
 *
 * Standard 88-key range: A0 (MIDI 21) → C8 (MIDI 108), 52 white keys.
 * All x positions are normalized to [0, 1] × keyboard width so the
 * renderer can scale to any canvas size.
 */

export const PIANO_MIN = 21; // A0
export const PIANO_MAX = 108; // C8
export const WHITE_KEY_COUNT = 52;

const BLACK_PCS = new Set([1, 3, 6, 8, 10]); // C# D# F# G# A#

export function isBlack(note: number): boolean {
	return BLACK_PCS.has(((note % 12) + 12) % 12);
}

/** Count of white keys strictly below `note` within the 88-key range. */
function whiteIndex(note: number): number {
	let count = 0;
	for (let n = PIANO_MIN; n < note; n++) if (!isBlack(n)) count++;
	return count;
}

export interface KeyRect {
	note: number;
	black: boolean;
	/** normalized [0,1] horizontal position/width on the keyboard */
	x: number;
	w: number;
}

/** Black key width relative to a white key. */
const BLACK_W_RATIO = 0.58;
/**
 * Horizontal offset of each black key's center from the *left edge* of the
 * following white key, in white-key widths. Real pianos cluster black keys
 * (C#/D# lean outward, F#/G#/A# spread); these offsets mimic that.
 */
const BLACK_CENTER_OFFSET: Record<number, number> = {
	1: -0.38, // C#: left of D's edge
	3: -0.22, // D#: right-leaning in the 2-group
	6: -0.42, // F#
	8: -0.3, // G#
	10: -0.18 // A#
};

/** Compute layout for all 88 keys, normalized to keyboard width 1. */
export function computeLayout(): KeyRect[] {
	const whiteW = 1 / WHITE_KEY_COUNT;
	const keys: KeyRect[] = [];
	for (let note = PIANO_MIN; note <= PIANO_MAX; note++) {
		if (!isBlack(note)) {
			keys.push({ note, black: false, x: whiteIndex(note) * whiteW, w: whiteW });
		} else {
			const pc = note % 12;
			// left edge of the next white key up
			const nextWhiteX = whiteIndex(note + 1) * whiteW;
			const center = nextWhiteX + (BLACK_CENTER_OFFSET[pc] ?? -0.3) * whiteW;
			const w = whiteW * BLACK_W_RATIO;
			keys.push({ note, black: true, x: center - w / 2, w });
		}
	}
	return keys;
}

/**
 * Hit-test a normalized point (x in [0,1] across keyboard, y in [0,1] down
 * the key height) against the layout. Black keys sit on top and end at 62%
 * of key height, so test them first.
 */
export function hitTest(layout: KeyRect[], x: number, y: number): number | null {
	if (y <= 0.62) {
		for (const k of layout) {
			if (k.black && x >= k.x && x <= k.x + k.w) return k.note;
		}
	}
	for (const k of layout) {
		if (!k.black && x >= k.x && x <= k.x + k.w) return k.note;
	}
	return null;
}
