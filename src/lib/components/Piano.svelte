<script lang="ts">
	/**
	 * Canvas piano keyboard. Renders 88 keys, highlights pressed notes,
	 * and emits note on/off to the InputBus when keys are clicked/touched.
	 * Hot-path rendering happens outside Svelte reactivity: input events
	 * mutate a Set and schedule a redraw via requestAnimationFrame.
	 */
	import { onMount } from 'svelte';
	import type { InputBus } from '$lib/input/events';
	import type { Hand } from '$lib/engine/types';
	import { computeLayout, hitTest } from '$lib/render/pianoGeometry';
	import { noteName } from '$lib/notes';

	export interface TargetKey {
		pitch: number;
		hand: Hand | null;
		finger: number | null;
	}

	let {
		bus,
		height = 140,
		targets = [],
		kbdMap = new Map<number, string>(),
		showNames = true
	}: {
		bus: InputBus;
		height?: number;
		targets?: TargetKey[];
		kbdMap?: Map<number, string>;
		showNames?: boolean;
	} = $props();

	const HAND_COLORS: Record<string, string> = { R: '#38bdf8', L: '#a78bfa', none: '#94a3b8' };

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
		// target keys: where to put your fingers (hand-colored)
		const blackHpx = H * 0.62;
		for (const t of targets) {
			const k = layout.find((key) => key.note === t.pitch);
			if (!k) continue;
			const x = k.x * W;
			const w = k.w * W;
			const keyH = k.black ? blackHpx : H;
			const color = HAND_COLORS[t.hand ?? 'none'];
			const hit = pressed.has(t.pitch);
			ctx.fillStyle = hit ? '#4ade8055' : color + '44';
			ctx.fillRect(x, 0, w, keyH);
			ctx.strokeStyle = hit ? '#4ade80' : color;
			ctx.lineWidth = 2;
			ctx.strokeRect(x + 1, 1, w - 2, keyH - 2);
			// finger number badge (only when hand-authored — spec §7.3)
			if (t.finger != null) {
				const fy = k.black ? keyH - 26 : keyH - 46;
				ctx.fillStyle = color;
				ctx.beginPath();
				ctx.arc(x + w / 2, fy, 8, 0, Math.PI * 2);
				ctx.fill();
				ctx.fillStyle = '#0f172a';
				ctx.font = 'bold 11px system-ui';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				ctx.fillText(String(t.finger), x + w / 2, fy);
			}
		}
		// note names + computer-key labels
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (const k of layout) {
			const cx = (k.x + k.w / 2) * W;
			const keyH = k.black ? blackHpx : H;
			const kbd = kbdMap.get(k.note);
			if (!k.black) {
				if (showNames) {
					const isC = k.note % 12 === 0;
					ctx.fillStyle = isC ? '#f59e0b' : '#94a3b8';
					ctx.font = `${isC ? 'bold ' : ''}9px system-ui`;
					ctx.fillText(noteName(k.note), cx, H - 8);
				}
				if (kbd) {
					ctx.fillStyle = '#0284c7';
					const bw = Math.min(k.w * W - 4, 15);
					roundBadge(ctx, cx - bw / 2, H - 30, bw, 13);
					ctx.fillStyle = '#f8fafc';
					ctx.font = 'bold 9px system-ui';
					ctx.fillText(kbd, cx, H - 23.5);
				}
			} else if (kbd) {
				ctx.fillStyle = '#e2e8f0';
				ctx.font = 'bold 8px system-ui';
				ctx.fillText(kbd, cx, keyH - 9);
			}
		}
		// middle C marker
		const c4 = layout.find((k) => k.note === 60);
		if (c4) {
			ctx.fillStyle = '#f59e0b';
			ctx.beginPath();
			ctx.arc((c4.x + c4.w / 2) * W, H - 42, 3, 0, Math.PI * 2);
			ctx.fill();
		}
	}

	function roundBadge(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
		const r = 3;
		ctx.beginPath();
		ctx.moveTo(x + r, y);
		ctx.arcTo(x + w, y, x + w, y + h, r);
		ctx.arcTo(x + w, y + h, x, y + h, r);
		ctx.arcTo(x, y + h, x, y, r);
		ctx.arcTo(x, y, x + w, y, r);
		ctx.closePath();
		ctx.fill();
	}

	// redraw when targets or key mapping change
	$effect(() => {
		void targets;
		void kbdMap;
		scheduleDraw();
	});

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
