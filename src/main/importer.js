'use strict';
// Importer for SecureCRT plain-text configuration (Data\settings\config or %APPDATA%\VanDyke\Config).
// Only reads the user's own INI files; no binary is touched.
const fs = require('fs');
const path = require('path');
const { normalizeSession, uid } = require('../shared/defaults');

function readIni(file) {
  let txt = fs.readFileSync(file);
  // SecureCRT writes UTF-8 (optionally with BOM)
  txt = txt.toString('utf8').replace(/^\uFEFF/, '');
  const lines = txt.split(/\r?\n/);
  const map = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^([SDBZ]):"(.+?)"=(.*)$/.exec(lines[i]);
    if (!m) continue;
    const [, t, key, val] = m;
    if (t === 'S') map[key] = val;
    else if (t === 'D') map[key] = parseInt(val, 16) | 0;
    else if (t === 'Z') {
      const n = parseInt(val, 16) || 0;
      map[key] = lines.slice(i + 1, i + 1 + n).map((l) => l.replace(/^ /, ''));
      i += n;
    } else if (t === 'B') {
      const len = parseInt(val, 16) || 0;
      const bytes = [];
      while (bytes.length < len && i + 1 < lines.length && /^ [0-9a-f]{2}( |$)/.test(lines[i + 1])) {
        i++; bytes.push(...lines[i].trim().split(/\s+/).map((h) => parseInt(h, 16)));
      }
      map[key] = Buffer.from(bytes.slice(0, len));
    }
  }
  return map;
}

function logfontName(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 92) return null;
  const height = Math.abs(buf.readInt32LE(0));
  const face = buf.subarray(28, 92).toString('utf16le').replace(/\0.*$/s, '');
  return { face, height };
}

function convertLogPath(p) {
  if (!p) return '';
  // SecureCRT tokens -> NexTerm tokens (%S %H %Y %M %D %h %m %s are mostly identical)
  return p.replace(/\$\{VDS_USER_DATA_PATH\}\\?/i, '').replace(/\$\{VDS_CONFIG_PATH\}\\?/i, '');
}

function convertSession(map, name, folder) {
  const s = normalizeSession({ id: uid('s'), name, folder });
  const proto = (map['Protocol Name'] || '').toLowerCase();
  const enc = (map['Output Transformer Name'] || 'UTF-8').toLowerCase();
  s.term.encoding = enc.includes('utf') ? 'utf-8' : enc.includes('gb') || enc.includes('936') ? 'gbk' : enc.includes('big5') ? 'big5' : 'utf-8';
  s.term.scrollback = Math.max(1000, map['Scrollback'] || 10000);
  s.term.localEcho = !!map['Local Echo'];
  if ('Newline Mode' in map) s.term.newline = map['Newline Mode'] ? 'on' : 'off';
  s.term.enter = 'CR';
  s.send.lineDelay = map['Line Send Delay'] || 0;
  s.send.charDelay = map['Character Send Delay'] || 0;
  s.send.initialCR = !!map['Send Initial Carriage Return'] && proto === 'serial';
  // Font is intentionally not imported (global modern font is used); kept in notes for reference.
  const font = logfontName(map['Normal Font v2']);
  if (font && font.face) s.notes = `SecureCRT 字体: ${font.face}`;
  if (map['Color Scheme']) s.term.scheme = map['Color Scheme'];
  const kw = map['Keyword Set'];
  if (kw && kw !== '<无>' && kw !== '<None>') s.keywordSet = kw;
  s.log.auto = !!map['Start Log Upon Connect'];
  s.log.raw = !!map['Raw Log'];
  if (s.log.auto && map['Log Filename V2']) s.log.file = convertLogPath(map['Log Filename V2']);
  s.reconnect.enabled = map['Auto Reconnect'] === 1;
  s.term.termType = map['Use Terminal Type'] && map['Terminal Type'] ? map['Terminal Type'] : 'xterm-256color';

  if (proto === 'serial') {
    const com = map['Com Port'] || '';
    if (/named pipe/i.test(com)) {
      s.protocol = 'pipe';
      s.pipe.name = map['Name Of Pipe'] || '';
    } else {
      s.protocol = 'serial';
      s.serial.path = com;
    }
    s.serial.baudRate = map['Baud Rate'] || 115200;
    s.serial.dataBits = map['Data Bits'] || 8;
    s.serial.stopBits = [1, 1.5, 2][map['Stop Bits']] || 1;
    s.serial.parity = ['none', 'odd', 'even', 'mark', 'space'][map['Parity']] || 'none';
    s.serial.flow = map['CTS Flow'] ? 'rts' : map['XON Flow'] ? 'xon' : 'none';
    s.serial.dtr = map['DTR Flow Control'] !== 0;
    s.serial.rts = map['RTS Flow Control'] !== 0;
  } else if (proto.startsWith('ssh')) {
    s.protocol = 'ssh';
    s.host = map['Hostname'] || '';
    s.port = map['[SSH2] Port'] || 22;
    s.username = map['Username'] || '';
    s.auth.keyFile = map['Identity Filename V2'] || '';
    s.ssh.x11 = !!map['Forward X11'];
    s.ssh.keepalive = map['Idle NO-OP Check'] ? map['Idle NO-OP Timeout'] || 60 : 30;
    const fwd = [];
    for (const l of map['Port Forward Table V2'] || []) {
      const p = l.split(',');
      // name,localPort?,... format varies; keep best effort
      if (p.length >= 5) fwd.push({ type: 'L', bindHost: '127.0.0.1', bindPort: +p[2] || 0, destHost: p[3], destPort: +p[4] || 0, enabled: true, name: p[0] });
    }
    s.ssh.forwards = fwd.filter((f) => f.bindPort && f.destPort);
  } else if (proto === 'telnet' || proto === 'telnet/tls') {
    s.protocol = 'telnet'; s.host = map['Hostname'] || ''; s.port = map['[Telnet] Port'] || 23;
  } else if (proto === 'raw') {
    s.protocol = 'raw'; s.host = map['Hostname'] || ''; s.port = map['[Raw] Port'] || map['Port'] || 23;
  } else if (proto === 'local shell') {
    s.protocol = 'local'; s.local.shell = map['Shell Path'] || 'powershell.exe';
  } else {
    return null;
  }
  // Login script (Expect/Send) from "Use Login Script" + "Login Script V3" (best effort)
  if (map['Use Login Script'] && map['Login Script V3']) {
    const parts = String(map['Login Script V3']).split(/\x1f|\|/);
    for (let i = 0; i + 1 < parts.length; i += 2) s.login.steps.push({ expect: parts[i], send: parts[i + 1] });
  }
  return s;
}

function walk(dir, rel, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, rel ? rel + '/' + e.name : e.name, out);
    else if (e.name.endsWith('.ini') && !e.name.startsWith('__') && e.name !== 'Default.ini') out.push({ file: p, rel, name: e.name.slice(0, -4) });
  }
}

function hexColor(rrggbb00) { return '#' + String(rrggbb00).slice(0, 6).toLowerCase(); }
function colorref(v) { const n = parseInt(v, 16); return '#' + [n & 255, (n >> 8) & 255, (n >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join(''); }

function importSecureCRT(configDir) {
  const result = { sessions: [], commands: [], keywords: {}, schemes: {}, warnings: [], configDir };
  if (!fs.existsSync(path.join(configDir, 'Sessions'))) {
    const alt = path.join(configDir, 'Data', 'settings', 'config');
    if (fs.existsSync(path.join(alt, 'Sessions'))) configDir = result.configDir = alt;
    else throw new Error('未找到 Sessions 目录，请选择 SecureCRT 的 Config 目录（包含 Sessions 文件夹）');
  }

  // Sessions
  const files = [];
  walk(path.join(configDir, 'Sessions'), '', files);
  for (const f of files) {
    try {
      const s = convertSession(readIni(f.file), f.name, f.rel || '');
      if (s) result.sessions.push(s); else result.warnings.push(`跳过不支持的协议: ${f.name}`);
    } catch (e) { result.warnings.push(`${f.name}: ${e.message}`); }
  }

  // Command Manager (Commands/<folder>/__Commands__.ini)
  const cmdRoot = path.join(configDir, 'Commands');
  const walkCmd = (dir, rel) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkCmd(p, rel ? rel + '/' + e.name : e.name);
      else if (e.name === '__Commands__.ini') {
        const map = readIni(p);
        for (const [k, v] of Object.entries(map)) {
          if (!Array.isArray(v)) continue;
          for (const line of v) {
            const parsed = parseCsvLine(line);
            if (parsed[0] !== 'SEND' && parsed[0] !== 'SENDHEX' && parsed[0] !== 'SCRIPT') continue;
            // SecureCRT stores the backslash escaped: \\r\\n -> \r\n
            const text = parsed[1].replace(/\\\\/g, '\\');
            result.commands.push({
              id: uid('c'), folder: rel || k, label: parsed[2] || text, text,
              type: parsed[0] === 'SENDHEX' ? 'hex' : parsed[0] === 'SCRIPT' ? 'script' : 'text', color: '',
            });
          }
        }
      }
    }
  };
  walkCmd(cmdRoot, '');
  // folder order
  try {
    const fd = readIni(path.join(cmdRoot, '__FolderData__.ini'));
    result.commandFolders = String(fd['Folder List'] || '').split(':').filter(Boolean);
  } catch { result.commandFolders = [...new Set(result.commands.map((c) => c.folder))]; }

  // Button bar (ButtonBarV5.ini)
  try {
    const bb = readIni(path.join(configDir, 'ButtonBarV5.ini'));
    for (const [bar, v] of Object.entries(bb)) {
      if (!Array.isArray(v)) continue;
      for (const line of v) {
        const p = parseCsvLine(line);
        if (p[0] === 'SEND') result.commands.push({ id: uid('c'), folder: '按钮栏/' + bar, label: p[2] || p[1], text: p[1].replace(/\\\\/g, '\\'), type: 'text' });
      }
    }
  } catch {}

  // Keyword sets
  const kwDir = path.join(configDir, 'Keywords');
  try {
    for (const f of fs.readdirSync(kwDir)) {
      if (!f.endsWith('.ini')) continue;
      const map = readIni(path.join(kwDir, f));
      const items = (map['Keyword List V2'] || []).map((l) => {
        const m = /^"((?:[^"]|"")*)",([0-9a-f]+),([0-9a-f]+)/i.exec(l);
        if (!m) return null;
        return { text: m[1].replace(/""/g, '"'), color: colorref(m[2]), regex: false, bold: (parseInt(m[3], 16) & 1) === 1, enabled: true };
      }).filter(Boolean);
      result.keywords[f.slice(0, -4)] = { matchCase: !!map['Match Case'], wholeLine: !!map['Regex Line Mode'], items };
    }
  } catch {}

  // Color schemes + ANSI palettes from Global.ini
  try {
    const g = readIni(path.join(configDir, 'Global.ini'));
    const palettes = {};
    for (const l of g['ANSI Color Palettes'] || []) {
      const p = l.split(',');
      if (p.length >= 17) palettes[p[0]] = p.slice(1, 17).map(hexColor);
    }
    for (const l of g['Color Schemes'] || []) {
      const p = l.split(',');
      if (p.length < 19) continue;
      const pal = palettes[p[18]] || null;
      result.schemes[p[0]] = { foreground: hexColor(p[2]), background: hexColor(p[10]), palette: pal, cursor: hexColor(p[2]) };
    }
  } catch {}

  // Known hosts are SecureCRT-specific key blobs; we only report the count.
  try {
    const kh = fs.readFileSync(path.join(configDir, 'KnownHosts', 'HostKeyDB.txt'), 'utf8').trim().split(/\r?\n/).length;
    result.warnings.push(`SecureCRT 已知主机 ${kh} 条未导入（首次连接时会重新确认指纹）`);
  } catch {}
  return result;
}

function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

module.exports = { importSecureCRT, readIni, parseCsvLine };
