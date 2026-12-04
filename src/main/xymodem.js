'use strict';
// XMODEM (checksum/CRC, 128/1K) and YMODEM batch sender.
const fs = require('fs');
const path = require('path');

const SOH = 0x01, STX = 0x02, EOT = 0x04, ACK = 0x06, NAK = 0x15, CAN = 0x18, C = 0x43, SUB = 0x1a;

function crc16(buf) {
  let crc = 0;
  for (const b of buf) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

class ByteReader {
  constructor() { this.q = []; this.waiter = null; }
  push(d) { for (const b of d) this.q.push(b); this._wake(); }
  _wake() { if (this.waiter && this.q.length) { const w = this.waiter; this.waiter = null; clearTimeout(w.t); w.res(this.q.shift()); } }
  read(timeout) {
    if (this.q.length) return Promise.resolve(this.q.shift());
    return new Promise((res) => { this.waiter = { res, t: setTimeout(() => { this.waiter = null; res(-1); }, timeout) }; });
  }
  drain() { this.q = []; }
}

function block(num, data, size, useCrc) {
  const hdr = Buffer.from([size === 1024 ? STX : SOH, num & 0xff, 0xff - (num & 0xff)]);
  const payload = Buffer.alloc(size, SUB);
  data.copy(payload);
  let tail;
  if (useCrc) { const c = crc16(payload); tail = Buffer.from([c >> 8, c & 0xff]); }
  else { let s = 0; for (const b of payload) s = (s + b) & 0xff; tail = Buffer.from([s]); }
  return Buffer.concat([hdr, payload, tail]);
}

async function sendFiles(conn, proto, files, progress) {
  const rd = new ByteReader();
  let cancelled = false;
  conn.dataTap = (d) => rd.push(d);
  conn.xferCancel = () => { cancelled = true; };
  const w = (b) => conn.rawWrite(b);
  const fail = (m) => { w(Buffer.from([CAN, CAN, CAN, CAN, CAN])); throw new Error(m); };

  // wait for receiver handshake: 'C' (CRC) or NAK (checksum)
  const handshake = async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      if (cancelled) fail('已取消');
      const b = await rd.read(1000);
      if (b === C) return true;
      if (b === NAK) return false;
      if (b === CAN) throw new Error('接收方取消');
    }
    throw new Error('等待接收方超时（60s）');
  };

  const sendBlock = async (pkt) => {
    for (let retry = 0; retry < 10; retry++) {
      if (cancelled) fail('已取消');
      w(pkt);
      const r = await rd.read(10000);
      if (r === ACK) return;
      if (r === CAN) { const r2 = await rd.read(1000); if (r2 === CAN) throw new Error('接收方取消'); }
    }
    fail('重试次数过多');
  };

  const sendEot = async () => {
    for (let i = 0; i < 10; i++) { w(Buffer.from([EOT])); const r = await rd.read(5000); if (r === ACK) return; }
    throw new Error('EOT 未确认');
  };

  try {
    const isY = proto === 'ymodem';
    const size = proto === 'xmodem' ? 128 : 1024;
    let total = 0;
    for (const f of files) total += fs.statSync(f).size;
    let sentAll = 0;
    for (const f of files) {
      const data = fs.readFileSync(f);
      const name = path.basename(f);
      let useCrc = await handshake();
      if (isY) {
        const hdr = Buffer.from(`${name}\0${data.length} ${Math.floor(fs.statSync(f).mtimeMs / 1000).toString(8)} 0\0`, 'latin1');
        await sendBlock(block(0, hdr, hdr.length > 128 ? 1024 : 128, true));
        useCrc = await handshake();
      }
      let num = 1;
      for (let off = 0; off < data.length; off += size) {
        const chunk = data.subarray(off, off + size);
        const bs = chunk.length <= 128 ? 128 : size;
        await sendBlock(block(num++, chunk, bs, useCrc));
        sentAll += chunk.length;
        progress({ name, done: Math.min(off + size, data.length), total: data.length, all: sentAll, allTotal: total });
      }
      await sendEot();
    }
    if (isY) {
      await handshake();
      await sendBlock(block(0, Buffer.alloc(0), 128, true));
    }
    progress({ finished: true });
    return true;
  } catch (e) {
    progress({ finished: true, error: e.message });
    throw e;
  } finally {
    conn.dataTap = null;
    conn.xferCancel = null;
  }
}

module.exports = { sendFiles, crc16 };
