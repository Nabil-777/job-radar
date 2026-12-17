const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const {
  createOAuthState,
  verifyOAuthState,
  buildGoogleAuthUrl,
  exchangeCodeAndSaveConnection,
  getValidGmailAccessToken,
  disconnectGmail,
  textToSimplePdfBuffer,
  buildRawMimeMessage,
  sendOrDraftViaGmail
} = require('../src/services/gmailOAuthService');

function mockJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

describe('Per-User Google Mail (Gmail OAuth2) Service & Routes', () => {
  const savedClientId = process.env.GOOGLE_CLIENT_ID;
  const savedClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const savedRedirectUri = process.env.GOOGLE_REDIRECT_URI;

  let userToken = '';
  let userId = '';

  before(async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret-value';
    delete process.env.GOOGLE_REDIRECT_URI;

    const signup = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `gmail_oauth_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Gmail Test Candidate'
      });
    assert.equal(signup.status, 201);
    userToken = signup.body.token;
    userId = signup.body.user.id;
  });

  after(() => {
    if (savedClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedClientId;
    if (savedClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = savedClientSecret;
    if (savedRedirectUri === undefined) delete process.env.GOOGLE_REDIRECT_URI;
    else process.env.GOOGLE_REDIRECT_URI = savedRedirectUri;
  });

  it('signs & verifies HMAC OAuth state, blocks tampering, and neutralizes open redirects', () => {
    const state = createOAuthState({ userId: 'usr_abc', returnTo: '//evil.com/phish' });
    const verified = verifyOAuthState(state);
    assert.ok(verified);
    assert.equal(verified.userId, 'usr_abc');
    assert.equal(verified.returnTo, '/');

    // Tampered payload or signature must fail
    const tampered = `${state.slice(0, -2)}xx`;
    assert.equal(verifyOAuthState(tampered), null);
    assert.equal(verifyOAuthState('not-a-valid-token'), null);
  });

  it('builds UTF-8 safe RFC 2822 MIME with PDF attachment and strips header injection', () => {
    const fakePdf = Buffer.from('%PDF-1.4\n%test-pdf-content\n%%EOF', 'utf8');
    const rawB64Url = buildRawMimeMessage({
      from: 'candidate@gmail.com',
      to: 'hr@company.ma\r\nBcc: evil@attacker.com',
      subject: 'Candidature — Ingénieur Full-Stack',
      body: 'Bonjour,\nVeuillez trouver mon CV ci-joint.',
      attachmentBuffer: fakePdf,
      attachmentName: 'CV_Nabil_FR.pdf'
    });

    const decoded = Buffer.from(rawB64Url.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    assert.ok(decoded.includes('Subject: =?UTF-8?B?'));
    assert.ok(!decoded.includes('\r\nBcc:'));
    assert.ok(decoded.includes('Content-Type: multipart/mixed;'));
    assert.ok(decoded.includes('Content-Type: application/pdf; name="CV_Nabil_FR.pdf"'));
    assert.ok(decoded.includes('Content-Disposition: attachment; filename="CV_Nabil_FR.pdf"'));
  });

  it('encrypts OAuth tokens at rest, refreshes expired access tokens, sends & drafts with saved CV PDF, and enforces 24h duplicate guard', async () => {
    const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf8');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO user_profile (id, user_id, full_name, title, email, skills_json, cv_pdf_base64, cv_pdf_filename, updated_at)
      VALUES (?, ?, 'Nabil Test', 'Full-Stack Engineer', 'nabil@example.com', '[]', ?, 'CV_Nabil_Test.pdf', ?)
      ON CONFLICT(id) DO UPDATE SET cv_pdf_base64 = excluded.cv_pdf_base64, cv_pdf_filename = excluded.cv_pdf_filename
    `).run(userId, userId, fakePdf.toString('base64'), now);

    // 1. Exchange code & verify encrypted storage
    const calls = [];
    const mockFetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method || 'GET', body: opts.body });
      if (url.includes('oauth2.googleapis.com/token')) {
        return mockJsonResponse({
          access_token: 'ya29.fresh_access_token_123',
          refresh_token: '1//0g_super_secret_refresh_token',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/gmail.send'
        });
      }
      if (url.includes('googleapis.com/oauth2/v2/userinfo')) {
        return mockJsonResponse({ email: 'candidate.real@gmail.com' });
      }
      if (url.includes('/gmail/v1/users/me/messages/send')) {
        return mockJsonResponse({ id: 'msg_sent_001' });
      }
      if (url.includes('/gmail/v1/users/me/drafts')) {
        return mockJsonResponse({ id: 'draft_001', message: { id: 'msg_draft_001' } });
      }
      return mockJsonResponse({ ok: true });
    };

    const conn = await exchangeCodeAndSaveConnection({
      userId,
      code: 'mock_auth_code',
      redirectUri: 'https://job-radar-five-lake.vercel.app/api/gmail/callback',
      fetchFn: mockFetch
    });
    assert.equal(conn.gmailEmail, 'candidate.real@gmail.com');

    // Verify raw refresh token is NEVER stored plaintext
    const stored = db.prepare('SELECT refresh_token_enc, access_token_enc FROM user_gmail_connections WHERE user_id = ?').get(userId);
    assert.ok(stored.refresh_token_enc.startsWith('v1:'));
    assert.ok(!stored.refresh_token_enc.includes('super_secret_refresh_token'));

    // 2. Force expiry & verify automatic token refresh
    db.prepare("UPDATE user_gmail_connections SET access_token_expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?").run(userId);
    const refreshed = await getValidGmailAccessToken(userId, { fetchFn: mockFetch });
    assert.equal(refreshed.accessToken, 'ya29.fresh_access_token_123');

    // 3. Send email attaching saved profile CV PDF
    const sent = await sendOrDraftViaGmail({
      userId,
      to: 'recrutement@black-box.ma',
      subject: 'Candidature Ingénieur Full-Stack',
      body: 'Bonjour, voici ma candidature accompagnée de mon CV.',
      mode: 'send',
      attachSavedCv: true,
      fetchFn: mockFetch
    });
    assert.equal(sent.gmailMessageId, 'msg_sent_001');
    assert.equal(sent.attachedCv, true);
    assert.equal(sent.attachmentName, 'CV_Nabil_Test.pdf');

    // 4. Duplicate recipient within 24h must reject with 409 unless force=true
    await assert.rejects(
      () => sendOrDraftViaGmail({
        userId,
        to: 'recrutement@black-box.ma',
        subject: 'Duplicate test',
        body: 'Should be blocked by 24h duplicate guard.',
        mode: 'send',
        fetchFn: mockFetch
      }),
      (err) => err.code === 'DUPLICATE_RECIPIENT_24H' && err.status === 409
    );

    // 5. Draft mode attaches BOTH saved CV PDF + generated Cover Letter PDF
    const drafted = await sendOrDraftViaGmail({
      userId,
      to: 'recrutement@black-box.ma',
      subject: 'Draft with CV + Lettre',
      body: 'Bonjour, veuillez trouver ci-joint mon CV et ma lettre de motivation.',
      mode: 'draft',
      attachSavedCv: true,
      attachCoverLetterPdf: true,
      coverLetterText: 'Madame, Monsieur,\n\nDéveloppeur Full-Stack formé à 1337, je vous propose ma candidature pour ce poste.',
      coverLetterFilename: 'Lettre_Motivation_BlackBox.pdf',
      company: 'Black Box',
      jobTitle: 'Ingénieur Full-Stack',
      fetchFn: mockFetch
    });
    assert.equal(drafted.mode, 'draft');
    assert.equal(drafted.gmailMessageId, 'draft_001');
    assert.equal(drafted.attachedCv, true);
    assert.equal(drafted.attachedCoverLetter, true);
    assert.deepEqual(drafted.attachedFiles, ['CV_Nabil_Test.pdf', 'Lettre_Motivation_BlackBox.pdf']);

    // Verify pure-JS PDF generator produces a real %PDF-1.4 document with EOF
    const clPdf = textToSimplePdfBuffer({
      title: 'Ingénieur Full-Stack - Black Box',
      subtitle: 'Nabil Test | nabil@example.com',
      body: 'Bonjour,\n\nExpérience concrète en développement sécurisé (OAuth2, PostgreSQL, Docker).'
    });
    assert.equal(clPdf.subarray(0, 8).toString('latin1'), '%PDF-1.4');
    assert.ok(clPdf.toString('latin1').includes('%%EOF'));

    // Verify POST /api/gmail/save-cv stores a valid PDF
    const saveCvRes = await request(app)
      .post('/api/gmail/save-cv')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ pdfBase64: clPdf.toString('base64'), filename: 'CV_Updated_FR.pdf' });
    assert.equal(saveCvRes.status, 200);
    assert.equal(saveCvRes.body.savedCvFilename, 'CV_Updated_FR.pdf');

    // 6. Invalid non-PDF attachment rejected
    await assert.rejects(
      () => sendOrDraftViaGmail({
        userId,
        to: 'other@company.com',
        subject: 'Bad PDF test',
        body: 'Trying to upload a fake non-PDF file.',
        mode: 'send',
        customAttachmentBase64: Buffer.from('not-a-pdf-file').toString('base64'),
        customAttachmentName: 'malware.pdf',
        fetchFn: mockFetch
      }),
      (err) => err.code === 'INVALID_PDF_ATTACHMENT' && err.status === 400
    );

    // 7. Disconnect cleans up DB row
    await disconnectGmail(userId, { fetchFn: mockFetch });
    const afterDisconnect = db.prepare('SELECT * FROM user_gmail_connections WHERE user_id = ?').get(userId);
    assert.equal(afterDisconnect, undefined);
  });

  it('HTTP /api/gmail routes enforce authentication, return OAuth URL, validate inputs, and reject tampered callbacks', async () => {
    // Anonymous blocked
    const anonStatus = await request(app).get('/api/gmail/status');
    assert.equal(anonStatus.status, 401);

    const anonSend = await request(app).post('/api/gmail/send').send({ to: 'a@b.com', subject: 'Hi', body: 'Hello world test' });
    assert.equal(anonSend.status, 401);

    // Authenticated status & auth-url
    const statusRes = await request(app).get('/api/gmail/status').set('Authorization', `Bearer ${userToken}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.configured, true);
    assert.equal(statusRes.body.connected, false);
    assert.equal(statusRes.body.hasSavedCv, true);

    const authUrlRes = await request(app).get('/api/gmail/auth-url').set('Authorization', `Bearer ${userToken}`);
    assert.equal(authUrlRes.status, 200);
    assert.ok(authUrlRes.body.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
    assert.ok(authUrlRes.body.url.includes('access_type=offline'));
    assert.ok(authUrlRes.body.url.includes('gmail.send'));

    // Validation error on bad recipient
    const badSend = await request(app)
      .post('/api/gmail/send')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ to: 'not-an-email', subject: 'Hi', body: 'Hello world testing body.' });
    assert.equal(badSend.status, 400);
    assert.equal(badSend.body.code, 'VALIDATION_ERROR');

    // Callback with tampered state redirects to error
    const badCallback = await request(app).get('/api/gmail/callback?code=abc&state=tampered.sig');
    assert.equal(badCallback.status, 302);
    assert.ok(badCallback.headers.location.includes('gmail=error'));
    assert.ok(badCallback.headers.location.includes('invalid_state'));
  });
});
