// Copy this file to profile.default.js and fill in your own details:
//   cp profile.default.example.js profile.default.js
// profile.default.js is gitignored, so your real data never gets committed.
const DEFAULT_PROFILE = {
  // Identity
  civility: 'Monsieur',
  firstName: 'First',
  lastName: 'Last',
  fullName: 'First Last',
  email: 'your.email@example.com',
  phone: '+212 600 000 000',
  phoneLocal: '0600000000',
  dateOfBirth: '01/01/2000',
  birthPlace: 'City',
  nationality: 'Marocain',
  maritalStatus: 'Célibataire',
  gender: 'Male',

  // Location & Mobility
  address: 'City, Morocco',
  city: 'City',
  country: 'Morocco',
  countryFr: 'Maroc',
  postalCode: '00000',
  mobilityFr: 'Nationale & Remote',
  mobilityEn: 'Morocco & Remote / Relocation',

  // Links
  portfolio: 'https://your-portfolio.example.com/',
  github: 'https://github.com/yourusername',
  linkedin: 'https://linkedin.com/in/yourprofile',
  liveProjectUrl: 'https://your-project.example.com',

  // Role, Availability & Compensation
  headlineEn: 'Software Engineer (Full-Stack)',
  headlineFr: 'Ingénieur Logiciel Full-Stack',
  targetContract: 'Stage PFE / Junior CDI',
  availabilityFr: 'Immédiate',
  availabilityEn: 'Immediate',
  yearsExperience: '0',
  currentSalary: '0',
  expectedSalaryEn: 'Negotiable',
  expectedSalaryFr: 'Selon grille entreprise',
  expectedSalaryGbpMonth: '0',

  // Education
  degreeEn: "Bachelor's Degree in Computer Science",
  degreeFr: 'Licence en Informatique',
  school: 'Your University',
  schoolAlt: '',
  graduationYear: '2025',

  // Experience & Projects
  currentCompany: 'Company',
  currentRoleEn: 'Software Developer Intern',
  currentRoleFr: 'Développeur Stagiaire',
  experienceSummaryEn: 'Short summary of your experience and key projects.',
  experienceSummaryFr: 'Résumé court de votre expérience et de vos projets clés.',

  // Skills & Languages
  skills: 'JavaScript, Python, React, Node.js, SQL, Docker, Git',
  languagesSummary: 'Arabic (Native), English (B2), French (B1)',

  // Cover Notes
  motivationEn: 'Hello,\n\nShort motivation note.\n\nBest regards,\nFirst Last',
  motivationFr: 'Madame, Monsieur,\n\nCourte note de motivation.\n\nCordialement,\nFirst Last',

  // Local CV paths (for 1-click clipboard copy in file chooser)
  cvPathEn: '/path/to/your/CV_EN.pdf',
  cvPathFr: '/path/to/your/CV_FR.pdf'
};

if (typeof window !== 'undefined') {
  window.JOBRADAR_DEFAULT_PROFILE = DEFAULT_PROFILE;
}
