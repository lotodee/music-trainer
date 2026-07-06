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
	import { scorePerformance, type PerformedNote, type ScoreResult } from '$lib/engine/scoring';
	import type { Reference } from '$lib/engine/types';
	import { SONGS } from '$lib/songs/library';
	import { noteName } from '$lib/notes';
	import { transcribeAudioFile, type TranscribeProgress } from '$lib/audio/transcribe';

	const bus = new InputBus();
	const midi = new MidiInput(bus);
	const sim = new KeyboardSim(bus);

	let midiStatus = $state<MidiStatus>({ supported: true, enabled: false, inputs: [] });
	let sound = $state(false);
	let reference = $state<Reference | null>(null);
	let songTitle = $state('');
	let mode = $state<'practice' | 'listen' | 'scored'>('practice');
	let testState = $state<'idle' | 'running' | 'results'>('idle');
	let scoreResult = $state<ScoreResult | null>(null);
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
	let performed: PerformedNote[] = [];
	let testStartBeat = 0;
	/** Set inside the clock loop for sub-frame beat precision on input events. */
	let preciseBeat: () => number = () => pos;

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

	// --- experimental audio upload ---
	let audioFile = $state<File | null>(null);
	let audioBpm = $state(100);
	let transcribing = $state<TranscribeProgress | null>(null);

	function onAudioPick(e: Event) {
		const input = e.target as HTMLInputElement;
		audioFile = input.files?.[0] ?? null;
		uploadError = '';
		input.value = '';
	}

	async function runTranscription() {
		if (!audioFile) return;
		uploadError = '';
		try {
			const ref = await transcribeAudioFile(audioFile, audioBpm, (p) => (transcribing = p));
			setReference(ref, ref.title);
			audioFile = null;
		} catch (err) {
			uploadError = err instanceof Error ? err.message : String(err);
		} finally {
			transcribing = null;
		}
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

	function setMode(m: 'practice' | 'listen' | 'scored') {
		mode = m;
		stopListen();
		testState = 'idle';
		scoreResult = null;
		if (m === 'practice') restartPractice();
		else targets = [];
	}

	// --- scored (test) mode ---
	function startTest() {
		if (!reference) return;
		performed = [];
		scoreResult = null;
		testStartBeat = loopBeats ? loopBeats[0] : 0;
		pos = testStartBeat - 2; // two-beat lead-in
		done = false;
		testState = 'running';
	}

	function finishTest() {
		if (!reference) return;
		testState = 'results';
		const [from, to] = loopBeats ?? [0, reference.lengthBeats];
		// score only the chords inside the tested range
		const windowed: Reference = {
			...reference,
			chords: reference.chords.filter((c) => c.onsetBeat >= from && c.onsetBeat < to + 1e-9)
		};
		scoreResult = scorePerformance(windowed, performed);
	}

	function cancelTest() {
		testState = 'idle';
		scoreResult = null;
	}

	const feedbackLines = $derived.by((): string[] => {
		if (!scoreResult || !reference) return [];
		const bars = reference.bars;
		const lines: string[] = [];
		const barOf = (beat: number) => {
			let n = 1;
			for (const b of bars) if (b.startBeat <= beat) n = b.barNumber;
			return n;
		};
		for (const c of scoreResult.chords) {
			const parts: string[] = [];
			if (c.timingGrade === 'miss') parts.push('missed');
			else if (c.timingGrade !== 'perfect' && c.deltaBeats !== null) {
				parts.push(`${c.deltaBeats > 0 ? 'late' : 'early'} (${c.timingGrade})`);
			}
			const missing = c.noteResults.filter((n) => n.status === 'missing').map((n) => n.pitch);
			const octave = c.noteResults.filter((n) => n.status === 'octave').map((n) => n.pitch);
			if (missing.length && c.timingGrade !== 'miss')
				parts.push(`missing ${missing.map(noteName).join(', ')}`);
			if (octave.length) parts.push(`${octave.map(noteName).join(', ')} in the wrong octave`);
			if (parts.length) lines.push(`Bar ${barOf(c.onsetBeat)}: ${parts.join(' · ')}`);
		}
		for (const x of scoreResult.extras) {
			const what =
				x.hint === 'adjacent'
					? `extra ${noteName(x.pitch)} — did you mean ${noteName(x.intended!)}?`
					: x.hint === 'octave-duplicate'
						? `extra ${noteName(x.pitch)} (right note name, wrong octave)`
						: `extra ${noteName(x.pitch)}`;
			lines.push(`Bar ${barOf(x.beat)}: ${what}`);
		}
		return lines;
	});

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
			if (e.source === 'replay') return;
			if (mode === 'scored') {
				if (testState === 'running' && e.kind === 'noteon') {
					const beat = preciseBeat();
					if (beat >= testStartBeat - 0.35) performed.push({ pitch: e.note, beat });
				}
				return;
			}
			if (mode !== 'practice' || !session) return;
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
		preciseBeat = () => {
			if (!tc) return pos;
			const extra = (performance.now() - last) / 1000;
			return pos + (extra / tc.secondsPerBeatAt(Math.max(0, pos))) * speed;
		};
		const tick = (now: number) => {
			const dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			if (reference && tc) {
				if (mode === 'scored' && testState === 'running') {
					pos += (dt / tc.secondsPerBeatAt(Math.max(0, pos))) * speed;
					const endBeat = loopBeats ? loopBeats[1] : reference.lengthBeats;
					progressPct = Math.round(
						Math.max(0, Math.min(100, ((pos - testStartBeat) / (endBeat - testStartBeat)) * 100))
					);
					// let the trailing tolerance window close before grading
					if (pos >= endBeat + 0.35) finishTest();
				} else if (mode === 'listen' && playing) {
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
		<label class="chip btn">
			Upload audio <span class="exp">experimental</span>
			<input type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg" onchange={onAudioPick} hidden />
		</label>
		<div class="chip modes">
			<button class:active={mode === 'practice'} onclick={() => setMode('practice')}>
				Practice
			</button>
			<button class:active={mode === 'listen'} onclick={() => setMode('listen')}>Listen</button>
			<button class:active={mode === 'scored'} onclick={() => setMode('scored')}>Test</button>
		</div>
		{#if mode === 'listen'}
			<button class="chip btn" onclick={toggleListen}>{playing ? '⏸ Pause' : '▶ Play'}</button>
		{:else if mode === 'scored'}
			{#if testState === 'running'}
				<button class="chip btn" onclick={cancelTest}>■ Stop</button>
			{:else}
				<button class="chip btn go" onclick={startTest}>▶ Start test</button>
			{/if}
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

	{#if audioFile}
		<section class="transcribe">
			{#if transcribing}
				<p>
					{#if transcribing.stage === 'decoding'}Decoding audio…
					{:else if transcribing.stage === 'loading-model'}Loading model…
					{:else if transcribing.stage === 'transcribing'}Listening for notes… {Math.round(transcribing.percent * 100)}%
					{:else}Building the lesson…{/if}
				</p>
				<div class="progress"><div class="fill" style:width="{Math.round(transcribing.percent * 100)}%"></div></div>
			{:else}
				<p>
					<strong>{audioFile.name}</strong> — the app will <em>listen</em> to this recording and
					estimate the notes. Results are approximate: best with clean solo piano or a single
					melody; full mixes (vocals/drums) get messy.
				</p>
				<div class="row">
					<label>
						Assumed tempo
						<input class="barnum" type="number" min="40" max="200" bind:value={audioBpm} /> BPM
					</label>
					<button class="chip btn go" onclick={runTranscription}>Transcribe</button>
					<button class="chip btn" onclick={() => (audioFile = null)}>Cancel</button>
				</div>
			{/if}
		</section>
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
		{#if mode === 'scored' && testState === 'results' && scoreResult}
			<section class="results">
				<div class="score-big">{Math.round(scoreResult.total)}<span>/100</span></div>
				<div class="grades">
					<span class="g perfect">{scoreResult.gradeCounts.perfect} perfect</span>
					<span class="g good">{scoreResult.gradeCounts.good} good</span>
					<span class="g okay">{scoreResult.gradeCounts.okay} okay</span>
					<span class="g miss">{scoreResult.gradeCounts.miss} missed</span>
					{#if scoreResult.extras.length}
						<span class="g extra">{scoreResult.extras.length} extra</span>
					{/if}
				</div>
				{#if feedbackLines.length}
					<ul class="feedback">
						{#each feedbackLines.slice(0, 8) as line, i (i)}
							<li>{line}</li>
						{/each}
						{#if feedbackLines.length > 8}
							<li class="muted">…and {feedbackLines.length - 8} more</li>
						{/if}
					</ul>
				{:else}
					<p class="done">Flawless — nothing to fix. 🎉</p>
				{/if}
				<button class="chip btn" onclick={startTest}>↺ Try again</button>
			</section>
		{/if}

		<section class="foot">
			<div class="progress"><div class="fill" style:width="{progressPct}%"></div></div>
			{#if mode === 'scored' && testState === 'running'}
				<p class="hint">Play along — grading at the end. Notes before the strike line don't count yet.</p>
			{:else if mode === 'scored' && testState === 'idle'}
				<p class="hint">
					Test mode: the song runs at {speedPct}% tempo and you play along — accuracy and timing
					are graded, with partial credit for chords.
				</p>
			{:else if done}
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
	.go {
		border-color: var(--accent);
		color: var(--accent);
		font-weight: 600;
	}
	.exp {
		background: #f472b622;
		color: #f472b6;
		border-radius: 999px;
		padding: 0.05rem 0.5rem;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.transcribe {
		background: var(--panel);
		border: 1px solid #f472b644;
		border-radius: 8px;
		padding: 0.9rem 1.1rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		font-size: 0.9rem;
		color: var(--muted);
	}
	.transcribe strong,
	.transcribe em {
		color: var(--text);
	}
	.transcribe .row {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.results {
		background: var(--panel);
		border: 1px solid #334155;
		border-radius: 8px;
		padding: 1rem 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.score-big {
		font-size: 2.4rem;
		font-weight: 700;
		color: var(--accent);
	}
	.score-big span {
		font-size: 1rem;
		color: var(--muted);
		font-weight: 400;
	}
	.grades {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
		font-size: 0.85rem;
	}
	.g.perfect { color: #4ade80; }
	.g.good { color: #a3e635; }
	.g.okay { color: #fbbf24; }
	.g.miss { color: #f87171; }
	.g.extra { color: #f472b6; }
	.feedback {
		margin: 0;
		padding-left: 1.1rem;
		color: var(--text);
		font-size: 0.88rem;
		line-height: 1.5;
	}
	.feedback .muted { color: var(--muted); }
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
