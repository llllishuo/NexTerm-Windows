// Create a Codeberg/Forgejo release and upload installer assets.
// usage: NX_TOKEN=... node tools/create-release.mjs
import fs from 'fs';
import path from 'path';

const TOKEN = process.env.NX_TOKEN;
const API = 'https://codeberg.org/api/v1/repos/cargo/NexTerm-Windows';
if (!TOKEN) { console.error('NX_TOKEN required'); process.exit(1); }

const headers = { Authorization: 'token ' + TOKEN };
const body = {
  tag_name: 'v1.0.0',
  target_commitish: 'main',
  name: 'NexTerm 1.0.0',
  body: [
    'Windows x64 安装包与便携版。',
    '',
    '- **NexTerm-Setup-1.0.0-x64.exe** — NSIS 安装程序：可选安装目录、创建开始菜单与桌面快捷方式、含卸载程序',
    '- **NexTerm-1.0.0-x64-portable.exe** — 单文件便携版，双击即用',
    '',
    '未做代码签名，首次运行若出现 SmartScreen 提示，请选择「更多信息 → 仍要运行」。',
  ].join('\n'),
};
let rel;
const r = await fetch(`${API}/releases`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const j = await r.json();
if (r.ok) { rel = j; console.log('release created id=' + j.id + ' tag=' + j.tag_name); }
else if (r.status === 409) {
  const list = await (await fetch(`${API}/releases?limit=10`, { headers })).json();
  rel = list.find((x) => x.tag_name === 'v1.0.0');
  console.log('release exists id=' + rel.id);
} else { console.error('release failed', r.status, JSON.stringify(j).slice(0, 400)); process.exit(1); }

for (const f of ['release/NexTerm-1.0.0-x64-portable.exe', 'release/NexTerm-Setup-1.0.0-x64.exe']) {
  const name = path.basename(f);
  const bytes = fs.readFileSync(f);
  const fd = new FormData();
  fd.append('attachment', new Blob([bytes], { type: 'application/vnd.microsoft.portable-executable' }), name);
  const up = await fetch(`${API}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', headers, body: fd });
  const txt = await up.text();
  console.log(`${name}: HTTP ${up.status} ${up.ok ? 'ok' : txt.slice(0, 300)}`);
}
