'use strict';
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.cache = new Map();
  }
  file(name) { return path.join(this.dir, name + '.json'); }
  get(name, def) {
    if (this.cache.has(name)) return this.cache.get(name);
    let v = def;
    try {
      const txt = fs.readFileSync(this.file(name), 'utf8');
      v = JSON.parse(txt);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        // keep a copy of a corrupt file instead of silently losing it
        try { fs.copyFileSync(this.file(name), this.file(name) + '.corrupt-' + Date.now()); } catch {}
      }
    }
    this.cache.set(name, v);
    return v;
  }
  set(name, value) {
    this.cache.set(name, value);
    const f = this.file(name);
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak'); } catch {}
    fs.renameSync(tmp, f);
    return true;
  }
}

// Secrets (passwords / passphrases) are encrypted with the OS keystore (DPAPI on Windows).
class Secrets {
  constructor(store, safeStorage) {
    this.store = store;
    this.safe = safeStorage;
  }
  _all() { return this.store.get('secrets', {}); }
  set(key, value) {
    const all = { ...this._all() };
    if (value == null || value === '') delete all[key];
    else if (this.safe && this.safe.isEncryptionAvailable()) all[key] = 'enc:' + this.safe.encryptString(value).toString('base64');
    else all[key] = 'b64:' + Buffer.from(value, 'utf8').toString('base64');
    this.store.set('secrets', all);
  }
  get(key) {
    const v = this._all()[key];
    if (!v) return '';
    try {
      if (v.startsWith('enc:')) return this.safe.decryptString(Buffer.from(v.slice(4), 'base64'));
      if (v.startsWith('b64:')) return Buffer.from(v.slice(4), 'base64').toString('utf8');
    } catch { return ''; }
    return '';
  }
  has(key) { return !!this._all()[key]; }
}

module.exports = { Store, Secrets };
