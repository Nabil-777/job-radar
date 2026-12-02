const { db } = require('../db/database');
const { encryptSecret, decryptSecret, maskSecret } = require('../utils/secretCrypto');

const SUPPORTED_PROVIDERS = ['gemini', 'groq', 'openai', 'custom'];

function getUserApiKeysRaw(userId) {
  if (!userId || userId === 'default') return null;
  const row = db.prepare(`
    SELECT
      gemini_api_key_enc, gemini_model,
      groq_api_key_enc, groq_model,
      openai_api_key_enc, openai_model,
      custom_api_key_enc, custom_base_url, custom_model,
      updated_at
    FROM user_api_keys
    WHERE user_id = ?
  `).get(userId);

  if (!row) {
    return {
      geminiApiKey: '',
      geminiModel: '',
      groqApiKey: '',
      groqModel: '',
      openaiApiKey: '',
      openaiModel: '',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
      updatedAt: null
    };
  }

  return {
    geminiApiKey: decryptSecret(row.gemini_api_key_enc),
    geminiModel: String(row.gemini_model || '').trim(),
    groqApiKey: decryptSecret(row.groq_api_key_enc),
    groqModel: String(row.groq_model || '').trim(),
    openaiApiKey: decryptSecret(row.openai_api_key_enc),
    openaiModel: String(row.openai_model || '').trim(),
    customApiKey: decryptSecret(row.custom_api_key_enc),
    customBaseUrl: String(row.custom_base_url || '').trim(),
    customModel: String(row.custom_model || '').trim(),
    updatedAt: row.updated_at || null
  };
}

function listConfiguredUserProviders(rawKeys) {
  if (!rawKeys) return [];
  const providers = [];
  if (rawKeys.customApiKey && rawKeys.customBaseUrl) providers.push('custom');
  if (rawKeys.geminiApiKey) providers.push('gemini');
  if (rawKeys.groqApiKey) providers.push('groq');
  if (rawKeys.openaiApiKey) providers.push('openai');
  return providers;
}

function getUserApiKeysStatus(userId, role = 'user', serverProviders = []) {
  const isAdmin = role === 'admin';
  const row = userId && userId !== 'default'
    ? db.prepare('SELECT * FROM user_api_keys WHERE user_id = ?').get(userId)
    : null;

  const raw = getUserApiKeysRaw(userId);
  const userProviders = listConfiguredUserProviders(raw);

  // Only admins inherit server .env providers; regular users strictly use BYOK.
  const effectiveProviders = isAdmin
    ? Array.from(new Set([...userProviders, ...serverProviders]))
    : userProviders;

  return {
    role: isAdmin ? 'admin' : 'user',
    usesServerKeys: isAdmin,
    requiresPersonalKey: !isAdmin && userProviders.length === 0,
    hasActiveAiProvider: effectiveProviders.length > 0,
    activeProviders: effectiveProviders,
    userProviders,
    serverProviders: isAdmin ? serverProviders : [],
    providers: {
      gemini: {
        configured: Boolean(raw?.geminiApiKey),
        masked: row?.gemini_api_key_enc ? maskSecret(row.gemini_api_key_enc) : '',
        model: raw?.geminiModel || ''
      },
      groq: {
        configured: Boolean(raw?.groqApiKey),
        masked: row?.groq_api_key_enc ? maskSecret(row.groq_api_key_enc) : '',
        model: raw?.groqModel || ''
      },
      openai: {
        configured: Boolean(raw?.openaiApiKey),
        masked: row?.openai_api_key_enc ? maskSecret(row.openai_api_key_enc) : '',
        model: raw?.openaiModel || ''
      },
      custom: {
        configured: Boolean(raw?.customApiKey && raw?.customBaseUrl),
        masked: row?.custom_api_key_enc ? maskSecret(row.custom_api_key_enc) : '',
        baseUrl: raw?.customBaseUrl || '',
        model: raw?.customModel || ''
      }
    },
    updatedAt: row?.updated_at || null
  };
}

function saveUserApiKeys(userId, payload = {}) {
  const existing = db.prepare('SELECT * FROM user_api_keys WHERE user_id = ?').get(userId) || {};
  const nowIso = new Date().toISOString();

  const resolveEncrypted = (fieldVal, existingEnc) => {
    if (fieldVal === undefined) return existingEnc || '';
    const trimmed = String(fieldVal || '').trim();
    if (!trimmed) return '';
    return encryptSecret(trimmed);
  };

  const resolveText = (fieldVal, existingVal) => {
    if (fieldVal === undefined) return existingVal || '';
    return String(fieldVal || '').trim();
  };

  const geminiEnc = resolveEncrypted(payload.geminiApiKey, existing.gemini_api_key_enc);
  const geminiModel = resolveText(payload.geminiModel, existing.gemini_model);
  const groqEnc = resolveEncrypted(payload.groqApiKey, existing.groq_api_key_enc);
  const groqModel = resolveText(payload.groqModel, existing.groq_model);
  const openaiEnc = resolveEncrypted(payload.openaiApiKey, existing.openai_api_key_enc);
  const openaiModel = resolveText(payload.openaiModel, existing.openai_model);
  const customEnc = resolveEncrypted(payload.customApiKey, existing.custom_api_key_enc);
  const customBaseUrl = resolveText(payload.customBaseUrl, existing.custom_base_url);
  const customModel = resolveText(payload.customModel, existing.custom_model);

  db.prepare(`
    INSERT INTO user_api_keys (
      user_id,
      gemini_api_key_enc, gemini_model,
      groq_api_key_enc, groq_model,
      openai_api_key_enc, openai_model,
      custom_api_key_enc, custom_base_url, custom_model,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      gemini_api_key_enc = excluded.gemini_api_key_enc,
      gemini_model = excluded.gemini_model,
      groq_api_key_enc = excluded.groq_api_key_enc,
      groq_model = excluded.groq_model,
      openai_api_key_enc = excluded.openai_api_key_enc,
      openai_model = excluded.openai_model,
      custom_api_key_enc = excluded.custom_api_key_enc,
      custom_base_url = excluded.custom_base_url,
      custom_model = excluded.custom_model,
      updated_at = excluded.updated_at
  `).run(
    userId,
    geminiEnc, geminiModel,
    groqEnc, groqModel,
    openaiEnc, openaiModel,
    customEnc, customBaseUrl, customModel,
    nowIso
  );

  return getUserApiKeysRaw(userId);
}

function clearUserApiKeyProvider(userId, provider) {
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    throw new Error(`Unsupported provider: ${provider}`);
  }
  const existing = db.prepare('SELECT user_id FROM user_api_keys WHERE user_id = ?').get(userId);
  if (!existing) return;
  const nowIso = new Date().toISOString();

  if (provider === 'gemini') {
    db.prepare("UPDATE user_api_keys SET gemini_api_key_enc = '', gemini_model = '', updated_at = ? WHERE user_id = ?").run(nowIso, userId);
  } else if (provider === 'groq') {
    db.prepare("UPDATE user_api_keys SET groq_api_key_enc = '', groq_model = '', updated_at = ? WHERE user_id = ?").run(nowIso, userId);
  } else if (provider === 'openai') {
    db.prepare("UPDATE user_api_keys SET openai_api_key_enc = '', openai_model = '', updated_at = ? WHERE user_id = ?").run(nowIso, userId);
  } else if (provider === 'custom') {
    db.prepare("UPDATE user_api_keys SET custom_api_key_enc = '', custom_base_url = '', custom_model = '', updated_at = ? WHERE user_id = ?").run(nowIso, userId);
  }
}

module.exports = {
  SUPPORTED_PROVIDERS,
  getUserApiKeysRaw,
  listConfiguredUserProviders,
  getUserApiKeysStatus,
  saveUserApiKeys,
  clearUserApiKeyProvider
};
