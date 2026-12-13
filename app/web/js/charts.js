function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function niceStep(max, count) {
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  const s = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return s * mag;
}

class TimeChart {
  constructor(el, opts) {
    this.el = el;
    this.opts = Object.assign({ minMax: 10, fmtY: v => String(Math.round(v)), fmtX: t => new Date(t).toTimeString().slice(0, 5), fmtTip: null, ticks: 4, empty: '' }, opts || {});
    this.canvas = document.createElement('canvas');
    el.appendChild(this.canvas);
    this.note = document.createElement('div');
    this.note.className = 'empty-note hidden';
    el.appendChild(this.note);
    this.data = { series: [], bands: [], marks: [], from: 0, to: 1 };
    this.hover = null;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(el);
    this.canvas.addEventListener('mousemove', e => this.onMove(e));
    this.canvas.addEventListener('mouseleave', () => { this.hover = null; this.hideTip(); this.draw(); });
  }

  set(d) {
    this.data = Object.assign({ series: [], bands: [], marks: [] }, d);
    this.draw();
  }

  layout() {
    const r = this.el.getBoundingClientRect();
    return { w: r.width, h: r.height, l: 48, r: 10, t: 10, b: 24 };
  }

  yMax() {
    let max = 0;
    for (const s of this.data.series) for (const p of s.data) if (p[1] != null && p[1] > max) max = p[1];
    max = Math.max(max * 1.12, this.opts.minMax);
    const step = niceStep(max, this.opts.ticks);
    return { max: Math.ceil(max / step) * step, step };
  }

  draw() {
    const L = this.layout();
    if (!L.w || !L.h) return;
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    if (c.width !== Math.round(L.w * dpr) || c.height !== Math.round(L.h * dpr)) { c.width = Math.round(L.w * dpr); c.height = Math.round(L.h * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, L.w, L.h);
    const has = this.data.series.some(s => s.data.some(p => p[1] != null));
    this.note.textContent = this.opts.empty;
    this.note.classList.toggle('hidden', has || !this.opts.empty);
    const { from, to } = this.data;
    const span = Math.max(1, to - from);
    const pw = L.w - L.l - L.r, ph = L.h - L.t - L.b;
    const { max, step } = this.yMax();
    const X = t => L.l + (t - from) / span * pw;
    const Y = v => L.t + ph - v / max * ph;
    this.scale = { X, Y, L, from, to, span, pw };
    const font = cssVar('--font-mono') || 'monospace';
    g.font = `11px ${font}`;
    g.textBaseline = 'middle';
    const faint = cssVar('--text-faint');
    const grid = cssVar('--border');
    for (const b of this.data.bands) {
      const x1 = Math.max(L.l, X(b.from)), x2 = Math.min(L.l + pw, X(b.to));
      if (x2 <= x1) continue;
      g.fillStyle = b.color;
      g.fillRect(x1, L.t, Math.max(1.5, x2 - x1), ph);
    }
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.fillStyle = faint;
    g.textAlign = 'right';
    for (let v = 0; v <= max + 1e-9; v += step) {
      const y = Math.round(Y(v)) + 0.5;
      g.beginPath(); g.moveTo(L.l, y); g.lineTo(L.l + pw, y); g.stroke();
      g.fillText(this.opts.fmtY(v), L.l - 8, y);
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const xt = Math.max(2, Math.floor(pw / 110));
    for (let i = 0; i <= xt; i++) {
      const t = from + span * i / xt;
      const x = X(t);
      const label = this.opts.fmtX(t);
      const w = g.measureText(label).width;
      const cx = Math.min(Math.max(x, L.l + w / 2), L.l + pw - w / 2);
      g.fillText(label, cx, L.t + ph + 7);
    }
    g.save();
    g.beginPath();
    g.rect(L.l, L.t - 2, pw, ph + 4);
    g.clip();
    for (const s of this.data.series) {
      g.strokeStyle = s.color;
      g.lineWidth = s.width || 1.6;
      g.lineJoin = 'round';
      if (s.fill) {
        g.fillStyle = s.fill;
        let open = false, lastX = 0;
        g.beginPath();
        for (const p of s.data) {
          if (p[1] == null) { if (open) { g.lineTo(lastX, Y(0)); g.closePath(); g.fill(); g.beginPath(); open = false; } continue; }
          const x = X(p[0]), y = Y(p[1]);
          if (!open) { g.moveTo(x, Y(0)); g.lineTo(x, y); open = true; } else g.lineTo(x, y);
          lastX = x;
        }
        if (open) { g.lineTo(lastX, Y(0)); g.closePath(); g.fill(); }
      }
      g.beginPath();
      let pen = false;
      for (const p of s.data) {
        if (p[1] == null) { pen = false; continue; }
        const x = X(p[0]), y = Y(p[1]);
        if (!pen) { g.moveTo(x, y); pen = true; } else g.lineTo(x, y);
      }
      g.stroke();
    }
    for (const m of this.data.marks) {
      const x = X(m.t);
      g.fillStyle = m.color;
      g.fillRect(x - 1, L.t, 2, 6);
    }
    g.restore();
    if (this.hover) {
      const x = X(this.hover);
      g.strokeStyle = faint;
      g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(Math.round(x) + 0.5, L.t); g.lineTo(Math.round(x) + 0.5, L.t + ph); g.stroke();
      g.setLineDash([]);
      for (const s of this.data.series) {
        const p = this.nearest(s.data, this.hover);
        if (!p || p[1] == null) continue;
        g.fillStyle = s.color;
        g.beginPath(); g.arc(X(p[0]), Y(p[1]), 3.5, 0, Math.PI * 2); g.fill();
      }
    }
  }

  nearest(data, t) {
    if (!data.length) return null;
    let lo = 0, hi = data.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (data[mid][0] < t) lo = mid; else hi = mid;
    }
    const p = Math.abs(data[lo][0] - t) <= Math.abs(data[hi][0] - t) ? data[lo] : data[hi];
    const gap = this.data.series.length && data.length > 1 ? (data[data.length - 1][0] - data[0][0]) / data.length * 3 : Infinity;
    return Math.abs(p[0] - t) <= Math.max(gap, 1500) ? p : null;
  }

  onMove(e) {
    if (!this.scale) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const { L, from, span, pw } = this.scale;
    if (x < L.l || x > L.l + pw) { this.hover = null; this.hideTip(); this.draw(); return; }
    this.hover = from + (x - L.l) / pw * span;
    this.draw();
    const rows = [];
    for (const s of this.data.series) {
      const p = this.nearest(s.data, this.hover);
      rows.push(`<div class="r"><i style="background:${s.color}"></i>${esc(s.name)}: <b>${p && p[1] != null ? esc(this.opts.fmtY(p[1], true)) : '-'}</b></div>`);
    }
    const band = this.data.bands.find(b => this.hover >= b.from && this.hover <= b.to && b.label);
    if (band) rows.push(`<div class="r"><i style="background:${band.solid || band.color}"></i>${esc(band.label)}</div>`);
    showTip(`<div class="h">${esc(new Date(this.hover).toLocaleTimeString())}</div>${rows.join('')}`, e.clientX, e.clientY);
  }

  hideTip() {
    hideTip();
  }
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showTip(html, x, y) {
  const tip = document.getElementById('tip');
  tip.innerHTML = html;
  tip.classList.remove('hidden');
  const r = tip.getBoundingClientRect();
  let left = x + 14, top = y + 14;
  if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.max(8, top) + 'px';
}

function hideTip() {
  document.getElementById('tip').classList.add('hidden');
}
