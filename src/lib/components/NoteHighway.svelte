<script lang="ts">
	/**
	 * Falling-notes highway. Notes descend and reach the bottom edge exactly
	 * when they are due; horizontal placement mirrors the piano keys below.
	 * Pure canvas; parent drives `position` (in beats) every frame.
	 */
	import { onMount } from 'svelte';
	import type { Reference } from '$lib/engine/types';
	import { computeLayout } from '$lib/render/pianoGeometry';

	let {
		reference,
		position = 0,
		lookaheadBeats = 4,
		currentChordId = null,
		height = 320
	}: {
		reference: Reference;
		position?: number;
		lookaheadBeats?: number;
		currentChordId?: string | null;
		height?: number;
	} = $props();

	let canvas: HTMLCanvasElement;
	let wrapper: HTMLDivElement;
	const layout = computeLayout();
	const keyByNote = new Map(layout.map((k) => [k.note, k]));

	const HAND_FILL: Record<string, string> = { R: '#0ea5e9', L: '#8b5cf6', none: '#64748b' };
	const HAND_EDGE: Record<string, string> = { R: '#7dd3fc', L: '#c4b5fd', none: '#94a3b8' };

	let raf = 0;
	function scheduleDraw() {
		if (!raf) raf = requestAnimationFrame(draw);
	}

	function draw() {
		raf = 0;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const dpr = window.devicePixelRatio || 1;
		const W = canvas.clientWidth;
		const H = canvas.clientHeight;
		if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
			canvas.width = W * dpr;
			canvas.height = H * dpr;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, W, H);

		const beatToY = (beat: number) => H - ((beat - position) / lookaheadBeats) * H;

		// bar lines + numbers
		ctx.font = '10px system-ui';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'top';
		for (const bar of reference.bars) {
			if (bar.startBeat < position - 1 || bar.startBeat > position + lookaheadBeats) continue;
			const y = beatToY(bar.startBeat);
			ctx.strokeStyle = '#33415577';
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(0, y);
			ctx.lineTo(W, y);
			ctx.stroke();
			ctx.fillStyle = '#64748b';
			ctx.fillText(String(bar.barNumber), 4, y + 3);
		}

		// notes
		for (const n of reference.notes) {
			const endBeat = n.onsetBeat + n.durationBeats;
			if (endBeat < position - 0.5 || n.onsetBeat > position + lookaheadBeats) continue;
			const key = keyByNote.get(n.pitch);
			if (!key) continue;
			const x = key.x * W + 1;
			const w = key.w * W - 2;
			const yBottom = beatToY(n.onsetBeat);
			const yTop = beatToY(endBeat);
			const h = Math.max(6, yBottom - yTop);
			const hand = n.hand ?? 'none';
			const isCurrent = currentChordId !== null && n.chordId === currentChordId;
			ctx.fillStyle = isCurrent ? '#f59e0b' : HAND_FILL[hand];
			ctx.strokeStyle = isCurrent ? '#fbbf24' : HAND_EDGE[hand];
			ctx.lineWidth = isCurrent ? 2 : 1;
			roundRect(ctx, x, yTop, w, h, 3);
			ctx.fill();
			ctx.stroke();
		}

		// strike line at the bottom
		ctx.strokeStyle = '#f8fafc55';
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(0, H - 1);
		ctx.lineTo(W, H - 1);
		ctx.stroke();
	}

	function roundRect(
		ctx: CanvasRenderingContext2D,
		x: number,
		y: number,
		w: number,
		h: number,
		r: number
	) {
		const rr = Math.min(r, w / 2, h / 2);
		ctx.beginPath();
		ctx.moveTo(x + rr, y);
		ctx.arcTo(x + w, y, x + w, y + h, rr);
		ctx.arcTo(x + w, y + h, x, y + h, rr);
		ctx.arcTo(x, y + h, x, y, rr);
		ctx.arcTo(x, y, x + w, y, rr);
		ctx.closePath();
	}

	$effect(() => {
		void position;
		void currentChordId;
		void reference;
		scheduleDraw();
	});

	onMount(() => {
		const ro = new ResizeObserver(scheduleDraw);
		ro.observe(wrapper);
		scheduleDraw();
		return () => {
			ro.disconnect();
			if (raf) cancelAnimationFrame(raf);
		};
	});
</script>

<div class="highway" bind:this={wrapper} style:height="{height}px">
	<canvas bind:this={canvas}></canvas>
</div>

<style>
	.highway {
		width: 100%;
		background: linear-gradient(180deg, #0b1220 0%, #111a2e 100%);
		border-radius: 6px 6px 0 0;
		overflow: hidden;
	}
	canvas {
		width: 100%;
		height: 100%;
		display: block;
	}
</style>
