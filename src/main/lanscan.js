'use strict';
// LAN discovery: enumerate local IPv4 subnets and probe TCP ports concurrently, reading the
// service banner (so an SSH host is identified by "SSH-2.0-...", not just by an open port).
const os = require('os');
const net = require('net');

const SKIP_SUBNETS = [/^169\.254\./]; // link-local (APIPA) is useless for scanning

function ipToInt(ip) {
  return ip.split('.').reduce((a, o) => ((a << 8) >>> 0) + (parseInt(o, 10) || 0), 0) >>> 0;
}
function intToIp(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

// Returns [{ iface, ip, prefix, network, broadcast, hosts, usable }]
function listSubnets() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (SKIP_SUBNETS.some((re) => re.test(a.address))) continue;
      const prefix = a.cidr ? Number(a.cidr.split('/')[1]) : 24;
      if (!Number.isFinite(prefix) || prefix < 8 || prefix > 32) continue;
      const size = prefix >= 31 ? 2 : Math.pow(2, 32 - prefix);
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      const network = (ipToInt(a.address) & mask) >>> 0;
      const broadcast = (network + size - 1) >>> 0;
      const usable = Math.max(0, size - 2);
      out.push({
        iface: name, ip: a.address, prefix,
        network: intToIp(network), broadcast: intToIp(broadcast),
        hosts: usable, cidr: `${intToIp(network)}/${prefix}`,
        big: usable > 4096,
      });
    }
  }
  // de-duplicate identical networks seen on several interfaces
  const seen = new Set();
  return out.filter((s) => (seen.has(s.cidr) ? false : (seen.add(s.cidr), true)));
}

// Build the host list for a subnet (skips network/broadcast addresses), capped.
function hostsOf(subnet, cap = 4096) {
  const prefix = subnet.prefix;
  const net = ipToInt(subnet.network);
  const size = prefix >= 31 ? 2 : Math.pow(2, 32 - prefix);
  const first = prefix >= 31 ? net : net + 1;
  const last = prefix >= 31 ? net + size - 1 : net + size - 2;
  const out = [];
  for (let n = first; n <= last && out.length < cap; n++) out.push(intToIp(n >>> 0));
  return out;
}

// "192.168.1.10-50" / "192.168.1.1-192.168.1.50" / "192.168.1.7"
function parseRange(spec) {
  const s = String(spec || '').trim();
  if (!s) return [];
  let m = /^(\d+\.\d+\.\d+\.)(\d+)\s*-\s*(\d+)$/.exec(s);
  if (m) {
    const out = [];
    const a = +m[2], b = +m[3];
    for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < 4096; i++) out.push(m[1] + i);
    return out;
  }
  m = /^(\d+\.\d+\.\d+\.\d+)\s*-\s*(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const out = [];
    for (let n = ipToInt(m[1]); n <= ipToInt(m[2]) && out.length < 4096; n++) out.push(intToIp(n >>> 0));
    return out;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return [s];
  return [];
}

function probe(ip, port, timeout, readBanner) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = new net.Socket();
    let done = false;
    let banner = '';
    const finish = (ok, extra = {}) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      resolve({ ip, port, ok, rtt: Date.now() - t0, banner: banner.trim(), ...extra });
    };
    sock.setTimeout(timeout);
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.once('close', () => finish(false));
    sock.once('connect', () => {
      if (!readBanner) return finish(true);
      // give the service a moment to greet us (SSH sends the banner immediately)
      const bt = setTimeout(() => finish(true), Math.min(900, timeout * 2));
      sock.on('data', (d) => {
        banner += d.toString('latin1');
        if (/[\r\n]/.test(banner) || banner.length > 220) { clearTimeout(bt); finish(true); }
      });
    });
    try { sock.connect({ host: ip, port }); } catch { finish(false); }
  });
}

// Concurrent scan. `onResult` receives each responding host, `onProgress` the running counters.
async function scan(opts, hooks = {}) {
  const { hosts = [], port = 22, timeout = 400, concurrency = 128, readBanner = true } = opts;
  const total = hosts.length;
  const started = Date.now();
  const results = [];
  let done = 0, cursor = 0, cancelled = false;

  const worker = async () => {
    for (;;) {
      if (cancelled) return;
      const i = cursor++;
      if (i >= hosts.length) return;
      const ip = hosts[i];
      const r = await probe(ip, port, timeout, readBanner);
      done++;
      if (r.ok) {
        const isSsh = /^SSH-/i.test(r.banner);
        const out = { ...r, ssh: isSsh, service: isSsh ? 'SSH' : r.banner ? '其他服务' : 'TCP 开放' };
        results.push(out);
        if (hooks.onResult) hooks.onResult(out, done, total);
      }
      if (hooks.onProgress && (done % 16 === 0 || done === total)) hooks.onProgress({ done, total, found: results.length, elapsed: Date.now() - started });
    }
  };
  const n = Math.max(1, Math.min(512, Number(concurrency) || 128));
  await Promise.all(Array.from({ length: Math.min(n, hosts.length || 1) }, worker));
  return { results, total: hosts.length, elapsed: Date.now() - started, cancelled: () => { cancelled = true; } };
}

module.exports = { listSubnets, hostsOf, parseRange, probe, scan };
