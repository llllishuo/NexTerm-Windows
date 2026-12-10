(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // close the bluetooth editor dialog if open
  document.querySelector('.modal-head .btn')?.click();
  await sleep(300);
  window.__nx.actions.openLanScan(2222);
  await sleep(1200);
  const dlgs = [...document.querySelectorAll('.lan-subnet b')].map((e) => e.textContent);
  // tick the /23 subnet and start
  const boxes = [...document.querySelectorAll('.lan-subnet input')];
  for (const b of boxes) if (!b.checked) { b.click(); }
  [...document.querySelectorAll('.modal-foot .btn')].find((x) => x.textContent.includes('开始扫描'))?.click();
  await sleep(4000);
  const rows = [...document.querySelectorAll('.lan-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim());
  const prog = document.querySelector('.lan-progress')?.textContent.replace(/\s+/g, ' ').trim();
  const footer = document.querySelector('.modal-foot span')?.textContent;
  return { subnets: dlgs, rows, prog, footer };
})()
