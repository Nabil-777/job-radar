<script lang="ts">
	import { onMount } from 'svelte';
	import type { Job, Application, UserProfile, ActiveTab } from '#lib/types.js';
	import {
		fetchJobs,
		fetchRemoteMoroccoJobs,
		fetchVibeCoderJobs,
		fetchApplications,
		fetchProfile,
		triggerRadarSweep,
		createApplication,
		getMe,
		getMeDetails,
		logoutUser,
		ApiAuthError,
		type AuthUser,
		type ApiKeyStatus,
		type RemoteMoroccoStats,
		type VibeCodersStats
	} from '#lib/api.js';
	import { toast } from 'svelte-sonner';

	// Components
	import BrandLogo from '#lib/components/BrandLogo.svelte';
	import Button from '#lib/components/ui/button.svelte';
	import JobCard from '#lib/components/JobCard.svelte';
	import FilterBar from '#lib/components/FilterBar.svelte';
	import JobDrawer from '#lib/components/JobDrawer.svelte';
	import CvStudioModal from '#lib/components/CvStudioModal.svelte';
	import CvUploadModal from '#lib/components/CvUploadModal.svelte';
	import TrackerBoard from '#lib/components/TrackerBoard.svelte';
	import FreelanceHub from '#lib/components/FreelanceHub.svelte';
	import AuthModal from '#lib/components/AuthModal.svelte';
	import AccountModal from '#lib/components/AccountModal.svelte';
	import AdminDashboard from '#lib/components/AdminDashboard.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';

	// Icons
	import {
		Radar,
		Building2,
		Globe,
		Briefcase,
		Kanban,
		FileText,
		UploadCloud,
		User,
		LogOut,
		Shield,
		ShieldCheck,
		Key,
		Mail,
		Lock,
		Search,
		RefreshCw,
		Sparkles,
		CheckCircle2,
		Wand2,
		LayoutGrid
	} from 'lucide-svelte';

	// Runes State
	let currentTab = $state<ActiveTab>('radar');
	let jobs = $state<Job[]>([]);
	let totalJobs = $state<number>(0);
	let applications = $state<Application[]>([]);
	let profile = $state<UserProfile | null>(null);
	let currentUser = $state<AuthUser | null>(null);

	// Remote From Morocco (Entry-Level IT & No-Degree Accessible) State
	let remoteMaJobs = $state<Job[]>([]);
	let remoteMaStats = $state<RemoteMoroccoStats>({
		total: 0,
		itEntryCount: 0,
		noExpCount: 0,
		worldwideCount: 0,
		emeaCount: 0,
		bilingualCount: 0,
		byCategory: { itEntry: 0, support: 0, aiData: 0, vaAdmin: 0, contentSales: 0 }
	});
	let remoteMaTrack = $state<string>('all');
	let remoteMaQuery = $state<string>('');
	let remoteMaFreshOnly = $state<boolean>(false);
	let isLoadingRemoteMa = $state<boolean>(false);
	let hasLoadedRemoteMa = $state<boolean>(false);

	// Vibe Coders (AI-Native Builders, AI Agents, n8n Automation & No-Code MVPs) State
	let vibeJobs = $state<Job[]>([]);
	let vibeStats = $state<VibeCodersStats>({
		total: 0,
		jobsCount: 0,
		gigsCount: 0,
		moroccoOkCount: 0,
		byTrack: { aiCoding: 0, aiAgents: 0, automation: 0, nocodeMvp: 0 },
		topTools: []
	});
	let vibeTrack = $state<string>('all');
	let vibeWorkType = $state<string>('all');
	let vibeMoroccoOnly = $state<boolean>(false);
	let vibeToolFilter = $state<string>('');
	let vibeQuery = $state<string>('');
	let vibeFreshOnly = $state<boolean>(false);
	let isLoadingVibe = $state<boolean>(false);
	let hasLoadedVibe = $state<boolean>(false);

	// Filters
	let searchQuery = $state<string>('');
	let selectedDomain = $state<string>('all');
	let selectedContract = $state<string>('all');
	let selectedDate = $state<string>('all');
	let isFreshOnly = $state<boolean>(false);

	// Loading & Modals
	let isLoadingJobs = $state<boolean>(true);
	let isSyncingRadar = $state<boolean>(false);
	let selectedJobForDrawer = $state<Job | null>(null);
	let selectedJobForStudio = $state<Job | null>(null);
	let isUploadModalOpen = $state<boolean>(false);
	let isAuthModalOpen = $state<boolean>(false);
	let isAccountModalOpen = $state<boolean>(false);
	let accountModalTab = $state<'api-keys' | 'gmail' | 'security'>('api-keys');
	let apiKeyStatus = $state<ApiKeyStatus | null>(null);
	let authModalMode = $state<'login' | 'register'>('login');
	let authModalReason = $state<string>('');
	let pendingAuthAction: (() => void) | null = null;

	const MOROCCO_LOC_RE = /morocco|maroc|casablanca|rabat|tanger|tangier|marrakech|f[eè]s|agadir|oujda|mekn[eè]s|k[eé]nitra|t[eé]touan|mohammedia|sal[eé]|el jadida|settat|benguerir|berrechid|t[eé]mara/i;
	const MOROCCO_SRC_RE = /rekrute|emploi|wetech|dreamjob|jobzyn|morocco|talent\.com \(maroc\)/i;

	// Filtered Computations
	const displayedJobs = $derived(
		jobs.filter((j) => {
			if (currentTab === 'morocco') {
				const isMa = MOROCCO_LOC_RE.test(j.location || '') || MOROCCO_SRC_RE.test(j.source || '');
				if (!isMa) return false;
			}
			if (isFreshOnly && !j.isFresh) return false;

			if (selectedContract && selectedContract !== 'all') {
				const c = (j.contract || j.contractType || (j as any).contract_type || '').toLowerCase();
				const t = (j.title || '').toLowerCase();
				const exp = (j.experienceLevel || j.experience_level || '').toLowerCase();

				if (selectedContract === 'stage') {
					const isStage = c.includes('stage') || c.includes('pfe') || exp.includes('intern') || (t.includes('stage') && !t.includes('early-stage')) || t.includes('pfe') || t.includes('intern');
					if (!isStage) return false;
				} else if (selectedContract === 'entry') {
					const isEntry = exp.includes('entry') || exp.includes('junior') || exp.includes('intern') || c.includes('stage') || c.includes('pfe') || /\b(junior|débutant|entry|stage|pfe|intern)\b/i.test(t);
					if (!isEntry) return false;
				} else if (selectedContract === 'freelance') {
					const isFreelance = c.includes('free') || c.includes('b2b') || t.includes('freelance');
					if (!isFreelance) return false;
				} else if (selectedContract === 'cdi') {
					const isCdi = c.includes('cdi') || (!c.includes('stage') && !c.includes('pfe') && !c.includes('free') && !c.includes('b2b'));
					if (!isCdi) return false;
				}
			}

			return true;
		})
	);

	const internCount = $derived(
		displayedJobs.filter((j) => {
			const t = `${j.title} ${j.contract || ''} ${j.experienceLevel || ''}`.toLowerCase();
			return t.includes('stage') || t.includes('pfe') || t.includes('intern');
		}).length
	);

	const juniorCount = $derived(
		displayedJobs.filter((j) => {
			const t = `${j.title} ${j.experienceLevel || ''}`.toLowerCase();
			return t.includes('junior') || t.includes('débutant') || t.includes('entry');
		}).length
	);

	const savedJobIds = $derived(
		new Set(applications.map((a) => a.jobId).filter(Boolean))
	);

	const userSkills = $derived<string[]>(
		Array.isArray(profile?.skills)
			? profile.skills
			: typeof profile?.skills === 'string'
			? (profile.skills as string).split(',').map((s) => s.trim()).filter(Boolean)
			: (profile as any)?.skillsArray || []
	);

	const structuredExperience = $derived<any[]>(
		profile?.structuredCv?.experience ||
		(profile?.structuredCv as any)?.workExperience ||
		[]
	);

	// Data Loading Functions
	async function loadJobsData(forceRefresh = false) {
		isLoadingJobs = true;
		try {
			const data = await fetchJobs({
				q: searchQuery,
				domain: selectedDomain,
				contract: selectedContract,
				maxAgeDays: selectedDate !== 'all' ? selectedDate : undefined,
				moroccoOnly: currentTab === 'morocco',
				forceRefresh,
				limit: 100
			});
			jobs = data.jobs;
			totalJobs = data.total;
		} catch (err) {
			console.error(err);
			toast.error('Failed to load opportunities');
		} finally {
			isLoadingJobs = false;
		}
	}

	function openAuthModal(mode: 'login' | 'register' = 'login', reason = '', afterAuth?: () => void) {
		authModalMode = mode;
		authModalReason = reason;
		pendingAuthAction = afterAuth || null;
		isAuthModalOpen = true;
	}

	function requireAuth(reason: string, action: () => void, mode: 'login' | 'register' = 'login') {
		if (currentUser) {
			action();
			return;
		}
		openAuthModal(mode, reason, action);
	}

	async function loadRemoteMaData(forceRefresh = false) {
		isLoadingRemoteMa = true;
		try {
			const data = await fetchRemoteMoroccoJobs({
				track: remoteMaTrack,
				q: remoteMaQuery,
				freshOnly: remoteMaFreshOnly,
				limit: 80,
				forceRefresh
			});
			remoteMaJobs = data.jobs;
			remoteMaStats = data.stats;
			hasLoadedRemoteMa = true;
		} catch (err) {
			console.error(err);
			toast.error('Failed to load Remote Morocco opportunities');
		} finally {
			isLoadingRemoteMa = false;
		}
	}

	let remoteMaDebounce: any = null;
	function handleRemoteMaSearch(q: string) {
		remoteMaQuery = q;
		clearTimeout(remoteMaDebounce);
		remoteMaDebounce = setTimeout(() => {
			loadRemoteMaData(false);
		}, 280);
	}

	function selectRemoteMaTrack(track: string) {
		remoteMaTrack = track;
		loadRemoteMaData(false);
	}

	async function loadVibeCodersData(forceRefresh = false) {
		isLoadingVibe = true;
		try {
			const data = await fetchVibeCoderJobs({
				track: vibeTrack,
				workType: vibeWorkType,
				moroccoOnly: vibeMoroccoOnly,
				tool: vibeToolFilter,
				q: vibeQuery,
				freshOnly: vibeFreshOnly,
				limit: 80,
				forceRefresh
			});
			vibeJobs = data.jobs;
			vibeStats = data.stats;
			hasLoadedVibe = true;
		} catch (err) {
			console.error(err);
			toast.error('Failed to load Vibe Coders opportunities');
		} finally {
			isLoadingVibe = false;
		}
	}

	let vibeDebounce: any = null;
	function handleVibeSearch(q: string) {
		vibeQuery = q;
		clearTimeout(vibeDebounce);
		vibeDebounce = setTimeout(() => {
			loadVibeCodersData(false);
		}, 280);
	}

	function selectVibeTrack(track: string) {
		vibeTrack = track;
		loadVibeCodersData(false);
	}

	function selectVibeWorkType(wt: string) {
		vibeWorkType = wt;
		loadVibeCodersData(false);
	}

	function toggleVibeTool(toolName: string) {
		vibeToolFilter = vibeToolFilter === toolName ? '' : toolName;
		loadVibeCodersData(false);
	}

	function openAccountModal(tab: 'api-keys' | 'gmail' | 'security' = 'api-keys') {
		accountModalTab = tab;
		isAccountModalOpen = true;
	}

	// Vibe Coders and Freelance Hub are admin-only (the API enforces it too)
	const isAdmin = $derived(currentUser?.role === 'admin');
	const ADMIN_ONLY_TABS: ActiveTab[] = ['vibe-coders', 'freelance', 'admin'];

	// Leave an admin-only tab when signing out or switching to a non-admin account
	$effect(() => {
		if (!isAdmin && ADMIN_ONLY_TABS.includes(currentTab)) currentTab = 'radar';
	});

	function switchTab(tab: ActiveTab) {
		if ((tab === 'vibe-coders' || tab === 'freelance') && !isAdmin) {
			toast.error('Administrator privileges required.');
			return;
		}
		if (tab === 'tracker') {
			requireAuth('Sign in or create a free account to access your private Application Kanban Tracker.', () => {
				currentTab = 'tracker';
			});
			return;
		}
		if (tab === 'cv-profile') {
			requireAuth('Sign in or create a free account to manage your CV & Engineering Match DNA.', () => {
				currentTab = 'cv-profile';
			});
			return;
		}
		if (tab === 'admin') {
			if (currentUser?.role !== 'admin') {
				toast.error('Administrator privileges required.');
				return;
			}
			currentTab = 'admin';
			return;
		}
		const prev = currentTab;
		currentTab = tab;
		if ((tab === 'radar' || tab === 'morocco') && tab !== prev) {
			loadJobsData();
		} else if (tab === 'remote-ma' && (!hasLoadedRemoteMa || tab !== prev)) {
			loadRemoteMaData(false);
		} else if (tab === 'vibe-coders' && (!hasLoadedVibe || tab !== prev)) {
			loadVibeCodersData(false);
		}
	}

	async function loadInitialUserData() {
		try {
			const details = await getMeDetails();
			const user = details?.user || (await getMe());
			currentUser = user;
			apiKeyStatus = details?.apiKeyStatus || null;
			if (!user) {
				profile = null;
				applications = [];
				apiKeyStatus = null;
				return;
			}
			const [profRes, appsRes] = await Promise.allSettled([
				fetchProfile(),
				fetchApplications()
			]);

			if (profRes.status === 'fulfilled') profile = profRes.value;
			if (appsRes.status === 'fulfilled') applications = appsRes.value;
		} catch (err) {
			console.error(err);
		}
	}

	// Trigger load on mount & when filters change
	let debounceTimer: any = null;
	function handleSearchChange(q: string) {
		searchQuery = q;
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			loadJobsData();
		}, 300);
	}

	function handleDomainChange(d: string) {
		selectedDomain = d;
		loadJobsData();
	}

	function handleContractChange(c: string) {
		selectedContract = c;
		loadJobsData();
	}

	function handleDateChange(date: string) {
		selectedDate = date;
		loadJobsData();
	}

	async function handleSyncRadar() {
		isSyncingRadar = true;
		try {
			const loc = currentTab === 'morocco' ? 'Morocco' : 'Worldwide';
			const res = await triggerRadarSweep(true, loc);
			toast.success(`Radar sync complete: ${res.count || 'new'} fresh listings found`);
			await loadJobsData(true);
		} catch (err) {
			toast.error('Radar sweep failed');
		} finally {
			isSyncingRadar = false;
		}
	}

	async function handleSaveJob(job: Job) {
		requireAuth('Sign in or create a free account to save jobs to your Application Tracker.', async () => {
			try {
				const app = await createApplication({
					jobId: job.id,
					company: job.company,
					role: job.title,
					location: job.location,
					url: job.url,
					stage: 'saved'
				});
				applications = [...applications, app];
				toast.success(`Saved "${job.title}" to Tracker`);
			} catch (err) {
				if (err instanceof ApiAuthError) {
					clearLocalSessionState();
					openAuthModal('login', 'Your session expired. Please sign in again.');
					return;
				}
				toast.error('Failed to save to tracker');
			}
		});
	}

	function handleOpenCvStudio(job: Job) {
		requireAuth('Sign in or create a free account to open the Tailored CV Studio and export ATS-safe PDFs.', () => {
			selectedJobForStudio = job;
			selectedJobForDrawer = null;
		});
	}

	function handleOpenUploadCv() {
		requireAuth('Sign in or create a free account to upload and parse your PDF resume.', () => {
			isUploadModalOpen = true;
		});
	}

	function clearLocalSessionState() {
		currentUser = null;
		profile = null;
		applications = [];
		apiKeyStatus = null;
		selectedJobForStudio = null;
		isUploadModalOpen = false;
		isAccountModalOpen = false;
		if (currentTab === 'tracker' || currentTab === 'cv-profile' || currentTab === 'admin') {
			currentTab = 'radar';
		}
	}

	async function handleSignOut() {
		await logoutUser();
		clearLocalSessionState();
		toast.success('Signed out and session revoked');
		loadJobsData();
	}

	// Global Ctrl+K Command Search Reference
	let cmdSearchInput = $state<HTMLInputElement | null>(null);

	// M3 navigation bar (mobile): 4 destinations + "More" sheet for the rest
	let isMoreSheetOpen = $state<boolean>(false);
	const mobileNavItems = [
		{ id: 'radar', label: 'Radar', icon: Radar },
		{ id: 'morocco', label: 'Maroc', icon: Building2 },
		{ id: 'remote-ma', label: 'Remote', icon: Globe },
		{ id: 'tracker', label: 'Tracker', icon: Kanban },
		{ id: 'more', label: 'More', icon: LayoutGrid }
	] as const;
	const moreSheetItems = $derived([
		...(currentUser?.role === 'admin'
			? [
					{ id: 'vibe-coders' as ActiveTab, label: 'Vibe Coders', icon: Wand2, hint: 'Admin' },
					{ id: 'freelance' as ActiveTab, label: 'Freelance Hub', icon: Briefcase, hint: 'Admin' }
				]
			: []),
		{ id: 'cv-profile' as ActiveTab, label: 'CV & Match DNA', icon: FileText, hint: currentUser ? '' : 'Sign in' },
		...(currentUser?.role === 'admin' ? [{ id: 'admin' as ActiveTab, label: 'Admin', icon: ShieldCheck, hint: '' }] : [])
	]);
	const isMoreTabActive = $derived(['vibe-coders', 'freelance', 'cv-profile', 'admin'].includes(currentTab));
	let activeBoardsCount = $state<number>(23);

	const hasCvProfile = $derived(Boolean(currentUser && userSkills.length > 0));
	const activeProfileTitle = $derived(
		(profile?.structuredCv?.basics?.headline || profile?.title || profile?.targetTitle || '').trim()
	);
	const tabHasInlineSearch = $derived(
		currentTab === 'radar' || currentTab === 'morocco' || currentTab === 'remote-ma' || currentTab === 'vibe-coders'
	);

	const avgMatchScore = $derived(
		hasCvProfile && jobs.length > 0
			? Math.round(jobs.reduce((acc, j) => acc + (j.matchScore || 0), 0) / jobs.length)
			: null
	);

	const userInitials = $derived.by(() => {
		const raw = currentUser?.fullName || currentUser?.email || 'JR';
		const parts = raw.trim().split(/[\s@._-]+/).filter(Boolean);
		if (parts.length >= 2) return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
		return raw.slice(0, 2).toUpperCase();
	});

	const activeBreadcrumb = $derived.by(() => {
		switch (currentTab) {
			case 'radar': return 'Discover / Radar Feed';
			case 'morocco': return 'Discover / Morocco Hub';
			case 'remote-ma': return 'Discover / Remote MA';
			case 'vibe-coders': return 'Discover / Vibe Coders';
			case 'freelance': return 'Discover / Freelance Hub';
			case 'tracker': return 'Workspace / My Tracker';
			case 'cv-profile': return 'Workspace / CV & Match DNA';
			case 'admin': return 'Admin / Command Center';
			default: return 'Discover / Radar Feed';
		}
	});

	const mobileBreadcrumb = $derived.by(() => {
		switch (currentTab) {
			case 'radar': return 'Radar Feed';
			case 'morocco': return 'Morocco Hub';
			case 'remote-ma': return 'Remote MA';
			case 'vibe-coders': return 'Vibe Coders';
			case 'freelance': return 'Freelance Hub';
			case 'tracker': return 'My Tracker';
			case 'cv-profile': return 'CV & Match DNA';
			case 'admin': return 'Admin';
			default: return 'Radar Feed';
		}
	});

	const activeStatusPill = $derived.by(() => {
		if (currentTab === 'vibe-coders') return `7 Live Feeds · ${hasLoadedVibe ? vibeStats.total : '108'} Active`;
		if (currentTab === 'freelance') return '5 Multi-Radar Sources · Live';
		if (currentTab === 'remote-ma') return `Morocco-Eligible · ${hasLoadedRemoteMa ? remoteMaStats.total : 'Live'}`;
		return `${activeBoardsCount} Active Boards · Live`;
	});

	const globalSearchValue = $derived(
		currentTab === 'vibe-coders'
			? vibeQuery
			: currentTab === 'remote-ma'
			? remoteMaQuery
			: searchQuery
	);

	const globalSearchPlaceholder = $derived(
		currentTab === 'vibe-coders'
			? 'Search Cursor, Lovable, n8n, Supabase...'
			: currentTab === 'remote-ma'
			? 'Search Junior React, Support, VA, French...'
			: 'Search Next.js, PFE Casablanca, Remote...'
	);

	function handleGlobalSearchInput(val: string) {
		if (currentTab === 'vibe-coders') {
			handleVibeSearch(val);
		} else if (currentTab === 'remote-ma') {
			handleRemoteMaSearch(val);
		} else {
			if (currentTab !== 'radar' && currentTab !== 'morocco') {
				currentTab = 'radar';
			}
			handleSearchChange(val);
		}
	}

	// Initial data fetch & Ctrl+K / Cmd+K global shortcut
	onMount(() => {
		const params = new URLSearchParams(window.location.search);
		const gmailResult = params.get('gmail');
		if (gmailResult === 'connected') {
			toast.success('Google Mail connected! You can now send applications with your CV directly from JobRadar.');
			params.delete('gmail');
			params.delete('reason');
			const nextQuery = params.toString();
			window.history.replaceState({}, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`);
		} else if (gmailResult === 'error') {
			const reason = params.get('reason') || 'connection_cancelled';
			toast.error(`Could not connect Google Mail (${reason.replace(/_/g, ' ')}).`);
			params.delete('gmail');
			params.delete('reason');
			const nextQuery = params.toString();
			window.history.replaceState({}, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`);
		}

		loadJobsData();
		loadInitialUserData();
		fetch('/api/health/scrapers')
			.then((r) => (r.ok ? r.json() : null))
			.then((data) => {
				if (Array.isArray(data?.matrix) && data.matrix.length > 0) {
					activeBoardsCount = data.matrix.length;
				}
			})
			.catch(() => {});

		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				if (cmdSearchInput) {
					cmdSearchInput.focus();
					cmdSearchInput.select();
				} else {
					const pageSearch = document.querySelector<HTMLInputElement>('main input[type="search"], main input[type="text"]');
					pageSearch?.focus();
					pageSearch?.select();
				}
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	});
</script>

<div class="min-h-screen bg-canvas flex font-sans text-text-1">
	<!-- LEFT PERSISTENT COMMAND RAIL (Desktop lg+) — Obsidian Precision v3 -->
	<aside class="hidden lg:flex w-[288px] shrink-0 sticky top-0 h-screen flex-col justify-between bg-surface-container-low px-3 py-4 select-none">
		<div class="space-y-6 overflow-y-auto">
			<!-- JR Architectural Ligature Brand Lockup -->
			<div class="px-1.5">
				<button type="button" onclick={() => switchTab('radar')} class="cursor-pointer focus:outline-none">
					<BrandLogo variant="lockup" size={34} showVersion={true} />
				</button>
			</div>

			<!-- DISCOVER NAV GROUP -->
			<div class="space-y-0.5">
				<div class="px-4 pt-2 pb-2 text-sm font-medium text-on-surface-variant">
					Discover
				</div>

				<button
					type="button"
					onclick={() => switchTab('radar')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'radar' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
				>
					<span class="inline-flex items-center gap-3">
						<Radar class="h-5 w-5" />
						<span>Radar Feed</span>
					</span>
					<span class="text-xs font-medium num">
						{totalJobs}
					</span>
				</button>

				<button
					type="button"
					onclick={() => switchTab('morocco')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'morocco' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
				>
					<span class="inline-flex items-center gap-3">
						<Building2 class="h-5 w-5" />
						<span>Morocco Hub</span>
					</span>
					<span class="text-xs font-medium">
						MA
					</span>
				</button>

				<button
					type="button"
					onclick={() => switchTab('remote-ma')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'remote-ma' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
					title="Entry-level IT & No-Degree Remote jobs accepting Morocco residents"
				>
					<span class="inline-flex items-center gap-3">
						<Globe class="h-5 w-5" />
						<span>Remote MA</span>
					</span>
					<span class="text-xs font-medium num">
						{hasLoadedRemoteMa ? remoteMaStats.total : 'Entry'}
					</span>
				</button>

				{#if isAdmin}
				<button
					type="button"
					onclick={() => switchTab('vibe-coders')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'vibe-coders' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
					title="Vibe Coders Hub: Cursor, Claude Code, Lovable, AI Agents, n8n Automation & No-Code MVPs"
				>
					<span class="inline-flex items-center gap-3">
						<Wand2 class="h-5 w-5" />
						<span>Vibe Coders</span>
					</span>
					<span class="text-xs font-medium num">
						{hasLoadedVibe ? vibeStats.total : 'AI'}
					</span>
				</button>

				<button
					type="button"
					onclick={() => switchTab('freelance')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'freelance' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
					title="Freelance Sniper Radar, Official Freelancer.com API Bidding, Upwork/Fiverr/Malt Playbook & Telegram Alerts"
				>
					<span class="inline-flex items-center gap-3">
						<Briefcase class="h-5 w-5" />
						<span>Freelance Hub</span>
					</span>
					<span class="text-xs font-medium">
						PRO
					</span>
				</button>
				{/if}
			</div>

			<!-- WORKSPACE NAV GROUP -->
			<div class="space-y-0.5">
				<div class="px-4 pt-2 pb-2 text-sm font-medium text-on-surface-variant">
					Workspace
				</div>

				<button
					type="button"
					onclick={() => switchTab('tracker')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'tracker' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
				>
					<span class="inline-flex items-center gap-3">
						<Kanban class="h-5 w-5" />
						<span>My Tracker</span>
					</span>
					{#if currentUser}
						<span class="text-xs font-medium num">
							{applications.length}
						</span>
					{:else}
						<Lock class="h-4 w-4 opacity-70" />
					{/if}
				</button>

				<button
					type="button"
					onclick={() => switchTab('cv-profile')}
					class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${currentTab === 'cv-profile' ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface-variant'}`}
				>
					<span class="inline-flex items-center gap-3">
						<FileText class="h-5 w-5" />
						<span>CV & Match DNA</span>
					</span>
					{#if currentUser}
						<span class="text-xs font-medium num">
							{avgMatchScore}%
						</span>
					{:else}
						<Lock class="h-4 w-4 opacity-70" />
					{/if}
				</button>

				{#if currentUser?.role === 'admin'}
					<button
						type="button"
						onclick={() => switchTab('admin')}
						class={`state-layer w-full h-12 pl-4 pr-3 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${
							currentTab === 'admin'
								? 'bg-tertiary-container text-on-tertiary-container font-semibold'
								: 'text-on-surface-variant'
						}`}
					>
						<span class="inline-flex items-center gap-3">
							<ShieldCheck class="h-5 w-5" />
							<span>Admin Dashboard</span>
						</span>
						<span class="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-medium font-semibold text-amber-300">
							ADM
						</span>
					</button>
				{/if}
			</div>
		</div>

		<!-- BOTTOM PINNED PROFILE / MATCH DNA CARD -->
		<div class="pt-3">
			{#if currentUser}
				<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
					<button
						type="button"
						onclick={() => openAccountModal('api-keys')}
						class="w-full flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
						title="API Keys, Security & Active Sessions"
					>
						<div class="h-10 w-10 rounded-full bg-primary-container flex items-center justify-center text-sm font-semibold text-on-primary-container shrink-0">
							{userInitials}
						</div>
						<div class="min-w-0 flex-1">
							<div class="text-sm font-medium text-on-surface truncate group-hover:text-primary transition-colors flex items-center gap-1.5">
								<span class="truncate">{currentUser.fullName || currentUser.email.split('@')[0]}</span>
								{#if currentUser.role === 'admin'}
									<span class="rounded-full bg-tertiary-container px-2 py-0.5 text-[11px] font-medium text-on-tertiary-container shrink-0">Admin</span>
								{/if}
							</div>
							<div class="text-xs text-on-surface-variant truncate" title={activeProfileTitle || 'Upload CV to detect role'}>
								{activeProfileTitle || 'Upload CV to set role'}
							</div>
						</div>
					</button>

					<!-- Clean Full-Width Quick Actions Row -->
					<div class="grid grid-cols-3 gap-1">
						<button
							type="button"
							onclick={() => openAccountModal('api-keys')}
							class={`state-layer h-9 rounded-full border text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
								apiKeyStatus?.hasActiveAiProvider
									? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/15'
									: 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
							}`}
							title={apiKeyStatus?.hasActiveAiProvider ? 'AI API keys configured' : 'Add your own AI API key'}
							aria-label="API Keys"
						>
							<Key class="h-3 w-3 shrink-0" />
							<span>{apiKeyStatus?.hasActiveAiProvider ? 'Keys ✓' : 'Add Key'}</span>
						</button>
						<button
							type="button"
							onclick={() => openAccountModal('gmail')}
							class="state-layer h-9 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
							title="Connect Google Mail & default CV"
							aria-label="Gmail Settings"
						>
							<Mail class="h-3 w-3 shrink-0" />
							<span>Gmail</span>
						</button>
						<button
							type="button"
							onclick={handleSignOut}
							class="state-layer h-9 rounded-full border border-border bg-surface-2 hover:bg-rose-500/12 hover:border-rose-500/30 text-text-2 hover:text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
							title="Sign Out"
							aria-label="Sign Out"
						>
							<LogOut class="h-3 w-3 shrink-0" />
							<span>Out</span>
						</button>
					</div>

					<div class="flex items-center justify-between text-xs font-medium pt-2 border-t border-outline-variant">
						<span class="text-text-2">Match DNA</span>
						<span class="text-emerald-400 num">{userSkills.length || 0} skills</span>
					</div>
				</div>
			{:else}
				<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
					<div class="space-y-0.5">
						<div class="text-sm font-semibold text-on-surface">Unlock AI Copilot</div>
						<div class="text-sm text-on-surface-variant leading-snug">
							Sync your CV DNA, Pro Cold Email, Tracker & Freelance Sniper.
						</div>
					</div>
					<div class="grid grid-cols-2 gap-1.5">
						<button
							type="button"
							onclick={() => openAuthModal('login')}
							class="state-layer h-10 rounded-full border border-outline text-primary text-sm font-medium cursor-pointer"
						>
							Sign In
						</button>
						<button
							type="button"
							onclick={() => openAuthModal('register')}
							class="state-layer h-10 rounded-full bg-primary text-on-primary text-sm font-medium cursor-pointer"
						>
							Sign Up
						</button>
					</div>
				</div>
			{/if}
		</div>
	</aside>

	<!-- RIGHT COLUMN: TOP COMMAND BAR + MAIN WORKSPACE -->
	<div class="flex-1 min-w-0 flex flex-col">
		<!-- M3 top app bar (clean, zero duplicate title/search) -->
		<header class="sticky top-0 z-30 bg-surface/95 backdrop-blur-md border-b border-outline-variant/40">
			<div class="h-14 sm:h-16 px-3 sm:px-6 flex items-center justify-between gap-3">
				<div class="flex items-center gap-2.5 min-w-0">
					<button type="button" onclick={() => switchTab('radar')} aria-label="Go to Radar Feed" class="lg:hidden cursor-pointer shrink-0">
						<BrandLogo variant="mark" size={30} />
					</button>
					<span class="text-sm font-medium text-on-surface-variant truncate">
						<span class="sm:hidden text-base font-medium text-on-surface">{mobileBreadcrumb}</span>
						<span class="hidden sm:inline">{activeBreadcrumb}</span>
					</span>
					<span class="hidden md:inline-flex items-center gap-1.5 rounded-full bg-success-container/80 px-2.5 h-6 text-[11px] font-medium text-on-success-container shrink-0 whitespace-nowrap">
						<span class="h-1.5 w-1.5 rounded-full bg-current animate-pulse"></span>
						{activeStatusPill}
					</span>
				</div>

				<!-- Global search (shown only on tabs without an inline search bar) -->
				{#if !tabHasInlineSearch}
					<div class="hidden xl:flex items-center flex-1 max-w-[340px] mx-2">
						<div class="relative w-full">
							<Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-on-surface-variant pointer-events-none" />
							<input
								bind:this={cmdSearchInput}
								type="text"
								aria-label="Global quick search"
								value={globalSearchValue}
								oninput={(e) => handleGlobalSearchInput((e.target as HTMLInputElement).value)}
								placeholder={globalSearchPlaceholder}
								class="w-full h-9 rounded-full bg-surface-container-high pl-10 pr-14 text-xs text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary"
							/>
							<kbd class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-surface-container-highest px-1.5 py-0.5 text-[10px] font-medium text-on-surface-variant">
								Ctrl K
							</kbd>
						</div>
					</div>
				{/if}

				<div class="flex items-center gap-1 sm:gap-2 shrink-0">
					<ThemeToggle />

					{#if currentTab !== 'cv-profile'}
						<button
							type="button"
							onclick={handleOpenUploadCv}
							class="state-layer h-10 w-10 sm:w-auto sm:px-4 rounded-full sm:border sm:border-outline text-primary sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
							title="Upload your PDF CV to get match scores"
							aria-label="Upload CV"
						>
							<UploadCloud class="h-5 w-5 sm:h-4.5 sm:w-4.5 shrink-0" />
							<span class="hidden sm:inline">Upload CV</span>
						</button>
					{/if}

					{#if currentTab === 'vibe-coders'}
						<button
							type="button"
							disabled={isLoadingVibe}
							onclick={() => loadVibeCodersData(true)}
							class="state-layer h-10 px-4 rounded-full bg-primary text-on-primary text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
							aria-label="Refresh live feed"
						>
							<RefreshCw class={`h-4.5 w-4.5 ${isLoadingVibe ? 'animate-spin' : ''}`} />
							<span class="hidden sm:inline">{isLoadingVibe ? 'Scanning…' : 'Refresh'}</span>
						</button>
					{:else if currentTab === 'remote-ma'}
						<button
							type="button"
							disabled={isLoadingRemoteMa}
							onclick={() => loadRemoteMaData(true)}
							class="state-layer h-10 px-4 rounded-full bg-primary text-on-primary text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
							aria-label="Refresh live feed"
						>
							<RefreshCw class={`h-4.5 w-4.5 ${isLoadingRemoteMa ? 'animate-spin' : ''}`} />
							<span class="hidden sm:inline">{isLoadingRemoteMa ? 'Scanning…' : 'Refresh'}</span>
						</button>
					{:else}
						<button
							type="button"
							disabled={isSyncingRadar}
							onclick={handleSyncRadar}
							class="state-layer h-10 px-4 rounded-full bg-primary text-on-primary text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
							aria-label="Scan job boards for new offers"
						>
							<RefreshCw class={`h-4.5 w-4.5 ${isSyncingRadar ? 'animate-spin' : ''}`} />
							<span class="hidden sm:inline">{isSyncingRadar ? 'Scanning…' : 'Scan now'}</span>
						</button>
					{/if}

					<!-- Account (mobile/tablet; desktop has the drawer card) -->
					<div class="flex lg:hidden items-center">
						{#if currentUser}
							<button
								type="button"
								onclick={() => (isAccountModalOpen = true)}
								class="h-10 w-10 rounded-full bg-primary-container text-on-primary-container text-sm font-semibold inline-flex items-center justify-center cursor-pointer"
								title="Account"
								aria-label="Account"
							>
								{userInitials}
							</button>
						{:else}
							<button
								type="button"
								onclick={() => openAuthModal('login')}
								class="state-layer h-10 w-10 rounded-full text-on-surface-variant inline-flex items-center justify-center cursor-pointer"
								aria-label="Sign in"
								title="Sign in"
							>
								<User class="h-5 w-5" />
							</button>
						{/if}
					</div>
				</div>
			</div>
		</header>

		<!-- Main Workspace Container -->
		<main class="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 pt-2 pb-28 lg:pb-10 space-y-6">
			{#if currentTab === 'radar' || currentTab === 'morocco'}
				<!-- Page header -->
				<div class="space-y-2 pt-2">
					<h1 class="text-[28px] sm:text-[36px] leading-tight font-normal text-on-surface">
						{currentTab === 'morocco' ? 'Morocco Tech Hub' : 'Opportunity Radar'}
					</h1>
					<p class="hidden sm:block max-w-2xl text-base text-on-surface-variant leading-relaxed">
						Stages PFE, junior roles and remote jobs open to Morocco, from {activeBoardsCount} job boards, matched to your CV.
					</p>
				</div>

				<!-- Key numbers: compact on mobile so jobs stay above the fold -->
				<div class="flex gap-2 sm:gap-3 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-4">
					<div class="shrink-0 min-w-[132px] rounded-[16px] bg-surface-container px-4 py-3 sm:py-4">
						<div class="text-xs sm:text-sm text-on-surface-variant">Jobs indexed</div>
						<div class="mt-1 text-2xl sm:text-[28px] leading-none font-medium text-on-surface num">{totalJobs}</div>
					</div>

					<div class="shrink-0 min-w-[132px] rounded-[16px] bg-surface-container px-4 py-3 sm:py-4">
						<div class="text-xs sm:text-sm text-on-surface-variant">Average match</div>
						{#if avgMatchScore !== null}
							<div class="mt-1 text-2xl sm:text-[28px] leading-none font-medium text-on-surface num">{avgMatchScore}%</div>
						{:else}
							<button
								type="button"
								onclick={handleOpenUploadCv}
								class="state-layer mt-1 -ml-1 h-8 px-2 rounded-full text-sm font-medium text-primary inline-flex items-center gap-1.5 cursor-pointer"
							>
								<UploadCloud class="h-4 w-4" />
								Upload CV
							</button>
						{/if}
					</div>

					<div class="shrink-0 min-w-[132px] rounded-[16px] bg-surface-container px-4 py-3 sm:py-4">
						<div class="text-xs sm:text-sm text-on-surface-variant">Job boards</div>
						<div class="mt-1 text-2xl sm:text-[28px] leading-none font-medium text-on-surface num">{activeBoardsCount}</div>
					</div>

					<div class="shrink-0 min-w-[132px] rounded-[16px] bg-surface-container px-4 py-3 sm:py-4">
						<div class="text-xs sm:text-sm text-on-surface-variant">In your tracker</div>
						<div class="mt-1 text-2xl sm:text-[28px] leading-none font-medium text-on-surface num">{applications.length}</div>
					</div>
				</div>
			{/if}

		<!-- TAB 1 & 2: RADAR FEED & MOROCCO HUB -->
		{#if currentTab === 'radar' || currentTab === 'morocco'}
			<div class="space-y-4">
				<!-- Filter Bar -->
				<div>
					<FilterBar
						{searchQuery}
						{selectedDomain}
						{selectedContract}
						{selectedDate}
						{isFreshOnly}
						totalCount={displayedJobs.length}
						{internCount}
						{juniorCount}
						isSyncing={isSyncingRadar}
						providerCount={activeBoardsCount}
						onSearchChange={handleSearchChange}
						onDomainChange={handleDomainChange}
						onContractChange={handleContractChange}
						onDateChange={handleDateChange}
						onFreshToggle={(f) => (isFreshOnly = f)}
						onSync={handleSyncRadar}
					/>
				</div>

				<!-- Jobs Feed -->
				{#if isLoadingJobs}
					<div class="space-y-3">
						{#each Array(4) as _}
							<div class="h-32 rounded-[16px] bg-surface-container-low animate-pulse"></div>
						{/each}
					</div>
				{:else if displayedJobs.length > 0}
					<div class="space-y-3">
						{#each displayedJobs as job (job.id)}
							<JobCard
								{job}
								isSaved={savedJobIds.has(job.id)}
								showMatchScore={hasCvProfile}
								onSelect={(j) => (selectedJobForDrawer = j)}
								onSave={handleSaveJob}
							/>
						{/each}
					</div>
				{:else}
					<div class="rounded-[28px] bg-surface-container-low p-12 text-center space-y-3">
						<Radar class="h-10 w-10 text-on-surface-variant mx-auto" />
						<h3 class="text-lg font-medium text-on-surface">No opportunities match current criteria</h3>
						<p class="text-xs text-text-3 max-w-sm mx-auto">
							Try adjusting your filters or date cutoff, or run an autonomous radar sweep to discover new roles.
						</p>
						<button
							type="button"
							onclick={() => {
								searchQuery = '';
								selectedDomain = 'all';
								selectedContract = 'all';
								selectedDate = 'all';
								isFreshOnly = false;
								loadJobsData();
							}}
							class="state-layer h-10 px-5 rounded-full bg-secondary-container text-on-secondary-container text-sm font-medium cursor-pointer"
						>
							Reset filters
						</button>
					</div>
				{/if}
			</div>

		<!-- TAB 2.5: REMOTE FROM MOROCCO (ENTRY-LEVEL IT & NO-DEGREE ACCESSIBLE) -->
		{:else if currentTab === 'remote-ma'}
			<div class="space-y-4">
				<!-- Intro Banner -->
				<div class="rounded-[28px] bg-surface-container-low p-4 sm:p-6 flex items-start justify-between gap-4 flex-wrap">
					<div class="space-y-1.5 max-w-2xl">
						<div class="flex items-center gap-2 flex-wrap">
							<span class="inline-flex items-center gap-1.5 h-7 rounded-[8px] bg-success-container px-2.5 text-xs font-medium text-on-success-container">
								<CheckCircle2 class="h-3 w-3" />
								<span>Morocco-Eligible Filter Active</span>
							</span>
							<span class="hidden sm:inline text-xs text-on-surface-variant">
								US / UK / EU-only & 5+ yr Senior listings automatically excluded
							</span>
						</div>
						<h1 class="text-[20px] sm:text-[32px] leading-tight font-normal text-on-surface">
							Remote From Morocco — Entry-Level IT & Accessible No-Degree Roles
						</h1>
						<p class="hidden sm:block text-sm sm:text-base text-on-surface-variant leading-relaxed">
							Live Worldwide & EMEA remote roles accepting applicants from Morocco — covering Junior IT / QA / Helpdesk as well as accessible no-strict-requirement remote fields (Customer Support, AI Rater, Virtual Assistant, Data Entry, Content & Bilingual FR/EN/AR).
						</p>
					</div>
				</div>

				<!-- Category & Track Filter Bar -->
				<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
					<div class="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible">
						{#each [
							{ id: 'all', label: 'All Remote MA', count: remoteMaStats.total },
							{ id: 'it-entry', label: '💻 IT & Tech Entry', count: remoteMaStats.itEntryCount },
							{ id: 'no-exp', label: '✨ No-Degree / All Accessible', count: remoteMaStats.noExpCount },
							{ id: 'support', label: '🎧 Customer Support', count: remoteMaStats.byCategory.support },
							{ id: 'va-admin', label: '📋 VA & Admin / Data Entry', count: remoteMaStats.byCategory.vaAdmin },
							{ id: 'ai-data', label: '🤖 AI Rater & Data', count: remoteMaStats.byCategory.aiData },
							{ id: 'content-sales', label: '✍️ Content, Social & SDR', count: remoteMaStats.byCategory.contentSales }
						] as pill}
							<button
								type="button"
								onclick={() => selectRemoteMaTrack(pill.id)}
								class={`state-layer h-8 px-3 rounded-[8px] border text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
									remoteMaTrack === pill.id
										? 'bg-secondary-container border-transparent text-on-secondary-container'
										: 'border-outline-variant text-on-surface-variant'
								}`}
							>
								<span>{pill.label}</span>
								<span class={`rounded px-1 text-[11px] opacity-80`}>
									{pill.count}
								</span>
							</button>
						{/each}
					</div>

					<div class="flex items-center gap-2 flex-wrap">
						<div class="relative flex-1 min-w-[200px]">
							<Search class="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-on-surface-variant" />
							<input
								type="text"
								value={remoteMaQuery}
								oninput={(e) => handleRemoteMaSearch((e.target as HTMLInputElement).value)}
								placeholder="Search e.g. French, Support, Junior React, Virtual Assistant, QA, Rater..."
								class="w-full h-12 rounded-full bg-surface-container-high pl-11 pr-4 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary"
							/>
						</div>

						<button
							type="button"
							onclick={() => { remoteMaFreshOnly = !remoteMaFreshOnly; loadRemoteMaData(false); }}
							class={`state-layer h-8 px-3 rounded-[8px] border text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
								remoteMaFreshOnly
									? 'bg-secondary-container border-transparent text-on-secondary-container'
									: 'border-outline-variant text-on-surface-variant'
							}`}
						>
							<Sparkles class="h-3.5 w-3.5" />
							<span>Fresh Only</span>
						</button>
					</div>
				</div>

				<!-- Remote MA Jobs List -->
				{#if isLoadingRemoteMa}
					<div class="space-y-3">
						{#each Array(4) as _}
							<div class="h-32 rounded-[16px] bg-surface-container-low animate-pulse"></div>
						{/each}
					</div>
				{:else if remoteMaJobs.length > 0}
					<div class="space-y-3">
						{#each remoteMaJobs as job (job.id)}
							<JobCard
								{job}
								isSaved={savedJobIds.has(job.id)}
								onSelect={(j) => (selectedJobForDrawer = j)}
								onSave={handleSaveJob}
							/>
						{/each}
					</div>
				{:else}
					<div class="rounded-[16px] bg-surface-container p-12 text-center space-y-3">
						<Globe class="h-8 w-8 text-text-3 mx-auto" />
						<h3 class="text-base font-medium text-on-surface">No Remote MA roles match this filter</h3>
						<p class="text-xs text-text-3 max-w-sm mx-auto">
							Try switching to "All Remote MA" or clearing the search box to see all Worldwide & EMEA openings.
						</p>
						<button
							type="button"
							onclick={() => {
								remoteMaTrack = 'all';
								remoteMaQuery = '';
								remoteMaFreshOnly = false;
								loadRemoteMaData(false);
							}}
							class="h-8 px-3 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs font-medium cursor-pointer"
						>
							Show All Remote MA Roles
						</button>
					</div>
				{/if}
			</div>

		<!-- TAB 2.6: VIBE CODERS (AI-NATIVE BUILDERS, AGENTS, N8N AUTOMATION & NO-CODE MVPS) -->
		{:else if currentTab === 'vibe-coders' && isAdmin}
			<div class="space-y-4">
				<!-- Intro Banner (Carbon & Teal Accent) -->
				<div class="rounded-[28px] bg-surface-container-low p-4 sm:p-6 flex items-start justify-between gap-4 flex-wrap">
					<div class="space-y-1.5 max-w-2xl">
						<div class="flex items-center gap-2 flex-wrap">
							<span class="inline-flex items-center gap-1.5 h-7 rounded-[8px] bg-tertiary-container px-2.5 text-xs font-medium text-on-tertiary-container">
								<Wand2 class="h-3 w-3" />
								<span>7 Live Feeds Active</span>
							</span>
							<span class="text-xs text-on-surface-variant">
								{vibeStats.jobsCount} Remote Jobs · {vibeStats.gigsCount} Freelance Gigs · {vibeStats.moroccoOkCount} Morocco/Worldwide OK
							</span>
						</div>
						<h1 class="text-[20px] sm:text-[32px] leading-tight font-normal text-on-surface">
							Vibe Coders Hub — AI-Native Builders, AI Agents, n8n Automation & Rapid MVPs
						</h1>
						<p class="hidden sm:block text-sm sm:text-base text-on-surface-variant leading-relaxed">
							Live roles & freelance briefs specifically looking for builders shipping fast with Cursor, Claude Code, Lovable, Bolt, Supabase, LangGraph / AI Agents, n8n / Make.com, Webflow, Framer & Bubble. Click any listing for Deep Scan, Tailored CV & Pro Cold Email.
						</p>
					</div>
				</div>

				<!-- Track, Work Type & Tool Filter Panel -->
				<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
					<!-- Track Pills -->
					<div class="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible">
						{#each [
							{ id: 'all', label: 'All Vibe', count: vibeStats.total },
							{ id: 'ai-coding', label: 'AI-Native / Cursor', count: vibeStats.byTrack.aiCoding },
							{ id: 'ai-agents', label: 'AI Agents & Prompt Apps', count: vibeStats.byTrack.aiAgents },
							{ id: 'automation', label: 'n8n / Make Automation', count: vibeStats.byTrack.automation },
							{ id: 'nocode-mvp', label: 'No-Code / Fast MVPs', count: vibeStats.byTrack.nocodeMvp }
						] as pill (pill.id)}
							<button
								type="button"
								onclick={() => selectVibeTrack(pill.id)}
								class={`state-layer h-8 px-3 rounded-[8px] border text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
									vibeTrack === pill.id
										? 'bg-secondary-container border-transparent text-on-secondary-container'
										: 'border-outline-variant text-on-surface-variant'
								}`}
							>
								<span>{pill.label}</span>
								<span class={`rounded px-1 text-[11px] ${vibeTrack === pill.id ? 'bg-on-secondary-container/15 text-on-secondary-container' : 'bg-surface-1 text-text-3'}`}>
									{pill.count}
								</span>
							</button>
						{/each}
					</div>

					<!-- Search + Work Type + Morocco OK + Fresh -->
					<div class="flex items-center gap-2 flex-wrap">
						<div class="relative flex-1 min-w-[200px]">
							<Search class="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-on-surface-variant" />
							<input
								type="text"
								value={vibeQuery}
								oninput={(e) => handleVibeSearch((e.target as HTMLInputElement).value)}
								placeholder="Search Cursor, Claude Code, Lovable, n8n, Supabase, AI Agent, Webflow..."
								class="w-full h-12 rounded-full bg-surface-container-high pl-11 pr-4 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary"
							/>
						</div>

						<!-- Work Type Switcher -->
						<div class="inline-flex rounded-[12px] bg-surface-container-high p-0.5 text-xs">
							{#each [
								{ id: 'all', label: 'All' },
								{ id: 'job', label: `Jobs (${vibeStats.jobsCount})` },
								{ id: 'gig', label: `Gigs (${vibeStats.gigsCount})` }
							] as wt (wt.id)}
								<button
									type="button"
									onclick={() => selectVibeWorkType(wt.id)}
									class={`h-7 px-2.5 rounded-full font-medium transition-colors cursor-pointer ${
										vibeWorkType === wt.id
											? 'bg-secondary-container text-on-secondary-container font-semibold'
											: 'text-text-2 hover:text-text-1'
									}`}
								>
									{wt.label}
								</button>
							{/each}
						</div>

						<button
							type="button"
							onclick={() => { vibeMoroccoOnly = !vibeMoroccoOnly; loadVibeCodersData(false); }}
							class={`state-layer h-8 px-3 rounded-[8px] border text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
								vibeMoroccoOnly
									? 'bg-secondary-container border-transparent text-on-secondary-container'
									: 'border-outline-variant text-on-surface-variant'
							}`}
						>
							<CheckCircle2 class="h-3.5 w-3.5" />
							<span>Morocco / Worldwide OK</span>
						</button>

						<button
							type="button"
							onclick={() => { vibeFreshOnly = !vibeFreshOnly; loadVibeCodersData(false); }}
							class={`state-layer h-8 px-3 rounded-[8px] border text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
								vibeFreshOnly
									? 'bg-secondary-container border-transparent text-on-secondary-container'
									: 'border-outline-variant text-on-surface-variant'
							}`}
						>
							<Sparkles class="h-3.5 w-3.5" />
							<span>Fresh Only</span>
						</button>
					</div>

					<!-- Clickable Trending Vibe Tools Strip -->
					{#if vibeStats.topTools && vibeStats.topTools.length > 0}
						<div class="flex items-center gap-1.5 flex-wrap pt-1 border-t border-border/60">
							<span class="text-[11px] text-text-3 mr-1">
								Vibe Stack:
							</span>
							{#each vibeStats.topTools as toolItem (toolItem.name)}
								<button
									type="button"
									onclick={() => toggleVibeTool(toolItem.name)}
									class={`h-6 px-2 rounded-full border text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer ${
										vibeToolFilter === toolItem.name
											? 'bg-secondary-container border-transparent text-on-secondary-container'
											: 'bg-surface-2/80 border-border text-text-2 hover:border-teal-400/45 hover:text-teal-300'
									}`}
								>
									<span>{toolItem.name}</span>
									<span class="text-xs text-on-surface-variant">{toolItem.count}</span>
								</button>
							{/each}
							{#if vibeToolFilter}
								<button
									type="button"
									onclick={() => toggleVibeTool(vibeToolFilter)}
									class="h-6 px-2 rounded-full text-[11px] text-teal-300 hover:underline cursor-pointer"
								>
									Clear ×
								</button>
							{/if}
						</div>
					{/if}
				</div>

				<!-- Vibe Coders Jobs & Gigs List -->
				{#if isLoadingVibe}
					<div class="space-y-3">
						{#each Array(4) as _}
							<div class="h-32 rounded-[16px] bg-surface-container-low animate-pulse"></div>
						{/each}
					</div>
				{:else if vibeJobs.length > 0}
					<div class="space-y-3">
						{#each vibeJobs as job, idx (`${job.id}-${idx}`)}
							<JobCard
								{job}
								isSaved={savedJobIds.has(job.id)}
								onSelect={(j) => (selectedJobForDrawer = j)}
								onSave={handleSaveJob}
							/>
						{/each}
					</div>
				{:else}
					<div class="rounded-[16px] bg-surface-container p-12 text-center space-y-3">
						<Wand2 class="h-8 w-8 text-teal-400/70 mx-auto" />
						<h3 class="text-base font-medium text-on-surface">No Vibe Coder listings match this filter</h3>
						<p class="text-xs text-text-3 max-w-sm mx-auto">
							Try resetting the stack tool filter or switching back to "All Vibe" to browse all live AI-native builder roles & freelance gigs.
						</p>
						<button
							type="button"
							onclick={() => {
								vibeTrack = 'all';
								vibeWorkType = 'all';
								vibeMoroccoOnly = false;
								vibeToolFilter = '';
								vibeQuery = '';
								vibeFreshOnly = false;
								loadVibeCodersData(false);
							}}
							class="h-8 px-3 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs font-medium cursor-pointer"
						>
							Show All Vibe Coder Roles
						</button>
					</div>
				{/if}
			</div>

		<!-- TAB 2.5: FREELANCE INTELLIGENCE & COPILOT HUB -->
		{:else if currentTab === 'freelance' && isAdmin}
			<FreelanceHub
				isAuthenticated={Boolean(currentUser)}
				onRequireAuth={(reason, mode = 'login') => openAuthModal(mode, reason)}
			/>

		<!-- TAB 3: APPLICATION TRACKER (KANBAN) -->
		{:else if currentTab === 'tracker'}
			<TrackerBoard
				{applications}
				onRefresh={loadInitialUserData}
				onExploreRadar={() => switchTab('radar')}
			/>

		<!-- TAB 4: CV & MATCH PROFILE -->
		{:else if currentTab === 'cv-profile'}
			<div class="space-y-5">
				<div class="rounded-[16px] bg-surface-container p-5 sm:p-6 flex items-start justify-between gap-4 flex-wrap">
					<div class="space-y-1">
						<h1 class="text-xl sm:text-2xl font-semibold tracking-tight text-text-1">Engineering Match DNA & CV Profile</h1>
						<p class="text-xs text-text-2">
							Your verified profile powers the coordinate-aware matcher and strict non-hallucinating CV studio.
						</p>
					</div>

					<button
						type="button"
						onclick={() => (isUploadModalOpen = true)}
						class="h-9 px-4 rounded-full bg-brand-500 hover:bg-brand-400 text-[#0B0B0C] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors shadow-sm cursor-pointer"
					>
						<UploadCloud class="h-4 w-4" />
						<span>Upload & Replace CV</span>
					</button>
				</div>

				<!-- Profile Readiness Strip -->
				<div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
					<div class="rounded-[16px] bg-surface-container px-4 py-3.5 space-y-1">
						<span class="text-xs text-text-3 block">Candidate</span>
						<div class="text-base font-medium text-on-surface truncate">{currentUser?.fullName || profile?.fullName || 'Guest Profile'}</div>
						<div class="text-[11px] text-text-2 truncate" title={activeProfileTitle}>{activeProfileTitle || 'Upload CV to extract your title'}</div>
					</div>
					<div class="rounded-[16px] bg-surface-container px-4 py-3.5 space-y-1">
						<span class="text-xs text-text-3 block">Indexed Skills</span>
						<div class="flex items-center gap-2">
							<span class="text-xl font-semibold text-text-1 num">{userSkills.length}</span>
							<span class={`rounded-[8px] px-1.5 py-0.5 text-xs whitespace-nowrap ${userSkills.length >= 6 ? 'bg-emerald-500/14 text-emerald-400' : 'bg-brand-500/16 text-brand-300'}`}>
								{userSkills.length >= 6 ? 'Matcher Ready' : 'Upload PDF'}
							</span>
						</div>
					</div>
					<div class="rounded-[16px] bg-surface-container px-4 py-3.5 space-y-1">
						<span class="text-xs text-text-3 block">Strict ATS Mode</span>
						<div class="flex items-center gap-2">
							<span class="text-sm font-semibold text-emerald-400">Zero-Hallucination</span>
							<span class="rounded-[8px] bg-surface-3 px-1.5 py-0.5 text-xs text-text-2 whitespace-nowrap">Active</span>
						</div>
					</div>
				</div>

				<!-- Extracted Skills Matrix -->
				<div class="rounded-[16px] bg-surface-container p-5 space-y-3">
					<h2 class="text-xs font-semibold text-text-2">
						Extracted Technical Skills ({userSkills.length})
					</h2>
					<div class="flex items-center gap-1.5 flex-wrap">
						{#each userSkills as skill}
							<span class="rounded-[8px] bg-surface-2 border border-border px-2.5 py-1 text-xs text-text-1">
								{skill}
							</span>
						{:else}
							<div class="py-6 text-center text-xs text-text-3 w-full">
								No skills extracted yet. Upload your PDF resume to calibrate the matching radar.
							</div>
						{/each}
					</div>
				</div>

				<!-- Structured Experience & Education -->
				{#if profile?.structuredCv}
					<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
						<div class="rounded-[16px] bg-surface-container p-5 space-y-3">
							<h2 class="text-xs font-semibold text-text-2">
								Verified Experience
							</h2>
							{#each structuredExperience as exp}
								<div class="border-b border-border/50 pb-2.5 space-y-1 text-xs">
									<div class="flex items-center justify-between font-semibold text-text-1">
										<span>{exp.title}</span>
										<span class="text-[11px] text-text-3 font-normal">{exp.startDate || ''} – {exp.endDate || 'Present'}</span>
									</div>
									<span class="text-[11px] text-brand-400 block">{exp.company}</span>
								</div>
							{:else}
								<span class="text-xs text-text-3">No experience records.</span>
							{/each}
						</div>

						<div class="rounded-[16px] bg-surface-container p-5 space-y-3">
							<h2 class="text-xs font-semibold text-text-2">
								Education & Certifications
							</h2>
							{#each (profile.structuredCv.education || []) as edu}
								<div class="border-b border-border/50 pb-2.5 space-y-0.5 text-xs">
									<div class="flex items-center justify-between font-semibold text-text-1">
										<span>{edu.degree}</span>
										<span class="text-[11px] text-text-3 font-normal">{edu.year || ''}</span>
									</div>
									<span class="text-[11px] text-text-2 block">{edu.institution}</span>
								</div>
							{:else}
								<span class="text-xs text-text-3">No education records.</span>
							{/each}
						</div>
					</div>
				{:else}
					<div class="rounded-[16px] border border-dashed border-border-strong bg-surface-1/60 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
						<div class="space-y-1">
							<h2 class="text-base font-medium text-on-surface">Unlock Structured Experience, Projects & 1-Click Tailored PDFs</h2>
							<p class="text-xs text-text-2 max-w-xl leading-relaxed">
								Upload your PDF resume once so JobRadar extracts your exact timeline, projects, and education for zero-hallucination Tailored CV Studio exports and Deep Scan email pitches.
							</p>
						</div>
						<button
							type="button"
							onclick={() => (isUploadModalOpen = true)}
							class="h-8.5 px-3.5 rounded-full border border-brand-500/40 bg-brand-500/12 hover:bg-brand-500/20 text-brand-300 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
						>
							<UploadCloud class="h-3.5 w-3.5" />
							<span>Parse PDF Resume</span>
						</button>
					</div>
				{/if}
			</div>
		{:else if currentTab === 'admin' && currentUser?.role === 'admin'}
			<AdminDashboard />
		{/if}
		</main>
	</div>

	<!-- M3 navigation bar (mobile/tablet, < lg) -->
	<nav
		aria-label="Primary"
		class="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface-container pb-[env(safe-area-inset-bottom)]"
	>
		<div class="h-20 grid grid-cols-5">
			{#each mobileNavItems as item (item.id)}
				{@const active = item.id === 'more' ? isMoreTabActive || isMoreSheetOpen : currentTab === item.id}
				<button
					type="button"
					onclick={() => (item.id === 'more' ? (isMoreSheetOpen = !isMoreSheetOpen) : (isMoreSheetOpen = false, switchTab(item.id as ActiveTab)))}
					aria-current={active && item.id !== 'more' ? 'page' : undefined}
					aria-expanded={item.id === 'more' ? isMoreSheetOpen : undefined}
					class="group flex flex-col items-center justify-center gap-1 cursor-pointer"
				>
					<span
						class={`state-layer h-8 w-16 rounded-full inline-flex items-center justify-center transition-colors duration-200 ${
							active ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'
						}`}
					>
						<item.icon class="h-5 w-5" />
					</span>
					<span class={`text-xs ${active ? 'font-semibold text-on-surface' : 'font-medium text-on-surface-variant'}`}>
						{item.label}
					</span>
				</button>
			{/each}
		</div>
	</nav>

	<!-- "More" bottom sheet -->
	{#if isMoreSheetOpen}
		<button
			type="button"
			class="lg:hidden fixed inset-0 z-30 bg-black/40 cursor-default"
			aria-label="Close menu"
			onclick={() => (isMoreSheetOpen = false)}
		></button>
		<div
			role="dialog"
			aria-label="More sections"
			class="lg:hidden fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 rounded-t-[28px] bg-surface-container-low px-3 pt-3 pb-4 elevation-2"
		>
			<div class="mx-auto mb-3 h-1 w-8 rounded-full bg-outline-variant" aria-hidden="true"></div>
			{#each moreSheetItems as item (item.id)}
				<button
					type="button"
					onclick={() => {
						isMoreSheetOpen = false;
						switchTab(item.id);
					}}
					class={`state-layer w-full h-14 px-4 rounded-full flex items-center gap-4 text-base cursor-pointer ${
						currentTab === item.id ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'text-on-surface'
					}`}
				>
					<item.icon class="h-5 w-5 shrink-0" />
					<span class="flex-1 text-left">{item.label}</span>
					<span class="text-sm text-on-surface-variant">{item.hint}</span>
				</button>
			{/each}
		</div>
	{/if}

	<!-- Slide-Over Job Detail Drawer -->
	<JobDrawer
		job={selectedJobForDrawer}
		isSaved={selectedJobForDrawer ? savedJobIds.has(selectedJobForDrawer.id) : false}
		isAuthenticated={!!currentUser}
		showMatchScore={hasCvProfile}
		onClose={() => (selectedJobForDrawer = null)}
		onSave={handleSaveJob}
		onOpenCvStudio={handleOpenCvStudio}
		onRequireAuth={(reason, mode = 'login') => openAuthModal(mode, reason)}
		onApplicationSent={() => loadInitialUserData()}
		onOpenGmailSettings={() => openAccountModal('gmail')}
	/>

	<!-- Tailored CV Studio Modal -->
	<CvStudioModal
		job={selectedJobForStudio}
		{profile}
		onClose={() => (selectedJobForStudio = null)}
	/>

	<!-- Upload CV Modal -->
	<CvUploadModal
		isOpen={isUploadModalOpen}
		{profile}
		onClose={() => (isUploadModalOpen = false)}
		onProfileUpdated={(p) => {
			profile = p;
			loadJobsData();
		}}
	/>

	<!-- Authentication Modal -->
	<AuthModal
		isOpen={isAuthModalOpen}
		initialMode={authModalMode}
		reason={authModalReason}
		onClose={() => {
			isAuthModalOpen = false;
			authModalReason = '';
			pendingAuthAction = null;
		}}
		onAuthSuccess={async (user) => {
			const action = pendingAuthAction;
			pendingAuthAction = null;
			authModalReason = '';
			currentUser = user;
			await loadInitialUserData();
			loadJobsData();
			if (action) action();
		}}
	/>

	<!-- Account API Keys, Security & Active Sessions Modal -->
	<AccountModal
		isOpen={isAccountModalOpen}
		user={currentUser}
		initialTab={accountModalTab}
		onClose={() => (isAccountModalOpen = false)}
		onApiKeysUpdated={(s) => (apiKeyStatus = s)}
		onSignedOut={() => {
			clearLocalSessionState();
			loadJobsData();
		}}
	/>
</div>
