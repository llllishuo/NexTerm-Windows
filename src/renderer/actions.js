import { getState, setState, openSession, toast, saveSessions, saveCommands, saveKeywords, saveSchemes, saveFolders, activePaneId, ask, upsertSession } from './state';
import { defaultSession, normalizeSession, uid } from '../shared/defaults';
import { parseHex } from '../shared/escape';
import { views } from './term';

// ---------- generic dialog host ----------
export function openDialog(kind, props = {}) {
  return new Promise((resolve) => setState({ dialog: { kind, props, resolve } }));
}
export function closeDialog(result) {
  const d = getState().dialog;
  setState({ dialog: null });
  if (d && d.resolve) d.resolve(result);
}

export async function editSession(s) {
  const isNew = !s || !s.id;
  const base = s ? normalizeSession(s) : defaultSession();
  if (isNew && !s) {
    const ports = getState().ports;
    if (ports.length) base.serial.path = ports[0].path;
  }
  return openDialog('session', { session: base, isNew });
}

export function sendCommand(c, target) {
  const st = getState();
  const pid = target === '*' ? '*' : activePaneId();
  if (!pid) { toast('没有活动的会话', 'warn'); return; }
  if (c.type === 'script') { nx.script.run(pid === '*' ? activePaneId() : pid, c.text, c.label); return; }
  if (c.type === 'hex') {
    const bytes = [...parseHex(c.text)];
    nx.conn.send(pid, bytes, { hex: true }).then((n) => !n && toast('会话未连接', 'warn'));
    if (pid !== '*') { const v = views.get(pid); const p = st.panes[pid]; if (v && p && p.session.display.hex) v.writeHex(Uint8Array.from(bytes), 'TX'); }
    return;
  }
  nx.conn.send(pid, c.text, { escapes: true }).then((n) => { if (!n) toast('会话未连接', 'warn'); else if (pid === '*') toast(`已发送到 ${n} 个会话`, 'ok', 1500); });
  if (pid !== '*') views.get(pid)?.focus();
}

export async function editCommand(c) {
  return openDialog('command', { command: c ? { type: 'text', color: '', ...c } : { type: 'text', folder: getState().commandFolders[0] || '常用' } });
}

export async function importSecureCRTFlow() {
  const guess = await nx.importGuess();
  let r;
  try { r = await nx.importSecureCRT(guess && (await ask({ type: 'confirm', title: '导入 SecureCRT 配置', message: `检测到 SecureCRT 配置目录：\n${guess}\n\n从这里导入？（选“取消”可手动选择目录）`, okText: '从此目录导入' })) ? guess : null); }
  catch (e) { toast('导入失败: ' + e.message, 'error', 6000); return; }
  if (!r) return;
  openDialog('import', { result: r });
}

export function applyImport(r, opts) {
  const st = getState();
  let added = 0, cmdAdded = 0;
  if (opts.sessions) {
    const existing = new Map(st.sessions.map((s) => [(s.folder ? s.folder + '/' : '') + s.name, s]));
    const list = st.sessions.slice();
    for (const s of r.sessions) {
      const folder = opts.folderPrefix ? (opts.folderPrefix + (s.folder ? '/' + s.folder : '')) : s.folder;
      const key = (folder ? folder + '/' : '') + s.name;
      const prev = existing.get(key);
      if (prev && opts.skipDup) continue;
      const ns = { ...s, folder, id: prev ? prev.id : s.id };
      if (prev) list[list.indexOf(prev)] = ns; else list.push(ns);
      added++;
    }
    saveSessions(list);
    if (opts.folderPrefix) saveFolders([...new Set([...st.folders, opts.folderPrefix])]);
  }
  if (opts.commands) {
    const keyOf = (c) => c.folder + '\u0000' + c.text;
    const have = new Set(getState().commands.map(keyOf));
    const add = r.commands.filter((c) => !have.has(keyOf(c)));
    cmdAdded = add.length;
    saveCommands([...getState().commands, ...add], [...new Set([...getState().commandFolders, ...(r.commandFolders || []), ...add.map((c) => c.folder)])]);
  }
  if (opts.keywords) saveKeywords({ ...getState().keywords, ...r.keywords });
  if (opts.schemes) saveSchemes({ ...getState().schemes, ...r.schemes });
  toast(`导入完成：${added} 个会话，${cmdAdded} 条命令，${Object.keys(r.keywords).length} 组关键字`, 'ok', 5000);
}

// ---------- VOFA+ import ----------
export async function importVofaFlow() {
  let r;
  try { r = await nx.importVofa(false); } catch (e) { toast('导入失败: ' + e.message.replace(/^Error invoking remote method.*?: (Error: )?/, ''), 'error', 6000); return; }
  if (!r) return;
  const ok = await ask({
    type: 'confirm', title: '导入 VOFA+ 配置', okText: '导入', width: 520,
    message: `配置目录：${r.dir}\n\n• 命令 ${r.commands.length} 条（${r.folders.length} 个分组，含发送记录）\n• 会话 ${r.sessions.length} 个：${r.sessions.map((s) => s.name).join('、') || '无'}${r.protocol ? `（协议 ${r.protocol}，已开启绘图）` : ''}\n• 通道设置 ${Object.keys(r.channels).length} 项${r.warnings.length ? '\n\n' + r.warnings.join('\n') : ''}`,
  });
  if (!ok) return;
  const st = getState();
  const keyOf = (c) => c.folder + '\u0000' + c.text;
  const have = new Set(st.commands.map(keyOf));
  const add = r.commands.filter((c) => !have.has(keyOf(c)));
  saveCommands([...st.commands, ...add], [...new Set([...st.commandFolders, ...r.folders])]);
  const names = new Set(st.sessions.map((s) => (s.folder || '') + '/' + s.name));
  const sAdd = r.sessions.filter((s) => !names.has((s.folder || '') + '/' + s.name));
  if (sAdd.length) saveSessions([...getState().sessions, ...sAdd]);
  toast(`已导入 VOFA+：${add.length} 条命令，${sAdd.length} 个会话`, 'ok', 5000);
}

// ---------- LAN scan ----------
export function openLanScan(port) {
  return openDialog('lanscan', { presetPort: port || 22 });
}

// ---------- quick connect ----------
// "ssh root@1.2.3.4:2222", "root@host", "telnet host 23", "COM3 115200 8N1", "com5", "raw host:port", "cmd", "powershell"
export function parseQuick(text) {
  const t = text.trim();
  if (!t) return null;
  const s = defaultSession();
  s.id = '';
  let m;
  if ((m = /^(com\d+)(?:[\s,:@]+(\d+))?(?:[\s,]+([5-8])([noems])([12](?:\.5)?))?$/i.exec(t))) {
    s.protocol = 'serial'; s.serial.path = m[1].toUpperCase();
    if (m[2]) s.serial.baudRate = +m[2];
    if (m[3]) { s.serial.dataBits = +m[3]; s.serial.parity = { n: 'none', o: 'odd', e: 'even', m: 'mark', s: 'space' }[m[4].toLowerCase()]; s.serial.stopBits = +m[5]; }
    s.name = `${s.serial.path} ${s.serial.baudRate}`;
    return s;
  }
  if ((m = /^(ssh|telnet|raw)\s+(.+)$/i.exec(t))) {
    s.protocol = m[1].toLowerCase();
    return hostInto(s, m[2]) && s;
  }
  if (/^bt$/i.test(t)) {
    s.protocol = 'bluetooth'; s.name = '蓝牙串口';
    return s;
  }
  if ((m = /^demo(?:\s+(firewater|justfloat|fw|jf))?(?:\s+(\d+))?(?:\s+(\d+))?$/i.exec(t))) {
    s.protocol = 'demo';
    if (m[1]) s.demo.proto = /^j/i.test(m[1]) ? 'justfloat' : 'firewater';
    if (m[2]) s.demo.rate = +m[2];
    if (m[3]) s.demo.channels = +m[3];
    s.plot = { enabled: true, protocol: s.demo.proto };
    s.name = `演示 ${s.demo.proto}`;
    return s;
  }
  if ((m = /^udp\s+(\d+)(?:\s+([\w.-]+):(\d+))?$/i.exec(t))) {
    s.protocol = 'udp'; s.udp.localPort = +m[1];
    if (m[2]) { s.udp.remoteHost = m[2]; s.udp.remotePort = +m[3]; }
    s.name = `UDP ${m[1]}`;
    return s;
  }
  if ((m = /^(?:tcpserver|server|listen)\s+(\d+)$/i.exec(t))) {
    s.protocol = 'tcpserver'; s.tcpserver.port = +m[1]; s.name = `TCP 服务端 ${m[1]}`;
    return s;
  }
  if (/^(cmd|powershell|pwsh|wsl|bash)(\.exe)?$/i.test(t) || /\.exe$/i.test(t)) {
    s.protocol = 'local'; s.local.shell = /\.exe$/i.test(t) ? t : t + '.exe'; s.name = t; return s;
  }
  if (/^[\w.-]*@?[\w.-]+(:\d+)?$/.test(t) && (t.includes('@') || /\d+\.\d+\.\d+\.\d+/.test(t) || t.includes('.'))) {
    s.protocol = 'ssh'; return hostInto(s, t) && s;
  }
  return null;
}
function hostInto(s, rest) {
  const m = /^(?:([^@\s]+)@)?([^\s:]+)(?:[:\s]+(\d+))?$/.exec(rest.trim());
  if (!m) return false;
  s.username = m[1] || ''; s.host = m[2];
  s.port = m[3] ? +m[3] : s.protocol === 'ssh' ? 22 : 23;
  s.name = (s.username ? s.username + '@' : '') + s.host;
  return true;
}

export async function quickConnect(text, save = false) {
  const m = /^(?:lan|scan)(?:\s+(\d+))?$/i.exec(String(text || '').trim());
  if (m) { openLanScan(m[1] ? +m[1] : 22); return true; }
  const s = parseQuick(text);
  if (!s) { toast('无法识别：' + text, 'warn'); return false; }
  // a bluetooth session needs a device picked first, so open the editor instead of dialing
  if (s.protocol === 'bluetooth' && !(s.bt && s.bt.comPort)) { editSession(s); return true; }
  if (save) openSession(upsertSession(s)); else openSession(s);
  return true;
}

// ---------- pane-level actions ----------
export function withView(fn) {
  const id = activePaneId();
  const v = id && views.get(id);
  if (v) fn(v, id);
}
export async function toggleLog(id = activePaneId()) {
  const p = getState().panes[id];
  if (!p) return;
  const f = await nx.conn.log(id, !p.logging);
  if (f) toast('日志记录到 ' + f, 'ok', 4000);
}
export async function saveBuffer(id = activePaneId()) {
  const v = views.get(id);
  if (!v) return;
  const p = getState().panes[id];
  const f = await nx.dialog.save({ defaultPath: `${p.title}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.txt`, filters: [{ name: 'Text', extensions: ['txt', 'log'] }] });
  if (f) { await nx.file.write(f, v.bufferText()); toast('已保存回滚缓冲区', 'ok'); }
}
export async function runScriptFile(id = activePaneId()) {
  if (!id) return toast('请先打开一个会话', 'warn');
  const info = getState().info;
  const f = await nx.dialog.open({ defaultPath: info.scriptsDir, filters: [{ name: 'NexTerm 脚本 (JavaScript)', extensions: ['js'] }] });
  if (f) nx.script.runFile(id, f[0]);
}
export async function sendFileXY(proto, id = activePaneId()) {
  if (!id) return;
  const f = await nx.dialog.open({ properties: ['openFile', ...(proto === 'ymodem' ? ['multiSelections'] : [])] });
  if (!f) return;
  setState({ xfer: { id, proto, name: f[0].split(/[\\/]/).pop(), done: 0, total: 1 } });
  const off = nx.xfer.onProgress((pid, p) => {
    if (pid === id && !p.finished && getState().xfer) setState({ xfer: { ...getState().xfer, name: p.name, done: p.all, total: p.allTotal } });
  });
  try { await nx.xfer.send(id, proto, f); toast('传输完成', 'ok'); }
  catch (e) { toast('传输失败: ' + e.message.replace(/^Error invoking remote method.*?: /, ''), 'error', 6000); }
  off();
  setState({ xfer: null });
}
export async function sendTextFile(id = activePaneId()) {
  if (!id) return;
  const f = await nx.dialog.open({ filters: [{ name: '文本', extensions: ['txt', 'sh', 'cfg', '*'] }] });
  if (!f) return;
  const text = await nx.file.read(f[0]);
  views.get(id)?.paste(text);
}
