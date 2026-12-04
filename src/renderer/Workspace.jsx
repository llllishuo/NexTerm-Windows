import { h, Fragment } from 'preact';
import { useEffect, useRef, useState, useMemo } from 'preact/hooks';
import { Icon, PROTO_ICON } from './icons';
import { Btn, showMenu, Toggle } from './ui';
import {
  useStore, getState, setState, focusPane, closePane, closeTab, leafIds, setSplitRatio, moveTab, updatePane,
  openSession, ask, toast, pushHistory, updateSettings, useInterval, upsertSession,
} from './state';
import { TermView, views } from './term';
import { editSession, sendCommand, toggleLog, saveBuffer, sendFileXY, runScriptFile, sendTextFile, editCommand } from './actions';
import { sessionSummary } from '../shared/defaults';
import { parseHex } from '../shared/escape';
import { PlotView } from './plot/PlotView';
import { updatePlot, togglePlot } from './plot/config';

// ================= Tabs =================
export function TabBar() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.activeTab);
  const panes = useStore((s) => s.panes);
  const drag = useRef(null);
  return (
    <div class="tabbar">
      {tabs.map((t, i) => {
        const ids = leafIds(t.root);
        const p = panes[t.activePane] || panes[ids[0]];
        if (!p) return null;
        const unread = ids.some((id) => panes[id] && panes[id].unread);
        const st = ids.some((id) => panes[id]?.state === 'connected') ? 'connected' : p.state;
        return (
          <div key={t.id} class={`tab ${t.id === active ? 'on' : ''} st-${st}`} draggable
            style={p.session.color ? { '--tab-color': p.session.color } : null}
            onDragStart={() => { drag.current = i; }} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (drag.current != null && drag.current !== i) moveTab(drag.current, i); drag.current = null; }}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } else if (e.button === 0) setState({ activeTab: t.id }); }}
            onContextMenu={(e) => tabMenu(e, t, p, i)} title={`${p.title}\n${sessionSummary(p.session)}${p.reason ? '\n' + p.reason : ''}`}>
            <span class="tab-ico"><Icon name={PROTO_ICON[p.session.protocol]} size={13} /><i class={`st-dot ${st}`} /></span>
            <span class="tab-title">{p.title}{ids.length > 1 && <small> +{ids.length - 1}</small>}</span>
            {unread && t.id !== active && <span class="unread" />}
            {p.logging && <span class="rec" title="正在记录日志" />}
            <button class="tab-close" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}><Icon name="x" size={12} /></button>
          </div>
        );
      })}
      <button class="tab-add" title="新建连接 (Ctrl+Shift+T)" onClick={() => setState({ palette: 'connect' })}><Icon name="plus" size={15} /></button>
    </div>
  );
}

function tabMenu(e, t, p, i) {
  const st = getState();
  const pid = t.activePane;
  showMenu(e, [
    { label: '重新连接', icon: 'refresh', action: () => nx.conn.reconnect(pid, p.session) },
    { label: '断开', icon: 'power', disabled: p.state !== 'connected', action: () => nx.conn.disconnect(pid) },
    { label: '克隆会话', icon: 'copy', action: () => openSession(p.session) },
    { label: '向右分屏克隆', icon: 'splitH', action: () => openSession(p.session, { split: 'row' }) },
    { label: '向下分屏克隆', icon: 'splitV', action: () => openSession(p.session, { split: 'col' }) },
    '-',
    { label: '重命名标签…', icon: 'edit', action: async () => { const n = await ask({ type: 'text', title: '标签名称', value: p.title }); if (n) updatePane(pid, { title: n }); } },
    { label: '编辑会话设置…', icon: 'settings', action: () => editSession(p.session) },
    !st.sessions.some((s) => s.id === p.sessionId) && { label: '保存为会话', icon: 'star', action: () => { const s = upsertSession({ ...p.session, id: '' }); updatePane(pid, { sessionId: s.id, session: s }); toast('已保存', 'ok'); } },
    '-',
    { label: '关闭其他标签', action: () => st.tabs.filter((x) => x.id !== t.id).forEach((x) => closeTab(x.id)) },
    { label: '关闭右侧标签', action: () => st.tabs.slice(i + 1).forEach((x) => closeTab(x.id)) },
    { label: '关闭', icon: 'x', kbd: 'Ctrl+Shift+W', action: () => closeTab(t.id) },
  ]);
}

// ================= Pane tree =================
export function Workspace() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.activeTab);
  return (
    <div class="workspace">
      {tabs.map((t) => (
        <div key={t.id} class="tab-body" style={{ display: t.id === active ? 'flex' : 'none' }}>
          <PaneNode node={t.root} tab={t} path={[]} multi={t.root.type === 'split'} />
        </div>
      ))}
    </div>
  );
}

function PaneNode({ node, tab, path, multi }) {
  const ref = useRef();
  if (node.type === 'leaf') return <TerminalPane key={node.pane} paneId={node.pane} active={tab.activePane === node.pane} multi={multi} />;
  const onDown = (e) => {
    e.preventDefault();
    const box = ref.current.getBoundingClientRect();
    const move = (ev) => {
      const r = node.dir === 'row' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      setSplitRatio(tab.id, path, Math.min(0.9, Math.max(0.1, r)));
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  return (
    <div ref={ref} class={`split sp-${node.dir}`}>
      <div class="split-a" style={{ flexBasis: node.ratio * 100 + '%' }}><PaneNode node={node.a} tab={tab} path={[...path, 'a']} multi={multi} /></div>
      <div class={`splitter sp-${node.dir}`} onMouseDown={onDown} />
      <div class="split-b" style={{ flexBasis: (1 - node.ratio) * 100 + '%' }}><PaneNode node={node.b} tab={tab} path={[...path, 'b']} multi={multi} /></div>
    </div>
  );
}

function TerminalPane({ paneId, active, multi }) {
  const host = useRef();
  const pane = useStore((s) => s.panes[paneId]);
  const [find, setFind] = useState(false);
  const viewRef = useRef(null);

  useEffect(() => {
    const v = new TermView(paneId);
    viewRef.current = v;
    v.mount(host.current);
    v.contextMenu = (e) => termMenu(e, paneId, v);
    v.findOpen = () => setFind(true);
    v.bell = () => { host.current?.classList.add('bell'); setTimeout(() => host.current?.classList.remove('bell'), 200); };
    const p = getState().panes[paneId];
    nx.conn.open(paneId, p.session).then(() => nx.conn.resize(paneId, v.term.cols, v.term.rows));
    if (active) setTimeout(() => v.focus(), 50);
    return () => v.dispose();
  }, [paneId]);

  // re-apply terminal options only when something other than the plot config changed
  const sesKey = pane ? JSON.stringify({ ...pane.session, plot: undefined }) : '';
  useEffect(() => {
    const v = viewRef.current;
    if (!v || !pane) return;
    v.applyOptions();
    nx.conn.update(paneId, pane.session);
  }, [sesKey]);

  useEffect(() => { if (active && viewRef.current) { viewRef.current.focus(); setTimeout(() => viewRef.current && viewRef.current.refit(), 0); } }, [active]);

  const plot = pane && pane.session.plot;
  const plotOn = !!(plot && plot.enabled);
  const layout = (plot && plot.layout) || 'top';
  const bodyRef = useRef();
  const onSplit = (e) => {
    e.preventDefault();
    const box = bodyRef.current.getBoundingClientRect();
    const move = (ev) => {
      const r = layout === 'right' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      updatePlot(paneId, { ratio: Math.min(0.9, Math.max(0.12, layout === 'right' ? 1 - r : r)) });
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  if (!pane) return null;
  const down = pane.state === 'disconnected' || pane.state === 'waiting';
  return (
    <div class={`pane ${active ? 'active' : ''} ${multi ? 'multi' : ''}`} onMouseDown={() => !active && focusPane(paneId)}>
      {multi && <div class="pane-head">
        <Icon name={PROTO_ICON[pane.session.protocol]} size={12} />
        <span class="t">{pane.title}</span><i class={`st-dot ${pane.state}`} />
        <span class="grow" />
        <button onClick={() => closePane(paneId)} title="关闭分屏"><Icon name="x" size={12} /></button>
      </div>}
      <div class={`pane-body ${plotOn ? 'with-plot lay-' + layout : ''}`} ref={bodyRef}>
        {plotOn && <div class="plot-slot" style={layout === 'full' ? null : { flexBasis: (plot.ratio || 0.55) * 100 + '%' }}><PlotView paneId={paneId} /></div>}
        {plotOn && layout !== 'full' && <div class={`plot-splitter ${layout === 'right' ? 'v' : 'h'}`} onMouseDown={onSplit} />}
        <div class="term-host" ref={host} style={plotOn && layout === 'full' ? { display: 'none' } : null} />
      </div>
      {find && <FindBar view={viewRef.current} onClose={() => { setFind(false); viewRef.current.search.clearDecorations(); viewRef.current.focus(); }} />}
      {down && <div class="pane-overlay">
        <div class="ov-card">
          <Icon name={pane.state === 'waiting' ? 'refresh' : 'power'} size={16} class={pane.state === 'waiting' ? 'spin' : ''} />
          <span>{pane.state === 'waiting' ? '等待自动重连…' : pane.reason || '已断开'}</span>
          <Btn small kind="primary" icon="refresh" onClick={() => nx.conn.reconnect(paneId, pane.session)}>重新连接</Btn>
          <Btn small icon="edit" onClick={() => editSession(pane.session)}>编辑</Btn>
        </div>
      </div>}
      {pane.state === 'connecting' && <div class="pane-connecting"><div class="loading-bar" /></div>}
    </div>
  );
}

function termMenu(e, paneId, v) {
  const p = getState().panes[paneId];
  const d = p.session.display;
  showMenu(e, [
    { label: '复制', icon: 'copy', kbd: 'Ctrl+Shift+C', disabled: !v.term.hasSelection(), action: () => v.copy() },
    { label: '粘贴', kbd: 'Ctrl+Shift+V', action: () => v.paste() },
    { label: '全选', action: () => v.term.selectAll() },
    { label: '查找…', icon: 'search', kbd: 'Ctrl+Shift+F', action: () => v.findOpen() },
    '-',
    { label: '绘图 / 波形', icon: 'activity', kbd: 'Ctrl+Shift+J', checked: !!(p.session.plot && p.session.plot.enabled), action: () => togglePlot(paneId) },
    { label: '行首时间戳', icon: 'clock', checked: d.timestamp, action: () => setDisplay(paneId, { timestamp: !d.timestamp }) },
    { label: 'HEX 显示', icon: 'hex', checked: d.hex, action: () => setDisplay(paneId, { hex: !d.hex }) },
    { label: p.logging ? '停止记录日志' : '开始记录日志', icon: 'record', action: () => toggleLog(paneId) },
    { label: '保存回滚缓冲区…', icon: 'download', action: () => saveBuffer(paneId) },
    '-',
    { label: '发送文本文件…', icon: 'file', action: () => sendTextFile(paneId) },
    { label: 'XMODEM 发送文件…', icon: 'upload', disabled: p.state !== 'connected', action: () => sendFileXY('xmodem1k', paneId) },
    { label: 'YMODEM 发送文件…', icon: 'upload', disabled: p.state !== 'connected', action: () => sendFileXY('ymodem', paneId) },
    { label: '运行脚本…', icon: 'script', action: () => runScriptFile(paneId) },
    '-',
    { label: '清屏', icon: 'eraser', kbd: 'Ctrl+Shift+L', action: () => v.clearScreen() },
    { label: '重置终端', action: () => v.reset() },
    { label: '向右分屏', icon: 'splitH', action: () => openSession(p.session, { split: 'row' }) },
    { label: '向下分屏', icon: 'splitV', action: () => openSession(p.session, { split: 'col' }) },
  ]);
}

export function setDisplay(paneId, patch) {
  const p = getState().panes[paneId];
  if (!p) return;
  const session = { ...p.session, display: { ...p.session.display, ...patch } };
  updatePane(paneId, { session });
  views.get(paneId)?.notice(`${'timestamp' in patch ? '时间戳' : 'HEX 显示'} ${Object.values(patch)[0] ? '已开启' : '已关闭'}`);
}

function FindBar({ view, onClose }) {
  const [q, setQ] = useState('');
  const [opt, setOpt] = useState({ caseSensitive: false, regex: false, wholeWord: false });
  const [res, setRes] = useState(null);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); const sel = view.term.getSelection(); if (sel && sel.length < 80) setQ(sel); }, []);
  useEffect(() => view.search.onDidChangeResults((r) => setRes(r)).dispose, []);
  const deco = { matchBackground: '#a4761c', activeMatchBackground: '#e8a317', matchOverviewRuler: '#e8a317', activeMatchColorOverviewRuler: '#ff9800' };
  const go = (back) => q && (back ? view.search.findPrevious(q, { ...opt, decorations: deco }) : view.search.findNext(q, { ...opt, decorations: deco }));
  useEffect(() => { if (q) view.search.findNext(q, { ...opt, incremental: true, decorations: deco }); else { view.search.clearDecorations(); setRes(null); } }, [q, opt]);
  return (
    <div class="findbar" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter') go(e.shiftKey); }}>
      <Icon name="search" size={14} />
      <input ref={ref} value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="查找（Enter 下一个，Shift+Enter 上一个）" />
      <span class="find-count">{res ? (res.resultCount ? `${res.resultIndex + 1}/${res.resultCount}` : '无结果') : ''}</span>
      {[['caseSensitive', 'Aa', '区分大小写'], ['wholeWord', 'W', '全字匹配'], ['regex', '.*', '正则']].map(([k, l, t]) => (
        <button class={`opt ${opt[k] ? 'on' : ''}`} title={t} onClick={() => setOpt({ ...opt, [k]: !opt[k] })}>{l}</button>
      ))}
      <Btn icon="arrowUp" kind="ghost" small onClick={() => go(true)} title="上一个" />
      <Btn icon="chevronDown" kind="ghost" small onClick={() => go(false)} title="下一个" />
      <Btn icon="x" kind="ghost" small onClick={onClose} />
    </div>
  );
}

// ================= Bottom: button bar + quick send =================
export function BottomBar() {
  const paneId = useStore((s) => { const t = s.tabs.find((x) => x.id === s.activeTab); return t ? t.activePane : null; });
  const settings = useStore((s) => s.settings);
  const commands = useStore((s) => s.commands);
  const folders = useStore((s) => s.commandFolders);
  if (!paneId) return null;
  const bar = settings.buttonBarFolder || folders[0];
  const btns = commands.filter((c) => c.folder === bar);
  const allF = [...new Set([...folders, ...commands.map((c) => c.folder)])];
  return (
    <div class="bottom">
      {settings.showCommandBar && <div class="buttonbar">
        <button class="bb-folder" onClick={(e) => showMenu(e, [
          ...allF.map((f) => ({ label: f, checked: f === bar, action: () => updateSettings({ buttonBarFolder: f }) })),
          '-', { label: '添加按钮…', icon: 'plus', action: () => editCommand({ folder: bar }) },
          { label: '隐藏按钮栏', action: () => updateSettings({ showCommandBar: false }) },
        ])}><Icon name="list" size={13} />{bar || '按钮栏'}<Icon name="chevronDown" size={12} /></button>
        <div class="bb-scroll">
          {btns.map((c) => (
            <button class="bb-btn" style={c.color ? { '--bb': c.color } : null} title={`${c.text}\nShift+单击：发送到全部会话 · 右键编辑`}
              onClick={(e) => sendCommand(c, e.shiftKey ? '*' : null)}
              onContextMenu={(e) => showMenu(e, [{ label: '编辑…', icon: 'edit', action: () => editCommand(c) }, { label: '发送到全部会话', icon: 'zap', action: () => sendCommand(c, '*') }])}>
              {c.type === 'hex' && <b>HEX</b>}{c.label}
            </button>
          ))}
          <button class="bb-btn add" onClick={() => editCommand({ folder: bar })} title="添加按钮"><Icon name="plus" size={12} /></button>
        </div>
      </div>}
      {settings.showQuickSend && <QuickSend paneId={paneId} />}
    </div>
  );
}

function QuickSend({ paneId }) {
  const history = useStore((s) => s.history);
  const qs = useStore((s) => s.settings.quickSend) || {};
  const [text, setText] = useState('');
  const [hIdx, setHIdx] = useState(-1);
  const [timer, setTimer] = useState(null);
  const ta = useRef();
  const mode = qs.mode || 'text', eol = qs.eol ?? 'CR', target = qs.target || 'current', interval = qs.interval || 1000;
  const setQs = (patch) => updateSettings({ quickSend: { ...qs, ...patch } });
  useEffect(() => () => timer && clearInterval(timer), [timer]);

  const doSend = (t = text) => {
    if (!t) return false;
    const pid = target === 'all' ? '*' : paneId;
    if (mode === 'hex') {
      const bytes = [...parseHex(t)];
      if (!bytes.length) return false;
      nx.conn.send(pid, bytes, { hex: true }).then((n) => !n && toast('会话未连接', 'warn'));
      const v = views.get(paneId); const p = getState().panes[paneId];
      if (v && p && p.session.display.hex) v.writeHex(Uint8Array.from(bytes), 'TX');
    } else {
      const end = { CR: '\r', LF: '\n', CRLF: '\r\n', NONE: '' }[eol];
      const lines = t.split(/\r?\n/).map((l) => l + end).join('');
      nx.conn.send(pid, lines, { escapes: !!qs.escapes }).then((n) => !n && toast('会话未连接', 'warn'));
    }
    return true;
  };
  const submit = () => { if (doSend()) { pushHistory(text); if (!qs.keep) setText(''); setHIdx(-1); } };
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); return; }
    if (e.key === 'ArrowUp' && !text.includes('\n')) { e.preventDefault(); const i = Math.min(history.length - 1, hIdx + 1); if (history[i] != null) { setHIdx(i); setText(history[i]); } }
    if (e.key === 'ArrowDown' && !text.includes('\n')) { e.preventDefault(); const i = hIdx - 1; setHIdx(Math.max(-1, i)); setText(i >= 0 ? history[i] : ''); }
    if (e.key === 'Escape') { views.get(paneId)?.focus(); }
  };
  const toggleTimer = () => {
    if (timer) { clearInterval(timer); setTimer(null); return; }
    if (!text) return toast('请输入要定时发送的内容', 'warn');
    const t = text;
    doSend(t);
    setTimer(setInterval(() => doSend(t), Math.max(10, interval)));
  };
  return (
    <div class="quicksend">
      <div class="qs-opts">
        <button class="pill" onClick={() => setQs({ mode: mode === 'hex' ? 'text' : 'hex' })} title="切换文本 / HEX">{mode === 'hex' ? 'HEX' : 'TXT'}</button>
        {mode === 'text' && <button class="pill" title="行尾" onClick={(e) => showMenu(e, ['CR', 'LF', 'CRLF', 'NONE'].map((x) => ({ label: { CR: '\\r (CR)', LF: '\\n (LF)', CRLF: '\\r\\n (CRLF)', NONE: '无行尾' }[x], checked: eol === x, action: () => setQs({ eol: x }) })))}>{eol === 'NONE' ? '无' : eol}</button>}
        <button class={`pill ${target === 'all' ? 'warn' : ''}`} title="发送目标" onClick={() => setQs({ target: target === 'all' ? 'current' : 'all' })}>{target === 'all' ? '全部会话' : '当前'}</button>
      </div>
      <textarea ref={ta} class="qs-input mono" rows={Math.min(5, Math.max(1, text.split('\n').length))} value={text}
        placeholder={mode === 'hex' ? '输入十六进制，如 AA 55 01 0D  (Enter 发送)' : '快速发送：Enter 发送，Shift+Enter 换行，↑↓ 历史'}
        onInput={(e) => setText(e.currentTarget.value)} onKeyDown={onKey} />
      <button class="pill" onClick={(e) => showMenu(e, [
        { label: '发送后保留内容', checked: !!qs.keep, action: () => setQs({ keep: !qs.keep }) },
        { label: '解析转义 (\\r \\n \\xHH \\p)', checked: !!qs.escapes, action: () => setQs({ escapes: !qs.escapes }) },
        { label: `定时发送间隔：${interval} ms…`, icon: 'clock', action: async () => { const v = await ask({ type: 'text', title: '定时发送间隔 (ms)', value: String(interval) }); if (v && +v > 0) setQs({ interval: +v }); } },
        '-',
        ...history.slice(0, 15).map((hh) => ({ label: hh.length > 50 ? hh.slice(0, 50) + '…' : hh, icon: 'history', action: () => setText(hh) })),
        history.length > 0 && { label: '清空历史', danger: true, action: () => { setState({ history: [] }); nx.store.set('history', []); } },
      ])} title="选项与历史"><Icon name="more" size={14} /></button>
      <Btn small kind={timer ? 'danger' : ''} icon="clock" title={timer ? '停止定时发送' : `定时发送（每 ${interval} ms）`} onClick={toggleTimer}>{timer ? '停止' : ''}</Btn>
      <Btn small kind="primary" icon="send" onClick={submit}>发送</Btn>
    </div>
  );
}

// ================= Status bar =================
const fmtB = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB');
const fmtDur = (ms) => { const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600); return `${h ? h + ':' : ''}${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export function StatusBar() {
  const paneId = useStore((s) => { const t = s.tabs.find((x) => x.id === s.activeTab); return t ? t.activePane : null; });
  const pane = useStore((s) => (paneId ? s.panes[paneId] : null));
  const sidebar = useStore((s) => s.settings.sidebarVisible);
  const [stats, setStats] = useState(null);
  const [modem, setModem] = useState(null);
  const [size, setSize] = useState('');
  useInterval(async () => {
    const id = getState().tabs.find((x) => x.id === getState().activeTab)?.activePane;
    if (!id) { setStats(null); return; }
    setStats(await nx.conn.stats(id));
    const v = views.get(id); if (v) setSize(`${v.term.cols}×${v.term.rows}`);
    const p = getState().panes[id];
    if (p && p.session.protocol === 'serial' && p.state === 'connected') setModem(await nx.conn.serial(id, 'status'));
    else setModem(null);
  }, 1000);
  const s = pane && pane.session;
  const isSerial = s && s.protocol === 'serial';
  const sig = stats && stats.info && stats.info.signals;
  return (
    <div class="statusbar">
      <button class="sb-item" onClick={() => updateSettings({ sidebarVisible: !sidebar })} title="显示/隐藏侧栏 (Ctrl+B)"><Icon name="sidebar" size={13} /></button>
      {pane ? <>
        <span class={`sb-item state ${pane.state}`}><i class={`st-dot ${pane.state}`} />{{ connected: '已连接', connecting: '连接中', disconnected: '已断开', waiting: '等待重连', idle: '空闲' }[pane.state]}</span>
        <span class="sb-item mono" title="连接参数" onClick={() => editSession(s)}><Icon name={PROTO_ICON[s.protocol]} size={12} />{sessionSummary(s)}</span>
        {stats && stats.since > 0 && pane.state === 'connected' && <span class="sb-item mono"><Icon name="clock" size={12} />{fmtDur(Date.now() - stats.since)}</span>}
        {stats && <span class="sb-item mono" title="接收 / 发送字节">↓ {fmtB(stats.rx)} · ↑ {fmtB(stats.tx)}</span>}
        {isSerial && pane.state === 'connected' && sig && <>
          <button class={`sb-sig ${sig.dtr ? 'on' : ''}`} onClick={() => nx.conn.serial(paneId, 'signals', { dtr: !sig.dtr })} title="切换 DTR">DTR</button>
          <button class={`sb-sig ${sig.rts ? 'on' : ''}`} onClick={() => nx.conn.serial(paneId, 'signals', { rts: !sig.rts })} title="切换 RTS">RTS</button>
          {modem && ['cts', 'dsr', 'dcd'].map((k) => <span class={`sb-sig ro ${modem[k] ? 'on' : ''}`} title={k.toUpperCase() + ' 输入线状态'}>{k.toUpperCase()}</span>)}
          <button class="sb-sig" onClick={() => nx.conn.serial(paneId, 'break', 250)} title="发送 Break 信号 (250ms)">BRK</button>
        </>}
        <span class="grow" />
        <button class={`sb-item ${pane.logging ? 'rec-on' : ''}`} onClick={() => toggleLog(paneId)} title={pane.logging ? '正在记录：' + pane.logFile + '\n点击停止' : '点击开始记录日志'}>
          <Icon name="record" size={12} />{pane.logging ? '记录中' : '日志'}
        </button>
        {pane.logging && <button class="sb-item" title="打开日志所在目录" onClick={() => nx.shell.show(pane.logFile)}><Icon name="folderOpen" size={12} /></button>}
        <button class={`sb-item ${s.plot && s.plot.enabled ? 'on' : ''}`} onClick={() => togglePlot(paneId)} title="绘图 / 波形 (Ctrl+Shift+J)"><Icon name="activity" size={12} />绘图</button>
        <button class={`sb-item ${s.display.timestamp ? 'on' : ''}`} onClick={() => setDisplay(paneId, { timestamp: !s.display.timestamp })} title="行首时间戳"><Icon name="clock" size={12} />时间戳</button>
        <button class={`sb-item ${s.display.hex ? 'on' : ''}`} onClick={() => setDisplay(paneId, { hex: !s.display.hex })} title="HEX 显示"><Icon name="hex" size={12} />HEX</button>
        {s.keywordSet && <span class="sb-item" title="关键字高亮集"><Icon name="highlight" size={12} />{s.keywordSet}</span>}
        <span class="sb-item mono">{s.term.encoding.toUpperCase()}</span>
        <span class="sb-item mono">{size}</span>
      </> : <span class="sb-item muted">就绪</span>}
    </div>
  );
}
