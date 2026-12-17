const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const IS_VERCEL = process.env.VERCEL === '1';
const DATA_DIR = IS_VERCEL ? '/tmp' : path.join(__dirname, '..', '..', 'data');
// Tests never touch the real data/jobradar.db: without an explicit DB_PATH each test
// process gets its own throwaway file (they create users, admins and jobs).
const TEST_DB_PATH = process.env.NODE_ENV === 'test'
  ? path.join(require('os').tmpdir(), `jobradar-test-${process.pid}.db`)
  : null;
const DB_PATH = process.env.DB_PATH || TEST_DB_PATH || path.join(DATA_DIR, 'jobradar.db');
if (DB_PATH !== ':memory:') {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function openSqliteHandle() {
  const handle = new Database(DB_PATH, { timeout: 5000 });
  // Enable WAL mode and 5000ms busy timeout for high concurrency and zero locking
  handle.pragma('journal_mode = WAL');
  handle.pragma('busy_timeout = 5000');
  handle.pragma('synchronous = NORMAL');
  handle.pragma('foreign_keys = ON');
  return handle;
}

let currentDb = openSqliteHandle();

// Transparent Proxy allows remote persistence sync to atomically hot-swap the
// underlying SQLite file on cold starts or cross-lambda updates with zero route changes.
const db = new Proxy({}, {
  get(_target, prop) {
    const value = currentDb[prop];
    return typeof value === 'function' ? value.bind(currentDb) : value;
  }
});

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

    CREATE TABLE IF NOT EXISTS user_api_keys (
      user_id TEXT PRIMARY KEY,
      gemini_api_key_enc TEXT,
      gemini_model TEXT,
      groq_api_key_enc TEXT,
      groq_model TEXT,
      openai_api_key_enc TEXT,
      openai_model TEXT,
      custom_api_key_enc TEXT,
      custom_base_url TEXT,
      custom_model TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      user_agent TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash ON user_sessions(token_hash);

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      external_id TEXT,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT,
      is_remote INTEGER DEFAULT 0,
      category TEXT,
      experience_level TEXT,
      contract_type TEXT,
      salary_range TEXT,
      description TEXT,
      tags_json TEXT,
      url TEXT NOT NULL,
      source TEXT,
      fingerprint TEXT UNIQUE,
      published_at TEXT,
      posted_at TEXT,
      date_raw TEXT,
      date_status TEXT DEFAULT 'unknown',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      fetched_at TEXT,
      match_score INTEGER DEFAULT 0,
      is_new INTEGER DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_fingerprint ON jobs(fingerprint);
    CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source);
    CREATE INDEX IF NOT EXISTS idx_jobs_experience_level ON jobs(experience_level);
    CREATE INDEX IF NOT EXISTS idx_jobs_fetched_at ON jobs(fetched_at);

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      job_title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT,
      url TEXT,
      source TEXT,
      status TEXT DEFAULT 'Saved',
      notes TEXT,
      applied_at TEXT,
      follow_up_at TEXT,
      cover_letter TEXT,
      created_at TEXT,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);

    CREATE TABLE IF NOT EXISTS apply_queue (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      job_title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT,
      url TEXT,
      source TEXT,
      match_score INTEGER DEFAULT 0,
      status TEXT DEFAULT 'ready',
      language TEXT,
      recipient_email TEXT,
      email_subject TEXT,
      email_body TEXT,
      cover_letter TEXT,
      cv_html TEXT,
      ats_score INTEGER,
      warnings_json TEXT,
      error TEXT,
      created_at TEXT,
      updated_at TEXT,
      UNIQUE(user_id, job_id)
    );

    CREATE INDEX IF NOT EXISTS idx_apply_queue_user_status ON apply_queue(user_id, status);

    CREATE TABLE IF NOT EXISTS apply_agent_settings (
      user_id TEXT PRIMARY KEY,
      enabled INTEGER DEFAULT 0,
      min_score INTEGER DEFAULT 70,
      daily_limit INTEGER DEFAULT 5,
      last_run_at TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_profile (
      id TEXT PRIMARY KEY DEFAULT 'default',
      full_name TEXT,
      title TEXT,
      email TEXT,
      phone TEXT,
      location TEXT,
      linkedin_url TEXT,
      github_url TEXT,
      portfolio_url TEXT,
      skills_json TEXT,
      languages_json TEXT,
      experience_summary TEXT,
      education_summary TEXT,
      raw_cv_text TEXT,
      structured_cv_json TEXT,
      preferred_domains_json TEXT,
      preferred_locations_json TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS custom_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      type TEXT DEFAULT 'rss',
      category TEXT DEFAULT 'all',
      enabled INTEGER DEFAULT 1,
      last_status TEXT,
      last_fetched_at TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS provider_health (
      provider_name TEXT PRIMARY KEY,
      last_run_at TEXT,
      status TEXT DEFAULT 'ok',
      jobs_count INTEGER DEFAULT 0,
      latency_ms INTEGER DEFAULT 0,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS job_intelligence (
      job_key TEXT PRIMARY KEY,
      job_id TEXT,
      company TEXT,
      url TEXT,
      full_description TEXT,
      intel_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_job_intelligence_job_id ON job_intelligence(job_id);

    CREATE TABLE IF NOT EXISTS freelance_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      profile_url TEXT,
      username TEXT,
      headline TEXT,
      hourly_rate REAL,
      currency TEXT DEFAULT 'USD',
      status TEXT DEFAULT 'connected',
      oauth_token_enc TEXT,
      api_environment TEXT DEFAULT 'production',
      external_user_id TEXT,
      meta_json TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, platform)
    );

    CREATE INDEX IF NOT EXISTS idx_freelance_accounts_user ON freelance_accounts(user_id);

    CREATE TABLE IF NOT EXISTS freelance_alert_settings (
      user_id TEXT PRIMARY KEY,
      enabled INTEGER DEFAULT 0,
      telegram_bot_token_enc TEXT,
      telegram_chat_id TEXT,
      discord_webhook_url_enc TEXT,
      keywords_json TEXT,
      min_match_score INTEGER DEFAULT 60,
      max_bid_count INTEGER DEFAULT 20,
      max_age_minutes INTEGER DEFAULT 30,
      min_budget_usd REAL DEFAULT 50,
      poll_interval_minutes INTEGER DEFAULT 5,
      last_checked_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS freelance_sent_alerts (
      user_id TEXT NOT NULL,
      project_key TEXT NOT NULL,
      platform TEXT NOT NULL,
      title TEXT,
      url TEXT,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (user_id, project_key)
    );

    CREATE TABLE IF NOT EXISTS freelance_proposals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      external_project_id TEXT,
      external_bid_id TEXT,
      title TEXT NOT NULL,
      client_name TEXT,
      url TEXT,
      budget_label TEXT,
      bid_amount REAL,
      currency TEXT DEFAULT 'USD',
      delivery_days INTEGER,
      milestone_pct INTEGER DEFAULT 50,
      proposal_text TEXT,
      deal_score INTEGER DEFAULT 0,
      verdict TEXT DEFAULT 'CONSIDER',
      status TEXT DEFAULT 'Draft',
      submitted_via TEXT DEFAULT 'copilot-manual',
      follow_up_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_freelance_proposals_user ON freelance_proposals(user_id);

    CREATE TABLE IF NOT EXISTS freelance_ingested_leads (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      url TEXT,
      budget_label TEXT,
      budget_usd_min REAL DEFAULT 0,
      budget_usd_max REAL DEFAULT 0,
      bid_count INTEGER,
      payment_verified INTEGER,
      skills_json TEXT,
      posted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_freelance_ingested_user ON freelance_ingested_leads(user_id);

    CREATE TABLE IF NOT EXISTS user_gmail_connections (
      user_id TEXT PRIMARY KEY,
      gmail_email TEXT NOT NULL,
      refresh_token_enc TEXT NOT NULL,
      access_token_enc TEXT,
      access_token_expires_at TEXT,
      scopes TEXT,
      connected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gmail_sent_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      job_id TEXT,
      company TEXT,
      job_title TEXT,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'send',
      gmail_message_id TEXT,
      attachment_name TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_gmail_sent_log_user ON gmail_sent_log(user_id, created_at);
  `);

  // Safe migration of existing SQLite tables if role/user_id columns weren't there
  try {
    db.prepare("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'").run();
  } catch (e) {}

  // Ensure owner account is always promoted to admin when ADMIN_EMAIL is configured
  try {
    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (adminEmail) {
      db.prepare("UPDATE users SET role = 'admin' WHERE lower(email) = ? AND role != 'admin'").run(adminEmail);
    }
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE applications ADD COLUMN user_id TEXT DEFAULT 'default'").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE user_profile ADD COLUMN user_id TEXT DEFAULT 'default'").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE user_profile ADD COLUMN structured_cv_json TEXT").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE user_profile ADD COLUMN cv_pdf_base64 TEXT").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE user_profile ADD COLUMN cv_pdf_filename TEXT").run();
  } catch (e) {}

  // Safe migration of jobs table for date accuracy columns
  try {
    db.prepare("ALTER TABLE jobs ADD COLUMN posted_at TEXT").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE jobs ADD COLUMN date_raw TEXT").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE jobs ADD COLUMN date_status TEXT DEFAULT 'unknown'").run();
  } catch (e) {}

  try {
    db.prepare("ALTER TABLE jobs ADD COLUMN created_at TEXT").run();
  } catch (e) {}

  // Safe index creation (after columns exist)
  try {
    db.prepare("CREATE INDEX IF NOT EXISTS idx_applications_user ON applications(user_id)").run();
  } catch (e) {}

  try {
    db.prepare("CREATE INDEX IF NOT EXISTS idx_profile_user ON user_profile(user_id)").run();
  } catch (e) {}

  try {
    db.prepare("CREATE INDEX IF NOT EXISTS idx_jobs_posted_at ON jobs(posted_at)").run();
  } catch (e) {}

  try {
    db.prepare("CREATE INDEX IF NOT EXISTS idx_jobs_date_status ON jobs(date_status)").run();
  } catch (e) {}

  // Backfill posted_at from published_at where available
  try {
    db.prepare("UPDATE jobs SET posted_at = published_at WHERE posted_at IS NULL AND published_at IS NOT NULL").run();
  } catch (e) {}

  // Backfill created_at from fetched_at where available
  try {
    db.prepare("UPDATE jobs SET created_at = fetched_at WHERE created_at IS NULL AND fetched_at IS NOT NULL").run();
  } catch (e) {}

  // Backfill migration: Mark jobs where posted_at is suspiciously close to created_at (< 60s) AND date_raw IS NULL
  try {
    db.prepare(`
      UPDATE jobs
      SET posted_at = NULL,
          published_at = NULL,
          date_status = 'unknown'
      WHERE posted_at IS NOT NULL
        AND created_at IS NOT NULL
        AND ABS(strftime('%s', posted_at) - strftime('%s', created_at)) < 60
        AND date_raw IS NULL
    `).run();
  } catch (e) {}

  // Mark existing records with verified posted_at as 'parsed'
  try {
    db.prepare("UPDATE jobs SET date_status = 'parsed' WHERE posted_at IS NOT NULL AND date_status = 'unknown'").run();
  } catch (e) {}
}

initSchema();

function checkpointAndReadBuffer() {
  if (DB_PATH === ':memory:') return null;
  try {
    currentDb.pragma('wal_checkpoint(TRUNCATE)');
  } catch (e) {}
  if (!fs.existsSync(DB_PATH)) return null;
  return fs.readFileSync(DB_PATH);
}

function replaceDatabaseFromBuffer(buffer) {
  if (DB_PATH === ':memory:' || !Buffer.isBuffer(buffer) || buffer.length < 100) {
    return false;
  }
  // Verify SQLite magic header ("SQLite format 3\0")
  if (buffer.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
    return false;
  }
  const tmpFile = `${DB_PATH}.incoming.${process.pid}`;
  fs.writeFileSync(tmpFile, buffer);
  try {
    currentDb.close();
  } catch (e) {}
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${DB_PATH}${suffix}`;
    if (fs.existsSync(sidecar)) {
      try { fs.unlinkSync(sidecar); } catch (e) {}
    }
  }
  fs.renameSync(tmpFile, DB_PATH);
  currentDb = openSqliteHandle();
  initSchema();
  return true;
}

if (TEST_DB_PATH && DB_PATH === TEST_DB_PATH) {
  process.on('exit', () => {
    try { db.close(); } catch (e) { /* already closed */ }
    for (const f of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
      try { fs.unlinkSync(f); } catch (e) { /* not there */ }
    }
  });
}

module.exports = {
  db,
  DB_PATH,
  getDb: () => db,
  checkpointAndReadBuffer,
  replaceDatabaseFromBuffer,
  // Helper to execute work inside a SQLite transaction
  transaction: (fn) => db.transaction(fn)
};
