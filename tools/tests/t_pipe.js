(async () => {
  const s = {
    id: 'test_pipe', name: 'FakeDevice(pipe)', protocol: 'pipe', pipe: { name: 'nexterm_test' },
    keywordSet: 'motor err', display: { timestamp: true, hex: false },
    log: { auto: true, file: '', timestamp: true, raw: false, append: true },
  };
  const st = __nx.getState();
  const saved = st.sessions.find((x) => x.id === 'test_pipe');
  __nx.openSession(saved || s);
  return 'opened';
})()
