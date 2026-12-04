// Built-in terminal color schemes (16-color palette + fg/bg/cursor/selection)
const P = (s) => s.split(' ').map((c) => '#' + c);

export const BUILTIN_SCHEMES = {
  'NexTerm Dark': {
    background: '#0f1115', foreground: '#d6dbe4', cursor: '#7aa2ff', selection: '#2b3a5c',
    palette: P('1c1f26 f0717a 8bd17c e7c36a 6ea8fe c792ea 5fd3d0 c5cbd6 5c6370 ff8a92 a5e39a f5d68a 8fbcff dcaaf5 7fe6e3 ffffff'),
  },
  'NexTerm Light': {
    background: '#fbfbfd', foreground: '#2a2f3a', cursor: '#3b6cf6', selection: '#cfdcff',
    palette: P('2a2f3a d1343d 2f8a3e a96d00 2e62d9 8a3fb8 0f8a8a b7bcc6 6b7280 e5484d 3ba55c c98a00 4a7dff a35bd6 1aa3a3 e5e7eb'),
  },
  'Solarized Light': {
    background: '#fdf6e3', foreground: '#586e75', cursor: '#586e75', selection: '#eee8d5',
    palette: P('073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'),
  },
  'Solarized Dark': {
    background: '#002b36', foreground: '#93a1a1', cursor: '#93a1a1', selection: '#0a4555',
    palette: P('073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'),
  },
  'One Dark': {
    background: '#21252b', foreground: '#abb2bf', cursor: '#528bff', selection: '#3e4451',
    palette: P('282c34 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf 5c6370 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 ffffff'),
  },
  Dracula: {
    background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', selection: '#44475a',
    palette: P('21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff'),
  },
  Monokai: {
    background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0', selection: '#49483e',
    palette: P('272822 f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f8f8f2 75715e f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f9f8f5'),
  },
  Nord: {
    background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', selection: '#434c5e',
    palette: P('3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 4c566a bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4'),
  },
  'Tokyo Night': {
    background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', selection: '#33467c',
    palette: P('15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6 414868 f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff c0caf5'),
  },
  'Gruvbox Dark': {
    background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', selection: '#504945',
    palette: P('282828 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2'),
  },
  'GitHub Light': {
    background: '#ffffff', foreground: '#24292f', cursor: '#0969da', selection: '#ddf4ff',
    palette: P('24292f cf222e 116329 4d2d00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f'),
  },
  Campbell: {
    background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', selection: '#264f78',
    palette: P('0c0c0c c50f1f 13a10e c19c00 0037da 881798 3a96dd cccccc 767676 e74856 16c60c f9f1a5 3b78ff b4009e 61d6d6 f2f2f2'),
  },
  'Classic (黑底白字)': {
    background: '#000000', foreground: '#c0c0c0', cursor: '#c0c0c0', selection: '#444444',
    palette: P('000000 a00000 00a000 a0a000 0000a0 a000a0 00a0a0 c0c0c0 808080 ff0000 00ff00 ffff00 0000ff ff00ff 00ffff ffffff'),
  },
};

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

export function toXtermTheme(s) {
  const t = {
    background: s.background, foreground: s.foreground, cursor: s.cursor || s.foreground,
    cursorAccent: s.background, selectionBackground: s.selection || '#44475a',
  };
  const pal = s.palette || BUILTIN_SCHEMES['NexTerm Dark'].palette;
  NAMES.forEach((n, i) => {
    t[n] = pal[i];
    t['bright' + n[0].toUpperCase() + n.slice(1)] = pal[i + 8];
  });
  return t;
}

export function isDarkColor(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}
