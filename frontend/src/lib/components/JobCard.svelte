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
	}

	let { job, onSelect, onSave, isSaved = false }: Props = $props();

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

<div
	role="button"
	tabindex="0"
	onclick={() => onSelect(job)}
	onkeydown={(e) => { if (e.key === 'Enter') onSelect(job); }}
	class={`group relative rounded-[10px] border bg-surface-1 px-4.5 py-4 transition-all duration-150 ease-out cursor-pointer ${
		isVibeCard
			? 'border-border hover:border-teal-400/45 hover:bg-surface-2/80'
			: 'border-border hover:border-brand-500/40 hover:bg-surface-2/80'
	}`}
>
	<div class="flex items-start sm:items-center justify-between gap-4 flex-col sm:flex-row">
		<div class="flex-1 min-w-0 w-full">
			<!-- Signals & Badges Strip -->
			<div class="flex items-center gap-1.5 flex-wrap mb-2">
				{#if job.isFresh}
					<span class="inline-flex items-center gap-1.5 rounded-[5px] bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-medium text-emerald-400">
						<span class="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
						{job.postedAtLabel || 'Fresh'}
					</span>
				{:else if job.postedAtLabel}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-surface-2 border border-border px-2 py-0.5 text-[11px] font-mono text-text-2">
						<Calendar class="h-3 w-3 text-text-3" />
						{job.postedAtLabel}
					</span>
				{/if}

				{#if job.moroccoBadge}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-medium text-emerald-300">
						<Check class="h-3 w-3 text-emerald-400" />
						{job.moroccoBadge}
					</span>
				{:else if isMorocco}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-rose-500/10 border border-rose-500/25 px-2 py-0.5 text-[11px] font-mono font-medium text-rose-300">
						Morocco Hub
					</span>
				{/if}

				{#if job.vibeBadge}
					<span class="inline-flex items-center gap-1 rounded-[5px] bg-teal-500/14 border border-teal-400/35 px-2 py-0.5 text-[11px] font-mono font-medium text-teal-300">
						<Zap class="h-3 w-3 text-teal-300" />
						{job.vibeBadge.replace(/^[^\w\s]+\s*/, '')}
					</span>
				{/if}

				{#if job.workType === 'gig'}
					<span class="inline-flex items-center rounded-[5px] bg-brand-500/14 border border-brand-500/35 px-2 py-0.5 text-[11px] font-mono font-medium text-brand-300">
						Freelance Gig
					</span>
				{/if}

				{#if job.accessibilityBadge}
					<span class="rounded-[5px] bg-brand-500/12 border border-brand-500/30 px-2 py-0.5 text-[11px] font-mono text-brand-300">
						{job.accessibilityBadge}
					</span>
				{/if}

				{#if job.contract && !job.accessibilityBadge && !job.vibeBadge}
					<span class="rounded-[5px] bg-surface-2 border border-border px-2 py-0.5 text-[10.5px] font-mono uppercase text-text-2">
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
			<h3 class="text-[15px] font-semibold tracking-tight text-text-1 group-hover:text-brand-300 transition-colors leading-snug truncate">
				{job.title}
			</h3>

			<!-- Company, Location & Salary -->
			<div class="flex items-center gap-3 text-xs text-text-2 mt-1 flex-wrap">
				<span class="inline-flex items-center gap-1.5 font-medium text-text-1">
					<Building class="h-3.5 w-3.5 text-text-3" />
					{job.company}
				</span>
				<span class="inline-flex items-center gap-1 text-text-2">
					<MapPin class="h-3.5 w-3.5 text-text-3" />
					{job.location}
				</span>
				{#if job.salary}
					<span class="text-[11.5px] font-mono font-medium text-brand-300 num">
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
		<div class="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2.5 shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-border/60">
			{#if job.matchScore !== undefined}
				<div class={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-mono font-semibold num ${scoreColor}`}>
					<span>{job.matchScore}%</span>
					<span class="text-[10px] tracking-wider opacity-80">MATCH</span>
				</div>
			{/if}

			<div class="flex items-center gap-2">
				<button
					type="button"
					onclick={(e) => { e.stopPropagation(); onSave(job); }}
					class={`h-8 px-2.5 text-xs rounded-[7px] border inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${
						isSaved
							? 'bg-brand-500/15 border-brand-500/35 text-brand-300'
							: 'bg-surface-2 border-border-strong text-text-1 hover:bg-surface-3'
					}`}
					title={isSaved ? 'Saved to Tracker' : 'Save to Tracker'}
				>
					<Bookmark class="h-3.5 w-3.5" />
					<span>{isSaved ? 'Saved' : 'Track'}</span>
				</button>

				<button
					type="button"
					onclick={(e) => { e.stopPropagation(); onSelect(job); }}
					class={`h-8 px-3 text-xs rounded-[7px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
						isVibeCard
							? 'bg-teal-500/16 border border-teal-400/45 text-teal-200 hover:bg-teal-500/26'
							: 'bg-brand-500 hover:bg-brand-400 text-[#0B0B0C] shadow-sm'
					}`}
					title="Open Deep Scan, Hiring Emails, Pro Cold Email & 100%-Fit CV"
				>
					<Sparkles class="h-3.5 w-3.5" />
					<span>Deep Scan</span>
				</button>

				{#if job.url}
					<a
						href={job.url}
						target="_blank"
						rel="noreferrer"
						onclick={(e) => e.stopPropagation()}
						class="h-8 w-8 rounded-[7px] border border-border bg-surface-2 hover:bg-surface-3 hover:border-border-strong text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors"
						title="Open original job posting"
						aria-label="Open original job posting"
					>
						<ExternalLink class="h-3.5 w-3.5" />
					</a>
				{/if}
			</div>
		</div>
	</div>
</div>
