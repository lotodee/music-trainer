<script lang="ts">
	/**
	 * Canvas piano keyboard. Renders 88 keys, highlights pressed notes,
	 * and emits note on/off to the InputBus when keys are clicked/touched.
	 * Hot-path rendering happens outside Svelte reactivity: input events
	 * mutate a Set and schedule a redraw via requestAnimationFrame.
	 */
	import { onMount } from 'svelte';
	import type { InputBus } from '$lib/input/events';
	import { computeLayout, hitTest, isBlack } from '$lib/render/pianoGeometry';

	let { bus, height = 140 }: { bus: InputBus; height?: number } = $props();

	let canvas: HTMLCanvasElement;
	let wrapper: HTMLDivElement;

	const layout = computeLayout();
	const pressed = new Set<number>();
	let raf = 0;

	function scheduleDraw() {
		if (!raf) raf = requestAnimationFrame(draw);
	}

	function draw() {
		raf = 0;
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

		// white keys
		for (const k of layout) {
			if (k.black) continue;
			const x = k.x * W;
			const w = k.w * W;
			ctx.fillStyle = pressed.has(k.note) ? '#7dd3fc' : '#f8fafc';
			ctx.fillRect(x, 0, w, H);
			ctx.strokeStyle = '#94a3b8';
			ctx.lineWidth = 1;
			ctx.strokeRect(x + 0.5, 0.5, w - 1, H - 1);
		}
		// black keys on top
		const blackH = H * 0.62;
		for (const k of layout) {
			if (!k.black) continue;
			const x = k.x * W;
			const w = k.w * W;
			ctx.fillStyle = pressed.has(k.note) ? '#0ea5e9' : '#1e293b';
			ctx.fillRect(x, 0, w, blackH);
		}
		// middle C marker
		const c4 = layout.find((k) => k.note === 60);
		if (c4) {
			ctx.fillStyle = '#f59e0b';
			ctx.beginPath();
			ctx.arc((c4.x + c4.w / 2) * W, H - 12, 3.5, 0, Math.PI * 2);
			ctx.fill();
		}
	}

	// --- pointer input: click/touch keys to play ---
	let pointerNote: number | null = null;

	function noteAt(e: PointerEvent): number | null {
		const r = canvas.getBoundingClientRect();
		return hitTest(layout, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
	}

	function pointerDown(e: PointerEvent) {
		canvas.setPointerCapture(e.pointerId);
		const n = noteAt(e);
		if (n !== null) {
			pointerNote = n;
			bus.noteOn(n, 0.8, 'onscreen');
		}
	}

	function pointerMove(e: PointerEvent) {
		if (pointerNote === null) return;
		const n = noteAt(e);
		if (n !== null && n !== pointerNote) {
			bus.noteOff(pointerNote, 'onscreen');
			pointerNote = n;
			bus.noteOn(n, 0.8, 'onscreen');
		}
	}

	function pointerUp() {
		if (pointerNote !== null) {
			bus.noteOff(pointerNote, 'onscreen');
			pointerNote = null;
		}
	}

	onMount(() => {
		const unsub = bus.subscribe((e) => {
			if (e.kind === 'noteon') pressed.add(e.note);
			else pressed.delete(e.note);
			scheduleDraw();
		});
		const ro = new ResizeObserver(scheduleDraw);
		ro.observe(wrapper);
		scheduleDraw();
		return () => {
			unsub();
			ro.disconnect();
			if (raf) cancelAnimationFrame(raf);
		};
	});
</script>

<div class="piano" bind:this={wrapper} style:height="{height}px">
	<canvas
		bind:this={canvas}
		onpointerdown={pointerDown}
		onpointermove={pointerMove}
		onpointerup={pointerUp}
		onpointercancel={pointerUp}
	></canvas>
</div>

<style>
	.piano {
		width: 100%;
		border-radius: 6px;
		overflow: hidden;
		box-shadow: 0 2px 12px rgb(0 0 0 / 0.35);
	}
	canvas {
		width: 100%;
		height: 100%;
		display: block;
		touch-action: none;
		cursor: pointer;
	}
</style>
