# Round 2 Plan: Sarkar Saathi, "Bolo, form bharo"

**Brief:** Build one core voice-first flow that works end to end.
**Theme:** Public infrastructure and civic services.
**Deadline:** Monday 30 November 2026, end of day. Results come out on 3 December, and the finale is in Bengaluru on 13 December.

## Core flow

The user describes a passport grievance by voice, in Hindi, Hinglish or English. The app fills a structured grievance form as they speak and asks out loud for anything missing. The user can correct fields by voice. At the end, the user gets a formal complaint letter, a document checklist and the official link to submit it.

The app never asks for Aadhaar numbers, OTPs or passwords, never stores the user's audio, and never submits anything on the user's behalf.

## The pitch in four answers (from the Scaler x Wispr masterclass)

| Question | Answer |
|---|---|
| **What problem?** | Filing a government grievance means finding the right channel and writing a formal English complaint. Many people can't do this alone. |
| **Who has it worst?** | People who today pay an agent or a cyber café to write and file complaints for them: often first-time or non-English-speaking applicants in smaller towns. |
| **Why voice, and why now?** | These people can *say* exactly what went wrong, but they can't *write* it as a formal English complaint. Voice is what makes self-service possible for them at all. Speech recognition that handles Hinglish has only recently become good enough. Don't rely on "AI got cheaper" as the reason. |
| **What exists already?** | Paid agents and cyber cafés, CSC centres, the UMANG app, and the CPGRAMS grievance portal. These are either costly, or they still need typed English. |

**Frequency risk:** one person files grievances rarely. The answer is that each grievance is high-stakes, the problem affects a huge number of people, and helpers such as CSC operators and cyber cafés file them every day.

**Distribution:** the first 10 users are CSC operators and cyber-café helpers. They are "super-spreaders": each one serves dozens of citizens a day and can use Sarkar Saathi as their own tool.

**Moat:** the speech and AI models are commodities. The defensible part is the curated, checked service information: grievance channels, document checklists and escalation paths, each with an official source and a "last checked" date.

## Decisions

| Area | Choice | Why |
|---|---|---|
| Journey | Passport grievance (police verification or application delay) | It matches the Round 1 example. It has a clear form, and the before/after difference is easy to see. |
| Stack | Next.js (TypeScript) on Vercel, with the app in `web/` | Server routes keep API keys off the browser, and Vercel gives a free live link. |
| Speech-to-text | **Sarvam AI (Saaras) from Stage 1**, with the browser's built-in recognition when there is no key | It has the best reported Hindi and Hinglish accuracy, it has a code-mix mode, the masterclass recommended it, and it comes with free credits. |
| Understanding and writing | Claude (`claude-opus-5-5`, low effort, structured output) | Reliable JSON form filling and formal letter writing. |
| Speaking back | The browser's built-in voices (hi-IN / en-IN) | Free. The masterclass warned against spending time polishing voices. |
| Secrets | `.env.local` (gitignored) and a committed `.env.example`. Demo mode runs with no keys. | The rules require a repo that "starts without any secret keys". |

## Stages, in order

Each stage leaves the app working and demo-able. **Stages 1–3 are the minimum to submit.**

### Stage 0: Setup ✅ (except the Vercel live link)
- Done: Node.js, the Next.js app in `web/`, `.env.example`, demo mode, `/api/health`.
- To do: Vercel import with Root Directory set to `web`.

### Stage 1: Voice to a filled form (the heart of the demo)
- A large mic button that records audio in the browser.
- A server route sends the audio to Sarvam and gets a transcript back. With no Sarvam key, it falls back to the browser's built-in recognition.
- A live transcript on screen.
- A server route sends the transcript to Claude, which returns the form fields as JSON. The fields are applicant name, application/file number, passport office, date applied, issue type, days pending, and the outcome the user wants.
- The form fields fill in on screen, with missing fields highlighted.
- A "Generate letter" button creates a formal complaint letter from the filled form.
- Demo mode: if no API keys are set, canned replies return for a sample utterance.
- A consent notice: "We don't store your voice." Audio is sent for transcription and then discarded.
- **Usage limits** on every paid API route (rate limit per IP, plus a maximum audio length), so the public live link can't run up a bill.

### Stage 2: Conversation loop
- The app finds missing required fields and asks one question at a time, out loud.
- The user answers by voice, and the answer goes into the right field.
- Voice corrections, e.g. "date galat hai, 12 March karo", update the right field.
- A "Done / Repeat / Change" voice command set.

### Stage 3: Useful outputs and the curated knowledge (the moat)
- A curated `services/passport.json` holding the grievance channels, document checklist, escalation path and official links. Each entry has a source URL and a "last checked" date.
- The checklist and the "where to submit" steps come only from that file, never invented by the model.
- Copy letter, download as PDF, and share on WhatsApp (via a link).
- A short Hindi summary of the next steps, which can be read aloud.

### Stage 4: Measure and harden (if time allows)
- Measure how long it takes from speaking to the form filling in, and the cost per completed grievance. Both numbers go in the deck.
- Test speech recognition on 5–10 real Hinglish clips. Compare it with the browser's built-in recognition, and with Wispr Flow's output as a benchmark.
- Accessibility: large touch targets, high contrast, a senior-friendly font size. Add help text for mic permissions and clear error messages.

### Stage 5: Real-user testing
- Test the whole journey with 3–5 real people, ideally at a cyber café or CSC centre, not just friends.
- Note where they get stuck, fix the top issues, and capture quotes for the deck.
- Run an independent code review before submission (`/code-review`).

### Dropped for Round 2
- A second journey (Aadhaar name correction), more languages, natural TTS voices, and speaker identification. These go into the deck's roadmap instead.

## Submission track
- **Demo video (up to 3 min), recorded early as a backup:** problem in 20 seconds, live voice demo for 2 minutes, impact and distribution in 30 seconds.
- **Pitch deck (PDF):** problem, users, why voice, alternatives, how it works, dependencies (Sarvam, Claude, official sources), distribution via CSC operators, launch plan, measured speed and cost.
- **Public repo:** copy the clean code into the final public repo with a README, setup steps, `.env.example` and no secrets.
- **Live link:** the Vercel deployment, with usage limits on. Demo mode is the fallback if keys can't stay public.

## Schedule

| Day | Target |
|---|---|
| Fri 27 Nov | Stage 0 Vercel link; Stage 1 |
| Sat 28 Nov | Stages 2–3 |
| Sun 29 Nov | Stage 4 (measure), Stage 5 (real users); record demo video; draft deck |
| Mon 30 Nov | Fix top issues, final video, deck PDF, public repo, **submit by EOD** |
