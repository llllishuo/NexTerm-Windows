import * as esbuild from 'esbuild';
import fs from 'fs';

const watch = process.argv.includes('--watch');
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('src/renderer/index.html', 'dist/index.html');

const ctx = await esbuild.context({
  entryPoints: { renderer: 'src/renderer/main.jsx' },
  bundle: true,
  outdir: 'dist',
  platform: 'browser',
  format: 'iife',
  target: 'chrome130',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  loader: { '.js': 'jsx' },
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
});
if (watch) await ctx.watch();
else { await ctx.rebuild(); await ctx.dispose(); }
