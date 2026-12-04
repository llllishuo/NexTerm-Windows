import { h, Fragment } from 'preact';
import { useEffect, useRef, useState, useMemo } from 'preact/hooks';
import { Icon } from '../icons';
import { Btn, showMenu, Toggle, Modal, Field, Seg, Select } from '../ui';
import { useStore, getState, toast, ask } from '../state';
import { PROTOCOLS, PALETTE } from './engine';
import { plotCfg, updatePlot, updateChannel, getEngine, togglePlot, fillTemplate } from './config';
import { drawWave, drawXY, drawBar, drawFFT, drawHist, themeColors, xWindow, PAD, fmt } from './render';
import { uid } from '../../shared/defaults';

const VIEWS = [['wave', '波形', 'activity'], ['xy', 'XY', 'grip'], ['bar', '柱状', 'list'], ['fft', '频谱', 'zap'], ['hist', '直方图', 'hex']];
const SPANS = { index: [100, 200, 500, 1000, 2000, 5000, 10000, 50000, 100000], time: [1000, 2000, 5000, 10000, 30000, 60000, 300000, 600000] };

export function PlotView({ paneId }) {
  const session = useStore((s) => s.panes[paneId] && s.panes[paneId].session);
  const cfg = useMemo(() => plotCfg(session), [session && session.plot]);
  const engine = getEngine(paneId);
  const canvasRef = useRef();
  const wrapRef = useRef();
  const vs = useRef({ follow: true, yAuto: true, cursors: [], span: { index: cfg.span, time: cfg.spanTime }, cursorMode: false }).current;
  const [, setTick] = useState(0);
  const rerender = () => setTick((x) => x + 1);
  const dirty = useRef(true);
  const geo = useRef({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ctrlEdit, setCtrlEdit] = useState(null);

  // keep the engine in sync with config
  useEffect(() => { engine.setConfig(cfg); dirty.current = true; }, [cfg]);

  // render loop (throttled to cfg.fps)
  useEffect(() => {
    let raf, last = 0, lastVer = -1, lastLay = -1;
    const loop = (ts) => {
      raf = requestAnimationFrame(loop);
      const minDt = 1000 / Math.max(5, Math.min(120, cfg.fps || 30));
      if (ts - last < minDt) return;
      const changed = engine.version !== lastVer || engine.layoutVersion !== lastLay || dirty.current;
      if (!changed) return;
      last = ts; lastVer = engine.version; lastLay = engine.layoutVersion; dirty.current = false;
      draw();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cfg]);

  // legend refresh
  useEffect(() => { const t = setInterval(rerender, 250); return () => clearInterval(t); }, []);

  // canvas size
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const c = canvasRef.current, w = wrapRef.current;
      if (!c || !w) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(10, Math.floor(w.clientWidth * dpr));
      c.height = Math.max(10, Math.floor(w.clientHeight * dpr));
      c.style.width = w.clientWidth + 'px'; c.style.height = w.clientHeight + 'px';
      dirty.current = true;
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  const draw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.width / dpr, H = c.height / dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const th = themeColors();
    const fn = { wave: drawWave, xy: drawXY, bar: drawBar, fft: drawFFT, hist: drawHist }[cfg.view] || drawWave;
    geo.current = fn(ctx, W, H, engine, cfg, vs, th) || {};
    geo.current.W = W; geo.current.H = H;
    if (!engine.order.length) {
      ctx.fillStyle = th.text; ctx.font = '13px ' + getComputedStyle(document.body).fontFamily; ctx.textAlign = 'center';
      ctx.fillText(hint(cfg.protocol), W / 2, H / 2 - 8);
    }
  };
  const redraw = () => { dirty.current = true; };

  // ---------------- interactions (waveform) ----------------
  const toData = (px, py) => {
    const g = geo.current;
    const { x0, x1, y0, y1, pw, ph } = g;
    return { x: x0 + ((px - PAD.l) / pw) * (x1 - x0), y: y1 - ((py - PAD.t) / ph) * (y1 - y0) };
  };
  const mousePos = (e) => { const r = canvasRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const freezeY = () => { if (vs.yAuto && vs.autoY) { vs.y0 = vs.autoY[0]; vs.y1 = vs.autoY[1]; } vs.yAuto = false; };
  const freezeX = () => { if (vs.follow) { const w = xWindow(engine, cfg, vs); vs.x0 = w.x0; vs.follow = false; } };

  const onWheel = (e) => {
    if (cfg.view !== 'wave') return;
    e.preventDefault();
    const m = mousePos(e);
    const f = e.deltaY > 0 ? 1.2 : 1 / 1.2;
    const g = geo.current;
    if (!g.pw) return;
    const d = toData(m.x, m.y);
    if (e.ctrlKey || e.shiftKey || m.x < PAD.l) {
      freezeY();
      vs.y0 = d.y - (d.y - vs.y0) * f; vs.y1 = d.y + (vs.y1 - d.y) * f;
    } else {
      const mode = cfg.xMode;
      const span = vs.span[mode];
      const ns = Math.max(mode === 'time' ? 5 : 4, Math.min(span * f, mode === 'time' ? 36e5 : 1e7));
      if (!vs.follow) vs.x0 = d.x - (d.x - vs.x0) * (ns / span);
      vs.span[mode] = ns;
    }
    redraw(); rerender();
  };

  const onDown = (e) => {
    if (cfg.view !== 'wave' || e.button !== 0) return;
    const m = mousePos(e);
    if (vs.cursorMode) {
      const d = toData(m.x, m.y);
      vs.cursors = vs.cursors.length >= 2 ? [d.x] : [...vs.cursors, d.x].sort((a, b) => a - b);
      redraw(); rerender();
      return;
    }
    const start = { ...m, x0: null, y0: vs.y0, y1: vs.y1 };
    const box = e.shiftKey;
    if (!box) { freezeX(); start.x0 = vs.x0; }
    vs.dragging = true;
    const move = (ev) => {
      const p = mousePos(ev);
      const g = geo.current;
      if (box) { vs.box = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }; }
      else {
        const dx = ((p.x - start.x) / g.pw) * (g.x1 - g.x0);
        vs.x0 = start.x0 - dx;
        if (!vs.yAuto) { const dy = ((p.y - start.y) / g.ph) * (g.y1 - g.y0); vs.y0 = start.y0 + dy; vs.y1 = start.y1 + dy; }
      }
      redraw();
    };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      vs.dragging = false;
      if (box && vs.box && vs.box.w > 6 && vs.box.h > 6) {
        const a = toData(vs.box.x, vs.box.y + vs.box.h), b = toData(vs.box.x + vs.box.w, vs.box.y);
        vs.follow = false; vs.yAuto = false;
        vs.x0 = a.x; vs.span[cfg.xMode] = b.x - a.x; vs.y0 = a.y; vs.y1 = b.y;
      }
      vs.box = null;
      redraw(); rerender();
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  const resetView = () => { vs.follow = true; vs.yAuto = true; vs.span = { index: cfg.span, time: cfg.spanTime }; redraw(); rerender(); };

  const ctxMenu = (e) => {
    const m = mousePos(e);
    showMenu(e, [
      { label: vs.follow ? '暂停滚动' : '恢复实时跟随', icon: vs.follow ? 'stop' : 'play', action: () => { vs.follow ? freezeX() : (vs.follow = true); redraw(); rerender(); } },
      { label: '自动 Y 轴', checked: vs.yAuto, action: () => { vs.yAuto = !vs.yAuto; if (!vs.yAuto) freezeY(); redraw(); rerender(); } },
      { label: '复位视图', icon: 'refresh', kbd: '双击', action: resetView },
      '-',
      cfg.view === 'wave' && { label: '在此放置测量游标', icon: 'plus', action: () => { const d = toData(m.x, m.y); vs.cursors = vs.cursors.length >= 2 ? [d.x] : [...vs.cursors, d.x].sort((a, b) => a - b); redraw(); rerender(); } },
      vs.cursors.length > 0 && { label: '清除游标', action: () => { vs.cursors = []; redraw(); rerender(); } },
      '-',
      { label: '导出 CSV…', icon: 'download', action: () => exportCSV(engine, session) },
      { label: '保存截图 PNG…', icon: 'file', action: () => savePNG(canvasRef.current, session) },
      { label: '复制截图', icon: 'copy', action: () => copyPNG(canvasRef.current) },
      '-',
      { label: '清空数据', icon: 'eraser', danger: true, action: () => { engine.clear(); vs.cursors = []; redraw(); } },
      { label: '重置通道（重新识别）', danger: true, action: () => { engine.reset(); redraw(); } },
    ]);
  };

  const mode = cfg.xMode;
  const spanNow = vs.span[mode];
  const set = (patch) => updatePlot(paneId, patch);

  return (
    <div class={`plot ${cfg.legend ? '' : 'no-legend'}`}>
      <div class="plot-bar">
        <button class="pp-proto" title="数据协议" onClick={(e) => showMenu(e, PROTOCOLS.map(([k, l, d]) => ({ label: `${l} — ${d}`, checked: cfg.protocol === k, action: () => { set({ protocol: k }); engine.reset(); } })))}>
          <Icon name="activity" size={13} />{(PROTOCOLS.find((p) => p[0] === cfg.protocol) || [])[1]}<Icon name="chevronDown" size={11} />
        </button>
        <div class="seg sm">
          {VIEWS.map(([k, l, ic]) => <button class={cfg.view === k ? 'on' : ''} onClick={() => { set({ view: k }); redraw(); }} title={l}><Icon name={ic} size={12} />{l}</button>)}
        </div>
        <span class="pp-sep" />
        <div class="seg sm">
          <button class={mode === 'index' ? 'on' : ''} onClick={() => { set({ xMode: 'index' }); vs.cursors = []; redraw(); }} title="X 轴按采样序号">序号</button>
          <button class={mode === 'time' ? 'on' : ''} onClick={() => { set({ xMode: 'time' }); vs.cursors = []; redraw(); }} title="X 轴按接收时间">时间</button>
        </div>
        <button class="pill" title="显示窗口宽度（滚轮缩放）" onClick={(e) => showMenu(e, SPANS[mode].map((v) => ({
          label: mode === 'time' ? (v >= 60000 ? v / 60000 + ' 分钟' : v / 1000 + ' 秒') : v + ' 点', checked: Math.abs(spanNow - v) < 1e-6,
          action: () => { vs.span[mode] = v; set(mode === 'time' ? { spanTime: v } : { span: v }); redraw(); rerender(); },
        })))}>{mode === 'time' ? (spanNow >= 60000 ? (spanNow / 60000).toFixed(1) + ' min' : (spanNow / 1000).toFixed(spanNow < 10000 ? 2 : 1) + ' s') : Math.round(spanNow) + ' 点'}</button>
        <Btn small kind={vs.follow ? 'ghost' : 'primary'} icon={vs.follow ? 'stop' : 'play'} title={vs.follow ? '暂停滚动（数据继续采集）' : '恢复实时跟随'}
          onClick={() => { vs.follow ? freezeX() : (vs.follow = true); redraw(); rerender(); }} />
        <Btn small kind={vs.yAuto ? 'ghost' : ''} active={vs.yAuto} title="自动 Y 轴" onClick={() => { vs.yAuto = !vs.yAuto; if (!vs.yAuto) freezeY(); redraw(); rerender(); }}>Y自动</Btn>
        <Btn small kind="ghost" active={cfg.stack} title="分轨：每个通道独立一条轨道、各自自动缩放（数值量级差异大时使用）" onClick={() => { set({ stack: !cfg.stack }); redraw(); }}>分轨</Btn>
        <Btn small kind="ghost" active={vs.cursorMode} icon="plus" title="测量游标：在图上点击放置 A/B" onClick={() => { vs.cursorMode = !vs.cursorMode; if (!vs.cursorMode) vs.cursors = []; redraw(); rerender(); }}>游标</Btn>
        <span class="grow" />
        <span class="pp-rate mono" title="每秒解析的数据帧">{engine.rate ? engine.rate.toFixed(engine.rate < 10 ? 1 : 0) : 0} 帧/s · {engine.order.length} 通道</span>
        <Btn small kind="ghost" icon="eraser" title="清空数据" onClick={() => { engine.clear(); vs.cursors = []; redraw(); }} />
        <Btn small kind="ghost" icon="download" title="导出 CSV" onClick={() => exportCSV(engine, session)} />
        <Btn small kind="ghost" icon="settings" title="绘图设置" onClick={() => setSettingsOpen(true)} />
        <Btn small kind="ghost" icon="sidebar" active={cfg.legend} title="通道列表" onClick={() => set({ legend: !cfg.legend })} />
        <Btn small kind="ghost" icon="x" title="关闭绘图 (Ctrl+Shift+J)" onClick={() => togglePlot(paneId, false)} />
      </div>
      <div class="plot-main">
        <div class="plot-canvas" ref={wrapRef}>
          <canvas ref={canvasRef}
            class={vs.cursorMode ? 'cursor-mode' : ''}
            onWheel={onWheel} onMouseDown={onDown} onDblClick={resetView} onContextMenu={ctxMenu}
            onMouseMove={(e) => { vs.mouse = mousePos(e); redraw(); }}
            onMouseLeave={() => { vs.mouse = null; redraw(); }} />
          {!vs.follow && <button class="plot-live" onClick={() => { vs.follow = true; redraw(); rerender(); }}><Icon name="play" size={12} /> 回到实时</button>}
        </div>
        {cfg.legend && <Legend paneId={paneId} engine={engine} cfg={cfg} redraw={redraw} />}
      </div>
      {cfg.showControls && <Controls paneId={paneId} engine={engine} cfg={cfg} onEdit={setCtrlEdit} />}
      {settingsOpen && <PlotSettings paneId={paneId} cfg={cfg} engine={engine} onClose={() => setSettingsOpen(false)} />}
      {ctrlEdit && <ControlEditor paneId={paneId} cfg={cfg} engine={engine} control={ctrlEdit} onClose={() => setCtrlEdit(null)} />}
    </div>
  );
}

function hint(p) {
  return {
    firewater: '等待 FireWater 数据… 例如 printf("ch:%f,%f\\n", a, b)',
    justfloat: '等待 JustFloat 帧… float[N] + 00 00 80 7F',
    keyvalue: '等待日志中的 key:数值 / key=数值 …',
    regex: '等待匹配正则规则的日志行…（在 ⚙ 设置中添加规则）',
  }[p] || '';
}

// ---------------- legend ----------------
function Legend({ paneId, engine, cfg, redraw }) {
  const [open, setOpen] = useState(null);
  const chans = engine.order;
  return (
    <div class="plot-legend">
      <div class="lg-head">
        <span>通道</span><span class="grow" />
        <button title="全部显示" onClick={() => { const c = { ...cfg.channels }; chans.forEach((ch) => { c[ch.name] = { ...(c[ch.name] || {}), visible: true }; }); updatePlot(paneId, { channels: c }); redraw(); }}><Icon name="check" size={12} /></button>
        <button title="全部隐藏" onClick={() => { const c = { ...cfg.channels }; chans.forEach((ch) => { c[ch.name] = { ...(c[ch.name] || {}), visible: false }; }); updatePlot(paneId, { channels: c }); redraw(); }}><Icon name="x" size={12} /></button>
      </div>
      <div class="lg-list">
        {chans.map((ch) => {
          const v = ch.series.last() * ch.scale + ch.offset;
          const avg = ch.count ? ch.sum / ch.count : NaN;
          return <div class={`lg-row ${ch.visible ? '' : 'off'}`} key={ch.name}>
            <div class="lg-main" onClick={() => { updateChannel(paneId, ch.name, { visible: !ch.visible }); redraw(); }}
              onContextMenu={(e) => showMenu(e, [
                { label: '重命名…', icon: 'edit', action: async () => { const n = await ask({ type: 'text', title: '通道显示名', value: ch.alias || ch.name }); if (n != null) updateChannel(paneId, ch.name, { alias: n === ch.name ? '' : n }); } },
                { label: '仅显示此通道', action: () => { const c = { ...cfg.channels }; chans.forEach((x) => { c[x.name] = { ...(c[x.name] || {}), visible: x === ch }; }); updatePlot(paneId, { channels: c }); redraw(); } },
                { label: '设为 XY 的 X 轴', action: () => updatePlot(paneId, { xyX: ch.name }) },
                { label: '缩放 / 偏移…', icon: 'settings', action: () => setOpen(open === ch.name ? null : ch.name) },
                { label: '复制当前值', icon: 'copy', action: () => nx.clipboard.write(String(v)) },
              ])}>
              <label class="lg-color" style={{ background: ch.color }} onClick={(e) => e.stopPropagation()}>
                <input type="color" value={ch.color} onInput={(e) => { updateChannel(paneId, ch.name, { color: e.currentTarget.value }); redraw(); }} />
              </label>
              <span class="lg-name" title={ch.name}>{ch.alias || ch.name}{(ch.scale !== 1 || ch.offset !== 0) && <small> ×{ch.scale}{ch.offset ? (ch.offset > 0 ? '+' : '') + ch.offset : ''}</small>}</span>
              <span class="lg-val mono">{fmt(v)}</span>
              <button class="lg-more" onClick={(e) => { e.stopPropagation(); setOpen(open === ch.name ? null : ch.name); }}><Icon name={open === ch.name ? 'chevronDown' : 'more'} size={12} /></button>
            </div>
            <div class="lg-stats mono">min {fmt(ch.min * ch.scale + ch.offset)} · max {fmt(ch.max * ch.scale + ch.offset)} · avg {fmt(avg * ch.scale + ch.offset)}</div>
            {open === ch.name && <div class="lg-edit">
              <label>缩放<input class="input" type="number" step="any" value={ch.scale} onInput={(e) => { const x = parseFloat(e.currentTarget.value); if (Number.isFinite(x)) { updateChannel(paneId, ch.name, { scale: x }); redraw(); } }} /></label>
              <label>偏移<input class="input" type="number" step="any" value={ch.offset} onInput={(e) => { const x = parseFloat(e.currentTarget.value); if (Number.isFinite(x)) { updateChannel(paneId, ch.name, { offset: x }); redraw(); } }} /></label>
            </div>}
          </div>;
        })}
        {!chans.length && <div class="empty-hint small">尚未识别到通道</div>}
      </div>
    </div>
  );
}

// ---------------- controls (VOFA+ style widgets) ----------------
function Controls({ paneId, engine, cfg, onEdit }) {
  const list = cfg.controls || [];
  const setCtl = (id, patch) => updatePlot(paneId, { controls: list.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const sendT = useRef({});
  const send = (text) => { if (text) nx.conn.send(paneId, text, { escapes: true }).then((n) => !n && toast('会话未连接', 'warn')); };
  const sendThrottled = (c, v) => {
    const st = sendT.current[c.id] || (sendT.current[c.id] = { t: 0, timer: null });
    const fire = () => { st.t = Date.now(); send(fillTemplate(c.cmd, v, c.decimals ?? 2)); };
    clearTimeout(st.timer);
    if (Date.now() - st.t > 60) fire(); else st.timer = setTimeout(fire, 60);
  };
  return (
    <div class="plot-ctrls">
      {list.map((c) => {
        const menu = (e) => showMenu(e, [
          { label: '编辑…', icon: 'edit', action: () => onEdit(c) },
          { label: '删除', icon: 'trash', danger: true, action: () => updatePlot(paneId, { controls: list.filter((x) => x.id !== c.id) }) },
        ]);
        if (c.type === 'slider') {
          const v = c.value ?? c.min ?? 0;
          return <div class="ctl ctl-slider" onContextMenu={menu} title={c.cmd}>
            <div class="ctl-top"><span>{c.label || '滑块'}</span><b class="mono">{Number(v).toFixed(c.decimals ?? 2)}</b></div>
            <input type="range" min={c.min} max={c.max} step={c.step || 1} value={v}
              onInput={(e) => { const x = +e.currentTarget.value; setCtl(c.id, { value: x }); if (!c.onRelease) sendThrottled(c, x); }}
              onChange={(e) => { if (c.onRelease) send(fillTemplate(c.cmd, +e.currentTarget.value, c.decimals ?? 2)); }} />
          </div>;
        }
        if (c.type === 'toggle') {
          return <div class={`ctl ctl-toggle ${c.state ? 'on' : ''}`} onContextMenu={menu}
            onClick={() => { const s = !c.state; setCtl(c.id, { state: s }); send(s ? c.cmdOn : c.cmdOff); }}>
            <span class="ctl-led" /><span>{c.label || '开关'}</span><small>{c.state ? 'ON' : 'OFF'}</small>
          </div>;
        }
        if (c.type === 'value') {
          const ch = engine.channels.get(c.channel);
          const v = ch ? ch.series.last() * ch.scale + ch.offset : NaN;
          const warn = Number.isFinite(c.alarmHi) && v > c.alarmHi || Number.isFinite(c.alarmLo) && v < c.alarmLo;
          return <div class={`ctl ctl-value ${warn ? 'alarm' : ''}`} onContextMenu={menu} style={ch ? { '--c': ch.color } : null}>
            <span>{c.label || c.channel || '数值'}</span><b class="mono">{Number.isFinite(v) ? v.toFixed(c.decimals ?? 2) : '—'}</b>{c.unit && <small>{c.unit}</small>}
          </div>;
        }
        return <button class="ctl ctl-btn" onContextMenu={menu} onClick={() => send(c.cmd)} title={c.cmd}>{c.label || '按钮'}</button>;
      })}
      <button class="ctl ctl-add" onClick={(e) => showMenu(e, [
        { label: '按钮（发送命令）', action: () => onEdit({ type: 'button', label: '按钮', cmd: '' }) },
        { label: '滑块（参数化命令）', action: () => onEdit({ type: 'slider', label: '滑块', cmd: 'set {v}\\r\\n', min: 0, max: 1000, step: 1, value: 0, decimals: 0 }) },
        { label: '开关（开/关两条命令）', action: () => onEdit({ type: 'toggle', label: '开关', cmdOn: 'on\\r\\n', cmdOff: 'off\\r\\n' }) },
        { label: '数值显示（绑定通道）', action: () => onEdit({ type: 'value', label: '', channel: engine.order[0] ? engine.order[0].name : '', decimals: 2 }) },
        '-',
        { label: '隐藏控件栏', action: () => updatePlot(paneId, { showControls: false }) },
      ])}><Icon name="plus" size={13} /> 控件</button>
    </div>
  );
}

function ControlEditor({ paneId, cfg, engine, control, onClose }) {
  const [c, setC] = useState({ ...control });
  const f = (k, num) => ({ value: c[k] ?? '', onInput: (e) => setC({ ...c, [k]: num ? (e.currentTarget.value === '' ? undefined : +e.currentTarget.value) : e.currentTarget.value }) });
  const save = () => {
    const list = cfg.controls || [];
    const item = { ...c, id: c.id || uid('w') };
    updatePlot(paneId, { controls: list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item] });
    onClose();
  };
  return (
    <Modal title={(control.id ? '编辑' : '添加') + ' 控件'} icon="settings" onClose={onClose} width={540}
      footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" onClick={save}>保存</Btn></>}>
      <div class="form-grid">
        <Field label="类型"><Seg value={c.type} onChange={(v) => setC({ ...c, type: v })} options={[['button', '按钮'], ['slider', '滑块'], ['toggle', '开关'], ['value', '数值']]} /></Field>
        <Field label="名称"><input class="input" {...f('label')} /></Field>
        {(c.type === 'button' || c.type === 'slider') && <Field label="命令" wide hint={c.type === 'slider' ? '{v} 替换为当前值（%d 取整，%x 十六进制），支持 \\r \\n \\xHH 转义' : '支持 \\r \\n \\xHH \\p 转义'}>
          <input class="input mono" {...f('cmd')} placeholder={c.type === 'slider' ? 'joint 1 rpm {v}\\r\\n' : 'fact read version\\r\\n'} /></Field>}
        {c.type === 'slider' && <>
          <Field label="最小值"><input class="input" type="number" step="any" {...f('min', 1)} /></Field>
          <Field label="最大值"><input class="input" type="number" step="any" {...f('max', 1)} /></Field>
          <Field label="步进"><input class="input" type="number" step="any" {...f('step', 1)} /></Field>
          <Field label="小数位"><input class="input" type="number" min="0" max="6" {...f('decimals', 1)} /></Field>
          <Field label="发送时机" wide><Toggle checked={c.onRelease} onChange={(v) => setC({ ...c, onRelease: v })} label="松开鼠标时才发送（否则拖动时实时发送，限速 60ms）" /></Field>
        </>}
        {c.type === 'toggle' && <>
          <Field label="打开时发送" wide><input class="input mono" {...f('cmdOn')} /></Field>
          <Field label="关闭时发送" wide><input class="input mono" {...f('cmdOff')} /></Field>
        </>}
        {c.type === 'value' && <>
          <Field label="绑定通道"><Select value={c.channel || ''} onChange={(v) => setC({ ...c, channel: v })} options={[['', '—'], ...engine.order.map((ch) => [ch.name, ch.alias || ch.name])]} /></Field>
          <Field label="单位"><input class="input" {...f('unit')} placeholder="mV / ℃ / rpm" /></Field>
          <Field label="小数位"><input class="input" type="number" min="0" max="6" {...f('decimals', 1)} /></Field>
          <Field label="报警阈值" hint="超出范围时数值变红"><div class="row"><input class="input" type="number" step="any" placeholder="下限" {...f('alarmLo', 1)} /><input class="input" type="number" step="any" placeholder="上限" {...f('alarmHi', 1)} /></div></Field>
        </>}
      </div>
    </Modal>
  );
}

// ---------------- settings ----------------
function PlotSettings({ paneId, cfg, engine, onClose }) {
  const set = (patch) => updatePlot(paneId, patch);
  const rules = cfg.rules || [];
  const setRule = (i, patch) => set({ rules: rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <Modal title="绘图设置" icon="activity" onClose={onClose} width={720}>
      <div class="form-grid">
        <Field label="数据协议" wide>
          <div class="proto-list">
            {PROTOCOLS.map(([k, l, d]) => <button class={`proto-opt ${cfg.protocol === k ? 'on' : ''}`} onClick={() => { set({ protocol: k }); engine.reset(); }}><b>{l}</b><span>{d}</span></button>)}
          </div>
        </Field>
        {cfg.protocol === 'justfloat'
          ? <Field label="终端显示"><Toggle checked={cfg.showBinary} onChange={(v) => set({ showBinary: v })} label="在终端中显示二进制帧（通常关闭）" /></Field>
          : <Field label="终端显示"><Toggle checked={cfg.hideData} onChange={(v) => set({ hideData: v })} label="在终端中隐藏已解析的数据行" /></Field>}
        {cfg.protocol === 'firewater' && <Field label="通道命名"><Seg value={cfg.namePrefix} onChange={(v) => { set({ namePrefix: v }); engine.reset(); }} options={[['index', 'I0, I1…'], ['tag', '前缀[0]…']]} /></Field>}
        {cfg.protocol === 'keyvalue' && <Field label="键名过滤" wide hint="留空提取全部；多个用逗号分隔，支持通配符，例如 V_*, temp, soc">
          <input class="input mono" value={cfg.kvFilter} onInput={(e) => set({ kvFilter: e.currentTarget.value })} placeholder="（全部）" /></Field>}
        {cfg.protocol === 'regex' && <Field label="正则规则" wide hint="每个捕获组是一个通道（多组时命名为 名称0、名称1…）；也可用命名捕获组 (?<rpm>-?\d+)">
          <div class="rules">
            {rules.map((r, i) => <div class="rule-row">
              <Toggle checked={r.enabled !== false} onChange={(v) => setRule(i, { enabled: v })} />
              <input class="input" style={{ width: 110 }} value={r.name} placeholder="名称" onInput={(e) => setRule(i, { name: e.currentTarget.value })} />
              <input class="input mono grow" value={r.pattern} placeholder="heartbeat:soc (\d+), mcu (\d+)" onInput={(e) => setRule(i, { pattern: e.currentTarget.value })} />
              <Btn icon="trash" kind="ghost" small onClick={() => set({ rules: rules.filter((_, j) => j !== i) })} />
            </div>)}
            <Btn small icon="plus" onClick={() => set({ rules: [...rules, { name: 'R' + rules.length, pattern: '', enabled: true }] })}>添加规则</Btn>
          </div>
        </Field>}
        <Field label="布局"><Seg value={cfg.layout} onChange={(v) => set({ layout: v })} options={[['top', '上方'], ['right', '右侧'], ['full', '仅绘图']]} /></Field>
        <Field label="线宽"><Seg value={cfg.lineWidth} onChange={(v) => set({ lineWidth: v })} options={[[1, '细'], [1.5, '中'], [2.5, '粗']]} /></Field>
        <Field label="数据点标记"><Toggle checked={cfg.markers} onChange={(v) => set({ markers: v })} label="在每个采样点画圆点" /></Field>
        <Field label="刷新率"><Seg value={cfg.fps} onChange={(v) => set({ fps: v })} options={[[15, '15'], [30, '30'], [60, '60 fps']]} /></Field>
        <Field label="缓冲点数 / 通道" hint="超出后丢弃最旧的数据（重置通道后生效）"><Select value={String(cfg.buffer)} onChange={(v) => set({ buffer: +v })} options={[['20000', '2 万'], ['100000', '10 万'], ['500000', '50 万'], ['2000000', '200 万']]} /></Field>
        <Field label="FFT 点数"><Select value={String(cfg.fftSize)} onChange={(v) => set({ fftSize: +v })} options={['256', '512', '1024', '2048', '4096', '8192', '16384']} /></Field>
        <Field label="频谱刻度"><Seg value={cfg.fftDb ? 'db' : 'lin'} onChange={(v) => set({ fftDb: v === 'db' })} options={[['db', 'dB'], ['lin', '线性']]} /></Field>
        <Field label="直方图分箱"><input class="input" type="number" min="5" max="200" value={cfg.histBins} onInput={(e) => set({ histBins: +e.currentTarget.value })} /></Field>
        <Field label="控件栏"><Toggle checked={cfg.showControls} onChange={(v) => set({ showControls: v })} label="显示按钮 / 滑块 / 数值控件" /></Field>
      </div>
      <h4 class="sub-title">操作提示</h4>
      <div class="shortcuts">
        {[['滚轮', '缩放 X 轴'], ['Ctrl/Shift+滚轮', '缩放 Y 轴'], ['拖动', '平移（自动暂停）'], ['Shift+拖动', '框选放大'], ['双击', '复位并恢复实时'], ['右键', '游标 / 导出 / 截图'], ['点击通道', '显示 / 隐藏'], ['点击色块', '改颜色']].map(([k, d]) => <div><kbd>{k}</kbd><span>{d}</span></div>)}
      </div>
    </Modal>
  );
}

// ---------------- export ----------------
async function exportCSV(engine, session) {
  if (!engine.order.length) return toast('没有数据可导出', 'warn');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const f = await nx.dialog.save({ defaultPath: `plot_${(session && session.name) || 'data'}_${stamp}.csv`.replace(/[\\/:*?"<>|]/g, '_'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (!f) return;
  await nx.file.write(f, engine.toCSV());
  toast('已导出 ' + f, 'ok', 4000);
}
async function savePNG(canvas, session) {
  const f = await nx.dialog.save({ defaultPath: `plot_${(session && session.name) || 'chart'}.png`.replace(/[\\/:*?"<>|]/g, '_'), filters: [{ name: 'PNG', extensions: ['png'] }] });
  if (!f) return;
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  await nx.file.write(f, new Uint8Array(await blob.arrayBuffer()));
  toast('已保存截图', 'ok');
}
async function copyPNG(canvas) {
  try {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('截图已复制到剪贴板', 'ok');
  } catch (e) { toast('复制失败: ' + e.message, 'error'); }
}
