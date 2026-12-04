'use strict';
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { Transport } = require('./transports');

function fingerprint(key) {
  return 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

class SshTransport extends Transport {
  open() {
    const { Client } = require('ssh2');
    const s = this.session;
    const conn = new Client();
    this.conn = conn;
    this.forwardServers = [];
    const secretKey = 'pw:' + s.id;
    let password = s.auth.savePassword ? this.ctx.secrets.get(secretKey) : '';
    let triedSaved = false;
    const hostLabel = `${s.host}:${s.port || 22}`;

    const cfg = {
      host: s.host,
      port: Number(s.port) || 22,
      username: s.username,
      readyTimeout: 20000,
      keepaliveInterval: (Number(s.ssh.keepalive) || 0) * 1000,
      keepaliveCountMax: 4,
      compress: !!s.ssh.compress,
      tryKeyboard: true,
      hostVerifier: (key, cb) => {
        const fp = fingerprint(key);
        const known = this.ctx.knownHosts.get(hostLabel);
        if (known === fp) return cb(true);
        this.ctx.prompt({
          type: 'hostkey', title: known ? '⚠ 主机密钥已变更！' : '未知主机密钥',
          host: hostLabel, fingerprint: fp, previous: known || null,
        }).then((r) => {
          if (r && r.accept) { if (r.save) this.ctx.knownHosts.set(hostLabel, fp); cb(true); } else cb(false);
        }, () => cb(false));
      },
    };

    // Build auth sequence: agent -> key -> keyboard-interactive -> password
    const methods = [];
    if (s.auth.useAgent && process.platform === 'win32') {
      cfg.agent = '\\\\.\\pipe\\openssh-ssh-agent';
    } else if (s.auth.useAgent && process.env.SSH_AUTH_SOCK) cfg.agent = process.env.SSH_AUTH_SOCK;
    if (cfg.agent) methods.push('agent');
    let privateKey = null;
    if (s.auth.keyFile) {
      try { privateKey = fs.readFileSync(s.auth.keyFile); methods.push('publickey'); }
      catch (e) { this.emit('notice', `无法读取私钥 ${s.auth.keyFile}: ${e.message}`); }
    }
    methods.push('keyboard-interactive', 'password');

    const askPassword = async (prompt) => {
      if (password && !triedSaved) { triedSaved = true; return password; }
      const r = await this.ctx.prompt({ type: 'password', title: `${s.username}@${hostLabel}`, message: prompt || '密码', allowSave: true });
      if (!r) throw new Error('cancelled');
      password = r.value;
      if (r.save) this.ctx.secrets.set(secretKey, r.value);
      return r.value;
    };

    let pending = methods.slice();
    cfg.authHandler = (remaining, partial, cb) => {
      const next = async () => {
        while (pending.length) {
          const m = pending.shift();
          if (remaining && !remaining.includes(m === 'agent' ? 'publickey' : m)) continue;
          if (m === 'agent') return cb({ type: 'agent', username: s.username, agent: cfg.agent });
          if (m === 'publickey') {
            let passphrase;
            const isEnc = /ENCRYPTED|aes\d+-ctr|bcrypt/.test(privateKey.toString('latin1').slice(0, 2000));
            if (isEnc) {
              passphrase = this.ctx.secrets.get('pp:' + s.id);
              if (!passphrase) {
                const r = await this.ctx.prompt({ type: 'password', title: '私钥口令', message: s.auth.keyFile, allowSave: true });
                if (!r) continue;
                passphrase = r.value;
                if (r.save) this.ctx.secrets.set('pp:' + s.id, passphrase);
              }
            }
            return cb({ type: 'publickey', username: s.username, key: privateKey, passphrase });
          }
          if (m === 'keyboard-interactive') {
            return cb({
              type: 'keyboard-interactive', username: s.username,
              prompt: (name, instructions, lang, prompts, finish) => {
                (async () => {
                  const answers = [];
                  for (const p of prompts) {
                    if (/pass/i.test(p.prompt) && !p.echo) answers.push(await askPassword(p.prompt));
                    else {
                      const r = await this.ctx.prompt({ type: 'text', title: name || '认证', message: (instructions ? instructions + '\n' : '') + p.prompt, secret: !p.echo });
                      if (!r) throw new Error('cancelled');
                      answers.push(r.value);
                    }
                  }
                  finish(answers);
                })().catch(() => finish([]));
              },
            });
          }
          if (m === 'password') {
            try { return cb({ type: 'password', username: s.username, password: await askPassword() }); }
            catch { return cb(false); }
          }
        }
        // retry password prompting a couple of times if server still accepts it
        if (remaining && remaining.includes('password') && (this.pwRetries = (this.pwRetries || 0) + 1) <= 2) {
          triedSaved = true;
          if (s.auth.savePassword) this.ctx.secrets.set(secretKey, '');
          pending = ['password'];
          return next();
        }
        cb(false);
      };
      next();
    };

    if (!s.username) {
      // ask username first
      this.ctx.prompt({ type: 'text', title: hostLabel, message: '用户名' }).then((r) => {
        if (!r) return this._closed('已取消');
        s.username = r.value; cfg.username = r.value; conn.connect(cfg);
      });
    }

    conn.on('ready', () => {
      conn.shell({ term: s.term.termType || 'xterm-256color', cols: this.cols || 120, rows: this.rows || 30 },
        { x11: s.ssh.x11 ? { single: false, screen: 0 } : undefined }, (err, stream) => {
          if (err) { this._closed('无法打开 shell: ' + err.message, err); return conn.end(); }
          this.stream = stream;
          stream.on('data', (d) => this.emit('data', d));
          stream.stderr.on('data', (d) => this.emit('data', d));
          stream.on('close', () => { conn.end(); });
          this._opened();
          this.setupForwards();
        });
    });
    conn.on('banner', (msg) => this.emit('data', Buffer.from(msg.replace(/\r?\n/g, '\r\n'))));
    conn.on('error', (e) => this._closed('SSH 错误: ' + (e.level === 'client-authentication' ? '认证失败' : e.message), e));
    conn.on('close', () => { this.teardownForwards(); this._closed('SSH 连接已关闭'); });
    conn.on('tcp connection', (info, accept, reject) => this.onRemoteForward(info, accept, reject));
    conn.on('x11', (info, accept, reject) => {
      const sock = net.connect(6000, '127.0.0.1');
      sock.on('connect', () => { const ch = accept(); sock.pipe(ch).pipe(sock); });
      sock.on('error', () => reject());
    });
    if (s.username) conn.connect(cfg);
  }

  // ---- Port forwarding: { type:'L'|'R'|'D', bindHost, bindPort, destHost, destPort, enabled } ----
  setupForwards() {
    for (const f of this.session.ssh.forwards || []) {
      if (f.enabled === false) continue;
      if (f.type === 'L' || f.type === 'D') this.startLocalForward(f);
      else if (f.type === 'R') {
        this.conn.forwardIn(f.bindHost || '127.0.0.1', Number(f.bindPort), (err) => {
          this.emit('notice', err ? `远程转发 ${f.bindPort} 失败: ${err.message}` : `远程转发 R:${f.bindPort} → ${f.destHost}:${f.destPort}`);
        });
      }
    }
  }
  startLocalForward(f) {
    const srv = net.createServer((sock) => {
      if (f.type === 'D') return this.socks(sock);
      this.conn.forwardOut(sock.remoteAddress || '127.0.0.1', sock.remotePort || 0, f.destHost, Number(f.destPort), (err, ch) => {
        if (err) return sock.destroy();
        sock.pipe(ch).pipe(sock);
        ch.on('error', () => sock.destroy()); sock.on('error', () => ch.close());
      });
    });
    srv.on('error', (e) => this.emit('notice', `本地转发 ${f.bindPort} 失败: ${e.message}`));
    srv.listen(Number(f.bindPort), f.bindHost || '127.0.0.1', () =>
      this.emit('notice', f.type === 'D' ? `SOCKS5 代理已监听 ${f.bindHost || '127.0.0.1'}:${f.bindPort}` : `本地转发 ${f.bindPort} → ${f.destHost}:${f.destPort}`));
    this.forwardServers.push(srv);
  }
  socks(sock) {
    // minimal SOCKS5 (no-auth, CONNECT)
    sock.once('data', (hello) => {
      if (hello[0] !== 5) return sock.destroy();
      sock.write(Buffer.from([5, 0]));
      sock.once('data', (req) => {
        if (req[1] !== 1) { sock.end(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0])); return; }
        let host, off;
        if (req[3] === 1) { host = [...req.subarray(4, 8)].join('.'); off = 8; }
        else if (req[3] === 3) { const l = req[4]; host = req.subarray(5, 5 + l).toString(); off = 5 + l; }
        else if (req[3] === 4) { host = req.subarray(4, 20).toString('hex').match(/.{4}/g).join(':'); off = 20; }
        else return sock.destroy();
        const port = req.readUInt16BE(off);
        this.conn.forwardOut('127.0.0.1', 0, host, port, (err, ch) => {
          if (err) { sock.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0])); return; }
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          sock.pipe(ch).pipe(sock);
          ch.on('error', () => sock.destroy()); sock.on('error', () => ch.close());
        });
      });
    });
    sock.on('error', () => {});
  }
  onRemoteForward(info, accept, reject) {
    const f = (this.session.ssh.forwards || []).find((x) => x.type === 'R' && Number(x.bindPort) === info.destPort);
    if (!f) return reject();
    const sock = net.connect(Number(f.destPort), f.destHost || '127.0.0.1');
    sock.on('connect', () => { const ch = accept(); sock.pipe(ch).pipe(sock); });
    sock.on('error', () => reject());
  }
  teardownForwards() {
    for (const s of this.forwardServers || []) { try { s.close(); } catch {} }
    this.forwardServers = [];
  }

  // ---- SFTP ----
  sftp() {
    if (this._sftp) return Promise.resolve(this._sftp);
    return new Promise((res, rej) => this.conn.sftp((err, sftp) => {
      if (err) return rej(err);
      this._sftp = sftp; sftp.on('close', () => { this._sftp = null; }); res(sftp);
    }));
  }

  write(buf) { if (this.stream && this.stream.writable) this.stream.write(buf); }
  resize(c, r) { this.cols = c; this.rows = r; if (this.stream) try { this.stream.setWindow(r, c, 0, 0); } catch {} }
  close() { this.teardownForwards(); if (this.conn) this.conn.end(); else this._closed(); }
}

module.exports = { SshTransport, fingerprint };
