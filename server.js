// Local development server. On Vercel, api/index.js serves the same app as a serverless function.
const fs = require('fs');
const path = require('path');

// tiny .env loader (no dependency)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* no .env */ }

const app = require('./lib/app');
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`FocusLock running on http://localhost:${PORT} · AI coach: ${process.env.GEMINI_API_KEY ? 'Gemini' : 'offline tips'}`));
