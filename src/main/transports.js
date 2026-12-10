'use strict';
const { EventEmitter } = require('events');
const net = require('net');

class Transport extends EventEmitter {
  constructor(session, ctx) {
    super();
    this.session = session;
    this.ctx = ctx; // { prompt(req) => Promise, secrets, knownHosts, log(msg) }
    this.closed = false;
  }
  open() { throw new Error('not implemented'); }
  write(_buf) {}
  resize(_c, _r) {}
  close() {}
  info() { return {}; }
  _opened() { this.emit('open'); }
  _closed(reason, err) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', reason || '连接已关闭', err);
  }
}

class SerialTransport extends Transport {
  // subclasses (e.g. Bluetooth SPP) can override how the port configuration is derived
  portConfig() {
    const s = this.session.serial;
    return {
      path: s.path,
      baudRate: Number(s.baudRate) || 115200,
      dataBits: Number(s.dataBits) || 8,
      stopBits: Number(s.stopBits) || 1,
      parity: s.parity || 'none',
      rtscts: s.flow === 'rts',
      xon: s.flow === 'xon', xoff: s.flow === 'xon',
      hupcl: false,
      autoOpen: false,
      highWaterMark: 1024 * 256,
    };
  }
  open() {
    const { SerialPort } = require('serialport');
    const s = this.session.serial;
    const cfg = this.portConfig();
    if (!cfg.path) throw new Error('未选择串口');
    const port = new SerialPort(cfg);
    this.port = port;
    port.on('data', (d) => this.emit('data', d));
    port.on('error', (e) => this._closed('串口错误: ' + e.message, e));
    port.on('close', (e) => this._closed(e && e.disconnected ? '串口已断开（设备被拔出？）' : '串口已关闭'));
    port.open((err) => {
      if (err) { this._closed('无法打开 ' + cfg.path + ': ' + err.message, err); return; }
      const sig = {};
      if (s.flow !== 'rts') sig.rts = s.rts !== false;
      if (s.flow !== 'dsr') sig.dtr = s.dtr !== false;
      if (Object.keys(sig).length) port.set(sig, () => {});
      this.signals = { dtr: s.dtr !== false, rts: s.rts !== false };
      this._opened();
    });
  }
  write(buf) {
    if (this.port && this.port.isOpen) this.port.write(buf);
  }
  setSignals(sig) {
    if (!this.port || !this.port.isOpen) return;
    Object.assign(this.signals, sig);
    this.port.set(sig, () => {});
  }
  sendBreak(ms = 250) {
    if (!this.port || !this.port.isOpen) return;
    this.port.set({ brk: true }, () => setTimeout(() => this.port && this.port.isOpen && this.port.set({ brk: false }, () => {}), ms));
  }
  async getModemStatus() {
    if (!this.port || !this.port.isOpen) return null;
    return new Promise((res) => this.port.get((e, st) => res(e ? null : st)));
  }
  info() { return { signals: this.signals }; }
  close() {
    if (this.port && this.port.isOpen) this.port.close(() => {});
    else this._closed('已断开');
  }
}

class PipeTransport extends Transport {
  open() {
    const name = this.session.pipe.name || '';
    const p = name.startsWith('\\\\') ? name : '\\\\.\\pipe\\' + name;
    const sock = net.connect(p);
    this.sock = sock;
    sock.on('connect', () => this._opened());
    sock.on('data', (d) => this.emit('data', d));
    sock.on('error', (e) => this._closed('管道错误: ' + e.message, e));
    sock.on('close', () => this._closed('管道已关闭'));
  }
  write(buf) { if (this.sock && !this.sock.destroyed) this.sock.write(buf); }
  close() { if (this.sock) this.sock.destroy(); else this._closed(); }
}

class RawTransport extends Transport {
  open() {
    const sock = net.connect({ host: this.session.host, port: Number(this.session.port) || 23 });
    this.sock = sock;
    sock.setNoDelay(true);
    sock.setKeepAlive(true, 30000);
    sock.on('connect', () => this._opened());
    sock.on('data', (d) => this.onData(d));
    sock.on('error', (e) => this._closed('网络错误: ' + e.message, e));
    sock.on('close', () => this._closed('远端已关闭连接'));
  }
  onData(d) { this.emit('data', d); }
  write(buf) { if (this.sock && !this.sock.destroyed) this.sock.write(buf); }
  close() { if (this.sock) this.sock.destroy(); else this._closed(); }
}

// --- Telnet (RFC 854) with BINARY/ECHO/SGA/TTYPE/NAWS negotiation ---
const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240;
const OPT = { BINARY: 0, ECHO: 1, SGA: 3, TTYPE: 24, NAWS: 31 };

class TelnetTransport extends RawTransport {
  open() {
    this.st = 0; this.sbBuf = []; this.cols = 80; this.rows = 24; this.nawsOn = false;
    super.open();
  }
  send(bytes) { if (this.sock && !this.sock.destroyed) this.sock.write(Buffer.from(bytes)); }
  onData(d) {
    const out = [];
    for (const b of d) {
      switch (this.st) {
        case 0: if (b === IAC) this.st = 1; else out.push(b); break;
        case 1:
          if (b === IAC) { out.push(IAC); this.st = 0; }
          else if (b === DO || b === DONT || b === WILL || b === WONT) { this.cmd = b; this.st = 2; }
          else if (b === SB) { this.sbBuf = []; this.st = 3; }
          else this.st = 0;
          break;
        case 2: this.negotiate(this.cmd, b); this.st = 0; break;
        case 3: if (b === IAC) this.st = 4; else this.sbBuf.push(b); break;
        case 4:
          if (b === SE) { this.subneg(this.sbBuf); this.st = 0; }
          else { this.sbBuf.push(b); this.st = 3; }
          break;
      }
    }
    if (out.length) this.emit('data', Buffer.from(out));
  }
  negotiate(cmd, opt) {
    if (cmd === DO) {
      if (opt === OPT.TTYPE || opt === OPT.BINARY || opt === OPT.SGA) this.send([IAC, WILL, opt]);
      else if (opt === OPT.NAWS) { this.send([IAC, WILL, opt]); this.nawsOn = true; this.sendNaws(); }
      else this.send([IAC, WONT, opt]);
    } else if (cmd === WILL) {
      if (opt === OPT.ECHO || opt === OPT.SGA || opt === OPT.BINARY) this.send([IAC, DO, opt]);
      else this.send([IAC, DONT, opt]);
    } else if (cmd === DONT) {
      if (opt === OPT.NAWS) this.nawsOn = false;
      this.send([IAC, WONT, opt]);
    } else if (cmd === WONT) this.send([IAC, DONT, opt]);
  }
  subneg(buf) {
    if (buf[0] === OPT.TTYPE && buf[1] === 1) {
      const t = Buffer.from(this.session.term.termType || 'xterm-256color', 'ascii');
      this.send([IAC, SB, OPT.TTYPE, 0, ...t, IAC, SE]);
    }
  }
  sendNaws() {
    if (!this.nawsOn) return;
    const esc = (n) => { const a = [(n >> 8) & 255, n & 255]; return a.flatMap((x) => (x === IAC ? [IAC, IAC] : [x])); };
    this.send([IAC, SB, OPT.NAWS, ...esc(this.cols), ...esc(this.rows), IAC, SE]);
  }
  resize(c, r) { this.cols = c; this.rows = r; this.sendNaws(); }
  write(buf) {
    const out = [];
    for (const b of buf) { out.push(b); if (b === IAC) out.push(IAC); }
    super.write(Buffer.from(out));
  }
}

class LocalTransport extends Transport {
  open() {
    const pty = require('node-pty');
    const l = this.session.local;
    const args = (l.args || '').match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, '')) || [];
    const env = { ...process.env, TERM: 'xterm-256color' };
    delete env.ELECTRON_RUN_AS_NODE;
    this.p = pty.spawn(l.shell || 'powershell.exe', args, {
      name: 'xterm-256color', cols: this.cols || 120, rows: this.rows || 30,
      cwd: l.cwd || process.env.USERPROFILE || process.cwd(),
      env,
      useConpty: true,
    });
    // node-pty emits strings decoded as UTF-8
    this.p.onData((d) => this.emit('data', Buffer.from(d, 'utf8')));
    this.p.onExit(({ exitCode }) => this._closed(`进程已退出 (code ${exitCode})`));
    setImmediate(() => this._opened());
  }
  write(buf) { if (this.p) this.p.write(buf.toString('utf8')); }
  resize(c, r) { this.cols = c; this.rows = r; try { this.p && this.p.resize(c, r); } catch {} }
  close() { try { this.p && this.p.kill(); } catch {} this._closed('已断开'); }
}

// Bluetooth SPP: Windows maps a paired serial-profile device to a virtual COM port, so the data
// path is the serial driver. Baud rate is nominal (the radio ignores it).
class BtTransport extends SerialTransport {
  portConfig() {
    const bt = this.session.bt || {};
    const base = super.portConfig();
    if (!bt.comPort) throw new Error('该蓝牙设备没有 SPP 串口（请先在 Windows 中配对，或改用支持串口的模块）');
    return { ...base, path: bt.comPort, baudRate: Number(bt.baudRate) || 115200, rtscts: false, xon: false, xoff: false };
  }
  open() {
    try { super.open(); } catch (e) { this._closed(e.message, e); }
  }
}

// --- UDP (VOFA+ style: bind a local port, send to remote ip:port; replies go to last sender) ---
class UdpTransport extends Transport {
  open() {
    const dgram = require('dgram');
    const u = this.session.udp || {};
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.sock = sock;
    this.remote = { host: u.remoteHost || '127.0.0.1', port: Number(u.remotePort) || 1346 };
    sock.on('message', (msg, rinfo) => {
      if (u.followSender !== false) this.remote = { host: rinfo.address, port: rinfo.port };
      this.emit('data', msg);
    });
    sock.on('error', (e) => this._closed('UDP 错误: ' + e.message, e));
    sock.on('close', () => this._closed('UDP 已关闭'));
    sock.bind(Number(u.localPort) || 0, u.bindHost || '0.0.0.0', () => {
      const a = sock.address();
      this.emit('notice', `UDP 监听 ${a.address}:${a.port}，发送到 ${this.remote.host}:${this.remote.port}`);
      this._opened();
    });
  }
  write(buf) { if (this.sock) this.sock.send(buf, this.remote.port, this.remote.host); }
  close() { try { this.sock && this.sock.close(); } catch { this._closed(); } }
}

// --- TCP server: accept clients; RX from all, TX broadcast to all ---
class TcpServerTransport extends Transport {
  open() {
    const t = this.session.tcpserver || {};
    this.clients = new Set();
    const srv = net.createServer((c) => {
      this.clients.add(c);
      c.setNoDelay(true);
      this.emit('notice', `客户端已连接 ${c.remoteAddress}:${c.remotePort}（共 ${this.clients.size} 个）`);
      c.on('data', (d) => this.emit('data', d));
      c.on('close', () => { this.clients.delete(c); this.emit('notice', `客户端断开 ${c.remoteAddress}:${c.remotePort}`); });
      c.on('error', () => {});
    });
    this.srv = srv;
    srv.on('error', (e) => this._closed('TCP 服务端错误: ' + e.message, e));
    srv.listen(Number(t.port) || 1346, t.bindHost || '0.0.0.0', () => {
      this.emit('notice', `TCP 服务端监听 ${t.bindHost || '0.0.0.0'}:${Number(t.port) || 1346}`);
      this._opened();
    });
  }
  write(buf) { for (const c of this.clients) if (!c.destroyed) c.write(buf); }
  info() { return { clients: this.clients ? this.clients.size : 0 }; }
  close() {
    for (const c of this.clients || []) c.destroy();
    if (this.srv) this.srv.close(() => this._closed('TCP 服务端已关闭')); else this._closed();
  }
}

// --- Demo signal source (like VOFA+ "demo"): FireWater text or JustFloat frames ---
class DemoTransport extends Transport {
  open() {
    const d = this.session.demo || {};
    this.cfg = { proto: d.proto || 'firewater', rate: Math.max(1, Math.min(20000, Number(d.rate) || 100)), channels: Math.max(1, Math.min(16, Number(d.channels) || 4)), freq: Number(d.freq) || 1, amp: Number(d.amp) || 1, noise: Number(d.noise) || 0.05, logs: d.logs !== false };
    this.k = 0;
    this.lineBuf = '';
    this.period = 1000 / this.cfg.rate;
    this.deadline = Date.now();
    // deadline accumulator: Windows timers tick at ~15.6ms, so emit all frames that are due
    this.timer = setInterval(() => {
      const now = Date.now();
      const out = [];
      let guard = 0;
      while (now >= this.deadline && guard++ < 5000) { out.push(this.frame()); this.deadline += this.period; }
      if (now - this.deadline > 1000) this.deadline = now; // do not try to catch up after a stall
      if (out.length) this.emit('data', Buffer.concat(out));
    }, 5);
    setImmediate(() => {
      this._opened();
      this.emit('data', Buffer.from(`\r\nNexTerm 演示信号源：${this.cfg.proto} ${this.cfg.channels} 通道 @ ${this.cfg.rate} 帧/秒\r\n可发送命令：freq <Hz>  amp <幅值>  noise <0-1>  rate <帧/秒>\r\n`));
    });
  }
  frame() {
    const c = this.cfg;
    const t = this.k++ / c.rate;
    const w = 2 * Math.PI * c.freq * t;
    const vals = [];
    for (let i = 0; i < c.channels; i++) {
      const ph = w * (1 + i * 0.5);
      let v;
      switch (i % 4) {
        case 0: v = Math.sin(ph); break;
        case 1: v = Math.cos(ph) * 0.6; break;
        case 2: v = Math.sin(ph) >= 0 ? 0.8 : -0.8; break;
        default: v = ((ph / (2 * Math.PI)) % 1) * 2 - 1;
      }
      vals.push(c.amp * v + (Math.random() - 0.5) * 2 * c.noise);
    }
    if (c.proto === 'justfloat') {
      const b = Buffer.alloc(vals.length * 4 + 4);
      vals.forEach((v, i) => b.writeFloatLE(v, i * 4));
      b.set([0x00, 0x00, 0x80, 0x7f], vals.length * 4);
      return b;
    }
    let s = 'ch:' + vals.map((v) => v.toFixed(4)).join(',') + '\n';
    if (c.logs && this.k % Math.max(1, Math.round(c.rate)) === 0) s += `[${this.k}]I|BMS  V_bus:${(23800 + Math.random() * 40).toFixed(0)} mv,temp:${(25 + Math.sin(t / 5) * 3).toFixed(1)},soc:${(60 - t / 60).toFixed(2)}\r\n`;
    return Buffer.from(s);
  }
  write(buf) {
    this.lineBuf += buf.toString();
    let i;
    while ((i = this.lineBuf.search(/[\r\n]/)) >= 0) {
      const line = this.lineBuf.slice(0, i).trim(); this.lineBuf = this.lineBuf.slice(i + 1);
      const m = /^(freq|amp|noise|rate)\s+(-?[\d.]+)/i.exec(line);
      if (m) {
        const k = m[1].toLowerCase();
        this.cfg[k] = Number(m[2]);
        if (k === 'rate') { this.cfg.rate = Math.max(1, Math.min(20000, this.cfg.rate)); this.period = 1000 / this.cfg.rate; this.deadline = Date.now(); }
        if (this.cfg.proto !== 'justfloat') this.emit('data', Buffer.from(`ok ${k}=${m[2]}\r\n`));
      } else if (line && this.cfg.proto !== 'justfloat') this.emit('data', Buffer.from(`unknown: ${line}\r\n`));
    }
  }
  close() { clearInterval(this.timer); this.timer = null; this._closed('演示信号源已停止'); }
}

module.exports = { Transport, SerialTransport, BtTransport, PipeTransport, RawTransport, TelnetTransport, LocalTransport, UdpTransport, TcpServerTransport, DemoTransport };
