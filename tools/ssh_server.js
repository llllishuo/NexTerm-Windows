// Test SSH server: user "test" / password "test123". Shell = fake prompt echo, SFTP rooted at tools/sftp_root.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { Server, utils } = require('ssh2');
const { OPEN_MODE, STATUS_CODE } = utils.sftp;

const ROOT = path.join(__dirname, 'sftp_root');
fs.mkdirSync(path.join(ROOT, 'etc'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'readme.txt'), 'hello from NexTerm test server\n');
fs.writeFileSync(path.join(ROOT, 'etc', 'app.conf'), 'baud=115200\nmode=test\n');
const keyFile = path.join(__dirname, 'host_ed25519');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, utils.generateKeyPairSync('ed25519').private);

const real = (p) => { const r = path.join(ROOT, path.posix.normalize('/' + p)); return r.startsWith(ROOT) ? r : ROOT; };
const attrs = (st) => ({ mode: st.mode, uid: 0, gid: 0, size: st.size, atime: st.atimeMs / 1000 | 0, mtime: st.mtimeMs / 1000 | 0 });

new Server({ hostKeys: [fs.readFileSync(keyFile)] }, (client) => {
  client.on('authentication', (ctx) => {
    if (ctx.method === 'password' && ctx.username === 'test' && ctx.password === 'test123') return ctx.accept();
    if (ctx.method === 'keyboard-interactive') {
      return ctx.prompt([{ prompt: 'Password: ', echo: false }], (ans) => (ans[0] === 'test123' ? ctx.accept() : ctx.reject()));
    }
    ctx.reject(['password', 'keyboard-interactive']);
  });
  client.on('ready', () => {
    client.on('tcpip', (accept, reject, info) => {
      const s = net.connect(info.destPort, info.destIP);
      s.on('connect', () => { const ch = accept(); s.pipe(ch).pipe(s); });
      s.on('error', () => reject());
    });
    client.on('session', (accept) => {
      const session = accept();
      let cols = 80;
      session.on('pty', (a, r, info) => { cols = info.cols; a && a(); });
      session.on('window-change', (a, r, info) => { cols = info.cols; a && a(); });
      session.on('shell', (a) => {
        const st = a();
        st.write('Welcome to NexTerm test SSH server\r\n\x1b[32mtest@box\x1b[0m:\x1b[34m~\x1b[0m$ ');
        let line = '';
        st.on('data', (d) => {
          for (const ch of d.toString()) {
            if (ch === '\r') {
              st.write('\r\n');
              if (line === 'exit') { st.exit(0); st.end(); return; }
              if (line === 'cols') st.write(`cols=${cols}\r\n`);
              else if (line) st.write(`you typed: ${line}\r\n`);
              line = '';
              st.write('\x1b[32mtest@box\x1b[0m:\x1b[34m~\x1b[0m$ ');
            } else if (ch === '\x7f') { if (line) { line = line.slice(0, -1); st.write('\b \b'); } }
            else { line += ch; st.write(ch); }
          }
        });
      });
      session.on('sftp', (a) => {
        const sftp = a();
        const handles = new Map(); let hid = 0;
        const H = (obj) => { const b = Buffer.alloc(4); b.writeUInt32BE(++hid); handles.set(hid, obj); return b; };
        const G = (b) => handles.get(b.readUInt32BE(0));
        const fail = (id, e) => sftp.status(id, e && e.code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE);
        sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: path.posix.normalize('/' + (p === '.' ? '' : p)), longname: '', attrs: {} }]));
        const statH = (id, p) => { try { sftp.attrs(id, attrs(fs.statSync(real(p)))); } catch (e) { fail(id, e); } };
        sftp.on('STAT', statH); sftp.on('LSTAT', statH);
        sftp.on('FSTAT', (id, h) => { const o = G(h); try { sftp.attrs(id, attrs(fs.fstatSync(o.fd))); } catch (e) { fail(id, e); } });
        sftp.on('OPENDIR', (id, p) => { try { const list = fs.readdirSync(real(p)); sftp.handle(id, H({ dir: real(p), list, done: false })); } catch (e) { fail(id, e); } });
        sftp.on('READDIR', (id, h) => {
          const o = G(h);
          if (!o || o.done) return sftp.status(id, STATUS_CODE.EOF);
          o.done = true;
          sftp.name(id, o.list.map((n) => { const st = fs.statSync(path.join(o.dir, n)); return { filename: n, longname: n, attrs: attrs(st) }; }));
        });
        sftp.on('OPEN', (id, p, flags) => {
          try {
            const mode = flags & OPEN_MODE.WRITE ? (flags & OPEN_MODE.APPEND ? 'a' : 'w') : 'r';
            sftp.handle(id, H({ fd: fs.openSync(real(p), mode) }));
          } catch (e) { fail(id, e); }
        });
        sftp.on('READ', (id, h, off, len) => {
          const o = G(h); const b = Buffer.alloc(len);
          const n = fs.readSync(o.fd, b, 0, len, off);
          if (!n) return sftp.status(id, STATUS_CODE.EOF);
          sftp.data(id, b.subarray(0, n));
        });
        sftp.on('WRITE', (id, h, off, data) => { const o = G(h); fs.writeSync(o.fd, data, 0, data.length, off); sftp.status(id, STATUS_CODE.OK); });
        sftp.on('CLOSE', (id, h) => { const o = G(h); if (o && o.fd != null) fs.closeSync(o.fd); handles.delete(h.readUInt32BE(0)); sftp.status(id, STATUS_CODE.OK); });
        sftp.on('MKDIR', (id, p) => { try { fs.mkdirSync(real(p)); sftp.status(id, STATUS_CODE.OK); } catch (e) { fail(id, e); } });
        sftp.on('RMDIR', (id, p) => { try { fs.rmdirSync(real(p)); sftp.status(id, STATUS_CODE.OK); } catch (e) { fail(id, e); } });
        sftp.on('REMOVE', (id, p) => { try { fs.unlinkSync(real(p)); sftp.status(id, STATUS_CODE.OK); } catch (e) { fail(id, e); } });
        sftp.on('RENAME', (id, a2, b2) => { try { fs.renameSync(real(a2), real(b2)); sftp.status(id, STATUS_CODE.OK); } catch (e) { fail(id, e); } });
        sftp.on('SETSTAT', (id) => sftp.status(id, STATUS_CODE.OK));
        sftp.on('FSETSTAT', (id) => sftp.status(id, STATUS_CODE.OK));
      });
    });
  });
  client.on('error', () => {});
}).listen(2222, '127.0.0.1', () => console.log('ssh test server on 2222'));
