/**
 * Programmatic MIDI authoring for the starter library.
 * Builds real .mid bytes so starter songs exercise the exact same
 * parse pipeline as user-uploaded files.
 */
import { writeMidi, type MidiData, type MidiEvent } from 'midi-file';

export interface SimpleNote {
	pitch: number;
	startBeat: number;
	durationBeats: number;
	velocity?: number;
}

const PPQ = 480;

export function buildMidi(
	tracks: SimpleNote[][],
	opts: { bpm?: number; numerator?: number; denominator?: number } = {}
): Uint8Array {
	const { bpm = 120, numerator = 4, denominator = 4 } = opts;

	const midiTracks = tracks.map((notes, trackIndex) => {
		type Timed = { tick: number; order: number; event: MidiEvent };
		const timed: Timed[] = [];
		if (trackIndex === 0) {
			timed.push(
				{
					tick: 0,
					order: -2,
					event: {
						deltaTime: 0,
						type: 'setTempo',
						microsecondsPerBeat: Math.round(60_000_000 / bpm)
					}
				},
				{
					tick: 0,
					order: -1,
					event: {
						deltaTime: 0,
						type: 'timeSignature',
						numerator,
						denominator,
						metronome: 24,
						thirtyseconds: 8
					}
				}
			);
		}
		const channel = trackIndex === 0 ? 0 : 1;
		for (const n of notes) {
			const onTick = Math.round(n.startBeat * PPQ);
			const offTick = Math.round((n.startBeat + n.durationBeats) * PPQ);
			timed.push({
				tick: onTick,
				order: 1, // noteOffs at the same tick come first
				event: {
					deltaTime: 0,
					type: 'noteOn',
					channel,
					noteNumber: n.pitch,
					velocity: n.velocity ?? 85
				}
			});
			timed.push({
				tick: offTick,
				order: 0,
				event: { deltaTime: 0, type: 'noteOff', channel, noteNumber: n.pitch, velocity: 0 }
			});
		}
		timed.sort((a, b) => a.tick - b.tick || a.order - b.order);
		let lastTick = 0;
		const events: MidiEvent[] = timed.map((t) => {
			const e = { ...t.event, deltaTime: t.tick - lastTick };
			lastTick = t.tick;
			return e;
		});
		events.push({ deltaTime: 0, type: 'endOfTrack' });
		return events;
	});

	const data: MidiData = {
		header: { format: 1, numTracks: midiTracks.length, ticksPerBeat: PPQ },
		tracks: midiTracks
	};
	return new Uint8Array(writeMidi(data));
}
