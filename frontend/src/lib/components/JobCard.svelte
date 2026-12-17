<script lang="ts">
	import type { Job } from '#lib/types.js';
	import {
		ExternalLink,
		Bookmark,
		MapPin,
		Building,
		Calendar,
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

	const scoreColor = $derived(
		(job.matchScore ?? 0) >= 85
			? 'text-emerald-400 bg-emerald-500/12 border-emerald-500/30'
			: (job.matchScore ?? 0) >= 65
			? 'text-brand-300 bg-brand-500/14 border-brand-500/35'
			: 'text-text-2 bg-surface-2 border-border'
	);

	const isVibeCard = $derived(Boolean(job.vibeBadge || job.vibeTrack));
</script>

<article
	class={`group relative rounded-[10px] border bg-surface-1 px-4 sm:px-4.5 py-4 transition-colors duration-150 ease-out ${
		isVibeCard
			? 'border-border hover:border-teal-400/45 hover:bg-surface-2/80'
			: 'border-border hover:border-brand-500/40 hover:bg-surface-2/80'
	}`}
>
	<!-- Accessible stretched card trigger (avoids nested interactive elements) -->
	<button
		type="button"
		onclick={() => onSelect(job)}
		aria-label={`Open Deep Scan for ${job.title} at ${job.company}`}
		class="absolute inset-0 z-0 rounded-[10px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/75"
	></button>

	<div class="relative z-10 pointer-events-none flex items-start sm:items-center justify-between gap-4 flex-col sm:flex-row">
		<div class="flex-1 min-w-0 w-full">
			<!-- Signals & Badges Strip -->
			<div class="flex items-center gap-1.5 flex-wrap mb-2">
				{#if job.isFresh}
					<span class="inline-flex items-center gap-1.5 rounded-[5px] bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-medium text-emerald-400 whitespace-nowrap">
						<span class="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
						{job.postedAtLabel || 'Fresh'}
					</span>
				{:else if job.postedAtLabel}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-surface-2 border border-border px-2 py-0.5 text-[11px] font-mono text-text-2 whitespace-nowrap">
						<Calendar class="h-3 w-3 text-text-3 shrink-0" />
						{job.postedAtLabel}
					</span>
				{/if}

				{#if job.moroccoBadge}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-medium text-emerald-300 whitespace-nowrap">
						<Check class="h-3 w-3 text-emerald-400 shrink-0" />
						{job.moroccoBadge}
					</span>
				{:else if isMorocco}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-rose-500/10 border border-rose-500/25 px-2 py-0.5 text-[11px] font-mono font-medium text-rose-300 whitespace-nowrap">
						Morocco Hub
					</span>
				{/if}

				{#if job.vibeBadge}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-teal-500/14 border border-teal-400/35 px-2 py-0.5 text-[11px] font-mono font-medium text-teal-300 whitespace-nowrap">
						<Zap class="h-3 w-3 text-teal-300 shrink-0" />
						{job.vibeBadge.replace(/^[^\w\s]+\s*/, '')}
					</span>
				{/if}

				{#if job.workType === 'gig'}
					<span class="inline-flex items-center rounded-[5px] bg-brand-500/14 border border-brand-500/35 px-2 py-0.5 text-[11px] font-mono font-medium text-brand-300 whitespace-nowrap">
						Freelance Gig
					</span>
				{/if}

				{#if job.accessibilityBadge}
					<span class="rounded-[5px] bg-brand-500/12 border border-brand-500/30 px-2 py-0.5 text-[11px] font-mono text-brand-300 whitespace-nowrap">
						{job.accessibilityBadge}
					</span>
				{/if}

				{#if job.contract && !job.accessibilityBadge && !job.vibeBadge}
					<span class="rounded-[5px] bg-surface-2 border border-border px-2 py-0.5 text-[10.5px] font-mono uppercase text-text-2 whitespace-nowrap">
						{job.contract}
					</span>
				{/if}

				{#if job.source}
					<span class="text-[11px] font-mono text-text-3 ml-0.5">
						via {job.source}
					</span>
				{/if}
			</div>

			<!-- Job Title -->
			<h3 class="text-[15px] font-semibold tracking-tight text-text-1 group-hover:text-brand-300 transition-colors leading-snug line-clamp-2 sm:truncate">
				{job.title}
			</h3>

			<!-- Company, Location & Salary -->
			<div class="flex items-start gap-x-3 gap-y-1 text-xs text-text-2 mt-1.5 flex-wrap">
				<span class="inline-flex items-start gap-1.5 font-medium text-text-1">
					<Building class="h-3.5 w-3.5 text-text-3 shrink-0 mt-0.5" />
					<span>{job.company}</span>
				</span>
				<span class="inline-flex items-start gap-1 text-text-2">
					<MapPin class="h-3.5 w-3.5 text-text-3 shrink-0 mt-0.5" />
					<span>{job.location}</span>
				</span>
				{#if job.salary}
					<span class="text-[11.5px] font-mono font-medium text-brand-300 num whitespace-nowrap">
						{job.salary}
					</span>
				{/if}
			</div>

			<!-- Tech Stack & Vibe Tool Chips -->
			{#if (job.vibeTools && job.vibeTools.length > 0) || (job.matchedSkills && job.matchedSkills.length > 0)}
				<div class="flex items-center gap-1.5 flex-wrap mt-2.5">
					{#if job.vibeTools && job.vibeTools.length > 0}
						{#each job.vibeTools.slice(0, 5) as tool}
							<span class="rounded-[4px] bg-teal-500/12 border border-teal-400/30 px-2 py-0.5 text-[11px] font-mono text-teal-300">
								{tool}
							</span>
						{/each}
					{/if}
					{#if job.matchedSkills && job.matchedSkills.length > 0}
						{#each job.matchedSkills.slice(0, job.vibeTools?.length ? 3 : 6) as skill}
							<span class="rounded-[4px] bg-surface-2 border border-border px-2 py-0.5 text-[11px] font-mono text-text-2">
								{skill}
							</span>
						{/each}
						{#if !job.vibeTools?.length && job.matchedSkills.length > 6}
							<span class="text-[11px] font-mono text-text-3">
								+{job.matchedSkills.length - 6}
							</span>
						{/if}
					{/if}
				</div>
			{/if}
		</div>

		<!-- Match Score & Actions -->
		<div class="pointer-events-auto flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2.5 shrink-0 w-full sm:w-auto pt-2.5 sm:pt-0 border-t sm:border-t-0 border-border/60">
			{#if showMatchScore && job.matchScore !== undefined}
				<div class={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-mono font-semibold num whitespace-nowrap shrink-0 ${scoreColor}`}>
					<span>{job.matchScore}%</span>
					<span class="text-[10px] tracking-wider opacity-80">MATCH</span>
				</div>
			{/if}

			<div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
				<button
					type="button"
					onclick={() => onSave(job)}
					class={`h-8.5 px-2.5 text-xs rounded-[7px] border inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
						isSaved
							? 'bg-brand-500/15 border-brand-500/35 text-brand-300'
							: 'bg-surface-2 border-border-strong text-text-1 hover:bg-surface-3'
					}`}
					title={isSaved ? 'Saved to Tracker' : 'Save to Tracker'}
				>
					<Bookmark class="h-3.5 w-3.5 shrink-0" />
					<span>{isSaved ? 'Saved' : 'Track'}</span>
				</button>

				<button
					type="button"
					onclick={() => onSelect(job)}
					class={`h-8.5 px-3 text-xs rounded-[7px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
						isVibeCard
							? 'bg-teal-500/16 border border-teal-400/45 text-teal-200 hover:bg-teal-500/26'
							: 'bg-brand-500 hover:bg-brand-400 text-[#0B0B0C] shadow-sm'
					}`}
					title="Open Deep Scan, Hiring Emails, Pro Cold Email & Tailored CV"
				>
					<Sparkles class="h-3.5 w-3.5 shrink-0" />
					<span>Deep Scan</span>
				</button>

				{#if job.url}
					<a
						href={job.url}
						target="_blank"
						rel="noreferrer"
						class="h-8.5 w-8.5 rounded-[7px] border border-border bg-surface-2 hover:bg-surface-3 hover:border-border-strong text-text-2 hover:text-text-1 inline-flex items-center justify-center shrink-0 transition-colors"
						title="Open original job posting"
						aria-label="Open original job posting"
					>
						<ExternalLink class="h-3.5 w-3.5" />
					</a>
				{/if}
			</div>
		</div>
	</div>
</article>
