<script lang="ts">
	import { onMount } from 'svelte';
	import Piano from '$lib/components/Piano.svelte';
	import { InputBus, type NoteInputEvent } from '$lib/input/events';
	import { MidiInput, type MidiStatus } from '$lib/input/midi';
	import { KeyboardSim, type SimLayout } from '$lib/input/keyboardSim';
	import { enableSynth, disableSynth, synthEnabled } from '$lib/audio/synth';
	import { noteName } from '$lib/notes';

	const bus = new InputBus();
	const midi = new MidiInput(bus);
	const sim = new KeyboardSim(bus);

	let midiStatus = $state<MidiStatus>({ supported: true, enabled: false, inputs: [] });
	let octave = $state(3);
	let layout = $state<SimLayout>('dual');
	let kbdMap = $state<Map<number, string>>(new Map());
	let sound = $state(false);
	let recent = $state<string[]>([]);

	async function toggleSound() {
		if (synthEnabled()) {
			disableSynth();
			sound = false;
		} else {
			await enableSynth(bus);
			sound = true;
		}
	}

	onMount(() => {
		const detach = sim.attach(window);
		const unsubOct = sim.onChange(() => {
			octave = sim.octave;
			layout = sim.layout;
			kbdMap = sim.mapping();
		});
		const unsubMidi = midi.onStatus((s) => (midiStatus = s));
		void midi.enable();
		const unsubLog = bus.subscribe((e: NoteInputEvent) => {
			if (e.kind !== 'noteon') return;
			recent = [noteName(e.note), ...recent].slice(0, 12);
		});
		return () => {
			detach();
			unsubOct();
			unsubMidi();
			unsubLog();
		};
	});
</script>

<main>
	<header>
		<h1>Music Trainer</h1>
		<p class="tag">Play-along practice for keyboard &amp; guitar</p>
		<a class="cta" href="/play">Practice a song →</a>
	</header>

	<section class="status">
		<div class="chip" class:ok={midiStatus.enabled && midiStatus.inputs.length > 0}>
			{#if !midiStatus.supported}
				MIDI: not supported in this browser — use Chrome, Edge or Firefox
			{:else if midiStatus.error}
				MIDI: {midiStatus.error}
			{:else if midiStatus.inputs.length > 0}
				MIDI: {midiStatus.inputs.join(', ')}
			{:else}
				MIDI: no device — plug one in, or play with your computer keyboard
			{/if}
		</div>
		<label class="chip">
			Layout
			<select
				value={layout}
				onchange={(e) => sim.setLayout((e.target as HTMLSelectElement).value as SimLayout)}
			>
				<option value="dual">Two rows (2+ octaves)</option>
				<option value="single">One row (1.5 octaves)</option>
			</select>
		</label>
		<div class="chip">
			{#if layout === 'dual'}
				<kbd>Z</kbd>-row lower · <kbd>Q</kbd>-row upper · <kbd>-</kbd>/<kbd>=</kbd> octave (C{octave})
			{:else}
				<kbd>A</kbd>–<kbd>'</kbd> play · <kbd>-</kbd>/<kbd>=</kbd> octave (C{octave})
			{/if}
		</div>
		<button class="chip btn" onclick={toggleSound}>
			{sound ? '🔊 Sound on' : '🔇 Sound off'}
		</button>
	</section>

	<Piano {bus} {kbdMap} height={165} />

	<section class="log">
		{#if recent.length === 0}
			<span class="muted">Play something — press keys, click the piano, or use a MIDI device.</span>
		{:else}
			{#each recent as n, i (i)}
				<span class="note" style:opacity={1 - i * 0.07}>{n}</span>
			{/each}
		{/if}
	</section>
</main>

<style>
	main {
		max-width: 1100px;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	header h1 {
		margin: 0;
		font-size: 1.6rem;
		letter-spacing: -0.02em;
	}
	.tag {
		margin: 0.25rem 0 0;
		color: var(--muted);
	}
	.cta {
		display: inline-block;
		margin-top: 0.6rem;
		color: var(--accent);
		text-decoration: none;
		font-weight: 600;
	}
	.cta:hover {
		text-decoration: underline;
	}
	.status {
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
	}
	.chip.ok {
		color: #4ade80;
		border-color: #14532d;
	}
	.btn {
		cursor: pointer;
		color: var(--text);
	}
	.btn:hover {
		border-color: var(--accent);
	}
	kbd {
		background: #334155;
		border-radius: 4px;
		padding: 0 0.3em;
		font-size: 0.9em;
	}
	select {
		background: var(--panel);
		color: var(--text);
		border: none;
		font-size: 0.85rem;
	}
	.log {
		min-height: 2rem;
		display: flex;
		gap: 0.6rem;
		flex-wrap: wrap;
		font-variant-numeric: tabular-nums;
	}
	.note {
		background: var(--panel);
		border-radius: 6px;
		padding: 0.2rem 0.6rem;
		color: var(--accent);
		font-weight: 600;
	}
	.muted {
		color: var(--muted);
	}
</style>
