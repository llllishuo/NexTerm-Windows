// Plot data engine: protocol parsers (VOFA+ compatible FireWater / JustFloat, plus key-value and
// custom-regex extraction from ordinary logs), per-channel ring buffers, stats and CSV export.

export const PALETTE = ['#4f9dff', '#ff6b6b', '#3ddc84', '#ffb020', '#c084fc', '#22d3ee', '#f472b6', '#a3e635',
  '#fb923c', '#60a5fa', '#e879f9', '#34d399', '#facc15', '#f87171', '#818cf8', '#2dd4bf'];

export const PROTOCOLS = [
  ['firewater', 'FireWater', '文本 CSV：name:1.0,2.5,-3\\n（VOFA+ 兼容）'],
  ['justfloat', 'JustFloat', '二进制：小端 float 数组 + 帧尾 00 00 80 7F（VOFA+ 兼容）'],
  ['keyvalue', '键值提取', '从普通日志中自动提取 key:数值 / key=数值'],
  ['regex', '自定义正则', '按正则规则从日志行中提取数值'],
];

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[=>78]/g;
const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const KV_RE = new RegExp(`([A-Za-z_\\u4e00-\\u9fff][\\w.\\[\\]/\\u4e00-\\u9fff-]*)\\s*[:=]\\s*(${NUM})(?![\\w.])`, 'g');

export class Series {
  constructor(cap) {
    this.cap = cap;
    this.t = new Float64Array(cap); // arrival time (ms since engine start)
    this.n = new Float64Array(cap); // frame index
    this.v = new Float64Array(cap);
    this.head = 0; // next write position
    this.len = 0;
  }
  push(t, n, v) {
    this.t[this.head] = t; this.n[this.head] = n; this.v[this.head] = v;
    this.head = (this.head + 1) % this.cap;
    if (this.len < this.cap) this.len++;
  }
  // logical index 0 = oldest
  idx(i) { return (this.head - this.len + i + this.cap) % this.cap; }
  x(i, mode) { const k = this.idx(i); return mode === 'time' ? this.t[k] : this.n[k]; }
  val(i) { return this.v[this.idx(i)]; }
  last() { return this.len ? this.v[this.idx(this.len - 1)] : NaN; }
  // first logical index with x >= target
  lowerBound(target, mode) {
    let lo = 0, hi = this.len;
    const arr = mode === 'time' ? this.t : this.n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[this.idx(mid)] < target) lo = mid + 1; else hi = mid; }
    return lo;
  }
  clear() { this.head = 0; this.len = 0; }
}

export class PlotEngine {
  constructor(cfg = {}) {
    this.cfg = cfg;
    this.channels = new Map(); // name -> channel
    this.order = [];
    this.frame = 0;
    this.t0 = performance.now();
    this.lineBuf = '';
    this.binBuf = new Uint8Array(0);
    this.jfN = 0; // detected JustFloat channel count
    this.jfCandidate = 0;
    this.jfCandCount = 0;
    this.rateCount = 0; this.rateT = performance.now(); this.rate = 0;
    this.version = 0; // bumps when data arrives (renderer redraw hint)
    this.layoutVersion = 0; // bumps when the channel set changes
    this.regexRules = [];
    this.setConfig(cfg);
  }

  setConfig(cfg) {
    this.cfg = cfg || {};
    this.cap = Math.max(1000, Number(this.cfg.buffer) || 100000);
    this.compileRules();
    for (const ch of this.channels.values()) this.applyChannelCfg(ch);
    this.layoutVersion++;
  }

  compileRules() {
    this.regexRules = [];
    for (const r of this.cfg.rules || []) {
      if (!r.pattern || r.enabled === false) continue;
      try { this.regexRules.push({ name: r.name || '', re: new RegExp(r.pattern, 'g') }); } catch { /* invalid rule ignored */ }
    }
    const f = (this.cfg.kvFilter || '').split(/[,\s]+/).filter(Boolean);
    this.kvFilter = f.length ? f.map((p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')) : null;
  }

  applyChannelCfg(ch) {
    const c = (this.cfg.channels || {})[ch.name] || {};
    ch.color = c.color || ch.color || PALETTE[ch.index % PALETTE.length];
    ch.visible = c.visible !== false;
    ch.scale = c.scale ?? 1;
    ch.offset = c.offset ?? 0;
    ch.alias = c.alias || '';
    ch.decimal = c.decimal ?? 3;
  }

  channel(name) {
    let ch = this.channels.get(name);
    if (!ch) {
      ch = { name, index: this.order.length, series: new Series(this.cap), min: Infinity, max: -Infinity, sum: 0, count: 0 };
      this.applyChannelCfg(ch);
      this.channels.set(name, ch);
      this.order.push(ch);
      this.layoutVersion++;
    }
    return ch;
  }

  now() { return performance.now() - this.t0; }

  push(name, v, t, n) {
    const ch = this.channel(name);
    ch.series.push(t, n, v);
    if (v < ch.min) ch.min = v;
    if (v > ch.max) ch.max = v;
    ch.sum += v; ch.count++;
  }

  tickRate(frames) {
    this.rateCount += frames;
    const now = performance.now();
    if (now - this.rateT >= 1000) { this.rate = (this.rateCount * 1000) / (now - this.rateT); this.rateCount = 0; this.rateT = now; }
    if (frames) this.version++;
  }

  // ---------- text protocols ----------
  // Returns the text that should still be shown in the terminal.
  feedText(str) {
    const proto = this.cfg.protocol;
    const hide = !!this.cfg.hideData;
    const text = this.lineBuf + str;
    const parts = text.split('\n');
    this.lineBuf = parts.pop();
    if (this.lineBuf.length > 65536) this.lineBuf = this.lineBuf.slice(-65536);
    let out = hide ? '' : str;
    const lines = parts.length;
    const t1 = this.now();
    const t0 = this.lastTextT ?? t1;
    let frames = 0;
    for (let i = 0; i < lines; i++) {
      const raw = parts[i];
      const clean = raw.replace(ANSI_RE, '').replace(/\r/g, '');
      const t = lines > 1 ? t0 + ((t1 - t0) * (i + 1)) / lines : t1;
      const ok = proto === 'firewater' ? this.parseFireWater(clean, t)
        : proto === 'keyvalue' ? this.parseKeyValue(clean, t)
          : proto === 'regex' ? this.parseRegex(clean, t) : false;
      if (ok) frames++;
      if (hide && !ok) out += raw + '\n';
    }
    this.lastTextT = t1;
    this.tickRate(frames);
    if (hide) this.pendingTail = this.lineBuf; // caller decides when to flush a partial line
    return out;
  }

  // A partial line that has been waiting long enough is shown (prompts, progress bars)
  takePending() {
    const p = this.lineBuf;
    this.lineBuf = '';
    this.pendingTail = '';
    return p;
  }

  parseFireWater(line, t) {
    let s = line.trim();
    if (!s) return false;
    if (s.startsWith('image:')) return false;
    const c = s.indexOf(':');
    const prefix = c >= 0 ? s.slice(0, c).trim() : '';
    if (c >= 0) s = s.slice(c + 1);
    const f = s.split(',');
    if (f.length && f[f.length - 1].trim() === '') f.pop();
    if (!f.length || f.length > 256) return false;
    const vals = new Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const x = f[i].trim();
      if (!x || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$|^[-+]?(?:inf|nan)$/i.test(x)) return false;
      vals[i] = Number(x);
    }
    const n = this.frame++;
    const names = this.cfg.namePrefix === 'tag' && prefix ? (i) => `${prefix}[${i}]` : (i) => 'I' + i;
    for (let i = 0; i < vals.length; i++) this.push(names(i), vals[i], t, n);
    return true;
  }

  parseKeyValue(line, t) {
    KV_RE.lastIndex = 0;
    let m, any = false;
    const seen = {};
    const n = this.frame;
    while ((m = KV_RE.exec(line))) {
      let key = m[1];
      if (this.kvFilter && !this.kvFilter.some((r) => r.test(key))) continue;
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] > 1) key += '#' + seen[key];
      this.push(key, Number(m[2]), t, n);
      any = true;
    }
    if (any) this.frame++;
    return any;
  }

  parseRegex(line, t) {
    let any = false;
    const n = this.frame;
    for (const r of this.regexRules) {
      r.re.lastIndex = 0;
      let m, k = 0;
      while ((m = r.re.exec(line)) && k++ < 32) {
        if (!m[0]) { r.re.lastIndex++; continue; }
        if (m.groups && Object.keys(m.groups).length) {
          for (const [g, val] of Object.entries(m.groups)) {
            const v = Number(val);
            if (val != null && Number.isFinite(v)) { this.push(g, v, t, n); any = true; }
          }
        } else {
          for (let gi = 1; gi < m.length; gi++) {
            const v = Number(m[gi]);
            if (m[gi] != null && Number.isFinite(v)) {
              this.push(m.length > 2 ? `${r.name || 'R'}${gi - 1}` : r.name || 'R', v, t, n);
              any = true;
            }
          }
        }
      }
    }
    if (any) this.frame++;
    return any;
  }

  // ---------- JustFloat ----------
  // Returns the bytes that are not part of a frame (shown in the terminal unless hidden).
  feedBinary(bytes) {
    let buf = this.binBuf.length ? concat(this.binBuf, bytes) : bytes;
    const keepText = [];
    let start = 0;
    const t1 = this.now();
    const t0 = this.lastBinT ?? t1;
    const frames = [];
    for (let i = 0; i + 3 < buf.length; i++) {
      if (buf[i] !== 0x00 || buf[i + 1] !== 0x00 || buf[i + 2] !== 0x80 || buf[i + 3] !== 0x7f) continue;
      const seg = i - start;
      const clean = seg > 0 && seg % 4 === 0 && seg <= 1024 ? seg / 4 : 0; // segment is exactly k floats
      // channel-count tracking: lock after 2 equal clean segments, switch after 3
      if (clean && clean !== this.jfN) {
        if (clean === this.jfCandidate) this.jfCandCount++; else { this.jfCandidate = clean; this.jfCandCount = 1; }
        if ((!this.jfN && this.jfCandCount >= 2) || this.jfCandCount >= 3) { this.jfN = clean; this.jfCandCount = 0; }
      } else if (clean === this.jfN) this.jfCandCount = 0;
      const n = this.jfN;
      if (n && seg >= n * 4) {
        const fStart = i - n * 4;
        if (fStart > start) keepText.push(buf.subarray(start, fStart));
        frames.push(fStart);
      } else if (!clean && seg > 0) {
        // text (possibly with a frame glued to it). While the channel count is still unknown, keep
        // only up to the last newline: what follows is most likely the binary part of a frame.
        const s = buf.subarray(start, i + 4);
        if (!n) { const nl = s.lastIndexOf(0x0a); if (nl >= 0) keepText.push(s.subarray(0, nl + 1)); }
        else keepText.push(s);
      }
      start = i + 4;
      i += 3;
    }
    // keep an unterminated tail (up to 4 KiB) for the next chunk
    const rest = buf.subarray(start);
    if (rest.length > 4096) { keepText.push(rest.subarray(0, rest.length - 1024)); this.binBuf = rest.slice(rest.length - 1024); }
    else this.binBuf = rest.slice();
    if (frames.length) {
      const n = this.jfN;
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      frames.forEach((off, k) => {
        const t = frames.length > 1 ? t0 + ((t1 - t0) * (k + 1)) / frames.length : t1;
        const idx = this.frame++;
        for (let c = 0; c < n; c++) this.push('I' + c, dv.getFloat32(off + c * 4, true), t, idx);
      });
    }
    this.lastBinT = t1;
    this.tickRate(frames.length);
    // if the stream is pure frames, nothing goes to the terminal
    return keepText.length ? concat(...keepText) : null;
  }

  // ---------- misc ----------
  clear() {
    for (const ch of this.channels.values()) { ch.series.clear(); ch.min = Infinity; ch.max = -Infinity; ch.sum = 0; ch.count = 0; }
    this.frame = 0; this.t0 = performance.now(); this.lastTextT = null; this.lastBinT = null;
    this.version++;
  }
  reset() { this.channels.clear(); this.order = []; this.clear(); this.jfN = 0; this.layoutVersion++; }

  displayName(ch) { return ch.alias || ch.name; }

  // VOFA+-style CSV: 序号,时间(ms),<ch...> (one row per frame)
  toCSV() {
    const chs = this.order;
    const rows = new Map();
    chs.forEach((ch, ci) => {
      const s = ch.series;
      for (let i = 0; i < s.len; i++) {
        const k = s.idx(i);
        const n = s.n[k];
        let r = rows.get(n);
        if (!r) { r = { t: s.t[k], v: new Array(chs.length).fill('') }; rows.set(n, r); }
        r.v[ci] = s.v[k];
      }
    });
    const keys = [...rows.keys()].sort((a, b) => a - b);
    const lines = ['序号,时间(ms),' + chs.map((c) => csvCell(this.displayName(c))).join(',')];
    keys.forEach((n, i) => { const r = rows.get(n); lines.push(`${i + 1},${Math.round(r.t)},${r.v.join(',')}`); });
    return '\uFEFF' + lines.join('\r\n');
  }
}

function csvCell(s) { return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function concat(...arrs) {
  let len = 0; for (const a of arrs) len += a.length;
  const out = new Uint8Array(len); let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

export const engines = new Map(); // paneId -> PlotEngine
