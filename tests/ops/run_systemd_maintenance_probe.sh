#!/bin/bash
# 在临时 /var 挂载与临时 AppArmor 配置中运行；不得作用于真实日志或状态。
set -euo pipefail

if [ "$(id -u)" -ne 0 ] || [ "${AXIALMUSE_SYSTEMD_PROBE_APPROVED:-}" != "isolated-only" ]; then
    printf '%s\n' '需要 root 和 AXIALMUSE_SYSTEMD_PROBE_APPROVED=isolated-only。' >&2
    exit 2
fi

source_root=$(cd "$(dirname "$0")/../.." && pwd -P)
fixture=$(mktemp -d /run/axialmuse-systemd-fixture.XXXXXXXX)
profile_name="axialmuse-maintenance-probe-${fixture##*.}"
loaded=0
cleanup() {
    result=$?
    trap - EXIT
    if [ "$loaded" = 1 ]; then
        apparmor_parser -R -K "$fixture/probe.apparmor" || result=1
    fi
    rm -rf -- "$fixture" || result=1
    exit "$result"
}
trap cleanup EXIT

chmod 755 "$fixture"
tar --exclude=__pycache__ --exclude='*.pyc' -C "$source_root" -cf - \
    ops tests/ops/maintenance_systemd_probe.py | tar -C "$fixture" -xf -
mkdir -p "$fixture/var/log" "$fixture/var/lib/axialmuse/maintenance" \
    "$fixture/var/lib/axialmuse/log-retention" "$fixture/var/lib/logrotate" "$fixture/var/blocked"
chmod 700 "$fixture/var/lib/axialmuse" "$fixture/var/lib/axialmuse/maintenance" \
    "$fixture/var/lib/axialmuse/log-retention"
printf 'isolated fixture\n' > "$fixture/var/axialmuse-isolated-probe-marker"
printf 'protected fixture\n' > "$fixture/var/blocked/existing"
sed "s/^profile axialmuse-local-maintenance /profile $profile_name /" \
    "$fixture/ops/maintenance/templates/axialmuse-local-maintenance.apparmor" > "$fixture/probe.apparmor"
apparmor_parser -r -K "$fixture/probe.apparmor"
loaded=1
systemd-run --quiet --wait --pipe --collect --property=Type=exec \
    --property=ProtectSystem=strict --property=PrivateTmp=yes --property=PrivateDevices=yes \
    --property=ProtectHome=yes --property=NoNewPrivileges=yes --property=ProtectKernelTunables=yes \
    --property=ProtectControlGroups=yes --property=RestrictSUIDSGID=yes --property=LockPersonality=yes \
    --property="BindPaths=$fixture/var:/var" --property="ReadWritePaths=/var /run/log" \
    --property="AppArmorProfile=$profile_name" --setenv=AXIALMUSE_SYSTEMD_PROBE=isolated-var-only \
    /usr/bin/python3 -I -B -c \
    'import runpy,sys; sys.path.insert(0,sys.argv[1]); runpy.run_path(sys.argv[1]+"/tests/ops/maintenance_systemd_probe.py",run_name="__main__")' \
    "$fixture"

if systemd-run --quiet --wait --pipe --collect --property=Type=exec \
    --property="AppArmorProfile=$profile_name-missing" /usr/bin/true > "$fixture/missing-output" 2>&1; then
    printf '%s\n' 'missing_profile=ALLOWED' >&2
    exit 1
fi
printf '%s\n' 'missing_profile=blocked'
