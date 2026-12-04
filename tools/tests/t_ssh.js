(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (sel, t = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { const e = document.querySelector(sel); if (e) return e; await sleep(100); } return null; };
  const log = [];
  __nx.openSession({
    id: 'test_ssh', name: 'test-ssh', protocol: 'ssh', host: '127.0.0.1', port: 2222, username: 'test',
    auth: { savePassword: false, keyFile: '', useAgent: false },
    ssh: { keepalive: 30, forwards: [{ type: 'L', bindHost: '127.0.0.1', bindPort: 18022, destHost: '127.0.0.1', destPort: 2222, enabled: true }] },
  });
  // host key prompt
  let m = await waitFor('.modal');
  log.push('modal1: ' + (m && m.querySelector('h3').textContent));
  const fp = m && m.querySelector('.kv') ? m.querySelector('.kv').textContent : '';
  log.push(fp.slice(0, 90));
  [...m.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.includes('接受并保存')).click();
  await sleep(600);
  // password prompt (keyboard-interactive)
  m = await waitFor('.modal');
  log.push('modal2: ' + (m && m.querySelector('h3').textContent) + ' / ' + (m && m.querySelector('.ask-msg') ? m.querySelector('.ask-msg').textContent : ''));
  const inp = m.querySelector('input.input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'test123'); inp.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(50);
  m.querySelector('.modal-foot .btn.primary').click();
  await sleep(1500);
  const st = __nx.getState();
  const pid = st.tabs.find((t) => t.id === st.activeTab).activePane;
  log.push('state: ' + st.panes[pid].state);
  nx.conn.input(pid, 'hello nexterm\r');
  await sleep(300);
  nx.conn.input(pid, 'cols\r');
  await sleep(300);
  // SFTP
  const home = await nx.sftp.realpath(pid, '.');
  const list = await nx.sftp.list(pid, home);
  log.push('sftp ' + home + ': ' + list.map((f) => f.name + (f.dir ? '/' : '')).join(','));
  await nx.sftp.writeText(pid, '/etc/new.txt', 'written by nexterm');
  log.push('read back: ' + (await nx.sftp.readText(pid, '/etc/new.txt')));
  __nx.setState({ sidebarTab: 'sftp' });
  return log;
})()
