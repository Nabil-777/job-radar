<script lang="ts">
	import { cn } from '#lib/utils.js';
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	/**
	 * Material 3 common buttons.
	 * 'default' = filled, 'outline' = outlined, 'ghost' = text (kept for compatibility).
	 */
	export type ButtonVariant = 'default' | 'filled' | 'tonal' | 'outline' | 'ghost' | 'text';
	export type ButtonSize = 'sm' | 'default' | 'lg';

	interface Props extends HTMLButtonAttributes {
		variant?: ButtonVariant;
		size?: ButtonSize;
		class?: string;
		children?: Snippet;
	}

	let {
		variant = 'default',
		size = 'default',
		class: className = '',
		children,
		type = 'button',
		disabled = false,
		...restProps
	}: Props = $props();

	const filled = 'bg-primary text-on-primary hover:elevation-1';
	const tonal = 'bg-secondary-container text-on-secondary-container';
	const outlined = 'bg-transparent text-primary border border-outline';
	const text = 'bg-transparent text-primary';

	const variantStyles: Record<ButtonVariant, string> = {
		default: filled,
		filled,
		tonal,
		outline: outlined,
		ghost: text,
		text
	};

	// M3 buttons are 40dp tall; sm stays touch-friendly with a 32px visual height
	const sizeStyles: Record<ButtonSize, string> = {
		sm: 'h-8 px-3 text-xs gap-1.5',
		default: 'h-10 px-5 text-sm gap-2',
		lg: 'h-12 px-6 text-base gap-2.5'
	};
</script>

<button
	{type}
	{disabled}
	class={cn(
		'state-layer inline-flex items-center justify-center whitespace-nowrap rounded-full font-sans font-medium tracking-[0.01em] transition-[background-color,box-shadow] duration-200 ease-[cubic-bezier(0.2,0,0,1)] disabled:pointer-events-none disabled:opacity-38 select-none cursor-pointer',
		variantStyles[variant],
		sizeStyles[size],
		className
	)}
	{...restProps}
>
	{#if children}
		{@render children()}
	{/if}
</button>
