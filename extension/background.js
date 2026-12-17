// JobRadar AutoFill AI - Background Service Worker (BYOK LLM Open-Question Engine)

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === 'AI_GENERATE_ANSWERS') {
    handleAiAnswers(message.payload)
      .then((answers) => sendResponse({ ok: true, answers }))
      .catch((err) => sendResponse({ ok: false, error: err.message || 'AI request failed' }));
    return true; // keep channel open for async response
  }
});

async function handleAiAnswers({ questions, pageTitle, pageUrl, lang, profile, aiConfig }) {
  if (!aiConfig || !aiConfig.apiKey) {
    throw new Error('Add your Groq, Gemini, or OpenAI API key in the AI Key tab first.');
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    return {};
  }

  const targetLang = lang === 'fr' ? 'French (with proper French accents)' : 'English';
  const systemPrompt = [
    'You are an honest, concise job application assistant filling open-ended screening questions for the candidate described in the profile below.',
    `Write every answer in ${targetLang}.`,
    'STRICT RULES:',
    '1. Ground every answer ONLY in the verified candidate profile JSON provided below. NEVER invent degrees, companies, years of experience, or unbuilt projects.',
    '2. NEVER mention Arkx, Arkx Academy, or JobInTech under any circumstance.',
    '3. Keep answers crisp, natural, human-sounding, and concise (2 to 4 sentences per textarea, or a single short phrase for short text inputs).',
    '4. NEVER use em-dashes or robotic buzzwords (no "delve", "leverage", "passionate innovator", "seamless").',
    '5. Return ONLY valid JSON mapping each question "key" to its string answer: { "<key>": "<answer>" }.'
  ].join('\n');

  const userPrompt = JSON.stringify(
    {
      targetPage: { title: pageTitle, url: pageUrl },
      candidateProfile: {
        fullName: profile.fullName,
        location: profile.address,
        education: `${profile.degreeEn} (${profile.graduationYear}, ${profile.school}) + ${profile.schoolAlt}`,
        experience: profile.experienceSummaryEn,
        skills: profile.skills,
        languages: profile.languagesSummary,
        portfolio: profile.portfolio,
        github: profile.github,
        liveProject: profile.liveProjectUrl,
        availability: lang === 'fr' ? profile.availabilityFr : profile.availabilityEn
      },
      questions
    },
    null,
    2
  );

  const provider = aiConfig.provider || 'groq';
  let rawText = '';

  if (provider === 'gemini') {
    const model = aiConfig.model || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(aiConfig.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.35, responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Gemini API ${res.status}: ${errBody.slice(0, 180)}`);
    }
    const data = await res.json();
    rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  } else {
    const isOpenAi = provider === 'openai';
    const endpoint = isOpenAi
      ? 'https://api.openai.com/v1/chat/completions'
      : 'https://api.groq.com/openai/v1/chat/completions';
    const model = aiConfig.model || (isOpenAi ? 'gpt-4o-mini' : 'llama-3.3-70b-versatile');

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aiConfig.apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`${provider.toUpperCase()} API ${res.status}: ${errBody.slice(0, 180)}`);
    }
    const data = await res.json();
    rawText = data?.choices?.[0]?.message?.content || '{}';
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  // Strip any accidental em-dashes
  const sanitized = {};
  for (const [k, v] of Object.entries(parsed || {})) {
    sanitized[k] = String(v || '').replace(/\u2014/g, '-').trim();
  }
  return sanitized;
}
