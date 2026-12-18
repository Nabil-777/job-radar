<script lang="ts">
	import type { UserProfile, StructuredCv } from '#lib/types.js';
	import { uploadCvFile, saveStructuredCv } from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import { UploadCloud, FileText, CheckCircle, Sparkles, X, AlertCircle } from 'lucide-svelte';

	interface Props {
		isOpen: boolean;
		profile: UserProfile | null;
		onClose: () => void;
		onProfileUpdated: (profile: UserProfile) => void;
	}

	let { isOpen, profile, onClose, onProfileUpdated }: Props = $props();

	let isDragging = $state<boolean>(false);
	let isUploading = $state<boolean>(false);
	let uploadError = $state<string | null>(null);

	async function handleFile(file: File) {
		if (!file.name.toLowerCase().endsWith('.pdf')) {
			uploadError = 'Only PDF resume files are supported';
			toast.error(uploadError);
			return;
		}

		isUploading = true;
		uploadError = null;

		try {
			const res = await uploadCvFile(file);
			if (res.success) {
				toast.success('CV parsed & skills extracted successfully!');
				if (res.structuredCv || res.profile) {
					const resolvedTitle =
						res.structuredCv?.basics?.headline ||
						res.title ||
						res.targetTitle ||
						res.profile?.title ||
						profile?.title ||
						'';
					onProfileUpdated({
						...profile,
						...(res.profile || {}),
						fullName: res.structuredCv?.basics?.fullName || res.profile?.fullName || profile?.fullName,
						title: resolvedTitle,
						targetTitle: resolvedTitle,
						skills: res.skills || profile?.skills,
						skillsArray: res.skills || profile?.skillsArray,
						hasSavedCvPdf: res.hasSavedCvPdf ?? profile?.hasSavedCvPdf,
						savedCvFilename: res.savedCvFilename ?? profile?.savedCvFilename,
						structuredCv: res.structuredCv || profile?.structuredCv
					});
				}
				onClose();
			}
		} catch (err: any) {
			console.error(err);
			const msg = err.message || 'Failed to parse CV';
			uploadError = msg;
			toast.error(msg);
		} finally {
			isUploading = false;
		}
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		isDragging = false;
		if (e.dataTransfer?.files && e.dataTransfer.files[0]) {
			handleFile(e.dataTransfer.files[0]);
		}
	}

	function onFileSelected(e: Event) {
		const target = e.target as HTMLInputElement;
		if (target.files && target.files[0]) {
			handleFile(target.files[0]);
		}
	}
	const activeSkills = $derived<string[]>(
		Array.isArray(profile?.skills)
			? profile.skills
			: typeof profile?.skills === 'string'
			? (profile.skills as string).split(',').map((s) => s.trim()).filter(Boolean)
			: (profile as any)?.skillsArray || []
	);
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
			aria-label="Upload and Parse CV"
			class="pointer-events-auto w-full max-w-[500px] max-h-[90vh] overflow-y-auto rounded-[16px] bg-surface-container p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150"
		>
		<div class="flex items-center justify-between">
			<div class="flex items-center gap-2.5">
				<div class="h-8 w-8 rounded-[12px] bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
					<UploadCloud class="h-4 w-4" />
				</div>
				<div>
					<h3 class="text-base font-medium text-on-surface">Upload & Parse CV (PDF)</h3>
					<p class="text-[11px] text-text-3">Extract real tech skills & score 0-100% matches</p>
				</div>
			</div>
			<button
				type="button"
				onclick={onClose}
				aria-label="Close upload modal"
				class="h-8 w-8 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors cursor-pointer"
			>
				<X class="h-4 w-4" />
			</button>
		</div>

		<!-- Drop Zone -->
		<label
			ondragover={(e) => { e.preventDefault(); isDragging = true; }}
			ondragleave={() => (isDragging = false)}
			ondrop={onDrop}
			class={`relative flex flex-col items-center justify-center rounded-[16px] border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
				isDragging
					? 'border-brand-500 bg-brand-500/5'
					: 'border-border-strong hover:border-text-3 bg-surface-2/40'
			}`}
		>
			<input type="file" accept=".pdf" onchange={onFileSelected} class="hidden" />

			{#if isUploading}
				<Sparkles class="h-8 w-8 text-brand-400 animate-spin mb-2" />
				<span class="text-sm font-medium text-on-surface">Analyzing Coordinate Layout & Parsing Skills...</span>
				<span class="text-[11px] text-text-3 mt-1">Extracting contact, companies, PFE projects, and stack</span>
			{:else}
				<FileText class="h-8 w-8 text-text-3 mb-2" />
				<span class="text-sm font-medium text-on-surface">Drag and drop your PDF resume here</span>
				<span class="text-[11px] text-text-3 mt-1">or click to browse local files</span>
				<span class="rounded-[8px] bg-surface-3 border border-border px-2 py-0.5 text-[11px] text-text-2 mt-3">
					100% Offline Coordinate Parser • No Cloud Data Leaks
				</span>
			{/if}
		</label>

		{#if uploadError}
			<div class="rounded-[12px] border border-red-500/20 bg-red-500/10 p-3 flex items-center gap-2 text-xs text-red-400">
				<AlertCircle class="h-4 w-4 shrink-0" />
				<span>{uploadError}</span>
			</div>
		{/if}

		{#if activeSkills.length > 0}
			<div class="space-y-2 pt-2 border-t border-border">
				<span class="text-[11px] text-text-3 block">
					Currently Active Stack ({activeSkills.length})
				</span>
				<div class="flex items-center gap-1.5 flex-wrap max-h-24 overflow-y-auto">
					{#each activeSkills as s}
						<span class="rounded-[8px] bg-surface-2 border border-border px-2 py-0.5 text-[11px] text-text-2">
							{s}
						</span>
					{/each}
				</div>
			</div>
		{/if}
		</div>
	</div>
{/if}
