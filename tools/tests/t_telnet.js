(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await __nx.quickConnect('telnet 127.0.0.1 2323');
  await sleep(1200);
  const st = __nx.getState();
  const pid = st.tabs.find((t) => t.id === st.activeTab).activePane;
  nx.conn.input(pid, 'hello telnet\r');
  await sleep(600);
  return __nx.views.get(pid).bufferText().split('\r\n').filter((l) => l.includes('server saw')).join(' | ') + ' // state=' + __nx.getState().panes[pid].state;
})()
