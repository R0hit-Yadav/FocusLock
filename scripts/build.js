// Vercel build step: copy the browser libraries from node_modules into public/ so the CDN serves them.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const copies = {
  'react/umd': 'public/vendor/react',
  'react-dom/umd': 'public/vendor/react-dom',
  '@excalidraw/excalidraw/dist': 'public/vendor/excalidraw',
  '@vladmandic/face-api/dist': 'public/vendor/faceapi',
  '@supabase/supabase-js/dist/umd': 'public/vendor/supabase',
  '@vladmandic/face-api/model': 'public/models',
};
for (const [from, to] of Object.entries(copies)) {
  fs.rmSync(path.join(root, to), { recursive: true, force: true });
  fs.cpSync(path.join(root, 'node_modules', from), path.join(root, to), { recursive: true });
  console.log('copied', from, '->', to);
}
