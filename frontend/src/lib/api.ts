import type { Job, Application, UserProfile, StructuredCv, ApplicationStage } from '#lib/types.js';

const TOKEN_KEY = 'jobradar_token';

export interface AuthUser {
	id: string;
	email: string;
	fullName: string;
	role?: 'admin' | 'user';
}

export interface ApiKeyProviderEntry {
	configured: boolean;
	masked: string;
	model?: string;
	baseUrl?: string;
}

export interface ApiKeyStatus {
	role: 'admin' | 'user';
	usesServerKeys: boolean;
	requiresPersonalKey: boolean;
	hasActiveAiProvider: boolean;
	activeProviders: string[];
	userProviders: string[];
	serverProviders: string[];
	providers: {
		gemini: ApiKeyProviderEntry;
		groq: ApiKeyProviderEntry;
		openai: ApiKeyProviderEntry;
		custom: ApiKeyProviderEntry;
	};
	updatedAt: string | null;
}

export interface ActiveSession {
	id: string;
	userAgent: string;
	createdAt: string;
	expiresAt: string;
	isCurrent: boolean;
}

export interface MeResponse {
	user: AuthUser;
	profile: any;
	activeSessionsCount: number;
	sessions: ActiveSession[];
	apiKeyStatus?: ApiKeyStatus;
}

export class ApiAuthError extends Error {
	status = 401;
	code: string;
	constructor(message = 'Authentication required', code = 'AUTH_REQUIRED') {
		super(message);
		this.name = 'ApiAuthError';
		this.code = code;
	}
}

export function getAuthToken(): string | null {
	if (typeof window === 'undefined') return null;
	return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string): void {
	if (typeof window !== 'undefined') {
		localStorage.setItem(TOKEN_KEY, token);
	}
}

export function clearAuthToken(): void {
	if (typeof window !== 'undefined') {
		localStorage.removeItem(TOKEN_KEY);
	}
}

function getHeaders(isJson = true): HeadersInit {
	const headers: Record<string, string> = {};
	if (isJson) headers['Content-Type'] = 'application/json';
	const token = getAuthToken();
	if (token) headers['Authorization'] = `Bearer ${token}`;
	return headers;
}

async function handleApiError(res: Response, fallbackMessage: string): Promise<never> {
	const data = await res.json().catch(() => ({}));
	const message = data.error || fallbackMessage;
	if (res.status === 401) {
		clearAuthToken();
		throw new ApiAuthError(message, data.code || 'AUTH_REQUIRED');
	}
	throw new Error(message);
}

export interface JobFilterParams {
	q?: string;
	domain?: string;
	contract?: string;
	maxAgeDays?: string;
	postedAfter?: string;
	postedBefore?: string;
	limit?: number;
	offset?: number;
	moroccoOnly?: boolean;
	forceRefresh?: boolean;
}

export async function fetchJobs(filters: JobFilterParams = {}): Promise<{ jobs: Job[]; total: number }> {
	const params = new URLSearchParams();
	if (filters.q) params.append('q', filters.q);
	if (filters.domain && filters.domain !== 'all') params.append('domain', filters.domain);
	if (filters.contract && filters.contract !== 'all') params.append('contract', filters.contract);
	if (filters.maxAgeDays && filters.maxAgeDays !== 'all') params.append('maxAgeDays', filters.maxAgeDays);
	if (filters.postedAfter) params.append('postedAfter', filters.postedAfter);
	if (filters.postedBefore) params.append('postedBefore', filters.postedBefore);
	if (filters.limit) params.append('limit', String(filters.limit));
	if (filters.offset) params.append('offset', String(filters.offset));
	if (filters.moroccoOnly) params.append('location', 'Morocco');
	if (filters.forceRefresh) params.append('refresh', 'true');

	const res = await fetch(`/api/jobs?${params.toString()}`, {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch jobs');
	const data = await res.json();
	const rawJobs: Job[] = data.jobs || [];
	const seenIds = new Set<string>();
	const jobs: Job[] = rawJobs.map((j, idx) => {
		let uniqueId = j.id || `job-${idx}`;
		if (seenIds.has(uniqueId)) {
			uniqueId = `${uniqueId}-${idx}`;
		}
		seenIds.add(uniqueId);
		return {
			...j,
			id: uniqueId,
			contract: j.contract || (j as any).contract_type || '',
			domain: j.domain || (j as any).category || ''
		};
	});
	const total = data.stats?.total ?? data.total ?? jobs.length;
	return { jobs, total };
}

export async function triggerRadarSweep(force = true, location = 'Morocco'): Promise<{ count: number }> {
	const res = await fetch('/api/jobs/refresh', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ force, location })
	});
	if (!res.ok) await handleApiError(res, 'Failed to trigger radar sweep');
	return await res.json();
}

export interface CompanyEmailHit {
	email: string;
	source: 'job_posting' | 'company_website' | 'mx_pattern';
	confidence: 'verified' | 'pattern_mx_verified';
	category: 'hiring' | 'general';
	sourceUrl?: string;
	note?: string;
}

export interface JobResearchResponse {
	success: boolean;
	jobId: string;
	fromCache?: boolean;
	scrapedFullPage: boolean;
	fullDescription: string;
	salary?: string;
	employmentType?: string;
	techStack: {
		mustHave: string[];
		niceToHave: string[];
		byCategory?: Record<string, string[]>;
		allDetected: string[];
	};
	responsibilities: string[];
	requirements: string[];
	applicationTip: string;
	analysisEngine: string;
	company: {
		name: string;
		isConfidential: boolean;
		domain: string;
		website: string;
		careersUrl: string;
		contactUrl: string;
		linkedinUrl: string;
		linkedinPeopleSearchUrl: string;
		summary: string;
		mxVerified: boolean;
		mailProvider: string;
	};
	emails: {
		verified: CompanyEmailHit[];
		suggestedPatterns: CompanyEmailHit[];
		bestEmail: string;
		bestEmailConfidence: string;
	};
	matchAnalysis?: {
		matchScore: number;
		matchedSkills: string[];
		missingSkills: string[];
	};
	researchedAt: string;
}

export interface RemoteMoroccoStats {
	total: number;
	itEntryCount: number;
	noExpCount: number;
	worldwideCount: number;
	emeaCount: number;
	bilingualCount: number;
	byCategory: {
		itEntry: number;
		support: number;
		aiData: number;
		vaAdmin: number;
		contentSales: number;
	};
}

export async function fetchRemoteMoroccoJobs(params: {
	track?: string;
	q?: string;
	freshOnly?: boolean;
	limit?: number;
	forceRefresh?: boolean;
} = {}): Promise<{ jobs: Job[]; stats: RemoteMoroccoStats; fromCache?: boolean }> {
	const qs = new URLSearchParams();
	if (params.track && params.track !== 'all') qs.append('track', params.track);
	if (params.q) qs.append('q', params.q);
	if (params.freshOnly) qs.append('freshOnly', 'true');
	if (params.limit) qs.append('limit', String(params.limit));
	if (params.forceRefresh) qs.append('refresh', 'true');

	const res = await fetch(`/api/jobs/remote-morocco?${qs.toString()}`, {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch Remote Morocco jobs');
	const data = await res.json();
	const rawJobs: Job[] = data.jobs || [];
	const seenIds = new Set<string>();
	const jobs: Job[] = rawJobs.map((j, idx) => {
		let uniqueId = j.id || `remote-ma-${idx}`;
		if (seenIds.has(uniqueId)) uniqueId = `${uniqueId}-${idx}`;
		seenIds.add(uniqueId);
		return { ...j, id: uniqueId };
	});
	return {
		jobs,
		stats: data.stats || {
			total: jobs.length,
			itEntryCount: 0,
			noExpCount: 0,
			worldwideCount: 0,
			emeaCount: 0,
			bilingualCount: 0,
			byCategory: { itEntry: 0, support: 0, aiData: 0, vaAdmin: 0, contentSales: 0 }
		},
		fromCache: data.fromCache
	};
}

export interface VibeCodersStats {
	total: number;
	jobsCount: number;
	gigsCount: number;
	moroccoOkCount: number;
	byTrack: {
		aiCoding: number;
		aiAgents: number;
		automation: number;
		nocodeMvp: number;
	};
	topTools: Array<{ name: string; count: number }>;
}

export async function fetchVibeCoderJobs(params: {
	track?: string;
	workType?: string;
	moroccoOnly?: boolean;
	q?: string;
	tool?: string;
	freshOnly?: boolean;
	limit?: number;
	forceRefresh?: boolean;
} = {}): Promise<{ jobs: Job[]; stats: VibeCodersStats; fromCache?: boolean }> {
	const qs = new URLSearchParams();
	if (params.track && params.track !== 'all') qs.append('track', params.track);
	if (params.workType && params.workType !== 'all') qs.append('workType', params.workType);
	if (params.moroccoOnly) qs.append('moroccoOnly', 'true');
	if (params.q) qs.append('q', params.q);
	if (params.tool) qs.append('tool', params.tool);
	if (params.freshOnly) qs.append('freshOnly', 'true');
	if (params.limit) qs.append('limit', String(params.limit));
	if (params.forceRefresh) qs.append('refresh', 'true');

	const res = await fetch(`/api/jobs/vibe-coders?${qs.toString()}`, {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch Vibe Coders opportunities');
	const data = await res.json();
	const rawJobs: Job[] = data.jobs || [];
	const seenIds = new Set<string>();
	const jobs: Job[] = rawJobs.map((j, idx) => {
		let uniqueId = j.id || `vibe-${idx}`;
		if (seenIds.has(uniqueId)) uniqueId = `${uniqueId}-${idx}`;
		seenIds.add(uniqueId);
		return { ...j, id: uniqueId };
	});
	return {
		jobs,
		stats: data.stats || {
			total: jobs.length,
			jobsCount: 0,
			gigsCount: 0,
			moroccoOkCount: 0,
			byTrack: { aiCoding: 0, aiAgents: 0, automation: 0, nocodeMvp: 0 },
			topTools: []
		},
		fromCache: data.fromCache
	};
}

export async function researchJob(job: Job, forceRefresh = false): Promise<JobResearchResponse> {
	const res = await fetch('/api/jobs/research', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({
			jobId: job.id,
			title: job.title,
			company: job.company,
			location: job.location,
			url: job.url,
			description: job.description || '',
			source: job.source || '',
			contract: job.contract || job.contractType || '',
			experienceLevel: job.experienceLevel || '',
			tags: job.tags || [],
			forceRefresh
		})
	});
	if (!res.ok) await handleApiError(res, 'Failed to research job & company');
	return res.json();
}

// Applications / Kanban (Protected)
export async function fetchApplications(): Promise<Application[]> {
	const res = await fetch('/api/applications', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch applications');
	const data = await res.json();
	return data.applications || [];
}

export async function createApplication(payload: {
	jobId?: string;
	company: string;
	role: string;
	location?: string;
	url?: string;
	stage?: ApplicationStage;
}): Promise<Application> {
	const body = {
		...payload,
		title: payload.role,
		job_title: payload.role,
		status: payload.stage
	};
	const res = await fetch('/api/applications', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(body)
	});
	if (!res.ok) await handleApiError(res, 'Failed to create application');
	const data = await res.json();
	return data.application;
}

export async function updateApplicationStage(id: string, stage: ApplicationStage): Promise<void> {
	const res = await fetch(`/api/applications/${id}/stage`, {
		method: 'PUT',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ stage })
	});
	if (!res.ok) await handleApiError(res, 'Failed to update stage');
}

export async function deleteApplication(id: string): Promise<void> {
	const res = await fetch(`/api/applications/${id}`, {
		method: 'DELETE',
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to delete application');
}

// Profile & CV (Protected)
export async function fetchProfile(): Promise<UserProfile> {
	const res = await fetch('/api/profile', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch profile');
	const data = await res.json();
	return data.profile || {};
}

export async function uploadCvFile(file: File): Promise<{
	success: boolean;
	structuredCv?: StructuredCv;
	skills?: string[];
	title?: string;
	targetTitle?: string;
	hasSavedCvPdf?: boolean;
	savedCvFilename?: string | null;
	profile?: UserProfile | null;
	message?: string;
}> {
	const formData = new FormData();
	formData.append('cv', file);

	const res = await fetch('/api/profile/upload-cv', {
		method: 'POST',
		headers: getHeaders(false),
		credentials: 'include',
		body: formData
	});
	if (!res.ok) await handleApiError(res, 'Failed to parse CV');
	return await res.json();
}

export async function saveStructuredCv(cv: StructuredCv): Promise<void> {
	const res = await fetch('/api/profile/structured-cv', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ structuredCv: cv })
	});
	if (!res.ok) await handleApiError(res, 'Failed to save structured CV');
}

// AI Pitch Suite & Tailored CV Studio (Protected)
export type PitchTone = 'natural' | 'direct' | 'formal';

export interface ColdEmailMeta {
	subject: string;
	wordCount: number;
	estimatedReadSec: number;
	bridgedSkills: string[];
}

export interface PitchKitResponse {
	coverLetter: string;
	linkedinNote: string;
	coldEmail: string;
	cvTips?: string[];
	provider?: string;
	model?: string;
	tone?: PitchTone;
	addressGaps?: boolean;
	bridgedSkills?: string[];
	anchorSkills?: string[];
	matchedSkills?: string[];
	missingSkills?: string[];
	coldEmailMeta?: ColdEmailMeta;
}

export interface PitchKitOptions {
	customNotes?: string;
	addressGaps?: boolean;
	companySummary?: string;
	mustHaveSkills?: string[];
	applicationTip?: string;
}

export async function generatePitchKit(
	jobId: string,
	language: 'fr' | 'en' = 'en',
	tone: PitchTone = 'natural',
	job?: Partial<Job>,
	options: PitchKitOptions = {}
): Promise<PitchKitResponse> {
	const res = await fetch('/api/ai/pitch', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({
			jobId,
			language,
			tone,
			addressGaps: options.addressGaps ?? true,
			...(options.customNotes ? { customNotes: options.customNotes } : {}),
			...(job ? {
				job: {
					title: job.title,
					company: job.company,
					location: job.location,
					experienceLevel: job.experienceLevel,
					description: job.description,
					tags: job.tags,
					...(options.companySummary ? { companySummary: options.companySummary } : {}),
					...(options.mustHaveSkills?.length ? { mustHaveSkills: options.mustHaveSkills } : {}),
					...(options.applicationTip ? { applicationTip: options.applicationTip } : {})
				}
			} : {})
		})
	});
	if (!res.ok) await handleApiError(res, 'Failed to generate pitch');
	return res.json();
}

export async function generatePitch(
	jobId: string,
	format: 'cover-letter' | 'linkedin' | 'email' | 'cv',
	language: 'fr' | 'en' = 'en',
	tone: PitchTone = 'natural'
): Promise<string> {
	const res = await fetch('/api/ai/pitch', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ jobId, format, language, tone })
	});
	if (!res.ok) await handleApiError(res, 'Failed to generate pitch');
	const data = await res.json();
	return data.pitch || data.coverLetter || data.linkedinNote || data.coldEmail || '';
}

export interface CvDesignSettings {
	themeColor?: string;
	fontSizePt?: number;
	lineHeight?: number;
	sectionGapPt?: number;
	padVmm?: number;
	fontPreset?: 'template' | 'sans' | 'serif';
	sectionOrder?: string[];
}

export interface CustomCvProject {
	name: string;
	technologies: string[];
	bullets: string[];
	buildTip?: string;
}

export async function generateTailoredCv(payload: {
	jobId: string;
	job?: {
		title?: string;
		company?: string;
		location?: string;
		experienceLevel?: string;
		description?: string;
		tags?: string[];
	};
	templateId?: string;
	language?: 'fr' | 'en';
	sectionToggles?: Record<string, boolean>;
	designSettings?: CvDesignSettings;
	boostKeywords?: string[];
	boostMode?: 'skills_and_projects' | 'skills_only';
	customProjects?: CustomCvProject[];
	autoFitOpportunity?: boolean;
	replaceLeastRelevantProject?: boolean;
	customNotes?: string;
	regenerate?: boolean;
}): Promise<{ cv: any; html?: string; markdown?: string; warnings: string[]; ats?: any; tailoringMetadata?: any }> {
	const res = await fetch('/api/ai/tailored-cv', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to generate tailored CV');
	const data = await res.json();
	return {
		cv: data.cv || data.tailoredResumeJson,
		html: data.html || data.renderedHtml,
		markdown: data.markdown,
		warnings: data.warnings || [],
		ats: data.atsAnalysis,
		tailoringMetadata: data.tailoringMetadata
	};
}

export async function polishCvSnippet(payload: {
	text: string;
	mode?: 'impact' | 'concise' | 'executive' | 'translate';
	language?: 'fr' | 'en';
	jobTitle?: string;
	company?: string;
}): Promise<{ success: boolean; polishedText: string; provider?: string }> {
	const res = await fetch('/api/ai/polish', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to polish snippet');
	return res.json();
}

export async function suggestFittingProject(payload: {
	jobId?: string;
	job?: {
		title?: string;
		company?: string;
		location?: string;
		description?: string;
		tags?: string[];
	};
	missingKeywords?: string[];
	language?: 'fr' | 'en';
}): Promise<{ success: boolean; project: CustomCvProject; provider?: string }> {
	const res = await fetch('/api/ai/suggest-project', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to suggest fitting project');
	return res.json();
}

// Auth & Session Management
export async function loginUser(email: string, password: string) {
	const res = await fetch('/api/auth/login', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'include',
		body: JSON.stringify({ email, password })
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Invalid credentials');
	if (data.token) setAuthToken(data.token);
	return data;
}

export async function registerUser(email: string, password: string, fullName?: string) {
	const res = await fetch('/api/auth/signup', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'include',
		body: JSON.stringify({ email, password, fullName })
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Registration failed');
	if (data.token) setAuthToken(data.token);
	return data;
}

export async function demoLogin() {
	const res = await fetch('/api/auth/demo', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'include'
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Demo login failed');
	if (data.token) setAuthToken(data.token);
	return data;
}

export async function getMeDetails(): Promise<MeResponse | null> {
	const res = await fetch('/api/auth/me', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) {
		if (res.status === 401) clearAuthToken();
		return null;
	}
	const data = await res.json();
	if (!data.user) return null;
	return {
		user: data.user,
		profile: data.profile || null,
		activeSessionsCount: data.activeSessionsCount ?? 1,
		sessions: data.sessions || [],
		apiKeyStatus: data.apiKeyStatus
	};
}

export async function getMe(): Promise<AuthUser | null> {
	const details = await getMeDetails();
	return details ? details.user : null;
}

export async function logoutUser(): Promise<void> {
	try {
		await fetch('/api/auth/logout', {
			method: 'POST',
			headers: getHeaders(true),
			credentials: 'include'
		});
	} finally {
		clearAuthToken();
	}
}

export async function logoutAllSessions(): Promise<{ revokedCount: number }> {
	try {
		const res = await fetch('/api/auth/logout-all', {
			method: 'POST',
			headers: getHeaders(true),
			credentials: 'include'
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(data.error || 'Failed to revoke sessions');
		return { revokedCount: data.revokedCount ?? 0 };
	} finally {
		clearAuthToken();
	}
}

export async function changePassword(
	currentPassword: string,
	newPassword: string
): Promise<{ success: boolean; revokedOtherSessions: number; message: string }> {
	const res = await fetch('/api/auth/change-password', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ currentPassword, newPassword })
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Failed to update password');
	return data;
}

// =========================================================================
// Freelance Intelligence & Copilot Hub APIs
// =========================================================================

export type FreelancePlatform = 'upwork' | 'fiverr' | 'freelancer' | 'codeur' | 'malt' | 'comeup' | 'github_bounty' | 'hn_freelance' | 'remote_contract';

export interface SuggestedBid {
	amount: number;
	currency: string;
	sign: string;
	usdApprox: number;
	deliveryDays: number;
	milestonePct: number;
	label: string;
}

export interface PlatformLauncher {
	platform: FreelancePlatform;
	name: string;
	linked: boolean;
	stage: 'new' | 'growing' | 'established';
	url: string;
	filterSummary: string;
	badge: string;
}

export interface FreelanceProject {
	id: string;
	externalProjectId: number | null;
	platform: FreelancePlatform;
	platformLabel: string;
	title: string;
	description: string;
	type: 'fixed' | 'hourly';
	currencyCode: string;
	currencySign: string;
	exchangeRate: number;
	budgetMin: number;
	budgetMax: number;
	budgetUsdMin: number;
	budgetUsdMax: number;
	budgetLabel: string;
	bidCount: number | null;
	bidAvg: number;
	bidAvgUsd: number;
	submittedAt: string;
	ageMinutes: number;
	ageLabel: string;
	skills: string[];
	url: string;
	dealScore: number;
	verdict: 'SNIPE' | 'CONSIDER' | 'SKIP';
	matchScore: number;
	matchedSkills: string[];
	missingSkills: string[];
	greenFlags: string[];
	redFlags: string[];
	connectsAdvice: string;
	suggestedBid: SuggestedBid;
	suggestedBidLabel: string;
	recommendedMilestones: Array<{ step: number; title: string; pct: number }>;
	winChancePct?: number;
	winTier?: 'HIGH' | 'MEDIUM' | 'LOW';
	accountStageUsed?: 'new' | 'growing' | 'established';
	isLinkedPlatform?: boolean;
	whyYouCanWin?: string[];
	whyRisky?: string[];
	bestMove?: string;
}

export interface FreelanceAccount {
	id: string;
	platform: FreelancePlatform;
	profileUrl: string;
	username: string;
	headline: string;
	hourlyRate: number | null;
	currency: string;
	status: string;
	apiEnvironment: 'production' | 'sandbox';
	externalUserId: string;
	hasToken: boolean;
	tokenPreview: string;
	meta: Record<string, any>;
	updatedAt: string;
}

export interface BriefAnalysisResponse {
	success: boolean;
	provider?: string;
	model?: string;
	platform: FreelancePlatform;
	language: 'fr' | 'en';
	dealScore: number;
	verdict: 'SNIPE' | 'CONSIDER' | 'SKIP';
	matchScore: number;
	matchedSkills: string[];
	missingSkills: string[];
	greenFlags: string[];
	redFlags: string[];
	connectsAdvice: string;
	suggestedBid: SuggestedBid;
	recommendedMilestones: Array<{ step: number; title: string; pct: number }>;
	proposal: string;
	hookPreview: string;
	diagnosticQuestion: string;
	loomScript: string;
	pricingTip: string;
	winChancePct?: number;
	winTier?: 'HIGH' | 'MEDIUM' | 'LOW';
	whyYouCanWin?: string[];
	whyRisky?: string[];
	bestMove?: string;
}

export interface FreelanceProposalRecord {
	id: string;
	platform: FreelancePlatform;
	externalProjectId?: string;
	externalBidId?: string;
	title: string;
	clientName: string;
	url: string;
	budgetLabel: string;
	bidAmount: number | null;
	currency: string;
	deliveryDays: number | null;
	milestonePct: number;
	proposalText: string;
	dealScore: number;
	verdict: string;
	status: 'Draft' | 'Submitted' | 'Interview' | 'Won' | 'Lost';
	submittedVia: 'freelancer-api' | 'copilot-manual';
	followUpAt?: string;
	createdAt: string;
	updatedAt: string;
}

export interface FreelanceAlertSettings {
	enabled: boolean;
	hasTelegramToken: boolean;
	telegramTokenPreview: string;
	telegramChatId: string;
	hasDiscordWebhook: boolean;
	discordWebhookPreview: string;
	keywords: string[];
	minMatchScore: number;
	maxBidCount: number;
	maxAgeMinutes: number;
	minBudgetUsd: number;
	pollIntervalMinutes: number;
	lastCheckedAt: string | null;
}

export interface FreelancePlaybook {
	generatedAt: string;
	candidateName: string;
	readinessScore: number;
	auditChecks: Array<{ id: string; label: string; done: boolean; tip: string }>;
	upwork: {
		title: string;
		aboveTheFold: string;
		fullBio: string;
		rateLadder: { starter: string; growth: string; target: string };
		connects5Signals: string[];
	};
	fiverr: {
		gigs: Array<{
			id: string;
			niche: string;
			title: string;
			category: string;
			searchTags: string[];
			thumbnailHeadline: string;
			packages: Array<{ tier: string; name: string; priceUsd: number; days: number; includes: string }>;
			description: string;
			faqs: Array<{ q: string; a: string }>;
		}>;
		algorithmRules: string[];
	};
	freelancer: {
		headline: string;
		winningFormula: string[];
	};
	malt: {
		title: string;
		tjmRangeEur: string;
		bio: string;
		winningMoves: string[];
	};
}

export async function fetchFreelanceRadar(params: {
	q?: string;
	platform?: string;
	highChance?: boolean;
	onlyLinked?: boolean;
	maxBids?: number | '';
	maxAgeMin?: number | '';
	minBudgetUsd?: number | '';
	limit?: number;
	refresh?: boolean;
} = {}): Promise<{
	totalFetched: number;
	totalMatched: number;
	highChanceCount: number;
	byPlatform: Record<string, number>;
	launchers: PlatformLauncher[];
	projects: FreelanceProject[];
}> {
	const qs = new URLSearchParams();
	if (params.q) qs.append('q', params.q);
	if (params.platform && params.platform !== 'all') qs.append('platform', params.platform);
	if (params.highChance) qs.append('highChance', 'true');
	if (params.onlyLinked) qs.append('onlyLinked', 'true');
	if (params.maxBids !== undefined && params.maxBids !== '') qs.append('maxBids', String(params.maxBids));
	if (params.maxAgeMin !== undefined && params.maxAgeMin !== '') qs.append('maxAgeMin', String(params.maxAgeMin));
	if (params.minBudgetUsd !== undefined && params.minBudgetUsd !== '') qs.append('minBudgetUsd', String(params.minBudgetUsd));
	if (params.limit) qs.append('limit', String(params.limit));
	if (params.refresh) qs.append('refresh', 'true');
	const res = await fetch(`/api/freelance/radar?${qs.toString()}`, {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch Multi-Platform Freelance Radar');
	const data = await res.json();
	const seen = new Set<string>();
	const projects: FreelanceProject[] = (data.projects || []).map((p: FreelanceProject, idx: number) => {
		let uid = p.id || `fl_${idx}`;
		if (seen.has(uid)) uid = `${uid}_${idx}`;
		seen.add(uid);
		return { ...p, id: uid };
	});
	return { ...data, projects };
}

export async function fetchFreelanceAccounts(): Promise<FreelanceAccount[]> {
	const res = await fetch('/api/freelance/accounts', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load freelance accounts');
	const data = await res.json();
	return data.accounts || [];
}

export async function saveFreelanceAccount(payload: {
	platform: FreelancePlatform;
	profileUrl?: string;
	username?: string;
	headline?: string;
	hourlyRate?: number | string | null;
	currency?: string;
	oauthToken?: string;
	apiEnvironment?: 'production' | 'sandbox';
	meta?: Record<string, any>;
}): Promise<{ success: boolean; account: FreelanceAccount; verification?: any }> {
	const res = await fetch('/api/freelance/accounts', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to connect freelance account');
	return res.json();
}

export async function deleteFreelanceAccount(platform: FreelancePlatform): Promise<void> {
	const res = await fetch(`/api/freelance/accounts/${platform}`, {
		method: 'DELETE',
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to disconnect account');
}

export async function analyzeFreelanceBrief(payload: {
	platform: FreelancePlatform;
	title: string;
	description: string;
	budgetLabel?: string;
	budgetMin?: number;
	budgetMax?: number;
	currencyCode?: string;
	currencySign?: string;
	exchangeRate?: number;
	type?: 'fixed' | 'hourly';
	bidCount?: number | null;
	ageMinutes?: number | null;
	paymentVerified?: boolean;
	clientHireRate?: number;
	skills?: string[];
	language?: string;
	customNotes?: string;
}): Promise<BriefAnalysisResponse> {
	const res = await fetch('/api/freelance/analyze-brief', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to analyze freelance brief');
	return res.json();
}

export async function submitFreelancerBid(payload: {
	projectId: number | string;
	title?: string;
	url?: string;
	budgetLabel?: string;
	currency?: string;
	amount: number;
	period: number;
	milestonePercentage?: number;
	description: string;
	dealScore?: number;
	verdict?: string;
}): Promise<{ success: boolean; bid: any; proposalId: string }> {
	const res = await fetch('/api/freelance/freelancer/bid', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to submit official Freelancer.com bid');
	return res.json();
}

export async function fetchFreelanceProposals(): Promise<{
	stats: { total: number; submitted: number; interviews: number; won: number; replyRate: number; winRate: number; avgDealScore: number };
	proposals: FreelanceProposalRecord[];
}> {
	const res = await fetch('/api/freelance/proposals', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to fetch freelance proposals');
	return res.json();
}

export async function saveFreelanceProposal(payload: {
	platform: FreelancePlatform;
	externalProjectId?: string;
	title: string;
	url?: string;
	budgetLabel?: string;
	bidAmount?: number | null;
	currency?: string;
	deliveryDays?: number | null;
	milestonePct?: number;
	proposalText: string;
	dealScore?: number;
	verdict?: string;
	status?: 'Draft' | 'Submitted' | 'Interview' | 'Won' | 'Lost';
}): Promise<{ success: boolean; id: string }> {
	const res = await fetch('/api/freelance/proposals', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to save proposal to CRM');
	return res.json();
}

export async function updateFreelanceProposalStatus(
	id: string,
	status: 'Draft' | 'Submitted' | 'Interview' | 'Won' | 'Lost'
): Promise<void> {
	const res = await fetch(`/api/freelance/proposals/${id}`, {
		method: 'PATCH',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ status })
	});
	if (!res.ok) await handleApiError(res, 'Failed to update proposal status');
}

export async function deleteFreelanceProposal(id: string): Promise<void> {
	const res = await fetch(`/api/freelance/proposals/${id}`, {
		method: 'DELETE',
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to delete proposal');
}

export async function fetchFreelancePlaybook(): Promise<FreelancePlaybook> {
	const res = await fetch('/api/freelance/playbook', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load Freelance Playbook');
	const data = await res.json();
	return data.playbook;
}

export async function fetchFreelanceAlerts(): Promise<{
	settings: FreelanceAlertSettings;
	history: Array<{ project_key: string; platform: string; title: string; url: string; sent_at: string }>;
}> {
	const res = await fetch('/api/freelance/alerts', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load alert settings');
	return res.json();
}

export async function saveFreelanceAlerts(payload: {
	enabled: boolean;
	telegramBotToken?: string;
	telegramChatId?: string;
	discordWebhookUrl?: string;
	clearTelegram?: boolean;
	clearDiscord?: boolean;
	keywords?: string[];
	minMatchScore?: number;
	maxBidCount?: number;
	maxAgeMinutes?: number;
	minBudgetUsd?: number;
}): Promise<{ success: boolean }> {
	const res = await fetch('/api/freelance/alerts', {
		method: 'PUT',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to save alert settings');
	return res.json();
}

export async function testFreelanceAlert(payload: {
	telegramBotToken?: string;
	telegramChatId?: string;
	discordWebhookUrl?: string;
} = {}): Promise<{ success: boolean; delivery: any; error?: string }> {
	const res = await fetch('/api/freelance/alerts/test', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Failed to send test alert');
	return data;
}

export async function scanFreelanceAlertsNow(dryRun = false): Promise<{
	success: boolean;
	scanned: number;
	matched: number;
	sent: number;
	hasChannel: boolean;
	matches: FreelanceProject[];
}> {
	const res = await fetch('/api/freelance/alerts/scan-now', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ dryRun })
	});
	if (!res.ok) await handleApiError(res, 'Failed to run instant Sniper Scan');
	return res.json();
}

export interface ProfileAuditResult {
	success: boolean;
	provider?: string;
	platform: FreelancePlatform;
	profileScore: number;
	strengths: string[];
	conversionKillers: string[];
	quickWins: string[];
	upgradedHeadline: string;
	upgradedBioHook: string;
}

export async function auditFreelanceProfile(payload: {
	platform: FreelancePlatform;
	currentHeadline?: string;
	currentBio?: string;
	hourlyRate?: number | string | null;
	accountStage?: 'new' | 'growing' | 'established';
}): Promise<ProfileAuditResult> {
	const res = await fetch('/api/freelance/accounts/audit', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to audit freelance profile');
	return res.json();
}

export async function requestProposalFollowUp(proposalId: string): Promise<{
	success: boolean;
	followUpMessage: string;
	language: 'fr' | 'en';
	nextFollowUpAt: string;
}> {
	const res = await fetch(`/api/freelance/proposals/${proposalId}/follow-up`, {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to generate follow-up message');
	return res.json();
}

export async function fetchFreelanceDailyPlan(): Promise<{
	linkedCount: number;
	activeProposalsCount: number;
	dueFollowUps: Array<{ id: string; platform: string; title: string; url: string; status: string; submittedAt: string }>;
	dailyActions: Array<{ id: string; priority: string; title: string; detail: string }>;
}> {
	const res = await fetch('/api/freelance/daily-plan', {
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load daily action plan');
	return res.json();
}

export async function ingestFreelanceLead(payload: {
	platform: FreelancePlatform;
	title: string;
	description?: string;
	url?: string;
	budgetLabel?: string;
	budgetUsdMin?: number;
	budgetUsdMax?: number;
	bidCount?: number | null;
	paymentVerified?: boolean;
	skills?: string[];
}): Promise<{ success: boolean; id: string }> {
	const res = await fetch('/api/freelance/ingest', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to add opportunity to radar');
	return res.json();
}

// ==========================================
// Per-User BYOK API Keys Endpoints
// ==========================================

export async function getMyApiKeys(): Promise<ApiKeyStatus> {
	const res = await fetch('/api/auth/api-keys', {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load API key settings');
	return res.json();
}

export async function saveMyApiKeys(payload: {
	geminiApiKey?: string;
	geminiModel?: string;
	groqApiKey?: string;
	groqModel?: string;
	openaiApiKey?: string;
	openaiModel?: string;
	customApiKey?: string;
	customBaseUrl?: string;
	customModel?: string;
}): Promise<ApiKeyStatus & { message?: string }> {
	const res = await fetch('/api/auth/api-keys', {
		method: 'PUT',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to save API keys');
	return res.json();
}

export async function deleteMyApiKey(provider: 'gemini' | 'groq' | 'openai' | 'custom'): Promise<ApiKeyStatus & { message?: string }> {
	const res = await fetch(`/api/auth/api-keys/${provider}`, {
		method: 'DELETE',
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, `Failed to remove ${provider} API key`);
	return res.json();
}

// ==========================================
// Admin Dashboard Endpoints (Admin-Only RBAC)
// ==========================================

export interface AdminUserItem {
	id: string;
	email: string;
	fullName: string;
	role: 'admin' | 'user';
	createdAt: string;
	updatedAt: string;
	applicationsCount: number;
	activeSessionsCount: number;
	hasCv: boolean;
	hasOwnApiKeys: boolean;
	ownProviders: string[];
	isSelf: boolean;
}

export interface AdminOverview {
	success: boolean;
	stats: {
		totalUsers: number;
		adminCount: number;
		regularUsersCount: number;
		activeSessions: number;
		byokUsersCount: number;
		totalJobs: number;
		totalApplications: number;
		appliedCount: number;
		savedCount: number;
		interviewCount: number;
	};
	serverAi: {
		providers: string[];
		isolationMode: string;
	};
	scrapers: Record<string, any>;
	recentUsers: Array<{
		id: string;
		email: string;
		fullName: string;
		role: 'admin' | 'user';
		createdAt: string;
	}>;
	uptimeSeconds: number;
}

export async function fetchAdminOverview(): Promise<AdminOverview> {
	const res = await fetch('/api/admin/overview', {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load admin overview');
	return res.json();
}

export async function fetchAdminUsers(params: { q?: string; role?: string } = {}): Promise<{ total: number; users: AdminUserItem[] }> {
	const qs = new URLSearchParams();
	if (params.q) qs.append('q', params.q);
	if (params.role && params.role !== 'all') qs.append('role', params.role);
	const res = await fetch(`/api/admin/users?${qs.toString()}`, {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load users');
	return res.json();
}

export async function updateAdminUserRole(userId: string, role: 'admin' | 'user'): Promise<{ success: boolean; message: string }> {
	const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
		method: 'PATCH',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ role })
	});
	if (!res.ok) await handleApiError(res, 'Failed to update user role');
	return res.json();
}

export async function revokeAdminUserSessions(userId: string): Promise<{ success: boolean; revokedCount: number; message: string }> {
	const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/revoke-sessions`, {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to revoke user sessions');
	return res.json();
}

export async function deleteAdminUser(userId: string): Promise<{ success: boolean; message: string }> {
	const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
		method: 'DELETE',
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to delete user');
	return res.json();
}

// Apply Queue: applications the agent prepared for review (nothing is sent automatically)
export interface ApplyAgentSettings {
	enabled: boolean;
	minScore: number;
	dailyLimit: number;
	lastRunAt: string | null;
}

export interface ApplyQueueItem {
	id: string;
	jobId: string;
	jobTitle: string;
	company: string;
	location: string;
	url: string;
	source: string;
	matchScore: number;
	atsScore: number | null;
	status: 'ready' | 'error' | 'applied' | 'dismissed';
	language: 'fr' | 'en' | null;
	recipientEmail: string | null;
	emailSubject: string;
	emailBody: string;
	coverLetter: string;
	warnings: string[];
	error: string | null;
	createdAt: string;
	cvHtml?: string;
}

export interface ApplyAgentRunResult {
	ok: boolean;
	reason: 'DISABLED' | 'NO_CV' | 'NO_LLM' | 'NO_MATCHES' | null;
	prepared: number;
	candidates?: number;
	message: string | null;
}

export async function fetchApplyQueue(status = 'ready'): Promise<{ items: ApplyQueueItem[]; settings: ApplyAgentSettings }> {
	const res = await fetch(`/api/apply-queue?status=${encodeURIComponent(status)}`, { headers: getHeaders(false), credentials: 'include' });
	if (!res.ok) await handleApiError(res, 'Failed to load the Apply Queue');
	return res.json();
}

export async function fetchApplyQueueItem(id: string): Promise<ApplyQueueItem> {
	const res = await fetch(`/api/apply-queue/${encodeURIComponent(id)}`, { headers: getHeaders(false), credentials: 'include' });
	if (!res.ok) await handleApiError(res, 'Failed to load this application');
	return (await res.json()).item;
}

export async function saveApplyAgentSettings(settings: Partial<Omit<ApplyAgentSettings, 'lastRunAt'>>): Promise<ApplyAgentSettings> {
	const res = await fetch('/api/apply-queue/settings', {
		method: 'PUT',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(settings)
	});
	if (!res.ok) await handleApiError(res, 'Failed to save agent settings');
	return (await res.json()).settings;
}

export async function runApplyAgentNow(): Promise<ApplyAgentRunResult> {
	const res = await fetch('/api/apply-queue/run', { method: 'POST', headers: getHeaders(true), credentials: 'include' });
	if (!res.ok) await handleApiError(res, 'The agent could not run');
	return res.json();
}

export async function updateApplyQueueItem(
	id: string,
	patch: Partial<Pick<ApplyQueueItem, 'recipientEmail' | 'emailSubject' | 'emailBody' | 'coverLetter'>>
): Promise<ApplyQueueItem> {
	const res = await fetch(`/api/apply-queue/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(patch)
	});
	if (!res.ok) await handleApiError(res, 'Failed to save changes');
	return (await res.json()).item;
}

export async function dismissApplyQueueItem(id: string): Promise<void> {
	const res = await fetch(`/api/apply-queue/${encodeURIComponent(id)}/dismiss`, { method: 'POST', headers: getHeaders(true), credentials: 'include' });
	if (!res.ok) await handleApiError(res, 'Failed to dismiss');
}

export async function markApplyQueueItemApplied(id: string): Promise<{ applicationId: string; followUpAt: string }> {
	const res = await fetch(`/api/apply-queue/${encodeURIComponent(id)}/applied`, { method: 'POST', headers: getHeaders(true), credentials: 'include' });
	if (!res.ok) await handleApiError(res, 'Failed to move it to the Tracker');
	return res.json();
}

// ==========================================
// Per-User Google Mail (Gmail OAuth2) Endpoints
// ==========================================

export interface GmailStatus {
	configured: boolean;
	connected: boolean;
	gmailEmail: string | null;
	connectedAt: string | null;
	hasSavedCv: boolean;
	savedCvFilename: string | null;
	sentToday: number;
	dailyLimit: number;
	redirectUri?: string;
}

export interface GmailSendPayload {
	to: string;
	subject: string;
	body: string;
	mode?: 'send' | 'draft';
	attachSavedCv?: boolean;
	customAttachmentBase64?: string | null;
	customAttachmentName?: string | null;
	saveAsDefaultCv?: boolean;
	attachCoverLetterPdf?: boolean;
	coverLetterText?: string | null;
	coverLetterFilename?: string | null;
	jobId?: string | null;
	jobTitle?: string | null;
	company?: string | null;
	location?: string | null;
	jobUrl?: string | null;
	source?: string | null;
	autoTrack?: boolean;
	force?: boolean;
}

export interface GmailSendResult {
	success: boolean;
	id: string;
	mode: 'send' | 'draft';
	gmailEmail: string;
	to: string;
	subject: string;
	gmailMessageId: string | null;
	attachedCv: boolean;
	attachedCoverLetter?: boolean;
	attachmentName: string | null;
	attachedFiles?: string[];
	sentAt: string;
	trackedApplication?: { id: string; action: 'created' | 'updated' } | null;
}

export async function saveDefaultGmailCv(pdfBase64: string, filename: string): Promise<{ savedCvFilename: string; sizeBytes: number }> {
	const res = await fetch('/api/gmail/save-cv', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify({ pdfBase64, filename })
	});
	if (!res.ok) await handleApiError(res, 'Failed to save default CV PDF');
	return res.json();
}

export async function fetchGmailStatus(): Promise<GmailStatus> {
	const res = await fetch('/api/gmail/status', {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to load Gmail connection status');
	return res.json();
}

export async function getGmailAuthUrl(returnTo = '/'): Promise<{ url: string; redirectUri?: string }> {
	const qs = new URLSearchParams({ returnTo });
	const res = await fetch(`/api/gmail/auth-url?${qs.toString()}`, {
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to start Google Mail connection');
	return res.json();
}

export async function disconnectGmailAccount(): Promise<{ disconnected: boolean }> {
	const res = await fetch('/api/gmail/disconnect', {
		method: 'DELETE',
		headers: getHeaders(false),
		credentials: 'include'
	});
	if (!res.ok) await handleApiError(res, 'Failed to disconnect Google Mail');
	return res.json();
}

export async function sendApplicationViaGmail(payload: GmailSendPayload): Promise<GmailSendResult> {
	const res = await fetch('/api/gmail/send', {
		method: 'POST',
		headers: getHeaders(true),
		credentials: 'include',
		body: JSON.stringify(payload)
	});
	if (!res.ok) await handleApiError(res, 'Failed to send via Gmail');
	return res.json();
}
