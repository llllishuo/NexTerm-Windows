// Build a portable Windows folder: release/NexTerm-win-x64/NexTerm.exe (+ data/ created on first run)
import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
process.chdir(root);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const out = path.join(root, 'release', 'NexTerm-win-x64');
const app = path.join(out, 'resources', 'app');

console.log('> build renderer');
execSync('node build.mjs', { stdio: 'inherit' });

console.log('> copy electron runtime');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'node_modules', 'electron', 'dist'), out, { recursive: true });
fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'NexTerm.exe'));
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
// keep only Chinese / English UI locales
for (const f of fs.readdirSync(path.join(out, 'locales'))) if (!/^(zh-CN|en-US)\.pak$/.test(f)) fs.rmSync(path.join(out, 'locales', f));

console.log('> copy app');
fs.mkdirSync(app, { recursive: true });
for (const d of ['src/main', 'src/shared', 'dist', 'assets']) fs.cpSync(path.join(root, d), path.join(app, d), { recursive: true });
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({
  name: pkg.name, productName: 'NexTerm', version: pkg.version, description: pkg.description, main: pkg.main, dependencies: pkg.dependencies,
}, null, 2));

console.log('> copy production dependencies');
const list = execSync('npm ls --omit=dev --all --parseable', { encoding: 'utf8' }).trim().split(/\r?\n/).slice(1);
const nm = path.join(root, 'node_modules');
let n = 0;
for (const p of list) {
  const rel = path.relative(nm, p);
  if (rel.startsWith('..') || !rel) continue;
  if (rel === 'cpu-features' || rel === 'nan') continue; // optional ssh2 accel (unbuilt) / build-time only
  const dst = path.join(app, 'node_modules', rel);
  if (fs.existsSync(dst)) continue;
  fs.cpSync(p, dst, {
    recursive: true,
    filter: (src) => {
      const r = path.relative(p, src);
      if (r.startsWith('node_modules')) return false; // nested deps are copied separately
      if (/\.(pdb|md|map|ts|cc|cpp|h|gyp|gypi)$/i.test(src) && !/LICENSE/i.test(src)) return false;
      // drop prebuilds for other platforms and build intermediates
      if (/[\\/]prebuilds[\\/](?!win32-x64)[^\\/]+$/.test(src)) return false;
      if (/[\\/](deps|test|tests|docs|examples)$/.test(r) && !r.includes('prebuilds')) return false;
      return true;
    },
  });
  n++;
}
console.log(`  ${n} packages`);

console.log('> set exe icon & version');
try {
  execFileSync(path.join(nm, 'rcedit', 'bin', 'rcedit-x64.exe'), [
    path.join(out, 'NexTerm.exe'),
    '--set-icon', path.join(root, 'assets', 'icon.ico'),
    '--set-version-string', 'ProductName', 'NexTerm',
    '--set-version-string', 'FileDescription', 'NexTerm Terminal',
    '--set-version-string', 'CompanyName', 'NexTerm',
    '--set-version-string', 'OriginalFilename', 'NexTerm.exe',
    '--set-file-version', pkg.version, '--set-product-version', pkg.version,
  ], { stdio: 'inherit' });
} catch (e) { console.warn('rcedit failed:', e.message); }

fs.copyFileSync(path.join(root, 'README.md'), path.join(out, 'README.md'));
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`done: ${out}  (${(size(out) / 1048576).toFixed(0)} MB)`);
