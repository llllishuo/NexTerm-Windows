// GitHub helpers for NexTerm. Token is taken from the git credential helper (never printed).
//   node tools/github.mjs info
//   node tools/github.mjs release <tag> <notesFile> <asset...>
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const OWNER = 'llllishuo';
const REPO = 'NexTerm-Windows';
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;

function token() {
  try {
    const out = execFileSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    const pw = /^password=(.*)$/m.exec(out);
    if (pw) return pw[1].trim();
  } catch {}
  return process.env.GH_TOKEN || '';
}

const TOKEN = token();
if (!TOKEN) { console.error('no GitHub credential available'); process.exit(1); }
const H = { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'nexterm' };

const cmd = process.argv[2];

if (cmd === 'info') {
  const r = await fetch(API, { headers: H });
  const j = await r.json();
  if (!r.ok) { console.log('HTTP', r.status, JSON.stringify(j).slice(0, 300)); process.exit(1); }
  console.log(JSON.stringify({
    full_name: j.full_name, private: j.private, default_branch: j.default_branch,
    size_kb: j.size, permissions: j.permissions, html: j.html_url,
  }, null, 2));
  const rels = await (await fetch(`${API}/releases`, { headers: H })).json();
  console.log('releases:', Array.isArray(rels) ? rels.map((x) => `${x.tag_name}(${x.assets.length} assets)`).join(', ') || 'none' : rels.message);
}

if (cmd === 'release') {
  const tag = process.argv[3];
  const notesFile = process.argv[4];
  const assets = process.argv.slice(5);
  if (!tag) { console.error('usage: release <tag> <notesFile> <asset...>'); process.exit(1); }
  const body = notesFile && fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : tag;
  const name = /^v?([\d.]+)$/.test(tag) ? `NexTerm ${tag.replace(/^v/, '')}` : tag;

  let rel = null;
  const r = await fetch(`${API}/releases`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, target_commitish: 'main', name, body, draft: false, prerelease: false }),
  });
  const j = await r.json();
  if (r.ok) { rel = j; console.log('release created', rel.id, tag); }
  else if (r.status === 422 && /already_exists/.test(JSON.stringify(j))) {
    rel = await (await fetch(`${API}/releases/tags/${tag}`, { headers: H })).json();
    console.log('release exists', rel.id, tag);
  } else { console.error('release failed', r.status, JSON.stringify(j).slice(0, 400)); process.exit(1); }

  const existing = new Set((rel.assets || []).map((a) => a.name));
  for (const f of assets) {
    const name2 = path.basename(f);
    if (existing.has(name2)) { console.log(`${name2}: already attached`); continue; }
    const data = fs.readFileSync(f);
    const up = await fetch(`https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name2)}`, {
      method: 'POST',
      headers: { ...H, 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) },
      body: data,
    });
    const t = await up.text();
    console.log(`${name2}: HTTP ${up.status} ${up.ok ? 'ok' : t.slice(0, 300)}`);
  }
}
