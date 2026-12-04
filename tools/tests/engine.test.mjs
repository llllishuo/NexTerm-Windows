import { PlotEngine } from '../../src/renderer/plot/engine.js';
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };

// JustFloat: 3 channels, frames split across chunks, mixed with text
{
  const e = new PlotEngine({ protocol: 'justfloat' });
  const frame = (a) => { const b = new Uint8Array(a.length * 4 + 4); const dv = new DataView(b.buffer); a.forEach((v, i) => dv.setFloat32(i * 4, v, true)); b.set([0, 0, 0x80, 0x7f], a.length * 4); return b; };
  const parts = [];
  for (let k = 0; k < 50; k++) parts.push(frame([k, Math.sin(k), -k]));
  const text = new TextEncoder().encode('hello\r\n');
  const all = new Uint8Array([...parts.slice(0, 20).flatMap((p) => [...p]), ...text, ...parts.slice(20).flatMap((p) => [...p])]);
  let shown = [];
  for (let off = 0; off < all.length; off += 7) { const r = e.feedBinary(all.subarray(off, off + 7)); if (r) shown.push(...r); }
  assert(e.jfN === 3, 'justfloat detects 3 channels');
  assert(e.order.length === 3 && e.channels.get('I0').series.len >= 47, 'justfloat frames parsed: ' + e.channels.get('I0').series.len);
  assert(e.channels.get('I2').series.last() === -49, 'justfloat last value of I2 = -49');
  assert(new TextDecoder().decode(new Uint8Array(shown)).includes('hello'), 'text between frames is passed through');
  // channel count change 3 -> 2
  for (let k = 0; k < 6; k++) e.feedBinary(frame([100 + k, 200 + k]));
  assert(e.jfN === 2, 'justfloat switches to 2 channels after consistent frames');
}
// FireWater
{
  const e = new PlotEngine({ protocol: 'firewater', hideData: true });
  const out = e.feedText('samples: 1.1, 3.2, -0.6\n[I] log line here\n4,5,6\nV_bus:23817 mv,temp:25\npart');
  assert(e.channels.get('I0').series.len === 2 && e.channels.get('I2').series.last() === 6, 'firewater parses prefixed and bare lines');
  assert(out === '[I] log line here\nV_bus:23817 mv,temp:25\n', 'firewater hides only data lines: ' + JSON.stringify(out));
  assert(e.takePending() === 'part', 'partial line is held for later');
}
// Key-value from real device logs
{
  const e = new PlotEngine({ protocol: 'keyvalue' });
  e.feedText('[2162170]I|BMS  V_bus:23817 mv,temp:25,V_bat:28.000,I_bat:0.300,soc:60 ,chg=0x5\n');
  e.feedText('[2162028]I|MOTOR  motor_temp:f:8,-40; rx err 201=0x4 allow_cur:10.00,fast_th:4.00\n');
  const names = e.order.map((c) => c.name);
  assert(['V_bus', 'temp', 'V_bat', 'I_bat', 'soc', 'allow_cur', 'fast_th'].every((n) => names.includes(n)), 'keyvalue keys: ' + names.join(','));
  assert(e.channels.get('V_bat').series.last() === 28, 'V_bat = 28');
  const f = new PlotEngine({ protocol: 'keyvalue', kvFilter: 'V_*, soc' });
  f.feedText('[1]I|BMS  V_bus:1 mv,temp:25,V_bat:2,soc:60\n');
  assert(f.order.map((c) => c.name).join(',') === 'V_bus,V_bat,soc', 'keyvalue filter with wildcard');
}
// Regex rules
{
  const e = new PlotEngine({ protocol: 'regex', rules: [{ name: 'hb', pattern: 'heartbeat:soc (\\d+), mcu (\\d+)' }, { pattern: 'rpm=(?<rpm>-?\\d+)' }] });
  e.feedText('gw rx heartbeat:soc 2156, mcu 2155\nmotor rpm=-35 ok\n');
  assert(e.channels.get('hb0').series.last() === 2156 && e.channels.get('hb1').series.last() === 2155, 'regex capture groups -> hb0/hb1');
  assert(e.channels.get('rpm').series.last() === -35, 'regex named group -> rpm');
  const csv = e.toCSV();
  assert(csv.startsWith('\uFEFF序号,时间(ms),hb0,hb1,rpm'), 'CSV header VOFA+ style');
}
