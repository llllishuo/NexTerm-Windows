'use strict';
// JavaScript script engine exposing a SecureCRT-like `crt` object.
// Scripts run in a vm context as an async function body, so `await` can be used:
//   crt.Screen.Send("fact read version\r");
//   await crt.Screen.WaitForString("version", 3);
const vm = require('vm');
const fs = require('fs');

class ScriptRunner {
  constructor({ getConn, allConns, prompt, notice, openSession }) {
    this.getConn = getConn; // (tabId) => Connection
    this.allConns = allConns;
    this.prompt = prompt;
    this.notice = notice;
    this.openSession = openSession;
    this.running = new Map();
  }

  run(code, tabId, name = 'script') {
    const runId = 'r' + Date.now().toString(36);
    let cancelled = false;
    const check = () => { if (cancelled) throw new Error('脚本已停止'); };
    const conn = () => { const c = this.getConn(tabId); if (!c) throw new Error('当前标签无连接'); return c; };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms)).then(check);
    const out = [];
    const crt = {
      Sleep: (ms) => sleep(ms),
      Screen: {
        Send: (s) => { check(); conn().send(String(s), { escapes: false }); return conn().sendQueue; },
        SendEsc: (s) => { check(); conn().send(String(s), { escapes: true }); return conn().sendQueue; },
        SendHex: (hex) => { check(); const b = String(hex).replace(/[^0-9a-f]/gi, '').match(/.{2}/g) || []; conn().inputBytes(b.map((h) => parseInt(h, 16))); },
        WaitForString: async (s, timeoutSec = 0) => { check(); const r = await conn().waitFor(s, timeoutSec * 1000); check(); return !r.timeout; },
        WaitForStrings: async (arr, timeoutSec = 0) => { check(); const r = await conn().waitFor(arr, timeoutSec * 1000); check(); return r.timeout ? 0 : r.index + 1; },
        ReadString: async (arr, timeoutSec = 0) => { check(); const r = await conn().waitFor(arr, timeoutSec * 1000); check(); return r.timeout ? '' : r.before; },
        get Synchronous() { return true; }, set Synchronous(_v) {},
      },
      Session: {
        get Connected() { const c = tabId && this._c(); return !!c && c.state === 'connected'; },
        _c: () => this.getConn(tabId),
        Connect: () => conn().connect(),
        Disconnect: () => conn().disconnect(),
        Log: (on, file) => (on ? conn().startLog(file) : conn().stopLog()),
        get Name() { const c = this._c(); return c ? c.session.name : ''; },
      },
      Dialog: {
        MessageBox: (msg, title = 'NexTerm') => this.prompt({ type: 'message', title, message: String(msg) }),
        Prompt: async (msg, title = 'NexTerm', def = '', secret = false) => {
          const r = await this.prompt({ type: 'text', title, message: String(msg), value: def, secret });
          return r ? r.value : '';
        },
      },
      SendToAll: (s) => { for (const c of this.allConns()) if (c.state === 'connected') c.send(String(s), { escapes: true }); },
      OpenSession: (name) => this.openSession(name),
      Print: (...a) => { const line = a.join(' '); out.push(line); this.notice(tabId, '[script] ' + line); },
    };
    const ctx = vm.createContext({ crt, console: { log: crt.Print, error: crt.Print }, setTimeout, clearTimeout });
    const p = (async () => {
      const fn = vm.runInContext(`(async () => {\n${code}\n})`, ctx, { filename: name, timeout: 2000 });
      return fn();
    })();
    const entry = { runId, name, tabId, cancel: () => { cancelled = true; } };
    this.running.set(runId, entry);
    this.notice(tabId, `▶ 运行脚本 ${name}`);
    p.then(() => this.notice(tabId, `■ 脚本结束 ${name}`), (e) => this.notice(tabId, `✖ 脚本 ${name}: ${e.message}`, 'error'))
      .finally(() => this.running.delete(runId));
    return runId;
  }

  runFile(file, tabId) {
    const code = fs.readFileSync(file, 'utf8');
    return this.run(code, tabId, require('path').basename(file));
  }

  stop(runId) {
    const e = this.running.get(runId);
    if (e) e.cancel();
  }
  stopAll() { for (const e of this.running.values()) e.cancel(); }
  list() { return [...this.running.values()].map(({ runId, name, tabId }) => ({ runId, name, tabId })); }
}

module.exports = { ScriptRunner };
