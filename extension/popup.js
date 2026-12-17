const PROFILE_FIELDS = [
  'fullName', 'firstName', 'lastName', 'email', 'phone', 'dateOfBirth',
  'city', 'portfolio', 'github', 'linkedin', 'school', 'degreeFr',
  'skills', 'cvPathEn', 'cvPathFr'
];

let currentProfile = { ...window.JOBRADAR_DEFAULT_PROFILE };
let aiConfig = { provider: 'groq', apiKey: '', model: '' };
let customCv = { name: '', base64: '' };
let lastScan = null;

function setStatus(id, msg, isError = false) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.classList.remove('hidden', 'error');
  if (isError) el.classList.add('error');
}

function getCvOption() {
  const mode = document.getElementById('cvSelect')?.value || 'auto';
  return {
    enabled: mode !== 'off',
    mode,
    customName: customCv.name,
    customBase64: customCv.base64
  };
}

async function loadState() {
  const stored = await chrome.storage.local.get(['jobradarProfile', 'jobradarAi', 'jobradarCustomCv']);
  if (stored.jobradarProfile) {
    currentProfile = { ...window.JOBRADAR_DEFAULT_PROFILE, ...stored.jobradarProfile };
  }
  if (stored.jobradarAi) {
    aiConfig = { ...aiConfig, ...stored.jobradarAi };
  }
  if (stored.jobradarCustomCv?.base64) {
    customCv = stored.jobradarCustomCv;
    const info = document.getElementById('customCvInfo');
    if (info) info.textContent = `Custom CV stored: ${customCv.name}`;
  }
  for (const key of PROFILE_FIELDS) {
    const input = document.getElementById(`p_${key}`);
    if (input) input.value = currentProfile[key] || '';
  }
  document.getElementById('aiProvider').value = aiConfig.provider || 'groq';
  document.getElementById('aiApiKey').value = aiConfig.apiKey || '';
  document.getElementById('aiModel').value = aiConfig.model || '';
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content.js']
  });
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active browser tab found.');
  if (/^(chrome|edge|about|chrome-extension):/i.test(tab.url || '')) {
    throw new Error('Open a job application page first.');
  }
  return tab;
}

function renderFilledList(items) {
  const ul = document.getElementById('filledList');
  ul.innerHTML = '';
  for (const it of (items || []).slice(0, 20)) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    const right = document.createElement('span');
    left.textContent = it.label;
    right.textContent = it.value;
    li.append(left, right);
    ul.appendChild(li);
  }
}

async function runFillOnTab() {
  const btn = document.getElementById('btnSmartFill');
  btn.disabled = true;
  try {
    const tab = await getActiveTab();
    await ensureContentScript(tab.id);
    const lang = document.getElementById('langSelect').value;
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: 'RUN_SMART_FILL',
      profile: currentProfile,
      lang,
      cvOption: getCvOption()
    });
    if (!res?.ok) throw new Error(res?.error || 'Could not fill form on this page.');
    lastScan = res;
    renderFilledList(res.filled);
    const openMsg = res.openQuestions?.length ? ` | ${res.openQuestions.length} open Qs ready` : '';
    const cvMsg = res.cvAttached
      ? ` | CV attached: ${res.cvFileName}`
      : (res.fileInputsCount ? ' | Upload CV manually' : '');
    setStatus('statusBox', `Filled ${res.filledCount} fields (${res.lang.toUpperCase()})${cvMsg}${openMsg}`);
  } catch (err) {
    setStatus('statusBox', err.message || 'Smart fill failed.', true);
  } finally {
    btn.disabled = false;
  }
}

async function runAttachCvOnly() {
  const btn = document.getElementById('btnAttachCv');
  btn.disabled = true;
  try {
    const tab = await getActiveTab();
    await ensureContentScript(tab.id);
    const lang = document.getElementById('langSelect').value;
    const cvOption = getCvOption();
    cvOption.enabled = true;
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: 'ATTACH_CV_ONLY',
      profile: currentProfile,
      lang,
      cvOption
    });
    if (!res?.ok) throw new Error(res?.error || 'Could not attach CV.');
    if (res.attached) {
      setStatus('statusBox', `Attached ${res.fileName} to form!`);
    } else {
      setStatus('statusBox', `${res.reason || 'No file input found'} — use Copy CV Path below.`, true);
    }
  } catch (err) {
    setStatus('statusBox', err.message || 'CV attach failed.', true);
  } finally {
    btn.disabled = false;
  }
}

async function runAiOpenQuestions() {
  const btn = document.getElementById('btnAiFill');
  btn.disabled = true;
  try {
    if (!aiConfig.apiKey) {
      throw new Error('Add your Groq / Gemini / OpenAI key in the "AI Key" tab first.');
    }
    const tab = await getActiveTab();
    if (!lastScan) {
      await runFillOnTab();
    }
    const questions = lastScan?.openQuestions || [];
    if (!questions.length) {
      setStatus('statusBox', 'No remaining open-ended questions detected on this page.');
      return;
    }
    setStatus('statusBox', `Generating grounded answers for ${questions.length} open questions...`);
    const aiRes = await chrome.runtime.sendMessage({
      type: 'AI_GENERATE_ANSWERS',
      payload: {
        questions,
        pageTitle: lastScan.pageTitle,
        pageUrl: lastScan.pageUrl,
        lang: lastScan.lang,
        profile: currentProfile,
        aiConfig
      }
    });
    if (!aiRes?.ok) throw new Error(aiRes?.error || 'AI generation failed.');
    const applyRes = await chrome.tabs.sendMessage(tab.id, {
      type: 'APPLY_AI_ANSWERS',
      answers: aiRes.answers
    });
    if (!applyRes?.ok) throw new Error(applyRes?.error || 'Failed to inject AI answers.');
    setStatus('statusBox', `AI answered ${applyRes.applied} open question(s)! Review before submitting.`);
  } catch (err) {
    setStatus('statusBox', err.message || 'AI fill failed.', true);
  } finally {
    btn.disabled = false;
  }
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus('statusBox', `Copied ${label}!`);
  } catch {
    setStatus('statusBox', `Copy failed: ${text}`, true);
  }
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

document.getElementById('btnSmartFill').addEventListener('click', runFillOnTab);
document.getElementById('btnAttachCv').addEventListener('click', runAttachCvOnly);
document.getElementById('btnAiFill').addEventListener('click', runAiOpenQuestions);

document.getElementById('customCvFile').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) {
    setStatus('profileStatus', 'PDF must be under 3 MB.', true);
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    customCv = { name: file.name, base64 };
    await chrome.storage.local.set({ jobradarCustomCv: customCv });
    document.getElementById('customCvInfo').textContent = `Custom CV stored: ${file.name}`;
    document.getElementById('cvSelect').value = 'custom';
    setStatus('profileStatus', `Saved custom CV: ${file.name}!`);
  };
  reader.readAsDataURL(file);
});
document.getElementById('btnCopyCvEn').addEventListener('click', () => copyText(currentProfile.cvPathEn, 'CV EN path'));
document.getElementById('btnCopyCvFr').addEventListener('click', () => copyText(currentProfile.cvPathFr, 'CV FR path'));
document.getElementById('btnCopyPortfolio').addEventListener('click', () => copyText(currentProfile.portfolio, 'Portfolio URL'));
document.getElementById('btnCopyGithub').addEventListener('click', () => copyText(currentProfile.github, 'GitHub URL'));

document.getElementById('btnSaveProfile').addEventListener('click', async () => {
  for (const key of PROFILE_FIELDS) {
    const input = document.getElementById(`p_${key}`);
    if (input) currentProfile[key] = input.value.trim();
  }
  await chrome.storage.local.set({ jobradarProfile: currentProfile });
  setStatus('profileStatus', 'Personal profile saved locally!');
});

document.getElementById('btnResetProfile').addEventListener('click', async () => {
  currentProfile = { ...window.JOBRADAR_DEFAULT_PROFILE };
  await chrome.storage.local.set({ jobradarProfile: currentProfile });
  await loadState();
  setStatus('profileStatus', 'Reset to profile defaults.');
});

document.getElementById('btnSaveAi').addEventListener('click', async () => {
  aiConfig = {
    provider: document.getElementById('aiProvider').value,
    apiKey: document.getElementById('aiApiKey').value.trim(),
    model: document.getElementById('aiModel').value.trim()
  };
  await chrome.storage.local.set({ jobradarAi: aiConfig });
  setStatus('aiStatus', `Saved ${aiConfig.provider.toUpperCase()} BYOK key locally!`);
});

loadState();
