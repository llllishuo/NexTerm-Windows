(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  out.ports = (await nx.serialList()).map((p) => p.path);
  out.info = (await nx.info()).dataDir;
  __nx.quickConnect('powershell');
  await sleep(3000);
  const st = __nx.getState();
  const pid = st.tabs.find((t) => t.id === st.activeTab).activePane;
  nx.conn.input(pid, 'echo PACKAGED_OK\r');
  await sleep(1500);
  out.pty = __nx.views.get(pid).bufferText().includes('PACKAGED_OK');
  __nx.openSession({ name: 'ssh-pk', protocol: 'ssh', host: '127.0.0.1', port: 2222, username: 'test', auth: { useAgent: false } });
  await sleep(1500);
  out.sshPrompt = document.querySelector('.modal h3')?.textContent || 'none';
  return out;
})()
