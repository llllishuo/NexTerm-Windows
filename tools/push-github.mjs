// Mirror this repo to GitHub. GitHub rejects any file > 100 MiB, so the installer binaries are
// stripped from the history here; they are published as GitHub Release assets instead.
//   node tools/push-github.mjs [remote-url]
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const URL_GH = process.argv[2] || 'https://github.com/llllishuo/NexTerm-Windows.git';
const LARGE = ['release/NexTerm-Setup-1.0.0-x64.exe', 'release/NexTerm-1.0.0-x64-portable.exe'];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nexterm-gh-'));

const git = (args, opts = {}) => execFileSync('git', args, { cwd: opts.cwd || TMP, stdio: opts.stdio || 'inherit', env: { ...process.env, FILTER_BRANCH_SQUELCH_WARNING: '1', GIT_TERMINAL_PROMPT: opts.prompt ?? '0' } });
const out = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();

try {
  console.log('> clone ' + SRC);
  git(['clone', '--no-hardlinks', '-q', SRC, TMP], { cwd: os.tmpdir() });
  console.log('> strip installer binaries from history');
  const rmArgs = LARGE.map((f) => `"${f}"`).join(' ');
  git(['filter-branch', '-f', '--index-filter', `git rm -r --cached --ignore-unmatch --quiet ${rmArgs}`, '--prune-empty', '--', '--all']);

  // safety: refuse to push if anything is still above GitHub's 100 MiB limit
  const listing = out(['rev-list', '--objects', '--all']);
  const big = spawnSync('git', ['cat-file', '--batch-check=%(objecttype) %(objectsize) %(rest)'], { cwd: TMP, input: listing, encoding: 'utf8' }).stdout
    .split('\n').map((l) => l.match(/^(\w+) (\d+) ?(.*)$/)).filter((m) => m && m[1] === 'blob' && Number(m[2]) > 100 * 1024 * 1024);
  if (big.length) { console.error('!! still oversized:', big.map((m) => m[3] + ' ' + m[2]).join(', ')); process.exit(1); }

  console.log('> push to ' + URL_GH);
  git(['remote', 'set-url', 'origin', URL_GH], { cwd: TMP, stdio: 'ignore' }).toString?.();
  try { git(['remote', 'remove', 'origin'], { cwd: TMP, stdio: 'ignore' }); } catch {}
  git(['remote', 'add', 'origin', URL_GH]);
  git(['push', '-f', '-u', 'origin', 'main:main'], { prompt: '0' });
  console.log('done: ' + out(['log', '--oneline', '-n', '3'], TMP));
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
