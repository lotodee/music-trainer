<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';

	let { children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Music Trainer</title>
</svelte:head>

{@render children()}

<style>
	:global(:root) {
		color-scheme: dark;
		--bg: #0f172a;
		--panel: #1e293b;
		--text: #e2e8f0;
		--muted: #94a3b8;
		--accent: #38bdf8;
	}
	:global(body) {
		margin: 0;
		background: var(--bg);
		color: var(--text);
		font-family:
			system-ui,
			-apple-system,
			'Segoe UI',
			Roboto,
			sans-serif;
	}
</style>
