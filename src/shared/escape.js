'use strict';
// SecureCRT-compatible "send string" escapes:
//   \r \n \t \b \e(ESC) \\ \xHH \0 and \p (pause 1s) / \p{ms}
// Returns an array of segments: { text } | { bytes: number[] } | { pause: ms }

function parseSendString(src) {
  const segs = [];
  let buf = '';
  const flush = () => { if (buf) { segs.push({ text: buf }); buf = ''; } };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c !== '\\' || i === src.length - 1) { buf += c; continue; }
    const n = src[++i];
    switch (n) {
      case 'r': buf += '\r'; break;
      case 'n': buf += '\n'; break;
      case 't': buf += '\t'; break;
      case 'b': buf += '\b'; break;
      case 'e': buf += '\x1b'; break;
      case '0': buf += '\0'; break;
      case '\\': buf += '\\'; break;
      case 'x': {
        const hex = src.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) { flush(); segs.push({ bytes: [parseInt(hex, 16)] }); i += 2; }
        else buf += '\\x';
        break;
      }
      case 'p': {
        flush();
        const m = /^\{(\d+)\}/.exec(src.slice(i + 1));
        if (m) { segs.push({ pause: +m[1] }); i += m[0].length; } else segs.push({ pause: 1000 });
        break;
      }
      default: buf += '\\' + n;
    }
  }
  flush();
  return segs;
}

// "AA 55 0x01,ff" -> Uint8Array
function parseHex(str) {
  const clean = str.replace(/0x/gi, ' ').replace(/[^0-9a-fA-F]+/g, ' ').trim();
  if (!clean) return new Uint8Array(0);
  const parts = clean.split(' ').flatMap((p) => (p.length > 2 ? p.match(/.{1,2}/g) : [p]));
  return Uint8Array.from(parts.map((p) => parseInt(p, 16)));
}

function toHex(bytes, sep = ' ') {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += (i ? sep : '') + bytes[i].toString(16).padStart(2, '0').toUpperCase();
  return s;
}

module.exports = { parseSendString, parseHex, toHex };
