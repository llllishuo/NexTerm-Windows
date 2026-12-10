import { h, Fragment, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { Icon, PROTO_ICON } from './icons';
import { Btn, MenuHost, Toasts, AskModal, showMenu } from './ui';
import {
  useStore, getState, setState, loadAll, openSession, closeTab, activePaneId, updateSettings, refreshPorts, leafIds, focusPane, applyTheme,
} from './state';
import { Sidebar } from './Sidebar';
import { TabBar, Workspace, BottomBar, StatusBar, setDisplay } from './Workspace';
import { SessionEditor } from './SessionEditor';
import { SettingsDialog, CommandDialog, ImportDialog, EditorDialog, MainPrompt, Palette } from './Dialogs';
import { LanScanDialog } from './LanScan';
import { views, wireIpc } from './term';
import { closeDialog, openDialog, editSession, importSecureCRTFlow, importVofaFlow, quickConnect, toggleLog, withView, sendFileXY, runScriptFile, saveBuffer, openLanScan } from './actions';
import { sessionSummary } from '../shared/defaults';
import { togglePlot } from './plot/config';

function TitleBar() {
  const palette = () => setState({ palette: 'all' });
  const menu = (e) => showMenu(e, [
    { label: '新建会话…', icon: 'plus', kbd: 'Ctrl+Shift+N', action: () => editSession(null) },
    { label: '快速连接…', icon: 'zap', kbd: 'Ctrl+Shift+T', action: () => setState({ palette: 'connect' }) },
    { label: '从 SecureCRT 导入…', icon: 'import', action: importSecureCRTFlow },
    { label: '从 VOFA+ 导入…', icon: 'activity', action: importVofaFlow },
    { label: '演示信号源（测试绘图）', icon: 'activity', action: () => quickConnect('demo') },
    '-',
    { label: '扫描局域网 SSH…', icon: 'radar', action: () => openLanScan(22) },
    { label: '新建蓝牙会话…', icon: 'bluetooth', action: () => editSession({ protocol: 'bluetooth' }) },
    '-',
    { label: '运行脚本…', icon: 'script', disabled: !activePaneId(), action: () => runScriptFile() },
    { label: 'XMODEM-1K 发送…', icon: 'upload', disabled: !activePaneId(), action: () => sendFileXY('xmodem1k') },
    { label: 'YMODEM 发送…', icon: 'upload', disabled: !activePaneId(), action: () => sendFileXY('ymodem') },
    { label: '保存回滚缓冲区…', icon: 'download', disabled: !activePaneId(), action: () => saveBuffer() },
    '-',
    { label: '设置', icon: 'settings', kbd: 'Ctrl+,', action: () => openDialog('settings') },
    { label: '关键字高亮…', icon: 'highlight', action: () => openDialog('settings', { initialTab: 'keywords' }) },
    { label: '打开日志目录', icon: 'folderOpen', action: () => nx.shell.open(getState().settings.logDir || getState().info.logDir) },
  ]);
  const theme = useStore((s) => s.settings.theme);
  return (
    <header class="titlebar">
      <div class="brand"><span class="logo"><Icon name="terminal" size={14} /></span>NexTerm</div>
      <button class="tb-btn" onClick={menu}><Icon name="list" size={15} /></button>
      <button class="tb-search" onClick={palette}>
        <Icon name="search" size={13} /><span>搜索会话、命令，或快速连接</span><kbd>Ctrl+Shift+P</kbd>
      </button>
      <span class="drag grow" />
      <button class="tb-btn" title="切换主题" onClick={() => updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} /></button>
      <button class="tb-btn" title="设置" onClick={() => openDialog('settings')}><Icon name="settings" size={15} /></button>
      <span class="wc-space" />
    </header>
  );
}

function Welcome() {
  const sessions = useStore((s) => s.sessions);
  const recent = useStore((s) => s.recent);
  const ports = useStore((s) => s.ports);
  const [q, setQ] = useState('');
  useEffect(() => { refreshPorts(); const t = setInterval(refreshPorts, 3000); return () => clearInterval(t); }, []);
  const rec = recent.map((id) => sessions.find((s) => s.id === id)).filter(Boolean).slice(0, 8);
  return (
    <div class="welcome">
      <div class="wl-inner">
        <div class="wl-hero">
          <div class="wl-logo"><Icon name="terminal" size={28} /></div>
          <h1>NexTerm</h1>
          <p>串口 · SSH · Telnet · 本地 Shell — 一个窗口全部搞定</p>
        </div>
        <form class="wl-quick" onSubmit={(e) => { e.preventDefault(); if (q) quickConnect(q); }}>
          <Icon name="zap" size={16} />
          <input value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="快速连接：COM3 115200  ·  ssh root@192.168.1.10  ·  telnet 10.0.0.1 23  ·  powershell" autoFocus />
          <Btn kind="primary" type="submit">连接</Btn>
        </form>
        <div class="wl-cols">
          <section>
            <h3><Icon name="usb" size={15} /> 检测到的串口 <small>（3 秒自动刷新）</small></h3>
            <div class="wl-list">
              {ports.map((p) => {
                const saved = sessions.find((s) => s.protocol === 'serial' && s.serial.path.toUpperCase() === p.path.toUpperCase());
                return <div class="wl-item" onClick={() => (saved ? openSession(saved) : quickConnect(p.path + ' 115200'))}>
                  <Icon name="usb" size={16} class="p-serial" /><b>{p.path}</b><span class="muted">{(p.name || '').replace(/\s*\(COM\d+\)/, '')}</span>
                  <span class="grow" />{saved ? <span class="badge">{saved.name}</span> : <span class="muted small">115200 8N1</span>}
                </div>;
              })}
              {!ports.length && <div class="empty-hint">未检测到串口设备</div>}
            </div>
          </section>
          <section>
            <h3><Icon name="history" size={15} /> 最近使用</h3>
            <div class="wl-list">
              {rec.map((s) => <div class="wl-item" onClick={() => openSession(s)}>
                <Icon name={PROTO_ICON[s.protocol]} size={16} class={'p-' + s.protocol} /><b>{s.name}</b><span class="muted mono small">{sessionSummary(s)}</span>
              </div>)}
              {!rec.length && <div class="empty-hint">暂无记录</div>}
            </div>
          </section>
        </div>
        <div class="wl-actions">
          <button class="wl-card" onClick={() => editSession(null)}><Icon name="plus" size={20} /><b>新建会话</b><span>串口 / SSH / Telnet / 蓝牙 / 本地</span></button>
          <button class="wl-card" onClick={() => openLanScan(22)}><Icon name="radar" size={20} /><b>扫描局域网</b><span>发现 SSH 主机并直连</span></button>
          <button class="wl-card" onClick={importSecureCRTFlow}><Icon name="import" size={20} /><b>导入 SecureCRT</b><span>会话、命令、关键字、配色</span></button>
          <button class="wl-card" onClick={() => quickConnect('powershell')}><Icon name="terminal" size={20} /><b>本地终端</b><span>PowerShell</span></button>
          <button class="wl-card" onClick={() => quickConnect('demo')}><Icon name="activity" size={20} /><b>波形绘图</b><span>演示信号 · FireWater / JustFloat</span></button>
          <button class="wl-card" onClick={() => openDialog('settings')}><Icon name="settings" size={20} /><b>设置</b><span>主题、字体、日志</span></button>
        </div>
      </div>
    </div>
  );
}

function XferOverlay() {
  const x = useStore((s) => s.xfer);
  if (!x) return null;
  const pct = x.total ? Math.min(100, Math.round((x.done / x.total) * 100)) : 0;
  return <div class="xfer-float">
    <Icon name="upload" size={16} /><div class="grow"><b>{x.proto.toUpperCase()} 传输中 · {pct}%</b>
      <div class="muted small">{x.done ? `${x.name} · ${x.done.toLocaleString()} / ${x.total.toLocaleString()} B` : '等待对方就绪（请在设备端启动接收）…'}</div>
      <div class="bar"><i style={{ width: pct + '%' }} /></div></div>
    <Btn small kind="danger" onClick={() => (x.cancel ? x.cancel() : nx.xfer.cancel(x.id))}>取消</Btn>
  </div>;
}

function DialogHost() {
  const d = useStore((s) => s.dialog);
  if (!d) return null;
  const p = d.props;
  switch (d.kind) {
    case 'session': return <SessionEditor session={p.session} isNew={p.isNew} onClose={(r) => closeDialog(r)} onConnect={(s) => openSession(s)} />;
    case 'settings': return <SettingsDialog {...p} />;
    case 'command': return <CommandDialog {...p} />;
    case 'import': return <ImportDialog {...p} />;
    case 'editor': return <EditorDialog {...p} />;
    case 'lanscan': return <LanScanDialog {...p} />;
  }
  return null;
}

function PromptHost() {
  const [queue, setQueue] = useState([]);
  useEffect(() => nx.onPrompt((id, req) => setQueue((q) => [...q, { id, req }])), []);
  if (!queue.length) return null;
  const [cur] = queue;
  return <MainPrompt key={cur.id} id={cur.id} req={cur.req} onDone={() => setQueue((q) => q.slice(1))} />;
}

function App() {
  const ready = useStore((s) => s.ready);
  const tabs = useStore((s) => s.tabs);
  const sidebar = useStore((s) => s.settings.sidebarVisible);
  const modal = useStore((s) => s.modal);
  const toasts = useStore((s) => s.toasts);
  const palette = useStore((s) => s.palette);
  if (!ready) return <div class="boot"><div class="loading-bar" /></div>;
  return (
    <div class="app">
      <TitleBar />
      <div class="main">
        {sidebar && <Sidebar />}
        <div class="center">
          {tabs.length > 0 ? <><TabBar /><Workspace /><BottomBar /></> : <Welcome />}
        </div>
      </div>
      <StatusBar />
      <DialogHost />
      {modal && <AskModal m={modal} />}
      <PromptHost />
      {palette && <Palette mode={palette} />}
      <XferOverlay />
      <MenuHost />
      <Toasts toasts={toasts} />
    </div>
  );
}

// ---------------- global shortcuts ----------------
function onKey(e) {
  const st = getState();
  const k = e.key.toLowerCase();
  const pid = activePaneId();
  const tabIdx = st.tabs.findIndex((t) => t.id === st.activeTab);
  const act = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
  if (e.ctrlKey && e.shiftKey) {
    switch (k) {
      case 'p': return act(() => setState({ palette: 'all' }));
      case 't': return act(() => setState({ palette: 'connect' }));
      case 'n': return act(() => editSession(null));
      case 'w': return act(() => st.activeTab && closeTab(st.activeTab));
      case 'd': return act(() => pid && openSession(st.panes[pid].session, { split: 'row' }));
      case 'e': return act(() => pid && openSession(st.panes[pid].session, { split: 'col' }));
      case 'f': return act(() => withView((v) => v.findOpen && v.findOpen()));
      case 'l': return act(() => withView((v) => v.clearScreen()));
      case 'r': return act(() => pid && nx.conn.reconnect(pid, st.panes[pid].session));
      case 'g': return act(() => toggleLog());
      case 'h': return act(() => pid && setDisplay(pid, { hex: !st.panes[pid].session.display.hex }));
      case 'k': return act(() => pid && setDisplay(pid, { timestamp: !st.panes[pid].session.display.timestamp }));
      case 'j': return act(() => pid && togglePlot(pid));
      case 'f12': return;
    }
  }
  if (e.ctrlKey && !e.shiftKey && k === ',') return act(() => openDialog('settings'));
  if (e.ctrlKey && !e.shiftKey && k === 'b' && !(document.activeElement && document.activeElement.closest('.xterm'))) return act(() => updateSettings({ sidebarVisible: !st.settings.sidebarVisible }));
  if (e.ctrlKey && (k === 'tab' || k === 'pagedown' || k === 'pageup') && st.tabs.length) {
    const back = e.shiftKey || k === 'pageup';
    return act(() => setState({ activeTab: st.tabs[(tabIdx + (back ? -1 : 1) + st.tabs.length) % st.tabs.length].id }));
  }
  if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key) && st.tabs.length) {
    const t = e.key === '9' ? st.tabs[st.tabs.length - 1] : st.tabs[+e.key - 1];
    if (t) return act(() => setState({ activeTab: t.id }));
  }
  if (e.altKey && e.ctrlKey && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
    const tab = st.tabs.find((t) => t.id === st.activeTab);
    if (tab) { const ids = leafIds(tab.root); const i = ids.indexOf(tab.activePane); const n = ids[(i + (k === 'arrowleft' || k === 'arrowup' ? -1 : 1) + ids.length) % ids.length]; return act(() => focusPane(n)); }
  }
  if (k === 'f11') return act(() => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); });
}

// ---------------- boot ----------------
async function boot() {
  await nx.reset();
  wireIpc();
  window.__nx = { getState, setState, openSession, views, openDialog, quickConnect, actions: await import('./actions') };
  window.__plot = { ...(await import('./plot/config')), engines: (await import('./plot/engine')).engines };
  render(<App />, document.getElementById('root'));
  await loadAll();
  refreshPorts();
  window.addEventListener('keydown', onKey, true);
  nx.onOpenSession((name) => { const s = getState().sessions.find((x) => x.name === name); if (s) openSession(s); });

  // settings / keywords / schemes propagation to live terminals
  let prev = {};
  const sync = () => {
    const st = getState();
    const cur = { s: st.settings, k: st.keywords, c: st.schemes, d: st.isDark };
    if (cur.s !== prev.s || cur.k !== prev.k || cur.c !== prev.c || cur.d !== prev.d) {
      const onlyLayout = prev.s && cur.k === prev.k && cur.c === prev.c && cur.d === prev.d && ['sidebarWidth', 'sidebarVisible', 'showCommandBar', 'showQuickSend', 'quickSend', 'buttonBarFolder']
        .some((x) => cur.s[x] !== prev.s[x]);
      prev = cur;
      clearTimeout(sync.t);
      sync.t = setTimeout(() => { for (const v of views.values()) onlyLayout ? v.refit() : v.applyOptions(); }, onlyLayout ? 30 : 120);
    }
  };
  const { subscribeRaw } = await import('./state');
  subscribeRaw(sync);
  window.addEventListener('resize', () => { for (const v of views.values()) v.refit(); });

  // restore tabs
  const st = getState();
  if (st.settings.restoreTabs) {
    const ws = await nx.store.get('workspace', []);
    for (const id of ws) { const s = st.sessions.find((x) => x.id === id); if (s) openSession(s); }
  }
  // persist open tabs whenever they change
  let lastWs = '';
  subscribeRaw((s) => {
    const ids = [];
    for (const t of s.tabs) { const p = s.panes[t.activePane]; if (p && p.sessionId && s.sessions.some((x) => x.id === p.sessionId)) ids.push(p.sessionId); }
    const key = ids.join(',');
    if (key !== lastWs) { lastWs = key; nx.store.set('workspace', ids); }
  });
}
boot();
