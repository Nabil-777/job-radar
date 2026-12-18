<script lang="ts">
	import { untrack } from 'svelte';
	import type { Job, UserProfile } from '#lib/types.js';
	import {
		generateTailoredCv,
		polishCvSnippet,
		suggestFittingProject,
		type CvDesignSettings,
		type CustomCvProject
	} from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import {
		X, Printer, Copy, FileText, Check, Sparkles, RefreshCw,
		Palette, Sliders, ArrowUp, ArrowDown, Download, FileCode, RotateCcw, Wand2, Plus, Zap, FolderPlus, Trash2, Lightbulb
	} from 'lucide-svelte';

	interface Props {
		job: Job | null;
		profile: UserProfile | null;
		onClose: () => void;
	}

	let { job, profile, onClose }: Props = $props();

	type TemplateId = 'jake' | 'morocco' | 'modern' | 'timeline' | 'swiss' | 'minimalist';
	let selectedTemplate = $state<TemplateId>('jake');
	let selectedLang = $state<'en' | 'fr'>('fr');
	let sidebarTab = $state<'tailor' | 'design'>('tailor');
	let zoomMode = $state<'fit' | '85' | '100'>('fit');
	let fitScale = $state<number>(1);
	let previewPaneEl = $state<HTMLElement | null>(null);
	let printCanvasEl = $state<HTMLElement | null>(null);
	let lastJobKey = '';
	let customNotes = $state<string>('');
	let isGenerating = $state<boolean>(false);
	let isPolishing = $state<boolean>(false);
	let polishMode = $state<'impact' | 'concise' | 'executive' | 'translate'>('impact');
	let generatedCvData = $state<any>(null);
	let generatedHtml = $state<string>('');
	let generatedMarkdown = $state<string>('');
	let warnings = $state<string[]>([]);
	let atsAnalysis = $state<any>(null);
	let tailoringMeta = $state<any>(null);
	let requestSeq = 0;

	// ATS Keyword Booster State (user-confirmed keywords to weave into Skills + Project descriptions)
	let selectedBoostKeywords = $state<string[]>([]);
	let discoveredMissingKeywords = $state<string[]>([]);
	let boostMode = $state<'skills_and_projects' | 'skills_only'>('skills_and_projects');
	let customKeywordInput = $state<string>('');
	let appliedBoostSignature = $state<string>('');

	const currentBoostSignature = $derived(
		`${selectedBoostKeywords.map((k) => k.trim().toLowerCase()).sort().join('|')}::${boostMode}`
	);
	const isBoostAlreadyApplied = $derived(
		selectedBoostKeywords.length > 0 && currentBoostSignature === appliedBoostSignature
	);
	const canAddCustomKeyword = $derived.by(() => {
		const parts = customKeywordInput.split(',').map((s) => s.trim()).filter(Boolean);
		if (parts.length === 0) return false;
		return parts.some((p) => !selectedBoostKeywords.some((k) => k.toLowerCase() === p.toLowerCase()));
	});

	// Targeted Fitting Project Builder & Opportunity Fit Boost (Strict original facts ON by default)
	let autoFitMode = $state<boolean>(false);
	let mobileShowControls = $state<boolean>(false);
	let replaceLeastRelevantProject = $state<boolean>(true);
	let customProjects = $state<CustomCvProject[]>([]);
	let isSuggestingProject = $state<boolean>(false);
	let showProjectEditor = $state<boolean>(false);
	let draftProjName = $state<string>('');
	let draftProjTech = $state<string>('');
	let draftProjBullets = $state<string>('');
	let draftProjBuildTip = $state<string>('');

	const isDraftProjectAlreadyApplied = $derived.by(() => {
		const active = customProjects[0];
		if (!active) return false;
		return (
			active.name.trim() === draftProjName.trim() &&
			(active.technologies || []).join(', ').trim() === draftProjTech.trim() &&
			(active.bullets || []).join('\n').trim() === draftProjBullets.trim()
		);
	});
	const canApplyDraftProject = $derived(
		draftProjName.trim().length >= 2 &&
		draftProjBullets.trim().length >= 4 &&
		!isDraftProjectAlreadyApplied
	);

	function toggleAutoFitMode(enable: boolean) {
		if (autoFitMode === enable && !isGenerating) return;
		autoFitMode = enable;
		if (!enable) {
			customProjects = [];
			selectedBoostKeywords = [];
			showProjectEditor = false;
			toast.info('Switched to Strict Original CV (unmodified facts only)');
		} else {
			toast.success('100% Opportunity Fit enabled — adding missing keywords & fitting project');
		}
		loadTailoredResume(true);
	}

	async function handleGenerateFittingProject(autoInjectAllKeywords = true) {
		if (!job || isSuggestingProject) return;
		isSuggestingProject = true;
		try {
			const missingToCover = boosterChipList.length > 0
				? boosterChipList
				: (atsAnalysis?.missingKeywords || []);

			const res = await suggestFittingProject({
				jobId: job.id,
				job: {
					title: job.title,
					company: job.company,
					location: job.location,
					description: job.description,
					tags: job.tags
				},
				missingKeywords: missingToCover,
				language: selectedLang
			});

			if (res.success && res.project) {
				const proj = res.project;
				draftProjName = proj.name;
				draftProjTech = (proj.technologies || []).join(', ');
				draftProjBullets = (proj.bullets || []).join('\n');
				draftProjBuildTip = proj.buildTip || '';
				showProjectEditor = true;

				// Apply directly to CV + inject missing keywords so ATS jumps immediately
				customProjects = [proj];
				if (autoInjectAllKeywords) {
					const mergedKw = [...new Set([...selectedBoostKeywords, ...missingToCover, ...(proj.technologies || [])])];
					selectedBoostKeywords = mergedKw;
				}
				toast.success(`Added fitting project "${proj.name}" + target keywords!`);
				await loadTailoredResume(true);
			}
		} catch (err: any) {
			console.error(err);
			toast.error(err.message || 'Failed to generate fitting project');
		} finally {
			isSuggestingProject = false;
		}
	}

	function applyDraftProjectToCv() {
		const name = draftProjName.trim();
		const bullets = draftProjBullets
			.split('\n')
			.map((l) => l.replace(/^[-•*]\s*/, '').trim())
			.filter((l) => l.length >= 4);
		const technologies = draftProjTech
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean);

		if (name.length < 2 || bullets.length === 0) {
			toast.error('Enter a project name and at least 1 bullet point');
			return;
		}
		customProjects = [{ name, technologies, bullets, buildTip: draftProjBuildTip }];
		if (technologies.length > 0) {
			const merged = [...selectedBoostKeywords];
			for (const t of technologies) {
				if (!merged.some((k) => k.toLowerCase() === t.toLowerCase())) merged.push(t);
			}
			selectedBoostKeywords = merged;
		}
		toast.success(`Updated project "${name}" on CV`);
		loadTailoredResume(true);
	}

	function removeCustomProject() {
		customProjects = [];
		autoFitMode = false;
		showProjectEditor = false;
		draftProjName = '';
		draftProjTech = '';
		draftProjBullets = '';
		draftProjBuildTip = '';
		toast.success('Removed custom project from CV');
		loadTailoredResume(true);
	}

	const boosterChipList = $derived.by(() => {
		const seen = new Set<string>();
		const out: string[] = [];
		for (const kw of [...discoveredMissingKeywords, ...selectedBoostKeywords]) {
			const clean = kw.trim();
			if (!clean || seen.has(clean.toLowerCase())) continue;
			seen.add(clean.toLowerCase());
			out.push(clean);
		}
		return out;
	});

	function isBoostSelected(kw: string): boolean {
		return selectedBoostKeywords.some((k) => k.toLowerCase() === kw.toLowerCase());
	}

	function toggleBoostKeyword(kw: string) {
		if (isBoostSelected(kw)) {
			selectedBoostKeywords = selectedBoostKeywords.filter((k) => k.toLowerCase() !== kw.toLowerCase());
		} else {
			selectedBoostKeywords = [...selectedBoostKeywords, kw];
		}
	}

	function addCustomBoostKeyword() {
		const parts = customKeywordInput
			.split(',')
			.map((s) => s.trim())
			.filter((s) => s.length >= 1 && s.length <= 60);
		if (!parts.length) return;
		const nextSelected = [...selectedBoostKeywords];
		const nextDiscovered = [...discoveredMissingKeywords];
		for (const p of parts) {
			if (!nextSelected.some((k) => k.toLowerCase() === p.toLowerCase())) {
				nextSelected.push(p);
			}
			if (!nextDiscovered.some((k) => k.toLowerCase() === p.toLowerCase())) {
				nextDiscovered.push(p);
			}
		}
		selectedBoostKeywords = nextSelected;
		discoveredMissingKeywords = nextDiscovered;
		customKeywordInput = '';
	}

	function injectAllMissingAndRegenerate() {
		const allMissing = boosterChipList;
		if (!allMissing.length) return;
		selectedBoostKeywords = [...allMissing];
		loadTailoredResume(true);
	}

	function clearBoostKeywords() {
		selectedBoostKeywords = [];
		loadTailoredResume(true);
	}

	// Live Design & Layout Controls (inspired by magic-resume GlobalSettings)
	const COLOR_PRESETS = [
		{ id: '', label: 'Auto', color: '#64748B' },
		{ id: '#0F172A', label: 'Obsidian', color: '#0F172A' },
		{ id: '#1E3A8A', label: 'Navy', color: '#1E3A8A' },
		{ id: '#4338CA', label: 'Indigo', color: '#4338CA' },
		{ id: '#0F766E', label: 'Teal', color: '#0F766E' },
		{ id: '#DC2626', label: 'Swiss', color: '#DC2626' },
		{ id: '#7C3AED', label: 'Violet', color: '#7C3AED' }
	];

	let themeColor = $state<string>('');
	let fontPreset = $state<'template' | 'sans' | 'serif'>('template');
	let fontSizePt = $state<number>(8.85);
	let lineHeight = $state<number>(1.33);
	let sectionGapPt = $state<number>(6.5);
	let padVmm = $state<number>(9.5);
	let densityPreset = $state<'compact' | 'balanced' | 'spacious'>('balanced');

	let sectionOrder = $state<string[]>([
		'summary', 'skills', 'experience', 'projects', 'education', 'languages'
	]);
	let hasCustomOrder = $state<boolean>(false);

	const SECTION_LABELS: Record<string, string> = {
		summary: 'Summary',
		skills: 'Skills',
		experience: 'Experience',
		projects: 'Projects',
		education: 'Education',
		languages: 'Languages'
	};

	let toggles = $state<Record<string, boolean>>({
		summary: true,
		skills: true,
		experience: true,
		projects: true,
		education: true,
		languages: true
	});

	function getDesignPayload(): CvDesignSettings {
		return {
			...(themeColor ? { themeColor } : {}),
			fontPreset,
			fontSizePt,
			lineHeight,
			sectionGapPt,
			padVmm,
			...(hasCustomOrder ? { sectionOrder: [...sectionOrder] } : {})
		};
	}

	function applyDensityPreset(preset: 'compact' | 'balanced' | 'spacious') {
		densityPreset = preset;
		if (preset === 'compact') {
			fontSizePt = 8.25;
			lineHeight = 1.24;
			sectionGapPt = 4.5;
			padVmm = 7.5;
		} else if (preset === 'balanced') {
			fontSizePt = 8.85;
			lineHeight = 1.33;
			sectionGapPt = 6.5;
			padVmm = 9.5;
		} else {
			fontSizePt = 9.4;
			lineHeight = 1.42;
			sectionGapPt = 8.5;
			padVmm = 11.5;
		}
	}

	function moveSection(idx: number, dir: -1 | 1) {
		const target = idx + dir;
		if (target < 0 || target >= sectionOrder.length) return;
		const next = [...sectionOrder];
		const a = next[idx];
		const b = next[target];
		if (a === undefined || b === undefined) return;
		next[idx] = b;
		next[target] = a;
		hasCustomOrder = true;
		sectionOrder = next;
	}

	function detectJobLang(j: Job): 'fr' | 'en' {
		const sample = `${j.title || ''} ${j.description || ''} ${j.location || ''}`;
		const frScore = (sample.match(/\b(stage|stagiaire|développeur|ingénieur|alternance|cdi|cdd|casablanca|rabat|tanger|maroc|poste|profil|compétences|missions|avec|pour|au sein)\b/gi) || []).length;
		const enScore = (sample.match(/\b(developer|engineer|internship|remote|requirements|responsibilities|experience|looking for|skills|with|full[- ]?stack|backend|frontend)\b/gi) || []).length;
		if (enScore >= frScore + 2 && !/\b(stage|stagiaire|développeur|ingénieur|missions)\b/i.test(sample)) return 'en';
		return 'fr';
	}

	const activeZoom = $derived(zoomMode === '100' ? 1 : zoomMode === '85' ? 0.85 : fitScale);

	$effect(() => {
		if (!previewPaneEl || typeof ResizeObserver === 'undefined') return;
		const updateFit = () => {
			if (!previewPaneEl) return;
			const pad = previewPaneEl.clientWidth < 520 ? 24 : 48;
			const avail = Math.max(240, previewPaneEl.clientWidth - pad);
			fitScale = Math.max(0.32, Math.min(1, Number((avail / 794).toFixed(3))));
		};
		updateFit();
		const ro = new ResizeObserver(updateFit);
		ro.observe(previewPaneEl);
		return () => ro.disconnect();
	});

	// Apply Design & Section Order changes instantaneously on the rendered A4 DOM (0ms)
	$effect(() => {
		const _color = themeColor;
		const _font = fontPreset;
		const _fs = fontSizePt;
		const _lh = lineHeight;
		const _gap = sectionGapPt;
		const _pad = padVmm;
		const _order = [...sectionOrder];
		const _customOrder = hasCustomOrder;
		const _html = generatedHtml;

		if (!printCanvasEl || !_html) return;
		const sheet = printCanvasEl.querySelector('.cv-a4-sheet') as HTMLElement | null;
		if (!sheet) return;

		if (_color) sheet.style.setProperty('--cv-accent', _color);
		else sheet.style.removeProperty('--cv-accent');

		sheet.style.setProperty('--cv-font-size', `${_fs}pt`);
		sheet.style.setProperty('--cv-line-height', `${_lh}`);
		sheet.style.setProperty('--cv-section-gap', `${_gap}pt`);
		sheet.style.setProperty('--cv-pad-v', `${_pad}mm`);

		if (_font === 'serif') {
			sheet.style.setProperty('--cv-font-family', "'Georgia', 'Liberation Serif', 'Nimbus Roman', 'Times New Roman', serif");
		} else if (_font === 'sans') {
			sheet.style.setProperty('--cv-font-family', "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif");
		} else {
			sheet.style.removeProperty('--cv-font-family');
		}

		const container = sheet.querySelector('.cv-sections-container');
		if (container && _customOrder) {
			for (const key of _order) {
				const sec = container.querySelector(`[data-section="${key}"]`);
				if (sec) container.appendChild(sec);
			}
		}
	});

	async function loadTailoredResume(regenerate = false) {
		if (!job) return;
		const seq = ++requestSeq;
		isGenerating = true;
		const notes = untrack(() => customNotes.trim());
		const designSettings = untrack(() => getDesignPayload());
		const activeBoostKeywords = untrack(() => [...selectedBoostKeywords]);
		const activeBoostMode = untrack(() => boostMode);
		const activeAutoFit = untrack(() => autoFitMode);
		const activeReplaceLeast = untrack(() => replaceLeastRelevantProject);
		const activeTemplate = untrack(() => selectedTemplate);
		const activeLang = untrack(() => selectedLang);
		const activeToggles = untrack(() => ({ ...toggles }));
		const activeCustomProjects = untrack(() => customProjects.map((p) => ({
			name: p.name,
			technologies: [...(p.technologies || [])],
			bullets: [...(p.bullets || [])],
			buildTip: p.buildTip || ''
		})));

		try {
			const res = await generateTailoredCv({
				jobId: job.id,
				job: {
					title: job.title,
					company: job.company,
					location: job.location,
					experienceLevel: job.experienceLevel,
					description: job.description,
					tags: job.tags
				},
				templateId: activeTemplate,
				language: activeLang,
				sectionToggles: activeToggles,
				designSettings,
				boostKeywords: activeBoostKeywords,
				boostMode: activeBoostMode,
				customProjects: activeCustomProjects,
				autoFitOpportunity: activeAutoFit,
				replaceLeastRelevantProject: activeReplaceLeast,
				customNotes: notes || undefined,
				regenerate
			});
			if (seq !== requestSeq) return;
			generatedCvData = res.cv;
			generatedHtml = res.html || '';
			generatedMarkdown = res.markdown || '';
			warnings = res.warnings || [];
			atsAnalysis = res.ats || null;
			tailoringMeta = res.tailoringMetadata || null;

			// Sync auto-generated fitting project into editable sidebar card
			const genProj = res.tailoringMetadata?.generatedFitProject;
			if (activeAutoFit && genProj && genProj.name && customProjects.length === 0) {
				customProjects = [genProj];
				draftProjName = genProj.name;
				draftProjTech = (genProj.technologies || []).join(', ');
				draftProjBullets = (genProj.bullets || []).join('\n');
				draftProjBuildTip = genProj.buildTip || '';
			}

			// Keep discovered missing JD keywords available as interactive chips
			const incomingMissing = [
				...(res.ats?.missingKeywords || []),
				...(res.tailoringMetadata?.baseMissingKeywords || [])
			];
			if (incomingMissing.length > 0) {
				const merged = [...discoveredMissingKeywords];
				for (const kw of incomingMissing) {
					if (!merged.some((k) => k.toLowerCase() === String(kw).toLowerCase())) {
						merged.push(String(kw));
					}
				}
				discoveredMissingKeywords = merged;
			}
			if (activeAutoFit && Array.isArray(res.ats?.injectedKeywords) && res.ats.injectedKeywords.length > 0 && selectedBoostKeywords.length === 0) {
				selectedBoostKeywords = [...res.ats.injectedKeywords];
			}
			const appliedList = selectedBoostKeywords.length > 0 ? selectedBoostKeywords : activeBoostKeywords;
			appliedBoostSignature = `${appliedList.map((k) => k.trim().toLowerCase()).sort().join('|')}::${activeBoostMode}`;
		} catch (err) {
			console.error(err);
			toast.error('Failed to generate tailored CV data');
		} finally {
			if (seq === requestSeq) isGenerating = false;
		}
	}

	$effect(() => {
		const currentJob = job;
		if (currentJob) {
			const key = `${currentJob.id || ''}:${currentJob.title || ''}`;
			if (key !== lastJobKey) {
				lastJobKey = key;
				untrack(() => {
					selectedLang = detectJobLang(currentJob);
					autoFitMode = true;
					selectedBoostKeywords = [];
					appliedBoostSignature = '';
					discoveredMissingKeywords = [];
					customKeywordInput = '';
					customProjects = [];
					showProjectEditor = false;
					draftProjName = '';
					draftProjTech = '';
					draftProjBullets = '';
					draftProjBuildTip = '';
					loadTailoredResume(false);
				});
			}
		} else {
			lastJobKey = '';
		}
	});

	async function handlePolishSelection() {
		if (!printCanvasEl || isPolishing) return;
		const sel = window.getSelection();
		const selectedText = sel ? sel.toString().trim() : '';

		let targetEl: HTMLElement | null = null;
		let textToPolish = selectedText;

		if (selectedText && sel && sel.rangeCount > 0 && printCanvasEl.contains(sel.anchorNode)) {
			// Replace active selection range directly
		} else {
			// Fall back to polishing summary paragraph
			const sumEl = printCanvasEl.querySelector('.cv-summary') as HTMLElement | null;
			if (!sumEl || !sumEl.textContent?.trim()) {
				toast.info('Select any bullet or summary text on the A4 sheet first.');
				return;
			}
			targetEl = sumEl;
			textToPolish = sumEl.textContent.trim();
		}

		isPolishing = true;
		try {
			const res = await polishCvSnippet({
				text: textToPolish,
				mode: polishMode,
				language: selectedLang,
				jobTitle: job?.title || '',
				company: job?.company || ''
			});
			if (res.success && res.polishedText) {
				if (targetEl) {
					targetEl.textContent = res.polishedText;
				} else if (sel && sel.rangeCount > 0) {
					const range = sel.getRangeAt(0);
					range.deleteContents();
					range.insertNode(document.createTextNode(res.polishedText));
					sel.removeAllRanges();
				}
				toast.success('Polished with AI');
			}
		} catch (err) {
			console.error(err);
			toast.error('AI polish failed');
		} finally {
			isPolishing = false;
		}
	}

	function buildStandaloneHtmlDocument() {
		const htmlToExport = printCanvasEl?.innerHTML || generatedHtml;
		const rawName = (generatedCvData?.personalInfo?.name || profile?.fullName || 'Resume').trim();
		const cleanFileTitle = `CV_${rawName.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Resume'}`;
		return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${cleanFileTitle}</title>
<style>
  @page { size: A4 portrait; margin: 0 !important; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #FFFFFF !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
</style>
</head>
<body style="margin:0;padding:0;background:#FFFFFF">${htmlToExport}</body>
</html>`;
	}

	function handlePrint() {
		if (!(printCanvasEl?.innerHTML || generatedHtml)) return;
		const iframe = document.createElement('iframe');
		iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
		document.body.appendChild(iframe);
		const doc = iframe.contentDocument;
		const win = iframe.contentWindow;
		if (!doc || !win) {
			iframe.remove();
			return;
		}
		doc.open();
		doc.write(buildStandaloneHtmlDocument());
		doc.close();

		const cleanup = () => {
			if (iframe.parentNode) iframe.remove();
		};
		win.addEventListener('afterprint', cleanup, { once: true });

		const triggerPrint = () => {
			win.focus();
			win.print();
			setTimeout(cleanup, 60000);
		};

		if (doc.fonts && doc.fonts.ready) {
			doc.fonts.ready.then(() => setTimeout(triggerPrint, 120)).catch(() => setTimeout(triggerPrint, 250));
		} else {
			setTimeout(triggerPrint, 250);
		}
	}

	function downloadHtml() {
		if (!(printCanvasEl?.innerHTML || generatedHtml)) return;
		const safeName = (generatedCvData?.personalInfo?.name || 'resume').toLowerCase().replace(/[^a-z0-9]+/g, '-');
		const blob = new Blob([buildStandaloneHtmlDocument()], { type: 'text/html;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${safeName}-${selectedTemplate}.html`;
		a.click();
		URL.revokeObjectURL(url);
		toast.success('HTML exported');
	}

	function exportJson() {
		if (!generatedCvData) return;
		const safeName = (generatedCvData?.personalInfo?.name || 'resume').toLowerCase().replace(/[^a-z0-9]+/g, '-');
		const blob = new Blob([JSON.stringify(generatedCvData, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${safeName}-tailored.json`;
		a.click();
		URL.revokeObjectURL(url);
		toast.success('JSON backup exported');
	}

	function copyMarkdown() {
		if (generatedMarkdown) {
			navigator.clipboard.writeText(generatedMarkdown);
			toast.success('Markdown copied to clipboard');
			return;
		}
		if (!generatedCvData) return;
		let md = `# ${generatedCvData.personalInfo?.name || profile?.fullName || 'Software Engineer'}\n`;
		md += `${generatedCvData.personalInfo?.email || profile?.email || ''} | ${generatedCvData.personalInfo?.phone || ''}\n\n`;
		if (generatedCvData.summary) md += `## Summary\n${generatedCvData.summary}\n`;
		navigator.clipboard.writeText(md);
		toast.success('Markdown copied to clipboard');
	}

	function resetDesign() {
		themeColor = '';
		fontPreset = 'template';
		hasCustomOrder = false;
		applyDensityPreset('balanced');
		sectionOrder = selectedTemplate === 'morocco'
			? ['summary', 'education', 'experience', 'projects', 'skills', 'languages']
			: ['summary', 'skills', 'experience', 'projects', 'education', 'languages'];
		toast.success('Design reset to defaults');
	}
</script>

<svelte:window onkeydown={(e) => { if (job && e.key === 'Escape') onClose(); }} />

{#if job}
	<!-- Backdrop -->
	<div
		aria-hidden="true"
		onclick={onClose}
		class="fixed inset-0 z-50 bg-black/80 backdrop-blur-md transition-opacity"
	></div>

	<!-- Modal -->
	<div
		role="dialog"
		aria-modal="true"
		aria-label={`Tailored CV Studio for ${job.title}`}
		class="fixed inset-2 sm:inset-5 z-50 rounded-[16px] bg-surface-container shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
	>
		<!-- Top Bar -->
		<div class="px-3.5 sm:px-5 py-2.5 border-b border-border flex items-center justify-between gap-2.5 bg-surface-1 flex-wrap">
			<div class="flex items-center gap-2.5 min-w-0 flex-1">
				<div class="h-8 w-8 rounded-[12px] bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 shrink-0">
					<FileText class="h-4 w-4" />
				</div>
				<div class="min-w-0">
					<h3 class="text-xs sm:text-base font-medium text-on-surface truncate">
						Tailored CV Studio — <span class="text-brand-400">{job.title}</span>
					</h3>
					<p class="text-[11px] text-text-3 truncate">
						{job.company} • {job.location} • Click sheet to edit live
					</p>
				</div>
			</div>

			<div class="flex items-center gap-1.5 flex-wrap shrink-0">
				<!-- Mobile Sidebar Toggle -->
				<button
					type="button"
					onclick={() => (mobileShowControls = !mobileShowControls)}
					class={`md:hidden h-8 px-2.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
						mobileShowControls
							? 'border-brand-500/50 bg-brand-500/15 text-brand-300'
							: 'border-border bg-surface-2 text-text-1'
					}`}
				>
					<Sliders class="h-3.5 w-3.5" />
					<span>{mobileShowControls ? 'Preview' : 'Customize'}</span>
				</button>

				<!-- Strict (Honest) vs Boost Fit Mode Switcher -->
				<div class="inline-flex items-center rounded-[12px] bg-surface-container-high p-0.5 text-[11px]">
					<button
						type="button"
						disabled={isGenerating}
						onclick={() => toggleAutoFitMode(false)}
						class={`px-2 py-1 rounded-full whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${!autoFitMode ? 'bg-surface-3 text-text-1 font-semibold' : 'text-text-2 hover:text-text-1'}`}
						title="Strict mode: keep only verified original CV facts and projects"
					>
						Strict
					</button>
					<button
						type="button"
						disabled={isGenerating}
						onclick={() => toggleAutoFitMode(true)}
						class={`px-2 py-1 rounded-full inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${autoFitMode ? 'bg-emerald-600 text-white font-semibold shadow-sm' : 'text-text-2 hover:text-text-1'}`}
						title="Boost Fit: suggests a targeted portfolio project & missing keywords"
					>
						<Zap class="h-3 w-3" />
						<span>Boost Fit</span>
					</button>
				</div>

				<div class="hidden sm:inline-flex items-center rounded-[12px] bg-surface-container-high p-0.5 text-[11px]">
					{#each [{ id: 'fit', label: 'Fit' }, { id: '85', label: '85%' }, { id: '100', label: '100%' }] as z}
						<button
							type="button"
							onclick={() => (zoomMode = z.id as 'fit' | '85' | '100')}
							class={`px-2 py-1 rounded-full transition-colors ${zoomMode === z.id ? 'bg-brand-500 text-white' : 'text-text-2 hover:text-text-1'}`}
						>
							{z.label}
						</button>
					{/each}
				</div>

				<button
					type="button"
					disabled={isPolishing || isGenerating || !generatedHtml}
					onclick={handlePolishSelection}
					class="h-8 px-2.5 rounded-full border border-brand-500/30 bg-brand-500/10 hover:bg-brand-500/20 disabled:opacity-50 text-brand-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
					title="Highlight any bullet/sentence on the sheet and click to polish with Claude"
				>
					<Wand2 class="h-3.5 w-3.5 {isPolishing ? 'animate-spin' : ''}" />
					<span class="hidden sm:inline">{isPolishing ? 'Polishing...' : 'Polish'}</span>
				</button>

				<button
					type="button"
					onclick={handlePrint}
					class="h-8 px-3 rounded-full bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm"
					title="Export print-ready vector PDF"
				>
					<Printer class="h-3.5 w-3.5" />
					<span>Export PDF</span>
				</button>

				<button
					type="button"
					onclick={downloadHtml}
					class="h-8 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs inline-flex items-center gap-1 transition-colors"
					title="Download standalone HTML file"
				>
					<FileCode class="h-3.5 w-3.5" />
					<span class="hidden md:inline">HTML</span>
				</button>

				<button
					type="button"
					onclick={exportJson}
					class="h-8 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs inline-flex items-center gap-1 transition-colors"
					title="Export JSON resume backup"
				>
					<Download class="h-3.5 w-3.5" />
					<span class="hidden md:inline">JSON</span>
				</button>

				<button
					type="button"
					onclick={copyMarkdown}
					class="h-8 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs inline-flex items-center gap-1 transition-colors"
					title="Copy Markdown"
				>
					<Copy class="h-3.5 w-3.5" />
					<span class="hidden lg:inline">MD</span>
				</button>

				<button
					type="button"
					onclick={onClose}
					aria-label="Close CV Studio"
					class="h-8 w-8 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 inline-flex items-center justify-center transition-colors ml-1 cursor-pointer"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
		</div>

		<!-- Studio Workspace: Split Screen (Responsive Toggle on Mobile) -->
		<div class="flex-1 flex overflow-hidden">
			<!-- Left Control Sidebar -->
			<div class={`w-full md:w-80 lg:w-[336px] border-r border-border bg-surface-2/30 flex-col shrink-0 text-xs ${mobileShowControls ? 'flex' : 'hidden md:flex'}`}>
				<!-- Sidebar Tabs -->
				<div class="p-2.5 border-b border-border grid grid-cols-2 gap-1 bg-surface-1/60">
					<button
						type="button"
						onclick={() => (sidebarTab = 'tailor')}
						class={`h-8 rounded-full font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${sidebarTab === 'tailor' ? 'bg-brand-500 text-white shadow-sm' : 'text-text-2 hover:text-text-1 hover:bg-surface-2'}`}
					>
						<Sparkles class="h-3.5 w-3.5" />
						<span>AI Tailor</span>
					</button>
					<button
						type="button"
						onclick={() => (sidebarTab = 'design')}
						class={`h-8 rounded-full font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${sidebarTab === 'design' ? 'bg-brand-500 text-white shadow-sm' : 'text-text-2 hover:text-text-1 hover:bg-surface-2'}`}
					>
						<Palette class="h-3.5 w-3.5" />
						<span>Design & Layout</span>
					</button>
				</div>

				<div class="flex-1 overflow-y-auto p-4 space-y-4">
					{#if sidebarTab === 'tailor'}
						<!-- Template Selector (6 templates) -->
						<div class="space-y-1.5">
							<label for="tpl-select" class="text-[11px] text-text-3 block">Template (6 ATS Designs)</label>
							<select
								id="tpl-select"
								value={selectedTemplate}
								onchange={(e) => {
									selectedTemplate = (e.target as HTMLSelectElement).value as TemplateId;
									loadTailoredResume(false);
								}}
								class="w-full h-8 rounded-full border border-border bg-surface-1 px-2.5 text-xs text-text-1 focus:border-brand-500 focus:outline-none cursor-pointer"
							>
								<option value="jake">Jake ATS (Classic LaTeX Serif)</option>
								<option value="morocco">Morocco PFE / ESN (Executive Navy)</option>
								<option value="modern">Modern Split (Two Columns)</option>
								<option value="timeline">Timeline Pro (Career Rail)</option>
								<option value="swiss">Swiss Bauhaus (Bold Geometric)</option>
								<option value="minimalist">Minimalist Zen (Editorial Clean)</option>
							</select>
						</div>

						<!-- Language Selector -->
						<div class="space-y-1.5">
							<label for="lang-select" class="text-[11px] text-text-3 block">Language</label>
							<select
								id="lang-select"
								value={selectedLang}
								onchange={(e) => {
									selectedLang = (e.target as HTMLSelectElement).value as 'fr' | 'en';
									customProjects = [];
									loadTailoredResume(false);
								}}
								class="w-full h-8 rounded-full border border-border bg-surface-1 px-2.5 text-xs text-text-1 focus:border-brand-500 focus:outline-none cursor-pointer"
							>
								<option value="fr">French (Morocco & ESN Standard)</option>
								<option value="en">English (Global / Remote)</option>
							</select>
						</div>

						<!-- Inline AI Polish Mode -->
						<div class="rounded-[12px] border border-border bg-surface-1 p-3 space-y-2">
							<div class="flex items-center justify-between">
								<span class="text-[11px] text-text-3 flex items-center gap-1">
									<Wand2 class="h-3 w-3 text-brand-400" />
									Inline AI Polish
								</span>
								<select
									bind:value={polishMode}
									class="h-6 rounded border border-border bg-surface-2 px-1.5 text-[11px] text-text-1"
								>
									<option value="impact">Impact + Stack</option>
									<option value="concise">1-Page Concise</option>
									<option value="executive">Executive Tone</option>
									<option value="translate">Translate</option>
								</select>
							</div>
							<p class="text-[11px] text-text-3 leading-snug">
								Highlight any sentence on the A4 sheet (or leave unselected for Summary) then click <strong class="text-text-2">Polish</strong> above.
							</p>
						</div>

						<!-- Custom Focus Notes & Regenerate -->
						<div class="space-y-2 pt-2 border-t border-border">
							<label for="cv-custom-notes" class="text-[11px] text-text-3 block">AI Tailoring Focus</label>
							<textarea
								id="cv-custom-notes"
								bind:value={customNotes}
								rows="2"
								placeholder="e.g. Highlight ADS Next.js/NestJS & Keycloak, keep concise..."
								class="w-full rounded-[12px] border border-border bg-surface-1 p-2 text-xs text-text-1 placeholder:text-text-3 focus:border-brand-500 focus:outline-none resize-none"
							></textarea>
							<button
								type="button"
								disabled={isGenerating}
								onclick={() => loadTailoredResume(true)}
								class="w-full h-8 rounded-full border border-brand-500/40 bg-brand-500/10 hover:bg-brand-500/20 disabled:opacity-50 text-brand-400 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
							>
								<RefreshCw class="h-3.5 w-3.5 {isGenerating ? 'animate-spin' : ''}" />
								<span>Re-tailor with AI</span>
							</button>
						</div>

						<!-- Engine, Job Fit & ATS Stack Score Card -->
						{#if tailoringMeta || atsAnalysis}
							<div class="rounded-[12px] border border-border bg-surface-1 p-3 space-y-2 text-[11px]">
								<div class="flex items-center justify-between gap-2">
									<span class="text-text-3">Engine</span>
									{#if tailoringMeta?.mode === 'llm'}
										<span class="px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-400 text-[11px]">
											AI · {tailoringMeta.provider}
										</span>
									{:else}
										<span class="px-1.5 py-0.5 rounded bg-surface-3 text-text-2 text-[11px]">
											Offline Rules
										</span>
									{/if}
								</div>
								{#if atsAnalysis}
									<div class="flex items-center justify-between gap-2">
										<span class="text-text-3">Overall Job Fit</span>
										<span class="font-semibold text-emerald-400">{atsAnalysis.score}%</span>
									</div>
									{#if typeof atsAnalysis.keywordScore === 'number'}
										<div class="space-y-1">
											<div class="flex items-center justify-between gap-2">
												<span class="text-text-3">ATS Stack Match</span>
												<span class={`font-semibold ${atsAnalysis.keywordScore >= 95 ? 'text-emerald-400' : 'text-brand-400'}`}>
													{atsAnalysis.keywordScore}%
												</span>
											</div>
											<div class="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
												<div
													class={`h-full rounded-full transition-[width] duration-300 ${atsAnalysis.keywordScore >= 95 ? 'bg-emerald-500' : 'bg-brand-500'}`}
													style={`width: ${Math.min(100, Math.max(0, atsAnalysis.keywordScore))}%`}
												></div>
											</div>
										</div>
									{/if}
									{#if atsAnalysis.matchedKeywords?.length}
										<div class="flex flex-wrap gap-1 pt-1">
											{#each atsAnalysis.matchedKeywords.slice(0, 10) as kw}
												<span class="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[11px]">✓ {kw}</span>
											{/each}
										</div>
									{/if}

									<!-- Interactive ATS Keyword Booster (Inject into Skills + Project Descriptions) -->
									<div class="pt-2.5 mt-2 border-t border-border space-y-2">
										<div class="flex items-center justify-between gap-1.5">
											<span class="text-[11px] text-brand-400 flex items-center gap-1 font-semibold">
												<Zap class="h-3 w-3" />
												<span>ATS Keyword Booster</span>
											</span>
											{#if boosterChipList.length > 0 && atsAnalysis.missingKeywords?.length > 0}
												<button
													type="button"
													disabled={isGenerating}
													onclick={injectAllMissingAndRegenerate}
													class="px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] transition-colors cursor-pointer disabled:opacity-50"
													title="Select all missing JD keywords and weave them into your Skills & Project descriptions"
												>
													Inject All → 100%
												</button>
											{:else if selectedBoostKeywords.length > 0}
												<button
													type="button"
													disabled={isGenerating}
													onclick={clearBoostKeywords}
													class="text-[11px] text-text-3 hover:text-text-1 underline cursor-pointer"
												>
													Reset
												</button>
											{/if}
										</div>

										<p class="text-[11px] text-text-3 leading-snug">
											Click any job keyword you know (or type your own) to weave it directly into your <strong class="text-text-2">Skills & Project descriptions</strong>.
										</p>

										{#if boosterChipList.length > 0}
											<div class="flex flex-wrap gap-1">
												{#each boosterChipList as kw}
													{@const active = isBoostSelected(kw)}
													<button
														type="button"
														onclick={() => toggleBoostKeyword(kw)}
														class={`px-1.5 py-0.5 rounded border text-[11px] transition-colors cursor-pointer ${
															active
																? 'bg-brand-500/20 border-brand-400 text-brand-200 font-semibold'
																: 'bg-surface-2 border-border text-text-2 hover:border-brand-500/50 hover:text-text-1'
														}`}
													>
														{active ? '✓' : '+'} {kw}
													</button>
												{/each}
											</div>
										{/if}

										<!-- Add custom keyword input -->
										<div class="flex items-center gap-1">
											<input
												type="text"
												bind:value={customKeywordInput}
												onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomBoostKeyword(); } }}
												placeholder="Add keyword (e.g. GraphQL, CI/CD)..."
												class="flex-1 h-7 rounded-[8px] border border-border bg-surface-2 px-2 text-[11px] text-text-1 placeholder:text-text-3 focus:border-brand-500 focus:outline-none"
											/>
											<button
												type="button"
												disabled={!canAddCustomKeyword}
												onclick={addCustomBoostKeyword}
												class="h-7 px-2 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-[11px] inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
												title={canAddCustomKeyword ? 'Add keyword to boost list' : 'Type a new keyword to add'}
												aria-label="Add custom keyword"
											>
												<Plus class="h-3 w-3" />
											</button>
										</div>

										<!-- Placement Mode Selector -->
										<div class="grid grid-cols-2 gap-1 text-[11px]">
											<button
												type="button"
												onclick={() => (boostMode = 'skills_and_projects')}
												class={`h-6 rounded-full border transition-colors cursor-pointer ${
													boostMode === 'skills_and_projects'
														? 'border-brand-500 bg-brand-500/15 text-brand-300 font-semibold'
														: 'border-border bg-surface-2 text-text-3 hover:text-text-1'
												}`}
											>
												Skills + Projects
											</button>
											<button
												type="button"
												onclick={() => (boostMode = 'skills_only')}
												class={`h-6 rounded-full border transition-colors cursor-pointer ${
													boostMode === 'skills_only'
														? 'border-brand-500 bg-brand-500/15 text-brand-300 font-semibold'
														: 'border-border bg-surface-2 text-text-3 hover:text-text-1'
												}`}
											>
												Skills Only
											</button>
										</div>

										{#if selectedBoostKeywords.length > 0}
											<button
												type="button"
												disabled={isGenerating || isBoostAlreadyApplied}
												onclick={() => loadTailoredResume(true)}
												class={`w-full h-8 rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shadow-sm ${
													isBoostAlreadyApplied
														? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 cursor-default'
														: 'bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer'
												}`}
											>
												{#if isBoostAlreadyApplied}
													<Check class="h-3.5 w-3.5" />
													<span>{selectedBoostKeywords.length} Keyword{selectedBoostKeywords.length === 1 ? '' : 's'} Applied to CV</span>
												{:else}
													<Sparkles class="h-3.5 w-3.5 {isGenerating ? 'animate-spin' : ''}" />
													<span>Weave {selectedBoostKeywords.length} Keyword{selectedBoostKeywords.length === 1 ? '' : 's'} into CV</span>
												{/if}
											</button>
										{/if}
									</div>

									<!-- Targeted Fitting Project Generator & Editor -->
									<div class="pt-2.5 mt-2 border-t border-border space-y-2">
										<div class="flex items-center justify-between gap-1.5">
											<span class="text-[11px] text-emerald-400 flex items-center gap-1 font-semibold">
												<FolderPlus class="h-3 w-3" />
												<span>Fit Project for This Job</span>
											</span>
											{#if customProjects.length > 0}
												<button
													type="button"
													onclick={removeCustomProject}
													class="text-[11px] text-red-400 hover:text-red-300 inline-flex items-center gap-0.5 cursor-pointer"
												>
													<Trash2 class="h-2.5 w-2.5" />
													<span>Remove</span>
												</button>
											{/if}
										</div>

										<p class="text-[11px] text-text-3 leading-snug">
											Generate a targeted portfolio project covering this role's missing stack & add it right at the top of your CV.
										</p>

										<div class="flex items-center gap-1.5">
											<button
												type="button"
												disabled={isSuggestingProject || isGenerating}
												onclick={() => handleGenerateFittingProject(true)}
												class="flex-1 h-8 rounded-full border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-300 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
											>
												<Wand2 class="h-3.5 w-3.5 {isSuggestingProject ? 'animate-spin' : ''}" />
												<span>{isSuggestingProject ? 'Designing Project...' : customProjects.length > 0 ? 'Regenerate Fit Project' : 'AI Fit Project + Keywords'}</span>
											</button>
											{#if !showProjectEditor}
												<button
													type="button"
													onclick={() => (showProjectEditor = true)}
													class="h-8 px-2 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 text-[11px] cursor-pointer"
													title="Write your own custom project manually"
												>
													Custom
												</button>
											{/if}
										</div>

										{#if showProjectEditor}
											<div class="rounded-[12px] bg-surface-container-high p-2.5 space-y-2 text-[11px]">
												<input
													type="text"
													bind:value={draftProjName}
													placeholder="Project name (e.g. CloudPulse Kubernetes Lab)"
													class="w-full h-7 rounded-[8px] border border-border bg-surface-1 px-2 text-[11px] text-text-1 focus:border-brand-500 focus:outline-none"
												/>
												<input
													type="text"
													bind:value={draftProjTech}
													placeholder="Stack (comma-separated: Docker, GraphQL, NestJS...)"
													class="w-full h-7 rounded-[8px] border border-border bg-surface-1 px-2 text-[11px] font-mono text-text-1 focus:border-brand-500 focus:outline-none"
												/>
												<textarea
													bind:value={draftProjBullets}
													rows="4"
													placeholder="Project bullets (one per line)..."
													class="w-full rounded-[8px] border border-border bg-surface-1 p-2 text-[11px] text-text-1 leading-snug focus:border-brand-500 focus:outline-none resize-y"
												></textarea>

												{#if draftProjBuildTip}
													<div class="rounded-[8px] border border-brand-500/25 bg-brand-500/10 p-2 text-[11px] text-brand-200 flex items-start gap-1.5 leading-snug">
														<Lightbulb class="h-3 w-3 text-brand-400 shrink-0 mt-0.5" />
														<span><strong>Build before interview:</strong> {draftProjBuildTip}</span>
													</div>
												{/if}

												<button
													type="button"
													disabled={isGenerating || !canApplyDraftProject}
													onclick={applyDraftProjectToCv}
													class="w-full h-7 rounded-full bg-brand-500 hover:bg-brand-600 disabled:opacity-45 disabled:cursor-not-allowed text-white text-[11px] font-medium transition-colors cursor-pointer"
												>
													{#if isDraftProjectAlreadyApplied}
														✓ Project Applied to CV
													{:else}
														{customProjects.length > 0 ? 'Update Project on CV' : 'Add Project to CV'}
													{/if}
												</button>
											</div>
										{/if}
									</div>
								{/if}
							</div>
						{/if}

						{#if tailoringMeta?.changes?.length}
							<div class="rounded-[12px] border border-brand-500/20 bg-brand-500/5 p-3 space-y-1.5 text-[11px]">
								<div class="font-semibold text-brand-400 flex items-center gap-1.5">
									<Sparkles class="h-3.5 w-3.5" />
									<span>What AI Adapted</span>
								</div>
								<ul class="list-disc pl-4 space-y-1 text-text-2 leading-relaxed">
									{#each tailoringMeta.changes as ch}
										<li>{ch}</li>
									{/each}
								</ul>
							</div>
						{/if}

						<!-- ATS Verification Badge -->
						<div class="rounded-[12px] border border-emerald-500/20 bg-emerald-500/10 p-3 space-y-1 text-[11px]">
							<div class="flex items-center gap-1.5 font-semibold text-emerald-400">
								<Check class="h-3.5 w-3.5" />
								<span>ATS Safe Guarantee</span>
							</div>
							<p class="text-text-2 leading-relaxed">
								Pure text geometry, standard links, and exact A4 vector PDF export. Zero invented facts.
							</p>
						</div>

						{#if warnings.length > 0}
							<div class="rounded-[12px] border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5 text-[11px]">
								<div class="font-semibold text-amber-400">To improve this CV</div>
								<ul class="list-disc pl-4 space-y-1 text-text-2 leading-relaxed">
									{#each warnings as w}
										<li>{w}</li>
									{/each}
								</ul>
							</div>
						{/if}
					{:else}
						<!-- DESIGN & LAYOUT TAB (magic-resume GlobalSettings + LayoutSetting) -->
						<div class="space-y-2">
							<div class="flex items-center justify-between">
								<span class="text-[11px] text-text-3">Accent Color</span>
								<button
									type="button"
									onclick={resetDesign}
									class="text-[11px] text-text-3 hover:text-text-1 inline-flex items-center gap-1"
								>
									<RotateCcw class="h-3 w-3" />
									Reset
								</button>
							</div>
							<div class="flex items-center gap-1.5 flex-wrap">
								{#each COLOR_PRESETS as c}
									<button
										type="button"
										onclick={() => (themeColor = c.id)}
										class={`h-6 px-2 rounded-full border text-[11px] inline-flex items-center gap-1.5 transition-all ${themeColor === c.id ? 'border-brand-400 ring-1 ring-brand-400 bg-surface-1 text-text-1' : 'border-border bg-surface-2 text-text-2 hover:text-text-1'}`}
										title={c.label}
									>
										<span class="h-2.5 w-2.5 rounded-full shrink-0" style={`background:${c.color}`}></span>
										{#if !c.id}<span>Auto</span>{/if}
									</button>
								{/each}
								<input
									type="color"
									value={themeColor || '#1E3A8A'}
									oninput={(e) => (themeColor = (e.target as HTMLInputElement).value)}
									class="h-6 w-7 rounded border border-border bg-surface-1 cursor-pointer p-0.5"
									title="Custom accent color"
								/>
							</div>
						</div>

						<!-- Typography Preset -->
						<div class="space-y-1.5 pt-2 border-t border-border">
							<span class="text-[11px] text-text-3 block">Typography</span>
							<div class="grid grid-cols-3 gap-1">
								{#each [{ id: 'template', label: 'Default' }, { id: 'sans', label: 'Sans' }, { id: 'serif', label: 'Serif' }] as fp}
									<button
										type="button"
										onclick={() => (fontPreset = fp.id as 'template' | 'sans' | 'serif')}
										class={`h-7 rounded-full border text-[11px] font-medium transition-colors ${fontPreset === fp.id ? 'border-brand-500 bg-brand-500/15 text-brand-300' : 'border-border bg-surface-1 text-text-2 hover:text-text-1'}`}
									>
										{fp.label}
									</button>
								{/each}
							</div>
						</div>

						<!-- Density Preset (Auto 1-Page Compact vs Balanced vs Spacious) -->
						<div class="space-y-1.5 pt-2 border-t border-border">
							<span class="text-[11px] text-text-3 flex items-center gap-1">
								<Sliders class="h-3 w-3" />
								Page Fit Density
							</span>
							<div class="grid grid-cols-3 gap-1">
								{#each [{ id: 'compact', label: '1-Pg Tight' }, { id: 'balanced', label: 'Balanced' }, { id: 'spacious', label: 'Spacious' }] as d}
									<button
										type="button"
										onclick={() => applyDensityPreset(d.id as 'compact' | 'balanced' | 'spacious')}
										class={`h-7 rounded-full border text-[11px] font-medium transition-colors ${densityPreset === d.id ? 'border-brand-500 bg-brand-500/15 text-brand-300' : 'border-border bg-surface-1 text-text-2 hover:text-text-1'}`}
									>
										{d.label}
									</button>
								{/each}
							</div>
						</div>

						<!-- Fine Typography & Spacing Sliders -->
						<div class="space-y-3 pt-2 border-t border-border text-[11px]">
							<label class="block space-y-1">
								<span class="flex justify-between text-text-2"><span>Font Size</span><span class="text-text-3">{fontSizePt}pt</span></span>
								<input type="range" min="7.8" max="10.4" step="0.1" bind:value={fontSizePt} class="w-full accent-brand-500" />
							</label>
							<label class="block space-y-1">
								<span class="flex justify-between text-text-2"><span>Line Height</span><span class="font-mono text-text-3">{lineHeight}</span></span>
								<input type="range" min="1.15" max="1.5" step="0.02" bind:value={lineHeight} class="w-full accent-brand-500" />
							</label>
							<label class="block space-y-1">
								<span class="flex justify-between text-text-2"><span>Section Gap</span><span class="font-mono text-text-3">{sectionGapPt}pt</span></span>
								<input type="range" min="3.5" max="12" step="0.5" bind:value={sectionGapPt} class="w-full accent-brand-500" />
							</label>
							<label class="block space-y-1">
								<span class="flex justify-between text-text-2"><span>Top/Bottom Margin</span><span class="font-mono text-text-3">{padVmm}mm</span></span>
								<input type="range" min="6.5" max="15" step="0.5" bind:value={padVmm} class="w-full accent-brand-500" />
							</label>
						</div>

						<!-- Reorder & Toggle Sections (magic-resume LayoutSetting style) -->
						<div class="space-y-2 pt-2 border-t border-border">
							<span class="text-[11px] text-text-3 block">Section Order & Visibility</span>
							<div class="space-y-1.5">
								{#each sectionOrder as secKey, i}
									<div class="flex items-center justify-between gap-2 rounded-[8px] border border-border bg-surface-1 px-2.5 py-1.5">
										<label class="flex items-center gap-2 text-xs text-text-1 cursor-pointer flex-1">
											<input
												type="checkbox"
												bind:checked={toggles[secKey]}
												onchange={() => loadTailoredResume(false)}
												class="rounded border-border accent-brand-500"
											/>
											<span>{SECTION_LABELS[secKey] || secKey}</span>
										</label>
										<div class="flex items-center gap-0.5">
											<button
												type="button"
												disabled={i === 0}
												onclick={() => moveSection(i, -1)}
												class="p-1 rounded hover:bg-surface-2 disabled:opacity-30 text-text-3 hover:text-text-1"
												title="Move up"
											>
												<ArrowUp class="h-3 w-3" />
											</button>
											<button
												type="button"
												disabled={i === sectionOrder.length - 1}
												onclick={() => moveSection(i, 1)}
												class="p-1 rounded hover:bg-surface-2 disabled:opacity-30 text-text-3 hover:text-text-1"
												title="Move down"
											>
												<ArrowDown class="h-3 w-3" />
											</button>
										</div>
									</div>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			</div>

			<!-- Right Preview Pane: A4 Paper Canvas -->
			<div bind:this={previewPaneEl} class={`flex-1 bg-surface-dim overflow-auto p-3 sm:p-6 ${mobileShowControls ? 'hidden md:block' : 'block'}`}>
				{#if isGenerating}
					<div class="h-full flex flex-col items-center justify-center gap-3 py-20 text-text-3 text-xs">
						<Sparkles class="h-6 w-6 animate-spin text-brand-400" />
						<span>{autoFitMode ? 'Building boosted CV with targeted project & keywords...' : 'Synthesizing strict ATS resume from your verified CV...'}</span>
					</div>
				{:else if generatedHtml}
					{#if autoFitMode && (customProjects.length > 0 || (atsAnalysis?.injectedKeywords?.length ?? 0) > 0)}
						<div class="max-w-[794px] mx-auto mb-3 rounded-[16px] border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs">
							<div class="space-y-0.5 min-w-0">
								<div class="flex items-center gap-2 flex-wrap">
									<span class="font-semibold text-emerald-300 inline-flex items-center gap-1">
										<Zap class="h-3.5 w-3.5" />
										<span>Opportunity Fit Boost Active</span>
									</span>
									{#if typeof atsAnalysis?.keywordScore === 'number'}
										<span class="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-bold text-emerald-200">
											ATS {atsAnalysis.keywordScore}%
										</span>
									{/if}
								</div>
								<p class="text-xs text-on-surface-variant truncate">
									{#if customProjects[0]}
										Suggested Fit Project: <strong>{customProjects[0].name}</strong>
									{/if}
									{#if atsAnalysis?.injectedKeywords?.length}
										{customProjects[0] ? ' · ' : ''}Added Keywords: <strong>{atsAnalysis.injectedKeywords.slice(0, 6).join(', ')}</strong>
									{/if}
								</p>
							</div>
							<div class="flex items-center gap-1.5 shrink-0">
								<button
									type="button"
									onclick={() => { sidebarTab = 'tailor'; showProjectEditor = true; mobileShowControls = true; }}
									class="h-7 px-2.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[11px] font-medium whitespace-nowrap cursor-pointer"
								>
									Edit Fit Project
								</button>
								<button
									type="button"
									onclick={() => toggleAutoFitMode(false)}
									class="h-7 px-2 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 text-[11px] whitespace-nowrap cursor-pointer"
								>
									Strict Mode
								</button>
							</div>
						</div>
					{/if}

					<div class="w-fit mx-auto pb-6" style={`zoom: ${activeZoom};`}>
						<div
							id="cv-print-canvas"
							bind:this={printCanvasEl}
							class="select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 rounded-sm"
							contenteditable="true"
							spellcheck="false"
						>
							{@html generatedHtml}
						</div>
					</div>
				{:else}
					<div class="py-20 text-center text-text-3 text-xs">
						No preview data available.
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
