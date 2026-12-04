// Fake device on \\.\pipe\nexterm_test: prints log lines, echoes input, answers commands,
// "rx" -> XMODEM-CRC/1K receiver that saves to tools/received.bin
const net = require('net');
const fs = require('fs');
const path = require('path');
const lines = ['[I] gw motor speed=1000', '[E] can rx motor err index 3', '[I] battery 87%', '[W] gps wr send timeout', '[I] infrared ok', '中文日志：电机状态正常'];
let n = 0;

function crc16(buf) {
  let crc = 0;
  for (const b of buf) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return crc;
}

net.createServer((s) => {
  s.write('\r\nFakeDevice v1.2 ready\r\n> ');
  let quiet = false;
  const t = setInterval(() => { if (!quiet) s.write(`\r\n${lines[n++ % lines.length]}`); }, 300);
  let buf = '';
  let xm = null; // xmodem receive state
  const startRx = () => {
    quiet = true;
    xm = { buf: Buffer.alloc(0), data: [], expect: 1, timer: setInterval(() => { if (!xm.started) s.write('C'); }, 500) };
  };
  const onXm = (d) => {
    xm.buf = Buffer.concat([xm.buf, d]);
    for (;;) {
      const b0 = xm.buf[0];
      if (b0 === undefined) return;
      if (b0 === 0x04) { // EOT
        xm.buf = xm.buf.subarray(1);
        s.write(Buffer.from([0x06]));
        clearInterval(xm.timer);
        const all = Buffer.concat(xm.data);
        let end = all.length; while (end > 0 && all[end - 1] === 0x1a) end--;
        fs.writeFileSync(path.join(__dirname, 'received.bin'), all.subarray(0, end));
        const blocks = xm.data.length;
        xm = null; quiet = false;
        setTimeout(() => s.write(`\r\nxmodem: received ${end} bytes in ${blocks} blocks\r\n> `), 100);
        return;
      }
      const size = b0 === 0x02 ? 1024 : b0 === 0x01 ? 128 : 0;
      if (!size) { xm.buf = xm.buf.subarray(1); continue; }
      const need = 3 + size + 2;
      if (xm.buf.length < need) return;
      const pkt = xm.buf.subarray(0, need); xm.buf = xm.buf.subarray(need);
      xm.started = true;
      const payload = pkt.subarray(3, 3 + size);
      const crc = (pkt[3 + size] << 8) | pkt[4 + size];
      if (pkt[1] + pkt[2] !== 255 || crc16(payload) !== crc) { s.write(Buffer.from([0x15])); continue; }
      if (pkt[1] === (xm.expect & 0xff)) { xm.data.push(Buffer.from(payload)); xm.expect++; }
      s.write(Buffer.from([0x06]));
    }
  };
  s.on('data', (d) => {
    if (xm) return onXm(d);
    s.write(d); // echo
    buf += d.toString();
    let i;
    while ((i = buf.search(/[\r\n]/)) >= 0) {
      const cmd = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (cmd === 'fact read version') s.write('\r\nversion: MCU v0.1.11 build 2026-12-01\r\n> ');
      else if (cmd === 'rx') { s.write('\r\nwaiting for XMODEM...\r\n'); startRx(); return; }
      else if (cmd) s.write(`\r\nunknown: ${cmd}\r\n> `);
    }
  });
  s.on('close', () => { clearInterval(t); if (xm) clearInterval(xm.timer); });
  s.on('error', () => clearInterval(t));
}).listen('\\\\.\\pipe\\nexterm_test', () => console.log('listening'));
