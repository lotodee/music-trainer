/**
 * Web MIDI input source.
 *
 * Primary input path: a USB MIDI keyboard gives sample-accurate note
 * on/off with velocity. Not supported in Safari (never has been) —
 * callers must handle `supported: false` gracefully.
 */
import { WebMidi, type NoteMessageEvent } from 'webmidi';
import type { InputBus } from './events';

export interface MidiStatus {
	supported: boolean;
	enabled: boolean;
	/** Names of currently connected MIDI input devices. */
	inputs: string[];
	error?: string;
}

type StatusListener = (s: MidiStatus) => void;

export class MidiInput {
	#bus: InputBus;
	#status: MidiStatus = { supported: false, enabled: false, inputs: [] };
	#statusListeners = new Set<StatusListener>();

	constructor(bus: InputBus) {
		this.#bus = bus;
	}

	get status(): MidiStatus {
		return this.#status;
	}

	onStatus(fn: StatusListener): () => void {
		this.#statusListeners.add(fn);
		fn(this.#status);
		return () => this.#statusListeners.delete(fn);
	}

	#setStatus(patch: Partial<MidiStatus>): void {
		this.#status = { ...this.#status, ...patch };
		for (const fn of this.#statusListeners) fn(this.#status);
	}

	/** Request MIDI access and start listening on all connected inputs. */
	async enable(): Promise<void> {
		if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
			this.#setStatus({ supported: false, error: 'Web MIDI is not supported in this browser.' });
			return;
		}
		this.#setStatus({ supported: true });
		try {
			await WebMidi.enable();
		} catch (err) {
			this.#setStatus({ enabled: false, error: err instanceof Error ? err.message : String(err) });
			return;
		}
		this.#setStatus({ enabled: true, error: undefined });
		this.#attachAll();
		WebMidi.addListener('connected', () => this.#attachAll());
		WebMidi.addListener('disconnected', () => this.#refreshInputs());
	}

	#attachAll(): void {
		for (const input of WebMidi.inputs) {
			// Idempotent: remove ours first so re-attach never doubles up.
			input.removeListener('noteon');
			input.removeListener('noteoff');
			input.addListener('noteon', (e: NoteMessageEvent) => {
				this.#bus.noteOn(e.note.number, e.note.attack, 'midi', e.timestamp);
			});
			input.addListener('noteoff', (e: NoteMessageEvent) => {
				this.#bus.noteOff(e.note.number, 'midi', e.timestamp);
			});
		}
		this.#refreshInputs();
	}

	#refreshInputs(): void {
		this.#setStatus({ inputs: WebMidi.inputs.map((i) => i.name) });
	}
}
