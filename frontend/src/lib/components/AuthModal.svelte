<script lang="ts">
	import { loginUser, registerUser, demoLogin, type AuthUser } from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import { X, Lock, Mail, User, Zap, Eye, EyeOff, ShieldCheck, ArrowUpRight } from 'lucide-svelte';

	interface Props {
		isOpen: boolean;
		initialMode?: 'login' | 'register';
		reason?: string;
		onClose: () => void;
		onAuthSuccess: (user: AuthUser) => void;
	}

	let {
		isOpen,
		initialMode = 'login',
		reason = '',
		onClose,
		onAuthSuccess
	}: Props = $props();

	let mode = $state<'login' | 'register'>('login');
	let email = $state<string>('');
	let password = $state<string>('');
	let fullName = $state<string>('');
	let showPassword = $state<boolean>(false);
	let isLoading = $state<boolean>(false);
	let errorMessage = $state<string>('');

	$effect(() => {
		if (isOpen) {
			mode = initialMode;
			errorMessage = '';
		}
	});

	async function handleSubmit(e: Event) {
		e.preventDefault();
		errorMessage = '';
		if (mode === 'register' && password.length < 8) {
			errorMessage = 'Password must be at least 8 characters long';
			toast.error(errorMessage);
			return;
		}
		isLoading = true;

		try {
			let result;
			if (mode === 'login') {
				result = await loginUser(email.trim(), password);
				toast.success('Welcome back!');
			} else {
				result = await registerUser(email.trim(), password, fullName.trim());
				toast.success('Account created successfully!');
			}
			password = '';
			onAuthSuccess(result.user);
			onClose();
		} catch (err: any) {
			errorMessage = err.message || 'Authentication failed';
			toast.error(errorMessage);
		} finally {
			isLoading = false;
		}
	}

	async function handleDemo() {
		isLoading = true;
		try {
			const result = await demoLogin();
			toast.success('Signed in as Demo Engineer!');
			onAuthSuccess(result.user);
			onClose();
		} catch (err: any) {
			toast.error(err.message || 'Failed to sign in demo account');
		} finally {
			isLoading = false;
		}
	}
</script>

<svelte:window onkeydown={(e) => { if (isOpen && e.key === 'Escape') onClose(); }} />

{#if isOpen}
	<div
		aria-hidden="true"
		onclick={onClose}
		class="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm"
	></div>

	<div class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 pointer-events-none">
		<div
			role="dialog"
			aria-modal="true"
			aria-label={mode === 'login' ? 'Sign In to JobRadar' : 'Create Free Account'}
			class="pointer-events-auto w-full max-w-[440px] max-h-[90vh] overflow-y-auto rounded-[10px] border border-border bg-surface-1 p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150"
		>
		<div class="flex items-center justify-between">
			<div class="flex items-center gap-2">
				<Lock class="h-4 w-4 text-brand-400" />
				<h3 class="text-sm font-semibold text-text-1">
					{mode === 'login' ? 'Sign In to JobRadar' : 'Create Free Account'}
				</h3>
			</div>
			<button
				type="button"
				onclick={onClose}
				aria-label="Close modal"
				class="h-8 w-8 rounded-[6px] border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors cursor-pointer"
			>
				<X class="h-4 w-4" />
			</button>
		</div>

		{#if reason}
			<div class="rounded-[6px] border border-brand-500/30 bg-brand-500/10 px-3 py-2 text-[11px] text-brand-200 flex items-start gap-2">
				<ShieldCheck class="h-3.5 w-3.5 text-brand-400 shrink-0 mt-0.5" />
				<span>{reason}</span>
			</div>
		{/if}

		<!-- Mode Switcher Tabs -->
		<div class="grid grid-cols-2 rounded-[6px] border border-border bg-surface-2 p-0.5 text-xs">
			<button
				type="button"
				onclick={() => (mode = 'login')}
				class={`h-7 rounded-[4px] font-medium transition-colors cursor-pointer ${
					mode === 'login' ? 'bg-surface-1 text-text-1 shadow-sm' : 'text-text-3 hover:text-text-1'
				}`}
			>
				Sign In
			</button>
			<button
				type="button"
				onclick={() => (mode = 'register')}
				class={`h-7 rounded-[4px] font-medium transition-colors cursor-pointer ${
					mode === 'register' ? 'bg-surface-1 text-text-1 shadow-sm' : 'text-text-3 hover:text-text-1'
				}`}
			>
				Sign Up Free
			</button>
		</div>

		<!-- 1-Click Instant Demo Button -->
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
			<span class="bg-surface-1 px-3 text-[11px] font-mono text-text-3 absolute">or continue with email</span>
		</div>

		<!-- Auth Form -->
		<form onsubmit={handleSubmit} class="space-y-3.5 text-xs">
			{#if errorMessage}
				<div role="alert" class="rounded-[6px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
					{errorMessage}
				</div>
			{/if}
			{#if mode === 'register'}
				<div class="space-y-1">
					<label for="auth-modal-fullname" class="font-mono text-[11px] text-text-3 block">Full Name</label>
					<div class="relative">
						<User class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
						<input
							id="auth-modal-fullname"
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
			{/if}

			<div class="space-y-1">
				<label for="auth-modal-email" class="font-mono text-[11px] text-text-3 block">Email Address</label>
				<div class="relative">
					<Mail class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
					<input
						id="auth-modal-email"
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
					<label for="auth-modal-password" class="font-mono text-[11px] text-text-3">Password</label>
					{#if mode === 'register'}
						<span class="text-[10px] font-mono text-text-3">Min. 8 chars</span>
					{/if}
				</div>
				<div class="relative">
					<Lock class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
					<input
						id="auth-modal-password"
						type={showPassword ? 'text' : 'password'}
						bind:value={password}
						placeholder="••••••••••••"
						required
						minlength={mode === 'register' ? 8 : 1}
						autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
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
				class="w-full h-9 rounded-[6px] bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs transition-colors cursor-pointer disabled:opacity-50 mt-1"
			>
				{isLoading ? 'Processing...' : mode === 'login' ? 'Sign In' : 'Create Free Account'}
			</button>
		</form>

		<div class="flex items-center justify-between pt-3 border-t border-border text-[11px] text-text-3">
			<div>
				{#if mode === 'login'}
					<span>No account yet? </span>
					<button type="button" onclick={() => (mode = 'register')} class="text-brand-400 hover:underline font-medium cursor-pointer">
						Sign up free
					</button>
				{:else}
					<span>Already registered? </span>
					<button type="button" onclick={() => (mode = 'login')} class="text-brand-400 hover:underline font-medium cursor-pointer">
						Sign in
					</button>
				{/if}
			</div>
			<a
				href={mode === 'login' ? '/login' : '/signup'}
				onclick={onClose}
				class="inline-flex items-center gap-0.5 text-text-3 hover:text-text-1 transition-colors font-mono text-[10px]"
			>
				<span>Full page</span>
				<ArrowUpRight class="h-3 w-3" />
			</a>
		</div>
		</div>
	</div>
{/if}
