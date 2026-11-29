# Dukaan CFO

**Every shop deserves a CFO.** A voice-first financial decision engine for Indian kirana shops: the owner asks in Hindi, Hinglish or English, and gets today's real profit, spendable cash, what to buy and what to do next.

- **Live demo:** https://wispr-challenge-26-web.vercel.app
- **How it works** (features, engines, architecture, checks): [`docs/OVERVIEW.md`](docs/OVERVIEW.md)
- **Demo script and numbers:** [`docs/DEMO.md`](docs/DEMO.md)

This page is only about running it.

---

## 1. Run it

You need **Node.js 22** (20.9 or newer works) and npm. Or skip Node and [use Docker](#2-or-run-it-with-docker).

```bash
git clone https://github.com/i-sahajmistry/Wispr-Challenge-26.git
cd Wispr-Challenge-26/web
npm install
npm run dev
```

Open **http://localhost:3000**. The first visit creates a local database (in `web/.data/`, nothing to install) and opens shop setup. To look around a shop with three months of history, tap **Try the demo shop** on that screen.

The app runs **without any keys**: typed questions work, and the mic uses the browser's own speech recognition (Chrome or Edge). For the full voice experience, add a Sarvam key (next section).

## 2. Add your Sarvam API key (for voice)

With a Sarvam key, the mic uses Sarvam speech-to-text (Hindi, English and mixed), questions are understood by the Sarvam LLM, and replies are spoken back with Sarvam text-to-speech.

1. **Get a key:** sign up at https://dashboard.sarvam.ai and copy your API key (it starts with `sk_`).
2. **Put it in a file called `web/.env.local`:**

    ```bash
    cd web
    cp .env.example .env.local
    ```

    Open `web/.env.local` and set the key on this line:

    ```bash
    SARVAM_API_KEY=sk_your_key_here
    ```

3. **Restart** the server (`Ctrl+C`, then `npm run dev`).

`web/.env.local` is git-ignored, so the key is never committed.

**No access to the server?** Paste the key in the app instead: open **http://localhost:3000/settings** (Voice settings) → **Sarvam API key** → **Use key**. It is used only for your requests and never stored on the server. This also works on the live demo.

Optional: `ANTHROPIC_API_KEY` in the same file turns on talking through shop setup. Without it, shop setup is a five-step form.

## 3. Or run it with Docker

One command from the repository root, no Node needed:

```bash
docker compose up --build
```

Open **http://localhost:3000**. The first build takes about 4 minutes. Port 3000 must be free.

For the Sarvam key with Docker, put it in **`web/.env`** (not `.env.local`), then rebuild:

```bash
cp web/.env.example web/.env
# edit web/.env and set SARVAM_API_KEY=sk_your_key_here
docker compose up --build
```

The database lives in a Docker volume and survives restarts. `docker compose down -v` deletes it.

## 4. See the same numbers as the demo video

The demo shop's history normally ends today, so the numbers change from day to day. The video, the deck and [`docs/DEMO.md`](docs/DEMO.md) all show the shop at **Mon 30 Nov 2026, 11:30 am**. To see exactly those numbers, pin the app's clock by adding this line to `web/.env.local` (or `web/.env` for Docker):

```bash
DEMO_NOW=2026-11-30T11:30:00+05:30
```

Then either tap **Try the demo shop**, or stop the server and run:

```bash
cd web
npm run db:reset -- --at 2026-11-30T11:30:00+05:30
```

`npm run db:reset` on its own reloads the demo shop with history up to today. Stop the dev server before running it (the local database allows one process at a time).

## 5. Deploying (optional)

The live demo runs on Vercel with a Neon Postgres database. Set `DATABASE_URL` to the Postgres URL, plus `SARVAM_API_KEY` and `DEMO_NOW` in the project's environment variables. To load the demo shop there, run the reset command above with `DATABASE_URL` set to that database.

## Privacy

No audio is stored. The app never asks for Aadhaar, OTPs, passwords or bank details, and nothing is saved until the owner confirms it.
