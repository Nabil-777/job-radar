// JobRadar AutoFill AI - Universal ATS & Web Form Content Engine
// Human-in-the-loop: NEVER clicks Submit and NEVER bypasses CAPTCHAs.

(function () {
  if (window.__JOBRADAR_AUTOFILL_LOADED__) return;
  window.__JOBRADAR_AUTOFILL_LOADED__ = true;

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getLabelText(el) {
    const pieces = [];
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) pieces.push(lbl.innerText || lbl.textContent || '');
      } catch {}
    }
    const parentLabel = el.closest('label');
    if (parentLabel) pieces.push(parentLabel.innerText || parentLabel.textContent || '');

    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) pieces.push(ariaLabel);

    const ariaBy = el.getAttribute('aria-labelledby');
    if (ariaBy) {
      for (const id of ariaBy.split(/\s+/)) {
        const node = document.getElementById(id);
        if (node) pieces.push(node.innerText || node.textContent || '');
      }
    }

    // Look for nearest form group / question container label
    const group = el.closest(
      '.form-group, .field, [role="group"], [role="listitem"], fieldset, .ashby-application-form-field-entry, .application-question, div'
    );
    if (group) {
      const heading = group.querySelector('label, legend, h3, h4, [role="heading"], .label, .field-label');
      if (heading && heading !== el && !heading.contains(el)) {
        pieces.push(heading.innerText || heading.textContent || '');
      }
    }

    return pieces
      .map((s) => String(s).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(' | ')
      .slice(0, 260);
  }

  function getDescriptor(el) {
    return [
      getLabelText(el),
      el.getAttribute('placeholder') || '',
      el.getAttribute('name') || '',
      el.id || '',
      el.getAttribute('autocomplete') || ''
    ]
      .join(' ')
      .toLowerCase();
  }

  function detectPageLang(forcedLang) {
    if (forcedLang === 'fr' || forcedLang === 'en') return forcedLang;
    const htmlLang = (document.documentElement.lang || '').toLowerCase();
    if (htmlLang.startsWith('fr')) return 'fr';
    const bodyText = (document.body?.innerText || '').slice(0, 2500).toLowerCase();
    const frHits = (bodyText.match(/\b(prénom|nom|candidature|téléphone|stage|diplôme|expérience|postuler|cv|compétences)\b/g) || []).length;
    const enHits = (bodyText.match(/\b(first name|last name|resume|apply|experience|skills|cover letter|submit)\b/g) || []).length;
    return frHits > enHits ? 'fr' : 'en';
  }

  // React / Vue / Svelte / Angular-compatible input setter
  function setNativeValue(el, value) {
    const strVal = String(value);
    const proto =
      el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, strVal);
    } else {
      el.value = strVal;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function highlightElement(el, color = '#10b981') {
    el.style.outline = `2px solid ${color}`;
    el.style.outlineOffset = '1px';
    el.dataset.jobradarFilled = '1';
  }

  function showToastBanner(text, isError = false) {
    const existing = document.getElementById('jobradar-autofill-toast');
    if (existing) existing.remove();
    const div = document.createElement('div');
    div.id = 'jobradar-autofill-toast';
    div.textContent = text;
    Object.assign(div.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      zIndex: '2147483647',
      background: isError ? '#7f1d1d' : '#111118',
      color: '#f4f4f5',
      border: `1px solid ${isError ? '#ef4444' : '#10b981'}`,
      borderRadius: '10px',
      padding: '10px 16px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      boxShadow: '0 10px 25px rgba(0,0,0,0.45)'
    });
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 4500);
  }

  function matchFieldValue(el, desc, profile, lang) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();

    // Never touch passwords, search boxes, hidden, or login fields
    if (['password', 'hidden', 'submit', 'button', 'reset', 'file', 'search'].includes(type)) return null;
    if (/\b(password|mot de passe|search|rechercher|captcha|verification code|otp)\b/i.test(desc)) return null;

    if (type === 'email') return profile.email;
    if (type === 'tel') return lang === 'fr' ? profile.phone : profile.phone;

    // Textarea / long-form fields
    if (tag === 'textarea') {
      if (/\b(motivation|cover\s*letter|lettre|pourquoi|why\s+do\s+you|message|à propos|about\s+yourself|présentez)\b/i.test(desc)) {
        return lang === 'fr' ? profile.motivationFr : profile.motivationEn;
      }
      if (/\b(compétence|competence|skill|technolog|stack|outils)\b/i.test(desc)) {
        return profile.skills;
      }
      if (/\b(expérience|experience|projet|project|parcours|résumé|summary|bio)\b/i.test(desc)) {
        return lang === 'fr' ? profile.experienceSummaryFr : profile.experienceSummaryEn;
      }
      if (/\b(adresse|address)\b/i.test(desc)) {
        return profile.address;
      }
      return null; // Leave open-ended custom screening questions for AI Fill or manual review
    }

    // Standard single-line text / url / number inputs
    const rules = [
      [/\b(first[\s_-]?name|prénom|prenom|given[\s_-]?name)\b/i, profile.firstName],
      [/\b(last[\s_-]?name|nom de famille|family[\s_-]?name|surname)\b/i, profile.lastName],
      [/\b(full[\s_-]?name|nom complet|your name|nom et prénom|votre nom)\b/i, profile.fullName],
      [/\b(email|e-mail|courriel|adresse mail)\b/i, profile.email],
      [/\b(phone|téléphone|telephone|mobile|gsm|tel|numéro)\b/i, profile.phone],
      [/\b(linkedin)\b/i, profile.linkedin],
      [/\b(github|gitlab|code\s*repo)\b/i, profile.github],
      [/\b(portfolio|website|site\s*web|personal\s*site|lien\s*projet|url)\b/i, profile.portfolio],
      [/\b(date de naissance|birth\s*date|dob|date of birth)\b/i, profile.dateOfBirth],
      [/\b(lieu de naissance|birth\s*place|place of birth)\b/i, profile.birthPlace],
      [/\b(nationalit[ée]|nationality|citizenship)\b/i, profile.nationality],
      [/\b(ville|city)\b/i, profile.city],
      [/\b(pays|country)\b/i, lang === 'fr' ? profile.countryFr : profile.country],
      [/\b(code postal|postal|zip)\b/i, profile.postalCode],
      [/\b(adresse|address|location|localisation)\b/i, profile.address],
      [/\b(mobilit[ée]|mobility)\b/i, lang === 'fr' ? profile.mobilityFr : profile.mobilityEn],
      [/\b(disponibilit[ée]|availability|start\s*date|date de début|préavis|notice)\b/i, lang === 'fr' ? profile.availabilityFr : profile.availabilityEn],
      [/\b(salaire actuel|current salary)\b/i, profile.currentSalary],
      [/\b(prétention|salary|rémunération|compensation)\b/i, /£|gbp|british/i.test(desc) ? profile.expectedSalaryGbpMonth : (lang === 'fr' ? profile.expectedSalaryFr : profile.expectedSalaryEn)],
      [/\b(année d'obtention|graduation\s*year|promo)\b/i, profile.graduationYear],
      [/\b(établissement|etablissement|école|ecole|university|school|universit[ée])\b/i, profile.school],
      [/\b(diplôme|diplome|degree|formation|niveau d'étude)\b/i, lang === 'fr' ? profile.degreeFr : profile.degreeEn],
      [/\b(société|company|employeur|entreprise actuelle|current company)\b/i, profile.currentCompany],
      [/\b(fonction|poste actuel|current title|headline|titre du poste|job title)\b/i, lang === 'fr' ? profile.headlineFr : profile.headlineEn],
      [/\b(compétence|skill|technolog)\b/i, profile.skills],
      [/\b(langue|language)\b/i, profile.languagesSummary],
      [/\b(années d'expérience|years of experience)\b/i, profile.yearsExperience]
    ];

    for (const [rx, val] of rules) {
      if (rx.test(desc) && val) {
        if (type === 'number') {
          const num = String(val).match(/\d+/);
          return num ? num[0] : null;
        }
        return val;
      }
    }

    // Fallback for standalone French "Nom *" when it's not full name or company
    if (/^\s*nom\b/i.test(desc) && !/prénom|complet|entreprise|société|pièce/i.test(desc)) {
      return profile.lastName;
    }
    return null;
  }

  function fillSelectElement(selectEl, desc, profile) {
    const options = [...selectEl.options].filter((o) => !o.disabled && o.value !== '');
    if (!options.length) return null;

    const preferenceSets = [
      [/civilit|title|salutation/i, [/^monsieur$|^mr\.?$/i]],
      [/statut matrimonial|marital/i, [/célibataire|celibataire|single/i]],
      [/nationalit|citizenship/i, [/maroc|morocc/i]],
      [/pays|country/i, [/^maroc$|^morocco$/i]],
      [/contrat|contract/i, [/stage|pfe|intern/i, /cdi|full[- ]?time/i]],
      [/métier|metier|domaine|fonction|category|role/i, [/développ|developp|software|ingénieur.*études|data scientist|ia|ai|full[- ]?stack|it/i]],
      [/diplôme|diplome|degree|niveau/i, [/bac\+3|licence|bachelor/i, /bac\+5|ingénieur|master/i]],
      [/type d'établissement|school type/i, [/universit|facult/i]],
      [/expérience|experience/i, [/moins de 1|0.*1|débutant|junior|entry|1 an/i]],
      [/mobilit|mobility/i, [/nationale|maroc|casablanca|oui|yes/i]],
      [/connaissance.*au sein|referr|know anyone/i, [/^non$|^no$/i]],
      [/genre|gender|sexe/i, [/^homme$|^masculin$|^male$|^man$/i]],
      [/langue|language/i, [/anglais|english/i, /français|french/i, /arabe|arabic/i]]
    ];

    for (const [fieldRx, optPatterns] of preferenceSets) {
      if (!fieldRx.test(desc)) continue;
      for (const optRx of optPatterns) {
        const match = options.find((o) => optRx.test(o.text.trim()));
        if (match) {
          setNativeValue(selectEl, match.value);
          highlightElement(selectEl);
          return match.text.trim();
        }
      }
    }
    return null;
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  // Bundled CV assets live at cvs/CV_EN.pdf and cvs/CV_FR.pdf (generic names).
  // The file name sent to the employer is built from the profile's full name.
  function cvUploadName(profile, lang) {
    const suffix = lang === 'fr' ? 'FR' : 'EN';
    const name = String(profile?.fullName || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return name ? `CV_${name}_${suffix}.pdf` : `CV_${suffix}.pdf`;
  }

  async function autoAttachCvPdf(lang, cvOption, profile) {
    const fileInputs = [...document.querySelectorAll('input[type="file"]')];
    if (!fileInputs.length) return { attached: false, reason: 'No file input found' };

    const candidates = [];
    for (let i = 0; i < fileInputs.length; i++) {
      const fi = fileInputs[i];
      if (fi.disabled) continue;
      const accept = (fi.getAttribute('accept') || '').toLowerCase();
      if (accept.includes('image/') && !accept.includes('pdf') && !accept.includes('*')) continue;
      const meta = `${fi.id || ''} ${fi.name || ''} ${fi.className || ''} ${getLabelText(fi)}`.toLowerCase();
      // Skip explicit cover letter inputs if we have another candidate
      const isCoverLetter = /(cover.?letter|lettre.?de.?motivation|motivation)/i.test(meta);
      const isNamedResume = /(resume|_systemfield_resume|\bcv\b|curriculum|document|attachment)/i.test(meta);
      let score = isNamedResume ? 10 : (i === 0 ? 5 : 2);
      if (isCoverLetter) score -= 8;
      // Prefer later input on Ashby where index 0 is unnamed autofill-parse widget and #_systemfield_resume is real resume
      if (fi.id === '_systemfield_resume') score = 20;
      candidates.push({ fi, score, meta });
    }

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates.find((c) => c.score > 0);
    if (!best) return { attached: false, reason: 'No suitable CV file input' };

    let fileBytes = null;
    let fileName = cvUploadName(profile, lang);

    if (cvOption?.customBase64 && cvOption?.mode === 'custom') {
      fileBytes = base64ToUint8Array(cvOption.customBase64);
      fileName = cvOption.customName || cvUploadName(profile, lang);
    } else {
      const chosenLang = cvOption?.mode === 'fr' ? 'fr' : (cvOption?.mode === 'en' ? 'en' : lang);
      const assetName = chosenLang === 'fr' ? 'CV_FR.pdf' : 'CV_EN.pdf';
      fileName = cvUploadName(profile, chosenLang);
      const assetUrl = chrome.runtime.getURL(`cvs/${assetName}`);
      const resp = await fetch(assetUrl);
      if (!resp.ok) throw new Error(`Failed to load bundled cvs/${assetName}`);
      fileBytes = new Uint8Array(await resp.arrayBuffer());
    }

    const pdfFile = new File([fileBytes], fileName, { type: 'application/pdf', lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(pdfFile);
    best.fi.files = dt.files;
    best.fi.dispatchEvent(new Event('input', { bubbles: true }));
    best.fi.dispatchEvent(new Event('change', { bubbles: true }));

    // Highlight either the file input or its nearest visible dropzone container
    const visualTarget = isVisible(best.fi)
      ? best.fi
      : (best.fi.closest('label, [class*="drop"], [class*="upload"], [data-ui*="resume"], div') || best.fi);
    if (visualTarget && visualTarget.style) highlightElement(visualTarget, '#10b981');

    return { attached: true, fileName };
  }

  async function runSmartFill(profile, forcedLang, cvOption) {
    const lang = detectPageLang(forcedLang);
    const filled = [];
    const openQuestions = [];

    // 1. Standard inputs & textareas
    const controls = [...document.querySelectorAll('input, textarea, select')];
    let qIdx = 0;

    for (const el of controls) {
      if (!isVisible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      const desc = getDescriptor(el);
      const label = getLabelText(el) || el.getAttribute('placeholder') || el.name || el.id || 'Field';

      if (tag === 'select') {
        const chosen = fillSelectElement(el, desc, profile);
        if (chosen) filled.push({ label: label.slice(0, 45), value: chosen });
        continue;
      }

      if (type === 'checkbox') {
        if (/\b(privacy|rgpd|gdpr|consent|j'accepte|i agree|conditions|terms|politique de confidentialit)\b/i.test(desc) && !el.checked) {
          el.click();
          highlightElement(el);
          filled.push({ label: label.slice(0, 45), value: 'checked' });
        }
        continue;
      }

      if (type === 'radio') continue;

      // Skip already user-filled fields unless empty
      if (el.value && el.value.trim().length > 0 && !el.dataset.jobradarFilled) continue;

      const matched = matchFieldValue(el, desc, profile, lang);
      if (matched) {
        setNativeValue(el, matched);
        highlightElement(el);
        filled.push({ label: label.slice(0, 45), value: String(matched).slice(0, 40) });
      } else if (tag === 'textarea' || (tag === 'input' && type === 'text' && label.length > 18)) {
        const key = `q_${qIdx++}`;
        el.dataset.jobradarQkey = key;
        openQuestions.push({
          key,
          tag,
          label: label.slice(0, 240),
          required: Boolean(el.required || el.getAttribute('aria-required') === 'true')
        });
      }
    }

    // 2. Rich-text [contenteditable="true"] work-examples boxes
    const editors = [...document.querySelectorAll('[contenteditable="true"]')].filter(isVisible);
    for (const ed of editors) {
      if ((ed.innerText || '').trim().length > 0) continue;
      const text = `Portfolio: ${profile.portfolio}\nGitHub: ${profile.github}\nLive Project: ${profile.liveProjectUrl}\n${lang === 'fr' ? profile.experienceSummaryFr : profile.experienceSummaryEn}`;
      ed.focus();
      ed.innerText = text;
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      highlightElement(ed);
      filled.push({ label: 'Rich Editor', value: 'Portfolio & Projects' });
    }

    // 3. Auto-attach CV PDF via DataTransfer if enabled
    let cvResult = { attached: false };
    if (cvOption?.enabled !== false) {
      try {
        cvResult = await autoAttachCvPdf(lang, cvOption, profile);
        if (cvResult.attached) {
          filled.push({ label: 'CV PDF Uploaded', value: cvResult.fileName });
        }
      } catch (e) {
        cvResult = { attached: false, reason: e.message };
      }
    }

    const fileInputsCount = document.querySelectorAll('input[type="file"]').length;
    const cvTag = cvResult.attached ? ` + CV (${cvResult.fileName})` : '';
    showToastBanner(`JobRadar AutoFill: ${filled.length} fields filled (${lang.toUpperCase()})${cvTag}`);

    return {
      lang,
      filledCount: filled.length,
      filled,
      openQuestions,
      fileInputsCount,
      cvAttached: cvResult.attached,
      cvFileName: cvResult.fileName || null,
      pageTitle: document.title,
      pageUrl: window.location.href
    };
  }

  function applyAiAnswers(answersMap) {
    let applied = 0;
    for (const [key, value] of Object.entries(answersMap || {})) {
      if (!value) continue;
      const el = document.querySelector(`[data-jobradar-qkey="${CSS.escape(key)}"]`);
      if (!el || !isVisible(el)) continue;
      setNativeValue(el, value);
      highlightElement(el, '#818cf8');
      applied++;
    }
    showToastBanner(`JobRadar AI Fill: ${applied} open questions answered`);
    return { applied };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'RUN_SMART_FILL') {
      runSmartFill(msg.profile, msg.lang, msg.cvOption)
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'ATTACH_CV_ONLY') {
      const lang = detectPageLang(msg.lang);
      autoAttachCvPdf(lang, msg.cvOption, msg.profile)
        .then((res) => {
          if (res.attached) showToastBanner(`JobRadar: Attached ${res.fileName}`);
          sendResponse({ ok: true, ...res });
        })
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'APPLY_AI_ANSWERS') {
      try {
        const res = applyAiAnswers(msg.answers);
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return true;
    }
  });
})();
