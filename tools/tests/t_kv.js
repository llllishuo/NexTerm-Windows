(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const st = __nx.getState();
  const [pid, p] = Object.entries(st.panes).find(([, x]) => x.title === 'serial-com12');
  __nx.getState().tabs.forEach((t) => { if (JSON.stringify(t.root).includes(pid)) __nx.setState({ activeTab: t.id }); });
  const { updatePlot, togglePlot } = window.__plot;
  togglePlot(pid, true);
  updatePlot(pid, {
    protocol: 'keyvalue', xMode: 'time', spanTime: 60000, kvFilter: 'V_bus, temp, V_bat, I_bat, soc, allow_cur', layout: 'top', ratio: 0.6,
    controls: [
      { id: 'w1', type: 'value', label: '母线电压', channel: 'V_bus', unit: 'mV', decimals: 0 },
      { id: 'w2', type: 'value', label: '电池温度', channel: 'temp', unit: '℃', decimals: 1, alarmHi: 45 },
      { id: 'w3', type: 'button', label: '读版本', cmd: 'fact read version\\r\\n' },
    ],
  });
  await sleep(25000);
  const eng = window.__plot.engines.get(pid);
  return eng.order.map((c) => `${c.name}=${c.series.last()} (${c.series.len})`);
})()
