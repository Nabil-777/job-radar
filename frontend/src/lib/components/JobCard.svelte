<script lang="ts">
	import type { Job } from '#lib/types.js';
	import {
		ExternalLink,
		Bookmark,
		BookmarkCheck,
		MapPin,
		Building2,
		Check,
		Zap,
		Sparkles
	} from 'lucide-svelte';

	interface Props {
		job: Job;
		onSelect: (job: Job) => void;
		onSave: (job: Job) => void;
		isSaved?: boolean;
		showMatchScore?: boolean;
	}

	let { job, onSelect, onSave, isSaved = false, showMatchScore = true }: Props = $props();

	const isMorocco = $derived(
		Boolean(
			job.location &&
			/morocco|maroc|casablanca|rabat|tanger|tangier|marrakech|oujda/i.test(job.location)
		)
	);

	const score = $derived(job.matchScore ?? 0);
	const scoreClass = $derived(
		score >= 85
			? 'bg-success-container text-on-success-container'
			: score >= 65
			? 'bg-primary-container text-on-primary-container'
			: 'bg-surface-container-highest text-on-surface-variant'
	);

	const isVibeCard = $derived(Boolean(job.vibeBadge || job.vibeTrack));

	// Assist chips: tonal, compact, sans-serif (M3 label-medium)
	const chip = 'inline-flex items-center gap-1 h-6 rounded-[8px] px-2 text-[12px] font-medium whitespace-nowrap';
</script>

<article
	class="group relative rounded-[16px] bg-surface-container-low border border-outline-variant/60 hover:bg-surface-container hover:border-outline-variant transition-colors duration-200 ease-[cubic-bezier(0.2,0,0,1)]"
>
	<!-- Whole card opens the job (stretched trigger avoids nested interactive elements) -->
	<button
		type="button"
		onclick={() => onSelect(job)}
		aria-label={`Open details for ${job.title} at ${job.company}`}
		class="absolute inset-0 z-0 rounded-[16px] cursor-pointer focus-visible:outline-3 focus-visible:outline-primary"
	></button>

	<div class="relative z-10 pointer-events-none p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
		<div class="flex-1 min-w-0">
			<!-- Supporting signals -->
			<div class="flex items-center gap-1.5 flex-wrap mb-2">
				{#if job.isFresh}
					<span class={`${chip} bg-success-container text-on-success-container`}>
						<span class="h-1.5 w-1.5 rounded-full bg-current"></span>
						{job.postedAtLabel || 'New'}
					</span>
				{:else if job.postedAtLabel}
					<span class={`${chip} bg-surface-container-highest text-on-surface-variant`}>
						{job.postedAtLabel}
					</span>
				{/if}

				{#if job.moroccoBadge}
					<span class={`${chip} bg-success-container text-on-success-container`}>
						<Check class="h-3.5 w-3.5 shrink-0" />
						{job.moroccoBadge}
					</span>
				{:else if isMorocco}
					<span class={`${chip} bg-tertiary-container text-on-tertiary-container`}>🇲🇦 Maroc</span>
				{/if}

				{#if job.vibeBadge}
					<span class={`${chip} bg-tertiary-container text-on-tertiary-container`}>
						<Zap class="h-3.5 w-3.5 shrink-0" />
						{job.vibeBadge.replace(/^[^\w\s]+\s*/, '')}
					</span>
				{/if}

				{#if job.workType === 'gig'}
					<span class={`${chip} bg-secondary-container text-on-secondary-container`}>Freelance</span>
				{/if}

				{#if job.accessibilityBadge}
					<span class={`${chip} bg-secondary-container text-on-secondary-container`}>
						{job.accessibilityBadge}
					</span>
				{/if}

				{#if job.contract && !job.accessibilityBadge && !job.vibeBadge}
					<span class={`${chip} border border-outline-variant text-on-surface-variant`}>
						{job.contract}
					</span>
				{/if}
			</div>

			<!-- Title (M3 title-medium/large) -->
			<h3 class="text-base sm:text-[17px] font-semibold leading-snug text-on-surface line-clamp-2">
				{job.title}
			</h3>

			<!-- Company, location, salary, source -->
			<div class="mt-1 flex items-center gap-x-3 gap-y-1 flex-wrap text-sm text-on-surface-variant">
				<span class="inline-flex items-center gap-1.5 font-medium text-on-surface">
					<Building2 class="h-4 w-4 shrink-0 opacity-70" />
					{job.company}
				</span>
				<span class="inline-flex items-center gap-1 min-w-0">
					<MapPin class="h-4 w-4 shrink-0 opacity-70" />
					<span class="line-clamp-1">{job.location}</span>
				</span>
				{#if job.salary}
					<span class="font-medium text-primary num whitespace-nowrap">{job.salary}</span>
				{/if}
			</div>

			<!-- Skills -->
			{#if (job.vibeTools && job.vibeTools.length > 0) || (job.matchedSkills && job.matchedSkills.length > 0)}
				<div class="flex items-center gap-1.5 flex-wrap mt-3">
					{#if job.vibeTools && job.vibeTools.length > 0}
						{#each job.vibeTools.slice(0, 5) as tool}
							<span class={`${chip} bg-tertiary-container/70 text-on-tertiary-container`}>{tool}</span>
						{/each}
					{/if}
					{#if job.matchedSkills && job.matchedSkills.length > 0}
						{#each job.matchedSkills.slice(0, job.vibeTools?.length ? 3 : 6) as skill}
							<span class={`${chip} bg-surface-container-highest text-on-surface-variant`}>{skill}</span>
						{/each}
						{#if !job.vibeTools?.length && job.matchedSkills.length > 6}
							<span class="text-xs text-on-surface-variant">+{job.matchedSkills.length - 6}</span>
						{/if}
					{/if}
				</div>
			{/if}

			{#if job.source}
				<div class="mt-2 text-xs text-text-3">via {job.source}</div>
			{/if}
		</div>

		<!-- Match score + actions -->
		<div class="pointer-events-auto flex sm:flex-col items-center sm:items-end justify-between gap-3 shrink-0">
			{#if showMatchScore && job.matchScore !== undefined}
				<div
					class={`inline-flex items-center gap-1 rounded-full px-3 h-8 text-sm font-semibold num ${scoreClass}`}
					title="How well this job matches your CV"
				>
					{job.matchScore}%
					<span class="text-xs font-medium opacity-80">match</span>
				</div>
			{/if}

			<div class="flex items-center gap-1 ml-auto sm:ml-0">
				<!-- Save: M3 toggle icon button -->
				<button
					type="button"
					onclick={() => onSave(job)}
					aria-pressed={isSaved}
					class={`state-layer h-10 w-10 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
						isSaved ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'
					}`}
					title={isSaved ? 'Saved to tracker' : 'Save to tracker'}
					aria-label={isSaved ? 'Saved to tracker' : 'Save to tracker'}
				>
					{#if isSaved}
						<BookmarkCheck class="h-5 w-5" />
					{:else}
						<Bookmark class="h-5 w-5" />
					{/if}
				</button>

				{#if job.url}
					<a
						href={job.url}
						target="_blank"
						rel="noreferrer"
						class="state-layer h-10 w-10 rounded-full inline-flex items-center justify-center text-on-surface-variant"
						title="Open original posting"
						aria-label="Open original posting"
					>
						<ExternalLink class="h-5 w-5" />
					</a>
				{/if}

				<!-- Primary card action: tonal button, so the list isn't a wall of filled buttons -->
				<button
					type="button"
					onclick={() => onSelect(job)}
					class={`state-layer h-10 px-4 rounded-full inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap cursor-pointer ${
						isVibeCard
							? 'bg-tertiary-container text-on-tertiary-container'
							: 'bg-secondary-container text-on-secondary-container'
					}`}
					title="Details, hiring contacts, cold email & tailored CV"
				>
					<Sparkles class="h-4 w-4 shrink-0" />
					Deep Scan
				</button>
			</div>
		</div>
	</div>
</article>
