<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { loginUser, demoLogin, getMe } from '#lib/api.js';
	import BrandLogo from '#lib/components/BrandLogo.svelte';
	import { toast } from 'svelte-sonner';
	import {
		ArrowLeft,
		Lock,
		Mail,
		Eye,
		EyeOff,
		Zap,
		ShieldCheck,
		FileText,
		Sparkles,
		Kanban
	} from 'lucide-svelte';

	let email = $state<string>('');
	let password = $state<string>('');
	let showPassword = $state<boolean>(false);
	let isLoading = $state<boolean>(false);
	let errorMessage = $state<string>('');
	let nextUrl = $state<string>('/');

	function getSafeNext(): string {
		if (typeof window === 'undefined') return '/';
		const params = new URLSearchParams(window.location.search);
		const next = params.get('next') || '/';
		return next.startsWith('/') && !next.startsWith('//') ? next : '/';
	}

	onMount(async () => {
		nextUrl = getSafeNext();
		const existing = await getMe();
		if (existing) {
			goto(nextUrl);
		}
	});

	async function handleSubmit(e: Event) {
		e.preventDefault();
		errorMessage = '';
		isLoading = true;
		try {
			await loginUser(email.trim(), password);
			toast.success('Welcome back to JobRadar!');
			goto(nextUrl);
		} catch (err: any) {
			errorMessage = err.message || 'Invalid email or password';
			toast.error(errorMessage);
		} finally {
			isLoading = false;
		}
	}

	async function handleDemo() {
		isLoading = true;
		try {
			await demoLogin();
			toast.success('Signed in as Demo Engineer!');
			goto(nextUrl);
		} catch (err: any) {
			toast.error(err.message || 'Demo login failed');
		} finally {
			isLoading = false;
		}
	}
</script>

<svelte:head>
	<title>Sign In — JobRadar Maroc</title>
</svelte:head>

<div class="min-h-screen bg-surface-0 flex flex-col">
	<!-- Top Minimal Bar -->
	<header class="border-b border-border bg-surface-1/80 backdrop-blur-md">
		<div class="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
			<a href="/" class="flex items-center hover:opacity-90 transition-opacity">
				<BrandLogo variant="lockup" size={30} showVersion={true} />
			</a>

			<a
				href="/"
				class="h-8 px-3 rounded-[6px] border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
			>
				<ArrowLeft class="h-3.5 w-3.5" />
				<span>Back to Job Radar</span>
			</a>
		</div>
	</header>

	<!-- Centered Split Workspace -->
	<main class="flex-1 flex items-center justify-center px-4 py-10">
		<div class="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
			<!-- Left Value Column -->
			<div class="space-y-5 hidden md:block pr-4">
				<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-[11px] font-mono text-emerald-400">
					<ShieldCheck class="h-3.5 w-3.5" />
					<span>httpOnly Cookie · Server-Side Revocation</span>
				</div>

				<h1 class="text-3xl font-normal tracking-tight text-text-1 leading-tight">
					Pick up right where your <em class="font-serif italic text-brand-400">search left off.</em>
				</h1>

				<p class="text-xs text-text-2 leading-relaxed">
					Browse Moroccan PFE internships and remote engineering roles freely. Sign in to unlock your personal AI career workspace.
				</p>

				<div class="space-y-3 pt-2">
					<div class="flex items-start gap-3 text-xs">
						<div class="h-7 w-7 rounded-[6px] bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 shrink-0">
							<FileText class="h-3.5 w-3.5" />
						</div>
						<div>
							<p class="font-medium text-text-1">ATS-Optimized Tailored CV Studio</p>
							<p class="text-text-3 text-[11px]">6 LaTeX & executive templates with zero fabricated facts.</p>
						</div>
					</div>

					<div class="flex items-start gap-3 text-xs">
						<div class="h-7 w-7 rounded-[6px] bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
							<Sparkles class="h-3.5 w-3.5" />
						</div>
						<div>
							<p class="font-medium text-text-1">Humanized 4-in-1 Pitch Suite</p>
							<p class="text-text-3 text-[11px]">Natural Cold Emails, LinkedIn DMs, and Cover Letters in FR/EN.</p>
						</div>
					</div>

					<div class="flex items-start gap-3 text-xs">
						<div class="h-7 w-7 rounded-[6px] bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
							<Kanban class="h-3.5 w-3.5" />
						</div>
						<div>
							<p class="font-medium text-text-1">Private Application Kanban & Match DNA</p>
							<p class="text-text-3 text-[11px]">Isolated per account in SQLite with CSV export.</p>
						</div>
					</div>
				</div>
			</div>

			<!-- Right Auth Card -->
			<div class="rounded-[10px] border border-border bg-surface-1 p-6 sm:p-7 shadow-2xl space-y-5">
				<div class="space-y-1">
					<h2 class="text-lg font-semibold text-text-1">Sign in to your account</h2>
					<p class="text-xs text-text-3">Enter your credentials or try the 1-click demo engineer profile.</p>
				</div>

				<button
					type="button"
					onclick={handleDemo}
					disabled={isLoading}
					class="w-full h-9 rounded-[6px] border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
				>
					<Zap class="h-3.5 w-3.5 fill-current" />
					<span>1-Click Instant Demo Engineer</span>
				</button>

				<div class="relative flex items-center justify-center">
					<div class="border-t border-border w-full"></div>
					<span class="bg-surface-1 px-3 text-[11px] font-mono text-text-3 absolute">or with email</span>
				</div>

				<form onsubmit={handleSubmit} class="space-y-4 text-xs">
					{#if errorMessage}
						<div role="alert" class="rounded-[6px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
							{errorMessage}
						</div>
					{/if}
					<div class="space-y-1.5">
						<label for="login-email" class="font-mono text-[11px] text-text-3 block">Email Address</label>
						<div class="relative">
							<Mail class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="login-email"
								type="email"
								bind:value={email}
								placeholder="engineer@jobradar.ma"
								required
								autocomplete="email"
								class="w-full h-9 rounded-[6px] border border-border bg-surface-2 pl-9 pr-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<div class="space-y-1.5">
						<label for="login-password" class="font-mono text-[11px] text-text-3 block">Password</label>
						<div class="relative">
							<Lock class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="login-password"
								type={showPassword ? 'text' : 'password'}
								bind:value={password}
								placeholder="••••••••••••"
								required
								autocomplete="current-password"
								class="w-full h-9 rounded-[6px] border border-border bg-surface-2 pl-9 pr-9 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
							/>
							<button
								type="button"
								onclick={() => (showPassword = !showPassword)}
								aria-label={showPassword ? 'Hide password' : 'Show password'}
								class="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-3 hover:text-text-1 transition-colors cursor-pointer"
							>
								{#if showPassword}
									<EyeOff class="h-3.5 w-3.5" />
								{:else}
									<Eye class="h-3.5 w-3.5" />
								{/if}
							</button>
						</div>
					</div>

					<button
						type="submit"
						disabled={isLoading}
						class="w-full h-9 rounded-[6px] bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs transition-colors cursor-pointer disabled:opacity-50"
					>
						{isLoading ? 'Signing in...' : 'Sign In'}
					</button>
				</form>

				<div class="text-center pt-3 border-t border-border text-xs text-text-3">
					<span>New to JobRadar? </span>
					<a href="/signup" class="text-brand-400 hover:underline font-medium">Create a free account</a>
				</div>
			</div>
		</div>
	</main>
</div>
