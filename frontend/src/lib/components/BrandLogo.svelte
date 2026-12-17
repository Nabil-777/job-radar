<script lang="ts">
	interface Props {
		variant?: 'mark' | 'lockup';
		size?: number;
		showVersion?: boolean;
	}

	let { variant = 'lockup', size = 34, showVersion = true }: Props = $props();

	// Unique gradient ids per instance: with fixed ids, a second logo on the page
	// points at the first one's gradients, which render nothing when that copy is hidden.
	const uid = $props.id();
	const bgId = `jrCarbonBg-${uid}`;
	const rimId = `jrCarbonRim-${uid}`;
	const goldId = `jrGoldLetter-${uid}`;
</script>

<div class="inline-flex items-center gap-2.5 select-none">
	<!-- JR Architectural Ligature Emblem — Carbon & Signal Amber Edition -->
	<div
		class="relative shrink-0 flex items-center justify-center elevation-1 rounded-[16px]"
		style="width: {size}px; height: {size}px;"
	>
		<svg
			width={size}
			height={size}
			viewBox="0 0 64 64"
			fill="none"
			xmlns="http://www.w3.org/2000/svg"
			aria-label="JobRadar Logo"
		>
			<defs>
				<linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="#1E1C18" />
					<stop offset="55%" stop-color="#141416" />
					<stop offset="100%" stop-color="#0B0B0C" />
				</linearGradient>
				<linearGradient id={rimId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="#FCD34D" stop-opacity="0.65" />
					<stop offset="50%" stop-color="#F59E0B" stop-opacity="0.28" />
					<stop offset="100%" stop-color="#3B3B44" stop-opacity="0.55" />
				</linearGradient>
				<linearGradient id={goldId} x1="33" y1="14" x2="54" y2="50" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="#FDE68A" />
					<stop offset="55%" stop-color="#FBBF24" />
					<stop offset="100%" stop-color="#D97706" />
				</linearGradient>
			</defs>
			<rect x="1" y="1" width="62" height="62" rx="16" fill={`url(#${bgId})`} stroke={`url(#${rimId})`} stroke-width="2" />
			<g transform="translate(8 8) scale(0.75)">
				<path
					d="M20.5 14H29.5V36.8C29.5 44.64 23.34 50.5 15.5 50.5H11V42.2H15.2C18.4 42.2 20.5 40.1 20.5 36.8V14Z"
					fill="#F5F4F0"
				/>
				<path
					d="M33.5 14H44.4C50.1 14 53.8 17.6 53.8 23.1C53.8 27.4 51.3 30.6 47.1 31.8L54.2 50H44.4L38.3 33.4H33.5V14ZM43.3 26.2C45.3 26.2 46.5 25.1 46.5 23.3C46.5 21.5 45.3 20.4 43.3 20.4H41.1V26.2H43.3Z"
					fill={`url(#${goldId})`}
				/>
				<path d="M33.5 37.8L40.8 50H33.5V37.8Z" fill="#B45309" />
			</g>
		</svg>
	</div>

	{#if variant === 'lockup'}
		<div class="inline-flex items-center gap-2">
			<span class="text-[17px] leading-none tracking-[-0.035em] font-semibold text-on-surface">
				Job<span class="font-bold text-primary">Radar</span>
			</span>
			{#if showVersion}
				<span class="rounded-full bg-secondary-container px-1.5 py-0.5 text-[10px] font-medium text-on-secondary-container leading-none">
					v3
				</span>
			{/if}
		</div>
	{/if}
</div>
