"""在显式隔离的 systemd/AppArmor 夹具内核验日志隔离及写权限。"""

import errno
import json
import os
import stat
import subprocess
import time
from pathlib import Path
from unittest.mock import patch

from ops import runtime_bootstrap
from ops.deploy.deployment_state import DeploymentError, write_new
from ops.deploy.deployment_state import DeploymentState
from ops.maintenance import installed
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
    with runtime_bootstrap.lifecycle():
        assert runtime_bootstrap.runtime().parent == Path("/usr/local/lib/axialmuse-runtimes")
        with DeploymentState(Path("/var/lib/axialmuse")).locked(retirement_aware=True):
            pass
    for path in (Path("/usr/local/lib/.axialmuse-artifact-verifier-bootstrap.lock"),
                 Path("/var/lib/axialmuse/deployment/lock")):
        try:
            descriptor = os.open(path, os.O_WRONLY)
        except OSError as error:
            assert error.errno in (errno.EROFS, errno.EACCES), error
        else:
            os.close(descriptor)
            raise AssertionError("只读锁文件意外可写")
    launcher = r'''
import importlib.util, os
from pathlib import Path
profile = Path('/proc/self/attr/current').read_text().strip().removesuffix(' (enforce)')
os.environ['AXIALMUSE_MAINTENANCE_APPARMOR'] = 'required'
spec = importlib.util.spec_from_file_location('fixture_bootstrap', '/usr/local/lib/axialmuse-runtime-bootstrap.py')
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)
original_import = bootstrap.importlib.import_module
def fixture_import(name):
    module = original_import(name)
    if name == 'ops.maintenance.installed':
        require = module.require_apparmor
        module.require_apparmor = lambda: require(profile)
        module.run_job = lambda name: {'status': 'ok', 'code': 'OK'}
    return module
bootstrap.importlib.import_module = fixture_import
raise SystemExit(bootstrap.launch('axialmuse-local-maintenance', []))
'''
    entry = subprocess.run(["/usr/bin/python3", "-I", "-B", "-c", launcher],
                           capture_output=True, timeout=30)
    assert entry.returncode == 0, entry.stderr.decode()
    receipt = json.loads(entry.stdout)
    assert receipt["status"] == "ok" and all(check["status"] == "ok" for check in receipt["checks"])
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

    second_log = Path("/var/log/probe-second.log")
    write_new(second_log, b"", 0o640)
    observed = []
    run = installed.run_process
    def capture(*arguments, **kwargs):
        result = run(*arguments, **kwargs)
        observed.append(result)
        return result
    with patch.object(installed, "run_process", side_effect=capture):
        installed.command_ok(["/usr/sbin/logrotate", "--force", "--state", str(state),
                              "/etc/logrotate.d/nginx", "/etc/logrotate.d/rsyslog"], "MAINTENANCE_LOGROTATE_FAILED")
    assert len(observed) == 1 and not any(line.lstrip().startswith(b"error: ")
                                         for line in observed[0].stderr.splitlines())
    assert log.exists() and Path("/var/log/probe.log.1").exists()
    assert second_log.exists() and Path("/var/log/probe-second.log.1").exists()
    for path in (Path("/etc/logrotate.d/nginx"), Path("/etc/logrotate.d/rsyslog")):
        try:
            descriptor = os.open(path, os.O_WRONLY)
        except OSError as error:
            assert error.errno in (errno.EROFS, errno.EACCES), error
        else:
            os.close(descriptor)
            raise AssertionError("只读轮转配置意外可写")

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
    print("entry_receipt=ok bootstrap_and_locks=ok read_only=ok pending_recovery=ok atomic_isolation=ok logrotate=ok outside_writes=denied")


if __name__ == "__main__":
    main()
