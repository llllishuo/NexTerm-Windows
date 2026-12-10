import { h, Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Modal, Btn, Field, Toggle, Select, Seg, showMenu } from './ui';
import { Icon, PROTO_ICON } from './icons';
import {
  useStore, getState, setState, updateSettings, saveKeywords, saveSchemes, saveCommands, toast, ask, openSession,
  activePaneId, closeTab, refreshPorts,
} from './state';
import { BUILTIN_SCHEMES, toXtermTheme } from './schemes';
import { closeDialog, applyImport, quickConnect, parseQuick, editSession, importSecureCRTFlow, toggleLog, saveBuffer, runScriptFile, sendFileXY, editCommand, withView } from './actions';
import { sessionSummary, LOG_TOKENS, uid, expandLogTemplate } from '../shared/defaults';
import { views } from './term';

// ================= Settings =================
export function SettingsDialog({ initialTab }) {
  const s = useStore((st) => st.settings);
  const info = useStore((st) => st.info);
  const [tab, setTab] = useState(initialTab || 'appearance');
  const upd = (k) => (v) => updateSettings({ [k]: v });
  const NAV = [['appearance', '外观', 'palette'], ['terminal', '终端', 'terminal'], ['behavior', '行为', 'settings'],
    ['keywords', '关键字高亮', 'highlight'], ['log', '日志', 'file'], ['hosts', '已知主机', 'lock'], ['about', '关于', 'info']];
  return (
    <Modal title="设置" icon="settings" onClose={() => closeDialog()} width={880} class="settings-dlg">
      <div class="editor-grid">
        <nav class="editor-nav">{NAV.map(([k, l, ic]) => <button class={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Icon name={ic} size={15} />{l}</button>)}</nav>
        <div class="editor-body">
          {tab === 'appearance' && <>
            <div class="form-grid">
              <Field label="界面主题"><Seg value={s.theme} onChange={upd('theme')} options={[['dark', '深色', 'moon'], ['light', '浅色', 'sun'], ['system', '跟随系统']]} /></Field>
              <Field label="强调色">
                <div class="color-row">
                  {['#5b8cff', '#7c5cff', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#06b6d4'].map((c) => (
                    <button class={`swatch ${s.accent === c ? 'on' : ''}`} style={{ background: c }} onClick={() => updateSettings({ accent: c })} />
                  ))}
                  <input type="color" value={s.accent} onInput={(e) => updateSettings({ accent: e.currentTarget.value })} />
                </div>
              </Field>
              <Field label="界面字号"><input class="input" type="number" min="11" max="18" value={s.uiFontSize} onInput={(e) => updateSettings({ uiFontSize: +e.currentTarget.value })} /></Field>
            </div>
            <SchemePicker />
          </>}
          {tab === 'terminal' && <div class="form-grid">
            <Field label="终端字体" wide hint="按顺序回退，中文建议附加 Microsoft YaHei Mono / Sarasa Mono SC"><input class="input mono" value={s.fontFamily} onInput={(e) => updateSettings({ fontFamily: e.currentTarget.value })} /></Field>
            <Field label="字号" hint="Ctrl+滚轮 可快速缩放"><input class="input" type="number" min="8" max="40" value={s.fontSize} onInput={(e) => updateSettings({ fontSize: +e.currentTarget.value })} /></Field>
            <Field label="行高"><input class="input" type="number" step="0.05" min="1" max="2" value={s.lineHeight} onInput={(e) => updateSettings({ lineHeight: +e.currentTarget.value })} /></Field>
            <Field label="光标样式"><Seg value={s.cursorStyle} onChange={upd('cursorStyle')} options={[['block', '方块 █'], ['bar', '竖线 │'], ['underline', '下划线 _']]} /></Field>
            <Field label="光标闪烁"><Toggle checked={s.cursorBlink} onChange={upd('cursorBlink')} /></Field>
            <Field label="渲染器" hint="WebGL 性能最佳；显示异常时切换为 DOM（重开标签生效）"><Seg value={s.renderer} onChange={upd('renderer')} options={[['webgl', 'WebGL'], ['dom', 'DOM']]} /></Field>
            <Field label="选词分隔符" wide><input class="input mono" value={s.wordSeparators} onInput={(e) => updateSettings({ wordSeparators: e.currentTarget.value })} /></Field>
          </div>}
          {tab === 'behavior' && <div class="form-grid">
            <Field label="右键行为"><Toggle checked={s.rightClickPaste} onChange={upd('rightClickPaste')} label="右键直接粘贴（关闭=右键弹出菜单，推荐）" /></Field>
            <Field label="选中即复制"><Toggle checked={s.copyOnSelect} onChange={upd('copyOnSelect')} label="（SecureCRT 默认行为）" /></Field>
            <Field label="Ctrl+V 粘贴"><Toggle checked={s.ctrlVPaste} onChange={upd('ctrlVPaste')} label="开启后 Ctrl+V 不再发送到终端" /></Field>
            <Field label="Ctrl+C 复制"><Toggle checked={s.ctrlCCopy} onChange={upd('ctrlCCopy')} label="有选中内容时 Ctrl+C 复制，否则发送中断" /></Field>
            <Field label="多行粘贴确认" hint="行数 ≥ 该值时确认，0 关闭"><input class="input" type="number" min="0" value={s.pasteWarnLines} onInput={(e) => updateSettings({ pasteWarnLines: +e.currentTarget.value })} /></Field>
            <Field label="关闭确认"><Toggle checked={s.confirmClose} onChange={upd('confirmClose')} label="关闭已连接标签前确认" /></Field>
            <Field label="恢复标签"><Toggle checked={s.restoreTabs} onChange={upd('restoreTabs')} label="启动时重新打开上次的会话" /></Field>
            <Field label="按钮栏"><Toggle checked={s.showCommandBar} onChange={upd('showCommandBar')} label="显示底部命令按钮栏" /></Field>
            <Field label="快速发送栏"><Toggle checked={s.showQuickSend} onChange={upd('showQuickSend')} label="显示底部快速发送输入框" /></Field>
            <Field label="响铃"><Toggle checked={s.bellSound} onChange={upd('bellSound')} label="收到 BEL 时播放提示音" /></Field>
          </div>}
          {tab === 'keywords' && <KeywordEditor />}
          {tab === 'log' && <div class="form-grid">
            <Field label="日志目录" wide hint={'默认：' + info.dataDir + '\\logs'}>
              <div class="row">
                <input class="input grow" value={s.logDir} placeholder={info.logDir} onInput={(e) => updateSettings({ logDir: e.currentTarget.value })} />
                <Btn icon="folder" onClick={async () => { const f = await nx.dialog.open({ properties: ['openDirectory'] }); if (f) updateSettings({ logDir: f[0] }); }} />
                <Btn icon="folderOpen" title="打开" onClick={() => nx.shell.open(s.logDir || info.logDir)} />
              </div>
            </Field>
            <Field label="默认文件名模板" wide hint={LOG_TOKENS.map(([t, d]) => `${t} ${d}`).join('  ')}>
              <input class="input mono" value={s.logTemplate} onInput={(e) => updateSettings({ logTemplate: e.currentTarget.value })} />
              <span class="field-hint">示例：{expandLogTemplate(s.logTemplate, { session: 'serial-com5', host: 'COM5' })}</span>
            </Field>
          </div>}
          {tab === 'hosts' && <KnownHosts />}
          {tab === 'about' && <div class="about">
            <div class="about-logo"><Icon name="terminal" size={40} /></div>
            <h2>NexTerm <small>v{info.version}</small></h2>
            <p>现代化串口 / SSH / Telnet 终端，兼容 SecureCRT 的会话、命令与关键字配置。</p>
            <ul class="kv">
              <li><b>数据目录</b><span class="mono link" onClick={() => nx.shell.open(info.dataDir)}>{info.dataDir}</span></li>
              <li><b>脚本目录</b><span class="mono link" onClick={() => nx.shell.open(info.scriptsDir)}>{info.scriptsDir}</span></li>
            </ul>
            <h4 class="sub-title">快捷键</h4>
            <div class="shortcuts">
              {[['Ctrl+Shift+P', '命令面板'], ['Ctrl+Shift+T', '快速连接'], ['Ctrl+Shift+N', '新建会话'], ['Ctrl+Shift+W', '关闭标签'], ['Ctrl+Tab', '下一个标签'], ['Alt+1..9', '切换到第 N 个标签'],
                ['Ctrl+Shift+D', '向右分屏'], ['Ctrl+Shift+E', '向下分屏'], ['Ctrl+Shift+F', '查找'], ['Ctrl+Shift+L', '清屏'], ['Ctrl+Shift+R', '重新连接'], ['Ctrl+Shift+G', '开始/停止日志'],
                ['Ctrl+Shift+C / V', '复制 / 粘贴'], ['Ctrl+B', '侧栏'], ['Ctrl+,', '设置'], ['Ctrl+滚轮', '缩放字体'], ['F11', '全屏']].map(([k, d]) => <div><kbd>{k}</kbd><span>{d}</span></div>)}
            </div>
          </div>}
        </div>
      </div>
    </Modal>
  );
}

function SchemePicker() {
  const s = useStore((st) => st.settings);
  const custom = useStore((st) => st.schemes);
  const all = { ...BUILTIN_SCHEMES, ...custom };
  return <>
    <h4 class="sub-title">终端配色 <small>会话可单独覆盖</small></h4>
    <div class="scheme-grid">
      {Object.entries(all).map(([name, sc]) => {
        const t = toXtermTheme(sc);
        return (
          <button class={`scheme-card ${s.scheme === name ? 'on' : ''}`} onClick={() => updateSettings({ scheme: name })}
            onContextMenu={(e) => custom[name] && showMenu(e, [{ label: '删除此配色', danger: true, icon: 'trash', action: () => { const n = { ...custom }; delete n[name]; saveSchemes(n); } }])}>
            <div class="scheme-prev" style={{ background: t.background, color: t.foreground }}>
              <span style={{ color: t.green }}>user@host</span>:<span style={{ color: t.blue }}>~</span>$ ls<br />
              <span style={{ color: t.red }}>error</span> <span style={{ color: t.yellow }}>warn</span> <span style={{ color: t.cyan }}>info</span>
              <div class="pal">{['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].map((k) => <i style={{ background: t[k] }} />)}</div>
            </div>
            <span class="scheme-name">{name}{custom[name] && <small> · 导入</small>}</span>
          </button>
        );
      })}
    </div>
  </>;
}

function KeywordEditor() {
  const kws = useStore((st) => st.keywords);
  const names = Object.keys(kws);
  const [cur, setCur] = useState(names[0] || '');
  const set = kws[cur];
  const save = (n) => saveKeywords({ ...kws, [cur]: n });
  const setItem = (i, patch) => save({ ...set, items: set.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const refresh = () => { for (const v of views.values()) v.compileKeywords(); };
  useEffect(() => { const t = setTimeout(refresh, 300); return () => clearTimeout(t); }, [kws]);
  return <div class="kw-editor">
    <div class="kw-sets">
      {names.map((n) => <button class={n === cur ? 'on' : ''} onClick={() => setCur(n)} onContextMenu={(e) => showMenu(e, [
        { label: '重命名…', action: async () => { const nn = await ask({ type: 'text', title: '重命名关键字集', value: n }); if (nn && nn !== n) { const o = { ...kws, [nn]: kws[n] }; delete o[n]; saveKeywords(o); setCur(nn); } } },
        { label: '删除', danger: true, action: () => { const o = { ...kws }; delete o[n]; saveKeywords(o); setCur(Object.keys(o)[0] || ''); } },
      ])}><Icon name="highlight" size={13} />{n}<small>{kws[n].items.length}</small></button>)}
      <Btn small icon="plus" onClick={async () => { const n = await ask({ type: 'text', title: '新建关键字集' }); if (n) { saveKeywords({ ...kws, [n]: { matchCase: false, wholeLine: false, items: [] } }); setCur(n); } }}>新建</Btn>
    </div>
    {set ? <div class="kw-body">
      <div class="row gap">
        <Toggle checked={set.matchCase} onChange={(v) => save({ ...set, matchCase: v })} label="区分大小写" />
        <Toggle checked={set.wholeLine} onChange={(v) => save({ ...set, wholeLine: v })} label="整行着色" />
        <span class="grow" />
        <span class="muted">在会话设置 → 终端 中选择要使用的关键字集</span>
      </div>
      <div class="kw-list">
        {set.items.map((it, i) => (
          <div class="kw-row">
            <Toggle checked={it.enabled !== false} onChange={(v) => setItem(i, { enabled: v })} />
            <input type="color" value={it.color} onInput={(e) => setItem(i, { color: e.currentTarget.value })} />
            <input class="input mono grow" value={it.text} onInput={(e) => setItem(i, { text: e.currentTarget.value })} style={{ color: it.color }} />
            <button class={`opt ${it.regex ? 'on' : ''}`} title="正则表达式" onClick={() => setItem(i, { regex: !it.regex })}>.*</button>
            <button class={`opt ${it.bg ? 'on' : ''}`} title="背景色高亮" onClick={() => setItem(i, { bg: !it.bg })}>BG</button>
            <Btn icon="trash" kind="ghost" small onClick={() => save({ ...set, items: set.items.filter((_, j) => j !== i) })} />
          </div>
        ))}
      </div>
      <div class="row gap">
        <Btn small icon="plus" onClick={() => save({ ...set, items: [...set.items, { text: '', color: '#ff5555', regex: false, enabled: true }] })}>添加关键字</Btn>
        <Btn small onClick={() => save({ ...set, items: [...set.items,
          { text: '\\b(error|fail(ed)?|fault|timeout)\\b', color: '#ff5c5c', regex: true, enabled: true },
          { text: '\\b(warn(ing)?)\\b', color: '#f5b83d', regex: true, enabled: true },
          { text: '\\b(ok|success|pass(ed)?|done)\\b', color: '#4ade80', regex: true, enabled: true }] })}>添加常用规则</Btn>
      </div>
    </div> : <div class="empty-hint">暂无关键字集。可新建，或从 SecureCRT 导入。</div>}
  </div>;
}

function KnownHosts() {
  const [list, setList] = useState({});
  const load = () => nx.knownHosts.list().then(setList);
  useEffect(() => { load(); }, []);
  return <div class="hosts">
    {Object.entries(list).map(([h, fp]) => (
      <div class="host-row"><Icon name="lock" size={14} /><b class="mono">{h}</b><span class="mono muted">{fp}</span><span class="grow" />
        <Btn small kind="ghost" icon="trash" onClick={async () => { await nx.knownHosts.remove(h); load(); }} /></div>
    ))}
    {!Object.keys(list).length && <div class="empty-hint">尚无已信任的主机密钥</div>}
  </div>;
}

// ================= Command editor =================
export function CommandDialog({ command }) {
  const commands = useStore((s) => s.commands);
  const folders = useStore((s) => s.commandFolders);
  const [c, setC] = useState({ ...command });
  const allF = [...new Set([...folders, ...commands.map((x) => x.folder)])];
  const save = () => {
    if (!c.text) return toast('内容不能为空', 'warn');
    const item = { ...c, id: c.id || uid('c'), label: c.label || c.text.slice(0, 30), folder: c.folder || '常用' };
    const list = commands.some((x) => x.id === item.id) ? commands.map((x) => (x.id === item.id ? item : x)) : [...commands, item];
    saveCommands(list, [...new Set([...folders, item.folder])]);
    closeDialog(item);
  };
  return (
    <Modal title={c.id ? '编辑命令' : '新建命令'} icon="command" onClose={() => closeDialog()} width={620}
      footer={<>{c.id && <Btn kind="danger" icon="trash" onClick={() => { saveCommands(commands.filter((x) => x.id !== c.id), folders); closeDialog(); }}>删除</Btn>}<span class="grow" /><Btn onClick={() => closeDialog()}>取消</Btn><Btn kind="primary" onClick={save}>保存</Btn></>}>
      <div class="form-grid">
        <Field label="显示名称"><input class="input" value={c.label || ''} onInput={(e) => setC({ ...c, label: e.currentTarget.value })} placeholder="例如：读取版本" /></Field>
        <Field label="分组"><input class="input" list="cmd-folders" value={c.folder || ''} onInput={(e) => setC({ ...c, folder: e.currentTarget.value })} /><datalist id="cmd-folders">{allF.map((f) => <option value={f} />)}</datalist></Field>
        <Field label="类型" wide><Seg value={c.type} onChange={(v) => setC({ ...c, type: v })} options={[['text', '文本（支持转义）'], ['hex', '十六进制'], ['script', '脚本 (JS)']]} /></Field>
        <Field label="内容" wide hint={c.type === 'text' ? '转义：\\r 回车  \\n 换行  \\t  \\e(ESC)  \\xHH  \\p 暂停1秒  \\p{500} 暂停500ms' : c.type === 'hex' ? '例如 AA 55 01 02 0D 0A' : 'await crt.Screen.WaitForString("ok", 3); crt.Screen.Send("next\\r");'}>
          <textarea class="input mono" rows={c.type === 'script' ? 10 : 4} value={c.text || ''} onInput={(e) => setC({ ...c, text: e.currentTarget.value })} />
        </Field>
        <Field label="按钮颜色">
          <div class="color-row">{['', '#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'].map((x) => <button class={`swatch ${c.color === x ? 'on' : ''}`} style={{ background: x || 'transparent' }} onClick={() => setC({ ...c, color: x })} />)}</div>
        </Field>
      </div>
    </Modal>
  );
}

// ================= Import =================
export function ImportDialog({ result: r }) {
  const [opt, setOpt] = useState({ sessions: true, commands: true, keywords: true, schemes: true, skipDup: true, folderPrefix: '' });
  const by = useMemo(() => { const m = {}; for (const s of r.sessions) m[s.protocol] = (m[s.protocol] || 0) + 1; return m; }, [r]);
  return (
    <Modal title="导入 SecureCRT 配置" icon="import" onClose={() => closeDialog()} width={680}
      footer={<><span class="muted mono small">{r.configDir}</span><span class="grow" /><Btn onClick={() => closeDialog()}>取消</Btn><Btn kind="primary" icon="import" onClick={() => { applyImport(r, opt); closeDialog(true); }}>导入</Btn></>}>
      <div class="import-grid">
        <label class="imp-card"><input type="checkbox" checked={opt.sessions} onChange={(e) => setOpt({ ...opt, sessions: e.currentTarget.checked })} />
          <Icon name="server" size={22} /><b>{r.sessions.length}</b><span>会话</span>
          <small>{Object.entries(by).map(([k, v]) => `${k} ${v}`).join(' · ')}</small></label>
        <label class="imp-card"><input type="checkbox" checked={opt.commands} onChange={(e) => setOpt({ ...opt, commands: e.currentTarget.checked })} />
          <Icon name="command" size={22} /><b>{r.commands.length}</b><span>命令</span><small>{(r.commandFolders || []).length} 个分组</small></label>
        <label class="imp-card"><input type="checkbox" checked={opt.keywords} onChange={(e) => setOpt({ ...opt, keywords: e.currentTarget.checked })} />
          <Icon name="highlight" size={22} /><b>{Object.keys(r.keywords).length}</b><span>关键字集</span><small>{Object.keys(r.keywords).join('、').slice(0, 40)}</small></label>
        <label class="imp-card"><input type="checkbox" checked={opt.schemes} onChange={(e) => setOpt({ ...opt, schemes: e.currentTarget.checked })} />
          <Icon name="palette" size={22} /><b>{Object.keys(r.schemes).length}</b><span>配色方案</span><small>Solarized 等</small></label>
      </div>
      <div class="form-grid" style={{ marginTop: 14 }}>
        <Field label="放入文件夹" hint="留空则保持原目录结构"><input class="input" value={opt.folderPrefix} onInput={(e) => setOpt({ ...opt, folderPrefix: e.currentTarget.value })} placeholder="例如 SecureCRT" /></Field>
        <Field label="重名会话"><Toggle checked={opt.skipDup} onChange={(v) => setOpt({ ...opt, skipDup: v })} label="跳过（关闭则覆盖）" /></Field>
      </div>
      <div class="imp-preview">
        {r.sessions.slice(0, 200).map((s) => <div class="imp-row"><Icon name={PROTO_ICON[s.protocol]} size={13} /><span>{s.name}</span><span class="muted mono">{sessionSummary(s)}</span>{s.keywordSet && <span class="badge">{s.keywordSet}</span>}</div>)}
      </div>
      {r.warnings.length > 0 && <div class="warn-box">{r.warnings.map((w) => <div>• {w}</div>)}</div>}
    </Modal>
  );
}

// ================= Text editor (SFTP) =================
export function EditorDialog({ title, text }) {
  const [t, setT] = useState(text);
  return (
    <Modal title={title} icon="edit" onClose={() => closeDialog(null)} width={900}
      footer={<><span class="muted small">{t.split('\n').length} 行</span><span class="grow" /><Btn onClick={() => closeDialog(null)}>取消</Btn><Btn kind="primary" onClick={() => closeDialog(t)}>保存到远程</Btn></>}>
      <textarea class="input mono code-edit" spellcheck={false} value={t} onInput={(e) => setT(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 's' && e.ctrlKey) { e.preventDefault(); closeDialog(t); } if (e.key === 'Tab') { e.preventDefault(); const el = e.currentTarget; const p = el.selectionStart; setT(t.slice(0, p) + '\t' + t.slice(el.selectionEnd)); setTimeout(() => { el.selectionStart = el.selectionEnd = p + 1; }); } }} />
    </Modal>
  );
}

// ================= Main-process prompt (password / host key) =================
export function MainPrompt({ id, req, onDone }) {
  const [val, setVal] = useState(req.value || '');
  const [save, setSave] = useState(false);
  const ref = useRef();
  useEffect(() => { setTimeout(() => ref.current && ref.current.focus(), 30); }, []);
  const reply = (r) => { nx.replyPrompt(id, r); onDone(); };
  if (req.type === 'hostkey') {
    return (
      <Modal title={req.title} icon="lock" onClose={() => reply(null)} width={560}
        footer={<><Btn onClick={() => reply(null)}>拒绝</Btn><Btn onClick={() => reply({ accept: true, save: false })}>仅本次接受</Btn><Btn kind="primary" onClick={() => reply({ accept: true, save: true })}>接受并保存</Btn></>}>
        <p class="ask-msg">{req.previous ? '服务器的主机密钥与之前保存的不一致，可能存在中间人攻击！' : '首次连接该主机，请核对服务器指纹：'}</p>
        <ul class="kv">
          <li><b>主机</b><span class="mono">{req.host}</span></li>
          <li><b>指纹</b><span class="mono">{req.fingerprint}</span></li>
          {req.previous && <li><b>原指纹</b><span class="mono danger">{req.previous}</span></li>}
        </ul>
      </Modal>
    );
  }
  if (req.type === 'message') {
    return <Modal title={req.title} icon="info" onClose={() => reply(true)} width={460} footer={<Btn kind="primary" onClick={() => reply(true)}>确定</Btn>}><p class="ask-msg">{req.message}</p></Modal>;
  }
  return (
    <Modal title={req.title} icon={req.type === 'password' ? 'key' : 'edit'} onClose={() => reply(null)} width={440}
      footer={<><Btn onClick={() => reply(null)}>取消</Btn><Btn kind="primary" onClick={() => reply({ value: val, save })}>确定</Btn></>}>
      <form onSubmit={(e) => { e.preventDefault(); reply({ value: val, save }); }}>
        <p class="ask-msg">{req.message}</p>
        <input ref={ref} class="input" type={req.type === 'password' || req.secret ? 'password' : 'text'} value={val} onInput={(e) => setVal(e.currentTarget.value)} />
        {req.allowSave && <div style={{ marginTop: 10 }}><Toggle checked={save} onChange={setSave} label="保存（Windows DPAPI 加密）" /></div>}
      </form>
    </Modal>
  );
}

// ================= Command palette =================
export function Palette({ mode }) {
  const sessions = useStore((s) => s.sessions);
  const ports = useStore((s) => s.ports);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); refreshPorts(); }, []);
  const close = () => { setState({ palette: false }); setTimeout(() => withView((v) => v.focus()), 0); };
  const pid = activePaneId();

  const items = useMemo(() => {
    const out = [];
    const ql = q.toLowerCase().trim();
    const quick = parseQuick(q);
    if (quick) {
      out.push({ icon: PROTO_ICON[quick.protocol], label: `快速连接：${sessionSummary(quick)}`, hint: 'Enter', run: () => quickConnect(q) });
      out.push({ icon: 'star', label: `连接并保存为会话：${sessionSummary(quick)}`, run: () => quickConnect(q, true) });
    }
    const ses = sessions.filter((s) => !ql || [s.name, s.folder, sessionSummary(s)].join(' ').toLowerCase().includes(ql))
      .slice(0, 30).map((s) => ({ icon: PROTO_ICON[s.protocol], label: s.name, sub: (s.folder ? s.folder + ' · ' : '') + sessionSummary(s), run: () => openSession(s), group: '会话' }));
    const portItems = ports.filter((p) => !ql || p.path.toLowerCase().includes(ql) || (p.name || '').toLowerCase().includes(ql))
      .map((p) => ({ icon: 'usb', label: `打开 ${p.path} @115200`, sub: p.name, run: () => quickConnect(p.path + ' 115200'), group: '串口' }));
    const cmds = mode === 'connect' ? [] : [
      ['plus', '新建会话…', () => editSession(null), 'Ctrl+Shift+N'],
      ['import', '从 SecureCRT 导入…', importSecureCRTFlow],
      ['radar', '扫描局域网 SSH…', () => import('./actions').then((m) => m.openLanScan(22))],
      ['bluetooth', '新建蓝牙会话…', () => editSession({ protocol: 'bluetooth' })],
      ['activity', '从 VOFA+ 导入…', () => import('./actions').then((m) => m.importVofaFlow())],
      ['activity', '演示信号源（测试绘图）', () => quickConnect('demo')],
      ['settings', '打开设置', () => import('./actions').then((m) => m.openDialog('settings')), 'Ctrl+,'],
      ['highlight', '编辑关键字高亮…', () => import('./actions').then((m) => m.openDialog('settings', { initialTab: 'keywords' }))],
      ['command', '新建命令按钮…', () => editCommand(null)],
      pid && ['activity', '绘图 / 波形（FireWater / JustFloat / 键值提取）', () => import('./plot/config').then((m) => m.togglePlot(pid)), 'Ctrl+Shift+J'],
      pid && ['record', '开始/停止日志', () => toggleLog(), 'Ctrl+Shift+G'],
      pid && ['download', '保存回滚缓冲区…', () => saveBuffer()],
      pid && ['script', '运行脚本…', () => runScriptFile()],
      pid && ['upload', 'XMODEM-1K 发送文件…', () => sendFileXY('xmodem1k')],
      pid && ['upload', 'YMODEM 发送文件…', () => sendFileXY('ymodem')],
      pid && ['refresh', '重新连接', () => nx.conn.reconnect(pid, getState().panes[pid].session), 'Ctrl+Shift+R'],
      pid && ['power', '断开连接', () => nx.conn.disconnect(pid)],
      pid && ['eraser', '清屏', () => withView((v) => v.clearScreen()), 'Ctrl+Shift+L'],
      ['moon', '切换深色/浅色主题', () => updateSettings({ theme: getState().settings.theme === 'dark' ? 'light' : 'dark' })],
      ['sidebar', '显示/隐藏侧栏', () => updateSettings({ sidebarVisible: !getState().settings.sidebarVisible }), 'Ctrl+B'],
      ['list', '显示/隐藏按钮栏', () => updateSettings({ showCommandBar: !getState().settings.showCommandBar })],
      ['send', '显示/隐藏快速发送栏', () => updateSettings({ showQuickSend: !getState().settings.showQuickSend })],
      ['folderOpen', '打开日志目录', () => nx.shell.open(getState().settings.logDir || getState().info.logDir)],
      ['folderOpen', '打开数据目录', () => nx.shell.open(getState().info.dataDir)],
    ].filter(Boolean).filter(([, l]) => !ql || l.toLowerCase().includes(ql)).map(([icon, label, run, hint]) => ({ icon, label, run, hint, group: '操作' }));
    return [...out, ...ses, ...portItems, ...cmds];
  }, [q, sessions, ports, mode]);

  useEffect(() => setIdx(0), [q]);
  const run = (it) => { close(); setTimeout(() => it.run(), 0); };
  let lastGroup = null;
  return (
    <div class="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette">
        <div class="pal-input">
          <Icon name={mode === 'connect' ? 'zap' : 'command'} size={16} />
          <input ref={ref} value={q} onInput={(e) => setQ(e.currentTarget.value)}
            placeholder={mode === 'connect' ? '搜索会话，或输入 ssh root@10.0.0.1 / COM3 115200 / telnet host 23 / cmd' : '输入命令或会话名…'}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); items[idx] && run(items[idx]); }
              else if (e.key === 'Escape') close();
            }} />
        </div>
        <div class="pal-list">
          {items.map((it, i) => {
            const head = it.group && it.group !== lastGroup ? <div class="pal-group">{(lastGroup = it.group)}</div> : null;
            return <>{head}<div class={`pal-item ${i === idx ? 'on' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => run(it)} ref={(el) => i === idx && el && el.scrollIntoView({ block: 'nearest' })}>
              <Icon name={it.icon} size={15} /><span class="pl">{it.label}</span>{it.sub && <span class="ps mono">{it.sub}</span>}<span class="grow" />{it.hint && <kbd>{it.hint}</kbd>}
            </div></>;
          })}
          {!items.length && <div class="empty-hint">无匹配项</div>}
        </div>
      </div>
    </div>
  );
}
