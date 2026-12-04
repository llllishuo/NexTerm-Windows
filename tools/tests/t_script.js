(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  __nx.openSession({ id: 'test_pipe2', name: 'FakeDevice', protocol: 'pipe', pipe: { name: 'nexterm_test' }, keywordSet: 'motor err' });
  await sleep(1500);
  const st = __nx.getState();
  const pid = st.tabs.find((t) => t.id === st.activeTab).activePane;
  log.push('state ' + st.panes[pid].state);
  // 1) script engine: SecureCRT-like crt API
  const code = `
    crt.Screen.Send("fact read version\\r");
    const ok = await crt.Screen.WaitForString("version:", 3);
    const v = await crt.Screen.ReadString(["\\r\\n", "\\n"], 3);
    crt.Print("WaitForString=" + ok + " version=" + v.trim());
  `;
  await nx.script.run(pid, code, 'test-script');
  await sleep(1500);
  // 2) XMODEM-1K send: create a 5000-byte test file
  const bytes = new Uint8Array(5000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) & 255;
  const f = 'D:\\SecureCRT_Portable_topband\\NexTerm\\tools\\xm_src.bin';
  await nx.file.write(f, bytes);
  nx.conn.input(pid, 'rx\r');
  await sleep(300);
  const t0 = Date.now();
  try { await nx.xfer.send(pid, 'xmodem1k', [f]); log.push('xmodem ok in ' + (Date.now() - t0) + 'ms'); }
  catch (e) { log.push('xmodem ERR ' + e.message); }
  await sleep(800);
  const v = __nx.views.get(pid);
  log.push(v.bufferText().split('\r\n').filter((l) => /script|WaitFor|xmodem/.test(l)).join(' | '));
  return log;
})()
