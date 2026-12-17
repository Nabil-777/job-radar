<script lang="ts">
	import { Search, Check, ChevronDown, X } from 'lucide-svelte';

	interface Props {
		searchQuery: string;
		selectedDomain: string;
		selectedContract: string;
		selectedDate: string;
		isFreshOnly: boolean;
		totalCount: number;
		internCount: number;
		juniorCount: number;
		isSyncing: boolean;
		providerCount?: number;
		onSearchChange: (q: string) => void;
		onDomainChange: (d: string) => void;
		onContractChange: (c: string) => void;
		onDateChange: (date: string) => void;
		onFreshToggle: (fresh: boolean) => void;
		/** Kept for API compatibility; the sweep action lives in the top app bar. */
		onSync?: () => void;
	}

	let {
		searchQuery,
		selectedDomain,
		selectedContract,
		selectedDate,
		isFreshOnly,
		totalCount,
		internCount,
		juniorCount,
		onSearchChange,
		onDomainChange,
		onContractChange,
		onDateChange,
		onFreshToggle
	}: Props = $props();

	const DOMAINS = [
		{ id: 'fullstack', label: 'Full-stack' },
		{ id: 'frontend', label: 'Frontend' },
		{ id: 'backend', label: 'Backend' },
		{ id: 'ai', label: 'AI & Data' },
		{ id: 'cloud', label: 'DevOps & Cloud' },
		{ id: 'mobile', label: 'Mobile' },
		{ id: 'security', label: 'Security' }
	];

	const CONTRACTS = [
		{ id: 'stage', label: 'Stage / PFE' },
		{ id: 'entry', label: 'Junior' },
		{ id: 'cdi', label: 'CDI' },
		{ id: 'freelance', label: 'Freelance' }
	];

	const DATES = [
		{ id: 'all', label: 'Any date' },
		{ id: '1', label: 'Last 24 hours' },
		{ id: '3', label: 'Last 3 days' },
		{ id: '7', label: 'Last 7 days' },
		{ id: '14', label: 'Last 14 days' },
		{ id: '30', label: 'Last 30 days' }
	];

	// M3 filter chip: 32px, 8px corners, outlined when off, secondary-container + check when on
	function chipClass(selected: boolean) {
		return `state-layer h-8 rounded-[8px] px-3 inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
			selected
				? 'bg-secondary-container text-on-secondary-container border border-transparent pl-2'
				: 'border border-outline-variant text-on-surface-variant'
		}`;
	}

	const toggleDomain = (id: string) => onDomainChange(selectedDomain === id ? 'all' : id);
	const toggleContract = (id: string) => onContractChange(selectedContract === id ? 'all' : id);

	const hasFilters = $derived(
		selectedDomain !== 'all' || selectedContract !== 'all' || selectedDate !== 'all' || isFreshOnly || searchQuery !== ''
	);

	function clearAll() {
		onSearchChange('');
		onDomainChange('all');
		onContractChange('all');
		onDateChange('all');
		onFreshToggle(false);
	}
</script>

<div class="space-y-3">
	<!-- M3 search bar -->
	<div class="relative">
		<Search class="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-on-surface-variant pointer-events-none" />
		<input
			type="search"
			aria-label="Search roles, tech stack, company, or city"
			value={searchQuery}
			oninput={(e) => onSearchChange((e.target as HTMLInputElement).value)}
			placeholder="Search jobs, skills, companies, cities…"
			class="h-14 w-full rounded-full bg-surface-container-high pl-12 pr-12 text-base text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary transition-shadow"
		/>
		{#if searchQuery}
			<button
				type="button"
				onclick={() => onSearchChange('')}
				class="state-layer absolute right-2 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full inline-flex items-center justify-center text-on-surface-variant cursor-pointer"
				aria-label="Clear search"
			>
				<X class="h-5 w-5" />
			</button>
		{/if}
	</div>

	<!-- Contract + freshness + date -->
	<div class="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible" role="group" aria-label="Contract and date filters">
		{#each CONTRACTS as c}
			<button type="button" class={chipClass(selectedContract === c.id)} aria-pressed={selectedContract === c.id} onclick={() => toggleContract(c.id)}>
				{#if selectedContract === c.id}<Check class="h-4 w-4" />{/if}
				{c.label}
			</button>
		{/each}

		<button type="button" class={chipClass(isFreshOnly)} aria-pressed={isFreshOnly} onclick={() => onFreshToggle(!isFreshOnly)}>
			{#if isFreshOnly}<Check class="h-4 w-4" />{/if}
			Fresh (≤ 30d)
		</button>

		<!-- Date: a chip-styled native select keeps keyboard + mobile pickers -->
		<div class="relative inline-flex items-center shrink-0">
			<select
				aria-label="Filter by date posted"
				value={selectedDate}
				onchange={(e) => onDateChange((e.target as HTMLSelectElement).value)}
				class={`${chipClass(selectedDate !== 'all')} appearance-none pr-8 ${selectedDate !== 'all' ? 'pl-3' : ''}`}
			>
				{#each DATES as d}
					<option value={d.id}>{d.label}</option>
				{/each}
			</select>
			<ChevronDown class="pointer-events-none absolute right-2.5 h-4 w-4 text-on-surface-variant" />
		</div>
	</div>

	<!-- Domain -->
	<div class="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible" role="group" aria-label="Domain filters">
		{#each DOMAINS as d}
			<button type="button" class={chipClass(selectedDomain === d.id)} aria-pressed={selectedDomain === d.id} onclick={() => toggleDomain(d.id)}>
				{#if selectedDomain === d.id}<Check class="h-4 w-4" />{/if}
				{d.label}
			</button>
		{/each}
	</div>

	<!-- Result summary -->
	<div class="flex items-center justify-between gap-3 flex-wrap pt-1">
		<p class="text-sm text-on-surface-variant" aria-live="polite">
			<strong class="text-on-surface num">{totalCount}</strong> roles
			<span aria-hidden="true">·</span>
			<span class="num">{internCount}</span> PFE
			<span aria-hidden="true">·</span>
			<span class="num">{juniorCount}</span> junior
		</p>
		{#if hasFilters}
			<button type="button" onclick={clearAll} class="state-layer h-8 px-3 rounded-full text-sm font-medium text-primary cursor-pointer">
				Clear filters
			</button>
		{/if}
	</div>
</div>
