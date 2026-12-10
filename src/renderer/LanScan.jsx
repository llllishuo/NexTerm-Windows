import { h, Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Modal, Btn, Field, Select, Toggle, showMenu } from './ui';
import { Icon } from './icons';
import { useStore, getState, toast, openSession, upsertSession } from './state';
import { closeDialog, quickConnect } from './actions';
import { normalizeSession } from '../shared/defaults';

// LAN discovery dialog: pick interfaces / ranges, probe TCP, list hosts that answer, and turn a
// hit into an SSH session in one click.
export function LanScanDialog({ presetPort = 22 }) {
  const [subnets, setSubnets] = useState([]);
  const [picked, setPicked] = useState({});
  const [range, setRange] = useState('');
  const [port, setPort] = useState(presetPort);
  const [timeout, setTimeoutMs] = useState(400);
  const [concurrency, setConcurrency] = useState(128);
  const [banner, setBanner] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState([]);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState('');
  const [onlySsh, setOnlySsh] = useState(false);
  const [filter, setFilter] = useState('');
  const runRef = useRef(false);

  useEffect(() => {
    nx.lan.subnets().then((s) => {
      setSubnets(s);
      const init = {};
      for (const x of s) if (!x.big) init[x.cidr] = true; // pre-tick manageable subnets
      setPicked(init);
    }).catch((e) => setErr(String(e.message || e)));
    const offR = nx.lan.onResult((r) => setResults((l) => (l.some((x) => x.ip === r.ip && x.port === r.port) ? l : [...l, r])));
    const offP = nx.lan.onProgress((p) => setProgress(p));
    return () => { offR(); offP(); };
  }, []);

  const targets = () => {
    const cidrs = Object.entries(picked).filter(([, v]) => v).map(([k]) => k);
    const hosts = range.trim() ? require_hosts(range) : [];
    return { cidrs, hosts };
  };

  // small helper kept local so the dialog has no extra deps
  function require_hosts(spec) {
    const out = [];
    const s = String(spec || '').trim();
    let m = /^(\d+\.\d+\.\d+\.)(\d+)\s*-\s*(\d+)$/.exec(s);
    if (m) { const a = +m[2], b = +m[3]; for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(m[1] + i); return out; }
    m = /^(\d+\.\d+\.\d+\.\d+)\s*-\s*(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (m) {
      const toInt = (ip) => ip.split('.').reduce((a, o) => ((a << 8) >>> 0) + (+o), 0) >>> 0;
      const toIp = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
      for (let n = toInt(m[1]); n <= toInt(m[2]) && out.length < 4096; n++) out.push(toIp(n >>> 0));
      return out;
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return [s];
    return out;
  }

  const start = async () => {
    const t = targets();
    if (!t.cidrs.length && !t.hosts.length) return toast('请选择要扫描的网段，或填写一个 IP 范围', 'warn');
    setErr(''); setResults([]); setProgress({ done: 0, total: 0, found: 0 }); setDone(null); setRunning(true); runRef.current = true;
    try {
      const r = await nx.lan.scan({
        subnets: t.cidrs, hosts: t.hosts, port: Number(port) || 22,
        timeout: Number(timeout) || 400, concurrency: Number(concurrency) || 128, readBanner: banner,
      });
      setDone({ total: r.total, elapsed: r.elapsed, cancelled: r.cancelled });
    } catch (e) {
      setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': /, ''));
    }
    setRunning(false); runRef.current = false;
  };

  const stop = async () => { await nx.lan.stop(); setRunning(false); };

  const connectSsh = (r, save) => {
    const s = normalizeSession({
      name: save ? `${r.banner.replace(/^SSH-\d+\.\d+-/, '').split(/[\s_]/)[0] || r.ip} ${r.ip}` : r.ip,
      protocol: 'ssh', host: r.ip, port: r.port, username: '',
    });
    if (save) openSession(upsertSession(s)); else openSession(s);
    closeDialog(true);
  };

  const shown = results
    .filter((r) => !onlySsh || r.ssh)
    .filter((r) => !filter || (r.ip + ' ' + r.banner).toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (b.ssh - a.ssh) || (a.ip.localeCompare(b.ip, undefined, { numeric: true })));

  const pct = progress && progress.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <Modal title="扫描局域网" icon="radar" onClose={() => { if (running) nx.lan.stop(); closeDialog(null); }} width={860}
      footer={<>
        <span class="muted small">{done ? `扫描 ${done.total} 个地址，用时 ${(done.elapsed / 1000).toFixed(1)} 秒${done.cancelled ? '（已取消）' : ''}` : (running ? `已扫描 ${progress ? progress.done : 0} 个…` : '')}</span>
        <span class="grow" />
        {running ? <Btn kind="danger" icon="stop" onClick={stop}>停止</Btn> : <Btn kind="primary" icon="radar" onClick={start}>开始扫描</Btn>}
        <Btn onClick={() => closeDialog(null)}>关闭</Btn>
      </>}>
      <div class="form-grid">
        <Field label="本机网段" wide hint="已自动排除 169.254 链路本地地址；/23 及更大的网段默认不勾选，避免扫描过慢">
          <div class="lan-subnets">
            {subnets.map((s) => (
              <label class={`lan-subnet ${picked[s.cidr] ? 'on' : ''}`}>
                <input type="checkbox" checked={!!picked[s.cidr]} onChange={(e) => setPicked({ ...picked, [s.cidr]: e.currentTarget.checked })} />
                <b class="mono">{s.cidr}</b>
                <span>{s.iface}</span>
                <small>{s.hosts} 个地址{s.big ? ' · 较大' : ''}</small>
              </label>
            ))}
            {!subnets.length && <span class="muted">未检测到可扫描的 IPv4 网段</span>}
          </div>
        </Field>
        <Field label="自定义范围" hint="例如 192.168.1.1-192.168.1.60，或单个 IP">
          <input class="input mono" value={range} onInput={(e) => setRange(e.currentTarget.value)} placeholder="可选" />
        </Field>
        <Field label="端口"><input class="input" type="number" min="1" max="65535" value={port} onInput={(e) => setPort(+e.currentTarget.value)} /></Field>
        <Field label="超时 (ms)" hint="局域网建议 200-500"><input class="input" type="number" min="100" max="5000" value={timeout} onInput={(e) => setTimeoutMs(+e.currentTarget.value)} /></Field>
        <Field label="并发数"><input class="input" type="number" min="1" max="512" value={concurrency} onInput={(e) => setConcurrency(+e.currentTarget.value)} /></Field>
        <Field label="读取服务横幅" hint="用 SSH-2.0 横幅确认是 SSH，而不是只看端口开"><Toggle checked={banner} onChange={setBanner} label="识别服务类型与版本" /></Field>
      </div>

      {err && <div class="err-box" style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{err}</div>}
      {(running || progress) && <div class="lan-progress">
        <div class="bar"><i style={{ width: pct + '%' }} /></div>
        <span class="mono">{progress ? `${progress.done}/${progress.total}` : ''}</span>
        <span class="muted">已发现 {results.length} 台</span>
      </div>}

      <div class="lan-results">
        <div class="lan-toolbar">
          <Icon name="server" size={14} />
          <b>结果 {shown.length}</b>
          <span class="grow" />
          <Toggle checked={onlySsh} onChange={setOnlySsh} label="只看 SSH" />
          <input class="input" style={{ width: 160, height: 26 }} placeholder="过滤…" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
        </div>
        <div class="lan-list">
          {shown.map((r) => (
            <div class="lan-row" key={r.ip + ':' + r.port}
              onContextMenu={(e) => showMenu(e, [
                { label: '复制 IP', icon: 'copy', action: () => nx.clipboard.write(r.ip) },
                { label: '复制横幅', icon: 'copy', disabled: !r.banner, action: () => nx.clipboard.write(r.banner) },
                '-',
                { label: 'Telnet 连接', disabled: !r.ok, action: () => { closeDialog(); quickConnect(`telnet ${r.ip} ${r.port}`); } },
              ])}>
              <span class={`lan-badge ${r.ssh ? 'ssh' : 'other'}`}>{r.ssh ? 'SSH' : 'TCP'}</span>
              <b class="mono">{r.ip}<small>:{r.port}</small></b>
              <span class="lan-banner mono">{r.banner || r.service}</span>
              <span class="muted mono small">{r.rtt} ms</span>
              <Btn small kind="ghost" icon="copy" title="复制" onClick={() => nx.clipboard.write(r.ip)} />
              <Btn small kind="primary" onClick={() => connectSsh(r, false)}>连接</Btn>
              <Btn small onClick={() => connectSsh(r, true)}>存为会话</Btn>
            </div>
          ))}
          {!shown.length && <div class="empty-hint small">{running ? '扫描中…' : (done ? '没有发现开放的主机（检查网段、端口、防火墙）' : '选择网段后点「开始扫描」')}</div>}
        </div>
      </div>
      <p class="muted small">
        扫描只做 TCP 连接 + 读取横幅，不发送任何协议数据；对目标设备是只读操作。
        SSH 主机识别依靠 <code>SSH-2.0-…</code> 横幅，端口开放但无横幅的主机会标为 TCP。
      </p>
    </Modal>
  );
}
