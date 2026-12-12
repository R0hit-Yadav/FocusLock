// Original cozy study-desk illustration (inline SVG, themed through CSS classes in style.css).
// Usage: <div data-art></div>  ->  filled on load.
(() => {
  const svg = `
<svg class="art" viewBox="0 0 400 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="artBeam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="beam-a"/><stop offset="1" class="beam-b"/></linearGradient>
    <radialGradient id="artLamp" cx=".5" cy=".5" r=".5"><stop offset="0" class="lamp-a"/><stop offset="1" class="lamp-b"/></radialGradient>
  </defs>
  <rect class="a-wall" width="400" height="420"/>
  <!-- window -->
  <rect class="a-frame" x="34" y="40" width="150" height="150" rx="14"/>
  <rect class="a-sky" x="44" y="50" width="130" height="130" rx="8"/>
  <circle class="a-sun" cx="140" cy="88" r="22"/>
  <path class="a-cloud" d="M58 140c0-10 9-16 18-13 3-10 18-12 24-3 9-3 17 4 15 13 0 6-5 10-11 10H68c-6 0-10-3-10-7Z"/>
  <path class="a-frame" d="M107 50v130M44 115h130" stroke-width="6"/>
  <polygon fill="url(#artBeam)" points="44,50 174,50 330,330 150,330" opacity=".55"/>
  <!-- shelf + books -->
  <rect class="a-shelf" x="230" y="96" width="150" height="10" rx="4"/>
  <rect class="a-b1" x="242" y="52" width="14" height="44" rx="3"/>
  <rect class="a-b2" x="258" y="58" width="12" height="38" rx="3"/>
  <rect class="a-b3" x="272" y="48" width="16" height="48" rx="3"/>
  <rect class="a-b4" x="292" y="64" width="13" height="32" rx="3" transform="rotate(-12 298 80)"/>
  <circle class="a-pot2" cx="350" cy="84" r="12"/>
  <path class="a-leaf" d="M350 74c-10-12-4-26 2-28 4 8 6 18-2 28Zm2 0c8-10 20-10 24-6-6 6-14 8-24 6Z"/>
  <!-- plant on window sill -->
  <path class="a-pot" d="M190 232h44l-6 40h-32Z"/>
  <path class="a-leaf" d="M212 232c-22-14-30-42-22-56 14 8 24 30 22 56Zm0 0c4-26 18-48 34-52 4 18-12 42-34 52Zm0 0c-12-6-30-4-38 4 10 8 28 8 38-4Z"/>
  <circle class="a-flower" cx="190" cy="178" r="6"/><circle class="a-flower" cx="246" cy="182" r="5"/>
  <!-- lamp -->
  <circle fill="url(#artLamp)" cx="330" cy="210" r="90"/>
  <path class="a-lamp" d="M318 300v-58l28-26" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path class="a-shade" d="M330 196l40-16 10 32-40 16Z"/>
  <rect class="a-lamp-base" x="298" y="296" width="44" height="10" rx="5"/>
  <!-- desk -->
  <rect class="a-desk" x="0" y="300" width="400" height="120"/>
  <rect class="a-desk-edge" x="0" y="300" width="400" height="10"/>
  <!-- laptop -->
  <path class="a-laptop" d="M96 232h128a6 6 0 0 1 6 6v62H90v-62a6 6 0 0 1 6-6Z"/>
  <rect class="a-screen" x="100" y="242" width="120" height="52" rx="4"/>
  <rect class="a-screen-ui" x="108" y="250" width="44" height="6" rx="3"/>
  <rect class="a-screen-ui2" x="108" y="262" width="70" height="5" rx="2.5"/>
  <rect class="a-screen-ui2" x="108" y="272" width="56" height="5" rx="2.5"/>
  <circle class="a-screen-ui" cx="198" cy="276" r="10"/>
  <path class="a-laptop-base" d="M76 300h168l-10 12H86Z"/>
  <!-- books stack + papers -->
  <rect class="a-paper" x="20" y="318" width="70" height="46" rx="4" transform="rotate(-8 55 341)"/>
  <rect class="a-b3" x="268" y="322" width="90" height="14" rx="4"/>
  <rect class="a-b1" x="274" y="310" width="80" height="13" rx="4"/>
  <!-- mug -->
  <rect class="a-mug" x="248" y="270" width="30" height="32" rx="7"/>
  <path class="a-mug" d="M278 278c10 0 10 16 0 16" fill="none" stroke-width="5"/>
  <path class="a-steam" d="M256 262c-6-8 6-12 0-20M268 262c-6-8 6-12 0-20" fill="none" stroke-width="2.5" stroke-linecap="round"/>
  <!-- pencil -->
  <rect class="a-pencil" x="120" y="350" width="70" height="7" rx="3.5" transform="rotate(-14 155 353)"/>
  <!-- sleepy cat -->
  <path class="a-cat" d="M300 412c-8-34 4-56 34-58 8-14 10-22 12-30l10 14 10-14c2 10 0 22-4 30 22 10 26 34 18 58Z"/>
  <path class="a-cat-eye" d="M340 360q5 4 10 0M358 360q5 4 10 0" fill="none" stroke-width="2.4" stroke-linecap="round"/>
  <path class="a-cat" d="M376 400c20-6 26 8 18 14" fill="none" stroke-width="9" stroke-linecap="round"/>
  <!-- sparkles -->
  <path class="a-spark" d="M200 34l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"/>
  <path class="a-spark" d="M372 140l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>
  <path class="a-spark" d="M24 236l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>
</svg>`;
  window.FLArt = svg;
  const fill = () => document.querySelectorAll('[data-art]').forEach((el) => { if (!el.querySelector('svg.art')) el.insertAdjacentHTML('afterbegin', svg); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
