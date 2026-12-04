import { h, Fragment } from 'preact';
import { useEffect, useState, useCallback } from 'preact/hooks';
import { Icon } from './icons';
import { Btn, showMenu } from './ui';
import { useStore, getState, ask, toast } from './state';
import { openDialog } from './actions';

const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' K' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' M' : (n / 1073741824).toFixed(2) + ' G');
const fmtDate = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const perm = (m) => { let s = ''; for (let i = 8; i >= 0; i--) s += (m >> i) & 1 ? 'rwx'[(8 - i) % 3] : '-'; return s; };
const join = (a, b) => (a.endsWith('/') ? a + b : a + '/' + b);
const parent = (p) => { const x = p.replace(/\/+$/, '').split('/').slice(0, -1).join('/'); return x || '/'; };
const err = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function SftpPanel() {
  const paneId = useStore((s) => { const t = s.tabs.find((x) => x.id === s.activeTab); return t ? t.activePane : null; });
  const pane = useStore((s) => (paneId ? s.panes[paneId] : null));
  const ok = pane && pane.session.protocol === 'ssh' && pane.state === 'connected';
  const [cwd, setCwd] = useState({});
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sel, setSel] = useState(null);
  const [filter, setFilter] = useState('');
  const [xfers, setXfers] = useState({});
  const dir = cwd[paneId];

  const load = useCallback(async (d) => {
    if (!ok) return;
    setLoading(true); setError('');
    try {
      const path = d || (await nx.sftp.realpath(paneId, '.'));
      const list = await nx.sftp.list(paneId, path);
      list.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
      setItems(list); setCwd((c) => ({ ...c, [paneId]: path })); setSel(null);
    } catch (e) { setError(err(e)); }
    setLoading(false);
  }, [paneId, ok]);

  useEffect(() => { if (ok) load(dir); else setItems([]); }, [paneId, ok]);
  useEffect(() => nx.sftp.onProgress((p) => {
    setXfers((x) => { const n = { ...x, [p.id]: p }; if (p.finished) setTimeout(() => setXfers((y) => { const z = { ...y }; delete z[p.id]; return z; }), 2500); return n; });
  }), []);

  if (!ok) return <div class="side-panel"><div class="empty-hint big"><Icon name="folderOpen" size={36} /><p>SFTP 文件浏览</p><small>切换到已连接的 SSH 会话后，可在这里浏览、上传、下载与编辑远程文件。</small></div></div>;

  const open = (f) => { if (f.dir || f.link) load(join(dir, f.name)); else editRemote(paneId, join(dir, f.name)); };
  const upload = async (files) => { try { await nx.sftp.upload(paneId, dir, files); load(dir); } catch (e) { toast('上传失败: ' + err(e), 'error'); } };
  const menu = (e, f) => showMenu(e, [
    f && !f.dir && { label: '下载…', icon: 'download', action: () => nx.sftp.download(paneId, join(dir, f.name)).then((l) => l && toast('已下载到 ' + l, 'ok', 5000), (x) => toast(err(x), 'error')) },
    f && !f.dir && { label: '编辑', icon: 'edit', action: () => editRemote(paneId, join(dir, f.name)) },
    f && f.dir && { label: '打开', icon: 'folderOpen', action: () => open(f) },
    f && { label: '在终端中 cd 到此', icon: 'terminal', action: () => nx.conn.input(paneId, `cd '${f.dir ? join(dir, f.name) : dir}'\r`) },
    f && { label: '复制路径', icon: 'copy', action: () => nx.clipboard.write(join(dir, f.name)) },
    f && { label: '重命名…', action: async () => { const n = await ask({ type: 'text', title: '重命名', value: f.name }); if (n && n !== f.name) nx.sftp.rename(paneId, join(dir, f.name), join(dir, n)).then(() => load(dir), (x) => toast(err(x), 'error')); } },
    f && { label: '权限…', action: async () => { const n = await ask({ type: 'text', title: '修改权限 (八进制)', value: (f.mode & 0o777).toString(8) }); if (n) nx.sftp.chmod(paneId, join(dir, f.name), parseInt(n, 8)).then(() => load(dir), (x) => toast(err(x), 'error')); } },
    f && { label: '删除', icon: 'trash', danger: true, action: async () => { if (await ask({ type: 'confirm', title: '删除', danger: true, message: `删除 ${f.dir ? '目录（含全部内容）' : '文件'} ${f.name}？` })) nx.sftp.remove(paneId, join(dir, f.name), f.dir).then(() => load(dir), (x) => toast(err(x), 'error')); } },
    f && '-',
    { label: '上传文件…', icon: 'upload', action: () => upload(null) },
    { label: '新建文件夹…', icon: 'folder', action: async () => { const n = await ask({ type: 'text', title: '新建文件夹' }); if (n) nx.sftp.mkdir(paneId, join(dir, n)).then(() => load(dir), (x) => toast(err(x), 'error')); } },
    { label: '刷新', icon: 'refresh', action: () => load(dir) },
  ]);
  const shown = items.filter((f) => !filter || f.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div class="side-panel sftp"
      onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drop'); }}
      onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
      onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const fs = [...e.dataTransfer.files].map((f) => nx.pathForFile(f)); if (fs.length) upload(fs); }}>
      <div class="sftp-bar">
        <Btn icon="arrowUp" kind="ghost" small title="上级目录" onClick={() => load(parent(dir))} />
        <Btn icon="home" kind="ghost" small title="主目录" onClick={() => load(null)} />
        <input class="input path" value={dir || ''} onKeyDown={(e) => e.key === 'Enter' && load(e.currentTarget.value)} />
        <Btn icon="refresh" kind="ghost" small title="刷新" onClick={() => load(dir)} />
        <Btn icon="upload" kind="ghost" small title="上传" onClick={() => upload(null)} />
      </div>
      <div class="search slim"><Icon name="search" size={13} /><input placeholder="过滤…" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /></div>
      {error && <div class="err-box">{error}</div>}
      <div class="file-list" onContextMenu={(e) => e.target === e.currentTarget && menu(e, null)}>
        {loading && <div class="loading-bar" />}
        {shown.map((f) => (
          <div class={`file-row ${sel === f.name ? 'sel' : ''}`} onClick={() => setSel(f.name)} onDblClick={() => open(f)} onContextMenu={(e) => { setSel(f.name); menu(e, f); }}
            draggable={!f.dir} title={`${f.name}\n${perm(f.mode)}  ${fmtSize(f.size)}  ${fmtDate(f.mtime)}`}>
            <Icon name={f.dir ? 'folder' : 'file'} size={15} class={f.dir ? 'folder-ico' : 'file-ico'} />
            <span class="name">{f.name}{f.link ? ' →' : ''}</span>
            <span class="size">{f.dir ? '' : fmtSize(f.size)}</span>
          </div>
        ))}
        {!loading && !shown.length && <div class="empty-hint">空目录</div>}
      </div>
      {Object.values(xfers).length > 0 && <div class="xfers">
        {Object.values(xfers).map((x) => (
          <div class="xfer"><Icon name={x.dir === 'up' ? 'upload' : 'download'} size={13} /><span class="name">{x.name}</span>
            <div class="bar"><i style={{ width: (x.total ? (x.done / x.total) * 100 : 0) + '%' }} /></div></div>
        ))}
      </div>}
      <div class="side-hint">拖入文件即可上传 · 双击文件可在线编辑</div>
    </div>
  );
}

async function editRemote(paneId, path) {
  try {
    const text = await nx.sftp.readText(paneId, path);
    const res = await openDialog('editor', { title: path, text });
    if (res != null) { await nx.sftp.writeText(paneId, path, res); toast('已保存 ' + path, 'ok'); }
  } catch (e) { toast(err(e), 'error', 5000); }
}
