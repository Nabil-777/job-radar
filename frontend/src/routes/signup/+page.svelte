<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { registerUser, demoLogin, getMe } from '#lib/api.js';
	import BrandLogo from '#lib/components/BrandLogo.svelte';
	import { toast } from 'svelte-sonner';
	import {
		ArrowLeft,
		Lock,
		Mail,
		User,
		Eye,
		EyeOff,
		Zap,
		ShieldCheck,
		Check
	} from 'lucide-svelte';

	let fullName = $state<string>('');
	let email = $state<string>('');
	let password = $state<string>('');
	let confirmPassword = $state<string>('');
	let showPassword = $state<boolean>(false);
	let isLoading = $state<boolean>(false);
	let errorMessage = $state<string>('');
	let nextUrl = $state<string>('/');

	const passwordStrength = $derived.by(() => {
		if (!password) return { score: 0, label: '', color: 'bg-surface-3' };
		let score = 0;
		if (password.length >= 8) score++;
		if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
		if (/\d/.test(password)) score++;
		if (/[^A-Za-z0-9]/.test(password) || password.length >= 12) score++;
		if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-red-500' };
		if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500' };
		if (score === 3) return { score: 3, label: 'Good', color: 'bg-brand-500' };
		return { score: 4, label: 'Strong', color: 'bg-emerald-500' };
	});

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
		if (fullName.trim().length < 2) {
			errorMessage = 'Please enter your full name (min 2 characters)';
			toast.error(errorMessage);
			return;
		}
		if (password.length < 8) {
			errorMessage = 'Password must be at least 8 characters long';
			toast.error(errorMessage);
			return;
		}
		if (password !== confirmPassword) {
			errorMessage = 'Passwords do not match';
			toast.error(errorMessage);
			return;
		}

		isLoading = true;
		try {
			await registerUser(email.trim(), password, fullName.trim());
			toast.success('Account created! Welcome to JobRadar.');
			goto(nextUrl);
		} catch (err: any) {
			errorMessage = err.message || 'Registration failed';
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
	<title>Create Free Account — JobRadar Maroc</title>
</svelte:head>

<div class="min-h-screen bg-surface-0 flex flex-col">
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

	<main class="flex-1 flex items-center justify-center px-4 py-10">
		<div class="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
			<!-- Left Value Column -->
			<div class="space-y-5 hidden md:block pr-4">
				<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-brand-500/25 bg-brand-500/10 text-[11px] font-mono text-brand-400">
					<ShieldCheck class="h-3.5 w-3.5" />
					<span>Free Account · Full Data Isolation</span>
				</div>

				<h1 class="text-3xl font-normal tracking-tight text-text-1 leading-tight">
					Build your personal <em class="font-serif italic text-brand-400">career radar.</em>
				</h1>

				<p class="text-xs text-text-2 leading-relaxed">
					Upload your PDF resume once, get instant ATS match scores across 19 live job boards, and generate tailored resumes & human emails per role.
				</p>

				<ul class="space-y-2.5 pt-2 text-xs text-text-2">
					<li class="flex items-center gap-2">
						<Check class="h-4 w-4 text-emerald-400 shrink-0" />
						<span>Private CV profile stored securely under your account</span>
					</li>
					<li class="flex items-center gap-2">
						<Check class="h-4 w-4 text-emerald-400 shrink-0" />
						<span>Bcrypt password hashing + httpOnly revocable sessions</span>
					</li>
					<li class="flex items-center gap-2">
						<Check class="h-4 w-4 text-emerald-400 shrink-0" />
						<span>Unlimited ATS A4 PDF exports & application tracking</span>
					</li>
				</ul>
			</div>

			<!-- Right Signup Card -->
			<div class="rounded-[10px] border border-border bg-surface-1 p-6 sm:p-7 shadow-2xl space-y-5">
				<div class="space-y-1">
					<h2 class="text-lg font-semibold text-text-1">Create your free account</h2>
					<p class="text-xs text-text-3">Takes less than 30 seconds — no credit card required.</p>
				</div>

				<button
					type="button"
					onclick={handleDemo}
					disabled={isLoading}
					class="w-full h-9 rounded-[6px] border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
				>
					<Zap class="h-3.5 w-3.5 fill-current" />
					<span>Or try 1-Click Demo Engineer</span>
				</button>

				<div class="relative flex items-center justify-center">
					<div class="border-t border-border w-full"></div>
					<span class="bg-surface-1 px-3 text-[11px] font-mono text-text-3 absolute">sign up with email</span>
				</div>

				<form onsubmit={handleSubmit} class="space-y-3.5 text-xs">
					{#if errorMessage}
						<div role="alert" class="rounded-[6px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
							{errorMessage}
						</div>
					{/if}
					<div class="space-y-1">
						<label for="signup-fullname" class="font-mono text-[11px] text-text-3 block">Full Name</label>
						<div class="relative">
							<User class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="signup-fullname"
								type="text"
								bind:value={fullName}
								placeholder="Nabil Baghoughi"
								required
								minlength="2"
								autocomplete="name"
								class="w-full h-9 rounded-[6px] border border-border bg-surface-2 pl-9 pr-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<div class="space-y-1">
						<label for="signup-email" class="font-mono text-[11px] text-text-3 block">Email Address</label>
						<div class="relative">
							<Mail class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="signup-email"
								type="email"
								bind:value={email}
								placeholder="engineer@jobradar.ma"
								required
								autocomplete="email"
								class="w-full h-9 rounded-[6px] border border-border bg-surface-2 pl-9 pr-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<div class="space-y-1">
						<div class="flex items-center justify-between">
							<label for="signup-password" class="font-mono text-[11px] text-text-3">Password</label>
							{#if passwordStrength.label}
								<span class="text-[10px] font-mono text-text-3">{passwordStrength.label}</span>
							{/if}
						</div>
						<div class="relative">
							<Lock class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="signup-password"
								type={showPassword ? 'text' : 'password'}
								bind:value={password}
								placeholder="Min. 8 characters"
								required
								minlength="8"
								autocomplete="new-password"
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
						{#if password}
							<div class="grid grid-cols-4 gap-1 pt-1">
								{#each [1, 2, 3, 4] as lvl}
									<div class={`h-1 rounded-full transition-colors ${passwordStrength.score >= lvl ? passwordStrength.color : 'bg-surface-3'}`}></div>
								{/each}
							</div>
						{/if}
					</div>

					<div class="space-y-1">
						<label for="signup-confirm" class="font-mono text-[11px] text-text-3 block">Confirm Password</label>
						<div class="relative">
							<Lock class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
							<input
								id="signup-confirm"
								type={showPassword ? 'text' : 'password'}
								bind:value={confirmPassword}
								placeholder="Repeat password"
								required
								minlength="8"
								autocomplete="new-password"
								class="w-full h-9 rounded-[6px] border border-border bg-surface-2 pl-9 pr-3 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
							/>
						</div>
					</div>

					<button
						type="submit"
						disabled={isLoading}
						class="w-full h-9 rounded-[6px] bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs transition-colors cursor-pointer disabled:opacity-50 mt-1"
					>
						{isLoading ? 'Creating account...' : 'Create Free Account'}
					</button>
				</form>

				<div class="text-center pt-3 border-t border-border text-xs text-text-3">
					<span>Already have an account? </span>
					<a href="/login" class="text-brand-400 hover:underline font-medium">Sign in</a>
				</div>
			</div>
		</div>
	</main>
</div>
