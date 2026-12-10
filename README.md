# Mihomo Meta Desktop

轻量、现代、跨平台的 Mihomo（Clash.Meta）桌面端，基于 **Rust + Tauri v2 + React + TypeScript** 构建，聚焦高频核心代理体验，支持 Linux / macOS / Windows 三端自绘无边框标题栏与原生权限弹窗。

## 核心特性

- **开箱自动托管内核**：启动软件自动拉起最新版 `MetaCubeX/mihomo v1.19.34` 内核并校验配置，退出时自动清理进程与系统代理。
- **多订阅合并与自动容灾**：支持远程订阅链接（自动识别 `profile-title` / `Content-Disposition` 平台名）与本地 YAML 点击/拖拽上传；支持多合一模式与单订阅模式无缝切换，按「主力 / 备用」自动编排 `fallback + url-test` 故障转移，自动过滤流量/到期信息节点并展示真实流量配额。
- **客户端内置离线规则集**：编译期直接内嵌 25 份 `MetaCubeX/meta-rules-dat` `.mrs` 二进制规则集（约 12.6 万条域名/IP 规则），换机离线可用且支持 24 小时自动更新；覆盖 AI、流媒体、社交通讯、GitHub 开发、苹果与微软、游戏、广告拦截及国内直连，并为各场景分组预设合理地区过滤与 `?` 命中平台悬浮提示。
- **流式并发测速**：10 并发逐节点测速，测好一个立刻显示一个延迟，支持按地区与订阅来源筛选及自定义拖拽调整策略组排序。
- **一键原生 TUN 授权**：Linux 端通过一次 `pkexec` 同步完成 `setcap` 授权与 `systemd-resolved` Polkit 免重复弹窗规则配置；macOS / Windows 分别调用原生管理员提权弹窗。
- **跨平台托盘与可视化监控**：实时上下行速率折线图、连接列表筛选与强制断开、内置日志查看器与 YAML 编辑器、亮色/暗色主题切换。

## 快速开始

### 1. 拉取对应平台的 Mihomo 内核

由于 `mihomo` 二进制单文件约 60 MB，未直接随仓库提交，克隆后先运行脚本自动下载对应架构的最新内核到 `src-tauri/binaries/`：

```bash
./scripts/download-mihomo.sh                              # 自动识别当前系统与架构
./scripts/download-mihomo.sh aarch64-apple-darwin         # macOS Apple Silicon
./scripts/download-mihomo.sh x86_64-pc-windows-msvc       # Windows x64
./scripts/download-mihomo.sh x86_64-unknown-linux-gnu     # Linux x64
```

### 2. 安装依赖并启动开发模式

```bash
npm install
npm run tauri dev
```

### 3. 构建发布包与测试

```bash
# 前端构建校验
npm run build

# Rust 单元测试（含真实 Mihomo 配置校验与生命周期测试）
cd src-tauri && cargo test

# 打包桌面端安装包
npm run tauri build
```
