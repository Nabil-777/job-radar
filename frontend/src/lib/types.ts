export interface Job {
	id: string;
	title: string;
	company: string;
	location: string;
	contract?: string;
	contractType?: string;
	experienceLevel?: string;
	experience_level?: string;
	domain?: string;
	url: string;
	description?: string;
	tags?: string[];
	postedAt?: string;
	postedAtLabel?: string;
	isFresh?: boolean;
	dateStatus?: string;
	matchScore?: number;
	matchedSkills?: string[];
	missingSkills?: string[];
	salary?: string;
	source?: string;
	moroccoBadge?: string;
	accessibilityBadge?: string;
	remoteTrack?: 'it-entry' | 'no-exp';
	remoteCategory?: string;
	hasBilingualBonus?: boolean;
	vibeTrack?: 'ai-coding' | 'ai-agents' | 'automation' | 'nocode-mvp';
	vibeBadge?: string;
	vibeTools?: string[];
	vibeScore?: number;
	workType?: 'job' | 'gig';
	acceptsMorocco?: boolean;
}

export type ApplicationStage = 'saved' | 'applied' | 'screening' | 'interview' | 'offer' | 'rejected';

export interface Application {
	id: string;
	jobId?: string;
	company: string;
	role: string;
	location?: string;
	stage: ApplicationStage;
	url?: string;
	notes?: string;
	appliedAt?: string;
	createdAt?: string;
	updatedAt?: string;
}

export interface UserProfile {
	id?: string;
	email?: string;
	fullName?: string;
	title?: string;
	location?: string;
	skills?: string[] | string;
	skillsArray?: string[];
	targetTitle?: string;
	minMatchThreshold?: number;
	hasSavedCvPdf?: boolean;
	savedCvFilename?: string | null;
	structuredCv?: StructuredCv;
}

export interface StructuredCv {
	basics?: {
		fullName?: string;
		headline?: string;
		email?: string;
		phone?: string;
		location?: string;
		summary?: string;
		links?: {
			linkedin?: string;
			github?: string;
			portfolio?: string;
		};
	};
	personalInfo?: {
		name?: string;
		email?: string;
		phone?: string;
		location?: string;
		linkedin?: string;
		github?: string;
	};
	summary?: string;
	skills?: {
		languages?: string[];
		frameworks?: string[];
		tools?: string[];
		databases?: string[];
		concepts?: string[];
	};
	experience?: Array<{
		title: string;
		company: string;
		location?: string;
		startDate?: string;
		endDate?: string;
		highlights: string[];
	}>;
	education?: Array<{
		degree: string;
		institution: string;
		location?: string;
		year?: string;
		details?: string;
	}>;
	projects?: Array<{
		name: string;
		techStack?: string[];
		description: string;
		link?: string;
	}>;
	languages?: Array<{
		name: string;
		level: string;
	}>;
}

export type ActiveTab = 'radar' | 'morocco' | 'remote-ma' | 'vibe-coders' | 'freelance' | 'tracker' | 'cv-profile' | 'admin';
