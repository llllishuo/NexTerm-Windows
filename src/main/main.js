'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, nativeTheme, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store, Secrets } = require('./store');
const { Connection } = require('./connection');
const { importSecureCRT } = require('./importer');
const { ScriptRunner } = require('./scripting');
const { defaultSettings, deepMerge } = require('../shared/defaults');

// ---------- portable data directory ----------
const ROOT = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..', '..');
function pickDataDir() {
  const portable = path.join(ROOT, 'data');
  try { fs.mkdirSync(portable, { recursive: true }); fs.accessSync(portable, fs.constants.W_OK); return portable; }
  catch { return path.join(app.getPath('userData'), 'data'); }
}
const DATA_DIR = pickDataDir();
app.setPath('userData', path.join(DATA_DIR, 'chromium'));
const store = new Store(DATA_DIR);
let secrets;
const knownHosts = {
  get: (h) => (store.get('known_hosts', {})[h] || null),
  set: (h, fp) => store.set('known_hosts', { ...store.get('known_hosts', {}), [h]: fp }),
  list: () => store.get('known_hosts', {}),
  remove: (h) => { const k = { ...store.get('known_hosts', {}) }; delete k[h]; store.set('known_hosts', k); },
};
const settings = () => deepMerge(defaultSettings(), store.get('settings', {}));
const logDir = () => settings().logDir || path.join(DATA_DIR, 'logs');

let win = null;
const conns = new Map(); // tabId -> Connection

// ---------- prompt round-trip (main -> renderer modal -> main) ----------
let promptSeq = 0;
const promptWaiters = new Map();
function prompt(req) {
  if (!win || win.isDestroyed()) return Promise.resolve(null);
  const id = ++promptSeq;
  return new Promise((resolve) => {
    promptWaiters.set(id, resolve);
    win.webContents.send('prompt:show', id, req);
  });
}
ipcMain.on('prompt:reply', (_e, id, result) => {
  const r = promptWaiters.get(id);
  if (r) { promptWaiters.delete(id); r(result); }
});

const send = (ch, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...args); };

const scripts = new ScriptRunner({
  getConn: (tabId) => conns.get(tabId),
  allConns: () => [...conns.values()],
  prompt,
  notice: (tabId, msg, level = 'info') => send('conn:notice', tabId, { msg, level }),
  openSession: (name) => send('app:openSession', name),
});

// ---------- window ----------
function createWindow() {
  const ws = store.get('window', { width: 1440, height: 900 });
  const dark = settings().theme !== 'light';
  win = new BrowserWindow({
    width: ws.width || 1440, height: ws.height || 900, x: ws.x, y: ws.y,
    minWidth: 900, minHeight: 560,
    backgroundColor: dark ? '#0f1115' : '#f6f7f9',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#c9d1d9' : '#333', height: 38 },
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
      backgroundThrottling: false, // keep periodic send / timers accurate while minimized
    },
  });
  if (ws.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds();
    store.set('window', { ...b, maximized: win.isMaximized() });
  };
  win.on('close', saveBounds);
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control && input.shift) win.webContents.toggleDevTools();
  });
}

Menu.setApplicationMenu(null);
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  secrets = new Secrets(store, safeStorage);
  createWindow();
});
app.on('window-all-closed', () => {
  scripts.stopAll();
  for (const c of conns.values()) c.dispose();
  conns.clear();
  app.quit();
});

// ---------- generic handlers ----------
const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => fn(...a));

handle('app:info', () => ({
  version: app.getVersion(), dataDir: DATA_DIR, logDir: logDir(), platform: process.platform,
  user: os.userInfo().username, home: os.homedir(), scriptsDir: path.join(DATA_DIR, 'scripts'), downloads: app.getPath('downloads'),
}));
handle('store:get', (name, def) => store.get(name, def));
// renderer (re)started: drop connections left over from a previous page instance
handle('app:reset', () => {
  scripts.stopAll();
  for (const c of conns.values()) c.dispose();
  conns.clear();
  for (const r of promptWaiters.values()) r(null);
  promptWaiters.clear();
  return true;
});
handle('store:set', (name, value) => store.set(name, value));
handle('theme:set', (theme) => {
  nativeTheme.themeSource = theme === 'system' ? 'system' : theme;
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors);
  if (win) try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#c9d1d9' : '#333', height: 38 }); } catch {}
  return dark;
});
handle('secrets:set', (k, v) => secrets.set(k, v));
handle('secrets:has', (k) => secrets.has(k));
handle('knownhosts:list', () => knownHosts.list());
handle('knownhosts:remove', (h) => knownHosts.remove(h));

handle('serial:list', async () => {
  const { SerialPort } = require('serialport');
  const list = await SerialPort.list();
  return list.map((p) => ({ path: p.path, name: p.friendlyName || p.manufacturer || '', vid: p.vendorId, pid: p.productId, sn: p.serialNumber }));
});

handle('dialog:open', async (opts) => {
  const r = await dialog.showOpenDialog(win, opts || {});
  return r.canceled ? null : r.filePaths;
});
handle('dialog:save', async (opts) => {
  const r = await dialog.showSaveDialog(win, opts || {});
  return r.canceled ? null : r.filePath;
});
handle('shell:open', (p) => shell.openPath(p));
handle('shell:show', (p) => shell.showItemInFolder(p));
handle('shell:external', (u) => shell.openExternal(u));
handle('file:write', (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return true; });
handle('file:read', (p) => fs.readFileSync(p, 'utf8'));
handle('file:readBytes', (p) => fs.readFileSync(p));
handle('clipboard:write', (t) => clipboard.writeText(t));
handle('clipboard:read', () => clipboard.readText());

// ---------- bluetooth ----------
const bt = require('./bluetooth');
handle('bt:radio', () => bt.radio());
handle('bt:known', () => bt.known());
handle('bt:comports', () => bt.comports());
handle('bt:scan', async (seconds) => bt.scan(seconds, (d) => send('bt:device', d)));
handle('bt:pair', (id, pin) => bt.pair(id, pin));
handle('bt:services', (id) => bt.services(id));
handle('bt:settings', () => shell.openExternal('ms-settings:bluetooth'));

// ---------- LAN scan ----------
const lan = require('./lanscan');
let lanJob = null;
handle('lan:subnets', () => lan.listSubnets());
handle('lan:stop', () => { if (lanJob) { lanJob.cancelled = true; lanJob = null; return true; } return false; });
handle('lan:scan', async (opts) => {
  if (lanJob) lanJob.cancelled = true;
  const job = { cancelled: false };
  lanJob = job;
  const hosts = (opts.hosts && opts.hosts.length)
    ? opts.hosts
    : (opts.subnets || []).flatMap((cidr) => {
      const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/.exec(cidr);
      if (!m) return lan.parseRange(cidr);
      return lan.hostsOf({ network: m[1], prefix: Number(m[2]) }, Number(opts.cap) || 4096);
    });
  const res = await lan.scan(
    { hosts, port: opts.port || 22, timeout: opts.timeout || 400, concurrency: opts.concurrency || 128, readBanner: opts.readBanner !== false },
    {
      onResult: (r) => { if (!job.cancelled) send('lan:result', r); },
      onProgress: (p) => { if (!job.cancelled) send('lan:progress', p); },
    });
  if (lanJob === job) lanJob = null;
  return { total: res.total, elapsed: res.elapsed, cancelled: job.cancelled, results: res.results };
});

// ---------- import ----------
function guessSecureCRT() {
  const cands = [];
  let d = ROOT;
  for (let i = 0; i < 5; i++) {
    cands.push(path.join(d, 'SecureCRT_Portable', 'Data', 'settings', 'config'), path.join(d, 'Data', 'settings', 'config'));
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  cands.push(path.join(process.env.APPDATA || '', 'VanDyke', 'Config'));
  return cands.find((p) => fs.existsSync(path.join(p, 'Sessions'))) || null;
}
handle('import:securecrt', async (dir) => {
  if (!dir) {
    const r = await dialog.showOpenDialog(win, { title: '选择 SecureCRT Config 目录（包含 Sessions 文件夹）', defaultPath: guessSecureCRT() || undefined, properties: ['openDirectory'] });
    if (r.canceled) return null;
    dir = r.filePaths[0];
  }
  return importSecureCRT(dir);
});
handle('import:guess', () => guessSecureCRT());
handle('import:vofa', async (pick) => {
  const { importVofa, findVofaDir } = require('./importer_vofa');
  let dir = pick ? null : findVofaDir();
  if (!dir) {
    const r = await dialog.showOpenDialog(win, { title: '选择 VOFA+ 配置目录（包含 vofa+.config.json）', defaultPath: process.env.LOCALAPPDATA, properties: ['openDirectory'] });
    if (r.canceled) return null;
    dir = r.filePaths[0];
  }
  return importVofa(dir);
});

// ---------- connections ----------
handle('conn:open', (tabId, session) => {
  let c = conns.get(tabId);
  if (c) { c.session = session; c.connect(); return true; }
  c = new Connection(tabId, session, { prompt, secrets, knownHosts, settings, logDir });
  conns.set(tabId, c);
  c.on('data', (buf) => send('conn:data', tabId, buf));
  c.on('state', (st) => send('conn:state', tabId, st));
  c.on('notice', (n) => send('conn:notice', tabId, n));
  c.connect();
  return true;
});
ipcMain.on('conn:input', (_e, tabId, str) => { const c = conns.get(tabId); if (c) c.input(str); });
ipcMain.on('conn:bytes', (_e, tabId, bytes) => { const c = conns.get(tabId); if (c) c.inputBytes(bytes); });
ipcMain.on('conn:resize', (_e, tabId, cols, rows) => { const c = conns.get(tabId); if (c) c.resize(cols, rows); });
handle('conn:send', (tabId, text, opts) => {
  const ids = tabId === '*' ? [...conns.keys()] : Array.isArray(tabId) ? tabId : [tabId];
  let n = 0;
  for (const id of ids) {
    const c = conns.get(id);
    if (c && c.state === 'connected') { c.send(opts && opts.hex ? Buffer.from(text) : text, opts || {}); n++; }
  }
  return n;
});
handle('conn:reconnect', (tabId, session) => { const c = conns.get(tabId); if (c) { if (session) c.session = session; c.disconnect(); setTimeout(() => c.connect(), 150); } });
handle('conn:disconnect', (tabId) => { const c = conns.get(tabId); if (c) c.disconnect(); });
handle('conn:dispose', (tabId) => { const c = conns.get(tabId); if (c) { c.dispose(); conns.delete(tabId); } });
handle('conn:update', (tabId, session) => { const c = conns.get(tabId); if (c) c.session = session; });
handle('conn:log', (tabId, on, file) => { const c = conns.get(tabId); if (!c) return ''; return on ? c.startLog(file) : (c.stopLog(), ''); });
handle('conn:stats', (tabId) => { const c = conns.get(tabId); return c ? c.stats() : null; });
handle('conn:serial', async (tabId, op, arg) => {
  const c = conns.get(tabId);
  const t = c && c.transport;
  if (!t || c.session.protocol !== 'serial') return null;
  if (op === 'signals') { t.setSignals(arg); return t.signals; }
  if (op === 'break') { t.sendBreak(arg || 250); return true; }
  if (op === 'status') return t.getModemStatus();
  return null;
});

// ---------- scripts ----------
handle('script:run', (tabId, code, name) => scripts.run(code, tabId, name));
handle('script:runFile', (tabId, file) => scripts.runFile(file, tabId));
handle('script:stop', (runId) => (runId ? scripts.stop(runId) : scripts.stopAll()));
handle('script:list', () => scripts.list());

// ---------- file transfer (XMODEM / YMODEM over any connection) ----------
handle('xfer:send', async (tabId, proto, files) => {
  const c = conns.get(tabId);
  if (!c || c.state !== 'connected') throw new Error('未连接');
  const { sendFiles } = require('./xymodem');
  return sendFiles(c, proto, files, (p) => send('xfer:progress', tabId, p));
});
handle('xfer:cancel', (tabId) => { const c = conns.get(tabId); if (c && c.xferCancel) c.xferCancel(); });

// ---------- SFTP ----------
async function sftpOf(tabId) {
  const c = conns.get(tabId);
  if (!c || !c.transport || c.session.protocol !== 'ssh') throw new Error('SFTP 仅适用于已连接的 SSH 会话');
  return c.transport.sftp();
}
const pcall = (fn) => new Promise((res, rej) => fn((err, v) => (err ? rej(err) : res(v))));
handle('sftp:realpath', async (tabId, p) => { const s = await sftpOf(tabId); return pcall((cb) => s.realpath(p || '.', cb)); });
handle('sftp:list', async (tabId, dir) => {
  const s = await sftpOf(tabId);
  const list = await pcall((cb) => s.readdir(dir, cb));
  return list.map((f) => ({
    name: f.filename, size: f.attrs.size, mtime: f.attrs.mtime * 1000, mode: f.attrs.mode,
    dir: (f.attrs.mode & 0o170000) === 0o040000, link: (f.attrs.mode & 0o170000) === 0o120000, long: f.longname,
  })).filter((f) => f.name !== '.' && f.name !== '..');
});
handle('sftp:mkdir', async (tabId, p) => { const s = await sftpOf(tabId); return pcall((cb) => s.mkdir(p, cb)); });
handle('sftp:rename', async (tabId, a, b) => { const s = await sftpOf(tabId); return pcall((cb) => s.rename(a, b, cb)); });
handle('sftp:chmod', async (tabId, p, mode) => { const s = await sftpOf(tabId); return pcall((cb) => s.chmod(p, mode, cb)); });
handle('sftp:remove', async (tabId, p, isDir) => {
  const s = await sftpOf(tabId);
  const rm = async (q, d) => {
    if (!d) return pcall((cb) => s.unlink(q, cb));
    const items = await pcall((cb) => s.readdir(q, cb));
    for (const it of items) await rm(q.replace(/\/$/, '') + '/' + it.filename, (it.attrs.mode & 0o170000) === 0o040000);
    return pcall((cb) => s.rmdir(q, cb));
  };
  return rm(p, isDir);
});
let xferSeq = 0;
handle('sftp:download', async (tabId, remote, localTarget) => {
  const s = await sftpOf(tabId);
  let local = localTarget;
  if (!local) {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), path.posix.basename(remote)) });
    if (r.canceled) return null;
    local = r.filePath;
  }
  const id = ++xferSeq;
  await pcall((cb) => s.fastGet(remote, local, {
    step: (done, _c, total) => send('sftp:progress', { id, name: path.posix.basename(remote), dir: 'down', done, total }),
  }, cb));
  send('sftp:progress', { id, name: path.posix.basename(remote), dir: 'down', done: 1, total: 1, finished: true, local });
  return local;
});
handle('sftp:upload', async (tabId, remoteDir, files) => {
  const s = await sftpOf(tabId);
  if (!files) {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return 0;
    files = r.filePaths;
  }
  for (const f of files) {
    const id = ++xferSeq;
    const name = path.basename(f);
    const target = remoteDir.replace(/\/$/, '') + '/' + name;
    await pcall((cb) => s.fastPut(f, target, {
      step: (done, _c, total) => send('sftp:progress', { id, name, dir: 'up', done, total }),
    }, cb));
    send('sftp:progress', { id, name, dir: 'up', done: 1, total: 1, finished: true });
  }
  return files.length;
});
handle('sftp:readText', async (tabId, p) => {
  const s = await sftpOf(tabId);
  const st = await pcall((cb) => s.stat(p, cb));
  if (st.size > 2 * 1024 * 1024) throw new Error('文件过大（>2MB），请下载后编辑');
  return pcall((cb) => s.readFile(p, 'utf8', cb));
});
handle('sftp:writeText', async (tabId, p, text) => { const s = await sftpOf(tabId); return pcall((cb) => s.writeFile(p, text, 'utf8', cb)); });
