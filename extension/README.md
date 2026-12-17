# JobRadar AutoFill AI (browser extension)

Chrome (Manifest V3) extension that autofills job application forms in French
or English, attaches the right-language CV PDF, and can answer open-ended
screening questions with your own AI key (Groq, Gemini or OpenAI).

## Setup

Your personal data is not in the repo: `profile.default.js` and `cvs/` are
gitignored. Create them once after cloning:

1. **Profile**

   ```bash
   cd extension
   cp profile.default.example.js profile.default.js
   ```

   Then edit `profile.default.js` with your details (name, contact, links,
   education, experience, skills, cover notes). These are the defaults; you
   can also change any field later from the extension popup, and the popup
   values are saved in Chrome storage.

2. **CVs**

   ```bash
   mkdir -p extension/cvs
   ```

   Put your two CV PDFs in `extension/cvs/` with exactly these names:

   - `cvs/CV_EN.pdf`: English CV
   - `cvs/CV_FR.pdf`: French CV

   When the extension uploads a CV, it renames it from the `fullName` in your
   profile, so the employer receives e.g. `CV_First_Last_EN.pdf`, not
   `CV_EN.pdf`. With no name set, it uploads `CV_EN.pdf` / `CV_FR.pdf`.

3. **Load in Chrome**

   - Open `chrome://extensions`
   - Turn on **Developer mode**
   - Click **Load unpacked** and select the `extension/` folder

## AI answers (optional)

In the popup, choose a provider (Groq, Gemini or OpenAI) and paste your API
key. The key is stored only in your browser's extension storage and is sent
only to that provider. Without a key, the extension still autofills every
standard field.

## Files

| File | Purpose |
| :--- | :--- |
| `manifest.json` | Extension manifest (permissions, CV resources, icons) |
| `popup.html` / `popup.js` / `popup.css` | Profile editor, CV choice and AI settings |
| `content.js` | Detects form fields on the page and fills them |
| `background.js` | Calls the AI provider for open-ended questions |
| `profile.default.example.js` | Placeholder profile template; copy to `profile.default.js` |
| `profile.default.js` | Your real profile (**gitignored**) |
| `cvs/` | Your CV PDFs (**gitignored**) |
