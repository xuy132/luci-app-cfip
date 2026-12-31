#!/bin/sh
# Offline skeleton checks for fork adaptation (run on build host or router where tools exist)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== dash -n =="
for f in root/etc/init.d/cfip root/etc/uci-defaults/99_cfip \
  root/usr/libexec/rpcd/luci.cfip root/usr/libexec/cfip/*.sh tests/*.sh; do
  [ -f "$f" ] || continue
  dash -n "$f" && echo OK "$f"
done

echo "== jq =="
jq empty root/usr/share/luci/menu.d/luci-app-cfip.json
jq empty root/usr/share/rpcd/acl.d/luci-app-cfip.json
echo OK json

echo "== Makefile =="
grep -q 'LUCI_PKGARCH:=all' Makefile && echo OK PKGARCH

echo "== UCI defaults sample =="
grep -q "light_mode '1'" root/etc/config/cfip
grep -q "auto_expand_24 '0'" root/etc/config/cfip
grep -q "cfst_arch 'arm64'" root/etc/config/cfip
grep -q "peak_cron" root/etc/config/cfip
echo OK uci

echo "== menu simplified =="
grep -q '优选' root/usr/share/luci/menu.d/luci-app-cfip.json && echo OK menu

echo "All skeleton checks passed."
