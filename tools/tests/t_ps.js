(async () => {
  const st = __nx.getState();
  const t = st.tabs.find((x) => x.id === st.activeTab);
  const pid = t.activePane;
  nx.conn.input(pid, 'Write-Output "test motor err line, |COMM ok"; Get-ChildItem | Select -First 3\r');
  return [pid, st.panes[pid].state, st.panes[pid].session.protocol];
})()
