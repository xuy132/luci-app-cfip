# luci-app-cfip (OpenWrt / ImmortalWrt 25.12+ 适配分支)

> Fork 适配说明：本分支基于上游 [sammy0101/luci-app-cfip](https://github.com/sammy0101/luci-app-cfip) 维护，面向 **ImmortalWrt SNAPSHOT + `qualcommbe/ipq95xx` + `aarch64_cortex-a53`（`apk` 套件体系）**，包架构保持 `LUCI_PKGARCH:=all`。轻量模式、负载保护、晚高峰定时刷新与 GitHub Actions 单包构建细节请参见 [ADAPT_FORK.md](https://github.com/xuy132/luci-app-cfip/blob/main/ADAPT_FORK.md) 与 [DIFF_SUMMARY.md](https://github.com/xuy132/luci-app-cfip/blob/main/DIFF_SUMMARY.md)。示例订阅 URL：`https://cfip.itoo.de5.net/sub`（仅文档示例，未写死进代码）。

专为 **OpenWrt 25.12.6+** 与 **ImmortalWrt 25.12.x / SNAPSHOT**（`apk` 包管理器与现代纯 JS LuCI）设计的 Cloudflare 优选 IP 插件。支持混合 IP 源自动识别、强制直连防代理绕过、自定义域名 WebSocket 403 筛选、定时优选与结果自动推送至 GitHub 仓库。

注：OpenWrt / ImmortalWrt **24.10 及更早版本**使用 `opkg`（`.ipk` 格式），无法直接安装 `.apk`。

---

## 功能特色

- **现代 LuCI 前端**：纯 JavaScript（`L.form` / `L.Poll`）+ `rpcd` ubus 后端，不依赖 `luci-compat`。
- **强制直连防代理绕过**：
  - 自动清除代理环境变量、绑定真实 WAN 出口接口（`ubus` 自动检测或手动指定）。
  - 通过 `cgroupv2` + `nftables` + `ip rule` 仅针对测速进程绕过本机代理插件（OpenClash / PassWall / PassWall2 / HomeProxy / Nikki），不影响局域网设备；建立规则前自动幂等清理异常中断残留规则。
  - 针对 `honk` / `dae` 等 eBPF 代理提供 `cfst` / `cfip_curl` 专属进程名隔离。
- **探测与下载完全分离（保护测速源与 Worker 额度）**：
  - **CloudflareST（`cfst`）**：界面一键下载/更新（支持多架构映射，默认倾向 `arm64` / `aarch64`），内建多组 GitHub 下载加速镜像与自定义地址；下载后需在路由器端校验 ELF 架构（不依赖 `file` 命令，以路由器实测为准）。
  - **分离测速管线**：无论是否开启「自动展开 /24」，前段延迟（Ping / HTTPing）、机房筛选（`-cfcolo`）与自定义域名 WS 验证均先走 Cloudflare 官方 0 流量端点或验证域名；通过后才抽取延迟最低的少量候选 IP，使用指定测速 URL（如自建 Worker）实测下载带宽。
  - **自建 Cloudflare Workers 助手**：测速 URL 栏旁附设 `?` 按钮，提供免改代码版 `worker.js`（环境变量设定 `SECRET_PATH`）、随机路径生成器与一键复制说明。
  - **智能跨源换源重测**：出现下载失败或配额/限流时，按 `-dn` 实际测速缺口计算失败数量，跳过同主机来源并先以轻量预检排除 `403` / `404` / `429` / `5xx` 失效源。
  - **内建 `curl` 备援模式**：无需外部二进制文件即可通过 `curl --resolve --interface` 测试 TLS TTFB、下载速度并解析 `CF-RAY` 机房。
- **HTTPing 与机房对照表**：支持 `-httping` 与 `-cfcolo` 黑/白名单筛选，输入框旁附设 `?` 互动窗口（含 300+ 个全球机房中英文代码，支持搜索、勾选与一键排除不支持 AI 地区）。
- **自定义域名 / WebSocket 403 验证与 `/24` 深度展开**：
  - 支持填入自定义域名或 WebSocket 端点（如 `https://your.domain.com/ws` 或 `wss://your.domain.com/ws`），在下载测速前剔除边缘返回 `403` / `5xx` / 超时的不可用 IP（正确识别 `101 Switching Protocols`）。
  - 开启「自动展开 /24」时走 3 轮精筛；关闭时走 2 轮分离。支持自动将通过验证的新发现黄金 `/24` 网段去重写入「自订 IP 源」。
- **统一 IP 源管理**：
  - 勾选官方段时优先从 `https://www.cloudflare.com/ips-v4` / `ips-v6` 即时拉取最新网段（离线自动降级内建备份）。
  - 单一输入框自动识别混用的单一 IP、`IP:PORT#备注`、`[IPv6]:PORT#备注`、CIDR 网段与 `http(s)://` 远端订阅网址，自动拉取、合并与去重。
- **弹性输出格式**：支持纯 IP、完整 CSV，以及带中文机房标签格式（例如 `104.21.231.10#SEA(西雅图):348ms | 27.76 MB/s`）。
- **定时自动优选与 GitHub 同步**：
  - 通过 `crond` 按自定义周期执行，并以轻量 `curl` 调用 GitHub Contents REST API（无需安装 `git`），自动获取文件 `sha` 并在无变化时跳过提交。
  - 下载加速镜像与 API 上传反代隔离，避免 PAT Token 暴露给第三方公开下载站。
- **安全与日志保护**：
  - UCI 配置文件权限锁定 `0600`，日志自动将 Token 遮罩为 `<REDACTED>`。
  - **熔断保护**：若无有效通过验证的 IP，保留本地旧名单并中止覆盖 GitHub。
  - 底部「运行日志」支持智能滚动至最底、旁附「清空日志」按钮，文件超过 `5MB` 时自动清空重置。

---

## 安装与升级方式（本分支 Actions Artifact）

本分支当前以 **GitHub Actions 构建的 `.apk` Artifact** 为主（面向 ImmortalWrt SNAPSHOT `qualcommbe/ipq95xx` / `aarch64_cortex-a53` 的 `apk` 体系），不默认自动推送 GitHub Release 签章包。

### 1. 下载并解压 Artifact

1. 打开本仓库 [Actions](https://github.com/xuy132/luci-app-cfip/actions)，进入最新成功构建任务。
2. 下载 Artifact `luci-app-cfip-qualcommbe-ipq95xx-apk`。
3. 解压得到 `luci-app-cfip-1.1.0-r1.apk`（请以实际产物为准）。

### 2. 上传并安装（先核对帮助，不写死 `--force-reinstall`）

将 `luci-app-cfip-1.1.0-r1.apk` 上传至路由器 `/tmp/` 后执行：

```sh
sha256sum /tmp/luci-app-cfip-1.1.0-r1.apk
apk add --help
apk add --allow-untrusted /tmp/luci-app-cfip-1.1.0-r1.apk
apk info luci-app-cfip || apk list -I | grep cfip

不同 apk-tools 版本对 --force-reinstall 支持不同，请先确认 apk add --help 再决定是否附加。升级或安装后建议清理缓存并重载服务：

sh
rm -rf /tmp/luci-modulecache /tmp/luci-indexcache 2>/dev/null || true
/etc/init.d/rpcd reload
/etc/init.d/uhttpd reload
刷新浏览器（必要时在 DevTools 勾选 Disable cache 并强制刷新），即可在 服务 → CF IP 优选 打开界面。

3. 上游一键脚本与公钥说明
上游仓库 sammy0101/luci-app-cfip 的 install.sh、install-mirror.sh 与 releases/latest/download/luci-app-cfip.pem 仅作历史参考；在本分支直接执行上游脚本可能装到未包含当前适配改动或未同步本分支 CI 产物的版本。

代理插件直连兼容设定
OpenClash / PassWall / PassWall2 / HomeProxy / Nikki（nftables 类）：保持「强制直连测速」与 cgroupv2 + nftables 代理链旁路开启即可自动绕过（若日志提示缺少内核模块，可按需补装 kmod-nft-socket）。

honk / dae（eBPF 内核层透明代理）：因 eBPF 拦截早于 nftables，请在 honk / dae 的 routing { ... } 规则最上方加入：

text
pname(cfst, cfip_curl) -> direct(must)
GitHub 同步 Token 权限设定
推荐：Fine-grained personal access tokens（最小权限）

Repository access：选择 Only select repositories，仅授权存放优选 IP 的目标仓库。

Permissions → Repository permissions：将 Contents 设为 Read and write，其余保持 No access。

兼容：Tokens (classic)

公开仓库（Public）：仅勾选 repo 下的 public_repo。

私有仓库（Private）：勾选顶层 repo。

卸载
sh
apk del luci-app-cfip
维护者发版与签章说明
当前工作流仅使用 contents: read 生成 Artifact 与 SHA256SUMS，不会自动发布 GitHub Release。若后续需要签章发布，可再按需配置 APK_SIGN_KEY 与独立 Release 工作流。

开发与测试
sh
dash tests/test_cfip.sh
dash tests/verify_adapt_skeleton.sh
