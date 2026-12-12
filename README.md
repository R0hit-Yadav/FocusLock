# FocusLock: study rooms for CA students

A cozy, anime-styled study platform for ICAI CA students (Foundation, Intermediate, Final).

| Feature | How it works |
|---|---|
| **Accounts** | Sign up with name, CA stage, group and ICAI registration number (SRN) plus a password; log in with SRN + password. Passwords are hashed (scrypt), sessions use an HttpOnly cookie |
| **Subject rooms** | Every paper of the new scheme has a **Study room** (camera-verified timer, sessions, points) and a **Doubt room** (break / doubt solving, no timer) |
| **Sessions + progress log** | Press *Start session*; time counts only while your face is on camera. *End session* asks for chapter, what you covered, rating, focus, questions solved |
| **Dashboard** | Today / week / total hours, points and rank, streaks, daily chart, subject split, 12-week calendar, rating trend, full session log (edit / delete) |
| **Materials** | Shared PDF library (study material, RTP, MTP, past papers, notes) with in-browser reader and download, plus links to official ICAI BoS pages |
| **Focus AI** | Google Gemini tutor that knows your stage, subject and room type; cites sections / standards in doubt rooms |
| **Video, chat, whiteboard, leaderboard** | WebRTC video, room chat, shared Excalidraw board, leaderboards by level, room and period |
| **Themes** | "Golden morning" light and "night study" dark mode |

Runs on **Vercel** (pages + API as one serverless function) with **Supabase** (Postgres for accounts, study time, logs and materials; Storage for PDFs; Realtime for video signalling, chat, whiteboard and presence).

## Deploy (Vercel + Supabase)

1. **Supabase.** Create a project. Apply `supabase/migrations/20261212000000_init.sql`: the Supabase GitHub integration applies it, or paste it into *SQL Editor* and run it (safe to re-run). It creates the tables, functions and a private `materials` storage bucket.
   Keep *Realtime → Settings → Allow public access* **on** (rooms use broadcast/presence channels whose names only logged-in users get).
2. **Vercel.** *Add New → Project*, import this GitHub repo. The framework preset is *Other*; `vercel.json` sets the build. Add environment variables:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_SECRET_KEY` | Supabase *Project Settings → API Keys → Secret key* (or the legacy `service_role` key as `SUPABASE_SERVICE_ROLE_KEY`) |
   | `SUPABASE_PUBLISHABLE_KEY` | *Publishable key* (or the legacy `anon` key as `SUPABASE_ANON_KEY`) |
   | `GEMINI_API_KEY` | Google AI Studio key (optional: without it Focus AI gives built-in tips) |

   Optional: `GEMINI_MODELS`, `POINTS_PER_HOUR` (default 10), `APP_TIMEZONE` (default `Asia/Kolkata`, used for "today" and streaks).
3. Deploy. Every push to `main` redeploys.

Moving from the old `db.json` version? Put the Supabase keys in `.env` and run `node scripts/migrate-json.js` to import users, study time, logs and PDFs.

## Run locally

Requires **Node.js 20+** and a Supabase project (see above).

```bash
npm install
cp .env.example .env    # fill in the Supabase keys and your Gemini key
npm run dev             # http://localhost:3000
```

To test alone, open two browser windows logged in as different users in the same room.

If a Gemini model is busy (HTTP 503/429) or retired (404), the server tries the next one in `GEMINI_MODELS`. The key stays on the server: the browser only talks to `/api/bot`.

> **Networks:** the app uses free Google STUN servers, which work for most home and mobile networks. Strict college or office Wi-Fi may block peer-to-peer video; add a TURN server to `ICE` at the top of `public/js/room.js` if so.

## Files
```
lib/app.js               Express app: auth, rooms, heartbeat study clock, dashboard, materials, leaderboard, Gemini proxy
api/index.js             Vercel serverless entry (vercel.json rewrites every non-static path to it)
server.js                Local dev server (loads .env)
supabase/migrations/     Database schema, functions and storage bucket
scripts/build.js         Copies browser libraries from node_modules into public/ for the CDN
scripts/migrate-json.js  One-off import from the old db.json + uploads/
public/                  Landing page, login, CSS, client JS (served by the CDN)
public/js/rt.js          Room transport over Supabase Realtime (signalling, chat, whiteboard, presence)
public/js/room.js        Video, face timer, chat, Focus AI, leaderboard, controls
public/js/whiteboard.js  Excalidraw setup and sync
views/app.html, room.html  Logged-in pages (served only with a valid session)
```

## How the fair-points system works
* The server keeps the time. The room page sends a heartbeat every 15 s (and whenever your face appears or leaves) saying "present" or "away"; the server measures the seconds between heartbeats and credits at most 45 s per gap, so editing the on-screen clock or closing the tab earns nothing.
* Video frames are **never uploaded**. Face detection runs on your own device.
* Mesh video works well for up to about 6–8 people per room. Bigger groups need an SFU such as LiveKit or mediasoup.
