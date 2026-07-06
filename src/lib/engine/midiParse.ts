/**
 * MIDI file → Reference (spec §1, §2, §3, §7, §8).
 *
 * Ticks and PPQ are used only inside this file, transiently. Everything that
 * leaves is in float64 quarter-note beats. Note IDs are deterministic across
 * re-parses: track/channel/onsetTick/pitch + a same-slot ordinal (spec §7.4).
 */
import { parseMidi, type MidiData, type MidiEvent } from 'midi-file';
import type { Hand, Reference, ReferenceNote, TempoEvent, TimeSigEvent } from './types';
import { computeBars, groupChords } from './structure';
import { normalizeTempoMap } from './time';
import { normalizeTimeSigMap } from './structure';

interface RawNote {
	track: number;
	channel: number;
	pitch: number;
	velocity: number;
	onsetTick: number;
	offTick: number;
}

export function parseMidiFile(bytes: Uint8Array, title = 'Untitled'): Reference {
	const midi: MidiData = parseMidi(bytes);
	if (midi.header.format === 2) {
		throw new Error('MIDI format 2 (independent sequences) is not supported.');
	}
	const ppq = midi.header.ticksPerBeat;
	if (!ppq || ppq <= 0) {
		throw new Error('SMPTE-timecode MIDI files are not supported yet — please use a PPQ file.');
	}

	const tempoMapRaw: TempoEvent[] = [];
	const timeSigRaw: TimeSigEvent[] = [];
	const rawNotes: RawNote[] = [];

	midi.tracks.forEach((track, trackIndex) => {
		let tick = 0;
		// key: pitch|channel → stack of open notes (handles overlapping same-pitch)
		const open = new Map<string, RawNote[]>();

		const closeNote = (pitch: number, channel: number, atTick: number) => {
			const stack = open.get(`${pitch}|${channel}`);
			const note = stack?.pop();
			if (note) note.offTick = atTick;
		};

		for (const ev of track as MidiEvent[]) {
			tick += ev.deltaTime;
			switch (ev.type) {
				case 'setTempo':
					tempoMapRaw.push({ beat: tick / ppq, microsecondsPerQuarter: ev.microsecondsPerBeat });
					break;
				case 'timeSignature':
					timeSigRaw.push({ beat: tick / ppq, numerator: ev.numerator, denominator: ev.denominator });
					break;
				case 'noteOn':
					if (ev.velocity === 0) {
						// running-status noteOff convention
						closeNote(ev.noteNumber, ev.channel, tick);
					} else {
						const note: RawNote = {
							track: trackIndex,
							channel: ev.channel,
							pitch: ev.noteNumber,
							velocity: ev.velocity,
							onsetTick: tick,
							offTick: -1
						};
						const key = `${ev.noteNumber}|${ev.channel}`;
						if (!open.has(key)) open.set(key, []);
						open.get(key)!.push(note);
						rawNotes.push(note);
					}
					break;
				case 'noteOff':
					closeNote(ev.noteNumber, ev.channel, tick);
					break;
			}
		}
		// close any dangling notes at track end
		for (const stack of open.values()) {
			for (const n of stack) if (n.offTick < 0) n.offTick = tick;
		}
	});

	if (rawNotes.length === 0) throw new Error('No notes found in this MIDI file.');

	const handByTrack = inferHands(rawNotes);

	// Deterministic IDs: same-slot ordinal disambiguates identical (track,channel,tick,pitch)
	const slotCounts = new Map<string, number>();
	const notes: ReferenceNote[] = rawNotes
		.sort((a, b) => a.onsetTick - b.onsetTick || a.pitch - b.pitch || a.track - b.track)
		.map((raw) => {
			const slot = `${raw.track}:${raw.channel}:${raw.onsetTick}:${raw.pitch}`;
			const ordinal = slotCounts.get(slot) ?? 0;
			slotCounts.set(slot, ordinal + 1);
			const assignment = handByTrack.get(raw.track);
			const hand: Hand | null =
				assignment === 'split' ? (raw.pitch >= 60 ? 'R' : 'L') : (assignment ?? null);
			return {
				id: `n-${slot}:${ordinal}`,
				pitch: raw.pitch,
				onsetBeat: raw.onsetTick / ppq,
				durationBeats: Math.max(0, (raw.offTick - raw.onsetTick) / ppq),
				velocity: raw.velocity,
				hand,
				handInferred: assignment === 'split',
				finger: null,
				chordId: '', // assigned by groupChords
				voice: null
			};
		});

	const chords = groupChords(notes);
	const tempoMap = normalizeTempoMap(tempoMapRaw);
	const timeSigMap = normalizeTimeSigMap(timeSigRaw);
	const lengthBeats = Math.max(...notes.map((n) => n.onsetBeat + n.durationBeats));
	const bars = computeBars(timeSigMap, lengthBeats);

	return { title, notes, chords, tempoMap, timeSigMap, bars, lengthBeats };
}

/**
 * Hand inference (spec §7.2):
 *  - exactly two note-bearing tracks → higher average pitch = R, lower = L
 *    (content-anchored, self-correcting for swapped track order);
 *  - otherwise → middle-C split per note, flagged handInferred.
 */
function inferHands(rawNotes: RawNote[]): Map<number, Hand | 'split'> {
	const byTrack = new Map<number, number[]>();
	for (const n of rawNotes) {
		if (!byTrack.has(n.track)) byTrack.set(n.track, []);
		byTrack.get(n.track)!.push(n.pitch);
	}
	const result = new Map<number, Hand | 'split'>();
	if (byTrack.size === 2) {
		const [[trackA, pitchesA], [trackB, pitchesB]] = [...byTrack.entries()];
		const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
		const aIsRight = avg(pitchesA) >= avg(pitchesB);
		result.set(trackA, aIsRight ? 'R' : 'L');
		result.set(trackB, aIsRight ? 'L' : 'R');
	} else {
		for (const track of byTrack.keys()) result.set(track, 'split');
	}
	return result;
}
