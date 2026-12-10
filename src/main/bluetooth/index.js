'use strict';
// Bluetooth bridge: talks to Windows WinRT through the bt.ps1 helper.
// Scope: classic SPP (serial over Bluetooth) is fully supported; BLE devices can be listed and
// their GATT services inspected, but BLE UART data transfer is not implemented.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

function scriptPath() {
  const p = path.join(__dirname, 'bt.ps1');
  // inside a packaged app the helper lives in app.asar.unpacked so PowerShell can read it
  return p.includes('app.asar') ? p.replace('app.asar', 'app.asar.unpacked') : p;
}

function powershellExe() {
  const win = process.env.SystemRoot || 'C:\\Windows';
  const ps5 = path.join(win, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(ps5)) return ps5;
  return 'powershell.exe';
}

// Runs bt.ps1 and returns { lines, done, killed, stderr }.
// `onLine` is called for every stdout line as it arrives (scan mode streams devices).
function run(mode, args = [], { timeoutMs = 30000, onLine } = {}) {
  const script = scriptPath();
  if (!fs.existsSync(script)) return Promise.resolve({ lines: [], done: false, killed: false, stderr: 'bt.ps1 not found: ' + script });
  const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Mode', mode];
  for (const [k, v] of Object.entries(args)) if (v != null && v !== '') argv.push('-' + k, String(v));
  return new Promise((resolve) => {
    const cp = spawn(powershellExe(), argv, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = [];
    let buf = '', err = '', killed = false, done = false;
    const timer = setTimeout(() => { killed = true; try { cp.kill(); } catch {} }, timeoutMs);
    cp.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        lines.push(line);
        if (line.includes('"done":true')) done = true;
        if (onLine) { try { onLine(line); } catch {} }
      }
    });
    cp.stderr.on('data', (d) => { err += d.toString('utf8'); });
    cp.on('close', () => { clearTimeout(timer); resolve({ lines, done, killed, stderr: err.trim() }); });
    cp.on('error', (e) => { clearTimeout(timer); resolve({ lines, done: false, killed: false, stderr: e.message }); });
  });
}

const parseAll = (lines) => {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.startsWith('[') && !l.startsWith('{')) continue;
    try {
      const v = JSON.parse(l);
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object' && !v.done) return [v];
    } catch {}
  }
  return [];
};

// keep printable text (device names may be Chinese); drop control characters only
const ascii = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();

async function radio() {
  const r = await run('radio', [], { timeoutMs: 15000 });
  const list = parseAll(r.lines).filter((x) => x && x.kind);
  const bt = list.find((x) => x.kind === 'Bluetooth');
  return {
    hasAdapter: !!bt,
    enabled: !!(bt && String(bt.state).toLowerCase() === 'on'),
    name: bt ? ascii(bt.name) : '',
    radios: list.map((x) => ({ name: ascii(x.name), kind: ascii(x.kind), state: ascii(x.state) })),
    error: r.stderr || '',
  };
}

async function known() {
  const r = await run('known', [], { timeoutMs: 20000 });
  return parseAll(r.lines).map(normalize);
}

function normalize(d) {
  if (!d || typeof d !== 'object') return null;
  const mac = (d.mac || '').toUpperCase();
  return {
    id: d.id || '',
    mac,
    name: ascii(d.name) || '(未命名设备)',
    kind: d.kind === 'ble' ? 'ble' : 'classic',
    paired: !!d.paired,
    canPair: d.canPair !== false,
    rssi: typeof d.rssi === 'number' ? d.rssi : null,
    addrType: ascii(d.addrType || ''),
  };
}

// Streams devices as they are discovered; hard-bounded by the timeout (WinRT keeps the helper
// alive for a long time after the scan window, so we never wait for it to exit cleanly).
async function scan(seconds = 8, onDevice) {
  const sec = Math.max(2, Math.min(30, Number(seconds) || 8));
  const seen = new Map();
  const r = await run('scan', { Seconds: sec }, {
    timeoutMs: (sec + 6) * 1000,
    onLine: (line) => {
      if (!line.startsWith('{') || line.includes('"done"')) return;
      let d;
      try { d = JSON.parse(line); } catch { return; }
      const n = normalize(d);
      if (!n || !(n.mac || n.id)) return;
      const key = n.mac || n.id;
      if (seen.has(key)) return;
      seen.set(key, n);
      if (onDevice) onDevice(n);
    },
  });
  return { devices: [...seen.values()], timedOut: r.killed, error: r.killed ? '' : r.stderr, seconds: sec };
}

async function comports() {
  const r = await run('comports', [], { timeoutMs: 20000 });
  return parseAll(r.lines).filter((x) => x && x.comPort).map((x) => ({
    comPort: x.comPort, mac: (x.mac || '').toUpperCase(), name: ascii(x.name), status: ascii(x.status),
  }));
}

async function pair(id, pin) {
  if (!id) throw new Error('缺少设备 ID');
  const r = await run('pair', { Id: id, Pin: pin || '' }, { timeoutMs: 60000 });
  const res = parseAll(r.lines)[0];
  if (!res) throw new Error(r.stderr || '配对失败（设备无响应或需要屏幕确认）');
  return { ok: !!res.ok, status: ascii(res.status) };
}

async function services(id) {
  const r = await run('services', { Id: id }, { timeoutMs: 40000 });
  return parseAll(r.lines).map((s) => ({ uuid: ascii(s.uuid), characteristics: (s.characteristics || []).map((c) => ({ uuid: ascii(c.uuid), props: ascii(c.props) })) }));
}

module.exports = { radio, known, scan, comports, pair, services, scriptPath };
