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
mkdir -p "$fixture/var/log" "$fixture/var/lib/axialmuse/log-retention" "$fixture/var/lib/axialmuse/deployment" \
    "$fixture/var/lib/logrotate" "$fixture/var/blocked" "$fixture/lib" "$fixture/etc"
chmod 700 "$fixture/var/lib/axialmuse" "$fixture/var/lib/axialmuse/log-retention" \
    "$fixture/var/lib/axialmuse/deployment"
touch "$fixture/lib/.axialmuse-artifact-verifier-bootstrap.lock" \
    "$fixture/var/lib/axialmuse/deployment/lock" "$fixture/var/lib/axialmuse/deployment/initialized"
chmod 600 "$fixture/lib/.axialmuse-artifact-verifier-bootstrap.lock" \
    "$fixture/var/lib/axialmuse/deployment/lock" "$fixture/var/lib/axialmuse/deployment/initialized"
runtime=$(/usr/bin/python3 -B "$fixture/ops/runtime_bundle.py" --output "$fixture/lib/axialmuse-runtimes")
ln -s "/usr/local/lib/axialmuse-runtimes/${runtime##*/}" "$fixture/lib/axialmuse-release"
cp "$fixture/ops/runtime_bootstrap.py" "$fixture/lib/axialmuse-runtime-bootstrap.py"
chmod 644 "$fixture/lib/axialmuse-runtime-bootstrap.py"
/usr/bin/python3 -B -c \
    'import sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); from ops.maintenance.local_state import LocalMaintenanceState; LocalMaintenanceState(Path(sys.argv[1])/"var/lib/axialmuse/maintenance").initialize()' \
    "$fixture"
printf 'isolated fixture\n' > "$fixture/var/axialmuse-isolated-probe-marker"
printf 'protected fixture\n' > "$fixture/var/blocked/existing"
printf '/var/log/probe.log {\n daily\n rotate -1\n ifempty\n nocompress\n create 0640 root root\n}\n' > "$fixture/etc/nginx"
printf '/var/log/probe-second.log {\n daily\n rotate -1\n ifempty\n nocompress\n create 0640 root root\n}\n' > "$fixture/etc/rsyslog"
sed "s/^profile axialmuse-local-maintenance /profile $profile_name /" \
    "$fixture/ops/maintenance/templates/axialmuse-local-maintenance.apparmor" > "$fixture/probe.apparmor"
apparmor_parser -r -K "$fixture/probe.apparmor"
loaded=1
systemd-run --quiet --wait --pipe --collect --property=Type=exec \
    --property=ProtectSystem=strict --property=PrivateTmp=yes --property=PrivateDevices=yes \
    --property=ProtectHome=yes --property=NoNewPrivileges=yes --property=ProtectKernelTunables=yes \
    --property=ProtectControlGroups=yes --property=RestrictSUIDSGID=yes --property=LockPersonality=yes \
    --property="BindPaths=$fixture/var:/var" --property="BindReadOnlyPaths=$fixture/lib:/usr/local/lib" \
    --property="BindReadOnlyPaths=$fixture/etc/nginx:/etc/logrotate.d/nginx" \
    --property="BindReadOnlyPaths=$fixture/etc/rsyslog:/etc/logrotate.d/rsyslog" \
    --property="ReadWritePaths=/var /run/log" --property="ReadOnlyPaths=/var/lib/axialmuse/deployment" \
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
