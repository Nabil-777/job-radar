const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

// Isolate DB to a fresh temp file for this test process
const tmpDb = path.join(os.tmpdir(), `jobradar_sync_test_${process.pid}_${Date.now()}.db`);
process.env.DB_PATH = tmpDb;
process.env.NODE_ENV = 'test';

const { db, checkpointAndReadBuffer, replaceDatabaseFromBuffer } = require('../src/db/database');
const {
  getPersistenceMode,
  pullRemoteDatabase,
  pushRemoteDatabase,
  _resetSyncStateForTests
} = require('../src/db/remoteSync');

test.after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(tmpDb + suffix)) {
      try { fs.unlinkSync(tmpDb + suffix); } catch (e) {}
    }
  }
});

test('Remote SQLite Persistence Sync (Supabase Storage & Vercel Blob)', async (t) => {
  await t.test('rejects non-SQLite corrupt payloads safely', () => {
    const ok = replaceDatabaseFromBuffer(Buffer.from('<html>502 Bad Gateway</html>'));
    assert.equal(ok, false);
  });

  await t.test('Supabase Storage push -> hot-swap pull -> 304 ETag cache hit preserves user records', async () => {
    _resetSyncStateForTests();
    process.env.ENABLE_REMOTE_SYNC_IN_TEST = '1';
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret-test';
    delete process.env.BLOB_READ_WRITE_TOKEN;

    assert.equal(getPersistenceMode(), 'supabase-storage');

    // Insert a real user row
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'user', ?, ?)
    `).run('usr_sync_1', 'sync_user@example.com', 'hash123', 'Sync User', now, now);

    let storedBuffer = null;
    let storedEtag = '"etag-v1"';
    const mockFetch = async (url, opts = {}) => {
      if (url.endsWith('/storage/v1/bucket')) {
        return { ok: true, status: 200, headers: new Map() };
      }
      if (opts.method === 'POST' && url.includes('/storage/v1/object/jobradar-db/jobradar.db')) {
        storedBuffer = Buffer.from(opts.body);
        return { ok: true, status: 200, headers: { get: (k) => (k.toLowerCase() === 'etag' ? storedEtag : null) } };
      }
      if (opts.method === 'GET' && url.includes('/storage/v1/object/jobradar-db/jobradar.db')) {
        if (opts.headers?.['If-None-Match'] === storedEtag) {
          return { ok: false, status: 304, headers: { get: () => storedEtag } };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'etag' ? storedEtag : null) },
          arrayBuffer: async () => storedBuffer
        };
      }
      return { ok: false, status: 404, headers: { get: () => null } };
    };

    const pushed = await pushRemoteDatabase({ fetchFn: mockFetch });
    assert.equal(pushed, true);
    assert.ok(Buffer.isBuffer(storedBuffer) && storedBuffer.length > 4096);

    // Wipe the local user row to simulate a cold-start Vercel lambda
    db.prepare('DELETE FROM users WHERE id = ?').run('usr_sync_1');
    assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get('usr_sync_1'), undefined);

    // Cold-start pull must restore the user transparently through the db Proxy!
    _resetSyncStateForTests();
    const pullRes = await pullRemoteDatabase({ force: true, fetchFn: mockFetch });
    assert.equal(pullRes.updated, true);
    const restored = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get('usr_sync_1');
    assert.equal(restored.email, 'sync_user@example.com');
    assert.equal(restored.full_name, 'Sync User');

    // Second forced pull with matching ETag must return 304 without rewriting DB
    const cachedRes = await pullRemoteDatabase({ force: true, fetchFn: mockFetch });
    assert.equal(cachedRes.status, 304);
    assert.equal(cachedRes.updated, false);

    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.ENABLE_REMOTE_SYNC_IN_TEST;
  });

  await t.test('Vercel Blob private-store push & pull restores database snapshot and honors ETag 304', async () => {
    _resetSyncStateForTests();
    process.env.ENABLE_REMOTE_SYNC_IN_TEST = '1';
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token';
    delete process.env.BLOB_ACCESS;

    assert.equal(getPersistenceMode(), 'vercel-blob');

    let blobBytes = null;
    let blobEtag = '"blob-etag-v1"';
    const seenAccess = [];
    const blobUrl = 'https://xyz.private.blob.vercel-storage.com/jobradar.db';
    const mockBlobClient = {
      put: async (pathname, body, opts) => {
        assert.equal(pathname, 'jobradar.db');
        assert.equal(opts.access, 'private');
        assert.equal(opts.allowOverwrite, true);
        assert.equal(opts.addRandomSuffix, false);
        seenAccess.push(opts.access);
        blobBytes = Buffer.from(body);
        return { url: blobUrl, pathname, etag: blobEtag };
      },
      get: async (pathname, opts) => {
        assert.equal(pathname, 'jobradar.db');
        assert.equal(opts.access, 'private');
        assert.equal(opts.useCache, false);
        if (!blobBytes) return null;
        if (opts.ifNoneMatch === blobEtag) {
          return { statusCode: 304, stream: null, blob: { etag: blobEtag, url: blobUrl } };
        }
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(blobBytes));
            controller.close();
          }
        });
        return { statusCode: 200, stream, blob: { etag: blobEtag, url: blobUrl } };
      }
    };

    const ok = await pushRemoteDatabase({ blobClient: mockBlobClient });
    assert.equal(ok, true);
    assert.ok(blobBytes && blobBytes.length > 4096);
    assert.deepEqual(seenAccess, ['private']);

    _resetSyncStateForTests();
    const pull = await pullRemoteDatabase({ force: true, blobClient: mockBlobClient });
    assert.equal(pull.updated, true);
    assert.equal(pull.status, 200);

    const same = await pullRemoteDatabase({ force: true, blobClient: mockBlobClient });
    assert.equal(same.status, 304);
    assert.equal(same.updated, false);

    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.ENABLE_REMOTE_SYNC_IN_TEST;
  });
});
