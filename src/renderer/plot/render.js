// Canvas renderer for the plot views. Pure functions: draw(ctx, geometry, engine, cfg, viewState).

export function niceTicks(min, max, count = 6) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export function fmt(v, span) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e7 || a < 1e-4)) return v.toExponential(2);
  const d = span == null ? (a >= 100 ? 1 : a >= 1 ? 3 : 4) : Math.max(0, Math.min(6, Math.ceil(-Math.log10(span / 10))));
  return v.toFixed(d);
}

export function fmtX(v, mode, span) {
  if (mode !== 'time') return Math.round(v).toString();
  const s = v / 1000;
  return span != null && span < 2000 ? s.toFixed(3) + 's' : span != null && span < 20000 ? s.toFixed(2) + 's' : s.toFixed(1) + 's';
}

export function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = (k) => cs.getPropertyValue(k).trim();
  return { bg: g('--bg1'), grid: g('--line'), grid2: g('--line2'), text: g('--fg2'), text0: g('--fg0'), panel: g('--bg2'), accent: g('--accent') };
}

export const PAD = { l: 58, r: 12, t: 10, b: 24 };

// ---------------- helpers ----------------
function visibleChannels(engine) { return engine.order.filter((c) => c.visible && c.series.len); }
const sv = (ch, v) => v * ch.scale + ch.offset;

// X range of the waveform window
export function xWindow(engine, cfg, vs) {
  const mode = cfg.xMode;
  const span = (vs.span && vs.span[mode]) || (mode === 'time' ? cfg.spanTime : cfg.span);
  let latest = -Infinity, first = Infinity;
  for (const ch of visibleChannels(engine)) {
    latest = Math.max(latest, ch.series.x(ch.series.len - 1, mode));
    first = Math.min(first, ch.series.x(0, mode));
  }
  if (!Number.isFinite(latest)) { latest = 0; first = 0; }
  if (vs.follow) {
    // grow from the left until the window is full, then scroll
    const x0 = Math.max(first, latest - span);
    return { x0, x1: x0 + span, span, latest };
  }
  return { x0: vs.x0, x1: vs.x0 + span, span, latest };
}

// ---------------- waveform ----------------
export function drawWave(ctx, W, H, engine, cfg, vs, th) {
  const mode = cfg.xMode;
  const { x0, x1 } = xWindow(engine, cfg, vs);
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  const chans = visibleChannels(engine);
  const cols = Math.max(1, Math.floor(pw));
  const xs = (x) => PAD.l + ((x - x0) / (x1 - x0 || 1)) * pw;

  // pass 1: decimate into columns and compute Y range
  let ymin = Infinity, ymax = -Infinity;
  const plans = [];
  for (const ch of chans) {
    let cmin_ = Infinity, cmax_ = -Infinity;
    const s = ch.series;
    let i0 = Math.max(0, s.lowerBound(x0, mode) - 1);
    let i1 = Math.min(s.len - 1, s.lowerBound(x1, mode));
    if (i1 < i0) continue;
    const n = i1 - i0 + 1;
    if (n > cols * 2) {
      const cmin = new Float64Array(cols).fill(Infinity), cmax = new Float64Array(cols).fill(-Infinity);
      const cfst = new Float64Array(cols).fill(NaN), clst = new Float64Array(cols);
      for (let i = i0; i <= i1; i++) {
        const x = s.x(i, mode);
        let c = Math.floor(((x - x0) / (x1 - x0 || 1)) * cols);
        if (c < 0 || c >= cols) continue;
        const v = sv(ch, s.val(i));
        if (!Number.isFinite(v)) continue;
        if (v < cmin[c]) cmin[c] = v;
        if (v > cmax[c]) cmax[c] = v;
        if (Number.isNaN(cfst[c])) cfst[c] = v;
        clst[c] = v;
      }
      for (let c = 0; c < cols; c++) if (cmin[c] !== Infinity) { if (cmin[c] < cmin_) cmin_ = cmin[c]; if (cmax[c] > cmax_) cmax_ = cmax[c]; }
      plans.push({ ch, dec: { cmin, cmax, cfst, clst }, ymin: cmin_, ymax: cmax_ });
    } else {
      for (let i = i0; i <= i1; i++) {
        const x = s.x(i, mode);
        if (x < x0 || x > x1) continue;
        const v = sv(ch, s.val(i));
        if (!Number.isFinite(v)) continue;
        if (v < cmin_) cmin_ = v;
        if (v > cmax_) cmax_ = v;
      }
      plans.push({ ch, i0, i1, ymin: cmin_, ymax: cmax_ });
    }
    if (cmin_ < ymin) ymin = cmin_;
    if (cmax_ > ymax) ymax = cmax_;
  }
  const autoRange = (lo, hi) => {
    if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
    if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
    const pad = (hi - lo) * 0.08;
    return [lo - pad, hi + pad];
  };
  const stack = !!cfg.stack && plans.length > 1;
  let y0, y1;
  if (vs.yAuto || !Number.isFinite(vs.y0) || stack) {
    [y0, y1] = autoRange(ymin, ymax);
    vs.autoY = [y0, y1];
  } else { y0 = vs.y0; y1 = vs.y1; }
  // per-channel Y mapping (shared axis, or one lane per channel when stacked)
  const laneH = stack ? ph / plans.length : ph;
  plans.forEach((p, k) => {
    if (stack) {
      const [a, b] = autoRange(p.ymin, p.ymax);
      const top = PAD.t + k * laneH + 3, hgt = laneH - 6;
      p.lane = { top: PAD.t + k * laneH, h: laneH, a, b };
      p.ys = (v) => top + (1 - (v - a) / (b - a || 1)) * hgt;
    } else p.ys = (v) => PAD.t + (1 - (v - y0) / (y1 - y0 || 1)) * ph;
  });
  const ys = (v) => PAD.t + (1 - (v - y0) / (y1 - y0 || 1)) * ph;

  drawAxes(ctx, W, H, x0, x1, y0, y1, th, (v) => fmtX(v, mode, x1 - x0), (v) => fmt(v, y1 - y0), stack);
  if (stack) {
    ctx.save();
    ctx.font = '10.5px ' + FONT; ctx.textAlign = 'right';
    plans.forEach((p, k) => {
      const L = p.lane;
      if (k) { ctx.strokeStyle = th.grid2; ctx.beginPath(); ctx.moveTo(PAD.l, Math.round(L.top) + 0.5); ctx.lineTo(PAD.l + pw, Math.round(L.top) + 0.5); ctx.stroke(); }
      ctx.fillStyle = p.ch.color;
      ctx.textBaseline = 'top'; ctx.fillText(fmt(L.b, L.b - L.a), PAD.l - 6, L.top + 2);
      ctx.textBaseline = 'bottom'; ctx.fillText(fmt(L.a, L.b - L.a), PAD.l - 6, L.top + L.h - 2);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.globalAlpha = 0.8;
      ctx.fillText(p.ch.alias || p.ch.name, PAD.l + 6, L.top + 3); ctx.globalAlpha = 1; ctx.textAlign = 'right';
    });
    ctx.restore();
  }

  // pass 2: draw
  ctx.save();
  ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip();
  ctx.lineWidth = cfg.lineWidth || 1.5;
  ctx.lineJoin = 'round';
  for (const p of plans) {
    const { ch } = p;
    const ys = p.ys;
    ctx.strokeStyle = ch.color;
    ctx.beginPath();
    let started = false;
    if (p.dec) {
      const { cmin, cmax, cfst, clst } = p.dec;
      for (let c = 0; c < cols; c++) {
        if (cmin[c] === Infinity) continue;
        const X = PAD.l + c + 0.5;
        if (!started) { ctx.moveTo(X, ys(cfst[c])); started = true; } else ctx.lineTo(X, ys(cfst[c]));
        ctx.lineTo(X, ys(cmin[c])); ctx.lineTo(X, ys(cmax[c])); ctx.lineTo(X, ys(clst[c]));
      }
      ctx.stroke();
    } else {
      const s = ch.series;
      const pts = [];
      for (let i = p.i0; i <= p.i1; i++) {
        const v = sv(ch, s.val(i));
        if (!Number.isFinite(v)) { started = false; continue; }
        const X = xs(s.x(i, mode)), Y = ys(v);
        if (!started) { ctx.moveTo(X, Y); started = true; } else ctx.lineTo(X, Y);
        pts.push(X, Y);
      }
      ctx.stroke();
      const sparse = pts.length / 2 < pw / 8;
      if (cfg.markers || sparse) {
        ctx.fillStyle = ch.color;
        for (let k = 0; k < pts.length; k += 2) { ctx.beginPath(); ctx.arc(pts[k], pts[k + 1], sparse ? 2.4 : 1.8, 0, Math.PI * 2); ctx.fill(); }
      }
    }
  }
  ctx.restore();

  // measurement cursors
  const cur = vs.cursors || [];
  cur.forEach((cx, i) => {
    if (cx < x0 || cx > x1) return;
    const X = Math.round(xs(cx)) + 0.5;
    ctx.save();
    ctx.strokeStyle = i ? '#f5b83d' : '#22d3ee'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X, PAD.t); ctx.lineTo(X, PAD.t + ph); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = ctx.strokeStyle; ctx.font = '600 11px ' + FONT;
    ctx.fillText(i ? 'B' : 'A', X + 4, PAD.t + 12);
    ctx.restore();
  });

  // box-zoom rectangle
  if (vs.box) {
    const b = vs.box;
    ctx.save(); ctx.fillStyle = 'rgba(91,140,255,.15)'; ctx.strokeStyle = th.accent || '#5b8cff';
    ctx.fillRect(b.x, b.y, b.w, b.h); ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h); ctx.restore();
  }

  // hover crosshair + tooltip
  const hover = [];
  if (vs.mouse && vs.mouse.x >= PAD.l && vs.mouse.x <= PAD.l + pw && vs.mouse.y >= PAD.t && vs.mouse.y <= PAD.t + ph && !vs.dragging) {
    const mx = x0 + ((vs.mouse.x - PAD.l) / pw) * (x1 - x0);
    ctx.save();
    ctx.strokeStyle = th.text; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(vs.mouse.x) + 0.5, PAD.t); ctx.lineTo(Math.round(vs.mouse.x) + 0.5, PAD.t + ph); ctx.stroke();
    ctx.globalAlpha = 1;
    for (const p of plans) {
      const { ch } = p;
      const s = ch.series;
      let i = s.lowerBound(mx, mode);
      if (i >= s.len) i = s.len - 1;
      if (i > 0 && Math.abs(s.x(i - 1, mode) - mx) < Math.abs(s.x(i, mode) - mx)) i--;
      if (i < 0) continue;
      const v = sv(ch, s.val(i));
      const X = xs(s.x(i, mode)), Y = p.ys(v);
      if (X < PAD.l - 2 || X > PAD.l + pw + 2) continue;
      ctx.fillStyle = ch.color; ctx.beginPath(); ctx.arc(X, Y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = th.panel; ctx.lineWidth = 1.5; ctx.stroke();
      hover.push({ ch, v, x: s.x(i, mode) });
    }
    ctx.restore();
    tooltip(ctx, W, H, vs.mouse.x, vs.mouse.y, fmtX(mx, mode, x1 - x0), hover.map((h) => [h.ch.color, h.ch.alias || h.ch.name, fmt(h.v)]), th);
  }

  // cursor measurement panel
  if (cur.length === 2) {
    const [a, b] = cur;
    const dx = b - a;
    const rows = [['', 'Δx', mode === 'time' ? `${(dx / 1000).toFixed(4)} s` : `${Math.round(dx)} 点`]];
    if (mode === 'time' && dx) rows.push(['', '1/Δx', `${(1000 / Math.abs(dx)).toFixed(3)} Hz`]);
    for (const ch of chans.slice(0, 8)) {
      const va = valueAt(ch, a, mode), vb = valueAt(ch, b, mode);
      rows.push([ch.color, 'Δ' + (ch.alias || ch.name), fmt(vb - va)]);
    }
    infoBox(ctx, PAD.l + 8, PAD.t + 8, rows, th);
  }
  return { x0, x1, y0, y1, pw, ph };
}

function valueAt(ch, x, mode) {
  const s = ch.series;
  let i = Math.min(s.len - 1, s.lowerBound(x, mode));
  if (i < 0) return NaN;
  return sv(ch, s.val(i));
}

const FONT = '"Cascadia Mono", Consolas, monospace';

function drawAxes(ctx, W, H, x0, x1, y0, y1, th, fx, fy, noY) {
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
  ctx.font = '11px ' + FONT;
  ctx.lineWidth = 1;
  ctx.strokeStyle = th.grid; ctx.fillStyle = th.text;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  if (!noY) for (const v of niceTicks(y0, y1, Math.max(2, Math.floor(ph / 42)))) {
    const Y = Math.round(PAD.t + (1 - (v - y0) / (y1 - y0)) * ph) + 0.5;
    ctx.beginPath(); ctx.moveTo(PAD.l, Y); ctx.lineTo(PAD.l + pw, Y); ctx.stroke();
    ctx.fillText(fy(v), PAD.l - 6, Y);
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const v of niceTicks(x0, x1, Math.max(2, Math.floor(pw / 90)))) {
    const X = Math.round(PAD.l + ((v - x0) / (x1 - x0)) * pw) + 0.5;
    ctx.beginPath(); ctx.moveTo(X, PAD.t); ctx.lineTo(X, PAD.t + ph); ctx.stroke();
    ctx.fillText(fx(v), X, PAD.t + ph + 5);
  }
  // zero line
  if (!noY && y0 < 0 && y1 > 0) {
    const Y = Math.round(PAD.t + (1 - (0 - y0) / (y1 - y0)) * ph) + 0.5;
    ctx.strokeStyle = th.grid2; ctx.beginPath(); ctx.moveTo(PAD.l, Y); ctx.lineTo(PAD.l + pw, Y); ctx.stroke();
  }
  ctx.strokeStyle = th.grid2; ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, pw, ph);
}

function tooltip(ctx, W, H, mx, my, title, rows, th) {
  if (!rows.length) return;
  ctx.save();
  ctx.font = '11.5px ' + FONT;
  const lw = Math.max(ctx.measureText(title).width, ...rows.map((r) => ctx.measureText(r[1] + '  ' + r[2]).width)) + 30;
  const lh = 17, h = (rows.length + 1) * lh + 10;
  let x = mx + 14, y = my + 14;
  if (x + lw > W - 4) x = mx - lw - 14;
  if (y + h > H - 4) y = Math.max(4, H - h - 4);
  roundRect(ctx, x, y, lw, h, 7);
  ctx.fillStyle = th.panel; ctx.globalAlpha = 0.94; ctx.fill(); ctx.globalAlpha = 1;
  ctx.strokeStyle = th.grid2; ctx.stroke();
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillStyle = th.text; ctx.fillText(title, x + 10, y + 5 + lh / 2);
  rows.forEach((r, i) => {
    const Y = y + 5 + lh * (i + 1) + lh / 2;
    ctx.fillStyle = r[0]; ctx.fillRect(x + 10, Y - 4, 8, 8);
    ctx.fillStyle = th.text0; ctx.fillText(r[1], x + 24, Y);
    ctx.textAlign = 'right'; ctx.fillText(r[2], x + lw - 10, Y); ctx.textAlign = 'left';
  });
  ctx.restore();
}

function infoBox(ctx, x, y, rows, th) {
  ctx.save();
  ctx.font = '11.5px ' + FONT;
  const w = Math.max(...rows.map((r) => ctx.measureText(r[1] + '   ' + r[2]).width)) + 34;
  const lh = 17, h = rows.length * lh + 10;
  roundRect(ctx, x, y, w, h, 7);
  ctx.fillStyle = th.panel; ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = th.grid2; ctx.stroke();
  ctx.textBaseline = 'middle';
  rows.forEach((r, i) => {
    const Y = y + 5 + lh * i + lh / 2;
    if (r[0]) { ctx.fillStyle = r[0]; ctx.fillRect(x + 10, Y - 4, 8, 8); }
    ctx.fillStyle = th.text0; ctx.textAlign = 'left'; ctx.fillText(r[1], x + 24, Y);
    ctx.textAlign = 'right'; ctx.fillText(r[2], x + w - 10, Y);
  });
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ---------------- samples of the current window ----------------
function windowSamples(engine, cfg, vs, ch) {
  const { x0, x1 } = xWindow(engine, cfg, vs);
  const s = ch.series, mode = cfg.xMode;
  const i0 = s.lowerBound(x0, mode), i1 = Math.min(s.len - 1, s.lowerBound(x1, mode));
  return { s, i0, i1 };
}

// ---------------- XY ----------------
export function drawXY(ctx, W, H, engine, cfg, vs, th) {
  const chans = visibleChannels(engine);
  const xc = engine.channels.get(cfg.xyX) || chans[0];
  const ys_ = chans.filter((c) => c !== xc);
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  const sets = [];
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  if (xc) {
    for (const ch of ys_) {
      const { s, i0, i1 } = windowSamples(engine, cfg, vs, ch);
      const pts = [];
      const stride = Math.max(1, Math.floor((i1 - i0 + 1) / 20000));
      for (let i = i0; i <= i1; i += stride) {
        const n = s.x(i, 'index');
        const j = xc.series.lowerBound(n, 'index');
        if (j >= xc.series.len || xc.series.x(j, 'index') !== n) continue;
        const X = sv(xc, xc.series.val(j)), Y = sv(ch, s.val(i));
        if (!Number.isFinite(X) || !Number.isFinite(Y)) continue;
        pts.push(X, Y);
        if (X < xmin) xmin = X; if (X > xmax) xmax = X; if (Y < ymin) ymin = Y; if (Y > ymax) ymax = Y;
      }
      sets.push({ ch, pts });
    }
  }
  if (!Number.isFinite(xmin)) { xmin = -1; xmax = 1; ymin = -1; ymax = 1; }
  const px = (xmax - xmin) * 0.06 || 1, py = (ymax - ymin) * 0.06 || 1;
  const x0 = xmin - px, x1 = xmax + px, y0 = ymin - py, y1 = ymax + py;
  drawAxes(ctx, W, H, x0, x1, y0, y1, th, (v) => fmt(v, x1 - x0), (v) => fmt(v, y1 - y0));
  ctx.save(); ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip();
  for (const { ch, pts } of sets) {
    ctx.strokeStyle = ch.color; ctx.lineWidth = cfg.lineWidth || 1.5; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (let k = 0; k < pts.length; k += 2) {
      const X = PAD.l + ((pts[k] - x0) / (x1 - x0)) * pw, Y = PAD.t + (1 - (pts[k + 1] - y0) / (y1 - y0)) * ph;
      k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.stroke(); ctx.globalAlpha = 1;
    if (pts.length) {
      const k = pts.length - 2;
      ctx.fillStyle = ch.color; ctx.beginPath();
      ctx.arc(PAD.l + ((pts[k] - x0) / (x1 - x0)) * pw, PAD.t + (1 - (pts[k + 1] - y0) / (y1 - y0)) * ph, 4, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
  label(ctx, `X = ${xc ? xc.alias || xc.name : '（无通道）'}`, PAD.l + 8, PAD.t + 8, th);
  if (!ys_.length) center(ctx, W, H, '至少需要两个可见通道（一个作为 X）', th);
}

// ---------------- bar ----------------
export function drawBar(ctx, W, H, engine, cfg, vs, th) {
  const chans = visibleChannels(engine);
  const vals = chans.map((c) => sv(c, c.series.last()));
  let lo = Math.min(0, ...vals.filter(Number.isFinite)), hi = Math.max(0, ...vals.filter(Number.isFinite));
  if (lo === hi) hi = lo + 1;
  const pad = (hi - lo) * 0.1; lo -= lo < 0 ? pad : 0; hi += pad;
  drawAxes(ctx, W, H, 0, Math.max(1, chans.length), lo, hi, th, () => '', (v) => fmt(v, hi - lo));
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  const bw = pw / Math.max(1, chans.length);
  const ys = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * ph;
  ctx.font = '11px ' + FONT; ctx.textAlign = 'center';
  chans.forEach((ch, i) => {
    const v = vals[i];
    const x = PAD.l + i * bw + bw * 0.18, w = bw * 0.64;
    const yA = ys(Math.max(0, v)), yB = ys(Math.min(0, v));
    ctx.fillStyle = ch.color; ctx.globalAlpha = 0.85;
    ctx.fillRect(x, yA, w, Math.max(1, yB - yA)); ctx.globalAlpha = 1;
    ctx.fillStyle = th.text0; ctx.textBaseline = 'bottom'; ctx.fillText(fmt(v), x + w / 2, yA - 3);
    ctx.fillStyle = th.text; ctx.textBaseline = 'top'; ctx.fillText(ch.alias || ch.name, x + w / 2, PAD.t + ph + 5);
  });
}

// ---------------- spectrum ----------------
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar; im[i + k] += ai;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export function spectrum(ch, N, endX, mode) {
  const s = ch.series;
  if (s.len < 8) return null;
  let end = endX == null ? s.len - 1 : Math.min(s.len - 1, s.lowerBound(endX, mode));
  let n = 1 << Math.floor(Math.log2(Math.min(N, end + 1)));
  if (n < 8) return null;
  const start = end - n + 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += s.val(start + i);
  mean /= n;
  for (let i = 0; i < n; i++) re[i] = (s.val(start + i) - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))) * ch.scale;
  fft(re, im);
  const dt = (s.x(end, 'time') - s.x(start, 'time')) / (n - 1); // ms per sample
  const fs = dt > 0 ? 1000 / dt : 0;
  const mag = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) mag[k] = (Math.hypot(re[k], im[k]) * 4) / n; // x2 one-sided, x2 Hann gain
  let pk = 1; for (let k = 2; k < mag.length; k++) if (mag[k] > mag[pk]) pk = k;
  return { mag, fs, n, peak: pk, peakHz: fs ? (pk * fs) / n : pk / n };
}

export function drawFFT(ctx, W, H, engine, cfg, vs, th) {
  const chans = visibleChannels(engine);
  const { x1 } = xWindow(engine, cfg, vs);
  const specs = chans.map((ch) => ({ ch, sp: spectrum(ch, cfg.fftSize || 1024, vs.follow ? null : x1, cfg.xMode) })).filter((x) => x.sp);
  const fs = specs.length ? specs[0].sp.fs : 0;
  const fmax = fs ? fs / 2 : 0.5;
  const db = cfg.fftDb !== false;
  const conv = (m) => (db ? 20 * Math.log10(m + 1e-12) : m);
  let lo = Infinity, hi = -Infinity;
  for (const { sp } of specs) for (let k = 1; k < sp.mag.length; k++) { const v = conv(sp.mag[k]); if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!Number.isFinite(lo)) { lo = db ? -100 : 0; hi = db ? 0 : 1; }
  if (db) lo = Math.max(lo, hi - 120);
  hi += (hi - lo) * 0.08 || 1;
  drawAxes(ctx, W, H, 0, fmax, lo, hi, th, (v) => (fs ? fmt(v, fmax) + 'Hz' : fmt(v, fmax)), (v) => fmt(v, hi - lo) + (db ? 'dB' : ''));
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  ctx.save(); ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip();
  const rows = [];
  for (const { ch, sp } of specs) {
    ctx.strokeStyle = ch.color; ctx.lineWidth = cfg.lineWidth || 1.5; ctx.beginPath();
    for (let k = 0; k < sp.mag.length; k++) {
      const f = sp.fs ? (k * sp.fs) / sp.n : k / sp.n;
      const X = PAD.l + (f / fmax) * pw, Y = PAD.t + (1 - (conv(sp.mag[k]) - lo) / (hi - lo)) * ph;
      k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.stroke();
    rows.push([ch.color, ch.alias || ch.name, `峰值 ${sp.fs ? sp.peakHz.toFixed(3) + ' Hz' : sp.peakHz.toFixed(4) + ' /点'}`]);
  }
  ctx.restore();
  if (rows.length) infoBox(ctx, W - PAD.r - 230, PAD.t + 8, [['', `N=${specs[0].sp.n}`, fs ? `fs≈${fs.toFixed(1)} Hz` : '（无时间基）'], ...rows.slice(0, 8)], th);
  else center(ctx, W, H, '数据不足（至少 8 个采样点）', th);
}

// ---------------- histogram ----------------
export function drawHist(ctx, W, H, engine, cfg, vs, th) {
  const chans = visibleChannels(engine);
  const bins = Math.max(5, Math.min(200, cfg.histBins || 40));
  const data = [];
  let lo = Infinity, hi = -Infinity;
  for (const ch of chans) {
    const { s, i0, i1 } = windowSamples(engine, cfg, vs, ch);
    const arr = [];
    for (let i = i0; i <= i1; i++) { const v = sv(ch, s.val(i)); if (Number.isFinite(v)) { arr.push(v); if (v < lo) lo = v; if (v > hi) hi = v; } }
    data.push({ ch, arr });
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (lo === hi) { lo -= 0.5; hi += 0.5; }
  const counts = data.map(({ arr }) => { const c = new Array(bins).fill(0); for (const v of arr) c[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins))]++; return c; });
  const cmax = Math.max(1, ...counts.flat());
  drawAxes(ctx, W, H, lo, hi, 0, cmax * 1.1, th, (v) => fmt(v, hi - lo), (v) => String(Math.round(v)));
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b, bw = pw / bins;
  data.forEach(({ ch, arr }, ci) => {
    ctx.fillStyle = ch.color; ctx.globalAlpha = 0.45;
    counts[ci].forEach((c, b) => { const h = (c / (cmax * 1.1)) * ph; ctx.fillRect(PAD.l + b * bw + 1, PAD.t + ph - h, bw - 2, h); });
    ctx.globalAlpha = 1;
  });
  const rows = data.slice(0, 8).map(({ ch, arr }) => {
    const m = arr.reduce((a, b) => a + b, 0) / (arr.length || 1);
    const sd = Math.sqrt(arr.reduce((a, b) => a + (b - m) * (b - m), 0) / (arr.length || 1));
    return [ch.color, ch.alias || ch.name, `μ=${fmt(m)} σ=${fmt(sd)}`];
  });
  if (rows.length) infoBox(ctx, W - PAD.r - 250, PAD.t + 8, rows, th);
}

function label(ctx, text, x, y, th) {
  ctx.save(); ctx.font = '600 11.5px ' + FONT; ctx.fillStyle = th.text; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  ctx.fillText(text, x, y); ctx.restore();
}
function center(ctx, W, H, text, th) {
  ctx.save(); ctx.font = '13px ' + FONT; ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2, H / 2); ctx.restore();
}
