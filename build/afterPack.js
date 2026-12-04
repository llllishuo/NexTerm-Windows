// electron-builder afterPack hook: trim payload that NexTerm never uses.
const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  const appOut = context.appOutDir;
  const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} };
  const walk = (dir, fn) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, fn); else fn(p, e.name);
    }
  };

  // WebGPU shader compiler (Dawn) — NexTerm only uses WebGL
  rm(path.join(appOut, 'dxcompiler.dll'));
  rm(path.join(appOut, 'd3dcompiler_47.dll.bak'));

  const app = path.join(appOut, 'resources', 'app.asar.unpacked', 'node_modules');
  // other platforms' native binaries
  walk(app, (p, name) => {
    const n = p.replace(/\\/g, '/');
    if (/\/node-pty\/prebuilds\/(darwin|win32-arm64|linux|android)/.test(n)) return rm(p);
    if (/\/node-pty\/third_party\/conpty\/[^/]+\/(win10-arm64)/.test(n)) return rm(p);
    if (/\/@serialport\/bindings-cpp\/prebuilds\/(?!win32-x64)/.test(n)) return rm(p);
    if (/\.(pdb|map)$/i.test(name)) return rm(p);
    if (/\/ssh2\/(test|examples|docs)\//.test(n)) return rm(p);
    if (/\/cpu-features\//.test(n)) return rm(p);
  });
  await new Promise((r) => setTimeout(r, 100));
};
