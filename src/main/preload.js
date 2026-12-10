'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (ch) => (cb) => {
  const fn = (_e, ...a) => cb(...a);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('nx', {
  info: inv('app:info'),
  reset: inv('app:reset'),
  store: { get: inv('store:get'), set: inv('store:set') },
  setTheme: inv('theme:set'),
  secrets: { set: inv('secrets:set'), has: inv('secrets:has') },
  knownHosts: { list: inv('knownhosts:list'), remove: inv('knownhosts:remove') },
  serialList: inv('serial:list'),
  dialog: { open: inv('dialog:open'), save: inv('dialog:save') },
  shell: { open: inv('shell:open'), show: inv('shell:show'), external: inv('shell:external') },
  file: { write: inv('file:write'), read: inv('file:read'), readBytes: inv('file:readBytes') },
  clipboard: { write: inv('clipboard:write'), read: inv('clipboard:read') },
  bt: {
    radio: inv('bt:radio'), known: inv('bt:known'), comports: inv('bt:comports'),
    scan: inv('bt:scan'), pair: inv('bt:pair'), services: inv('bt:services'),
    openSettings: inv('bt:settings'), onDevice: on('bt:device'),
  },
  lan: {
    subnets: inv('lan:subnets'), scan: inv('lan:scan'), stop: inv('lan:stop'),
    onResult: on('lan:result'), onProgress: on('lan:progress'),
  },
  pathForFile: (f) => (webUtils ? webUtils.getPathForFile(f) : f.path),
  importSecureCRT: inv('import:securecrt'),
  importGuess: inv('import:guess'),
  importVofa: inv('import:vofa'),
  conn: {
    open: inv('conn:open'),
    input: (id, s) => ipcRenderer.send('conn:input', id, s),
    bytes: (id, b) => ipcRenderer.send('conn:bytes', id, b),
    resize: (id, c, r) => ipcRenderer.send('conn:resize', id, c, r),
    send: inv('conn:send'),
    reconnect: inv('conn:reconnect'),
    disconnect: inv('conn:disconnect'),
    dispose: inv('conn:dispose'),
    update: inv('conn:update'),
    log: inv('conn:log'),
    stats: inv('conn:stats'),
    serial: inv('conn:serial'),
    onData: on('conn:data'),
    onState: on('conn:state'),
    onNotice: on('conn:notice'),
  },
  script: { run: inv('script:run'), runFile: inv('script:runFile'), stop: inv('script:stop'), list: inv('script:list') },
  xfer: { send: inv('xfer:send'), cancel: inv('xfer:cancel'), onProgress: on('xfer:progress') },
  sftp: {
    realpath: inv('sftp:realpath'), list: inv('sftp:list'), mkdir: inv('sftp:mkdir'), rename: inv('sftp:rename'),
    chmod: inv('sftp:chmod'), remove: inv('sftp:remove'), download: inv('sftp:download'), upload: inv('sftp:upload'),
    readText: inv('sftp:readText'), writeText: inv('sftp:writeText'), onProgress: on('sftp:progress'),
  },
  onPrompt: on('prompt:show'),
  replyPrompt: (id, result) => ipcRenderer.send('prompt:reply', id, result),
  onOpenSession: on('app:openSession'),
});
