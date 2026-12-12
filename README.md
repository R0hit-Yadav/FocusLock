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

Data lives in `db.json` (users, daily study time, session logs, materials) and `uploads/` (PDFs). Both are git-ignored; back them up.

## Run it

Requires **Node.js 18+**.

```bash
npm install
cp .env.example .env    # then put your Gemini key in .env
npm start
# open http://localhost:3000
```

To test alone, open two browser windows with different names and the same room code.

### Configuration (`.env`)
```
GEMINI_API_KEY=...                 # required for Focus AI; without it the bot gives built-in study tips
GEMINI_MODELS=gemini-flash-latest,gemini-3-flash-preview,gemini-3.5-flash-lite   # optional, tried in order
POINTS_PER_HOUR=10
PORT=3000
```
If a model is busy (HTTP 503/429) or retired (404), the server automatically tries the next one in the list.
The key stays on the server: the browser only talks to `/api/bot`.

## Put it online
Browsers only allow the camera on **https** (or localhost), so deploy to a host with https, such as **Render**, **Railway** or **Fly.io**:
1. Push this folder to GitHub (`.env` is git-ignored, so the key is not uploaded).
2. Create a *Web Service*. Build command: `npm install`. Start command: `npm start`.
3. Add `GEMINI_API_KEY` as an environment variable.
4. Share `https://your-app.onrender.com/?room=your-room`.

> **Networks:** the app uses free Google STUN servers, which work for most home and mobile networks. Strict college or office Wi-Fi may block peer-to-peer video; add a TURN server to `ICE` at the top of `public/js/room.js` if so.

## Files
```
server.js                Express + Socket.IO: rooms, signalling, chat, whiteboard sync, timer, leaderboard, Gemini proxy
public/index.html        Landing page (join form, features, live leaderboard)
public/room.html         Study room UI
public/css/style.css     Design system: tokens, light/dark themes, components
public/js/theme.js       Light / dark theme switching
public/js/icons.js       SVG icon set
public/js/room.js        Video, face timer, chat, Focus AI, leaderboard, controls
public/js/whiteboard.js  Excalidraw setup and real-time sync
db.json, uploads/        Created automatically: accounts, study time, logs, uploaded PDFs
views/app.html, room.html  Logged-in pages (served only with a valid session)
```

## How the fair-points system works
* The server keeps the time. The browser only reports "present" or "away", and the server measures the seconds in between, so editing the on-screen clock does nothing.
* Video frames are **never uploaded**. Face detection runs on your own device.
* Users are identified by name, so the same name keeps its points across visits. Add a login system if you need to stop people using someone else's name.
* Mesh video works well for up to about 6–8 people per room. Bigger groups need an SFU such as LiveKit or mediasoup.
