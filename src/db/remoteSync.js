const { put: vercelBlobPut, get: vercelBlobGet } = require('@vercel/blob');
const { checkpointAndReadBuffer, replaceDatabaseFromBuffer } = require('./database');

const SYNC_OBJECT_KEY = 'jobradar.db';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PERSISTED_PREFIXES = [
  '/api/auth',
  '/api/applications',
  '/api/profile',
  '/api/admin',
  '/api/providers',
  '/api/custom-providers',
  '/api/freelance',
  '/api/gmail',
  '/api/apply-queue',
  '/api/jobs/refresh',
  '/api/jobs/search'
];
const SKIP_WRITE_PATHS = new Set(['/api/auth/me']);

const defaultBlobClient = {
  put: vercelBlobPut,
  get: vercelBlobGet
};

let hydrated = false;
let lastCheckAt = 0;
let lastEtag = null;
let lastBlobUrl = null;
let bucketEnsured = false;
let inFlightPull = null;
let inFlightPush = Promise.resolve();

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'jobradar-db').trim();
  return url && key ? { url, key, bucket } : null;
}

function getBlobConfig() {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim() || undefined;
  const storeId = (process.env.BLOB_STORE_ID || '').trim() || undefined;
  if (!token && !storeId) return null;
  const access = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';
  return { token, access };
}

function getPersistenceMode() {
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_REMOTE_SYNC_IN_TEST !== '1') {
    return 'local-sqlite';
  }
  if (getSupabaseConfig()) return 'supabase-storage';
  if (getBlobConfig()) return 'vercel-blob';
  return process.env.VERCEL === '1' ? 'ephemeral-tmp' : 'local-sqlite';
}

function isRemoteSyncEnabled() {
  const mode = getPersistenceMode();
  return mode === 'supabase-storage' || mode === 'vercel-blob';
}

async function ensureSupabaseBucket(cfg, fetchFn) {
  if (bucketEnsured) return;
  try {
    const res = await fetchFn(`${cfg.url}/storage/v1/bucket`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.key}`,
        apikey: cfg.key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ id: cfg.bucket, name: cfg.bucket, public: false })
    });
    if (res.ok || res.status === 409 || res.status === 400) {
      bucketEnsured = true;
    }
  } catch (e) {}
}

async function pullFromSupabase(cfg, fetchFn) {
  const headers = {
    Authorization: `Bearer ${cfg.key}`,
    apikey: cfg.key
  };
  if (lastEtag) headers['If-None-Match'] = lastEtag;

  const res = await fetchFn(`${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${SYNC_OBJECT_KEY}`, {
    method: 'GET',
    headers
  });

  if (res.status === 304) return { updated: false, status: 304 };
  if (res.status === 404 || res.status === 400) return { updated: false, status: res.status };
  if (!res.ok) return { updated: false, status: res.status };

  const buf = Buffer.from(await res.arrayBuffer());
  const replaced = replaceDatabaseFromBuffer(buf);
  if (replaced) {
    lastEtag = res.headers.get('etag') || res.headers.get('last-modified') || String(Date.now());
  }
  return { updated: replaced, status: 200 };
}

async function pushToSupabase(cfg, buffer, fetchFn) {
  await ensureSupabaseBucket(cfg, fetchFn);
  const res = await fetchFn(`${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${SYNC_OBJECT_KEY}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.key}`,
      apikey: cfg.key,
      'Content-Type': 'application/x-sqlite3',
      'x-upsert': 'true'
    },
    body: buffer
  });
  if (res.ok) {
    lastEtag = res.headers.get('etag') || String(Date.now());
    return true;
  }
  console.error('[remoteSync] Supabase push failed with status', res.status);
  return false;
}

async function streamToBuffer(stream) {
  if (Buffer.isBuffer(stream)) return stream;
  return Buffer.from(await new Response(stream).arrayBuffer());
}

async function pullFromVercelBlob(cfg, blobClient) {
  const opts = {
    access: cfg.access,
    useCache: false
  };
  if (cfg.token) opts.token = cfg.token;
  if (lastEtag) opts.ifNoneMatch = lastEtag;

  const result = await blobClient.get(SYNC_OBJECT_KEY, opts);
  if (!result) return { updated: false, status: 404 };
  if (result.statusCode === 304) return { updated: false, status: 304 };
  if (result.statusCode !== 200 || !result.stream) {
    return { updated: false, status: result.statusCode || 500 };
  }

  const buf = await streamToBuffer(result.stream);
  const replaced = replaceDatabaseFromBuffer(buf);
  if (replaced) {
    lastEtag = result.blob?.etag || result.headers?.get?.('etag') || String(Date.now());
    if (result.blob?.url) lastBlobUrl = result.blob.url;
  }
  return { updated: replaced, status: 200 };
}

async function pushToVercelBlob(cfg, buffer, blobClient) {
  const opts = {
    access: cfg.access,
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/x-sqlite3'
  };
  if (cfg.token) opts.token = cfg.token;

  const res = await blobClient.put(SYNC_OBJECT_KEY, buffer, opts);
  if (res && res.url) {
    lastBlobUrl = res.url;
    lastEtag = res.etag || null;
    return true;
  }
  return false;
}

async function pullRemoteDatabase({ force = false, fetchFn = global.fetch, blobClient = defaultBlobClient } = {}) {
  if (!isRemoteSyncEnabled()) return { updated: false, skipped: true };
  const now = Date.now();
  if (!force && hydrated && now - lastCheckAt < 2500) {
    return { updated: false, cached: true };
  }
  if (inFlightPull) return inFlightPull;

  inFlightPull = (async () => {
    try {
      const supa = getSupabaseConfig();
      let result;
      if (supa) {
        if (typeof fetchFn !== 'function') return { updated: false, skipped: true };
        result = await pullFromSupabase(supa, fetchFn);
      } else {
        result = await pullFromVercelBlob(getBlobConfig(), blobClient);
      }
      hydrated = true;
      lastCheckAt = Date.now();
      return result;
    } catch (err) {
      console.error('[remoteSync] pull failed:', err?.message || err);
      hydrated = true;
      return { updated: false, error: err?.message || String(err) };
    } finally {
      inFlightPull = null;
    }
  })();

  return inFlightPull;
}

function pushRemoteDatabase({ fetchFn = global.fetch, blobClient = defaultBlobClient } = {}) {
  if (!isRemoteSyncEnabled()) return Promise.resolve(false);

  const run = async () => {
    try {
      const buffer = checkpointAndReadBuffer();
      if (!buffer) return false;
      const supa = getSupabaseConfig();
      let ok;
      if (supa) {
        if (typeof fetchFn !== 'function') return false;
        ok = await pushToSupabase(supa, buffer, fetchFn);
      } else {
        ok = await pushToVercelBlob(getBlobConfig(), buffer, blobClient);
      }
      if (ok) {
        hydrated = true;
        lastCheckAt = Date.now();
      }
      return ok;
    } catch (err) {
      console.error('[remoteSync] push failed:', err?.message || err);
      return false;
    }
  };

  inFlightPush = inFlightPush.then(run, run);
  return inFlightPush;
}

function shouldPersistRequest(req) {
  if (!MUTATING_METHODS.has(req.method)) return false;
  const reqPath = (req.originalUrl || req.path || '').split('?')[0];
  if (SKIP_WRITE_PATHS.has(reqPath)) return false;
  return PERSISTED_PREFIXES.some((prefix) => reqPath.startsWith(prefix));
}

function remotePersistenceMiddleware(req, res, next) {
  if (!isRemoteSyncEnabled()) return next();
  const reqPath = (req.originalUrl || req.path || '').split('?')[0];
  if (reqPath === '/api/health' || reqPath.startsWith('/api/docs')) return next();

  const isAuthCritical = reqPath.startsWith('/api/auth/');
  const needsWrite = shouldPersistRequest(req);

  pullRemoteDatabase({ force: !hydrated || isAuthCritical }).then(() => {
    if (!needsWrite) return next();

    let synced = false;
    const origJson = res.json.bind(res);
    const origSend = res.send.bind(res);

    res.json = function wrappedJson(body) {
      if (synced || res.statusCode >= 400) return origJson(body);
      synced = true;
      pushRemoteDatabase().finally(() => origJson(body));
      return res;
    };

    res.send = function wrappedSend(body) {
      if (synced || res.statusCode >= 400) return origSend(body);
      synced = true;
      pushRemoteDatabase().finally(() => origSend(body));
      return res;
    };

    return next();
  }).catch(() => next());
}

function _resetSyncStateForTests() {
  hydrated = false;
  lastCheckAt = 0;
  lastEtag = null;
  lastBlobUrl = null;
  bucketEnsured = false;
  inFlightPull = null;
  inFlightPush = Promise.resolve();
}

module.exports = {
  getPersistenceMode,
  isRemoteSyncEnabled,
  pullRemoteDatabase,
  pushRemoteDatabase,
  remotePersistenceMiddleware,
  _resetSyncStateForTests
};
