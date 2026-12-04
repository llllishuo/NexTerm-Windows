(async () => {
  const st = __nx.getState();
  const pipe = Object.values(st.panes).find((p) => p.session.protocol === 'pipe');
  const ps = { name: 'PowerShell', protocol: 'local', local: { shell: 'powershell.exe', args: '-NoLogo', cwd: '' } };
  __nx.openSession(ps, { split: 'row' });
  await new Promise((r) => setTimeout(r, 1200));
  __nx.openSession(ps, { split: 'col' });
  await new Promise((r) => setTimeout(r, 1500));
  return Object.keys(__nx.getState().panes).length;
})()
