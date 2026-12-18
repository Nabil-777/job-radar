<script lang="ts">
	import {
		getMeDetails,
		changePassword,
		logoutUser,
		logoutAllSessions,
		getMyApiKeys,
		saveMyApiKeys,
		deleteMyApiKey,
		fetchGmailStatus,
		getGmailAuthUrl,
		disconnectGmailAccount,
		saveDefaultGmailCv,
		type AuthUser,
		type ActiveSession,
		type ApiKeyStatus,
		type GmailStatus
	} from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import {
		X,
		Shield,
		KeyRound,
		Monitor,
		LogOut,
		CheckCircle2,
		Lock,
		Key,
		Trash2,
		Sparkles,
		AlertTriangle,
		Mail,
		FileText,
		ExternalLink
	} from 'lucide-svelte';

	interface Props {
		isOpen: boolean;
		user: AuthUser | null;
		initialTab?: 'api-keys' | 'gmail' | 'security';
		onClose: () => void;
		onSignedOut: () => void;
		onApiKeysUpdated?: (status: ApiKeyStatus) => void;
	}

	let {
		isOpen,
		user,
		initialTab = 'api-keys',
		onClose,
		onSignedOut,
		onApiKeysUpdated
	}: Props = $props();

	let activeTab = $state<'api-keys' | 'gmail' | 'security'>('api-keys');
	let gmailStatus = $state<GmailStatus | null>(null);
	let isLoadingGmail = $state<boolean>(false);
	let isConnectingGmail = $state<boolean>(false);
	let isDisconnectingGmail = $state<boolean>(false);
	let isUploadingDefaultCv = $state<boolean>(false);
	let activeSessionsCount = $state<number>(1);
	let sessions = $state<ActiveSession[]>([]);
	let isLoadingSessions = $state<boolean>(false);

	// BYOK API Keys state
	let apiKeyStatus = $state<ApiKeyStatus | null>(null);
	let isLoadingKeys = $state<boolean>(false);
	let isSavingKeys = $state<boolean>(false);
	let geminiApiKey = $state<string>('');
	let geminiModel = $state<string>('');
	let groqApiKey = $state<string>('');
	let groqModel = $state<string>('');
	let openaiApiKey = $state<string>('');
	let openaiModel = $state<string>('');
	let customBaseUrl = $state<string>('');
	let customApiKey = $state<string>('');
	let customModel = $state<string>('');

	// Password state
	let currentPassword = $state<string>('');
	let newPassword = $state<string>('');
	let confirmPassword = $state<string>('');
	let isSavingPassword = $state<boolean>(false);
	let isRevokingAll = $state<boolean>(false);

	const hasKeyChanges = $derived.by(() => {
		if (geminiApiKey.trim() || groqApiKey.trim() || openaiApiKey.trim() || customApiKey.trim()) {
			return true;
		}
		if (!apiKeyStatus) return false;
		return (
			geminiModel.trim() !== (apiKeyStatus.providers.gemini.model || '').trim() ||
			groqModel.trim() !== (apiKeyStatus.providers.groq.model || '').trim() ||
			openaiModel.trim() !== (apiKeyStatus.providers.openai.model || '').trim() ||
			customBaseUrl.trim() !== (apiKeyStatus.providers.custom.baseUrl || '').trim() ||
			customModel.trim() !== (apiKeyStatus.providers.custom.model || '').trim()
		);
	});

	const canSubmitPassword = $derived(
		Boolean(currentPassword.trim() && newPassword.length >= 8 && newPassword === confirmPassword)
	);

	async function loadAccountData() {
		isLoadingSessions = true;
		isLoadingKeys = true;
		isLoadingGmail = true;
		try {
			const [details, keyStatus, gmStatus] = await Promise.all([
				getMeDetails(),
				getMyApiKeys().catch(() => null),
				fetchGmailStatus().catch(() => null)
			]);
			if (details) {
				activeSessionsCount = details.activeSessionsCount;
				sessions = details.sessions;
			}
			if (gmStatus) {
				gmailStatus = gmStatus;
			}
			const resolvedKeys = keyStatus || details?.apiKeyStatus || null;
			if (resolvedKeys) {
				apiKeyStatus = resolvedKeys;
				geminiModel = resolvedKeys.providers.gemini.model || '';
				groqModel = resolvedKeys.providers.groq.model || '';
				openaiModel = resolvedKeys.providers.openai.model || '';
				customBaseUrl = resolvedKeys.providers.custom.baseUrl || '';
				customModel = resolvedKeys.providers.custom.model || '';
				if (onApiKeysUpdated) onApiKeysUpdated(resolvedKeys);
			}
		} catch (err) {
			console.error(err);
		} finally {
			isLoadingSessions = false;
			isLoadingKeys = false;
			isLoadingGmail = false;
		}
	}

	async function handleConnectGmail() {
		isConnectingGmail = true;
		try {
			const { url } = await getGmailAuthUrl('/');
			window.location.href = url;
		} catch (err: any) {
			toast.error(err?.message || 'Could not start Google Mail connection');
			isConnectingGmail = false;
		}
	}

	async function handleDisconnectGmail() {
		isDisconnectingGmail = true;
		try {
			await disconnectGmailAccount();
			gmailStatus = gmailStatus
				? { ...gmailStatus, connected: false, gmailEmail: null, connectedAt: null }
				: null;
			toast.success('Google Mail disconnected and revoked');
		} catch (err: any) {
			toast.error(err?.message || 'Failed to disconnect Google Mail');
		} finally {
			isDisconnectingGmail = false;
		}
	}

	function handleUploadDefaultCv(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
			toast.error('Please select a PDF file.');
			input.value = '';
			return;
		}
		if (file.size > 3 * 1024 * 1024) {
			toast.error('Default CV PDF must be under 3 MB.');
			input.value = '';
			return;
		}
		isUploadingDefaultCv = true;
		const reader = new FileReader();
		reader.onload = async () => {
			try {
				const res = String(reader.result || '');
				const b64 = (res.includes(',') ? res.split(',')[1] : res) || '';
				const saved = await saveDefaultGmailCv(b64, file.name);
				if (gmailStatus) {
					gmailStatus = { ...gmailStatus, hasSavedCv: true, savedCvFilename: saved.savedCvFilename };
				}
				toast.success(`Saved default CV: ${saved.savedCvFilename}`);
			} catch (err: any) {
				toast.error(err?.message || 'Failed to save CV PDF');
			} finally {
				isUploadingDefaultCv = false;
				input.value = '';
			}
		};
		reader.readAsDataURL(file);
	}

	$effect(() => {
		if (isOpen && user) {
			activeTab = initialTab;
			geminiApiKey = '';
			groqApiKey = '';
			openaiApiKey = '';
			customApiKey = '';
			loadAccountData();
		}
	});

	async function handleSaveKeys(e: Event) {
		e.preventDefault();
		isSavingKeys = true;
		try {
			const payload: Record<string, string> = {};
			if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
			if (geminiModel.trim() !== (apiKeyStatus?.providers.gemini.model || '')) payload.geminiModel = geminiModel.trim();
			if (groqApiKey.trim()) payload.groqApiKey = groqApiKey.trim();
			if (groqModel.trim() !== (apiKeyStatus?.providers.groq.model || '')) payload.groqModel = groqModel.trim();
			if (openaiApiKey.trim()) payload.openaiApiKey = openaiApiKey.trim();
			if (openaiModel.trim() !== (apiKeyStatus?.providers.openai.model || '')) payload.openaiModel = openaiModel.trim();
			if (customApiKey.trim()) payload.customApiKey = customApiKey.trim();
			if (customBaseUrl.trim() !== (apiKeyStatus?.providers.custom.baseUrl || '')) payload.customBaseUrl = customBaseUrl.trim();
			if (customModel.trim() !== (apiKeyStatus?.providers.custom.model || '')) payload.customModel = customModel.trim();

			if (Object.keys(payload).length === 0) {
				toast.info('Enter a new API key or update a model before saving.');
				return;
			}

			const updated = await saveMyApiKeys(payload);
			apiKeyStatus = updated;
			geminiApiKey = '';
			groqApiKey = '';
			openaiApiKey = '';
			customApiKey = '';
			if (onApiKeysUpdated) onApiKeysUpdated(updated);
			toast.success(updated.message || 'API keys saved securely!');
		} catch (err: any) {
			toast.error(err.message || 'Failed to save API keys');
		} finally {
			isSavingKeys = false;
		}
	}

	async function handleDeleteKey(provider: 'gemini' | 'groq' | 'openai' | 'custom') {
		try {
			const updated = await deleteMyApiKey(provider);
			apiKeyStatus = updated;
			if (provider === 'gemini') geminiModel = '';
			if (provider === 'groq') groqModel = '';
			if (provider === 'openai') openaiModel = '';
			if (provider === 'custom') {
				customBaseUrl = '';
				customModel = '';
			}
			if (onApiKeysUpdated) onApiKeysUpdated(updated);
			toast.success(`Removed ${provider.toUpperCase()} API key`);
		} catch (err: any) {
			toast.error(err.message || `Failed to remove ${provider} key`);
		}
	}

	async function handlePasswordUpdate(e: Event) {
		e.preventDefault();
		if (newPassword.length < 8) {
			toast.error('New password must be at least 8 characters long');
			return;
		}
		if (newPassword !== confirmPassword) {
			toast.error('New password and confirmation do not match');
			return;
		}
		isSavingPassword = true;
		try {
			const res = await changePassword(currentPassword, newPassword);
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
			toast.success(
				res.revokedOtherSessions > 0
					? `Password updated! Signed out ${res.revokedOtherSessions} other session(s).`
					: 'Password updated successfully!'
			);
			await loadAccountData();
		} catch (err: any) {
			toast.error(err.message || 'Failed to update password');
		} finally {
			isSavingPassword = false;
		}
	}

	async function handleLogoutAll() {
		isRevokingAll = true;
		try {
			const res = await logoutAllSessions();
			toast.success(`Signed out from all devices (${res.revokedCount} session${res.revokedCount === 1 ? '' : 's'} revoked)`);
			onClose();
			onSignedOut();
		} catch (err: any) {
			toast.error(err.message || 'Failed to sign out all devices');
		} finally {
			isRevokingAll = false;
		}
	}

	function formatSessionDate(iso: string): string {
		try {
			return new Date(iso).toLocaleString(undefined, {
				month: 'short',
				day: 'numeric',
				hour: '2-digit',
				minute: '2-digit'
			});
		} catch {
			return iso;
		}
	}

	let isSigningOut = $state(false);
	async function handleSignOutCurrent() {
		isSigningOut = true;
		try {
			await logoutUser();
			toast.success('Signed out');
			onSignedOut();
			onClose();
		} catch (err: any) {
			toast.error(err?.message || 'Sign out failed');
		} finally {
			isSigningOut = false;
		}
	}

	function shortAgent(ua: string): string {
		if (!ua || ua === 'Unknown device') return 'Web Browser';
		if (/chrome|crios/i.test(ua) && !/edg/i.test(ua)) return 'Chrome Browser';
		if (/firefox|fxios/i.test(ua)) return 'Firefox Browser';
		if (/safari/i.test(ua) && !/chrome/i.test(ua)) return 'Safari Browser';
		if (/edg/i.test(ua)) return 'Edge Browser';
		if (/curl/i.test(ua)) return 'CLI / cURL Client';
		return ua.slice(0, 38);
	}
</script>

<svelte:window onkeydown={(e) => { if (isOpen && e.key === 'Escape') onClose(); }} />

{#if isOpen && user}
	<div
		aria-hidden="true"
		onclick={onClose}
		class="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm"
	></div>

	<div class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 pointer-events-none">
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Account Settings"
			class="pointer-events-auto w-full max-w-[540px] max-h-[90vh] flex flex-col overflow-hidden rounded-[16px] bg-surface-container shadow-2xl animate-in zoom-in-95 duration-150"
		>
			<!-- Fixed Header & Tabs -->
			<div class="p-4 sm:p-5 pb-3 border-b border-border space-y-3 shrink-0">
				<div class="flex items-start justify-between gap-3">
					<div class="flex items-center gap-3 min-w-0">
						<div class="h-10 w-10 rounded-[16px] bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 font-bold text-sm shrink-0">
							{(user.fullName || user.email).slice(0, 2)}
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-2">
								<h3 class="text-base font-medium text-on-surface truncate">{user.fullName}</h3>
								{#if user.role === 'admin'}
									<span class="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300 shrink-0">
										Admin
									</span>
								{:else}
									<span class="rounded bg-surface-2 border border-border px-1.5 py-0.5 text-[11px] text-text-3 shrink-0">
										User
									</span>
								{/if}
							</div>
							<p class="text-[11px] text-text-3 truncate">{user.email}</p>
						</div>
					</div>
					<div class="flex items-center gap-1.5 shrink-0">
						<button
							type="button"
							disabled={isSigningOut}
							onclick={handleSignOutCurrent}
							class="h-8 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-rose-500/12 hover:border-rose-500/30 text-text-2 hover:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
							title="Sign out of this device"
						>
							<LogOut class="h-3.5 w-3.5" />
							<span>Sign Out</span>
						</button>
						<button
							type="button"
							onclick={onClose}
							aria-label="Close account modal"
							class="h-8 w-8 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors cursor-pointer"
						>
							<X class="h-4 w-4" />
						</button>
					</div>
				</div>

				<!-- Tab Switcher -->
				<div class="grid grid-cols-3 gap-1.5 rounded-[16px] bg-surface-container p-1">
					<button
						type="button"
						onclick={() => (activeTab = 'api-keys')}
						class={`h-8 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
							activeTab === 'api-keys'
								? 'bg-surface-1 text-text-1 border border-border shadow-sm'
								: 'text-text-2 hover:text-text-1'
						}`}
					>
						<Key class="h-3.5 w-3.5 text-amber-400 shrink-0" />
						<span>API Keys</span>
					</button>
					<button
						type="button"
						onclick={() => (activeTab = 'gmail')}
						class={`h-8 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
							activeTab === 'gmail'
								? 'bg-surface-1 text-text-1 border border-border shadow-sm'
								: 'text-text-2 hover:text-text-1'
						}`}
					>
						<Mail class="h-3.5 w-3.5 text-sky-400 shrink-0" />
						<span>Gmail</span>
						{#if gmailStatus?.connected}
							<span class="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0"></span>
						{/if}
					</button>
					<button
						type="button"
						onclick={() => (activeTab = 'security')}
						class={`h-8 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
							activeTab === 'security'
								? 'bg-surface-1 text-text-1 border border-border shadow-sm'
								: 'text-text-2 hover:text-text-1'
						}`}
					>
						<Shield class="h-3.5 w-3.5 text-emerald-400 shrink-0" />
						<span>Security</span>
					</button>
				</div>
			</div>

			<!-- Scrollable Body -->
			<div class="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">

		{#if activeTab === 'api-keys'}
			<!-- BYOK / Admin Key Status Banner -->
			{#if user.role === 'admin'}
				<div class="rounded-[16px] border border-emerald-500/30 bg-emerald-500/10 p-3.5 space-y-1">
					<div class="flex items-center gap-2 text-xs font-semibold text-emerald-300">
						<Sparkles class="h-3.5 w-3.5" />
						<span>Admin Mode — Server API Keys Active</span>
					</div>
					<p class="text-[11px] text-text-2 leading-relaxed">
						As Admin, your account automatically uses the server <code class="font-mono text-emerald-300">.env</code> providers
						{#if apiKeyStatus?.serverProviders?.length}
							(<span class="font-mono text-text-1">{apiKeyStatus.serverProviders.join(', ')}</span>)
						{/if}.
						Regular users have zero access to these keys and must enter their own keys below.
					</p>
				</div>
			{:else}
				<div class={`rounded-[16px] border p-3.5 space-y-1 ${
					apiKeyStatus?.hasActiveAiProvider
						? 'border-emerald-500/30 bg-emerald-500/10'
						: 'border-amber-500/30 bg-amber-500/10'
				}`}>
					<div class={`flex items-center gap-2 text-xs font-semibold ${
						apiKeyStatus?.hasActiveAiProvider ? 'text-emerald-300' : 'text-amber-300'
					}`}>
						{#if apiKeyStatus?.hasActiveAiProvider}
							<CheckCircle2 class="h-3.5 w-3.5" />
							<span>Personal API Keys Active ({apiKeyStatus.activeProviders.join(', ')})</span>
						{:else}
							<AlertTriangle class="h-3.5 w-3.5" />
							<span>Bring Your Own API Keys Required for AI Features</span>
						{/if}
					</div>
					<p class="text-[11px] text-text-2 leading-relaxed">
						Enter your own Gemini, Groq, OpenAI, or custom API key below to unlock AI CV tailoring, cover letters, and pitch generation. Keys are encrypted at rest with AES-256-GCM and never shared.
					</p>
				</div>
			{/if}

			{#if isLoadingKeys}
				<div class="text-[11px] text-text-3 py-4 text-center">Loading encrypted API vault...</div>
			{:else}
				<form onsubmit={handleSaveKeys} class="space-y-3.5 text-xs">
					<!-- Gemini -->
					<div class="rounded-[16px] bg-surface-container p-3.5 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="font-semibold text-text-1">Google Gemini API Key</span>
							<div class="flex items-center gap-2">
								{#if apiKeyStatus?.providers.gemini.configured}
									<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[11px] text-emerald-300">
										Saved {apiKeyStatus.providers.gemini.masked}
									</span>
									<button
										type="button"
										onclick={() => handleDeleteKey('gemini')}
										class="text-rose-400 hover:text-rose-300 cursor-pointer"
										title="Remove Gemini key"
									>
										<Trash2 class="h-3.5 w-3.5" />
									</button>
								{:else}
									<span class="text-[11px] text-text-3">Not set</span>
								{/if}
							</div>
						</div>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
							<input
								type="password"
								bind:value={geminiApiKey}
								placeholder={apiKeyStatus?.providers.gemini.configured ? 'Enter new key to replace...' : 'AIza...'}
								class="sm:col-span-2 h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
							<input
								type="text"
								bind:value={geminiModel}
								placeholder="Model (optional)"
								class="h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<!-- Groq -->
					<div class="rounded-[16px] bg-surface-container p-3.5 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="font-semibold text-text-1">Groq API Key</span>
							<div class="flex items-center gap-2">
								{#if apiKeyStatus?.providers.groq.configured}
									<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[11px] text-emerald-300">
										Saved {apiKeyStatus.providers.groq.masked}
									</span>
									<button
										type="button"
										onclick={() => handleDeleteKey('groq')}
										class="text-rose-400 hover:text-rose-300 cursor-pointer"
										title="Remove Groq key"
									>
										<Trash2 class="h-3.5 w-3.5" />
									</button>
								{:else}
									<span class="text-[11px] text-text-3">Not set</span>
								{/if}
							</div>
						</div>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
							<input
								type="password"
								bind:value={groqApiKey}
								placeholder={apiKeyStatus?.providers.groq.configured ? 'Enter new key to replace...' : 'gsk_...'}
								class="sm:col-span-2 h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
							<input
								type="text"
								bind:value={groqModel}
								placeholder="Model (optional)"
								class="h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<!-- OpenAI -->
					<div class="rounded-[16px] bg-surface-container p-3.5 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="font-semibold text-text-1">OpenAI API Key</span>
							<div class="flex items-center gap-2">
								{#if apiKeyStatus?.providers.openai.configured}
									<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[11px] text-emerald-300">
										Saved {apiKeyStatus.providers.openai.masked}
									</span>
									<button
										type="button"
										onclick={() => handleDeleteKey('openai')}
										class="text-rose-400 hover:text-rose-300 cursor-pointer"
										title="Remove OpenAI key"
									>
										<Trash2 class="h-3.5 w-3.5" />
									</button>
								{:else}
									<span class="text-[11px] text-text-3">Not set</span>
								{/if}
							</div>
						</div>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
							<input
								type="password"
								bind:value={openaiApiKey}
								placeholder={apiKeyStatus?.providers.openai.configured ? 'Enter new key to replace...' : 'sk-...'}
								class="sm:col-span-2 h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
							<input
								type="text"
								bind:value={openaiModel}
								placeholder="gpt-4o-mini"
								class="h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<!-- Custom OpenAI-Compatible -->
					<div class="rounded-[16px] bg-surface-container p-3.5 space-y-2">
						<div class="flex items-center justify-between gap-2">
							<span class="font-semibold text-text-1">Custom OpenAI-Compatible Endpoint</span>
							<div class="flex items-center gap-2">
								{#if apiKeyStatus?.providers.custom.configured}
									<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[11px] text-emerald-300">
										Saved {apiKeyStatus.providers.custom.masked}
									</span>
									<button
										type="button"
										onclick={() => handleDeleteKey('custom')}
										class="text-rose-400 hover:text-rose-300 cursor-pointer"
										title="Remove Custom endpoint"
									>
										<Trash2 class="h-3.5 w-3.5" />
									</button>
								{:else}
									<span class="text-[11px] text-text-3">Optional</span>
								{/if}
							</div>
						</div>
						<input
							type="url"
							bind:value={customBaseUrl}
							placeholder="https://openrouter.ai/api/v1"
							class="w-full h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
						/>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
							<input
								type="password"
								bind:value={customApiKey}
								placeholder={apiKeyStatus?.providers.custom.configured ? 'Enter new key to replace...' : 'API Key'}
								class="sm:col-span-2 h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
							<input
								type="text"
								bind:value={customModel}
								placeholder="Model ID"
								class="h-8 rounded-[12px] border border-border bg-surface-1 px-2.5 text-xs font-mono text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<button
						type="submit"
						disabled={isSavingKeys || !hasKeyChanges}
						class="w-full h-9 rounded-full bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
					>
						{#if isSavingKeys}
							Encrypting &amp; Saving...
						{:else if !hasKeyChanges}
							{apiKeyStatus?.hasActiveAiProvider ? 'API Keys Saved ✓' : 'Enter an API Key Above to Save'}
						{:else}
							Save My API Keys (AES-256 Encrypted)
						{/if}
					</button>
				</form>
			{/if}
		{:else if activeTab === 'gmail'}
			<div class="space-y-3 text-xs">
				<div class="rounded-[16px] bg-surface-container-low p-4 space-y-3">
					<div class="flex items-start justify-between gap-3">
						<div class="flex items-center gap-2.5">
							<div class="h-9 w-9 rounded-[12px] bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
								<Mail class="h-4 w-4" />
							</div>
							<div>
								<h4 class="text-sm font-medium text-on-surface">Google Mail (Direct Send & Drafts)</h4>
								<p class="text-[11px] text-text-3">
									Send cover letters and attach your PDF CV directly from JobRadar using your own Gmail account.
								</p>
							</div>
						</div>
					</div>

					{#if isLoadingGmail}
						<p class="text-[11px] text-text-3 py-2">Checking Gmail connection...</p>
					{:else if gmailStatus?.connected}
						<div class="rounded-[12px] border border-emerald-500/30 bg-emerald-500/10 p-3 flex items-center justify-between gap-3 flex-wrap">
							<div class="flex items-center gap-2 min-w-0">
								<CheckCircle2 class="h-4 w-4 text-emerald-400 shrink-0" />
								<div class="min-w-0">
									<p class="text-xs font-semibold text-on-surface truncate">{gmailStatus.gmailEmail}</p>
									<p class="text-[11px] text-text-3">
										Sent last 24h: {gmailStatus.sentToday} / {gmailStatus.dailyLimit} · Tokens encrypted with AES-256-GCM
									</p>
								</div>
							</div>
							<button
								type="button"
								onclick={handleDisconnectGmail}
								disabled={isDisconnectingGmail}
								class="h-8 px-3 rounded-full border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
							>
								<Trash2 class="h-3.5 w-3.5" />
								<span>{isDisconnectingGmail ? 'Disconnecting...' : 'Disconnect'}</span>
							</button>
						</div>
					{:else if gmailStatus && !gmailStatus.configured}
						<div class="rounded-[12px] border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
							<div class="flex items-center gap-2 text-amber-300 font-medium">
								<AlertTriangle class="h-4 w-4 shrink-0" />
								<span>Google OAuth credentials not set on server yet</span>
							</div>
							<p class="text-[11px] text-text-2 leading-relaxed">
								Add <code class="px-1 py-0.5 rounded bg-surface-1 text-on-surface">GOOGLE_CLIENT_ID</code> and <code class="px-1 py-0.5 rounded bg-surface-1 text-on-surface">GOOGLE_CLIENT_SECRET</code> in Vercel Environment Variables, and authorize this Redirect URI in Google Cloud Console:
							</p>
							{#if gmailStatus.redirectUri}
								<code class="block rounded-[8px] bg-surface-1 px-2.5 py-1.5 text-[11px] text-on-surface break-all select-all">
									{gmailStatus.redirectUri}
								</code>
							{/if}
						</div>
					{:else}
						<div class="space-y-2.5">
							<p class="text-[11px] text-text-2 leading-relaxed">
								JobRadar only requests permission to send or save drafts on your explicit click. We never read your inbox, and your OAuth refresh token is encrypted at rest with AES-256-GCM.
							</p>
							<button
								type="button"
								onclick={handleConnectGmail}
								disabled={isConnectingGmail}
								class="w-full h-9 rounded-full bg-primary text-on-primary font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
							>
								<Mail class="h-3.5 w-3.5" />
								<span>{isConnectingGmail ? 'Redirecting to Google...' : 'Connect Google Mail'}</span>
								<ExternalLink class="h-3.5 w-3.5" />
							</button>
						</div>
					{/if}
				</div>

				<!-- Saved CV PDF Readiness -->
				<div class="rounded-[16px] bg-surface-container-low p-3.5 flex items-center justify-between gap-3 flex-wrap">
					<div class="flex items-center gap-2.5 min-w-0">
						<FileText class="h-4 w-4 text-primary shrink-0" />
						<div class="min-w-0">
							<p class="text-xs font-medium text-on-surface">Default CV PDF Attachment</p>
							{#if gmailStatus?.hasSavedCv}
								<p class="text-[11px] text-emerald-400 truncate">Ready: {gmailStatus.savedCvFilename}</p>
							{:else}
								<p class="text-[11px] text-amber-300">No CV PDF saved yet — upload once to auto-attach to every email.</p>
							{/if}
						</div>
					</div>
					<label class="h-8 px-3 rounded-full bg-secondary-container text-on-secondary-container text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0">
						<span>{isUploadingDefaultCv ? 'Saving...' : (gmailStatus?.hasSavedCv ? 'Replace PDF' : 'Upload CV PDF')}</span>
						<input type="file" accept="application/pdf,.pdf" onchange={handleUploadDefaultCv} class="hidden" />
					</label>
				</div>
			</div>
		{:else}
			<!-- Session Security Info -->
			<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<Shield class="h-4 w-4 text-emerald-400" />
						<h4 class="text-sm font-medium text-on-surface">Active Sessions</h4>
					</div>
					<span class="rounded bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-400">
						{activeSessionsCount} active · httpOnly Cookie
					</span>
				</div>

				{#if isLoadingSessions}
					<div class="text-[11px] text-text-3 py-2">Loading sessions...</div>
				{:else if sessions.length > 0}
					<div class="space-y-1.5 max-h-36 overflow-y-auto pr-1">
						{#each sessions as ses (ses.id)}
							<div class="flex items-center justify-between rounded-[12px] border border-border/70 bg-surface-1 px-2.5 py-2 text-[11px]">
								<div class="flex items-center gap-2 min-w-0">
									<Monitor class="h-3.5 w-3.5 text-text-3 shrink-0" />
									<div class="truncate">
										<span class="text-text-1 font-medium">{shortAgent(ses.userAgent)}</span>
										<span class="text-text-3 text-[11px] block">Started {formatSessionDate(ses.createdAt)}</span>
									</div>
								</div>
								{#if ses.isCurrent}
									<span class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-400 shrink-0">
										<CheckCircle2 class="h-2.5 w-2.5" />
										<span>Current</span>
									</span>
								{/if}
							</div>
						{/each}
					</div>
				{:else}
					<p class="text-[11px] text-text-3">Your session is secured via httpOnly cookie & SQLite revocation store.</p>
				{/if}

				<button
					type="button"
					onclick={handleLogoutAll}
					disabled={isRevokingAll}
					class="w-full h-8 rounded-full border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
				>
					<LogOut class="h-3.5 w-3.5" />
					<span>{isRevokingAll ? 'Revoking sessions...' : 'Sign Out From All Devices'}</span>
				</button>
			</div>

			<!-- Change Password Form -->
			<form onsubmit={handlePasswordUpdate} class="rounded-[16px] bg-surface-container p-4 space-y-3 text-xs">
				<div class="flex items-center gap-2">
					<KeyRound class="h-4 w-4 text-brand-400" />
					<h4 class="text-sm font-medium text-on-surface">Change Password</h4>
				</div>

				<div class="space-y-1">
					<label for="acct-current-password" class="text-[11px] text-text-3 block">Current Password</label>
					<div class="relative">
						<Lock class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
						<input
							id="acct-current-password"
							type="password"
							bind:value={currentPassword}
							required
							autocomplete="current-password"
							placeholder="Enter current password"
							class="w-full h-8 rounded-[12px] border border-border bg-surface-1 pl-9 pr-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					<div class="space-y-1">
						<label for="acct-new-password" class="text-[11px] text-text-3 block">New Password</label>
						<input
							id="acct-new-password"
							type="password"
							bind:value={newPassword}
							required
							minlength="8"
							autocomplete="new-password"
							placeholder="Min. 8 chars"
							class="w-full h-8 rounded-[12px] border border-border bg-surface-1 px-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
						/>
					</div>

					<div class="space-y-1">
						<label for="acct-confirm-password" class="text-[11px] text-text-3 block">Confirm Password</label>
						<input
							id="acct-confirm-password"
							type="password"
							bind:value={confirmPassword}
							required
							minlength="8"
							autocomplete="new-password"
							placeholder="Repeat password"
							class="w-full h-8 rounded-[12px] border border-border bg-surface-1 px-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
						/>
					</div>
				</div>

				<button
					type="submit"
					disabled={isSavingPassword || !canSubmitPassword}
					class="w-full h-9 rounded-full bg-brand-500 hover:bg-brand-400 text-[#0B0B0C] font-semibold text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
				>
					{isSavingPassword ? 'Updating...' : 'Update Password & Revoke Other Devices'}
				</button>
			</form>
		{/if}
			</div>
		</div>
	</div>
{/if}
