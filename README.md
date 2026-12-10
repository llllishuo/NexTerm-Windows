# NexTerm

现代化的串口 / SSH / Telnet 终端 + **波形绘图仪**。按 SecureCRT 的功能集实现终端部分（Electron + xterm.js），
按 VOFA+ 的功能集实现绘图部分，并能直接导入两者的现有配置。

- 终端：导入 SecureCRT 的会话、命令管理器、关键字高亮、配色方案
- 绘图：兼容 VOFA+ 的 **FireWater / JustFloat** 协议，可导入 VOFA+ 的命令、通道设置、发送记录

> 实现方式说明：没有反编译或复用 SecureCRT / VOFA+ 的任何二进制代码。功能对标来自它们的公开行为和明文配置格式
> （SecureCRT 的 `*.ini`、VOFA+ 的 `*.json`），以保证与你现有配置兼容。

![波形绘图](docs/screenshot-plot.png)

![FireWater 多通道](docs/screenshot-firewater.png)

## 安装 / 运行

**直接下载**（[GitHub Releases](https://github.com/llllishuo/NexTerm-Windows/releases)）：

| 方式 | 说明 |
|---|---|
| **安装版**（推荐） | `NexTerm-Setup-1.1.0-x64.exe`，可自选安装目录、创建开始菜单与桌面快捷方式、带卸载程序 |
| **便携版** | `NexTerm-1.1.0-x64-portable.exe`，单个 exe，双击即用，数据存在同目录 `data\` |

安装包不进 git（GitHub 单文件上限 100 MiB），只作为 Release 附件发布；`npm run dist` 可在本地重新生成。

| 源码方式 | 命令 |
|---|---|
| 源码运行 | `npm start`（会先构建再启动） |
| 安装版 + 便携版 | `npm run dist` → `release\` |
| 免安装文件夹版 | `npm run pack` → `release\NexTerm-win-x64\` |

> 从带 `ELECTRON_RUN_AS_NODE=1` 环境变量的终端启动时，需先 `Remove-Item Env:\ELECTRON_RUN_AS_NODE`。

数据目录：安装版与便携版都把会话、设置、日志、加密密码存在程序目录下的 `data\`（无需管理员权限即可写入）。

## 功能一览

**连接协议**
- **串口**：任意波特率（含 1382400 / 1500000 等非标）、5–8 数据位、None/Odd/Even/Mark/Space、1/1.5/2 停止位、RTS/CTS、XON/XOFF；
  DTR/RTS 状态栏实时切换，CTS/DSR/DCD 输入线指示，发送 Break；拔出 USB 后可自动重连
- **蓝牙（经典 SPP）**：扫描附近设备（经典 + BLE，含信号强度/配对状态）、**在程序内配对**（固定 PIN 模块一键配对）、
  自动识别配对后 Windows 分配的 **SPP 虚拟串口**并直接收发；一键打开系统蓝牙设置用于添加其它设备。
  （BLE 的 GATT 收发暂未实现，界面会明确提示，请用经典蓝牙串口模块）
- **SSH2**：密码 / 键盘交互 / 公钥（OpenSSH、PEM、PPK，加密私钥口令）/ OpenSSH Agent；主机指纹确认与变更告警；
  Keepalive、压缩、X11；**端口转发** L 本地 / R 远程 / D 动态 SOCKS5；**SFTP 文件浏览器**（上传/下载/拖拽上传/在线编辑/改名/权限/删除）
- **Telnet**（BINARY/ECHO/SGA/TTYPE/NAWS 协商）、**Raw TCP**、**UDP**、**TCP 服务端**、**命名管道**（虚拟机串口）、
  **本地 Shell**（PowerShell/cmd/WSL/Git Bash，ConPTY）、**演示信号源**（无硬件测试绘图）

**局域网发现**
- **扫描局域网 SSH**：自动列出本机网段（可选 /23 等大网段，或填 `192.168.1.10-60` 自定义范围），
  并发 TCP 探测 + 读取服务横幅，用 `SSH-2.0-…` 确认主机并显示版本与延迟；764 个地址约 2.5 秒
- 结果可**一键连接**（自动建 SSH 会话）或**存为会话**；右键可复制 IP/横幅、改走 Telnet；只读探测，不发送协议数据

**波形绘图（VOFA+ 兼容）**
- 协议：**FireWater**（文本 `name:1.0,2.5,-3\n`）、**JustFloat**（小端 float 数组 + 帧尾 `00 00 80 7F`，通道数自动识别）、
  **键值提取**（直接从普通日志里抓 `key:数值` / `key=数值`，支持 `V_*,temp` 过滤）、**自定义正则**
- 视图：波形、**XY 散点**、柱状、**频谱（FFT + 峰值频率）**、直方图（μ/σ）
- 波形：每像素 min/max 抽取（10 万点仍流畅）、**分轨显示**（各通道独立缩放，量级差异大时必备）、自动/手动 Y 轴、
  实时跟随/暂停、滚轮缩放、拖动平移、Shift 框选放大、双击复位
- 交互：**十字光标**读数、**A/B 测量游标**（Δx、1/Δx 频率、各通道 ΔY）
- 通道：颜色、显示名、显隐、缩放/偏移、min/max/avg 实时统计
- **控件栏**：按钮（发命令）、滑块（`{v}` 参数化命令，拖动实时发送/松开发送）、开关（开/关两条命令）、
  数值显示（绑定通道、单位、报警阈值变红）
- 导出：**CSV**（VOFA+ 同款 `序号,时间(ms),通道…` 格式）、PNG 截图、复制到剪贴板
- 数据与终端分离：JustFloat/已解析的数据行可不在终端里刷屏；绘图面板可停靠上方/右侧/全屏

**终端**
- xterm-256color / TrueColor、WebGL 渲染、Unicode 11 宽字符；UTF-8 / GBK / GB18030 / Big5 / Shift-JIS / EUC-KR 编码
- 多标签（拖动排序、颜色标识、未读提示）+ **任意分屏**（左右/上下嵌套，拖动调整比例）
- **关键字高亮**：普通/正则、整行着色、背景色，命中位置在滚动条上显示标记
- **行首时间戳**、**HEX 收发视图**（按宽度自适应 4/8/16/32 字节每行，RX/TX 区分颜色）
- 换行模式（LF→CRLF，修复设备只发 `\n` 时的阶梯文字）、回车发送 CR/LF/CRLF、退格 DEL/BS、本地回显
- 查找（大小写/全字/正则）、选中即复制、**右键菜单**（可在设置里改为右键直接粘贴）、多行粘贴确认、
  Ctrl+滚轮缩放、保存回滚缓冲区
- 12 套内置配色 + 导入的 SecureCRT 配色，深色/浅色/跟随系统界面主题，可自选强调色

**发送与自动化**
- **命令管理器**（侧栏）：分组、拖动排序、单击发送、Shift+单击发送到全部会话；文本（转义）、HEX、JS 脚本三种类型
- **底部按钮栏**：任选一个命令分组作为按钮栏（对应 SecureCRT Button Bar）
- **快速发送栏**（对应 Chat Window / VOFA+ 收发面板）：多行、历史（↑↓）、TXT/HEX、行尾选择、发送到当前/全部会话、**定时循环发送**
- 行发送延迟 / 字符发送延迟；连接后自动发回车；**登录脚本**（等待 → 发送，多步）；断线**自动重连**
- 转义：`\r \n \t \b \e \0 \\ \xHH`、`\p`（暂停 1 秒）、`\p{500}`（暂停 500ms）
- 文件传输：**ZMODEM**（远端 `sz`/`rz` 自动识别）、**XMODEM-1K / YMODEM** 发送（Bootloader 刷机）、发送文本文件
- **脚本**（JavaScript，SecureCRT 风格 API），见下文

**日志**
- 连接时自动记录或手动开关（状态栏 / Ctrl+Shift+G）；文件名模板 `%S %H %Y %M %D %h %m %s %t`
- 每行毫秒时间戳、过滤 ANSI 控制码（可选原始日志）、追加写入

**会话管理**
- 多级文件夹、搜索（名称/主机/COM 口/备注）、收藏、最近使用、拖动移动、复制、批量连接整个文件夹
- 欢迎页实时显示检测到的串口，点一下即可打开；另有「扫描局域网」入口
- **命令面板** Ctrl+Shift+P / 快速连接 Ctrl+Shift+T：直接输入 `COM3 115200`、`COM5 921600 8N1`、
  `ssh root@10.0.0.1:2222`、`telnet host 23`、`udp 1347`、`server 1346`、`powershell`、`demo justfloat 2000`、
  `bt`（蓝牙会话）、`lan`（局域网扫描）
- 密码使用 Windows DPAPI 加密保存；导出 / 导入 JSON；启动时恢复上次打开的标签

## 从 VOFA+ 导入

菜单 → **从 VOFA+ 导入**。自动读取 `%LOCALAPPDATA%\vofa+\<版本>\context\`：

| VOFA+ | NexTerm |
|---|---|
| `vofa+.cmds.json`（命令树，`cmd_hex` 字节流） | 命令管理器分组 `VOFA+/…`（自动转成带转义的文本，非文本则保留 HEX） |
| `tx_rx_zone.send_record_model`（发送历史） | 命令分组 `VOFA+/发送记录` |
| `config.json` 的 `settingsPanel`（通道名、颜色、缩放、偏移） | 绘图通道设置 |
| `config.json` 的 `pal`（协议 + 串口/UDP/TCP 参数） | 新建同名会话（如 `VOFA+ COM11 460800`），已勾选“连接时打开绘图” |
| `tabviews.json` 的画布控件 | 未导入（NexTerm 的控件在绘图面板底部重新添加） |

## 从 SecureCRT 导入

菜单 → **从 SecureCRT 导入**（或欢迎页卡片）。程序会自动定位 `..\SecureCRT_Portable\Data\settings\config`
或 `%APPDATA%\VanDyke\Config`，预览后导入：

| SecureCRT | NexTerm |
|---|---|
| `Sessions\*.ini`（Serial / SSH2 / Telnet / Raw / Local Shell / Named Pipe） | 会话（保留目录结构；COM 口、波特率、校验、停止位、流控、DTR/RTS、编码、行延迟、Newline Mode、自动日志、关键字集、配色） |
| `Commands\<分组>\__Commands__.ini` | 命令管理器（分组顺序取自 `__FolderData__.ini`） |
| `ButtonBarV5.ini` | 命令分组 “按钮栏/…” |
| `Keywords\*.ini` | 关键字集（颜色、大小写、整行模式） |
| `Global.ini` 中的 Color Schemes + ANSI Palettes | 配色方案 |

SecureCRT 的 KnownHosts 密钥格式不兼容，首次 SSH 连接时会重新确认指纹。

## 快捷键

| 快捷键 | 功能 | 快捷键 | 功能 |
|---|---|---|---|
| Ctrl+Shift+P | 命令面板 | Ctrl+Shift+T | 快速连接 |
| Ctrl+Shift+N | 新建会话 | Ctrl+Shift+W | 关闭标签 |
| Ctrl+Tab / Ctrl+PgDn | 下一个标签 | Alt+1…9 | 第 N 个标签 |
| Ctrl+Shift+D / E | 向右 / 向下分屏 | Ctrl+Alt+方向键 | 在分屏间切换 |
| Ctrl+Shift+F | 查找 | Ctrl+Shift+L | 清屏 |
| Ctrl+Shift+R | 重新连接 | Ctrl+Shift+G | 日志开关 |
| Ctrl+Shift+H | HEX 显示 | Ctrl+Shift+K | 时间戳 |
| **Ctrl+Shift+J** | **绘图 / 波形开关** | Ctrl+B | 侧栏 |
| Ctrl+Shift+C / V | 复制 / 粘贴 | Ctrl+, | 设置 |
| F11 | 全屏 | | |

绘图面板内：滚轮缩放 X 轴、Ctrl/Shift+滚轮缩放 Y 轴、拖动平移、Shift+拖动框选放大、双击复位、右键菜单（游标/导出/截图）。

## 单片机 / 设备端发送格式

```c
/* FireWater：一行一次，遇到 \n 才出图 */
printf("ch0,ch1,ch2\n");                       // 或 printf("tag:%f,%f\n", a, b);
printf("%.3f,%.3f,%.3f\n", a, b, c);

/* JustFloat：小端 float 数组 + 帧尾 00 00 80 7F，通道数自动识别 */
float f[4] = {a, b, c, d};
uint8_t tail[4] = {0x00, 0x00, 0x80, 0x7f};
write(fd, f, sizeof(f)); write(fd, tail, 4);
```

不想改固件也可以：把绘图协议选 **键值提取**，直接画日志里的 `V_bus:23817 mv,temp:25,soc:60`。

## 脚本 API


脚本是一段异步 JavaScript（可以直接用 `await`），通过 菜单 → 运行脚本 执行，或作为 “脚本 (JS)” 类型的命令按钮：

```js
crt.Screen.Send("fact enter test_mode\r");
if (await crt.Screen.WaitForString("OK", 3)) {           // 超时秒数，返回 true/false
  crt.Screen.Send("fact read version\r");
  const v = await crt.Screen.ReadString(["\r\n"], 3);    // 读取到指定字符串之前的内容
  crt.Print("版本:", v.trim());
}
const i = await crt.Screen.WaitForStrings(["PASS", "FAIL"], 10); // 返回命中序号(1起)，超时 0
crt.Screen.SendHex("AA 55 01 0D");
await crt.Sleep(500);
crt.SendToAll("logcfg -g off\r");                         // 发送到所有已连接标签
const name = await crt.Dialog.Prompt("输入 SN", "烧录");
crt.Session.Log(true);                                    // 开始日志
```

## 目录结构

```
src/main       主进程：串口/SSH/Telnet/Raw/UDP/TCP服务端/管道/本地/演示 传输层、日志、SFTP、端口转发、
               XMODEM/YMODEM、脚本引擎、SecureCRT 导入、VOFA+ 导入
src/renderer   界面（Preact）：标签/分屏/终端/会话树/命令管理器/SFTP/设置/命令面板
src/renderer/plot  绘图引擎（协议解析、环形缓冲）、Canvas 渲染（波形/XY/FFT/直方图）、绘图面板
src/shared     会话默认值、转义解析
tools/         打包脚本、测试用模拟设备（命名管道）、SSH/Telnet 测试服务器、引擎单元测试
data/          运行数据（会话、设置、日志、加密密码）
```

## 未实现 / 差异

- SecureCRT 的 VBScript / Python 脚本不能直接运行（提供兼容风格的 JS API）
- VOFA+ 的画布控件（仪表盘/摇杆/3D 等）未复刻，NexTerm 提供按钮/滑块/开关/数值控件
- 未实现：Rlogin、TAPI 拨号、Telnet/SSL、SSH1、打印、Kermit、XMODEM/YMODEM 接收、VOFA+ 图片传输协议
- 安装包未做代码签名，首次运行可能出现 SmartScreen 提示（选择"更多信息 → 仍要运行"）

## 仓库

<https://github.com/llllishuo/NexTerm-Windows> — 源码与 Releases（安装版 / 便携版）。

```powershell
npm ci && npm run dist   # 本地重新生成安装包到 release\
```

## 许可

MIT，见 `LICENSE.txt`。

