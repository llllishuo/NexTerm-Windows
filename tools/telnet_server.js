// Minimal telnet server on 2323: negotiates TTYPE/NAWS/ECHO/SGA and prints what it learned.
const net = require('net');
const IAC = 255, DO = 253, WILL = 251, SB = 250, SE = 240;
net.createServer((s) => {
  const got = [];
  s.write(Buffer.from([IAC, DO, 24, IAC, DO, 31, IAC, WILL, 1, IAC, WILL, 3]));
  setTimeout(() => s.write(Buffer.from([IAC, SB, 24, 1, IAC, SE])), 200);
  let raw = Buffer.alloc(0);
  s.on('data', (d) => {
    raw = Buffer.concat([raw, d]);
    // parse subnegotiations
    for (let i = 0; i < raw.length - 2; i++) {
      if (raw[i] === IAC && raw[i + 1] === SB) {
        const end = raw.indexOf(SE, i);
        if (end < 0) break;
        const sub = raw.subarray(i + 2, end - 1);
        if (sub[0] === 24) got.push('TTYPE=' + sub.subarray(2).toString());
        if (sub[0] === 31) got.push(`NAWS=${(sub[1] << 8) | sub[2]}x${(sub[3] << 8) | sub[4]}`);
        raw = Buffer.concat([raw.subarray(0, i), raw.subarray(end + 1)]); i = -1;
      }
    }
    const text = raw.toString('latin1').replace(/\xff[\xfb-\xfe]./g, '');
    if (text.includes('\r')) { s.write(`\r\nserver saw: ${JSON.stringify(text.trim())}  ${got.join(' ')}\r\n`); raw = Buffer.alloc(0); }
  });
  s.on('error', () => {});
}).listen(2323, '127.0.0.1', () => console.log('telnet test on 2323'));
