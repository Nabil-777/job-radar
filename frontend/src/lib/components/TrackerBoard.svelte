<script lang="ts">
	import type { Application, ApplicationStage } from '#lib/types.js';
	import { updateApplicationStage, deleteApplication } from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import { ExternalLink, Trash2, ArrowRight, Bookmark, ChevronDown } from 'lucide-svelte';
	import ApplyQueue from './ApplyQueue.svelte';

	interface Props {
		applications: Application[];
		onRefresh: () => void;
		onExploreRadar?: () => void;
	}

	let { applications, onRefresh, onExploreRadar }: Props = $props();

	// Strictly aligned with Carbon & Signal Amber palette (Zero Purple)
	const STAGES: { id: ApplicationStage; label: string; color: string }[] = [
		{ id: 'saved', label: 'Saved', color: 'border-border-strong text-text-2 bg-surface-2' },
		{ id: 'applied', label: 'Applied', color: 'border-sky-500/35 text-sky-300 bg-sky-500/12' },
		{ id: 'screening', label: 'Screening', color: 'border-teal-500/35 text-teal-300 bg-teal-500/12' },
		{ id: 'interview', label: 'Interview', color: 'border-brand-500/40 text-brand-300 bg-brand-500/14' },
		{ id: 'offer', label: 'Offer', color: 'border-emerald-500/35 text-emerald-300 bg-emerald-500/12' },
		{ id: 'rejected', label: 'Rejected', color: 'border-rose-500/35 text-rose-300 bg-rose-500/12' }
	];

	function getAppStage(app: any): ApplicationStage {
		const raw = String(app.stage || app.status || 'saved').toLowerCase();
		if (raw.includes('appli')) return 'applied';
		if (raw.includes('screen')) return 'screening';
		if (raw.includes('interv')) return 'interview';
		if (raw.includes('offer')) return 'offer';
		if (raw.includes('reject')) return 'rejected';
		return 'saved';
	}

	async function moveStage(id: string, stage: ApplicationStage) {
		try {
			await updateApplicationStage(id, stage);
			toast.success(`Moved to ${stage}`);
			onRefresh();
		} catch (err) {
			toast.error('Failed to move stage');
		}
	}

	async function removeApp(id: string) {
		try {
			await deleteApplication(id);
			toast.success('Application removed');
			onRefresh();
		} catch (err) {
			toast.error('Failed to delete application');
		}
	}
</script>

<div class="space-y-4">
	<div class="flex items-center justify-between gap-3 flex-wrap">
		<div>
			<h1 class="text-xl sm:text-2xl font-semibold tracking-tight text-text-1">Application Pipeline</h1>
			<p class="text-xs text-text-2 mt-0.5">Track and manage every stage from saved role to signed offer.</p>
		</div>
		<span class="rounded-[12px] bg-surface-container-high px-3 py-1.5 text-xs text-text-2 num whitespace-nowrap">
			{applications.length} Total Applications
		</span>
	</div>

	<ApplyQueue onApplied={onRefresh} />

	{#if applications.length === 0}
		<!-- Focused Empty State (avoids 6 giant blank columns on desktop & mobile) -->
		<div class="rounded-[20px] border border-border bg-surface-1 px-6 py-12 text-center space-y-4">
			<div class="mx-auto h-11 w-11 rounded-[16px] border border-brand-500/30 bg-brand-500/12 text-brand-400 flex items-center justify-center">
				<Bookmark class="h-5 w-5" />
			</div>
			<div class="space-y-1.5 max-w-md mx-auto">
				<h2 class="text-base font-semibold text-text-1">Your pipeline is ready</h2>
				<p class="text-xs text-text-2 leading-relaxed">
					Click <strong class="text-text-1">Track</strong> on any role in the Radar Feed or Morocco Hub to organize applications across Saved, Applied, Screening, Interview, and Offer stages.
				</p>
			</div>
			{#if onExploreRadar}
				<button
					type="button"
					onclick={onExploreRadar}
					class="h-9 px-4 rounded-full bg-brand-500 hover:bg-brand-400 text-[#0B0B0C] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shadow-sm"
				>
					<span>Explore Radar Feed</span>
					<ArrowRight class="h-3.5 w-3.5" />
				</button>
			{/if}
		</div>
	{:else}
		<!-- Kanban Columns Grid -->
		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
			{#each STAGES as col}
				{@const colApps = applications.filter((a) => getAppStage(a) === col.id)}
				<div class="rounded-[16px] bg-surface-container flex flex-col sm:min-h-[340px]">
					<!-- Column Header -->
					<div class="p-3 border-b border-border flex items-center justify-between">
						<span class={`rounded-[8px] border px-2 py-0.5 text-[11px] font-medium ${col.color}`}>
							{col.label}
						</span>
						<span class="text-xs text-text-2 num">{colApps.length}</span>
					</div>

					<!-- Cards Container -->
					<div class="p-2 space-y-2 flex-1 overflow-y-auto">
						{#each colApps as app}
							<div class="rounded-[12px] border border-border bg-surface-1 p-3 text-xs space-y-2.5 hover:border-border-strong transition-colors">
								<div>
									<h3 class="font-semibold text-text-1 truncate leading-tight">{app.role || (app as any).title || 'Software Engineer'}</h3>
									<span class="text-[11px] font-medium text-text-2 truncate block mt-0.5">{app.company}</span>
									{#if app.location}
										<span class="text-xs text-text-3 truncate block mt-0.5">{app.location}</span>
									{/if}
								</div>

								<!-- Actions -->
								<div class="flex items-center justify-between gap-1.5 pt-2 border-t border-border/50 text-[11px]">
									<div class="relative inline-flex items-center min-w-0 flex-1">
										<select
											aria-label={`Change stage for ${app.company}`}
											value={getAppStage(app)}
											onchange={(e) => moveStage(app.id, (e.target as HTMLSelectElement).value as ApplicationStage)}
											class="h-7.5 w-full appearance-none rounded-full border border-border bg-surface-2 pl-2 pr-6 text-[11px] text-text-1 focus:border-brand-500 focus:outline-none cursor-pointer"
										>
											{#each STAGES as s}
												<option value={s.id}>{s.label}</option>
											{/each}
										</select>
										<ChevronDown class="pointer-events-none absolute right-1.5 h-3 w-3 text-text-3" />
									</div>

									<div class="flex items-center gap-1 shrink-0">
										{#if app.url}
											<a
												href={app.url}
												target="_blank"
												rel="noreferrer"
												class="h-7.5 w-7.5 rounded-full hover:bg-surface-2 text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors"
												title="Open Job Link"
												aria-label={`Open job posting for ${app.company}`}
											>
												<ExternalLink class="h-3.5 w-3.5" />
											</a>
										{/if}
										<button
											type="button"
											onclick={() => removeApp(app.id)}
											class="h-7.5 w-7.5 rounded-full hover:bg-rose-500/12 text-text-2 hover:text-rose-400 inline-flex items-center justify-center transition-colors cursor-pointer"
											title="Remove application"
											aria-label={`Remove ${app.company} from tracker`}
										>
											<Trash2 class="h-3.5 w-3.5" />
										</button>
									</div>
								</div>
							</div>
						{:else}
							<div class="py-6 sm:h-28 flex items-center justify-center text-text-3 text-[11px]">
								No roles yet
							</div>
						{/each}
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
