import { h, Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Modal, Btn, Field, Toggle, Select, Seg } from './ui';
import { Icon, PROTO_ICON } from './icons';
import { BAUD_RATES, ENCODINGS, LOG_TOKENS, PROTOCOLS, normalizeSession, sessionSummary } from '../shared/defaults';
import { getState, useStore, refreshPorts, allFolders, upsertSession, ask } from './state';
import { BUILTIN_SCHEMES } from './schemes';
import { PROTOCOLS as PLOT_PROTOCOLS } from './plot/engine';

const set = (obj, path, val) => {
  const out = JSON.parse(JSON.stringify(obj));
  const ks = path.split('.');
  let o = out;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks[ks.length - 1]] = val;
  return out;
};
const get = (obj, path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);

export function SessionEditor({ session: initial, onClose, onConnect, isNew }) {
  const [s, setS] = useState(() => normalizeSession(initial));
  const [tab, setTab] = useState('general');
  const [pw, setPw] = useState('');
  const [hasPw, setHasPw] = useState(false);
  const ports = useStore((st) => st.ports);
  const keywords = useStore((st) => st.keywords);
  const schemes = useStore((st) => st.schemes);
  useEffect(() => { refreshPorts(); if (s.id) nx.secrets.has('pw:' + s.id).then(setHasPw); }, []);

  const bind = (path, conv = (v) => v) => ({
    value: get(s, path) ?? '',
    onInput: (e) => setS(set(s, path, conv(e.currentTarget.value))),
  });
  const upd = (path) => (v) => setS(set(s, path, v));

  const save = async (connect) => {
    if (!s.name.trim()) s.name = sessionSummary(s) || '新会话';
    const saved = upsertSession(s);
    if (s.auth.savePassword && pw) await nx.secrets.set('pw:' + saved.id, pw);
    if (!s.auth.savePassword) await nx.secrets.set('pw:' + saved.id, '');
    onClose(saved);
    if (connect) onConnect && onConnect(saved);
  };

  const proto = s.protocol;
  const NAV = [
    ['general', '常规', 'info'],
    ['conn', '连接', PROTO_ICON[proto]],
    ['term', '终端', 'terminal'],
    ['send', '发送', 'send'],
    ['log', '日志', 'file'],
    ['plot', '绘图', 'activity'],
    ['auto', '自动化', 'zap'],
    proto === 'ssh' && ['fwd', '端口转发', 'link'],
  ].filter(Boolean);

  const schemeNames = ['', ...Object.keys(BUILTIN_SCHEMES), ...Object.keys(schemes)];

  return (
    <Modal title={isNew ? '新建会话' : `编辑会话 · ${initial.name}`} icon="edit" onClose={() => onClose(null)} width={820} class="session-editor"
      footer={<>
        <span class="foot-summary"><Icon name={PROTO_ICON[proto]} size={14} /> {sessionSummary(s)}</span>
        <span class="grow" />
        <Btn onClick={() => onClose(null)}>取消</Btn>
        <Btn onClick={() => save(false)}>保存</Btn>
        <Btn kind="primary" icon="zap" onClick={() => save(true)}>保存并连接</Btn>
      </>}>
      <div class="editor-grid">
        <nav class="editor-nav">
          {NAV.map(([k, l, ic]) => (
            <button class={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Icon name={ic} size={15} />{l}</button>
          ))}
        </nav>
        <div class="editor-body">
          {tab === 'general' && <>
            <div class="proto-cards">
              {Object.entries(PROTOCOLS).map(([k, p]) => (
                <button class={`proto-card ${proto === k ? 'on' : ''}`} onClick={() => {
                  let n = set(s, 'protocol', k);
                  if (k === 'ssh' && (!s.port || s.port === 23)) n.port = 22;
                  if ((k === 'telnet') && (!s.port || s.port === 22)) n.port = 23;
                  setS(n);
                }}>
                  <Icon name={PROTO_ICON[k]} size={20} /><span>{p.label}</span>
                </button>
              ))}
            </div>
            <div class="form-grid">
              <Field label="会话名称"><input class="input" {...bind('name')} placeholder={sessionSummary(s) || '例如：主控板 COM5'} /></Field>
              <Field label="文件夹" hint="用 / 分隔多级，例如 产线/工位1">
                <input class="input" list="folder-list" {...bind('folder')} placeholder="（根目录）" />
                <datalist id="folder-list">{allFolders().map((f) => <option value={f} />)}</datalist>
              </Field>
              <Field label="标签颜色">
                <div class="color-row">
                  {['', '#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'].map((c) => (
                    <button class={`swatch ${s.color === c ? 'on' : ''}`} style={{ background: c || 'transparent' }} onClick={() => setS(set(s, 'color', c))} title={c || '无'} />
                  ))}
                </div>
              </Field>
              <Field label="收藏"><Toggle checked={s.favorite} onChange={upd('favorite')} label="在侧栏顶部显示" /></Field>
              <Field label="备注" wide><textarea class="input" rows={3} {...bind('notes')} /></Field>
            </div>
          </>}

          {tab === 'conn' && <ConnTab s={s} setS={setS} bind={bind} upd={upd} ports={ports} pw={pw} setPw={setPw} hasPw={hasPw} />}

          {tab === 'term' && <div class="form-grid">
            <Field label="字符编码"><Select value={s.term.encoding} onChange={upd('term.encoding')} options={ENCODINGS} /></Field>
            <Field label="配色方案"><Select value={s.term.scheme} onChange={upd('term.scheme')} options={schemeNames.map((n) => [n, n || '（跟随全局）'])} /></Field>
            <Field label="字体" hint="留空使用全局字体"><input class="input" {...bind('term.fontFamily')} placeholder="全局" /></Field>
            <Field label="字号"><input class="input" type="number" min="0" max="40" {...bind('term.fontSize', Number)} placeholder="0=全局" /></Field>
            <Field label="回滚行数"><input class="input" type="number" {...bind('term.scrollback', Number)} /></Field>
            <Field label="终端类型 (TERM)"><input class="input" {...bind('term.termType')} /></Field>
            <Field label="回车键发送"><Seg value={s.term.enter} onChange={upd('term.enter')} options={[['CR', 'CR \\r'], ['LF', 'LF \\n'], ['CRLF', 'CRLF']]} /></Field>
            <Field label="退格键发送"><Seg value={s.term.backspace} onChange={upd('term.backspace')} options={[['DEL', 'DEL 0x7F'], ['BS', 'BS 0x08']]} /></Field>
            <Field label="本地回显"><Toggle checked={s.term.localEcho} onChange={upd('term.localEcho')} label="在本地显示输入字符" /></Field>
            <Field label="换行模式 (LF→CRLF)" hint="设备只发 \n 导致文字呈阶梯状时开启"><Seg value={s.term.newline || 'auto'} onChange={upd('term.newline')} options={[['auto', '自动'], ['on', '开'], ['off', '关']]} /></Field>
            <Field label="关键字高亮">
              <Select value={s.keywordSet} onChange={upd('keywordSet')} options={[['', '（无）'], ...Object.keys(keywords).map((k) => [k, k])]} />
            </Field>
            <Field label="行首时间戳"><Toggle checked={s.display.timestamp} onChange={upd('display.timestamp')} label="在终端每行前显示接收时间" /></Field>
            <Field label="HEX 显示"><Toggle checked={s.display.hex} onChange={upd('display.hex')} label="以十六进制显示收发数据" /></Field>
          </div>}

          {tab === 'send' && <div class="form-grid">
            <Field label="行发送延迟 (ms)" hint="粘贴 / 命令栏发送时，每行之后等待"><input class="input" type="number" min="0" {...bind('send.lineDelay', Number)} /></Field>
            <Field label="字符发送延迟 (ms)" hint="每个字符之间等待（慢速设备）"><input class="input" type="number" min="0" {...bind('send.charDelay', Number)} /></Field>
            <Field label="连接后发送回车" wide><Toggle checked={s.send.initialCR} onChange={upd('send.initialCR')} label="连接成功后自动发送一个回车（唤醒串口提示符）" /></Field>
          </div>}

          {tab === 'log' && <div class="form-grid">
            <Field label="自动记录" wide><Toggle checked={s.log.auto} onChange={upd('log.auto')} label="连接时自动开始记录日志" /></Field>
            <Field label="日志文件" wide hint={'留空使用全局模板。可用变量：' + LOG_TOKENS.map(([t, d]) => `${t} ${d}`).join('，')}>
              <div class="row">
                <input class="input grow" {...bind('log.file')} placeholder={getState().settings.logTemplate} />
                <Btn icon="folder" title="选择文件" onClick={async () => {
                  const f = await nx.dialog.save({ defaultPath: s.log.file || (s.name + '_%Y%M%D_%h%m%s.log'), filters: [{ name: 'Log', extensions: ['log', 'txt'] }] });
                  if (f) setS(set(s, 'log.file', f));
                }} />
              </div>
            </Field>
            <Field label="每行时间戳"><Toggle checked={s.log.timestamp} onChange={upd('log.timestamp')} label="[yyyy-mm-dd hh:mm:ss.ms]" /></Field>
            <Field label="原始日志"><Toggle checked={s.log.raw} onChange={upd('log.raw')} label="保留控制字符（不过滤 ANSI）" /></Field>
            <Field label="追加写入"><Toggle checked={s.log.append} onChange={upd('log.append')} label="文件已存在时追加" /></Field>
          </div>}

          {tab === 'plot' && <div class="form-grid">
            <Field label="连接时打开绘图" wide><Toggle checked={!!(s.plot && s.plot.enabled)} onChange={(v) => setS(set({ ...s, plot: { ...(s.plot || {}) } }, 'plot.enabled', v))} label="打开该会话时自动显示波形面板" /></Field>
            <Field label="数据协议" wide>
              <div class="proto-list">
                {PLOT_PROTOCOLS.map(([k, l, d]) => <button class={`proto-opt ${((s.plot && s.plot.protocol) || 'firewater') === k ? 'on' : ''}`}
                  onClick={() => setS(set({ ...s, plot: { ...(s.plot || {}) } }, 'plot.protocol', k))}><b>{l}</b><span>{d}</span></button>)}
              </div>
            </Field>
            <Field label="说明" wide hint="通道颜色、缩放、控件、视图等在波形面板中直接调整，会自动保存到此会话"><span /></Field>
          </div>}

          {tab === 'auto' && <AutoTab s={s} setS={setS} upd={upd} bind={bind} />}
          {tab === 'fwd' && <ForwardTab s={s} setS={setS} />}
        </div>
      </div>
    </Modal>
  );
}

function ConnTab({ s, setS, bind, upd, ports, pw, setPw, hasPw }) {
  const p = s.protocol;
  if (p === 'serial') {
    return <div class="form-grid">
      <Field label="端口" wide>
        <div class="row">
          <input class="input grow" list="port-list" {...bind('serial.path')} placeholder="COM1" />
          <datalist id="port-list">{ports.map((x) => <option value={x.path}>{x.name}</option>)}</datalist>
          <Btn icon="refresh" title="刷新串口列表" onClick={refreshPorts} />
        </div>
        <div class="port-chips">
          {ports.map((x) => (
            <button class={`chip ${s.serial.path === x.path ? 'on' : ''}`} onClick={() => setS(set(s, 'serial.path', x.path))} title={x.name}>
              <Icon name="usb" size={12} /> {x.path} <small>{(x.name || '').replace(/\s*\(COM\d+\)/, '')}</small>
            </button>
          ))}
          {!ports.length && <span class="muted">未检测到串口</span>}
        </div>
      </Field>
      <Field label="波特率">
        <input class="input" list="baud-list" {...bind('serial.baudRate', Number)} />
        <datalist id="baud-list">{BAUD_RATES.map((b) => <option value={b} />)}</datalist>
      </Field>
      <Field label="数据位"><Seg value={s.serial.dataBits} onChange={upd('serial.dataBits')} options={[[5, '5'], [6, '6'], [7, '7'], [8, '8']]} /></Field>
      <Field label="校验位"><Select value={s.serial.parity} onChange={upd('serial.parity')} options={[['none', '无 None'], ['odd', '奇 Odd'], ['even', '偶 Even'], ['mark', 'Mark'], ['space', 'Space']]} /></Field>
      <Field label="停止位"><Seg value={s.serial.stopBits} onChange={(v) => setS(set(s, 'serial.stopBits', Number(v)))} options={[[1, '1'], [1.5, '1.5'], [2, '2']]} /></Field>
      <Field label="流控"><Select value={s.serial.flow} onChange={upd('serial.flow')} options={[['none', '无'], ['rts', 'RTS/CTS 硬件'], ['xon', 'XON/XOFF 软件']]} /></Field>
      <Field label="控制线">
        <div class="row gap">
          <Toggle checked={s.serial.dtr} onChange={upd('serial.dtr')} label="DTR" />
          <Toggle checked={s.serial.rts} onChange={upd('serial.rts')} label="RTS" />
        </div>
      </Field>
    </div>;
  }
  if (p === 'bluetooth') {
    return <BtPanel s={s} setS={setS} bind={bind} upd={upd} />;
  }
  if (p === 'pipe') {
    return <div class="form-grid"><Field label="管道名称" wide hint="例如虚拟机串口 com_1，对应 \\.\pipe\com_1"><input class="input" {...bind('pipe.name')} /></Field></div>;
  }
  if (p === 'udp') {
    return <div class="form-grid">
      <Field label="本地端口" hint="接收数据的端口（VOFA+ 默认 1347）"><input class="input" type="number" {...bind('udp.localPort', Number)} /></Field>
      <Field label="本地地址"><input class="input" {...bind('udp.bindHost')} placeholder="0.0.0.0" /></Field>
      <Field label="远端 IP"><input class="input" {...bind('udp.remoteHost')} placeholder="192.168.4.1" /></Field>
      <Field label="远端端口" hint="发送目标端口（VOFA+ 默认 1346）"><input class="input" type="number" {...bind('udp.remotePort', Number)} /></Field>
      <Field label="回复地址" wide><Toggle checked={s.udp.followSender !== false} onChange={upd('udp.followSender')} label="发送到最近一次发来数据的地址（适合 ESP32 等设备主动上报）" /></Field>
    </div>;
  }
  if (p === 'tcpserver') {
    return <div class="form-grid">
      <Field label="监听端口"><input class="input" type="number" {...bind('tcpserver.port', Number)} /></Field>
      <Field label="监听地址"><input class="input" {...bind('tcpserver.bindHost')} placeholder="0.0.0.0" /></Field>
      <Field label="说明" wide hint="接收所有客户端的数据；发送的内容会广播给所有已连接客户端"><span /></Field>
    </div>;
  }
  if (p === 'demo') {
    return <div class="form-grid">
      <Field label="数据格式"><Seg value={s.demo.proto} onChange={upd('demo.proto')} options={[['firewater', 'FireWater'], ['justfloat', 'JustFloat']]} /></Field>
      <Field label="通道数"><input class="input" type="number" min="1" max="16" {...bind('demo.channels', Number)} /></Field>
      <Field label="帧率 (帧/秒)"><input class="input" type="number" min="1" max="20000" {...bind('demo.rate', Number)} /></Field>
      <Field label="基频 (Hz)"><input class="input" type="number" step="any" {...bind('demo.freq', Number)} /></Field>
      <Field label="幅值"><input class="input" type="number" step="any" {...bind('demo.amp', Number)} /></Field>
      <Field label="噪声"><input class="input" type="number" step="any" {...bind('demo.noise', Number)} /></Field>
      <Field label="混合日志" wide><Toggle checked={s.demo.logs} onChange={upd('demo.logs')} label="每秒插入一行 BMS 日志（可用“键值提取”协议画 V_bus / temp / soc）" /></Field>
    </div>;
  }
  if (p === 'local') {
    return <div class="form-grid">
      <Field label="Shell 程序" wide>
        <div class="row">
          <input class="input grow" list="shell-list" {...bind('local.shell')} />
          <datalist id="shell-list">
            <option value="powershell.exe" /><option value="pwsh.exe" /><option value="cmd.exe" />
            <option value="wsl.exe" /><option value="C:\Program Files\Git\bin\bash.exe" />
          </datalist>
          <Btn icon="folder" onClick={async () => { const f = await nx.dialog.open({ properties: ['openFile'], filters: [{ name: '程序', extensions: ['exe', 'bat', 'cmd'] }] }); if (f) setS(set(s, 'local.shell', f[0])); }} />
        </div>
      </Field>
      <Field label="参数" wide><input class="input" {...bind('local.args')} placeholder="-NoLogo" /></Field>
      <Field label="起始目录" wide><input class="input" {...bind('local.cwd')} placeholder="%USERPROFILE%" /></Field>
    </div>;
  }
  return <div class="form-grid">
    <Field label="主机"><input class="input" {...bind('host')} placeholder="192.168.1.10" /></Field>
    <Field label="端口"><input class="input" type="number" {...bind('port', Number)} /></Field>
    {p === 'ssh' && <>
      <Field label="用户名"><input class="input" {...bind('username')} placeholder="root" /></Field>
      <Field label="密码" hint={hasPw ? '已保存密码（留空则保持不变）' : '留空则连接时询问'}>
        <input class="input" type="password" value={pw} onInput={(e) => { setPw(e.currentTarget.value); if (e.currentTarget.value) setS(set(s, 'auth.savePassword', true)); }} placeholder={hasPw ? '••••••' : ''} />
      </Field>
      <Field label="保存密码"><Toggle checked={s.auth.savePassword} onChange={upd('auth.savePassword')} label="使用 Windows DPAPI 加密保存" /></Field>
      <Field label="SSH Agent"><Toggle checked={s.auth.useAgent} onChange={upd('auth.useAgent')} label="尝试 OpenSSH Agent 中的密钥" /></Field>
      <Field label="私钥文件" wide hint="支持 OpenSSH / PEM / PPK 格式">
        <div class="row">
          <input class="input grow" {...bind('auth.keyFile')} placeholder="C:\Users\me\.ssh\id_ed25519" />
          <Btn icon="key" onClick={async () => { const f = await nx.dialog.open({ properties: ['openFile', 'showHiddenFiles'] }); if (f) setS(set(s, 'auth.keyFile', f[0])); }} />
        </div>
      </Field>
      <Field label="Keepalive (秒)"><input class="input" type="number" min="0" {...bind('ssh.keepalive', Number)} /></Field>
      <Field label="选项">
        <div class="row gap">
          <Toggle checked={s.ssh.compress} onChange={upd('ssh.compress')} label="压缩" />
          <Toggle checked={s.ssh.x11} onChange={upd('ssh.x11')} label="X11 转发" />
        </div>
      </Field>
    </>}
  </div>;
}

function BtPanel({ s, setS, bind, upd }) {
  const [radio, setRadio] = useState(null);
  const [devices, setDevices] = useState([]);
  const [ports, setPorts] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const bt = s.bt || {};

  const load = async () => {
    try {
      const [r, d, c] = await Promise.all([nx.bt.radio(), nx.bt.known(), nx.bt.comports()]);
      setRadio(r); setDevices(d); setPorts(c);
    } catch (e) { setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': /, '')); }
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const off = nx.bt.onDevice((d) => setDevices((list) => (list.some((x) => (x.mac || x.id) === (d.mac || d.id)) ? list : [...list, d])));
    return off;
  }, []);

  const scan = async () => {
    setBusy('scan'); setErr('');
    try { const r = await nx.bt.scan(8); if (r.devices.length) setDevices((l) => mergeDevices(l, r.devices)); }
    catch (e) { setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': /, '')); }
    setBusy('');
    nx.bt.comports().then(setPorts).catch(() => {});
  };

  const pair = async (d) => {
    const pin = await ask({ type: 'text', title: `配对 ${d.name}`, message: '配对码（固定 PIN 的模块一般是 1234 / 0000；留空则使用系统默认流程）', value: '1234', okText: '配对' });
    if (pin === null) return;
    setBusy('pair:' + d.mac); setErr('');
    try {
      const r = await nx.bt.pair(d.id, pin.trim());
      if (!r.ok) setErr('配对未成功：' + r.status);
      await load();
    } catch (e) { setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': /, '') + '\n提示：部分设备需要在窗口内点“确定”确认配对码'); }
    setBusy('');
  };

  const pick = (d) => {
    const com = (ports.find((x) => d.mac && x.mac === d.mac) || {}).comPort || '';
    setS(set(set(s, 'bt.name', d.name), 'bt', { name: d.name, address: d.mac, id: d.id, comPort: com, kind: d.kind, baudRate: bt.baudRate || 115200 }));
  };

  const sp = ports.find((x) => bt.comPort === x.comPort);
  return <div class="bt-panel">
    <div class="bt-head">
      <Icon name="bluetooth" size={16} />
      <span>{radio ? (radio.hasAdapter ? (radio.enabled ? '蓝牙已开启' : '蓝牙已关闭') : '未检测到蓝牙适配器') : '正在检测蓝牙…'}</span>
      <span class="grow" />
      <Btn small icon="refresh" onClick={load} title="刷新已配对设备与串口">刷新</Btn>
      <Btn small icon="settings" onClick={() => nx.bt.openSettings()} title="打开 Windows 蓝牙设置（用于添加/删除设备）">系统设置</Btn>
      <Btn small kind="primary" icon="search" onClick={scan} disabled={busy === 'scan'}>{busy === 'scan' ? '扫描中…' : '扫描附近设备'}</Btn>
    </div>
    {radio && !radio.enabled && <div class="warn-box">蓝牙适配器已关闭：请在 Windows 设置中打开蓝牙，或检查飞行模式 / 驱动。</div>}
    {err && <div class="err-box" style={{ whiteSpace: 'pre-wrap' }}>{err}</div>}
    <div class="bt-cols">
      <div class="bt-list">
        <div class="bt-list-head">设备 <small>（配对后 Windows 会为串口模块分配 COM 口）</small></div>
        {devices.map((d) => {
          const com = (ports.find((x) => d.mac && x.mac === d.mac) || {}).comPort;
          const sel = (bt.mac || bt.id) && (bt.mac === d.mac || bt.id === d.id);
          return <div class={`bt-row ${sel ? 'on' : ''}`} key={d.id || d.mac}>
            <Icon name={d.kind === 'ble' ? 'activity' : 'bluetooth'} size={15} class={d.kind === 'ble' ? 'p-raw' : 'p-telnet'} />
            <div class="grow bt-name">
              <b>{d.name}</b>
              <small class="mono">{d.mac || '—'} · {d.kind === 'ble' ? 'BLE' : '经典蓝牙'}{d.paired ? ' · 已配对' : ''}{com ? ' · ' + com : ''}{d.rssi != null ? ' · ' + d.rssi + ' dBm' : ''}</small>
            </div>
            {!d.paired && <Btn small kind="ghost" onClick={() => pair(d)} disabled={busy === 'pair:' + d.mac}>{busy === 'pair:' + d.mac ? '…' : '配对'}</Btn>}
            <Btn small kind={sel ? 'primary' : ''} onClick={() => pick(d)}>{sel ? '已选' : '选用'}</Btn>
          </div>;
        })}
        {!devices.length && <div class="empty-hint small">没有发现设备。点「扫描附近设备」，或先在 Windows 蓝牙设置里添加设备。</div>}
      </div>
      <div class="bt-side">
        <Field label="当前设备"><input class="input" value={bt.name || ''} onInput={(e) => setS(set(s, 'bt.name', e.currentTarget.value))} placeholder="未选择" /></Field>
        <Field label="MAC 地址"><input class="input mono" value={bt.address || ''} onInput={(e) => setS(set(s, 'bt.address', e.currentTarget.value))} /></Field>
        <Field label="SPP 串口" hint="经典蓝牙串口模块（HC-05/06、JDY-31 等）配对后会出现 COM 口">
          <Select value={bt.comPort || ''} onChange={(v) => setS(set(s, 'bt.comPort', v))} options={[['', '（无）'], ...ports.map((x) => [x.comPort, `${x.comPort} — ${x.name}`])]} />
        </Field>
        <Field label="波特率" hint="虚拟串口忽略此值，仅为兼容保留"><input class="input" type="number" {...bind('bt.baudRate', Number)} /></Field>
      </div>
    </div>
    {bt.kind === 'ble' && <div class="warn-box">选中的是 BLE 设备：NexTerm 目前只支持经典蓝牙的 SPP 串口数据通道，BLE 的 GATT 收发尚未实现。请改用经典蓝牙串口模块，或直接用 USB 串口。</div>}
    {bt.kind !== 'ble' && bt.name && !bt.comPort && <div class="warn-box">该设备还没有 SPP 串口：先在 Windows 蓝牙设置里完成配对，再回到这里点「刷新」；部分模块需要在系统里勾选“串行端口”服务。</div>}
    <p class="muted small">
      蓝牙串口是“虚拟 COM 口”方案：NexTerm 通过 Windows 的 SPP 驱动收发数据，与 USB 串口行为一致。
      若扫描不到设备，请确认模块处于可被发现状态（多数模块上电后仅几分钟内可被发现）。
    </p>
  </div>;
}

function mergeDevices(list, incoming) {
  const out = list.slice();
  for (const d of incoming) {
    const i = out.findIndex((x) => (x.mac && x.mac === d.mac) || x.id === d.id);
    if (i >= 0) out[i] = { ...out[i], ...d }; else out.push(d);
  }
  return out;
}

function AutoTab({ s, setS, upd, bind }) {
  const steps = s.login.steps || [];
  const setSteps = (st) => setS(set(s, 'login.steps', st));
  return <>
    <div class="form-grid">
      <Field label="自动重连"><Toggle checked={s.reconnect.enabled} onChange={upd('reconnect.enabled')} label="断开后自动重连（串口拔插自动恢复）" /></Field>
      <Field label="重连间隔 (秒)"><input class="input" type="number" min="1" {...bind('reconnect.delay', Number)} /></Field>
    </div>
    <h4 class="sub-title">登录脚本 <small>等待提示 → 发送内容（支持 \r \n \t \xHH \p 暂停）</small></h4>
    <div class="steps">
      {steps.map((st, i) => (
        <div class="step-row">
          <span class="step-no">{i + 1}</span>
          <input class="input" placeholder="等待文本，如 login:" value={st.expect} onInput={(e) => { const n = steps.slice(); n[i] = { ...st, expect: e.currentTarget.value }; setSteps(n); }} />
          <Icon name="chevron" size={14} />
          <input class="input" placeholder="发送，如 root\r" value={st.send} onInput={(e) => { const n = steps.slice(); n[i] = { ...st, send: e.currentTarget.value }; setSteps(n); }} />
          <input class="input tiny" type="number" title="超时秒" placeholder="15" value={st.timeout || ''} onInput={(e) => { const n = steps.slice(); n[i] = { ...st, timeout: Number(e.currentTarget.value) }; setSteps(n); }} />
          <Btn icon="trash" kind="ghost" small onClick={() => setSteps(steps.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Btn icon="plus" small onClick={() => setSteps([...steps, { expect: '', send: '', timeout: 15 }])}>添加步骤</Btn>
    </div>
  </>;
}

function ForwardTab({ s, setS }) {
  const list = s.ssh.forwards || [];
  const setList = (l) => setS(set(s, 'ssh.forwards', l));
  const row = (f, i, k, v) => { const n = list.slice(); n[i] = { ...f, [k]: v }; setList(n); };
  return <>
    <p class="muted">L = 本地转发（本机端口 → 远端目标），R = 远程转发（服务器端口 → 本机目标），D = 动态 SOCKS5 代理。</p>
    <div class="fwd-table">
      <div class="fwd-head"><span>启用</span><span>类型</span><span>监听地址</span><span>监听端口</span><span>目标主机</span><span>目标端口</span><span /></div>
      {list.map((f, i) => (
        <div class="fwd-row">
          <Toggle checked={f.enabled !== false} onChange={(v) => row(f, i, 'enabled', v)} />
          <Select value={f.type} onChange={(v) => row(f, i, 'type', v)} options={[['L', 'L 本地'], ['R', 'R 远程'], ['D', 'D 动态']]} />
          <input class="input" value={f.bindHost} onInput={(e) => row(f, i, 'bindHost', e.currentTarget.value)} />
          <input class="input" type="number" value={f.bindPort} onInput={(e) => row(f, i, 'bindPort', Number(e.currentTarget.value))} />
          <input class="input" disabled={f.type === 'D'} value={f.destHost} onInput={(e) => row(f, i, 'destHost', e.currentTarget.value)} />
          <input class="input" type="number" disabled={f.type === 'D'} value={f.destPort} onInput={(e) => row(f, i, 'destPort', Number(e.currentTarget.value))} />
          <Btn icon="trash" kind="ghost" small onClick={() => setList(list.filter((_, j) => j !== i))} />
        </div>
      ))}
    </div>
    <Btn icon="plus" small onClick={() => setList([...list, { type: 'L', bindHost: '127.0.0.1', bindPort: 8080, destHost: '127.0.0.1', destPort: 80, enabled: true }])}>添加转发</Btn>
  </>;
}
