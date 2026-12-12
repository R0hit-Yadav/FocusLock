// Tiny SVG chart kit for the dashboard. Single-series charts only (identity comes from titles/labels,
// never colour alone). Thin marks, 4px rounded data ends, hairline grid, hover tooltip on every mark.
window.Charts = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent && parent.appendChild(e); return e; };

  let tip;
  function showTip(html, x, y) {
    if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.appendChild(tip); }
    tip.innerHTML = html; tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.classList.add('show');
  }
  const hideTip = () => tip && tip.classList.remove('show');

  // rounded-top bar path (square at the baseline)
  function barPath(x, y, w, h, r = 4) {
    if (h <= 0) return '';
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  /** Column chart. data: [{label, value, tip}] */
  function columns(host, data, { height = 220, fmt = (v) => v, refValue = null, refLabel = '', labelEvery = 1 } = {}) {
    host.innerHTML = '';
    const W = host.clientWidth || 600, H = height, padL = 34, padR = 8, padT = 10, padB = 24;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img' }, host);
    const max = niceMax(Math.max(...data.map((d) => d.value), refValue || 0));
    const iw = W - padL - padR, ih = H - padT - padB;
    const g = el('g', { class: 'grid' }, svg);
    for (let i = 0; i <= 4; i++) {
      const y = padT + ih - (ih * i) / 4;
      el('line', { x1: padL, x2: W - padR, y1: y, y2: y }, g);
      const t = el('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end' }, svg); t.textContent = fmt((max * i) / 4, true);
    }
    const band = iw / data.length, bw = Math.min(24, Math.max(3, band - 2));
    data.forEach((d, i) => {
      const x = padL + i * band + (band - bw) / 2;
      const h = (d.value / max) * ih;
      const bar = el('path', { class: 'bar', d: barPath(x, padT + ih - h, bw, h) }, svg);
      if ((i % labelEvery === 0 && data.length - 1 - i >= labelEvery / 2) || i === data.length - 1) { const t = el('text', { x: x + bw / 2, y: H - 6, 'text-anchor': 'middle' }, svg); t.textContent = d.label; }
      const hit = el('rect', { class: 'hit', x: padL + i * band, y: padT, width: band, height: ih }, svg);
      hit.addEventListener('mousemove', (e) => { svg.querySelectorAll('.bar').forEach((b) => b.classList.toggle('dim', b !== bar)); showTip(d.tip, e.clientX, e.clientY); });
      hit.addEventListener('mouseleave', () => { svg.querySelectorAll('.bar').forEach((b) => b.classList.remove('dim')); hideTip(); });
    });
    if (refValue) {
      const y = padT + ih - (refValue / max) * ih;
      el('line', { class: 'ref', x1: padL, x2: W - padR, y1: y, y2: y }, svg);
      const t = el('text', { class: 'ref-label', x: padL + 6, y: y - 6, 'text-anchor': 'start' }, svg); t.textContent = refLabel;
    }
  }

  /** Line chart with markers. data: [{label, value, tip}], fixed domain [lo, hi] */
  function line(host, data, { height = 200, lo = 0, hi = 5, ticks = [1, 2, 3, 4, 5] } = {}) {
    host.innerHTML = '';
    const W = host.clientWidth || 500, H = height, padL = 26, padR = 14, padT = 12, padB = 24;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img' }, host);
    const iw = W - padL - padR, ih = H - padT - padB;
    const X = (i) => padL + (data.length === 1 ? iw / 2 : (i * iw) / (data.length - 1));
    const Y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;
    const g = el('g', { class: 'grid' }, svg);
    ticks.forEach((v) => { el('line', { x1: padL, x2: W - padR, y1: Y(v), y2: Y(v) }, g); const t = el('text', { x: padL - 8, y: Y(v) + 4, 'text-anchor': 'end' }, svg); t.textContent = v; });
    const pts = data.map((d, i) => [X(i), Y(d.value)]);
    if (pts.length > 1) {
      el('path', { class: 'area', d: `M${pts[0][0]},${Y(lo)}L${pts.map((p) => p.join(',')).join('L')}L${pts[pts.length - 1][0]},${Y(lo)}Z` }, svg);
      el('path', { class: 'line', d: 'M' + pts.map((p) => p.join(',')).join('L') }, svg);
    }
    const step = Math.ceil(data.length / 6);
    data.forEach((d, i) => {
      el('circle', { class: 'dot', cx: pts[i][0], cy: pts[i][1], r: 4.5 }, svg);
      if (i % step === 0 || i === data.length - 1) { const t = el('text', { x: pts[i][0], y: H - 6, 'text-anchor': 'middle' }, svg); t.textContent = d.label; }
      const hit = el('circle', { class: 'hit', cx: pts[i][0], cy: pts[i][1], r: 14 }, svg);
      hit.addEventListener('mousemove', (e) => showTip(d.tip, e.clientX, e.clientY));
      hit.addEventListener('mouseleave', hideTip);
    });
    // label the latest value only
    const last = data[data.length - 1];
    if (last) { const t = el('text', { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] - 10, 'text-anchor': 'end', style: 'fill:var(--text);font-size:12px' }, svg); t.textContent = last.value; }
  }

  /** Horizontal ranked bars in HTML. rows: [{name, sub, value, display, tip}] */
  function hbars(host, rows) {
    const max = Math.max(1, ...rows.map((r) => r.value));
    host.innerHTML = `<div class="hbars">${rows.map((r) => `
      <div class="hbar" data-tip="${r.tip.replace(/"/g, '&quot;')}">
        <span class="nm">${r.name}${r.sub ? `<small>${r.sub}</small>` : ''}</span><span class="v">${r.display}</span>
        <span class="track"><span style="width:0" data-w="${(r.value / max * 100).toFixed(1)}%"></span></span>
      </div>`).join('')}</div>`;
    requestAnimationFrame(() => host.querySelectorAll('.track span').forEach((s) => s.style.width = s.dataset.w));
    host.querySelectorAll('.hbar').forEach((h) => {
      h.addEventListener('mousemove', (e) => showTip(h.dataset.tip, e.clientX, e.clientY));
      h.addEventListener('mouseleave', hideTip);
    });
  }

  /** Calendar heatmap (weeks as columns, Mon..Sun rows). days: [{date, value, tip}] oldest first */
  function heatmap(host, days, levels) {
    const first = new Date(days[0].date + 'T00:00:00');
    const pad = (first.getDay() + 6) % 7;
    const cells = Array(pad).fill('<i class="future"></i>');
    days.forEach((d) => {
      const l = d.value <= 0 ? 0 : levels.findIndex((t) => d.value < t);
      cells.push(`<i data-l="${l < 0 ? 4 : l}" data-tip="${d.tip.replace(/"/g, '&quot;')}"></i>`);
    });
    host.innerHTML = `<div class="heat" style="grid-template-columns:repeat(${Math.ceil(cells.length / 7)}, 1fr)">${cells.join('')}</div>`;
    host.querySelectorAll('i[data-tip]').forEach((c) => {
      c.addEventListener('mousemove', (e) => showTip(c.dataset.tip, e.clientX, e.clientY));
      c.addEventListener('mouseleave', hideTip);
    });
  }

  return { columns, line, hbars, heatmap, hideTip };
})();
