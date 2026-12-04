import { getState, updatePane, upsertSession } from '../state';
import { PlotEngine, engines } from './engine';

export function defaultPlot() {
  return {
    enabled: false, protocol: 'firewater', hideData: false, showBinary: false,
    layout: 'top', ratio: 0.55, view: 'wave', xMode: 'index', span: 1000, spanTime: 10000,
    lineWidth: 1.5, markers: false, buffer: 100000, fps: 30, stack: false,
    channels: {}, xyX: '', fftSize: 1024, fftDb: true, histBins: 40,
    kvFilter: '', rules: [], controls: [], legend: true, showControls: true, namePrefix: 'index',
  };
}

export function plotCfg(session) {
  return { ...defaultPlot(), ...((session && session.plot) || {}) };
}

const persistTimers = {};
export function updatePlot(paneId, patch) {
  const p = getState().panes[paneId];
  if (!p) return;
  const plot = { ...plotCfg(p.session), ...patch };
  const session = { ...p.session, plot };
  updatePane(paneId, { session });
  const eng = engines.get(paneId);
  if (eng) eng.setConfig(plot);
  // persist into the saved session (debounced)
  if (session.id && getState().sessions.some((s) => s.id === session.id)) {
    clearTimeout(persistTimers[paneId]);
    persistTimers[paneId] = setTimeout(() => {
      const cur = getState().panes[paneId];
      const saved = getState().sessions.find((s) => s.id === session.id);
      if (cur && saved) upsertSession({ ...saved, plot: cur.session.plot });
    }, 600);
  }
}

export function updateChannel(paneId, name, patch) {
  const p = getState().panes[paneId];
  if (!p) return;
  const cfg = plotCfg(p.session);
  updatePlot(paneId, { channels: { ...cfg.channels, [name]: { ...(cfg.channels[name] || {}), ...patch } } });
}

export function getEngine(paneId, create = true) {
  let e = engines.get(paneId);
  if (!e && create) {
    const p = getState().panes[paneId];
    e = new PlotEngine(plotCfg(p && p.session));
    engines.set(paneId, e);
  }
  return e || null;
}

export function togglePlot(paneId, on) {
  const p = getState().panes[paneId];
  if (!p) return;
  const cfg = plotCfg(p.session);
  const enabled = on ?? !cfg.enabled;
  updatePlot(paneId, { enabled });
  if (enabled) getEngine(paneId); else engines.delete(paneId);
}

// "{v}" / "%v" / "%f" / "%d" / "%x" placeholders in control commands
export function fillTemplate(tpl, v, decimals = 3) {
  return String(tpl || '')
    .replace(/\{v\}|%v|%f/g, () => (Number.isInteger(v) ? String(v) : v.toFixed(decimals)))
    .replace(/%d/g, () => String(Math.round(v)))
    .replace(/%x/g, () => (Math.round(v) >>> 0).toString(16).toUpperCase());
}
