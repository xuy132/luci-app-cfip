# luci-app-cfip 适配分支说明（aarch64 / ImmortalWrt SNAPSHOT）

本分支针对 **Askey SBE1V1K / qualcommbe-ipq95xx / aarch64_cortex-a53 / apk** 做轻量默认与稳定性改造。  
**不修改上游仓库**；包本身仍为 `LUCI_PKGARCH:=all`（noarch）。  
真正需要架构匹配的是运行时下载的 **CloudflareST** 二进制。

## 默认行为变更摘要

| 项 | 原默认 | 适配默认 |
|----|--------|----------|
| light_mode | 无 | 开启（强制仅 HTTPing/延迟，跳过下载测速） |
| threads (-n) | 200 | 15 |
| httping | 关 | 开 |
| ping_times (-t) | 无 | 3 |
| download_time (-dt) | 无 | 5 |
| top_n | 10 | 5 |
| max_probe_ips | 无上限 | 30 |
| auto_expand_24 | 开 | **关** |
| cron | 关 / 每 6 小时 | 开 / `0 5 * * *` |
| peak cron | 无 | 开 / `30 19 * * *`（强制轻量） |
| load_protect | 无 | 开（可关；degrade 2.5 / abort 4.0） |
| cfst_arch | amd64 | **arm64**（可用 uname 推导） |
| github_enabled | 关 | 关 |

## CloudflareST

- 仍从 LuCI 界面下载；默认 arch=arm64。
- 下载后用 `dd` + `od`/`hexdump` 校验 ELF64 LE AArch64（魔数 `7f454c46`、class `02`、data `01`、e_machine `b7 00`）。
- 失败不覆盖旧文件；可手动设置 `cfst_bin` 指向本地二进制。

## 外部订阅示例（不要写死进代码）

在「自定义 IP 源」中可填写例如：

```text
https://cfip.itoo.de5.net/sub
```

拉取：`--connect-timeout 5 --max-time 10 --max-filesize 2097152`；失败回退缓存。

## GitHub Actions 编译与安装顺序

1. 将本仓库 push 到你的 GitHub fork。
2. Actions → **Build luci-app-cfip apk** → 等待 lint + SDK 编译。
3. 下载 Artifact `luci-app-cfip-qualcommbe-ipq95xx-apk`，解压得到 `.apk` 与 `SHA256SUMS`。
4. 上传到路由器 `/tmp/`。
5. 先查看帮助再安装：

```sh
apk add --help
# 常见（以你机上 apk-tools 为准）：
apk add --allow-untrusted /tmp/luci-app-cfip-*.apk
# 若需覆盖旧版，再视帮助决定是否加 --force-reinstall / 等价参数（不要盲目写死）

apk info luci-app-cfip
# 或
apk list -I | grep cfip
```

6. 刷新 LuCI：

```sh
/etc/init.d/rpcd reload
/etc/init.d/uhttpd reload
rm -rf /tmp/luci-modulecache /tmp/luci-indexcache 2>/dev/null || true
```

7. 打开 **服务 → CF IP 优选**，先下载 arm64 CloudflareST，再跑一次轻量测速。

## 验证 CloudflareST ELF（不依赖 file）

```sh
BIN=/usr/bin/cfst
dd if="$BIN" bs=1 count=20 2>/dev/null | od -An -tx1
# 期望前 4 字节: 7f 45 4c 46；第 5: 02；第 6: 01；第 19-20: b7 00
```

## 负载观察

```sh
cat /proc/loadavg
# 跑测速后再执行一次
```

结果文件默认：`/etc/cfip/best_ips.txt`（原子 `mv` 更新，不重启代理内核）。

## 阶段二（OpenWRT-CI）仅草案

- 在固件 CI 的 `feeds.conf` 增加 `src-git`/`src-link` 指向本 fork。
- `CONFIG_PACKAGE_luci-app-cfip=y`。
- 或 ImageBuilder 将 Artifact `.apk` 放入 `packages/`。
- **等单包路由器验证通过后再实施。**
