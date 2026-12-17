require('dotenv').config();
const { validateEnv } = require('./src/config/validate-env');

// Startup Environment Validation (Fail-Fast)
validateEnv();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const swaggerUi = require('swagger-ui-express');
const openapiSpec = require('./src/docs/openapi.json');

// Database initialization & legacy migration
const { db, DB_PATH } = require('./src/db/database');
const { remotePersistenceMiddleware, getPersistenceMode } = require('./src/db/remoteSync');
const { runMigration } = require('./src/db/migrateJson');
runMigration();

// Aggregator & Cron & Scraper Health
const { searchJobs, DOMAIN_PRESETS } = require('./src/services/aggregator');
const { scraperHealthService } = require('./src/services/scraperHealthService');
const { startRadarCron } = require('./src/jobs/radarCron');
const { startFreelanceAlertCron } = require('./src/jobs/freelanceAlertCron');
const { startApplyAgentCron } = require('./src/jobs/applyAgentCron');

// Middleware
const { requestIdMiddleware, errorHandler } = require('./src/middleware/error.middleware');

// Modular Route Controllers
const authRoutes = require('./src/routes/auth.routes');
const jobsRoutes = require('./src/routes/jobs.routes');
const applicationsRoutes = require('./src/routes/applications.routes');
const profileRoutes = require('./src/routes/profile.routes');
const providersRoutes = require('./src/routes/providers.routes');
const aiRoutes = require('./src/routes/ai.routes');
const freelanceRoutes = require('./src/routes/freelance.routes');
const gmailRoutes = require('./src/routes/gmail.routes');
const adminRoutes = require('./src/routes/admin.routes');
const applyQueueRoutes = require('./src/routes/applyQueue.routes');
const cronRoutes = require('./src/routes/cron.routes');

const app = express();
const PORT = process.env.PORT || 4000;

if (process.env.VERCEL === '1' || process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Request ID tracking
app.use(requestIdMiddleware);

// Prevent search engines from indexing the direct Railway API host as a duplicate of the canonical Vercel URL
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (host.endsWith('.up.railway.app')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// Security Middleware (P0 Task 3: Content Security Policy)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://unpkg.com"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:4000')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
for (const host of [
  process.env.VERCEL_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
  process.env.VERCEL_BRANCH_URL,
  process.env.RAILWAY_PUBLIC_DOMAIN
]) {
  if (host) {
    const origin = host.startsWith('http') ? host : `https://${host}`;
    if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin);
  }
}
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || (process.env.VERCEL === '1' && /^https:\/\/job-radar(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin))) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
}));

// Rate Limiting (P0 Task 5: Tighten Rate Limiting)
// 1. Global API Rate Limiter (100 req / 15 min per IP)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});

// 2. Strict Auth Limiter (brute-force protection on credential endpoints only)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 15 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later.' }
});

// 3. AI Generation Limiter (40 req/hr prod, 120 req/hr local dev)
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 40 : 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI generation requests, please try again later.' }
});

app.use('/api/', globalLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/signup', authLimiter);
app.use('/api/auth/change-password', authLimiter);
app.use('/api/ai/', aiLimiter);
app.use('/api/cover-letter/', aiLimiter);
app.use('/api/apply-queue/run', aiLimiter);
app.use('/api/gmail/send', aiLimiter);

app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '8mb' }));

// Serverless Remote SQLite Persistence Sync (Supabase Storage or Vercel Blob)
app.use('/api', remotePersistenceMiddleware);
// Serve Frontend: SvelteKit 5 production build if available, fallback to legacy public
const frontendBuildDir = path.join(__dirname, 'frontend', 'build');
const publicDir = path.join(__dirname, 'public');
const activeStaticDir = fs.existsSync(path.join(frontendBuildDir, 'index.html'))
  ? frontendBuildDir
  : publicDir;

app.use(express.static(activeStaticDir));
if (activeStaticDir === frontendBuildDir) {
  app.use('/legacy', express.static(publicDir));
}

// Interactive OpenAPI Documentation (P3 Task 13)
app.get('/api/docs/openapi.json', (req, res) => res.json(openapiSpec));
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec));

// Mount API Routes
app.use('/api/auth', authRoutes);
app.use('/api/jobs', jobsRoutes);
app.use('/api/applications', applicationsRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/providers', providersRoutes);
app.use('/api/custom-providers', providersRoutes); // Backwards compatibility
app.use('/api/ai', aiRoutes);
app.use('/api/cover-letter', aiRoutes); // Backwards compatibility
app.use('/api/freelance', freelanceRoutes);
app.use('/api/gmail', gmailRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/apply-queue', applyQueueRoutes);
app.use('/api/cron', cronRoutes);

// Health Check Route
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    version: '2.0.0',
    uptime: process.uptime(),
    database: 'connected',
    persistence: getPersistenceMode(),
    timestamp: new Date().toISOString()
  });
});

// Scraper Circuit Breaker Health Endpoint (P1 Task 7)
app.get('/api/health/scrapers', (req, res) => {
  res.json({
    success: true,
    matrix: scraperHealthService.getHealthMatrix()
  });
});

// Backward compatibility redirects & presets
app.get('/api/presets', (req, res) => {
  res.json({ success: true, presets: DOMAIN_PRESETS });
});

app.get('/api/export/applications', (req, res) => {
  res.redirect('/api/applications/export/csv');
});

// SPA Fallback
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    if (req.path.startsWith('/legacy')) {
      return res.sendFile('index.html', { root: publicDir });
    }
    return res.sendFile('index.html', { root: activeStaticDir });
  }
  next();
});

// Centralized Error Handling Middleware (P0 Task 4: Sanitize Error Responses)
app.use(errorHandler);

// Startup Security Validation (P0 Task 1: JWT Secret)
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('FATAL: JWT_SECRET must be set and ≥32 chars.');
  process.exit(1);
}

// Start Server and Background Radar only when run directly
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 JobRadar v2.0 running on http://localhost:${PORT}`);
    console.log(`📦 SQLite database active at: ${DB_PATH}`);
    console.log(`🛡️  Security hardening (Helmet + Rate Limiting) enabled`);

    // Start background job discovery sweeps & freelance sniper alert watcher
    startRadarCron(searchJobs);
    startFreelanceAlertCron();
    startApplyAgentCron();
  });
}

module.exports = app;
