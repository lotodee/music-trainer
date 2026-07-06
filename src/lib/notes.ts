export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI note number → scientific pitch name (60 → "C4"). */
export function noteName(n: number): string {
	return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}
