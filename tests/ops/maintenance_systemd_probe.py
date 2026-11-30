"""在显式隔离的 systemd/AppArmor 夹具内核验日志隔离及写权限。"""

import errno
import os
import stat
import subprocess
import time
from pathlib import Path
from unittest.mock import patch

from ops.deploy.deployment_state import DeploymentError, write_new
from ops.maintenance.installed import require_apparmor
from ops.maintenance.log_retention import LogArchiveRetention


def denied(operation):
    try:
        operation()
    except OSError as error:
        assert error.errno in (errno.EACCES, errno.EPERM), error
    else:
        raise AssertionError("隔离范围外写入未被拒绝")


def mount_id(path):
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        return next(line.split()[1] for line in Path(f"/proc/self/fdinfo/{descriptor}").read_text().splitlines()
                    if line.startswith("mnt_id:"))
    finally:
        os.close(descriptor)


def main():
    assert os.environ.get("AXIALMUSE_SYSTEMD_PROBE") == "isolated-var-only"
    assert os.geteuid() == 0
    assert Path("/var/axialmuse-isolated-probe-marker").read_text() == "isolated fixture\n"
    assert os.stat("/var").st_dev == os.stat("/run").st_dev
    confinement = Path("/proc/self/attr/current").read_text()
    assert "axialmuse-maintenance-probe-" in confinement and "(enforce)" in confinement
    require_apparmor(confinement.strip().removesuffix(" (enforce)"))
    log = Path("/var/log/probe.log")
    archive = Path("/var/log/probe.log.9")
    quarantine = Path("/var/lib/axialmuse/log-retention")
    state = Path("/var/lib/logrotate/status")
    blocked = Path("/var/blocked/existing")
    assert mount_id(log.parent) == mount_id(quarantine)
    write_new(log, b"", 0o640)
    write_new(archive, b"synthetic only", 0o640)
    now = int(time.time()) + 1
    os.utime(archive, (now - 90 * 86400,) * 2)
    old_inode = archive.stat().st_ino
    engine = LogArchiveRetention([(log, 0, 0, 4)], quarantine=quarantine, clock=lambda: now)

    with patch("ops.maintenance.log_retention.rename_new", side_effect=DeploymentError("DEPLOY_RENAME")):
        try:
            engine.execute(engine.plan())
        except DeploymentError as error:
            assert str(error) == "DEPLOY_RENAME"
        else:
            raise AssertionError("未形成中断请求")
    assert len(engine.pending()) == 1 and archive.exists()
    engine.recover_pending()
    pending = engine.pending()
    assert len(pending) == 1 and Path(pending[0][0]["location"]).stat().st_ino == old_inode
    assert not archive.exists()
    assert engine.execute(engine.plan())["deletedArchives"] == 1
    assert not engine.pending()

    config = Path(f"/run/axialmuse-probe-logrotate-{os.getpid()}.conf")
    config.write_text("/var/log/probe.log {\n daily\n rotate -1\n ifempty\n nocompress\n create 0640 root root\n}\n")
    try:
        result = subprocess.run(["/usr/sbin/logrotate", "--force", "--state", str(state), str(config)],
                                capture_output=True, timeout=15)
        assert result.returncode == 0, result.stderr.decode()
        assert log.exists() and Path("/var/log/probe.log.1").exists()
    finally:
        config.unlink()

    before = blocked.stat()
    denied(lambda: Path("/var/blocked/new").write_text("new"))
    denied(lambda: blocked.write_text("changed"))
    denied(lambda: os.chmod(blocked, 0o777))
    denied(lambda: os.chown(blocked, 1, 1))
    denied(lambda: os.truncate(blocked, 0))
    denied(lambda: os.rename(log, "/var/blocked/from-allowed"))
    denied(lambda: os.link(blocked, "/var/log/hardlink-to-blocked"))
    alias = Path("/var/log/alias-to-blocked")
    alias.symlink_to(blocked)
    denied(lambda: alias.write_text("changed"))
    alias.unlink()
    denied(lambda: Path("/proc/self/root/var/blocked/existing").write_text("changed"))
    child = subprocess.run(["/usr/bin/python3", "-I", "-B", "-c",
                            "from pathlib import Path; Path('/var/blocked/child').write_text('x')"],
                           capture_output=True, timeout=15)
    assert child.returncode != 0 and not Path("/var/blocked/child").exists()
    after = blocked.stat()
    assert (stat.S_IMODE(before.st_mode), before.st_uid, before.st_gid, before.st_size) == (
        stat.S_IMODE(after.st_mode), after.st_uid, after.st_gid, after.st_size)
    assert blocked.read_text() == "protected fixture\n"
    print("pending_recovery=ok atomic_isolation=ok logrotate=ok outside_writes=denied")


if __name__ == "__main__":
    main()
