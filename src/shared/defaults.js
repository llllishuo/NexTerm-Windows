'use strict';
// Shared between main and renderer (bundled by esbuild for the renderer).

const PROTOCOLS = {
  serial: { label: '串口', short: 'COM' },
  bluetooth: { label: '蓝牙', short: 'BT' },
  ssh: { label: 'SSH2', short: 'SSH' },
  telnet: { label: 'Telnet', short: 'TEL' },
  raw: { label: 'Raw TCP', short: 'TCP' },
  pipe: { label: '命名管道', short: 'PIPE' },
  local: { label: '本地 Shell', short: 'SH' },
  udp: { label: 'UDP', short: 'UDP' },
  tcpserver: { label: 'TCP 服务端', short: 'SRV' },
  demo: { label: '演示信号', short: 'DEMO' },
};

const BAUD_RATES = [110, 300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200,
  128000, 230400, 256000, 460800, 500000, 921600, 1000000, 1382400, 1500000, 2000000, 3000000];

const ENCODINGS = [
  ['utf-8', 'UTF-8'], ['gbk', 'GBK'], ['gb18030', 'GB18030'], ['big5', 'Big5'],
  ['shift_jis', 'Shift-JIS'], ['euc-kr', 'EUC-KR'], ['windows-1252', 'Latin-1 / CP1252'],
];

function uid(prefix = 'id') {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function defaultSession() {
  return {
    id: '', name: '新会话', folder: '', protocol: 'serial', favorite: false, color: '', notes: '',
    host: '', port: 22, username: '',
    auth: { savePassword: false, keyFile: '', useAgent: true },
    serial: { path: '', baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1, flow: 'none', dtr: true, rts: true },
    bt: { name: '', address: '', id: '', comPort: '', kind: 'classic', baudRate: 115200 },
    pipe: { name: '' },
    local: { shell: 'powershell.exe', args: '', cwd: '' },
    udp: { localPort: 1347, remoteHost: '127.0.0.1', remotePort: 1346, bindHost: '0.0.0.0', followSender: true },
    tcpserver: { port: 1346, bindHost: '0.0.0.0' },
    demo: { proto: 'firewater', rate: 200, channels: 4, freq: 1, amp: 1, noise: 0.05, logs: true },
    ssh: { keepalive: 30, x11: false, compress: false, forwards: [] },
    term: {
      encoding: 'utf-8', scheme: '', fontFamily: '', fontSize: 0, scrollback: 10000,
      enter: 'CR', localEcho: false, backspace: 'DEL', termType: 'xterm-256color', cursorStyle: '',
      newline: 'auto', // LF -> CRLF on receive: 'auto' (serial/pipe/raw) | 'on' | 'off'
    },
    send: { lineDelay: 0, charDelay: 0, initialCR: false },
    keywordSet: '',
    log: { auto: false, file: '', timestamp: true, raw: false, append: true },
    reconnect: { enabled: false, delay: 3 },
    login: { steps: [] },
    display: { timestamp: false, hex: false },
  };
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(over)) return out;
  for (const k of Object.keys(over)) {
    if (isObj(base[k]) && isObj(over[k])) out[k] = deepMerge(base[k], over[k]);
    else if (over[k] !== undefined) out[k] = over[k];
  }
  return out;
}
function normalizeSession(s) { return deepMerge(defaultSession(), s || {}); }

function defaultSettings() {
  return {
    theme: 'dark', // dark | light | system
    accent: '#5b8cff',
    uiFontSize: 13,
    fontFamily: 'Cascadia Mono, JetBrains Mono, Consolas, "Lucida Console", "Microsoft YaHei Mono", monospace',
    fontSize: 14,
    lineHeight: 1.15,
    scheme: 'NexTerm Dark',
    cursorStyle: 'block', cursorBlink: true,
    copyOnSelect: true, rightClickPaste: false, confirmClose: true,
    settingsVersion: 2,
    pasteWarnLines: 5,
    logDir: '', // empty -> <data>/logs
    logTemplate: '%S_%Y%M%D_%h%m%s.log',
    showCommandBar: true, showQuickSend: true, sidebarWidth: 280, sidebarVisible: true,
    restoreTabs: true,
    renderer: 'webgl',
    wordSeparators: ' ()[]{}\',"`;:',
    bellSound: false,
  };
}

const LOG_TOKENS = [
  ['%S', '会话名'], ['%H', '主机/端口'], ['%Y', '年'], ['%M', '月'], ['%D', '日'],
  ['%h', '时'], ['%m', '分'], ['%s', '秒'], ['%t', '毫秒'], ['%%', '%'],
];

function pad(n, w = 2) { return String(n).padStart(w, '0'); }
function expandLogTemplate(tpl, ctx, d = new Date()) {
  return tpl.replace(/%[SHYMDhmst%]/g, (t) => {
    switch (t) {
      case '%S': return ctx.session || 'session';
      case '%H': return ctx.host || '';
      case '%Y': return String(d.getFullYear());
      case '%M': return pad(d.getMonth() + 1);
      case '%D': return pad(d.getDate());
      case '%h': return pad(d.getHours());
      case '%m': return pad(d.getMinutes());
      case '%s': return pad(d.getSeconds());
      case '%t': return pad(d.getMilliseconds(), 3);
      case '%%': return '%';
    }
    return t;
  }).replace(/[<>:"|?*]/g, (c, i, s) => (c === ':' && i === 1 ? c : '_'));
}

function sessionSummary(s) {
  switch (s.protocol) {
    case 'serial': {
      const p = { none: 'N', even: 'E', odd: 'O', mark: 'M', space: 'S' }[s.serial.parity] || 'N';
      return `${s.serial.path || '?'} ${s.serial.baudRate} ${s.serial.dataBits}${p}${s.serial.stopBits}`;
    }
    case 'ssh': return `${s.username ? s.username + '@' : ''}${s.host}:${s.port || 22}`;
    case 'bluetooth': return s.bt.comPort ? `${s.bt.name || s.bt.address || '蓝牙'} (${s.bt.comPort})` : (s.bt.name || s.bt.address || '未选择蓝牙设备');
    case 'telnet': return `${s.host}:${s.port || 23}`;
    case 'raw': return `${s.host}:${s.port}`;
    case 'pipe': return `\\\\.\\pipe\\${s.pipe.name}`;
    case 'local': return s.local.shell;
    case 'udp': return `UDP :${s.udp.localPort} ⇄ ${s.udp.remoteHost}:${s.udp.remotePort}`;
    case 'tcpserver': return `TCP 监听 ${s.tcpserver.bindHost}:${s.tcpserver.port}`;
    case 'demo': return `演示 ${s.demo.proto} ${s.demo.channels}ch @${s.demo.rate}Hz`;
  }
  return '';
}

module.exports = {
  PROTOCOLS, BAUD_RATES, ENCODINGS, LOG_TOKENS, uid, defaultSession, normalizeSession,
  defaultSettings, deepMerge, expandLogTemplate, sessionSummary,
};
