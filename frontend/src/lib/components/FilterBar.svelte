<script lang="ts">
	import { Search, RotateCw, ChevronDown } from 'lucide-svelte';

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
		onSync: () => void;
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
		isSyncing,
		providerCount = 23,
		onSearchChange,
		onDomainChange,
		onContractChange,
		onDateChange,
		onFreshToggle,
		onSync
	}: Props = $props();

	const DOMAINS = [
		{ id: 'all', label: 'All Domains' },
		{ id: 'fullstack', label: 'Fullstack' },
		{ id: 'frontend', label: 'Frontend' },
		{ id: 'backend', label: 'Backend' },
		{ id: 'ai', label: 'AI & Data' },
		{ id: 'cloud', label: 'DevOps & Cloud' },
		{ id: 'mobile', label: 'Mobile' },
		{ id: 'security', label: 'Security' }
	];

	const CONTRACTS = [
		{ id: 'all', label: 'All Contracts' },
		{ id: 'stage', label: 'Stage / PFE (Internship)' },
		{ id: 'entry', label: 'Junior / Entry Level' },
		{ id: 'cdi', label: 'CDI' },
		{ id: 'freelance', label: 'Freelance / B2B' }
	];

	const DATES = [
		{ id: 'all', label: 'Any Date' },
		{ id: '1', label: 'Last 24 hours' },
		{ id: '3', label: 'Last 3 days' },
		{ id: '7', label: 'Last 7 days' },
		{ id: '14', label: 'Last 14 days' },
		{ id: '30', label: 'Last 30 days' }
	];

	const selectClass =
		'h-9 appearance-none rounded-[6px] border border-border bg-surface-1 hover:border-border-strong pl-2.5 pr-7 text-xs text-text-1 focus:border-brand-500 focus:outline-none cursor-pointer transition-colors leading-none';
</script>

<div class="space-y-3">
	<!-- Top Bar: Search Input + Sweep Button -->
	<div class="flex items-center gap-2.5 sm:gap-3">
		<div class="relative flex-1">
			<Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-text-3 pointer-events-none" />
			<input
				type="text"
				aria-label="Search roles, tech stack, company, or city"
				value={searchQuery}
				oninput={(e) => onSearchChange((e.target as HTMLInputElement).value)}
				placeholder="Search titles, tech stack (Next.js, Python, Docker), company, or city..."
				class="h-9.5 w-full rounded-[6px] border border-border bg-surface-1 pl-10 pr-4 text-sm text-text-1 placeholder:text-text-3 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-colors"
			/>
		</div>

		<button
			type="button"
			onclick={onSync}
			disabled={isSyncing}
			class="h-9.5 px-3.5 rounded-[6px] border border-border bg-surface-1 hover:bg-surface-2 hover:border-border-strong text-text-1 text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
			title={`Autonomous radar scan across ${providerCount} active providers`}
			aria-label="Sync Radar"
		>
			<RotateCw class={`h-3.5 w-3.5 text-brand-400 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
			<span class="hidden sm:inline">{isSyncing ? 'Scanning...' : 'Sync Radar'}</span>
		</button>
	</div>

	<!-- Bottom Bar: Unified Filter Dropdowns + Freshness Pill + Stats -->
	<div class="flex items-center justify-between gap-3 flex-wrap text-xs">
		<div class="flex items-center gap-2 flex-wrap">
			<!-- Domain Dropdown -->
			<div class="relative inline-flex items-center">
				<select
					aria-label="Filter by domain"
					value={selectedDomain}
					onchange={(e) => onDomainChange((e.target as HTMLSelectElement).value)}
					class={selectClass}
				>
					{#each DOMAINS as domain}
						<option value={domain.id}>{domain.label}</option>
					{/each}
				</select>
				<ChevronDown class="pointer-events-none absolute right-2 h-3.5 w-3.5 text-text-3" />
			</div>

			<!-- Contract Dropdown -->
			<div class="relative inline-flex items-center">
				<select
					aria-label="Filter by contract type"
					value={selectedContract}
					onchange={(e) => onContractChange((e.target as HTMLSelectElement).value)}
					class={selectClass}
				>
					{#each CONTRACTS as contract}
						<option value={contract.id}>{contract.label}</option>
					{/each}
				</select>
				<ChevronDown class="pointer-events-none absolute right-2 h-3.5 w-3.5 text-text-3" />
			</div>

			<!-- Date Posted Dropdown -->
			<div class="relative inline-flex items-center">
				<select
					aria-label="Filter by date posted"
					value={selectedDate}
					onchange={(e) => onDateChange((e.target as HTMLSelectElement).value)}
					class={selectClass}
				>
					{#each DATES as date}
						<option value={date.id}>{date.label}</option>
					{/each}
				</select>
				<ChevronDown class="pointer-events-none absolute right-2 h-3.5 w-3.5 text-text-3" />
			</div>

			<!-- Freshness Only Pill -->
			<button
				type="button"
				onclick={() => onFreshToggle(!isFreshOnly)}
				aria-pressed={isFreshOnly}
				class={`h-9 px-3 rounded-[6px] border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
					isFreshOnly
						? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-400 font-medium'
						: 'bg-surface-1 border-border text-text-2 hover:bg-surface-2 hover:border-border-strong'
				}`}
			>
				<span class={`h-2 w-2 rounded-full shrink-0 ${isFreshOnly ? 'bg-emerald-400 animate-pulse' : 'bg-text-3'}`}></span>
				<span>Fresh Only (≤ 30d)</span>
			</button>
		</div>

		<!-- Feed Stats -->
		<div class="flex items-center gap-2 font-mono text-[11px] text-text-3 shrink-0">
			<span>Found <strong class="text-text-1 num">{totalCount}</strong> roles</span>
			<span>•</span>
			<span class="text-emerald-400"><strong class="num">{internCount}</strong> Stages/PFE</span>
			<span>•</span>
			<span class="text-brand-400"><strong class="num">{juniorCount}</strong> Junior</span>
		</div>
	</div>
</div>
