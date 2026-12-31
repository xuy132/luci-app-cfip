# luci-app-cfip (OpenWrt / ImmortalWrt 25.12+)

> **Fork 适配说明**：本分支面向 ImmortalWrt SNAPSHOT + `qualcommbe/ipq95xx` + `aarch64_cortex-a53`（apk）。包架构仍为 `LUCI_PKGARCH:=all`。请阅读 [ADAPT_FORK.md](ADAPT_FORK.md) 了解轻量默认、负载保护、晚高峰 cron、CloudflareST ELF 校验与 Actions 安装步骤。示例订阅 URL：`https://cfip.itoo.de5.net/sub`（仅文档示例，未写死进代码）。


专为 **OpenWrt 25.12.6+** 与 **ImmortalWrt 25.12.x**（`apk` 套件系统与现代纯 JS LuCI）设计的 Cloudflare 优选 IP 插件。支援混合 IP 源自动识别、强制直连防代理绕过、自订网域 WebSocket `403` 筛选、定时优选与结果自动推送至 GitHub 仓库。

> 注：OpenWrt / ImmortalWrt **24.10 及更早版本**使用 `opkg`（`.ipk` 格式），无法直接安装 `.apk`。

---

## 功能特色

- **现代 LuCI 前端**：纯 JavaScript (`L.form` / `L.Poll`) + `rpcd` `ubus` 后端，不依赖 `luci-compat`。
- **强制直连防代理绕过**：
  - 自动清除代理环境变数、绑定真实 WAN 出口介面（`ubus` 自动侦测或手动指定）。
  - 以 `cgroupv2 + nftables + ip rule` 仅针对测速进程绕过本机代理插件（OpenClash / Passwall / Passwall2 / HomeProxy / Nikki），不影响 LAN 设备；建立规则前自动幂等清理异常中断残留规则。
  - 针对 `honk` / `dae` 等 eBPF 代理提供 `cfst` / `cfip_curl` 专属进程名隔离。
- **探测与下载完全分离（保护测速源与 Worker 额度）**：
  - **CloudflareST (`cfst`)**：介面一键下载/更新（支援全架构），内建 6 组 GitHub 下载加速镜像与自定义地址。
  - **分离测速管线**：无论是否开启「自动展开 `/24`」，前段延迟（Ping / HTTPing）、机房筛选（`-cfcolo`）与自订网域 WS 验证**一律先走 Cloudflare 官方 0 流量端点 / 验证网域**；通过后才抽取延迟最低的少量 Top 候选 IP，使用你指定的测速 URL（如自建 Worker）实测下载频宽。
  - **自建 Cloudflare Workers 助手**：测速 URL 栏位旁附设 **`?`** 按钮，提供免改代码版 `worker.js`（环境变数设定 `SECRET_PATH`）、随机路径产生器与一键复制教学。
  - **智慧跨源换源重测**：出现下载失败或配额/限流时，自动依 `-dn` 实际测速缺口计算失败数量（不误判未测速的 `0.00` 候选列），跳过同主机来源并先以轻量预检排除 `403`/`404`/`429`/`5xx` 失效源。
  - **内建 `curl` 备援模式**：无需外部二进制档即可透过 `curl --resolve --interface` 测试 TLS TTFB、下载速度并解析 `CF-RAY` 机房。
  - **HTTPing 与机房对照表**：支援 `-httping` 与 `-cfcolo` 黑/白名单筛选，输入框旁附设 **`?`** 互动视窗（含 300+ 个全球机房中英文代码，支援搜寻、点击勾选与一键排除不支援 AI 地区）。
- **自订网域 / WebSocket 403 验证与 `/24` 深度展开**：
  - 可填入自己的网域或 WebSocket 端点（例如 `https://your.domain.com/ws` 或 `wss://your.domain.com/ws`），于下载测速前自动剔除边缘回传 `403` / `5xx` / 超时的不可用 IP（正确认别 `101 Switching Protocols`）。
  - 开启「自动展开 `/24`」时走 **3 轮精筛**（Pass 1 子网探针 + WS 预验 → Pass 2 展开 `/24` 全量走官方 0 流量端点 → Pass 3 抽取 Top 候选下载测速）；关闭时走 **2 轮分离**（Pass 1 直接走官方端点测延迟与 WS 验证 → Pass 2 抽取 Top 候选下载测速）。
  - 可选择自动将通过验证的新发现黄金 `/24` 网段去重写入「自订 IP 源」。
- **统一 IP 源管理**：
  - 勾选官方段时优先从 `https://www.cloudflare.com/ips-v4` / `ips-v6` 即时拉取最新网段（离线自动降级内建备份）。
  - 单一输入框自动识别混用的单一 IP、`IP:PORT#备注`、`[IPv6]:PORT#备注`、CIDR 网段与 `http(s)://` 远端订阅网址，自动拉取合并去重。
- **弹性输出格式**：支援纯 IP、完整 CSV，以及带中文机房标签格式：`104.21.231.10#SEA(西雅图):348ms | 27.76 MB/s`。
- **定时自动优选与 GitHub 同步**：
  - 透过 `crond` 依自订周期执行，并以轻量 `curl` 呼叫 GitHub Contents REST API（无需安装 `git`），自动取得档案 `sha` 并在内容无变化时略过提交。
  - 下载加速镜像与 API 上传反代完全隔离，避免 PAT Token 传送给第三方公开下载站。
- **安全与日志保护**：
  - UCI 设定档权限锁定 `0600`，日志自动将 Token 遮罩为 `<REDACTED>`。
  - **熔断保护**：若无任何有效通过验证的 IP，保留本地旧名单并中止覆盖 GitHub。
  - 底部「运行日志」支援智慧卷动至最底、旁附「清空日志」按钮，且档案超过 **5MB** 时自动清空重置。

---

## 安装与升级方式（OpenWrt / ImmortalWrt 25.12+）

### 方式 A：SSH 一键全自动安装与升级（推荐，提供直连版与镜像版）

在路由器 SSH 执行以下短指令（自动汇入公钥、安装/升级最新 `.apk` 并清除 `/tmp/` 暂存档）：

- **直连版**（路由器可直接连通 GitHub）：
```sh
wget -qO- "https://raw.githubusercontent.com/sammy0101/luci-app-cfip/main/install.sh" | sh
```

- **镜像加速版**（无法直连 GitHub / 需透过加速镜像，内建 `ghfast.top` / `gh-proxy` 多节点备援且免除 API 依赖）：
```sh
wget -qO- "https://ghfast.top/https://raw.githubusercontent.com/sammy0101/luci-app-cfip/main/install-mirror.sh" | sh
```

> 若想自订镜像站，也可执行：`MIRROR="https://gh-proxy.org/" sh` 搭配上述脚本。

---

### 方式 B：LuCI 网页「上传套件」直接安装

> 导入一次签名公钥后，未来升级新版 `.apk` 皆可直接在 **LuCI → 系统 → 软体套件 → 上传套件** 安装，不再出现 `UNTRUSTED signature` 错误。

#### 1. 在路由器 SSH 导入签名公钥（仅需执行一次）

```sh
mkdir -p /etc/apk/keys
wget -O /etc/apk/keys/luci-app-cfip.pem "https://github.com/sammy0101/luci-app-cfip/releases/latest/download/luci-app-cfip.pem"
echo '/etc/apk/keys/luci-app-cfip.pem' >> /etc/sysupgrade.conf
```

#### 2. LuCI 网页直接安装

1. 前往 [sammy0101/luci-app-cfip Releases](https://github.com/sammy0101/luci-app-cfip/releases) 下载最新 `luci-app-cfip-*.apk`。
2. 进入 OpenWrt LuCI：**系统 → 软体套件 → 上传套件**，选择 `.apk` 上传并安装。
3. 重新整理浏览器（若升级后没看到新栏位，按 `F12` → Network 勾选 `Disable cache` 后按 `F5`，或使用无痕视窗），即可于 **服务 → CF IP 优选** 开启介面。

---

### 方式 C：手动上传 `/tmp/` 后 SSH 安装（免导入公钥）

上传 `.apk` 至路由器 `/tmp/` 后执行（安装成功后自动删除 `/tmp/` 暂存档）：

```sh
apk update && apk add --force-reinstall --allow-untrusted /tmp/luci-app-cfip-*.apk && rm -f /tmp/luci-app-cfip-*.apk && /etc/init.d/rpcd reload
```

---

## 代理插件直连相容设定

- **OpenClash / Passwall / Passwall2 / HomeProxy / Nikki（`nftables` 类）**：保持本插件「强制直连测速」与「cgroupv2 + nftables 代理链旁路」开启即可自动绕过（若日志提示缺乏核心模组，请执行 `apk update && apk add kmod-nft-socket`）。
- **`honk` / `dae`（eBPF 内核层透明代理）**：因 eBPF 拦截位置早于 `nftables`，请在 `honk` / `dae` 的 `routing { ... }` 规则**最上方**加入以下一行，精准放行测速进程直连（不影响 LAN 与系统其他 `curl` 流量）：

```text
pname(cfst, cfip_curl) -> direct(must)
```

---

## GitHub 同步 Token 权限设定

### 推荐：Fine-grained personal access tokens（最小权限）
1. **Repository access**：选 `Only select repositories` → 仅授权存放优选 IP 的目标仓库。
2. **Permissions → Repository permissions**：将 **`Contents`** 设为 **`Read and write`**（其余保持 `No access`）。

### 相容：Tokens (classic)
- **目标仓库为公开（Public）**：只勾选 `repo` 底下的 **`public_repo`**。
- **目标仓库为私人（Private）**：勾选最上方主框 **`repo`**。

---

## 解除安装

```sh
apk del luci-app-cfip
```

---

## 维护者发版与签章设定

1. 生成一次 ECDSA P-256 私钥：
   ```sh
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -out cfip-private.pem
   ```
2. 前往 [sammy0101/luci-app-cfip Secrets 设定](https://github.com/sammy0101/luci-app-cfip/settings/secrets/actions) → **New repository secret**，建立名为 `APK_SIGN_KEY` 的 Secret 并贴上私钥完整内容。
3. 前往 GitHub **Actions → Build & Test luci-app-cfip → Run workflow**：
   - 勾选 `Publish GitHub Release after build`，并于 `release_tag` 填入递增版号（例如 `v1.0.10`），CI 会自动同步更新 `PKG_VERSION`、执行单元测试、编译并签章 `.apk`、连同 `luci-app-cfip.pem` 一并发布至 Release。

---

## 开发与测试

```sh
dash tests/test_cfip.sh
```
