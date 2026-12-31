# git diff 摘要（相对上游 sammy0101/luci-app-cfip main）

## 修改文件清单

| 路径 | 变更要点 |
|------|----------|
| Makefile | PKG_VERSION 1.1.0；维护者标注 fork |
| root/etc/config/cfip | 轻量默认、load/peak/max_probe、arm64、cron |
| root/etc/init.d/cfip | 双 cron（full + peak） |
| root/usr/libexec/cfip/common.sh | arch 检测、ELF64 AArch64 校验、load 门控、timeout 包装 |
| root/usr/libexec/cfip/run.sh | peak/light 模式 → CFIP_FORCE_LIGHT |
| root/usr/libexec/cfip/probe.sh | timeout 60/180、-t/-dt、light/load 门控、源截断 |
| root/usr/libexec/cfip/sources.sh | curl 5/10/2MB、缓存回退、非443警告、max_probe |
| root/usr/libexec/rpcd/luci.cfip | 默认 arch 推导、下载后 ELF 校验不覆盖 |
| htdocs/.../main.js | 简体中文 + 新 UCI 表单项 |
| root/usr/share/luci/menu.d/luci-app-cfip.json | CF IP 优选 |
| .github/workflows/ci.yml | qualcommbe/ipq95xx SDK → apk Artifact + SHA256；无 write token |
| README.md | 适配说明入口 |
| ADAPT_FORK.md | **新增** 安装与验证文档 |
| tests/verify_adapt_skeleton.sh | **新增** 静态检查骨架 |

## 未改

- LUCI_PKGARCH:=all
- cgroupv2/nft 直连隔离、gh_sync、熔断原子 mv 主路径
- OpenWRT-CI 仓库（阶段二只读草案见 ADAPT_FORK.md）

## 明确未做（交给你 / Actions）

- 未在本地用 SDK 编译 .apk
- 未伪造 SHA256
- 未在路由器实测 ELF/timeout（CI 仅 lint；ELF 需路由器实测）
