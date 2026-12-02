const axios = require('axios');
const { AsyncLocalStorage } = require('async_hooks');
const { isOutputSafe } = require('../utils/promptSecurity');

const llmContextStorage = new AsyncLocalStorage();

function runWithLlmContext(context, fn) {
  return llmContextStorage.run(context, fn);
}

function getLlmContext() {
  return llmContextStorage.getStore() || null;
}

function canUseServerEnvKeys(ctx = getLlmContext()) {
  if (!ctx) return true; // Internal server cron / direct unit test invocation
  return ctx.role === 'admin' && !ctx.isGuest;
}

function getServerConfiguredProviders() {
  if (isLiveLlmDisabledInTest()) return [];
  const providers = [];
  if (isConfiguredValue(process.env.MWAPI_API_KEY)) providers.push('mwapi');
  if (isConfiguredValue(process.env.GEMINI_API_KEY)) providers.push('gemini');
  if (isConfiguredValue(process.env.GROQ_API_KEY)) providers.push('groq');
  if (isConfiguredValue(process.env.OPENAI_API_KEY)) providers.push('openai');
  if (isConfiguredValue(process.env.OLLAMA_URL)) providers.push('ollama');
  return providers;
}

const PLACEHOLDER_VALUE_RE = /^(?:your[_-].*|changeme.*|placeholder.*|example.*|dummy.*|test[_-]key.*|sk-xxx.*|gsk_xxx.*|none|null|undefined)$/i;
const discoveredModelCache = {
  gemini: null,
  groq: null
};
const providerCooldownUntil = new Map();

function isProviderCoolingDown(name) {
  if (process.env.NODE_ENV === 'test') return false;
  const until = providerCooldownUntil.get(name);
  return Boolean(until && Date.now() < until);
}

function markProviderRateLimited(name, ms = 45000) {
  if (process.env.NODE_ENV === 'test') return;
  providerCooldownUntil.set(name, Date.now() + ms);
}

/**
 * Check whether an env credential or URL looks genuinely configured.
 */
function isConfiguredValue(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_VALUE_RE.test(trimmed);
}

function isLiveLlmDisabledInTest() {
  return process.env.NODE_ENV === 'test' && process.env.JOBRADAR_LIVE_AI_TESTS !== '1';
}

function isSafeCustomBaseUrl(rawUrl, allowLocal = false) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (!['https:', 'http:'].includes(parsed.protocol)) return false;
    if (!allowLocal && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!allowLocal && (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.') || /^172\.(1[6-9]|2\d|3[01])\./.test(host))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Return list of currently configured LLM provider names in priority order
 * scoped to the active request's RBAC context (admins inherit server .env keys;
 * regular users ONLY see their own BYOK keys).
 */
function getConfiguredProviders() {
  if (isLiveLlmDisabledInTest()) return [];
  const ctx = getLlmContext();
  const providers = [];
  const uk = ctx?.userKeys;
  if (uk) {
    if (isConfiguredValue(uk.customApiKey) && isSafeCustomBaseUrl(uk.customBaseUrl, ctx?.role === 'admin')) {
      providers.push('custom');
    }
    if (isConfiguredValue(uk.geminiApiKey)) providers.push('gemini');
    if (isConfiguredValue(uk.groqApiKey)) providers.push('groq');
    if (isConfiguredValue(uk.openaiApiKey)) providers.push('openai');
  }
  if (canUseServerEnvKeys(ctx)) {
    for (const p of getServerConfiguredProviders()) {
      if (!providers.includes(p)) providers.push(p);
    }
  }
  return providers;
}

function hasAnyLlmProvider() {
  return getConfiguredProviders().length > 0;
}

/**
 * Parse raw text or object returned by an LLM into a JS object,
 * stripping optional thinking blocks and markdown JSON fences.
 */
function parseJsonPayload(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;

  let text = String(raw).trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  try {
    return JSON.parse(text);
  } catch (err) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw err;
  }
}

async function discoverGeminiModel(apiKey) {
  if (discoveredModelCache.gemini) return discoveredModelCache.gemini;
  const res = await axios.get(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    { timeout: 4000 }
  );
  const models = (res.data?.models || [])
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map(m => String(m.name || '').replace(/^models\//, ''))
    .filter(n => n && !/tts|image|embedding|aqa/i.test(n));

  const preferred = models.find(n => /gemini-3.*flash|gemini-3\.8-flash|gemini-flash-latest/i.test(n)) || models[0] || null;
  if (preferred) discoveredModelCache.gemini = preferred;
  return preferred;
}

async function callGemini({ apiKey, preferredModel, systemPrompt, prompt, timeoutMs, temperature }) {
  const resolvedKey = String(apiKey || '').trim();
  const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
  const candidates = Array.from(
    new Set([
      preferredModel,
      discoveredModelCache.gemini,
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-flash-latest'
    ].filter(Boolean))
  );

  let lastErr = null;
  let triedDiscovery = false;
  const deadline = Date.now() + Math.max(timeoutMs, 15000);

  for (let i = 0; i < candidates.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining < 2000) break;
    const model = candidates[i];
    const perAttemptTimeout = Math.min(remaining, Math.min(timeoutMs, 11000));
    try {
      const res = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(resolvedKey)}`,
        {
          contents: [{ parts: [{ text: fullPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature
          }
        },
        { timeout: perAttemptTimeout }
      );
      const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
      const parsed = parseJsonPayload(rawText);
      if (parsed) {
        discoveredModelCache.gemini = model;
        return { data: parsed, provider: 'gemini', model };
      }
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      const isTransient = err.code === 'ECONNABORTED' || status === 429 || (status >= 500 && status <= 599);
      if (status === 404) {
        if (!triedDiscovery && i === candidates.length - 1) {
          triedDiscovery = true;
          try {
            const discovered = await discoverGeminiModel(resolvedKey);
            if (discovered && !candidates.includes(discovered)) candidates.push(discovered);
          } catch (e) { /* ignore discovery error */ }
        }
        continue;
      }
      if (isTransient && i < candidates.length - 1) {
        continue;
      }
      throw err;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

async function discoverGroqModel(apiKey) {
  if (discoveredModelCache.groq) return discoveredModelCache.groq;
  const res = await axios.get('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` },
    timeout: 4000
  });
  const models = (res.data?.data || [])
    .map(m => m.id)
    .filter(id => id && !/whisper|orpheus|prompt-guard|safeguard/i.test(id));
  const preferred = models.find(id => /gpt-oss-120b|qwen|llama/i.test(id)) || models[0] || null;
  if (preferred) discoveredModelCache.groq = preferred;
  return preferred;
}

async function callOpenAiCompatible({ url, apiKey, models, systemPrompt, prompt, timeoutMs, temperature, provider, onNotFoundDiscover }) {
  const candidates = Array.from(new Set(models.filter(Boolean)));
  const messages = systemPrompt
    ? [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];
  let lastErr = null;
  let triedDiscovery = false;
  const deadline = Date.now() + Math.max(timeoutMs, 14000);

  for (let i = 0; i < candidates.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining < 2000) break;
    const model = candidates[i];
    for (const useResponseFormat of [true, false]) {
      const attemptRemaining = deadline - Date.now();
      if (attemptRemaining < 1500) break;
      const perAttemptTimeout = Math.min(attemptRemaining, Math.min(timeoutMs, 10000));
      try {
        const body = {
          model,
          temperature,
          messages
        };
        if (useResponseFormat) {
          body.response_format = { type: 'json_object' };
        }
        const res = await axios.post(url, body, {
          headers: { Authorization: `Bearer ${apiKey}` },
          timeout: perAttemptTimeout
        });
        const rawText = res.data?.choices?.[0]?.message?.content;
        const parsed = parseJsonPayload(rawText);
        if (parsed) {
          if (provider === 'groq') discoveredModelCache.groq = model;
          return { data: parsed, provider, model };
        }
      } catch (err) {
        lastErr = err;
        const status = err.response?.status;
        // Retry same model once without strict json_object mode if provider rejected JSON validation (HTTP 400)
        if (status === 400 && useResponseFormat) {
          continue;
        }
        const isTransient = err.code === 'ECONNABORTED' || status === 429 || (status >= 500 && status <= 599);
        if (status === 404) {
          if (!triedDiscovery && onNotFoundDiscover && i === candidates.length - 1) {
            triedDiscovery = true;
            try {
              const discovered = await onNotFoundDiscover(apiKey);
              if (discovered && !candidates.includes(discovered)) candidates.push(discovered);
            } catch (e) { /* ignore discovery error */ }
          }
          break;
        }
        if ((isTransient || status === 400) && i < candidates.length - 1) {
          break;
        }
        throw err;
      }
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

async function resolveOllamaModel(ollamaUrl) {
  const explicit = String(process.env.OLLAMA_MODEL || '').trim();
  if (explicit) return explicit;

  try {
    const res = await axios.get(`${ollamaUrl}/api/tags`, { timeout: 1500 });
    const models = (res.data?.models || []).map(m => m.name).filter(Boolean);
    if (models.length > 0) {
      const preferred = models.find(n => /llama3|qwen|mistral|deepseek|gemma/i.test(n));
      return preferred || models[0];
    }
  } catch (e) {
    // Fallback cleanly if tags check fails
  }
  return 'llama3';
}

async function callOllama({ systemPrompt, prompt, timeoutMs, temperature }) {
  const ollamaUrl = String(process.env.OLLAMA_URL || '').trim().replace(/\/$/, '');
  const model = await resolveOllamaModel(ollamaUrl);
  const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
  const res = await axios.post(
    `${ollamaUrl}/api/generate`,
    {
      model,
      prompt: fullPrompt,
      stream: false,
      format: 'json',
      options: { temperature }
    },
    { timeout: Math.max(timeoutMs, 15000) }
  );
  const parsed = parseJsonPayload(res.data?.response);
  return parsed ? { data: parsed, provider: 'ollama', model } : null;
}

/**
 * Call configured LLM providers in cascade (MWAPI/Claude -> Gemini -> Groq -> OpenAI -> Ollama)
 * returning a security-checked JSON payload or null when all fail/unavailable.
 *
 * @param {Object} options
 * @param {string} [options.systemPrompt]
 * @param {string} options.prompt
 * @param {number} [options.timeoutMs=15000]
 * @param {number} [options.temperature=0.2]
 * @param {string} [options.context='LLM']
 * @returns {Promise<{data: Object, provider: string, model: string} | null>}
 */
async function callLlmJson({ systemPrompt = '', prompt, timeoutMs = 22000, temperature = 0.2, context = 'LLM' }) {
  if (isLiveLlmDisabledInTest()) {
    return null;
  }

  const ctx = getLlmContext();
  const allowServerKeys = canUseServerEnvKeys(ctx);
  const uk = ctx?.userKeys || null;
  const runners = [];

  // 1. Per-user BYOK providers (always preferred when configured)
  if (uk) {
    if (isConfiguredValue(uk.customApiKey) && isSafeCustomBaseUrl(uk.customBaseUrl, ctx?.role === 'admin')) {
      const customBase = String(uk.customBaseUrl).trim().replace(/\/$/, '');
      runners.push({
        name: 'user:custom',
        run: () => callOpenAiCompatible({
          url: `${customBase}/chat/completions`,
          apiKey: String(uk.customApiKey).trim(),
          models: [uk.customModel || 'gpt-4o-mini'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'custom'
        })
      });
    }
    if (isConfiguredValue(uk.geminiApiKey)) {
      runners.push({
        name: 'user:gemini',
        run: () => callGemini({
          apiKey: String(uk.geminiApiKey).trim(),
          preferredModel: uk.geminiModel || '',
          systemPrompt,
          prompt,
          timeoutMs,
          temperature
        })
      });
    }
    if (isConfiguredValue(uk.groqApiKey)) {
      runners.push({
        name: 'user:groq',
        run: () => callOpenAiCompatible({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: String(uk.groqApiKey).trim(),
          models: [uk.groqModel, discoveredModelCache.groq, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'groq',
          onNotFoundDiscover: discoverGroqModel
        })
      });
    }
    if (isConfiguredValue(uk.openaiApiKey)) {
      runners.push({
        name: 'user:openai',
        run: () => callOpenAiCompatible({
          url: 'https://api.openai.com/v1/chat/completions',
          apiKey: String(uk.openaiApiKey).trim(),
          models: [uk.openaiModel, 'gpt-4o-mini'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'openai'
        })
      });
    }
  }

  // 2. Server .env providers — STRICTLY restricted to Admin role (never exposed to regular users or guests)
  if (allowServerKeys) {
    if (isConfiguredValue(process.env.MWAPI_API_KEY)) {
      const mwBase = String(process.env.MWAPI_BASE_URL || 'https://api.mwapi.dev/v1').trim().replace(/\/$/, '');
      runners.push({
        name: 'mwapi',
        run: () => callOpenAiCompatible({
          url: `${mwBase}/chat/completions`,
          apiKey: String(process.env.MWAPI_API_KEY).trim(),
          models: [process.env.MWAPI_MODEL, 'claude-sonnet-4-6', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'mwapi'
        })
      });
    }
    if (isConfiguredValue(process.env.GEMINI_API_KEY)) {
      runners.push({
        name: 'gemini',
        run: () => callGemini({
          apiKey: String(process.env.GEMINI_API_KEY).trim(),
          preferredModel: process.env.GEMINI_MODEL || '',
          systemPrompt,
          prompt,
          timeoutMs,
          temperature
        })
      });
    }
    if (isConfiguredValue(process.env.GROQ_API_KEY)) {
      runners.push({
        name: 'groq',
        run: () => callOpenAiCompatible({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: String(process.env.GROQ_API_KEY).trim(),
          models: [process.env.GROQ_MODEL, discoveredModelCache.groq, 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'groq',
          onNotFoundDiscover: discoverGroqModel
        })
      });
    }
    if (isConfiguredValue(process.env.OPENAI_API_KEY)) {
      runners.push({
        name: 'openai',
        run: () => callOpenAiCompatible({
          url: 'https://api.openai.com/v1/chat/completions',
          apiKey: String(process.env.OPENAI_API_KEY).trim(),
          models: [process.env.OPENAI_MODEL, 'gpt-4o-mini'],
          systemPrompt,
          prompt,
          timeoutMs,
          temperature,
          provider: 'openai'
        })
      });
    }
    if (isConfiguredValue(process.env.OLLAMA_URL)) {
      runners.push({ name: 'ollama', run: () => callOllama({ systemPrompt, prompt, timeoutMs, temperature }) });
    }
  }

  for (const runner of runners) {
    if (isProviderCoolingDown(runner.name)) continue;
    try {
      const result = await runner.run();
      if (!result || !result.data) continue;

      if (!isOutputSafe(result.data)) {
        console.warn(`[${context}] Rejected ${runner.name} output due to security check.`);
        continue;
      }
      return result;
    } catch (err) {
      if (err.response?.status === 429) {
        markProviderRateLimited(runner.name, 45000);
      }
      console.warn(`[${context}] Provider ${runner.name} failed (${err.message}), trying next fallback.`);
    }
  }

  return null;
}

module.exports = {
  callLlmJson,
  hasAnyLlmProvider,
  getConfiguredProviders,
  getServerConfiguredProviders,
  runWithLlmContext,
  getLlmContext,
  canUseServerEnvKeys,
  isSafeCustomBaseUrl,
  parseJsonPayload,
  isConfiguredValue
};
