# NexTerm 1.0.0

串口 / SSH / Telnet 终端 **+ VOFA+ 兼容波形绘图**，Windows x64，一个程序解决「看日志」和「看波形」。

- 终端部分对标 SecureCRT，可直接导入你现有的会话、命令管理器、关键字高亮、配色方案
- 绘图部分对标 VOFA+，兼容 FireWater / JustFloat 协议，可导入 VOFA+ 的命令、通道设置、发送记录

---

## 下载

| 文件 | 大小 | SHA-256 |
|---|---|---|
| `NexTerm-Setup-1.0.0-x64.exe`（安装版，推荐） | 105.8 MB | `f5a8e4290dad5f00a985fecef74bf01f3036b3fb7f8dee833f065873e96cb298` |
| `NexTerm-1.0.0-x64-portable.exe`（便携版，单文件） | 95.3 MB | `ed5359ce7a5968ddef2ba913d79c336cf692b5c5720be3e8a6072e1d17e7c710` |

安装版：可选择安装目录、创建开始菜单与桌面快捷方式、自带卸载程序。
便携版：单个 exe，双击即用，数据保存在同目录 `data\`。

> 未做代码签名，首次运行若出现 SmartScreen 提示，请选择「更多信息 → 仍要运行」。

## 本版功能

### 终端（对标 SecureCRT）

- **连接**：串口（任意波特率 / 5–8 数据位 / 奇偶校验 / 停止位 / RTS-CTS / XON-XOFF / DTR-RTS 与 CTS-DSR-DCD 状态、Break）、SSH2（密码、键盘交互、公钥、Agent；主机指纹校验；端口转发 L/R/D；SFTP）、Telnet（BINARY/ECHO/SGA/TTYPE/NAWS）、Raw TCP、UDP、TCP 服务端、命名管道、本地 Shell（PowerShell/cmd/WSL/Git Bash）
- **仿真**：xterm-256color / TrueColor、WebGL、Unicode 11、UTF-8 / GBK / GB18030 / Big5 / Shift-JIS / EUC-KR
- **界面**：多标签、任意嵌套分屏、12 套配色、深色/浅色主题、命令面板（Ctrl+Shift+P）、快速连接
- **阅读**：关键字高亮（含正则、整行着色、滚动条标记）、行首时间戳、HEX 收发视图、查找、保存回滚缓冲区
- **发送**：命令管理器、底部按钮栏、快速发送栏（历史 / HEX / 定时循环）、登录脚本、行/字符发送延迟
- **文件**：ZMODEM（对方 `sz` / `rz` 自动识别）、XMODEM-1K / YMODEM 发送（Bootloader 刷机）、发送文本文件
- **自动化**：JavaScript 脚本，提供 SecureCRT 风格的 `crt.Screen.Send / WaitForString / ReadString` 等 API
- **日志**：自动记录、文件名模板、毫秒时间戳、过滤 ANSI

### 波形绘图（对标 VOFA+）

- **协议**：FireWater（文本 CSV）、JustFloat（小端 float 数组 + 帧尾 `00 00 80 7F`，通道数自动识别）、**键值提取**（直接从普通日志抓 `V_bus:23817 mv,temp:25`）、自定义正则
- **视图**：波形、XY 散点、柱状、频谱（FFT + 峰值频率）、直方图（μ/σ）
- **波形**：每像素 min/max 抽取（10 万点仍流畅）、**分轨显示**（各通道独立缩放）、自动/手动 Y 轴、实时跟随/暂停
- **交互**：滚轮缩放、拖动平移、Shift 框选放大、双击复位、十字光标读数、**A/B 测量游标**（Δx、1/Δx、各通道 ΔY）
- **通道**：颜色、显示名、显隐、缩放/偏移、min/max/avg 实时统计
- **控件栏**：按钮、滑块（`{v}` 参数化命令）、开关、数值显示（绑定通道、单位、越限变红）
- **导出**：CSV（与 VOFA+ 同格式 `序号,时间(ms),通道…`）、PNG 截图、复制到剪贴板

### 配置导入

- **SecureCRT**：`Sessions\*.ini`、命令管理器、Button Bar、关键字集、`Global.ini` 中的配色方案
- **VOFA+**：命令树、发送记录（转为命令分组）、通道名/颜色/缩放、协议与串口/UDP/TCP 参数（自动建会话）

## 本版修复

- **右键没有菜单**：右键默认弹出上下文菜单（复制/粘贴/全屏/绘图/时间戳/HEX/日志/传输/脚本/分屏），不再静默粘贴；旧配置自动迁移，可在 设置 → 行为 中切回「右键直接粘贴」
- 串口连接参数（波特率等）改动后，提示重新连接以生效
- 只发 `\n` 的设备不再出现阶梯状文字（自动 LF→CRLF，可关）

## 已知限制

- 未实现：Rlogin、TAPI、Telnet/SSL、SSH1、打印、Kermit、XMODEM/YMODEM 接收、VOFA+ 图片传输与画布控件（仪表盘/摇杆/3D）
- SecureCRT 的 KnownHosts 格式不兼容，首次 SSH 连接需重新确认指纹
- SecureCRT 的 VBScript / Python 脚本不能直接运行（提供兼容风格的 JS API）
- 安装包未签名

## 校验方式

```powershell
Get-FileHash .\NexTerm-Setup-1.0.0-x64.exe -Algorithm SHA256
```

## 仓库

- GitHub：<https://github.com/llllishuo/NexTerm-Windows>（源码镜像，大文件仅在 Releases）
- Codeberg：<https://codeberg.org/cargo/NexTerm-Windows>（源码 + `release/` 目录内含安装包）
