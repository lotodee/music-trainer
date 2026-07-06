<script lang="ts">
	import { onMount } from 'svelte';
	import Piano, { type TargetKey } from '$lib/components/Piano.svelte';
	import NoteHighway from '$lib/components/NoteHighway.svelte';
	import { InputBus } from '$lib/input/events';
	import { MidiInput, type MidiStatus } from '$lib/input/midi';
	import { KeyboardSim, type SimLayout } from '$lib/input/keyboardSim';
	import { enableSynth, disableSynth, synthEnabled } from '$lib/audio/synth';
	import { TimeConverter } from '$lib/engine/time';
	import { PracticeSession } from '$lib/engine/practice';
	import { parseMidiFile } from '$lib/engine/midiParse';
	import type { Reference } from '$lib/engine/types';
	import { SONGS } from '$lib/songs/library';

	const bus = new InputBus();
	const midi = new MidiInput(bus);
	const sim = new KeyboardSim(bus);

	let midiStatus = $state<MidiStatus>({ supported: true, enabled: false, inputs: [] });
	let sound = $state(false);
	let reference = $state<Reference | null>(null);
	let songTitle = $state('');
	let mode = $state<'practice' | 'listen'>('practice');
	let playing = $state(false);
	let pos = $state(0);
	let speedPct = $state(100);
	let loopFrom = $state<number | null>(null);
	let loopTo = $state<number | null>(null);
	let targets = $state<TargetKey[]>([]);
	let wrongFlash = $state(false);
	let done = $state(false);
	let uploadError = $state('');
	let progressPct = $state(0);
	let currentChordId = $state<string | null>(null);
	let kbdMap = $state<Map<number, string>>(new Map());
	let octave = $state(3);
	let layout = $state<SimLayout>('dual');

	/** True when a due note can't be reached from the current keyboard octave. */
	const outOfRange = $derived(
		midiStatus.inputs.length === 0 &&
			targets.length > 0 &&
			kbdMap.size > 0 &&
			targets.some((t) => !kbdMap.has(t.pitch))
	);

	let tc: TimeConverter | null = null;
	let session: PracticeSession | null = null;
	let posTarget = 0;
	let activeReplay = new Set<number>();
	let wrongTimer: ReturnType<typeof setTimeout> | undefined;

	const speed = $derived(speedPct / 100);
	const loopBeats = $derived.by((): [number, number] | null => {
		if (!reference || loopFrom === null || loopTo === null) return null;
		const from = reference.bars.find((b) => b.barNumber === loopFrom);
		const to = reference.bars.find((b) => b.barNumber === loopTo);
		if (!from || !to || loopTo < loopFrom) return null;
		return [from.startBeat, to.startBeat + to.lengthBeats];
	});

	function loadSong(id: string) {
		const entry = SONGS.find((s) => s.id === id);
		if (!entry) return;
		setReference(entry.load(), `${entry.title} — ${entry.composer}`);
	}

	async function onUpload(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		uploadError = '';
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			setReference(parseMidiFile(bytes, file.name.replace(/\.midi?$/i, '')), file.name);
		} catch (err) {
			uploadError = err instanceof Error ? err.message : String(err);
		}
		input.value = '';
	}

	function setReference(ref: Reference, title: string) {
		stopListen();
		reference = ref;
		songTitle = title;
		tc = new TimeConverter(ref.tempoMap);
		loopFrom = null;
		loopTo = null;
		restartPractice();
	}

	function restartPractice() {
		if (!reference) return;
		done = false;
		session = new PracticeSession(reference);
		if (loopBeats) session.seek(session.chordIndexAtBeat(loopBeats[0]));
		syncPractice(true);
	}

	function syncPractice(jump = false) {
		if (!session || !reference) return;
		const chord = session.currentChord;
		if (chord === null) {
			done = true;
			targets = [];
			currentChordId = null;
			return;
		}
		// loop wrap
		if (loopBeats && chord.onsetBeat >= loopBeats[1]) {
			session.seek(session.chordIndexAtBeat(loopBeats[0]));
			syncPractice(true);
			return;
		}
		posTarget = chord.onsetBeat;
		currentChordId = chord.id;
		if (jump) pos = posTarget;
		const noteById = new Map(reference.notes.map((n) => [n.id, n]));
		targets = chord.noteIds.map((id) => {
			const n = noteById.get(id)!;
			return { pitch: n.pitch, hand: n.hand, finger: n.finger };
		});
		progressPct = Math.round((session.chordIndex / reference.chords.length) * 100);
	}

	// --- listen mode ---
	function toggleListen() {
		if (playing) stopListen();
		else {
			if (loopBeats && (pos < loopBeats[0] || pos >= loopBeats[1])) pos = loopBeats[0];
			playing = true;
		}
	}

	function stopListen() {
		playing = false;
		flushReplay();
	}

	function flushReplay() {
		for (const p of activeReplay) bus.noteOff(p, 'replay');
		activeReplay.clear();
	}

	function setMode(m: 'practice' | 'listen') {
		mode = m;
		stopListen();
		if (m === 'practice') restartPractice();
		else targets = [];
	}

	// --- main clock ---
	onMount(() => {
		const detach = sim.attach(window);
		const unsubSim = sim.onChange(() => {
			octave = sim.octave;
			layout = sim.layout;
			kbdMap = sim.mapping();
		});
		const unsubMidi = midi.onStatus((s) => (midiStatus = s));
		void midi.enable();

		const unsubBus = bus.subscribe((e) => {
			if (e.source === 'replay' || mode !== 'practice' || !session) return;
			if (e.kind === 'noteon') {
				const r = session.noteOn(e.note);
				if (r.wrongPitch) {
					wrongFlash = true;
					clearTimeout(wrongTimer);
					wrongTimer = setTimeout(() => (wrongFlash = false), 250);
				}
				if (r.advanced) syncPractice();
			} else {
				session.noteOff(e.note);
			}
		});

		let last = performance.now();
		let raf = 0;
		const tick = (now: number) => {
			const dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			if (reference && tc) {
				if (mode === 'listen' && playing) {
					const prev = pos;
					pos = prev + (dt / tc.secondsPerBeatAt(prev)) * speed;
					// emit replay events for crossed onsets/offsets
					for (const n of reference.notes) {
						const end = n.onsetBeat + n.durationBeats;
						if (n.onsetBeat > prev && n.onsetBeat <= pos) {
							bus.noteOn(n.pitch, n.velocity / 127, 'replay');
							activeReplay.add(n.pitch);
						}
						if (end > prev && end <= pos && activeReplay.has(n.pitch)) {
							bus.noteOff(n.pitch, 'replay');
							activeReplay.delete(n.pitch);
						}
					}
					const endBeat = loopBeats ? loopBeats[1] : reference.lengthBeats;
					if (pos >= endBeat) {
						flushReplay();
						if (loopBeats) pos = loopBeats[0];
						else stopListen();
					}
					progressPct = Math.round(Math.min(100, (pos / reference.lengthBeats) * 100));
				} else if (mode === 'practice') {
					// glide the highway toward the due chord
					pos += (posTarget - pos) * Math.min(1, dt * 8);
				}
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);

		loadSong('ode-to-joy');

		return () => {
			detach();
			unsubSim();
			unsubMidi();
			unsubBus();
			cancelAnimationFrame(raf);
			clearTimeout(wrongTimer);
		};
	});

	async function toggleSound() {
		if (synthEnabled()) {
			disableSynth();
			sound = false;
		} else {
			await enableSynth(bus);
			sound = true;
		}
	}
</script>

<main>
	<header>
		<a href="/" class="back">← Free play</a>
		<h1>{songTitle || 'Pick a song'}</h1>
	</header>

	<section class="controls">
		<label class="chip">
			Song
			<select onchange={(e) => loadSong((e.target as HTMLSelectElement).value)}>
				{#each SONGS as s (s.id)}
					<option value={s.id}>{s.title} — {s.composer}</option>
				{/each}
			</select>
		</label>
		<label class="chip btn">
			Upload MIDI
			<input type="file" accept=".mid,.midi" onchange={onUpload} hidden />
		</label>
		<div class="chip modes">
			<button class:active={mode === 'practice'} onclick={() => setMode('practice')}>
				Practice
			</button>
			<button class:active={mode === 'listen'} onclick={() => setMode('listen')}>Listen</button>
		</div>
		{#if mode === 'listen'}
			<button class="chip btn" onclick={toggleListen}>{playing ? '⏸ Pause' : '▶ Play'}</button>
		{:else}
			<button class="chip btn" onclick={restartPractice}>↺ Restart</button>
		{/if}
		<label class="chip slider">
			Tempo {speedPct}%
			<input type="range" min="25" max="150" step="5" bind:value={speedPct} />
		</label>
		{#if reference}
			<label class="chip">
				Loop bars
				<input class="barnum" type="number" min="1" max={reference.bars.length} bind:value={loopFrom} placeholder="—" />
				–
				<input class="barnum" type="number" min="1" max={reference.bars.length} bind:value={loopTo} placeholder="—" />
			</label>
		{/if}
		<label class="chip">
			Keys
			<select
				value={layout}
				onchange={(e) => sim.setLayout((e.target as HTMLSelectElement).value as SimLayout)}
			>
				<option value="dual">Two rows</option>
				<option value="single">One row</option>
			</select>
			· <kbd>-</kbd>/<kbd>=</kbd> octave (C{octave})
		</label>
		<button class="chip btn" onclick={toggleSound}>{sound ? '🔊' : '🔇'}</button>
	</section>

	{#if uploadError}
		<p class="error">Couldn't read that file: {uploadError}</p>
	{/if}

	{#if reference}
		<div class="stage" class:wrong={wrongFlash}>
			<NoteHighway
				{reference}
				position={pos}
				currentChordId={mode === 'practice' ? currentChordId : null}
				height={340}
			/>
			<Piano {bus} {targets} {kbdMap} height={165} />
		</div>
		<section class="foot">
			<div class="progress"><div class="fill" style:width="{progressPct}%"></div></div>
			{#if done}
				<p class="done">🎉 Section complete! <button class="chip btn" onclick={restartPractice}>Play again</button></p>
			{:else if outOfRange}
				<p class="warn">
					A target key is outside your keyboard's current range — press <kbd>-</kbd> or
					<kbd>=</kbd> to shift octave (now C{octave}).
				</p>
			{:else if mode === 'practice'}
				<p class="hint">
					Play the highlighted keys — the app waits for you. Wrong notes are fine, they just flash.
				</p>
			{/if}
			{#if !midiStatus.supported}
				<p class="hint">No Web MIDI in this browser — computer keyboard and clicks still work.</p>
			{/if}
		</section>
	{/if}
</main>

<style>
	main {
		max-width: 1100px;
		margin: 0 auto;
		padding: 1.5rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	header {
		display: flex;
		align-items: baseline;
		gap: 1rem;
	}
	h1 {
		margin: 0;
		font-size: 1.25rem;
	}
	.back {
		color: var(--muted);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.back:hover {
		color: var(--accent);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}
	.chip {
		background: var(--panel);
		border: 1px solid #334155;
		border-radius: 999px;
		padding: 0.35rem 0.9rem;
		font-size: 0.85rem;
		color: var(--muted);
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.btn {
		cursor: pointer;
		color: var(--text);
	}
	.btn:hover {
		border-color: var(--accent);
	}
	.modes {
		padding: 0.15rem;
		gap: 0;
	}
	.modes button {
		background: none;
		border: none;
		color: var(--muted);
		padding: 0.25rem 0.8rem;
		border-radius: 999px;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.modes button.active {
		background: var(--accent);
		color: #0f172a;
		font-weight: 600;
	}
	select,
	input[type='range'] {
		accent-color: var(--accent);
		background: transparent;
		color: var(--text);
		border: none;
		font-size: 0.85rem;
	}
	select {
		background: var(--panel);
	}
	.barnum {
		width: 3rem;
		background: transparent;
		border: 1px solid #334155;
		border-radius: 4px;
		color: var(--text);
		padding: 0.1rem 0.3rem;
	}
	.stage {
		border-radius: 8px;
		transition: box-shadow 0.15s;
	}
	.stage.wrong {
		box-shadow: 0 0 0 2px #ef4444aa;
	}
	.progress {
		height: 6px;
		background: var(--panel);
		border-radius: 3px;
		overflow: hidden;
	}
	.fill {
		height: 100%;
		background: var(--accent);
		transition: width 0.2s;
	}
	.hint,
	.done,
	.warn {
		color: var(--muted);
		font-size: 0.9rem;
		margin: 0.5rem 0 0;
	}
	.warn {
		color: #fbbf24;
	}
	kbd {
		background: #334155;
		border-radius: 4px;
		padding: 0 0.3em;
		font-size: 0.9em;
	}
	.done {
		color: #4ade80;
	}
	.error {
		color: #f87171;
		margin: 0;
	}
	.foot {
		display: flex;
		flex-direction: column;
	}
</style>
