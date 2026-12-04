(async () => {
  const st = __nx.getState();
  const tab = st.tabs.find((x) => x.id === st.activeTab);
  const pid = tab.activePane;
  const { setDisplay } = await Promise.resolve({ setDisplay: null });
  // toggle HEX on the pipe pane via keyboard shortcut Ctrl+Shift+H
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', ctrlKey: true, shiftKey: true, bubbles: true }));
  await new Promise((r) => setTimeout(r, 1200));
  // split: clone powershell to the right of the pipe pane
  const ps = Object.entries(__nx.getState().panes).find(([, p]) => p.session.protocol === 'local');
  __nx.openSession(ps[1].session, { split: 'row' });
  await new Promise((r) => setTimeout(r, 1500));
  return Object.keys(__nx.getState().panes).length;
})()
