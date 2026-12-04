(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // high-rate JustFloat: 8 channels @ 5000 frames/s
  const s = { name: 'JF 高速', protocol: 'demo', demo: { proto: 'justfloat', rate: 5000, channels: 8, freq: 5, amp: 1, noise: 0.02 }, plot: { enabled: true, protocol: 'justfloat', xMode: 'time', spanTime: 2000 } };
  __nx.openSession(s);
  await sleep(4000);
  const st = __nx.getState();
  const pid = st.tabs.find((t) => t.id === st.activeTab).activePane;
  const v = __nx.views.get(pid);
  const text = v.bufferText();
  return { state: st.panes[pid].state, termChars: text.length, termHead: text.slice(0, 160).replace(/\r\n/g, ' | ') };
})()
