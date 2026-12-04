import { useEffect, useState, useReducer, useRef } from 'preact/hooks';
import { defaultSettings, deepMerge, normalizeSession, uid } from '../shared/defaults';

// ---------------- tiny store ----------------
let state = {
  ready: false, info: {}, settings: defaultSettings(),
  sessions: [], folders: [], commands: [], commandFolders: [], keywords: {}, schemes: {},
  tabs: [], activeTab: null, panes: {}, sidebarTab: 'sessions',
  modal: null, toasts: [], recent: [], history: [], ports: [],
  palette: false, xfer: null, sftpXfers: {},
};
const subs = new Set();
export const getState = () => state;
export function subscribeRaw(fn) { subs.add(fn); return () => subs.delete(fn); }
export function setState(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const fn of subs) fn(state);
}
export function useStore(selector = (s) => s) {
  const [, force] = useReducer((x) => x + 1, 0);
  const value = selector(state);
  const ref = { selector, value };
  const box = useRef(ref);
  box.current = ref;
  useEffect(() => {
    const fn = (s) => {
      const v = box.current.selector(s);
      if (v !== box.current.value) { box.current.value = v; force(); }
    };
    subs.add(fn);
    fn(state); // catch updates that happened between render and subscription
    return () => subs.delete(fn);
  }, []);
  return value;
}

// ---------------- persistence ----------------
const persistTimers = {};
function persist(key, value, delay = 250) {
  clearTimeout(persistTimers[key]);
  persistTimers[key] = setTimeout(() => window.nx.store.set(key, value), delay);
}

export async function loadAll() {
  const [info, settings, sessions, folders, commands, commandFolders, keywords, schemes, recent, history] = await Promise.all([
    nx.info(), nx.store.get('settings', {}), nx.store.get('sessions', []), nx.store.get('folders', []),
    nx.store.get('commands', null), nx.store.get('commandFolders', []), nx.store.get('keywords', {}),
    nx.store.get('schemes', {}), nx.store.get('recent', []), nx.store.get('history', []),
  ]);
  let st = deepMerge(defaultSettings(), settings);
  // migration: right-click must open the context menu (older builds defaulted to paste)
  if (!(settings.settingsVersion >= 2)) {
    st = { ...st, rightClickPaste: false, settingsVersion: 2 };
    nx.store.set('settings', st);
  }
  setState({
    info, settings: st,
    sessions: sessions.map(normalizeSession), folders,
    commands: commands || sampleCommands(), commandFolders: commandFolders.length ? commandFolders : ['常用'],
    keywords, schemes, recent, history, ready: true,
  });
  applyTheme();
}

function sampleCommands() {
  return [
    { id: uid('c'), folder: '常用', label: '回车', text: '\\r', type: 'text' },
    { id: uid('c'), folder: '常用', label: 'Ctrl+C', text: '\\x03', type: 'text' },
    { id: uid('c'), folder: '常用', label: 'help', text: 'help\\r', type: 'text' },
  ];
}

export function updateSettings(patch) {
  const settings = { ...state.settings, ...patch };
  setState({ settings });
  persist('settings', settings);
  if ('theme' in patch || 'accent' in patch || 'uiFontSize' in patch) applyTheme();
}

export async function applyTheme() {
  const s = state.settings;
  const dark = await nx.setTheme(s.theme);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', s.accent);
  document.documentElement.style.setProperty('--ui-font-size', s.uiFontSize + 'px');
  setState({ isDark: dark });
}

// ---------------- sessions ----------------
export function saveSessions(sessions) { setState({ sessions }); persist('sessions', sessions); }
export function saveFolders(folders) { setState({ folders }); persist('folders', folders); }
export function upsertSession(s) {
  s = normalizeSession(s);
  if (!s.id) s.id = uid('s');
  const list = state.sessions.slice();
  const i = list.findIndex((x) => x.id === s.id);
  if (i >= 0) list[i] = s; else list.push(s);
  saveSessions(list);
  // live-update panes running this session (non-connection fields like keywords / display)
  const connKey = (x) => JSON.stringify([x.protocol, x.host, x.port, x.username, x.serial, x.pipe, x.local, x.ssh, x.auth, x.term.encoding]);
  for (const [pid, p] of Object.entries(state.panes)) {
    if (p.sessionId !== s.id) continue;
    const changed = connKey(p.session) !== connKey(s);
    updatePane(pid, { session: s, title: s.name });
    if (changed && p.state === 'connected') {
      ask({ type: 'confirm', title: '连接参数已修改', message: `"${s.name}" 正在连接中，是否立即重新连接以应用新的参数？`, okText: '重新连接' })
        .then((ok) => ok && nx.conn.reconnect(pid, s));
    }
  }
  return s;
}
export function deleteSessions(ids) { saveSessions(state.sessions.filter((s) => !ids.includes(s.id))); }
export function allFolders() {
  const set = new Set(state.folders);
  for (const s of state.sessions) if (s.folder) { const parts = s.folder.split('/'); parts.forEach((_, i) => set.add(parts.slice(0, i + 1).join('/'))); }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh'));
}

export function saveCommands(commands, commandFolders = state.commandFolders) {
  setState({ commands, commandFolders }); persist('commands', commands); persist('commandFolders', commandFolders);
}
export function saveKeywords(keywords) { setState({ keywords }); persist('keywords', keywords); }
export function saveSchemes(schemes) { setState({ schemes }); persist('schemes', schemes); }
export function pushHistory(text) {
  const history = [text, ...state.history.filter((h) => h !== text)].slice(0, 200);
  setState({ history }); persist('history', history, 1000);
}
function pushRecent(id) {
  const recent = [id, ...state.recent.filter((r) => r !== id)].slice(0, 12);
  setState({ recent }); persist('recent', recent, 1000);
}

// ---------------- tabs & panes ----------------
// tab = { id, root: node, activePane }
// node = { type:'leaf', pane } | { type:'split', dir:'row'|'col', ratio, a, b }
export function updatePane(paneId, patch) {
  const p = state.panes[paneId];
  if (!p) return;
  setState({ panes: { ...state.panes, [paneId]: { ...p, ...patch } } });
}

function leafIds(node, out = []) {
  if (!node) return out;
  if (node.type === 'leaf') out.push(node.pane); else { leafIds(node.a, out); leafIds(node.b, out); }
  return out;
}
export { leafIds };

function replaceLeaf(node, paneId, repl) {
  if (node.type === 'leaf') return node.pane === paneId ? repl : node;
  return { ...node, a: replaceLeaf(node.a, paneId, repl), b: replaceLeaf(node.b, paneId, repl) };
}
function removeLeaf(node, paneId) {
  if (node.type === 'leaf') return node.pane === paneId ? null : node;
  const a = removeLeaf(node.a, paneId), b = removeLeaf(node.b, paneId);
  if (!a) return b; if (!b) return a;
  return { ...node, a, b };
}

export function activeTab() { return state.tabs.find((t) => t.id === state.activeTab) || null; }
export function activePaneId() { const t = activeTab(); return t ? t.activePane : null; }
export function activePane() { const id = activePaneId(); return id ? { id, ...state.panes[id] } : null; }

export function openSession(sessionIn, opts = {}) {
  const session = normalizeSession(JSON.parse(JSON.stringify(sessionIn)));
  const paneId = uid('p');
  const pane = { sessionId: session.id, session, state: 'connecting', reason: '', logging: false, title: session.name, unread: false };
  const panes = { ...state.panes, [paneId]: pane };
  let tabs = state.tabs, activeTabId = state.activeTab;
  const cur = activeTab();
  if (opts.split && cur) {
    const leaf = { type: 'leaf', pane: paneId };
    const root = replaceLeaf(cur.root, cur.activePane, { type: 'split', dir: opts.split, ratio: 0.5, a: { type: 'leaf', pane: cur.activePane }, b: leaf });
    tabs = tabs.map((t) => (t.id === cur.id ? { ...t, root, activePane: paneId } : t));
  } else {
    const tab = { id: uid('t'), root: { type: 'leaf', pane: paneId }, activePane: paneId };
    const idx = cur ? tabs.indexOf(cur) + 1 : tabs.length;
    tabs = [...tabs.slice(0, idx), tab, ...tabs.slice(idx)];
    activeTabId = tab.id;
  }
  setState({ panes, tabs, activeTab: activeTabId });
  if (session.id && state.sessions.some((s) => s.id === session.id)) pushRecent(session.id);
  // connection is opened by TerminalPane after xterm has measured itself
  return paneId;
}

export function focusPane(paneId) {
  const tab = state.tabs.find((t) => leafIds(t.root).includes(paneId));
  if (!tab) return;
  setState({ tabs: state.tabs.map((t) => (t === tab ? { ...t, activePane: paneId } : t)), activeTab: tab.id });
  updatePane(paneId, { unread: false });
}

export function setSplitRatio(tabId, path, ratio) {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const upd = (node, p) => (p.length === 0 ? { ...node, ratio } : { ...node, [p[0]]: upd(node[p[0]], p.slice(1)) });
  setState({ tabs: state.tabs.map((t) => (t === tab ? { ...t, root: upd(t.root, path) } : t)) });
}

export async function closePane(paneId, { confirm = true } = {}) {
  const p = state.panes[paneId];
  if (confirm && p && p.state === 'connected' && state.settings.confirmClose) {
    const ok = await ask({ type: 'confirm', title: '关闭会话', message: `"${p.title}" 仍处于连接状态，确定断开并关闭？` });
    if (!ok) return false;
  }
  nx.conn.dispose(paneId);
  const panes = { ...state.panes }; delete panes[paneId];
  let tabs = [];
  let activeTabId = state.activeTab;
  for (const t of state.tabs) {
    if (!leafIds(t.root).includes(paneId)) { tabs.push(t); continue; }
    const root = removeLeaf(t.root, paneId);
    if (root) tabs.push({ ...t, root, activePane: t.activePane === paneId ? leafIds(root)[0] : t.activePane });
    else if (activeTabId === t.id) {
      const i = state.tabs.indexOf(t);
      const next = state.tabs[i + 1] || state.tabs[i - 1];
      activeTabId = next ? next.id : null;
    }
  }
  setState({ panes, tabs, activeTab: activeTabId });
  return true;
}

export async function closeTab(tabId) {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const ids = leafIds(tab.root);
  const live = ids.filter((id) => state.panes[id] && state.panes[id].state === 'connected');
  if (live.length && state.settings.confirmClose) {
    const ok = await ask({ type: 'confirm', title: '关闭标签', message: `该标签有 ${live.length} 个活动连接，确定关闭？` });
    if (!ok) return;
  }
  for (const id of ids) await closePane(id, { confirm: false });
}

export function moveTab(from, to) {
  const tabs = state.tabs.slice();
  const [t] = tabs.splice(from, 1);
  tabs.splice(to, 0, t);
  setState({ tabs });
}

// ---------------- modals / toasts ----------------
export function ask(req) {
  return new Promise((resolve) => setState({ modal: { ...req, resolve } }));
}
export function closeModal(result) {
  const m = state.modal;
  setState({ modal: null });
  if (m && m.resolve) m.resolve(result);
}
let toastSeq = 0;
export function toast(msg, level = 'info', ms = 3200) {
  const id = ++toastSeq;
  setState({ toasts: [...state.toasts, { id, msg, level }] });
  setTimeout(() => setState({ toasts: state.toasts.filter((t) => t.id !== id) }), ms);
}

export async function refreshPorts() {
  try { const ports = await nx.serialList(); setState({ ports }); return ports; } catch { return []; }
}

export function useInterval(fn, ms) {
  useEffect(() => { const t = setInterval(fn, ms); return () => clearInterval(t); }, [ms]);
}
export { useState };
