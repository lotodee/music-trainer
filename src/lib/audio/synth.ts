/**
 * Simple polyphonic synth for audible feedback while playing.
 * Browsers require a user gesture before audio can start, so callers
 * must invoke `enable()` from a click/keypress handler.
 */
import type { InputBus, NoteInputEvent } from '$lib/input/events';

let tone: typeof import('tone') | null = null;
let synth: import('tone').PolySynth | null = null;
let unsubscribe: (() => void) | null = null;

export async function enableSynth(bus: InputBus): Promise<void> {
	if (synth) return;
	tone = await import('tone');
	await tone.start();
	synth = new tone.PolySynth(tone.Synth, {
		oscillator: { type: 'triangle' },
		envelope: { attack: 0.005, decay: 0.15, sustain: 0.4, release: 0.4 }
	}).toDestination();
	synth.volume.value = -8;

	unsubscribe = bus.subscribe((e: NoteInputEvent) => {
		if (!synth || !tone) return;
		const freq = tone.Frequency(e.note, 'midi').toFrequency();
		if (e.kind === 'noteon') synth.triggerAttack(freq, undefined, e.velocity);
		else synth.triggerRelease(freq);
	});
}

export function disableSynth(): void {
	unsubscribe?.();
	unsubscribe = null;
	synth?.dispose();
	synth = null;
}

export function synthEnabled(): boolean {
	return synth !== null;
}
