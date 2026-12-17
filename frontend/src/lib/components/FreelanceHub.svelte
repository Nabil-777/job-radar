<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		fetchFreelanceRadar,
		fetchFreelanceAccounts,
		saveFreelanceAccount,
		deleteFreelanceAccount,
		analyzeFreelanceBrief,
		submitFreelancerBid,
		fetchFreelanceProposals,
		saveFreelanceProposal,
		updateFreelanceProposalStatus,
		deleteFreelanceProposal,
		fetchFreelancePlaybook,
		fetchFreelanceAlerts,
		saveFreelanceAlerts,
		testFreelanceAlert,
		scanFreelanceAlertsNow,
		auditFreelanceProfile,
		requestProposalFollowUp,
		fetchFreelanceDailyPlan,
		ApiAuthError,
		type FreelancePlatform,
		type PlatformLauncher,
		type FreelanceProject,
		type FreelanceAccount,
		type BriefAnalysisResponse,
		type FreelanceProposalRecord,
		type FreelanceAlertSettings,
		type FreelancePlaybook,
		type ProfileAuditResult
	} from '#lib/api.js';
	import {
		Briefcase,
		Zap,
		Bell,
		BookOpen,
		Link2,
		Search,
		RefreshCw,
		Copy,
		Check,
		Send,
		ShieldCheck,
		ExternalLink,
		Sparkles,
		AlertTriangle,
		CheckCircle2,
		Lock,
		Trash2,
		Play,
		Clock,
		DollarSign,
		Users
	} from 'lucide-svelte';

	interface Props {
		isAuthenticated?: boolean;
		onRequireAuth?: (reason: string, mode?: 'login' | 'register') => void;
	}

	let { isAuthenticated = false, onRequireAuth }: Props = $props();

	type SubTab = 'radar' | 'playbook' | 'accounts' | 'alerts';
	let activeSubTab = $state<SubTab>('radar');

	// Multi-Platform High-Win-Chance Radar state
	let radarQuery = $state<string>('');
	let radarPlatform = $state<string>('all');
	let radarOnlyHighChance = $state<boolean>(false);
	let radarOnlyLinked = $state<boolean>(false);
	let radarMaxBids = $state<number | ''>(25);
	let radarMaxAge = $state<number | ''>('');
	let radarMinBudget = $state<number | ''>('');
	let radarProjects = $state<FreelanceProject[]>([]);
	let radarTotalFetched = $state<number>(0);
	let radarHighChanceCount = $state<number>(0);
	let radarByPlatform = $state<Record<string, number>>({});
	let radarLaunchers = $state<PlatformLauncher[]>([]);
	let isLoadingRadar = $state<boolean>(false);

	// Brief Analyzer & Official Bid Copilot state
	let briefMode = $state<'project' | 'paste'>('project');
	let selectedProject = $state<FreelanceProject | null>(null);
	let briefPlatform = $state<FreelancePlatform>('upwork');
	let briefTitle = $state<string>('');
	let briefDescription = $state<string>('');
	let briefBudgetLabel = $state<string>('');
	let briefBidCount = $state<string>('');
	let briefPaymentVerified = $state<boolean>(true);
	let briefClientHireRate = $state<string>('65');
	let briefCustomNotes = $state<string>('');
	let briefLanguage = $state<'auto' | 'en' | 'fr'>('auto');
	let analysis = $state<BriefAnalysisResponse | null>(null);
	let editableProposal = $state<string>('');
	let isAnalyzing = $state<boolean>(false);

	// Official Freelancer.com Bid fields
	let bidAmount = $state<number>(150);
	let bidDays = $state<number>(4);
	let bidMilestonePct = $state<number>(50);
	let isSubmittingBid = $state<boolean>(false);

	// Accounts & CRM state
	let accounts = $state<FreelanceAccount[]>([]);
	let proposals = $state<FreelanceProposalRecord[]>([]);
	let proposalStats = $state({ total: 0, submitted: 0, interviews: 0, won: 0, replyRate: 0, winRate: 0, avgDealScore: 0 });
	let isLoadingAccounts = $state<boolean>(false);

	// Connect Account Form
	let flOauthToken = $state<string>('');
	let flEnv = $state<'production' | 'sandbox'>('production');
	let flSaving = $state<boolean>(false);
	let quickPlatform = $state<FreelancePlatform>('upwork');
	let quickAccountStage = $state<'new' | 'growing' | 'established'>('new');
	let quickUrl = $state<string>('');
	let quickUsername = $state<string>('');
	let quickRate = $state<string>('');
	let quickCurrency = $state<string>('USD');
	let quickSaving = $state<boolean>(false);

	// Playbook & Profile Conversion Auditor state
	let playbook = $state<FreelancePlaybook | null>(null);
	let isLoadingPlaybook = $state<boolean>(false);
	let playbookPlatform = $state<'upwork' | 'fiverr' | 'malt' | 'freelancer'>('upwork');
	let auditPlatform = $state<FreelancePlatform>('upwork');
	let auditHeadline = $state<string>('');
	let auditBio = $state<string>('');
	let auditResult = $state<ProfileAuditResult | null>(null);
	let isAuditing = $state<boolean>(false);

	// Daily Action Plan & 48h Follow-Up Autopilot state
	let dailyActions = $state<Array<{ id: string; priority: string; title: string; detail: string }>>([]);
	let dueFollowUpsCount = $state<number>(0);
	let followUpMap = $state<Record<string, string>>({});
	let followUpLoadingId = $state<string>('');

	// Alerts state
	let alertSettings = $state<FreelanceAlertSettings | null>(null);
	let alertHistory = $state<Array<{ project_key: string; platform: string; title: string; url: string; sent_at: string }>>([]);
	let alertEnabled = $state<boolean>(false);
	let tgTokenInput = $state<string>('');
	let tgChatIdInput = $state<string>('');
	let dcWebhookInput = $state<string>('');
	let alertKeywordsInput = $state<string>('Next.js, NestJS, React, Node.js, TypeScript, Docker, PostgreSQL');
	let alertMinScore = $state<number>(60);
	let alertMaxBids = $state<number>(20);
	let alertMaxAge = $state<number>(30);
	let alertMinBudget = $state<number>(50);
	let isSavingAlerts = $state<boolean>(false);
	let isTestingAlert = $state<boolean>(false);
	let isScanningNow = $state<boolean>(false);
	let lastScanSummary = $state<string>('');

	// Copy helper feedback
	let copiedKey = $state<string>('');

	const freelancerAccount = $derived(accounts.find((a) => a.platform === 'freelancer') || null);
	const hasFreelancerApi = $derived(Boolean(freelancerAccount?.hasToken));

	function copyText(text: string, key: string, label = 'Copied to clipboard') {
		if (!text) return;
		navigator.clipboard.writeText(text);
		copiedKey = key;
		toast.success(label);
		setTimeout(() => {
			if (copiedKey === key) copiedKey = '';
		}, 1800);
	}

	async function loadRadar(refresh = false) {
		isLoadingRadar = true;
		try {
			const res = await fetchFreelanceRadar({
				q: radarQuery.trim() || undefined,
				platform: radarPlatform,
				highChance: radarOnlyHighChance,
				onlyLinked: radarOnlyLinked,
				maxBids: radarMaxBids,
				maxAgeMin: radarMaxAge,
				minBudgetUsd: radarMinBudget,
				limit: 40,
				refresh
			});
			radarProjects = res.projects || [];
			radarTotalFetched = res.totalFetched || radarProjects.length;
			radarHighChanceCount = res.highChanceCount || 0;
			radarByPlatform = res.byPlatform || {};
			radarLaunchers = res.launchers || [];
		} catch (err: any) {
			toast.error(err?.message || 'Could not load Multi-Platform Freelance Radar');
		} finally {
			isLoadingRadar = false;
		}
	}

	async function loadAccountsAndCrm() {
		if (!isAuthenticated) return;
		isLoadingAccounts = true;
		try {
			const [accs, crm] = await Promise.all([
				fetchFreelanceAccounts(),
				fetchFreelanceProposals()
			]);
			accounts = accs;
			proposals = crm.proposals || [];
			proposalStats = crm.stats;
		} catch (err) {
			if (err instanceof ApiAuthError) return;
			console.error(err);
		} finally {
			isLoadingAccounts = false;
		}
	}

	async function loadPlaybook() {
		if (!isAuthenticated) return;
		isLoadingPlaybook = true;
		try {
			const [pb, plan] = await Promise.all([
				fetchFreelancePlaybook(),
				fetchFreelanceDailyPlan().catch(() => null)
			]);
			playbook = pb;
			if (plan) {
				dailyActions = plan.dailyActions || [];
				dueFollowUpsCount = plan.dueFollowUps?.length || 0;
			}
		} catch (err: any) {
			if (err instanceof ApiAuthError) return;
			toast.error(err?.message || 'Failed to load Playbook');
		} finally {
			isLoadingPlaybook = false;
		}
	}

	async function handleRunProfileAudit() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to audit your freelance profile.');
			return;
		}
		isAuditing = true;
		auditResult = null;
		try {
			auditResult = await auditFreelanceProfile({
				platform: auditPlatform,
				currentHeadline: auditHeadline.trim(),
				currentBio: auditBio.trim()
			});
			toast.success(`Profile Audit complete: ${auditResult.profileScore}/100`);
		} catch (err: any) {
			toast.error(err?.message || 'Profile audit failed');
		} finally {
			isAuditing = false;
		}
	}

	async function handleGenerateFollowUp(propId: string) {
		followUpLoadingId = propId;
		try {
			const res = await requestProposalFollowUp(propId);
			followUpMap = { ...followUpMap, [propId]: res.followUpMessage };
			toast.success('48h follow-up message ready — copy & send!');
		} catch (err: any) {
			toast.error(err?.message || 'Could not generate follow-up');
		} finally {
			followUpLoadingId = '';
		}
	}

	async function loadAlerts() {
		if (!isAuthenticated) return;
		try {
			const res = await fetchFreelanceAlerts();
			alertSettings = res.settings;
			alertHistory = res.history || [];
			alertEnabled = res.settings.enabled;
			tgChatIdInput = res.settings.telegramChatId || '';
			alertKeywordsInput = (res.settings.keywords || []).join(', ');
			alertMinScore = res.settings.minMatchScore;
			alertMaxBids = res.settings.maxBidCount;
			alertMaxAge = res.settings.maxAgeMinutes;
			alertMinBudget = res.settings.minBudgetUsd;
		} catch (err) {
			if (err instanceof ApiAuthError) return;
			console.error(err);
		}
	}

	function selectRadarProject(p: FreelanceProject) {
		selectedProject = p;
		briefMode = 'project';
		briefPlatform = p.platform;
		briefLanguage = (p.platform === 'codeur' || p.platform === 'malt' || p.platform === 'comeup') ? 'fr' : 'auto';
		briefTitle = p.title;
		briefDescription = p.description;
		briefBudgetLabel = p.budgetLabel;
		bidAmount = p.suggestedBid.amount;
		bidDays = p.suggestedBid.deliveryDays;
		bidMilestonePct = p.suggestedBid.milestonePct;
		runAnalyzeBrief(p);
	}

	async function runAnalyzeBrief(projectOverride?: FreelanceProject) {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to score client briefs, generate Sniper Proposals, and submit official bids.');
			return;
		}
		const targetTitle = projectOverride?.title || briefTitle.trim();
		const targetDesc = projectOverride?.description || briefDescription.trim();
		if (!targetTitle && !targetDesc) {
			toast.error('Enter or select a project brief first.');
			return;
		}

		isAnalyzing = true;
		analysis = null;
		try {
			const effectivePlatform = projectOverride ? projectOverride.platform : briefPlatform;
			const res = await analyzeFreelanceBrief({
				platform: effectivePlatform,
				title: targetTitle || targetDesc.slice(0, 80),
				description: targetDesc,
				budgetLabel: projectOverride?.budgetLabel || briefBudgetLabel,
				budgetMin: projectOverride?.budgetMin || 0,
				budgetMax: projectOverride?.budgetMax || 0,
				currencyCode: projectOverride?.currencyCode || 'USD',
				currencySign: projectOverride?.currencySign || '$',
				exchangeRate: projectOverride?.exchangeRate || 1,
				type: projectOverride?.type || 'fixed',
				bidCount: projectOverride ? projectOverride.bidCount : (briefBidCount ? Number(briefBidCount) : null),
				ageMinutes: projectOverride ? projectOverride.ageMinutes : null,
				paymentVerified: !projectOverride && briefPlatform === 'upwork' ? briefPaymentVerified : undefined,
				clientHireRate: !projectOverride && briefPlatform === 'upwork' && briefClientHireRate ? Number(briefClientHireRate) : undefined,
				skills: projectOverride?.skills || [],
				language: (effectivePlatform === 'codeur' || effectivePlatform === 'malt') ? 'fr' : briefLanguage,
				customNotes: briefCustomNotes.trim()
			});
			analysis = res;
			editableProposal = res.proposal;
			bidAmount = res.suggestedBid.amount;
			bidDays = res.suggestedBid.deliveryDays;
			bidMilestonePct = res.suggestedBid.milestonePct;
		} catch (err: any) {
			if (err instanceof ApiAuthError) {
				onRequireAuth?.('Sign in to generate Sniper Proposals.');
				return;
			}
			toast.error(err?.message || 'Failed to analyze brief');
		} finally {
			isAnalyzing = false;
		}
	}

	async function handleOfficialFreelancerBid() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to submit an official Freelancer.com bid.');
			return;
		}
		if (!selectedProject?.externalProjectId) {
			toast.error('Select a live Freelancer.com project from the Radar list first.');
			return;
		}
		if (!hasFreelancerApi) {
			activeSubTab = 'accounts';
			toast.error('Connect your official Freelancer.com OAuth token first in Accounts.');
			return;
		}
		if (editableProposal.trim().length < 60) {
			toast.error('Write at least 60 characters tailored to the client brief before submitting.');
			return;
		}

		isSubmittingBid = true;
		try {
			const res = await submitFreelancerBid({
				projectId: selectedProject.externalProjectId,
				title: selectedProject.title,
				url: selectedProject.url,
				budgetLabel: selectedProject.budgetLabel,
				currency: selectedProject.currencyCode,
				amount: Number(bidAmount),
				period: Number(bidDays),
				milestonePercentage: Number(bidMilestonePct),
				description: editableProposal.trim(),
				dealScore: analysis?.dealScore ?? selectedProject.dealScore,
				verdict: analysis?.verdict ?? selectedProject.verdict
			});
			toast.success(`Official Freelancer.com bid submitted (Bid #${res.bid.externalBidId})!`);
			loadAccountsAndCrm();
		} catch (err: any) {
			toast.error(err?.message || 'Bid submission failed');
		} finally {
			isSubmittingBid = false;
		}
	}

	async function handleLogProposalCrm(status: 'Draft' | 'Submitted' = 'Submitted') {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to track proposals in your Freelance CRM.');
			return;
		}
		const title = selectedProject?.title || briefTitle.trim();
		if (!title) return;
		try {
			await saveFreelanceProposal({
				platform: selectedProject ? 'freelancer' : briefPlatform,
				externalProjectId: selectedProject ? String(selectedProject.externalProjectId) : '',
				title,
				url: selectedProject?.url || '',
				budgetLabel: selectedProject?.budgetLabel || briefBudgetLabel || analysis?.suggestedBid?.label || '',
				bidAmount: Number(bidAmount) || null,
				currency: selectedProject?.currencyCode || 'USD',
				deliveryDays: Number(bidDays) || null,
				milestonePct: Number(bidMilestonePct) || 50,
				proposalText: editableProposal,
				dealScore: analysis?.dealScore || 0,
				verdict: analysis?.verdict || 'CONSIDER',
				status
			});
			toast.success(`Saved to Freelance CRM (${status})`);
			loadAccountsAndCrm();
		} catch (err: any) {
			toast.error(err?.message || 'Failed to save proposal');
		}
	}

	async function handleConnectFreelancerOAuth() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to connect your Freelancer.com Official API.');
			return;
		}
		if (!flOauthToken.trim()) {
			toast.error('Paste your official Freelancer.com OAuth token (freelancer-oauth-v1).');
			return;
		}
		flSaving = true;
		try {
			const res = await saveFreelanceAccount({
				platform: 'freelancer',
				oauthToken: flOauthToken.trim(),
				apiEnvironment: flEnv
			});
			flOauthToken = '';
			toast.success(`Verified Freelancer.com API (${res.account.username || res.account.externalUserId})!`);
			await loadAccountsAndCrm();
			loadPlaybook();
		} catch (err: any) {
			toast.error(err?.message || 'Freelancer.com OAuth verification failed');
		} finally {
			flSaving = false;
		}
	}

	async function handleSaveQuickAccount() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to link your freelance accounts.');
			return;
		}
		quickSaving = true;
		try {
			await saveFreelanceAccount({
				platform: quickPlatform,
				profileUrl: quickUrl.trim(),
				username: quickUsername.trim(),
				hourlyRate: quickRate ? Number(quickRate) : null,
				currency: quickCurrency,
				meta: { accountStage: quickAccountStage }
			});
			toast.success(`Linked ${quickPlatform.toUpperCase()} (${quickAccountStage === 'new' ? '0 reviews' : quickAccountStage === 'growing' ? '1-5 reviews' : '5+ reviews'}) — Win-Chance Radar recalibrated!`);
			quickUrl = '';
			quickUsername = '';
			quickRate = '';
			await loadAccountsAndCrm();
			loadRadar(false);
			loadPlaybook();
		} catch (err: any) {
			toast.error(err?.message || 'Could not save account');
		} finally {
			quickSaving = false;
		}
	}

	async function handleDisconnectAccount(platform: FreelancePlatform) {
		try {
			await deleteFreelanceAccount(platform);
			toast.success(`Disconnected ${platform}`);
			await loadAccountsAndCrm();
			loadPlaybook();
		} catch (err: any) {
			toast.error(err?.message || 'Failed to disconnect');
		}
	}

	async function handleStatusChange(id: string, status: 'Draft' | 'Submitted' | 'Interview' | 'Won' | 'Lost') {
		try {
			await updateFreelanceProposalStatus(id, status);
			loadAccountsAndCrm();
		} catch (err: any) {
			toast.error(err?.message || 'Failed to update status');
		}
	}

	async function handleDeleteProposal(id: string) {
		try {
			await deleteFreelanceProposal(id);
			loadAccountsAndCrm();
		} catch (err: any) {
			toast.error(err?.message || 'Failed to delete');
		}
	}

	async function handleSaveAlerts() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to configure Telegram & Discord Sniper Alerts.');
			return;
		}
		isSavingAlerts = true;
		try {
			const keywords = alertKeywordsInput.split(',').map((s) => s.trim()).filter(Boolean);
			await saveFreelanceAlerts({
				enabled: alertEnabled,
				telegramBotToken: tgTokenInput.trim() || undefined,
				telegramChatId: tgChatIdInput.trim(),
				discordWebhookUrl: dcWebhookInput.trim() || undefined,
				keywords,
				minMatchScore: Number(alertMinScore),
				maxBidCount: Number(alertMaxBids),
				maxAgeMinutes: Number(alertMaxAge),
				minBudgetUsd: Number(alertMinBudget)
			});
			tgTokenInput = '';
			dcWebhookInput = '';
			toast.success('Sniper Alert settings saved securely!');
			await loadAlerts();
		} catch (err: any) {
			toast.error(err?.message || 'Failed to save alert settings');
		} finally {
			isSavingAlerts = false;
		}
	}

	async function handleTestAlert() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to test Telegram & Discord alerts.');
			return;
		}
		isTestingAlert = true;
		try {
			const res = await testFreelanceAlert({
				telegramBotToken: tgTokenInput.trim() || undefined,
				telegramChatId: tgChatIdInput.trim() || undefined,
				discordWebhookUrl: dcWebhookInput.trim() || undefined
			});
			const channels = [
				res.delivery?.telegram?.ok ? 'Telegram' : '',
				res.delivery?.discord?.ok ? 'Discord' : ''
			].filter(Boolean);
			toast.success(`Test Sniper Alert delivered to ${channels.join(' & ') || 'your channel'}!`);
		} catch (err: any) {
			toast.error(err?.message || 'Test alert failed');
		} finally {
			isTestingAlert = false;
		}
	}

	async function handleScanNow() {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to run a Freelance Sniper scan.');
			return;
		}
		isScanningNow = true;
		lastScanSummary = '';
		try {
			const res = await scanFreelanceAlertsNow(false);
			lastScanSummary = `Scanned ${res.scanned} live projects · ${res.matched} matched your sniper filters · ${res.sent} new alert(s) dispatched.`;
			toast.success(lastScanSummary);
			await loadAlerts();
		} catch (err: any) {
			toast.error(err?.message || 'Scan failed');
		} finally {
			isScanningNow = false;
		}
	}

	function switchSubTab(tab: SubTab) {
		activeSubTab = tab;
		if (tab === 'playbook' && !playbook && isAuthenticated) loadPlaybook();
		if (tab === 'accounts' && isAuthenticated) loadAccountsAndCrm();
		if (tab === 'alerts' && isAuthenticated) loadAlerts();
	}

	let lastAuthedSynced = false;
	onMount(() => {
		loadRadar(false);
		if (isAuthenticated) {
			lastAuthedSynced = true;
			loadAccountsAndCrm();
			loadPlaybook();
			loadAlerts();
		}
	});

	$effect(() => {
		const authed = isAuthenticated;
		untrack(() => {
			if (authed && !lastAuthedSynced) {
				lastAuthedSynced = true;
				loadAccountsAndCrm();
				loadPlaybook();
				loadAlerts();
			} else if (!authed) {
				lastAuthedSynced = false;
			}
		});
	});
</script>

<div class="space-y-4">
	<!-- Top Banner & Sub-Tab Switcher -->
	<div class="rounded-[10px] border border-border bg-surface-1 p-4 space-y-3">
		<div class="flex items-start justify-between gap-3 flex-wrap">
			<div class="space-y-1">
				<div class="flex items-center gap-2 flex-wrap">
					<Briefcase class="h-4 w-4 text-amber-400" />
					<h2 class="text-sm font-semibold text-text-1 tracking-tight">
						Freelance Intelligence & Sniper Copilot
					</h2>
					<span class="rounded bg-emerald-500/12 border border-emerald-500/25 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
						Official Freelancer.com API + ToS-Safe Upwork/Fiverr/Malt Copilot
					</span>
				</div>
				<p class="text-xs text-text-3 leading-relaxed max-w-3xl">
					Snipe fresh low-competition projects on Freelancer.com via official OAuth API, score &amp; draft high-converting Upwork/Fiverr/Malt proposals without risking account bans, copy your personalized launch playbook, and get instant Telegram/Discord pings.
				</p>
			</div>

			<div class="flex items-center gap-2 flex-wrap text-[11px] font-mono">
				<span class="rounded-[6px] border border-border bg-surface-2 px-2.5 py-1 text-text-2">
					API: <strong class={hasFreelancerApi ? 'text-emerald-400' : 'text-amber-300'}>{hasFreelancerApi ? 'Freelancer OAuth Live' : 'Public Read-Only'}</strong>
				</span>
				<span class="rounded-[6px] border border-border bg-surface-2 px-2.5 py-1 text-text-2">
					Alerts: <strong class={alertSettings?.enabled ? 'text-emerald-400' : 'text-text-3'}>{alertSettings?.enabled ? 'Armed (5m)' : 'Paused'}</strong>
				</span>
			</div>
		</div>

		<!-- Sub-Tabs -->
		<div class="flex items-center gap-1.5 border-t border-border pt-3 flex-wrap">
			<button
				type="button"
				onclick={() => switchSubTab('radar')}
				class={`h-8 px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
					activeSubTab === 'radar'
						? 'bg-brand-500 text-white'
						: 'bg-surface-2 text-text-2 hover:text-text-1'
				}`}
			>
				<Zap class="h-3.5 w-3.5" />
				<span>Live Radar &amp; Sniper Bid</span>
			</button>

			<button
				type="button"
				onclick={() => switchSubTab('playbook')}
				class={`h-8 px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
					activeSubTab === 'playbook'
						? 'bg-brand-500 text-white'
						: 'bg-surface-2 text-text-2 hover:text-text-1'
				}`}
			>
				<BookOpen class="h-3.5 w-3.5" />
				<span>Playbook &amp; Profile Audit</span>
				{#if playbook}
					<span class="rounded bg-black/20 px-1.5 py-0.2 text-[10px] font-mono">{playbook.readinessScore}%</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={() => switchSubTab('accounts')}
				class={`h-8 px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
					activeSubTab === 'accounts'
						? 'bg-brand-500 text-white'
						: 'bg-surface-2 text-text-2 hover:text-text-1'
				}`}
			>
				<Link2 class="h-3.5 w-3.5" />
				<span>Accounts &amp; Proposal CRM</span>
				<span class="rounded bg-black/20 px-1.5 py-0.2 text-[10px] font-mono">{accounts.length}</span>
			</button>

			<button
				type="button"
				onclick={() => switchSubTab('alerts')}
				class={`h-8 px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
					activeSubTab === 'alerts'
						? 'bg-brand-500 text-white'
						: 'bg-surface-2 text-text-2 hover:text-text-1'
				}`}
			>
				<Bell class="h-3.5 w-3.5" />
				<span>Telegram &amp; Discord Alerts</span>
			</button>
		</div>
	</div>

	<!-- ======================================================================= -->
	<!-- SUB-TAB 1: MULTI-PLATFORM HIGH-WIN-CHANCE RADAR & SNIPER BID COPILOT    -->
	<!-- ======================================================================= -->
	{#if activeSubTab === 'radar'}
		<!-- Linked Accounts & Pre-Filtered Zero-Waste Platform Launchers -->
		{#if radarLaunchers.length > 0}
			<div class="rounded-[8px] border border-border bg-surface-1 p-3.5 space-y-2.5">
				<div class="flex items-center justify-between gap-2 flex-wrap">
					<div class="flex items-center gap-2">
						<Link2 class="h-3.5 w-3.5 text-emerald-400" />
						<span class="text-xs font-semibold uppercase tracking-wider text-text-1">
							All Platforms High-Win-Chance Launchers
						</span>
						<span class="text-[10px] font-mono text-text-3">
							(Auto-filtered for your stack &amp; linked account stage)
						</span>
					</div>
					<button
						type="button"
						onclick={() => switchSubTab('accounts')}
						class="text-[11px] font-mono text-brand-400 hover:underline cursor-pointer"
					>
						Manage Linked Accounts ({accounts.length}/6) →
					</button>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
					{#each radarLaunchers as ln (ln.platform)}
						<a
							href={ln.url}
							target="_blank"
							rel="noreferrer"
							class={`rounded-[6px] border p-2.5 flex items-start justify-between gap-2 transition-colors ${
								ln.linked
									? 'border-emerald-500/35 bg-emerald-500/6 hover:border-emerald-500/55'
									: 'border-border bg-surface-2/35 hover:border-brand-500/40'
							}`}
						>
							<div class="min-w-0 space-y-0.5">
								<div class="flex items-center gap-1.5 flex-wrap">
									<span class="text-xs font-semibold text-text-1">{ln.name}</span>
									{#if ln.linked}
										<span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-mono text-emerald-300">
											LINKED · {ln.stage === 'new' ? '0 REV' : ln.stage === 'growing' ? '1-5 REV' : '5+ REV'}
										</span>
									{:else}
										<span class="rounded bg-surface-1 border border-border px-1 py-0.2 text-[9px] font-mono text-text-3">
											{ln.badge}
										</span>
									{/if}
								</div>
								<p class="text-[10px] text-text-3 leading-snug line-clamp-2">{ln.filterSummary}</p>
							</div>
							<ExternalLink class="h-3.5 w-3.5 text-text-3 shrink-0 mt-0.5" />
						</a>
					{/each}
				</div>
			</div>
		{/if}

		<div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
			<!-- Left Column: Unified Multi-Platform High-Win-Chance Live Radar -->
			<div class="lg:col-span-6 space-y-3">
				<div class="rounded-[8px] border border-border bg-surface-1 p-3.5 space-y-2.5">
					<div class="flex items-center justify-between gap-2 flex-wrap">
						<div class="flex items-center gap-2 flex-wrap">
							<span class="text-xs font-semibold uppercase tracking-wider text-text-1">
								Live High-Win-Chance Feed ({radarProjects.length}/{radarTotalFetched})
							</span>
							{#if radarHighChanceCount > 0}
								<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
									🔥 {radarHighChanceCount} High Win Chance
								</span>
							{/if}
						</div>
						<button
							type="button"
							onclick={() => loadRadar(true)}
							disabled={isLoadingRadar}
							class="h-7 px-2.5 rounded-[5px] border border-border bg-surface-2 hover:bg-surface-3 text-[11px] font-mono text-text-2 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
						>
							<RefreshCw class="h-3 w-3 {isLoadingRadar ? 'animate-spin' : ''}" />
							<span>Refresh All</span>
						</button>
					</div>

					<!-- Platform Filter Pills -->
					<div class="flex items-center gap-1 flex-wrap text-[11px] font-mono">
						<button
							type="button"
							onclick={() => { radarPlatform = 'all'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'all' ? 'bg-brand-500 text-white border-brand-500' : 'bg-surface-2 text-text-2 border-border'}`}
						>All ({radarTotalFetched})</button>
						<button
							type="button"
							onclick={() => { radarPlatform = 'freelancer'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'freelancer' ? 'bg-sky-600 text-white border-sky-600' : 'bg-surface-2 text-text-2 border-border'}`}
						>Freelancer ({radarByPlatform.freelancer || 0})</button>
						<button
							type="button"
							onclick={() => { radarPlatform = 'codeur'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'codeur' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-surface-2 text-text-2 border-border'}`}
						>Codeur FR ({radarByPlatform.codeur || 0})</button>
						<button
							type="button"
							onclick={() => { radarPlatform = 'github_bounty'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'github_bounty' ? 'bg-purple-600 text-white border-purple-600' : 'bg-surface-2 text-text-2 border-border'}`}
							title="Open unrewarded Paid USD GitHub Bounties (0 Connects, 0-review gate!)"
						>GH Bounties ({radarByPlatform.github_bounty || 0})</button>
						<button
							type="button"
							onclick={() => { radarPlatform = 'remote_contract'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'remote_contract' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-surface-2 text-text-2 border-border'}`}
						>Contract ({radarByPlatform.remote_contract || 0})</button>
						<button
							type="button"
							onclick={() => { radarPlatform = 'hn_freelance'; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarPlatform === 'hn_freelance' ? 'bg-amber-600 text-white border-amber-600' : 'bg-surface-2 text-text-2 border-border'}`}
						>Founder Direct ({radarByPlatform.hn_freelance || 0})</button>

						<button
							type="button"
							onclick={() => { radarOnlyHighChance = !radarOnlyHighChance; loadRadar(false); }}
							class={`px-2 py-0.5 rounded border cursor-pointer ${radarOnlyHighChance ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-surface-1 text-text-3 border-border'}`}
						>{radarOnlyHighChance ? '✓' : '○'} ≥66% Win Only</button>
					</div>

					<div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
						<div class="sm:col-span-6 relative">
							<Search class="h-3.5 w-3.5 text-text-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
							<input
								type="text"
								bind:value={radarQuery}
								onkeydown={(e) => { if (e.key === 'Enter') loadRadar(true); }}
								placeholder="Search stack (nextjs, docker, api, react...)"
								class="w-full h-8 pl-8 pr-2.5 rounded-[5px] border border-border bg-surface-2 text-xs text-text-1 placeholder:text-text-3 focus:border-brand-500 focus:outline-none"
							/>
						</div>
						<select
							bind:value={radarMaxBids}
							onchange={() => loadRadar(false)}
							class="sm:col-span-3 h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-[11px] font-mono text-text-2"
						>
							<option value={10}>≤ 10 bids</option>
							<option value={25}>≤ 25 bids</option>
							<option value={50}>≤ 50 bids</option>
							<option value="">Any bids</option>
						</select>
						<select
							bind:value={radarMinBudget}
							onchange={() => loadRadar(false)}
							class="sm:col-span-3 h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-[11px] font-mono text-text-2"
						>
							<option value="">Any budget</option>
							<option value={40}>≥ $40 USD</option>
							<option value={150}>≥ $150 USD</option>
							<option value={400}>≥ $400 USD</option>
						</select>
					</div>
				</div>

				{#if isLoadingRadar}
					<div class="rounded-[8px] border border-border bg-surface-1 p-10 text-center text-xs font-mono text-text-3 flex items-center justify-center gap-2">
						<Sparkles class="h-4 w-4 animate-spin text-brand-400" />
						<span>Scanning Freelancer.com + Codeur.com FR + Contracts + Startup Direct &amp; calculating your Win Chance...</span>
					</div>
				{:else if radarProjects.length === 0}
					<div class="rounded-[8px] border border-border bg-surface-1 p-8 text-center text-xs text-text-3 space-y-2">
						<p>No projects matched those filters right now.</p>
						<button
							type="button"
							onclick={() => { radarPlatform = 'all'; radarOnlyHighChance = false; radarMaxBids = ''; radarMinBudget = ''; loadRadar(true); }}
							class="h-7 px-3 rounded-[5px] bg-surface-2 border border-border text-text-1 text-xs cursor-pointer"
						>
							Reset All Filters
						</button>
					</div>
				{:else}
					<div class="space-y-2.5 max-h-[780px] overflow-y-auto pr-1">
						{#each radarProjects as p, idx (`${p.id}-${idx}`)}
							<div
								class={`rounded-[8px] border p-3.5 space-y-2.5 transition-colors ${
									selectedProject?.id === p.id
										? 'border-brand-500/60 bg-brand-500/8'
										: 'border-border bg-surface-1 hover:border-border/90'
								}`}
							>
								<div class="flex items-start justify-between gap-2">
									<div class="flex items-center gap-1.5 flex-wrap">
										<span
											class={`rounded px-1.5 py-0.5 text-[10px] font-mono font-bold ${
												p.winTier === 'HIGH'
													? 'bg-emerald-500/18 border border-emerald-500/40 text-emerald-300'
													: p.winTier === 'MEDIUM'
													? 'bg-amber-500/12 border border-amber-500/30 text-amber-300'
													: 'bg-surface-2 border border-border text-text-3'
											}`}
										>
											{p.winChancePct ?? p.dealScore}% WIN CHANCE
										</span>
										<span class="rounded bg-brand-500/12 border border-brand-500/25 px-1.5 py-0.5 text-[10px] font-mono text-brand-300">
											{p.platformLabel}
										</span>
										<span class="rounded bg-surface-2 border border-border px-1.5 py-0.5 text-[10px] font-mono text-text-2 inline-flex items-center gap-1">
											<Clock class="h-2.5 w-2.5 text-emerald-400" />
											{p.ageLabel}
										</span>
										{#if p.bidCount !== null}
											<span class="rounded bg-surface-2 border border-border px-1.5 py-0.5 text-[10px] font-mono text-text-2 inline-flex items-center gap-1">
												<Users class="h-2.5 w-2.5 text-brand-400" />
												{p.bidCount} bids
											</span>
										{/if}
									</div>

									<a
										href={p.url}
										target="_blank"
										rel="noreferrer"
										class="text-text-3 hover:text-brand-400 p-1"
										title={`Open on ${p.platformLabel}`}
									>
										<ExternalLink class="h-3.5 w-3.5" />
									</a>
								</div>

								<h3 class="text-xs font-semibold text-text-1 leading-snug">{p.title}</h3>
								<p class="text-[11px] text-text-3 line-clamp-2 leading-relaxed">{p.description}</p>

								{#if p.whyYouCanWin && p.whyYouCanWin.length > 0}
									<div class="rounded-[5px] bg-emerald-500/8 border border-emerald-500/20 px-2 py-1 text-[10px] text-emerald-300 flex items-center gap-1.5">
										<CheckCircle2 class="h-3 w-3 shrink-0" />
										<span class="truncate">{p.whyYouCanWin[0]}</span>
									</div>
								{/if}

								<div class="flex items-center justify-between gap-2 flex-wrap text-[11px] font-mono">
									<span class="text-emerald-300 inline-flex items-center gap-1">
										<DollarSign class="h-3 w-3" />
										{p.budgetLabel}
									</span>
									<span class="text-text-3">Target: <strong class="text-text-1">{p.suggestedBidLabel}</strong></span>
								</div>

								<div class="flex items-center justify-between gap-2 pt-1 border-t border-border/60 flex-wrap">
									<div class="flex items-center gap-1 flex-wrap">
										{#each (p.skills || []).slice(0, 4) as sk}
											<span class="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-mono text-text-2">{sk}</span>
										{/each}
									</div>
									<button
										type="button"
										onclick={() => selectRadarProject(p)}
										class="h-7 px-2.5 rounded-[5px] bg-brand-500 hover:bg-brand-600 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
									>
										<Sparkles class="h-3 w-3" />
										<span>Draft Winning Pitch</span>
									</button>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Right Column: Sniper Brief Analyzer + Official Freelancer.com Bid Submission -->
			<div class="lg:col-span-6 rounded-[8px] border border-border bg-surface-1 p-4 space-y-3.5">
				<div class="flex items-center justify-between gap-2 flex-wrap border-b border-border pb-2.5">
					<div class="flex items-center gap-2">
						<Sparkles class="h-4 w-4 text-brand-400" />
						<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
							Sniper Brief Analyzer &amp; Proposal Copilot
						</h3>
					</div>
					<div class="inline-flex rounded-[5px] border border-border bg-surface-2 p-0.5 text-[11px] font-mono">
						<button
							type="button"
							onclick={() => (briefMode = 'project')}
							class={`px-2 py-0.5 rounded-[3px] cursor-pointer ${briefMode === 'project' ? 'bg-brand-500 text-white' : 'text-text-2'}`}
						>Selected Live</button>
						<button
							type="button"
							onclick={() => { briefMode = 'paste'; selectedProject = null; }}
							class={`px-2 py-0.5 rounded-[3px] cursor-pointer ${briefMode === 'paste' ? 'bg-brand-500 text-white' : 'text-text-2'}`}
						>Paste Upwork / Fiverr / Malt</button>
					</div>
				</div>

				<!-- Brief Input Form (when pasting Upwork / Fiverr / Malt brief or tweaking) -->
				{#if briefMode === 'paste' || !selectedProject}
					<div class="space-y-2.5">
						<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
							<select
								bind:value={briefPlatform}
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1"
							>
								<option value="upwork">Upwork</option>
								<option value="fiverr">Fiverr Brief</option>
								<option value="freelancer">Freelancer.com</option>
								<option value="malt">Malt / EU (FR)</option>
							</select>
							<select
								bind:value={briefLanguage}
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1"
							>
								<option value="auto">Auto Lang</option>
								<option value="en">English</option>
								<option value="fr">Français</option>
							</select>
							<input
								type="text"
								bind:value={briefBudgetLabel}
								placeholder="Budget ($200)"
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1 placeholder:text-text-3"
							/>
							<input
								type="number"
								bind:value={briefBidCount}
								placeholder="# Proposals"
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1 placeholder:text-text-3"
							/>
						</div>

						{#if briefPlatform === 'upwork'}
							<div class="flex items-center gap-3 text-[11px] font-mono text-text-2 flex-wrap">
								<label class="inline-flex items-center gap-1.5 cursor-pointer">
									<input type="checkbox" bind:checked={briefPaymentVerified} class="accent-emerald-500" />
									<span>Payment Verified</span>
								</label>
								<label class="inline-flex items-center gap-1.5">
									<span>Hire Rate %:</span>
									<input
										type="number"
										min="0"
										max="100"
										bind:value={briefClientHireRate}
										class="w-16 h-6 rounded border border-border bg-surface-2 px-1.5 text-text-1"
									/>
								</label>
							</div>
						{/if}

						<input
							type="text"
							bind:value={briefTitle}
							placeholder="Client Job Title (e.g. Fix Next.js API Auth Bug + Deploy Docker)"
							class="w-full h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs text-text-1 placeholder:text-text-3"
						/>
						<textarea
							bind:value={briefDescription}
							rows="4"
							placeholder="Paste the exact Upwork job post, Fiverr Buyer Brief, or Malt mission description here..."
							class="w-full rounded-[5px] border border-border bg-surface-2 p-2.5 text-xs text-text-1 placeholder:text-text-3 resize-y"
						></textarea>
					</div>
				{:else}
					<div class="rounded-[6px] border border-border bg-surface-2/40 p-3 space-y-1.5">
						<div class="flex items-center justify-between gap-2">
							<span class="text-xs font-semibold text-text-1">{selectedProject.title}</span>
							<span class="text-[10px] font-mono text-emerald-300 shrink-0">{selectedProject.budgetLabel}</span>
						</div>
						<p class="text-[11px] text-text-3 line-clamp-3">{selectedProject.description}</p>
					</div>
				{/if}

				<div class="flex items-center gap-2">
					<input
						type="text"
						bind:value={briefCustomNotes}
						placeholder="Optional extra angle (e.g. can start today, offer 30s Loom demo)..."
						class="flex-1 h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs text-text-1 placeholder:text-text-3"
					/>
					<button
						type="button"
						onclick={() => runAnalyzeBrief(selectedProject || undefined)}
						disabled={isAnalyzing}
						class="h-8 px-3 rounded-[5px] bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						<Sparkles class="h-3.5 w-3.5 {isAnalyzing ? 'animate-spin' : ''}" />
						<span>{isAnalyzing ? 'Analyzing...' : 'Score & Draft Sniper Pitch'}</span>
					</button>
				</div>

				{#if !isAuthenticated}
					<div class="rounded-[6px] border border-border bg-surface-2/40 p-6 text-center space-y-2.5">
						<Lock class="h-5 w-5 text-brand-400 mx-auto" />
						<p class="text-xs text-text-2">Sign in to score client briefs, draft winning proposals, and connect Freelancer.com API.</p>
						<button
							type="button"
							onclick={() => onRequireAuth?.('Sign in to unlock Freelance Sniper Proposals & API Bidding.', 'login')}
							class="h-8 px-4 rounded-[6px] bg-brand-500 text-white text-xs font-medium cursor-pointer"
						>
							Sign In / Demo
						</button>
					</div>
				{:else if analysis}
					<!-- Account-Aware Win Chance + Connects ROI Guard -->
					<div class="rounded-[6px] border border-border bg-surface-2/35 p-3 space-y-2">
						<div class="flex items-center justify-between gap-2 flex-wrap">
							<div class="flex items-center gap-1.5 flex-wrap">
								{#if analysis.winChancePct !== undefined}
									<span
										class={`rounded px-2 py-0.5 text-xs font-mono font-bold ${
											analysis.winTier === 'HIGH'
												? 'bg-emerald-500/18 text-emerald-300 border border-emerald-500/40'
												: analysis.winTier === 'MEDIUM'
												? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
												: 'bg-red-500/15 text-red-300 border border-red-500/30'
										}`}
									>
										{analysis.winChancePct}% WIN CHANCE
									</span>
								{/if}
								<span
									class={`rounded px-2 py-0.5 text-[11px] font-mono font-semibold ${
										analysis.verdict === 'SNIPE'
											? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
											: analysis.verdict === 'CONSIDER'
											? 'bg-amber-500/12 text-amber-300 border border-amber-500/25'
											: 'bg-red-500/12 text-red-300 border border-red-500/25'
									}`}
								>
									{analysis.verdict} ({analysis.dealScore}/100)
								</span>
							</div>
							<span class="text-[11px] font-mono text-text-2">
								Target Bid: <strong class="text-emerald-300">{analysis.suggestedBid.label}</strong>
							</span>
						</div>

						<p class="text-[11px] text-text-2">{analysis.bestMove || analysis.connectsAdvice}</p>

						<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
							{#if (analysis.whyYouCanWin?.length || analysis.greenFlags.length) > 0}
								<div class="space-y-1">
									{#each (analysis.whyYouCanWin?.length ? analysis.whyYouCanWin : analysis.greenFlags) as gf}
										<div class="flex items-start gap-1 text-emerald-300">
											<CheckCircle2 class="h-3.5 w-3.5 shrink-0 mt-0.5" />
											<span>{gf}</span>
										</div>
									{/each}
								</div>
							{/if}
							{#if (analysis.whyRisky?.length || analysis.redFlags.length) > 0}
								<div class="space-y-1">
									{#each (analysis.whyRisky?.length ? analysis.whyRisky : analysis.redFlags) as rf}
										<div class="flex items-start gap-1 text-amber-300">
											<AlertTriangle class="h-3.5 w-3.5 shrink-0 mt-0.5" />
											<span>{rf}</span>
										</div>
									{/each}
								</div>
							{/if}
						</div>
					</div>

					<!-- Above-the-Fold 200-char Hook Preview -->
					<div class="rounded-[6px] border border-brand-500/25 bg-brand-500/8 px-3 py-2 space-y-1">
						<span class="text-[10px] font-mono uppercase tracking-wider text-brand-300">
							Inbox Fold Preview (First 200 chars the client sees before clicking)
						</span>
						<p class="text-[11px] text-text-1 italic">"{editableProposal.slice(0, 200)}{editableProposal.length > 200 ? '...' : ''}"</p>
					</div>

					<!-- Editable Winning Proposal -->
					<div class="space-y-1.5">
						<div class="flex items-center justify-between gap-2">
							<span class="text-[11px] font-mono text-text-3">
								Editable Sniper Proposal ({editableProposal.split(/\s+/).filter(Boolean).length} words)
							</span>
							<div class="flex items-center gap-1.5">
								<button
									type="button"
									onclick={() => copyText(editableProposal, 'proposal', 'Proposal copied!')}
									class="h-7 px-2.5 rounded-[4px] border border-border bg-surface-2 hover:bg-surface-3 text-[11px] font-mono text-text-1 inline-flex items-center gap-1 cursor-pointer"
								>
									{#if copiedKey === 'proposal'}
										<Check class="h-3 w-3 text-emerald-400" />
										<span>Copied</span>
									{:else}
										<Copy class="h-3 w-3" />
										<span>Copy Pitch</span>
									{/if}
								</button>
								<button
									type="button"
									onclick={() => handleLogProposalCrm('Submitted')}
									class="h-7 px-2.5 rounded-[4px] border border-border bg-surface-2 hover:bg-surface-3 text-[11px] font-mono text-text-2 hover:text-text-1 cursor-pointer"
								>
									+ Log in CRM
								</button>
							</div>
						</div>

						<textarea
							bind:value={editableProposal}
							rows="9"
							class="w-full rounded-[6px] border border-border bg-surface-2/50 p-2.5 text-xs text-text-1 font-sans leading-relaxed focus:border-brand-500 focus:outline-none resize-y"
						></textarea>
					</div>

					<!-- Official Freelancer.com API 1-Click Bid Submission Box OR Direct Platform Launch -->
					{#if selectedProject && selectedProject.platform === 'freelancer' && selectedProject.externalProjectId}
						<div class="rounded-[6px] border border-emerald-500/30 bg-emerald-500/6 p-3 space-y-2.5">
							<div class="flex items-center justify-between gap-2 flex-wrap">
								<span class="text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1.5">
									<ShieldCheck class="h-3.5 w-3.5" />
									Submit via Freelancer.com Official API (Human-Reviewed)
								</span>
								{#if !hasFreelancerApi}
									<button
										type="button"
										onclick={() => switchSubTab('accounts')}
										class="text-[10px] font-mono text-amber-300 underline cursor-pointer"
									>
										Connect OAuth Token First →
									</button>
								{/if}
							</div>

							<div class="grid grid-cols-3 gap-2">
								<label class="space-y-1">
									<span class="text-[10px] font-mono text-text-3">Bid ({selectedProject.currencyCode})</span>
									<input
										type="number"
										min="1"
										bind:value={bidAmount}
										class="w-full h-8 rounded border border-border bg-surface-1 px-2 text-xs font-mono text-text-1"
									/>
								</label>
								<label class="space-y-1">
									<span class="text-[10px] font-mono text-text-3">Delivery (Days)</span>
									<input
										type="number"
										min="1"
										max="180"
										bind:value={bidDays}
										class="w-full h-8 rounded border border-border bg-surface-1 px-2 text-xs font-mono text-text-1"
									/>
								</label>
								<label class="space-y-1">
									<span class="text-[10px] font-mono text-text-3">Milestone %</span>
									<input
										type="number"
										min="10"
										max="100"
										bind:value={bidMilestonePct}
										class="w-full h-8 rounded border border-border bg-surface-1 px-2 text-xs font-mono text-text-1"
									/>
								</label>
							</div>

							<div class="flex items-center justify-between gap-2 flex-wrap">
								<a
									href={selectedProject.url}
									target="_blank"
									rel="noreferrer"
									class="h-8 px-3 rounded-[5px] border border-border bg-surface-1 hover:bg-surface-2 text-xs text-text-2 inline-flex items-center gap-1"
								>
									<span>Open on Freelancer.com</span>
									<ExternalLink class="h-3 w-3" />
								</a>

								<button
									type="button"
									onclick={handleOfficialFreelancerBid}
									disabled={isSubmittingBid}
									class="h-8 px-3.5 rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
								>
									<Send class="h-3.5 w-3.5" />
									<span>{isSubmittingBid ? 'Submitting Official Bid...' : 'Submit Official API Bid'}</span>
								</button>
							</div>
						</div>
					{:else if selectedProject}
						<div class="rounded-[6px] border border-emerald-500/25 bg-emerald-500/6 p-3 flex items-center justify-between gap-2 flex-wrap">
							<div class="text-[11px] text-text-2">
								<strong class="text-emerald-300">Ready to apply on {selectedProject.platformLabel}:</strong> Copy your pitch above &amp; submit cleanly in 10 seconds.
							</div>
							<div class="flex items-center gap-1.5">
								<button
									type="button"
									onclick={() => { copyText(editableProposal, 'proposal', 'Pitch copied — opening project!'); handleLogProposalCrm('Submitted'); window.open(selectedProject!.url, '_blank', 'noopener,noreferrer'); }}
									class="h-8 px-3 rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
								>
									<ExternalLink class="h-3.5 w-3.5" />
									<span>Copy Pitch &amp; Open on {selectedProject.platformLabel}</span>
								</button>
							</div>
						</div>
					{:else}
						<div class="rounded-[6px] border border-border bg-surface-2/30 px-3 py-2 text-[11px] text-text-3">
							<strong class="text-text-2">Account-Safety Note:</strong> Upwork &amp; Fiverr permanently ban auto-submit bots. Copy this sniper pitch and click Submit manually inside your browser in 10 seconds (0% ban risk).
						</div>
					{/if}

					<!-- 30s Loom Video Script -->
					{#if analysis.loomScript}
						<div class="rounded-[6px] border border-border bg-surface-2/30 p-3 space-y-1">
							<span class="text-[10px] font-mono uppercase tracking-wider text-amber-300">
								30-Second Loom Video Script (2x Reply Booster for High-Ticket Projects)
							</span>
							<p class="text-[11px] text-text-2 leading-relaxed">{analysis.loomScript}</p>
						</div>
					{/if}
				{/if}
			</div>
		</div>

	<!-- ======================================================================= -->
	<!-- SUB-TAB 2: PLAYBOOK & PROFILE AUDIT (COPY-PASTE LAUNCH KIT)             -->
	<!-- ======================================================================= -->
	{:else if activeSubTab === 'playbook'}
		{#if !isAuthenticated}
			<div class="rounded-[8px] border border-border bg-surface-1 p-10 text-center space-y-3">
				<Lock class="h-6 w-6 text-brand-400 mx-auto" />
				<p class="text-sm font-semibold text-text-1">Sign in to Generate Your Personalized Freelance Playbook</p>
				<p class="text-xs text-text-3 max-w-md mx-auto">
					We build your Upwork Bio, 3 Micro-Niche Fiverr Gigs, Freelancer.com Milestone Kit, and Malt.fr EU Profile directly from your real CV.
				</p>
				<button
					type="button"
					onclick={() => onRequireAuth?.('Sign in to generate your personalized Upwork, Fiverr & Malt Playbook.', 'login')}
					class="h-8 px-4 rounded-[6px] bg-brand-500 text-white text-xs font-medium cursor-pointer"
				>
					Sign In / Demo
				</button>
			</div>
		{:else if isLoadingPlaybook || !playbook}
			<div class="rounded-[8px] border border-border bg-surface-1 p-10 text-center text-xs font-mono text-text-3">
				Building your personalized 4-platform Freelance Playbook from your CV...
			</div>
		{:else}
			<div class="space-y-4">
				<!-- Profile Readiness Audit -->
				<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-3">
					<div class="flex items-center justify-between gap-2 flex-wrap">
						<div>
							<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
								Freelance Launch Readiness Audit — {playbook.candidateName}
							</h3>
							<p class="text-[11px] text-text-3">Complete all 6 items to maximize inbound invites &amp; first-3-review velocity.</p>
						</div>
						<span class="rounded-[6px] bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-mono font-bold text-emerald-300">
							{playbook.readinessScore}% Ready
						</span>
					</div>

					<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
						{#each playbook.auditChecks as chk}
							<div class={`rounded-[6px] border p-2.5 space-y-1 ${chk.done ? 'border-emerald-500/30 bg-emerald-500/6' : 'border-border bg-surface-2/35'}`}>
								<div class="flex items-center gap-1.5 text-xs font-medium">
									<span class={chk.done ? 'text-emerald-400' : 'text-amber-400'}>{chk.done ? '✓' : '○'}</span>
									<span class="text-text-1">{chk.label}</span>
								</div>
								<p class="text-[11px] text-text-3 leading-relaxed">{chk.tip}</p>
							</div>
						{/each}
					</div>
				</div>

				<!-- Daily High-Win-Chance Action Routine + Live Bio Conversion Auditor -->
				<div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
					{#if dailyActions.length > 0}
						<div class="lg:col-span-5 rounded-[8px] border border-border bg-surface-1 p-4 space-y-2.5">
							<div class="flex items-center justify-between gap-2">
								<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
									Today's High-Win Routine
								</h3>
								{#if dueFollowUpsCount > 0}
									<span class="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
										{dueFollowUpsCount} Follow-Up(s) Due
									</span>
								{/if}
							</div>
							<div class="space-y-2">
								{#each dailyActions as act (act.id)}
									<div class="rounded-[6px] border border-border bg-surface-2/30 p-2.5 space-y-0.5">
										<div class="flex items-center gap-1.5 text-xs font-medium text-text-1">
											<span class={`rounded px-1 py-0.2 text-[9px] font-mono ${act.priority === 'HIGH' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-surface-1 text-text-3'}`}>{act.priority}</span>
											<span>{act.title}</span>
										</div>
										<p class="text-[11px] text-text-3 leading-relaxed">{act.detail}</p>
									</div>
								{/each}
							</div>
						</div>
					{/if}

					<div class="{dailyActions.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} rounded-[8px] border border-border bg-surface-1 p-4 space-y-3">
						<div class="flex items-center justify-between gap-2 flex-wrap">
							<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
								Live Profile Bio Conversion Auditor
							</h3>
							<select bind:value={auditPlatform} class="h-7 rounded border border-border bg-surface-2 px-2 text-xs text-text-1">
								<option value="upwork">Upwork</option>
								<option value="fiverr">Fiverr</option>
								<option value="malt">Malt.fr (FR)</option>
								<option value="codeur">Codeur.com (FR)</option>
								<option value="freelancer">Freelancer.com</option>
							</select>
						</div>
						<input
							type="text"
							bind:value={auditHeadline}
							placeholder="Paste your current profile headline (optional)..."
							class="w-full h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs text-text-1 placeholder:text-text-3"
						/>
						<textarea
							bind:value={auditBio}
							rows="3"
							placeholder="Paste your current Upwork / Fiverr / Malt bio to diagnose conversion killers & get an upgraded hook..."
							class="w-full rounded-[5px] border border-border bg-surface-2 p-2.5 text-xs text-text-1 placeholder:text-text-3 resize-y"
						></textarea>
						<button
							type="button"
							onclick={handleRunProfileAudit}
							disabled={isAuditing}
							class="h-8 px-3.5 rounded-[5px] bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
						>
							<Sparkles class="h-3.5 w-3.5 {isAuditing ? 'animate-spin' : ''}" />
							<span>{isAuditing ? 'Auditing Profile...' : 'Audit & Upgrade My Profile'}</span>
						</button>

						{#if auditResult}
							<div class="rounded-[6px] border border-brand-500/30 bg-surface-2/40 p-3 space-y-2.5 text-xs">
								<div class="flex items-center justify-between gap-2">
									<span class="font-semibold text-text-1">Conversion Score: <strong class="font-mono text-emerald-400">{auditResult.profileScore}/100</strong></span>
								</div>
								{#if auditResult.conversionKillers.length > 0}
									<div class="space-y-1 text-[11px] text-amber-300">
										{#each auditResult.conversionKillers as killer}
											<div class="flex items-start gap-1"><AlertTriangle class="h-3.5 w-3.5 shrink-0 mt-0.5" /><span>{killer}</span></div>
										{/each}
									</div>
								{/if}
								<div class="rounded border border-border bg-surface-1 p-2.5 space-y-1.5">
									<div class="flex items-center justify-between gap-2">
										<span class="text-[10px] font-mono uppercase text-emerald-400">Upgraded Headline &amp; Above-the-Fold Hook</span>
										<button type="button" onclick={() => copyText(`${auditResult!.upgradedHeadline}\n\n${auditResult!.upgradedBioHook}`, 'audit-copy')} class="h-6 px-2 rounded border border-border bg-surface-2 text-[10px] font-mono text-text-1 cursor-pointer">
											{copiedKey === 'audit-copy' ? '✓ Copied' : 'Copy'}
										</button>
									</div>
									<p class="font-semibold text-text-1">{auditResult.upgradedHeadline}</p>
									<p class="text-[11px] text-text-2 leading-relaxed">{auditResult.upgradedBioHook}</p>
								</div>
							</div>
						{/if}
					</div>
				</div>

				<!-- Platform Playbook Tabs -->
				<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-4">
					<div class="flex items-center gap-1.5 border-b border-border pb-3 flex-wrap">
						<button
							type="button"
							onclick={() => (playbookPlatform = 'upwork')}
							class={`h-7 px-3 rounded-[5px] text-xs font-medium cursor-pointer ${playbookPlatform === 'upwork' ? 'bg-emerald-600 text-white' : 'bg-surface-2 text-text-2'}`}
						>Upwork Launch Kit</button>
						<button
							type="button"
							onclick={() => (playbookPlatform = 'fiverr')}
							class={`h-7 px-3 rounded-[5px] text-xs font-medium cursor-pointer ${playbookPlatform === 'fiverr' ? 'bg-emerald-600 text-white' : 'bg-surface-2 text-text-2'}`}
						>3 Fiverr Micro-Niche Gigs</button>
						<button
							type="button"
							onclick={() => (playbookPlatform = 'malt')}
							class={`h-7 px-3 rounded-[5px] text-xs font-medium cursor-pointer ${playbookPlatform === 'malt' ? 'bg-brand-500 text-white' : 'bg-surface-2 text-text-2'}`}
						>Malt.fr / ComeUp (EU FR)</button>
						<button
							type="button"
							onclick={() => (playbookPlatform = 'freelancer')}
							class={`h-7 px-3 rounded-[5px] text-xs font-medium cursor-pointer ${playbookPlatform === 'freelancer' ? 'bg-sky-600 text-white' : 'bg-surface-2 text-text-2'}`}
						>Freelancer.com Blueprint</button>
					</div>

					{#if playbookPlatform === 'upwork'}
						<div class="space-y-4">
							<div class="rounded-[6px] border border-border bg-surface-2/35 p-3 space-y-1.5">
								<div class="flex items-center justify-between gap-2">
									<span class="text-[10px] font-mono uppercase text-emerald-400">Optimized Upwork Profile Title</span>
									<button type="button" onclick={() => copyText(playbook!.upwork.title, 'uw-title')} class="h-6 px-2 rounded border border-border bg-surface-1 text-[10px] font-mono text-text-2 cursor-pointer">
										{copiedKey === 'uw-title' ? '✓ Copied' : 'Copy'}
									</button>
								</div>
								<p class="text-xs font-semibold text-text-1">{playbook.upwork.title}</p>
							</div>

							<div class="rounded-[6px] border border-border bg-surface-2/35 p-3 space-y-1.5">
								<div class="flex items-center justify-between gap-2">
									<span class="text-[10px] font-mono uppercase text-emerald-400">Full Specialized Upwork Bio (Copy-Paste Ready)</span>
									<button type="button" onclick={() => copyText(playbook!.upwork.fullBio, 'uw-bio')} class="h-6 px-2 rounded border border-border bg-surface-1 text-[10px] font-mono text-text-2 cursor-pointer">
										{copiedKey === 'uw-bio' ? '✓ Copied' : 'Copy Bio'}
									</button>
								</div>
								<pre class="text-xs text-text-2 font-sans whitespace-pre-wrap leading-relaxed">{playbook.upwork.fullBio}</pre>
							</div>

							<div class="grid grid-cols-1 md:grid-cols-2 gap-3">
								<div class="rounded-[6px] border border-border bg-surface-2/25 p-3 space-y-2">
									<span class="text-[11px] font-semibold text-text-1 block">Hourly Rate Ladder Strategy</span>
									<ul class="space-y-1.5 text-[11px] text-text-2">
										<li><strong class="text-emerald-300">Starter:</strong> {playbook.upwork.rateLadder.starter}</li>
										<li><strong class="text-brand-300">Growth:</strong> {playbook.upwork.rateLadder.growth}</li>
										<li><strong class="text-amber-300">Target:</strong> {playbook.upwork.rateLadder.target}</li>
									</ul>
								</div>
								<div class="rounded-[6px] border border-border bg-surface-2/25 p-3 space-y-2">
									<span class="text-[11px] font-semibold text-text-1 block">5-Signal Connects Protection Rules</span>
									<ul class="space-y-1 text-[11px] text-text-2 list-disc pl-4">
										{#each playbook.upwork.connects5Signals as rule}
											<li>{rule}</li>
										{/each}
									</ul>
								</div>
							</div>
						</div>
					{:else if playbookPlatform === 'fiverr'}
						<div class="space-y-4">
							{#each playbook.fiverr.gigs as gig, idx}
								<div class="rounded-[8px] border border-border bg-surface-2/30 p-4 space-y-3">
									<div class="flex items-start justify-between gap-2 flex-wrap">
										<div>
											<span class="text-[10px] font-mono uppercase text-emerald-400">Gig #{idx + 1} · {gig.niche}</span>
											<h4 class="text-sm font-semibold text-text-1 mt-0.5">{gig.title}</h4>
											<p class="text-[10px] font-mono text-text-3">{gig.category}</p>
										</div>
										<button
											type="button"
											onclick={() => copyText(`${gig.title}\n\nTags: ${gig.searchTags.join(', ')}\n\n${gig.description}`, gig.id, 'Fiverr Gig copied!')}
											class="h-7 px-2.5 rounded-[5px] border border-border bg-surface-1 hover:bg-surface-2 text-[11px] font-mono text-text-1 cursor-pointer"
										>
											{copiedKey === gig.id ? '✓ Copied' : 'Copy Full Gig'}
										</button>
									</div>

									<div class="flex items-center gap-1.5 flex-wrap">
										<span class="text-[10px] font-mono text-text-3">5 SEO Tags:</span>
										{#each gig.searchTags as tag}
											<span class="rounded bg-brand-500/12 border border-brand-500/25 px-1.5 py-0.5 text-[10px] font-mono text-brand-300">{tag}</span>
										{/each}
									</div>

									<div class="rounded border border-amber-500/25 bg-amber-500/8 px-2.5 py-1.5 text-[11px] font-mono text-amber-200">
										Thumbnail Text: {gig.thumbnailHeadline}
									</div>

									<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
										{#each gig.packages as pkg}
											<div class="rounded-[6px] border border-border bg-surface-1 p-2.5 space-y-1">
												<div class="flex items-center justify-between text-xs font-semibold">
													<span class="text-text-1">{pkg.tier} · {pkg.name}</span>
													<span class="font-mono text-emerald-400">${pkg.priceUsd}</span>
												</div>
												<div class="text-[10px] font-mono text-text-3">{pkg.days}d delivery</div>
												<p class="text-[11px] text-text-2 leading-relaxed">{pkg.includes}</p>
											</div>
										{/each}
									</div>

									<pre class="text-xs text-text-2 font-sans whitespace-pre-wrap leading-relaxed bg-surface-1/70 rounded p-2.5 border border-border/60">{gig.description}</pre>
								</div>
							{/each}

							<div class="rounded-[6px] border border-border bg-surface-2/25 p-3 space-y-1.5">
								<span class="text-xs font-semibold text-text-1">Fiverr Algorithm &amp; Success Score Rules</span>
								<ul class="space-y-1 text-[11px] text-text-2 list-disc pl-4">
									{#each playbook.fiverr.algorithmRules as rule}
										<li>{rule}</li>
									{/each}
								</ul>
							</div>
						</div>
					{:else if playbookPlatform === 'malt'}
						<div class="space-y-3">
							<div class="rounded-[6px] border border-border bg-surface-2/35 p-3 space-y-1.5">
								<div class="flex items-center justify-between gap-2">
									<span class="text-[10px] font-mono uppercase text-brand-300">Titre Malt.fr / ComeUp + TJM Recommandé</span>
									<button type="button" onclick={() => copyText(playbook!.malt.title, 'malt-title')} class="h-6 px-2 rounded border border-border bg-surface-1 text-[10px] font-mono text-text-2 cursor-pointer">
										{copiedKey === 'malt-title' ? '✓ Copied' : 'Copy'}
									</button>
								</div>
								<p class="text-xs font-semibold text-text-1">{playbook.malt.title}</p>
								<p class="text-[11px] font-mono text-emerald-400">TJM : {playbook.malt.tjmRangeEur}</p>
							</div>

							<div class="rounded-[6px] border border-border bg-surface-2/35 p-3 space-y-1.5">
								<div class="flex items-center justify-between gap-2">
									<span class="text-[10px] font-mono uppercase text-brand-300">Bio Malt.fr Complète (FR)</span>
									<button type="button" onclick={() => copyText(playbook!.malt.bio, 'malt-bio')} class="h-6 px-2 rounded border border-border bg-surface-1 text-[10px] font-mono text-text-2 cursor-pointer">
										{copiedKey === 'malt-bio' ? '✓ Copied' : 'Copy Bio'}
									</button>
								</div>
								<pre class="text-xs text-text-2 font-sans whitespace-pre-wrap leading-relaxed">{playbook.malt.bio}</pre>
							</div>

							<div class="rounded-[6px] border border-border bg-surface-2/25 p-3 space-y-1.5">
								<span class="text-xs font-semibold text-text-1">3 Actions Rapides pour décrocher tes 1ères missions EU</span>
								<ul class="space-y-1 text-[11px] text-text-2 list-disc pl-4">
									{#each playbook.malt.winningMoves as mv}
										<li>{mv}</li>
									{/each}
								</ul>
							</div>
						</div>
					{:else}
						<div class="rounded-[6px] border border-border bg-surface-2/30 p-4 space-y-2.5">
							<h4 class="text-xs font-semibold text-text-1">{playbook.freelancer.headline}</h4>
							<ul class="space-y-1.5 text-xs text-text-2 list-disc pl-4">
								{#each playbook.freelancer.winningFormula as step}
									<li>{step}</li>
								{/each}
							</ul>
						</div>
					{/if}
				</div>
			</div>
		{/if}

	<!-- ======================================================================= -->
	<!-- SUB-TAB 3: CONNECTED ACCOUNTS (FREELANCER OAUTH API) & PROPOSAL CRM     -->
	<!-- ======================================================================= -->
	{:else if activeSubTab === 'accounts'}
		{#if !isAuthenticated}
			<div class="rounded-[8px] border border-border bg-surface-1 p-10 text-center space-y-3">
				<Lock class="h-6 w-6 text-brand-400 mx-auto" />
				<p class="text-sm font-semibold text-text-1">Sign in to Connect Freelance Accounts &amp; Proposal CRM</p>
				<button
					type="button"
					onclick={() => onRequireAuth?.('Sign in to connect Freelancer.com OAuth API and track proposals.', 'login')}
					class="h-8 px-4 rounded-[6px] bg-brand-500 text-white text-xs font-medium cursor-pointer"
				>
					Sign In / Demo
				</button>
			</div>
		{:else}
			<div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
				<!-- Left: Freelancer.com Official OAuth API + Other Platform Connectors -->
				<div class="lg:col-span-5 space-y-4">
					<!-- Official Freelancer.com OAuth Card -->
					<div class="rounded-[8px] border border-emerald-500/30 bg-surface-1 p-4 space-y-3">
						<div class="flex items-center justify-between gap-2">
							<div class="flex items-center gap-2">
								<ShieldCheck class="h-4 w-4 text-emerald-400" />
								<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
									Freelancer.com Official OAuth API
								</h3>
							</div>
							{#if freelancerAccount?.hasToken}
								<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
									✓ Verified ({freelancerAccount.apiEnvironment})
								</span>
							{/if}
						</div>

						<p class="text-[11px] text-text-3 leading-relaxed">
							Generate a Personal OAuth2 Access Token from <a href="https://accounts.freelancer.com/settings/develop" target="_blank" rel="noreferrer" class="text-brand-400 underline">accounts.freelancer.com/settings/develop</a> (scopes: basic + bid). Your token is encrypted with AES-256-GCM inside your local SQLite vault and never returned in plaintext.
						</p>

						{#if freelancerAccount?.hasToken}
							<div class="rounded-[6px] border border-border bg-surface-2/40 p-2.5 text-[11px] font-mono space-y-1">
								<div>User: <strong class="text-text-1">@{freelancerAccount.username || 'verified'}</strong> (ID: {freelancerAccount.externalUserId})</div>
								<div>Token: <span class="text-emerald-300">{freelancerAccount.tokenPreview}</span> · Env: {freelancerAccount.apiEnvironment}</div>
							</div>
						{/if}

						<div class="space-y-2">
							<div class="flex items-center gap-2">
								<select
									bind:value={flEnv}
									class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs font-mono text-text-1"
								>
									<option value="production">Production</option>
									<option value="sandbox">Sandbox (Test)</option>
								</select>
								<input
									type="password"
									bind:value={flOauthToken}
									placeholder="Paste freelancer-oauth-v1 token..."
									class="flex-1 h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs font-mono text-text-1 placeholder:text-text-3"
								/>
							</div>

							<button
								type="button"
								onclick={handleConnectFreelancerOAuth}
								disabled={flSaving}
								class="w-full h-8 rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
							>
								{flSaving ? 'Verifying via Freelancer.com API...' : 'Verify & Save Official OAuth Token'}
							</button>
						</div>
					</div>

					<!-- Link ALL Freelance Accounts (Upwork, Fiverr, Codeur.com, Malt, ComeUp) + Account Stage -->
					<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-3">
						<div>
							<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
								Link Your Freelance Platform Accounts
							</h3>
							<p class="text-[11px] text-text-3 mt-0.5">
								Pick your real review level per platform so the AI calibrates your <strong>% Win Chance</strong> &amp; pre-filtered Upwork/Codeur/Malt radar.
							</p>
						</div>
						<div class="grid grid-cols-2 gap-2">
							<select
								bind:value={quickPlatform}
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1"
							>
								<option value="upwork">Upwork</option>
								<option value="fiverr">Fiverr</option>
								<option value="codeur">Codeur.com (FR)</option>
								<option value="malt">Malt.fr (EU FR)</option>
								<option value="comeup">ComeUp (FR)</option>
							</select>
							<select
								bind:value={quickAccountStage}
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1"
								title="Account maturity calibrates Win Chance %"
							>
								<option value="new">New · 0 Reviews</option>
								<option value="growing">Growing · 1-5 Reviews</option>
								<option value="established">Established · 5+ Reviews</option>
							</select>
						</div>
						<div class="grid grid-cols-2 gap-2">
							<input
								type="text"
								bind:value={quickUsername}
								placeholder="@username / handle"
								class="h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1 placeholder:text-text-3"
							/>
							<div class="flex items-center gap-1">
								<input
									type="number"
									bind:value={quickRate}
									placeholder="Rate (30)"
									class="w-full h-8 rounded-[5px] border border-border bg-surface-2 px-2 text-xs text-text-1 placeholder:text-text-3"
								/>
								<select bind:value={quickCurrency} class="h-8 rounded-[5px] border border-border bg-surface-2 px-1.5 text-xs font-mono text-text-1">
									<option value="USD">USD</option>
									<option value="EUR">EUR</option>
									<option value="MAD">MAD</option>
								</select>
							</div>
						</div>
						<input
							type="url"
							bind:value={quickUrl}
							placeholder="Profile URL (https://www.upwork.com/freelancers/...)"
							class="w-full h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs text-text-1 placeholder:text-text-3"
						/>
						<button
							type="button"
							onclick={handleSaveQuickAccount}
							disabled={quickSaving}
							class="w-full h-8 rounded-[5px] bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
						>
							{quickSaving ? 'Linking & Recalibrating Radar...' : 'Link Account & Calibrate Win-Chance AI'}
						</button>

						{#if accounts.length > 0}
							<div class="pt-2 border-t border-border space-y-2">
								{#each accounts as acc (acc.platform)}
									<div class="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-2/35 px-2.5 py-2 text-xs">
										<div class="min-w-0">
											<div class="font-semibold text-text-1 uppercase text-[11px] flex items-center gap-1.5 flex-wrap">
												<span>{acc.platform}</span>
												{#if acc.meta?.accountStage}
													<span class="rounded bg-brand-500/15 px-1 py-0.2 text-[9px] font-mono text-brand-300">
														{acc.meta.accountStage === 'new' ? '0 REV' : acc.meta.accountStage === 'growing' ? '1-5 REV' : '5+ REV'}
													</span>
												{/if}
												{#if acc.hasToken}
													<span class="text-[9px] font-mono text-emerald-400">API LIVE</span>
												{/if}
											</div>
											<div class="text-[11px] text-text-3 truncate">
												{acc.username || acc.profileUrl || 'Connected'}{acc.hourlyRate ? ` · ${acc.hourlyRate} ${acc.currency}` : ''}
											</div>
										</div>
										<div class="flex items-center gap-1.5 shrink-0">
											{#if acc.profileUrl}
												<a href={acc.profileUrl} target="_blank" rel="noreferrer" class="p-1 text-text-3 hover:text-brand-400">
													<ExternalLink class="h-3.5 w-3.5" />
												</a>
											{/if}
											<button
												type="button"
												onclick={() => handleDisconnectAccount(acc.platform)}
												class="p-1 text-text-3 hover:text-red-400 cursor-pointer"
												title="Disconnect"
											>
												<Trash2 class="h-3.5 w-3.5" />
											</button>
										</div>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				</div>

				<!-- Right: Proposal & Bid CRM Pipeline -->
				<div class="lg:col-span-7 rounded-[8px] border border-border bg-surface-1 p-4 space-y-3.5">
					<div class="flex items-center justify-between gap-2">
						<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
							Proposals &amp; Bids CRM Pipeline
						</h3>
						<button type="button" onclick={loadAccountsAndCrm} class="h-7 px-2 rounded border border-border bg-surface-2 text-[11px] font-mono text-text-2 cursor-pointer">
							Refresh
						</button>
					</div>

					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
						<div class="rounded-[6px] border border-border bg-surface-2/40 p-2.5">
							<div class="text-base font-bold font-mono text-text-1">{proposalStats.submitted}</div>
							<div class="text-[10px] font-mono text-text-3 uppercase">Submitted</div>
						</div>
						<div class="rounded-[6px] border border-border bg-surface-2/40 p-2.5">
							<div class="text-base font-bold font-mono text-brand-400">{proposalStats.replyRate}%</div>
							<div class="text-[10px] font-mono text-text-3 uppercase">Reply Rate</div>
						</div>
						<div class="rounded-[6px] border border-border bg-surface-2/40 p-2.5">
							<div class="text-base font-bold font-mono text-emerald-400">{proposalStats.won} ({proposalStats.winRate}%)</div>
							<div class="text-[10px] font-mono text-text-3 uppercase">Deals Won</div>
						</div>
						<div class="rounded-[6px] border border-border bg-surface-2/40 p-2.5">
							<div class="text-base font-bold font-mono text-amber-300">{proposalStats.avgDealScore}/100</div>
							<div class="text-[10px] font-mono text-text-3 uppercase">Avg Deal Score</div>
						</div>
					</div>

					{#if isLoadingAccounts}
						<div class="py-8 text-center text-xs font-mono text-text-3">Loading proposals...</div>
					{:else if proposals.length === 0}
						<div class="py-10 text-center text-xs text-text-3">
							No proposals tracked yet. Analyze a brief or submit an official Freelancer.com bid in the Live Radar tab.
						</div>
					{:else}
						<div class="space-y-2 max-h-[520px] overflow-y-auto">
							{#each proposals as prop (prop.id)}
								<div class="rounded-[6px] border border-border bg-surface-2/30 p-3 space-y-2">
									<div class="flex items-center justify-between gap-3 flex-wrap">
										<div class="min-w-0 flex-1 space-y-0.5">
											<div class="flex items-center gap-1.5 flex-wrap">
												<span class="rounded bg-surface-1 border border-border px-1.5 py-0.2 text-[10px] font-mono uppercase text-brand-300">{prop.platform}</span>
												{#if prop.submittedVia === 'freelancer-api'}
													<span class="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-mono text-emerald-300">API Bid #{prop.externalBidId}</span>
												{/if}
												{#if prop.bidAmount}
													<span class="text-[11px] font-mono text-emerald-300">{prop.bidAmount} {prop.currency}</span>
												{/if}
											</div>
											<div class="text-xs font-medium text-text-1 truncate">{prop.title}</div>
										</div>

										<div class="flex items-center gap-1.5 shrink-0">
											{#if prop.status === 'Submitted' || prop.status === 'Interview'}
												<button
													type="button"
													onclick={() => handleGenerateFollowUp(prop.id)}
													disabled={followUpLoadingId === prop.id}
													class="h-7 px-2 rounded border border-brand-500/35 bg-brand-500/12 hover:bg-brand-500/20 text-[10px] font-mono text-brand-300 cursor-pointer disabled:opacity-50"
													title="Draft a crisp 48h value-add follow-up message"
												>
													{followUpLoadingId === prop.id ? '...' : '48h Follow-Up'}
												</button>
											{/if}
											<select
												value={prop.status}
												onchange={(e) => handleStatusChange(prop.id, (e.target as HTMLSelectElement).value as any)}
												class="h-7 rounded border border-border bg-surface-1 px-2 text-[11px] font-mono text-text-1"
											>
												<option value="Draft">Draft</option>
												<option value="Submitted">Submitted</option>
												<option value="Interview">Interview</option>
												<option value="Won">Won</option>
												<option value="Lost">Lost</option>
											</select>
											<button
												type="button"
												onclick={() => handleDeleteProposal(prop.id)}
												class="p-1 text-text-3 hover:text-red-400 cursor-pointer"
												title="Remove"
											>
												<Trash2 class="h-3.5 w-3.5" />
											</button>
										</div>
									</div>

									{#if followUpMap[prop.id]}
										<div class="rounded border border-brand-500/25 bg-surface-1 p-2.5 space-y-1.5">
											<div class="flex items-center justify-between gap-2">
												<span class="text-[10px] font-mono uppercase text-brand-300">Ready-to-Send 48h Follow-Up Bump</span>
												<button
													type="button"
													onclick={() => copyText(followUpMap[prop.id] || '', `fu-${prop.id}`, 'Follow-up copied!')}
													class="h-6 px-2 rounded border border-border bg-surface-2 text-[10px] font-mono text-text-1 cursor-pointer"
												>
													{copiedKey === `fu-${prop.id}` ? '✓ Copied' : 'Copy'}
												</button>
											</div>
											<p class="text-[11px] text-text-2 whitespace-pre-wrap leading-relaxed">{followUpMap[prop.id]}</p>
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		{/if}

	<!-- ======================================================================= -->
	<!-- SUB-TAB 4: TELEGRAM & DISCORD INSTANT SNIPER ALERTS                     -->
	<!-- ======================================================================= -->
	{:else if activeSubTab === 'alerts'}
		{#if !isAuthenticated}
			<div class="rounded-[8px] border border-border bg-surface-1 p-10 text-center space-y-3">
				<Lock class="h-6 w-6 text-brand-400 mx-auto" />
				<p class="text-sm font-semibold text-text-1">Sign in to Arm Telegram &amp; Discord Sniper Alerts</p>
				<button
					type="button"
					onclick={() => onRequireAuth?.('Sign in to configure instant Telegram and Discord freelance alerts.', 'login')}
					class="h-8 px-4 rounded-[6px] bg-brand-500 text-white text-xs font-medium cursor-pointer"
				>
					Sign In / Demo
				</button>
			</div>
		{:else}
			<div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
				<div class="lg:col-span-7 rounded-[8px] border border-border bg-surface-1 p-4 space-y-4">
					<div class="flex items-center justify-between gap-2 flex-wrap">
						<div class="flex items-center gap-2">
							<Bell class="h-4 w-4 text-emerald-400" />
							<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
								Instant Freelance Sniper Alerts (Every 5 Minutes)
							</h3>
						</div>
						<button
							type="button"
							role="switch"
							aria-checked={alertEnabled}
							onclick={() => (alertEnabled = !alertEnabled)}
							class="inline-flex items-center gap-2.5 text-xs font-mono cursor-pointer shrink-0"
						>
							<span
								class={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors ${
									alertEnabled
										? 'bg-emerald-500/25 border-emerald-500/50'
										: 'bg-surface-3 border-border-strong'
								}`}
							>
								<span
									class={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
										alertEnabled ? 'translate-x-4 bg-emerald-400' : 'translate-x-0.5 bg-text-3'
									}`}
								></span>
							</span>
							<span class={alertEnabled ? 'text-emerald-400 font-semibold' : 'text-text-2'}>
								{alertEnabled ? 'ARMED (LIVE)' : 'PAUSED'}
							</span>
						</button>
					</div>

					<!-- Telegram Config -->
					<div class="rounded-[6px] border border-border bg-surface-2/30 p-3 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="text-xs font-semibold text-text-1">Telegram Bot (Fastest Mobile Push)</span>
							{#if alertSettings?.hasTelegramToken}
								<span class="text-[10px] font-mono text-emerald-400">Saved ({alertSettings.telegramTokenPreview})</span>
							{/if}
						</div>
						<p class="text-[10px] text-text-3">
							1) Message <strong>@BotFather</strong> → <code>/newbot</code> → copy Bot Token. 2) Message your bot once, then get your Chat ID from <strong>@userinfobot</strong>.
						</p>
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<input
								type="password"
								bind:value={tgTokenInput}
								placeholder={alertSettings?.hasTelegramToken ? 'Leave blank to keep saved token' : 'Telegram Bot Token (123456:ABC...)'}
								class="h-8 rounded-[5px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 placeholder:text-text-3"
							/>
							<input
								type="text"
								bind:value={tgChatIdInput}
								placeholder="Telegram Chat ID (e.g. 582910421)"
								class="h-8 rounded-[5px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 placeholder:text-text-3"
							/>
						</div>
					</div>

					<!-- Discord Config -->
					<div class="rounded-[6px] border border-border bg-surface-2/30 p-3 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="text-xs font-semibold text-text-1">Discord Channel Webhook</span>
							{#if alertSettings?.hasDiscordWebhook}
								<span class="text-[10px] font-mono text-emerald-400">Saved ({alertSettings.discordWebhookPreview})</span>
							{/if}
						</div>
						<p class="text-[10px] text-text-3">
							Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.
						</p>
						<input
							type="password"
							bind:value={dcWebhookInput}
							placeholder={alertSettings?.hasDiscordWebhook ? 'Leave blank to keep saved webhook' : 'https://discord.com/api/webhooks/...'}
							class="w-full h-8 rounded-[5px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 placeholder:text-text-3"
						/>
					</div>

					<!-- Sniper Trigger Filters -->
					<div class="space-y-2.5">
						<label class="block space-y-1">
							<span class="text-[11px] font-mono text-text-2">Target Keywords (comma-separated)</span>
							<input
								type="text"
								bind:value={alertKeywordsInput}
								class="w-full h-8 rounded-[5px] border border-border bg-surface-2 px-2.5 text-xs text-text-1"
							/>
						</label>

						<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
							<label class="space-y-1">
								<span class="text-[10px] font-mono text-text-3">Min Deal Score</span>
								<input type="number" min="20" max="100" bind:value={alertMinScore} class="w-full h-8 rounded border border-border bg-surface-2 px-2 text-xs font-mono text-text-1" />
							</label>
							<label class="space-y-1">
								<span class="text-[10px] font-mono text-text-3">Max Bids</span>
								<input type="number" min="1" max="100" bind:value={alertMaxBids} class="w-full h-8 rounded border border-border bg-surface-2 px-2 text-xs font-mono text-text-1" />
							</label>
							<label class="space-y-1">
								<span class="text-[10px] font-mono text-text-3">Max Age (min)</span>
								<input type="number" min="5" max="1440" bind:value={alertMaxAge} class="w-full h-8 rounded border border-border bg-surface-2 px-2 text-xs font-mono text-text-1" />
							</label>
							<label class="space-y-1">
								<span class="text-[10px] font-mono text-text-3">Min Budget ($)</span>
								<input type="number" min="0" bind:value={alertMinBudget} class="w-full h-8 rounded border border-border bg-surface-2 px-2 text-xs font-mono text-text-1" />
							</label>
						</div>
					</div>

					<div class="flex items-center gap-2 flex-wrap pt-1">
						<button
							type="button"
							onclick={handleSaveAlerts}
							disabled={isSavingAlerts}
							class="h-8 px-4 rounded-[5px] bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
						>
							{isSavingAlerts ? 'Saving...' : 'Save Alert Config'}
						</button>
						<button
							type="button"
							onclick={handleTestAlert}
							disabled={isTestingAlert}
							class="h-8 px-3 rounded-[5px] border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
						>
							<Send class="h-3.5 w-3.5" />
							<span>{isTestingAlert ? 'Sending Test...' : 'Send Test Alert'}</span>
						</button>
						<button
							type="button"
							onclick={handleScanNow}
							disabled={isScanningNow}
							class="h-8 px-3 rounded-[5px] border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
						>
							<Play class="h-3.5 w-3.5" />
							<span>{isScanningNow ? 'Scanning...' : 'Scan Live Now'}</span>
						</button>
					</div>

					{#if lastScanSummary}
						<div class="rounded-[6px] border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-mono text-emerald-300">
							{lastScanSummary}
						</div>
					{/if}
				</div>

				<!-- Right: Recent Dispatched Sniper Alerts -->
				<div class="lg:col-span-5 rounded-[8px] border border-border bg-surface-1 p-4 space-y-3">
					<div class="flex items-center justify-between gap-2">
						<h3 class="text-xs font-semibold uppercase tracking-wider text-text-1">
							Dispatched Alerts Log ({alertHistory.length})
						</h3>
						{#if alertSettings?.lastCheckedAt}
							<span class="text-[10px] font-mono text-text-3">
								Last scan: {new Date(alertSettings.lastCheckedAt).toLocaleTimeString()}
							</span>
						{/if}
					</div>

					{#if alertHistory.length === 0}
						<div class="py-10 text-center text-xs text-text-3 space-y-1">
							<p>No sniper alerts dispatched yet.</p>
							<p class="text-[11px]">Connect Telegram or Discord on the left and click <strong>Send Test Alert</strong> to verify instant delivery.</p>
						</div>
					{:else}
						<div class="space-y-2 max-h-[420px] overflow-y-auto">
							{#each alertHistory as item, idx (`${item.project_key}-${idx}`)}
								<a
									href={item.url}
									target="_blank"
									rel="noreferrer"
									class="block rounded-[6px] border border-border bg-surface-2/35 hover:border-brand-500/40 p-2.5 space-y-1 transition-colors"
								>
									<div class="flex items-center justify-between gap-2 text-[10px] font-mono text-text-3">
										<span class="uppercase text-emerald-400">{item.platform}</span>
										<span>{new Date(item.sent_at).toLocaleString()}</span>
									</div>
									<div class="text-xs font-medium text-text-1">{item.title}</div>
								</a>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		{/if}
	{/if}
</div>
