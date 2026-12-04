'use strict';
const fs = require('fs');
const path = require('path');
const { expandLogTemplate } = require('../shared/defaults');

function stamp(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}] `;
}

// Byte-level ANSI/VT escape stripper that keeps state across chunks.
class AnsiStripper {
  constructor() { this.st = 0; }
  push(buf) {
    const out = Buffer.allocUnsafe(buf.length);
    let o = 0;
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      switch (this.st) {
        case 0:
          if (b === 0x1b) this.st = 1;
          else if (b === 0x9b) this.st = 2;
          else if (b === 0x0d || b === 0x07 || b === 0x00 || b === 0x0e || b === 0x0f) { /* drop CR/BEL/NUL/SO/SI */ }
          else if (b === 0x08) { if (o > 0 && out[o - 1] !== 0x0a) o--; }
          else out[o++] = b;
          break;
        case 1: // after ESC
          if (b === 0x5b) this.st = 2; // CSI
          else if (b === 0x5d || b === 0x50 || b === 0x5f || b === 0x5e) this.st = 3; // OSC/DCS/APC/PM
          else if (b === 0x28 || b === 0x29 || b === 0x23 || b === 0x25) this.st = 5; // charset designators: one more byte
          else this.st = 0;
          break;
        case 2: // CSI params until final byte
          if (b >= 0x40 && b <= 0x7e) this.st = 0;
          break;
        case 3: // string until BEL or ST
          if (b === 0x07) this.st = 0; else if (b === 0x1b) this.st = 4;
          break;
        case 4: this.st = b === 0x5c ? 0 : 3; break;
        case 5: this.st = 0; break;
      }
    }
    return out.subarray(0, o);
  }
}

class SessionLogger {
  constructor({ file, timestamp = true, raw = false, append = true }) {
    this.file = file;
    this.timestamp = timestamp;
    this.raw = raw;
    this.atLineStart = true;
    this.strip = raw ? null : new AnsiStripper();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.fd = fs.openSync(file, append ? 'a' : 'w');
    this.bytes = 0;
  }
  static resolve(template, dir, ctx) {
    let f = expandLogTemplate(template, ctx);
    if (!path.isAbsolute(f)) f = path.join(dir, f);
    // unique name when in use / exists and not appending a template without time tokens
    return f;
  }
  note(text) {
    const line = (this.atLineStart ? '' : '\n') + (this.timestamp ? stamp() : '') + text + '\n';
    this._write(Buffer.from(line, 'utf8'));
    this.atLineStart = true;
  }
  write(buf) {
    if (!this.fd) return;
    let data = this.strip ? this.strip.push(buf) : buf;
    if (!data.length) return;
    if (!this.timestamp || this.raw) { this._write(data); return; }
    const parts = [];
    let start = 0;
    for (let i = 0; i < data.length; i++) {
      if (this.atLineStart) { parts.push(Buffer.from(stamp(), 'ascii')); this.atLineStart = false; }
      if (data[i] === 0x0a) { parts.push(data.subarray(start, i + 1)); start = i + 1; this.atLineStart = true; }
    }
    if (start < data.length) parts.push(data.subarray(start));
    this._write(Buffer.concat(parts));
  }
  _write(b) {
    try { fs.writeSync(this.fd, b); this.bytes += b.length; } catch { /* disk errors are non-fatal */ }
  }
  close() {
    if (this.fd) { try { fs.closeSync(this.fd); } catch {} this.fd = null; }
  }
}

module.exports = { SessionLogger, AnsiStripper, stamp };
