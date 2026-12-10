# Mihomo Meta Desktop

轻量、现代、跨平台的 Mihomo（Clash.Meta）桌面端，基于 **Rust + Tauri v2 + React + TypeScript** 构建，聚焦高频核心代理体验，全面支持 **Linux / macOS / Windows** 三端。

## 核心特性

- **开箱自动托管内核**：启动软件自动拉起最新版 `MetaCubeX/mihomo` 内核并校验配置；退出时优雅 `SIGTERM` 停止内核并自动清理系统代理，支持 Linux/macOS/Windows 三端实时内存占用监控。
- **多订阅合并与自动容灾**：支持远程订阅链接（自动识别 `profile-title` / `Content-Disposition` 平台名，支持直连与代理自动兜底拉取）与本地 YAML 点击/拖拽上传；支持多合一模式与单订阅模式无缝切换，按「主力 / 备用」自动编排无环双层 `fallback + url-test` 故障转移，自动过滤流量/到期信息节点并展示真实流量配额。
- **客户端内置离线规则集**：编译期直接内嵌 25 份 `MetaCubeX/meta-rules-dat` `.mrs` 二进制规则集（约 12.6 万条域名/IP 规则），换机离线可用且支持 24 小时自动更新；覆盖 AI、流媒体、社交通讯、GitHub 开发、苹果与微软、游戏、广告拦截及国内直连，并为各场景分组预设合理地区过滤与 `?` 命中平台悬浮提示。
- **流式并发测速与现代代理视图**：10 并发逐节点测速，测好一个立刻显示延迟，支持按地区与订阅来源双筛选、点击延迟角标单独测速及自定义拖拽调整策略组排序。
- **客户端与内核双更新系统**：
  - 自动检测本仓库 GitHub Releases 新版本，应用内展示更新日志并一键下载当前系统安装包。
  - 一键检查并在线升级 `MetaCubeX/mihomo` 最新内核，支持自动校验、可写目录独立部署与异常自动回滚。
- **跨平台原生系统代理、TUN 与双向托盘**：
  - Linux 兼容 GNOME 与 KDE Plasma 系统代理，单次 `pkexec` 同步完成 `setcap` 与 `systemd-resolved` Polkit 免重复弹窗规则（兼容 `.deb` 与 `.AppImage`）。
  - macOS 自动配置系统代理与 `utun` 网卡，复制可写副本提权避免破坏 `.app` 签名，支持 Dock 图标唤醒。
  - Windows 原生 WinINet 代理即时刷新、静默无黑框启动内核、UAC 管理员无缝切换 TUN。
  - 系统托盘右键菜单支持模式勾选切换、系统代理/TUN 开关、刷新订阅、重启内核与打开配置目录，并与主窗口实时双向同步。

## 下载安装

前往 [Releases](https://github.com/zhiyang66/mihomo-desktop/releases) 页面下载对应平台的安装包：

- **Linux (x64)**：`.deb` / `.AppImage` / `.rpm`
- **macOS (Apple Silicon)**：`aarch64.dmg`
- **macOS (Intel)**：`x64.dmg`
- **Windows (x64)**：`x64-setup.exe` / `.msi`

> macOS 首次打开如遇未签名提示，可在终端执行 `xattr -cr /Applications/Mihomo.app` 或在「系统设置 → 隐私与安全性」点击「仍要打开」。

## 本地开发与构建

### 1. 拉取对应平台的 Mihomo 内核

由于 `mihomo` 二进制单文件约 60 MB，未直接随仓库提交，克隆后先运行脚本自动下载对应架构的最新内核到 `src-tauri/binaries/`：

```bash
./scripts/download-mihomo.sh                              # 自动识别当前系统与架构
./scripts/download-mihomo.sh aarch64-apple-darwin         # macOS Apple Silicon
./scripts/download-mihomo.sh x86_64-apple-darwin          # macOS Intel
./scripts/download-mihomo.sh x86_64-pc-windows-msvc       # Windows x64
./scripts/download-mihomo.sh x86_64-unknown-linux-gnu     # Linux x64
```

### 2. 安装依赖并启动开发模式

```bash
npm install
npm run tauri dev
```

### 3. 构建、测试与自动发布

```bash
# 前端类型检查与生产构建
npm run build

# Rust 单元测试（含真实 Mihomo 配置校验、生命周期与更新器测试）
cd src-tauri && cargo test

# 本地打包桌面端安装包
npm run tauri build

# 推送版本标签触发 GitHub Actions 三端自动打包与 Release 发布
git tag -a v1.0.0 -m "发布 v1.0.0"
git push origin v1.0.0
```
