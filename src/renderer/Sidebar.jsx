import { h, Fragment } from 'preact';
import { useState, useMemo, useRef } from 'preact/hooks';
import { Icon, PROTO_ICON } from './icons';
import { Btn, showMenu, Modal, Field, Select } from './ui';
import {
  useStore, getState, setState, ask, toast, openSession, upsertSession, deleteSessions, saveSessions,
  allFolders, saveFolders, saveCommands, activePaneId,
} from './state';
import { sessionSummary, uid, defaultSession } from '../shared/defaults';
import { editSession, importSecureCRTFlow, importVofaFlow, sendCommand, editCommand } from './actions';
import { SftpPanel } from './SftpPanel';

export function Sidebar() {
  const tab = useStore((s) => s.sidebarTab);
  const width = useStore((s) => s.settings.sidebarWidth);
  return (
    <aside class="sidebar" style={{ width }}>
      <div class="side-tabs">
        {[['sessions', '会话', 'server'], ['commands', '命令', 'command'], ['sftp', 'SFTP', 'folderOpen']].map(([k, l, ic]) => (
          <button class={tab === k ? 'on' : ''} onClick={() => setState({ sidebarTab: k })}><Icon name={ic} size={15} />{l}</button>
        ))}
      </div>
      {tab === 'sessions' && <SessionTree />}
      {tab === 'commands' && <CommandsPanel />}
      {tab === 'sftp' && <SftpPanel />}
      <Resizer />
    </aside>
  );
}

function Resizer() {
  const onDown = (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = getState().settings.sidebarWidth;
    const move = (ev) => {
      const w = Math.min(560, Math.max(200, w0 + ev.clientX - x0));
      setState({ settings: { ...getState().settings, sidebarWidth: w } });
    };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      import('./state').then((m) => m.updateSettings({ sidebarWidth: getState().settings.sidebarWidth }));
      window.dispatchEvent(new Event('resize'));
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  return <div class="side-resizer" onMouseDown={onDown} />;
}

// ================= Sessions =================
function buildTree(sessions, folders) {
  const root = { name: '', path: '', folders: new Map(), sessions: [] };
  const ensure = (path) => {
    let node = root;
    if (!path) return root;
    let acc = '';
    for (const part of path.split('/')) {
      acc = acc ? acc + '/' + part : part;
      if (!node.folders.has(part)) node.folders.set(part, { name: part, path: acc, folders: new Map(), sessions: [] });
      node = node.folders.get(part);
    }
    return node;
  };
  for (const f of folders) ensure(f);
  for (const s of sessions) ensure(s.folder).sessions.push(s);
  return root;
}

function SessionTree() {
  const sessions = useStore((s) => s.sessions);
  const folders = useStore((s) => s.folders);
  const recent = useStore((s) => s.recent);
  const panes = useStore((s) => s.panes);
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set(JSON.parse(localStorage.getItem('nx.collapsed') || '[]')));
  const [sel, setSel] = useState(null);
  const openIds = useMemo(() => {
    const m = {};
    for (const p of Object.values(panes)) if (p.sessionId) m[p.sessionId] = p.state === 'connected' ? 'on' : m[p.sessionId] || 'off';
    return m;
  }, [panes]);

  const toggle = (path) => {
    const n = new Set(collapsed);
    n.has(path) ? n.delete(path) : n.add(path);
    setCollapsed(n); localStorage.setItem('nx.collapsed', JSON.stringify([...n]));
  };

  const filtered = useMemo(() => {
    if (!q.trim()) return null;
    const terms = q.toLowerCase().split(/\s+/);
    return sessions.filter((s) => {
      const hay = [s.name, s.folder, sessionSummary(s), s.notes, s.protocol].join(' ').toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [q, sessions]);

  const tree = useMemo(() => buildTree(sessions, allFolders()), [sessions, folders]);
  const favs = sessions.filter((s) => s.favorite);
  const recents = recent.map((id) => sessions.find((s) => s.id === id)).filter(Boolean).slice(0, 6);

  const newMenu = (e) => showMenu(e, [
    { label: '新建会话…', icon: 'plus', kbd: 'Ctrl+Shift+N', action: () => editSession(null) },
    { label: '新建文件夹…', icon: 'folder', action: () => newFolder('') },
    '-',
    { label: '从 SecureCRT 导入…', icon: 'import', action: importSecureCRTFlow },
    { label: '从 VOFA+ 导入…', icon: 'activity', action: importVofaFlow },
    { label: '导出会话 (JSON)…', icon: 'download', action: exportSessions },
    { label: '导入会话 (JSON)…', icon: 'upload', action: importSessionsJson },
  ]);

  const onKey = (e) => {
    if (e.key === 'Enter' && filtered && filtered.length) openSession(filtered[0]);
    if (e.key === 'Escape') setQ('');
  };

  return (
    <div class="side-panel">
      <div class="side-head">
        <div class="search">
          <Icon name="search" size={14} />
          <input placeholder="搜索会话、主机、COM 口…" value={q} onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={onKey} id="session-search" />
          {q && <button class="clear" onClick={() => setQ('')}><Icon name="x" size={12} /></button>}
        </div>
        <Btn icon="plus" kind="ghost" title="新建" onClick={newMenu} />
      </div>
      <div class="tree" onContextMenu={(e) => { if (e.target === e.currentTarget) newMenu(e); }}>
        {filtered ? (
          <>
            <div class="tree-section">搜索结果 · {filtered.length}</div>
            {filtered.map((s) => <SessionRow s={s} depth={0} open={openIds[s.id]} sel={sel} setSel={setSel} showFolder />)}
            {!filtered.length && <div class="empty-hint">没有匹配的会话<br /><small>按回车可快速连接：在命令面板输入 <code>ssh user@host</code> 或 <code>COM3 115200</code></small></div>}
          </>
        ) : (
          <>
            {favs.length > 0 && <>
              <div class="tree-section"><Icon name="star" size={12} /> 收藏</div>
              {favs.map((s) => <SessionRow s={s} depth={0} open={openIds[s.id]} sel={sel} setSel={setSel} />)}
            </>}
            {recents.length > 0 && <>
              <div class="tree-section"><Icon name="history" size={12} /> 最近</div>
              {recents.map((s) => <SessionRow s={s} depth={0} open={openIds[s.id]} sel={sel} setSel={setSel} keyPrefix="r" />)}
            </>}
            <div class="tree-section"><Icon name="list" size={12} /> 全部会话 · {sessions.length}</div>
            <FolderNode node={tree} depth={0} collapsed={collapsed} toggle={toggle} openIds={openIds} sel={sel} setSel={setSel} />
            {!sessions.length && <div class="empty-hint">还没有会话<br /><Btn small icon="plus" onClick={() => editSession(null)}>新建会话</Btn> <Btn small icon="import" onClick={importSecureCRTFlow}>导入 SecureCRT</Btn></div>}
          </>
        )}
      </div>
    </div>
  );
}

function FolderNode({ node, depth, collapsed, toggle, openIds, sel, setSel }) {
  const folders = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const sessions = node.sessions.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
  return <>
    {folders.map((f) => {
      const isCol = collapsed.has(f.path);
      const count = countSessions(f);
      return <div key={'f:' + f.path}>
        <div class="tree-row folder" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => toggle(f.path)}
          onContextMenu={(e) => folderMenu(e, f)}
          onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drop'); }}
          onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
          onDrop={(e) => { e.currentTarget.classList.remove('drop'); dropOn(e, f.path); }}>
          <Icon name={isCol ? 'chevron' : 'chevronDown'} size={12} class="caret" />
          <Icon name={isCol ? 'folder' : 'folderOpen'} size={15} class="folder-ico" />
          <span class="name">{f.name}</span>
          <span class="count">{count}</span>
        </div>
        {!isCol && <FolderNode node={f} depth={depth + 1} collapsed={collapsed} toggle={toggle} openIds={openIds} sel={sel} setSel={setSel} />}
      </div>;
    })}
    {sessions.map((s) => <SessionRow s={s} depth={depth} open={openIds[s.id]} sel={sel} setSel={setSel} />)}
  </>;
}

function countSessions(f) { let n = f.sessions.length; for (const c of f.folders.values()) n += countSessions(c); return n; }

function dropOn(e, folder) {
  const id = e.dataTransfer.getData('nx/session');
  if (!id) return;
  const s = getState().sessions.find((x) => x.id === id);
  if (s && s.folder !== folder) { upsertSession({ ...s, folder }); toast(`已移动到 ${folder || '根目录'}`, 'ok'); }
}

function SessionRow({ s, depth, open, sel, setSel, showFolder, keyPrefix = '' }) {
  return (
    <div key={keyPrefix + s.id} class={`tree-row session ${sel === s.id ? 'sel' : ''}`} style={{ paddingLeft: 22 + depth * 14 }}
      draggable onDragStart={(e) => e.dataTransfer.setData('nx/session', s.id)}
      onClick={() => setSel(s.id)} onDblClick={() => openSession(s)} onContextMenu={(e) => { setSel(s.id); sessionMenu(e, s); }}
      title={`${sessionSummary(s)}${s.notes ? '\n' + s.notes : ''}\n双击连接`}>
      <span class={`proto-ico p-${s.protocol}`} style={s.color ? { color: s.color } : null}><Icon name={PROTO_ICON[s.protocol]} size={14} /></span>
      <span class="name">{s.name}</span>
      <span class="sum">{showFolder && s.folder ? s.folder + ' · ' : ''}{sessionSummary(s)}</span>
      {open && <span class={`dot ${open}`} />}
      <button class="row-act" title="连接" onClick={(e) => { e.stopPropagation(); openSession(s); }}><Icon name="zap" size={13} /></button>
    </div>
  );
}

function sessionMenu(e, s) {
  showMenu(e, [
    { label: '连接', icon: 'zap', action: () => openSession(s) },
    { label: '在右侧分屏连接', icon: 'splitH', disabled: !getState().activeTab, action: () => openSession(s, { split: 'row' }) },
    { label: '在下方分屏连接', icon: 'splitV', disabled: !getState().activeTab, action: () => openSession(s, { split: 'col' }) },
    '-',
    { label: '编辑…', icon: 'edit', action: () => editSession(s) },
    { label: '复制会话', icon: 'copy', action: () => { const n = upsertSession({ ...JSON.parse(JSON.stringify(s)), id: uid('s'), name: s.name + ' 副本' }); editSession(n); } },
    { label: '重命名…', action: async () => { const n = await ask({ type: 'text', title: '重命名会话', value: s.name }); if (n) upsertSession({ ...s, name: n }); } },
    { label: s.favorite ? '取消收藏' : '收藏', icon: 'star', action: () => upsertSession({ ...s, favorite: !s.favorite }) },
    { label: '移动到文件夹…', icon: 'folder', action: async () => {
      const f = await ask({ type: 'text', title: '移动到文件夹', message: '目标文件夹路径（留空为根目录），可用 / 创建多级', value: s.folder });
      if (f !== null) upsertSession({ ...s, folder: f.trim().replace(/^\/|\/$/g, '') });
    } },
    { label: '复制连接信息', action: () => { nx.clipboard.write(sessionSummary(s)); toast('已复制', 'ok'); } },
    '-',
    { label: '删除', icon: 'trash', danger: true, action: async () => {
      if (await ask({ type: 'confirm', title: '删除会话', message: `确定删除 "${s.name}"？`, danger: true, okText: '删除' })) deleteSessions([s.id]);
    } },
  ]);
}

async function newFolder(parent) {
  const n = await ask({ type: 'text', title: '新建文件夹', message: parent ? `在 ${parent} 下` : '' });
  if (!n) return;
  const p = (parent ? parent + '/' : '') + n.trim().replace(/^\/|\/$/g, '');
  saveFolders([...new Set([...getState().folders, p])]);
}

function folderMenu(e, f) {
  const inFolder = (s) => s.folder === f.path || s.folder.startsWith(f.path + '/');
  showMenu(e, [
    { label: '在此新建会话…', icon: 'plus', action: () => editSession({ ...defaultSession(), folder: f.path }) },
    { label: '新建子文件夹…', icon: 'folder', action: () => newFolder(f.path) },
    { label: '连接文件夹内全部会话', icon: 'zap', action: () => getState().sessions.filter(inFolder).forEach((s) => openSession(s)) },
    '-',
    { label: '重命名…', icon: 'edit', action: async () => {
      const n = await ask({ type: 'text', title: '重命名文件夹', value: f.name });
      if (!n || n === f.name) return;
      const base = f.path.split('/').slice(0, -1).concat(n.trim()).join('/');
      const re = (p) => (p === f.path ? base : p.startsWith(f.path + '/') ? base + p.slice(f.path.length) : p);
      saveSessions(getState().sessions.map((s) => ({ ...s, folder: re(s.folder) })));
      saveFolders(getState().folders.map(re));
    } },
    { label: '删除文件夹', icon: 'trash', danger: true, action: async () => {
      const list = getState().sessions.filter(inFolder);
      const ok = await ask({ type: 'confirm', title: '删除文件夹', danger: true, okText: '删除',
        message: list.length ? `文件夹内 ${list.length} 个会话将一并删除，确定？` : `删除空文件夹 "${f.name}"？` });
      if (!ok) return;
      deleteSessions(list.map((s) => s.id));
      saveFolders(getState().folders.filter((p) => p !== f.path && !p.startsWith(f.path + '/')));
    } },
  ]);
}

async function exportSessions() {
  const f = await nx.dialog.save({ defaultPath: 'nexterm-sessions.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (!f) return;
  const st = getState();
  await nx.file.write(f, JSON.stringify({ sessions: st.sessions, folders: st.folders, commands: st.commands, commandFolders: st.commandFolders, keywords: st.keywords }, null, 2));
  toast('已导出到 ' + f, 'ok');
}
async function importSessionsJson() {
  const f = await nx.dialog.open({ filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (!f) return;
  try {
    const d = JSON.parse(await nx.file.read(f[0]));
    const st = getState();
    const ids = new Set(st.sessions.map((s) => s.id));
    const add = (d.sessions || []).map((s) => (ids.has(s.id) ? { ...s, id: uid('s') } : s));
    saveSessions([...st.sessions, ...add]);
    if (d.folders) saveFolders([...new Set([...st.folders, ...d.folders])]);
    toast(`已导入 ${add.length} 个会话`, 'ok');
  } catch (e) { toast('导入失败: ' + e.message, 'error'); }
}

// ================= Commands =================
function CommandsPanel() {
  const commands = useStore((s) => s.commands);
  const folders = useStore((s) => s.commandFolders);
  const barFolder = useStore((s) => s.settings.buttonBarFolder);
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState(new Set());
  const allF = [...new Set([...folders, ...commands.map((c) => c.folder)])];
  const match = (c) => !q || (c.label + ' ' + c.text).toLowerCase().includes(q.toLowerCase());
  const dragId = useRef(null);

  const headMenu = (e) => showMenu(e, [
    { label: '新建命令…', icon: 'plus', action: () => editCommand(null) },
    { label: '新建分组…', icon: 'folder', action: async () => {
      const n = await ask({ type: 'text', title: '新建命令分组' });
      if (n) saveCommands(commands, [...new Set([...folders, n])]);
    } },
    '-',
    { label: '从 SecureCRT 导入…', icon: 'import', action: importSecureCRTFlow },
  ]);

  const moveCmd = (fromId, toId, folder) => {
    const list = commands.slice();
    const i = list.findIndex((c) => c.id === fromId);
    if (i < 0) return;
    const [c] = list.splice(i, 1);
    const moved = { ...c, folder };
    const j = toId ? list.findIndex((x) => x.id === toId) : -1;
    if (j >= 0) list.splice(j, 0, moved); else list.push(moved);
    saveCommands(list, folders);
  };

  return (
    <div class="side-panel">
      <div class="side-head">
        <div class="search">
          <Icon name="search" size={14} />
          <input placeholder="搜索命令…" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        </div>
        <Btn icon="plus" kind="ghost" title="新建" onClick={headMenu} />
      </div>
      <div class="side-hint">单击发送到当前会话 · Shift+单击发送到全部 · 拖动排序</div>
      <div class="tree">
        {allF.map((f) => {
          const items = commands.filter((c) => c.folder === f && match(c));
          if (q && !items.length) return null;
          const col = collapsed.has(f) && !q;
          return <div key={f}>
            <div class="tree-row folder" onClick={() => { const n = new Set(collapsed); n.has(f) ? n.delete(f) : n.add(f); setCollapsed(n); }}
              onContextMenu={(e) => cmdFolderMenu(e, f, commands, folders)}
              onDragOver={(e) => e.preventDefault()} onDrop={() => dragId.current && moveCmd(dragId.current, null, f)}>
              <Icon name={col ? 'chevron' : 'chevronDown'} size={12} class="caret" />
              <Icon name="folder" size={15} class="folder-ico" />
              <span class="name">{f}</span>
              {barFolder === f && <span class="badge">按钮栏</span>}
              <span class="count">{commands.filter((c) => c.folder === f).length}</span>
            </div>
            {!col && items.map((c) => (
              <div class="tree-row cmd" style={{ paddingLeft: 30 }} draggable
                onDragStart={() => { dragId.current = c.id; }} onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.stopPropagation(); dragId.current && dragId.current !== c.id && moveCmd(dragId.current, c.id, f); }}
                onClick={(e) => sendCommand(c, e.shiftKey ? '*' : null)}
                onContextMenu={(e) => cmdMenu(e, c, commands, folders)} title={c.text}>
                <span class={`cmd-type t-${c.type}`} style={c.color ? { background: c.color } : null}>{c.type === 'hex' ? 'HEX' : c.type === 'script' ? 'JS' : '›'}</span>
                <span class="name">{c.label}</span>
                <span class="sum mono">{c.text}</span>
              </div>
            ))}
          </div>;
        })}
        {!commands.length && <div class="empty-hint">暂无命令</div>}
      </div>
    </div>
  );
}

function cmdMenu(e, c, commands, folders) {
  showMenu(e, [
    { label: '发送到当前会话', icon: 'send', action: () => sendCommand(c, null) },
    { label: '发送到全部会话', icon: 'zap', action: () => sendCommand(c, '*') },
    '-',
    { label: '编辑…', icon: 'edit', action: () => editCommand(c) },
    { label: '复制', icon: 'copy', action: () => saveCommands([...commands, { ...c, id: uid('c'), label: c.label + ' 副本' }], folders) },
    { label: '删除', icon: 'trash', danger: true, action: () => saveCommands(commands.filter((x) => x.id !== c.id), folders) },
  ]);
}

function cmdFolderMenu(e, f, commands, folders) {
  const st = getState();
  showMenu(e, [
    { label: '在此新建命令…', icon: 'plus', action: () => editCommand({ folder: f }) },
    { label: st.settings.buttonBarFolder === f ? '取消作为按钮栏' : '设为底部按钮栏', icon: 'list', action: () =>
      import('./state').then((m) => m.updateSettings({ buttonBarFolder: st.settings.buttonBarFolder === f ? '' : f, showCommandBar: true })) },
    { label: '依次发送整组', icon: 'play', action: () => commands.filter((c) => c.folder === f).forEach((c) => sendCommand(c, null)) },
    '-',
    { label: '重命名…', icon: 'edit', action: async () => {
      const n = await ask({ type: 'text', title: '重命名分组', value: f });
      if (n && n !== f) saveCommands(commands.map((c) => (c.folder === f ? { ...c, folder: n } : c)), folders.map((x) => (x === f ? n : x)));
    } },
    { label: '删除分组', icon: 'trash', danger: true, action: async () => {
      if (await ask({ type: 'confirm', title: '删除分组', danger: true, message: `删除分组 "${f}" 及其中命令？` }))
        saveCommands(commands.filter((c) => c.folder !== f), folders.filter((x) => x !== f));
    } },
  ]);
}
