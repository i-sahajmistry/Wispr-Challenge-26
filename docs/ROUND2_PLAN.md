# Round 2 Plan: Sarkar Saathi, "Bolo, form bharo"

**Brief:** Build one core voice-first flow that works end to end.
**Theme:** Public infrastructure and civic services.
**Deadline:** about 1 December 2026.

## Core flow

The user describes a passport grievance by voice, in Hindi, Hinglish or English. The app fills a structured grievance form as they speak and asks out loud for anything missing. The user can correct fields by voice. At the end, the user gets a formal complaint letter, a document checklist and the official link to submit it.

The app never asks for Aadhaar numbers, OTPs or passwords, and never submits anything on the user's behalf.

## Defaults chosen (can change later)

| Area | Choice | Why |
|---|---|---|
| Journey | Passport grievance (police verification or application delay) | It matches the Round 1 example. It has a clear form, and the before/after difference is easy to see. |
| Stack | Next.js (TypeScript) on Vercel | Server routes keep API keys off the browser, and Vercel gives a free live link. |
| Speech-to-text | The browser's built-in recognition first, then an Indian-language API in Stage 4 | It works on day 1 with no key, and the upgrade improves Hinglish and iPhone support. |
| Understanding and writing | Claude (`claude-opus-5-5`, low effort, structured output) | Reliable JSON form filling and formal letter writing. |
| Speaking back | The browser's built-in voices (hi-IN / en-IN) | Free, with no key needed. |
| Secrets | `.env.local` (gitignored) and a committed `.env.example`. Demo mode runs with no keys. | The rules require a repo that "starts without any secret keys". |

## Stages, in order

Each stage leaves the app in a working, demo-able state. **Stages 1–3 are the minimum to submit.**

### Stage 0: Setup
- Install Node.js with Homebrew and create the Next.js app.
- Add `.env.example` and a demo-mode switch.
- Deploy the empty app to Vercel, so the live link exists from the start.

### Stage 1: Voice to a filled form (the heart of the demo)
- A large mic button, with recording in hi-IN or en-IN using browser speech recognition.
- A live transcript on screen.
- A server route sends the transcript to Claude, which returns the form fields as JSON. The fields are applicant name, application/file number, passport office, date applied, issue type, days pending, and the outcome the user wants.
- The form fields fill in on screen, with missing fields highlighted.
- A "Generate letter" button creates a formal complaint letter from the filled form.
- Demo mode: if no API key is set, canned replies return for a sample utterance.

### Stage 2: Conversation loop
- The app finds missing required fields and asks one question at a time, out loud.
- The user answers by voice, and the answer goes into the right field.
- Voice corrections, e.g. "date galat hai, 12 March karo", update the right field.
- A "Done / Repeat / Change" voice command set.

### Stage 3: Useful outputs
- A curated `services/passport.json` holding the grievance channels, document checklist and official links. Each entry has a source URL and a "last checked" date.
- The checklist and the "where to submit" steps come only from that file.
- Copy letter, download as PDF, and share on WhatsApp (via a link).
- A short Hindi summary of the next steps, which can be read aloud.

### Stage 4: Better speech recognition
- Compare the browser's recognition with an Indian-language STT API (e.g. Sarvam AI) on 5–10 real Hinglish clips.
- Switch the default to the better one, running server-side so it works on iPhone Safari.
- Optional: natural Hindi text-to-speech from the same provider.

### Stage 5: Polish and test
- Accessibility: large touch targets, high contrast, a senior-friendly font size.
- Loading and error states, mic permission help, and offline/network failure messages.
- Test with 3–5 real users. Note where they get stuck and fix the top issues.

### Stage 6: Stretch (only if time allows)
- A second journey: Aadhaar name correction, using the same engine with a new form schema and service file.
- More languages (e.g. Marathi, Tamil) if the STT provider supports them.

## Submission track (Day 4, after whichever stage is reached)
- **Demo video (up to 3 min):** problem in 20 seconds, live voice demo for 2 minutes, impact and next steps in 30 seconds.
- **Pitch deck (PDF):** problem, users, how it works, dependencies (STT, LLM, official sources), launch plan.
- **Public repo:** copy the clean code into the final public repo with a README, setup steps, `.env.example` and no secrets.
- **Live link:** the Vercel deployment, with demo mode on if keys can't be public.

## Rough schedule

| Day | Target |
|---|---|
| 1 | Stages 0–1 |
| 2 | Stages 2–3 |
| 3 | Stages 4–5 |
| 4 | Stage 6 if ahead; otherwise the submission track |
