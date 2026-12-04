(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const setVal = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const edit = async (baud) => {
    const s = __nx.getState().sessions.find((x) => x.name === 'serial-com12');
    __nx.actions.editSession(s);
    await sleep(300);
    [...document.querySelectorAll('.editor-nav button')][1].click();
    await sleep(200);
    const inp = document.querySelector('input[list="baud-list"]');
    setVal(inp, String(baud));
    await sleep(100);
    [...document.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.trim() === '保存').click();
    await sleep(400);
  };
  await edit(230400);
  const prompt = document.querySelector('.modal h3')?.textContent;
  [...document.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.includes('取消')).click();
  await sleep(300);
  await edit(115200);
  const prompt2 = document.querySelector('.modal h3')?.textContent;
  document.querySelector('.modal-foot .btn') && [...document.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.includes('取消')).click();
  await sleep(300);
  const s = __nx.getState().sessions.find((x) => x.name === 'serial-com12');
  return [prompt, prompt2, s.serial.baudRate, __nx.getState().panes[Object.keys(__nx.getState().panes)[0]].state];
})()
