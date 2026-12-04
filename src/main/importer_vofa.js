'use strict';
// Importer for VOFA+ user configuration (%LOCALAPPDATA%\vofa+\100\context\*.json).
const fs = require('fs');
const path = require('path');
const { normalizeSession, uid } = require('../shared/defaults');

function findVofaDir(dir) {
  const cands = [dir, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'vofa+')].filter(Boolean);
  for (const c of cands) {
    for (const p of [c, path.join(c, 'context'), path.join(c, '100', 'context')]) {
      if (fs.existsSync(path.join(p, 'vofa+.cmds.json')) || fs.existsSync(path.join(p, 'vofa+.config.json'))) return p;
    }
    // any numeric version folder
    try {
      for (const v of fs.readdirSync(c)) {
        const p = path.join(c, v, 'context');
        if (/^\d+$/.test(v) && fs.existsSync(path.join(p, 'vofa+.config.json'))) return p;
      }
    } catch {}
  }
  return null;
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

// bytes -> NexTerm escaped send string; null when it is not text
function bytesToEscaped(buf) {
  let s = '';
  let ctrl = 0;
  const txt = buf.toString('utf8');
  if (Buffer.from(txt, 'utf8').equals(buf) === false) return null;
  for (const ch of txt) {
    const c = ch.codePointAt(0);
    if (ch === '\\') s += '\\\\';
    else if (ch === '\r') s += '\\r';
    else if (ch === '\n') s += '\\n';
    else if (ch === '\t') s += '\\t';
    else if (c < 0x20 || c === 0x7f) { s += '\\x' + c.toString(16).padStart(2, '0').toUpperCase(); ctrl++; }
    else s += ch;
  }
  return ctrl > Math.max(2, txt.length / 4) ? null : s;
}

function walkCmds(node, folder, out, folders) {
  if (!node) return;
  if (node.is_group) {
    const name = node.name && node.name !== 'group' ? node.name : '';
    const f = name ? (folder ? folder + '/' + name : name) : folder;
    if (f) folders.push(f);
    for (const c of node.subCmds || []) walkCmds(c, f, out, folders);
    return;
  }
  const hex = String(node.cmd_hex || '').trim();
  const bytes = Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex');
  const esc = bytes.length ? bytesToEscaped(bytes) : '';
  out.push({
    id: uid('c'), folder: folder || '', label: node.name || (esc || hex).slice(0, 30),
    text: esc != null ? esc : hex, type: esc != null ? 'text' : 'hex', color: '',
    notes: node.intro || '',
  });
}

function importVofa(dir) {
  const ctxDir = findVofaDir(dir);
  if (!ctxDir) throw new Error('未找到 VOFA+ 配置（%LOCALAPPDATA%\\vofa+\\<版本>\\context）');
  const res = { dir: ctxDir, commands: [], folders: [], sessions: [], history: [], channels: {}, warnings: [] };

  const cmds = readJson(path.join(ctxDir, 'vofa+.cmds.json'));
  if (cmds && cmds.ctx) walkCmds(cmds.ctx, '', res.commands, res.folders);
  const pre = (f) => (f ? 'VOFA+/' + f : 'VOFA+');
  res.commands.forEach((c) => { c.folder = pre(c.folder); });
  res.folders = [...new Set(['VOFA+', ...res.folders.map(pre), ...res.commands.map((c) => c.folder)])];

  const cfg = readJson(path.join(ctxDir, 'vofa+.config.json'));
  const wv = cfg && cfg.ctx && cfg.ctx.wave_view && cfg.ctx.wave_view.ctx;
  if (wv) {
    // channel settings
    const sp = wv.settingsPanel && wv.settingsPanel.ctx && wv.settingsPanel.ctx['.'] && wv.settingsPanel.ctx['.'].settings_ctx;
    (sp || []).forEach((c, i) => {
      const key = 'I' + i;
      const ch = {};
      if (c.name && c.name !== key) ch.alias = c.name;
      if (c.scale != null && c.scale !== 1) ch.scale = c.scale;
      if (c.yoffset) ch.offset = c.yoffset;
      if (c.is_draw === false) ch.visible = false;
      if (c.color && !/^#?f{6}$/i.test(c.color)) ch.color = c.color;
      if (Object.keys(ch).length) res.channels[key] = ch;
    });
    // send history -> a command group (VOFA+ records keep literal escapes such as \r\n)
    const tx = wv.tx_rx_zone && wv.tx_rx_zone.ctx;
    const rec = tx && tx.send_record_model && tx.send_record_model.ctx;
    const seen = new Set();
    for (const r of rec || []) {
      if (!r.cmd || seen.has(r.cmd)) continue;
      seen.add(r.cmd);
      res.history.push(String(r.cmd));
      res.commands.push({ id: uid('c'), folder: 'VOFA+/发送记录', label: String(r.cmd).replace(/(\\[rn])+$/g, ''), text: String(r.cmd), type: r.hex_on ? 'hex' : 'text', color: '' });
    }
    if (res.history.length) res.folders.push('VOFA+/发送记录');
    // link settings
    const pal = wv.left_panel && wv.left_panel.ctx && wv.left_panel.ctx.pal && wv.left_panel.ctx.pal.ctx;
    if (pal) {
      const protoMap = { JustFloat: 'justfloat', FireWater: 'firewater', RawData: '' };
      const pproto = protoMap[pal.protocol_combo] ?? 'firewater';
      const plot = { enabled: !!pproto, protocol: pproto || 'firewater', channels: res.channels };
      const link = Number(pal.link_type_combo) || 0;
      const mk = (o) => normalizeSession({ id: uid('s'), folder: 'VOFA+', plot, ...o });
      if (pal.serial && pal.serial.port) {
        const s = pal.serial;
        res.sessions.push(mk({
          name: `VOFA+ ${s.port} ${s.baud}`, protocol: 'serial',
          serial: {
            path: s.port, baudRate: Number(s.baud) || 115200, dataBits: Number(s.databits) || 8,
            stopBits: Number(s.stopbits) || 1, parity: String(s.parity || 'None').toLowerCase(),
            flow: /rts|hard/i.test(s.flow_control || '') ? 'rts' : /xon|soft/i.test(s.flow_control || '') ? 'xon' : 'none',
            dtr: !!s.dtr, rts: !!s.rts,
          },
          term: { newline: 'on' },
        }));
      }
      if (pal.udp && link === 1) {
        res.sessions.push(mk({ name: `VOFA+ UDP ${pal.udp.local_port}`, protocol: 'udp', udp: { localPort: Number(pal.udp.local_port) || 1347, remoteHost: pal.udp.remote_ip || '127.0.0.1', remotePort: Number(pal.udp.remote_port) || 1346 } }));
      }
      if (pal.tcp_client && link === 2) {
        res.sessions.push(mk({ name: `VOFA+ TCP ${pal.tcp_client.server_ip}:${pal.tcp_client.server_port}`, protocol: 'raw', host: pal.tcp_client.server_ip, port: Number(pal.tcp_client.server_port) || 1346 }));
      }
      if (pal.tcp_server && pal.tcp_server.listen_port && link === 3) {
        res.sessions.push(mk({ name: `VOFA+ TCP 服务端 ${pal.tcp_server.listen_port}`, protocol: 'tcpserver', tcpserver: { port: Number(pal.tcp_server.listen_port) } }));
      }
      res.linkType = link;
      res.protocol = pal.protocol_combo;
    }
  } else res.warnings.push('未找到 vofa+.config.json 中的波形配置');

  const tv = readJson(path.join(ctxDir, 'vofa+.tabviews.json'));
  if (tv) {
    let charts = 0, widgets = 0;
    for (const t of tv.ctx || []) for (const tab of t.tabs || []) for (const w of tab.widgets || []) { if (w.path === 'WaveChart') charts++; else widgets++; }
    res.charts = charts;
    if (widgets) res.warnings.push(`VOFA+ 画布控件 ${widgets} 个未导入（NexTerm 的控件需在绘图面板底部重新添加）`);
  }
  return res;
}

module.exports = { importVofa, findVofaDir, bytesToEscaped };
