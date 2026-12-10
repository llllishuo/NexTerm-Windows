'use strict';
// One Connection = one terminal tab's backend: transport + logger + reconnect + login automation.
const { EventEmitter } = require('events');
const path = require('path');
const iconv = require('iconv-lite');
const { SerialTransport, BtTransport, PipeTransport, RawTransport, TelnetTransport, LocalTransport, UdpTransport, TcpServerTransport, DemoTransport } = require('./transports');
const { SshTransport } = require('./ssh');
const { SessionLogger } = require('./logger');
const { parseSendString } = require('../shared/escape');
const { sessionSummary } = require('../shared/defaults');

const TRANSPORTS = {
  serial: SerialTransport, bluetooth: BtTransport, pipe: PipeTransport, raw: RawTransport,
  telnet: TelnetTransport, local: LocalTransport, ssh: SshTransport,
  udp: UdpTransport, tcpserver: TcpServerTransport, demo: DemoTransport,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Connection extends EventEmitter {
  constructor(id, session, ctx) {
    super();
    this.id = id;
    this.session = session;
    this.ctx = ctx; // { prompt, secrets, knownHosts, settings(), logDir() }
    this.state = 'idle';
    this.cols = 120; this.rows = 30;
    this.rx = 0; this.tx = 0;
    this.pending = [];
    this.flushTimer = null;
    this.sendQueue = Promise.resolve();
    this.waiters = []; // { pattern, resolve, timer }
    this.textTail = '';
    this.manualClose = false;
    this.reconnectTimer = null;
    this.attempt = 0;
  }

  get encoding() { return this.session.term.encoding || 'utf-8'; }

  connect() {
    clearTimeout(this.reconnectTimer);
    this.manualClose = false;
    const T = TRANSPORTS[this.session.protocol];
    if (!T) return this.fail('不支持的协议: ' + this.session.protocol);
    this.decoder = iconv.getDecoder(this.encoding);
    this.setState('connecting');
    this.notice(`正在连接 ${sessionSummary(this.session)} …`);
    const t = new T(this.session, this.ctx);
    this.transport = t;
    t.cols = this.cols; t.rows = this.rows;
    t.on('open', () => this.onOpen());
    t.on('data', (d) => this.onData(d));
    t.on('notice', (m) => this.notice(m));
    t.on('close', (reason) => this.onClose(reason));
    try { t.open(); } catch (e) { this.onClose(e.message); }
  }

  onOpen() {
    this.attempt = 0;
    this.connectedAt = Date.now();
    this.setState('connected');
    this.notice('已连接');
    this.transport.resize(this.cols, this.rows);
    const lg = this.session.log;
    if (lg.auto) this.startLog();
    if (this.logger) this.logger.note(`==== 已连接 ${sessionSummary(this.session)} ====`);
    if (this.session.send.initialCR) this.transport.write(Buffer.from('\r'));
    this.runLogin();
  }

  onData(d) {
    this.rx += d.length;
    if (this.logger) this.logger.write(d);
    if (this.dataTap) { this.dataTap(d); return; }
    // text view for expect/waitFor (bounded tail)
    if (this.waiters.length || this.loginActive) {
      const txt = this.decoder.write(d);
      this.textTail = (this.textTail + txt).slice(-8192);
      this.checkWaiters();
    }
    this.pending.push(d);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 6);
  }

  flush() {
    this.flushTimer = null;
    if (!this.pending.length) return;
    const buf = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
    this.pending = [];
    this.emit('data', buf);
  }

  onClose(reason) {
    this.flush();
    const wasConnected = this.state === 'connected';
    this.transport = null;
    if (this.logger) { this.logger.note(`==== 断开: ${reason} ====`); }
    for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('disconnected')); }
    this.waiters = [];
    this.setState('disconnected', reason);
    this.notice(reason, 'warn');
    const rc = this.session.reconnect;
    if (!this.manualClose && rc.enabled && !this.disposed) {
      this.attempt++;
      const delay = Math.min(60, (Number(rc.delay) || 3) * (wasConnected ? 1 : Math.min(this.attempt, 10)));
      this.notice(`${delay} 秒后自动重连（第 ${this.attempt} 次）… 按回车立即重连`, 'info');
      this.reconnectTimer = setTimeout(() => this.connect(), delay * 1000);
      this.setState('waiting');
    } else if (this.logger && !rc.enabled) {
      // keep log open so that reconnect appends; it is closed on dispose
    }
  }

  fail(msg) { this.setState('disconnected', msg); this.notice(msg, 'error'); }

  setState(s, reason) {
    this.state = s;
    this.emit('state', { state: s, reason: reason || '', logging: !!this.logger, logFile: this.logger ? this.logger.file : '' });
  }

  notice(msg, level = 'info') { this.emit('notice', { msg, level }); }

  // ---- input ----
  encode(str) {
    return this.encoding === 'utf-8' ? Buffer.from(str, 'utf8') : iconv.encode(str, this.encoding);
  }

  rawWrite(buf) {
    if (!this.transport) return false;
    this.transport.write(buf);
    this.tx += buf.length;
    return true;
  }

  // Keyboard input: immediate (applies charDelay only when configured)
  input(str) {
    if (!this.transport) {
      if ((this.state === 'disconnected' || this.state === 'waiting') && /[\r\n]/.test(str)) this.connect();
      return;
    }
    const cd = Number(this.session.send.charDelay) || 0;
    if (!cd) return this.rawWrite(this.encode(str));
    this.enqueue(async () => { for (const ch of str) { this.rawWrite(this.encode(ch)); await sleep(cd); } });
  }

  inputBytes(bytes) { this.rawWrite(Buffer.from(bytes)); }

  // Paste / command-bar / button sends: line delay + escapes
  send(text, { escapes = false, hex = false } = {}) {
    if (hex) return this.enqueue(async () => this.rawWrite(Buffer.from(text)));
    const segs = escapes ? parseSendString(text) : [{ text }];
    const ld = Number(this.session.send.lineDelay) || 0;
    const cd = Number(this.session.send.charDelay) || 0;
    this.enqueue(async () => {
      for (const seg of segs) {
        if (seg.pause) { await sleep(seg.pause); continue; }
        if (seg.bytes) { this.rawWrite(Buffer.from(seg.bytes)); continue; }
        if (!ld && !cd) { this.rawWrite(this.encode(seg.text)); continue; }
        const lines = seg.text.split(/(?<=\r\n|\r|\n)/);
        for (const line of lines) {
          if (cd) for (const ch of line) { this.rawWrite(this.encode(ch)); await sleep(cd); }
          else this.rawWrite(this.encode(line));
          if (ld && /[\r\n]$/.test(line)) await sleep(ld);
        }
      }
    });
  }

  enqueue(fn) {
    this.sendQueue = this.sendQueue.then(fn).catch(() => {});
    return this.sendQueue;
  }

  resize(cols, rows) {
    this.cols = cols; this.rows = rows;
    if (this.transport) this.transport.resize(cols, rows);
  }

  // ---- waitFor / login automation ----
  waitFor(patterns, timeoutMs = 0) {
    const list = (Array.isArray(patterns) ? patterns : [patterns]).map((p) => (p instanceof RegExp ? p : String(p)));
    return new Promise((resolve, reject) => {
      const w = { list, resolve, reject, timer: null };
      if (timeoutMs > 0) w.timer = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); resolve({ index: -1, timeout: true }); }, timeoutMs);
      this.waiters.push(w);
      this.checkWaiters();
    });
  }

  checkWaiters() {
    if (!this.waiters.length) return;
    for (const w of this.waiters.slice()) {
      let best = null;
      w.list.forEach((p, i) => {
        let pos = -1, len = 0;
        if (p instanceof RegExp) { const m = p.exec(this.textTail); if (m) { pos = m.index; len = m[0].length; } }
        else { pos = this.textTail.indexOf(p); len = p.length; }
        if (pos >= 0 && (!best || pos < best.pos)) best = { pos, len, i };
      });
      if (best) {
        clearTimeout(w.timer);
        this.waiters = this.waiters.filter((x) => x !== w);
        const before = this.textTail.slice(0, best.pos);
        this.textTail = this.textTail.slice(best.pos + best.len);
        w.resolve({ index: best.i, before });
      }
    }
  }

  async runLogin() {
    const steps = (this.session.login.steps || []).filter((s) => s.expect || s.send);
    if (!steps.length) return;
    this.loginActive = true;
    this.textTail = '';
    try {
      for (const st of steps) {
        if (st.expect) {
          const r = await this.waitFor(st.expect, (Number(st.timeout) || 15) * 1000);
          if (r.timeout) { this.notice(`登录脚本: 等待 "${st.expect}" 超时`, 'warn'); break; }
        }
        if (st.send) {
          const txt = st.secret ? this.ctx.secrets.get('login:' + this.session.id + ':' + st.send) || st.send : st.send;
          this.send(txt, { escapes: true });
          await this.sendQueue;
        }
      }
    } catch { /* disconnected */ }
    this.loginActive = false;
  }

  // ---- logging ----
  startLog(file) {
    if (this.logger) return this.logger.file;
    const st = this.ctx.settings();
    const tpl = file || this.session.log.file || st.logTemplate;
    const f = SessionLogger.resolve(tpl, this.ctx.logDir(), { session: this.session.name, host: this.session.host || this.session.serial.path });
    try {
      this.logger = new SessionLogger({ file: f, timestamp: this.session.log.timestamp !== false, raw: !!this.session.log.raw, append: this.session.log.append !== false });
      this.notice('日志: ' + f);
    } catch (e) { this.notice('无法打开日志文件: ' + e.message, 'error'); }
    this.setState(this.state);
    return this.logger ? this.logger.file : '';
  }

  stopLog() {
    if (!this.logger) return;
    this.logger.close();
    this.notice('日志已停止: ' + this.logger.file);
    this.logger = null;
    this.setState(this.state);
  }

  // ---- misc ----
  stats() {
    return { rx: this.rx, tx: this.tx, state: this.state, since: this.connectedAt || 0, logFile: this.logger ? this.logger.file : '', info: this.transport ? this.transport.info() : {} };
  }

  disconnect() {
    this.manualClose = true;
    clearTimeout(this.reconnectTimer);
    if (this.transport) this.transport.close();
    else this.setState('disconnected', '已断开');
  }

  dispose() {
    this.disposed = true;
    this.disconnect();
    this.stopLog();
    this.removeAllListeners();
  }
}

module.exports = { Connection };
