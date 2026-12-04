// ZMODEM loopback using zmodem.js on both sides, mirroring the renderer's send/receive logic.
const Zmodem = require('zmodem.js/src/zmodem');
const crypto = require('crypto');
const data = crypto.randomBytes(100000);
let A, B; // A = our app (receiver when remote does sz); B = remote acting as sender after handshake
const received = [];
A = new Zmodem.Sentry({
  to_terminal: () => {}, on_retract: () => {},
  sender: (oct) => setImmediate(() => B.consume(oct)),
  on_detect: (det) => {
    const zs = det.confirm();
    zs.on('offer', (xfer) => {
      const d = xfer.get_details();
      xfer.on('input', (p) => received.push(Uint8Array.from(p)));
      xfer.accept().then(() => {
        const got = Buffer.concat(received.map((c) => Buffer.from(c)));
        console.log('A received', d.name, got.length, 'bytes, match =', got.equals(data));
      });
    });
    zs.on('session_end', () => console.log('A session_end'));
    zs.start();
  },
});
B = new Zmodem.Sentry({
  to_terminal: () => {}, on_retract: () => {},
  sender: (oct) => setImmediate(() => A.consume(oct)),
  on_detect: async (det) => {
    const zs = det.confirm();
    if (zs.type !== 'send') return console.log('B unexpected', zs.type);
    const xfer = await zs.send_offer({ name: 'fw.bin', size: data.length, mtime: new Date(), files_remaining: 1, bytes_remaining: data.length });
    const CH = 8192;
    for (let off = 0; off < data.length; off += CH) {
      const piece = data.subarray(off, off + CH);
      if (off + CH >= data.length) await xfer.end(Array.from(piece)); else xfer.send(Array.from(piece));
    }
    await zs.close();
    console.log('B done');
  },
});
// "sz" on the remote prints ZRQINIT; our side (A) sees it
A.consume(Array.from(Buffer.from('**\x18B00000000000000\r\x8a\x11', 'latin1')));
setTimeout(() => process.exit(0), 5000);
