<script lang="ts">
	import { onMount } from 'svelte';
	import { Sun, Moon, SunMoon } from 'lucide-svelte';

	type ThemeMode = 'system' | 'light' | 'dark';
	const ORDER: ThemeMode[] = ['system', 'light', 'dark'];
	const LABELS: Record<ThemeMode, string> = {
		system: 'Theme: system',
		light: 'Theme: light',
		dark: 'Theme: dark'
	};

	let mode = $state<ThemeMode>('system');

	onMount(() => {
		try {
			const saved = localStorage.getItem('jr-theme');
			if (saved === 'light' || saved === 'dark') mode = saved;
		} catch {
			/* storage unavailable: stay on system */
		}
	});

	function apply(next: ThemeMode) {
		mode = next;
		const root = document.documentElement;
		root.classList.remove('light', 'dark');
		if (next !== 'system') root.classList.add(next);
		try {
			if (next === 'system') localStorage.removeItem('jr-theme');
			else localStorage.setItem('jr-theme', next);
		} catch {
			/* ignore */
		}
	}

	function cycle() {
		apply(ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length] ?? 'system');
	}
</script>

<button
	type="button"
	onclick={cycle}
	class="state-layer h-10 w-10 shrink-0 rounded-full inline-flex items-center justify-center text-on-surface-variant cursor-pointer"
	aria-label={`${LABELS[mode]}. Click to change`}
	title={LABELS[mode]}
>
	{#if mode === 'light'}
		<Sun class="h-5 w-5" />
	{:else if mode === 'dark'}
		<Moon class="h-5 w-5" />
	{:else}
		<SunMoon class="h-5 w-5" />
	{/if}
</button>
