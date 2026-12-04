import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { getState, setState, updatePane, ask, toast } from './state';
import { BUILTIN_SCHEMES, toXtermTheme } from './schemes';
import Zmodem from 'zmodem.js/src/zmodem';
import { getEngine } from './plot/config';
import { engines } from './plot/engine';

export const views = new Map(); // paneId -> TermView

const TD_LABEL = { 'utf-8': 'utf-8', gbk: 'gbk', gb18030: 'gb18030', big5: 'big5', shift_jis: 'shift_jis', 'euc-kr': 'euc-kr', 'windows-1252': 'windows-1252' };

function ts(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function resolveScheme(name) {
  const st = getState();
  return st.schemes[name] || BUILTIN_SCHEMES[name] || null;
}

export class TermView {
  constructor(paneId) {
    this.paneId = paneId;
    const st = getState();
    const s = st.settings;
    this.term = new Terminal({
      allowProposedApi: true,
      fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight,
      cursorStyle: s.cursorStyle, cursorBlink: s.cursorBlink,
      scrollback: 10000, macOptionIsMeta: true, rightClickSelectsWord: false,
      wordSeparator: s.wordSeparators, drawBoldTextInBrightColors: true,
      overviewRuler: { width: 10 }, smoothScrollDuration: 0, fastScrollSensitivity: 5,
      rescaleOverlappingGlyphs: true, minimumContrastRatio: 1,
    });
    this.fit = new FitAddon();
    this.search = new SearchAddon();
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new WebLinksAddon((e, uri) => { if (e.ctrlKey) nx.shell.external(uri); }));
    const u11 = new Unicode11Addon();
    this.term.loadAddon(u11);
    this.term.unicode.activeVersion = '11';
    this.decos = []; // {marker, deco}
    this.pendingDecos = [];
    this.scanMarker = null;
    this.atLineStart = true;
    this.encoding = null;
    this.decoder = null;
    this.kwRe = null;
    this.scanTimer = null;
    views.set(paneId, this);

    this.term.onData((d) => this.onInput(d));
    this.term.onBinary((d) => nx.conn.bytes(this.paneId, [...d].map((c) => c.charCodeAt(0) & 255)));
    this.term.onSelectionChange(() => {
      if (getState().settings.copyOnSelect && this.term.hasSelection()) nx.clipboard.write(this.term.getSelection());
    });
    this.term.onTitleChange((t) => updatePane(this.paneId, { remoteTitle: t }));
    this.term.onBell(() => { this.bell && this.bell(); });
    this.term.onResize(({ cols, rows }) => { nx.conn.resize(this.paneId, cols, rows); this.onSize && this.onSize(cols, rows); });
    this.term.attachCustomKeyEventHandler((e) => this.keyHandler(e));
  }

  get session() { const p = getState().panes[this.paneId]; return p ? p.session : null; }

  mount(el) {
    this.el = el;
    this.term.open(el);
    if (getState().settings.renderer === 'webgl') this.enableWebgl();
    this.applyOptions();
    this.ro = new ResizeObserver(() => this.refit());
    this.ro.observe(el);
    el.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    el.addEventListener('wheel', (e) => {
      if (e.ctrlKey) { e.preventDefault(); this.zoom(e.deltaY < 0 ? 1 : -1); }
    }, { passive: false });
    this.refit();
  }

  enableWebgl() {
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => { gl.dispose(); this.webgl = null; });
      this.term.loadAddon(gl);
      this.webgl = gl;
    } catch { this.webgl = null; }
  }

  refit() {
    if (!this.el || !this.el.offsetWidth || !this.el.offsetHeight) return;
    try { this.fit.fit(); } catch {}
  }

  zoom(d) {
    const s = getState().settings;
    const size = Math.min(40, Math.max(8, (this.term.options.fontSize || s.fontSize) + d));
    import('./state').then((m) => m.updateSettings({ fontSize: size }));
  }

  applyOptions() {
    const st = getState();
    const s = st.settings;
    const ses = this.session;
    const t = ses ? ses.term : {};
    const scheme = resolveScheme(t.scheme) || resolveScheme(s.scheme) || BUILTIN_SCHEMES[st.isDark === false ? 'NexTerm Light' : 'NexTerm Dark'];
    const o = this.term.options;
    o.theme = { ...toXtermTheme(scheme), overviewRulerBorder: scheme.background };
    o.fontFamily = t.fontFamily || s.fontFamily;
    o.fontSize = t.fontSize || s.fontSize;
    o.lineHeight = s.lineHeight;
    o.cursorStyle = t.cursorStyle || s.cursorStyle;
    o.cursorBlink = s.cursorBlink;
    o.scrollback = t.scrollback || 10000;
    const nl = t.newline || 'auto';
    o.convertEol = nl === 'on' || (nl === 'auto' && ses && ['serial', 'pipe', 'raw', 'udp', 'tcpserver', 'demo'].includes(ses.protocol));
    o.wordSeparator = s.wordSeparators;
    this.schemeBg = scheme.background;
    if (this.el) { this.el.style.background = scheme.background; if (this.el.parentElement) this.el.parentElement.style.background = scheme.background; }
    const enc = (t.encoding || 'utf-8').toLowerCase();
    if (enc !== this.encoding) { this.encoding = enc; this.decoder = new TextDecoder(TD_LABEL[enc] || 'utf-8'); }
    this.compileKeywords();
    this.refit();
  }

  // ---------------- keywords ----------------
  compileKeywords() {
    const ses = this.session;
    const set = ses && ses.keywordSet ? getState().keywords[ses.keywordSet] : null;
    const items = set ? set.items.filter((k) => k.enabled !== false && k.text) : [];
    if (!items.length) { this.kwRe = null; this.clearDecos(); return; }
    const src = items.map((k) => `(${k.regex ? k.text : escRe(k.text)})`).join('|');
    try { this.kwRe = new RegExp(src, set.matchCase ? 'g' : 'gi'); }
    catch { this.kwRe = null; toast('关键字正则无效: ' + ses.keywordSet, 'error'); return; }
    this.kwItems = items;
    this.kwWhole = !!set.wholeLine;
    this.clearDecos();
    this.scanMarker = null;
    this.scanFrom = Math.max(0, this.term.buffer.active.length - this.term.rows * 4);
    this.scheduleScan();
  }

  clearDecos() {
    for (const d of this.decos) { d.deco && d.deco.dispose(); d.marker.dispose(); }
    for (const d of this.pendingDecos) { d.deco && d.deco.dispose(); d.marker.dispose(); }
    this.decos = []; this.pendingDecos = [];
  }

  scheduleScan() {
    if (!this.kwRe || this.scanTimer) return;
    this.scanTimer = setTimeout(() => { this.scanTimer = null; this.scan(); }, 40);
  }

  // Map a logical (possibly wrapped) line to text + per-char cell coordinates.
  readLogical(buf, y0) {
    let text = ''; const map = [];
    let y = y0;
    const cols = this.term.cols;
    for (;;) {
      const line = buf.getLine(y);
      if (!line) break;
      for (let x = 0; x < cols; x++) {
        const cell = line.getCell(x);
        if (!cell) break;
        const w = cell.getWidth();
        if (w === 0) continue;
        const ch = cell.getChars() || ' ';
        for (let k = 0; k < ch.length; k++) map.push({ y, x, w });
        text += ch;
      }
      const nxt = buf.getLine(y + 1);
      if (nxt && nxt.isWrapped) y++; else break;
    }
    return { text: text.replace(/\s+$/, ''), map, endY: y };
  }

  scan() {
    const term = this.term;
    const buf = term.buffer.active;
    if (!this.kwRe || buf.type !== 'normal') return;
    for (const d of this.pendingDecos) { d.deco && d.deco.dispose(); d.marker.dispose(); }
    this.pendingDecos = [];
    const cursorAbs = buf.baseY + buf.cursorY;
    let y = this.scanMarker && !this.scanMarker.isDisposed && this.scanMarker.line >= 0 ? this.scanMarker.line : (this.scanFrom ?? Math.max(0, cursorAbs - term.rows));
    this.scanFrom = null;
    if (this.scanMarker) { this.scanMarker.dispose(); this.scanMarker = null; }
    while (y > 0 && buf.getLine(y) && buf.getLine(y).isWrapped) y--;
    let lastStart = y;
    let guard = 0;
    while (y <= cursorAbs && guard++ < 5000) {
      const { text, map, endY } = this.readLogical(buf, y);
      const isLast = endY >= cursorAbs;
      const sink = isLast ? this.pendingDecos : this.decos;
      if (text) this.decorate(text, map, y, cursorAbs, sink);
      lastStart = y;
      y = endY + 1;
    }
    this.scanMarker = term.registerMarker(lastStart - cursorAbs);
    if (this.decos.length > 6000) {
      for (const d of this.decos.splice(0, 1500)) { d.deco && d.deco.dispose(); d.marker.dispose(); }
    }
  }

  decorate(text, map, y0, cursorAbs, sink) {
    const re = this.kwRe;
    re.lastIndex = 0;
    let m; let n = 0;
    const cols = this.term.cols;
    while ((m = re.exec(text)) && n++ < 64) {
      if (!m[0].length) { re.lastIndex++; continue; }
      let gi = 1; while (gi < m.length && m[gi] === undefined) gi++;
      const item = this.kwItems[gi - 1] || this.kwItems[0];
      const color = item.color || '#ff5555';
      const add = (row, x, width, ruler) => {
        const marker = this.term.registerMarker(row - cursorAbs);
        if (!marker) return;
        const deco = this.term.registerDecoration({
          marker, x, width: Math.max(1, width), foregroundColor: item.bg ? undefined : color,
          backgroundColor: item.bg ? color : undefined, layer: item.bg ? 'bottom' : 'top',
          overviewRulerOptions: ruler ? { color, position: 'right' } : undefined,
        });
        sink.push({ marker, deco });
      };
      if (this.kwWhole) {
        const last = map[map.length - 1];
        for (let r = y0; r <= last.y; r++) add(r, 0, cols, r === y0);
        return; // whole line colored once (first matching keyword wins)
      }
      const a = map[m.index], b = map[m.index + m[0].length - 1];
      if (!a || !b) continue;
      if (a.y === b.y) add(a.y, a.x, b.x + b.w - a.x, true);
      else {
        add(a.y, a.x, cols - a.x, true);
        for (let r = a.y + 1; r < b.y; r++) add(r, 0, cols, false);
        add(b.y, 0, b.x + b.w, false);
      }
    }
  }

  // ---------------- output ----------------
  writeData(bytes) {
    // ZMODEM (rz/sz) detection: a ZMODEM header always contains ZDLE (0x18)
    const ses = this.session;
    if (ses && ses.term.zmodem !== false && (this.zsession || bytes.indexOf(0x18) >= 0)) {
      if (!this.zsentry) this.initZmodem();
      try { this.zsentry.consume(bytes); } catch (e) { this.zFail(e); this.writePlain(bytes); }
      return;
    }
    this.writePlain(bytes);
  }

  initZmodem() {
    this.zsentry = new Zmodem.Sentry({
      to_terminal: (oct) => { if (oct.length) this.writePlain(Uint8Array.from(oct)); },
      sender: (oct) => nx.conn.bytes(this.paneId, oct),
      on_retract: () => {},
      on_detect: (det) => this.onZmodem(det),
    });
  }

  zFail(e) {
    this.zsession = null;
    setState({ xfer: null });
    this.notice('ZMODEM: ' + (e && e.message ? e.message : e), 'error');
  }

  async onZmodem(det) {
    const zs = det.confirm();
    this.zsession = zs;
    const total = { done: 0 };
    const progress = (name, done, size) => setState({ xfer: { id: this.paneId, proto: 'zmodem', name, done, total: size || 1, cancel: () => { try { zs.abort(); } catch {} this.zsession = null; setState({ xfer: null }); } } });
    zs.on('session_end', () => { this.zsession = null; setState({ xfer: null }); });
    if (zs.type === 'receive') {
      const info = getState().info;
      const dir = getState().settings.downloadDir || info.downloads;
      this.notice(`ZMODEM 接收 → ${dir}`, 'info');
      zs.on('offer', (xfer) => {
        const d = xfer.get_details();
        const chunks = []; let got = 0;
        xfer.on('input', (p) => { chunks.push(Uint8Array.from(p)); got += p.length; progress(d.name, got, d.size); });
        xfer.accept().then(async () => {
          const buf = new Uint8Array(got); let off = 0;
          for (const c of chunks) { buf.set(c, off); off += c.length; }
          const target = dir.replace(/[\\/]$/, '') + '\\' + d.name.replace(/[\\/:*?"<>|]/g, '_');
          await nx.file.write(target, buf);
          this.notice(`已接收 ${d.name} (${got} 字节) → ${target}`, 'ok');
        }, (e) => this.zFail(e));
      });
      zs.start();
    } else {
      const files = await nx.dialog.open({ title: 'ZMODEM 上传：选择要发送到远端的文件', properties: ['openFile', 'multiSelections'] });
      if (!files || !files.length) { try { zs.abort(); } catch {} this.zsession = null; this.notice('ZMODEM 上传已取消', 'warn'); return; }
      try {
        let remaining = files.length;
        for (const f of files) {
          const data = new Uint8Array(await nx.file.readBytes(f));
          const name = f.split(/[\\/]/).pop();
          const xfer = await zs.send_offer({ name, size: data.length, mtime: new Date(), files_remaining: remaining--, bytes_remaining: data.length });
          if (!xfer) { this.notice(`远端跳过 ${name}`, 'warn'); continue; }
          const CH = 8192;
          for (let off = 0; off < data.length; off += CH) {
            const piece = data.subarray(off, off + CH);
            if (off + CH >= data.length) await xfer.end(Array.from(piece));
            else xfer.send(Array.from(piece));
            progress(name, Math.min(off + CH, data.length), data.length);
            if ((off / CH) % 16 === 15) await new Promise((r) => setTimeout(r, 0));
          }
          if (!data.length) await xfer.end([]);
          this.notice(`已发送 ${name} (${data.length} 字节)`, 'ok');
        }
        await zs.close();
      } catch (e) { this.zFail(e); }
    }
  }

  writePlain(bytes) {
    const p = getState().panes[this.paneId];
    const disp = (p && p.session.display) || {};
    const plot = p && p.session.plot;
    const eng = plot && plot.enabled ? getEngine(this.paneId) : null;
    if (eng && plot.protocol === 'justfloat') {
      const rest = eng.feedBinary(bytes);
      if (!plot.showBinary) { if (!rest) return; bytes = rest; }
    }
    if (disp.hex) { this.writeHex(bytes, 'RX'); return; }
    let str = this.decoder.decode(bytes, { stream: true });
    if (!str) return;
    if (eng && plot.protocol !== 'justfloat') {
      str = eng.feedText(str);
      if (plot.hideData) {
        // a partial line is held back; show it if nothing completes it soon (prompts etc.)
        clearTimeout(this.plotHold);
        if (eng.lineBuf) this.plotHold = setTimeout(() => { const t = eng.takePending(); if (t) this.writeText(t); }, 150);
      }
      if (!str) return;
    }
    this.writeText(str);
  }

  writeText(str) {
    const disp = (getState().panes[this.paneId] || {}).session?.display || {};
    if (disp.timestamp && this.term.buffer.active.type === 'normal') str = this.injectTs(str);
    const clears = this.kwRe && /\x1b\[[23]J|\x1bc/.test(str);
    this.term.write(str, () => {
      if (clears) this.onCleared();
      if (this.kwRe) this.scheduleScan();
    });
  }

  onCleared() {
    const buf = this.term.buffer.active;
    const top = buf.baseY;
    const keep = [];
    for (const d of this.decos) { if (d.marker.line >= top || d.marker.isDisposed) { d.deco && d.deco.dispose(); d.marker.dispose(); } else keep.push(d); }
    this.decos = keep;
    if (this.scanMarker) { this.scanMarker.dispose(); this.scanMarker = null; }
    this.scanFrom = top;
  }

  injectTs(str) {
    let out = '', i = 0;
    while (i < str.length) {
      if (this.atLineStart) {
        while (i < str.length && (str[i] === '\r' || str[i] === '\n')) out += str[i++];
        if (i >= str.length) break;
        out += `\x1b[2m[${ts()}]\x1b[22m `;
        this.atLineStart = false;
      }
      const nl = str.indexOf('\n', i);
      if (nl < 0) { out += str.slice(i); break; }
      out += str.slice(i, nl + 1); i = nl + 1; this.atLineStart = true;
    }
    return out;
  }

  writeHex(bytes, dir) {
    let out = '';
    const tag = dir === 'TX' ? '\x1b[33mTX\x1b[0m' : '\x1b[36mRX\x1b[0m';
    // overhead: "hh:mm:ss.mmm RX " (16) + gap (2); each byte = 3 hex + 1 ascii
    const fit = Math.floor((this.term.cols - 19) / 4);
    const W = fit >= 32 ? 32 : fit >= 16 ? 16 : fit >= 8 ? 8 : 4;
    for (let off = 0; off < bytes.length; off += W) {
      const row = bytes.subarray(off, off + W);
      let hex = '', asc = '';
      for (let i = 0; i < W; i++) {
        if (i < row.length) {
          hex += row[i].toString(16).padStart(2, '0').toUpperCase() + ' ';
          asc += row[i] >= 0x20 && row[i] < 0x7f ? String.fromCharCode(row[i]) : '.';
        } else hex += '   ';
      }
      out += `\x1b[2m${off ? '            ' : ts()}\x1b[22m ${off ? '  ' : tag} ${hex} \x1b[2m${asc}\x1b[22m\r\n`;
    }
    this.term.write(out);
  }

  notice(msg, level = 'info') {
    const color = { info: '38;5;245', warn: '33', error: '31', ok: '32' }[level] || '38;5;245';
    const buf = this.term.buffer.active;
    const atStart = buf.cursorX === 0;
    this.term.write(`${atStart ? '' : '\r\n'}\x1b[${color}m● ${msg}\x1b[0m\r\n`);
    this.atLineStart = true;
  }

  // ---------------- input ----------------
  onInput(d) {
    const ses = this.session;
    if (!ses) return;
    const t = ses.term;
    if (t.enter === 'LF') d = d.replace(/\r/g, '\n');
    else if (t.enter === 'CRLF') d = d.replace(/\r/g, '\r\n');
    if (t.backspace === 'BS') d = d.replace(/\x7f/g, '\b');
    if (ses.display && ses.display.hex) {
      const bytes = new TextEncoder().encode(d);
      this.writeHex(bytes, 'TX');
    } else if (t.localEcho) {
      this.term.write(d.replace(/\r\n|\r|\n/g, '\r\n').replace(/\x7f|\b/g, '\b \b'));
    }
    nx.conn.input(this.paneId, d);
  }

  async paste(text) {
    if (text == null) text = await nx.clipboard.read();
    if (!text) return;
    const st = getState();
    const lines = text.split(/\r\n|\r|\n/).length;
    if (st.settings.pasteWarnLines && lines >= st.settings.pasteWarnLines) {
      const ok = await ask({ type: 'confirm', title: '多行粘贴', message: `即将粘贴 ${lines} 行内容，确定发送？`, detail: text.slice(0, 800) });
      if (!ok) return;
    }
    const ses = this.session;
    if (ses && (Number(ses.send.lineDelay) || Number(ses.send.charDelay))) {
      const enter = { LF: '\n', CRLF: '\r\n' }[ses.term.enter] || '\r';
      nx.conn.send(this.paneId, text.replace(/\r\n|\r|\n/g, enter), {});
    } else this.term.paste(text);
    this.term.focus();
  }

  copy() {
    if (this.term.hasSelection()) { nx.clipboard.write(this.term.getSelection()); toast('已复制', 'ok', 1200); return true; }
    return false;
  }

  keyHandler(e) {
    if (e.type !== 'keydown') return true;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && e.shiftKey && k === 'c') { this.copy(); return false; }
    if (e.ctrlKey && e.shiftKey && k === 'v') { this.paste(); e.preventDefault(); return false; }
    if (e.ctrlKey && !e.shiftKey && k === 'insert') { this.copy(); return false; }
    if (e.shiftKey && !e.ctrlKey && k === 'insert') { this.paste(); e.preventDefault(); return false; }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && k === 'v' && getState().settings.ctrlVPaste) { this.paste(); e.preventDefault(); return false; }
    if (e.ctrlKey && !e.shiftKey && k === 'c' && this.term.hasSelection() && getState().settings.ctrlCCopy) { this.copy(); this.term.clearSelection(); return false; }
    // app-level chords are handled by the window listener
    if (e.ctrlKey && e.shiftKey) return false;
    if (e.ctrlKey && (k === 'tab' || k === 'pageup' || k === 'pagedown')) return false;
    if (e.altKey && /^[1-9]$/.test(e.key)) return false;
    if (k === 'f11') return false;
    return true;
  }

  onContextMenu(e) {
    e.preventDefault();
    if (getState().settings.rightClickPaste && !e.shiftKey) {
      if (this.term.hasSelection() && !getState().settings.copyOnSelect) { this.copy(); this.term.clearSelection(); }
      else this.paste();
      return;
    }
    this.contextMenu && this.contextMenu(e);
  }

  // ---------------- misc ----------------
  clearScreen() { this.term.clear(); this.clearDecos(); this.scanMarker = null; this.scanFrom = 0; }
  reset() { this.term.reset(); this.clearDecos(); this.scanMarker = null; this.scanFrom = 0; }
  bufferText() {
    const buf = this.term.buffer.active;
    const lines = [];
    for (let y = 0; y < buf.length; y++) {
      const l = buf.getLine(y);
      const s = l.translateToString(true);
      if (l.isWrapped && lines.length) lines[lines.length - 1] += s; else lines.push(s);
    }
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    return lines.join('\r\n');
  }
  focus() { this.term.focus(); }
  dispose() {
    clearTimeout(this.scanTimer);
    clearTimeout(this.plotHold);
    engines.delete(this.paneId);
    if (this.ro) this.ro.disconnect();
    this.clearDecos();
    try { this.term.dispose(); } catch {}
    views.delete(this.paneId);
  }
}

// Global IPC fan-out
let wired = false;
export function wireIpc() {
  if (wired) return; wired = true;
  nx.conn.onData((id, buf) => {
    const v = views.get(id);
    if (v) v.writeData(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    const st = getState();
    const tab = st.tabs.find((t) => t.id === st.activeTab);
    const p = st.panes[id];
    if (p && !p.unread && (!tab || tab.activePane !== id)) {
      const visible = tab && JSON.stringify(tab.root).includes(`"${id}"`);
      if (!visible) updatePane(id, { unread: true });
    }
  });
  nx.conn.onState((id, s) => updatePane(id, { state: s.state, reason: s.reason, logging: s.logging, logFile: s.logFile }));
  nx.conn.onNotice((id, n) => { const v = views.get(id); if (v) v.notice(n.msg, n.level); });
}
