<script lang="ts">
	import type { Job } from '#lib/types.js';
	import {
		generatePitchKit,
		researchJob,
		fetchGmailStatus,
		getGmailAuthUrl,
		sendApplicationViaGmail,
		saveDefaultGmailCv,
		ApiAuthError,
		type PitchKitResponse,
		type PitchTone,
		type JobResearchResponse,
		type CompanyEmailHit,
		type GmailStatus
	} from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import {
		X,
		ExternalLink,
		Bookmark,
		Sparkles,
		Copy,
		Check,
		FileText,
		Building,
		MapPin,
		RefreshCw,
		Lock,
		Mail,
		Globe,
		Briefcase,
		Search,
		Send,
		ShieldCheck,
		Cpu,
		Lightbulb,
		ChevronDown,
		ChevronUp,
		Paperclip
	} from 'lucide-svelte';

	interface Props {
		job: Job | null;
		onClose: () => void;
		onSave: (job: Job) => void;
		onOpenCvStudio: (job: Job) => void;
		isSaved?: boolean;
		isAuthenticated?: boolean;
		/** Only show the match % once the user has a CV profile */
		showMatchScore?: boolean;
		onRequireAuth?: (reason: string, mode?: 'login' | 'register') => void;
		onApplicationSent?: () => void;
		onOpenGmailSettings?: () => void;
	}

	let {
		job,
		onClose,
		onSave,
		onOpenCvStudio,
		isSaved = false,
		isAuthenticated = false,
		showMatchScore = false,
		onRequireAuth,
		onApplicationSent,
		onOpenGmailSettings
	}: Props = $props();

	type PitchTab = 'email' | 'cover-letter-fr' | 'cover-letter-en' | 'linkedin';
	let activePitchTab = $state<PitchTab>('email');
	let pitchLang = $state<'fr' | 'en'>('fr');
	let pitchTone = $state<PitchTone>('natural');
	let addressGaps = $state<boolean>(true);
	let customPitchNote = $state<string>('');
	let userEditedPitch = $state<boolean>(false);
	let pitchSyncedWithResearch = $state<boolean>(false);
	let pitchContent = $state<string>('');
	let pitchProvider = $state<string>('');
	let latestKit = $state<PitchKitResponse | null>(null);
	let isGeneratingPitch = $state<boolean>(false);
	let isCopied = $state<boolean>(false);
	let copiedSubject = $state<boolean>(false);
	let copiedEmail = $state<string>('');
	let kitCache = new Map<string, PitchKitResponse>();
	let pitchSeq = 0;

	// Deep Job & Company Research State
	let research = $state<JobResearchResponse | null>(null);
	let isResearching = $state<boolean>(false);
	let selectedEmail = $state<string>('');
	let showFullDesc = $state<boolean>(false);
	let researchCache = new Map<string, JobResearchResponse>();
	let researchSeq = 0;

	// Direct Gmail OAuth2 Send State
	let gmailStatus = $state<GmailStatus | null>(null);
	let showGmailComposer = $state<boolean>(false);
	let gmailTo = $state<string>('');
	let gmailSubject = $state<string>('');
	let gmailSubjectEdited = $state<boolean>(false);
	let gmailAttachSavedCv = $state<boolean>(true);
	let gmailAttachCoverLetterPdf = $state<boolean>(true);
	let gmailAutoTrack = $state<boolean>(true);
	let gmailCustomPdfBase64 = $state<string | null>(null);
	let gmailCustomPdfName = $state<string | null>(null);
	let isSavingDefaultCv = $state<boolean>(false);
	let isSendingGmail = $state<boolean>(false);
	let isConnectingGmail = $state<boolean>(false);
	let duplicateWarningEmail = $state<string>('');
	let lastSentNotice = $state<string>('');
	let gmailComposerEl = $state<HTMLDivElement | null>(null);

	const coverLetterAttachmentName = $derived.by(() => {
		const rawCompany = (research?.company?.name && !research.company.isConfidential ? research.company.name : job?.company) || 'Application';
		const slug = rawCompany
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/[^A-Za-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 36) || 'Application';
		return pitchLang === 'fr' ? `Lettre_Motivation_${slug}.pdf` : `Cover_Letter_${slug}.pdf`;
	});

	const availableCoverLetterText = $derived.by(() => {
		if (activePitchTab === 'cover-letter-fr' || activePitchTab === 'cover-letter-en') {
			return (pitchContent || latestKit?.coverLetter || '').trim();
		}
		return (latestKit?.coverLetter || '').trim();
	});

	const effectiveMatchScore = $derived(
		research?.matchAnalysis?.matchScore ?? job?.matchScore
	);
	const effectiveMatchedSkills = $derived(
		research?.matchAnalysis?.matchedSkills ?? job?.matchedSkills ?? []
	);
	const effectiveMissingSkills = $derived(
		research?.matchAnalysis?.missingSkills ?? job?.missingSkills ?? []
	);
	const matchedLowerSet = $derived(
		new Set(effectiveMatchedSkills.map((s) => s.toLowerCase()))
	);
	const effectiveDescription = $derived(
		research?.fullDescription || job?.description || ''
	);
	const allCompanyEmails = $derived<CompanyEmailHit[]>([
		...(research?.emails?.verified || []),
		...(research?.emails?.suggestedPatterns || [])
	]);

	const liveEmailSubject = $derived.by(() => {
		if (activePitchTab !== 'email') return '';
		const m = pitchContent.match(/^(?:Objet|Subject)\s*:\s*(.+)$/im);
		return m?.[1]?.trim() || latestKit?.coldEmailMeta?.subject || '';
	});

	const liveEmailWordCount = $derived.by(() => {
		if (activePitchTab !== 'email' || !pitchContent) return 0;
		const bodyOnly = pitchContent.replace(/^(?:Objet|Subject)\s*:\s*.+\r?\n*/im, '').trim();
		return bodyOnly ? bodyOnly.split(/\s+/).filter(Boolean).length : 0;
	});

	const liveEmailReadSec = $derived(
		liveEmailWordCount ? Math.max(10, Math.round((liveEmailWordCount / 220) * 60)) : 0
	);

	const bridgedSkillsList = $derived(latestKit?.bridgedSkills ?? []);

	const quickNoteChips = $derived(
		pitchLang === 'fr'
			? [
				'Disponible immédiatement',
				'Stage PFE 6 mois',
				'Montée rapide sur nouvelle stack',
				'Ouvert remote / hybride'
			]
			: [
				'Available immediately',
				'Fast ramp-up on new stack',
				'Remote EMEA ready',
				'Trilingual EN / FR / AR'
			]
	);

	function detectJobLang(j: Job): 'fr' | 'en' {
		const text = `${j.title || ''} ${j.description || ''} ${j.company || ''} ${j.location || ''}`;
		const frHits = (text.match(/\b(stage|pfe|ingénieur|ingenieur|développeur|developpeur|société|maroc|poste|mission|profil|recrute|expérience)\b/gi) || []).length;
		return frHits >= 1 ? 'fr' : 'en';
	}

	function extractForTab(kit: PitchKitResponse, tab: PitchTab): string {
		if (tab === 'linkedin') return kit.linkedinNote || kit.coverLetter || '';
		if (tab === 'email') return kit.coldEmail || kit.coverLetter || '';
		return kit.coverLetter || '';
	}

	async function runDeepResearch(targetJob: Job, forceRefresh = false) {
		const key = targetJob.id || targetJob.url;
		if (!forceRefresh && researchCache.has(key)) {
			const cached = researchCache.get(key)!;
			research = cached;
			const detected =
				cached.emails?.bestEmail ||
				cached.emails?.verified?.[0]?.email ||
				cached.emails?.suggestedPatterns?.[0]?.email ||
				'';
			selectedEmail = detected;
			if (detected && !gmailTo) gmailTo = detected;
			if (isAuthenticated && !userEditedPitch && !pitchSyncedWithResearch) {
				loadPitch(activePitchTab, pitchLang, true, cached);
			}
			return;
		}

		const seq = ++researchSeq;
		isResearching = true;
		if (forceRefresh) research = null;

		try {
			const res = await researchJob(targetJob, forceRefresh);
			if (seq !== researchSeq) return;
			researchCache.set(key, res);
			research = res;
			const detected =
				res.emails?.bestEmail ||
				res.emails?.verified?.[0]?.email ||
				res.emails?.suggestedPatterns?.[0]?.email ||
				'';
			selectedEmail = detected;
			if (detected && !gmailTo) gmailTo = detected;
			// Automatically upgrade the Cold Email / Pitch with deep-scraped tech stack & company context
			const hasRicherIntel = Boolean(
				res.scrapedFullPage ||
				res.company?.summary ||
				(res.techStack?.mustHave?.length || 0) > 0 ||
				(res.matchAnalysis?.missingSkills?.length || 0) > 0
			);
			if (isAuthenticated && hasRicherIntel && !userEditedPitch) {
				loadPitch(activePitchTab, pitchLang, true, res);
			}
		} catch (err) {
			if (seq !== researchSeq) return;
			console.error('Deep research failed:', err);
		} finally {
			if (seq === researchSeq) isResearching = false;
		}
	}

	async function loadPitch(
		tab: PitchTab,
		forcedLang?: 'fr' | 'en',
		forceRegen = false,
		overrideResearch?: JobResearchResponse | null
	) {
		if (!job) return;
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to generate Pro Cold Emails, Cover Letters, and LinkedIn DMs tailored to your CV.');
			return;
		}
		activePitchTab = tab;

		let lang: 'fr' | 'en' = forcedLang || pitchLang;
		if (tab === 'cover-letter-fr') {
			lang = 'fr';
			pitchLang = 'fr';
		} else if (tab === 'cover-letter-en') {
			lang = 'en';
			pitchLang = 'en';
		}

		const activeResearch = overrideResearch ?? research;
		const noteKey = customPitchNote.trim();
		const cacheKey = `${job.id}:${lang}:${pitchTone}:${addressGaps ? 'g1' : 'g0'}:${activeResearch ? 'deep' : 'base'}:${noteKey}`;
		if (!forceRegen && kitCache.has(cacheKey)) {
			const cached = kitCache.get(cacheKey)!;
			latestKit = cached;
			pitchContent = extractForTab(cached, tab);
			pitchProvider = cached.provider || '';
			userEditedPitch = false;
			pitchSyncedWithResearch = Boolean(activeResearch);
			if (!gmailSubjectEdited) gmailSubject = extractSubjectAndBody().subject;
			return;
		}

		const seq = ++pitchSeq;
		isGeneratingPitch = true;
		if (forceRegen || !pitchContent) pitchContent = '';

		try {
			const enrichedForPitch = activeResearch
				? {
					...job,
					company: activeResearch.company?.name && !activeResearch.company.isConfidential ? activeResearch.company.name : job.company,
					description: activeResearch.fullDescription || job.description,
					tags: [...new Set([...(job.tags || []), ...(activeResearch.techStack?.allDetected || [])])]
				}
				: job;
			const kit = await generatePitchKit(job.id, lang, pitchTone, enrichedForPitch, {
				customNotes: noteKey || undefined,
				addressGaps,
				companySummary: activeResearch?.company?.summary || undefined,
				mustHaveSkills: activeResearch?.techStack?.mustHave || undefined,
				applicationTip: activeResearch?.applicationTip || undefined
			});
			if (seq !== pitchSeq) return;
			kitCache.set(cacheKey, kit);
			latestKit = kit;
			pitchContent = extractForTab(kit, tab);
			pitchProvider = kit.provider || '';
			userEditedPitch = false;
			pitchSyncedWithResearch = Boolean(activeResearch);
			if (!gmailSubjectEdited) gmailSubject = extractSubjectAndBody().subject;
		} catch (err) {
			if (err instanceof ApiAuthError) {
				onRequireAuth?.('Your session expired. Sign in again to generate AI outreach.');
				return;
			}
			console.error(err);
			toast.error('Failed to generate pitch.');
		} finally {
			if (seq === pitchSeq) isGeneratingPitch = false;
		}
	}

	function applyQuickChip(chip: string) {
		const trimmed = customPitchNote.trim();
		if (trimmed.toLowerCase().includes(chip.toLowerCase())) {
			return;
		}
		customPitchNote = trimmed ? `${trimmed}. ${chip}` : chip;
		loadPitch(activePitchTab, pitchLang, true);
	}

	// Trigger deep job + company research whenever a new job opens
	let lastResearchedJobId = '';
	$effect(() => {
		if (job) {
			const key = job.id || job.url;
			if (key !== lastResearchedJobId) {
				lastResearchedJobId = key;
				research = null;
				selectedEmail = '';
				showFullDesc = false;
				pitchSyncedWithResearch = false;
				userEditedPitch = false;
				customPitchNote = '';
				showGmailComposer = false;
				gmailTo = '';
				gmailSubject = '';
				gmailSubjectEdited = false;
				gmailCustomPdfBase64 = null;
				gmailCustomPdfName = null;
				duplicateWarningEmail = '';
				lastSentNotice = '';
				runDeepResearch(job, false);
			}
		} else {
			lastResearchedJobId = '';
			research = null;
		}
	});

	// Load default Pro Cold Email matching the job's language when drawer opens & user is signed in
	let lastOpenedKey = '';
	$effect(() => {
		if (!isAuthenticated) {
			kitCache.clear();
			latestKit = null;
			pitchContent = '';
			pitchProvider = '';
			lastOpenedKey = '';
			return;
		}
		if (job) {
			const key = `${job.id}:authed`;
			if (key !== lastOpenedKey) {
				lastOpenedKey = key;
				const lang = detectJobLang(job);
				pitchLang = lang;
				activePitchTab = 'email';
				loadPitch('email', lang);
				fetchGmailStatus()
					.then((s) => {
						gmailStatus = s;
						gmailAttachSavedCv = s.hasSavedCv;
					})
					.catch(() => {});
			}
		}
	});

	function copyPitch() {
		if (!pitchContent) return;
		const cleanText = activePitchTab === 'email'
			? pitchContent.replace(/^(?:Objet|Subject)\s*:\s*.+\r?\n*/im, '').trim()
			: pitchContent.trim();
		navigator.clipboard.writeText(cleanText || pitchContent);
		isCopied = true;
		toast.success(activePitchTab === 'email' ? 'Email body copied!' : 'Copied to clipboard!');
		setTimeout(() => (isCopied = false), 2000);
	}

	function copyEmailSubject() {
		if (!liveEmailSubject) return;
		navigator.clipboard.writeText(liveEmailSubject);
		copiedSubject = true;
		toast.success('Subject copied');
		setTimeout(() => (copiedSubject = false), 2000);
	}

	function copyEmailAddress(email: string) {
		navigator.clipboard.writeText(email);
		copiedEmail = email;
		toast.success(`Copied ${email}`);
		setTimeout(() => {
			if (copiedEmail === email) copiedEmail = '';
		}, 2000);
	}

	function openGmailComposer(forcedEmail?: string, forceOpen = false) {
		if (!isAuthenticated) {
			onRequireAuth?.('Sign in to connect Gmail and send applications directly.', 'login');
			return;
		}
		if (forcedEmail) {
			selectedEmail = forcedEmail;
			gmailTo = forcedEmail;
		} else {
			const fallbackEmail =
				selectedEmail ||
				gmailTo ||
				allCompanyEmails[0]?.email ||
				'';
			gmailTo = fallbackEmail.trim();
		}
		if (activePitchTab === 'linkedin') {
			loadPitch('email', pitchLang);
		}
		const parsed = extractSubjectAndBody();
		if (!gmailSubjectEdited || !gmailSubject.trim()) {
			gmailSubject = parsed.subject;
		}
		duplicateWarningEmail = '';
		showGmailComposer = forceOpen ? true : !showGmailComposer;
		if (showGmailComposer) {
			if (!gmailStatus) {
				fetchGmailStatus()
					.then((s) => {
						gmailStatus = s;
						gmailAttachSavedCv = s.hasSavedCv;
					})
					.catch(() => {});
			}
			setTimeout(() => {
				gmailComposerEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
			}, 40);
		}
	}

	function extractSubjectAndBody(): { subject: string; body: string } {
		const rawEmailText = pitchContent || latestKit?.coldEmail || '';
		let subject = pitchLang === 'fr'
			? `Candidature - ${job?.title || 'Développeur Full-Stack'}`
			: `Application - ${job?.title || 'Software Engineer'}`;
		let body = rawEmailText.trim();
		const subjMatch = rawEmailText.match(/^(?:Objet|Subject)\s*:\s*(.+)$/im);
		if (subjMatch && subjMatch[1]) {
			subject = subjMatch[1].trim();
			body = rawEmailText.replace(/^(?:Objet|Subject)\s*:\s*.+\r?\n*/im, '').trim();
		} else if (liveEmailSubject) {
			subject = liveEmailSubject;
		}
		return { subject, body };
	}

	function buildGmailWebHref(toEmail: string): string {
		const { subject, body } = extractSubjectAndBody();
		const params = new URLSearchParams({
			view: 'cm',
			fs: '1',
			to: toEmail,
			su: gmailSubject.trim() || subject,
			body
		});
		return `https://mail.google.com/mail/?${params.toString()}`;
	}

	function handleCustomPdfChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
			toast.error('Please select a PDF file.');
			input.value = '';
			return;
		}
		if (file.size > 5 * 1024 * 1024) {
			toast.error('PDF must be under 5 MB.');
			input.value = '';
			return;
		}
		const reader = new FileReader();
		reader.onload = async () => {
			const res = String(reader.result || '');
			const b64 = (res.includes(',') ? res.split(',')[1] : res) || null;
			gmailCustomPdfBase64 = b64;
			gmailCustomPdfName = b64 ? file.name : null;
			if (!b64) return;
			gmailAttachSavedCv = true;
			// Auto-save as user's default CV PDF if none saved yet (and under 3MB)
			if (!gmailStatus?.hasSavedCv && file.size <= 3 * 1024 * 1024) {
				isSavingDefaultCv = true;
				try {
					const saved = await saveDefaultGmailCv(b64, file.name);
					if (gmailStatus) {
						gmailStatus = { ...gmailStatus, hasSavedCv: true, savedCvFilename: saved.savedCvFilename };
					}
					toast.success(`Attached & saved ${saved.savedCvFilename} as your default CV!`);
				} catch {
					toast.success(`Attached ${file.name}`);
				} finally {
					isSavingDefaultCv = false;
				}
			} else {
				toast.success(`Attached ${file.name}`);
			}
		};
		reader.readAsDataURL(file);
	}

	async function handleConnectGmailInline() {
		isConnectingGmail = true;
		try {
			const { url } = await getGmailAuthUrl('/');
			window.location.href = url;
		} catch (err: any) {
			toast.error(err?.message || 'Google Mail OAuth is not configured yet.');
			isConnectingGmail = false;
			if (onOpenGmailSettings) onOpenGmailSettings();
		}
	}

	async function handleSendViaGmail(mode: 'send' | 'draft', force = false) {
		if (!job) return;
		const to = (gmailTo || selectedEmail || '').trim();
		const parsed = extractSubjectAndBody();
		const subject = (gmailSubject || parsed.subject).trim();
		const body = parsed.body;

		if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
			toast.error('Please enter a valid recipient email address.');
			return;
		}
		if (!body || body.length < 10) {
			toast.error('Generate or write your email body before sending.');
			return;
		}

		const willAttachCoverLetter =
			gmailAttachCoverLetterPdf &&
			activePitchTab === 'email' &&
			availableCoverLetterText.length >= 20;

		isSendingGmail = true;
		duplicateWarningEmail = '';
		try {
			const result = await sendApplicationViaGmail({
				to,
				subject,
				body,
				mode,
				attachSavedCv: gmailAttachSavedCv,
				customAttachmentBase64: gmailCustomPdfBase64,
				customAttachmentName: gmailCustomPdfName,
				saveAsDefaultCv: Boolean(gmailCustomPdfBase64 && !gmailStatus?.hasSavedCv),
				attachCoverLetterPdf: willAttachCoverLetter,
				coverLetterText: willAttachCoverLetter ? availableCoverLetterText : null,
				coverLetterFilename: willAttachCoverLetter ? coverLetterAttachmentName : null,
				jobId: job.id,
				jobTitle: job.title,
				company: research?.company?.name && !research.company.isConfidential ? research.company.name : job.company,
				location: job.location,
				jobUrl: job.url,
				source: job.source,
				autoTrack: gmailAutoTrack,
				force
			});

			const filesLabel = result.attachedFiles?.length
				? ` with ${result.attachedFiles.join(' + ')}`
				: (result.attachmentName ? ` with ${result.attachmentName}` : ' (no attachment)');

			if (mode === 'draft') {
				lastSentNotice = `Saved to Gmail Drafts (${result.gmailEmail})${filesLabel}`;
				toast.success(`Draft saved in Gmail${filesLabel}`);
			} else {
				lastSentNotice = `Sent from ${result.gmailEmail} to ${result.to}${filesLabel}${result.trackedApplication ? ' · Logged as Applied' : ''}`;
				toast.success(`Sent to ${result.to}${filesLabel}!`);
				if (gmailStatus) {
					gmailStatus = { ...gmailStatus, sentToday: gmailStatus.sentToday + 1 };
				}
				if (result.trackedApplication) {
					onApplicationSent?.();
				}
			}
		} catch (err: any) {
			if (err?.code === 'DUPLICATE_RECIPIENT_24H') {
				duplicateWarningEmail = to;
				toast.warning(err.message);
			} else if (err?.code === 'GMAIL_NOT_CONNECTED' || err?.code === 'GMAIL_REAUTH_REQUIRED') {
				toast.error(err.message || 'Please connect your Google Mail account.');
				if (gmailStatus) gmailStatus = { ...gmailStatus, connected: false };
			} else {
				toast.error(err?.message || 'Failed to send via Gmail.');
			}
		} finally {
			isSendingGmail = false;
		}
	}

	function buildMailtoHref(toEmail: string): string {
		const rawEmailText = (activePitchTab === 'email' && pitchContent)
			? pitchContent
			: (latestKit?.coldEmail || pitchContent || '');

		let subject = `Candidature ${job?.title || 'Software Engineer'}`;
		let body = rawEmailText;

		const subjMatch = rawEmailText.match(/^(?:Objet|Subject)\s*:\s*(.+)$/im);
		if (subjMatch && subjMatch[1]) {
			subject = subjMatch[1].trim();
			body = rawEmailText.replace(/^(?:Objet|Subject)\s*:\s*.+\r?\n*/im, '').trim();
		} else if (pitchLang === 'en') {
			subject = `Application - ${job?.title || 'Software Engineer'}`;
		}

		const params = new URLSearchParams();
		params.set('subject', subject);
		if (body) params.set('body', body);
		return `mailto:${encodeURIComponent(toEmail)}?${params.toString().replace(/\+/g, '%20')}`;
	}

	function cleanPlainText(raw: string | undefined | null): string {
		let text = String(raw || '');
		for (let i = 0; i < 2; i++) {
			text = text
				.replace(/&nbsp;/gi, ' ')
				.replace(/&amp;/gi, '&')
				.replace(/&lt;/gi, '<')
				.replace(/&gt;/gi, '>')
				.replace(/&quot;/gi, '"')
				.replace(/&#39;|&apos;|&#x27;/gi, "'");
		}
		return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
	}

	function openStudioWithEnrichedJob() {
		if (!job) return;
		const enriched: Job = research
			? {
				...job,
				company: research.company?.name && !research.company.isConfidential ? research.company.name : job.company,
				description: research.fullDescription || job.description,
				tags: [...new Set([...(job.tags || []), ...(research.techStack?.allDetected || [])])],
				matchScore: research.matchAnalysis?.matchScore ?? job.matchScore,
				matchedSkills: research.matchAnalysis?.matchedSkills ?? job.matchedSkills,
				missingSkills: research.matchAnalysis?.missingSkills ?? job.missingSkills
			}
			: job;
		onOpenCvStudio(enriched);
	}
</script>

<svelte:window onkeydown={(e) => { if (job && e.key === 'Escape') onClose(); }} />

{#if job}
	<!-- Scrim -->
	<div
		aria-hidden="true"
		onclick={onClose}
		class="fixed inset-0 z-50 bg-black/40 transition-opacity"
	></div>

	<!-- M3 modal side sheet -->
	<div
		role="dialog"
		aria-modal="true"
		aria-label={job.title}
		class="fixed inset-y-0 right-0 z-50 w-full max-w-[680px] bg-surface-container-low sm:rounded-l-[28px] elevation-3 flex flex-col overflow-hidden animate-in slide-in-from-right duration-200"
	>
		<!-- Header -->
		<div class="px-6 pt-5 pb-4 flex items-start justify-between gap-4">
			<div class="flex-1 min-w-0">
				<div class="flex items-center gap-1.5 mb-3 flex-wrap">
					{#if showMatchScore && effectiveMatchScore !== undefined}
						<span class="inline-flex items-center h-7 rounded-full bg-success-container px-3 text-sm font-semibold text-on-success-container num">
							{effectiveMatchScore}% match
						</span>
					{/if}
					{#if job.vibeBadge}
						<span class="inline-flex items-center h-7 rounded-[8px] bg-tertiary-container px-2.5 text-xs font-medium text-on-tertiary-container">
							{job.vibeBadge.replace(/^[^\w\s]+\s*/, '')}
						</span>
					{/if}
					{#if job.moroccoBadge}
						<span class="inline-flex items-center h-7 rounded-[8px] bg-success-container px-2.5 text-xs font-medium text-on-success-container">
							{job.moroccoBadge}
						</span>
					{/if}
					{#if job.isFresh}
						<span class="inline-flex items-center h-7 rounded-[8px] bg-success-container px-2.5 text-xs font-medium text-on-success-container">
							{job.postedAtLabel || 'New'}
						</span>
					{/if}
					{#if job.contract && !job.vibeBadge}
						<span class="inline-flex items-center h-7 rounded-[8px] border border-outline-variant px-2.5 text-xs font-medium text-on-surface-variant">
							{job.contract}
						</span>
					{/if}
					{#if research?.scrapedFullPage}
						<span class="inline-flex items-center h-7 rounded-[8px] bg-secondary-container px-2.5 text-xs font-medium text-on-secondary-container">
							Full posting scanned
						</span>
					{/if}
				</div>

				<h2 class="text-[22px] sm:text-2xl font-normal text-on-surface leading-snug">
					{job.title}
				</h2>

				<div class="flex items-center gap-x-3 gap-y-1 text-sm text-on-surface-variant mt-2 flex-wrap">
					<span class="font-medium text-on-surface inline-flex items-center gap-1.5">
						<Building class="h-4 w-4 opacity-70" />
						{research?.company?.name && !research.company.isConfidential ? research.company.name : job.company}
					</span>
					<span class="inline-flex items-center gap-1.5">
						<MapPin class="h-4 w-4 opacity-70" />
						{job.location}
					</span>
					{#if research?.salary}
						<span class="font-medium text-primary">{research.salary}</span>
					{/if}
				</div>
			</div>

			<button
				type="button"
				onclick={onClose}
				aria-label="Close"
				class="state-layer h-10 w-10 -mr-2 rounded-full text-on-surface-variant inline-flex items-center justify-center cursor-pointer shrink-0"
			>
				<X class="h-5 w-5" />
			</button>
		</div>

		<!-- Actions: one filled (Apply), one tonal (CV), one toggle (Save) -->
		<div class="px-6 pb-4 flex items-center gap-2 flex-wrap border-b border-outline-variant">
			{#if job.url}
				<a
					href={job.url}
					target="_blank"
					rel="noreferrer"
					class="state-layer h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-medium inline-flex items-center gap-2"
				>
					Apply
					<ExternalLink class="h-4 w-4" />
				</a>
			{/if}

			<button
				type="button"
				onclick={openStudioWithEnrichedJob}
				class="state-layer h-10 px-5 rounded-full bg-secondary-container text-on-secondary-container text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
			>
				<FileText class="h-4 w-4" />
				Tailored CV
			</button>

			<button
				type="button"
				onclick={() => onSave(job)}
				aria-pressed={isSaved}
				class={`state-layer h-10 px-4 rounded-full text-sm font-medium inline-flex items-center gap-2 cursor-pointer ${
					isSaved ? 'bg-secondary-container text-on-secondary-container' : 'border border-outline text-primary'
				}`}
			>
				<Bookmark class="h-4 w-4" />
				{isSaved ? 'Saved' : 'Save'}
			</button>
		</div>

		<!-- Body Content -->
		<div class="flex-1 overflow-y-auto p-5 space-y-5">
			<!-- Deep Scan: Exact Tech & Frameworks + What They're Looking For -->
			<div class="rounded-[16px] bg-surface-container p-4 space-y-3.5">
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<Cpu class="h-4 w-4 text-brand-400" />
						<h4 class="text-sm font-medium text-on-surface">
							Exact Tech Stack & Requirements
						</h4>
					</div>
					<button
						type="button"
						disabled={isResearching}
						onclick={() => job && runDeepResearch(job, true)}
						class="h-7 px-2.5 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-[11px] text-text-2 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
						title="Re-scrape job posting and re-research company emails"
					>
						<RefreshCw class="h-3 w-3 shrink-0 {isResearching ? 'animate-spin' : ''}" />
						<span>{isResearching ? 'Scanning...' : 'Re-scan'}</span>
					</button>
				</div>

				{#if isResearching && !research}
					<div class="flex items-center gap-2 py-3 text-xs text-text-3">
						<Sparkles class="h-3.5 w-3.5 animate-spin text-brand-400" />
						<span>Deep-scraping job posting for frameworks, requirements & company emails...</span>
					</div>
				{:else}
					<!-- Exact Must-Have Frameworks & Tech -->
					{#if research && (research.techStack.mustHave.length > 0 || research.techStack.niceToHave.length > 0)}
						<div class="space-y-2.5">
							{#if research.techStack.mustHave.length > 0}
								<div>
									<span class="text-[11px] text-text-3 block mb-1.5">
										Required Technologies & Frameworks ({research.techStack.mustHave.length})
									</span>
									<div class="flex items-center gap-1.5 flex-wrap">
										{#each research.techStack.mustHave as tech}
											{@const isMatch = matchedLowerSet.has(tech.toLowerCase())}
											<span
												class={`rounded-[8px] border px-2 py-0.5 text-[11px] inline-flex items-center gap-1 ${
													isMatch
														? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
														: 'bg-amber-500/10 border-amber-500/25 text-amber-300'
												}`}
												title={isMatch ? 'Matched in your CV' : 'Requested by job posting'}
											>
												<span>{isMatch ? '✓' : '•'}</span>
												<span>{tech}</span>
											</span>
										{/each}
									</div>
								</div>
							{/if}

							{#if research.techStack.niceToHave.length > 0}
								<div>
									<span class="text-[11px] text-text-3 block mb-1.5">Bonus / Nice-to-Have</span>
									<div class="flex items-center gap-1.5 flex-wrap">
										{#each research.techStack.niceToHave as tech}
											<span class="rounded-[8px] bg-surface-1 border border-border px-2 py-0.5 text-[11px] text-text-2">
												{tech}
											</span>
										{/each}
									</div>
								</div>
							{/if}
						</div>
					{:else}
						<!-- Fallback Stack Breakdown -->
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
							<div>
								<span class="text-[11px] text-emerald-400 block mb-1.5">✓ Matched Stack</span>
								<div class="flex items-center gap-1.5 flex-wrap">
									{#each effectiveMatchedSkills as skill}
										<span class="rounded-[8px] bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-300">
											{skill}
										</span>
									{:else}
										<span class="text-text-3 text-[11px]">No explicit stack detected in ad</span>
									{/each}
								</div>
							</div>

							<div>
								<span class="text-[11px] text-amber-400 block mb-1.5">⚠ Skills to Highlight</span>
								<div class="flex items-center gap-1.5 flex-wrap">
									{#each effectiveMissingSkills as skill}
										<span class="rounded-[8px] bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[11px] text-amber-300">
											{skill}
										</span>
									{:else}
										<span class="text-text-3 text-[11px]">Full stack coverage</span>
									{/each}
								</div>
							</div>
						</div>
					{/if}

					<!-- Responsibilities & Profile Requirements -->
					{#if research && (research.responsibilities.length > 0 || research.requirements.length > 0)}
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/60 text-xs">
							{#if research.responsibilities.length > 0}
								<div class="space-y-1.5">
									<span class="text-[11px] text-text-3 block">Key Missions</span>
									<ul class="space-y-1 text-[11px] text-text-2 list-disc pl-4 leading-relaxed">
										{#each research.responsibilities as r}
											<li>{cleanPlainText(r)}</li>
										{/each}
									</ul>
								</div>
							{/if}
							{#if research.requirements.length > 0}
								<div class="space-y-1.5">
									<span class="text-[11px] text-text-3 block">Profile Sought</span>
									<ul class="space-y-1 text-[11px] text-text-2 list-disc pl-4 leading-relaxed">
										{#each research.requirements as req}
											<li>{cleanPlainText(req)}</li>
										{/each}
									</ul>
								</div>
							{/if}
						</div>
					{/if}

					{#if research?.applicationTip}
						<div class="rounded-[12px] border border-brand-500/20 bg-brand-500/8 px-3 py-2 text-[11px] text-brand-200 flex items-start gap-2">
							<Lightbulb class="h-3.5 w-3.5 text-brand-400 shrink-0 mt-0.5" />
							<span><strong class="text-brand-300">Pitch Angle:</strong> {research.applicationTip}</span>
						</div>
					{/if}
				{/if}
			</div>

			<!-- Company Research & Direct Email Apply Card -->
			<div class="rounded-[16px] bg-surface-container p-4 space-y-3.5">
				<div class="flex items-center justify-between gap-2 flex-wrap">
					<div class="flex items-center gap-2">
						<Mail class="h-4 w-4 text-emerald-400" />
						<h4 class="text-sm font-medium text-on-surface">
							Company Research & Apply by Email
						</h4>
					</div>
					{#if research?.company?.mxVerified}
						<span class="inline-flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 text-[11px] text-emerald-400">
							<ShieldCheck class="h-3 w-3" />
							<span>MX Live{research.company.mailProvider ? ` · ${research.company.mailProvider}` : ''}</span>
						</span>
					{/if}
				</div>

				{#if isResearching && !research}
					<div class="text-xs text-text-3 py-2">
						Researching company domain, verifying DNS MX records & scanning contact/careers pages...
					</div>
				{:else if research?.company?.isConfidential}
					<div class="rounded-[12px] bg-surface-container-high p-3 text-xs text-text-2 space-y-1">
						<p class="font-medium text-text-1">Confidential Employer Listing</p>
						<p class="text-[11px] text-text-3">
							This job board hides the employer name ("{job.company}"). Use the <strong>Apply on Portal</strong> link above — we won't invent fake company emails.
						</p>
					</div>
				{:else if research}
					{#if research.company.summary}
						<p class="text-xs text-text-2 leading-relaxed">{research.company.summary}</p>
					{/if}

					<!-- Company Links Bar -->
					<div class="flex items-center gap-2 flex-wrap">
						{#if research.company.website}
							<a
								href={research.company.website}
								target="_blank"
								rel="noreferrer"
								class="h-7 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors"
							>
								<Globe class="h-3 w-3 text-brand-400" />
								<span>{research.company.domain || 'Website'}</span>
							</a>
						{/if}
						{#if research.company.careersUrl}
							<a
								href={research.company.careersUrl}
								target="_blank"
								rel="noreferrer"
								class="h-7 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors"
							>
								<Briefcase class="h-3 w-3 text-emerald-400" />
								<span>Careers Page</span>
							</a>
						{/if}
						{#if research.company.linkedinPeopleSearchUrl}
							<a
								href={research.company.linkedinPeopleSearchUrl}
								target="_blank"
								rel="noreferrer"
								class="h-7 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors"
							>
								<Search class="h-3 w-3 text-sky-400" />
								<span>Find Recruiter / RH on LinkedIn</span>
							</a>
						{/if}
					</div>

					<!-- Discovered & MX-Validated Emails -->
					{#if allCompanyEmails.length > 0}
						<div class="space-y-2 pt-1">
							{#each allCompanyEmails as item (item.email)}
								<div
									class={`flex items-center justify-between gap-2 rounded-[12px] border px-3 py-2 text-xs flex-wrap transition-colors ${
										selectedEmail === item.email
											? 'border-brand-500/40 bg-brand-500/8'
											: 'border-border bg-surface-2/40'
									}`}
								>
									<div class="flex items-center gap-2 min-w-0 flex-wrap">
										<button
											type="button"
											onclick={() => { selectedEmail = item.email; gmailTo = item.email; }}
											class="font-medium text-text-1 hover:text-brand-400 transition-colors cursor-pointer truncate"
										>
											{item.email}
										</button>

										{#if item.confidence === 'verified'}
											<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[11px] text-emerald-300">
												{item.source === 'job_posting' ? '✓ Found in Job Ad' : '✓ Found on Company Site'}
											</span>
										{:else}
											<span
												class="rounded bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 text-[11px] text-amber-300"
												title="No email was published publicly; domain mail server (MX) is verified live and this is a standard HR inbox pattern."
											>
												MX-Verified HR Pattern
											</span>
										{/if}
									</div>

									<div class="flex items-center gap-1.5 shrink-0">
										<button
											type="button"
											onclick={() => copyEmailAddress(item.email)}
											class="h-7 px-2 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-text-2 hover:text-text-1 text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
										>
											{#if copiedEmail === item.email}
												<Check class="h-3 w-3 text-emerald-400" />
												<span class="text-emerald-400">Copied</span>
											{:else}
												<Copy class="h-3 w-3" />
												<span>Copy</span>
											{/if}
										</button>

										<button
											type="button"
											onclick={() => openGmailComposer(item.email, true)}
											class="h-7 px-2.5 rounded-full bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
											title="Opens Direct Gmail Composer pre-filled with this recipient, CV PDF & Cover Letter"
										>
											<Send class="h-3 w-3" />
											<span>Apply via Gmail</span>
										</button>
									</div>
								</div>
							{/each}

							{#if research.emails.verified.length === 0 && research.emails.suggestedPatterns.length > 0}
								<p class="text-[11px] text-text-3">
									Note: No public email was printed on {research.company.domain}. Patterns above are standard HR inboxes on their MX-verified mail server — you can also use the Careers Page or LinkedIn HR search above.
								</p>
							{/if}
						</div>
					{:else}
						<p class="text-[11px] text-text-3">
							No public hiring email found for this company yet. Use the <strong>Careers Page</strong> or <strong>Find Recruiter on LinkedIn</strong> links above to reach their team directly.
						</p>
					{/if}
				{/if}
			</div>

			<!-- 4-in-1 AI Pitch Suite -->
			<div class="rounded-[16px] bg-surface-container p-4 space-y-3">
				<div class="flex items-center justify-between gap-2 flex-wrap">
					<div class="flex items-center gap-2 flex-wrap">
						<Sparkles class="h-4 w-4 text-brand-400" />
						<h4 class="text-sm font-medium text-on-surface">
							Pro Cold Email & Pitch Suite
						</h4>
						{#if pitchProvider && pitchProvider !== 'local-template-engine'}
							<span class="px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-400 text-[11px]">
								{pitchProvider}
							</span>
						{/if}
						{#if pitchSyncedWithResearch}
							<span
								class="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 text-[11px]"
								title="Generated using deep-scraped tech stack, missing skills & company summary"
							>
								✓ Deep Scan
							</span>
						{/if}
					</div>

					<div class="flex items-center gap-1.5 flex-wrap">
						<select
							value={pitchTone}
							onchange={(e) => { pitchTone = (e.target as HTMLSelectElement).value as PitchTone; loadPitch(activePitchTab, pitchLang, true); }}
							class="h-7 rounded-full border border-border bg-surface-2 px-1.5 text-[11px] text-text-2 focus:border-brand-500 focus:outline-none cursor-pointer"
							title="Executive tone & email length"
						>
							<option value="natural">Pro · Balanced</option>
							<option value="direct">Startup · Concise</option>
							<option value="formal">Corporate · ESN</option>
						</select>

						<div class="inline-flex rounded-[8px] border border-border bg-surface-2 p-0.5 text-[11px]">
							<button
								type="button"
								onclick={() => { pitchLang = 'fr'; loadPitch(activePitchTab === 'cover-letter-en' ? 'cover-letter-fr' : activePitchTab, 'fr'); }}
								class={`px-1.5 py-0.5 rounded-full transition-colors cursor-pointer ${pitchLang === 'fr' ? 'bg-brand-500 text-white' : 'text-text-2 hover:text-text-1'}`}
							>FR</button>
							<button
								type="button"
								onclick={() => { pitchLang = 'en'; loadPitch(activePitchTab === 'cover-letter-fr' ? 'cover-letter-en' : activePitchTab, 'en'); }}
								class={`px-1.5 py-0.5 rounded-full transition-colors cursor-pointer ${pitchLang === 'en' ? 'bg-brand-500 text-white' : 'text-text-2 hover:text-text-1'}`}
							>EN</button>
						</div>

						<button
							type="button"
							onclick={() => loadPitch(activePitchTab, pitchLang, true)}
							disabled={isGeneratingPitch}
							class="h-7 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 text-xs inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
							title="Rewrite fresh variation using deep-scraped tech stack"
						>
							<RefreshCw class="h-3 w-3 {isGeneratingPitch ? 'animate-spin' : ''}" />
							<span class="hidden sm:inline">Rewrite</span>
						</button>
					</div>
				</div>

				<!-- Pitch Tabs (Cold Email First!) -->
				<div class="flex items-center justify-between gap-2 border-b border-border pb-2 flex-wrap">
					<div class="flex items-center gap-1 flex-wrap">
						<button
							type="button"
							onclick={() => loadPitch('email')}
							class={`h-7 px-2.5 rounded-full text-xs transition-colors cursor-pointer ${
								activePitchTab === 'email'
									? 'bg-brand-500 text-white font-medium'
									: 'text-text-2 hover:bg-surface-2'
							}`}
						>
							✉️ Cold Email
						</button>

						<button
							type="button"
							onclick={() => loadPitch('cover-letter-fr')}
							class={`h-7 px-2.5 rounded-full text-xs transition-colors cursor-pointer ${
								activePitchTab === 'cover-letter-fr'
									? 'bg-brand-500 text-white font-medium'
									: 'text-text-2 hover:bg-surface-2'
							}`}
						>
							🇫🇷 Lettre
						</button>

						<button
							type="button"
							onclick={() => loadPitch('cover-letter-en')}
							class={`h-7 px-2.5 rounded-full text-xs transition-colors cursor-pointer ${
								activePitchTab === 'cover-letter-en'
									? 'bg-brand-500 text-white font-medium'
									: 'text-text-2 hover:bg-surface-2'
							}`}
						>
							🇬🇧 Cover Letter
						</button>

						<button
							type="button"
							onclick={() => loadPitch('linkedin')}
							class={`h-7 px-2.5 rounded-full text-xs transition-colors cursor-pointer ${
								activePitchTab === 'linkedin'
									? 'bg-brand-500 text-white font-medium'
									: 'text-text-2 hover:bg-surface-2'
							}`}
						>
							💼 LinkedIn DM
						</button>
					</div>

					{#if isAuthenticated && activePitchTab !== 'linkedin' && pitchContent}
						<div class="flex items-center gap-1.5 flex-wrap">
							<button
								type="button"
								onclick={() => openGmailComposer()}
								class="h-7 px-3 rounded-full bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
							>
								<Send class="h-3 w-3" />
								<span>{showGmailComposer ? 'Hide Gmail Send' : 'Send via Gmail'}</span>
							</button>
							{#if selectedEmail}
								<a
									href={buildMailtoHref(selectedEmail)}
									class="h-7 px-2.5 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
									title="Open in default desktop mail app (without PDF attachment)"
								>
									<Mail class="h-3 w-3" />
									<span>Mail App</span>
								</a>
							{/if}
						</div>
					{/if}
				</div>

				<!-- Direct Gmail OAuth2 Send & Draft Composer -->
				{#if isAuthenticated && showGmailComposer && activePitchTab !== 'linkedin'}
					<div
						bind:this={gmailComposerEl}
						class="rounded-[12px] border border-primary/30 bg-surface-container-high p-3 space-y-2.5 text-xs"
					>
						<div class="flex items-center justify-between gap-2 flex-wrap">
							<div class="flex items-center gap-1.5">
								<Mail class="h-3.5 w-3.5 text-primary" />
								<span class="font-semibold text-on-surface">Direct Gmail Application</span>
								{#if gmailStatus?.connected && gmailStatus.gmailEmail}
									<span class="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-400">
										{gmailStatus.gmailEmail}
									</span>
								{/if}
							</div>
							{#if gmailStatus?.connected}
								<span class="text-[11px] text-text-3">
									{gmailStatus.sentToday}/{gmailStatus.dailyLimit} today
								</span>
							{/if}
						</div>

						{#if gmailStatus && !gmailStatus.connected}
							<div class="rounded-[10px] bg-surface-1 border border-border p-3 space-y-2">
								{#if !gmailStatus.configured}
									<p class="text-[11px] text-text-2 leading-relaxed">
										Google Mail OAuth isn't configured on this server yet. Configure <code class="px-1 rounded bg-surface-2">GOOGLE_CLIENT_ID</code> &amp; <code class="px-1 rounded bg-surface-2">GOOGLE_CLIENT_SECRET</code> in Account &gt; Gmail, or open directly in Gmail Web below.
									</p>
								{:else}
									<p class="text-[11px] text-text-2 leading-relaxed">
										Connect your Google Mail once to send cover letters + attach your CV PDF in 1 click (or save directly to Gmail Drafts).
									</p>
								{/if}
								<div class="flex items-center gap-2 flex-wrap">
									{#if gmailStatus.configured}
										<button
											type="button"
											onclick={handleConnectGmailInline}
											disabled={isConnectingGmail}
											class="h-8 px-3.5 rounded-full bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
										>
											<Mail class="h-3.5 w-3.5" />
											<span>{isConnectingGmail ? 'Redirecting to Google...' : 'Connect Google Mail'}</span>
										</button>
									{:else if onOpenGmailSettings}
										<button
											type="button"
											onclick={onOpenGmailSettings}
											class="h-8 px-3 rounded-full border border-border bg-surface-2 text-text-1 text-xs font-medium cursor-pointer"
										>
											Open Gmail Setup
										</button>
									{/if}
									{#if gmailTo || selectedEmail}
										<a
											href={buildGmailWebHref(gmailTo || selectedEmail)}
											target="_blank"
											rel="noopener noreferrer"
											class="h-8 px-3 rounded-full border border-border bg-surface-2 hover:bg-surface-3 text-text-2 text-xs font-medium inline-flex items-center gap-1.5"
										>
											<ExternalLink class="h-3 w-3" />
											<span>Open in Gmail Web</span>
										</a>
									{/if}
								</div>
							</div>
						{:else}
							<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<div>
									<label for="drawer-gmail-to" class="text-[11px] text-text-3 block mb-1">To (Recruiter Email)</label>
									<input
										id="drawer-gmail-to"
										type="email"
										bind:value={gmailTo}
										placeholder="recrutement@company.com"
										class="w-full h-8 rounded-[8px] border border-border bg-surface-1 px-2.5 text-xs text-text-1 focus:border-primary focus:outline-none"
									/>
								</div>
								<div>
									<label for="drawer-gmail-subject" class="text-[11px] text-text-3 block mb-1">Subject</label>
									<input
										id="drawer-gmail-subject"
										type="text"
										bind:value={gmailSubject}
										oninput={() => { gmailSubjectEdited = true; }}
										placeholder="Application - Role - Full Name"
										class="w-full h-8 rounded-[8px] border border-border bg-surface-1 px-2.5 text-xs text-text-1 focus:border-primary focus:outline-none"
									/>
								</div>
							</div>

							<!-- Attachments (CV PDF + Cover Letter PDF) & Tracker Options -->
							<div class="space-y-2 pt-0.5">
								{#if !gmailStatus?.hasSavedCv && !gmailCustomPdfBase64}
									<div class="rounded-[8px] border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap">
										<span class="text-[11px] text-amber-300">
											No CV PDF saved yet — pick your PDF once and it will auto-attach to every future application.
										</span>
										<label class="h-7 px-3 rounded-full bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0">
											<Paperclip class="h-3 w-3" />
											<span>{isSavingDefaultCv ? 'Saving...' : 'Attach & Save CV PDF'}</span>
											<input type="file" accept="application/pdf,.pdf" onchange={handleCustomPdfChange} class="hidden" />
										</label>
									</div>
								{/if}

								<div class="flex items-center justify-between gap-2 flex-wrap">
									<div class="flex items-center gap-3 flex-wrap">
										<label class="inline-flex items-center gap-1.5 text-[11px] text-text-2 cursor-pointer">
											<input
												type="checkbox"
												bind:checked={gmailAttachSavedCv}
												disabled={!gmailStatus?.hasSavedCv && !gmailCustomPdfBase64}
												class="accent-primary cursor-pointer"
											/>
											<span>
												{#if gmailCustomPdfName}
													CV: <strong class="text-on-surface">{gmailCustomPdfName}</strong>
												{:else if gmailStatus?.hasSavedCv}
													CV: <strong class="text-on-surface">{gmailStatus.savedCvFilename}</strong>
												{:else}
													CV: <span class="text-amber-300">Not attached</span>
												{/if}
											</span>
										</label>

										<label class="h-6 px-2 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-[11px] text-text-2 inline-flex items-center gap-1 cursor-pointer">
											<Paperclip class="h-3 w-3" />
											<span>{gmailCustomPdfName || gmailStatus?.hasSavedCv ? 'Switch PDF' : 'Pick PDF'}</span>
											<input type="file" accept="application/pdf,.pdf" onchange={handleCustomPdfChange} class="hidden" />
										</label>
										{#if gmailCustomPdfName}
											<button
												type="button"
												onclick={() => { gmailCustomPdfBase64 = null; gmailCustomPdfName = null; }}
												class="text-[11px] text-rose-400 hover:underline cursor-pointer"
											>
												Reset
											</button>
										{/if}
									</div>

									<label class="inline-flex items-center gap-1.5 text-[11px] text-text-2 cursor-pointer">
										<input type="checkbox" bind:checked={gmailAutoTrack} class="accent-primary cursor-pointer" />
										<span>Log as Applied</span>
									</label>
								</div>

								{#if activePitchTab === 'email' && availableCoverLetterText.length >= 20}
									<label class="inline-flex items-center gap-1.5 text-[11px] text-text-2 cursor-pointer">
										<input
											type="checkbox"
											bind:checked={gmailAttachCoverLetterPdf}
											class="accent-primary cursor-pointer"
										/>
										<span>
											Also attach Cover Letter PDF: <strong class="text-on-surface">{coverLetterAttachmentName}</strong>
										</span>
									</label>
								{:else if activePitchTab === 'cover-letter-fr' || activePitchTab === 'cover-letter-en'}
									<p class="text-[11px] text-text-3">
										Email body will send the full Cover Letter shown below.
									</p>
								{/if}
							</div>

							{#if duplicateWarningEmail}
								<div class="rounded-[8px] border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap">
									<span class="text-[11px] text-amber-300">Already sent to {duplicateWarningEmail} in the last 24h.</span>
									<button
										type="button"
										disabled={isSendingGmail}
										onclick={() => handleSendViaGmail('send', true)}
										class="h-6 px-2.5 rounded-full bg-amber-500 text-[#0B0B0C] text-[11px] font-semibold cursor-pointer"
									>
										Send anyway
									</button>
								</div>
							{/if}

							{#if lastSentNotice}
								<div class="rounded-[8px] border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
									✓ {lastSentNotice}
								</div>
							{/if}

							<div class="flex items-center gap-2 flex-wrap pt-1">
								<button
									type="button"
									disabled={isSendingGmail}
									onclick={() => handleSendViaGmail('send', false)}
									class="h-8 px-4 rounded-full bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
								>
									<Send class="h-3.5 w-3.5" />
									<span>{isSendingGmail ? 'Sending...' : 'Confirm & Send Now'}</span>
								</button>
								<button
									type="button"
									disabled={isSendingGmail}
									onclick={() => handleSendViaGmail('draft', false)}
									class="h-8 px-3.5 rounded-full bg-secondary-container text-on-secondary-container text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
								>
									<FileText class="h-3.5 w-3.5" />
									<span>Save Gmail Draft</span>
								</button>
								{#if gmailTo || selectedEmail}
									<a
										href={buildGmailWebHref(gmailTo || selectedEmail)}
										target="_blank"
										rel="noopener noreferrer"
										class="h-8 px-3 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-text-2 text-[11px] font-medium inline-flex items-center gap-1"
									>
										<ExternalLink class="h-3 w-3" />
										<span>Gmail Web</span>
									</a>
								{/if}
							</div>
						{/if}
					</div>
				{/if}

				<!-- Pro Gap-Bridge & Custom Focus Bar -->
				{#if isAuthenticated}
					<div class="rounded-[12px] bg-surface-container-high p-2.5 space-y-2">
						<div class="flex items-center justify-between gap-2 flex-wrap">
							<button
								type="button"
								onclick={() => { addressGaps = !addressGaps; loadPitch(activePitchTab, pitchLang, true); }}
								disabled={isGeneratingPitch}
								class={`h-6 px-2 rounded-full border text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
									addressGaps
										? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
										: 'bg-surface-1 border-border text-text-3 hover:text-text-1'
								}`}
								title="Proactively bridge missing tech requirements by highlighting transferable experience & fast ramp-up"
							>
								<span>{addressGaps ? '✓' : '○'}</span>
								<span>Fast-Ramp Gap Bridge</span>
							</button>

							{#if bridgedSkillsList.length > 0 && addressGaps}
								<span class="text-[11px] text-emerald-300/90 truncate max-w-[340px]">
									Addressing: {bridgedSkillsList.join(' · ')}
								</span>
							{:else if effectiveMissingSkills.length > 0 && !addressGaps}
								<span class="text-[11px] text-text-3">
									Gap bridge paused ({effectiveMissingSkills.slice(0, 3).join(', ')})
								</span>
							{:else}
								<span class="text-[11px] text-text-3">
									Strong stack overlap detected
								</span>
							{/if}
						</div>

						<!-- Optional Custom Angle / Availability Input -->
						<div class="flex items-center gap-1.5">
							<input
								type="text"
								bind:value={customPitchNote}
								onkeydown={(e) => { if (e.key === 'Enter') loadPitch(activePitchTab, pitchLang, true); }}
								placeholder={pitchLang === 'fr' ? 'Angle perso (ex: dispo immédiatement pour PFE 6 mois, motivé à monter sur AWS...)' : 'Custom focus (e.g., available immediately, ready to ramp fast on Kubernetes...)'}
								class="flex-1 h-7 rounded-[8px] border border-border bg-surface-1 px-2 text-[11px] text-text-1 placeholder:text-text-3 focus:border-brand-500 focus:outline-none"
							/>
							<button
								type="button"
								onclick={() => loadPitch(activePitchTab, pitchLang, true)}
								disabled={isGeneratingPitch}
								class="h-7 px-2.5 rounded-full bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/30 text-brand-300 text-[11px] transition-colors cursor-pointer disabled:opacity-50"
							>
								Rewrite
							</button>
						</div>

						<div class="flex items-center gap-1 flex-wrap">
							{#each quickNoteChips as chip}
								{@const alreadyAdded = customPitchNote.toLowerCase().includes(chip.toLowerCase())}
								<button
									type="button"
									onclick={() => applyQuickChip(chip)}
									disabled={isGeneratingPitch || alreadyAdded}
									class={`px-2 py-0.5 rounded-full border text-[11px] transition-colors ${
										alreadyAdded
											? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 cursor-default opacity-80'
											: 'border-border bg-surface-1 hover:border-brand-500/40 hover:text-brand-300 text-text-3 cursor-pointer disabled:opacity-50'
									}`}
								>
									{alreadyAdded ? '✓' : '+'} {chip}
								</button>
							{/each}
						</div>
					</div>
				{/if}

				<!-- Cold Email Subject Bar (clearly labeled Copy Subject) -->
				{#if isAuthenticated && activePitchTab === 'email' && liveEmailSubject && pitchContent && !isGeneratingPitch}
					<div class="flex items-center justify-between gap-2 rounded-[12px] bg-surface-container-high px-3 py-2 text-[11px] flex-wrap">
						<div class="flex items-center gap-2 min-w-0 flex-1">
							<span class="text-text-3 font-medium shrink-0">Subject:</span>
							<span class="text-text-1 font-medium truncate" title={liveEmailSubject}>{liveEmailSubject}</span>
						</div>
						<button
							type="button"
							onclick={copyEmailSubject}
							class="h-6 px-2.5 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-[11px] text-text-2 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
						>
							{#if copiedSubject}
								<Check class="h-3 w-3 text-emerald-400" />
								<span class="text-emerald-400">Subject Copied</span>
							{:else}
								<Copy class="h-3 w-3" />
								<span>Copy Subject</span>
							{/if}
						</button>
					</div>
				{/if}

				<!-- Pitch Content Box (with dedicated Copy header directly above the email body) -->
				<div class="relative min-h-[210px] rounded-[12px] bg-surface-container-high overflow-hidden">
					{#if isAuthenticated && pitchContent && !isGeneratingPitch}
						<div class="flex items-center justify-between gap-2 px-3 py-2 border-b border-outline-variant/40 bg-surface-container">
							<div class="flex items-center gap-2 min-w-0">
								<span class="text-[11px] font-semibold text-on-surface">
									{activePitchTab === 'email'
										? 'Email Body'
										: activePitchTab === 'cover-letter-fr'
										? 'Lettre de Motivation'
										: activePitchTab === 'cover-letter-en'
										? 'Cover Letter'
										: 'LinkedIn Message'}
								</span>
								{#if activePitchTab === 'email'}
									<span
										class={`text-[11px] px-1.5 py-0.5 rounded-full ${
											liveEmailWordCount >= 75 && liveEmailWordCount <= 170
												? 'bg-emerald-500/12 text-emerald-300'
												: 'bg-amber-500/12 text-amber-300'
										}`}
									>
										{liveEmailWordCount} words · ~{liveEmailReadSec}s read
									</span>
								{/if}
							</div>
							<button
								type="button"
								onclick={copyPitch}
								class="h-7 px-3 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-on-surface text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
							>
								{#if isCopied}
									<Check class="h-3 w-3 text-emerald-400" />
									<span class="text-emerald-400">Copied</span>
								{:else}
									<Copy class="h-3 w-3" />
									<span>{activePitchTab === 'email' ? 'Copy Body' : activePitchTab === 'linkedin' ? 'Copy DM' : 'Copy Letter'}</span>
								{/if}
							</button>
						</div>
					{/if}
					<div class="p-2">
					{#if !isAuthenticated}
						<div class="flex flex-col items-center justify-center py-8 px-4 text-center space-y-3">
							<div class="h-9 w-9 rounded-[16px] bg-brand-500/10 border border-brand-500/25 flex items-center justify-center text-brand-400">
								<Lock class="h-4 w-4" />
							</div>
							<div class="space-y-1 max-w-sm">
								<p class="text-sm font-medium text-on-surface">Unlock Pro Cold Email & AI Pitch Suite</p>
								<p class="text-[11px] text-text-3 leading-relaxed">
									Sign in or create a free account to generate executive Cold Emails (with fast-ramp gap bridging), LinkedIn DMs, and Cover Letters backed by your CV.
								</p>
							</div>
							<div class="flex items-center gap-2 pt-1">
								<button
									type="button"
									onclick={() => onRequireAuth?.('Sign in to generate Pro Cold Emails, Cover Letters & LinkedIn DMs.', 'login')}
									class="h-8 px-3.5 rounded-full border border-border bg-surface-1 hover:bg-surface-2 text-text-1 text-xs font-medium transition-colors cursor-pointer"
								>
									Sign In
								</button>
								<button
									type="button"
									onclick={() => onRequireAuth?.('Create a free account to unlock the AI Pitch Suite & CV Studio.', 'register')}
									class="h-8 px-3.5 rounded-full bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium transition-colors cursor-pointer"
								>
									Sign Up Free
								</button>
							</div>
						</div>
					{:else if isGeneratingPitch}
						<div class="flex items-center justify-center py-14 gap-2 text-text-3 text-xs">
							<Sparkles class="h-4 w-4 animate-spin text-brand-400" />
							<span>Crafting executive outreach & bridging missing skills...</span>
						</div>
					{:else if pitchContent}
						<textarea
							bind:value={pitchContent}
							oninput={() => { userEditedPitch = true; }}
							rows="11"
							class="w-full min-h-[210px] bg-transparent p-1.5 text-xs text-text-1 font-sans leading-relaxed focus:outline-none resize-y"
						></textarea>
					{:else}
						<div class="py-12 text-center text-text-3 text-xs">No pitch generated.</div>
					{/if}
					</div>
				</div>
			</div>

			<!-- Full Scraped Job Description -->
			<div class="space-y-2">
				<div class="flex items-center justify-between gap-2">
					<h4 class="text-xs font-semibold text-text-2">
						Full Job Description
					</h4>
					{#if effectiveDescription.length > 750}
						<button
							type="button"
							onclick={() => (showFullDesc = !showFullDesc)}
							class="text-[11px] text-brand-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
						>
							{#if showFullDesc}
								<span>Show less</span>
								<ChevronUp class="h-3 w-3" />
							{:else}
								<span>Expand full posting ({effectiveDescription.length} chars)</span>
								<ChevronDown class="h-3 w-3" />
							{/if}
						</button>
					{/if}
				</div>
				<div class="rounded-[16px] bg-surface-container p-5 text-sm text-on-surface leading-relaxed whitespace-pre-wrap select-text">
					{#if effectiveDescription}
						{showFullDesc || effectiveDescription.length <= 750
							? effectiveDescription
							: effectiveDescription.slice(0, 750) + '…'}
					{:else}
						No detailed description provided by provider. Click "Apply on Portal" to view the original listing.
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}
