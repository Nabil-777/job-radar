<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Sparkles, Mail, FileText, ExternalLink, Check, X, ChevronDown, Copy, Loader2, Globe, AlertTriangle } from 'lucide-svelte';
	import {
		fetchApplyQueue,
		fetchApplyQueueItem,
		saveApplyAgentSettings,
		runApplyAgentNow,
		updateApplyQueueItem,
		dismissApplyQueueItem,
		markApplyQueueItemApplied,
		type ApplyQueueItem,
		type ApplyAgentSettings
	} from '#lib/api.js';

	interface Props {
		onApplied?: () => void;
	}
	let { onApplied }: Props = $props();

	let items = $state<ApplyQueueItem[]>([]);
	let settings = $state<ApplyAgentSettings>({ enabled: false, minScore: 70, dailyLimit: 5, lastRunAt: null });
	let loading = $state(true);
	let running = $state(false);
	let lastMessage = $state<string | null>(null);
	let openId = $state<string | null>(null);
	let tab = $state<'email' | 'letter'>('email');
	let busyId = $state<string | null>(null);

	async function load() {
		try {
			const res = await fetchApplyQueue('ready');
			items = res.items;
			settings = res.settings;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to load the Apply Queue');
		} finally {
			loading = false;
		}
	}

	onMount(load);

	async function updateSettings(patch: Partial<Omit<ApplyAgentSettings, 'lastRunAt'>>) {
		const prev = settings;
		settings = { ...settings, ...patch };
		try {
			settings = await saveApplyAgentSettings(patch);
			if (patch.enabled !== undefined) {
				toast.success(patch.enabled ? 'Daily agent on: new drafts every morning at 7:00' : 'Daily agent off');
			}
		} catch (err) {
			settings = prev;
			toast.error(err instanceof Error ? err.message : 'Failed to save');
		}
	}

	async function runNow() {
		running = true;
		lastMessage = null;
		try {
			const res = await runApplyAgentNow();
			if (res.prepared > 0) {
				toast.success(`${res.prepared} application${res.prepared > 1 ? 's' : ''} ready to review`);
			} else {
				lastMessage = res.message || 'Nothing new to prepare right now.';
			}
			await load();
		} catch (err) {
			lastMessage = err instanceof Error ? err.message : 'The agent could not run';
		} finally {
			running = false;
		}
	}

	function toggle(id: string) {
		openId = openId === id ? null : id;
		tab = 'email';
	}

	async function saveField(item: ApplyQueueItem, patch: Parameters<typeof updateApplyQueueItem>[1]) {
		try {
			const updated = await updateApplyQueueItem(item.id, patch);
			items = items.map((i) => (i.id === item.id ? { ...i, ...updated } : i));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to save');
		}
	}

	function mailtoHref(item: ApplyQueueItem) {
		const q = `subject=${encodeURIComponent(item.emailSubject || '')}&body=${encodeURIComponent(item.emailBody || '')}`;
		return `mailto:${encodeURIComponent(item.recipientEmail || '')}?${q}`;
	}

	async function copyEmail(item: ApplyQueueItem) {
		const text = `${item.emailSubject}\n\n${item.emailBody}`;
		try {
			await navigator.clipboard.writeText(text);
			toast.success('Email copied');
		} catch {
			toast.error('Could not copy');
		}
	}

	async function copyLetter(item: ApplyQueueItem) {
		try {
			await navigator.clipboard.writeText(item.coverLetter || '');
			toast.success('Cover letter copied');
		} catch {
			toast.error('Could not copy');
		}
	}

	// Print the tailored CV through a sandboxed iframe (no scripts) so the user can "Save as PDF"
	async function printCv(item: ApplyQueueItem) {
		busyId = item.id;
		try {
			const full = await fetchApplyQueueItem(item.id);
			if (!full.cvHtml) throw new Error('No CV was generated for this job');
			const title = `CV_${item.company.replace(/[^A-Za-z0-9]+/g, '_')}`;
			const iframe = document.createElement('iframe');
			iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
			iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
			iframe.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>@page{size:A4 portrait;margin:0}html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>${full.cvHtml}</body></html>`;
			iframe.onload = () => {
				const win = iframe.contentWindow;
				if (!win) return iframe.remove();
				win.addEventListener('afterprint', () => iframe.remove(), { once: true });
				setTimeout(() => {
					win.focus();
					win.print();
					setTimeout(() => iframe.parentNode && iframe.remove(), 60000);
				}, 200);
			};
			document.body.appendChild(iframe);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Could not open the CV');
		} finally {
			busyId = null;
		}
	}

	async function markApplied(item: ApplyQueueItem) {
		busyId = item.id;
		try {
			await markApplyQueueItemApplied(item.id);
			items = items.filter((i) => i.id !== item.id);
			toast.success('Moved to Applied. Follow-up reminder in 7 days.');
			onApplied?.();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed');
		} finally {
			busyId = null;
		}
	}

	async function dismiss(item: ApplyQueueItem) {
		busyId = item.id;
		try {
			await dismissApplyQueueItem(item.id);
			items = items.filter((i) => i.id !== item.id);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed');
		} finally {
			busyId = null;
		}
	}

	const SCORE_OPTIONS = [60, 70, 80, 90];
	const LIMIT_OPTIONS = [3, 5, 10];
</script>

<section class="rounded-[20px] bg-surface-container p-4 sm:p-5 space-y-4" aria-labelledby="apply-queue-title">
	<div class="flex items-start justify-between gap-4 flex-wrap">
		<div class="space-y-1 max-w-xl">
			<h2 id="apply-queue-title" class="text-base font-semibold text-text-1 flex items-center gap-2">
				<Sparkles class="h-4 w-4 text-primary" aria-hidden="true" />
				Apply Queue
			</h2>
			<p class="text-xs text-text-2 leading-relaxed">
				The agent picks your best new matches and prepares a tailored CV, a cover letter and an email for each one.
				Nothing is sent without you: review, edit, then send it yourself.
			</p>
		</div>
		<button
			type="button"
			onclick={runNow}
			disabled={running}
			class="h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-medium inline-flex items-center gap-2 hover:elevation-1 disabled:opacity-60 cursor-pointer disabled:cursor-wait transition-shadow"
		>
			{#if running}
				<Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
				Preparing…
			{:else}
				<Sparkles class="h-4 w-4" aria-hidden="true" />
				Prepare now
			{/if}
		</button>
	</div>

	<!-- Agent settings -->
	<div class="flex items-center gap-x-5 gap-y-3 flex-wrap text-sm">
		<label class="inline-flex items-center gap-3 cursor-pointer select-none">
			<button
				type="button"
				role="switch"
				aria-checked={settings.enabled}
				aria-label="Daily agent"
				onclick={() => updateSettings({ enabled: !settings.enabled })}
				class={`relative h-8 w-13 shrink-0 rounded-full border-2 transition-colors cursor-pointer ${settings.enabled ? 'bg-primary border-primary' : 'bg-surface-container-highest border-outline'}`}
			>
				<span
					class={`absolute top-1/2 -translate-y-1/2 rounded-full transition-all ${settings.enabled ? 'left-[22px] h-6 w-6 bg-on-primary' : 'left-1 h-4 w-4 bg-outline'}`}
				></span>
			</button>
			<span class="text-text-1">Every morning at 7:00</span>
		</label>

		<label class="inline-flex items-center gap-2 text-text-2">
			Min. match
			<select
				value={settings.minScore}
				onchange={(e) => updateSettings({ minScore: Number((e.target as HTMLSelectElement).value) })}
				class="h-9 rounded-[8px] border border-outline bg-surface-container-low px-2 text-text-1 text-sm cursor-pointer"
			>
				{#each SCORE_OPTIONS as s}<option value={s}>{s}%</option>{/each}
			</select>
		</label>

		<label class="inline-flex items-center gap-2 text-text-2">
			Per run
			<select
				value={settings.dailyLimit}
				onchange={(e) => updateSettings({ dailyLimit: Number((e.target as HTMLSelectElement).value) })}
				class="h-9 rounded-[8px] border border-outline bg-surface-container-low px-2 text-text-1 text-sm cursor-pointer"
			>
				{#each LIMIT_OPTIONS as n}<option value={n}>{n} jobs</option>{/each}
			</select>
		</label>
	</div>

	{#if lastMessage}
		<p class="rounded-[12px] bg-secondary-container text-on-secondary-container px-3 py-2 text-sm" role="status">{lastMessage}</p>
	{/if}

	<!-- Queue -->
	{#if loading}
		<div class="space-y-2" aria-busy="true">
			{#each [1, 2] as _}<div class="h-16 rounded-[16px] bg-surface-container-high animate-pulse"></div>{/each}
		</div>
	{:else if items.length === 0}
		<p class="text-sm text-text-2 py-2">
			No applications waiting. Press <strong class="text-text-1 font-medium">Prepare now</strong>, or switch on the daily agent.
		</p>
	{:else}
		<ul class="space-y-2">
			{#each items as item (item.id)}
				{@const open = openId === item.id}
				<li class="rounded-[16px] bg-surface-1 overflow-hidden">
					<button
						type="button"
						onclick={() => toggle(item.id)}
						aria-expanded={open}
						class="w-full flex items-center gap-3 p-3 sm:p-4 text-left state-layer cursor-pointer"
					>
						<span class="shrink-0 h-10 w-12 rounded-[12px] bg-primary-container text-on-primary-container text-sm font-semibold num inline-flex items-center justify-center">
							{item.matchScore}%
						</span>
						<span class="min-w-0 flex-1">
							<span class="block text-sm font-medium text-text-1 truncate">{item.jobTitle}</span>
							<span class="block text-xs text-text-2 truncate">
								{item.company}{item.location ? ` · ${item.location}` : ''}
							</span>
						</span>
						<span class="hidden sm:inline-flex items-center gap-1 text-xs text-text-2 shrink-0">
							{#if item.recipientEmail}
								<Mail class="h-3.5 w-3.5" aria-hidden="true" /> By email
							{:else}
								<Globe class="h-3.5 w-3.5" aria-hidden="true" /> On the website
							{/if}
						</span>
						<ChevronDown class={`h-4 w-4 text-text-2 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
					</button>

					{#if open}
						<div class="px-3 sm:px-4 pb-4 space-y-3 border-t border-border">
							<div class="flex gap-1 pt-3" role="tablist">
								<button
									type="button"
									role="tab"
									aria-selected={tab === 'email'}
									onclick={() => (tab = 'email')}
									class={`h-8 px-3 rounded-full text-xs font-medium cursor-pointer ${tab === 'email' ? 'bg-secondary-container text-on-secondary-container' : 'text-text-2 hover:bg-surface-container-high'}`}
								>Email</button>
								<button
									type="button"
									role="tab"
									aria-selected={tab === 'letter'}
									onclick={() => (tab = 'letter')}
									class={`h-8 px-3 rounded-full text-xs font-medium cursor-pointer ${tab === 'letter' ? 'bg-secondary-container text-on-secondary-container' : 'text-text-2 hover:bg-surface-container-high'}`}
								>Cover letter</button>
							</div>

							{#if tab === 'email'}
								<div class="space-y-2">
									<label class="block text-xs text-text-2">
										To
										<input
											type="email"
											value={item.recipientEmail || ''}
											placeholder="None in the post: apply on the website"
											onchange={(e) => saveField(item, { recipientEmail: (e.target as HTMLInputElement).value.trim() || null })}
											class="mt-1 h-10 w-full rounded-[8px] border border-outline bg-surface-container-low px-3 text-sm text-text-1"
										/>
									</label>
									<label class="block text-xs text-text-2">
										Subject
										<input
											type="text"
											value={item.emailSubject}
											onchange={(e) => saveField(item, { emailSubject: (e.target as HTMLInputElement).value })}
											class="mt-1 h-10 w-full rounded-[8px] border border-outline bg-surface-container-low px-3 text-sm text-text-1"
										/>
									</label>
									<label class="block text-xs text-text-2">
										Message
										<textarea
											rows="8"
											value={item.emailBody}
											onchange={(e) => saveField(item, { emailBody: (e.target as HTMLTextAreaElement).value })}
											class="mt-1 w-full rounded-[8px] border border-outline bg-surface-container-low p-3 text-sm text-text-1 leading-relaxed"
										></textarea>
									</label>
								</div>
							{:else}
								<label class="block text-xs text-text-2">
									Cover letter
									<textarea
										rows="10"
										value={item.coverLetter}
										onchange={(e) => saveField(item, { coverLetter: (e.target as HTMLTextAreaElement).value })}
										class="mt-1 w-full rounded-[8px] border border-outline bg-surface-container-low p-3 text-sm text-text-1 leading-relaxed"
									></textarea>
								</label>
							{/if}

							{#if item.warnings?.length}
								<div class="rounded-[12px] bg-surface-container-high p-3 text-xs text-text-2 space-y-1">
									<p class="font-medium text-text-1 flex items-center gap-1.5">
										<AlertTriangle class="h-3.5 w-3.5" aria-hidden="true" /> Check before sending
									</p>
									{#each item.warnings.slice(0, 4) as w}<p>{w}</p>{/each}
								</div>
							{/if}

							<div class="flex flex-wrap items-center gap-2 pt-1">
								<button
									type="button"
									onclick={() => printCv(item)}
									disabled={busyId === item.id}
									class="h-9 px-4 rounded-full bg-secondary-container text-on-secondary-container text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
								>
									<FileText class="h-3.5 w-3.5" aria-hidden="true" /> CV (save as PDF)
								</button>
								{#if item.recipientEmail}
									<a
										href={mailtoHref(item)}
										class="h-9 px-4 rounded-full border border-outline text-text-1 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-surface-container-high"
									>
										<Mail class="h-3.5 w-3.5" aria-hidden="true" /> Open in mail app
									</a>
								{/if}
								<button
									type="button"
									onclick={() => (tab === 'letter' ? copyLetter(item) : copyEmail(item))}
									class="h-9 px-4 rounded-full border border-outline text-text-1 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-surface-container-high cursor-pointer"
								>
									<Copy class="h-3.5 w-3.5" aria-hidden="true" /> Copy {tab === 'letter' ? 'letter' : 'email'}
								</button>
								{#if item.url}
									<a
										href={item.url}
										target="_blank"
										rel="noreferrer"
										class="h-9 px-4 rounded-full border border-outline text-text-1 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-surface-container-high"
									>
										<ExternalLink class="h-3.5 w-3.5" aria-hidden="true" /> Job post
									</a>
								{/if}
								<span class="flex-1"></span>
								<button
									type="button"
									onclick={() => dismiss(item)}
									disabled={busyId === item.id}
									class="h-9 px-3 rounded-full text-text-2 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-surface-container-high cursor-pointer disabled:opacity-60"
								>
									<X class="h-3.5 w-3.5" aria-hidden="true" /> Skip
								</button>
								<button
									type="button"
									onclick={() => markApplied(item)}
									disabled={busyId === item.id}
									class="h-9 px-4 rounded-full bg-primary text-on-primary text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
								>
									<Check class="h-3.5 w-3.5" aria-hidden="true" /> I sent it
								</button>
							</div>
							{#if item.recipientEmail}
								<p class="text-[11px] text-text-3">The mail app opens with the message filled in. Attach the CV PDF yourself before sending.</p>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>
